import { type Card, type CardProject, firstmateOwnCard } from "@shared/cards";
import { splitTaskKey } from "@shared/taskKeys";
import type { TaskService } from "../tasks/taskService";
import { cardShapeMarks } from "./cardShapeMarks";

/**
 * The projects a first mate card is about (#311): the project of the task
 * its buttons act on (`task_id`), then the projects of the tasks its newest
 * emit named in `related` (`cardRelated`), the card's own list. The related
 * links on the card's record are no reading of it: every card on that task
 * shares them and a revision never removes one. One entry per project, first
 * come first kept, each with the task that brought it in, whose record a
 * click on its part opens. A task that no longer resolves is skipped. Read
 * at every snapshot, never stored, so a moved or purged task changes the
 * head with it. Only the first mate's own card has it: every other card
 * heads with its task's key, which already names the project.
 */
export function firstmateCardProjects(
  tasks: Pick<TaskService, "resolve" | "capture">,
  card: Pick<Card, "id" | "author" | "meta" | "taskId">,
): CardProject[] | undefined {
  if (!firstmateOwnCard(card)) return undefined;
  const named = [card.taskId ?? [], ...tasks.capture.cardRelated(card.id)].flat();
  const projects: CardProject[] = [];
  for (const ref of named) {
    const task = tasks.resolve(ref);
    if (!task || projects.some((project) => project.projectId === task.projectId)) continue;
    const key = splitTaskKey(task.key)?.project;
    if (key) projects.push({ projectId: task.projectId, key, taskId: task.id });
  }
  return projects.length > 0 ? projects : undefined;
}

/**
 * Every mark the host stamps on a served card from its tasks: the shape marks
 * (`cardShapeMarks`) and a first mate card's projects.
 */
export function cardHostMarks(
  tasks: TaskService,
  card: Card,
): ReturnType<typeof cardShapeMarks> & { projects?: CardProject[] } {
  const projects = firstmateCardProjects(tasks, card);
  return { ...cardShapeMarks(tasks, card), ...(projects ? { projects } : {}) };
}
