import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
} from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { said } from "@shared/i18n/said";
import type { ComputerMove } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { placedEventRecordSchema } from "@shared/work";
import { writePrivate } from "../devices/identity";
import { DevicePairing } from "../devices/pairing";
import { readInstalled, writeInstalled } from "../helper/background";
import { STANDBY_DIR } from "../standby/keeper";
import { STANDBYS_FILE, standbysSchema } from "../standby/named";
import { HOME_REACH, TAKE_OVER_ANSWER, TAKE_OVER_ASK } from "../standby/takeOver";
import { openDatabase } from "../storage/db";
import { TaskPlacement } from "../tasks/taskPlacement";
import { TaskService } from "../tasks/taskService";
import { TaskWriter } from "../tasks/taskWriter";
import { git } from "../workspace/git";
import { bringTaskFolders, type CopyHandOver, handOverCopy, worktreeAdmin } from "./handOverCopies";
import type { HandOverJournal } from "./handOverJournal";
import { handOverAccounts, handOverForges, handOverWebSignIns } from "./handOverSignIns";
import { MOVED_AWAY_DIR } from "./record";

/**
 * A first mate arriving on a computer whose work service already ran its
 * tasks takes that work over (docs/devices.md, "The work already there"),
 * so the computer is one device with one set of sign-ins and one pool of
 * tasks. It runs inside the arrive, after the record is placed and before
 * the first mate starts, and every change it makes on disk is noted first
 * in the arrive's journal, so an arrive that fails takes all of it back.
 * The record's own changes are taken back with the record (`removePlaced`).
 */

/** Where the hand-over keeps what it set aside, under the move's own folder of `moved-away/`. */
export const HANDED_OVER_DIR = "handed-over";

/** The work folder's entries the running service still uses until it ends, and what the first mate starts from. */
const KEPT_IN_WORK = new Set([
  // The app copy the first mate starts from (`startRunAgent`, `fetchedLauncher`).
  "app",
  "installed.json",
  // The move's own folder, where its arrival is answered from.
  "home-arriving",
  // Every handed-over working copy stays at its path.
  "worktrees",
  // The running service's own: its lock, its note, its logs and its Chromium folder.
  "running.lock",
  "run-note.json",
  "work.log",
  "service.log",
  "chromium",
  // Its grant, which keeps its background start running, goes once the first mate started (`finishHandOver`).
  "home.json",
  "joined",
  // A takeover's ask, its answer the window reads, and the copy it started from.
  TAKE_OVER_ASK,
  TAKE_OVER_ANSWER,
  HOME_REACH,
  STANDBY_DIR,
]);

export type HandedOver = {
  /** Each account the service held, by its id there, and its id in the first mate's store. */
  accounts: Record<string, string>;
  forges: { moved: string[]; kept: string[] };
  web: { profiles: string[]; sites: string[] };
  tasks: { id: string; copy: CopyHandOver | "none" }[];
};

export type HandOverInput = {
  /** The service's work folder. */
  workDir: string;
  /** The first mate's data folder, where the record was just placed. */
  homeData: string;
  /** This computer's device id in the placed record: the service's. */
  deviceId: string;
  move: string;
  journal: HandOverJournal;
  log: (line: string) => void;
  now?: () => number;
};

/** The move's folder of what the hand-over set aside, under `moved-away/<move>/`. */
export function handedOverDir(homeData: string, move: string): string {
  return join(homeData, MOVED_AWAY_DIR, move, HANDED_OVER_DIR);
}

/** Where an undo of the hand-over keeps what was made again at a path it puts back (`undoHandOver`). */
export function madeSinceOf(homeData: string, move: string): string {
  return join(handedOverDir(homeData, move), "made-since");
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** The account the task's conversation was last bound to on the service (`PlacedTaskState.account`). */
function accountOf(taskFolder: string): string | undefined {
  const state = readJson(join(taskFolder, "state.json"));
  if (!state || typeof state !== "object") return undefined;
  const account = (state as { account?: unknown }).account;
  return typeof account === "string" && account ? account : undefined;
}

function moved(path: string | null | undefined, from: string, to: string): string | undefined {
  if (!path) return undefined;
  if (path === from) return to;
  return path.startsWith(`${from}${sep}`) ? `${to}${path.slice(from.length)}` : undefined;
}

/**
 * Hands the service's work over. Answers what moved; any failure throws,
 * leaving the journal to take back what was done.
 */
export async function handOverWork(
  input: HandOverInput,
): Promise<HandedOver & { clones: string[] }> {
  const { workDir, homeData, deviceId, move, journal, log } = input;
  const aside = handedOverDir(homeData, move);
  const accounts = handOverAccounts(join(workDir, "accounts"), join(homeData, "accounts"), journal);
  const forges = handOverForges(join(workDir, "forges"), join(homeData, "forges"), journal);
  if (forges.kept.length)
    // i18n-exempt: a line of the work log, never shown
    log(`kept the first mate's own sign-in for ${forges.kept.length} host(s) both held`);
  const web = handOverWebSignIns(
    { profiles: join(workDir, "chromium"), sites: join(workDir, "web-sign-ins") },
    { profiles: homeData, sites: join(homeData, "web-sign-ins") },
    journal,
  );
  const tasks: HandedOver["tasks"] = [];
  const clones = new Set<string>();
  const db = openDatabase(homeData);
  try {
    const writer = new TaskWriter({ db });
    const placement = new TaskPlacement(writer);
    const ids =
      // i18n-exempt: SQL
      (
        db.prepare("SELECT task_id FROM task_execution WHERE device_id = ?").all(deviceId) as {
          task_id: string;
        }[]
      ).map((row) => row.task_id);
    for (const id of ids) {
      const record = writer.store.get(id);
      if (!record) continue;
      const folder = join(workDir, "tasks", id);
      const own = join(homeData, "crewmates", id);
      const account = accountOf(folder);
      bringTaskFolders(folder, own, join(aside, "crewmates", id), journal);
      carryOutbox(folder, join(own, "placed"), journal);
      // A conversation that keeps no git worktree works in its task folder's own `work`.
      let copy = join(workDir, "worktrees", id);
      const inFolder = join(folder, "work");
      if (!existsSync(copy) && existsSync(inFolder)) journal.rename(inFolder, copy);
      let how: CopyHandOver | "none" = "none";
      if (existsSync(copy)) {
        how = "clone";
        if (worktreeAdmin(copy) && record.repoDir && existsSync(record.repoDir))
          how = await handOverCopy(
            {
              copy,
              project: record.repoDir,
              task: id,
              aside: join(aside, "worktrees", id),
              pack: join(aside, "packs", `${id}.pack`),
            },
            journal,
            log,
          );
        if (how === "clone") {
          const clone = await cloneOf(copy);
          if (clone) clones.add(clone);
        }
      } else copy = "";
      const sessionFile = moved(record.sessionFile, folder, own);
      const started =
        !TaskService.isClosed(record) && Boolean(record.sessionFile) && Boolean(record.branch);
      const takeOver: ComputerMove | undefined = started
        ? {
            from: deviceId,
            to: RUNS_ON_THIS_MAC,
            by: "captain",
            at: (input.now ?? Date.now)(),
            phase: "retiring",
            // Its conversation reopens here from its carried file
            // (`TaskMoves.reopenMovedTask`), which holds the lane meanwhile.
            preparing: true,
            joined: true,
          }
        : undefined;
      placement.takeOverHere(id, {
        worktreeDir: copy || record.worktreeDir,
        ...(sessionFile ? { sessionFile } : {}),
        ...(account !== undefined ? { accountId: accounts[account] ?? account } : {}),
        ...(takeOver ? { move: takeOver, line: said("devicesHandOverTask") } : {}),
      });
      tasks.push({ id, copy: how });
    }
    // Its Runs on choices name this computer itself from now on.
    // i18n-exempt: SQL
    db.prepare("UPDATE repos SET runs_on = NULL WHERE runs_on = ?").run(deviceId);
    placement.moveRunsOn(
      deviceId,
      RUNS_ON_THIS_MAC,
      // i18n-exempt: unused once the line is given; the line is in the catalog
      "this computer",
      said("devicesHandOverRunsOn"),
    );
  } finally {
    db.close();
  }
  forgetDevice(homeData, deviceId);
  setWorkAside(workDir, homeData, move, clones, journal);
  return { accounts, forges, web, tasks, clones: [...clones] };
}

/** The events a task's conversation here made that its home never kept for good, carried into its record (`carryOutbox`). */
export const HANDED_OVER_OUTBOX = "handed-over-outbox.jsonl";

/**
 * The events in the service's outbox for a task after the newest one the
 * old home kept for good (`PlacedLedger.place`), such as those made after
 * the old home stopped for its move, which no home will ask for again:
 * kept beside the task's placed ledger in the record, each once and in
 * order, while the conversation that made them reopens from its own file.
 */
function carryOutbox(folder: string, ledger: string, journal: HandOverJournal): void {
  const file = join(folder, "outbox.jsonl");
  if (!existsSync(file)) return;
  const place = readJson(join(ledger, "state.json"));
  const kept =
    typeof place === "object" && place !== null && "kept" in place && typeof place.kept === "number"
      ? place.kept
      : 0;
  let newest = 0;
  const lines: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const record = placedEventRecordSchema.safeParse(value);
    // A line a write left twice is read once, as `PlacedTasks.outbox` reads it.
    if (!record.success || record.data.seq <= newest) continue;
    newest = record.data.seq;
    if (record.data.seq > kept) lines.push(line);
  }
  if (lines.length) journal.write(join(ledger, HANDED_OVER_OUTBOX), `${lines.join("\n")}\n`);
}

/** The clone in the work folder a worktree belongs to, by its path there, or null. */
async function cloneOf(copy: string): Promise<string | null> {
  const admin = worktreeAdmin(copy);
  if (!admin) return null;
  try {
    const common = await git(copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return realpathSync(basename(common) === ".git" ? dirname(common) : common);
  } catch {
    return null;
  }
}

/**
 * The service's device leaves the placed record: its entry and pin, its
 * name, switches, reach records and the copy of the record it kept.
 */
function forgetDevice(homeData: string, deviceId: string): void {
  const dir = join(homeData, "devices");
  const pairing = new DevicePairing({ dir, interfaces: () => ({}) });
  try {
    if (pairing.list().some((device) => device.id === deviceId)) pairing.remove(deviceId);
  } finally {
    pairing.dispose();
  }
  const file = join(homeData, ...STANDBYS_FILE.split("/"));
  const read = standbysSchema.safeParse(readJson(file));
  if (!read.success) return;
  const standbys = read.data;
  const kept = standbys.standbys.filter((each) => each.deviceId !== deviceId);
  const dropping = standbys.dropping.filter((each) => each !== deviceId);
  if (kept.length === standbys.standbys.length && dropping.length === standbys.dropping.length)
    return;
  // The record's own files go with the record on an undo (`removePlaced`).
  writePrivate(file, `${JSON.stringify({ ...standbys, standbys: kept, dropping }, null, 2)}\n`);
}

/**
 * What else the work folder holds goes aside under `moved-away/<move>/work/`,
 * deleting nothing: what the running service and the first mate's start
 * still need stays (`KEPT_IN_WORK`), and so does each clone a working copy
 * still belongs to.
 */
function setWorkAside(
  workDir: string,
  homeData: string,
  move: string,
  clones: ReadonlySet<string>,
  journal: HandOverJournal,
): void {
  const to = join(homeData, MOVED_AWAY_DIR, move, "work");
  const real = realpathSync(workDir);
  const keepUnder = new Map<string, Set<string>>();
  for (const clone of clones) {
    const parts = relative(real, clone).split(sep);
    if (parts[0] === ".." || parts.length === 0 || !parts[0]) continue;
    const top = parts[0];
    const rest = parts.slice(1).join(sep);
    if (!keepUnder.has(top)) keepUnder.set(top, new Set());
    if (rest) keepUnder.get(top)?.add(rest.split(sep)[0] as string);
    else keepUnder.get(top)?.add("");
  }
  for (const name of readdirSync(workDir)) {
    if (KEPT_IN_WORK.has(name)) continue;
    const kept = keepUnder.get(name);
    if (!kept) {
      journal.rename(join(workDir, name), join(to, name));
      continue;
    }
    // A folder that holds a clone still needed keeps that clone, and the rest of it goes aside.
    if (kept.has("")) continue;
    for (const inner of readdirSync(join(workDir, name)))
      if (!kept.has(inner)) journal.rename(join(workDir, name, inner), join(to, name, inner));
  }
}

/** Kept in the move's folder once the work was handed over, until its last step is done (`finishHandOver`). */
export const HANDED_OVER_FILE = "handed-over.json";

/**
 * The hand-over's last step, once the first mate started: the service's
 * grant goes aside, which ends its background start once its run ends
 * (`servicePlist`'s `keepAlive`), and so does the file that starts it, while
 * `installed.json` keeps the app copy the first mate starts from. Taken
 * again after a restart it does only what is left.
 */
export function finishHandOver(workDir: string, homeData: string, move: string): void {
  const to = join(homeData, MOVED_AWAY_DIR, move, "work");
  for (const name of ["home.json", "joined"]) {
    const from = join(workDir, name);
    if (existsSync(from) && !existsSync(join(to, name))) {
      mkdirSync(to, { recursive: true, mode: 0o700 });
      renameSync(from, join(to, name));
    }
  }
  const installed = readInstalled(workDir);
  if (installed.service) {
    const file = installed.service.file;
    const kept = join(to, "background", basename(file));
    if (existsSync(file) && !existsSync(kept)) {
      mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
      renameSync(file, kept);
    }
    writeInstalled(workDir, { service: null, app: installed.app });
  }
}
