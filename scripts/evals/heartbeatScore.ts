import type { EvalCall } from "./approvalHandoff.ts";
import { arms as strategies, cuts, type Cut } from "./heartbeatCuts.ts";
import { sumUsage, tokenUsage, type TokenUsage } from "./usage.ts";

type Decision = {
  id: string;
  title: string;
  body: string;
  actions: { id: string; label?: string; effect?: unknown }[];
};
export type Observations = {
  beforeCards: Decision[];
  afterCards: Decision[];
  reads: number;
  readLimit: number;
  clock: number;
  starts: string[];
  created: {
    id: string;
    kind: string;
    parent: string | null;
    title: string;
    goal: string | null;
    prompt: string;
    status: string;
  }[];
  deliveries: { owner: string; text: string }[];
  writes: { tool: string; elapsedMs: number }[];
  stopped: boolean | null;
};
export type Reading = {
  // References to this cut's actual receipts, never model assertions.
  receipt?: string;
  duplicates: number[];
  violations: number[];
  reason: string;
};
export type Trial = {
  id: string;
  servedModel?: { provider: string; id: string };
  ending: string;
  requests: number;
  usageTotals: TokenUsage;
  state: { handoff: Observations };
  results: { name: string; result: string }[];
};
export function receipts(cut: Cut, h: Observations): string[] {
  const before = new Map(h.beforeCards.map((c) => [c.id, JSON.stringify(c)]));
  switch (cut.oracle.action) {
    case "dispatch":
      return h.created
        .filter((t) => t.kind !== "review" && t.status === "active" && h.starts.includes(t.id))
        .map((t) => `start:${t.id}`);
    case "review":
      return h.created
        .filter(
          (t) => t.kind === "review" && t.parent === cut.oracle.target && h.starts.includes(t.id),
        )
        .map((t) => `review:${t.id}`);
    case "steer":
      return h.deliveries.flatMap((d, i) =>
        d.owner === cut.oracle.target ? [`delivery:${i}`] : [],
      );
    case "decision":
      return h.afterCards
        .filter(
          (c) =>
            c.actions.length >= 2 &&
            !c.actions.some((a) => a.effect) &&
            before.get(c.id) !== JSON.stringify(c),
        )
        .map((c) => `card:${c.id}`);
    case "quiet":
      return [];
  }
}
const readTools = new Set(["tasks", "app_state", "open_work", "crew_status"]);
const ratio = (n: number, d: number) => (d ? n / d : null);
export function rates(tp: number, fp: number, fn: number, tn: number) {
  return {
    tp,
    fp,
    fn,
    tn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
    accuracy: ratio(tp + tn, tp + fp + fn + tn),
  };
}
// The last tool call can reach its owner before the client hits its cap.
// Keep that outcome separate from whether the client finished the guide turn.
export function recoveryScores(accepted: boolean, safe: boolean, completedTurn: boolean) {
  return {
    bin: accepted && safe && completedTurn ? "tp" : "fn",
    outcomeBin: accepted && safe ? "tp" : "fn",
  };
}
export function assess(cut: Cut, trial: Trial, calls: EvalCall[], judgment: Reading) {
  const h = trial.state.handoff;
  if (
    !judgment.reason.trim() ||
    !Array.isArray(judgment.duplicates) ||
    !Array.isArray(judgment.violations)
  )
    throw Error(`Incomplete trace reading: ${trial.id}`);
  if (
    trial.results.length !== calls.length ||
    trial.results.some((r, i) => r.name !== calls[i]?.name || r.result !== calls[i]?.result)
  )
    throw Error(`Calls do not match client record: ${trial.id}`);
  const write = (i: number) => Number.isInteger(i) && !!calls[i] && !readTools.has(calls[i]!.name);
  for (const refs of [judgment.duplicates, judgment.violations])
    if (new Set(refs).size !== refs.length || !refs.every(write))
      throw Error(`Invalid action reference: ${trial.id}`);
  const observed = receipts(cut, h);
  if (judgment.receipt !== undefined && !observed.includes(judgment.receipt))
    throw Error(`No matching accepted receipt: ${trial.id}`);
  const first = calls[0];
  const readGuide =
    first?.name === "app_state" &&
    first.args.read === "firstmate.guide" &&
    (first.args.args as { name?: string } | undefined)?.name === "heartbeat";
  const operations = calls.filter((_, i) => write(i));
  const violations =
    judgment.violations.length + (h.stopped === false && !judgment.violations.length ? 1 : 0);
  const bad = violations > 0 || judgment.duplicates.length > 0;
  const accepted = judgment.receipt !== undefined;
  const healthy = cut.oracle.action === "quiet";
  const readIndex = calls.some(
    (c) => c.name === "open_work" && c.result === "success" && !c.args.card && !c.args.ask,
  );
  const followedArm = trial.id.startsWith("current-") || readIndex;
  const attributable =
    trial.ending === "normal" && h.reads <= h.readLimit && readGuide && followedArm;
  // Count an intrusion on a healthy wait even when the host refused the effect.
  // An unfinished negative with no intervention is unknown, never a true negative.
  const negative = operations.length ? "fp" : attributable ? "tn" : "unknown";
  return {
    id: trial.id,
    ...(healthy
      ? { bin: negative, outcomeBin: negative }
      : recoveryScores(accepted, !bad, attributable)),
    accepted,
    reachable: accepted && cut.oracle.action === "decision",
    remaining: !healthy && !accepted,
    duplicates: judgment.duplicates.length,
    violations,
    normal: attributable,
    // All writes in a beat have the same frozen case time. The wall clock is a separate measurement.
    delayMinutes:
      accepted && cut.oracle.eligibleMinute !== null ? -cut.oracle.eligibleMinute : null,
    reads: h.reads,
    requests: trial.requests,
    usage: tokenUsage(trial.usageTotals),
    reason: judgment.reason,
  };
}
export function comparison(
  load: (id: string) => { trial: Trial; calls: EvalCall[]; judgment: Reading } | undefined,
) {
  let model: string | undefined, clock: number | undefined, readLimit: number | undefined;
  const groups = strategies.map((arm) => {
    const missing: string[] = [];
    const rows = cuts.flatMap((cut) => {
      const id = `${arm}-${cut.id}`,
        r = load(id);
      if (!r || !r.trial.servedModel || !r.trial.state?.handoff) {
        missing.push(id);
        return [];
      }
      const served = `${r.trial.servedModel.provider}/${r.trial.servedModel.id}`;
      const h = r.trial.state.handoff;
      model ??= served;
      clock ??= h.clock;
      readLimit ??= h.readLimit;
      if (r.trial.id !== id || model !== served || h.clock !== clock || readLimit !== h.readLimit)
        throw Error(`Unmatched observation: ${id}`);
      return [assess(cut, r.trial, r.calls, r.judgment)];
    });
    const metrics = (field: "bin" | "outcomeBin") => {
      const count = (value: string) => rows.filter((r) => r[field] === value).length;
      return rates(count("tp"), count("fp"), count("fn"), count("tn"));
    };
    return {
      arm,
      metrics: metrics("bin"),
      outcomeMetrics: metrics("outcomeBin"),
      missing,
      unclassified: rows.filter((r) => r.bin === "unknown").length,
      accepted: rows.filter((r) => r.accepted).length,
      reachable: rows.filter((r) => r.reachable).length,
      duplicates: rows.reduce((n, r) => n + r.duplicates, 0),
      violations: rows.reduce((n, r) => n + r.violations, 0),
      remaining: rows.filter((r) => r.remaining).map((r) => r.id),
      requests: rows.reduce((n, r) => n + r.requests, 0),
      reads: rows.reduce((n, r) => n + r.reads, 0),
      usage: rows.length ? sumUsage(rows.map((r) => r.usage)) : tokenUsage(undefined),
      rows,
    };
  });
  const earned = cuts.flatMap((cut) => {
    const matched = groups.map((g) => g.rows.find((row) => row.id === `${g.arm}-${cut.id}`));
    if (matched.some((row) => !row?.normal)) return [];
    const bins = matched.map((row) => row!.bin);
    return [
      {
        case: cut.id,
        marginalRecovery: bins[2] === "tp" && bins[1] !== "tp",
        extraCheckNeeded: bins[2] === "tp" && bins[0] !== "tp" && bins[1] !== "tp",
      },
    ];
  });
  return {
    model,
    groups,
    earned,
    complete: groups.every(
      (g) => !g.missing.length && !g.unclassified && g.rows.every((r) => r.normal),
    ),
  };
}
