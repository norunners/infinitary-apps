import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  HOME_ABANDON_ORDER,
  HOME_HOLDS_ORDER,
  HOME_LOCK_ORDER,
  HOME_MOVE_MANIFEST,
  HOME_MOVE_MANIFEST_LINES,
  HOME_PACK_ORDER,
  HOME_READY_ORDER,
  type HomeMoveOrderChannel,
  type RecordFile,
} from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import {
  destination,
  filesUnder,
  finished,
  listensEverywhere,
  move,
  oldHome,
  ROOMY,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { DeviceOutOfReachError } from "../connection/connection";
import { readStandbyLock } from "../standby/lock";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import { sha256Of } from "./packs";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite and files crossing between two folders, with the copy's
// two-second wait for a destination out of reach: five times the slowest
// test's fastest measured run (3.1 s), rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 20_000 });

type Old = ReturnType<typeof oldHome>;
type To = ReturnType<typeof destination>;

/**
 * A crewmate's evidence as a record holds it: files of 300 KB of random
 * bytes, which no compression shrinks, so a few go to each order and the copy
 * takes many orders; and one of 9 MB, which crosses in pieces.
 */
function evidence(old: Old, count: number): Map<string, Buffer> {
  const dir = join(old.userData, "crewmates", "task-1", "evidence");
  mkdirSync(dir, { recursive: true });
  const written = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) written.set(`shot-${n}.png`, randomBytes(300 * 1024));
  written.set("run.mp4", randomBytes(9 * 1024 * 1024));
  for (const [name, bytes] of written) writeFileSync(join(dir, name), bytes);
  return written;
}

const evidencePath = (name: string) => `crewmates/task-1/evidence/${name}`;

/**
 * The files an order delivered whole to the destination, with their sizes:
 * each file of a pack, and a file whose last piece it carried.
 */
function deliveredFiles(args: unknown): { path: string; size: number }[] {
  const [order] = args as [
    { files?: RecordFile[]; piece?: { path: string; size: number; offset: number } },
  ];
  if (order.files) return order.files.map(({ path, size }) => ({ path, size }));
  const piece = order.piece as NonNullable<typeof order.piece>;
  // A piece of 4 MiB or less ends its file once its offset is within a piece of the size.
  return piece.offset + 4 * 1024 * 1024 >= piece.size ? [piece] : [];
}

const delivered = (args: unknown) => deliveredFiles(args).map((file) => file.path);

/** Hands an order to the destination as the connection does: as JSON both ways. */
async function answer(to: To, channel: string, args: unknown): Promise<unknown> {
  const answered = await to.incoming.answer(
    channel as HomeMoveOrderChannel,
    JSON.parse(JSON.stringify(args)),
  );
  return JSON.parse(JSON.stringify(answered));
}

/** Every file of the record crossed whole: each evidence file on the destination holds the bytes written. */
function differing(to: To, written: Map<string, Buffer>): string[] {
  return [...written]
    .filter(([name, bytes]) => {
      const at = join(to.homeData, "crewmates", "task-1", "evidence", name);
      return !existsSync(at) || !readFileSync(at).equals(bytes);
    })
    .map(([name]) => name);
}

const arriving = (to: To) => join(to.homeData, "work", HOME_ARRIVING_DIR);

/**
 * A first move that lands part of the record and then is gone with no word,
 * as when the old home's app is quit or crashes in the middle of the copy:
 * once `landing` pack orders went out, no order of any kind answers again.
 * Answers the record paths that landed.
 */
async function interruptedMove(old: Old, to: To, landing: number): Promise<Map<string, number>> {
  const landed = new Map<string, number>();
  let packs = 0;
  let atDestination = 0;
  const { outgoing, progress } = move(old, to, {
    speaksResume: () => true,
    ask: async (_id, channel, args) => {
      if (packs >= landing) return new Promise(() => {});
      if (channel === HOME_PACK_ORDER) packs += 1;
      atDestination += 1;
      try {
        const reply = await answer(to, channel, args);
        if (channel === HOME_PACK_ORDER)
          for (const { path, size } of deliveredFiles(args)) landed.set(path, size);
        return reply;
      } finally {
        atDestination -= 1;
      }
    },
  });
  await outgoing.start("mini");
  await vi.waitFor(() => expect(packs).toBe(landing));
  // Orders already at the destination finish landing before the caller reads
  // what was left there.
  await vi.waitFor(() => expect(atDestination).toBe(0));
  await vi.waitFor(() => expect(progress.at(-1)?.done).toBeGreaterThan(0));
  return landed;
}

// INF-9988's approved plan, part resume-move: a user's move reached 88% in
// 12.7 hours, then failed when the destination went out of reach, and the
// next click started from zero.
describe("a move picks up where it stopped", () => {
  it("waits for a destination that drops half way and carries on once it is back, each file crossing once", async () => {
    const old = oldHome();
    const written = evidence(old, 40);
    const to = destination();
    let reach = true;
    let packs = 0;
    const crossings: string[] = [];
    const { outgoing, progress } = move(old, to, {
      inReach: () => reach,
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) {
          packs += 1;
          // Half way through the record the destination goes: nothing reaches it until it is back.
          if (packs === 8) reach = false;
          if (!reach) throw new DeviceOutOfReachError();
          crossings.push(...delivered(args));
        }
        if (!reach) throw new DeviceOutOfReachError();
        return answer(to, channel, args);
      },
    });
    await outgoing.start("mini");
    await vi.waitFor(() =>
      expect(progress.at(-1)?.text).toBe(HOME_MOVE_WORDS.waitingInCopy("Mac mini")),
    );
    // The move waits rather than failing: it said where the copy stood, and stopped nothing.
    const waiting = progress.at(-1);
    expect(waiting).toMatchObject({ stage: "copying" });
    expect(waiting?.done).toBeGreaterThan(0);
    expect(progress.some((step) => step.stage === "failed" || step.stage === "stopping")).toBe(
      false,
    );
    reach = true;
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(differing(to, written)).toEqual([]);
    const evidenceCrossings = crossings.filter((path) => path.startsWith(evidencePath("")));
    expect(evidenceCrossings.sort()).toEqual([...written.keys()].map(evidencePath).sort());
  });

  it("waits a turn before asking again when a cut connection fails its asks while it still reads in reach", async () => {
    const old = oldHome();
    const written = evidence(old, 40);
    const to = destination();
    let packs = 0;
    let away = false;
    const { outgoing, progress } = move(old, to, {
      // The socket's close event has not come yet: the destination still reads in reach.
      inReach: () => true,
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER && ++packs === 8) {
          away = true;
          // Only a timer firing brings it back, which a loop of microtasks never lets happen.
          setTimeout(() => {
            away = false;
          }, 50);
        }
        if (away) throw new DeviceOutOfReachError();
        return answer(to, channel, args);
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(differing(to, written)).toEqual([]);
  });

  it("fails before the stop when a first mate started on the destination while the copy ran", async () => {
    const old = oldHome();
    evidence(old, 4);
    const to = destination();
    let readies = 0;
    const { outgoing, progress, held } = move(old, to, {
      ask: async (_id, channel, args) => {
        const reply = await answer(to, channel, args);
        if (channel === HOME_READY_ORDER && ++readies > 1)
          return { ...(reply as object), firstMateRunning: true };
        return reply;
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({
      stage: "failed",
      text: HOME_MOVE_WORDS.failed("Mac mini", HOME_MOVE_WORDS.firstMateThere("Mac mini")),
    });
    expect(progress.some((step) => step.stage === "stopping")).toBe(false);
    expect(held).toEqual([]);
  });

  it("sends every file before the stop when the destination cannot say what it holds", async () => {
    const old = oldHome();
    const written = evidence(old, 40);
    const to = destination();
    // An earlier move left part of the record there, so the next one asks what it holds.
    await interruptedMove(old, to, 6);
    const beforeStop: string[] = [];
    const { outgoing, progress } = move(old, to, {
      speaksResume: () => true,
      ask: async (_id, channel, args) => {
        if (channel === HOME_HOLDS_ORDER) throw new Error("An earlier list will not open.");
        const stopped = progress.some((step) => step.stage === "stopping");
        if (channel === HOME_PACK_ORDER && !stopped) beforeStop.push(...delivered(args));
        return answer(to, channel, args);
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(differing(to, written)).toEqual([]);
    expect(beforeStop.filter((path) => path.startsWith(evidencePath(""))).sort()).toEqual(
      [...written.keys()].map(evidencePath).sort(),
    );
  });

  it("ends a move cancelled while it waits for the destination, and the first mate never stops", async () => {
    const old = oldHome();
    evidence(old, 40);
    const to = destination();
    let packs = 0;
    const { outgoing, progress, held } = move(old, to, {
      inReach: () => false,
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER && ++packs >= 4) throw new DeviceOutOfReachError();
        return answer(to, channel, args);
      },
    });
    await outgoing.start("mini");
    await vi.waitFor(() =>
      expect(progress.at(-1)?.text).toBe(HOME_MOVE_WORDS.waitingInCopy("Mac mini")),
    );
    expect(outgoing.cancel()).toEqual({ ok: true, text: HOME_MOVE_WORDS.cancelling });
    expect(await finished(progress)).toMatchObject({
      stage: "cancelled",
      text: HOME_MOVE_WORDS.cancelled,
    });
    expect(held).toEqual([]);
  });

  it("sends only what was missing on a second click after a move that stopped part way, taking the rest from what it left", async () => {
    const old = oldHome();
    const written = evidence(old, 40);
    const to = destination();
    const landed = await interruptedMove(old, to, 6);
    const landedEvidence = [...landed.keys()].filter((path) => path.startsWith(evidencePath("")));
    expect(landedEvidence.length).toBeGreaterThan(0);
    // Since then one file that landed changed, with the same size, and one is new.
    const changed = landedEvidence[0]?.split("/").at(-1) as string;
    written.set(changed, randomBytes(300 * 1024));
    written.set("later.png", randomBytes(300 * 1024));
    for (const name of [changed, "later.png"])
      writeFileSync(
        join(old.userData, "crewmates", "task-1", "evidence", name),
        written.get(name) as Buffer,
      );

    // The old home's app starts again, and the captain clicks Move now again.
    const sent: string[] = [];
    const { outgoing, progress } = move(old, to, {
      speaksResume: () => true,
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) sent.push(...delivered(args));
        return answer(to, channel, args);
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(differing(to, written)).toEqual([]);
    const missing = [...written.keys()]
      .map(evidencePath)
      .filter((path) => !landed.has(path) || path === evidencePath(changed));
    expect(sent.filter((path) => path.startsWith(evidencePath(""))).sort()).toEqual(missing.sort());
    // The arrival removed what the first move left there: only its own answer stays.
    await vi.waitFor(() =>
      expect(filesUnder(arriving(to)).every((path) => path.endsWith("arrived.json"))).toBe(true),
    );
  });

  it("counts what an earlier move left there as room on the Ready list's space line", async () => {
    const old = oldHome();
    evidence(old, 40);
    // Roomy while the first move lands part of the record.
    let free = 1024 ** 4;
    const to = destination(undefined, () => free);
    const landed = await interruptedMove(old, to, 6);
    // Every file it kept whole, record and project bundle alike.
    const landedBytes = [...landed.values()].reduce((sum, size) => sum + size, 0);
    const facts = (await answer(to, HOME_READY_ORDER, [])) as { leftBytes: number };
    expect(facts.leftBytes).toBe(landedBytes);

    const { outgoing } = move(old, to, { speaksResume: () => true, cleanupOffered: () => true });
    const space = async () =>
      (await outgoing.ready("mini")).gaps.find((gap) => gap.id === "space")?.space;
    free = 0;
    const needs = (await space())?.needBytes as number;
    // Short by one byte more than what was left: still short.
    free = needs - landedBytes - 1;
    expect(await space()).toEqual({ freeBytes: free + landedBytes, needBytes: needs });
    // With what was left counted, it fits.
    free = needs - landedBytes;
    expect(await space()).toBeUndefined();
  });

  it("drops what arrived, and what an earlier move left, when the captain cancels", async () => {
    const old = oldHome();
    evidence(old, 40);
    const to = destination();
    await interruptedMove(old, to, 6);
    expect(filesUnder(arriving(to)).length).toBeGreaterThan(0);
    let packs = 0;
    let cancel = () => ({ ok: false, text: "" });
    const { outgoing, progress, held } = move(old, to, {
      speaksResume: () => true,
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER && ++packs === 3) cancel();
        return answer(to, channel, args);
      },
    });
    cancel = () => outgoing.cancel();
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "cancelled" });
    expect(held).toEqual([]);
    await vi.waitFor(() => expect(filesUnder(arriving(to))).toEqual([]));
  });

  it("leaves what arrived for the next move when one fails before the stop, and tells an older destination to drop it as before", async () => {
    for (const speaksResume of [true, false]) {
      const old = oldHome();
      evidence(old, 4);
      const to = destination();
      const orders: string[] = [];
      let readies = 0;
      const { outgoing, progress } = move(old, to, {
        speaksResume: () => speaksResume,
        ask: async (_id, channel, args) => {
          orders.push(channel);
          // The destination answers the Ready list, then refuses the check before the stop.
          if (channel === HOME_READY_ORDER && ++readies > 1) throw new Error("It refused.");
          return answer(to, channel, args);
        },
      });
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({
        stage: "failed",
        text: HOME_MOVE_WORDS.failed("Mac mini", "It refused."),
      });
      await vi.waitFor(() => expect(orders.includes(HOME_ABANDON_ORDER)).toBe(!speaksResume));
      const left = filesUnder(arriving(to)).filter((path) => path.includes("/files/crewmates/"));
      expect(left.length > 0).toBe(speaksResume);
    }
  });
});

/**
 * What a move takes from earlier unfinished moves' folders, and what a
 * cancel removes, for every state a folder can be in and every state its
 * copy of a file can be in, up to two earlier folders, run on the real
 * destination (docs/devices.md, "What an earlier move left").
 */
describe("what an earlier move left, in every case up to two folders", () => {
  const states = ["plain", "manifest-lines", "manifest-whole", "arriving", "arrived"] as const;
  const copies = ["absent", "same", "other-size", "other-bytes"] as const;
  type Folder = { state: (typeof states)[number]; copy: (typeof copies)[number] };
  const cases: Folder[][] = [];
  for (const state of states) for (const copy of copies) cases.push([{ state, copy }]);
  for (const a of states)
    for (const ac of copies)
      for (const b of states)
        for (const bc of copies)
          cases.push([
            { state: a, copy: ac },
            { state: b, copy: bc },
          ]);

  it(`takes a file only with the same path, size and SHA-256 from a move that never reached the stop, and a cancel removes only those (${cases.length} cases)`, async () => {
    const bytes = Buffer.from("the crewmate's conversation as the old home holds it\n");
    const file: RecordFile = {
      path: "crewmates/task-1/sessions/one.jsonl",
      size: bytes.length,
      sha256: sha256Of(bytes),
    };
    const failures: string[] = [];
    for (const folders of cases) {
      const to = destination();
      const root = arriving(to);
      const made = folders.map((folder) => {
        const id = randomUUID();
        const dir = join(root, id);
        const files = join(dir, "files");
        mkdirSync(join(files, "crewmates", "task-1", "sessions"), { recursive: true });
        // Another file it holds, which no later move asks about.
        writeFileSync(join(files, "knowledge.json"), "{}\n");
        if (folder.state === "manifest-lines")
          writeFileSync(join(files, HOME_MOVE_MANIFEST_LINES), "{}\n");
        if (folder.state === "manifest-whole") writeFileSync(join(files, HOME_MOVE_MANIFEST), "{}");
        if (folder.state === "arriving") writeFileSync(join(dir, "arriving.json"), "{}\n");
        if (folder.state === "arrived") writeFileSync(join(dir, "arrived.json"), "{}\n");
        const copy =
          folder.copy === "same"
            ? bytes
            : folder.copy === "other-size"
              ? Buffer.concat([bytes, Buffer.from("more\n")])
              : folder.copy === "other-bytes"
                ? Buffer.from(bytes.toString().toUpperCase())
                : null;
        if (copy) writeFileSync(join(files, ...file.path.split("/")), copy);
        return { ...folder, dir };
      });
      const current = randomUUID();
      const { lacks } = (await answer(to, HOME_HOLDS_ORDER, [
        { move: current, files: [file] },
      ])) as { lacks: number[] };
      // Worked out from the case: only a folder of a move that never reached the stop, holding the same bytes, serves.
      const serves = folders.some((folder) => folder.state === "plain" && folder.copy === "same");
      const name = JSON.stringify(folders);
      if (JSON.stringify(lacks) !== JSON.stringify(serves ? [] : [0]))
        failures.push(`${name}: lacks ${JSON.stringify(lacks)}`);
      const mine = join(root, current, "files", ...file.path.split("/"));
      if (serves && !(existsSync(mine) && readFileSync(mine).equals(bytes)))
        failures.push(`${name}: the file taken is not the old home's bytes`);
      if (!serves && existsSync(mine)) failures.push(`${name}: a file was taken with other bytes`);
      for (const folder of made) {
        const there = join(folder.dir, "files", ...file.path.split("/"));
        const untouched = folder.state !== "plain";
        if (untouched && folder.copy !== "absent" && !existsSync(there))
          failures.push(`${name}: a ${folder.state} folder lost its file`);
        if (!untouched && existsSync(there))
          failures.push(`${name}: a plain folder kept a copy no later move can use`);
      }
      await answer(to, HOME_ABANDON_ORDER, [{ move: current, cancelled: true }]);
      await vi
        .waitFor(
          () => {
            for (const folder of made)
              if (existsSync(folder.dir) !== (folder.state !== "plain"))
                throw new Error(
                  `${name}: a ${folder.state} folder ${existsSync(folder.dir) ? "stayed" : "went"}`,
                );
          },
          { interval: 2 },
        )
        .catch((caught: unknown) => failures.push(String(caught)));
      if (existsSync(join(root, current))) failures.push(`${name}: the cancelled move stayed`);
    }
    expect(failures).toEqual([]);
  });
});

describe("what a later move leaves alone on the destination", () => {
  it("keeps a takeover's files while it lays them out, and the lock an earlier move made, when another move is cancelled", async () => {
    const to = destination();
    const lock = disposableCustody();
    const root = arriving(to);
    const incoming = new IncomingHomeMove({
      homeData: to.homeData,
      arrivingDir: root,
      homeDir: to.homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => ["192.168.1.30:47213"],
      reach: listensEverywhere(() => ["192.168.1.30:47213"]),
      background: true,
      free: () => ROOMY,
      startHome: async () => true,
      lock,
      log: () => {},
    });
    to.incoming = incoming;
    const bytes = Buffer.from("the crewmate's conversation as the copy kept here holds it\n");
    const file: RecordFile = {
      path: "crewmates/task-1/sessions/one.jsonl",
      size: bytes.length,
      sha256: sha256Of(bytes),
    };
    // An earlier move that asked this computer's lock, then never reached the stop.
    const earlier = randomUUID();
    const { key } = (await answer(to, HOME_LOCK_ORDER, [{ move: earlier }])) as { key: string };
    expect(key).toEqual(expect.any(String));
    // A takeover from the copy kept here, laying out its files.
    const takeover = randomUUID();
    const laid = join(incoming.filesOf(takeover), ...file.path.split("/"));
    mkdirSync(join(laid, ".."), { recursive: true });
    writeFileSync(laid, bytes);

    const current = randomUUID();
    const { lacks } = (await answer(to, HOME_HOLDS_ORDER, [{ move: current, files: [file] }])) as {
      lacks: number[];
    };
    expect(lacks).toEqual([0]);
    await answer(to, HOME_ABANDON_ORDER, [{ move: current, cancelled: true }]);
    await vi.waitFor(() => expect(existsSync(join(root, earlier))).toBe(false));
    expect(readFileSync(laid).equals(bytes)).toBe(true);
    const held = await readStandbyLock(lock);
    expect(held !== "unavailable" && held?.publicKey).toBe(key);
  });
});
