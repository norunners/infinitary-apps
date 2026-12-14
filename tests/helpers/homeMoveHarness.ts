/**
 * Both homes of a first mate move as the app wires them, for the move's own
 * tests: the old home's record with a started task and a project, the
 * destination that runs work, and the two joined as the connection joins them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomeMoveOrderChannel, HomeMoveProgress } from "@shared/homeMove";
import { vi } from "vitest";
import {
  type HandOverHost,
  HOME_ARRIVING_DIR,
  IncomingHomeMove,
} from "../../src/core/homeMove/arriving";
import {
  type HomeHandOver,
  OutgoingHomeMove,
  type OutgoingHost,
} from "../../src/core/homeMove/outgoing";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "./scratchDirs";

export const VERSION = "0.8.0-alpha.600";

/** The pin of the key the destination joined with, as the old home keeps it. */
export const MINI_PIN = "pin-of-the-mini";

/**
 * A destination's reach listener that listens at every address it offers
 * (`home-move-reach`), for the tests whose network is not what they check;
 * the reach check's own tests dial a real listener (`reach.test.ts`).
 */
export function listensEverywhere(addresses: () => string[]) {
  return {
    answer: async () => ({ addresses: addresses().map((address) => ({ address })) }),
    close: () => {},
  };
}

export function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/**
 * The old home's record as the app writes it: a migrated database holding a
 * started task and a project outside the data folder, a project repository
 * with a branch and a remote, and a conversation file of a crewmate's.
 */
export function oldHome() {
  const root = scratchDir("infinitary-home-move-old-");
  const userData = join(root, "data");
  const homeDir = join(root, "home");
  const project = join(root, "code", "website");
  mkdirSync(project, { recursive: true });
  sh(project, "init", "-q", "-b", "main");
  sh(project, "config", "user.email", "test@example.com");
  sh(project, "config", "user.name", "Test");
  writeFileSync(join(project, "README.md"), "website\n");
  sh(project, "add", ".");
  sh(project, "commit", "-q", "-m", "first");
  sh(project, "branch", "fm/task-1");
  sh(project, "remote", "add", "origin", "https://example.com/acme/website.git");
  const db = openDatabase(userData);
  db.prepare(
    "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, delivery, autonomy, rigor, kind) VALUES ('r1', ?, 'website', 1, 'adopt', NULL, 'direct-pr', 0, 'standard', 'project')",
  ).run(project);
  const tasks = new TaskService({ db, now: () => 5_000 });
  const task = seedTask(tasks, { id: "task-1", title: "Fix the footer", status: "idle" });
  db.close();
  mkdirSync(join(userData, "crewmates", "task-1", "sessions"), { recursive: true });
  writeFileSync(join(userData, "crewmates", "task-1", "sessions", "one.jsonl"), '{"a":1}\n');
  mkdirSync(join(userData, "devices"), { recursive: true });
  writeFileSync(join(userData, "devices", "devices.json"), "[]\n");
  return { userData, homeDir, project, key: task.key };
}

/** A disk with a terabyte free, so no test reads the room on the disk it runs on. */
export const ROOMY = 1024 ** 4;

export const GB = 1024 ** 3;

/** The destination: a computer that runs work, its app's data folder beside its work folder. */
export function destination(
  startHome?: (signal?: AbortSignal) => Promise<boolean>,
  free: () => number = () => ROOMY,
  remoteAccessSignal?: () => AbortSignal,
  /** The work service whose work the arrive hands over, given the destination's data folder. */
  handOver?: (homeData: string) => HandOverHost,
) {
  const root = scratchDir("infinitary-home-move-new-");
  const homeData = join(root, "data");
  const homeDir = join(root, "home");
  mkdirSync(join(homeData, "work"), { recursive: true });
  const started: string[] = [];
  const incomingAt = (start = startHome) =>
    new IncomingHomeMove({
      homeData,
      remoteAccessSignal,
      arrivingDir: join(homeData, "work", HOME_ARRIVING_DIR),
      homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => ["192.168.1.30:47213"],
      reach: listensEverywhere(() => ["192.168.1.30:47213"]),
      background: true,
      free,
      startHome:
        start ??
        (async () => {
          started.push(homeData);
          return true;
        }),
      ...(handOver ? { handOver: handOver(homeData) } : {}),
      log: () => {},
    });
  return { root, homeData, homeDir, incoming: incomingAt(), incomingAt, started } as {
    root: string;
    homeData: string;
    homeDir: string;
    incoming: IncomingHomeMove;
    incomingAt: typeof incomingAt;
    started: string[];
  };
}

/** The destination's own first mate's record and its window's grant, which a move sets aside. */
export function ownRecord(to: ReturnType<typeof destination>) {
  writeFileSync(join(to.homeData, "firstmate.db"), "the mini's own record");
  mkdirSync(join(to.homeData, "joined"), { recursive: true });
  writeFileSync(join(to.homeData, "joined", "grant.json"), "the mini's own grant");
}

export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return execFileSync("find", [".", "-type", "f"], { cwd: dir, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .sort();
}

/** Both sides joined as the connection joins them: every order and answer crosses as JSON. */
export function move(
  old: ReturnType<typeof oldHome>,
  to: ReturnType<typeof destination>,
  overrides: Partial<OutgoingHost> = {},
) {
  const progress: HomeMoveProgress[] = [];
  const handOvers: (HomeHandOver | null)[] = [];
  const held: (string | null)[] = [];
  const orders: string[] = [];
  const host: OutgoingHost = {
    userData: old.userData,
    homeDir: old.homeDir,
    claudeDir: null,
    appVersion: VERSION,
    ownName: async () => "MacBook Pro",
    computer: (id) =>
      id === "mini" ? { name: "Mac mini", shown: "Mac mini", runsWork: true } : undefined,
    ask: async (_id, channel, args) => {
      orders.push(channel);
      const answer = await to.incoming.answer(
        channel as HomeMoveOrderChannel,
        JSON.parse(JSON.stringify(args)),
      );
      return JSON.parse(JSON.stringify(answer));
    },
    speaksMove: () => true,
    inReach: () => false,
    pinOf: (id) => (id === "mini" ? MINI_PIN : undefined),
    // Every address the destination offers answers with its key, unless a test dials otherwise.
    dial: async () => {},
    homeNumber: () => 1,
    raiseHomeNumber: () => {},
    homeKey: () => "pin-of-the-home",
    addMovedHome: () => ({ deviceId: "old-home", key: "key", cert: "cert" }),
    removeMovedHome: () => {},
    localTasks: async () => [],
    moveTask: async () => ({ ok: true, text: "" }),
    cancelTask: () => {},
    projects: () => [{ id: "r1", path: old.project }],
    providers: () => [{ id: "claude", name: "Claude" }],
    forges: () => [],
    sshComputers: () => [],
    secretsKept: () => false,
    integrationsSignedIn: () => [],
    dictationOn: () => false,
    quiesce: async () => {},
    hold: (why) => held.push(why),
    tellMoved: async () => {},
    onMoved: (handOver) => handOvers.push(handOver),
    onStopped: () => handOvers.push(null),
    emit: (step) => progress.push(step),
    stagingDir: join(old.userData, "home-moving"),
    free: () => ROOMY,
    ...overrides,
  };
  const outgoing = new OutgoingHomeMove(host);
  return { outgoing, progress, handOvers, held, orders };
}

export async function finished(progress: HomeMoveProgress[]): Promise<HomeMoveProgress> {
  await vi.waitFor(() => {
    const last = progress.at(-1);
    if (!last || !["moved", "failed", "cancelled"].includes(last.stage)) throw new Error("moving");
  });
  return progress.at(-1) as HomeMoveProgress;
}
