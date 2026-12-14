import type { WorkShape } from "@shared/routingPolicy";
import { BATCH_CHECK, isRedCheckState } from "../forge";
import type { ThinkingLevel } from "../session/session";
import type { WakeFacts } from "./wakes";

/**
 * A task's conversations once its approved builder rested (INF-10951 part 2;
 * docs/forge.md, "A repair of an approved change"). Part 1 ends the builder's
 * conversation while its approval waits (`restBuilder`); from then a host
 * row that asks for work opens a fresh conversation on the same task, routed
 * as a grounded fix, instead of the builder's own. Each conversation keeps
 * the level it opened at, so a reopen asks for it again, and the captain's
 * words bring the builder back at its own.
 *
 * Kept on the task's running-work row (`TaskExecution.conversations`); a task
 * whose builder never rested has none, and opens as it always did.
 */
export type ConversationLevel = {
  model: { provider: string; id: string };
  thinkingLevel: ThinkingLevel;
  /** A Quick task's open asks a rung lower (`reopenedOn`). */
  quick?: true;
  /** The account it ran on, here or on the computer that runs it. */
  accountId?: string;
};

export type ConversationLane = {
  /** The builder's own conversation, as it stood when it last rested. */
  builder: {
    token: string;
    /** Absent when the conversation never said what it opened on. */
    level?: ConversationLevel;
    /** The task's version when it rested, for the wake that brings it back. */
    head?: string;
  };
  /** The newest repair conversation, once one opened. */
  repair?: {
    /** Absent until its open was accepted and recorded. */
    token?: string;
    level: ConversationLevel;
    /** The version it opened at. */
    head?: string;
  };
  /**
   * The conversation a rest let go while its version waited: while the record
   * still names it, a host row asking for work opens a repair. Cleared once
   * another conversation opens, so a conversation that ended any other way
   * (a quit, a move) reopens as it always did.
   */
  rested?: string;
  /** Which conversation worked last: the first mate's words reopen it. */
  lastWorked: "builder" | "repair";
  /**
   * What the next open is for, set by words that arrived with no
   * conversation open: the captain's bring the builder back, the first
   * mate's the one that worked last. The captain's win.
   */
  next?: "builder" | "last";
  /** The builder heard of the repair since it last worked; cleared when a repair opens. */
  told?: true;
};

/** Who sent a row that arrived with no conversation open. */
export type Sender = "host" | "captain" | "firstmate";

/** The level a repair opens at: Normal for every repair, the builder's own for two kinds. */
export type RepairLevel = "normal" | "builder";

/**
 * Which level a host row opens its repair at (plan part 2): a change its batch
 * sent back, and a held batch of one - the batch's own check reads failed on
 * the change's checks, which the crewmate hears only when it was alone in
 * that batch - keep the builder's level, since they repair the change's own
 * fault; every other row is a grounded fix of the approved version, at Normal.
 */
export function repairLevelOf(facts: WakeFacts | undefined): RepairLevel {
  if (facts?.kind === "batch-sent-back") return "builder";
  if (
    facts?.kind === "checks-settled" &&
    (facts.checks ?? []).some(
      (check) =>
        check.name === BATCH_CHECK &&
        isRedCheckState(check.state as Parameters<typeof isRedCheckState>[0]),
    )
  )
    return "builder";
  return "normal";
}

/**
 * The lane after words or a row reached a task with no conversation open:
 * the captain's words ask for the builder, the first mate's for the one that
 * worked last unless the captain's already asked, and the host's change
 * nothing (`openChoice` reads its rows).
 */
export function laneOnSend(lane: ConversationLane, sender: Sender): ConversationLane {
  if (sender === "captain") return { ...lane, next: "builder" };
  if (sender === "firstmate" && lane.next === undefined) return { ...lane, next: "last" };
  return lane;
}

/**
 * The rows that answer what a conversation started itself - a background job
 * or heavy run it ran, a workflow run it started, reran or watched, a check-back or timed
 * wait it set, a write, secret use, program or browser handoff it asked for.
 * With none open they reopen the conversation the record names, as a row
 * with one open goes to the open one, never a fresh repair, which would read
 * a result without the work that asked for it.
 */
export const OWN_WORK_ROWS: ReadonlySet<WakeFacts["kind"]> = new Set<WakeFacts["kind"]>([
  "job-exit",
  "job-bound",
  "heavy-run-quiet",
  "check-back-ask",
  "check-back-bound",
  "timed-wait-over",
  "quiet-look",
  "run-watch",
  "write-answered",
  "secrets-use-started",
  "secrets-use-ended",
  "secrets-ask-ended",
  "secrets-bring-ended",
  "program-bound",
  "program-ended",
  "browser-returned",
  "browser-slot-free",
]);

/** What opens when the task has no conversation open and a delivery needs one. */
export type OpenChoice =
  /** The conversation the record names, at the level it opened at. */
  | { to: "current" }
  /** A fresh repair conversation, at Normal or the builder's level. */
  | { to: "repair"; level: RepairLevel }
  /** The builder's own conversation, at its own level; `told` when a repair worked since. */
  | { to: "builder"; told: boolean }
  /** The newest repair conversation again, at its own level. */
  | { to: "last-repair" };

/**
 * The router (INF-10951 part 2): which conversation a delivery opens on a
 * task with none open. The captain's words bring the builder back; the
 * first mate's reopen the one that worked last; host rows on a conversation
 * a rest let go open a repair at the highest level any of them asks, unless
 * one answers that conversation's own work (`OWN_WORK_ROWS`); any other open
 * reopens the conversation the record names.
 */
export function openChoice(
  lane: ConversationLane | undefined,
  sessionFile: string | null | undefined,
  hostRows: readonly (WakeFacts | undefined)[],
): OpenChoice {
  if (!lane) return { to: "current" };
  const repairWorked = lane.lastWorked === "repair" && lane.repair?.token !== undefined;
  if (lane.next === "builder") return { to: "builder", told: repairWorked && lane.told !== true };
  if (lane.next === "last")
    return repairWorked
      ? lane.repair?.token === sessionFile
        ? { to: "current" }
        : { to: "last-repair" }
      : sessionFile === lane.builder.token
        ? { to: "current" }
        : { to: "builder", told: false };
  if (
    lane.rested !== undefined &&
    lane.rested === sessionFile &&
    hostRows.length > 0 &&
    !hostRows.some((facts) => facts !== undefined && OWN_WORK_ROWS.has(facts.kind))
  )
    return {
      to: "repair",
      level: hostRows.some((facts) => repairLevelOf(facts) === "builder") ? "builder" : "normal",
    };
  return { to: "current" };
}

/** The lane once the conversation `choice` asked for opened as `token`. */
export function laneOnOpen(
  lane: ConversationLane,
  choice: OpenChoice,
  opened: { token: string; level?: ConversationLevel; head?: string },
): ConversationLane {
  const { next: _next, rested: _rested, ...rest } = lane;
  switch (choice.to) {
    case "repair": {
      const { told: _told, ...fresh } = rest;
      return {
        ...fresh,
        repair: {
          token: opened.token,
          level: opened.level ?? lane.builder.level ?? lane.repair?.level ?? FALLBACK_LEVEL,
          ...(opened.head ? { head: opened.head } : {}),
        },
        lastWorked: "repair",
      };
    }
    case "builder":
      return { ...rest, lastWorked: "builder", ...(choice.told ? { told: true as const } : {}) };
    case "last-repair":
      return { ...rest, lastWorked: "repair" };
    case "current":
      return {
        ...rest,
        lastWorked: opened.token === lane.repair?.token ? "repair" : "builder",
      };
  }
}

/**
 * The lane once the open `choice` asked for conversation `asked` was
 * accepted as `opened`. An open that reopens a conversation can still come
 * back as another - renewed, found unopenable, moved to another computer or
 * restarted as it waited - and that one takes the asked one's place, so a
 * reopen keeps its level and a rest is recorded on it. One whose kept model
 * left every level routed again, so it keeps the level it opened at.
 */
export function laneOnOpened(
  lane: ConversationLane,
  choice: OpenChoice,
  asked: string | null | undefined,
  opened: { token: string; level?: ConversationLevel; head?: string },
): ConversationLane {
  const next = laneOnOpen(lane, choice, opened);
  if (choice.to === "repair") return next;
  const placed = laneOnReplace(next, asked, opened);
  const level = opened.level;
  if (!level) return placed;
  if (placed.repair?.token === opened.token)
    return { ...placed, repair: { ...placed.repair, level } };
  if (placed.builder.token === opened.token)
    return { ...placed, builder: { ...placed.builder, level } };
  return placed;
}

/**
 * The lane once conversation `from` was replaced outside the router - a move
 * to another model, or a restart past the context limit - by `opened`: the
 * new one takes its place and level, so the captain's words, the first
 * mate's and a reopen find it. Words waiting for an open are served by this
 * one, so what they asked for next ends here, as a routed open's does: a
 * later host row on its rest opens a repair.
 */
export function laneOnReplace(
  current: ConversationLane,
  from: string | null | undefined,
  opened: { token: string; level?: ConversationLevel },
): ConversationLane {
  const { next: _next, ...served } = current;
  const lane = current.next === undefined ? current : served;
  if (!from || opened.token === from) return lane;
  if (lane.repair?.token === from)
    return {
      ...lane,
      repair: { ...lane.repair, token: opened.token, level: opened.level ?? lane.repair.level },
      lastWorked: "repair",
    };
  if (lane.builder.token === from)
    return {
      ...lane,
      builder: {
        ...lane.builder,
        token: opened.token,
        ...(opened.level ? { level: opened.level } : {}),
      },
      lastWorked: "builder",
    };
  return lane;
}

/** Never asked for: a repair always opens on a level its route chose. */
const FALLBACK_LEVEL: ConversationLevel = {
  model: { provider: "", id: "" },
  thinkingLevel: "medium",
};

/**
 * The lane once a rest let conversation `token` go (`restBuilder`): the
 * builder's level and version are kept when it is the builder's own.
 */
export function laneOnRest(
  lane: ConversationLane | undefined,
  token: string,
  level: ConversationLevel | undefined,
  head: string | undefined,
): ConversationLane {
  if (lane?.repair?.token === token) return { ...lane, rested: token, lastWorked: "repair" };
  // Words that arrived while the rest let it go keep what they asked for next.
  const rest = lane ?? { lastWorked: "builder" as const };
  return {
    ...rest,
    builder: {
      token,
      ...((level ?? (lane?.builder.token === token ? lane.builder.level : undefined))
        ? { level: level ?? lane?.builder.level }
        : {}),
      ...(head ? { head } : {}),
    },
    rested: token,
    lastWorked: "builder",
  } as ConversationLane;
}

/** The level a reopen of conversation `token` asks for, when the lane kept one. */
export function keptLevel(
  lane: ConversationLane | undefined,
  token: string | null | undefined,
): ConversationLevel | undefined {
  if (!lane || !token) return undefined;
  if (lane.repair?.token === token) return lane.repair.level;
  if (lane.builder.token === token) return lane.builder.level;
  return undefined;
}

/**
 * The work shape a repair routes by: a grounded fix of the approved version
 * (rule R6), with the captain's named model, premium ask and escalation
 * floor still winning (R0, R1a, R1b). A first mate's requested intelligence
 * and a program part's do not carry, nor an operation's kind: those
 * described the build, not the repair.
 */
export function repairShape(shape: WorkShape, taskId: string): WorkShape {
  const {
    intelligence: _intelligence,
    program_part: _part,
    deliverable: _deliverable,
    ...kept
  } = shape;
  return { ...kept, kind: "fix", basis: taskId, basis_verified: true };
}
