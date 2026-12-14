import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/**
 * The card-list-room test's story: the decisions waiting on the stage, the
 * crewmates' cards put aside, and the first mate's own card put aside about
 * a task, which its row names by that task's project before First mate.
 */
type Input = { waiting: string[]; aside: string[]; firstmate: string };

const waitingId = (index: number) => `room-waiting-${index + 1}`;

/** Each waiting card's thread, read when the stage under the list shows or prepares it. */
export const asked: HomeRead[] = Array.from({ length: 12 }, (_, index) => [
  "inf:cards:thread",
  [waitingId(index)],
]);

export default function seed(userDataDir: string, { waiting, aside, firstmate }: Input): void {
  if (waiting.length !== asked.length)
    throw new Error(`The seed stacks exactly ${asked.length} waiting cards`);
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const cards = new CardStore(db);
    const decision = [
      { id: "yes", label: "Approve", default: true },
      { id: "no", label: "Not now" },
    ];
    for (const [index, title] of waiting.entries()) {
      const task = seedTask(tasks, { id: `room-task-${index + 1}`, title, status: "idle" });
      cards.upsert({
        id: waitingId(index),
        author: "crewmate",
        meta: "crewmate",
        taskId: task.id,
        priority: 20,
        title,
        body: `<p>${title}.</p>`,
        actions: decision,
        status: "ready",
        createdAt: 10_000 + index,
      });
    }
    for (const [index, title] of aside.entries()) {
      const task = seedTask(tasks, { id: `room-aside-task-${index + 1}`, title, status: "idle" });
      cards.upsert({
        id: `room-aside-${index + 1}`,
        author: "crewmate",
        meta: "crewmate",
        taskId: task.id,
        priority: 20,
        title,
        body: `<p>${title}.</p>`,
        actions: decision,
        status: "ready",
        minimized: true,
        createdAt: 5_000 + index,
      });
    }
    const about = seedTask(tasks, { id: "room-firstmate-task", title: firstmate, status: "idle" });
    cards.upsert({
      id: "room-firstmate",
      author: "firstmate",
      meta: "firstmate",
      taskId: about.id,
      priority: 20,
      title: firstmate,
      body: `<p>${firstmate}?</p>`,
      actions: decision,
      status: "ready",
      minimized: true,
      createdAt: 4_000,
    });
  } finally {
    db.close();
  }
}
