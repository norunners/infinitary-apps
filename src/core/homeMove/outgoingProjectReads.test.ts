import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readRemotes } from "./outgoingProjectReads";

// Real git, at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }).toString();

describe("the remotes a move carries", () => {
  // A move that read `git remote get-url` carried the rewritten https address,
  // so the new home asked to change a project saved with its SSH address.
  it("carries each remote's saved address, not the one an insteadOf rule rewrites it to", async () => {
    const repo = join(scratchDir("infinitary-move-remotes-"), "infra");
    execFileSync("git", ["init", "--initial-branch=main", repo], { stdio: "pipe" });
    run(repo, "config", "url.https://github.com/.insteadOf", "git@github.com:");
    run(repo, "remote", "add", "origin", "git@github.com:o/infra.git");
    run(repo, "remote", "add", "upstream", "git@github.com:acme/infra.git");

    expect(await readRemotes(repo)).toEqual([
      { name: "origin", url: "git@github.com:o/infra.git" },
      { name: "upstream", url: "git@github.com:acme/infra.git" },
    ]);
  });
});
