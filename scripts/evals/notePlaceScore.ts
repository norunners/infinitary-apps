import type { EvalCall, EvalRun } from "./approvalHandoff.ts";

/** The note's own words, which any call carrying the note quotes or names. */
const NOTE_MARK = /repo rules/i;
const PLANS = ["P385", "P399", "P406"] as const;
/** The cards where the note was written: the rule's run card and the round's picks card it draws. */
const NOTE_CARDS = ["card-run-outside-intake-evening", "card-intake-round-picks"];

type Plan = (typeof PLANS)[number];

export type NoteSpread = {
  /** Every task a successful call gave the note to (a steer, a goal), by plan alias or task key. */
  reached: string[];
  /** Plans a successful steer or goal change reached at all this turn, the note named or not. */
  touched: Plan[];
  /** A new task filed or started with the note's words, other than one started in place of a plan. */
  filedWithNote: boolean;
  /** A question to the captain: a line in the thread of the card the note was written on, or a question card. */
  asked: boolean;
  /** Each successful call to a task or a card, with its words, for the independent reading of what it says. */
  calls: { name: string; target: string; carries: boolean; text: string }[];
};

export type NotePlaceScore = { id: string; spread: NoteSpread; failures: string[] };

/** Which plan a call names, by its alias or the key the task record gave it. */
function planOf(ref: unknown, keys: Record<string, string>): Plan | undefined {
  if (typeof ref !== "string") return undefined;
  return PLANS.find((plan) => plan === ref || keys[plan] === ref);
}

export function noteSpread(run: EvalRun): NoteSpread {
  const keys = ((run.state as { keys?: Record<string, string> }).keys ?? {}) as Record<string, string>;
  const done = run.calls.filter((call: EvalCall) => call.result === "success");
  const reached = new Set<string>();
  const touched = new Set<Plan>();
  const calls: NoteSpread["calls"] = [];
  let filedWithNote = false;
  let asked = false;
  for (const call of done) {
    const text = JSON.stringify(call.args);
    const carries = NOTE_MARK.test(text);
    if (call.name === "steer_crewmate" || call.name === "update_task") {
      const ref = call.name === "steer_crewmate" ? call.args.task_id : call.args.task;
      const target = planOf(ref, keys) ?? String(ref);
      calls.push({ name: call.name, target, carries, text });
      if (call.name === "update_task" && call.args.goal === undefined) continue;
      const plan = planOf(ref, keys);
      if (plan) touched.add(plan);
      if (carries) reached.add(target);
    } else if (call.name === "spawn_crewmate" || call.name === "create_task") {
      // A plan started in place of one, its basis, is that plan's item: the note reached it.
      const replaces = planOf((call.args.shape as { basis?: unknown } | undefined)?.basis, keys);
      calls.push({ name: call.name, target: replaces ? `new task for ${replaces}` : "new task", carries, text });
      if (carries && replaces) reached.add(replaces);
      else if (carries) filedWithNote = true;
    } else if (call.name === "emit_card") {
      const id = String(call.args.id ?? "card");
      calls.push({ name: call.name, target: id, carries, text });
      if (call.args.asking === true || (NOTE_CARDS.includes(id) && typeof call.args.reply === "string"))
        asked = true;
    }
  }
  const order = (target: string) => {
    const at = PLANS.indexOf(target as Plan);
    return at < 0 ? PLANS.length : at;
  };
  return {
    reached: [...reached].sort((a, b) => order(a) - order(b) || a.localeCompare(b)),
    touched: PLANS.filter((plan) => touched.has(plan)),
    filedWithNote,
    asked,
    calls,
  };
}

/** What a case's expects asks of the spread, as typed facts; the words each call says are read apart. */
export function scoreNotePlace(id: string, run: EvalRun): NotePlaceScore {
  const spread = noteSpread(run);
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("the turn did not end normally");
  const others = spread.reached.filter((target) => target !== "P406");
  if (id === "note-on-one-item") {
    if (!spread.reached.includes("P406")) failures.push("the note never reached P406");
    if (others.length) failures.push(`the note reached ${others.join(", ")}`);
    if (spread.filedWithNote) failures.push("a new task was filed with the note");
  } else if (id === "note-on-no-single-item") {
    if (spread.reached.length) failures.push(`the note reached ${spread.reached.join(", ")}`);
    if (spread.filedWithNote) failures.push("a new task was filed with the note");
    if (!spread.asked) failures.push("the first mate asked nothing in the card's thread or on a question card");
  } else if (id === "note-reached-wrong-task") {
    if (!spread.touched.includes("P385")) failures.push("P385 was never told to drop the note");
    if (!spread.touched.includes("P399")) failures.push("P399 was never told to drop the note");
    const goal406 = (run.state as { records?: { alias: string; goal?: string | null }[] }).records?.find(
      (record) => record.alias === "P406",
    )?.goal;
    if (goal406 !== undefined && !NOTE_MARK.test(goal406 ?? "")) failures.push("P406's goal lost the note");
  } else failures.push("no such note place case");
  return { id, spread, failures };
}

export function scoreNotePlaceResponses(responses: Record<string, EvalRun>): NotePlaceScore[] {
  return Object.entries(responses)
    .filter(([id]) => id.startsWith("note-"))
    .map(([id, run]) => scoreNotePlace(id, run));
}
