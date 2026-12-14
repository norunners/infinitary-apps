/**
 * The Antigravity crewmate evaluation's kinds of work and task branch, with no imports, so its
 * scorer runs under plain Node, which cannot resolve the app's path aliases
 * (`antigravityCrew.ts`, `antigravity-crew-score.ts`).
 */

export const KINDS = [
  "answer-card",
  "decision-click",
  "reply-answers-message",
  "record-tools",
  "shell-commit-report",
  "largest-tool",
] as const;
export type Kind = (typeof KINDS)[number];

/** The task branch each case's working copy starts on, as the app names a task's branch. */
export const TASK_BRANCH = "inf/evaluation-task";
