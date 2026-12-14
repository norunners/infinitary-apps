import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/** Two tasks waiting on the captain, each with its decision; the second's is put aside. */
const POINTED = {
  front: { task: "pointed-front", card: "pointed-front-card", title: "Pick the release window" },
  aside: { task: "pointed-aside", card: "pointed-aside-card", title: "Choose the icon colour" },
} as const;

export const asked: HomeRead[] = [
  ...[POINTED.front.card, POINTED.aside.card].map((id): HomeRead => ["inf:cards:thread", [id]]),
  ...[POINTED.front.task, POINTED.aside.task].map((id): HomeRead => ["inf:tasks:detail", [id]]),
];

/**
 * Each task idle with a workspace, as a real crewmate waiting on its card
 * leaves it (boot starts a task with none again), and its card as the
 * crewmate's turn writes it: the Now panel lists both under Waiting on you.
 */
export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const cards = new CardStore(db);
    for (const [n, waiting] of [POINTED.front, POINTED.aside].entries()) {
      const worktreeDir = join(userDataDir, "crew", waiting.task);
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, { id: waiting.task, title: waiting.title, status: "idle", worktreeDir });
      cards.upsert({
        id: waiting.card,
        taskId: waiting.task,
        author: "crewmate",
        meta: waiting.title,
        priority: 30 - n,
        title: waiting.title,
        body: "<p>Two ways remain. I recommend the first: it keeps the release on time.</p>",
        status: "ready",
        createdAt: Date.now() + n,
        ...(waiting === POINTED.aside ? { minimized: true } : {}),
        actions: [
          { id: "later", label: "Later", variant: "secondary" },
          { id: "go", label: "Go ahead", variant: "primary", default: true },
        ],
      });
    }
  } finally {
    db.close();
  }
}
