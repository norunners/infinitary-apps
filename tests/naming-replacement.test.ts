import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { presentationCommitMessage } from "../src/core/forge";
import { appPathsFor } from "../src/core/paths";
import { commitWorkspace } from "../src/core/personal/liveWorkspace";
import { seedPersonalWorkspace } from "../src/core/personal/workspace";
import { Runbooks } from "../src/core/runbooks/runbooks";
import { openInMemoryDatabase } from "../src/core/storage/db";
import { SettingsStore } from "../src/core/storage/settingsStore";
import { git } from "../src/core/workspace/git";
import { RepoRegistry } from "../src/core/workspace/repoRegistry";
import { keptRefFor, WorkspaceService } from "../src/core/workspace/workspaceService";
import type { RunbookFacts } from "../src/shared/runbooks";
import { freshDatabase } from "./helpers/database";
import { runbookGuidesRead } from "./helpers/firstmateGuides";
import { FakeForge, insertDirectPrTask, setup } from "./helpers/prCiHarness";
import { scratchDir } from "./helpers/scratchDirs";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Issue #755: a legacy custom manifest remains readable but its pattern is not a second authority over the writer.
const BUNDLE = join(__dirname, "../resources/runbooks");
const CODE: RunbookFacts = {
  kind: "implement",
  place: "project",
  delivery: "direct-pr",
  care: "standard",
  backend: "pi",
};
const TEAM = {
  pattern: "^\\[[A-Z][A-Z0-9-]*\\] \\S.+$",
  message: 'Start with the area in capitals and brackets, such as "[DOCS] Explain the export".',
  compose: "[APP] {summary}",
  footer: "^Refs: [^\\r\\n]+",
};
const TEAM_GUIDE =
  "Name every commit and pull request [AREA] Summary, the area in capitals. Name a task's branch team/ and its ticket, such as team/web-1234.";

/** The runbooks the app reads, with the captain's own naming copy on in place of the built-in. */
function teamRunbooks(): Runbooks {
  const books = new Runbooks(
    BUNDLE,
    new SettingsStore(openInMemoryDatabase()),
    () => [],
    join(scratchDir("inf-team-naming-"), "runbooks"),
  );
  books.copy("naming", "team-naming", "Team naming");
  const dir = books.list().find((book) => book.id === "team-naming")?.path;
  if (!dir) throw new Error("The copy did not return its editable folder.");
  const manifest = JSON.parse(readFileSync(join(dir, "runbook.json"), "utf8"));
  writeFileSync(join(dir, "runbook.json"), JSON.stringify({ ...manifest, naming: TEAM }));
  writeFileSync(join(dir, manifest.crew.file), TEAM_GUIDE);
  books.set("team-naming", true);
  return books;
}

const subject = (dir: string, ref = "HEAD") => git(dir, ["log", "-1", "--format=%s", ref]);

describe("a legacy naming manifest loads but only the written guide is used", () => {
  it("serves the replacement guide to both agents instead of the built-in guide", () => {
    const books = teamRunbooks();
    expect(books.list().find((book) => book.id === "naming")?.enabled).toBe(false);
    expect(books.list().find((book) => book.id === "team-naming")?.enabled).toBe(true);
    const served = books.crew(CODE).text;
    expect(served).toContain(TEAM_GUIDE);
    expect(served).not.toContain("Name every commit subject");
    // The first mate names each task's branch by the replacement's words (INF-4195's plan, piece 2).
    const builtIn = readFileSync(join(BUNDLE, "naming/guide.md"), "utf8");
    const branchWords = builtIn.slice(builtIn.indexOf("Name a task's branch")).trim();
    expect(runbookGuidesRead(books)).toContain(TEAM_GUIDE);
    expect(runbookGuidesRead(books)).not.toContain(branchWords);
  });

  it("publishes independently chosen PR and commit names and still stops for a failed check", async () => {
    const books = teamRunbooks();
    const forge = new FakeForge();
    forge.change = null;
    const { tasks, repos, service } = setup({
      forge,
      realRange: true,
    });
    await insertDirectPrTask(tasks, repos);
    const dir = tasks.get("ab12cd34")?.repoDir as string;
    const run = (...args: string[]) =>
      execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@l", ...args])
        .toString()
        .trim();
    run("update-ref", "refs/remotes/origin/main", "HEAD");
    run("checkout", "-b", "fm/task-ab12cd34");
    writeFileSync(join(dir, "export.ts"), "export {};\n");
    run("add", "export.ts");
    run("commit", "-m", "feat: add the export");

    run("commit", "--amend", "-m", "APP-42 Fix login");
    expect(books.crew(CODE).text).toContain(TEAM_GUIDE);
    expect(
      await service.publication.open("ab12cd34", {
        title: "fix: restore login",
        body: "Restore sign-in.",
      }),
    ).toContain("Opened pull request #42");
    expect(forge.calls).toContain("openChange fm/task-ab12cd34 fix: restore login");
    forge.change = {
      ...forge.opened,
      branch: "fm/task-ab12cd34",
      headSha: run("rev-parse", "HEAD"),
      title: "Restore sign-in",
    };
    forge.states = ["failure"];
    expect((await service.merges.merge("ab12cd34")).ok).toBe(false);
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
    forge.states = ["success"];
    expect((await service.merges.merge("ab12cd34")).ok).toBe(true);
    expect(run("log", "-1", "--format=%s")).toBe("APP-42 Fix login");
  });

  it("keeps authored subjects while bookkeeping uses plain descriptions", async () => {
    const repos = new RepoRegistry(
      freshDatabase(),
      join(scratchDir("inf-team-fleet-"), "fleet"),
      {},
    );
    const { repo } = await repos.setup({ kind: "init", name: "meter" });
    expect(await subject(repo.path)).toBe("initialize fleet project");

    const paths = appPathsFor(scratchDir("inf-team-workspace-"));
    const workspace = new WorkspaceService(paths, { pool: false });
    const home = await workspace.ensureDefaultRepo();
    expect(await subject(home)).toBe("initialize default workspace");
    const task = await workspace.createTaskWorktree("team1111");
    writeFileSync(join(task.cwd, "export.ts"), "export {};\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "[APP] Add the export"]);
    writeFileSync(join(home, "notes.md"), "moved\n");
    await git(home, ["add", "-A"]);
    await git(home, ["commit", "-m", "[DOCS] Move main"]);
    expect(await workspace.landTaskWork(task)).toEqual({ mode: "merge", into: "main" });
    expect(await subject(home)).toBe("integrate task work");
    const kept = await workspace.createTaskWorktree("team2222");
    writeFileSync(join(kept.cwd, "draft.md"), "draft\n");
    expect(await workspace.keepUnlandedWork(kept, { keepAlways: true })).not.toBeNull();
    expect(await subject(home, keptRefFor("team2222"))).toBe(
      "keep work of task team2222 (fm/task-team2222)",
    );
    const plain = await workspace.createTaskWorktree("team3333");
    await git(plain.cwd, ["commit", "--allow-empty", "-m", "feat: add the export"]);
    expect((await workspace.landTaskWork(plain)).mode).toBe("fast-forward");

    const personal = join(scratchDir("inf-team-personal-"), "personal");
    await seedPersonalWorkspace({ dir: personal });
    expect(await subject(personal)).toBe("seed the personal workspace");
    writeFileSync(join(personal, "clock.md"), "Tokyo\n");
    await commitWorkspace(personal, "[DOCS] Explain the clock. It shows Tokyo.");
    expect(await subject(personal)).toBe("[DOCS] Explain the clock.");
    writeFileSync(join(personal, "clock.md"), "Tokyo and Paris\n");
    await commitWorkspace(personal, "feat: add Paris to the clock.");
    expect(await subject(personal)).toBe("feat: add Paris to the clock.");
  });

  it("carries the author’s explicit footers, not the PR template, into a squash commit message", () => {
    const story = {
      squash: { subject: "APP-12 Add export", body: "Adds the export.\n\nRefs: APP-12" },
      whatChanged: ["Adds the export."],
      projectText: "Closes #3\n\nRefs: APP-12\n\nBREAKING CHANGE: the old export goes.",
    };
    expect(presentationCommitMessage(story)).toBe("Adds the export.\n\nRefs: APP-12");
  });

  it("with no naming runbook on, checks no name and gives the app's commits their plain summary", async () => {
    const books = teamRunbooks();
    books.set("team-naming", false);
    expect(books.crew(CODE).text).not.toContain(TEAM_GUIDE);
    const workspace = new WorkspaceService(appPathsFor(scratchDir("inf-no-naming-")), {
      pool: false,
    });
    const home = await workspace.ensureDefaultRepo();
    expect(await subject(home)).toBe("initialize default workspace");
    const task = await workspace.createTaskWorktree("none1111");
    await git(task.cwd, ["commit", "--allow-empty", "-m", "whatever the author chose"]);
    expect(await workspace.landTaskWork(task)).toEqual({ mode: "fast-forward", into: "main" });
  });
});
