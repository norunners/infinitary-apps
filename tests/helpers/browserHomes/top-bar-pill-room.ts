import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { seedProject } from "../../e2e/projectSeed";
import type { HomeRead } from "../browserFreshHome";

type Input = { projects: { repoId: string; name: string; key: string }[] };

/** The window sends no read with arguments for this home. */
export const asked: HomeRead[] = [];

function repo(dir: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "init");
  return dir;
}

/** Projects kept on this computer, enough of them for the top bar's project pill. */
export default function seed(userDataDir: string, { projects }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const now = Date.now();
    for (const project of projects)
      seedProject(db, {
        id: project.repoId,
        path: repo(join(userDataDir, project.name)),
        name: project.name,
        runsOn: null,
        addedAt: now,
        key: project.key,
      });
  } finally {
    db.close();
  }
}
