import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { commitIdentityRevision, ForgeSignInStore } from "../forge/signIns";
import { hostEnv, withTaskShell } from "../hostEnv";
import { resolveCommitName, sessionCommitName, withCommitName } from "./commitName";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * INF-6779's approved plan, part 1: a crew commit carries the name the
 * computer's saved git settings give, or Infinitary when they give none, and
 * a command that passes a stand-in name with `-c` cannot replace it.
 */
describe("a crewmate session's commit name", () => {
  let home: string;
  let repo: string;

  beforeEach(() => {
    home = scratchDir("infinitary-commit-home-");
    vi.stubEnv("HOME", home);
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(home, ".gitconfig"));
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const name of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${name}_NAME`, undefined);
      vi.stubEnv(`GIT_${name}_EMAIL`, undefined);
    }
    repo = scratchDir("infinitary-commit-repo-");
    execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** Commits in the session's shell with a stand-in name passed by `-c`, and reads the commit's author and committer. */
  async function commitWithStandIn(identity = resolveCommitName(repo)): Promise<string> {
    const shell = withCommitName(undefined, await identity);
    const env = withTaskShell(hostEnv(), shell);
    execFileSync(
      "git",
      [
        "-C",
        repo,
        "-c",
        "user.name=Crewmate",
        "-c",
        "user.email=crew@infinitary.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "work",
      ],
      { env },
    );
    return execFileSync("git", ["-C", repo, "log", "-1", "--format=%an <%ae> | %cn <%ce>"], {
      encoding: "utf8",
    }).trim();
  }

  it("uses the task branch’s connection for both commit fields without substituting Git defaults for damaged settings", async () => {
    const store = new ForgeSignInStore(join(home, "forges"));
    const saved = () =>
      sessionCommitName(repo, { branch: "main" }, (host) => store.commitIdentity(host));
    const run = (...args: string[]) => execFileSync("git", ["-C", repo, ...args]);
    run("config", "user.name", "Repository Example");
    run("config", "user.email", "repo@example.invalid");
    const fallback =
      "Repository Example <repo@example.invalid> | Repository Example <repo@example.invalid>";
    expect(await commitWithStandIn(saved())).toBe(fallback);
    run("remote", "add", "origin", "https://github.com/example/project.git");
    expect(await commitWithStandIn(saved())).toBe(fallback);
    const record = { token: "fixture", scopes: [], createdAt: 1, login: null };
    for (const [host, label] of [
      ["github.com", "Hub"],
      ["gitlab.com", "Lab"],
    ] as const) {
      store.write(host, record);
      store.setCommitIdentity(
        host,
        {
          name: `${label} Example`,
          email: `${label.toLowerCase()}@example.invalid`,
        },
        commitIdentityRevision(record),
      );
    }
    expect(await commitWithStandIn(saved())).toBe(
      "Hub Example <hub@example.invalid> | Hub Example <hub@example.invalid>",
    );
    run("remote", "add", "task", "git@gitlab.com:example/project.git");
    run("config", "--global", "branch.main.remote", "origin");
    run("config", "branch.main.remote", "task");
    run("config", "--global", "remote.task.url", "https://github.com/example/old.git");
    run("config", "--unset-all", "remote.task.url");
    run("config", "--add", "remote.task.url", "");
    run("config", "--add", "remote.task.url", "git@gitlab.com:example/project.git");
    run("checkout", "--detach");
    expect(await commitWithStandIn(saved())).toBe(
      "Lab Example <lab@example.invalid> | Lab Example <lab@example.invalid>",
    );
    writeFileSync(join(store.dirFor("gitlab.com"), "commit-identity.json"), "{}");
    await expect(commitWithStandIn(saved())).rejects.toThrow("Cannot read the commit identity");
    store.setCommitIdentity("gitlab.com", null, commitIdentityRevision(record));
    expect(await commitWithStandIn(saved())).toBe(fallback);
  });

  it("commits under the person's saved name whatever name the command passes", async () => {
    writeFileSync(
      join(home, ".gitconfig"),
      "[user]\n\tname = Ada Lovelace\n\temail = ada@example.com\n",
    );

    expect(await commitWithStandIn()).toBe(
      "Ada Lovelace <ada@example.com> | Ada Lovelace <ada@example.com>",
    );
  });

  // An app started from a crewmate's shell inherits that shell's pair; the
  // plan reads the name from saved settings alone.
  it("resolves the saved name, not one the app inherited", async () => {
    writeFileSync(
      join(home, ".gitconfig"),
      "[user]\n\tname = Ada Lovelace\n\temail = ada@example.com\n",
    );
    vi.stubEnv("GIT_AUTHOR_NAME", "Crewmate");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "crew@infinitary.invalid");

    expect(await resolveCommitName(repo)).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
  });

  it("commits as Infinitary on a computer with no saved name", async () => {
    expect(await commitWithStandIn()).toBe(
      "Infinitary <infinitary@localhost> | Infinitary <infinitary@localhost>",
    );
  });
});
