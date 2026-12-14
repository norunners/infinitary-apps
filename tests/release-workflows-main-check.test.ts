import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runJobNames } from "./helpers/ciJobNames";
import {
  githubScript,
  hookedClient,
  loadYamlFile,
  read,
  root,
  type WorkflowStep as Step,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";

// INF-2267: portable workflow contracts keep the integration cohort and its isolation;
// native executable and bundle checks remain in the Mac-listed release-contract file.

// Preserve the original release-contract budget; discovery keeps its explicit budget.
vi.setConfig({ testTimeout: 10_000 });

/** The full main check and the package smoke it runs (main.yml, verify.yml). */

describe("local packaging identity (electron-builder.dev.yml)", () => {
  // INF-2267: keep these smoke-workflow assertions separate from the native bundle checks.
  it("checks the dev bundle's git the way the release gate does", () => {
    expect(read(".github/workflows/verify.yml")).toContain(
      'scripts/check-bundled-git.sh "dist/mac-universal/Infinitary Dev.app"',
    );
  });

  it("checks the dev bundle's separate data folder in the package smoke", () => {
    expect(read(".github/workflows/verify.yml")).toContain(
      'scripts/check-user-data-dir.sh "dist/mac-universal/Infinitary Dev.app" infinitary-dev',
    );
  });

  /**
   * The app runs work for another Mac with no window (docs/helper.md):
   * scripts/check-helper.sh starts the built app as `<app> work` on the dev
   * bundle in verify.yml and on the signed app in release.yml, and both say
   * how it went.
   */
  it("starts the built app to run work, on the dev bundle and on the signed app", () => {
    expect(read(".github/workflows/verify.yml")).toContain(
      'scripts/check-helper.sh "dist/mac-universal/Infinitary Dev.app"',
    );
    // Each workflow's summary names the stage by its step id.
    expect(read(".github/workflows/verify.yml")).toContain(`helper=\${{ steps.helper.outcome }}`);
    const release = read(".github/workflows/release.yml");
    expect(release).toContain('scripts/check-helper.sh "dist/mac-universal/$APP_NAME"');
    expect(release).toContain(`work-mode=\${{ steps.work-mode.outcome }}`);
  });

  /**
   * electron-builder refuses to sign pull-request builds unless told
   * otherwise, so without the flag the smoke job would build a fuse-flipped
   * app and never re-sign it - the one step that has to work, and the step
   * this overlay exists for.
   */
  it("makes the macOS package smoke really sign, then check what it signed", () => {
    const verify = read(".github/workflows/verify.yml");
    expect(verify).toContain("--config electron-builder.dev.yml");
    expect(verify).toContain('CSC_FOR_PULL_REQUEST: "true"');
    expect(verify).toContain("pnpm codesign:verify");
  });

  /**
   * Captain decision B (2026-09-15, scout fm3000-ci-release-only-s1): the
   * full macOS work is paid for at release time and on demand, never per PR,
   * and never on a schedule. ci.yml is the Linux jobs alone. Decision B was
   * reversed for pull requests in part on 2026-10-08 (FI3-1305) and again by
   * INF-2139, and for main by INF-2146's approved plan (direction B): main.yml
   * is the one workflow that starts the full check on a push, tested below.
   */
  it("keeps the full macOS work out of PR CI and off any schedule", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).not.toMatch(/macos|MAC_RUNNER|test:e2e|electron-builder/);

    const verify = read(".github/workflows/verify.yml");
    expect(verify).toContain("workflow_call:");
    expect(verify).toContain("workflow_dispatch:");
    expect(verify).not.toMatch(/^\s*(schedule|pull_request|push):/m);
    expect(verify).toContain("pnpm exec playwright test");
    expect(verify).toContain("pnpm replay:gate");
    expect(verify).toContain("vars.MAC_RUNNER || 'macos-15'");
  });

  /**
   * INF-2146, the captain's approved plan (direction B, trigger "push"): every
   * push to main runs the full check. INF-2480 (the captain: "old set at the
   * release check only, from the first piece on") leaves the old journey set
   * to the release, so main's check is verify.yml's checks part with only the
   * tests that need a Mac on the Mac. INF-2492 (the captain: "remove phone check from main altogether. we run
   * all phone check parts at release") takes the phone check off it, so the
   * phone release runs every part instead. Runs queue instead of
   * cancelling, so GitHub keeps one running and at most one waiting run.
   * INF-2390: PR #897 also permits an input-free manual start; keep both
   * triggers exact without dropping the push, queue or full-check guarantees.
   */
  it("keeps push and manual starts for the full main check, queued and never cancelled", () => {
    type Call = {
      uses?: string;
      with?: Record<string, unknown>;
      "runs-on"?: string;
      steps?: Step[];
    };
    const main = loadYamlFile(".github/workflows/main.yml") as {
      on: Record<string, { branches?: string[] } | null>;
      concurrency: { group: string; "cancel-in-progress": boolean };
      jobs: Record<string, Call>;
    };
    expect(main.on).toEqual({
      workflow_dispatch: null,
      push: { branches: ["main"], paths: expect.any(Array) },
    });
    // One group for every run, so a newer push waits instead of starting beside it.
    expect(main.concurrency.group).not.toContain("${{");
    expect(main.concurrency["cancel-in-progress"]).toBe(false);
    // Each job but the swept batch's sort and its covered and partly covered
    // marks (INF-2430's plan, piece 3; tests/batch-pull.main.test.ts holds them), the outside merge's
    // stop (INF-6982; held below) and the last job that dispatches the alpha
    // cut (INF-3738; tests/main-alpha-proof.test.ts holds it) only calls a
    // check, so a full run is exactly those checks.
    const own = Object.entries(main.jobs).filter(([, job]) => !job.uses);
    expect(own.map(([id]) => id).sort()).toEqual([
      "alpha",
      "covered",
      "outside",
      "partial",
      "sort",
    ]);
    const calls = Object.values(main.jobs)
      .filter((job) => job.uses)
      .map((job) => job.uses);
    expect(
      Object.values(main.jobs).every((job) => !job.uses || (!job.steps && !job["runs-on"])),
    ).toBe(true);
    // INF-2441: the startup fixtures run once per main check, never on a push of their own.
    // INF-2465: the alpha wait comes first, and every check waits for it.
    expect(calls.sort()).toEqual([
      "./.github/workflows/alpha-wait.yml",
      "./.github/workflows/linux-startup.yml",
      "./.github/workflows/verify.yml",
    ]);
    const verify = Object.values(main.jobs).find((job) => job.uses?.endsWith("verify.yml"));
    // The pushed version, with the checks part and only the tagged journeys on the Mac.
    expect(verify?.with).toMatchObject({
      ref: "${{ github.sha }}",
      part: "checks",
      all_journeys: false,
      profile: "stable",
    });
    expect(verify?.with).not.toHaveProperty("installer_only");

    // The phone release calls the phone check at its resolved source and runs
    // every part on every device before a TestFlight upload (INF-2582 direction A,
    // the captain's "A: wait once and trim the soak").
    const phone = loadYamlFile(".github/workflows/phone.yml") as {
      on: Record<string, unknown>;
      jobs: Record<string, { if?: string; steps: Step[] }>;
    };
    expect(Object.keys(phone.on)).toContain("workflow_call");
    const phoneRelease = loadYamlFile(".github/workflows/ios-release.yml") as {
      jobs: Record<
        string,
        {
          uses?: string;
          needs?: string | string[];
          with?: Record<string, string>;
          strategy?: { "fail-fast": boolean; matrix: { device: string[] } };
        }
      >;
    };
    const releaseCall = Object.values(phoneRelease.jobs).find((job) =>
      job.uses?.endsWith("/phone.yml"),
    );
    expect(releaseCall?.with).toEqual({
      trigger: "Requested TestFlight",
      source_commit: "${{ needs.resolve.outputs.source_commit }}",
      // INF-7079's fix 4: the release phone queue (tests/phone-ci.test.ts owns where it lands).
      release: true,
    });
    // One call naming no device; phone.yml deals its passes into jobs (INF-7079's fix 5,
    // tests/phone-ci.test.ts "the phone release's call").
    expect(releaseCall?.strategy).toBeUndefined();
    expect(phoneRelease.jobs.testflight?.needs).toContain("phone");
    const source = "6073f484509752eb55ee1b1c85c38b82b4909cc3";
    const released = {
      github: { event_name: "workflow_dispatch", ref: "refs/heads/main" },
      inputs: { source_commit: source },
      needs: {},
      vars: {},
      env: {},
      // The first of the jobs the release's call is dealt.
      matrix: {
        key: "job-1",
        label: "job 1 of 6: iPhone",
        passes: [{ device: "iphone", part: "join-read", round: 1 }],
      },
    };
    const native = phone.jobs["native-phone"];
    expect(workflowValue(native?.if ?? "", released)).toBe(true);
    const scope = native?.steps.find((step) => step.id === "scope");
    const request = phone.jobs.request?.steps.find((step) => step.id === "request-select");
    // A crewmate's request chooses parts; the release's call never does.
    expect(workflowValue(request?.if ?? "", released)).toBe(false);
    const selection = {
      ...released,
      steps: { "request-select": { outputs: {} } },
    };
    expect(workflowString(scope?.env?.GATE ?? "", selection)).toBe("true");
    const chosen = {
      ...selection,
      steps: { ...selection.steps, scope: { outputs: { gate: "true" } } },
    };
    const gate = native?.steps.find((step) => step.id === "both");
    expect(workflowValue(gate?.if ?? "", chosen)).toBe(true);
    // Each dealt job's gate runs exactly the passes dealt to it, and a failed pass stops no other: the release
    // hands on no stop_early.
    expect(JSON.parse(workflowString(gate?.env?.PHONE_PLAN ?? "", chosen))).toEqual(
      released.matrix.passes,
    );
    expect(workflowString(gate?.env?.INFINITARY_PHONE_STOP_EARLY ?? "", chosen)).toBe("0");
  });

  /**
   * INF-6982, the captain: "make outside PRs not trigger this at all, and
   * simply ride my next alpha cut from my batches". On a push the sort left
   * to the next batch, the run starts no check and no alpha, and cancels
   * itself as a paused one does; tests/batch-pull.main.test.ts holds the sort.
   */
  it("stops a push that merged an outside pull request before any check or alpha starts", async () => {
    const sha = "7c1e9a4b2d3f5061728394a5b6c7d8e9f0a1b2c3";
    const shown = (kind: string) =>
      runJobNames("main.yml", {
        github: { event_name: "push", sha },
        needs: {
          // No alpha is being cut (alpha-wait.yml).
          find: { outputs: { alphas: "[]", waited: "false" } },
          sort: { outputs: { kind, pull: kind === "outside" ? "93" : "" } },
        },
      });
    const outside = shown("outside");
    expect(outside).toContain("Main push · Left to the next batch (pull request 93)");
    for (const name of outside)
      expect(name).not.toMatch(
        /Desktop checks|Linux startup|Start the alpha cut|Covered by batch run/,
      );
    // A full push and a manual request run as before, with no stop.
    expect(shown("full")).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Main push · Desktop checks / "),
        expect.stringContaining("Main push · Linux startup / "),
        "Main push · Start the alpha cut",
      ]),
    );
    expect(shown("full").some((name) => name.includes("Left to the next batch"))).toBe(false);

    // The stop's own script: a summary naming the pull request, then it
    // cancels its own run and never lets the job succeed.
    const main = loadYamlFile(".github/workflows/main.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const step = main.jobs.outside?.steps[0];
    const order: string[] = [];
    const summaries: string[] = [];
    const summary = {
      addHeading: (text: string) => {
        summaries.push(text);
        return summary;
      },
      addRaw: (text: string) => {
        summaries.push(text);
        return summary;
      },
      write: async () => {},
    };
    const context = { repo: { owner: "example", repo: "project" }, runId: 41690000002, sha };
    const github = {
      rest: {
        actions: {
          cancelWorkflowRun: async (parameters: Record<string, unknown>) => {
            order.push(`cancel ${parameters.run_id}`);
            return {};
          },
        },
      },
    };
    const fakeTimeout = (done: () => void, ms: number) => {
      order.push(`pause ${ms / 60_000} minutes`);
      done();
    };
    const pull = workflowString(String(step?.env?.PULL ?? ""), {
      needs: { sort: { outputs: { pull: "93" } } },
    });
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    await new AsyncFunction(
      "core",
      "github",
      "context",
      "setTimeout",
      "process",
      step?.with?.script,
    )(
      { summary, setFailed: (text: string) => order.push(`failed: ${text}`) },
      github,
      context,
      fakeTimeout,
      { env: { PULL: pull } },
    );
    expect(order[0]).toBe(`cancel ${context.runId}`);
    expect(order[1]).toMatch(/^pause \d+ minutes$/);
    expect(order[2]).toMatch(/^failed: /);
    expect(summaries[0]).toBe("Left to the next batch");
    expect(summaries.join("\n")).toContain("#93");
    expect(summaries.join("\n")).toContain(sha);
  });

  /**
   * INF-2492, the captain's decision on INF-2498's question 1: "Skip pushes
   * that change only the phone app or the docs". Each case is a real squash
   * merge on main with its changed files; GitHub skips the push when every
   * file is ignored, and a later pattern decides over an earlier one.
   */
  it.each([
    [
      "aff06d7cca82",
      false,
      [
        "ios/Infinitary/InfinitaryTests/PhoneShellTests.swift",
        "release-notes/changes/phone-tab-strip-frames-test.json",
      ],
    ],
    ["33631c69d01d", false, ["docs/testing.md"]],
    // The docs site builds nothing of the app (docs/docs-site.md); its own
    // workflow and the design system files it reads still start a run.
    [
      "the docs site's pages alone",
      false,
      [
        "docs-site/src/content/docs/install.md",
        "docs/docs-site.md",
        "release-notes/changes/docs-site.json",
      ],
    ],
    [
      "the docs site with its workflow",
      true,
      [".github/workflows/docs-site.yml", "docs-site/package.json"],
    ],
    [
      "7f11512f6b38",
      false,
      [
        "docs/ios.md",
        "ios/Infinitary/InfinitaryApp/PhoneWorkspace.swift",
        "release-notes/changes/ipad-rotation-settles.json",
      ],
    ],
    // Phone check helpers are not the phone app.
    [
      "29ff10079",
      true,
      [
        "docs/ios.md",
        "release-notes/changes/phone-preview-witness-recovery.json",
        "scripts/test-phone.ts",
        "tests/helpers/phoneKeyboard.ts",
        "tests/phone-keyboard.test.ts",
      ],
    ],
    [
      "cb09252ed",
      true,
      [
        "docs/testing.md",
        "release-notes/changes/phone-declaration-selection.json",
        "scripts/affected-phone.ts",
        "tests/fixtures/phone-changes/declaration-consumers.json",
        "tests/phone-chooser.test.ts",
      ],
    ],
    [
      "235b6c4c9",
      true,
      [
        "docs/freeze-recorder.md",
        "release-notes/changes/freeze-journey-crewmate-start.json",
        "tests/e2e/main-thread-freeze.spec.ts",
      ],
    ],
    [
      "the shared font notice alone",
      true,
      ["ios/Infinitary/InfinitaryApp/Fonts/Font-licenses.txt"],
    ],
    // The generated contract follows the code, so it is not a doc.
    [
      "a9895d006, its contract and doc files alone",
      true,
      ["docs/contract.json", "docs/inbox.md", "release-notes/changes/crew-responses.json"],
    ],
  ] as const)("main's check for merge %s runs: %s", (_merge, runs, files) => {
    const main = loadYamlFile(".github/workflows/main.yml") as {
      on: { push: { paths: string[] } };
    };
    const selected = (file: string) =>
      main.on.push.paths.reduce((included, pattern) => {
        const excluded = pattern.startsWith("!");
        const glob = excluded ? pattern.slice(1) : pattern;
        // GitHub's catch-all includes dotfiles; Node's glob skips them.
        const matches = glob === "**" || posix.matchesGlob(file, glob);
        return matches ? !excluded : included;
      }, false);
    expect(files.some(selected)).toBe(runs);
  });
});

// INF-8458's fix, the captain's pick "Both: rerun less often, and confirm what
// still reruns": main check #109 reran a batch's exact version and turned red
// on one browser test's one-off miss, which the batch's own confirm would
// have run again. Main's full check now confirms a failed Linux test group's
// failed files, three rounds, in the group's own job, so its run, main's
// green mark and the alpha read a confirmed group as passed.
describe("main's confirm of a failed Linux test group", () => {
  type GroupStep = Step & { shell?: string; "continue-on-error"?: boolean | string };
  const verify = loadYamlFile(".github/workflows/verify.yml") as {
    jobs: Record<string, { steps: GroupStep[] }>;
  };
  const steps = verify.jobs["linux-tests"]?.steps ?? [];
  const tests = steps.find((step) => step.id === "tests");
  const reader = steps.find((step) => step.id === "confirm-read");
  const confirm = steps.find((step) => step.name === "Confirm the failed test files, three rounds");
  const callWith = (file: string, job: string) =>
    ((
      loadYamlFile(`.github/workflows/${file}`) as {
        jobs: Record<string, { with?: Record<string, unknown> }>;
      }
    ).jobs[job]?.with ?? {}) as Record<string, unknown>;
  // The browser group's failure on main check #109, as Vitest printed it.
  const FILE = "tests/browser/card-overlay-width.test.tsx";
  const failedLog = [
    ` FAIL  |browser| ${FILE} > the tradeoff card in a right-to-left window > keeps its trailing air`,
    "AssertionError: expected 15 to be 16 // Object.is equality",
    "",
    " Test Files  1 failed | 225 passed (226)",
    "      Tests  1 failed | 1386 passed (1387)",
  ].join("\n");

  /** The reader step's own script, run as GitHub runs it, on a test log. */
  const readLog = (log: string) => {
    const folder = mkdtempSync(join(tmpdir(), "main-confirm-"));
    const env = {
      ...process.env,
      LOG: join(folder, "linux-tests.log"),
      GITHUB_OUTPUT: join(folder, "output"),
    };
    writeFileSync(env.LOG, log);
    writeFileSync(env.GITHUB_OUTPUT, "");
    const ran = spawnSync("bash", ["-e", "-c", reader?.run ?? "exit 9"], {
      cwd: root,
      env,
      encoding: "utf8",
    });
    const output = readFileSync(env.GITHUB_OUTPUT, "utf8");
    rmSync(folder, { recursive: true, force: true });
    return { status: ran.status, stdout: ran.stdout, output };
  };

  it("runs only for main's call, once a test group failed, and lets the confirm decide the group", () => {
    expect(callWith("main.yml", "verify").confirm_in_group).toBe(true);
    expect(callWith("batch-checks.yml", "sweep")).not.toHaveProperty("confirm_in_group");
    // The tests' own failure stands for every other caller, and the log it keeps reaches the reader.
    expect(
      workflowString(String(tests?.["continue-on-error"]), { inputs: { confirm_in_group: true } }),
    ).toBe("true");
    for (const inputs of [{ confirm_in_group: false }, {}])
      expect(workflowString(String(tests?.["continue-on-error"]), { inputs })).toBe("false");
    expect(tests?.shell).toBe("bash");
    expect(tests?.run).toMatch(/\| tee "\$RUNNER_TEMP\/linux-tests\.log"$/);
    expect(workflowString(reader?.env?.LOG ?? "", { runner: { temp: "/tmp/runner" } })).toBe(
      "/tmp/runner/linux-tests.log",
    );
    const ran = (step: GroupStep | undefined, inputs: object, outcomes: Record<string, string>) =>
      workflowValue(step?.if ?? "", {
        inputs,
        steps: Object.fromEntries(
          Object.entries(outcomes).map(([id, outcome]) => [id, { outcome }]),
        ),
      });
    const main = { confirm_in_group: true };
    expect(ran(reader, main, { tests: "failure" })).toBe(true);
    expect(ran(confirm, main, { tests: "failure", "confirm-read": "success" })).toBe(true);
    // A passing group, a log the reader could not answer, or any other caller confirms nothing.
    expect(ran(reader, main, { tests: "success" })).toBe(false);
    expect(ran(confirm, main, { tests: "failure", "confirm-read": "failure" })).toBe(false);
    expect(ran(reader, { confirm_in_group: false }, { tests: "failure" })).toBe(false);
    // The confirm runs the files the reader named through the swept batch's confirm.
    expect(
      workflowString(confirm?.env?.FILES ?? "", {
        steps: { "confirm-read": { outputs: { files: FILE } } },
      }),
    ).toBe(FILE);
    expect(confirm?.run?.split("\n")[0]).toBe('node scripts/batch-confirm.ts --files "$FILES"');
  });

  it("reads the failed test files from the group's log, and keeps the group failed when no rerun answers it", () => {
    const failed = readLog(failedLog);
    expect(failed.status).toBe(0);
    expect(failed.output).toBe(`files=${FILE}\n`);
    // A run its time limit stopped never printed Vitest's closing summary.
    const stopped = readLog(failedLog.split("\n").slice(0, 2).join("\n"));
    expect(stopped.status).toBe(1);
    expect(stopped.stdout).toContain("::error title=The tests did not finish::");
    expect(stopped.output).toBe("");
    // A run that failed with no failed file named, such as a setup error.
    const unnamed = readLog(" Test Files  226 passed (226)\n      Tests  1387 passed (1387)\n");
    expect(unnamed.status).toBe(1);
    expect(unnamed.stdout).toContain("::error title=No failed test file::");
  });
});

// The same fix: the sort writes why it sorted the push to the run's summary,
// so a full check such as main check #108's says why it ran.
describe("main's sort saying why", () => {
  it("writes its reason to the run's summary and a notice", async () => {
    const main = loadYamlFile(".github/workflows/main.yml") as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const sort = main.jobs.sort?.steps.find((step) => step.id === "sort");
    const run = async (eventName: string) => {
      const said: string[] = [];
      const outputs: Record<string, string> = {};
      const summary = {
        addHeading: (text: string) => (said.push(text), summary),
        addRaw: (text: string) => (said.push(text), summary),
        write: async () => {},
      };
      const core = {
        summary,
        info: () => undefined,
        notice: (text: string) => said.push(`notice: ${text}`),
        warning: (text: string) => said.push(`warning: ${text}`),
        setOutput: (name: string, value: string) => {
          outputs[name] = value;
        },
      };
      // A commit GitHub names no merged pull request for.
      const github = hookedClient({
        rest: {
          repos: { listPullRequestsAssociatedWithCommit: async () => ({ data: [] }) },
        },
      });
      const context = {
        eventName,
        repo: { owner: "example", repo: "project" },
        sha: "a".repeat(40),
      };
      await githubScript(String(sort?.with?.script), [
        "require",
        "core",
        "github",
        "context",
        "process",
      ])(createRequire(import.meta.url), core, github, context, {
        env: { GITHUB_WORKSPACE: root, TREE: "b".repeat(40) },
      });
      return { said, outputs };
    };
    const pushed = await run("push");
    const reason = "GitHub named no pull request this commit merged, so main's full check runs.";
    expect(pushed.said).toEqual([`notice: ${reason}`, "How this push was sorted", reason]);
    expect(pushed.outputs.kind).toBe("full");
    const requested = await run("workflow_dispatch");
    expect(requested.said).toContain("A check started by hand runs the full check.");
    expect(requested.outputs.kind).toBe("full");
  });
});

// The velocity review's fix 3, the captain's pick "Let main's sort step
// wait out GitHub errors for up to 10 minutes": main run 117's sort read
// "Server Error" once and ran the full check, and its alpha every journey.
describe("main's sort waiting out GitHub not answering", () => {
  const main = loadYamlFile(".github/workflows/main.yml") as {
    jobs: Record<string, { steps: Step[] }>;
  };
  const script = String(main.jobs.sort?.steps.find((step) => step.id === "sort")?.with?.script);
  const serverError = () =>
    Object.assign(new Error("Server Error"), {
      status: 502,
      request: {
        method: "GET",
        url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/commits/d20501875f7fe1b4f3439e20e1453fae4cd3a74c/pulls",
      },
    });
  // A task's own pull request merged straight to main: no batch, so the
  // sort answers from this one read.
  const pulls = [
    {
      number: 512,
      merge_commit_sha: "d20501875f7fe1b4f3439e20e1453fae4cd3a74c",
      head: { ref: "inf/fix-footer", repo: { full_name: "infinitary-labs/infinitary-apps" } },
      base: { ref: "main", repo: { full_name: "infinitary-labs/infinitary-apps" } },
    },
  ];

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The sort step as github-script runs it, its pull request read failing `failures` times; answers the sort's notices and outputs. */
  async function sortWith(failures: number) {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    let asked = 0;
    const github = hookedClient({
      rest: {
        repos: {
          listPullRequestsAssociatedWithCommit: async () => {
            asked++;
            if (asked <= failures) throw serverError();
            return { status: 200, data: pulls };
          },
        },
      },
    });
    const notices: string[] = [];
    const outputs: Record<string, string> = {};
    const summary = {
      addHeading: () => summary,
      addRaw: () => summary,
      write: async () => summary,
    };
    const core = {
      info: () => undefined,
      warning: () => undefined,
      notice: (line: string) => notices.push(line),
      setOutput: (name: string, value: string) => (outputs[name] = value),
      summary,
    };
    const context = {
      eventName: "push",
      sha: "d20501875f7fe1b4f3439e20e1453fae4cd3a74c",
      repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
    };
    const run = githubScript(script, ["require", "github", "context", "core", "process"])(
      createRequire(import.meta.url),
      github,
      context,
      core,
      { env: { GITHUB_WORKSPACE: root, TREE: "7662c68ca88adf3b1b9ea674ac65e07d3e1ec9e0" } },
    );
    // The step imports its scripts from disk, so each 30-second pause is
    // taken at once only after the real loader had its turn.
    let done = false;
    void run.finally(() => (done = true));
    while (!done) {
      await new Promise((next) => setImmediate(next));
      await vi.advanceTimersByTimeAsync(30_000);
    }
    await run;
    return { notices, outputs, asked };
  }

  it("asks again until GitHub answers, then sorts the push by that answer", async () => {
    const sorted = await sortWith(19);
    expect(sorted.asked).toBe(20);
    expect(sorted.notices).toEqual([
      "This push merged pull request #512, which is no batch pull request, so main's full check runs.",
    ]);
  });

  it("runs the full check once GitHub has not answered for 10 minutes", async () => {
    const sorted = await sortWith(Number.POSITIVE_INFINITY);
    // Asked at 0s and every 30s through 600s.
    expect(sorted.asked).toBe(21);
    expect(sorted.notices).toEqual([
      "The push could not be sorted, so the full check runs: GitHub still gave HTTP 502 for GET https://api.github.com/repos/infinitary-labs/infinitary-apps/commits/d20501875f7fe1b4f3439e20e1453fae4cd3a74c/pulls after 600s of waiting; it is not answering.",
    ]);
    expect(sorted.outputs.kind).toBe("full");
  });
});

// The plan the captain approved on INF-9670 ("Main reruns only the
// non-journey lanes the batch did not pass on the first try"): batch run
// 47594742496 changed batch-checks.yml, and Browser tests (Linux) and App
// journeys (Linux; serial group 2/6) passed only on its confirm, so main
// check 130 ran its whole full check and alpha.130 every journey.
describe("main's check of a push a batch partly covered", () => {
  const batch = JSON.parse(read("tests/fixtures/batch-runs/run-47594742496.json")) as {
    run: { id: number; head_sha: string } & Record<string, unknown>;
    tree: string;
    jobs: { name: string }[];
    pull: {
      number: number;
      head: { ref: string; sha: string };
      changed_files: number;
      files: { filename: string }[];
    };
    main: { sha: string };
  };
  const main = loadYamlFile(".github/workflows/main.yml") as {
    jobs: Record<string, { steps: Step[] }>;
  };
  const repository = { full_name: "infinitary-labs/infinitary-apps" };

  /** The sort step as github-script runs it on main check 130's push, reading GitHub's recorded answers. */
  async function sortPush() {
    const script = String(main.jobs.sort?.steps.find((step) => step.id === "sort")?.with?.script);
    const rest = {
      repos: {
        listPullRequestsAssociatedWithCommit: async () => ({
          data: [
            {
              number: batch.pull.number,
              merge_commit_sha: batch.main.sha,
              head: { ...batch.pull.head, repo: repository },
              base: { ref: "main", repo: repository },
            },
          ],
        }),
      },
      pulls: {
        get: async () => ({ data: { changed_files: batch.pull.changed_files } }),
        listFiles: async () => ({ data: batch.pull.files }),
      },
      actions: {
        listWorkflowRuns: async () => ({ data: { workflow_runs: [batch.run] } }),
        listJobsForWorkflowRun: async () => ({ data: { jobs: batch.jobs } }),
      },
    };
    // The step pages through the client's own wrapped methods.
    const github: ReturnType<typeof hookedClient<{ rest: typeof rest; paginate: unknown }>> =
      hookedClient({
        rest,
        paginate: async (method: unknown) =>
          method === github.rest.pulls.listFiles
            ? batch.pull.files
            : method === github.rest.actions.listWorkflowRuns
              ? [batch.run]
              : batch.jobs,
      });
    const outputs: Record<string, string> = {};
    const summaries: string[] = [];
    const summary = {
      addHeading: (text: string) => (summaries.push(text), summary),
      addRaw: (text: string) => (summaries.push(text), summary),
      write: async () => summary,
    };
    const core = {
      info: () => undefined,
      warning: () => undefined,
      notice: () => undefined,
      setOutput: (name: string, value: string) => (outputs[name] = value),
      summary,
    };
    const context = {
      eventName: "push",
      sha: batch.main.sha,
      repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
    };
    await githubScript(script, ["require", "github", "context", "core", "process"])(
      createRequire(import.meta.url),
      github,
      context,
      core,
      { env: { GITHUB_WORKSPACE: root, TREE: batch.tree } },
    );
    return { outputs, summaries };
  }

  it("names the batch run and reruns only Browser tests (Linux), the one lane of main's full check it did not pass on its first try", async () => {
    const { outputs, summaries } = await sortPush();
    expect(outputs).toEqual({
      kind: "partial",
      batch: "47594742496",
      pull: "",
      lanes: '["browser"]',
      startup: "false",
    });
    // The summary lists what main reruns and what the alpha reruns: the
    // run's six Linux serial groups stand for none of today's ten alone, so
    // the alpha reruns the whole serial lane (INF-10880).
    expect(summaries.join("\n")).toContain(
      "so main reruns only the lanes it did not pass on its first try: browser; the alpha reruns the journey lanes it did not pass on its first try: linux-serial-1, linux-serial-2, linux-serial-3, linux-serial-4, linux-serial-5, linux-serial-6, linux-serial-7, linux-serial-8, linux-serial-9, linux-serial-10.",
    );

    // The run shows the batch run's name, Browser tests alone, which
    // confirms its failed files in its own job as main's full check does, no
    // startup fixtures, and the alpha cut.
    const shown = runJobNames("main.yml", {
      github: { event_name: "push", sha: batch.main.sha },
      needs: {
        find: { outputs: { alphas: "[]", waited: "false" } },
        sort: { outputs },
        request: {
          outputs: {
            lanes: "[]",
            tests: JSON.stringify([
              {
                tests: "Browser tests",
                projects: "--project browser",
                shard: 1,
                shards: 1,
                chromium: true,
              },
            ]),
            journeys: "[]",
          },
        },
      },
    });
    expect(shown).toEqual([
      "Main push · Alpha cut wait / Main push · Find the alpha cuts to wait for",
      "Main push · Compare with checked batches",
      "Main push · Partly covered by batch run 47594742496",
      "Main push · Desktop checks / Main push · Check verification request",
      "Main push · Desktop checks / Main push · Browser tests (Linux)",
      "Main push · Start the alpha cut",
    ]);
    const verify = loadYamlFile(".github/workflows/main.yml") as {
      jobs: Record<string, { with?: Record<string, unknown> }>;
    };
    expect(workflowValue(String(verify.jobs.verify?.with?.confirm_in_group), {})).toBe(true);
  });

  it("runs only the startup fixtures when they are all the batch left, and nothing of verify.yml when it left none of its lanes", () => {
    const shown = (lanes: string, startup: string) =>
      runJobNames("main.yml", {
        github: { event_name: "push", sha: batch.main.sha },
        needs: {
          find: { outputs: { alphas: "[]", waited: "false" } },
          sort: { outputs: { kind: "partial", batch: "47594742496", lanes, startup } },
        },
      }).filter((name) => /Desktop checks|Linux startup/.test(name));
    expect(shown("[]", "true")).toEqual([
      "Main push · Linux startup / Main push · Automatic startup checks (Linux)",
    ]);
    expect(shown("[]", "false")).toEqual([]);
  });
});
