import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { InboxStore } from "../storage/inboxStore";
import type { RecordedRun, ScheduleStore } from "../storage/scheduleStore";
import { FIRSTMATE_USAGE_TASK_ID, type UsageStore } from "../storage/usageStore";
import type { TaskService } from "../tasks/taskService";
import { COLD_CACHE_SHARE, cacheShare, inLookWindow } from "./cacheHour";
import { type StandingWorkHost, standingWork, standingWorkText } from "./standingWork";

/**
 * The heartbeat (INF-6664 piece 2; docs/automation.md, "The heartbeat"): the
 * rule the Heartbeat runbook brings asks here on each tick whether a beat is
 * due, and a beat carries the standing list (`standingWork`). A beat goes out
 * only when one of two reasons holds, the captain's choice on the plan: the
 * list has a row marked new, or the first mate's prompt cache is about to
 * end after a quiet spell.
 */

const MINUTE_MS = 60_000;

/** The rule's interval, and the least time between two beats. */
export const HEARTBEAT_MINUTES = 55;

/**
 * Quiet beats in a row, with no other first mate turn among them, after
 * which the heartbeat rests until the first mate's next turn: twelve quiet
 * beats cost about one cold read (the plan's measure).
 */
export const REST_AFTER_BEATS = 12;

/** The fixed line a beat opens with, before the standing list. */
// i18n-exempt: sent to the first mate in English; History and the phone's automation page show it as sent
export const HEARTBEAT_LINE =
  'Heartbeat: a scheduled turn with no news in it. Read the standing list below as the Heartbeat runbook says, and end with one line that starts "Found:".';

/** What decides a quiet beat once one could go: whether the heartbeat rests. */
export type QuietFacts = {
  /** The newest beats in a row with no other first mate turn among them or since. */
  quietBeats: number;
  /** The share of its input the newest beat's first request read from the cache. */
  lastBeatCacheShare?: number;
};

export type HeartbeatFacts = {
  /** When the newest beat went out. */
  lastBeatAt?: number;
  /** When the first mate's newest request ended, as the usage ledger recorded it. */
  lastRequestEndedAt?: number;
  /** Whether the standing list has a row marked new. */
  newRow: boolean;
  /** Whether the provider that served the first mate's last request is known to keep its cache for an hour. */
  hourCache: boolean;
  /**
   * Called only inside the quiet window: it reads every first mate request
   * since the oldest of the newest beats, and the scheduler asks on every
   * tick for as long as no beat goes, so reading them on each ask stalled
   * the main process every minute (docs/automation.md, "The heartbeat").
   */
  quiet: () => QuietFacts;
};

export type HeartbeatAnswer = "deliver" | "wait" | "rest";

/**
 * Whether a beat is due now. A new row delivers once 55 minutes passed since
 * the last beat, resting or not, since it is news. A quiet beat needs a seat
 * whose cache is known to last an hour and from 50 to 58 minutes since the
 * first mate's last request ended, inside that hour, and answers `rest`
 * instead while the heartbeat rests.
 */
export function heartbeatDue(facts: HeartbeatFacts, now: number): HeartbeatAnswer {
  const beatPassed =
    facts.lastBeatAt === undefined || now - facts.lastBeatAt >= HEARTBEAT_MINUTES * MINUTE_MS;
  if (!beatPassed) return "wait";
  if (facts.newRow) return "deliver";
  if (!facts.hourCache || facts.lastRequestEndedAt === undefined) return "wait";
  // The ledger recorded the first mate's request when it ended, and the
  // hour counts from when it began, so measured from the end the shared
  // window (`cacheHour.ts`) keeps its margin for a request up to two
  // minutes long; a beat on a longer one may land cold, and the cold-beat
  // rest stops the ones after it.
  if (!inLookWindow(now - facts.lastRequestEndedAt)) return "wait";
  const { quietBeats, lastBeatCacheShare } = facts.quiet();
  const cold =
    quietBeats > 0 && lastBeatCacheShare !== undefined && lastBeatCacheShare < COLD_CACHE_SHARE;
  return quietBeats >= REST_AFTER_BEATS || cold ? "rest" : "deliver";
}

export type HeartbeatHost = {
  schedules: Pick<ScheduleStore, "runs">;
  usage: Pick<UsageStore, "readingsSince" | "lastReading">;
  tasks: TaskService;
  inbox: Pick<InboxStore, "woken" | "recordOnce">;
  waits: StandingWorkHost["waits"];
  repos: StandingWorkHost["repos"];
};

/** A beat ready to go: its prompt, and the step that marks its new rows told. */
export type HeartbeatBeat = { prompt: string; seen: () => void };

/** The facts `heartbeatDue` reads, from the rule's runs and the first mate's usage ledger. */
export function heartbeatFacts(host: HeartbeatHost, newRow: boolean): HeartbeatFacts {
  const beats = host.schedules
    .runs(HEARTBEAT_RULE_ID, REST_AFTER_BEATS + 1)
    .filter((run) => run.delivery !== "cancelled");
  const lastRequest = host.usage.lastReading(FIRSTMATE_USAGE_TASK_ID);
  return {
    ...(beats[0] ? { lastBeatAt: beats[0].firedAt } : {}),
    ...(lastRequest ? { lastRequestEndedAt: lastRequest.at } : {}),
    newRow,
    // The cache that matters is the one the last request wrote, on whichever seat served it.
    hourCache: lastRequest?.provider === CLAUDE_PROVIDER_ID,
    quiet: () => quietFacts(host, beats),
  };
}

/**
 * A beat's turn is the span from its run's firing to its settling (a turn's
 * last request is recorded before the turn settles its runs); a request
 * outside every beat's span is another turn.
 */
function quietFacts(host: HeartbeatHost, beats: RecordedRun[]): QuietFacts {
  const oldest = beats.at(-1);
  const readings = oldest ? host.usage.readingsSince(FIRSTMATE_USAGE_TASK_ID, oldest.firedAt) : [];
  const spans = beats.map((run) => ({
    from: run.firedAt,
    to:
      run.delivery === "waiting" || run.settledAt === null
        ? Number.POSITIVE_INFINITY
        : run.settledAt,
  }));
  let quietBeats = 0;
  for (const [index, span] of spans.entries()) {
    const counted = spans.slice(0, index + 1);
    const other = readings.some(
      (reading) =>
        reading.at > span.from &&
        !counted.some((beat) => reading.at >= beat.from && reading.at <= beat.to),
    );
    if (other) break;
    quietBeats += 1;
  }
  const newest = spans[0];
  const first = newest
    ? readings.find((reading) => reading.at >= newest.from && reading.at <= newest.to)
    : undefined;
  const share = first
    ? cacheShare({ input: first.input, cacheRead: first.cache_read, cacheWrite: first.cache_write })
    : undefined;
  return { quietBeats, ...(share !== undefined ? { lastBeatCacheShare: share } : {}) };
}

/** The beat due now, or undefined when none is. */
export function heartbeatBeat(host: HeartbeatHost, now: number): HeartbeatBeat | undefined {
  const list = standingWork(host, now);
  const facts = heartbeatFacts(
    host,
    list.rows.some((row) => row.new),
  );
  if (heartbeatDue(facts, now) !== "deliver") return undefined;
  return {
    prompt: `${HEARTBEAT_LINE}\n\n${standingWorkText(host.tasks, list, now)}`,
    seen: () => {
      for (const row of list.rows) if (row.new) host.inbox.recordOnce(row.taskId, row.once);
    },
  };
}
