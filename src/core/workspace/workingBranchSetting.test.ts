import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { git } from "./git";
import { RepoRegistry } from "./repoRegistry";

// Both cases set up a project with real git; the slower measured about 2 s,
// so five times that is its budget.
vi.setConfig({ testTimeout: 10_000 });

// The working branch is a project setting: a name is saved, an empty value
// clears it, and a space or a leading dash is refused with the record unchanged.
describe("working branch setting", () => {
  let db: ReturnType<typeof openInMemoryDatabase>;
  afterEach(() => {
    db?.close();
    vi.unstubAllEnvs();
  });

  it("saves staging, clears it, and refuses a name with a space", async () => {
    vi.stubEnv("HOME", scratchDir("working-branch-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    db = openInMemoryDatabase();
    const registry = new RepoRegistry(db, scratchDir("working-branch-fleet-"));
    const { repo } = await registry.setup({ kind: "init", name: "meter" });
    expect(repo.workingBranch).toBeUndefined();
    registry.configure(repo.id, { workingBranch: "staging" });
    expect(registry.get(repo.id)?.workingBranch).toBe("staging");
    registry.configure(repo.id, { workingBranch: null });
    expect(registry.get(repo.id)?.workingBranch).toBeUndefined();
    registry.configure(repo.id, { workingBranch: "staging" });
    expect(() => registry.configure(repo.id, { workingBranch: "has space" })).toThrow(
      /branch name/i,
    );
    expect(() => registry.configure(repo.id, { workingBranch: "-bad" })).toThrow(/branch name/i);
    expect(registry.get(repo.id)?.workingBranch).toBe("staging");
  });

  // The approved plan: "A branch missing where the project lives refuses the save".
  it("refuses saving a branch missing where the project lives, in the folder or on origin", async () => {
    vi.stubEnv("HOME", scratchDir("working-branch-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    db = openInMemoryDatabase();
    const registry = new RepoRegistry(db, scratchDir("working-branch-fleet-"));
    const { repo } = await registry.setup({ kind: "init", name: "meter" });
    const missing =
      "staging is not a branch where this project lives, so work cannot start from it.";
    await expect(registry.checkDetails(repo.id, { workingBranch: "staging" })).rejects.toThrow(
      missing,
    );
    await git(repo.path, ["branch", "staging"]);
    await registry.checkDetails(repo.id, { workingBranch: "staging" });

    const origin = scratchDir("working-branch-origin-");
    await git(origin, ["init", "--quiet", "--bare"]);
    await git(repo.path, ["remote", "add", "origin", origin]);
    await expect(registry.checkDetails(repo.id, { workingBranch: "staging" })).rejects.toThrow(
      missing,
    );
    await git(repo.path, ["push", "--quiet", "origin", "staging"]);
    await registry.checkDetails(repo.id, { workingBranch: "staging" });
  });
});
