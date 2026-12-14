import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { LOCAL_DOOR_FOLDER } from "@shared/connection";
import { PAIRING_LINK_ALSO_MAX } from "@shared/devices";
import {
  HOME_ABANDON_ORDER,
  HOME_ARRIVE_ORDER,
  HOME_ARRIVE_STEPS_ORDER,
  HOME_DIAL_ORDER,
  HOME_HOLDS_ORDER,
  HOME_LOCK_ORDER,
  HOME_MOVE_MANIFEST,
  HOME_MOVE_MANIFEST_LINES,
  HOME_PACK_ORDER,
  HOME_PROGRAMS_ORDER,
  HOME_REACH_ORDER,
  HOME_READY_ORDER,
  HOME_RECEIVE_ORDER,
  type HomeArriveStep,
  type HomeDialAnswer,
  type HomeDialAsk,
  type HomeMoveFacts,
  type HomeMoveManifestHead,
  type HomeMoveOrderChannel,
  type HomeProgramAsk,
  type HomeReachAnswer,
  homeMoveIdSchema,
  homeMoveOrders,
  type RecordFile,
} from "@shared/homeMove";
import { readLocalDoor } from "../connection/localDoor";
import { HOME_NUMBER_FILE, readHomeNumber, writeHomeNumber } from "../devices/homeNumber";
import { writePrivate } from "../devices/identity";
import { PairingAdded } from "../devices/pairingAdded";
import { ADDED_ADDRESSES_FILE } from "../devices/pairingRecords";
import { rewriteDatabases } from "../folderMove/rewrite";
import { hostEnv } from "../hostEnv";
import { findProgram } from "../integrations/providers/mcp/program";
import type { SecretCustody } from "../secrets/custody";
import { keepHalf, readStandbyLock } from "../standby/lock";
import { makeLock } from "../standby/sealedSecrets";
import { git } from "../workspace/git";
import { finishHandOver, HANDED_OVER_FILE, handOverWork, madeSinceOf } from "./handOver";
import { HandOverJournal, type HandOverStep, undoHandOver } from "./handOverJournal";
import {
  type ManifestReader,
  PACK_BYTES,
  ReceivedList,
  readManifest,
  receivedBytes,
  splitPack,
  turnTaker,
  unpackBytes,
} from "./packs";
import { hashFile, landingOf, removePlaced, restoreAside, setAsideRecord } from "./record";
import { keepSignInsToAsk } from "./signInAgain";
import { type FreeBytes, freeAt, oneDisk } from "./space";

/**
 * The folder in the work folder where a move's files wait until it arrives,
 * and its arrival is kept after; a removal takes it (`cleanUp`).
 */
export const HOME_ARRIVING_DIR = "home-arriving";
const ARRIVED_FILE = "arrived.json";
/** Written before the destination changes anything of its own, and gone once the arrive finished or was undone. */
export const ARRIVING_FILE = "arriving.json";

/** Whether an arrive in the work folder `workDir` has begun and not yet finished or been undone. */
export function arriveUnderWay(workDir: string): boolean {
  const dir = join(workDir, HOME_ARRIVING_DIR);
  let moves: string[];
  try {
    moves = readdirSync(dir);
  } catch {
    return false;
  }
  return moves.some((move) => existsSync(join(dir, move, ARRIVING_FILE)));
}
/** The lock this computer made for the move, which the move's abandon removes: its public half. */
const LOCK_MADE_FILE = "lock-made.json";
/** How many files of one pack are written at once. */
const WRITES_AT_ONCE = 16;
/** What the destination kept whole of the move as it arrived (`ReceivedList`). */
const RECEIVED_FILE = "received.db";
/** What the destination's data folder holds of its own beside the record, set aside with it. */
const ALSO_ASIDE = ["joined", "default-workspace"] as const;
const ADDED_ADDRESS_PATH = `devices/${ADDED_ADDRESSES_FILE}`;

/** How far an arrive went, kept so an arrive cut short, even by a restart, is undone. */
type Arriving = {
  aside: boolean;
  homeNumber: number | null;
  clones: string[];
  /** Set before the first mate is started here: from then on it may run on the placed record. */
  starting?: boolean;
  addresses?: string[];
  addingAddress?: true;
  /** What the hand-over of this computer's own work changed, noted before each change (`HandOverJournal`). */
  handOver?: { steps: HandOverStep[] };
};

export type IncomingHomeMoveOptions = {
  remoteAccessSignal?: () => AbortSignal;
  /** The data folder the first mate's record lands in: the app's own, beside the work folder. */
  homeData: string;
  /**
   * Where each move's files wait until the first mate starts here, and its
   * arrival is kept after: `HOME_ARRIVING_DIR` in the work folder, which
   * stays this computer's own, so nothing is written outside the app's folders.
   */
  arrivingDir: string;
  /** This user's home folder, where a project kept under the old one's lands at the same place. */
  homeDir: string;
  /** Claude's own folder here, where the first mate's Claude conversations land; none without one. */
  claudeDir: string | null;
  appVersion: string | null;
  /** Where a first mate here answers its devices. */
  addresses: () => string[];
  /** Whether this computer can start a first mate in the background. */
  background: boolean;
  /**
   * Listens at `addresses` for the old home's reach check
   * (`home-move-reach`), and stops before an arrive places anything.
   */
  reach: { answer: (signal?: AbortSignal) => Promise<HomeReachAnswer>; close: () => void };
  /**
   * This computer's side of your devices' check of another computer a first
   * mate moves to (`inf:home:dial`, `answerDial`); absent where it cannot dial.
   */
  dial?: (ask: HomeDialAsk, signal?: AbortSignal) => Promise<HomeDialAnswer>;
  /** Reads a disk's free space; `statfsFree` unless a test stands in a disk of known room. */
  free?: FreeBytes;
  /** Starts the first mate here in the background; answers whether it started. */
  startHome: () => Promise<boolean>;
  /**
   * The environment a local server the integrations run starts with here;
   * `hostEnv` unless a test stands in its own search path and home folder.
   */
  env?: () => NodeJS.ProcessEnv;
  /**
   * This computer's own lock for the first mate's Secrets, the custody a
   * copy's lock lives in (docs/devices.md, "Secrets in a move"); absent, no
   * Secrets cross to it.
   */
  lock?: SecretCustody;
  /**
   * The work service this arrive runs in, whose work the first mate takes
   * over (docs/devices.md, "The work already there"); absent, the record is
   * placed beside it and the service runs on.
   */
  handOver?: HandOverHost;
  log: (line: string) => void;
};

/** What the arrive asks of the work service whose work it hands over. */
export type HandOverHost = {
  workDir: string;
  /** The service's device id, as the first mate's record lists it; null when it has none. */
  deviceId: () => string | null;
  /** Stops each conversation and sign-in it holds where nothing is lost; none loads again until `resume`. */
  stop: () => Promise<void>;
  /** The arrive was undone: it takes its own work up again. */
  resume: () => void;
  /** The first mate started on what it handed over: it lets go of the rest and ends. */
  finished: () => void;
  /** A test's look before each step the hand-over takes (`HandOverJournal`). */
  beforeStep?: (index: number, step: HandOverStep) => void;
};

/** Whether the data folder keeps Secrets of its own, sealed by this computer's keychain. */
function keepsSecrets(homeData: string): boolean {
  try {
    return readdirSync(join(homeData, "secrets")).length > 0;
  } catch {
    return false;
  }
}

/** As `inf:home:arrive` answers: an arrival is only kept once its first mate started. */
type Arrived = { addresses: string[]; started: true };

/**
 * A computer that runs work taking the first mate in (docs/devices.md,
 * "Moving the first mate"): it says what it has before a move, keeps each
 * piece of the record the old home sends in a folder of the move's own, and
 * at the commit checks every file, puts the record in place as its own data
 * folder's with the next home number, clones each project from its bundle,
 * and starts the first mate in the background. An order asked again after
 * it was answered answers the same.
 */
export class IncomingHomeMove {
  /** Each arrive running now, by move: asked again, it answers the same one. */
  private readonly arriving = new Map<string, Promise<Arrived>>();
  /** Where each running arrive stands, by move, as `inf:home:arrive-steps` answers it. */
  private readonly steps = new Map<string, HomeArriveStep>();
  /** Each move's abandon while it runs, so a re-ask or an arrive never settles it twice. */
  private readonly abandoning = new Map<string, Promise<{ dropped: boolean }>>();
  /** The takeovers among the arrives: each project is cloned again from where it lives. */
  private readonly fromCopy = new Set<string>();
  /** Takeovers laying out their files here, which no move may take from or remove. */
  private readonly layingOut = new Set<string>();
  /** Each move's list of what arrived whole, open while its files arrive. */
  private readonly received = new Map<string, ReceivedList>();
  /** This process's own mark on what it noted arrived whole (`ReceivedList`). */
  private readonly run = randomUUID();
  /**
   * For each move asking what this computer holds, the folders earlier
   * unfinished moves left, read at its first ask, each with its list of
   * what arrived whole there, whose notes go as their files are taken or removed.
   */
  private readonly earlier = new Map<string, { dir: string; list: ReceivedList }[]>();

  constructor(private readonly options: IncomingHomeMoveOptions) {}

  answer(channel: HomeMoveOrderChannel, args: unknown): Promise<unknown> {
    const signal = this.options.remoteAccessSignal?.();
    signal?.throwIfAborted();
    switch (channel) {
      case HOME_READY_ORDER:
        homeMoveOrders[HOME_READY_ORDER].request.parse(args);
        return this.facts();
      case HOME_REACH_ORDER:
        homeMoveOrders[HOME_REACH_ORDER].request.parse(args);
        return this.options.reach.answer(signal);
      case HOME_PROGRAMS_ORDER: {
        const [programs] = homeMoveOrders[HOME_PROGRAMS_ORDER].request.parse(args);
        return Promise.resolve(this.programs(programs));
      }
      case HOME_DIAL_ORDER: {
        const [ask] = homeMoveOrders[HOME_DIAL_ORDER].request.parse(args);
        if (!this.options.dial)
          return Promise.reject(new Error("This computer cannot dial for a move's check."));
        return this.options.dial(ask, signal);
      }
      case HOME_RECEIVE_ORDER:
        return this.receive(homeMoveOrders[HOME_RECEIVE_ORDER].request.parse(args)[0]);
      case HOME_PACK_ORDER:
        return this.pack(homeMoveOrders[HOME_PACK_ORDER].request.parse(args)[0]);
      case HOME_HOLDS_ORDER:
        return this.holds(homeMoveOrders[HOME_HOLDS_ORDER].request.parse(args)[0]);
      case HOME_ARRIVE_ORDER:
        return this.arrive({
          ...homeMoveOrders[HOME_ARRIVE_ORDER].request.parse(args)[0],
          ...(signal ? { signal } : {}),
        });
      case HOME_ABANDON_ORDER: {
        const [{ move, cancelled }] = homeMoveOrders[HOME_ABANDON_ORDER].request.parse(args);
        return this.abandon(move, cancelled === true, signal);
      }
      case HOME_LOCK_ORDER: {
        const [{ move, hybrid }] = homeMoveOrders[HOME_LOCK_ORDER].request.parse(args);
        return this.lock(move, hybrid === true);
      }
      case HOME_ARRIVE_STEPS_ORDER: {
        const [{ move }] = homeMoveOrders[HOME_ARRIVE_STEPS_ORDER].request.parse(args);
        return Promise.resolve(this.steps.get(move) ?? null);
      }
    }
  }

  /**
   * Which local servers' programs are not here (`inf:home:programs`), each
   * found as the first mate here would start it: from the home folder, on
   * the search path its command sets or this computer's own.
   */
  private programs(programs: readonly HomeProgramAsk[]): { missing: number[] } {
    const env = (this.options.env ?? hostEnv)();
    const missing: number[] = [];
    programs.forEach(({ program, path }, index) => {
      const own = path === undefined ? env : { ...env, PATH: path };
      const cwd = env.HOME ?? this.options.homeDir;
      if (!("found" in findProgram(program, { cwd, env: own }))) missing.push(index);
    });
    return { missing };
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.arriving.values(), ...this.abandoning.values()]);
  }

  /**
   * The lock the first mate's Secrets cross sealed to (docs/devices.md,
   * "Secrets in a move"): this computer's own, or one made now when it keeps
   * none, whose public half alone leaves. The person here is not asked: the
   * captain confirms on the computer the Secrets leave. A lock made for a
   * move is noted in its folder, so the move's abandon removes it. A
   * `hybrid` ask answers the lock's ML-KEM half too, kept in its own item
   * (docs/devices.md, "The post-quantum half").
   */
  private async lock(move: string, hybrid: boolean): Promise<{ key: string | null; pq?: string }> {
    const custody = this.options.lock;
    const dir = this.dirOf(move);
    if (!custody || existsSync(join(dir, ARRIVED_FILE))) return { key: null };
    const held = await readStandbyLock(custody);
    if (held === "unavailable") return { key: null };
    let key = held?.publicKey;
    if (!key) {
      const made = makeLock();
      const bytes = Buffer.from(JSON.stringify(made));
      try {
        if ((await custody.write("root", bytes)) !== "stored") return { key: null };
      } finally {
        bytes.fill(0);
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writePrivate(join(dir, LOCK_MADE_FILE), `${JSON.stringify({ key: made.publicKey })}\n`);
      key = made.publicKey;
    }
    const half = hybrid ? await keepHalf(custody) : undefined;
    return { key, ...(half && half !== "unavailable" ? { pq: half.publicKey } : {}) };
  }

  /** A lock made for a move that did not finish goes, while it is still the one made then. */
  private async dropLockMade(move: string): Promise<void> {
    const file = join(this.dirOf(move), LOCK_MADE_FILE);
    const custody = this.options.lock;
    if (!custody || !existsSync(file)) return;
    try {
      const { key } = JSON.parse(readFileSync(file, "utf8")) as { key?: unknown };
      const held = await readStandbyLock(custody);
      // Its half was made after it, so it goes too.
      if (held && held !== "unavailable" && held.publicKey === key) {
        await custody.remove?.("root");
        await custody.remove?.("post-quantum");
      }
    } catch (caught) {
      // i18n-exempt: a line of the work log, not shown
      this.options.log(`could not remove the lock made for a move: ${String(caught)}`);
    }
  }

  /**
   * Takes over from the copy kept here (docs/devices.md, "Taking over"): an
   * arrive of files this computer laid out itself in the takeover's own
   * folder, whose projects carry no bundle and are cloned again from where
   * they live. As for a move, anything that fails is undone before it answers.
   */
  takeOver(order: {
    move: string;
    homeNumber: number;
    manifestSha256: string;
    signal?: AbortSignal;
  }): Promise<Arrived> {
    this.fromCopy.add(order.move);
    return this.arrive(order).finally(() => {
      this.fromCopy.delete(order.move);
      this.layingOut.delete(order.move);
    });
  }

  /** Whether a first mate answers at this computer's local door now. */
  firstMateRunning(): Promise<boolean> {
    return firstMateAnswers(join(this.options.homeData, LOCAL_DOOR_FOLDER));
  }

  /**
   * A takeover cut short by a restart, taken up again at start: one that
   * arrived, or whose first mate started or starts again here, answers its
   * addresses and the home number it took; any other is undone, its set-aside folders put back and its
   * files dropped, and answers null.
   */
  async recover(
    move: string,
    signal?: AbortSignal,
  ): Promise<{ addresses: string[]; homeNumber: number } | null> {
    signal?.throwIfAborted();
    const dir = this.dirOf(move);
    const arrivedFile = join(dir, ARRIVED_FILE);
    const settled = existsSync(arrivedFile)
      ? (JSON.parse(readFileSync(arrivedFile, "utf8")) as Arrived)
      : await this.settleStarting(move, signal);
    if (settled)
      return {
        addresses: settled.addresses,
        homeNumber: readHomeNumber(join(this.options.homeData, "devices")),
      };
    signal?.throwIfAborted();
    if (!this.undo(move)) return null;
    this.closeReceived(move);
    rmSync(dir, { recursive: true, force: true });
    return null;
  }

  /**
   * Where a takeover lays out its files before it arrives; from this ask on,
   * until its arrive ends, the folder is the takeover's alone.
   */
  filesOf(move: string): string {
    this.layingOut.add(move);
    return join(this.dirOf(move), "files");
  }

  /**
   * Drops what arrived of a move that did not finish, undoing an arrive cut
   * short first. Refused while its arrive runs, and once it arrived: the
   * first mate is then in place here, and the old home must not start again.
   * An arrive cut short while the first mate started is settled first: a
   * first mate running here keeps the move.
   */
  private abandon(
    move: string,
    cancelled = false,
    signal?: AbortSignal,
  ): Promise<{ dropped: boolean }> {
    const running = this.abandoning.get(move);
    if (running) return running;
    const abandoned = this.abandonOnce(move, signal)
      .then((answer) => {
        // The captain cancelled: what earlier unfinished moves left goes too.
        if (!signal?.aborted && answer.dropped && cancelled) void this.dropUnfinished(move);
        return answer;
      })
      .finally(() => this.abandoning.delete(move));
    this.abandoning.set(move, abandoned);
    return abandoned;
  }

  private async abandonOnce(move: string, signal?: AbortSignal): Promise<{ dropped: boolean }> {
    const dir = this.dirOf(move);
    if (this.arriving.has(move) || existsSync(join(dir, ARRIVED_FILE))) return { dropped: false };
    if (await this.settleStarting(move, signal)) return { dropped: false };
    signal?.throwIfAborted();
    if (!this.undo(move)) return { dropped: false };
    await this.dropLockMade(move);
    this.closeReceived(move);
    this.closeEarlier(move);
    rmSync(dir, { recursive: true, force: true });
    return { dropped: true };
  }

  /**
   * An arrive cut short, by a restart, after it began to start the first
   * mate: a first mate already answering here is left as it is, and one not
   * answering is started again. A first mate running here is the move
   * arrived; one that cannot start is left for the undo. Answers the
   * arrival, or null.
   */
  private async settleStarting(move: string, signal?: AbortSignal): Promise<Arrived | null> {
    signal?.throwIfAborted();
    const dir = this.dirOf(move);
    const arrivingFile = join(dir, ARRIVING_FILE);
    if (!existsSync(arrivingFile)) return null;
    const state = JSON.parse(readFileSync(arrivingFile, "utf8")) as Arriving;
    if (!state.starting || !state.addresses?.length) return null;
    this.steps.set(move, { phase: "starting" });
    let started = await firstMateAnswers(join(this.options.homeData, LOCAL_DOOR_FOLDER));
    try {
      if (!started) started = await this.options.startHome();
    } catch (caught) {
      this.options.log(`could not start the first mate here: ${String(caught)}`);
    }
    if (!started) return null;
    return this.arrived(
      move,
      { addresses: state.addresses, started: true },
      state.handOver !== undefined,
    );
  }

  /** Keeps the arrival, which every later ask of the move answers, and drops the files that crossed. */
  private arrived(move: string, arrived: Arrived, handedOver = false): Arrived {
    const dir = this.dirOf(move);
    if (handedOver) writePrivate(join(dir, HANDED_OVER_FILE), "{}\n");
    writePrivate(join(dir, ARRIVED_FILE), `${JSON.stringify(arrived)}\n`);
    rmSync(join(dir, ARRIVING_FILE), { force: true });
    rmSync(join(dir, "files"), { recursive: true, force: true });
    this.closeReceived(move);
    this.closeEarlier(move);
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(join(dir, `${RECEIVED_FILE}${suffix}`), { force: true });
    // The move arrived: what earlier unfinished moves left can serve no other.
    void this.dropUnfinished(move);
    if (handedOver) this.finishHandOver(move);
    return arrived;
  }

  /**
   * The work service this arrive runs in hands its work to the first mate
   * (docs/devices.md, "The work already there"): its conversations stop
   * first, then its sign-ins, tasks and working copies move over, each step
   * noted in `arriving.json` before it is taken.
   */
  private async handOver(move: string, state: Arriving, keep: () => void): Promise<void> {
    const host = this.options.handOver;
    const deviceId = host?.deviceId();
    if (!host || !deviceId) return;
    state.handOver = { steps: [] };
    keep();
    await host.stop();
    const journal = new HandOverJournal(
      state.handOver.steps,
      keep,
      madeSinceOf(this.options.homeData, move),
      host.beforeStep,
    );
    const handed = await handOverWork({
      workDir: host.workDir,
      homeData: this.options.homeData,
      deviceId,
      move,
      journal,
      log: this.options.log,
    });
    const copies = handed.tasks.map((task) => task.copy);
    this.options.log(
      // i18n-exempt: a line of the work log, never shown
      `handed this computer's work to the first mate: ${Object.keys(handed.accounts).length} account(s), ${handed.forges.moved.length} host sign-in(s), ${handed.web.profiles.length} browser profile(s), ${handed.tasks.length} task(s), ${copies.filter((how) => how === "linked").length} working copies re-linked, ${copies.filter((how) => how === "unpacked").length} unpacked anew, ${copies.filter((how) => how === "clone").length} left on their clone`,
    );
  }

  /**
   * The hand-over's last step once the first mate started (`finishHandOver`),
   * taken again by `finishHandOvers` after a restart cut it short.
   */
  private finishHandOver(move: string): void {
    const host = this.options.handOver;
    if (!host) return;
    const marker = join(this.dirOf(move), HANDED_OVER_FILE);
    if (!existsSync(marker)) return;
    try {
      finishHandOver(host.workDir, this.options.homeData, move);
      rmSync(marker, { force: true });
    } catch (caught) {
      // i18n-exempt: a line of the work log, never shown
      this.options.log(`could not finish handing this computer's work over: ${String(caught)}`);
    }
    host.finished();
  }

  /**
   * At the service's start, before it loads any work of its own: a
   * hand-over a restart cut short is taken back, unless the first mate may
   * already run on it (`starting`), which holds the service's own work until
   * the move settles (`settleStarting`, then `arrived` or `undo`). Answers
   * whether it holds.
   */
  holdsHandOver(): boolean {
    let names: string[];
    try {
      names = readdirSync(this.options.arrivingDir);
    } catch {
      return false;
    }
    let holds = false;
    for (const move of names) {
      const dir = this.dirOf(move);
      const arrivingFile = join(dir, ARRIVING_FILE);
      if (existsSync(join(dir, ARRIVED_FILE)) || !existsSync(arrivingFile)) continue;
      let state: Arriving;
      try {
        state = JSON.parse(readFileSync(arrivingFile, "utf8")) as Arriving;
      } catch {
        continue;
      }
      if (!state.handOver) continue;
      if (state.starting) {
        holds = true;
        continue;
      }
      // The rest of the arrive waits for the old home's next ask, which undoes it.
      const left = undoHandOver(
        state.handOver.steps,
        madeSinceOf(this.options.homeData, move),
        this.options.log,
      );
      if (left.length) {
        // What it could not take back is tried again at the next start; meanwhile the work stays handed over.
        state.handOver = { ...state.handOver, steps: left };
        holds = true;
      } else delete state.handOver;
      writePrivate(arrivingFile, `${JSON.stringify(state)}\n`);
      // i18n-exempt: a line of the work log, never shown
      this.options.log(
        left.length
          ? `could not take back ${left.length} step(s) of a hand-over a restart cut short: ${move}`
          : `took back a hand-over a restart cut short: ${move}`,
      );
    }
    return holds;
  }

  /** Whether a move here handed this computer's work over, finishing what a restart cut short; the service then ends. */
  finishHandOvers(): boolean {
    let names: string[];
    try {
      names = readdirSync(this.options.arrivingDir);
    } catch {
      return false;
    }
    const handed = names.filter(
      (name) =>
        existsSync(join(this.dirOf(name), HANDED_OVER_FILE)) &&
        existsSync(join(this.dirOf(name), ARRIVED_FILE)),
    );
    for (const move of handed) this.finishHandOver(move);
    return handed.length > 0;
  }

  /**
   * The moves whose folders here were left by a move that never reached the
   * stop (docs/devices.md, "What an earlier move left"): neither arrived nor
   * arriving, with no list of files, which the old home sends only after it
   * stopped, with no order of theirs being answered, and no takeover laying
   * out its files there (`filesOf`). A move that reached
   * the stop is left for its own old home, since only this computer's answer
   * to it decides whether the first mate starts again there.
   */
  private unfinished(except: string): string[] {
    let names: string[];
    try {
      names = readdirSync(this.options.arrivingDir);
    } catch {
      return [];
    }
    return names.filter((name) => {
      if (name === except || !homeMoveIdSchema.safeParse(name).success) return false;
      if (
        this.arriving.has(name) ||
        this.abandoning.has(name) ||
        this.fromCopy.has(name) ||
        this.layingOut.has(name)
      )
        return false;
      const dir = this.dirOf(name);
      if (existsSync(join(dir, ARRIVED_FILE)) || existsSync(join(dir, ARRIVING_FILE))) return false;
      const files = join(dir, "files");
      return (
        !existsSync(join(files, HOME_MOVE_MANIFEST_LINES)) &&
        !existsSync(join(files, HOME_MOVE_MANIFEST))
      );
    });
  }

  /** What earlier unfinished moves left here, by what each noted arriving whole. */
  private leftBytes(): number {
    let bytes = 0;
    for (const move of this.unfinished(""))
      bytes += receivedBytes(join(this.dirOf(move), RECEIVED_FILE));
    return bytes;
  }

  /**
   * Removes every folder an earlier unfinished move left, once `move`
   * arrived or the captain cancelled it. A lock made for such a move stays:
   * it is this computer's lock now, which a later move or the copy kept here
   * may have sealed Secrets to.
   * The files go off the event loop's thread, since a folder may hold a
   * million of them.
   */
  private async dropUnfinished(move: string): Promise<void> {
    for (const earlier of this.unfinished(move)) {
      try {
        this.closeReceived(earlier);
        for (const [asking, lists] of this.earlier)
          if (lists.some((each) => each.dir === this.dirOf(earlier))) this.closeEarlier(asking);
        await rm(this.dirOf(earlier), { recursive: true, force: true });
        // i18n-exempt: a line of the work log, not shown
        this.options.log(`removed what an earlier move left: ${earlier}`);
      } catch (caught) {
        // i18n-exempt: a line of the work log, not shown
        this.options.log(`could not remove what an earlier move left: ${String(caught)}`);
      }
    }
  }

  private closeEarlier(move: string): void {
    for (const { list } of this.earlier.get(move) ?? []) list.close();
    this.earlier.delete(move);
  }

  /**
   * Which of these files this move lacks (`inf:home:holds`): one it kept
   * whole already is not lacking, nor one an earlier unfinished move left
   * with the same path, size and SHA-256, which is renamed into this move's
   * files. Any other copy an earlier move left of that path is removed, so
   * what is left there only ever counts what a later move may still use.
   */
  private async holds(order: { move: string; files: RecordFile[] }): Promise<{ lacks: number[] }> {
    const dir = this.dirOf(order.move);
    if (existsSync(join(dir, ARRIVED_FILE))) return { lacks: [] };
    const received = this.receivedOf(order.move);
    let earlier = this.earlier.get(order.move);
    if (!earlier) {
      earlier = [];
      for (const move of this.unfinished(order.move))
        try {
          earlier.push({
            dir: this.dirOf(move),
            list: new ReceivedList(join(this.dirOf(move), RECEIVED_FILE), this.run),
          });
        } catch (caught) {
          // Its list will not open: this move takes nothing from it, and sends those files.
          // i18n-exempt: a line of the work log, not shown
          this.options.log(`could not read what an earlier move left: ${String(caught)}`);
        }
      this.earlier.set(order.move, earlier);
    }
    const left = earlier;
    const at = (root: string, path: string) => join(root, "files", ...path.split("/"));
    const sized = (file: string, size: number) => {
      try {
        return statSync(file).size === size;
      } catch {
        return false;
      }
    };
    const lacks: number[] = [];
    const holdsOne = async (file: RecordFile): Promise<boolean> => {
      const mine = at(dir, file.path);
      if (sized(mine, file.size)) {
        if (received.holds(file)) return true;
        if ((await hashFile(mine)) === file.sha256) {
          received.keep([file]);
          return true;
        }
      }
      let taken = false;
      for (const other of left) {
        const there = at(other.dir, file.path);
        if (!existsSync(there)) continue;
        if (!taken && sized(there, file.size) && (await hashFile(there)) === file.sha256) {
          received.forget([file.path]);
          await mkdir(dirname(mine), { recursive: true, mode: 0o700 });
          renameSync(there, mine);
          received.keep([file]);
          taken = true;
        } else await rm(there, { force: true });
        other.list.forget([file.path]);
      }
      return taken;
    };
    // A few at once: each hash waits on the disk, not the processor.
    let next = 0;
    const asker = async () => {
      for (let index = next++; index < order.files.length; index = next++)
        if (!(await holdsOne(order.files[index] as RecordFile))) lacks.push(index);
    };
    await Promise.all(Array.from({ length: WRITES_AT_ONCE }, asker));
    return { lacks: lacks.sort((a, b) => a - b) };
  }

  /**
   * Undoes an arrive that stopped part way, from what it kept of how far it
   * went. Answers false, keeping the move's folder, when a step of the
   * hand-over could not be taken back: the next undo tries it again.
   */
  private undo(move: string): boolean {
    const dir = this.dirOf(move);
    const arrivingFile = join(dir, ARRIVING_FILE);
    if (!existsSync(arrivingFile)) return true;
    const { homeData, homeDir, claudeDir } = this.options;
    const state = JSON.parse(readFileSync(arrivingFile, "utf8")) as Arriving;
    // The hand-over moved files into the placed record's folders: they go
    // back before what was placed is removed.
    if (state.handOver) {
      const left = undoHandOver(
        state.handOver.steps,
        madeSinceOf(homeData, move),
        this.options.log,
      );
      if (left.length) {
        // The record's folders may hold all that is left of what those steps
        // moved, sessions included: they stay, with the steps, for the next undo.
        state.handOver = { ...state.handOver, steps: left };
        writePrivate(arrivingFile, `${JSON.stringify(state)}\n`);
        // i18n-exempt: a line of the work log, never shown
        this.options.log(
          `could not take back ${left.length} step(s) of a move's hand-over: ${move}`,
        );
        return false;
      }
      this.options.handOver?.resume();
    }
    if (state.aside) {
      removePlaced(homeData, state.addingAddress ? [ADDED_ADDRESS_PATH] : []);
      const manifest = this.manifestOf(move);
      if (manifest) {
        for (const file of manifest.files()) {
          if (!file.path.startsWith("claude/")) continue;
          const landing = landingOf(file.path, homeData, claudeDir ?? join(homeDir, ".claude"));
          if (landing) rmSync(landing, { force: true });
        }
      }
      for (const clone of state.clones) rmSync(clone, { recursive: true, force: true });
      const numberFile = join(homeData, "devices", HOME_NUMBER_FILE);
      if (state.homeNumber === null) rmSync(numberFile, { force: true });
      else writeHomeNumber(join(homeData, "devices"), state.homeNumber);
    }
    restoreAside(homeData, move, [...ALSO_ASIDE, ADDED_ADDRESS_PATH]);
    rmSync(arrivingFile, { force: true });
    this.options.log(`undid a move that did not finish: ${move}`);
    return true;
  }

  private dirOf(move: string): string {
    return join(this.options.arrivingDir, move);
  }

  /** The move's manifest, as a move sends it or as a takeover lays it out; null before it arrived. */
  private manifestOf(move: string): ManifestReader | null {
    const files = join(this.dirOf(move), "files");
    return readManifest(join(files, HOME_MOVE_MANIFEST_LINES), join(files, HOME_MOVE_MANIFEST));
  }

  private receivedOf(move: string): ReceivedList {
    let list = this.received.get(move);
    if (!list) {
      const dir = this.dirOf(move);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      list = new ReceivedList(join(dir, RECEIVED_FILE), this.run);
      this.received.set(move, list);
    }
    return list;
  }

  /** Closes the move's list before its folder goes: Windows refuses to remove an open file. */
  private closeReceived(move: string): void {
    this.received.get(move)?.close();
    this.received.delete(move);
  }

  /**
   * Bytes of the record crossing (`inf:home:pack`): whole small files, each
   * checked against its size and SHA-256 before any of them is written, or
   * one piece of a larger file, checked whole once its last piece is in.
   * Each file kept whole is noted with the hash it was checked against.
   */
  private async pack(order: {
    move: string;
    files?: RecordFile[];
    piece?: { path: string; size: number; offset: number; sha256?: string };
    deflated: boolean;
    data: string;
  }): Promise<{ kept: number }> {
    const dir = this.dirOf(order.move);
    if (existsSync(join(dir, ARRIVED_FILE))) return { kept: order.files?.length ?? 1 };
    const bytes = await unpackBytes(order);
    const at = (path: string) => join(dir, "files", ...path.split("/"));
    const received = this.receivedOf(order.move);
    if (order.files) {
      const parts = splitPack(order.files, bytes);
      received.forget(order.files.map((file) => file.path));
      for (const folder of new Set(order.files.map((file) => dirname(at(file.path)))))
        await mkdir(folder, { recursive: true, mode: 0o700 });
      // A few writes at once: each waits on the disk, not the processor.
      let next = 0;
      const writer = async () => {
        for (let index = next++; index < parts.length; index = next++) {
          const file = order.files?.[index] as RecordFile;
          await writeFile(at(file.path), parts[index] as Buffer, { mode: 0o600 });
        }
      };
      await Promise.all(Array.from({ length: WRITES_AT_ONCE }, writer));
      received.keep(order.files);
      return { kept: order.files.length };
    }
    const piece = order.piece as NonNullable<typeof order.piece>;
    if (bytes.length > PACK_BYTES || piece.offset + bytes.length > piece.size)
      throw new Error("The piece runs past its file.");
    const file = at(piece.path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (piece.offset === 0) received.forget([piece.path]);
    // The first piece starts the file over: a file sent again after it changed is whole again.
    const handle = await open(file, piece.offset === 0 ? "w" : "r+", 0o600);
    try {
      if (bytes.length) await handle.write(bytes, 0, bytes.length, piece.offset);
      if (piece.offset + bytes.length >= piece.size) await handle.truncate(piece.size);
    } finally {
      await handle.close();
    }
    if (piece.offset + bytes.length < piece.size) return { kept: 0 };
    if (!piece.sha256 || (await hashFile(file)) !== piece.sha256)
      throw new Error(`${piece.path} did not arrive whole.`);
    received.keep([{ path: piece.path, size: piece.size, sha256: piece.sha256 }]);
    return { kept: 1 };
  }

  /**
   * Whether a file the manifest names is here whole: by what its arrival
   * noted, with its size on disk, or read again when nothing noted it, as a
   * takeover's laid-out files are.
   */
  private async whole(move: string, files: string, file: RecordFile): Promise<boolean> {
    const at = join(files, ...file.path.split("/"));
    if (!existsSync(at) || statSync(at).size !== file.size) return false;
    if (this.received.get(move)?.holds(file)) return true;
    return (await hashFile(at)) === file.sha256;
  }

  private async facts(): Promise<HomeMoveFacts> {
    const { homeData, arrivingDir, free } = this.options;
    return {
      appVersion: this.options.appVersion,
      freeBytes: freeAt(homeData, free),
      ...(oneDisk(arrivingDir, homeData) ? {} : { holdingFreeBytes: freeAt(arrivingDir, free) }),
      addresses: this.options.addresses().slice(0, 9),
      ownRecord: existsSync(join(homeData, "firstmate.db")),
      firstMateRunning: await this.firstMateRunning(),
      background: this.options.background,
      secrets: { lock: this.options.lock !== undefined, own: keepsSecrets(homeData) },
      leftBytes: this.leftBytes(),
    };
  }

  private async receive(piece: {
    move: string;
    path: string;
    size: number;
    sha256: string;
    offset: number;
    data: string;
  }): Promise<{ complete: boolean }> {
    const dir = this.dirOf(piece.move);
    if (existsSync(join(dir, ARRIVED_FILE))) return { complete: true };
    const file = join(dir, "files", ...piece.path.split("/"));
    const bytes = Buffer.from(piece.data, "base64");
    if (piece.offset + bytes.length > piece.size) throw new Error("The piece runs past its file.");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // The first piece starts the file over: a file sent again after it changed is whole again.
    const handle = await open(file, piece.offset === 0 ? "w" : "r+", 0o600);
    try {
      if (bytes.length) await handle.write(bytes, 0, bytes.length, piece.offset);
      if (piece.offset + bytes.length >= piece.size) await handle.truncate(piece.size);
    } finally {
      await handle.close();
    }
    if (piece.offset + bytes.length < piece.size) return { complete: false };
    const sha = await hashFile(file);
    if (sha !== piece.sha256) throw new Error(`${piece.path} did not arrive whole.`);
    return { complete: true };
  }

  private arrive(order: {
    move: string;
    homeNumber: number;
    manifestSha256: string;
    signal?: AbortSignal;
  }): Promise<Arrived> {
    const running = this.arriving.get(order.move);
    if (running) return running;
    // The first mate started here listens at the same addresses.
    this.options.reach.close();
    // An arrive asked while its abandon runs waits for it, and then answers from what it left.
    const abandoning = this.abandoning.get(order.move);
    const arrived = (abandoning ? abandoning.catch(() => {}) : Promise.resolve())
      .then(() => this.arriveOnce(order))
      .finally(() => {
        this.arriving.delete(order.move);
        this.steps.delete(order.move);
      });
    this.arriving.set(order.move, arrived);
    return arrived;
  }

  /**
   * Puts the record in place and starts the first mate, or leaves this
   * computer as it was: anything that fails after its own record went aside
   * is undone before the refusal answers, and an arrive cut short by a
   * restart is undone when the old home asks again.
   */
  private async arriveOnce(order: {
    move: string;
    homeNumber: number;
    manifestSha256: string;
    signal?: AbortSignal;
  }): Promise<Arrived> {
    const signal = order.signal;
    signal?.throwIfAborted();
    const dir = this.dirOf(order.move);
    const arrivedFile = join(dir, ARRIVED_FILE);
    if (existsSync(arrivedFile)) return JSON.parse(readFileSync(arrivedFile, "utf8")) as Arrived;
    if (existsSync(join(dir, ARRIVING_FILE))) {
      const settled = await this.settleStarting(order.move, signal);
      if (settled) return settled;
      signal?.throwIfAborted();
      if (!this.undo(order.move))
        throw new Error(
          "This computer is still putting back the work it took over, and tries again when asked.",
        );
      throw new Error("The move was cut short here and is undone. Move your first mate again.");
    }
    const files = join(dir, "files");
    const linesFile = join(files, HOME_MOVE_MANIFEST_LINES);
    const manifestFile = existsSync(linesFile) ? linesFile : join(files, HOME_MOVE_MANIFEST);
    if (!existsSync(manifestFile) || (await hashFile(manifestFile)) !== order.manifestSha256)
      throw new Error("The move's list of files did not arrive whole.");
    const reader = this.manifestOf(order.move) as ManifestReader;
    const manifest = reader.head;
    // A takeover's files were laid out here, and a move's noted as they arrived.
    if (existsSync(join(dir, RECEIVED_FILE))) this.receivedOf(order.move);
    const turn = turnTaker();
    // The list is counted first, so each step after says how far it is of all.
    let total = 0;
    for (const _file of reader.files()) {
      total += 1;
      await turn();
    }
    const step: HomeArriveStep = { phase: "check", done: 0, total };
    this.steps.set(order.move, step);
    for (const file of reader.files()) {
      if (!(await this.whole(order.move, files, file)))
        throw new Error(`${file.path} did not arrive whole.`);
      step.done = (step.done ?? 0) + 1;
      await turn();
      signal?.throwIfAborted();
    }
    const { homeData, homeDir, claudeDir } = this.options;
    const ownAddresses = this.options.addresses();
    const checked = manifest.checkedAddress;
    const addresses = [...new Set(checked ? [checked.at, ...ownAddresses] : ownAddresses)].slice(
      0,
      PAIRING_LINK_ALSO_MAX + 1,
    );
    if (!addresses.length) throw new Error("This computer has no address its devices could reach.");
    const state: Arriving = {
      aside: false,
      homeNumber: existsSync(join(homeData, "devices", HOME_NUMBER_FILE))
        ? readHomeNumber(join(homeData, "devices"))
        : null,
      clones: [],
      addresses,
    };
    const keep = () => writePrivate(join(dir, ARRIVING_FILE), `${JSON.stringify(state)}\n`);
    // From the arrival mark onward, finish or undo this local install even if reach closes.
    signal?.throwIfAborted();
    keep();
    let started = false;
    try {
      // What this data folder held of a first mate of its own, the window's
      // own grant to another home and its local-only repository go aside:
      // nothing here is deleted.
      setAsideRecord(
        homeData,
        order.move,
        checked ? [...ALSO_ASIDE, ADDED_ADDRESS_PATH] : ALSO_ASIDE,
      );
      state.aside = true;
      keep();
      const placing: HomeArriveStep = { phase: "place", done: 0, total };
      this.steps.set(order.move, placing);
      for (const file of reader.files()) {
        placing.done = (placing.done ?? 0) + 1;
        const landing = landingOf(file.path, homeData, claudeDir ?? join(homeDir, ".claude"));
        if (!landing || (file.path.startsWith("claude/") && !claudeDir)) continue;
        place(join(files, ...file.path.split("/")), landing);
        await turn();
      }
      rewriteDatabases(homeData, [manifest.from.userData], homeData);
      // The new home asks for each sign-in the old one had: none crossed.
      if (manifest.signIns) keepSignInsToAsk(homeData, manifest.name, manifest.signIns);
      for (const [index, project] of manifest.projects.entries()) {
        this.steps.set(order.move, {
          phase: "clone",
          done: index + 1,
          total: manifest.projects.length,
        });
        const to = await this.cloneProject(
          project,
          manifest,
          files,
          (clone) => {
            state.clones.push(clone);
            keep();
          },
          this.fromCopy.has(order.move),
        );
        if (to !== project.path) rewriteDatabases(homeData, [project.path], to);
      }
      const devices = join(homeData, "devices");
      writeHomeNumber(devices, order.homeNumber);
      if (checked && !ownAddresses.includes(checked.at)) {
        state.addingAddress = true;
        keep();
        // Install the route before the new first mate reads its pairing records. The old home
        // checked it with our joined key before handing over its first mate key.
        const added = new PairingAdded(
          devices,
          (file, value) => writePrivate(join(devices, file), `${JSON.stringify(value, null, 2)}\n`),
          this.options.log,
        );
        added.add(checked.at, checked.by, Date.now(), ownAddresses);
      }
      await this.handOver(order.move, state, keep);
      state.starting = true;
      keep();
      this.steps.set(order.move, { phase: "starting" });
      try {
        started = await this.options.startHome();
      } catch (caught) {
        this.options.log(`could not start the first mate here: ${String(caught)}`);
      }
      if (!started) throw new Error("This computer could not start the first mate.");
    } catch (caught) {
      this.undo(order.move);
      throw caught;
    }
    this.options.log(`the first mate moved here from ${manifest.name}`);
    return this.arrived(order.move, { addresses, started: true }, state.handOver !== undefined);
  }

  /** Where a project lands here: the same place under this home folder or data folder, else beside the others. */
  private landingOfProject(path: string, manifest: HomeMoveManifestHead): string {
    const { homeData, homeDir } = this.options;
    const inside = (root: string) => {
      const rel = relative(root, path);
      return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : null;
    };
    const underData = inside(manifest.from.userData);
    if (underData) return join(homeData, ...underData.split(sep));
    const underHome = inside(manifest.from.homeDir);
    if (underHome) return join(homeDir, ...underHome.split(sep));
    return join(homeData, "fleet", basename(path));
  }

  private async cloneProject(
    project: HomeMoveManifestHead["projects"][number],
    manifest: HomeMoveManifestHead,
    files: string,
    made: (clone: string) => void,
    fromRemotes = false,
  ): Promise<string> {
    let to = this.landingOfProject(project.path, manifest);
    // A folder already there is never written over: the project lands beside it.
    for (let n = 2; existsSync(to); n++)
      to = `${this.landingOfProject(project.path, manifest)}-${n}`;
    made(to);
    mkdirSync(dirname(to), { recursive: true });
    if (project.bundle) {
      const bundle = join(files, ...project.bundle.split("/"));
      await git(dirname(to), ["clone", bundle, to], { timeoutMs: 30 * 60_000 });
      // Every branch and tag as the old home kept it, not only the one checked out.
      await git(to, [
        "fetch",
        "--update-head-ok",
        bundle,
        "+refs/heads/*:refs/heads/*",
        "+refs/tags/*:refs/tags/*",
      ]);
      await git(to, ["remote", "remove", "origin"]).catch(() => "");
    } else if (fromRemotes && project.remotes[0] && (await cloned(project.remotes[0], to))) {
      // Taking over: cloned again from where it lives, with this computer's own sign-in.
    } else {
      if (fromRemotes && project.remotes.length)
        this.options.log(`could not clone ${project.path} again; it starts empty`);
      mkdirSync(to, { recursive: true });
      if (project.remotes.length) await git(to, ["init"]);
    }
    for (const remote of project.remotes)
      await git(to, ["remote", "add", remote.name, remote.url]).catch(() =>
        git(to, ["remote", "set-url", remote.name, remote.url]),
      );
    // What the old home last fetched from each remote, so its branches compare as they did there.
    if (project.bundle && project.remotes.length)
      await git(to, [
        "fetch",
        join(files, ...project.bundle.split("/")),
        "+refs/remotes/*:refs/remotes/*",
      ]).catch(() => "");
    return to;
  }
}

/** Clones a project again from one of its remotes; false when it could not, leaving nothing. */
async function cloned(remote: { name: string; url: string }, to: string): Promise<boolean> {
  try {
    await git(dirname(to), ["clone", "--origin", remote.name, remote.url, to], {
      timeoutMs: 30 * 60_000,
    });
    return true;
  } catch {
    rmSync(to, { recursive: true, force: true });
    return false;
  }
}

/** Puts one arrived file in place, across disks when it must. */
function place(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  try {
    renameSync(from, to);
  } catch {
    copyFileSync(from, to);
  }
}

/** Whether a first mate answers at this data folder's local door now. */
async function firstMateAnswers(doorDir: string): Promise<boolean> {
  const door = readLocalDoor(doorDir);
  if (!door) return false;
  const [host, port] = door.address.split(":");
  return new Promise((resolve) => {
    const socket = connect({ host, port: Number(port) });
    const done = (answers: boolean) => {
      socket.destroy();
      resolve(answers);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
