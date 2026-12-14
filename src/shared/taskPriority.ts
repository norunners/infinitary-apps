import * as m from "./i18n/messages.generated.ts";

/**
 * A priority someone sees (0 urgent, 1 high, 3 low). Normal (2), the default
 * most tasks keep, and any other number have none, so they draw nothing.
 */
export type TaskPriorityLevel = "urgent" | "high" | "low";

export function taskPriorityLevel(priority: number): TaskPriorityLevel | null {
  return priority === 0 ? "urgent" : priority === 1 ? "high" : priority === 3 ? "low" : null;
}

/**
 * The level a task's priority mark draws: open and active work only, since
 * priority ranks only work still to start or run, never closed work.
 */
export function taskPriorityMarkOf(task: {
  priority: number;
  status: string;
}): TaskPriorityLevel | null {
  return task.status === "open" || task.status === "active"
    ? taskPriorityLevel(task.priority)
    : null;
}

/** The level's word, the record's Priority value and the mark's spoken label. */
export function taskPriorityLevelWords(level: TaskPriorityLevel): string {
  return level === "urgent"
    ? m.uiTaskPriorityUrgent()
    : level === "high"
      ? m.uiTaskPriorityHigh()
      : m.uiTaskPriorityLow();
}

/**
 * The four levels Tasks groups by (Group tasks, By priority), most urgent
 * first: the three marked levels and normal, which holds 2 and any other
 * number, since those draw no mark either.
 */
export const TASK_PRIORITY_GROUPS = ["urgent", "high", "normal", "low"] as const;

export type TaskPriorityGroup = (typeof TASK_PRIORITY_GROUPS)[number];

export function taskPriorityGroupOf(priority: number): TaskPriorityGroup {
  return taskPriorityLevel(priority) ?? "normal";
}

/** A priority group's word: the level's, or Normal. */
export function taskPriorityGroupWords(group: TaskPriorityGroup): string {
  return group === "normal" ? m.uiTaskPriorityNormal() : taskPriorityLevelWords(group);
}

/** What a row's or tile's accessible label adds for its mark: ` · Urgent`, or nothing. */
export function taskPriorityLabelPart(task: { priority: number; status: string }): string {
  const level = taskPriorityMarkOf(task);
  return level ? ` · ${taskPriorityLevelWords(level)}` : "";
}
