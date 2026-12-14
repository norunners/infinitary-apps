import { appTool } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";

/**
 * One wait of a side-effect task as its brief names it: the record, and the
 * typed result its newest report carried (`TaskService.latestResult`).
 */
export type SideEffectWait = Pick<
  TaskRecord,
  | "id"
  | "key"
  | "title"
  | "status"
  | "closedReason"
  | "delivery"
  | "outcome"
  | "outcomeSummary"
  | "shape"
> & {
  result?: Record<string, unknown>;
  /** The merged parts a done wait with no merge of its own shipped in (`TaskGraph.mergedWork`). */
  mergedParts?: readonly Pick<TaskRecord, "id" | "key" | "delivery">[];
};

function mergedWords(task: Pick<TaskRecord, "delivery">): string {
  const sha = task.delivery?.mergedSha;
  // i18n-exempt: a crewmate's brief, never shown to a person
  return sha ? `merged at commit ${sha}` : "merged";
}

/** How a wait closed, in the record's own words: a merge is a fact, never read from a report. */
function closedWords(wait: SideEffectWait): string {
  // i18n-exempt: a crewmate's brief, never shown to a person
  if (wait.status === "open" || wait.status === "active") return "still open";
  const reason = wait.closedReason ? ` (${wait.closedReason})` : "";
  // i18n-exempt: a crewmate's brief, never shown to a person
  if (wait.status === "dropped") return `dropped${reason}`;
  if (TaskGraph.workMerged(wait)) return mergedWords(wait);
  const parts = wait.mergedParts ?? [];
  // i18n-exempt: a crewmate's brief, never shown to a person
  if (parts.length)
    return `done${reason}, shipped by its merged parts: ${parts.map((part) => `${part.key || part.id} (${mergedWords(part)})`).join(", ")}`;
  // i18n-exempt: a crewmate's brief, never shown to a person
  return `done${reason}, with no merge`;
}

/**
 * The brief section of a side-effect task (docs/task-graph.md, "A
 * side-effect task"): each task it waits on and how it closed, and how its
 * crewmate acts on that. Served only to such a task, so no other crewmate
 * reads the rule. Model-facing words stay English.
 */
export function renderSideEffectSection(
  waits: readonly SideEffectWait[],
  moment: "tag" | "merge" = "merge",
  tag?: string,
  /** The tag the host found holding that work, once it started the task. */
  heldTag?: string,
): string {
  const lines = waits.flatMap((wait) => {
    const line = `- ${wait.key || wait.id} "${wait.title}": ${closedWords(wait)}`;
    // Only a finished wait's report says what the work found; an open
    // wait's latest report is progress.
    if (wait.status !== "done" && wait.status !== "dropped") return [line];
    // A reader's saved headline is the host's own line, and its report takes
    // no result (`readerReportRefusal`): its report itself, kept between
    // reader-data marks with their reminder (`readerReport`), is what it found.
    if (wait.shape?.unsafe_data_reader === true) {
      const report = wait.outcome?.trim();
      // i18n-exempt: a crewmate's brief, never shown to a person
      return report ? [line, "  Reported:", report] : [line];
    }
    const said = wait.outcomeSummary?.trim();
    const result = wait.result ? JSON.stringify(wait.result) : undefined;
    // i18n-exempt: a crewmate's brief, never shown to a person
    return [
      line,
      ...(said ? [`  Reported: ${said}`] : []),
      ...(result ? [`  Typed result: ${result}`] : []),
    ];
  });
  // i18n-exempt: a crewmate's brief, never shown to a person
  return [
    "This is a side-effect task: its only job is the outside action its words name, such as closing a work item, sending a message or posting an update, once the work it waits on is done. Each task it waits on, and how the record says it closed, with a finished wait's reported summary and typed result, which say what that work found:",
    ...(lines.length ? lines : ["- none"]),
    moment === "tag"
      ? `Its moment is a tag: Infinitary started this task once ${heldTag ? `the tag ${heldTag}, one of the project's tags` : "one of the project's tags"}${tag ? ` whose name matches the regular expression ${tag}` : ""}, held every merged wait or part above, which git's merge-base --is-ancestor shows. Name that tag in what you do and in your report.`
      : `Its moment is the merge. When the words name a release or a tag as the moment and no tag the project made yet holds a merged wait, ${appTool("report")} with needs_firstmate naming those tasks, so the first mate holds you until the work reaches a tag, and end your turn.`,
    "Act only when every wait that ships a change merged; a wait done with no change, such as an answer, counts as done. Do the action through the integration for the item's tracker, or where the project lives, and say in your report what you did and where. When a wait was dropped, or its change closed with no merge, do nothing outside: report which wait and how it closed.",
  ].join("\n");
}
