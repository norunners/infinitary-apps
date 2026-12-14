import { copyFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handOverWork, madeSinceOf } from "../../src/core/homeMove/handOver";
import { HandOverJournal, type HandOverStep } from "../../src/core/homeMove/handOverJournal";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git";
import { scratchDir } from "./scratchDirs";

/**
 * A work service's folder beside a first mate's record just placed over it,
 * for the hand-over's tests (src/core/homeMove/handOver.ts).
 */

export const DEVICE = "service-device";
export const MOVE = "move-1";
export const CLAUDE = "anthropic-claude";
export const CODEX = "openai-codex";

/** An account row as `AccountVault` writes it (`AccountRecord`). */
export function row(id: string, providerId: string, login: string) {
  return { id, providerId, kind: "oauth", label: login, enabled: true, createdAt: 1, login };
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** A copy's commit, branch, index tree and whole working tree, read through a copy of its index. */
export async function reading(copy: string) {
  const gitDir = await git(copy, ["rev-parse", "--absolute-git-dir"]);
  const env = { GIT_INDEX_FILE: join(gitDir, "test-reading-index") };
  try {
    copyFileSync(join(gitDir, "index"), env.GIT_INDEX_FILE);
    const indexTree = await git(copy, ["write-tree"], { env });
    await git(copy, ["add", "--all", "--", "."], { env });
    return {
      head: await git(copy, ["rev-parse", "HEAD"]),
      branch: await git(copy, ["symbolic-ref", "--short", "HEAD"]).catch(() => ""),
      indexTree,
      workTree: await git(copy, ["write-tree"], { env }),
    };
  } finally {
    rmSync(env.GIT_INDEX_FILE, { force: true });
  }
}

/**
 * A work service's folder beside a first mate's record just placed over it:
 * the project at the path the first mate's tasks use, the service's clone of
 * it, and one task's worktree of that clone holding a commit, a staged edit,
 * an unstaged edit, an untracked file and a deleted file.
 */
export async function world(options: { submodules?: boolean; detached?: boolean } = {}) {
  const root = realpathSync(scratchDir("infinitary-work-takeover-"));
  const homeData = join(root, "userData");
  const workDir = join(homeData, "work");
  const project = join(root, "project");
  await git(root, ["init", "--quiet", "--initial-branch=main", project]);
  writeFileSync(join(project, "readme.md"), "# Website\n");
  writeFileSync(join(project, "page.html"), "<h1>Hello</h1>\n");
  writeFileSync(join(project, "old.css"), "body {}\n");
  await git(project, ["add", "-A"]);
  await git(project, [...APP_GIT_IDENTITY, "commit", "-q", "-m", "chore: start the website"]);
  const clone = join(workDir, "repos", "project");
  mkdirSync(join(workDir, "repos"), { recursive: true });
  await git(root, ["clone", "--quiet", project, clone]);
  const copy = join(workDir, "worktrees", "t1");
  await git(clone, ["worktree", "add", "--quiet", "-b", "inf/fix-title", copy]);
  writeFileSync(join(copy, "page.html"), "<h1>Hello there</h1>\n");
  await git(copy, ["add", "-A"]);
  await git(copy, [...APP_GIT_IDENTITY, "commit", "-q", "-m", "fix: greet warmly"]);
  writeFileSync(join(copy, "readme.md"), "# Website\n\nStaged line.\n");
  await git(copy, ["add", "readme.md"]);
  writeFileSync(join(copy, "page.html"), "<h1>Hello there, friend</h1>\n");
  writeFileSync(join(copy, "notes.txt"), "untracked\n");
  await git(copy, ["rm", "--quiet", "old.css"]);
  await git(clone, ["config", "branch.inf/fix-title.remote", "infinitary-inf/fix-title"]);
  await git(clone, ["config", "remote.infinitary-inf/fix-title.url", "https://example.com/x.git"]);
  if (options.submodules) writeFileSync(join(copy, ".gitmodules"), "");
  if (options.detached) await git(copy, ["checkout", "--quiet", "--detach"]);

  const taskFolder = join(workDir, "tasks", "t1");
  const sessionFile = join(taskFolder, "sessions", "conv-1.jsonl");
  mkdirSync(join(taskFolder, "sessions"), { recursive: true });
  writeFileSync(sessionFile, '{"type":"session"}\n');
  mkdirSync(join(taskFolder, "evidence"), { recursive: true });
  writeFileSync(join(taskFolder, "evidence", "after.png"), "png bytes");
  writeJson(join(taskFolder, "state.json"), { account: "svc-claude" });
  // Its outbox: the old home kept events 1 and 2 for good, and a write left event 3 twice.
  const event = (seq: number, value: object) =>
    `${JSON.stringify({ seq, at: 1_000 + seq, event: value })}\n`;
  writeFileSync(
    join(taskFolder, "outbox.jsonl"),
    [
      event(1, { type: "request_started" }),
      event(2, { type: "turn_closed", text: "Pushed the fix." }),
      event(3, { type: "request_started" }),
      event(3, { type: "request_started" }),
      event(4, { type: "turn_closed", text: "Stopped for the hand-over." }),
    ].join(""),
  );
  writeJson(join(homeData, "crewmates", "t1", "placed", "state.json"), { kept: 2, ended: 2 });

  // The same Claude login on both sides, and a Codex account only the service holds.
  writeJson(join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [row("svc-claude", CLAUDE, "builder@example.com"), row("svc-codex", CODEX, "b@x")],
    pins: { [CODEX]: "svc-codex" },
  });
  writeJson(join(workDir, "accounts", CLAUDE, "svc-claude", "kept.json"), {});
  writeJson(join(workDir, "accounts", CODEX, "svc-codex", "auth.json"), {});
  writeJson(join(homeData, "accounts", "registry.json"), {
    version: 1,
    accounts: [row("own-claude", CLAUDE, "builder@example.com")],
    pins: {},
  });
  writeJson(join(homeData, "accounts", CLAUDE, "own-claude", "kept.json"), {});
  // A host both hold and a host only the service holds.
  writeJson(join(workDir, "forges", "github.com", "sign-in.json"), { from: "service" });
  writeJson(join(workDir, "forges", "gitlab.com", "sign-in.json"), { from: "service" });
  writeJson(join(homeData, "forges", "github.com", "sign-in.json"), { from: "first mate" });
  // What the running service keeps for itself and the first mate starts from.
  writeJson(join(workDir, "installed.json"), { version: 1, service: null, app: "app/1" });
  writeJson(join(workDir, "app", "1", "launcher.json"), {});
  writeJson(join(workDir, "home.json"), { grant: "kept until the first mate starts" });
  writeJson(join(workDir, "route.json"), {});

  const db = openDatabase(homeData);
  try {
    seedTask(new TaskService({ db }), {
      id: "t1",
      title: "Fix the page title",
      deviceId: DEVICE,
      repoDir: project,
      worktreeDir: copy,
      branch: "inf/fix-title",
      sessionFile,
      accountId: "svc-claude",
      status: "idle",
    });
  } finally {
    db.close();
  }
  return { root, homeData, workDir, project, clone, copy, sessionFile };
}

export async function handOver(
  at: Awaited<ReturnType<typeof world>>,
  beforeStep?: (index: number, step: HandOverStep) => void,
  save: (steps: readonly HandOverStep[]) => void = () => {},
) {
  const journal = new HandOverJournal([], save, madeSinceOf(at.homeData, MOVE), beforeStep);
  const lines: string[] = [];
  const result = await handOverWork({
    workDir: at.workDir,
    homeData: at.homeData,
    deviceId: DEVICE,
    move: MOVE,
    journal,
    log: (line) => lines.push(line),
    now: () => 1_000,
  });
  return { result, journal, lines };
}

export function recordOf(homeData: string) {
  const db = openDatabase(homeData);
  try {
    return new TaskService({ db }).get("t1");
  } finally {
    db.close();
  }
}
