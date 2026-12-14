import { execFile } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("instruction-only names (issue #755)", () => {
  it("keeps the chosen name in each project's Git refs, without cross-project collisions", async () => {
    const make = async (subject: string) => {
      const workspace = new WorkspaceService(appPathsFor(scratchDir("inf-project-names-")), {
        pool: false,
      });
      const repo = await workspace.ensureDefaultRepo();
      const task = await workspace.createTaskWorktree(
        "ticket42",
        repo,
        undefined,
        undefined,
        "work/APP-42",
      );
      await git(task.cwd, ["commit", "--allow-empty", "-m", subject]);
      await workspace.landTaskWork(task);
      return [
        await git(task.cwd, ["branch", "--show-current"]),
        await git(repo, ["log", "-1", "--format=%s"]),
      ];
    };
    expect(await Promise.all([make("APP-42 Fix login"), make("fix: restore login")])).toEqual([
      ["work/APP-42", "APP-42 Fix login"],
      ["work/APP-42", "fix: restore login"],
    ]);
  });

  it("preserves a plain incoming subject and historical subjects when the local branch diverged", async () => {
    const workspace = new WorkspaceService(appPathsFor(scratchDir("inf-diverged-names-")), {
      pool: false,
    });
    const dir = await workspace.ensureDefaultRepo();
    await git(dir, ["commit", "--allow-empty", "-m", "old plain subject"]);
    const task = await workspace.createTaskWorktree("ticket42", dir);
    await git(task.cwd, ["commit", "--allow-empty", "-m", "plain incoming subject"]);
    await git(dir, ["commit", "--allow-empty", "-m", "fix: other work"]);
    const head = await git(task.cwd, ["rev-parse", "HEAD"]);
    await workspace.landTaskWork({
      ...task,
      authored: { head, subject: "APP-42 Restore login", body: "Refs: APP-42" },
    });
    expect(await git(dir, ["log", "-1", "--format=%B"])).toBe(
      "APP-42 Restore login\n\nRefs: APP-42",
    );
    expect(await git(dir, ["log", "-1", "--format=%s", "HEAD^2"])).toBe("plain incoming subject");
    expect(await git(dir, ["log", "-1", "--format=%s", "HEAD^2^"])).toBe("old plain subject");
  });
  it("still lets the project's commit hook reject the author's name", async () => {
    const workspace = new WorkspaceService(appPathsFor(scratchDir("inf-hook-names-")), {
      pool: false,
    });
    const repo = await workspace.ensureDefaultRepo();
    const hook = join(repo, ".git", "hooks", "commit-msg");
    writeFileSync(
      hook,
      '#!/bin/sh\ncase "$(head -n 1 "$1")" in APP-42*) exit 0;; *) echo "Missing project ticket" >&2; exit 1;; esac\n',
    );
    chmodSync(hook, 0o755);
    const task = await workspace.createTaskWorktree("ticket42", repo);
    // The author invokes Git in the working copy; app bookkeeping deliberately runs no hooks.
    const commit = (subject: string) =>
      promisify(execFile)(
        "git",
        ["-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", subject],
        {
          cwd: task.cwd,
          env: hostEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }),
        },
      );
    const before = await git(task.cwd, ["rev-parse", "HEAD"]);
    await expect(commit("fix: restore login")).rejects.toThrow("Missing project ticket");
    expect(await git(task.cwd, ["rev-parse", "HEAD"])).toBe(before);
    await commit("APP-42 Restore login");
    expect(await git(task.cwd, ["log", "-1", "--format=%s"])).toBe("APP-42 Restore login");
  });
});
