import type { GateAction, GateRecord, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import type { CrewLine } from "@shared/crewTranscript";
import { cutTextEnd } from "@shared/textCut";
import {
  ACTION_REVIEW_LIMITS,
  type ActionReviewModels,
  type ReviewAnswer,
  reviewAction,
} from "../decisions/actionReview";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { actionKey, gateOrder, recordsStep, verdictOf } from "./actionOrder";
import { stricterApproval } from "./sessionPolicy";

/**
 * The home's action gate (docs/action-gate.md): every crewmate call a
 * runtime cannot pass on its own comes here, from this Mac's sessions or,
 * over `inf:work:action-gate`, from a computer that runs work. It reads the
 * crew's mode on the task's computer, the captain's unused yes naming the
 * call, and under Automatic review the reviewer; it uses up a yes the call
 * ran on and puts every deciding verdict on the task's timeline.
 */

export type ActionGateOptions = {
  task: (taskId: string) => TaskRecord | undefined;
  /** The crew's mode and review rules on a computer, by its machine id. */
  approval: (machineId: string) => CrewApproval;
  /** The card of the captain's unused yes naming this call's key. */
  grant: (taskId: string, key: string) => string | undefined;
  /** Use that yes up; false when it went meanwhile. */
  spendGrant: (taskId: string, card: string, key: string) => boolean;
  /** The crewmate's newest transcript lines and the captain's lines sent to it. */
  transcript: (task: TaskRecord) => readonly CrewLine[];
  /** The project's remotes and their hosts. */
  trusted: (task: TaskRecord) => Promise<readonly string[]>;
  models: ActionReviewModels;
  record: (taskId: string, record: GateRecord, text: string) => void;
};

/** One transcript line as the reviewer reads it. */
function lineText(line: CrewLine): string | undefined {
  switch (line.kind) {
    case "said":
      return `assistant: ${line.text}`;
    case "tool":
      // i18n-exempt: served to the reviewer model, never shown.
      return `tool ${line.name}: ${line.target}${line.result ? ` -> ${line.result.error ? "error: " : ""}${line.result.preview}` : ""}`;
    case "sent":
      return line.from === "captain" ? undefined : `${line.from} said: ${line.text}`;
    case "plan":
      return `plan: ${line.text}`;
    case "report":
      return `report: ${line.summary}`;
    default:
      return undefined;
  }
}

/** The captain's own words: the task's ask and each line they sent it. */
export function captainWords(task: TaskRecord, lines: readonly CrewLine[]): string {
  const sent = lines.flatMap((line) =>
    line.kind === "sent" && line.from === "captain" ? [line.text] : [],
  );
  return [task.intent?.userWords ?? "", ...sent]
    .filter((words) => words.trim() !== "")
    .join("\n\n");
}

/** The crewmate's recent work, oldest first, cut from the front. */
export function transcriptTail(lines: readonly CrewLine[]): string {
  const text = lines.flatMap((line) => lineText(line) ?? []).join("\n");
  return cutTextEnd(text, ACTION_REVIEW_LIMITS.transcript);
}

/** A timeline line's words for a verdict; its facts ride as data. */
export function verdictLine(record: GateRecord): string {
  // i18n-exempt: a timeline row's words, like the app's other record rows, kept in English with typed data
  const ran = record.run ? "Ran" : "Stopped";
  // i18n-exempt: a timeline row's words, like the app's other record rows, kept in English with typed data
  const why: Record<GateRecord["step"], string> = {
    pass: "it only reads or edits the working copy",
    admin: "an administrator's rule refuses it",
    hook:
      record.hook?.answer === "ask"
        ? `the hook ${record.hook.name} holds it for the captain's yes`
        : record.hook?.answer === "fail-result"
          ? `the hook ${record.hook.name} failed its result after it ran`
          : `the hook ${record.hook?.name ?? "of the captain's"} refuses it`,
    full: "Full access",
    "runtime-review": "the model's own reviewer decides",
    reviewer: record.cut
      ? "too long for the reviewer to read"
      : `the reviewer answered ${record.review ?? "failed"}`,
    consent: "the captain's yes for this exact call",
    ask: "Ask first, with no yes for this call",
    held: "its program held it, with no yes for this call",
  };
  // i18n-exempt: a timeline row's words, like the app's other record rows, kept in English with typed data
  return `Action gate: ${ran} ${record.tool} (${record.key}): ${why[record.step]}.`;
}

/** Whether the captain's yes can lift a stop: every stop but an administrator's refusal, a hard deny and a hook's stop. */
function liftable(record: Pick<GateRecord, "run" | "step" | "review" | "hook">): boolean {
  return (
    !record.run &&
    record.step !== "admin" &&
    record.review !== "hard-deny" &&
    !(record.step === "hook" && record.hook?.answer !== "ask")
  );
}

/**
 * The newest stopped call on a task's timeline whose key is `key` and that
 * the captain's yes can lift, with the whole input it was stopped with;
 * `too-long` for such a call too long to carry (`GATE_CALL_MAX`), which no
 * card can show; or undefined: a consent card's `allows.gate` must name one.
 */
export function stoppedCall(
  events: readonly Pick<TaskEvent, "data">[],
  key: string,
): (GateRecord & { input: string }) | "too-long" | undefined {
  for (let at = events.length - 1; at >= 0; at -= 1) {
    const record = events[at]?.data?.actionGate as GateRecord | undefined;
    if (record?.key !== key) continue;
    if (!liftable(record)) return undefined;
    if (typeof record.input === "string") return record as GateRecord & { input: string };
    return record.uncarried ? "too-long" : undefined;
  }
  return undefined;
}

export class ActionGate {
  constructor(private readonly options: ActionGateOptions) {}

  /**
   * Decide one call of the task's crewmate, running on `machineId`, under
   * the stricter of the home's approval for it and `there`, the one the call
   * is held under on that computer.
   */
  async decide(
    taskId: string,
    machineId: string,
    action: GateAction,
    signal?: AbortSignal,
    there?: CrewApproval,
  ): Promise<GateVerdict> {
    const key = actionKey(action);
    const task = this.options.task(taskId);
    // A call from a task this home no longer knows runs nowhere.
    if (!task) return verdictOf({ run: false, step: "ask", usesGrant: false }, key);
    const approval = stricterApproval(this.options.approval(machineId), there);
    const hook = action.hook;
    // An after-call hook that failed a result is recorded; the call already ran.
    if (hook?.answer === "fail-result") {
      const record: GateRecord = {
        runtime: action.runtime,
        tool: action.tool,
        key,
        run: true,
        step: "hook",
        mode: approval.mode,
        hook: { name: hook.name, answer: hook.answer },
      };
      this.options.record(taskId, record, verdictLine(record));
      return { run: true, step: "hook", key };
    }
    const stop = hook ? { answer: hook.answer, words: hook.words } : undefined;
    const card = this.options.grant(taskId, key);
    let answer: ReviewAnswer | undefined;
    let outcome = await gateOrder(
      {
        ...(action.pass ? { pass: action.pass } : {}),
        ...(stop ? { hook: stop.answer } : {}),
        mode: approval.mode,
        held: action.held === true,
        runtimeReviews: action.runtimeReviews === true,
        cut: action.cut === true,
        grant: card !== undefined,
      },
      async () => {
        answer = await this.review(task, action, approval, signal);
        return answer.verdict;
      },
    );
    if (outcome.usesGrant && (!card || !this.options.spendGrant(taskId, card, key)))
      outcome = {
        run: false,
        step: stop ? "hook" : action.held ? "held" : outcome.review ? "reviewer" : "ask",
        ...(outcome.review ? { review: outcome.review } : {}),
        ...(outcome.cut ? { cut: true } : {}),
        usesGrant: false,
      };
    const verdict = verdictOf(outcome, key, undefined, stop);
    if (recordsStep(outcome.step)) {
      const record: GateRecord = {
        runtime: action.runtime,
        tool: action.tool,
        key,
        run: outcome.run,
        step: outcome.step,
        mode: approval.mode,
        ...(outcome.review ? { review: outcome.review } : {}),
        ...(outcome.cut ? { cut: true } : {}),
        ...(stop && hook && (outcome.step === "hook" || outcome.step === "consent")
          ? { hook: { name: hook.name, answer: stop.answer } }
          : {}),
        ...(answer?.source ? { source: answer.source } : {}),
        ...(answer?.version ? { version: answer.version } : {}),
      };
      // A cut call keeps its whole input, or none when too long to carry:
      // never the cut text, which would show the captain only part of it.
      if (liftable(record)) {
        if (action.cut && action.whole === undefined) record.uncarried = true;
        else record.input = action.whole ?? action.input;
      }
      this.options.record(taskId, record, verdictLine(record));
    }
    return verdict;
  }

  private async review(
    task: TaskRecord,
    action: GateAction,
    approval: CrewApproval,
    signal?: AbortSignal,
  ): Promise<ReviewAnswer> {
    let lines: readonly CrewLine[] = [];
    try {
      lines = this.options.transcript(task);
    } catch {
      // An unreadable transcript leaves the reviewer the call, the goal and the ask.
    }
    let trusted: readonly string[] = [];
    try {
      trusted = await this.options.trusted(task);
    } catch {
      // No remotes read: the reviewer trusts no destination.
    }
    return reviewAction(
      this.options.models,
      task.id,
      {
        tool: action.tool,
        input: action.input,
        goal: task.goal ?? task.title,
        captain: captainWords(task, lines),
        transcript: transcriptTail(lines),
        trusted,
        rules: approval.autoReview ?? { environment: [], allow: [], soft_deny: [], hard_deny: [] },
      },
      signal,
    );
  }
}
