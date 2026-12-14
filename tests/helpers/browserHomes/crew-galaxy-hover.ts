import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

type Input = { crew: number };

const MOST = 96;

const crewId = (index: number) => `galaxy-crew-${index}`;

/** Each crewmate's task record, read when the pointer opens its summary. */
export const asked: HomeRead[] = Array.from({ length: MOST }, (_, i) => [
  "inf:tasks:detail",
  [crewId(i)],
]);

asked.push(["inf:tasks:detail", ["galaxy-program"]]);

export default function seed(userDataDir: string, { crew }: Input): void {
  if (crew > MOST) throw new Error(`The crew-galaxy-hover home reads at most ${MOST} crew`);
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: "galaxy-program",
      title: "Review the session parser",
      status: "queued",
      startPolicy: "on-request",
      shape: {
        kind: "research",
        program: { script: 'return task("Find lost turns.");', bound: 3 },
      },
    });
    for (let i = 0; i < crew; i++) {
      // A real idle task has a workspace, or boot starts it again.
      const worktreeDir = join(userDataDir, "crew", String(i));
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, {
        id: crewId(i),
        title: `Galaxy crew ${i}`,
        ...(i === 0 ? { parentId: "galaxy-program" } : {}),
        status: "idle",
        worktreeDir,
        outcome: "Fixture crew is waiting for the captain.",
        createdAt: Date.now() + i,
      });
    }
  } finally {
    db.close();
  }
}
