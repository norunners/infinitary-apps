import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type DeviceGrant, type DeviceKind, deviceGrantSchema } from "@shared/devices";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FirstMates, OWN, PRIMARY, runsWorkFor } from "./firstMates";
import { createKeyIdentity } from "./identity";
import { JoinedHome } from "./joinedHome";

// The several first mates plan (docs/view.md, "Several first mates"): a
// desktop keeps several first mates, saves the list whole, keeps `home.json`
// for an older version, and leaves or loses one without touching another.

// A crash at the nth write or delete, standing in where a check arms it: every
// write here goes through `writePrivate`, and every delete through `rmSync`.
const crash = vi.hoisted(() => ({ armed: false, count: 0, at: Number.POSITIVE_INFINITY }));
function tick(): void {
  if (!crash.armed) return;
  if (crash.count++ === crash.at) throw new Error("cut short");
}
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const rmSync = ((...args: Parameters<typeof real.rmSync>) => {
    tick();
    real.rmSync(...args);
  }) as typeof real.rmSync;
  return { ...real, default: { ...real, rmSync }, rmSync };
});
vi.mock("./identity", async (original) => {
  const real = await original<typeof import("./identity")>();
  return {
    ...real,
    writePrivate: (...args: Parameters<typeof real.writePrivate>) => {
      tick();
      real.writePrivate(...args);
    },
  };
});

const homePins = [1, 2, 3, 4].map((n) => createKeyIdentity(`Home ${n}`).pin);
const device = createKeyIdentity("Firstmate device");

/** A grant as a pairing claim saves it: each from a home of its own. */
function grant(n: number, kind: DeviceKind): DeviceGrant {
  return deviceGrantSchema.parse({
    at: `192.168.1.${10 + n}:47615`,
    also: [`10.0.0.${10 + n}:47615`],
    homeKey: homePins[n - 1],
    deviceId: `device-${n}`,
    kind,
    key: device.key,
    cert: device.cert,
  });
}

/** The list as a reader sees it, each first mate named by its grant, which a fresh id cannot change. */
function seen(dir: string) {
  const firstMates = new FirstMates(dir, () => {});
  const list = firstMates.read();
  const grantOf = (id: string) => firstMates.store(id).read()?.grant.deviceId ?? `missing ${id}`;
  return {
    own: list.own,
    shown: list.shown === OWN ? OWN : grantOf(list.shown),
    entries: list.entries.map((entry) => ({
      grant: grantOf(entry.id),
      addedAt: entry.addedAt,
      shownAt: entry.shownAt,
    })),
  };
}

/** Each kept first mate's saved grant record, by its grant's device. */
function grants(dir: string): Map<string, unknown> {
  const firstMates = new FirstMates(dir, () => {});
  return new Map(firstMates.kept().map(({ record }) => [record.grant.deviceId, record]));
}

/**
 * One step a desktop takes on its list, as the shell takes it: keep one more
 * (a join that keeps the others), join at a first launch or follow along
 * (`home.json`, then the list), show one, or leave one (the list, then the
 * top entry's own files with Leave's note).
 */
type Step = { name: string; take: (dir: string, at: number) => void; leaves?: string };

const KINDS: DeviceKind[] = ["mac", "view", "mac", "view"];

function steps(dir: string): Step[] {
  const firstMates = new FirstMates(dir, () => {});
  const list = firstMates.read();
  const keptGrants = new Set(firstMates.kept().map(({ record }) => record.grant.deviceId));
  const unused = [1, 2, 3, 4].find((n) => !keptGrants.has(`device-${n}`));
  const out: Step[] = [];
  if (unused !== undefined) {
    // An older first mate that refused `controls` lists this computer as one that runs work.
    out.push({
      name: `add device-${unused}`,
      take: (folder, when) =>
        new FirstMates(folder, () => {}).add(
          grant(unused, KINDS[unused - 1] ?? "view"),
          when,
          `Mac ${unused}`,
        ),
    });
    if (!list.entries.some((entry) => entry.id === PRIMARY))
      out.push({
        name: `join first device-${unused}`,
        take: (folder, when) => {
          new FirstMates(folder, () => {}).joinAsTop(grant(unused, "mac"), when, `Mac ${unused}`);
        },
      });
  }
  for (const id of [...(list.own ? [OWN] : []), ...list.entries.map((entry) => entry.id)])
    out.push({
      name: `show ${id}`,
      take: (folder, when) => {
        new FirstMates(folder, () => {}).show(id, when);
      },
    });
  for (const entry of list.entries)
    out.push({
      name: `leave ${entry.id}`,
      leaves: firstMates.store(entry.id).read()?.grant.deviceId,
      take: (folder, when) => {
        new FirstMates(folder, () => {}).leave(entry.id, { name: "Mac", reason: "left", at: when });
      },
    });
  return out;
}

/** Rule 4: the shown first mate is always this computer's own or a kept one. */
function shownIsKept(dir: string): boolean {
  const list = new FirstMates(dir, () => {}).read();
  return list.shown === OWN ? list.own : list.entries.some((entry) => entry.id === list.shown);
}

/** Rule 3: this computer runs work for at most one first mate. */
function runsWorkForAtMostOne(dir: string): boolean {
  const firstMates = new FirstMates(dir, () => {});
  const list = firstMates.read();
  return runsWorkFor(list, (id) => firstMates.store(id).read()?.grant.kind ?? null).length <= 1;
}

/** Rule 2: every first mate kept before, but the one a step leaves, is still kept with the same grant record. */
function othersUntouched(before: Map<string, unknown>, dir: string, leaves?: string): string[] {
  const after = grants(dir);
  return [...before.keys()]
    .filter((device) => device !== leaves)
    .filter((device) => JSON.stringify(before.get(device)) !== JSON.stringify(after.get(device)));
}

/** Steps from the empty list; each state up to the bound tries every step, cut short at each write or delete. */
const BOUND = 4;

function explore(root: string): { states: number; cuts: number; faults: string[] } {
  const faults: string[] = [];
  let states = 0;
  let cuts = 0;
  let made = 0;
  const copy = (from: string) => {
    const to = join(root, `s${made++}`);
    if (existsSync(from)) cpSync(from, to, { recursive: true });
    else mkdirSync(to);
    return to;
  };
  const visit = (dir: string, path: string[], depth: number) => {
    states++;
    const before = seen(dir);
    const beforeGrants = grants(dir);
    for (const step of steps(dir)) {
      const when = (depth + 1) * 1000;
      const where = [...path, step.name].join(" → ");
      const done = copy(dir);
      crash.armed = true;
      crash.count = 0;
      crash.at = Number.POSITIVE_INFINITY;
      step.take(done, when);
      crash.armed = false;
      const writes = crash.count;
      const after = seen(done);
      if (!shownIsKept(done)) faults.push(`rule 4 after ${where}`);
      if (!runsWorkForAtMostOne(done)) faults.push(`rule 3 after ${where}`);
      const changed = othersUntouched(beforeGrants, done, step.leaves);
      if (changed.length > 0) faults.push(`rule 2 after ${where}: ${changed.join(", ")}`);
      for (let at = 0; at < writes; at++) {
        cuts++;
        const cut = copy(dir);
        crash.armed = true;
        crash.count = 0;
        crash.at = at;
        let stopped = false;
        try {
          step.take(cut, when);
        } catch (error) {
          stopped = (error as Error).message === "cut short";
          if (!stopped) throw error;
        } finally {
          crash.armed = false;
        }
        const read = JSON.stringify(seen(cut));
        const asBefore = read === JSON.stringify(before);
        const asAfter = read === JSON.stringify(after);
        if (!asBefore && !asAfter) faults.push(`rule 1 cut at write ${at} of ${where}: ${read}`);
        new FirstMates(cut, () => {}).tidy();
        if (JSON.stringify(seen(cut)) !== read)
          faults.push(`rule 1 tidy changed ${where} cut at ${at}`);
        if (!shownIsKept(cut)) faults.push(`rule 4 cut at write ${at} of ${where}`);
        if (othersUntouched(beforeGrants, cut, step.leaves).length > 0)
          faults.push(`rule 2 cut at write ${at} of ${where}`);
        rmSync(cut, { recursive: true, force: true });
      }
      if (depth + 1 < BOUND) visit(done, [...path, step.name], depth + 1);
      rmSync(done, { recursive: true, force: true });
    }
  };
  visit(copy(join(root, "none")), [], 0);
  return { states, cuts, faults };
}

describe("the list of first mates a desktop keeps", () => {
  // Formal verification, bounded check: every sequence of up to BOUND steps from
  // the empty list, each step also cut short at every write or delete it makes.
  // Rule 1: a cut-short save leaves the list as before or after.
  // Rule 2: leave or removal of one never changes another's grant.
  // Rule 3: an account runs work for at most one first mate.
  // Rule 4: the shown first mate is always this computer's own or a kept one.
  it("holds its four rules across every sequence of up to four steps, cut short anywhere", () => {
    const result = explore(scratchDir("first-mates-bounded-"));
    expect(result.faults.slice(0, 5)).toEqual([]);
    // The bound reached states with several kept, one running work, and cuts in each.
    // 62 states with up to four first mates, one running work, and 1,103 cut-short steps.
    expect(result.states).toBeGreaterThan(50);
    expect(result.cuts).toBeGreaterThan(1000);
  }, 120_000);

  it("keeps its list whole in one file, and the first joined one in home.json for an older version", () => {
    const dir = scratchDir("first-mates-saved-");
    const firstMates = new FirstMates(dir, () => {});
    firstMates.primary().join(grant(1, "mac"), 1000, "MacBook Pro");
    firstMates.adoptPrimary(1000);
    const kept = firstMates.add(grant(2, "view"), 2000, "Mac Studio");
    const saved = JSON.parse(readFileSync(join(dir, "first-mates.json"), "utf8"));
    expect(saved).toEqual({
      version: 1,
      own: false,
      shown: kept,
      entries: [
        { id: PRIMARY, addedAt: 1000, shownAt: 1000 },
        { id: kept, addedAt: 2000, shownAt: 2000 },
      ],
    });
    // An older version reads home.json alone, at the folder's top, and opens as that first mate.
    expect(new JoinedHome(dir, () => {}).read()?.grant.deviceId).toBe("device-1");
    expect(new JoinedHome(join(dir, "kept", kept), () => {}).read()?.grant.deviceId).toBe(
      "device-2",
    );
  });

  it("keeps no home.json on a computer that hosts its own first mate, so an older version starts as its own", () => {
    const dir = scratchDir("first-mates-own-");
    const firstMates = new FirstMates(dir, () => {});
    firstMates.add(grant(1, "view"), 1000, "MacBook Pro");
    expect(new JoinedHome(dir, () => {}).read()).toBeNull();
    expect(firstMates.read()).toMatchObject({ own: true });
  });

  it("reads a folder an older version left, with home.json and no list, as that one first mate", () => {
    const dir = scratchDir("first-mates-older-");
    new JoinedHome(dir, () => {}).join(grant(1, "mac"), 1000, "MacBook Pro");
    expect(new FirstMates(dir, () => {}).read()).toEqual({
      version: 1,
      own: false,
      shown: PRIMARY,
      entries: [{ id: PRIMARY, addedAt: 1000, shownAt: 1000 }],
    });
  });

  it("follows an older version that joined or left since the list was saved", () => {
    const dir = scratchDir("first-mates-older-since-");
    const firstMates = new FirstMates(dir, () => {});
    const kept = firstMates.add(grant(2, "view"), 1000, "Mac Studio");
    firstMates.show(OWN, 1500);
    // An older version joined: home.json it wrote, and the window opens as that one.
    new JoinedHome(dir, () => {}).join(grant(1, "mac"), 2000, "MacBook Pro");
    expect(firstMates.read()).toMatchObject({
      own: false,
      shown: PRIMARY,
      entries: [{ id: PRIMARY }, { id: kept }],
    });
    firstMates.adoptPrimary(2000);
    // An older version left it: its own first mate started again.
    new JoinedHome(dir, () => {}).leave({ name: "MacBook Pro", reason: "left", at: 3000 });
    expect(firstMates.read()).toMatchObject({ own: true, shown: OWN, entries: [{ id: kept }] });
  });

  it("shows the most recently shown other after losing the shown one, else its own", () => {
    const dir = scratchDir("first-mates-fallback-");
    const firstMates = new FirstMates(dir, () => {});
    const studio = firstMates.add(grant(1, "view"), 1000, "Mac Studio");
    const air = firstMates.add(grant(2, "view"), 2000, "MacBook Air");
    const pro = firstMates.add(grant(3, "view"), 3000, "MacBook Pro");
    firstMates.show(studio, 4000);
    firstMates.show(pro, 5000);
    expect(firstMates.remove(pro)).toBe(studio);
    expect(firstMates.remove(studio)).toBe(air);
    expect(firstMates.remove(air)).toBe(OWN);
  });

  // docs/reset.md, "Computers out of reach": a computer removed while it was
  // closed hears it once it opens, and "is its own first mate again, saying
  // so" (tests/e2e/reset-while-away.spec.ts), when that first mate was kept
  // beside its own too.
  it("notes a removal that shows its own first mate again, and none while another is shown", () => {
    const dir = scratchDir("first-mates-left-note-");
    const firstMates = new FirstMates(dir, () => {});
    const studio = firstMates.add(grant(1, "view"), 1000, "Mac Studio");
    const pro = firstMates.add(grant(2, "view"), 2000, "MacBook Pro");
    const air = firstMates.add(grant(3, "view"), 2500, "MacBook Air");
    firstMates.show(pro, 3000);
    expect(firstMates.leave(pro, { name: "MacBook Pro", reason: "removed", at: 4000 })).toBe(air);
    expect(new JoinedHome(dir).left()).toBeNull();
    // The person's own Leave needs no telling.
    expect(firstMates.leave(air, { name: "MacBook Air", reason: "left", at: 4500 })).toBe(studio);
    expect(new JoinedHome(dir).left()).toBeNull();
    expect(firstMates.leave(studio, { name: "Mac Studio", reason: "removed", at: 5000 })).toBe(OWN);
    expect(new JoinedHome(dir).left()).toEqual({ name: "Mac Studio", reason: "removed", at: 5000 });
    expect(firstMates.read().own).toBe(true);
    // Joining again, as the note asks, makes it untrue.
    firstMates.add(grant(4, "view"), 6000, "Mac mini");
    expect(new JoinedHome(dir).left()).toBeNull();
  });

  // docs/view.md, "Leave and removal": after leaving the first mate its work
  // runs for, "this window never opens that Mac again with it", whatever it
  // notes or joins beside it later (Shell.waitingGrant reads leftDeviceId).
  it("keeps the device it left through later notes and joins", () => {
    const dir = scratchDir("first-mates-left-device-");
    const firstMates = new FirstMates(dir, () => {});
    firstMates.joinAsTop(grant(1, "mac"), 1000, "Mac Studio");
    const pro = firstMates.add(grant(2, "view"), 2000, "MacBook Pro");
    firstMates.show(PRIMARY, 2500);
    expect(firstMates.leave(PRIMARY, { name: "Mac Studio", reason: "left", at: 3000 })).toBe(pro);
    const joined = new JoinedHome(dir);
    expect(joined.leftDeviceId()).toBe("device-1");
    // The last one goes: the first launch, saying which.
    expect(firstMates.leave(pro, { name: "MacBook Pro", reason: "removed", at: 4000 })).toBe(OWN);
    expect(joined.left()).toEqual({ name: "MacBook Pro", reason: "removed", at: 4000 });
    expect(joined.leftDeviceId()).toBe("device-1");
    // Its own first mate now: a removal there of one kept beside it notes it too.
    const air = firstMates.add(grant(3, "view"), 5000, "MacBook Air");
    expect(joined.left()).toBeNull();
    expect(joined.leftDeviceId()).toBe("device-1");
    expect(firstMates.leave(air, { name: "MacBook Air", reason: "removed", at: 6000 })).toBe(OWN);
    expect(joined.left()).toEqual({ name: "MacBook Air", reason: "removed", at: 6000 });
    expect(joined.leftDeviceId()).toBe("device-1");
  });
});
