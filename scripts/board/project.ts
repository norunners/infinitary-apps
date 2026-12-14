import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDatabase } from "../../src/core/storage/db";
import { seedProject } from "../../tests/e2e/projectSeed";

/**
 * A project the scoreboard's messages name: a git repository beside the
 * data folder with these files committed, added while the app is closed,
 * as the project store's one writer requires.
 */
export function seedRepoProject(
  userDataDir: string,
  project: { id: string; name: string; files: Readonly<Record<string, string>> },
): void {
  const repoDir = join(userDataDir, project.name);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init", "--initial-branch=main", repoDir], { stdio: "pipe" });
  git("config", "user.name", "Board");
  git("config", "user.email", "board@localhost");
  for (const [path, text] of Object.entries(project.files)) {
    mkdirSync(dirname(join(repoDir, path)), { recursive: true });
    writeFileSync(join(repoDir, path), text);
  }
  git("add", ".");
  git("commit", "-m", "init");
  const db = openDatabase(userDataDir);
  try {
    seedProject(db, { id: project.id, name: project.name, path: repoDir, runsOn: null });
  } finally {
    db.close();
  }
}
