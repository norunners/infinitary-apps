import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { journeyArguments } from "../scripts/journey-runs.ts";
import { hostEnv } from "../src/core/hostEnv";
import { ENGINE_SWITCH, installedEngineOrder } from "../src/main/host/engineChoice";
import { MAC_ONLY_TAG } from "./e2e/tags.ts";
import { downloadArtifactFolder } from "./helpers/downloadArtifact";
import {
  githubScript,
  loadYamlFile,
  read,
  root,
  type WorkflowStep as Step,
  VERIFY_E2E_RUN,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-2267: portable workflow contracts keep the integration cohort and its isolation;
// native executable and bundle checks remain in the Mac-listed release-contract file.

// Preserve the original release-contract budget; discovery keeps its explicit budget.
vi.setConfig({ testTimeout: 10_000 });

/** Requested journeys and the Mac-only selection (journeys.yml, source-journeys.yml, replay.yml). */

describe("local packaging identity (electron-builder.dev.yml)", () => {
  it("runs the named journeys only on request, never on a pull request, their Mac part on GitHub's Mac unless it needs the project's", () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      on: Record<string, unknown>;
      jobs: Record<string, { "runs-on": string; steps: Step[]; with?: Record<string, string> }>;
    };
    // INF-2139 (captain: "let's pull journeys and phone checks off PRs now"):
    // a request starts it, and this project's own pull request never does.
    // The calls are an outside contributor's pull request, which cannot
    // request a run (INF-5002's choice; docs/public-ci.md, "Outside contributors"),
    // and a task branch's own check, which runs the journeys its chooser lists
    // beside its other jobs (docs/testing.md, "What a task branch requests").
    expect(Object.keys(journeys.on)).toEqual(["workflow_dispatch", "workflow_call"]);
    const callers = readdirSync(join(root, ".github/workflows"))
      .filter((file) => file.endsWith(".yml"))
      .flatMap((file) =>
        Object.entries(
          (loadYamlFile(`.github/workflows/${file}`) as { jobs: Record<string, { uses?: string }> })
            .jobs,
        )
          .filter(([, each]) => each.uses === "./.github/workflows/journeys.yml")
          .map(([id]) => `${file}:${id}`),
      );
    expect(callers).toEqual(["ci.yml:journeys", "contributors.yml:journeys"]);
    const contributors = loadYamlFile(".github/workflows/contributors.yml") as {
      jobs: Record<string, { if?: string }>;
    };
    const outside = (headRepo: string) =>
      workflowValue(contributors.jobs.paths?.if ?? "", {
        github: {
          repository: "infinitary-labs/infinitary",
          event: { pull_request: { head: { repo: { full_name: headRepo } } } },
        },
      });
    expect(outside("infinitary-labs/infinitary")).toBe(false);
    expect(outside("someone/infinitary")).toBe(true);
    const job = journeys.jobs["affected-journeys"];
    // INF-2259: queued Linux proof keeps the chooser's exact source, not a
    // mutable branch that may advance before the job receives a runner.
    const head = "6073f484509752eb55ee1b1c85c38b82b4909cc3";
    expect(
      workflowValue(journeys.jobs["linux-overflow"]?.with?.ref ?? "", {
        github: { sha: head, ref: "refs/heads/main" },
      }),
    ).toBe(head);
    // INF-869: run the virtual side on an isolated label without changing shared vars.
    // INF-10719's fix 2, the captain's pick "run journey requests' Mac parts on
    // GitHub's Macs": GitHub's macos-15 unless the chooser found a journey
    // GitHub's Mac runs too close to its line (PROJECT_MAC_JOURNEYS), which
    // keeps the project's Mac; a hosted call takes GitHub's Mac whatever it holds.
    const runner = (requested: string, configured: string, projectMac = "false", hosted = false) =>
      workflowValue(job?.["runs-on"] ?? "", {
        inputs: { mac_runner: requested, hosted },
        needs: { "choose-journeys": { outputs: { "project-mac": projectMac } } },
        vars: { MAC_RUNNER: configured, MAC_QUEUES: JSON.stringify({ journeys: "q-journeys" }) },
      });
    expect(runner("", "mini-mac-any")).toBe("macos-15");
    expect(runner("", "mini-mac-any", "true")).toBe("q-journeys");
    expect(runner("", "mini-mac-any", "true", true)).toBe("macos-15");
    expect(runner("mini-mac-inf906-019d7865-virtual", "mini-mac-any")).toBe(
      "mini-mac-inf906-019d7865-virtual",
    );
    expect(runner("mini-mac-inf906-019d7865-virtual", "mini-mac-any", "true")).toBe(
      "mini-mac-inf906-019d7865-virtual",
    );
    const runs = (job?.steps ?? []).flatMap((step) => (step.run ? [step.run] : []));
    // The choice comes from the diff, and the suite is never started whole.
    const choices = (journeys.jobs["choose-journeys"]?.steps ?? []).flatMap((step) =>
      step.run ? [step.run] : [],
    );
    expect(choices.some((run) => run.includes("scripts/affected-journeys.ts"))).toBe(true);
    expect(runs.join("\n")).not.toMatch(/test:e2e|e2e-alone|replay:gate|electron-builder/);
    // INF-2259 routes the same explicit selection through its round owner.
    expect(
      runs.some((run) =>
        /journey-runs\.ts --base "\$BASE" --files "\$FILES" .* -- \$ONLY/.test(run),
      ),
    ).toBe(true);
    expect(journeyArguments(["tests/e2e/devices.spec.ts"], ["--grep", MAC_ONLY_TAG])).toEqual([
      "exec",
      "playwright",
      "test",
      "--no-deps",
      "--retries",
      "0",
      "--max-failures",
      "1",
      "--grep",
      MAC_ONLY_TAG,
      "tests/e2e/devices.spec.ts",
    ]);
  });

  /**
   * The captain's principle of 2026-10-28 (INF-1763, docs/principles.md): a
   * test runs on the Mac only when it needs a Mac. A pull request's Mac job,
   * a request for journeys and a requested full check run only the tests
   * tagged MAC_ONLY_TAG, since Linux runs every other one; the nightly check
   * and every alpha run every journey there, and a request can ask for every
   * named journey.
   */
  it("runs on the Mac only the tests that need a Mac, except in an alpha or when asked for all", () => {
    type Job = { if?: string; steps: Step[] };
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      on: { workflow_dispatch: { inputs: Record<string, { default?: unknown }> } };
      jobs: Record<string, Job>;
    };
    expect(journeys.on.workflow_dispatch.inputs.mac_all?.default).toBe(false);
    const mac = journeys.jobs["affected-journeys"]?.steps.find((step) => step.id === "e2e");
    const only = (inputs: Record<string, unknown>) =>
      workflowString(mac?.env?.ONLY ?? "", { inputs });
    // A pull request has no inputs; a request names its files and may ask for all.
    expect(only({})).toBe(`--grep ${MAC_ONLY_TAG}`);
    expect(only({ files: "window-wash", mac_all: false })).toBe(`--grep ${MAC_ONLY_TAG}`);
    expect(only({ files: "window-wash", mac_all: true })).toBe("");
    const commands = (mac?.run ?? "").split("\n").filter((line) => /journey-runs\.ts/.test(line));
    expect(commands).not.toHaveLength(0);
    for (const command of commands) expect(command).toMatch(/--files "\$FILES" .* -- \$ONLY$/);
    const selected = ["tests/e2e/window-wash.spec.ts"];
    expect(journeyArguments(selected, only({ mac_all: false }).split(" ")).slice(-3)).toEqual([
      "--grep",
      MAC_ONLY_TAG,
      ...selected,
    ]);
    expect(journeyArguments(selected, [])).toEqual(
      expect.arrayContaining(["--no-deps", ...selected]),
    );
    // The chooser puts every chosen file on the Mac only when the request asks.
    const select = journeys.jobs["choose-journeys"]?.steps.find((step) => step.id === "select");
    expect(select?.run).toContain("scripts/journey-budget.ts");
    expect(select?.run).toContain("$EVERY");
    const every = (inputs: Record<string, unknown>) =>
      workflowString(select?.env?.EVERY ?? "", { inputs });
    expect([every({}), every({ mac_all: false }), every({ mac_all: true })]).toEqual([
      "",
      "",
      "--every-on-mac",
    ]);
    // INF-4500's weekly audit, addition 3 (the captain's choice: "One Mac
    // round for each edited journey"): mac_once places every named file on
    // the Mac, keeps its tagged rounds passing where a file holds no tagged
    // test, and runs each edited file's other tests once after them.
    expect(journeys.on.workflow_dispatch.inputs.mac_once?.default).toBe(false);
    expect(every({ mac_once: true })).toBe("--every-on-mac");
    expect(only({ files: "secrets", mac_once: true })).toBe(
      `--grep ${MAC_ONLY_TAG} --pass-with-no-tests`,
    );
    const once = (inputs: Record<string, unknown>) =>
      workflowString(mac?.env?.ONCE ?? "", { inputs });
    expect([once({}), once({ mac_once: true }), once({ mac_once: true, mac_all: true })]).toEqual([
      "",
      `--edited-once-except ${MAC_ONLY_TAG}`,
      "",
    ]);
    for (const command of commands) expect(command).toContain(`--files "$FILES" $ONCE --alone-out`);

    const verify = loadYamlFile(".github/workflows/verify.yml") as {
      on: Record<
        "workflow_call" | "workflow_dispatch",
        { inputs: Record<string, { default?: unknown }> }
      >;
      jobs: { lane: Job };
    };
    // An alpha calls verify with no say; a request runs only the tagged tests unless it asks.
    expect(verify.on.workflow_call.inputs.all_journeys?.default).toBe(true);
    expect(verify.on.workflow_dispatch.inputs.all_journeys?.default).toBe(false);
    const release = loadYamlFile(".github/workflows/release.yml") as {
      jobs: { verify: { with?: Record<string, unknown> } };
    };
    expect(release.jobs.verify.with ?? {}).not.toHaveProperty("all_journeys");
    const steps = verify.jobs.lane.steps;
    const e2e = steps.find((step) => step.id === "e2e");
    expect(e2e?.run).toBe(VERIFY_E2E_RUN);
    // The tag reaches every lane, the desktop teardown included (playwright.config.ts).
    const verifyOnly = (all_journeys: boolean) =>
      workflowString(e2e?.env?.INFINITARY_E2E_TAG ?? "", { inputs: { all_journeys } });
    expect(verifyOnly(false)).toBe(MAC_ONLY_TAG);
    expect(verifyOnly(true)).toBe("");
    // Only a run of every journey supplies the chooser's journey times, one
    // result for each Mac journey job (INF-2779), the mac job's share of the
    // parallel lanes included (INF-2987).
    const kept = steps.find((step) => step.name === "Keep the e2e result");
    const keptAs = (all_journeys: boolean, lane: string) =>
      workflowString(String(kept?.with?.name ?? ""), {
        inputs: { all_journeys },
        matrix: { lane },
      });
    for (const lane of ["parallel", "desktop-1", "desktop-2", "mac"]) {
      expect(keptAs(true, lane)).toBe(`e2e-results-${lane}`);
      expect(keptAs(false, lane)).not.toBe(keptAs(true, lane));
    }
  });

  /**
   * An explicit Chrome trial (docs/task-browser.md):
   * a request may run its Mac journeys with the switch on, and refuses to run
   * them on a Mac without Chrome, where they would quietly use the built-in
   * engine.
   */
  it("opens the Mac journeys' task browsers in Chrome only when a request names it", () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      on: { workflow_dispatch: { inputs: Record<string, { default?: unknown }> } };
      jobs: Record<string, { steps: Step[] }>;
    };
    expect(journeys.on.workflow_dispatch.inputs.browser_engine?.default).toBe("built-in");
    const mac = journeys.jobs["affected-journeys"]?.steps.find((step) => step.id === "e2e");
    const engine = (inputs: Record<string, unknown>) =>
      workflowString(mac?.env?.[ENGINE_SWITCH] ?? "", { inputs });
    expect([engine({}), engine({ browser_engine: "built-in" })]).toEqual(["built-in", "built-in"]);
    expect(installedEngineOrder({ [ENGINE_SWITCH]: engine({ browser_engine: "chrome" }) })).toEqual(
      ["chrome"],
    );
    expect(mac?.run).toContain(
      '[ "$INFINITARY_TASK_BROWSER_ENGINE" = chrome ] && [ ! -x "/Applications/Google Chrome.app',
    );
  });

  /**
   * Linux runs every test it can (INF-1763): a test that skips on Linux
   * without MAC_ONLY_TAG runs on no pull request's Mac either, so every
   * Linux journey job refuses one, whether its journeys passed or failed.
   */
  it("refuses a test that skipped on Linux without the Mac tag in every Linux journey job", () => {
    const source = loadYamlFile(".github/workflows/source-journeys.yml") as {
      jobs: { "source-desktop": { steps: Step[] } };
    };
    const steps = source.jobs["source-desktop"].steps;
    const journeys = steps.findIndex((step) => step.env?.PLAYWRIGHT_JSON_OUTPUT_FILE);
    const result = steps[journeys]?.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
    const refuse = steps.find((step) => step.run?.startsWith("node scripts/untagged-skips.ts"));
    expect(refuse?.run).toBe(`node scripts/untagged-skips.ts ${result}`);
    expect(steps.indexOf(refuse as Step)).toBeGreaterThan(journeys);
    const runs = (lane: string, status: Partial<Record<"failure", boolean>> = {}) =>
      workflowValue(
        refuse?.if ?? "",
        { matrix: { lane } },
        {
          success: !status.failure,
          failure: Boolean(status.failure),
          always: true,
          cancelled: false,
        },
      );
    for (const lane of ["parallel", "desktop"]) {
      expect(runs(lane)).toBe(true);
      expect(runs(lane, { failure: true })).toBe(true);
    }
    // The run-alone pass refuses an untagged skip itself (scripts/e2e-alone.ts).
    expect(runs("alone")).toBe(false);
  });

  /**
   * INF-800: a computer in CI mode sends its heavy checks through CI, so the
   * journeys a branch names and the replay gate alone each run on request.
   * Neither runs on a pull request it did not already, or on a schedule.
   */
  it("runs named journeys and the replay gate alone on request", () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      on: { workflow_dispatch: { inputs: Record<string, { required?: boolean }> } };
      jobs: Record<string, { if?: string; steps?: Step[] }>;
    };
    expect(journeys.on.workflow_dispatch.inputs.files?.required).toBe(true);
    const select = journeys.jobs["choose-journeys"]?.steps?.find((step) => step.id === "select");
    expect(select?.run).toContain('scripts/affected-journeys.ts --named "$NAMED"');
    expect(select?.env).toMatchObject({ NAMED: "${{ inputs.files }}" });

    const replay = loadYamlFile(".github/workflows/replay.yml") as {
      on: Record<string, unknown>;
      jobs: Record<string, { "runs-on": string; steps: Step[] }>;
    };
    expect(Object.keys(replay.on)).toEqual(["workflow_dispatch"]);
    const gate = replay.jobs["replay-gate"];
    expect(gate?.steps.flatMap((step) => (step.run ? [step.run] : []))).toEqual([
      "pnpm install --frozen-lockfile",
      "pnpm replay:gate",
    ]);
  });

  /**
   * INF-941: on 2026-10-22 another task's request for journeys on main
   * (run 39867018455) cancelled INF-933's request (run 39865801314) in the
   * shared group journeys-refs/heads/main, before keyboard-routing ran. A
   * request's replacement is tests/workflow-request-groups.test.ts's (INF-3380,
   * INF-3635), which never replaces one on main; no job adds a group of its own.
   */
  it("gives no journey job a group to cancel another request's in", () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      jobs: Record<string, { concurrency?: unknown }>;
    };
    for (const [id, job] of Object.entries(journeys.jobs))
      expect(job.concurrency, id).toBeUndefined();
  });

  /**
   * INF-850: on 2026-10-22 GitHub answered no verify.yml run to a search by
   * result while its plain list held passing ones, and every pull request's
   * chooser failed. INF-1443: on 2026-10-26 the plain list answered 502
   * while GitHub worked out each run's pull requests, and answered every run
   * without them. INF-1578: on 2026-10-27 a passing installer-only run
   * supplied no e2e-results. The step's own script runs against each day's
   * answers and the artifact metadata, including across run-list pages.
   * INF-2779: a run since the Mac journeys split in two keeps one result per
   * journey job, and supplies times only with both; INF-2987: one with the
   * mac job's share keeps three, and supplies all three.
   */
  it.each(["2026-10-22", "2026-10-26", "2026-10-27"])(
    "finds the newest passing verify run with journey times in the plain list read on %s",
    async (day) => {
      const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
        jobs: Record<string, { steps: Step[] }>;
      };
      const script = journeys.jobs["choose-journeys"]?.steps.find(
        (step) => step.id === "timing-run",
      )?.with?.script;
      expect(typeof script).toBe("string");
      type Run = { id: number; conclusion: string | null; html_url: string };
      const readings = JSON.parse(read(`tests/fixtures/verify-runs/${day}.json`)) as {
        filtered?: Record<string, { total_count: number; workflow_runs: Run[] }>;
        withPullRequests?: { status: number; data: { message: string } };
        runs: Run[];
      };
      type Artifact = { id: number; name: string; expired: boolean };
      const artifacts = JSON.parse(read("tests/fixtures/verify-runs/timing-artifacts.json")) as {
        runs: Record<string, Artifact[]>;
      };
      const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
      const execute = new AsyncFunction("core", "github", "context", script);
      const choose = async (
        runs: Run[],
        options: { pageSize?: number; expired?: boolean; artifactError?: Error } = {},
      ) => {
        const outputs: Record<string, string> = {};
        const summaries: string[] = [];
        const summary = {
          addRaw: (text: string) => {
            summaries.push(text);
            return summary;
          },
          write: async () => {},
        };
        // GitHub as it answered: a filtered query its recorded answer, the plain list by page,
        // and its recorded failure when asked to work out each run's pull requests.
        // Leaving the pull requests out filters no run.
        const listWorkflowRuns = async ({
          owner,
          repo,
          workflow_id,
          per_page = 30,
          page = 1,
          exclude_pull_requests = false,
          ...filters
        }: Record<string, string | number | boolean>) => {
          expect({ owner, repo, workflow_id }).toEqual({
            owner: "example",
            repo: "project",
            workflow_id: "verify.yml",
          });
          const query = Object.entries(filters).map(([key, value]) => `${key}=${value}`);
          if (query.length > 0) {
            const answer = readings.filtered?.[query.join("&")];
            if (!answer) throw new Error(`No recorded answer for ${query.join("&")}`);
            return { data: answer };
          }
          const failure = readings.withPullRequests;
          if (failure && exclude_pull_requests !== true) {
            throw Object.assign(new Error(failure.data.message), failure);
          }
          const from = (Number(page) - 1) * Number(per_page);
          const workflow_runs = runs.slice(from, from + Number(per_page));
          return { data: { total_count: runs.length, workflow_runs } };
        };
        const listWorkflowRunArtifacts = vi.fn(async (parameters: Record<string, unknown>) => {
          expect(parameters).toMatchObject({ owner: "example", repo: "project" });
          const runId = Number(parameters.run_id);
          expect(runs.find((run) => run.id === runId)?.conclusion).toBe("success");
          if (options.artifactError) throw options.artifactError;
          const recorded = artifacts.runs[String(runId)];
          if (!recorded) throw new Error(`No recorded artifacts for ${runId}`);
          return recorded
            .filter((artifact) => !parameters.name || artifact.name === parameters.name)
            .map((artifact) => ({
              ...artifact,
              expired: options.expired ?? artifact.expired,
            }));
        });
        // Octokit's pagination hands each page's runs over as the page's data.
        // A smaller page replays the same readings across a page boundary.
        const iterator = async function* (
          method: typeof listWorkflowRuns,
          parameters: Record<string, string | number | boolean>,
        ) {
          for (let page = 1; ; page++) {
            const { data } = await method({
              ...parameters,
              per_page: options.pageSize ?? parameters.per_page ?? 30,
              page,
            });
            if (data.workflow_runs.length === 0) return;
            yield { data: data.workflow_runs };
          }
        };
        const paginate = Object.assign(
          async (method: typeof listWorkflowRunArtifacts, parameters: Record<string, unknown>) =>
            method(parameters),
          { iterator },
        );
        await execute(
          { setOutput: (name: string, value: string) => (outputs[name] = value), summary },
          { rest: { actions: { listWorkflowRuns, listWorkflowRunArtifacts } }, paginate },
          { repo: { owner: "example", repo: "project" } },
        );
        return { outputs, summaries };
      };

      // Newer runs failed, are still going, or passed without journey times.
      const passing = readings.runs.find(
        (run) =>
          run.conclusion === "success" &&
          artifacts.runs[String(run.id)]?.some((artifact) => artifact.name === "e2e-results"),
      );
      expect(readings.runs.indexOf(passing as Run)).toBeGreaterThan(0);
      const recorded = artifacts.runs[String(passing?.id)] ?? [];
      const results = recorded.find((artifact) => artifact.name === "e2e-results");
      for (const pageSize of [undefined, 1]) {
        const found = await choose(readings.runs, { pageSize });
        expect(found.outputs.id).toBe(passing?.id);
        expect(found.outputs.artifacts).toBe(String(results?.id));
        expect(found.summaries.join("")).toContain(passing?.html_url);
      }

      // The same run as a split check keeps it: each journey job's result, by
      // the name verify.yml gives it, with both downloaded.
      const verify = loadYamlFile(".github/workflows/verify.yml") as {
        jobs: { lane: { steps: Step[] } };
      };
      const keep = verify.jobs.lane.steps.find((step) => step.name === "Keep the e2e result");
      const split = ["parallel", "desktop"].map((lane, index) => ({
        id: Number(results?.id) + index,
        name: workflowString(String(keep?.with?.name ?? ""), {
          inputs: { all_journeys: true },
          matrix: { lane },
        }),
        expired: false,
      }));
      artifacts.runs[String(passing?.id)] = split;
      const both = await choose(readings.runs);
      expect(both.outputs.id).toBe(passing?.id);
      expect(both.outputs.artifacts).toBe(split.map((artifact) => artifact.id).join(","));
      // INF-2987: since the mac job runs a group of the parallel lanes, a run
      // keeps three results, and the chooser downloads all three.
      const three = ["parallel", "desktop", "mac"].map((lane, index) => ({
        id: Number(results?.id) + index,
        name: workflowString(String(keep?.with?.name ?? ""), {
          inputs: { all_journeys: true },
          matrix: { lane },
        }),
        expired: false,
      }));
      artifacts.runs[String(passing?.id)] = three;
      const all = await choose(readings.runs);
      expect(all.outputs.id).toBe(passing?.id);
      expect(all.outputs.artifacts).toBe(three.map((artifact) => artifact.id).join(","));
      // One job's result alone holds half the journeys' times: the chooser passes it by.
      artifacts.runs[String(passing?.id)] = split.slice(0, 1);
      const upToPassing = readings.runs.slice(0, readings.runs.indexOf(passing as Run) + 1);
      expect((await choose(upToPassing)).outputs).toEqual({});
      artifacts.runs[String(passing?.id)] = recorded;

      // INF-2259: missing optional history no longer blocks explicit selections.
      // It still supplies no invented run identifier or downloadable timings.
      expect(
        (await choose(readings.runs.filter((run) => run.conclusion !== "success"))).outputs,
      ).toEqual({});
      const throughPassing = readings.runs.slice(0, readings.runs.indexOf(passing as Run) + 1);
      expect((await choose(throughPassing, { expired: true })).outputs).toEqual({});
      // An unreadable artifact list is not evidence that the run has no artifact.
      await expect(
        choose(readings.runs, { artifactError: new Error("Artifact API unavailable") }),
      ).rejects.toThrow("Artifact API unavailable");
      if (day === "2026-10-27") {
        expect((await choose(readings.runs.slice(0, -1))).outputs).toEqual({});
      }
    },
  );

  /**
   * Run 45707263167, a journey request on a task branch, ran no journey: GitHub
   * answered the chooser's plain list of verify.yml runs with a server error and
   * an empty body, which github-script reports as status 500, and the step set no
   * retries. github-script asks again after an error only when its `retries` input
   * is set, and waits before asking only for a status its
   * `retry-exempt-status-codes` input leaves out.
   */
  it("asks GitHub again after a server error in every chooser step that reads its lists", () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const steps = (journeys.jobs["choose-journeys"]?.steps ?? []).filter((step) =>
      step.uses?.startsWith("actions/github-script@"),
    );
    expect(steps.map((step) => step.id)).toEqual([
      "timing-run",
      "hosted-timing-run",
      "linux-timing-runs",
    ]);
    for (const step of steps) {
      expect(Number(step.with?.retries), step.id).toBeGreaterThan(0);
      const exempt = String(step.with?.["retry-exempt-status-codes"] ?? "")
        .split(",")
        .map(Number);
      expect(
        exempt.filter((status) => status >= 500),
        step.id,
      ).toEqual([]);
    }
  });

  /**
   * INF-3622: every proof request's chooser failed downloading main run
   * 42921411028's Linux timing archive, which the PC's runners could no
   * longer fetch, and no named journey ran. Those observations train only
   * the advisory candidate (the chooser never passes --apply-linux), so the
   * request must run what it named whether the archive arrives or not. The
   * chooser's own steps run in order, from finding the Linux observations to
   * choosing: the real script against the recorded run, its archive whole
   * or not fetched, then the real choice.
   */
  it("chooses and places a request the same way when a Linux timing archive cannot be fetched", async () => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const steps = journeys.jobs["choose-journeys"]?.steps ?? [];
    const first = steps.findIndex((step) => step.id === "linux-timing-runs");
    const last = steps.findIndex((step) => step.id === "select");
    expect(first).toBeGreaterThan(0);
    expect(last).toBeGreaterThan(first);
    const recorded = JSON.parse(read("tests/fixtures/journey-timing/unfetched-main-run.json")) as {
      run: { id: number; conclusion: string; run_attempt: number };
      artifacts: { id: number; name: string; expired: boolean }[];
      jobs: unknown[];
    };
    const archive = read("tests/fixtures/journey-timing/unfetched-overflow-parallel.json");
    const inputs = {
      files: "tests/e2e/record-controls.spec.ts",
      platforms: "linux",
      mac_all: false,
    };
    // GitHub as it answered that chooser for main's journeys runs. The verify
    // runs' archives downloaded, so their readings are left out here.
    const listWorkflowRuns = async (parameters: Record<string, unknown>) => {
      expect(parameters).toMatchObject({ branch: "main", exclude_pull_requests: true });
      const runs = parameters.workflow_id === "journeys.yml" ? [recorded.run] : [];
      return { data: { total_count: runs.length, workflow_runs: runs } };
    };
    const listWorkflowRunArtifacts = async ({ run_id }: Record<string, unknown>) => {
      expect(run_id).toBe(recorded.run.id);
      return recorded.artifacts;
    };
    const listJobsForWorkflowRunAttempt = async (parameters: Record<string, unknown>) => {
      expect(parameters).toMatchObject({
        run_id: recorded.run.id,
        attempt_number: recorded.run.run_attempt,
      });
      return recorded.jobs;
    };
    const github = {
      rest: {
        actions: { listWorkflowRuns, listWorkflowRunArtifacts, listJobsForWorkflowRunAttempt },
      },
      paginate: Object.assign(
        async (
          method: (parameters: Record<string, unknown>) => Promise<unknown>,
          parameters: Record<string, unknown>,
        ) => method(parameters),
        {
          iterator: async function* (
            method: typeof listWorkflowRuns,
            parameters: Record<string, unknown>,
          ) {
            yield { data: (await method(parameters)).data.workflow_runs };
          },
        },
      ),
    };
    const context = {
      repo: { owner: "example", repo: "project" },
      payload: { repository: { default_branch: "main" } },
    };

    const choose = async (download: "whole" | "not fetched") => {
      const temp = scratchDir("journey-chooser-");
      const done: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
      const downloads: boolean[] = [];
      let failed = false;
      let output: string | undefined;
      for (const step of steps.slice(first, last + 1)) {
        const status = { success: !failed, failure: failed, always: true, cancelled: false };
        const runs =
          step.if === undefined
            ? !failed
            : workflowValue(`success() && (${step.if})`, { steps: done }, status) === true;
        if (!runs) continue;
        const outputs: Record<string, string> = {};
        let ok = true;
        if (step.id === "linux-timing-runs") {
          await githubScript(String(step.with?.script), [
            "core",
            "github",
            "context",
            "process",
            "require",
          ])(
            { setOutput: (name: string, value: unknown) => (outputs[name] = String(value)) },
            github,
            context,
            { env: { RUNNER_TEMP: temp } },
            createRequire(import.meta.url),
          );
        } else if (step.uses?.startsWith("actions/download-artifact@")) {
          expect(workflowString(String(step.with?.["run-id"]), { steps: done })).toBe(
            String(recorded.run.id),
          );
          const into = workflowString(String(step.with?.path), { runner: { temp } });
          const pattern = new RegExp(`^${String(step.with?.pattern).replaceAll("*", ".*")}$`);
          const matched = recorded.artifacts.filter((artifact) => pattern.test(artifact.name));
          expect(matched.map((artifact) => artifact.id)).toEqual([13811902893]);
          // download-artifact makes the folder before it fetches; the run's
          // lone archive unpacks straight into it.
          mkdirSync(into, { recursive: true });
          ok = download === "whole";
          for (const artifact of ok ? matched : []) {
            const folder = downloadArtifactFolder(step, into, artifact.name, matched.length);
            mkdirSync(folder, { recursive: true });
            writeFileSync(join(folder, "journey-timing.json"), archive);
          }
          downloads.push(ok);
        } else {
          expect(step.id).toBe("select");
          const env = Object.fromEntries(
            Object.entries(step.env ?? {}).map(([name, value]) => [
              name,
              workflowString(value, { inputs }),
            ]),
          );
          const githubOutput = join(temp, "github-output");
          writeFileSync(githubOutput, "");
          const result = spawnSync(
            "bash",
            ["--noprofile", "--norc", "-e", "-c", String(step.run)],
            {
              cwd: root,
              env: { ...hostEnv(), ...env, RUNNER_TEMP: temp, GITHUB_OUTPUT: githubOutput },
              encoding: "utf8",
            },
          );
          expect(result.status, result.stderr).toBe(0);
          output = readFileSync(githubOutput, "utf8");
        }
        if (step.id) done[step.id] = { outcome: ok ? "success" : "failure", outputs };
        if (!ok && step["continue-on-error"] !== true) failed = true;
      }
      const placement = output
        ? (JSON.parse(readFileSync(join(temp, "placement.json"), "utf8")) as {
            linux: unknown[];
            timingSource: string;
            linuxUnmeasured: string[];
          })
        : undefined;
      return { failed, downloads, output, placement };
    };

    const whole = await choose("whole");
    const unfetched = await choose("not fetched");
    // The failed download stays failed on the run, and the chooser goes on to choose.
    expect([whole.failed, whole.downloads]).toEqual([false, [true]]);
    expect([unfetched.failed, unfetched.downloads]).toEqual([false, [false]]);
    // The whole archive is read: its journey is measured only then.
    expect(whole.placement?.linuxUnmeasured).toEqual([]);
    expect(unfetched.placement?.linuxUnmeasured).toEqual([inputs.files]);
    // What runs, and where, is the same either way: the named journey on Linux.
    expect(unfetched.output).toBe(whole.output);
    expect(unfetched.placement?.linux).toEqual(whole.placement?.linux);
    expect(whole.placement?.timingSource).toBe("conservative");
    const linux = JSON.parse(whole.output?.match(/^linux=(.*)$/m)?.[1] ?? "null") as {
      include: { files: string }[];
    };
    expect(linux.include.map((group) => group.files)).toEqual([inputs.files]);
  });
  /**
   * The chooser's own steps, from finding the newest passing batch's hosted
   * Linux timings to choosing, against GitHub's record of a passing batch that
   * ran every journey on hosted Ubuntu (hosted-batch-run.json), for the request
   * named in hosted-request.json. `jobLists` answers each attempt's job list:
   * the recorded jobs, or the error GitHub's client throws.
   */
  const recordedHosted = () =>
    JSON.parse(read("tests/fixtures/journey-timing/hosted-batch-run.json")) as {
      runs: { id: number; run_attempt: number }[];
      artifacts: { id: number; name: string; expired: boolean }[];
      jobs: unknown[];
      reports: Record<string, unknown>;
    };
  const hostedRequest = () =>
    (JSON.parse(read("tests/fixtures/journey-timing/hosted-request.json")) as { files: string[] })
      .files;
  const chooseHosted = async (
    vars: Record<string, string>,
    jobLists?: Record<number, unknown[] | Error>,
  ) => {
    const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const steps = journeys.jobs["choose-journeys"]?.steps ?? [];
    const recorded = recordedHosted();
    const inputs = {
      files: hostedRequest().join(" "),
      platforms: "linux",
      mac_all: false,
      hosted: false,
    };
    const passingId = 47123185073;
    const attempts = jobLists ?? { 1: recorded.jobs };
    const runs = recorded.runs.map((run) =>
      run.id === passingId ? { ...run, run_attempt: Object.keys(attempts).length } : run,
    );
    const github = {
      rest: {
        actions: {
          listWorkflowRuns: async (parameters: Record<string, unknown>) => {
            expect(parameters).toMatchObject({ workflow_id: "batch-pull-request.yml" });
            return { data: { total_count: runs.length, workflow_runs: runs } };
          },
          listWorkflowRunArtifacts: async ({ run_id }: Record<string, unknown>) => {
            expect(run_id).toBe(passingId);
            return recorded.artifacts;
          },
          listJobsForWorkflowRunAttempt: async (parameters: Record<string, unknown>) => {
            expect(parameters).toMatchObject({ run_id: passingId });
            const answer = attempts[Number(parameters.attempt_number)];
            if (answer instanceof Error) throw answer;
            return answer;
          },
        },
      },
      paginate: async (
        method: (parameters: Record<string, unknown>) => Promise<unknown>,
        parameters: Record<string, unknown>,
      ) => method(parameters),
    };
    const context = { repo: { owner: "infinitary-labs", repo: "infinitary-apps" } };
    const warnings: string[] = [];
    const summary = { addRaw: () => summary, write: async () => undefined };

    const temp = scratchDir("hosted-chooser-");
    const done: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
    const downloads: string[] = [];
    const first = steps.findIndex((step) => step.id === "hosted-timing-run");
    const last = steps.findIndex((step) => step.id === "select");
    for (const step of steps.slice(first, last + 1)) {
      // That step always makes its folder and jobs file; with no passing main run both are empty.
      if (step.id === "linux-timing-runs") {
        mkdirSync(join(temp, "linux-journey-times"));
        writeFileSync(join(temp, "linux-journey-jobs.json"), "[]");
        continue;
      }
      if (step.if !== undefined && workflowValue(step.if, { inputs, vars, steps: done }) !== true)
        continue;
      const outputs: Record<string, string> = {};
      if (step.id === "hosted-timing-run") {
        await githubScript(String(step.with?.script), [
          "core",
          "github",
          "context",
          "process",
          "require",
        ])(
          {
            setOutput: (name: string, value: unknown) => (outputs[name] = String(value)),
            warning: (message: string) => warnings.push(message),
            summary,
          },
          github,
          context,
          { env: { RUNNER_TEMP: temp } },
          createRequire(import.meta.url),
        );
      } else if (step.uses?.startsWith("actions/download-artifact@")) {
        const into = workflowString(String(step.with?.path), { runner: { temp } });
        const pattern = new RegExp(`^${String(step.with?.pattern).replaceAll("*", ".*")}$`);
        const matched = recorded.artifacts.filter((artifact) => pattern.test(artifact.name));
        expect(matched).toHaveLength(9);
        for (const artifact of matched) {
          const folder = downloadArtifactFolder(step, into, artifact.name, matched.length);
          mkdirSync(folder, { recursive: true });
          writeFileSync(
            join(folder, "journey-timing.json"),
            JSON.stringify(recorded.reports[artifact.name]),
          );
        }
        downloads.push(into);
      } else if (step.id === "select") {
        const env = Object.fromEntries(
          Object.entries(step.env ?? {}).map(([name, value]) => [
            name,
            workflowString(value, { inputs }),
          ]),
        );
        const githubOutput = join(temp, "github-output");
        writeFileSync(githubOutput, "");
        const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-c", String(step.run)], {
          cwd: root,
          env: { ...hostEnv(), ...env, RUNNER_TEMP: temp, GITHUB_OUTPUT: githubOutput },
          encoding: "utf8",
        });
        expect(result.status, result.stderr).toBe(0);
      }
      if (step.id) done[step.id] = { outcome: "success", outputs };
    }
    const placement = JSON.parse(readFileSync(join(temp, "placement.json"), "utf8")) as {
      linux: { lane: string; files: string }[];
      timingSource: string;
    };
    return { placement, warnings, downloads };
  };
  const placedFiles = (placement: { linux: { files: string }[] }) =>
    placement.linux.flatMap((part) => part.files.split(" ")).toSorted();

  /**
   * INF-8593's fix 3, the captain's pick: "Cut journey requests into parts by
   * measured time on GitHub's machines, splitting the serial part, instead of
   * the PC's five places." Where the parts run hosted, the batch's readings
   * place the request; where a runner variable sends them to the PC, the
   * chooser reads no batch and keeps the PC's placement.
   */
  it("places a hosted request's parts by the newest passing batch's hosted times", async () => {
    const named = hostedRequest();
    const hosted = (await chooseHosted({})).placement;
    const pc = (await chooseHosted({ LINUX_RUNNER: "shell-pc-linux" })).placement;
    expect(hosted.timingSource).toBe("hosted");
    expect(pc.timingSource).toBe("conservative");
    expect(placedFiles(hosted)).toEqual(named.toSorted());
    expect(placedFiles(pc)).toEqual(named.toSorted());
    const serial = (placement: typeof hosted) =>
      placement.linux.filter((part) => part.lane === "desktop").length;
    expect(serial(hosted)).toBeGreaterThan(serial(pc));
  });

  /**
   * Run 47240112184, a journeys request, ran no journey on either attempt:
   * the newest passing batch, run 47224689116, passed on its second attempt,
   * and GitHub answered that attempt's job list 502 Server Error past the
   * step's retries while its first attempt's list read. Here the recorded
   * batch passes on a second attempt whose list answers the same way. The
   * request must still run every journey it named, placed as on the PC, as
   * when the batch's archive is missing.
   */
  it("places a hosted request as on the PC when GitHub cannot list the passing batch's jobs", async () => {
    const recorded = recordedHosted();
    // GitHub's client throws this for a 502 whose body is {"message":"Server Error"}.
    const serverError = Object.assign(new Error("Server Error"), {
      name: "HttpError",
      status: 502,
    });
    const unlisted = await chooseHosted({}, { 1: recorded.jobs, 2: serverError });
    const pc = (await chooseHosted({ LINUX_RUNNER: "shell-pc-linux" })).placement;
    expect(unlisted.downloads).toEqual([]);
    expect(unlisted.warnings).toEqual([
      "GitHub could not list batch run 47123185073's jobs: Server Error",
    ]);
    expect(unlisted.placement.timingSource).toBe("conservative");
    expect(unlisted.placement.linux).toEqual(pc.linux);
    expect(placedFiles(unlisted.placement)).toEqual(hostedRequest().toSorted());
  });
});
