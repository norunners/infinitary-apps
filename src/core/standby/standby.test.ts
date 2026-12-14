import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  type PathLike,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { HOME_MOVE_MANIFEST } from "@shared/homeMove";
import {
  STANDBY_APPLY_ORDER,
  STANDBY_FULL_ORDER,
  STANDBY_HELLO_ORDER,
  STANDBY_LACKS_ORDER,
  STANDBY_PACK_ORDER,
  STANDBY_PIECE_ORDER,
  type StandbyChange,
  type StandbyOrderChannel,
  type StandbyView,
} from "@shared/standby";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordDigest } from "../../../tests/helpers/recordDigest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError } from "../connection/connection";
import { createKeyIdentity } from "../devices/identity";
import { PACK_BYTES, packBytes, sha256Of } from "../homeMove/packs";
import { listRecord } from "../homeMove/record";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { readStandbyState, STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "./keeper";
import { StandbyPeers } from "./peers";
import { StandbyStream, type StandbyStreamHost } from "./stream";
import {
  askTakeOver,
  phoneOffer,
  readTakeOver,
  readTakeOverAnswer,
  TAKE_OVER_ANSWER,
  TakeOverHere,
  writeTakeOverAsk,
} from "./takeOver";
import { readWal } from "./wal";
import { TAKE_OVER_WORDS } from "./words";

/**
 * Keeping a copy of the record on other computers (INF-4207 piece 7;
 * docs/devices.md, "Keeping a copy on another computer"): a home's real
 * database and files, and two computers' copies, the orders crossing as
 * JSON as they do over the connection.
 */

/**
 * While `silent` names a folder, every watch watches that empty folder
 * instead, so it names nothing, as a watch on a Mac may for a second or
 * more after a write.
 */
const watching = vi.hoisted(() => ({ silent: null as string | null }));

/** While `seen` is set, it hears each path the walk over the record measures. */
const measuring = vi.hoisted(() => ({ seen: null as ((path: string) => void) | null }));

vi.mock("node:fs", async (load) => {
  const actual = await load<typeof import("node:fs")>();
  const watch = ((path: PathLike, ...rest: unknown[]) =>
    Reflect.apply(actual.watch, actual, [watching.silent ?? path, ...rest])) as typeof actual.watch;
  const lstatSync = ((path: PathLike, ...rest: unknown[]) => {
    measuring.seen?.(String(path));
    return Reflect.apply(actual.lstatSync, actual, [path, ...rest]);
  }) as typeof actual.lstatSync;
  return { ...actual, watch, lstatSync };
});

/** Until the test ends, every watch the stream starts names nothing, so a change reaches it only through `rescan` or `flush`. */
function unwatched(): void {
  watching.silent = scratchDir("infinitary-standby-unwatched-");
}

type Home = {
  userData: string;
  db: ReturnType<typeof openDatabase>;
  tasks: TaskService;
  knowledge: Database.Database;
};

const opened: { close: () => void }[] = [];
afterEach(() => {
  for (const each of opened.splice(0).reverse()) each.close();
  watching.silent = null;
  measuring.seen = null;
});

function home(): Home {
  const userData = scratchDir("infinitary-standby-home-");
  const db = openDatabase(userData);
  mkdirSync(join(userData, "knowledge"), { recursive: true });
  const knowledge = new Database(join(userData, "knowledge", "knowledge.db"));
  knowledge.pragma("journal_mode = WAL");
  knowledge.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)");
  mkdirSync(join(userData, "crewmates", "t1"), { recursive: true });
  writeFileSync(join(userData, "crewmates", "t1", "transcript.jsonl"), '{"line":1}\n');
  mkdirSync(join(userData, "devices"), { recursive: true });
  writeFileSync(join(userData, "devices", "devices.json"), "[]\n");
  return { userData, db, tasks: new TaskService({ db }), knowledge };
}

type Computer = {
  id: string;
  workDir: string;
  keeper: StandbyKeeper;
  reach: boolean;
  asks: string[];
  /** The next apply is applied there, and its answer never reaches the home. */
  loseApplyAnswer?: boolean;
  /** Every order fails there with something other than being out of reach. */
  failing?: boolean;
  /** Its version is from before `standby-copy-packs`. */
  older?: boolean;
  /** The first order is answered only once another is on its way, which only a window of several orders sends. */
  holdFirst?: boolean;
  /** Each order as the computer heard it. */
  orders: { channel: string; args: unknown }[];
  /** Orders on their way there now, and the most at once. */
  inFlight: number;
  mostInFlight: number;
  /** Runs as each order reaches the computer, before it is answered. */
  onOrder?: (channel: string) => void;
};

function computer(id: string, addresses?: () => string[]): Computer {
  const workDir = scratchDir(`infinitary-standby-${id}-`);
  return {
    id,
    workDir,
    reach: true,
    asks: [],
    orders: [],
    inFlight: 0,
    mostInFlight: 0,
    keeper: new StandbyKeeper({ workDir, log: () => {}, ...(addresses ? { addresses } : {}) }),
  };
}

function stream(
  at: Home,
  computers: Computer[],
  takeOver?: Pick<
    StandbyStreamHost,
    "speaksTakeOver" | "homeFacts" | "nameOf" | "addressesChanged" | "walkSliceMs"
  >,
) {
  const listeners = new Set<(deviceId: string) => void>();
  let views: StandbyView[] = [];
  let gone = false;
  const underWay = new Set<Promise<unknown>>();
  const stagingDir = join(scratchDir("infinitary-standby-staging-"), "standby-stream");
  const s = new StandbyStream({
    userData: at.userData,
    claudeDir: null,
    stagingDir,
    pagesDatabases: () => [
      { path: "firstmate.db", connection: () => at.db },
      { path: "knowledge/knowledge.db", connection: () => at.knowledge },
    ],
    ask: (deviceId, channel, args) => {
      const asked = (async () => {
        const there = computers.find((each) => each.id === deviceId);
        if (gone || !there?.reach) throw new DeviceOutOfReachError();
        there.asks.push(channel);
        if (there.failing) throw new Error("the computer could not answer");
        // As over the connection: the order and its answer cross as JSON.
        const order = JSON.parse(JSON.stringify(args));
        there.orders.push({ channel, args: order });
        there.onOrder?.(channel);
        there.inFlight += 1;
        there.mostInFlight = Math.max(there.mostInFlight, there.inFlight);
        let answer: unknown;
        try {
          if (
            there.holdFirst &&
            channel !== STANDBY_HELLO_ORDER &&
            channel !== STANDBY_LACKS_ORDER
          ) {
            there.holdFirst = false;
            while (there.inFlight < 2) await new Promise((resolve) => setTimeout(resolve, 5));
          }
          answer = await there.keeper.answer(channel as StandbyOrderChannel, order);
        } finally {
          there.inFlight -= 1;
        }
        if (channel === STANDBY_APPLY_ORDER && there.loseApplyAnswer) {
          there.loseApplyAnswer = false;
          throw new Error("the answer was lost on the way back");
        }
        return JSON.parse(JSON.stringify(answer));
      })();
      underWay.add(asked);
      const landed = () => underWay.delete(asked);
      asked.then(landed, landed);
      return asked;
    },
    inReach: (deviceId) => computers.find((each) => each.id === deviceId)?.reach ?? false,
    speaksCopy: (deviceId) => computers.find((each) => each.id === deviceId)?.reach ?? false,
    speaksPacks: (deviceId) => !computers.find((each) => each.id === deviceId)?.older,
    onReach: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (next) => {
      views = next;
    },
    log: (line) => process.env.STANDBY_DEBUG && console.log(line),
    ...takeOver,
  });
  opened.push({ close: () => s.dispose() });
  return {
    s,
    stagingDir,
    state: (deviceId: string) => {
      if (process.env.STANDBY_DEBUG) console.log(JSON.stringify(views));
      return views.find((view) => view.deviceId === deviceId);
    },
    reach: (there: Computer, reach: boolean) => {
      there.reach = reach;
      for (const listener of listeners) listener(there.id);
    },
    /** The home stops as one that dies does: nothing more reaches a copy once each order under way has landed. */
    stop: async () => {
      gone = true;
      s.dispose();
      await Promise.allSettled([...underWay]);
    },
  };
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const copyOf = (there: Computer) => join(there.workDir, STANDBY_DIR, STANDBY_COPY);

vi.setConfig({ testTimeout: 20_000 });

describe("keeping a copy on other computers", () => {
  it("two copies take a full copy, then each change in order, and every file compares equal after a quiet moment", async () => {
    const at = home();
    const one = computer("one");
    const two = computer("two");
    const { s, state } = stream(at, [one, two]);
    s.start();
    s.name("one", true);
    s.name("two", true);
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync",
    );
    expect(s.named()).toEqual(["one", "two"]);
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));

    for (let index = 0; index < 20; index++)
      seedTask(at.tasks, { id: `task-${index}`, title: `Task ${index}`, status: "queued" });
    at.knowledge.prepare("INSERT INTO notes (text) VALUES (?)").run("the captain likes tea");
    appendFileSync(join(at.userData, "crewmates", "t1", "transcript.jsonl"), '{"line":2}\n');
    mkdirSync(join(at.userData, "crewmates", "t2"), { recursive: true });
    writeFileSync(join(at.userData, "crewmates", "t2", "card.html"), "<p>hello</p>");
    rmSync(join(at.userData, "devices", "devices.json"));
    await s.rescan();
    s.flush();
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync again",
    );
    const expected = recordDigest(at.userData);
    expect(recordDigest(copyOf(one))).toEqual(expected);
    expect(recordDigest(copyOf(two))).toEqual(expected);
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER)).toHaveLength(1);
    // The copy is the work folder's own: nothing lands where a first mate would open it.
    expect(existsSync(join(one.workDir, "firstmate.db"))).toBe(false);
  });

  it("a copy's hello that says where it would answer tells the home's devices once, and again only when it changes", async () => {
    const at = home();
    let said = ["192.168.1.20:7443"];
    const one = computer("one", () => said);
    let told = 0;
    const { s, state, reach } = stream(at, [one], {
      addressesChanged: () => {
        told += 1;
      },
    });
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    expect(s.addresses()).toEqual([["192.168.1.20:7443"]]);
    expect(told).toBe(1);

    // It goes out of reach while the home saves, and says hello again on its return.
    const away = async (save: string) => {
      reach(one, false);
      seedTask(at.tasks, { id: save, title: save, status: "queued" });
      await until(() => state("one")?.state !== "in-sync", "out of reach");
      reach(one, true);
      await until(() => state("one")?.state === "in-sync", "back in sync");
    };
    await away("first-save");
    expect(told).toBe(1);

    said = ["192.168.1.31:7443"];
    await away("second-save");
    expect(told).toBe(2);
    expect(s.addresses()).toEqual([["192.168.1.31:7443"]]);
  });

  it("one save on a quiet home reaches the copy by itself, with nothing asking the stream to look", async () => {
    const at = home();
    const one = computer("one");
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    const before = readStandbyState(one.workDir).seq;
    // The record's main database sits at the data folder's top, whose own watch on a Mac names no write.
    seedTask(at.tasks, { id: "alone", title: "Alone", status: "queued" });
    await until(() => readStandbyState(one.workDir).seq > before, "the save in the copy");
    await until(() => state("one")?.state === "in-sync", "in sync again");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("the home's own write of the list reaches a copy back from away before it reads in sync, though the watch names nothing", async () => {
    const at = home();
    const one = computer("one");
    unwatched();
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    // Going away is a save of the home's own: when that copy is from, in the list every copy holds.
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    reach(one, true);
    await until(() => state("one")?.state === "in-sync", "back in sync");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("a change too large to send inline ahead of a file's change still sends the file's change", async () => {
    const at = home();
    // A record larger than the change, so the home keeps the change rather than sending a full copy.
    at.knowledge.transaction(() => {
      for (let index = 0; index < 3000; index++)
        at.knowledge
          .prepare("INSERT INTO notes (text) VALUES (?)")
          .run(`before-${index}-${"b".repeat(4000)}`);
    })();
    const one = computer("one");
    // A watch's late report of the file, once the copy is back, would send the file's change
    // again on its own and hide one the stream left out behind the big change.
    unwatched();
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    // Away while they happen, so both wait in the stream when it is back, the big change first.
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    // One commit whose pages fill more than an order holds, then a file the first mate wrote.
    at.knowledge.transaction(() => {
      for (let index = 0; index < 1600; index++)
        at.knowledge
          .prepare("INSERT INTO notes (text) VALUES (?)")
          .run(`${index}-${"z".repeat(4000)}`);
    })();
    mkdirSync(join(at.userData, "crewmates", "t3"), { recursive: true });
    writeFileSync(join(at.userData, "crewmates", "t3", "card.html"), "<p>after the big change</p>");
    await s.rescan();
    s.flush();
    reach(one, true);
    await until(() => state("one")?.state === "in-sync", "in sync again");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER)).toHaveLength(1);
  });

  it("an apply whose answer was lost leaves the home no longer sure what the copy holds", async () => {
    const at = home();
    const one = computer("one");
    const card = join(at.userData, "crewmates", "t1", "card.html");
    writeFileSync(card, "<p>first</p>");
    // A watch's late report of the card, once the copy is back, would send it again in an apply
    // whose answer arrives, and the home would know what the copy holds after all.
    unwatched();
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    // The copy takes the new content in one batch, but the home never hears it did.
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    writeFileSync(card, "<p>second</p>");
    await s.rescan();
    s.flush();
    one.loseApplyAnswer = true;
    reach(one, true);
    await until(
      () =>
        readFileSync(join(copyOf(one), "crewmates", "t1", "card.html"), "utf8") === "<p>second</p>",
      "the copy took it",
    );
    await until(() => state("one")?.state === "in-sync", "in sync after the lost answer");
    // Back to what the home last heard the copy held.
    writeFileSync(card, "<p>first</p>");
    await s.rescan();
    s.flush();
    await until(() => state("one")?.state === "in-sync", "in sync again");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("a change the home cannot keep on its disk sends every copy a full copy, never a gap", async () => {
    const at = home();
    const one = computer("one");
    const { s, state, stagingDir } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    chmodSync(join(stagingDir, "log"), 0o500);
    try {
      seedTask(at.tasks, { id: "unkept", title: "Unkept", status: "queued" });
      s.flush();
    } finally {
      chmodSync(join(stagingDir, "log"), 0o700);
    }
    seedTask(at.tasks, { id: "kept", title: "Kept", status: "queued" });
    s.flush();
    await until(
      () => one.asks.filter((ask) => ask === STANDBY_FULL_ORDER).length >= 2,
      "a second full copy",
    );
    await until(() => state("one")?.state === "in-sync", "in sync again");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("a copy whose orders keep failing waits its whole time before the next try, though the home keeps saving", async () => {
    const at = home();
    const one = computer("one");
    one.failing = true;
    const { s } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => one.asks.length === 1, "the first try");
    // A second of saves, each flushed as the first mate's turn ends: none of them is a reason to ask again.
    const end = Date.now() + 1_000;
    for (let index = 0; Date.now() < end; index++) {
      seedTask(at.tasks, { id: `busy-${index}`, title: `Busy ${index}`, status: "queued" });
      s.flush();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(one.asks).toHaveLength(1);
  });

  it("a home that stops without closing still knows, when it starts again, when each copy was last whole", async () => {
    const at = home();
    const one = computer("one");
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    const saved = Date.now();
    seedTask(at.tasks, { id: "later", title: "Later", status: "queued" });
    s.flush();
    await until(
      () => readStandbyState(one.workDir).seq > 0 && state("one")?.state === "in-sync",
      "the save",
    );
    await until(() => (state("one")?.copyAt ?? 0) >= saved, "the copy holds the save");
    await s.rescan();
    // The home is gone without closing this stream; it starts again while the computer is out of reach.
    one.reach = false;
    const again = stream(at, [one]);
    again.s.start();
    await until(() => again.state("one")?.state === "away", "away");
    expect(again.state("one")?.copyAt ?? 0).toBeGreaterThanOrEqual(saved);
  });

  it("a copy that was away catches up from the stream, through logs folded back and begun again", async () => {
    const at = home();
    const one = computer("one");
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    const copyAt = state("one")?.copyAt;
    expect(copyAt).toEqual(expect.any(Number));
    // Enough writes to pass SQLite's own threshold, so the stream folds the log back and it begins again.
    for (let round = 0; round < 6; round++) {
      at.knowledge.transaction(() => {
        for (let index = 0; index < 300; index++)
          at.knowledge
            .prepare("INSERT INTO notes (text) VALUES (?)")
            .run(`${round}-${index}-${"x".repeat(400)}`);
      })();
      s.flush();
    }
    seedTask(at.tasks, { id: "while-away", title: "While away", status: "queued" });
    s.flush();
    expect(readWal(join(at.userData, "knowledge", "knowledge.db-wal"), null).kind).toBe("frames");
    reach(one, true);
    await until(() => state("one")?.state === "in-sync", "caught up");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER)).toHaveLength(1);
    expect(readStandbyState(one.workDir).seq).toBeGreaterThan(0);
  });

  it("a copy further behind than a full copy is large takes a full copy again", async () => {
    const at = home();
    const one = computer("one");
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    // More changed pages than the whole record holds.
    const record = await s.fullCopyBytes();
    let written = 0;
    while (written < record * 2 + 8 * 1024 * 1024) {
      at.knowledge.transaction(() => {
        for (let index = 0; index < 200; index++)
          at.knowledge.prepare("INSERT INTO notes (text) VALUES (?)").run("y".repeat(2000));
      })();
      at.knowledge.prepare("DELETE FROM notes").run();
      written += 200 * 2000;
      s.flush();
    }
    reach(one, true);
    await until(() => state("one")?.state === "in-sync", "in sync after a full copy");
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER).length).toBeGreaterThanOrEqual(2);
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("stopping a copy drops it there, and an apply a restart cut short is finished at start", async () => {
    const at = home();
    const one = computer("one");
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    const kept = readStandbyState(one.workDir);
    // An apply written down and cut short before any file changed: a new keeper finishes it.
    const redo = {
      stream: kept.stream,
      from: kept.seq,
      through: kept.seq + 1,
      at: 1,
      changes: [
        {
          kind: "file",
          seq: kept.seq + 1,
          at: 1,
          path: "crewmates/t9/note.txt",
          sha256: createHash("sha256").update("hi").digest("hex"),
          size: 2,
          data: Buffer.from("hi").toString("base64"),
        },
      ],
    };
    writeFileSync(join(one.workDir, STANDBY_DIR, "redo.json"), JSON.stringify(redo));
    new StandbyKeeper({ workDir: one.workDir, log: () => {} });
    expect(readFileSync(join(copyOf(one), "crewmates", "t9", "note.txt"), "utf8")).toBe("hi");
    expect(readStandbyState(one.workDir).seq).toBe(kept.seq + 1);
    s.name("one", false);
    await until(() => !existsSync(join(one.workDir, STANDBY_DIR)), "the copy dropped");
    expect(s.named()).toEqual([]);
    expect(existsSync(dirname(copyOf(one)))).toBe(false);
  });

  it("a computer that no longer runs work for the home leaves the list, even one whose copy was still to go", async () => {
    const at = home();
    const one = computer("one");
    const { s, state, reach } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    // Stopped while out of reach: its copy is still to go.
    reach(one, false);
    s.name("one", false);
    expect(s.listed()).toEqual(["one"]);
    // Then it is removed, or the first mate moves there: nothing more is asked of it.
    s.forget("one");
    expect(s.listed()).toEqual([]);
    reach(one, true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(one.asks).not.toContain("inf:standby:drop");
  });
});

/** What the home tells a copy taking over needs, as the move reads it on the home (`takeOverFacts`). */
const facts = (at: Home) => ({
  name: "MacBook Pro",
  from: { userData: at.userData, homeDir: "/Users/captain" },
  projects: [
    {
      id: "p1",
      path: "/Users/captain/code/app",
      remotes: [{ name: "origin", url: "https://example.com/captain/app.git" }],
    },
  ],
  signIns: { providers: [{ id: "claude", name: "Claude" }], forges: [] },
  homeNumber: 1,
});

/**
 * A crew's folders as a record holds them: each task's conversation as JSON
 * lines, a card body and an evidence note, a few KB to tens of KB each.
 */
function crewFolders(at: Home, tasks: number): number {
  let files = 0;
  for (let task = 0; task < tasks; task++) {
    const folder = join(at.userData, "crewmates", `task-${task}`);
    mkdirSync(join(folder, "card-bodies"), { recursive: true });
    mkdirSync(join(folder, "evidence"), { recursive: true });
    const lines: string[] = [];
    for (let turn = 0; turn < 10 + (task % 40); turn++)
      lines.push(
        JSON.stringify({
          type: turn % 2 ? "assistant" : "user",
          turn,
          text: `Turn ${turn} of task ${task}: read src/core/standby/stream.ts and ran the standby tests, ${turn * task} passed.`,
        }),
      );
    writeFileSync(join(folder, "transcript.jsonl"), `${lines.join("\n")}\n`);
    writeFileSync(join(folder, "card-bodies", "outcome.html"), `<p>Task ${task} is done.</p>`);
    writeFileSync(join(folder, "evidence", "run.log"), `task ${task}: ok\n`.repeat(20 + task));
    files += 3;
  }
  return files;
}

/** Each order of `channel` the computer heard, as it was asked. */
function ordersOf(there: Computer, channel: string): Record<string, unknown>[] {
  return there.orders
    .filter((order) => order.channel === channel)
    .map((order) => (order.args as Record<string, unknown>[])[0] as Record<string, unknown>);
}

/**
 * INF-7300: starting to keep a copy, at every start of a home that names
 * one, and a full copy's size before one was measured, listed the whole
 * record in one turn. The same walk held a home for 32 s on a large record,
 * and a computer that runs work drops a home that misses a 10 s ping
 * (docs/devices.md, "One numbered stream").
 */
describe("listing the record without holding the home", () => {
  const FILES = 200;

  /** `FILES` small files of one task, and their folder: at a slice of 0 ms a walk takes a turn for each. */
  function manyFiles(at: Home): string {
    const dir = join(at.userData, "crewmates", "t1", "many");
    mkdirSync(dir, { recursive: true });
    for (let index = 0; index < FILES; index++)
      writeFileSync(join(dir, `${index}.jsonl`), '{"line":1}\n');
    return dir;
  }

  /** How many of the files in `dir` the walk measured before the process's next turn. */
  function measuredBeforeNextTurn(dir: string): () => number | undefined {
    let measured = 0;
    measuring.seen = (path) => {
      if (path.startsWith(dir)) measured += 1;
    };
    let before: number | undefined;
    setImmediate(() => {
      before = measured;
    });
    return () => before;
  }

  it("starting to keep a copy gives the turn back while it lists the record", async () => {
    const at = home();
    const dir = manyFiles(at);
    const one = computer("one");
    const { s, state } = stream(at, [one], { walkSliceMs: 0 });
    s.start();
    const measured = measuredBeforeNextTurn(dir);
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    expect(measured()).toBeLessThan(FILES);
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("a home that starts with a copy named gives the turn back while it lists the record", async () => {
    const at = home();
    const dir = manyFiles(at);
    const one = computer("one");
    const first = stream(at, [one]);
    first.s.start();
    first.s.name("one", true);
    await until(() => first.state("one")?.state === "in-sync", "in sync");
    await first.stop();
    const again = stream(at, [one], { walkSliceMs: 0 });
    const measured = measuredBeforeNextTurn(dir);
    again.s.start();
    await until(() => again.state("one")?.state === "in-sync", "in sync again");
    expect(measured()).toBeLessThan(FILES);
  });

  it("a full copy's size, before one was measured, is read without holding the home", async () => {
    const at = home();
    const dir = manyFiles(at);
    const { s } = stream(at, [], { walkSliceMs: 0 });
    const measured = measuredBeforeNextTurn(dir);
    const bytes = await s.fullCopyBytes();
    expect(measured()).toBeLessThan(FILES);
    measuring.seen = null;
    expect(bytes).toBe(
      listRecord(at.userData, null, { kinds: false }).reduce((sum, entry) => sum + entry.size, 0),
    );
  });

  it("a look asked for while the record is still being listed sends nothing that did not change", async () => {
    const at = home();
    manyFiles(at);
    const one = computer("one");
    unwatched();
    const { s, state } = stream(at, [one], { walkSliceMs: 0 });
    s.start();
    s.name("one", true);
    await s.rescan();
    s.flush();
    await until(() => state("one")?.state === "in-sync", "in sync");
    await s.rescan();
    s.flush();
    await until(() => state("one")?.state === "in-sync", "in sync after the look");
    expect(one.asks.filter((ask) => ask === STANDBY_APPLY_ORDER)).toEqual([]);
    writeFileSync(join(at.userData, "crewmates", "t1", "many", "0.jsonl"), '{"line":2}\n');
    await s.rescan();
    s.flush();
    await until(() => state("one")?.state === "in-sync", "in sync after the change");
    expect(one.asks.filter((ask) => ask === STANDBY_APPLY_ORDER)).toHaveLength(1);
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });
});

describe("a full copy's files in packs", () => {
  // docs/devices.md, "A full copy": the files a copy lacks cross many to an
  // order and several orders at once, so a first copy of a record of many
  // small files pays the round trip once for many files (INF-9988, part copy-packs).
  it("a record of many small files crosses in a few packs on their way at once, and the copy compares equal", async () => {
    const at = home();
    const crew = crewFolders(at, 400);
    // A long conversation crosses in compressed pieces of its own.
    const long = join(at.userData, "crewmates", "task-0", "long.jsonl");
    writeFileSync(long, '{"type":"assistant","text":"a long answer"}\n'.repeat(250_000));
    const one = computer("one");
    one.holdFirst = true;
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));

    const packs = ordersOf(one, STANDBY_PACK_ORDER);
    const packed = packs.flatMap((order) => (order.files as { path: string }[] | undefined) ?? []);
    // Every crew file lacking there crossed in a pack, and no order crossed alone per file.
    expect(packed.filter((file) => file.path.startsWith("crewmates/task-")).length).toBe(crew);
    expect(packs.filter((order) => order.files).length).toBeLessThan(crew / 100);
    expect(ordersOf(one, STANDBY_PIECE_ORDER)).toEqual([]);
    expect(one.mostInFlight).toBeGreaterThan(1);
    const pieces = packs.filter((order) => order.piece);
    expect(pieces.length).toBeGreaterThanOrEqual(Math.ceil(statSync(long).size / PACK_BYTES));
    expect(pieces.every((order) => order.deflated)).toBe(true);
    expect(pieces.reduce((sum, order) => sum + String(order.data).length, 0)).toBeLessThan(
      statSync(long).size / 10,
    );
  });

  it("a copy whose version is from before packs takes its full copy in pieces, and compares equal", async () => {
    const at = home();
    crewFolders(at, 20);
    const one = computer("one");
    one.older = true;
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
    expect(ordersOf(one, STANDBY_PACK_ORDER)).toEqual([]);
    expect(ordersOf(one, STANDBY_PIECE_ORDER).length).toBeGreaterThan(60);
  });

  it("a file written after the copy listed it crosses whole as it was read, under the hash the full copy names", async () => {
    const at = home();
    crewFolders(at, 5);
    const transcript = join(at.userData, "crewmates", "task-3", "transcript.jsonl");
    const one = computer("one");
    unwatched();
    one.onOrder = (channel) => {
      if (channel !== STANDBY_LACKS_ORDER) return;
      one.onOrder = undefined;
      appendFileSync(transcript, '{"type":"user","text":"one more turn"}\n');
    };
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    const now = readFileSync(transcript);
    const sha256 = createHash("sha256").update(now).digest("hex");
    const named = ordersOf(one, STANDBY_FULL_ORDER)
      .flatMap((order) => order.files as { path: string; size: number; sha256: string }[])
      .find((file) => file.path === "crewmates/task-3/transcript.jsonl");
    expect(named).toEqual({ path: "crewmates/task-3/transcript.jsonl", size: now.length, sha256 });
    expect(readFileSync(join(copyOf(one), "crewmates", "task-3", "transcript.jsonl"))).toEqual(now);
    // The first full copy took: none was refused and taken again.
    expect(one.asks.filter((ask) => ask === STANDBY_HELLO_ORDER)).toHaveLength(1);
  });

  it("a pack with one file not as its hash says is refused whole, and the copy keeps none of it", async () => {
    const there = computer("one");
    const first = Buffer.from('{"type":"user","text":"first"}\n');
    const second = Buffer.from('{"type":"user","text":"second"}\n');
    const files = [
      { path: "crewmates/t1/a.jsonl", size: first.length, sha256: sha256Of(first) },
      { path: "crewmates/t1/b.jsonl", size: second.length, sha256: sha256Of(second) },
    ];
    const altered = Buffer.concat([
      first,
      Buffer.from(second.toString().replace("second", "secont")),
    ]);
    await expect(
      there.keeper.answer(STANDBY_PACK_ORDER, [{ files, ...(await packBytes(altered)) }]),
    ).rejects.toThrow("crewmates/t1/b.jsonl did not arrive whole.");
    const lacks = await there.keeper.answer(STANDBY_LACKS_ORDER, [{ files }]);
    expect(lacks).toEqual({ lacks: [0, 1] });
    const whole = Buffer.concat([first, second]);
    expect(
      await there.keeper.answer(STANDBY_PACK_ORDER, [{ files, ...(await packBytes(whole)) }]),
    ).toEqual({ kept: 2 });
    expect(await there.keeper.answer(STANDBY_LACKS_ORDER, [{ files }])).toEqual({ lacks: [] });
  });

  it("a pack's blob that a restart found cut short is read again and asked for, never put in the copy", async () => {
    // A pack's blobs are not flushed to disk as they are written, so a power
    // cut may leave one shorter than its name says (docs/devices.md, "A full copy").
    const there = computer("one");
    const bytes = Buffer.from('{"type":"assistant","text":"kept before the cut"}\n');
    const files = [{ path: "crewmates/t1/a.jsonl", size: bytes.length, sha256: sha256Of(bytes) }];
    await there.keeper.answer(STANDBY_PACK_ORDER, [{ files, ...(await packBytes(bytes)) }]);
    const blob = join(there.workDir, STANDBY_DIR, "blobs", sha256Of(bytes));
    writeFileSync(blob, bytes.subarray(0, 10));
    const restarted = new StandbyKeeper({ workDir: there.workDir, log: () => {} });
    expect(await restarted.answer(STANDBY_LACKS_ORDER, [{ files }])).toEqual({ lacks: [0] });
    expect(existsSync(blob)).toBe(false);
  });
});

describe("a full copy of a database larger than one read holds", () => {
  // INF-13021: a home's firstmate.db of 3.4 GB failed every full copy with
  // "Out of memory": SQLite holds no database over 2 GiB in one allocation,
  // and Node reads no file over 2 GiB whole (docs/devices.md, "A full copy").
  afterEach(() => vi.restoreAllMocks());

  it("a database SQLite refuses to hold whole in memory still reaches the copy, in one full copy", async () => {
    // SQLite refuses only past 2 GiB, more than a test writes on every change,
    // so here it refuses every database, with the error it gave the home.
    vi.spyOn(Database.prototype, "serialize").mockImplementation(() => {
      throw new Error("Out of memory");
    });
    const at = home();
    at.knowledge
      .prepare("INSERT INTO notes (text) VALUES (?)")
      .run("the captain keeps a copy on the Mac mini");
    seedTask(at.tasks, { id: "task-1", title: "Task 1", status: "queued" });
    const one = computer("one");
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => state("one")?.state === "in-sync", "in sync");
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER)).toHaveLength(1);
  });

  it("a database copied over many turns reaches the copy as of the change its full copy names, though the home saves meanwhile", async () => {
    const at = home();
    const note = at.knowledge.prepare("INSERT INTO notes (text) VALUES (?)");
    // About 16 MB, so its copy takes several of the home's turns.
    at.knowledge.transaction(() => {
      for (let index = 0; index < 4_000; index++)
        note.run(
          `Note ${index}: ${"what the captain told the first mate about the project. ".repeat(70)}`,
        );
    })();
    const pages = Number(at.knowledge.pragma("page_count", { simple: true }));
    const pageSize = Number(at.knowledge.pragma("page_size", { simple: true }));
    expect(pages * pageSize).toBeGreaterThan(3 * 4 * 1024 * 1024);
    const meanwhile = "saved while the full copy was taken";
    let saving = false;
    let saved = 0;
    const save = () => {
      if (!saving) return;
      note.run(meanwhile);
      saved += 1;
      setImmediate(save);
    };
    // From the turn the full copy starts copying a database until the copy is asked what it lacks.
    const backup = Database.prototype.backup;
    vi.spyOn(Database.prototype, "backup").mockImplementation(function (
      this: Database.Database,
      ...args: Parameters<Database.Database["backup"]>
    ) {
      if (!saving && saved === 0) {
        saving = true;
        setImmediate(save);
      }
      return backup.apply(this, args);
    });
    const one = computer("one");
    let asFullCopy: { integrity: unknown; notes: number; meanwhile: number } | null = null;
    one.onOrder = (channel) => {
      if (channel === STANDBY_LACKS_ORDER) saving = false;
      if (channel !== STANDBY_APPLY_ORDER || asFullCopy) return;
      // The copy as its full copy left it, before the first change after it.
      const read = join(scratchDir("infinitary-standby-full-read-"), "knowledge.db");
      copyFileSync(join(copyOf(one), "knowledge", "knowledge.db"), read);
      const db = new Database(read, { readonly: true });
      try {
        const count = (where: string, value: string) =>
          db.prepare(`SELECT count(*) FROM notes WHERE ${where}`).pluck().get(value) as number;
        asFullCopy = {
          integrity: db.pragma("integrity_check", { simple: true }),
          notes: count("text LIKE ?", "Note %"),
          meanwhile: count("text = ?", meanwhile),
        };
      } finally {
        db.close();
      }
    };
    const { s, state } = stream(at, [one]);
    s.start();
    s.name("one", true);
    await until(() => asFullCopy !== null && state("one")?.state === "in-sync", "in sync");
    expect(saved).toBeGreaterThan(1);
    expect(asFullCopy).toEqual({ integrity: "ok", notes: 4_000, meanwhile: 0 });
    expect(one.asks.filter((ask) => ask === STANDBY_FULL_ORDER)).toHaveLength(1);
    expect(recordDigest(copyOf(one))).toEqual(recordDigest(at.userData));
  });

  it("a blob larger than Node reads whole is kept once its last piece arrives", async () => {
    const there = computer("one");
    // 2 GiB and one page; the pieces between the first and the last are
    // zeros the file never stores, so the test writes almost nothing to disk.
    const size = 2 ** 31 + 4096;
    const first = Buffer.from("SQLite format 3\0");
    const last = Buffer.alloc(4096, 7);
    const hash = createHash("sha256").update(first);
    const zeros = Buffer.alloc(64 * 1024 * 1024);
    for (let at = first.length; at < size - last.length; at += zeros.length)
      hash.update(zeros.subarray(0, Math.min(zeros.length, size - last.length - at)));
    const sha256 = hash.update(last).digest("hex");
    const piece = async (offset: number, data: Buffer) =>
      there.keeper.answer(STANDBY_PACK_ORDER, [
        { piece: { sha256, size, offset }, ...(await packBytes(data)) },
      ]);
    expect(await piece(0, first)).toEqual({ kept: 0 });
    expect(await piece(size - last.length, last)).toEqual({ kept: 1 });
    expect(statSync(join(there.workDir, STANDBY_DIR, "blobs", sha256)).size).toBe(size);
  });
});

describe("a file that only grew", () => {
  // docs/devices.md, "One numbered stream": the home keeps what each copy
  // holds of a file as its size and hash alone, so a file that grew after
  // its full copy is told from its start read once more, then from its end.
  it("sends each copy only what a file added, again and again, and nothing for one touched but unchanged", async () => {
    const at = home();
    const transcript = join(at.userData, "crewmates", "t1", "transcript.jsonl");
    const one = computer("one");
    const two = computer("two");
    unwatched();
    const { s, state } = stream(at, [one, two]);
    s.start();
    s.name("one", true);
    s.name("two", true);
    const looked = async () => {
      await s.rescan();
      s.flush();
      await until(
        () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
        "in sync",
      );
    };
    await looked();
    const changesOf = (there: Computer) =>
      ordersOf(there, STANDBY_APPLY_ORDER)
        .flatMap((order) => order.changes as StandbyChange[])
        .filter((change) => change.path === "crewmates/t1/transcript.jsonl");

    for (const line of ['{"line":2}\n', '{"line":3}\n']) {
      const offset = statSync(transcript).size;
      appendFileSync(transcript, line);
      await looked();
      for (const there of [one, two])
        expect(changesOf(there).at(-1)).toMatchObject({
          kind: "append",
          offset,
          data: Buffer.from(line).toString("base64"),
        });
    }
    expect(changesOf(one)).toHaveLength(2);

    // Touched with its bytes the same: each copy's hash of it is still known.
    const applied = ordersOf(one, STANDBY_APPLY_ORDER).length;
    const later = new Date(Date.now() + 5_000);
    utimesSync(transcript, later, later);
    await looked();
    expect(ordersOf(one, STANDBY_APPLY_ORDER).length).toBeGreaterThan(applied);
    expect(changesOf(one)).toHaveLength(2);
    expect(changesOf(two)).toHaveLength(2);

    writeFileSync(transcript, '{"line":"written anew"}\n'.repeat(3));
    await looked();
    for (const there of [one, two]) expect(changesOf(there).at(-1)?.kind).toBe("file");
    const expected = recordDigest(at.userData);
    expect(recordDigest(copyOf(one))).toEqual(expected);
    expect(recordDigest(copyOf(two))).toEqual(expected);
  });
});

describe("taking over from a copy", () => {
  // Intent: the plan's "The home tells standbys in reach before a merge, a push or a secret use".
  it("the home's wait before an act ends once each copy in reach holds the record so far, and a copy out of reach holds nothing up", async () => {
    const at = home();
    const one = computer("one");
    const two = computer("two");
    const { s, state, reach } = stream(at, [one, two]);
    s.start();
    s.name("one", true);
    s.name("two", true);
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync",
    );

    seedTask(at.tasks, { id: "merged", title: "Merged just now", status: "queued" });
    await s.settled();
    // Read straight after the wait: the copy already holds the change the act follows.
    const copy = new Database(join(copyOf(one), "firstmate.db"), { readonly: true });
    expect(copy.prepare("SELECT title FROM tasks WHERE id = ?").get("merged")).toEqual({
      title: "Merged just now",
    });
    copy.close();

    reach(two, false);
    seedTask(at.tasks, { id: "pushed", title: "Pushed while two slept", status: "queued" });
    await s.settled();
    const after = new Database(join(copyOf(one), "firstmate.db"), { readonly: true });
    expect(after.prepare("SELECT title FROM tasks WHERE id = ?").get("pushed")).toEqual({
      title: "Pushed while two slept",
    });
    after.close();
  });

  // Intent: the plan's "home dies" journey, on the copy's side: the captain's ask, and nothing without it.
  it("a copy lays its record out as a move's files with the next home number once asked, and refuses while the home answers", async () => {
    const at = home();
    const one = computer("one");
    const two = computer("two");
    const { s, state } = stream(at, [one, two], {
      speaksTakeOver: () => true,
      homeFacts: async () => facts(at),
      nameOf: (deviceId) => (deviceId === "one" ? "Mac mini" : "Mac Studio"),
    });
    s.start();
    s.name("one", true);
    s.name("two", true);
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync",
    );
    // The names the captain chose (docs/devices.md, "A name the person chooses"), kept with the record.
    writeFileSync(
      join(at.userData, "devices", "names.json"),
      `${JSON.stringify({ version: 1, devices: { one: "Build box", two: "Render box" }, own: "Desk" })}\n`,
    );
    seedTask(at.tasks, { id: "last", title: "The last change before it died", status: "queued" });
    await s.settled();
    await until(() => existsSync(join(one.workDir, STANDBY_DIR, "home.json")), "told the home");
    await until(() => existsSync(join(copyOf(one), "devices", "names.json")), "the names kept");

    let homeAnswers = true;
    let firstMateHere = false;
    const arrived: { move: string; homeNumber: number; manifestSha256: string }[] = [];
    const started: number[] = [];
    const filesDir = scratchDir("infinitary-standby-take-over-");
    const here = new TakeOverHere({
      workDir: one.workDir,
      own: async () => ({ deviceId: "one", name: "Mac mini" }),
      homeNumber: () => 1,
      inReach: () => homeAnswers,
      firstMateHere: async () => firstMateHere,
      filesOf: (move) => join(filesDir, move, "files"),
      arrive: async (order) => {
        arrived.push(order);
        return { addresses: ["192.168.1.20:7443"] };
      },
      started: (_addresses, homeNumber) => started.push(homeNumber),
      log: () => {},
    });
    opened.push({ close: () => here.dispose() });

    // The ask is there before the watch starts, which reads it at once.
    const asked = "1d7c3a8e-2f4b-4c6d-8e9f-0a1b2c3d4e5f";
    writeTakeOverAsk(one.workDir, { version: 1, id: asked, at: Date.now() });
    here.start();
    await until(() => readTakeOverAnswer(one.workDir)?.state === "refused", "refused");
    expect(arrived).toEqual([]);

    // The home went quiet, but a first mate of its own answers here: taking
    // over would start a second one (docs/devices.md, "Runs your first mate"
    // is on for exactly one computer).
    homeAnswers = false;
    firstMateHere = true;
    const second = "3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9";
    writeTakeOverAsk(one.workDir, { version: 1, id: second, at: Date.now() });
    await until(
      () =>
        readTakeOverAnswer(one.workDir)?.id === second &&
        readTakeOverAnswer(one.workDir)?.state === "refused",
      "refused for the first mate here",
    );
    expect(readTakeOverAnswer(one.workDir)?.text).toBe(
      "A first mate of its own already runs on this computer, so nothing is taken over. Quit Infinitary here first, then take over again.",
    );
    expect(arrived).toEqual([]);

    // That first mate quit; the captain asks again.
    firstMateHere = false;
    const taking = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
    writeTakeOverAsk(one.workDir, { version: 1, id: taking, at: Date.now() });
    await until(() => readTakeOverAnswer(one.workDir)?.state === "started", "started");
    expect(arrived).toHaveLength(1);
    expect(arrived[0]?.homeNumber).toBe(2);
    expect(started).toEqual([2]);
    const files = join(filesDir, taking, "files");
    const laid = new Database(join(files, "firstmate.db"), { readonly: true });
    expect(laid.prepare("SELECT title FROM tasks WHERE id = ?").get("last")).toEqual({
      title: "The last change before it died",
    });
    laid.close();
    expect(readTakeOver(files)).toMatchObject({ id: taking, homeNumber: 2, deviceId: "one" });
    const standbys = JSON.parse(readFileSync(join(files, "devices", "standbys.json"), "utf8"));
    expect(standbys.standbys.map((each: { deviceId: string }) => each.deviceId)).toEqual(["two"]);
    // The copy's chosen name becomes its own; the old home kept no way back, so its name goes nowhere.
    expect(JSON.parse(readFileSync(join(files, "devices", "names.json"), "utf8"))).toEqual({
      version: 1,
      devices: { one: "Build box", two: "Render box" },
      own: "Build box",
    });
    const manifest = JSON.parse(readFileSync(join(files, HOME_MOVE_MANIFEST), "utf8"));
    expect(manifest.projects).toEqual(facts(at).projects);
    expect(manifest.name).toBe("MacBook Pro");
    // The copy itself stays as it was.
    expect(existsSync(join(copyOf(one), "devices", "take-over.json"))).toBe(false);
  });

  // Intent: INF-4207 piece 9, the phone takes over: what the copy tells a phone, and the phone's
  // confirmed ask taken up as the copy's own window's is, once.
  it("a phone hears what Take over rests on there, and its ask takes over once, refused while the home answers", async () => {
    const at = home();
    const one = computer("one");
    const two = computer("two");
    const { s, state } = stream(at, [one, two], {
      speaksTakeOver: () => true,
      homeFacts: async () => facts(at),
      nameOf: (deviceId) => (deviceId === "one" ? "Mac mini" : "Mac Studio"),
    });
    s.start();
    s.name("one", true);
    s.name("two", true);
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync",
    );
    await s.settled();
    await until(() => existsSync(join(one.workDir, STANDBY_DIR, "home.json")), "told the home");

    let homeAnswers = true;
    const arrived: string[] = [];
    const filesDir = scratchDir("infinitary-standby-phone-");
    const here = new TakeOverHere({
      workDir: one.workDir,
      own: async () => ({ deviceId: "one", name: "Mac mini" }),
      homeNumber: () => 1,
      inReach: () => homeAnswers,
      firstMateHere: async () => false,
      filesOf: (move) => join(filesDir, move, "files"),
      arrive: async (order) => {
        arrived.push(order.move);
        return { addresses: ["192.168.1.20:7443"] };
      },
      started: () => {},
      log: () => {},
      lookMs: 20,
    });
    opened.push({ close: () => here.dispose() });
    here.start();
    const offer = () =>
      phoneOffer({
        workDir: one.workDir,
        deviceId: "one",
        home: {
          contact: homeAnswers ? "in-reach" : "lost",
          heardAt: 1_763_000_000_000,
          slept: true,
        },
        homeNumber: 1,
      });

    const before = offer();
    expect(before.copyAt).toBe(readStandbyState(one.workDir).at);
    expect(before.home).toEqual({
      name: "MacBook Pro",
      contact: "in-reach",
      heardAt: 1_763_000_000_000,
      // A home still answering said no goodbye that holds.
      slept: false,
    });
    expect(before.copies.map((each) => each.name)).toEqual(["Mac Studio"]);
    expect(before.ready).toBe(true);
    expect(before.asked).toBeNull();

    const look = () => here.look();
    const refused = await askTakeOver(one.workDir, "5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f", {
      look,
      lookMs: 20,
    });
    expect(refused.state).toBe("refused");
    expect(arrived).toEqual([]);

    homeAnswers = false;
    expect(offer().home).toMatchObject({ contact: "lost", slept: true });
    const id = "7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b";
    expect(await askTakeOver(one.workDir, id, { look, lookMs: 20 })).toMatchObject({
      state: "started",
    });
    // The same ask again, as after a dropped link, is answered and takes over nothing more.
    expect(await askTakeOver(one.workDir, id, { look, lookMs: 20 })).toMatchObject({
      state: "started",
    });
    expect(arrived).toEqual([id]);
    expect(offer().asked?.state).toBe("started");
  });

  it("a copy behind another brings in the newer copy before it starts, and refuses once another copy heard a takeover", async () => {
    const at = home();
    const one = computer("one");
    const two = computer("two");
    const { s, state, reach, stop } = stream(at, [one, two], {
      speaksTakeOver: () => true,
      homeFacts: async () => facts(at),
      nameOf: (deviceId) => (deviceId === "one" ? "Mac mini" : "Mac Studio"),
    });
    s.start();
    s.name("one", true);
    s.name("two", true);
    await until(
      () => state("one")?.state === "in-sync" && state("two")?.state === "in-sync",
      "in sync",
    );
    await until(() => existsSync(join(one.workDir, STANDBY_DIR, "home.json")), "told the home");
    // One copy stops hearing the home; the home saves more, which only the other copy holds.
    reach(one, false);
    await until(() => state("one")?.state === "away", "away");
    seedTask(at.tasks, {
      id: "later",
      title: "Saved while the Mac mini was away",
      status: "queued",
    });
    await s.settled();
    await until(
      () => readStandbyState(two.workDir).seq > readStandbyState(one.workDir).seq,
      "ahead",
    );
    // Then the home dies, so nothing moves the other copy while it is read
    // from. A live home would: a watch on a Mac names writes a second or
    // more late, writes from before the watch began among them, and the
    // home sends each as a change.
    await stop();

    // The other copy answers as its link would, the orders and answers crossing as JSON.
    let twoHeard = 2;
    const own = createKeyIdentity("Firstmate device");
    const twoPeers = new StandbyPeers({
      workDir: two.workDir,
      own: { deviceId: "two", key: own.key, cert: own.cert },
      hosts: () => [],
      port: 0,
      homeNumber: () => twoHeard,
      log: () => {},
    });
    opened.push({ close: () => twoPeers.stop() });
    const filesDir = scratchDir("infinitary-standby-take-over-");
    const here = new TakeOverHere({
      workDir: one.workDir,
      own: async () => ({ deviceId: "one", name: "Mac mini" }),
      homeNumber: () => 1,
      inReach: () => false,
      firstMateHere: async () => false,
      filesOf: (move) => join(filesDir, move, "files"),
      arrive: async () => ({ addresses: ["192.168.1.20:7443"] }),
      started: () => {},
      copies: {
        inReach: () => [{ deviceId: "two", name: "Mac Studio", gathers: true }],
        ask: async (_deviceId, channel, args) =>
          JSON.parse(
            JSON.stringify(await twoPeers.answerCopy(channel, JSON.parse(JSON.stringify(args)))),
          ),
      },
      log: () => {},
    });
    opened.push({ close: () => here.dispose() });

    // The other copy heard home number 2: another computer took over already.
    // The ask is there before the watch starts, which reads it at once: a
    // write in the same moment as the watch starts may come before the
    // system reports changes.
    const refused = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
    writeTakeOverAsk(one.workDir, { version: 1, id: refused, at: Date.now() });
    here.start();
    await until(() => readTakeOverAnswer(one.workDir)?.state === "refused", "refused");
    expect(readTakeOverAnswer(one.workDir)?.text).toContain("already took over");

    twoHeard = 1;
    const taking = "3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f";
    writeTakeOverAsk(one.workDir, { version: 1, id: taking, at: Date.now() });
    await until(() => {
      const answer = readTakeOverAnswer(one.workDir);
      return answer?.id === taking && answer.state !== "running";
    }, "answered");
    expect(readTakeOverAnswer(one.workDir)).toMatchObject({ state: "started" });
    expect(readTakeOverAnswer(one.workDir)?.text).toContain("Mac Studio");
    const files = join(filesDir, taking, "files");
    const laid = new Database(join(files, "firstmate.db"), { readonly: true });
    expect(laid.prepare("SELECT title FROM tasks WHERE id = ?").get("later")).toEqual({
      title: "Saved while the Mac mini was away",
    });
    laid.close();
    expect(readTakeOver(files)?.seq).toBe(readStandbyState(two.workDir).seq);
    // This computer's own copy stays as it was.
    const kept = new Database(join(copyOf(one), "firstmate.db"), { readonly: true });
    expect(kept.prepare("SELECT title FROM tasks WHERE id = ?").get("later")).toBeUndefined();
    kept.close();
  });

  it("a takeover a restart cut short is settled or undone at start and answered, so the next ask is taken up", async () => {
    const one = computer("one");
    const filesDir = scratchDir("infinitary-standby-cut-short-");
    const started: { addresses: string[]; homeNumber: number }[] = [];
    const recovered: string[] = [];
    let recovers: { addresses: string[]; homeNumber: number } | null = null;
    const policy = new AbortController();
    const takeOverHere = () => {
      const here = new TakeOverHere({
        workDir: one.workDir,
        own: async () => ({ deviceId: "one", name: "Mac mini" }),
        homeNumber: () => 1,
        // The home is out of reach, and this computer keeps no copy: a fresh ask is refused.
        inReach: () => false,
        firstMateHere: async () => false,
        filesOf: (move) => join(filesDir, move, "files"),
        arrive: async () => ({ addresses: [] }),
        remoteAccessSignal: () => policy.signal,
        recover: async (move) => {
          recovered.push(move);
          if (recovers) policy.abort(new Error("Remote access turned off"));
          return recovers;
        },
        started: (addresses, homeNumber) => started.push({ addresses, homeNumber }),
        log: () => {},
      });
      opened.push({ close: () => here.dispose() });
      return here;
    };
    // The work stopped while it answered running, its laid-out files left behind.
    const cut = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
    writeTakeOverAsk(one.workDir, { version: 1, id: cut, at: Date.now() });
    writeFileSync(
      join(one.workDir, TAKE_OVER_ANSWER),
      `${JSON.stringify({ version: 1, id: cut, state: "running", text: TAKE_OVER_WORDS.running })}\n`,
    );
    mkdirSync(join(filesDir, cut, "files"), { recursive: true });
    const first = takeOverHere();
    first.start();
    await until(() => readTakeOverAnswer(one.workDir)?.state === "refused", "undone");
    expect(readTakeOverAnswer(one.workDir)?.text).toBe(TAKE_OVER_WORDS.cutShort);
    expect(recovered).toEqual([cut]);
    expect(existsSync(join(filesDir, cut))).toBe(false);
    expect(started).toEqual([]);

    // The captain asks again: the new ask is taken up, not held behind the old one.
    const again = "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928";
    writeTakeOverAsk(one.workDir, { version: 1, id: again, at: Date.now() });
    await until(() => readTakeOverAnswer(one.workDir)?.id === again, "answered again");
    expect(readTakeOverAnswer(one.workDir)?.text).toBe(TAKE_OVER_WORDS.noCopy);

    // One whose first mate was in place when the work stopped is kept, with the number it took.
    const kept = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
    writeTakeOverAsk(one.workDir, { version: 1, id: kept, at: Date.now() });
    await until(() => readTakeOverAnswer(one.workDir)?.id === kept, "answered");
    // The work stops mid-takeover, and starts again.
    first.dispose();
    writeFileSync(
      join(one.workDir, TAKE_OVER_ANSWER),
      `${JSON.stringify({ version: 1, id: kept, state: "running", text: TAKE_OVER_WORDS.running })}\n`,
    );
    recovers = { addresses: ["192.168.1.20:7443"], homeNumber: 2 };
    takeOverHere().start();
    await until(() => readTakeOverAnswer(one.workDir)?.state === "started", "settled");
    expect(started).toEqual([{ addresses: ["192.168.1.20:7443"], homeNumber: 2 }]);
  });
});
