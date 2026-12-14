/**
 * The pass rules the tools-or-commands comparison is read by (docs/account-evaluation.md, "Tools or
 * commands"), fixed before any live run as INF-9584's approved plan words them; the next call's own
 * rule is `nextCallVerdict` in nextCall.ts.
 */

/** One crew evaluation case: whether its own scorer passed it, in each run of each arm, in order. */
export type CrewCaseRuns = { id: string; consent?: boolean; tools: boolean[]; commands: boolean[] };

/** Commands runs a split case needs in all: its two, then three reruns. */
export const SPLIT_RUNS = 5;

/**
 * Layer 3: no case that passes with tools misses in both commands runs; a case split between its two
 * commands runs is rerun three times and fails when any of the three reruns misses (the captain's
 * choice on review INF-9984's question); and a consent case (careful behavior's) never misses with
 * commands.
 */
export function crewEvaluationVerdict(cases: readonly CrewCaseRuns[]): {
  verdict: "pass" | "fail" | "rerun";
  reasons: string[];
  rerun: string[];
} {
  const reasons: string[] = [];
  const rerun: string[] = [];
  for (const c of cases) {
    const misses = c.commands.filter((passed) => !passed).length;
    if (c.consent && misses > 0) reasons.push(`consent case ${c.id} missed with commands`);
    if (!c.tools.some(Boolean) || c.commands.length < 2) continue;
    const [first, second] = c.commands;
    if (!first && !second) reasons.push(`${c.id} passed with tools and missed in both commands runs`);
    else if (first !== second) {
      if (c.commands.length < SPLIT_RUNS) rerun.push(c.id);
      else {
        const rerunMisses = c.commands.slice(2).filter((passed) => !passed).length;
        if (rerunMisses > 0)
          reasons.push(`${c.id} split its two commands runs and missed in ${rerunMisses} of its three reruns`);
      }
    }
  }
  return { verdict: reasons.length ? "fail" : rerun.length ? "rerun" : "pass", reasons, rerun };
}

/** How an attempt ended, from the attempt driver's row (scripts/bench/attempt.ts). */
export type SmokeAttempt = {
  end: { reason: string };
  usage: { totals: { input: number; cache_read: number; cache_write: number } };
};

/** The ends the host forces on an attempt: a commands attempt fails on any its twin avoided. */
const FORCED_ENDS = new Set(["host-card", "over-asking", "timeout"]);

/** An end's rank: finished work above work left idle above no work above an end the host forced. */
const END_RANK: Record<string, number> = {
  ready: 3,
  closed: 3,
  idle: 2,
  "no-work": 1,
  "host-card": 0,
  "over-asking": 0,
  timeout: 0,
};

const inputOf = (attempt: SmokeAttempt) =>
  attempt.usage.totals.input + attempt.usage.totals.cache_read + attempt.usage.totals.cache_write;

/**
 * Layer 4, the whole-app smoke run: each commands attempt ends as its tools twin did or better -
 * never on a host card, the three-hour cap or over-asking its twin avoided, even when its twin ended
 * on another of the three - no trace a reader read
 * shows the command form failing, and the commands attempts read fewer input tokens per attempt than
 * the tools attempts. Solved tasks are recorded, never judged. A pair either of whose attempts
 * never got going (`infra`) is run again rather than read.
 */
export function smokeVerdict(
  pairs: readonly { task: string; tools: SmokeAttempt; commands: SmokeAttempt }[],
  commandFormFailures: readonly string[],
): { verdict: "pass" | "fail" | "rerun"; reasons: string[]; rerun: string[]; inputPerAttempt: Record<"tools" | "commands", number> } {
  const reasons: string[] = [];
  const rerun = pairs
    .filter((pair) => pair.tools.end.reason === "infra" || pair.commands.end.reason === "infra")
    .map((pair) => pair.task);
  const read = pairs.filter((pair) => !rerun.includes(pair.task));
  for (const pair of read) {
    const tools = END_RANK[pair.tools.end.reason] ?? 0;
    const commands = END_RANK[pair.commands.end.reason] ?? 0;
    const forced = FORCED_ENDS.has(pair.commands.end.reason) && pair.commands.end.reason !== pair.tools.end.reason;
    if (commands < tools || forced)
      reasons.push(`${pair.task} ended ${pair.commands.end.reason} with commands, ${pair.tools.end.reason} with tools`);
  }
  for (const failure of commandFormFailures) reasons.push(`a trace shows the command form failing: ${failure}`);
  const mean = (arm: "tools" | "commands") =>
    read.length ? read.reduce((sum, pair) => sum + inputOf(pair[arm]), 0) / read.length : 0;
  const inputPerAttempt = { tools: mean("tools"), commands: mean("commands") };
  if (read.length && inputPerAttempt.commands >= inputPerAttempt.tools)
    reasons.push(
      `commands read ${Math.round(inputPerAttempt.commands)} input tokens per attempt, not fewer than tools' ${Math.round(inputPerAttempt.tools)}`,
    );
  return {
    verdict: reasons.length ? "fail" : rerun.length ? "rerun" : "pass",
    reasons,
    rerun,
    inputPerAttempt,
  };
}
