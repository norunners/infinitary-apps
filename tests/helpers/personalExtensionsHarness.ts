/**
 * The personal panels service's surroundings as the app wires them, for
 * PersonalExtensions' tests: a temp workspace, its store over an in-memory
 * database, and every server module in the real panel process. A test file
 * using it calls `afterEach(disposeRuntimes)`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreEventSink } from "../../src/core/events";
import { PanelRuntimes } from "../../src/core/panels/panelRuntimes";
import { PanelStops } from "../../src/core/panels/panelStops";
import { PersonalStore } from "../../src/core/personal/personalStore";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import { type AppDatabase, openInMemoryDatabase } from "../../src/core/storage/db";
import { TaskService } from "../../src/core/tasks/taskService";
import { BUNDLED_NAMING } from "./namingRunbook";
import { scratchDir } from "./scratchDirs";

const PANEL_PROCESS = fileURLToPath(
  new URL("../../src/core/panels/panelProcess.ts", import.meta.url),
);
const runtimesOpen: PanelRuntimes[] = [];

/** Stops every panel process a harness started. */
export function disposeRuntimes(): void {
  for (const runtimes of runtimesOpen.splice(0)) runtimes.disposeAll();
}

/** Resolves once `check` holds, polled on the event loop; the test's budget bounds it. */
export async function until(check: () => boolean): Promise<void> {
  while (!check()) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** Server modules' processes over `db`'s stops, the real panel process; `disposeRuntimes` stops them. */
export function panelRuntimes(db: AppDatabase, watch: { silenceMs?: number } = {}): PanelRuntimes {
  const runtimes = new PanelRuntimes({
    spawner: forkChildProcess(PANEL_PROCESS),
    stops: new PanelStops(db),
    beatMs: 100,
    ...(watch.silenceMs ? { silenceMs: watch.silenceMs } : {}),
  });
  runtimesOpen.push(runtimes);
  return runtimes;
}

export type PersonalHarness = {
  workspaceDir: string;
  cacheRoot: string;
  store: PersonalStore;
  tasks: TaskService;
  pushes: { channel: string; payload: unknown }[];
  emit: CoreEventSink;
  write: (path: string, content: string) => void;
  runtimes: PanelRuntimes;
  db: AppDatabase;
  namingRule: () => typeof BUNDLED_NAMING;
};

export async function harness(watch: { silenceMs?: number } = {}): Promise<PersonalHarness> {
  const root = realpathSync(scratchDir("infinitary-personal-svc-"));
  const workspaceDir = join(root, "personal");
  const cacheRoot = join(root, "cache");
  const db = openInMemoryDatabase();
  const store = new PersonalStore(db);
  // Every server module runs in the real panel process, as in the app (INF-2205 piece B).
  const runtimes = panelRuntimes(db, watch);
  const tasks = new TaskService({ db, strict: true });
  const pushes: { channel: string; payload: unknown }[] = [];
  const emit: CoreEventSink = (channel, payload) => {
    pushes.push({ channel, payload });
  };
  const write = (path: string, content: string) => {
    mkdirSync(join(workspaceDir, path, ".."), { recursive: true });
    writeFileSync(join(workspaceDir, path), content);
  };
  // The app names its workspace commits by its active naming runbook; this is the bundled one, on by default.
  const namingRule = () => BUNDLED_NAMING;
  return { workspaceDir, cacheRoot, store, tasks, pushes, emit, write, runtimes, db, namingRule };
}

export const PANEL =
  'import type { PanelProps } from "@infinitary/contracts";\nexport default (props: PanelProps) => props.id;';

/** Commits the whole workspace the way a turn's report does, under a test identity. */
export function commitAll(dir: string, message = "chore: build"): void {
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", [
    "-C",
    dir,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "-m",
    message,
  ]);
}
