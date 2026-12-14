import { createHash } from "node:crypto";
import { secretStateSchema } from "@shared/secrets";
import type { EndState, HistoryItem } from "./journal";

/** How many settled uses of each app sign-in stay whole in Use history (docs/secrets.md, "History"). */
export const WHOLE_SIGN_IN_USES = 10;
/**
 * How many uses wait to be counted before the journal folds them on disk.
 * Folding rewrites the whole journal, so it runs once per this many uses
 * rather than at each one; Use history counts them meanwhile all the same.
 */
export const FOLD_SIGN_IN_USES_AT = 100;

/** A use's end: every state but waiting and running. */
export type SettledState = EndState | "completed";

/**
 * The uses an app sign-in covered on one day, counted on one journal line
 * (docs/secrets.md, "History"). It names no request, so a build that predates
 * it skips the line, as it skips any line whose request it never saw.
 */
export type CountedEntry = {
  kind: "counted";
  /** The service's label, as its uses' `program`. */
  program: string;
  secrets: string[];
  reason: string;
  /** The day the counted uses were asked on, in this computer's time zone: `YYYY-MM-DD`. */
  day: string;
  /** When the first and the newest counted use were asked. */
  first: number;
  last: number;
  /** How the newest counted use ended, which a view that predates counting shows. */
  state: SettledState;
  /** How many counted uses ended each way. */
  states: Partial<Record<SettledState, number>>;
};

export type Counting = {
  /** Settled uses of each service, secrets and reason kept whole. */
  keep: number;
  /** Uses waiting to be counted that fold the journal on disk. */
  at: number;
  /** The day a use counts on. */
  day: (at: number) => string;
};

/** A calendar day in this computer's own time zone, the one Use history shows. */
export function localDay(at: number): string {
  const date = new Date(at);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export const COUNTING: Counting = {
  keep: WHOLE_SIGN_IN_USES,
  at: FOLD_SIGN_IN_USES_AT,
  day: localDay,
};

/** Uses of one service with the same secrets and reason count together. */
function serviceOf(use: Pick<HistoryItem, "program" | "secrets" | "reason">): string {
  return JSON.stringify([use.program, use.reason, use.secrets]);
}

function settled(state: HistoryItem["state"]): state is SettledState {
  return state !== "waiting" && state !== "executing";
}

/**
 * The whole uses that count instead: each settled use an app sign-in covered,
 * but the newest `keep` of its service, secrets and reason. A use still
 * waiting or running, and every other use, stays whole.
 */
export function countable(whole: readonly HistoryItem[], keep: number): Set<string> {
  const services = new Map<string, string[]>();
  for (const use of whole) {
    if (!use.signIn || !settled(use.state)) continue;
    const key = serviceOf(use);
    const requests = services.get(key);
    if (requests) requests.push(use.request);
    else services.set(key, [use.request]);
  }
  const folded = new Set<string>();
  for (const requests of services.values())
    for (const request of requests.slice(0, Math.max(0, requests.length - keep)))
      folded.add(request);
  return folded;
}

/**
 * The counted lines once `uses` join the lines already counted: one per
 * service, secrets, reason and day, adding up every use either held.
 */
export function countedEntries(
  counted: readonly CountedEntry[],
  uses: readonly HistoryItem[],
  day: Counting["day"],
): CountedEntry[] {
  const lines = new Map<string, CountedEntry>();
  const add = (entry: CountedEntry) => {
    const key = `${serviceOf(entry)}\n${entry.day}`;
    const line = lines.get(key);
    if (!line) {
      lines.set(key, { ...entry, secrets: [...entry.secrets], states: { ...entry.states } });
      return;
    }
    line.first = Math.min(line.first, entry.first);
    if (entry.last >= line.last) {
      line.last = entry.last;
      line.state = entry.state;
    }
    for (const [state, uses] of Object.entries(entry.states) as [SettledState, number][])
      line.states[state] = (line.states[state] ?? 0) + uses;
  };
  for (const entry of counted) add(entry);
  for (const use of uses) {
    if (!settled(use.state)) continue;
    add({
      kind: "counted",
      program: use.program,
      secrets: use.secrets,
      reason: use.reason,
      day: day(use.requestedAt),
      first: use.requestedAt,
      last: use.requestedAt,
      state: use.state,
      states: { [use.state]: 1 },
    });
  }
  return [...lines.values()].sort(
    (a, b) => a.last - b.last || countedRequest(a).localeCompare(countedRequest(b)),
  );
}

/** A counted line's stable name in the view, one per service, secrets, reason and day. */
function countedRequest(entry: CountedEntry): string {
  const service = createHash("sha256").update(serviceOf(entry)).digest("hex").slice(0, 16);
  return `counted:${entry.day}:${service}`;
}

/**
 * A counted line as Use history lists it: newest use's time and end, with the
 * count. Its ends follow the states' own order, so a line reads the same
 * whichever order its uses were added up in.
 */
export function countedItem(entry: CountedEntry): HistoryItem {
  const states: Partial<Record<SettledState, number>> = {};
  for (const state of secretStateSchema.options) {
    const uses = entry.states[state as SettledState];
    if (uses) states[state as SettledState] = uses;
  }
  return {
    request: countedRequest(entry),
    intent: "",
    program: entry.program,
    secrets: [...entry.secrets],
    reason: entry.reason,
    requestedAt: entry.last,
    state: entry.state,
    signIn: true,
    counted: {
      uses: Object.values(states).reduce((sum, uses) => sum + uses, 0),
      first: entry.first,
      states,
    },
  };
}

/**
 * Puts each counted line among the kept ones by time: before the first kept
 * one asked after its newest use. The kept ones keep their own order.
 */
export function amongKept<T>(
  kept: readonly T[],
  counted: readonly T[],
  at: (one: T) => number,
): T[] {
  const merged: T[] = [];
  let next = 0;
  for (const one of kept) {
    while (next < counted.length && at(counted[next] as T) <= at(one))
      merged.push(counted[next++] as T);
    merged.push(one);
  }
  return [...merged, ...counted.slice(next)];
}

/**
 * Use history as a person reads it (docs/secrets.md, "History"): the whole
 * uses in journal order, less each app sign-in's settled uses beyond its
 * newest `keep`, which join the counted lines, one per service and day.
 */
export function countedHistory(
  whole: readonly HistoryItem[],
  counted: readonly CountedEntry[],
  counting: Counting,
): HistoryItem[] {
  const folded = countable(whole, counting.keep);
  const lines = countedEntries(
    counted,
    whole.filter((use) => folded.has(use.request)),
    counting.day,
  ).map(countedItem);
  return amongKept(
    whole.filter((use) => !folded.has(use.request)),
    lines,
    (use) => use.requestedAt,
  );
}
