import type { AlreadyAllowed, CaptainAllowance, ServedAllowance } from "@shared/captainAllowances";
import { type HoldOverride, STANDING_WORDS_FROM, standingOverride } from "@shared/holds";
import type { ValidationAllowance } from "@shared/liveValidation";
import type { StandingDirections } from "../knowledge/directions";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "./taskService";

type AllowedReaderTasks = Pick<TaskService, "get" | "byKey"> & {
  graph: Pick<TaskService["graph"], "escalatedFrom">;
  capture: Pick<TaskService["capture"], "handedOver">;
};

/**
 * The tasks whose work this one does again (INF-3170 piece 2, the
 * captain's pick "That task, its reviewer, a stronger-model retry and a
 * takeover of its work", and "Count branch takeovers" for a filing that
 * continues another task's branch): the task itself and every task whose
 * work it was handed (`TaskCapture.handedOver`: a `replaced-by` link into
 * it, the attempt it retries, the branch it continues) or that an older
 * stronger-model move names, through any number of earlier tasks. A follow-up a
 * merge filed is new work and is not in it. Its reviewer reads the builder's
 * list (`Reviews.reviewFacts`).
 */
export function sameWorkLineage(tasks: AllowedReaderTasks, record: TaskRecord): TaskRecord[] {
  const seen = new Set<string>();
  const lineage: TaskRecord[] = [];
  const pending: TaskRecord[] = [record];
  for (let task = pending.shift(); task; task = pending.shift()) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    lineage.push(task);
    const refs = [...tasks.capture.handedOver(task.id), ...tasks.graph.escalatedFrom(task.id)];
    for (const ref of refs) {
      const earlier = ref ? (tasks.get(ref) ?? tasks.byKey(ref)) : undefined;
      if (earlier && !seen.has(earlier.id)) pending.push(earlier);
    }
  }
  return lineage;
}

/**
 * What a turn on this task is served as already allowed: the captain's
 * override standing on the task itself at this version, and every yes the
 * app recorded on the task or on a task whose work it does again, oldest
 * first. The app reads none of the words.
 */
export function alreadyAllowed(
  tasks: AllowedReaderTasks,
  record: TaskRecord,
  head = record.delivery?.headSha,
): AlreadyAllowed {
  const override = standingOverride(record.delivery, head);
  const allowances: ServedAllowance[] = sameWorkLineage(tasks, record)
    .flatMap((task) =>
      (task.delivery?.captainAllowances ?? []).map((entry) =>
        task.id === record.id
          ? entry
          : { ...entry, from: { key: task.key || task.id, title: task.title } },
      ),
    )
    .sort((a, b) => a.at - b.at);
  return {
    ...(override
      ? { override: { words: override.words, holds: override.holds, until: override.until } }
      : {}),
    allowances,
  };
}

/**
 * The override standing on the nearest task this one is part of (INF-1939
 * friction 5), with that task: a fact its crewmate is served labeled as
 * inherited, never as its own ask, and never one that passes a hold here.
 */
export function inheritedOverride(
  tasks: Pick<AllowedReaderTasks, "get">,
  record: TaskRecord,
): { from: { key: string; title: string }; override: HoldOverride } | undefined {
  const seen = new Set<string>([record.id]);
  for (
    let parent = record.parentId ? tasks.get(record.parentId) : undefined;
    parent && !seen.has(parent.id);
    parent = parent.parentId ? tasks.get(parent.parentId) : undefined
  ) {
    seen.add(parent.id);
    const override = standingOverride(parent.delivery, parent.delivery?.headSha);
    if (override) return { from: { key: parent.key || parent.id, title: parent.title }, override };
  }
  return undefined;
}

/**
 * Every consent source a validation request may rest
 * on (INF-4446): each kept yes by its card, the captain's standing
 * override by `standing` while it stands at `head`, the version under
 * validation, given when it was recorded, and each direction the task's
 * crew reads - its project's and every everywhere one, a task with no
 * project included (#395, the captain's pick "a yes in every project, like
 * a project direction", and on its review "count a heard one as yes") - whose
 * current revision was heard from the captain (docs/knowledge.md, "Heard
 * from the captain"). One the first mate saved on its own judgment, or
 * from before heard marks were kept, is no yes until the captain is heard.
 */
export function keptYeses(
  tasks: AllowedReaderTasks,
  record: TaskRecord,
  head = record.delivery?.headSha,
  directions?: Pick<StandingDirections, "standing">,
): (ValidationAllowance & Pick<CaptainAllowance, "words">)[] {
  const override = standingOverride(record.delivery, head);
  const crewDirections =
    directions?.standing({ kind: "crewmate", taskId: record.id, repoId: record.repoId ?? "" }) ??
    [];
  return [
    ...crewDirections
      .filter((row) => row.origin === "captain-turn" && row.heard)
      .map((row) => ({
        card: `d:${row.id}`,
        words: row.text,
        at: row.updatedAt,
        revision: row.revision,
      })),
    ...alreadyAllowed(tasks, record, head).allowances,
    ...(override ? [{ card: STANDING_WORDS_FROM, words: override.words, at: override.at }] : []),
  ];
}
