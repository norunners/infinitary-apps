import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { DeviceGrant, SteppedDown } from "@shared/devices";
import { KEEP_BOTH, type MoveLeave } from "@shared/firstMateRoles";
import {
  HOME_ABANDON_ORDER,
  HOME_ARRIVE_ORDER,
  HOME_LOCK_ORDER,
  HOME_MOVE_CHANGE,
  HOME_REACH_ORDER,
  HOME_READY_ORDER,
  type HomeDialAsk,
  type HomeMoved,
  type HomeMoveFacts,
  type HomeMoveGap,
  type HomeMoveManifestHead,
  type HomeMoveProgress,
  type HomeMoveReady,
  type HomeReachAnswer,
  homeMoveFactsSchema,
  homeMoveOrders,
  homeMoveText,
  homeReachAnswerSchema,
  type MovedProject,
} from "@shared/homeMove";
import { DeviceOutOfReachError } from "../connection/connection";
import { isHalfKey, isLockKey } from "../standby/sealedSecrets";
import { git } from "../workspace/git";
import { ARRIVE_STEPS_ASK_MS, askArriveSteps } from "./arriveSteps";
import { type DialFound, devicesDialAt, devicesLines } from "./devicesReach";
import { MoveSizes } from "./moveSizes";
import { readRemotes } from "./outgoingProjectReads";
import { OutgoingRecord } from "./outgoingRecord";
import { Cancelled, type Running } from "./outgoingRun";
import { MoveList } from "./packs";
import { type PendingMove, readPendingMove, writePendingMove } from "./pendingMove";
import { programsMissing } from "./programs";
import {
  answeredFirst,
  dialReach,
  mayBeHeldHere,
  REACH_DIAL_MS,
  type ReachDial,
  type ReachResult,
} from "./reach";
import { type FreeBytes, freeAt, spaceShort } from "./space";
import { MoveSteps } from "./steps";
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
  /**
   * A computer on the list that runs work, by id, or undefined when none: its
   * name in English for the lines still typed in English, and `shown`, in the
   * language the core speaks, for the translated ones.
   */
  computer: (deviceId: string) => { name: string; shown: string; runsWork: boolean } | undefined;
  ask: (deviceId: string, channel: string, args: unknown) => Promise<unknown>;
  /** The computer is connected and its version lists the move's contract change. */
  speaksMove: (deviceId: string) => boolean;
  speaksAddedAddress?: (deviceId: string) => boolean;
  /**
   * Its version lists `home-move-resume`: it answers what an earlier
   * unfinished move left there, and drops that once a move is cancelled.
   */
  speaksResume?: (deviceId: string) => boolean;
  /** Its version lists `home-move-programs`: it answers which programs it does not have. */
  speaksPrograms?: (deviceId: string) => boolean;
  /** Its version lists `home-move-arrive-steps`: it says how far its arrive went while it runs. */
  speaksArriveSteps?: (deviceId: string) => boolean;
  /** How often to ask it; `ARRIVE_STEPS_ASK_MS` unless a test stands in a shorter wait. */
  arriveStepsAskMs?: number;
  inReach: (deviceId: string) => boolean;
  /** The pin of the key this home keeps for that computer, which its reach answer must show; undefined when none. */
  pinOf: (deviceId: string) => string | undefined;
  /** Dials an address pinned to a key (`probeHome`), for the reach check before Move now and before the stop. */
  dial: ReachDial;
  /**
   * The same pinned dial through this computer's built-in Tailscale while it
   * runs (`pinnedReachThrough`), null while it is off; absent where it has none.
   */
  dialTailscale?: () => ReachDial | null;
  /**
   * Asks your other devices to dial the destination's addresses pinned to
   * its key (`devicesReach`), for the Ready list; absent where none can be asked.
   */
  devicesReach?: (to: string, ask: HomeDialAsk) => Promise<DialFound[]>;
  /**
   * Whether macOS keeps this app off the local network (`localNetworkRefused`
   * in `../devices/nearby.ts`); absent on a computer that cannot tell.
   */
  remoteAccessSignal?: () => AbortSignal;
  localNetworkRefused?: (signal?: AbortSignal) => Promise<boolean>;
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
  /**
   * What the window `addMovedHome` added keeps on once the first mate runs
   * at the destination (`MoveLeave`, `src/shared/firstMateRoles.ts`): named
   * to keep a copy when `run`, and its Can control off when not `control`.
   * Written at the stop, before the record's last files cross.
   */
  leaveBehind?: (deviceId: string, leave: MoveLeave) => void;
  /** The started tasks on this computer, each read against moving to `to`. */
  localTasks: (to: string, signal?: AbortSignal) => Promise<LocalTask[]>;
  moveTask: (taskId: string, to: string) => Promise<{ ok: boolean; text: string }>;
  cancelTask: (taskId: string) => void;
  /** The project folders the first mate keeps, but the personal workspace, which is in the record. */
  projects: () => { id: string; path: string }[];
  /** This home's subscriptions, by provider, and the hosts where projects live it is signed in to. */
  providers: () => { id: string; name: string }[];
  forges: () => { host: string; name: string }[];
  signInsThere?: (deviceId: string) => Promise<Record<"providers" | "forges", string[]> | null>;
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
    /** `self` absent: this computer is not named among the approving devices. */
    seal: (move: string, self?: { label: string; paired: string }) => Promise<boolean>;
    drop: (move: string, deviceId: string) => void;
  };
  /**
   * The integrations signed in here, each with the host where projects live
   * whose own sign-in it is (`forgeSignInHost`, `src/shared/integrations.ts`),
   * such as GitHub's row, which is the github.com sign-in.
   */
  integrationsSignedIn: () => { name: string; forgeHost?: string; inSecrets?: boolean }[];
  /**
   * The local servers the integrations run here, each by its name, the
   * program its command starts and the search path the command sets, if any.
   */
  localServers?: () => { name: string; program: string; path?: string }[];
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

/** What goes along of who may approve a use, with Secrets sealed for the move. */
export type MoveApproversRoute = "devices" | "here";
/** How the Secrets go to a computer: not at all, sealed already for its copy, or sealed for the move. */
type SecretsRoute = "stay" | "copy" | "move";
/** Why the Secrets stay, said on the Ready list's Secrets line. */
type StayReason = "older" | "no-lock" | "closed" | "no-confirm";

/** The old home's list of the record for a move, in the move's own folder (`MoveList`). */
const LIST_FILE = "list.db";

function checkedAddress(
  reach: ReachResult,
  given: string,
): NonNullable<HomeMoveReady["addressCheck"]> {
  if (reach.answered.includes(given)) return "reached";
  return reach.tried.some(({ address, why }) => address === given && why.kind === "other-key")
    ? "other-key"
    : "no-answer";
}

function withoutGivenTried(reach: ReachResult, given?: string): ReachResult {
  return { ...reach, tried: reach.tried.filter(({ address }) => address !== given) };
}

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
  /** The record's size, one walk at a time (`MoveSizes`). */
  private readonly sizes: MoveSizes;
  private readonly record: OutgoingRecord;
  /** The move's last push, which a window opened mid-move reads at once (`now`). */
  private latest: HomeMoveProgress | null = null;
  private readonly clock = () => this.host.now?.() ?? Date.now();

  constructor(private readonly host: OutgoingHost) {
    this.sizes = new MoveSizes(host);
    this.record = new OutgoingRecord(host, {
      clock: this.clock,
      say: (...args) => this.say(...args),
      ask: (...args) => this.ask(...args),
    });
  }

  moving(): boolean {
    return this.running !== null;
  }

  /**
   * The Ready list for `deviceId`: each gap the captain should know before
   * moving there. `devices` asks your other devices to check that computer
   * too, which only the move's own Ready list shows (`inf:home-move:ready`).
   */
  async ready(
    deviceId: string,
    leave: MoveLeave = KEEP_BOTH,
    address?: string,
    options: { devices?: boolean } = {},
  ): Promise<HomeMoveReady> {
    return (await this.check(deviceId, leave, address, options)).ready;
  }

  /**
   * `devices` asks your other devices to check that computer too; Move now's
   * own read leaves them out, since nothing they find blocks the move.
   */
  private async check(
    deviceId: string,
    leave: MoveLeave,
    address?: string,
    options: { devices?: boolean } = {},
  ): Promise<{ ready: HomeMoveReady; secrets: SecretsRoute; stay?: StayReason; left: number }> {
    const signal = this.host.remoteAccessSignal?.();
    signal?.throwIfAborted();
    const { left, ...ready } = await this.readyList(deviceId, leave, address, options, signal);
    signal?.throwIfAborted();
    return {
      ready: { ...ready, gaps: ready.gaps.slice(0, 64) },
      secrets: ready.secrets,
      ...(ready.stay ? { stay: ready.stay } : {}),
      left: left ?? 0,
    };
  }

  private async readyList(
    deviceId: string,
    leave: MoveLeave,
    address: string | undefined,
    options: { devices?: boolean },
    signal?: AbortSignal,
  ): Promise<HomeMoveReady & { secrets: SecretsRoute; stay?: StayReason; left?: number }> {
    let secrets: SecretsRoute = "stay";
    let stay: StayReason | undefined;
    const computer = this.host.computer(deviceId);
    const name = computer?.name ?? deviceId;
    const shown = computer?.shown ?? deviceId;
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
    signal?.throwIfAborted();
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
    const canGiveAddress = this.host.speaksAddedAddress?.(deviceId) === true;
    const given = canGiveAddress ? address : undefined;
    let addressCheck: HomeMoveReady["addressCheck"];
    if (facts.addresses.length === 0)
      gaps.push({ id: "addresses", level: "blocks", text: words.noAddresses(name) });
    let reached: string | undefined;
    let devices: DialFound[] | undefined;
    if (facts.addresses.length) {
      // Only an address that answers with that computer's own key keeps the devices with the first mate after the move.
      let reach: ReachResult;
      try {
        ({ reach, devices } = await this.reach(
          deviceId,
          (channel, args) => this.host.ask(deviceId, channel, args),
          given,
          { devices: options.devices },
          signal,
        ));
        if (given) addressCheck = checkedAddress(reach, given);
      } catch {
        gaps.push({ id: "out-of-reach", level: "blocks", text: words.outOfReach(name) });
        return { deviceId, name, gaps, secrets };
      }
      [reached] = reach.answered;
      if (!reach.answered.length)
        gaps.push({
          id: "reach",
          level: "blocks",
          ...words.reachNone(shown, withoutGivenTried(reach, given)),
        });
    }
    const size = await this.sizes.read();
    const short = spaceShort(size, facts);
    const offer = (freeBytes: number, needBytes: number) =>
      this.host.cleanupOffered?.()
        ? { offer: "cleanup-look" as const, space: { freeBytes, needBytes } }
        : {};
    if (short)
      gaps.push({
        id: "space",
        level: "blocks",
        text: words.space(shown, short.free, short.needs),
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
    signal?.throwIfAborted();
    const tasks = await this.host.localTasks(deviceId, signal);
    // A computer that stopped answering is its own line, once, never a reason a task cannot move.
    if (tasks.some((task) => !task.movable && task.unanswered))
      gaps.push({ id: "stopped-answering", level: "blocks", text: words.stoppedAnswering(shown) });
    for (const task of tasks)
      if (!task.movable && !task.unanswered)
        gaps.push({
          id: `task-${task.id}`.slice(0, 64),
          level: "blocks",
          text: words.taskStays(task.refusal ?? task.id),
        });
    // Where the devices go first is the first note, after every line that blocks.
    if (reached && addressCheck !== "reached")
      gaps.push({ id: "reached", level: "notes", text: words.reached(shown, reached) });
    // What your other devices found follows and never blocks: the captain's answer was to warn.
    if (devices) gaps.push(...devicesLines(shown, devices));
    const moving = tasks.filter((task) => task.movable);
    if (moving.length)
      gaps.push({ id: "tasks", level: "notes", text: words.tasksMoveFirst(moving.length, name) });
    if (facts.ownRecord)
      gaps.push({ id: "own-record", level: "notes", text: words.ownRecord(name) });
    // Nothing here is copied; the first mate arriving there takes over the sign-ins it holds.
    const there = await this.host.signInsThere?.(deviceId).catch(() => null);
    const signIns = [
      ...this.host.providers().filter((p) => !there?.providers.includes(p.id)),
      ...this.host.forges().filter((f) => !there?.forges.includes(f.host)),
    ].map((held) => held.name);
    if (signIns.length)
      gaps.push({ id: "sign-ins", level: "notes", text: words.signInAgain(name, signIns) });
    for (const computer of this.host.sshComputers())
      gaps.push({
        id: `ssh-${computer.id}`.slice(0, 64),
        level: "notes",
        text:
          computer.id === deviceId
            ? words.destinationSsh(shown)
            : words.overSsh(computer.name, name),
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
                  shown,
                  facts.secrets?.own === true,
                  leave.control ? (this.host.moveSecrets?.approvers ?? "devices") : "devices",
                )
              : stay
                ? words.secretsStay(shown, stay)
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
    gaps.push(...(await programsMissing(this.host, deviceId, name)));
    for (const project of await this.uncommitted())
      gaps.push({
        id: `uncommitted-${project.id}`.slice(0, 64),
        level: "notes",
        text: words.uncommitted(project.path),
      });
    if (this.host.dictationOn())
      gaps.push({ id: "dictation", level: "notes", text: words.dictation(name) });
    return {
      deviceId,
      name,
      gaps,
      secrets,
      ...(stay ? { stay } : {}),
      left: facts.leftBytes ?? 0,
      ...(canGiveAddress ? { canGiveAddress: true } : {}),
      ...(addressCheck ? { addressCheck } : {}),
    };
  }

  /**
   * The destination's reach check (`home-move-reach`): it listens at each
   * address it would offer, and every one is dialed at once, pinned to the
   * key this home keeps for it.
   */
  private async reach(
    deviceId: string,
    ask: (channel: string, args: unknown) => Promise<unknown>,
    given?: string,
    options: { devices?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<{ reach: ReachResult; devices?: DialFound[] }> {
    signal?.throwIfAborted();
    const answer = homeReachAnswerSchema.parse(await ask(HOME_REACH_ORDER, []));
    signal?.throwIfAborted();
    const pin = this.host.pinOf(deviceId);
    // Your devices dial only while that computer listens, so beside this dial.
    const listening = devicesDialAt(answer, given);
    const askDevices = options.devices ? this.host.devicesReach : undefined;
    const [reach, devices] = await Promise.all([
      this.dialHere(answer, pin, given, signal),
      askDevices && pin !== undefined && listening.length
        ? askDevices(deviceId, { addresses: listening, pin }).catch(() => undefined)
        : undefined,
    ]);
    return { reach, ...(devices ? { devices } : {}) };
  }

  private async dialHere(
    answer: HomeReachAnswer,
    pin: string | undefined,
    given: string | undefined,
    signal?: AbortSignal,
  ): Promise<ReachResult> {
    const reach = await dialReach(
      given
        ? {
            ...answer,
            addresses: [
              { address: given },
              ...answer.addresses.filter(({ address }) => address !== given),
            ],
          }
        : answer,
      pin,
      this.host.dial,
      REACH_DIAL_MS,
      this.host.dialTailscale?.(),
      signal,
    );
    const refused = this.host.localNetworkRefused;
    if (!refused || !mayBeHeldHere(reach) || !(await refused(signal))) return reach;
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
    const own = line === "space" ? undefined : await this.host.ownName();
    const label = own ?? ready.name;
    const shown = own ?? this.shownOf(deviceId, ready.name);
    const gap = ready.gaps.find((each) => each.id === line);
    if (!gap) {
      // A list that could not read the computer says nothing of its room.
      const unread = ready.gaps.find(
        (each) => each.id === "out-of-reach" || each.id === "not-work",
      );
      return unread ? { ok: false, text: unread.text } : { ok: true, text: words.lookRoom(shown) };
    }
    if (!gap.offer || !gap.space || !this.host.askLook) return { ok: false, text: words.lookOff() };
    this.host.askLook({
      computerId: line === "space" ? deviceId : null,
      label,
      line,
      freeBytes: gap.space.freeBytes,
      needBytes: gap.space.needBytes,
    });
    return { ok: true, text: words.lookStarted(shown) };
  }

  /**
   * The captain's click: starts the move to `deviceId` when nothing on its
   * Ready list blocks it, and answers at once; the move says where it stands
   * in progress pushes, the first before this answers.
   */
  async start(
    deviceId: string,
    leave: MoveLeave = KEEP_BOTH,
    address?: string,
  ): Promise<{ ok: boolean; text: string }> {
    if (this.running || this.starting) return { ok: false, text: HOME_MOVE_WORDS.alreadyMoving };
    const signal = this.host.remoteAccessSignal?.();
    signal?.throwIfAborted();
    this.starting = true;
    const move = randomUUID();
    let ready: HomeMoveReady;
    let secrets: Running["secrets"];
    let left = 0;
    try {
      const checked = await this.check(deviceId, leave, address);
      ready = checked.ready;
      left = checked.left;
      if (address && ready.addressCheck !== "reached")
        return {
          ok: false,
          text: HOME_MOVE_WORDS.givenAddressFailed(
            this.shownOf(deviceId, ready.name),
            address,
            ready.addressCheck,
          ),
        };
      const blocking = ready.gaps.find((gap) => gap.level === "blocks");
      if (blocking) return { ok: false, text: blocking.text };
      // Kept here and not going: the move's first and last steps say so, as
      // the Ready list the captain read may have said they go.
      if (checked.stay) secrets = "stay";
      if (checked.secrets === "move") {
        signal?.throwIfAborted();
        const answer = await this.confirmSecrets(
          move,
          deviceId,
          this.shownOf(deviceId, ready.name),
        );
        if (answer === "refused") return { ok: false, text: HOME_MOVE_WORDS.secretsRefused };
        secrets = answer === "confirmed" ? { sealed: false } : "stay";
      }
    } finally {
      this.starting = false;
    }
    signal?.throwIfAborted();
    const resumes = this.host.speaksResume?.(deviceId) === true;
    // Read without waiting: an await here would let a second click in before `running` is set.
    const size = this.sizes.known();
    const running: Running = {
      steps: new MoveSteps(
        this.clock,
        {
          projects: this.host.projects().length,
          ...(size
            ? { projectBytes: size.projects, recordBytes: size.record, recordFiles: size.files }
            : {}),
        },
        { secretsStay: secrets === "stay" },
      ),
      remoteSignal: signal,
      move,
      to: deviceId,
      leave,
      name: ready.name,
      cancelled: false,
      frozen: false,
      ...(resumes ? { resumes } : {}),
      ...(address ? { givenAddress: address } : {}),
      ...(resumes && left > 0 ? { reuse: true } : {}),
      ...(secrets ? { secrets } : {}),
    };
    this.running = running;
    void this.run(running).finally(() => {
      if (this.running === running) this.running = null;
    });
    return { ok: true, text: startedWords(running, this.shownOf(running.to, running.name)) };
  }

  /** The destination's name for a translated line, in the language the core speaks now. */
  private shownOf(deviceId: string, name: string): string {
    return this.host.computer(deviceId)?.shown ?? name;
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
    const now = this.clock();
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
    running.steps.failed();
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
    running.step = {
      stage,
      text,
      ...(done !== undefined ? { done } : {}),
      ...(total !== undefined ? { total } : {}),
    };
    this.latest = {
      deviceId: running.to,
      name: running.name,
      stage,
      // A refusal's reason or every address tried can run past what a window reads; its preload drops a longer one.
      text: homeMoveText(text),
      ...(startHere ? { startHere } : {}),
      ...(done !== undefined ? { done } : {}),
      ...(total !== undefined ? { total } : {}),
      move: running.steps.snapshot(),
    };
    this.host.emit(this.latest);
  }

  /** Where the running move stands, as its last push said, or null with no move running. */
  now(): HomeMoveProgress | null {
    return this.running ? this.latest : null;
  }

  private async run(running: Running): Promise<void> {
    const words = HOME_MOVE_WORDS;
    let movedHome: { deviceId: string; key: string; cert: string } | null = null;
    let pending: PendingMove;
    let list: MoveList | null = null;
    try {
      // The move's first step, said before `start` answers, since nothing
      // here awaits before it: asking each started task to move can take a
      // while before the tasks step, and with no step the Ready list would
      // offer Move now again meanwhile.
      this.say(running, "copying", startedWords(running, this.shownOf(running.to, running.name)));
      await this.moveTasks(running);
      const projects = await this.sendProjects(running);
      list = new MoveList(join(this.host.stagingDir, running.move, LIST_FILE));
      await this.record.sendRecord(running, list, false);
      // The destination answers now, or the move waits for it before it stops
      // anything; a pause can last days, so the Ready list's lines that keep
      // two computers from both running the first mate are read again here.
      const facts = homeMoveFactsSchema.parse(await this.ask(running, HOME_READY_ORDER, []));
      if (facts.firstMateRunning) throw new Error(words.firstMateThere(running.name));
      if (facts.appVersion !== this.host.appVersion)
        throw new Error(words.version(running.name, facts.appVersion, this.host.appVersion));
      // So is the reach check: an address may have gone while the copy crossed.
      const { reach } = await this.reach(
        running.to,
        (channel, args) => this.ask(running, channel, args),
        running.givenAddress,
        {},
        running.remoteSignal,
      );
      if (running.givenAddress) {
        const outcome = checkedAddress(reach, running.givenAddress);
        if (outcome !== "reached")
          throw new Error(
            words.givenAddressFailed(
              this.shownOf(running.to, running.name),
              running.givenAddress,
              outcome,
            ),
          );
      }
      if (!reach.answered.length)
        throw new Error(words.reachNoneSaid(this.shownOf(running.to, running.name), reach));
      running.reached = reach.answered;
      if (running.cancelled) throw new Cancelled();
      running.remoteSignal?.throwIfAborted();
      // The stop: nothing the first mate does changes the record from here.
      running.frozen = true;
      this.say(running, "stopping", words.stopping);
      this.host.hold(words.holding(running.name));
      await this.host.quiesce();
      const ownName = await this.host.ownName();
      movedHome = this.host.addMovedHome(ownName, running.to);
      this.host.leaveBehind?.(movedHome.deviceId, running.leave);
      if (typeof running.secrets === "object")
        running.secrets.sealed = await (
          this.host.moveSecrets?.seal(
            running.move,
            // A computer left without Can control answers no approval (`MoveLeave`).
            running.leave.control
              ? { label: ownName.slice(0, 160), paired: movedHome.deviceId }
              : undefined,
          ) ?? Promise.resolve(false)
        ).catch(() => false);
      await this.record.sendRecord(running, list, true);
      const head: HomeMoveManifestHead = {
        version: 1,
        projects,
        from: { userData: this.host.userData, homeDir: this.host.homeDir },
        name: (await this.host.ownName()).slice(0, 160),
        ...(running.givenAddress
          ? { checkedAddress: { at: running.givenAddress, by: movedHome.deviceId } }
          : {}),
        signIns: {
          providers: this.host.providers().slice(0, 64),
          forges: this.host.forges().slice(0, 64),
        },
      };
      const manifestSha256 = await this.record.sendManifest(running, head, list);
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
      if (!running.remoteSignal?.aborted && (cancelled || running.frozen || !running.resumes))
        void this.host
          .ask(running.to, HOME_ABANDON_ORDER, [
            { move: running.move, ...(cancelled && running.resumes ? { cancelled } : {}) },
          ])
          .catch(() => {});
      if (movedHome) this.host.removeMovedHome(movedHome.deviceId);
      rmSync(join(this.host.stagingDir, running.move), { recursive: true, force: true });
      // A cancel before the stop ends the pass too, which nothing sealed with yet.
      this.host.moveSecrets?.drop(running.move, running.to);
      if (!cancelled) running.steps.failed();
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
      steps: new MoveSteps(this.clock, { projects: 0 }, { resumed: true }),
      move: pending.move,
      to: pending.to,
      name: pending.name,
      // The record it sent already says what this computer keeps (`leaveBehind` runs before the mark is written).
      leave: KEEP_BOTH,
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
    running.steps.begin("start");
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
    const stopAsking = this.askArriveSteps(running);
    // Each refusal is followed by the abandon; one that did not drop the move
    // asks the arrive again, which answers the arrival once it is there.
    try {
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
    } finally {
      stopAsking();
    }
    if (!arrived) {
      this.host.moveSecrets?.drop(pending.move, pending.to);
      this.host.removeMovedHome(pending.movedHome.deviceId);
      rmSync(this.host.stagingDir, { recursive: true, force: true });
      running.steps.failed();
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
    running.steps.moved();
    this.say(
      running,
      "moved",
      running.secrets === undefined
        ? words.moved(running.name)
        : running.secrets !== "stay" && running.secrets.sealed
          ? words.movedSecretsWent(this.shownOf(running.to, running.name))
          : words.movedSecretsStayed(this.shownOf(running.to, running.name)),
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
   * Asks the destination how far its arrive went, for the start row. A
   * destination without `home-move-arrive-steps` is never asked, and its
   * start shows only its time so far.
   */
  private askArriveSteps(running: Running): () => void {
    if (this.host.speaksArriveSteps?.(running.to) !== true) return () => {};
    const ask = (channel: string, args: unknown) => this.host.ask(running.to, channel, args);
    return askArriveSteps(
      ask,
      running.move,
      this.host.arriveStepsAskMs ?? ARRIVE_STEPS_ASK_MS,
      (answer) => {
        if (this.running !== running) return;
        running.steps.arriving(answer);
        this.sayAgain(running);
      },
    );
  }

  /** The running move's last push again, with where its steps stand now. */
  private sayAgain(running: Running): void {
    if (!this.latest || this.running !== running) return;
    this.latest = { ...this.latest, move: running.steps.snapshot() };
    this.host.emit(this.latest);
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
        running.steps.waiting(false);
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
        running.steps.waiting(false);
        return answer;
      } catch (caught) {
        if (!(caught instanceof DeviceOutOfReachError)) throw caught;
        running.asking = false;
        const now = this.clock();
        running.outSince ??= now;
        // A destination out of reach this long may never answer: the captain may start the first mate here again.
        const offer =
          running.pending !== undefined &&
          now - running.outSince >= (this.host.offerMs ?? START_HERE_OFFER_MS);
        running.steps.waiting(true);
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
      running.remoteSignal?.throwIfAborted();
      const local = await this.host.localTasks(running.to, running.remoteSignal);
      if (local.some((task) => !task.movable && task.unanswered && !asked.has(task.id)))
        throw new Error(words.stoppedAnswering(this.shownOf(running.to, running.name)));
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
      if (!left.length) {
        running.steps.tasks(asked.size, asked.size);
        return;
      }
      if (running.cancelled) {
        for (const id of asked) this.host.cancelTask(id);
        throw new Cancelled();
      }
      for (const task of left) {
        if (asked.has(task.id)) continue;
        running.remoteSignal?.throwIfAborted();
        asked.add(task.id);
        const done = await this.host.moveTask(task.id, running.to);
        if (!done.ok) throw new Error(done.text);
      }
      running.steps.tasks(asked.size - left.length, asked.size);
      this.say(running, "tasks", words.tasks(asked.size - left.length, asked.size, running.name));
      await wait(1_000, undefined, { signal: running.remoteSignal });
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
    const all = this.host.projects();
    for (const [index, project] of all.entries()) {
      if (running.cancelled) throw new Cancelled();
      running.steps.projects(index, all.length);
      this.say(running, "copying", HOME_MOVE_WORDS.projects(index + 1, all.length, running.name));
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
      if (bundled) await this.record.sendOrTake(running, path, file);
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
      running.remoteSignal?.throwIfAborted();
      if (!running.frozen && running.cancelled) throw new Cancelled();
      try {
        const answer = await this.host.ask(running.to, channel, args);
        running.remoteSignal?.throwIfAborted();
        return answer;
      } catch (caught) {
        running.remoteSignal?.throwIfAborted();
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
   * reach again or the captain cancels, saying so in the move's words with
   * where the copy stood, and marking the step it waits in.
   */
  private untilBack(running: Running): Promise<void> {
    running.away ??= (async () => {
      const step = running.step;
      running.steps.waiting(true);
      this.say(
        running,
        "copying",
        HOME_MOVE_WORDS.waitingInCopy(this.shownOf(running.to, running.name)),
        step?.done,
        step?.total,
      );
      // One wait at least: a cut connection fails its asks at once while it
      // still reads in reach until its socket closes, which only a turn of
      // the event loop lets happen.
      do await wait(ASK_AGAIN_MS, undefined, { signal: running.remoteSignal });
      while (!running.cancelled && !this.host.inReach(running.to));
      running.steps.waiting(false);
      if (!running.cancelled && step)
        this.say(running, step.stage, step.text, step.done, step.total);
    })().finally(() => {
      running.away = undefined;
    });
    return running.away;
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

/** The captain started the first mate here again: the commit stops asking. */
class StartedHere extends Error {}

function reason(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

export { HOME_MOVE_CHANGE };

/** The move's first step, which says when the Secrets kept here stay. */
function startedWords(running: Running, shown: string): string {
  return running.secrets === "stay"
    ? HOME_MOVE_WORDS.startedSecretsStay(shown)
    : HOME_MOVE_WORDS.started(running.name);
}
