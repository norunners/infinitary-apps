import { statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deviceLabel, wordedDeviceLabel } from "@shared/devices";
import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { describe, expect, it, vi } from "vitest";
import { destination, GB, move, oldHome } from "../../../tests/helpers/homeMoveHarness";
import type { MoveSpaceLook } from "./outgoing";
import { spaceShort } from "./space";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git in the old home's projects, read for the Ready list: the slowest test's
// fastest measured run is 0.45 s, so five times it fits vitest's 5 s default (docs/test-cohorts.md).

// Intent: the approved plan to count what a move writes on the Ready list's
// space line, rather than twice the record (docs/devices.md, "The Ready list").

describe("the Ready list's room for a move", () => {
  /** A record of 40 GB without writing it: a sparse file the walk counts by its size. */
  function largeRecord(old: ReturnType<typeof oldHome>) {
    truncateSync(join(old.userData, "crewmates", "task-1", "sessions", "one.jsonl"), 40 * GB);
  }

  it("lets a 40 GB record move to a disk with 70 GB free, which twice the record refused", async () => {
    const old = oldHome();
    largeRecord(old);
    const { outgoing } = move(
      old,
      destination(undefined, () => 70 * GB),
    );
    expect((await outgoing.ready("mini")).gaps.map((gap) => gap.id)).not.toContain("space");
  });

  it("names what a 40 GB record needs with 20 GB kept free, and how much to free", async () => {
    const old = oldHome();
    largeRecord(old);
    const { outgoing } = move(
      old,
      destination(undefined, () => 50 * GB),
    );
    const space = {
      id: "space",
      level: "blocks",
      text: "Mac mini has 50.0 GB free and the move needs about 60.0 GB. Free about 10.0 GB there first.",
    };
    expect((await outgoing.ready("mini")).gaps).toContainEqual(space);
    expect(await outgoing.start("mini")).toEqual({ ok: false, text: space.text });
  });

  it("counts each project twice on one disk, and splits the count when the holding folder is on another", () => {
    const size = { record: 40 * GB, projects: 5 * GB, database: 2 * GB };
    // One disk: the record, the bundle and its clone, the database's rewrite and 20 GB kept free.
    expect(spaceShort(size, { freeBytes: 71 * GB })).toEqual({ free: 71 * GB, needs: 72 * GB });
    expect(spaceShort(size, { freeBytes: 72 * GB })).toBeNull();
    // Two disks: the holding folder takes the record and the bundles; the data folder the rest.
    const twoDisks = { freeBytes: 67 * GB, holdingFreeBytes: 44 * GB };
    expect(spaceShort(size, twoDisks)).toEqual({ free: 44 * GB, needs: 45 * GB });
    expect(spaceShort(size, { freeBytes: 66 * GB, holdingFreeBytes: 45 * GB })).toEqual({
      free: 66 * GB,
      needs: 67 * GB,
    });
    expect(spaceShort(size, { freeBytes: 67 * GB, holdingFreeBytes: 45 * GB })).toBeNull();
  });

  // INF-7295's plan: a record of many files must not hold the app while the
  // sheet measures it; the 32 s stall ended the destination's connection.
  it("gives the turn back while it measures the record", async () => {
    const old = oldHome();
    const sessions = join(old.userData, "crewmates", "task-1", "sessions");
    for (let index = 0; index < 200; index++)
      writeFileSync(join(sessions, `${index}.jsonl`), '{"a":1}\n');
    let turned = false;
    let turnedBeforeTasks: boolean | undefined;
    const { outgoing } = move(old, destination(), {
      projects: () => [],
      walkSliceMs: 0,
      localTasks: async () => {
        turnedBeforeTasks ??= turned;
        return [];
      },
    });
    setImmediate(() => {
      turned = true;
    });
    await outgoing.ready("mini");
    expect(turnedBeforeTasks).toBe(true);
  });

  it("blocks the move when this computer lacks the room to stage the database's copy", async () => {
    const old = oldHome();
    const database = statSync(join(old.userData, "firstmate.db")).size;
    const here = (free: number) =>
      move(old, destination(), { projects: () => [], free: () => free }).outgoing;
    const spaceHere = {
      id: "space-here",
      level: "blocks",
      text: HOME_MOVE_WORDS.spaceHere("MacBook Pro", database - 1, database),
    };
    expect((await here(database - 1).ready("mini")).gaps).toContainEqual(spaceHere);
    expect(await here(database - 1).start("mini")).toEqual({ ok: false, text: spaceHere.text });
    expect((await here(database).ready("mini")).gaps.map((gap) => gap.id)).not.toContain(
      "space-here",
    );
  });

  // Intent: the captain's "when disk space is not enough, i think we should
  // offer to start a crewmate to look into cleanup opportunities", built as
  // INF-7293's plan, change 2: the space line offers the look only while a
  // runbook offers it, and a press becomes a typed notice.
  /** The 40 GB record's line on a disk with 50 GB free, as the test above names it. */
  const SHORT_LINE =
    "Mac mini has 50.0 GB free and the move needs about 60.0 GB. Free about 10.0 GB there first.";

  it("offers Look for space to free on the space line only while a runbook offers the look", async () => {
    const old = oldHome();
    largeRecord(old);
    const to = destination(undefined, () => 50 * GB);
    const line = async (offered: boolean | undefined) =>
      (
        await move(
          old,
          to,
          offered === undefined ? {} : { cleanupOffered: () => offered },
        ).outgoing.ready("mini")
      ).gaps.find((gap) => gap.id === "space");
    const offered = await line(true);
    expect(offered).toMatchObject({ offer: "cleanup-look", space: { freeBytes: 50 * GB } });
    // The figures it carries are the ones its words name.
    const space = offered?.space ?? { freeBytes: 0, needBytes: 0 };
    expect(HOME_MOVE_WORDS.space("Mac mini", space.freeBytes, space.needBytes)).toBe(SHORT_LINE);
    for (const off of [false, undefined]) {
      const gap = await line(off);
      expect(gap?.level).toBe("blocks");
      expect(gap).not.toHaveProperty("offer");
      expect(gap).not.toHaveProperty("space");
    }
  });

  it("tells the first mate the computer and its figures once per press, and nothing once there is room", async () => {
    const old = oldHome();
    largeRecord(old);
    let free = 50 * GB;
    const to = destination(undefined, () => free);
    const told: MoveSpaceLook[] = [];
    const host = { cleanupOffered: () => true, askLook: (look: MoveSpaceLook) => told.push(look) };
    const { outgoing } = move(old, to, host);
    expect(await outgoing.lookForSpace("mini", "space")).toEqual({
      ok: true,
      text: "Your first mate is starting a look on Mac mini. Its card will list what can go.",
    });
    expect(told).toEqual([
      {
        computerId: "mini",
        label: "Mac mini",
        line: "space",
        freeBytes: 50 * GB,
        needBytes: expect.any(Number),
      },
    ]);
    expect(
      HOME_MOVE_WORDS.space("Mac mini", told[0]?.freeBytes ?? 0, told[0]?.needBytes ?? 0),
    ).toBe(SHORT_LINE);
    free = 61 * GB;
    expect(await outgoing.lookForSpace("mini", "space")).toEqual({
      ok: true,
      text: "Mac mini has room for the move now.",
    });
    expect(told).toHaveLength(1);
  });

  // Asked for: Move names another user on this Mac in the app's language, as the sign-in views do.
  it("names another user on this Mac in the app's language, and in English to the first mate", async () => {
    const old = oldHome();
    largeRecord(old);
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    const told: MoveSpaceLook[] = [];
    const { outgoing } = move(
      old,
      destination(undefined, () => 50 * GB),
      {
        // As the app's own wiring names a computer on the list.
        computer: (id) =>
          id === "mini"
            ? { name: deviceLabel(builder), shown: wordedDeviceLabel(builder), runsWork: true }
            : undefined,
        cleanupOffered: () => true,
        askLook: (look) => told.push(look),
      },
    );
    setCurrentLanguage("de");
    try {
      expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "space")?.text).toBe(
        "Läuft als Builder hat 50,0 GB frei, und der Umzug braucht etwa 60,0 GB. Gib dort zuerst etwa 10,0 GB frei.",
      );
      expect((await outgoing.lookForSpace("mini", "space")).text).toBe(
        "Dein erster Offizier beginnt eine Durchsicht auf Läuft als Builder. Seine Karte listet, was weg kann.",
      );
    } finally {
      setCurrentLanguage(SOURCE_LANGUAGE);
    }
    expect(told.map((look) => look.label)).toEqual(["Running as Builder"]);
  });

  it("tells nothing when no runbook offers the look, and names this computer for its own line", async () => {
    const old = oldHome();
    const database = statSync(join(old.userData, "firstmate.db")).size;
    const told: MoveSpaceLook[] = [];
    const press = (offered: boolean) =>
      move(old, destination(), {
        projects: () => [],
        free: () => database - 1,
        cleanupOffered: () => offered,
        askLook: (look) => told.push(look),
      }).outgoing.lookForSpace("mini", "space-here");
    expect(await press(false)).toEqual({ ok: false, text: HOME_MOVE_WORDS.lookOff() });
    expect(told).toEqual([]);
    expect(await press(true)).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.lookStarted("MacBook Pro"),
    });
    expect(told).toEqual([
      {
        computerId: null,
        label: "MacBook Pro",
        line: "space-here",
        freeBytes: database - 1,
        needBytes: database,
      },
    ]);
  });
});
