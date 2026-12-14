import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import {
  loadYamlFile,
  type WorkflowStep as Step,
  workflowString,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

describe("narrow journey checkouts", () => {
  // The accepted velocity review keeps the source, main, batches, release tags and named base, not other branches.
  it("checks out the requested version with only the refs the journey job reads", () => {
    const dir = scratchDir("infinitary-journey-refs-");
    const repo = join(dir, "infinitary-apps");
    const env = {
      ...hostEnv(),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Repository CI",
      GIT_AUTHOR_EMAIL: "ci@example.com",
      GIT_COMMITTER_NAME: "Repository CI",
      GIT_COMMITTER_EMAIL: "ci@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    git(dir, "init", "--quiet", "-b", "main", repo);
    const commit = (message: string) => {
      git(repo, "commit", "--quiet", "--allow-empty", "-m", message);
      return git(repo, "rev-parse", "HEAD");
    };
    const main = commit("Base app version");
    git(repo, "tag", "v0.8.19-alpha.182");
    git(repo, "tag", "inf/stacked-base");
    git(repo, "branch", "infinitary-batch/1310");
    git(repo, "switch", "--quiet", "-c", "inf/stacked-base");
    const base = commit("Change ahead in the batch line");
    git(repo, "switch", "--quiet", "-c", "inf/journey-checkout");
    const source = commit("Requested journey version");
    git(repo, "update-ref", "refs/pull/1313/merge", source);
    commit("A push after the request starts");
    git(repo, "switch", "--quiet", "main");
    git(repo, "switch", "--quiet", "-c", "inf/unrelated-change");
    const unrelated = commit("Unrelated task branch");

    const routes = [
      ["journeys.yml", "choose-journeys", { change_base: base }, source, base, base],
      [
        "journeys.yml",
        "affected-journeys",
        { base: "inf/stacked-base" },
        source,
        "inf/stacked-base",
        base,
      ],
      [
        "source-journeys.yml",
        "source-desktop",
        { ref: "refs/pull/1313/merge", "repeat-base": "refs/heads/inf/stacked-base" },
        source,
        "refs/heads/inf/stacked-base",
        base,
      ],
      [
        "source-journeys.yml",
        "source-desktop",
        { ref: "inf/stacked-base" },
        base,
        "origin/main",
        main,
      ],
      [
        "source-journeys.yml",
        "source-desktop",
        { ref: "v0.8.19-alpha.182" },
        main,
        "origin/main",
        main,
      ],
      [
        "android.yml",
        "request",
        { ref: source, base: "origin/inf/stacked-base" },
        source,
        "origin/inf/stacked-base",
        base,
      ],
      [
        "android.yml",
        "request",
        { base: "origin/inf/no-longer-present" },
        source,
        "origin/inf/no-longer-present",
        undefined,
      ],
    ] as const;
    for (const [
      i,
      [file, job, inputs, expectedHead, comparison, expectedBase],
    ] of routes.entries()) {
      const workflow = loadYamlFile(`.github/workflows/${file}`) as {
        jobs: Record<string, { steps: Step[] }>;
      };
      const step = workflow.jobs[job]?.steps.find(
        ({ name }) =>
          name === "Check out the source with main, the batches and the comparison base",
      );
      const route = `${file}:${job} ${JSON.stringify(inputs)}`;
      if (!step?.run) throw new Error(`${route} has no narrow checkout step`);
      const contexts = { github: { sha: source, token: "local-fixture" }, inputs };
      const stepEnv = Object.fromEntries(
        Object.entries(step.env ?? {}).map(([key, value]) => [
          key,
          workflowString(value, contexts),
        ]),
      );
      const workspace = join(dir, `runner workspace ${i}`);
      const checkout = join(workspace, stepEnv.CHECKOUT_PATH ?? "");
      mkdirSync(checkout, { recursive: true });
      writeFileSync(join(checkout, ".previous-job"), "old workspace\n");
      const run = spawnSync("bash", ["-e", "-c", step.run], {
        cwd: dir,
        env: {
          ...env,
          ...stepEnv,
          GITHUB_WORKSPACE: workspace,
          GITHUB_SERVER_URL: `file://${dir}`,
          GITHUB_REPOSITORY: "infinitary-apps",
        },
        encoding: "utf8",
      });
      expect(run.status, `${route}\n${run.stderr}`).toBe(0);
      expect(git(checkout, "rev-parse", "HEAD"), route).toBe(expectedHead);
      expect(git(checkout, "rev-parse", "origin/main"), route).toBe(main);
      expect(git(checkout, "rev-parse", "origin/infinitary-batch/1310"), route).toBe(main);
      expect(git(checkout, "rev-parse", "v0.8.19-alpha.182"), route).toBe(main);
      if (expectedBase) {
        expect(git(checkout, "rev-parse", comparison), route).toBe(expectedBase);
        expect(git(checkout, "merge-base", comparison, "HEAD"), route).toBe(expectedBase);
      } else {
        expect(
          spawnSync("git", ["rev-parse", "--verify", comparison], { cwd: checkout, env }).status,
          route,
        ).not.toBe(0);
      }
      expect(
        spawnSync("git", ["cat-file", "-e", unrelated], { cwd: checkout, env }).status,
        route,
      ).not.toBe(0);
      expect(git(checkout, "for-each-ref", "--format=%(refname)"), route).not.toMatch(
        /unrelated-change|refs\/tags\/inf\/stacked-base|refs\/infinitary\/checkout/,
      );
      expect(existsSync(join(checkout, ".previous-job")), route).toBe(false);
      expect(git(checkout, "config", "--local", "--list"), route).not.toMatch(
        /extraheader|local-fixture/,
      );
    }
  }, 25_000);
});
