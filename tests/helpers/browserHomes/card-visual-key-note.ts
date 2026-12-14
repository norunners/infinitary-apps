import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { SCRATCH_PROJECT_KEY } from "../../../src/core/storage/projectStore";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-visual-key-note";
const TASK_ID = "visual-key-note";

/** The one task's key: the first a fresh home numbers, in the project of tasks no project holds. */
const KEY = `${SCRATCH_PROJECT_KEY}-1`;

/** The card's thread, read when it shows, and the body's task key, which the window looks up to link it. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:tasks:keys", [[KEY]]],
];

/** What the card-visual-key-note test reads back: the card's title. */
type Input = { title: string };

/**
 * A first mate note naming a recorded task by its key at the head of a list
 * item, as a status note does, so the card's body links the key.
 */
export default function seed(userDataDir: string, { title }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const task = seedTask(new TaskService({ db, strict: true }), {
      id: TASK_ID,
      title: "Show the conversation as a third center view",
      status: "queued",
      startPolicy: "on-request",
    });
    if (task.key !== KEY) throw new Error(`The seeded task took ${task.key}, not ${KEY}`);
    new CardStore(db).upsert({
      id: CARD_ID,
      title,
      author: "firstmate",
      meta: "firstmate",
      priority: 20,
      body:
        "<p>Both tracks are moving well.</p>" +
        `<ul><li>${task.key} (Conversation as a third center view): approved and unblocked.</li></ul>`,
      status: "ready",
      createdAt: Date.now(),
      actions: [],
    });
  } finally {
    db.close();
  }
}
