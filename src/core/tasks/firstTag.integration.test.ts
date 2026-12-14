import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { TagReader } from "../workspace/tagReader";
import { seedTask } from "./seedTask";
import { queryTasksAsync } from "./taskQuery";
import { TaskService } from "./taskService";

// The product's git runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * A merged task's `tasks` read names the earliest tag holding its merge
 * commit, worked out from the project folder's git at read time (the plan
 * recording the first release of merged work, Part 2: "the record shows the
 * first tag"). Tags are named the way a project with a desktop and a phone
 * app tags them. Since INF-12051's finding 1 the read lists origin's tags,
 * as a tag wait does, because the folder's own fetches never bring tags, and
 * says when origin cannot be read instead of answering that no tag holds the
 * work.
 */

function gitIn(folder: string, args: string[], date?: string): string {
  return execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
  }).trim();
}

/** A commit on main at a fixed date; returns its full id. */
function commitAt(folder: string, message: string, date: string): string {
  gitIn(folder, ["commit", "--allow-empty", "-q", "-m", message], date);
  return gitIn(folder, ["rev-parse", "HEAD"]);
}

/** Runs each fetch at once, as the workspace's one fetch at a time does with nothing queued. */
const oneFetchAtATime = {
  oneFetchAtATime: async (_repo: string, fetch: () => Promise<unknown>) => {
    await fetch();
  },
};

/** A project whose folder is `cloned`, or else a fresh folder with no origin. */
function project(cloned?: string) {
  const folder = cloned ?? scratchDir("first-tag-");
  if (!cloned) gitIn(folder, ["init", "-q", "-b", "main"]);
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => 1_000 });
  const merged = (id: string, commit: string) => {
    seedTask(tasks, { id, title: `Change ${id}`, repoId: "repo-1", status: "idle" });
    seedDelivery(tasks, id, { mergedSha: commit });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  };
  const read = async (input: { key?: string; tag?: string }) =>
    (
      await queryTasksAsync(tasks, input, undefined, undefined, undefined, {
        projectFolder: (repoId) => (repoId === "repo-1" ? folder : undefined),
        tags: new TagReader(oneFetchAtATime),
      })
    ).rows;
  return { folder, merged, read };
}

describe("a merged task's first tag", () => {
  it("names the earliest tag holding the merge commit on a keyed read, and reads no tag for a list", async () => {
    const { folder, merged, read } = project();
    commitAt(folder, "start", "2026-11-20T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.14-alpha.87"]);
    const change = commitAt(folder, "the change", "2026-11-21T10:00:00Z");
    commitAt(folder, "later work", "2026-11-22T10:00:00Z");
    gitIn(folder, ["tag", "-a", "-m", "alpha", "v0.8.14-alpha.88"]);
    commitAt(folder, "more work", "2026-11-23T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.14-alpha.89"]);
    merged("t1", change);

    expect((await read({ key: "t1" }))[0]?.first_tag).toBe("v0.8.14-alpha.88");
    // A list row is compact (INF-9156) and shows no first_tag, so a list runs no git read for it.
    expect((await read({}))[0]?.first_tag).toBeUndefined();
  });

  it("is null while no tag holds the merge commit", async () => {
    const { folder, merged, read } = project();
    commitAt(folder, "start", "2026-11-20T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.14-alpha.87"]);
    merged("t1", commitAt(folder, "the change", "2026-11-21T10:00:00Z"));

    expect((await read({ key: "t1" }))[0]?.first_tag).toBeNull();
  });

  it("skips an earlier tag of another kind when a keyed read gives an expression", async () => {
    const { folder, merged, read } = project();
    const change = commitAt(folder, "the change", "2026-11-20T10:00:00Z");
    commitAt(folder, "phone build", "2026-11-21T10:00:00Z");
    gitIn(folder, ["tag", "phone-v0.24.0"]);
    commitAt(folder, "desktop build", "2026-11-22T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.14-alpha.88"]);
    merged("t1", change);

    expect((await read({ key: "t1" }))[0]?.first_tag).toBe("phone-v0.24.0");
    expect((await read({ key: "t1", tag: "^v[0-9]" }))[0]?.first_tag).toBe("v0.8.14-alpha.88");
  });

  it("reads origin's tags, which the folder's own fetches never bring", async () => {
    const origin = scratchDir("first-tag-origin-");
    gitIn(origin, ["init", "-q", "--bare", "-b", "main"]);
    const upstream = scratchDir("first-tag-upstream-");
    gitIn(upstream, ["init", "-q", "-b", "main"]);
    gitIn(upstream, ["remote", "add", "origin", origin]);
    commitAt(upstream, "start", "2026-12-10T10:00:00Z");
    const change = commitAt(upstream, "the mac update fix", "2026-12-10T12:00:00Z");
    gitIn(upstream, ["push", "-q", "origin", "main"]);
    // The app clones and fetches its project folders with --no-tags.
    const folder = scratchDir("first-tag-folder-");
    execFileSync("git", ["clone", "-q", "--no-tags", origin, folder]);
    const { merged, read } = project(folder);
    merged("t1", change);

    // A project that has tagged nothing yet: read, and no tag holds the work.
    expect((await read({ key: "t1" }))[0]).toMatchObject({ first_tag: null });

    commitAt(upstream, "release", "2026-12-11T02:00:00Z");
    gitIn(upstream, ["tag", "v0.8.18-alpha.164"]);
    gitIn(upstream, ["push", "-q", "origin", "main", "v0.8.18-alpha.164"]);
    expect(gitIn(folder, ["tag", "--list"])).toBe("");

    expect((await read({ key: "t1" }))[0]?.first_tag).toBe("v0.8.18-alpha.164");
  });

  it("says origin could not be read instead of answering that no tag holds the work", async () => {
    const origin = scratchDir("first-tag-origin-");
    gitIn(origin, ["init", "-q", "--bare", "-b", "main"]);
    const upstream = scratchDir("first-tag-upstream-");
    gitIn(upstream, ["init", "-q", "-b", "main"]);
    gitIn(upstream, ["remote", "add", "origin", origin]);
    const change = commitAt(upstream, "the change", "2026-12-10T12:00:00Z");
    gitIn(upstream, ["tag", "v0.8.18-alpha.164"]);
    gitIn(upstream, ["push", "-q", "origin", "main", "v0.8.18-alpha.164"]);
    const folder = scratchDir("first-tag-folder-");
    execFileSync("git", ["clone", "-q", "--no-tags", origin, folder]);
    const { merged, read } = project(folder);
    merged("t1", change);
    // The host goes away: origin's address now names nothing.
    gitIn(folder, ["remote", "set-url", "origin", `${origin}-gone`]);

    const row = (await read({ key: "t1" }))[0];
    expect(row?.first_tag).toBeUndefined();
    expect(row?.first_tag_unread).toMatch(/does not appear to be a git repository/);
  });
});
