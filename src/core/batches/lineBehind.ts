import type { BatchRecord } from "@shared/batches";
import type { MergeWait } from "../storage/taskRecordTypes";

/**
 * The task a change in line waits behind when no batch can carry that task's work: the
 * change is built on its approved version (`after`), and that task has no change in the line
 * or the open batch and has not closed. `via` names the changes in line between them, each
 * built on the next; `wait` is that task's own kept merge wait, where one stands.
 */
export type LineBehind = { taskId: string; via?: string[]; wait?: MergeWait };

/**
 * The task out of the line a change in line waits behind (`LineBehind`), walking its built-on
 * tasks through the line: `inTurn` holds a change until its built-on task's change is carried
 * or that task closed, so a built-on task with no change in the line or the open batch holds
 * it, and every change built on it, until that task's change comes back. Undefined while the
 * walk reaches a closed task, the open batch, or a loop (`lineLoops` names that).
 */
export function lineBehind(
  record: BatchRecord,
  taskId: string,
  closed: (taskId: string) => boolean = () => false,
): LineBehind | undefined {
  const via: string[] = [];
  const seen = new Set([taskId]);
  for (let at = record.line.find((entry) => entry.taskId === taskId); at; ) {
    const base = at.after;
    if (base === undefined || seen.has(base) || closed(base)) return undefined;
    if (record.open?.members.some((member) => member.taskId === base)) return undefined;
    const next = record.line.find((entry) => entry.taskId === base);
    if (!next) return { taskId: base, ...(via.length ? { via } : {}) };
    via.push(base);
    seen.add(base);
    at = next;
  }
  return undefined;
}

/**
 * Why a task's kept merge waits, from its typed wait: why the task a change waits behind is
 * out of the line, and the crewmate's own stop in its idle nudge (`mergeWaitWords`).
 */
const BEHIND_WAIT_WORDS: Record<MergeWait, string> = {
  // i18n-exempt: a batch check's status words are served to models, which read English.
  conflict: "it conflicts with newer work",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  repair: "its newer version waits for a declared repair",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  evidence: "its repair waits for an independent assessment",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  checks: "its checks have not all passed",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  cap: "a round cap holds it for the captain",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  protected: "a rule where the project lives holds its merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  review: "it waits for a required review",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  computing: "the project's host is still working out whether it can merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  draft: "it is a draft",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "sign-in": "the sign-in where the project lives is missing or refused",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  transient: "a network or host hiccup stopped its merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  outcome: "its merge's outcome is being read back",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  refused: "its merge was refused",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  guidance: "its crewmate has not yet answered the captain's newer words",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  queue: "its own batch place is being read",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "host-queue": "the host's merge queue holds it",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "host-removed": "the host removed it from its merge queue",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  questions: "its review's questions wait on the captain",
};

/**
 * The batch check's words for a change waiting behind a task out of the line, such as
 * "Waiting for INF-123, which is not in line: its checks have not all passed".
 */
export function behindNoteWords(behind: LineBehind): string {
  // i18n-exempt: a batch check's status words are served to models, which read English.
  return `Waiting for ${behindChain(behind)}`;
}

/** The same note inside a sentence, as a merge answer reads it: "it waits for INF-123, ...". */
export function behindNotePlain(behind: LineBehind): string {
  // i18n-exempt: served to the crewmate in the merge answer, stays English
  return `it waits for ${behindChain(behind)}`;
}

/** Why a kept merge waits, as "its checks have not all passed": "it"/"its" is the approved change. */
export function mergeWaitWords(wait: MergeWait): string {
  return BEHIND_WAIT_WORDS[wait];
}

function behindChain(behind: LineBehind): string {
  const why = behind.wait ? `: ${BEHIND_WAIT_WORDS[behind.wait]}` : "";
  // i18n-exempt: a batch check's status words are served to models, which read English.
  const out = `${behind.taskId}, which is not in line${why}`;
  const [first, ...rest] = behind.via ?? [];
  if (first === undefined) return out;
  // i18n-exempt: a batch check's status words are served to models, which read English.
  return [first, ...rest, out].join(", which waits for ");
}
