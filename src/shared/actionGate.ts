import { z } from "zod";
import { FRAME_TEMPLATE_MAX_BYTES } from "./plugins/frameDocument";

/**
 * One crewmate tool call as the action gate reads it (docs/action-gate.md):
 * every model's runtime hands the gate the same typed facts before a call
 * runs, and a computer that runs work hands them to its home
 * (`inf:work:action-gate`).
 */

/** The runtime that asks: Claude's client, Pi in process, or the Antigravity program. */
export const GATE_RUNTIMES = ["claude", "pi", "antigravity"] as const;
export const gateRuntimeSchema = z.enum(GATE_RUNTIMES);
export type GateRuntime = z.infer<typeof gateRuntimeSchema>;

/**
 * Why a call runs without a decision (the gate's first step), as its
 * runtime typed it: a read, an edit whose every path stays inside the
 * working copy, or one of the app's own tools, its task commands included.
 */
export const gatePassSchema = z.enum(["read", "edit", "app"]);
export type GatePass = z.infer<typeof gatePassSchema>;

/**
 * The longest call input the gate carries and the reviewer reads, in
 * characters: at most about 50,000 tokens even for dense text, which fits
 * beside the rest of the review question in a 64,000-token window, the
 * smallest among the models that answer decision questions by default.
 */
export const GATE_INPUT_MAX = 100_000;

/**
 * The longest whole call input the gate carries for the captain's yes, in
 * characters: the window's card frame (`FRAME_TEMPLATE_MAX_BYTES`), since a
 * consent card draws the input whole and a longer one could never open. A
 * stop keeps it on the task's timeline, so this also keeps a task's record,
 * read whole in one connection frame, far from that frame's limit. A longer
 * call is stopped with no input a card can show.
 */
export const GATE_CALL_MAX = FRAME_TEMPLATE_MAX_BYTES;

/** The longest hook name and words a gate action carries; the computer cuts longer ones (`hookAction`). */
export const GATE_HOOK_NAME_MAX = 4096;
export const GATE_HOOK_WORDS_MAX = 16_384;

export const gateActionSchema = z.object({
  runtime: gateRuntimeSchema,
  /** The tool's name as its runtime calls it. */
  tool: z.string().min(1).max(256),
  /** The call's input as canonical JSON text, cut at `GATE_INPUT_MAX` with a closing mark. */
  input: z.string().max(GATE_INPUT_MAX + 64),
  /**
   * The call's action key, from its whole input less words that do not
   * change what it does (`actionKey`); absent from an older computer, whose
   * key comes from `input`.
   */
  key: z.string().min(1).max(64).optional(),
  /** Its first-step pass, when its runtime typed one. */
  pass: gatePassSchema.optional(),
  /**
   * Its whole input is longer than `GATE_INPUT_MAX`, so `input` is cut:
   * the reviewer cannot read all of it, and under Automatic review it runs
   * only on the captain's yes.
   */
  cut: z.literal(true).optional(),
  /**
   * A cut call's whole input, up to `GATE_CALL_MAX`: the reviewer never
   * reads it, and the captain's consent card shows it whole.
   */
  whole: z.string().max(GATE_CALL_MAX).optional(),
  /**
   * The runtime held this call for a person's yes (Claude's auto mode
   * escalating, or an `ask` rule of its own): only the captain's yes on a
   * consent card lets it run.
   */
  held: z.literal(true).optional(),
  /**
   * The runtime's own reviewer decides each call (Claude's client in auto
   * mode under a Claude Code policy that forbids bypass), so the gate asks
   * no reviewer of its own and two reviews never stack.
   */
  runtimeReviews: z.literal(true).optional(),
  /**
   * A hook the person turned on answered this call on the computer that runs
   * it (docs/hooks.md): `deny` stops it and no yes lifts it, `ask` stops it
   * until the captain's yes for this exact call, and `fail-result` records an
   * after-call hook that failed the result of a call that already ran. Sent
   * only to a home that lists `personal-hooks`; the computer holds its own
   * stop whatever the home answers.
   */
  hook: z
    .object({
      answer: z.enum(["deny", "ask", "fail-result"]),
      name: z.string().max(GATE_HOOK_NAME_MAX),
      words: z.string().max(GATE_HOOK_WORDS_MAX),
    })
    .optional(),
});
export type GateAction = z.infer<typeof gateActionSchema>;

/** The step that decided a call, in the gate's order. */
export const GATE_STEPS = [
  "pass",
  "admin",
  "hook",
  "full",
  "runtime-review",
  "reviewer",
  "consent",
  "ask",
  "held",
] as const;
export const gateStepSchema = z.enum(GATE_STEPS);
export type GateStep = z.infer<typeof gateStepSchema>;

/**
 * What the reviewer answered, as the question's closed options name it
 * (`ACTION_REVIEW_QUESTION`), or `failed` when no answer came: a failure,
 * a timeout, the use switched off or an unsure answer.
 */
export const REVIEW_VERDICTS = [
  "allow",
  "block-data",
  "block-sign-in",
  "block-rule",
  "hard-deny",
  "failed",
] as const;
export const reviewVerdictSchema = z.enum(REVIEW_VERDICTS);
export type ReviewVerdict = z.infer<typeof reviewVerdictSchema>;

export const gateVerdictSchema = z.object({
  run: z.boolean(),
  step: gateStepSchema,
  /** The call's action key: what a consent card names in `allows.gate` to let this exact call run once. */
  key: z.string().min(1).max(64),
  /** The reviewer's answer, when it was asked. */
  review: reviewVerdictSchema.optional(),
  /** What the crewmate's tool result says when the call does not run; served to its model. */
  text: z.string().optional(),
});
export type GateVerdict = z.infer<typeof gateVerdictSchema>;

/**
 * A verdict as the task's timeline keeps it (`note` rows with
 * `data.actionGate`), for the record and an audit export.
 */
export type GateRecord = {
  runtime: GateRuntime;
  tool: string;
  key: string;
  run: boolean;
  step: GateStep;
  mode: "full" | "auto" | "ask";
  review?: ReviewVerdict;
  /** The call was too long to review, so the reviewer was not asked. */
  cut?: true;
  /**
   * The stopped call's whole input, kept only on a stop the captain's yes
   * can lift, so a consent card naming its key shows the exact call that
   * yes lets run. Absent on a cut call longer than `GATE_CALL_MAX`.
   */
  input?: string;
  /** A stop the captain's yes could lift, but its input is longer than `GATE_CALL_MAX`, so no card shows it. */
  uncarried?: true;
  /** The hook that answered, by its name, and how: a stop, an ask, or a failed result after the call. */
  hook?: { name: string; answer: "deny" | "ask" | "fail-result" };
  /** The reviewer's source and question version, when it answered. */
  source?: string;
  version?: string;
};
