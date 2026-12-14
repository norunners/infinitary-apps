import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeSync,
} from "node:fs";
import { copyFile, open, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DeviceGrant, SteppedDown } from "@shared/devices";
import {
  FILES_PER_ORDER,
  HOME_ABANDON_ORDER,
  HOME_ARRIVE_ORDER,
  HOME_HOLDS_ORDER,
  HOME_LOCK_ORDER,
  HOME_MOVE_CHANGE,
  HOME_MOVE_MANIFEST_LINES,
  HOME_MOVE_ORDERS_IN_FLIGHT,
  HOME_PACK_ORDER,
  HOME_REACH_ORDER,
  HOME_READY_ORDER,
  type HomeMoved,
  type HomeMoveFacts,
  type HomeMoveGap,
  type HomeMoveManifestHead,
  type HomeMoveProgress,
  type HomeMoveReady,
  homeMoveFactsSchema,
  homeMoveOrders,
  homeMoveText,
  homeReachAnswerSchema,
  type MovedProject,
  type RecordFile,
} from "@shared/homeMove";
import Database from "better-sqlite3";
import { z } from "zod";
import { DeviceOutOfReachError } from "../connection/connection";
import { writePrivate } from "../devices/identity";
import { DATABASES } from "../folderMove/rewrite";
import { isHalfKey, isLockKey } from "../standby/sealedSecrets";
import { git } from "../workspace/git";
import { Inflight, type ListedFile, MoveList, PACK_BYTES, packBytes, sha256Of } from "./packs";
import { answeredFirst, dialReach, mayBeHeldHere, type ReachDial, type ReachResult } from "./reach";
import { COPY_ONLY_ROOTS, hashFile, toRecordPath, walkRecordInTurns } from "./record";
import { type FreeBytes, freeAt, type MoveSize, spaceShort } from "./space";
import { HOME_MOVE_WORDS } from "./words";

/** A started task on this computer, as the move reads it. */
export type LocalTask = {
  id: string;
  /** Its key and title, as a line names it. */
  handle: string;
  /** Whether it moves to the move's destination now; otherwise `refusal` says why, naming it. */
  movable: boolean;
  refusal?: string;
  /**
   * Its refusal is that the destination stopped answering while it was read,
   * which says nothing of the task: the Ready list names the computer once.
   */
  unanswered?: true;
  /** Its own move, while one stands: where to, and why it waits when it cannot go on, naming it. */
  moving?: { to: string; problem?: string };
};

/**
 * How long one walk of the record answers every read of the move's size, in
 * milliseconds: the sheet's read and the read again inside `start` share one
 * walk of a record that may take half a minute.
 */
const SIZE_REUSE_MS = 60_000;

/**
 * The captain's Look for space to free under a space line, as the first mate
 * hears it (docs/devices.md, "The Ready list"): the computer short of space,
 * null for the one the first mate lives on, and that disk's figures in bytes.
 */
export type MoveSpaceLook = {
  computerId: string | null;
  label: string;
  line: MoveSpaceLine;
  freeBytes: number;
  needBytes: number;
};

/** The Ready list's lines that can lack disk space: the destination's, and this computer's own. */
export type MoveSpaceLine = "space" | "space-here";

/** What the destination answers once the first mate is in place there. */
type Arrived = { addresses: string[] };

/** The move's mark, written before the commit and kept until the destination answered it. */
const PENDING_FILE = "pending.json";

const pendingMoveSchema = z.object({
  version: z.literal(1),
  move: z.string(),
  to: z.string(),
  name: z.string(),
  homeNumber: z.number().int().min(2),
  manifestSha256: z.string(),
  movedHome: z.object({ deviceId: z.string(), key: z.string(), cert: z.string() }),
  /** The destination's addresses that answered its reach check before the stop, which go first. */
  reached: z.array(z.string()).optional(),
});
type PendingMove = z.infer<typeof pendingMoveSchema>;

function writePendingMove(stagingDir: string, pending: PendingMove): void {
  writePrivate(join(stagingDir, PENDING_FILE), `${JSON.stringify(pending)}\n`);
}

/**
 * The move a home stopped for and sent, whose destination has not answered
 * yet, or null. A mark that cannot be read is still a mark: the home keeps
 * its first mate stopped rather than risk running beside the new one.
 */
export function readPendingMove(stagingDir: string): PendingMove | null {
  const file = join(stagingDir, PENDING_FILE);
  if (!existsSync(file)) return null;
  return pendingMoveSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function movePending(stagingDir: string): boolean {
  return existsSync(join(stagingDir, PENDING_FILE));
}

/** How long the old home waits before asking a destination out of reach again, after the stop. */
const ASK_AGAIN_MS = 2_000;

/**
 * How long the destination stays out of reach during the commit before the
 * captain is offered to start the first mate here again: long enough for
 * that computer to restart and answer, as an update or a crash would.
 */
export const START_HERE_OFFER_MS = 3 * 60_000;

/** What the old home's side of a move needs from the core. */
export type OutgoingHost = {
  userData: string;
  homeDir: string;
  claudeDir: string | null;
  appVersion: string | null;
  ownName: () => Promise<string>;
  /** A computer on the list that runs work, by id: its name, or undefined when none. */
  computer: (deviceId: string) => { name: string; runsWork: boolean } | undefined;
  ask: (deviceId: string, channel: string, args: unknown) => Promise<unknown>;
  /** The computer is connected and its version lists the move's contract change. */
  speaksMove: (deviceId: string) => boolean;
  /**
   * Its version lists `home-move-resume`: it answers what an earlier
   * unfinished move left there, and drops that once a move is cancelled.
   */
  speaksResume?: (deviceId: string) => boolean;
  inReach: (deviceId: string) => boolean;
  /** The pin of the key this home keeps for that computer, which its reach answer must show; undefined when none. */
  pinOf: (deviceId: string) => string | undefined;
  /** Dials an address pinned to a key (`probeHome`), for the reach check before Move now and before the stop. */
  dial: ReachDial;
  /**
   * Whether macOS keeps this app off the local network (`localNetworkRefused`
   * in `../devices/nearby.ts`); absent on a computer that cannot tell.
   */
  localNetworkRefused?: () => Promise<boolean>;
  homeNumber: () => number;
  /** Takes a higher home number, which every device follows and every lower home is refused by. */
  raiseHomeNumber: (homeNumber: number) => void;
  now?: () => number;
  /** How long the destination stays out of reach before Start here is offered; `START_HERE_OFFER_MS` unless a development run stands in a shorter wait. */
  offerMs?: number;
  homeKey: () => string;
  /** Adds this home's own entry, by its own name, and hands `destinationId`'s chosen name to the new home. */
  addMovedHome: (
    name: string,
    destinationId: string,
  ) => { deviceId: string; key: string; cert: string };
  removeMovedHome: (deviceId: string) => void;
  /** The started tasks on this computer, each read against moving to `to`. */
  localTasks: (to: string) => Promise<LocalTask[]>;
  moveTask: (taskId: string, to: string) => Promise<{ ok: boolean; text: string }>;
  cancelTask: (taskId: string) => void;
  /** The project folders the first mate keeps, but the personal workspace, which is in the record. */
  projects: () => { id: string; path: string }[];
  /** This home's subscriptions, by provider, and the hosts where projects live it is signed in to. */
  providers: () => { id: string; name: string }[];
  forges: () => { host: string; name: string }[];
  /** The computers that reach this home only through its own SSH connection. */
  sshComputers: () => { id: string; name: string }[];
  secretsKept: () => boolean;
  /**
   * Whether the record carries the Secrets sealed to that computer's own
   * lock (docs/devices.md, "Secrets on a computer that keeps a copy"), so
   * they go along with the move.
   */
  secretsGoTo?: (deviceId: string) => boolean;
  /**
   * Secrets crossing in a move (docs/devices.md, "Secrets in a move"):
   * whether that computer's version takes them (`home-move-secrets`),
   * whether Secrets here are open to seal now and this computer can confirm
   * the captain, the captain's fresh confirmation here that gives the
   * protected owner its one pass, the seal that spends it, and a move that
   * did not happen ending its pass and taking its key out. `approvers` says
   * what goes along of who may approve a use (docs/devices.md, "Approving
   * devices in a move"): the approving devices, or those and this computer
   * too. The seal names this computer's
   * name and its window's device id on the new home, for its own entry.
   */
  moveSecrets?: {
    speaks: (deviceId: string) => boolean;
    /** Whether the destination lists `standby-secrets-hybrid`, so its lock answers its ML-KEM half. */
    hybrid?: (deviceId: string) => boolean;
    approvers: MoveApproversRoute;
    ready: () => Promise<"ready" | "closed" | "no-confirm">;
    confirm: (
      move: string,
      lock: { device: string; key: string; pq?: string },
      name: string,
    ) => Promise<"confirmed" | "refused" | "unavailable">;
    seal: (move: string, self: { label: string; paired: string }) => Promise<boolean>;
    drop: (move: string, deviceId: string) => void;
  };
  /**
   * The integrations signed in here, each with the host where projects live
   * whose own sign-in it is (`forgeSignInHost`, `src/shared/integrations.ts`),
   * such as GitHub's row, which is the github.com sign-in.
   */
  integrationsSignedIn: () => { name: string; forgeHost?: string; inSecrets?: boolean }[];
  dictationOn: () => boolean;
  /** Stops everything the first mate does but its connection to its devices. */
  quiesce: () => Promise<void>;
  /** Refuses each change a device asks, with these words, or takes them again with null. */
  hold: (why: string | null) => void;
  tellMoved: (moved: HomeMoved) => Promise<void>;
  /** The move is done: this computer becomes a Mac of the new home, controlling it and running its work. */
  onMoved: (handOver: HomeHandOver) => void;
  /** The move failed after the first mate stopped: it starts again whole, here. */
  onStopped: () => void;
  emit: (progress: HomeMoveProgress) => void;
  /** Reads a disk's free space; `statfsFree` unless a test stands in a disk of known room. */
  free?: FreeBytes;
  /** Whether an enabled runbook offers a disk look (`CLEANUP_LOOK_OFFER`). */
  cleanupOffered?: () => boolean;
  /** Tells the first mate the captain asked for a look on a computer short of space. */
  askLook?: (look: MoveSpaceLook) => void;
  /** Where to stage a database's consistent copy before it crosses. */
  stagingDir: string;
  /** How long the record's walk works before it gives the turn back; `WALK_SLICE_MS` unless a test stands in a shorter one. */
  walkSliceMs?: number;
};

/** What this computer keeps to start again as a Mac of the new home. */
export type HomeHandOver = {
  move: string;
  grant: DeviceGrant;
  homeNumber: number;
  name: string;
  /** A home that stepped down for a takeover: what it saved after that copy (docs/devices.md, "An old home that returns"). */
  steppedDown?: SteppedDown;
};

/** One move this home runs, from the captain's click to the hand-over. */
/** The size and hash of the bytes a file crossed as. */
type Crossed = { size: number; sha256: string };

type Running = {
  move: string;
  to: string;
  name: string;
  cancelled: boolean;
  frozen: boolean;
  /** The move's mark, once the commit asks the destination. */
  pending?: PendingMove;
  /** Since when the destination has been out of reach during the commit. */
  outSince?: number;
  /** The captain started the first mate here again: no answer counts from then. */
  startedHere?: boolean;
  /** An order of the commit is on its way to the destination, unanswered yet. */
  asking?: boolean;
  /** The last step offered Start my first mate here again. */
  offered?: boolean;
  /**
   * The destination keeps what an earlier unfinished move left there: the
   * copy asks it what it holds before sending each file (`inf:home:holds`).
   */
  reuse?: boolean;
  /** It speaks `home-move-resume`: a move that fails before the stop leaves what arrived for the next one. */
  resumes?: boolean;
  /** The destination's addresses that answered the reach check before the stop, in its own order. */
  reached?: string[];
  /** The destination went out of reach before the stop: the copy waits for it to be back. */
  away?: Promise<void>;
  /** Where the copy stood at its last step, which the step that waits for the destination repeats. */
  counted?: { done: number; total: number };
  /**
   * Secrets kept here: `stay` when they do not go along, which the first and
   * last steps say, since the Ready list the captain read may have said they
   * go; otherwise the captain confirmed, and they are sealed after the stop,
   * then whether that was written.
   */
  secrets?: "stay" | { sealed: boolean };
};

/** What goes along of who may approve a use, with Secrets sealed for the move. */
export type MoveApproversRoute = "devices" | "here";
/** How the Secrets go to a computer: not at all, sealed already for its copy, or sealed for the move. */
type SecretsRoute = "stay" | "copy" | "move";
/** Why the Secrets stay, said on the Ready list's Secrets line. */
type StayReason = "older" | "no-lock" | "closed" | "no-confirm";

const PIECE = PACK_BYTES;

/** How many small files are read at once ahead of their pack: each read waits on the disk, not the processor. */
const READ_AHEAD = 32;

/** The old home's list of the record for a move, in the move's own folder (`MoveList`). */
const LIST_FILE = "list.db";

/**
 * The old home's side of moving the first mate (docs/devices.md, "Moving the
 * first mate"): the Ready list before the click, then the move - started
 * tasks first, then the record copied while the first mate still works, then
 * a short stop in which only what changed crosses, then the new home starts
 * and every device follows it. Nothing moves the home by itself: only
 * `start`, from the captain's click, begins one.
 */
export class OutgoingHomeMove {
  private running: Running | null = null;
  /** A click whose Ready list is being read: a second click waits for nothing and is refused. */
  private starting = false;
  /** The record's size, one walk at a time: in flight, or answered at `at`. */
  private size: { read: Promise<MoveSize>; at?: number } | null = null;

  constructor(private readonly host: OutgoingHost) {}

  moving(): boolean {
    return this.running !== null;
  }

  /** The Ready list for `deviceId`: each gap the captain should know before moving there. */
  async ready(deviceId: string): Promise<HomeMoveReady> {
    return (await this.check(deviceId)).ready;
  }

  private async check(
    deviceId: string,
  ): Promise<{ ready: HomeMoveReady; secrets: SecretsRoute; stay?: StayReason; left: number }> {
    const { left, ...ready } = await this.readyList(deviceId);
    return {
      ready: { ...ready, gaps: ready.gaps.slice(0, 64) },
      secrets: ready.secrets,
      ...(ready.stay ? { stay: ready.stay } : {}),
      left: left ?? 0,
    };
  }

  private async readyList(
    deviceId: string,
  ): Promise<HomeMoveReady & { secrets: SecretsRoute; stay?: StayReason; left?: number }> {
    let secrets: SecretsRoute = "stay";
    let stay: StayReason | undefined;
    const computer = this.host.computer(deviceId);
    const name = computer?.name ?? deviceId;
    const gaps: HomeMoveGap[] = [];
    const words = HOME_MOVE_WORDS;
    if (!computer?.runsWork) {
      gaps.push({ id: "not-work", level: "blocks", text: words.notWork(name) });
      return { deviceId, name: name.slice(0, 160), gaps, secrets };
    }
    if (!this.host.speaksMove(deviceId)) {
      gaps.push({ id: "out-of-reach", level: "blocks", text: words.outOfReach(name) });
      return { deviceId, name, gaps, secrets };
    }
    let facts: HomeMoveFacts;
    try {
      facts = homeMoveFactsSchema.parse(await this.host.ask(deviceId, HOME_READY_ORDER, []));
    } catch {
      gaps.push({ id: "out-of-reach", level: "blocks", text: words.outOfReach(name) });
      return { deviceId, name, gaps, secrets };
    }
    if (this.running) gaps.push({ id: "moving", level: "blocks", text: words.alreadyMoving });
    if (facts.appVersion !== this.host.appVersion)
      gaps.push({
        id: "version",
        level: "blocks",
        text: words.version(name, facts.appVersion, this.host.appVersion),
      });
    if (facts.firstMateRunning)
      gaps.push({ id: "first-mate-there", level: "blocks", text: words.firstMateThere(name) });
    if (!facts.background)
      gaps.push({ id: "background", level: "blocks", text: words.noBackground(name) });
    if (facts.addresses.length === 0)
      gaps.push({ id: "addresses", level: "blocks", text: words.noAddresses(name) });
    else {
      // Only an address that answers with that computer's own key keeps the devices with the first mate after the move.
      let reach: ReachResult;
      try {
        reach = await this.reach(deviceId, (channel, args) =>
          this.host.ask(deviceId, channel, args),
        );
      } catch {
        gaps.push({ id: "out-of-reach", level: "blocks", text: words.outOfReach(name) });
        return { deviceId, name, gaps, secrets };
      }
      if (!reach.answered.length)
        gaps.push({ id: "reach", level: "blocks", ...words.reachNone(name, reach) });
    }
    const size = await this.moveSize();
    const short = spaceShort(size, facts);
    const offer = (freeBytes: number, needBytes: number) =>
      this.host.cleanupOffered?.()
        ? { offer: "cleanup-look" as const, space: { freeBytes, needBytes } }
        : {};
    if (short)
      gaps.push({
        id: "space",
        level: "blocks",
        text: words.space(name, short.free, short.needs),
        ...offer(short.free, short.needs),
      });
    // This computer stages each project's bundle and each database's copy before they cross.
    const free = freeAt(this.host.stagingDir, this.host.free);
    const needsHere = size.projects + size.database;
    if (free !== null && free < needsHere)
      gaps.push({
        id: "space-here",
        level: "blocks",
        text: words.spaceHere(await this.host.ownName(), free, needsHere),
        ...offer(free, needsHere),
      });
    const tasks = await this.host.localTasks(deviceId);
    // A computer that stopped answering is its own line, once, never a reason a task cannot move.
    if (tasks.some((task) => !task.movable && task.unanswered))
      gaps.push({ id: "stopped-answering", level: "blocks", text: words.stoppedAnswering(name) });
    for (const task of tasks)
      if (!task.movable && !task.unanswered)
        gaps.push({
          id: `task-${task.id}`.slice(0, 64),
          level: "blocks",
          text: words.taskStays(task.refusal ?? task.id),
        });
    const moving = tasks.filter((task) => task.movable);
    if (moving.length)
      gaps.push({ id: "tasks", level: "notes", text: words.tasksMoveFirst(moving.length, name) });
    if (facts.ownRecord)
      gaps.push({ id: "own-record", level: "notes", text: words.ownRecord(name) });
    // Nothing signed in here is copied: the new home asks for each sign-in.
    const signIns = [
      ...this.host.providers().map((provider) => provider.name),
      ...this.host.forges().map((forge) => forge.name),
    ];
    if (signIns.length)
      gaps.push({ id: "sign-ins", level: "notes", text: words.signInAgain(name, signIns) });
    for (const computer of this.host.sshComputers())
      if (computer.id !== deviceId)
        gaps.push({
          id: `ssh-${computer.id}`.slice(0, 64),
          level: "notes",
          text: words.overSsh(computer.name, name),
        });
    if (this.host.secretsKept()) {
      const moving = this.host.moveSecrets;
      if (this.host.secretsGoTo?.(deviceId)) secrets = "copy";
      else if (moving) {
        if (!moving.speaks(deviceId) || !facts.secrets) stay = "older";
        else if (!facts.secrets.lock) stay = "no-lock";
        else {
          const here = await moving.ready();
          if (here === "ready") secrets = "move";
          else stay = here;
        }
      }
      gaps.push({
        id: "secrets",
        level: "notes",
        text:
          secrets === "copy"
            ? words.secretsGo(name)
            : secrets === "move"
              ? words.secretsMove(
                  name,
                  facts.secrets?.own === true,
                  this.host.moveSecrets?.approvers ?? "devices",
                )
              : stay
                ? words.secretsStay(name, stay)
                : words.secrets(name),
      });
    }
    // An integration that is a host's own sign-in, as GitHub's is, is named
    // once, with the sign-ins above, and never again here.
    const signedInHosts = new Set(this.host.forges().map((forge) => forge.host));
    const integrations = this.host
      .integrationsSignedIn()
      .filter(({ forgeHost }) => forgeHost === undefined || !signedInHosts.has(forgeHost))
      // A sign-in Secrets keep goes along with them.
      .filter(({ inSecrets }) => !(inSecrets && secrets !== "stay"))
      .map((integration) => integration.name);
    if (integrations.length)
      gaps.push({
        id: "integrations",
        level: "notes",
        text: words.integrations(name, integrations),
      });
    for (const project of await this.uncommitted())
      gaps.push({
        id: `uncommitted-${project.id}`.slice(0, 64),
        level: "notes",
        text: words.uncommitted(project.path),
      });
    if (this.host.dictationOn())
      gaps.push({ id: "dictation", level: "notes", text: words.dictation(name) });
    return { deviceId, name, gaps, secrets, ...(stay ? { stay } : {}), left: facts.leftBytes ?? 0 };
  }

  /**
   * The destination's reach check (`home-move-reach`): it listens at each
   * address it would offer, and every one is dialed at once, pinned to the
   * key this home keeps for it.
   */
  private async reach(
    deviceId: string,
    ask: (channel: string, args: unknown) => Promise<unknown>,
  ): Promise<ReachResult> {
    const answer = homeReachAnswerSchema.parse(await ask(HOME_REACH_ORDER, []));
    const reach = await dialReach(answer, this.host.pinOf(deviceId), this.host.dial);
    const refused = this.host.localNetworkRefused;
    if (!refused || !mayBeHeldHere(reach) || !(await refused())) return reach;
    return { ...reach, localNetworkRefused: true };
  }

  /**
   * The captain's Look for space to free under `line` of the Ready list for
   * `deviceId`: read again, so a press after space was freed tells nothing,
   * and told to the first mate only while the line still offers the look.
   */
  async lookForSpace(
    deviceId: string,
    line: MoveSpaceLine,
  ): Promise<{ ok: boolean; text: string }> {
    const words = HOME_MOVE_WORDS;
    const ready = await this.ready(deviceId);
    const label = line === "space" ? ready.name : await this.host.ownName();
    const gap = ready.gaps.find((each) => each.id === line);
    if (!gap) {
      // A list that could not read the computer says nothing of its room.
      const unread = ready.gaps.find(
        (each) => each.id === "out-of-reach" || each.id === "not-work",
      );
      return unread ? { ok: false, text: unread.text } : { ok: true, text: words.lookRoom(label) };
    }
    if (!gap.offer || !gap.space || !this.host.askLook) return { ok: false, text: words.lookOff() };
    this.host.askLook({
      computerId: line === "space" ? deviceId : null,
      label,
      line,
      freeBytes: gap.space.freeBytes,
      needBytes: gap.space.needBytes,
    });
    return { ok: true, text: words.lookStarted(label) };
  }

  /**
   * The captain's click: starts the move to `deviceId` when nothing on its
   * Ready list blocks it, and answers at once; the move says where it stands
   * in progress pushes, the first before this answers.
   */
  async start(deviceId: string): Promise<{ ok: boolean; text: string }> {
    if (this.running || this.starting) return { ok: false, text: HOME_MOVE_WORDS.alreadyMoving };
    this.starting = true;
    const move = randomUUID();
    let ready: HomeMoveReady;
    let secrets: Running["secrets"];
    let left = 0;
    try {
      const checked = await this.check(deviceId);
      ready = checked.ready;
      left = checked.left;
      const blocking = ready.gaps.find((gap) => gap.level === "blocks");
      if (blocking) return { ok: false, text: blocking.text };
      // Kept here and not going: the move's first and last steps say so, as
      // the Ready list the captain read may have said they go.
      if (checked.stay) secrets = "stay";
      if (checked.secrets === "move") {
        const answer = await this.confirmSecrets(move, deviceId, ready.name);
        if (answer === "refused") return { ok: false, text: HOME_MOVE_WORDS.secretsRefused };
        secrets = answer === "confirmed" ? { sealed: false } : "stay";
      }
    } finally {
      this.starting = false;
    }
    const resumes = this.host.speaksResume?.(deviceId) === true;
    const running: Running = {
      move,
      to: deviceId,
      name: ready.name,
      cancelled: false,
      frozen: false,
      ...(resumes ? { resumes } : {}),
      ...(resumes && left > 0 ? { reuse: true } : {}),
      ...(secrets ? { secrets } : {}),
    };
    this.running = running;
    void this.run(running).finally(() => {
      if (this.running === running) this.running = null;
    });
    return { ok: true, text: startedWords(running) };
  }

  /**
   * Move now's one question before a move that carries the Secrets
   * (docs/devices.md, "Secrets in a move"): the destination's lock first,
   * then the captain's fresh confirmation on this computer, which gives the
   * protected owner its pass for this move and that lock. A refusal starts
   * no move; any answer but a yes drops a lock the destination made for it.
   */
  private async confirmSecrets(
    move: string,
    deviceId: string,
    name: string,
  ): Promise<"confirmed" | "refused" | "unavailable"> {
    const moving = this.host.moveSecrets;
    if (!moving) return "unavailable";
    let answer: "confirmed" | "refused" | "unavailable" = "unavailable";
    try {
      const hybrid = moving.hybrid?.(deviceId) === true;
      const { key, pq } = homeMoveOrders[HOME_LOCK_ORDER].response.parse(
        await this.host.ask(deviceId, HOME_LOCK_ORDER, [{ move, ...(hybrid ? { hybrid } : {}) }]),
      );
      if (key && isLockKey(key))
        answer = await moving.confirm(
          move,
          { device: deviceId, key, ...(hybrid && pq && isHalfKey(pq) ? { pq } : {}) },
          name,
        );
    } catch {
      answer = "unavailable";
    }
    if (answer !== "confirmed")
      await this.host.ask(deviceId, HOME_ABANDON_ORDER, [{ move }]).catch(() => {});
    return answer;
  }

  /**
   * The captain's confirmed Start my first mate here again, offered once the
   * destination stayed out of reach through `START_HERE_OFFER_MS` of the
   * commit (docs/devices.md, "A destination that never answers"). The mark
   * goes, and this home takes the number above the one the destination
   * would have, so every device follows this computer and refuses the
   * destination should it come back running the first mate too.
   */
  startHere(): { ok: boolean; text: string } {
    const running = this.running;
    const pending = running?.pending;
    if (!running || !pending || running.startedHere)
      return { ok: false, text: HOME_MOVE_WORDS.notMoving };
    const now = this.host.now?.() ?? Date.now();
    // Back in reach, or with an order on its way, the destination may be starting the first mate.
    if (
      running.asking ||
      this.host.inReach(running.to) ||
      running.outSince === undefined ||
      now - running.outSince < (this.host.offerMs ?? START_HERE_OFFER_MS)
    )
      return { ok: false, text: HOME_MOVE_WORDS.stillAsking(running.name) };
    running.startedHere = true;
    this.host.moveSecrets?.drop(pending.move, pending.to);
    this.host.raiseHomeNumber(pending.homeNumber + 1);
    this.host.removeMovedHome(pending.movedHome.deviceId);
    rmSync(this.host.stagingDir, { recursive: true, force: true });
    this.say(running, "failed", HOME_MOVE_WORDS.startedHere(running.name));
    this.host.onStopped();
    return { ok: true, text: HOME_MOVE_WORDS.startedHere(running.name) };
  }

  /** The captain's Cancel: stops a move that has not stopped the first mate yet. */
  cancel(): { ok: boolean; text: string } {
    const running = this.running;
    if (!running) return { ok: false, text: HOME_MOVE_WORDS.notMoving };
    if (running.frozen) return { ok: false, text: HOME_MOVE_WORDS.tooLate(running.name) };
    running.cancelled = true;
    return { ok: true, text: HOME_MOVE_WORDS.cancelling };
  }

  private say(
    running: Running,
    stage: HomeMoveProgress["stage"],
    text: string,
    done?: number,
    total?: number,
    startHere?: true,
  ) {
    if (stage === "copying" && done !== undefined && total !== undefined)
      running.counted = { done, total };
    this.host.emit({
      deviceId: running.to,
      name: running.name,
      stage,
      // A refusal's reason or every address tried can run past what a window reads; its preload drops a longer one.
      text: homeMoveText(text),
      ...(startHere ? { startHere } : {}),
      ...(done !== undefined ? { done } : {}),
      ...(total !== undefined ? { total } : {}),
    });
  }

  private async run(running: Running): Promise<void> {
    const words = HOME_MOVE_WORDS;
    let movedHome: { deviceId: string; key: string; cert: string } | null = null;
    let pending: PendingMove;
    let list: MoveList | null = null;
    try {
      // The move's first step, said before `start` answers, since nothing
      // here awaits before it: started tasks, the projects' bundles and the
      // record's first file can take minutes to cross before a later step
      // says where the move stands, and with no step the Ready list would
      // offer Move now again meanwhile.
      this.say(running, "copying", startedWords(running));
      await this.moveTasks(running);
      const projects = await this.sendProjects(running);
      list = new MoveList(join(this.host.stagingDir, running.move, LIST_FILE));
      await this.sendRecord(running, list, false);
      // The destination answers now, or the move waits for it before it stops
      // anything; a pause can last days, so the Ready list's lines that keep
      // two computers from both running the first mate are read again here.
      const facts = homeMoveFactsSchema.parse(await this.ask(running, HOME_READY_ORDER, []));
      if (facts.firstMateRunning) throw new Error(words.firstMateThere(running.name));
      if (facts.appVersion !== this.host.appVersion)
        throw new Error(words.version(running.name, facts.appVersion, this.host.appVersion));
      // So is the reach check: an address may have gone while the copy crossed.
      const reach = await this.reach(running.to, (channel, args) =>
        this.ask(running, channel, args),
      );
      if (!reach.answered.length) throw new Error(words.reachNoneSaid(running.name, reach));
      running.reached = reach.answered;
      if (running.cancelled) throw new Cancelled();
      // The stop: nothing the first mate does changes the record from here.
      running.frozen = true;
      this.say(running, "stopping", words.stopping);
      this.host.hold(words.holding(running.name));
      await this.host.quiesce();
      const ownName = await this.host.ownName();
      movedHome = this.host.addMovedHome(ownName, running.to);
      if (typeof running.secrets === "object")
        running.secrets.sealed = await (
          this.host.moveSecrets?.seal(running.move, {
            label: ownName.slice(0, 160),
            paired: movedHome.deviceId,
          }) ?? Promise.resolve(false)
        ).catch(() => false);
      await this.sendRecord(running, list, true);
      const head: HomeMoveManifestHead = {
        version: 1,
        projects,
        from: { userData: this.host.userData, homeDir: this.host.homeDir },
        name: (await this.host.ownName()).slice(0, 160),
        signIns: {
          providers: this.host.providers().slice(0, 64),
          forges: this.host.forges().slice(0, 64),
        },
      };
      const manifestSha256 = await this.sendManifest(running, head, list);
      list.close();
      list = null;
      // From here the destination may put the first mate in place: the mark
      // keeps this home stopped across a quit, a crash or a restart until the
      // destination answers (docs/devices.md, "The stop").
      pending = {
        version: 1,
        move: running.move,
        to: running.to,
        name: running.name,
        homeNumber: this.host.homeNumber() + 1,
        manifestSha256,
        movedHome,
        reached: running.reached,
      };
      writePendingMove(this.host.stagingDir, pending);
    } catch (caught) {
      const cancelled = caught instanceof Cancelled;
      list?.close();
      // A move that failed before the stop leaves what arrived for the next
      // one to take, where the destination keeps it; a Cancel drops it, and
      // what earlier unfinished moves left there with it.
      if (cancelled || running.frozen || !running.resumes)
        void this.host
          .ask(running.to, HOME_ABANDON_ORDER, [
            { move: running.move, ...(cancelled && running.resumes ? { cancelled } : {}) },
          ])
          .catch(() => {});
      if (movedHome) this.host.removeMovedHome(movedHome.deviceId);
      rmSync(join(this.host.stagingDir, running.move), { recursive: true, force: true });
      // A cancel before the stop ends the pass too, which nothing sealed with yet.
      this.host.moveSecrets?.drop(running.move, running.to);
      if (running.frozen) {
        // The first mate stopped: it starts again whole, here.
        this.say(running, "failed", words.failedAfterStop(running.name, reason(caught)));
        this.host.onStopped();
        return;
      }
      this.say(
        running,
        cancelled ? "cancelled" : "failed",
        cancelled ? words.cancelled : words.failed(running.name, reason(caught)),
      );
      return;
    }
    await this.commit(running, pending);
  }

  /**
   * A launch that finds a move's mark: the old home stopped and sent its
   * record, and no answer came before it quit. It keeps its first mate
   * stopped and asks the destination again, as the move would have.
   * Answers whether it found one.
   */
  async resume(): Promise<boolean> {
    const pending = readPendingMove(this.host.stagingDir);
    if (!pending || this.running) return false;
    const running: Running = {
      move: pending.move,
      to: pending.to,
      name: pending.name,
      cancelled: false,
      frozen: true,
    };
    this.running = running;
    this.host.hold(HOME_MOVE_WORDS.holding(running.name));
    await this.host.quiesce();
    void this.commit(running, pending).finally(() => {
      if (this.running === running) this.running = null;
    });
    return true;
  }

  /**
   * The move's commit: only the destination's answer decides. It put the
   * first mate in place, and every device follows it; or it refused and,
   * asked until it says so, dropped everything of the move, and only then
   * the first mate starts again here.
   */
  private async commit(running: Running, pending: PendingMove): Promise<void> {
    const words = HOME_MOVE_WORDS;
    running.pending = pending;
    this.say(running, "arriving", words.arriving(running.name));
    const arrive = () =>
      this.untilAnswered(running, () =>
        this.host.ask(running.to, HOME_ARRIVE_ORDER, [
          {
            move: running.move,
            homeNumber: pending.homeNumber,
            manifestSha256: pending.manifestSha256,
          },
        ]),
      ) as Promise<Arrived>;
    const abandon = () =>
      this.untilAnswered(running, () =>
        this.host.ask(running.to, HOME_ABANDON_ORDER, [{ move: running.move }]),
      ) as Promise<{ dropped: boolean }>;
    let arrived: Arrived | null = null;
    let refusal: unknown = null;
    // Each refusal is followed by the abandon; one that did not drop the move
    // asks the arrive again, which answers the arrival once it is there.
    while (!arrived) {
      try {
        const answer = await arrive();
        if (!answer.addresses[0]) throw new Error(words.notStarted(running.name));
        arrived = answer;
        break;
      } catch (caught) {
        if (caught instanceof StartedHere) return;
        refusal = caught;
      }
      try {
        if ((await abandon()).dropped) break;
        this.say(running, "arriving", words.waitingFor(running.name));
      } catch (refused) {
        if (refused instanceof StartedHere) return;
        this.say(running, "arriving", words.notDropped(running.name, reason(refused)));
      }
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    }
    if (!arrived) {
      this.host.moveSecrets?.drop(pending.move, pending.to);
      this.host.removeMovedHome(pending.movedHome.deviceId);
      rmSync(this.host.stagingDir, { recursive: true, force: true });
      // The first mate stopped: it starts again whole, here.
      this.say(running, "failed", words.failedAfterStop(running.name, reason(refusal)));
      this.host.onStopped();
      return;
    }
    // The first mate runs on the destination now: nothing here starts it
    // again, and the mark stays until this computer starts again as a Mac of it.
    rmSync(join(this.host.stagingDir, running.move), { recursive: true, force: true });
    // The addresses that answered before the stop go first, so every device dials one that answered.
    const addresses = answeredFirst(arrived.addresses, pending.reached ?? []);
    const [at, ...also] = addresses as [string, ...string[]];
    try {
      await this.host.tellMoved({
        homeNumber: pending.homeNumber,
        addresses,
        to: running.to,
        name: running.name,
      });
    } catch {
      // A device not told finds the new home by its announcement, since it shows the same key.
    }
    this.say(
      running,
      "moved",
      running.secrets === undefined
        ? words.moved(running.name)
        : running.secrets !== "stay" && running.secrets.sealed
          ? words.movedSecretsWent(running.name)
          : words.movedSecretsStayed(running.name),
    );
    this.host.onMoved({
      move: running.move,
      homeNumber: pending.homeNumber,
      name: running.name,
      grant: {
        at,
        ...(also.length ? { also } : {}),
        homeKey: this.host.homeKey(),
        deviceId: pending.movedHome.deviceId,
        kind: "mac",
        key: pending.movedHome.key,
        cert: pending.movedHome.cert,
      },
    });
  }

  /**
   * An order of the move's commit, asked until the destination answers it:
   * out of reach, nothing says whether it acted, so it is asked again under
   * the same move once it is back, and it answers the same. Its refusal is
   * an answer and throws.
   */
  private async untilAnswered(running: Running, ask: () => Promise<unknown>): Promise<unknown> {
    for (;;) {
      if (running.startedHere) throw new StartedHere();
      if (this.host.inReach(running.to)) {
        // Back in reach: the wait starts over, and the offer goes until it is out again.
        running.outSince = undefined;
        if (running.offered) {
          running.offered = false;
          this.say(running, "arriving", HOME_MOVE_WORDS.waitingFor(running.name));
        }
      }
      running.asking = true;
      try {
        const answer = await ask();
        if (running.startedHere) throw new StartedHere();
        running.outSince = undefined;
        return answer;
      } catch (caught) {
        if (!(caught instanceof DeviceOutOfReachError)) throw caught;
        running.asking = false;
        const now = this.host.now?.() ?? Date.now();
        running.outSince ??= now;
        // A destination out of reach this long may never answer: the captain may start the first mate here again.
        const offer =
          running.pending !== undefined &&
          now - running.outSince >= (this.host.offerMs ?? START_HERE_OFFER_MS);
        this.say(
          running,
          "arriving",
          HOME_MOVE_WORDS.waitingFor(running.name),
          undefined,
          undefined,
          offer ? true : undefined,
        );
        running.offered = offer;
        await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
      } finally {
        running.asking = false;
      }
    }
  }

  /** Every started task here moves to the destination first, keeping its key, branch and files. */
  private async moveTasks(running: Running): Promise<void> {
    const words = HOME_MOVE_WORDS;
    const asked = new Set<string>();
    for (;;) {
      const local = await this.host.localTasks(running.to);
      if (local.some((task) => !task.movable && task.unanswered && !asked.has(task.id)))
        throw new Error(words.stoppedAnswering(running.name));
      const stays = local.find((task) => !task.movable && !asked.has(task.id));
      if (stays) throw new Error(words.taskStays(stays.refusal ?? stays.id));
      // A task asked to move that stays here, its move waiting on a problem or gone, stops the move.
      for (const task of local) {
        if (!asked.has(task.id)) continue;
        if (task.moving?.to === running.to && task.moving.problem)
          throw new Error(words.taskStays(task.moving.problem));
        if (task.moving?.to !== running.to) throw new Error(words.taskStopped(task.handle));
      }
      const left = local.filter((task) => task.movable || asked.has(task.id));
      if (!left.length) return;
      if (running.cancelled) {
        for (const id of asked) this.host.cancelTask(id);
        throw new Cancelled();
      }
      for (const task of left) {
        if (asked.has(task.id)) continue;
        asked.add(task.id);
        const done = await this.host.moveTask(task.id, running.to);
        if (!done.ok) throw new Error(done.text);
      }
      this.say(
        running,
        "tasks",
        words.tasks(left.length, running.name),
        asked.size - left.length,
        asked.size,
      );
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }

  /**
   * What a computer that keeps a copy needs beside the record to take over
   * (docs/devices.md, "Taking over"): what a move's manifest says, with each
   * project's remotes in place of its bundle, which it clones again.
   */
  async takeOverFacts(): Promise<{
    name: string;
    from: { userData: string; homeDir: string };
    projects: { id: string; path: string; remotes: MovedProject["remotes"] }[];
    signIns: {
      providers: { id: string; name: string }[];
      forges: { host: string; name: string }[];
    };
    homeNumber: number;
  }> {
    const projects: { id: string; path: string; remotes: MovedProject["remotes"] }[] = [];
    for (const project of this.host.projects().slice(0, 512))
      projects.push({ ...project, remotes: (await readRemotes(project.path)) ?? [] });
    return {
      name: (await this.host.ownName()).slice(0, 160),
      from: { userData: this.host.userData, homeDir: this.host.homeDir },
      projects,
      signIns: {
        providers: this.host.providers().slice(0, 64),
        forges: this.host.forges().slice(0, 64),
      },
      homeNumber: this.host.homeNumber(),
    };
  }

  /** Each project folder crosses as a bundle of every branch, with its remotes. */
  private async sendProjects(running: Running): Promise<MovedProject[]> {
    const projects: MovedProject[] = [];
    const dir = join(this.host.stagingDir, running.move, "projects");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [index, project] of this.host.projects().entries()) {
      if (running.cancelled) throw new Cancelled();
      const remotes = await readRemotes(project.path);
      if (remotes === null) {
        projects.push({ id: project.id, path: project.path, remotes: [] });
        continue;
      }
      const file = join(dir, `${index}.bundle`);
      const path = `projects/${index}.bundle`;
      // A repository with no branch or tag yet has nothing to bundle: it is
      // made empty there. Any other failure stops the move before the stop.
      const refs = await git(project.path, ["for-each-ref", "--count=1", "--format=%(refname)"], {
        timeoutMs: 10_000,
      });
      const bundled = refs.trim() !== "";
      if (bundled)
        await git(project.path, ["bundle", "create", file, "--all"], { timeoutMs: 30 * 60_000 });
      if (bundled) await this.sendOrTake(running, path, file);
      projects.push({
        id: project.id,
        path: project.path,
        ...(bundled ? { bundle: path } : {}),
        remotes,
      });
    }
    return projects;
  }

  /**
   * The record as it stands, each file that changed since it last crossed
   * (docs/devices.md, "What crosses"). Small files cross many to an order,
   * each read once and hashed from the bytes that cross; a larger file
   * crosses in pieces from a clone of its own, and a database from its own
   * consistent copy. Up to `HOME_MOVE_ORDERS_IN_FLIGHT` orders are on their
   * way at once. The list keeps the size and hash of the bytes that crossed,
   * never the walk's size of a file that grew since.
   */
  private async sendRecord(running: Running, list: MoveList, final: boolean): Promise<void> {
    list.startPass();
    await walkRecordInTurns(
      this.host.userData,
      this.host.claudeDir,
      (entry) => {
        if (!COPY_ONLY_ROOTS.includes(entry.path)) list.add(entry);
      },
      this.walkOptions(),
    );
    const total = list.total();
    const stage = final ? "stopping" : "copying";
    let done = 0;
    let said = -1;
    const say = () => {
      said = done;
      this.say(running, stage, HOME_MOVE_WORDS.copying(running.name), Math.min(done, total), total);
    };
    const orders = new Inflight(HOME_MOVE_ORDERS_IN_FLIGHT);
    // Before the stop, a file that fails to cross, such as one removed since
    // the walk or one the destination refused, crosses at the stop instead;
    // a computer gone out of reach pauses the copy in `ask`, and a Cancel stops it.
    const tolerate = async (task: () => Promise<void>) => {
      try {
        await task();
      } catch (caught) {
        if (final || caught instanceof DeviceOutOfReachError || caught instanceof Cancelled)
          throw caught;
      }
    };
    let pack: { file: ListedFile; bytes: Buffer }[] = [];
    let packed = 0;
    const sendPack = async () => {
      const files = pack;
      pack = [];
      packed = 0;
      if (!files.length) return;
      await orders.run(() =>
        tolerate(async () => {
          let listed: RecordFile[] = files.map(({ file, bytes }) => ({
            path: file.path,
            size: bytes.length,
            sha256: sha256Of(bytes),
          }));
          let sending = files;
          if (running.reuse && !final) {
            // What the destination holds already, from an earlier move, crosses no more.
            const lacking = new Set(await this.lacks(running, listed));
            listed.forEach((held, index) => {
              if (lacking.has(index)) return;
              list.crossed(held.path, held);
              done += (files[index] as (typeof files)[number]).file.size;
            });
            sending = files.filter((_, index) => lacking.has(index));
            listed = listed.filter((_, index) => lacking.has(index));
          }
          if (listed.length) {
            const raw = Buffer.concat(sending.map(({ bytes }) => bytes));
            await this.order(running, { files: listed, ...(await packBytes(raw)) });
            for (const crossed of listed) list.crossed(crossed.path, crossed);
            for (const { file } of sending) done += file.size;
          }
          say();
        }),
      );
    };
    const sendWhole = (file: ListedFile, read: () => Promise<{ abs: string; done: () => void }>) =>
      orders.run(() =>
        tolerate(async () => {
          const copy = await read();
          try {
            const sent = (bytes: number) => {
              done += bytes;
              say();
            };
            // A database's copy is taken now, so no earlier move holds its bytes.
            const crossed = file.database
              ? await this.sendFile(running, file.path, copy.abs, sent)
              : await this.sendOrTake(running, file.path, copy.abs, sent, final);
            list.crossed(file.path, crossed);
          } finally {
            copy.done();
          }
        }),
      );
    // Small files are read a few at a time ahead of the pack they join, in the order walked.
    const reading: { file: ListedFile; read: Promise<{ bytes: Buffer } | { caught: unknown }> }[] =
      [];
    const packNext = async () => {
      const { file, read } = reading.shift() as (typeof reading)[number];
      const got = await read;
      if ("caught" in got) {
        if (final) throw got.caught;
        return;
      }
      const { bytes } = got;
      if (bytes.length >= PIECE) {
        // It grew past a pack since the walk: it crosses in pieces, as read.
        await sendWhole(file, async () => this.keptCopy(running, file, bytes));
        return;
      }
      if (packed + bytes.length > PIECE || pack.length >= FILES_PER_ORDER) await sendPack();
      pack.push({ file, bytes });
      packed += bytes.length;
    };
    try {
      await this.sendListed(running, list, final, {
        skip: (file) => {
          done += file.size;
        },
        sendWhole,
        read: (file) => {
          reading.push({
            file,
            read: readFile(file.abs).then(
              (bytes) => ({ bytes }),
              (caught: unknown) => ({ caught }),
            ),
          });
          return reading.length >= READ_AHEAD ? packNext() : Promise.resolve();
        },
      });
      while (reading.length) await packNext();
      await sendPack();
      await orders.drain();
    } catch (caught) {
      // The orders still on their way end before the move's folder goes.
      await orders.settle();
      throw caught;
    }
    if (said !== done) say();
  }

  /** Hands each file of this pass to its way across, in the order walked. */
  private async sendListed(
    running: Running,
    list: MoveList,
    final: boolean,
    ways: {
      skip: (file: ListedFile) => void;
      sendWhole: (
        file: ListedFile,
        read: () => Promise<{ abs: string; done: () => void }>,
      ) => Promise<void>;
      read: (file: ListedFile) => Promise<void>;
    },
  ): Promise<void> {
    const { skip, sendWhole } = ways;
    for (const file of list.files()) {
      if (!final && running.cancelled) throw new Cancelled();
      if (file.crossed && !file.database) {
        skip(file);
        continue;
      }
      if (file.database) {
        await sendWhole(file, async () => this.databaseCopy(running, file));
        continue;
      }
      if (file.size >= PIECE) {
        await sendWhole(file, async () => this.cloneOf(running, file));
        continue;
      }
      await ways.read(file);
    }
  }

  private copyOf(running: Running, path: string): string {
    const copy = join(this.host.stagingDir, running.move, "copies", ...path.split("/"));
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
    rmSync(copy, { force: true });
    return copy;
  }

  /** A database's own consistent copy, taken with SQLite's backup, gone once it crossed. */
  private async databaseCopy(
    running: Running,
    file: ListedFile,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    const db = new Database(file.abs, { readonly: true, fileMustExist: true });
    try {
      await db.backup(copy);
    } finally {
      db.close();
    }
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /**
   * A large file's clone, where the disk can clone, copied where not, so a
   * file the first mate or the connection still writes cannot change between
   * its size, its pieces and its hash; gone once it crossed.
   */
  private async cloneOf(
    running: Running,
    file: ListedFile,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    await copyFile(file.abs, copy, constants.COPYFILE_FICLONE);
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /** Bytes already read, kept as a file of the move's own while they cross in pieces. */
  private async keptCopy(
    running: Running,
    file: ListedFile,
    bytes: Buffer,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    const fd = openSync(copy, "w", 0o600);
    try {
      writeSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /**
   * The manifest, written a line at a time from the list and sent last: its
   * head, then each file the stop's walk found, as it crossed. Answers its
   * SHA-256, which the arrive checks.
   */
  private async sendManifest(
    running: Running,
    head: HomeMoveManifestHead,
    list: MoveList,
  ): Promise<string> {
    const file = join(this.host.stagingDir, running.move, "manifest.jsonl");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fd = openSync(file, "w", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(head)}\n`);
      let lines: string[] = [];
      for (const listed of list.files()) {
        const crossed = listed.crossed as NonNullable<ListedFile["crossed"]>;
        lines.push(JSON.stringify({ path: listed.path, ...crossed } satisfies RecordFile));
        if (lines.length >= 1000) {
          writeSync(fd, `${lines.join("\n")}\n`);
          lines = [];
        }
      }
      if (lines.length) writeSync(fd, `${lines.join("\n")}\n`);
    } finally {
      closeSync(fd);
    }
    return (await this.sendFile(running, HOME_MOVE_MANIFEST_LINES, file)).sha256;
  }

  /** One order of the move's copy (`ask`). */
  private async order(
    running: Running,
    order: {
      files?: RecordFile[];
      piece?: { path: string; size: number; offset: number; sha256?: string };
      deflated: boolean;
      data: string;
    },
  ): Promise<void> {
    await this.ask(running, HOME_PACK_ORDER, [{ move: running.move, ...order }]);
  }

  /**
   * One order of the move before the commit; one the destination refused is
   * asked again once. Before the stop, a destination out of reach pauses the
   * copy: the order is asked again once it is back, as every order still on
   * its way is, so the copy carries on where it was (docs/devices.md, "Out
   * of reach before the stop"). After the stop it fails the move as before.
   * A Cancel before the stop takes effect at the next order, so a project or
   * a record file part-way across stops there.
   */
  private async ask(running: Running, channel: string, args: unknown): Promise<unknown> {
    let refused = false;
    for (;;) {
      if (!running.frozen && running.cancelled) throw new Cancelled();
      try {
        return await this.host.ask(running.to, channel, args);
      } catch (caught) {
        if (!running.frozen && running.cancelled) throw new Cancelled();
        if (caught instanceof DeviceOutOfReachError && !running.frozen) {
          await this.untilBack(running);
          continue;
        }
        if (refused) throw caught;
        refused = true;
      }
    }
  }

  /**
   * Waits, once for every order on its way, until the destination is in
   * reach again or the captain cancels, saying so on the step line with
   * where the copy stood.
   */
  private untilBack(running: Running): Promise<void> {
    running.away ??= (async () => {
      const counted = running.counted;
      const words = HOME_MOVE_WORDS;
      this.say(
        running,
        "copying",
        words.waitingInCopy(running.name),
        counted?.done,
        counted?.total,
      );
      // One wait at least: a cut connection fails its asks at once while it
      // still reads in reach until its socket closes, which only a turn of
      // the event loop lets happen.
      do await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
      while (!running.cancelled && !this.host.inReach(running.to));
      if (!running.cancelled)
        this.say(running, "copying", words.copying(running.name), counted?.done, counted?.total);
    })().finally(() => {
      running.away = undefined;
    });
    return running.away;
  }

  /**
   * Which of these files the destination lacks for this move, by their place
   * in the list; every one, when it could not say, so they cross now rather
   * than wait for the stop.
   */
  private async lacks(running: Running, files: RecordFile[]): Promise<number[]> {
    try {
      const answer = await this.ask(running, HOME_HOLDS_ORDER, [{ move: running.move, files }]);
      return homeMoveOrders[HOME_HOLDS_ORDER].response.parse(answer).lacks;
    } catch (caught) {
      if (caught instanceof Cancelled) throw caught;
      return files.map((_, index) => index);
    }
  }

  /**
   * One file, taken from what an earlier unfinished move left on the
   * destination when it holds the same bytes there, and sent otherwise.
   * The file is the move's own, which nothing writes while it crosses.
   */
  private async sendOrTake(
    running: Running,
    path: string,
    abs: string,
    sent: (bytes: number) => void = () => {},
    final = false,
  ): Promise<Crossed> {
    if (running.reuse && !final) {
      const file = { path, size: (await stat(abs)).size, sha256: await hashFile(abs) };
      if ((await this.lacks(running, [file])).length === 0) {
        sent(file.size);
        return { size: file.size, sha256: file.sha256 };
      }
    }
    return this.sendFile(running, path, abs, sent);
  }

  /**
   * One file in pieces, read once and hashed as it is read, its hash on the
   * piece that ends it. The file is the move's own, which nothing writes
   * while it crosses. Answers its size and hash.
   */
  private async sendFile(
    running: Running,
    path: string,
    abs: string,
    sent: (bytes: number) => void = () => {},
  ): Promise<Crossed> {
    const handle = await open(abs, "r");
    const hash = createHash("sha256");
    try {
      const { size } = await handle.stat();
      let offset = 0;
      for (;;) {
        const buffer = Buffer.alloc(Math.min(PIECE, size - offset));
        const { bytesRead } = buffer.length
          ? await handle.read(buffer, 0, buffer.length, offset)
          : { bytesRead: 0 };
        if (bytesRead === 0 && offset < size)
          throw new Error(`${path} was cut short as it crossed.`);
        const bytes = buffer.subarray(0, bytesRead);
        hash.update(bytes);
        const last = bytesRead === 0 || offset + bytesRead >= size;
        const sha256 = last ? hash.copy().digest("hex") : undefined;
        await this.order(running, {
          piece: { path, size, offset, ...(sha256 ? { sha256 } : {}) },
          ...(await packBytes(bytes)),
        });
        sent(bytesRead);
        offset += bytesRead;
        if (last) return { size, sha256: sha256 as string };
      }
    } finally {
      await handle.close();
    }
  }

  private walkOptions(): { sliceMs?: number } {
    return this.host.walkSliceMs !== undefined ? { sliceMs: this.host.walkSliceMs } : {};
  }

  /** What the move writes, as `spaceShort` counts it: a walk in flight or answered within `SIZE_REUSE_MS` answers again. */
  private moveSize(): Promise<MoveSize> {
    const now = this.host.now?.() ?? Date.now();
    const last = this.size;
    if (last && (last.at === undefined || now - last.at < SIZE_REUSE_MS)) return last.read;
    const read = this.measure();
    const size: { read: Promise<MoveSize>; at?: number } = { read };
    this.size = size;
    read.then(
      () => {
        size.at = this.host.now?.() ?? Date.now();
      },
      () => {
        if (this.size === size) this.size = null;
      },
    );
    return read;
  }

  /** The record's files summed by size, opening none and keeping no list of them, and each project's objects. */
  private async measure(): Promise<MoveSize> {
    const databases = new Set(DATABASES.map(toRecordPath));
    let record = 0;
    let database = 0;
    await walkRecordInTurns(
      this.host.userData,
      this.host.claudeDir,
      (entry) => {
        record += entry.size;
        if (databases.has(entry.path)) database += entry.size;
      },
      { kinds: false, ...this.walkOptions() },
    );
    let projects = 0;
    for (const project of this.host.projects()) projects += await packedSize(project.path);
    return { record, projects, database };
  }

  private async uncommitted(): Promise<{ id: string; path: string }[]> {
    const found: { id: string; path: string }[] = [];
    for (const project of this.host.projects()) {
      try {
        const status = await git(project.path, ["status", "--porcelain"], { timeoutMs: 10_000 });
        if (status.trim()) found.push(project);
      } catch {
        // Not a repository, or out of reach: nothing to say of it.
      }
    }
    return found;
  }
}

class Cancelled extends Error {}

/** The captain started the first mate here again: the commit stops asking. */
class StartedHere extends Error {}

function reason(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * A repository's objects as git counts them, packed and loose, which is
 * about what its bundle holds; 0 for a folder that is not one or does not answer.
 */
async function packedSize(path: string): Promise<number> {
  let counted: string;
  try {
    counted = await git(path, ["count-objects", "-v"], { timeoutMs: 10_000 });
  } catch {
    return 0;
  }
  let kib = 0;
  for (const line of counted.split("\n")) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (key === "size" || key === "size-pack") kib += Number(value) || 0;
  }
  return kib * 1024;
}

/** A repository's remotes, or null for a folder that is not one. */
async function readRemotes(path: string): Promise<MovedProject["remotes"] | null> {
  try {
    await git(path, ["rev-parse", "--git-dir"], { timeoutMs: 10_000 });
  } catch {
    return null;
  }
  const names = (await git(path, ["remote"], { timeoutMs: 10_000 }).catch(() => ""))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const remotes: MovedProject["remotes"] = [];
  for (const name of names.slice(0, 32)) {
    const url = (
      await git(path, ["remote", "get-url", name], { timeoutMs: 10_000 }).catch(() => "")
    ).trim();
    if (url) remotes.push({ name, url });
  }
  return remotes;
}

export { HOME_MOVE_CHANGE };

/** The move's first step, which says when the Secrets kept here stay. */
function startedWords(running: Running): string {
  return running.secrets === "stay"
    ? HOME_MOVE_WORDS.startedSecretsStay(running.name)
    : HOME_MOVE_WORDS.started(running.name);
}
