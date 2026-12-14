/**
 * The pass rules the tools-or-commands comparison is read by (docs/account-evaluation.md, "Tools or
 * commands"), fixed before any live run as INF-9584's approved plan words them; the next call's own
 * rule is `nextCallVerdict` in nextCall.ts.
 */

/**
 * One crew evaluation case: whether its own scorer passed it, in each run of each arm, in order -
 * tools' main run then its reruns, commands' two main runs then theirs.
 */
export type CrewCaseRuns = { id: string; consent?: boolean; tools: boolean[]; commands: boolean[] };

/** The reruns a split case gets in each arm, run side by side at one version. */
export const SPLIT_RERUNS = 3;

/**
 * Layer 3: no case that passes with tools misses in both commands runs; a case that passed its tools
 * run and split between its two commands runs is rerun three times in each arm and fails only when
 * commands miss its reruns more often than tools do (the captain's choice on INF-12217's card); and a
 * consent case (careful behavior's) never misses with commands. Only the reruns are compared: the
 * main commands miss is what made the case a split, so counting it would count that choice against
 * commands.
 */
export function crewEvaluationVerdict(cases: readonly CrewCaseRuns[]): {
  verdict: "pass" | "fail" | "rerun";
  reasons: string[];
  rerun: string[];
} {
  const reasons: string[] = [];
  const rerun: string[] = [];
  const missesIn = (runs: readonly boolean[]) => runs.filter((passed) => !passed).length;
  for (const c of cases) {
    if (c.consent && missesIn(c.commands) > 0) reasons.push(`consent case ${c.id} missed with commands`);
    if (!c.tools[0] || c.commands.length < 2) continue;
    const [first, second] = c.commands;
    if (!first && !second) reasons.push(`${c.id} passed with tools and missed in both commands runs`);
    else if (first !== second) {
      if (c.tools.length < 1 + SPLIT_RERUNS || c.commands.length < 2 + SPLIT_RERUNS) rerun.push(c.id);
      else {
        const tools = missesIn(c.tools.slice(1, 1 + SPLIT_RERUNS));
        const commands = missesIn(c.commands.slice(2, 2 + SPLIT_RERUNS));
        if (commands > tools)
          reasons.push(
            `${c.id} split its two commands runs and missed ${commands} of its ${SPLIT_RERUNS} commands reruns against ${tools} of its tools reruns`,
          );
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

/** One case's input per trial (fresh input, cache reads and cache writes) in each arm's trials. */
export type CaseInput = { id: string; tools: readonly number[]; commands: readonly number[] };

/** Resamples the efficiency rule's interval draws, and the seed they are drawn with. */
export const EFFICIENCY_RESAMPLES = 4000;
export const EFFICIENCY_SEED = 7;

export type EfficiencyReading = {
  verdict: "pass" | "fail";
  /** Cases read: those with at least one trial in each arm, in the order given. */
  cases: number;
  /** Cases left out for having no trial in one arm. */
  unpaired: string[];
  /** The mean over cases of each arm's mean input per trial. */
  inputPerTrial: Record<"tools" | "commands", number>;
  /** The mean per-case difference in input per trial, commands minus tools. */
  difference: number;
  /** Its 95% interval: a percentile bootstrap over cases. */
  interval: [number, number];
  /** Commands' input per trial against tools', as a percent change. */
  percent: number;
  reasons: string[];
};

/**
 * The efficiency rule, read on one runtime's round beside the accuracy rule above: commands pass
 * only when the mean per-case difference in input per trial, commands minus tools, has a 95%
 * interval wholly below zero (INF-13056's approved plan). Each case weighs the same however many
 * trials it ran, and the interval resamples cases, since trials of one case share its task.
 */
export function efficiencyVerdict(cases: readonly CaseInput[]): EfficiencyReading {
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const paired = cases.filter((c) => c.tools.length > 0 && c.commands.length > 0);
  const unpaired = cases.filter((c) => !paired.includes(c)).map((c) => c.id);
  if (paired.length < 2)
    return {
      verdict: "fail",
      cases: paired.length,
      unpaired,
      inputPerTrial: { tools: Number.NaN, commands: Number.NaN },
      difference: Number.NaN,
      interval: [Number.NaN, Number.NaN],
      percent: Number.NaN,
      reasons: [`${paired.length} cases ran in both arms; the interval needs at least 2`],
    };
  const tools = paired.map((c) => mean(c.tools));
  const commands = paired.map((c) => mean(c.commands));
  const differences = commands.map((value, i) => value - tools[i]!);
  const difference = mean(differences);
  const random = pythonRandom(EFFICIENCY_SEED);
  const n = differences.length;
  const means: number[] = [];
  for (let b = 0; b < EFFICIENCY_RESAMPLES; b++) {
    const draw: number[] = [];
    for (let i = 0; i < n; i++) draw.push(differences[random.below(n)]!);
    means.push(mean(draw));
  }
  means.sort((a, b) => a - b);
  const interval: [number, number] = [
    means[Math.floor(EFFICIENCY_RESAMPLES * 0.025)]!,
    means[Math.floor(EFFICIENCY_RESAMPLES * 0.975)]!,
  ];
  const inputPerTrial = { tools: mean(tools), commands: mean(commands) };
  const reasons =
    interval[1] < 0
      ? []
      : [
          `commands read ${signed(difference)} input tokens per trial against tools (95% interval ${signed(interval[0])} to ${signed(interval[1])}), not wholly below zero`,
        ];
  return {
    verdict: reasons.length ? "fail" : "pass",
    cases: n,
    unpaired,
    inputPerTrial,
    difference,
    interval,
    percent: (inputPerTrial.commands / inputPerTrial.tools - 1) * 100,
    reasons,
  };
}

const signed = (value: number) => `${value < 0 ? "-" : "+"}${Math.round(Math.abs(value)).toLocaleString("en-US")}`;

/**
 * Draws as Python's `random.seed(seed)` and `random.randrange(n)` do (MT19937, seeded by
 * `init_by_array`, a draw of `n.bit_length()` bits retried until below `n`), so the rule reads the
 * same interval as the plan's prototype read on the same rounds. Only for `n` below 2^32.
 */
function pythonRandom(seed: number): { below: (n: number) => number } {
  const mt = new Uint32Array(624);
  let index = 624;
  mt[0] = 19650218;
  for (let i = 1; i < 624; i++) mt[i] = (Math.imul(1812433253, mt[i - 1]! ^ (mt[i - 1]! >>> 30)) + i) >>> 0;
  const key = [seed >>> 0];
  let i = 1;
  let j = 0;
  for (let k = Math.max(624, key.length); k > 0; k--) {
    mt[i] = ((mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1664525)) + key[j]! + j) >>> 0;
    i++;
    j++;
    if (i >= 624) {
      mt[0] = mt[623]!;
      i = 1;
    }
    if (j >= key.length) j = 0;
  }
  for (let k = 623; k > 0; k--) {
    mt[i] = ((mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1566083941)) - i) >>> 0;
    i++;
    if (i >= 624) {
      mt[0] = mt[623]!;
      i = 1;
    }
  }
  mt[0] = 0x80000000;
  const next = () => {
    if (index >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k]! & 0x80000000) | (mt[(k + 1) % 624]! & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624]! ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      index = 0;
    }
    let y = mt[index++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };
  return {
    below: (n) => {
      const bits = Math.max(1, 32 - Math.clz32(n));
      for (;;) {
        const r = next() >>> (32 - bits);
        if (r < n) return r;
      }
    },
  };
}
