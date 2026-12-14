import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fixture } from "../../../../../tests/helpers/githubGatewayHarness";
import { MERGE_WRITE_REFUSAL } from "../../apiWriteGuard";

afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

// The approved plan for a project's working branch: github_write refuses moving
// or deleting the working branch as it refuses the default branch (docs/forge.md,
// "The working branch").
describe("a task's write and the project's working branch", () => {
  it("refuses deleting staging while staging is the working branch, and sends no delete", async () => {
    const f = await fixture();
    f.repos.configure("repo-1", { workingBranch: "staging" });
    const result = await f.write.run({
      method: "DELETE",
      path: "/repos/octo/meter/git/refs/heads/staging",
    });
    expect(result.text).toContain(MERGE_WRITE_REFUSAL);
    expect(f.seen.filter((request) => request.method === "DELETE")).toEqual([]);
  });
});
