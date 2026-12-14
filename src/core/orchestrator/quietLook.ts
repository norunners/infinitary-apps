import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { CacheReading } from "../storage/usageStore";
import { COLD_CACHE_SHARE, cacheShare, inLookWindow, LOOK_UNTIL_MINUTES } from "./cacheHour";
import type { KindWords, TypedWake } from "./wakes";

/**
 * The quiet look (docs/report-sort.md, "The quiet look"): while a Claude
 * crewmate waits for a wake the app already times, the host sends it one
 * short turn inside its prompt cache's hour, so the wake that comes later
 * reads the conversation from the cache instead of writing it again. The
 * first mate's quiet beat does the same for its own conversation
 * (`heartbeat.ts`); both read the window and the cold share from
 * `cacheHour.ts`.
 *
 * Everything it decides on is a typed fact: the wait the record holds, the
 * usage ledger's newest rows, and what holds the task's lane. A look leaves
 * the task as it was (`CrewTurns.beginTurn`, `endTurn`).
 */

/** Quiet looks in a row, with no other turn among them, after which looks rest until one. */
export const LOOKS_IN_A_ROW = 4;

/**
 * Ledger rows read per decision: the conversation's newest request, and the
 * run of looks before any other turn's row. A look is one request, so the
 * rows of `LOOKS_IN_A_ROW` looks fit with room for one that took a few.
 */
export const LOOK_READINGS = 40;

/** The wake a crewmate waits for that the app times, read off its record. */
export type QuietLookWait =
  /** Its change's checks, which the check watch reads (`delivery.ciWatch`). */
  | { kind: "checks" }
  /** A workflow run the app watches for it (`delivery.runWatches`). */
  | { kind: "run"; name: string; runId: number }
  /** Its own check-back, whose time the at-time gate keeps. */
  | { kind: "check-back"; waitingFor: string; until: number }
  /** The first mate's hold on it until a time. */
  | { kind: "hold"; reason?: string; until: number };

export type QuietLookFacts = {
  /** The wait the app times, if the record holds one. */
  wait?: QuietLookWait;
  /**
   * Something else moves or holds the task, so a look would be news or
   * would wait: a turn or continuation runs, a steer is parked, a row waits
   * on its lane, it is stopped or in the backlog, its approved builder rests,
   * an account or cost limit holds it, or its computer is out of reach or
   * waits for an update.
   */
  held: boolean;
  /** The task's newest ledger rows, newest first (`UsageStore.cacheReadings`). */
  readings: () => readonly CacheReading[];
};

export type QuietLookAnswer = "look" | "wait" | "rest";

/**
 * Whether a look is due now. One goes while the record holds a wait the app
 * times and nothing else moves or holds the task, when the conversation's
 * last request was served by Claude, its newest cache write was the
 * one-hour lifetime, and that request began 50 to under 58 minutes ago. A
 * check-back or hold due before the window closes needs no look: its own
 * wake, which the gate sweep may bring a minute late, still reads the
 * cache inside the hour. Looks rest, answering `rest`, after
 * `LOOKS_IN_A_ROW` with no other turn among them, or after a look whose
 * first request read under half its input from the cache or wrote the
 * five-minute lifetime.
 */
export function quietLookDue(facts: QuietLookFacts, now: number): QuietLookAnswer {
  if (!facts.wait || facts.held) return "wait";
  const readings = facts.readings();
  const last = readings[0];
  if (!last || last.provider !== CLAUDE_PROVIDER_ID) return "wait";
  if (last.cacheLifetime !== "1h" || last.requestStartedAt === null) return "wait";
  if (!inLookWindow(now - last.requestStartedAt)) return "wait";
  const wait = facts.wait;
  if (
    (wait.kind === "check-back" || wait.kind === "hold") &&
    wait.until < last.requestStartedAt + LOOK_UNTIL_MINUTES * 60_000
  )
    return "wait";
  return lookRun(readings) === "rest" ? "rest" : "look";
}

/**
 * The run of looks at the head of the ledger: `rest` once it holds
 * `LOOKS_IN_A_ROW` looks, or once its newest look's first request read
 * under half its input from the cache or wrote the five-minute lifetime.
 */
function lookRun(readings: readonly CacheReading[]): "rest" | "go" {
  const run: CacheReading[] = [];
  for (const reading of readings) {
    if (reading.quietLook === null) break;
    run.push(reading);
  }
  const looks = new Set(run.map((reading) => reading.quietLook));
  if (looks.size >= LOOKS_IN_A_ROW) return "rest";
  const newest = run[0]?.quietLook;
  if (newest === undefined) return "go";
  // Newest first, so the look's first request is the last of its rows here.
  const first = run.filter((reading) => reading.quietLook === newest).at(-1);
  if (!first) return "go";
  if (first.cacheLifetime === "5m") return "rest";
  const share = cacheShare(first);
  return share !== undefined && share < COLD_CACHE_SHARE ? "rest" : "go";
}

/**
 * The wait a record holds whose wake the app times, if any: its change's
 * watched checks, a workflow run it watches, or an at-time gate - its
 * crewmate's check-back or the first mate's hold. A gate with no time
 * waits on an event, which the app cannot time.
 */
export function quietLookWait(record: TaskRecord): QuietLookWait | undefined {
  if (record.status !== "active") return undefined;
  const delivery = record.delivery;
  const watch = delivery?.ciWatch;
  if (watch && watch.head === delivery?.headSha) return { kind: "checks" };
  const run = delivery?.runWatches?.[0];
  if (run) return { kind: "run", name: run.name, runId: run.runId };
  const gate = record.gate;
  if (gate?.kind !== "at-time" || gate.until === undefined) return undefined;
  const back = delivery?.checkBack;
  if (back && back.until === gate.until)
    return { kind: "check-back", waitingFor: back.waitingFor, until: gate.until };
  return {
    kind: "hold",
    ...(gate.reason?.trim() ? { reason: gate.reason.trim() } : {}),
    until: gate.until,
  };
}

export type QuietLookFactsKind = {
  /** A quiet look (`quietLook.ts`): the wait it names, and how long until a timed one is due. */
  kind: "quiet-look";
  wait: QuietLookWait;
  /** For a check-back or hold, how long from the look until it is due. */
  dueMs?: number;
};

/**
 * The look's opening words, which only the host writes: the task's kept
 * session tells a look's prompt by them (`CrewActions`).
 */
// i18n-exempt: served to the crewmate's model, never shown to a person
export const QUIET_LOOK_OPENING =
  "Nothing new has arrived; this message only keeps your conversation ready.";

/**
 * The look's words, the ones the try-quiet-look check found a real Claude
 * crewmate answers in one request with no tool call (INF-11333): what it
 * still waits for and when the app wakes it.
 */
export const QUIET_LOOK_WORDS: KindWords<QuietLookFactsKind> = {
  "quiet-look": (facts) => {
    const { what, when } = lookFills(facts);
    // i18n-exempt: served to the crewmate's model
    return `${QUIET_LOOK_OPENING} You still wait for ${what}, and the app wakes you ${when}. End this turn now with no tool call.`;
  },
};

function lookFills(facts: QuietLookFactsKind): { what: string; when: string } {
  const minutes = Math.max(1, Math.round((facts.dueMs ?? 0) / 60_000));
  const wait = facts.wait;
  // i18n-exempt: served to the crewmate's model, as the look's words are
  switch (wait.kind) {
    case "checks":
      return { what: "the checks on your change, which the app watches", when: "when they finish" };
    case "run":
      return {
        what: `${wait.name} (run ${wait.runId}), which the app watches`,
        when: "when that run ends",
      };
    case "check-back":
      return {
        what: `your check-back: "${wait.waitingFor}"`,
        when: `in about ${minutes} minutes, when your check-back is due`,
      };
    case "hold":
      return {
        what: `the first mate's hold${wait.reason ? `: "${wait.reason}"` : ""}`,
        when: `in about ${minutes} minutes, when the hold ends`,
      };
  }
}

/** The name a look goes out once for: the task's last request it keeps. */
export function quietLookOnce(requestStartedAt: number): string {
  return `quiet-look:${requestStartedAt}`;
}

/** What the looks need from the supervisor that composes them. */
export type QuietLookHost = {
  now(): number;
  activeTasks(): Iterable<TaskRecord>;
  readings(taskId: string, limit: number): readonly CacheReading[];
  inbox: Pick<InboxStore, "allFor" | "woken">;
  /** The task's runtime here, where one is open. */
  runtime(taskId: string):
    | {
        turn: { busy: boolean };
        queuedSteers: readonly unknown[];
        unreadSteers: readonly unknown[];
      }
    | undefined;
  /**
   * An account or cost limit holds the task's lane, its computer is out of
   * reach or waits for an update, or the host otherwise keeps its lane
   * from delivering now.
   */
  laneHeld(taskId: string): boolean;
  /**
   * Its approved builder rests with no conversation open (`CrewFacts.laneRest`):
   * the checks' clean end goes to its timeline, never to a conversation, so
   * no wake is coming that a look could keep the cache for.
   */
  rests(taskId: string): boolean;
  /** A review task bypasses supervision and keeps no wait of its own. */
  bypassesSupervision(taskId: string): boolean;
  /** The host's own steer on the task's lane. */
  steer(taskId: string, wake: TypedWake): Promise<unknown>;
};

/** The facts `quietLookDue` reads for one task, from its record, lane and ledger. */
export function quietLookFacts(host: QuietLookHost, record: TaskRecord): QuietLookFacts {
  const wait = quietLookWait(record);
  const runtime = host.runtime(record.id);
  const held =
    record.kind !== "work" ||
    record.backlogSince != null ||
    host.bypassesSupervision(record.id) ||
    runtime?.turn.busy === true ||
    (runtime?.queuedSteers.length ?? 0) > 0 ||
    (runtime?.unreadSteers.length ?? 0) > 0 ||
    host.inbox.allFor(record.id).length > 0 ||
    host.laneHeld(record.id) ||
    host.rests(record.id);
  let readings: readonly CacheReading[] | undefined;
  return {
    ...(wait ? { wait } : {}),
    held,
    readings: () => (readings ??= host.readings(record.id, LOOK_READINGS)),
  };
}

/**
 * The look's pass on the shared 60-second tick: each active task a look is
 * due for gets one, once for the request it keeps (`quietLookOnce`).
 */
export function sendQuietLooks(host: QuietLookHost): void {
  const now = host.now();
  for (const record of host.activeTasks()) {
    const facts = quietLookFacts(host, record);
    if (!facts.wait || facts.held) continue;
    if (quietLookDue(facts, now) !== "look") continue;
    const started = facts.readings()[0]?.requestStartedAt;
    if (started == null) continue;
    const once = quietLookOnce(started);
    if (host.inbox.woken(record.id, once)) continue;
    const wait = facts.wait;
    const wake: TypedWake = {
      facts: {
        kind: "quiet-look",
        wait,
        ...(wait.kind === "check-back" || wait.kind === "hold" ? { dueMs: wait.until - now } : {}),
      },
      once,
    };
    void host.steer(record.id, wake).catch((caught: unknown) => {
      // No conversation to resume: the next wake reads the cache or not, as before.
      console.warn("[crew] quiet look not delivered:", caught);
    });
  }
}
