import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import releaseConfig from "../packaging/release-source.json" with { type: "json" };
import { legacyJobName, splitLevel, TRIGGERS } from "../scripts/ci-job-names.mjs";
import { coveringBatch, verifyMainEvidence } from "../scripts/main-alpha-proof.mjs";
import { runJobNames, type Scenario } from "./helpers/ciJobNames";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";

// INF-2410's approved scheme (the captain: "i want to distinguish what
// triggered the job and what they check"; scheme "A. Trigger first"): every
// job's name is `Trigger · Purpose (platform or device; group or round)`, and
// a called workflow's jobs carry their caller's trigger on every level.
// Names are evaluated from the workflow files for each trigger that starts them.

const pass = { result: "success" };
const releaseNeeds = {
  resolve: {
    ...pass,
    outputs: { skip: "false", verify_required: "true" },
  },
  ...Object.fromEntries(
    ["notes", "verify", "linux", "phone", "release", "update"].map((id) => [id, pass]),
  ),
  // windows.yml's build, which lists the one round its check runs and its two journeys.
  build: {
    ...pass,
    outputs: {
      rounds: "[1]",
      round_count: "1",
      checks: '["card-overlay-windows","installed-windows"]',
    },
  },
};
// A main check that waited for the alpha cut from main run 204, as run
// 42232009514 did, so the wait's own jobs are named too (alpha-wait.yml).
// What main.yml's last job dispatches release.yml with (INF-3738).
const automaticAlpha = {
  channel: "alpha",
  candidate: "a".repeat(40),
  main_run: "43086357186",
  main_run_number: "541",
};
const waitedForAlpha = { outputs: { alphas: "[204]", waited: "true" } };
const docsPublisher = {
  repository: releaseConfig.repository,
  ref: "refs/heads/main",
  actor: "kunchenguid",
};
const SCENARIOS: { file: string; trigger: string; scenario: Scenario }[] = [
  { file: "ci.yml", trigger: "Pull request", scenario: { github: { event_name: "pull_request" } } },
  {
    file: "ci.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "main.yml",
    trigger: "Main push",
    scenario: {
      github: { event_name: "push", sha: "a".repeat(40) },
      needs: { find: waitedForAlpha, sort: { outputs: { kind: "full" } } },
    },
  },
  {
    file: "main.yml",
    trigger: "Main push",
    scenario: {
      github: { event_name: "push", sha: "a".repeat(40) },
      needs: { find: waitedForAlpha, sort: { outputs: { kind: "covered", batch: "41700000001" } } },
    },
  },
  {
    file: "main.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      needs: { find: waitedForAlpha, sort: { outputs: { kind: "full" } } },
    },
  },
  {
    file: "release.yml",
    trigger: "Automatic alpha",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: automaticAlpha,
      needs: releaseNeeds,
    },
  },
  {
    // An alpha that reuses main's checks runs only the journeys part (INF-2480).
    file: "release.yml",
    trigger: "Automatic alpha",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: automaticAlpha,
      needs: {
        ...releaseNeeds,
        resolve: {
          ...pass,
          outputs: { ...releaseNeeds.resolve.outputs, main_run: "https://example.test/runs/1" },
        },
      },
    },
  },
  ...["alpha", "stable"].flatMap((channel) =>
    [false, true].map((dry_run) => ({
      file: "release.yml",
      trigger: `Requested ${channel}${dry_run ? " rehearsal" : ""}`,
      scenario: {
        github: { event_name: "workflow_dispatch" },
        inputs: { channel, dry_run },
        needs: releaseNeeds,
      },
    })),
  ),
  {
    file: "ios-release.yml",
    trigger: "Requested TestFlight",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { version: "0.2.0" },
      needs: {
        resolve: { ...pass, outputs: { mode: "release" } },
        phone: pass,
        testflight: pass,
        availability: pass,
      },
    },
  },
  {
    file: "ios-release.yml",
    trigger: "Requested TestFlight status",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { version: "0.2.0", check_build: "41.1" },
      needs: { resolve: { ...pass, outputs: { mode: "status" } }, availability: pass },
    },
  },
  // The phone app's App Store step (app-store.yml, docs/ios.md "App Store releases"), one mode per dispatch.
  ...["verify", "create-version", "assemble", "submit"].map((mode) => ({
    file: "app-store.yml",
    trigger: "Requested App Store",
    scenario: {
      github: {
        event_name: "workflow_dispatch",
        repository: releaseConfig.repository,
        ref: "refs/heads/main",
      },
      inputs: { version: "1.0.0", confirm: "1.0.0", mode },
      needs: { prepare: pass },
    },
  })),
  {
    file: "app-store-watch.yml",
    trigger: "Every four hours",
    scenario: {
      github: {
        event_name: "schedule",
        repository: releaseConfig.repository,
        ref: "refs/heads/main",
      },
      // The watch runs only while a submitted version arms it.
      needs: { "submitted-version": { ...pass, outputs: { version: "1.0.0" } } },
    },
  },
  {
    file: "app-store-watch.yml",
    trigger: "Manual request",
    scenario: {
      github: {
        event_name: "workflow_dispatch",
        repository: releaseConfig.repository,
        ref: "refs/heads/main",
      },
      needs: { "submitted-version": { ...pass, outputs: { version: "1.0.0" } } },
    },
  },
  // The App Store step's read-only preflight (app-store-preflight.yml, docs/ios.md "The preflight").
  {
    file: "app-store-preflight.yml",
    trigger: "Manual request",
    scenario: {
      github: {
        event_name: "workflow_dispatch",
        repository: releaseConfig.repository,
        ref: "refs/heads/main",
      },
    },
  },
  ...[{ suite: "full" }, { suite: "alone" }].map((inputs) => ({
    file: "source-journeys.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" }, inputs },
  })),
  {
    file: "journeys.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch", sha: "a".repeat(40) },
      needs: {
        "choose-journeys": {
          ...pass,
          outputs: {
            count: "1",
            "linux-count": "2",
            linux: JSON.stringify({
              include: [
                { lane: "desktop", files: "tests/e2e/a.spec.ts", estimatedMs: 1, part: "1/2" },
                { lane: "parallel", files: "tests/e2e/b.spec.ts", estimatedMs: 1, part: "2/2" },
              ],
            }),
          },
        },
      },
    },
  },
  ...[{}, { waits: true }, { evidence_run: "41700000002" }].map((inputs) => ({
    file: "phone.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs,
    },
  })),
  {
    file: "linux-packages.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // One round, and three side by side on the one installer.
  ...["[1]", "[1,2,3]"].map((rounds) => ({
    file: "windows.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      needs: {
        build: {
          result: "success",
          outputs: {
            rounds,
            round_count: String(JSON.parse(rounds).length),
            checks: '["card-overlay-windows","installed-windows"]',
          },
        },
      },
    },
  })),
  // The Android check on request: its build job, its chooser and two dealt emulator jobs.
  {
    file: "android.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { journeys: true },
      needs: {
        request: {
          result: "success",
          outputs: {
            count: "2",
            jobs: JSON.stringify([
              {
                number: 1,
                parts: "words",
                classes: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
              },
              {
                number: 2,
                parts: "join-read",
                classes: "com.getinfinitary.app.journeys.JoinAndReadJourney",
              },
            ]),
          },
        },
      },
    },
  },
  // The Android check's cache refill on main (android-cache.yml): a push that changes what Gradle downloads, its weekly
  // run and a request, each calling android.yml's build job alone, here a fill that failed, whose Gradle cache the
  // last job discards.
  ...(
    [
      ["Main push", "push"],
      ["Weekly", "schedule"],
      ["Manual request", "workflow_dispatch"],
    ] as const
  ).map(([trigger, event_name]) => ({
    file: "android-cache.yml",
    trigger,
    scenario: {
      github: { event_name, sha: "a".repeat(40) },
      needs: { fill: { result: "failure" } },
    },
  })),
  // The Android app's Play release (android-release.yml, docs/android.md "Releases on Google Play"): an upload, whose
  // call of android.yml runs every journey part, and a move.
  {
    file: "android-release.yml",
    trigger: "Requested Play upload",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { version: "0.1.0", move: "none" },
      needs: {
        resolve: { result: "success", outputs: { mode: "upload" } },
        lane: { result: "success" },
        bundle: { result: "success" },
        internal: { result: "success" },
        request: {
          result: "success",
          outputs: {
            count: "1",
            jobs: JSON.stringify([
              {
                number: 1,
                parts: "words",
                classes: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
              },
            ]),
          },
        },
      },
    },
  },
  {
    file: "android-release.yml",
    trigger: "Requested Play move",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { version: "0.1.0", move: "closed", build: "3" },
      needs: { resolve: { result: "success", outputs: { mode: "closed" } } },
    },
  },
  {
    file: "replay.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "prompt-budget.yml",
    trigger: "Main push",
    scenario: { github: { event_name: "push" } },
  },
  {
    file: "prompt-budget.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "size-warning.yml",
    trigger: "Main push",
    scenario: { github: { event_name: "push" } },
  },
  {
    file: "size-warning.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "appimage-relaunch.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "agent-memory.yml",
    trigger: "Main push",
    scenario: { github: { event_name: "push" } },
  },
  {
    file: "agent-memory.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "republish-casks.yml",
    trigger: "Main push",
    scenario: {
      github: {
        event_name: "push",
        ref: "refs/heads/main",
        repository: releaseConfig.repository,
      },
    },
  },
  {
    file: "republish-casks.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" }, inputs: { dry_run: true } },
  },
  {
    file: "verify.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" }, inputs: { full_system: true } },
  },
  {
    file: "verify.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      inputs: { installer_only: true },
      needs: { build: pass },
    },
  },
  {
    file: "windows-feasibility.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "wsl.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The installed browser policy check (docs/testing.md, "The installed
  // browser policy check on request"), started only by a task's request.
  {
    file: "installed-browser-policy.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The Claude managed tier check (docs/testing.md, "The Claude managed tier
  // check on request"), started only by a task's request.
  {
    file: "claude-managed-tier.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // INF-3759's plan, pieces 2 and 3: a pushed task branch runs a pull
  // request's one job, named for the push.
  { file: "ci.yml", trigger: "Branch push", scenario: { github: { event_name: "push" } } },
  // The docs site's check (docs/docs-site.md, "The check").
  {
    file: "docs-site.yml",
    trigger: "Pull request",
    scenario: { github: { event_name: "pull_request" } },
  },
  { file: "docs-site.yml", trigger: "Branch push", scenario: { github: { event_name: "push" } } },
  // The docs site's publish run (docs/docs-site.md, "Publishing"), on main
  // by the operator it is limited to.
  {
    file: "docs-site-publish.yml",
    trigger: "Main push",
    scenario: { github: { event_name: "push", ...docsPublisher } },
  },
  {
    file: "docs-site-publish.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch", ...docsPublisher } },
  },
  {
    file: "docs-site-publish.yml",
    trigger: "Requested stable",
    scenario: {
      github: {
        event_name: "workflow_run",
        ...docsPublisher,
        event: { workflow_run: { conclusion: "success", head_branch: "main" } },
      },
    },
  },
  // The Discord announcement of each stable (docs/alpha.md, "Announcing a
  // stable"), on main by the same operator as the docs site's publish.
  {
    file: "release-announce.yml",
    trigger: "Requested stable",
    scenario: {
      github: {
        event_name: "workflow_run",
        ...docsPublisher,
        event: { workflow_run: { conclusion: "success", head_branch: "main" } },
      },
    },
  },
  {
    file: "release-announce.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch", ...docsPublisher } },
  },
  // An outside contributor's pull request (contributors.yml, docs/public-ci.md
  // "Outside contributors"), whose change edits a journey and reaches the
  // Windows installer, so the batch's full check, the startup fixtures, the
  // edited journey's rounds and the Windows build all run under its trigger.
  {
    file: "contributors.yml",
    trigger: "Pull request",
    scenario: {
      github: {
        event_name: "pull_request",
        repository: "infinitary-labs/infinitary",
        sha: "a".repeat(40),
        event: { pull_request: { head: { repo: { full_name: "someone/infinitary" } } } },
      },
      needs: {
        paths: {
          ...pass,
          outputs: {
            base: "b".repeat(40),
            journeys: "tests/e2e/critical-path.spec.ts",
            windows: "true",
          },
        },
        "choose-journeys": {
          ...pass,
          outputs: {
            count: "1",
            "linux-count": "1",
            linux: JSON.stringify({
              include: [
                {
                  lane: "desktop",
                  files: "tests/e2e/critical-path.spec.ts",
                  estimatedMs: 1,
                  part: "1/1",
                },
              ],
            }),
          },
        },
      },
    },
  },
  // The contributor agreement check (contributor-agreement.yml, docs/public-ci.md
  // "Outside contributors"): an outside pull request, and a reply on one.
  {
    file: "contributor-agreement.yml",
    trigger: "Pull request",
    scenario: { github: { event_name: "pull_request_target" } },
  },
  {
    file: "contributor-agreement.yml",
    trigger: "Pull request comment",
    scenario: {
      github: { event_name: "issue_comment", event: { issue: { pull_request: { url: "u" } } } },
    },
  },
  // The check-file flag (check-file-flag.yml, docs/public-ci.md "Outside
  // contributors"): an outside pull request, and a run started by hand.
  {
    file: "check-file-flag.yml",
    trigger: "Pull request",
    scenario: { github: { event_name: "pull_request_target" } },
  },
  {
    file: "check-file-flag.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  {
    file: "contributor-stop.yml",
    trigger: "Pull request",
    scenario: {
      github: {
        event_name: "workflow_run",
        repository: "infinitary-labs/infinitary-apps",
        event: {
          workflow_run: {
            path: ".github/workflows/contributors.yml",
            event: "pull_request",
            head_repository: { full_name: "contributor/infinitary-apps" },
          },
        },
      },
      needs: { watch: { outputs: { failed: "true" } } },
    },
  },
  // The failed-check note (failed-checks.yml, docs/public-ci.md "Outside
  // contributors"): a check workflow finishing for an outside pull request,
  // and a dry run started by hand.
  {
    file: "failed-checks.yml",
    trigger: "Pull request",
    scenario: {
      github: {
        event_name: "workflow_run",
        repository: "infinitary-labs/infinitary-apps",
        event: {
          workflow_run: {
            event: "pull_request",
            head_repository: { full_name: "octo-contributor/infinitary-apps" },
          },
        },
      },
    },
  },
  {
    file: "failed-checks.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // A batch's jobs GitHub never placed (unplaced-jobs.yml, docs/testing.md "A
  // job GitHub never placed"): a batch pull request's check that did not
  // pass, and a dry run started by hand.
  {
    file: "unplaced-jobs.yml",
    trigger: "Merge batch",
    scenario: {
      github: {
        event_name: "workflow_run",
        repository: "infinitary-labs/infinitary-apps",
        event: {
          workflow_run: {
            conclusion: "failure",
            event: "pull_request",
            head_branch: "infinitary-batch/423da1bf",
            head_repository: { full_name: "infinitary-labs/infinitary-apps" },
          },
        },
      },
    },
  },
  {
    file: "unplaced-jobs.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The Mac placement probe (mac-placement-probe.yml, docs/testing.md "A
  // probe of a job GitHub never placed"): requested by hand, or by a push of
  // its own branch, with GitHub never placing a leg so its retry runs.
  {
    file: "mac-placement-probe.yml",
    trigger: "Manual request",
    scenario: {
      github: { event_name: "workflow_dispatch" },
      needs: { read: { result: "success", outputs: { retry: "true" } } },
    },
  },
  {
    file: "mac-placement-probe.yml",
    trigger: "Branch push",
    scenario: {
      github: { event_name: "push", ref: "refs/heads/tmp/mac-placement-probe" },
      needs: { read: { result: "success", outputs: { retry: "true" } } },
    },
  },
  // The Careful review check (careful-review-check.yml, docs/public-ci.md
  // "The Careful review check"): an outside pull request, and a run started by hand.
  {
    file: "careful-review-check.yml",
    trigger: "Pull request",
    scenario: { github: { event_name: "pull_request_target" } },
  },
  {
    file: "careful-review-check.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The triage mark (triage-mark.yml, docs/public-ci.md "Intake"): any new
  // comment but the bot's own.
  {
    file: "triage-mark.yml",
    trigger: "New comment",
    scenario: {
      github: { event_name: "issue_comment", event: { comment: { user: { login: "someone" } } } },
    },
  },
  // The waiting-on-author timer (waiting-on-author.yml, docs/public-ci.md
  // "Intake"): its daily run, and a run started by hand.
  {
    file: "waiting-on-author.yml",
    trigger: "Daily",
    scenario: { github: { event_name: "schedule" } },
  },
  {
    file: "waiting-on-author.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The measured test times' refresh (test-times.yml, docs/test-cohorts.md
  // "Balanced groups"): its daily run, and a run started by hand.
  {
    file: "test-times.yml",
    trigger: "Daily",
    scenario: { github: { event_name: "schedule" } },
  },
  {
    file: "test-times.yml",
    trigger: "Manual request",
    scenario: { github: { event_name: "workflow_dispatch" } },
  },
  // The feedback labels (feedback-labels.yml, docs/feedback.md "Triage"): a
  // new issue whose body carries the app's feedback mark.
  {
    file: "feedback-labels.yml",
    trigger: "New issue",
    scenario: {
      github: {
        event_name: "issues",
        event: {
          issue: { body: "Words\n\n<!-- infinitary-feedback v1 kind=bug version=1.0.0 -->" },
        },
      },
    },
  },
  // A batch pull request's run (batch-pull-request.yml), whose one job calls
  // batch-checks.yml on the pull request's version; its checks passed, so
  // its last job runs.
  {
    file: "batch-pull-request.yml",
    trigger: "Merge batch",
    scenario: {
      github: {
        event_name: "pull_request",
        head_ref: "infinitary-batch/rehearsal",
        base_ref: "main",
        repository: "infinitary-labs/infinitary-apps",
        event: {
          pull_request: {
            head: { sha: "a".repeat(40), repo: { full_name: "infinitary-labs/infinitary-apps" } },
          },
          repository: { default_branch: "main" },
        },
      },
      needs: {
        batch: { result: "success", outputs: { tree: "b".repeat(40), base: "c".repeat(40) } },
        sweep: { result: "success" },
        "critical-path": { result: "success" },
        startup: { result: "success" },
        confirm: { result: "skipped" },
      },
    },
  },
];

describe("CI job names (INF-2410 scheme A, trigger first)", () => {
  const workflows = readdirSync(
    fileURLToPath(new URL("../.github/workflows/", import.meta.url)),
  ).filter((file) => file.endsWith(".yml"));
  type Workflow = {
    on: Record<string, { inputs?: Record<string, { required?: boolean; default?: unknown }> }>;
    jobs: Record<
      string,
      {
        name?: string;
        uses?: string;
        with?: Record<string, unknown>;
        outputs?: Record<string, string>;
      }
    >;
  };
  const workflow = (file: string) => loadYamlFile(`.github/workflows/${file}`) as Workflow;

  it("covers every workflow", () => {
    const called = new Set([
      "alpha-wait.yml",
      "batch-checks.yml",
      "linux-startup.yml",
      "mac-installer.yml",
      "mac-placement-probe-leg.yml",
      "mac-update.yml",
    ]);
    const files = workflows.filter((file) => !called.has(file));
    expect(new Set(SCENARIOS.map((each) => each.file))).toEqual(new Set(files));
  });

  // INF-2539's audit: a called workflow's trigger is its caller's to say, on
  // one path. A workflow only a caller starts requires it, with no fallback
  // of its own to drift from the caller's; every call passes it.
  it("takes a called workflow's trigger from its caller alone", () => {
    const callOnly: string[] = [];
    for (const file of workflows) {
      const { on, jobs } = workflow(file);
      const input = on.workflow_call?.inputs?.trigger;
      if (input && Object.keys(on).length === 1) {
        callOnly.push(file);
        expect(input, file).toMatchObject({ required: true });
        expect(input.default, file).toBeUndefined();
      }
      for (const [id, job] of Object.entries(jobs)) {
        if (!job.uses) continue;
        const child = job.uses.replace(/^\.\/\.github\/workflows\//, "");
        expect(workflow(child).on.workflow_call?.inputs?.trigger, `${file}:${id}`).toBeDefined();
        expect(job.with?.trigger, `${file}:${id}`).toEqual(expect.any(String));
      }
    }
    expect(callOnly.toSorted()).toEqual([
      "alpha-wait.yml",
      "batch-checks.yml",
      "linux-startup.yml",
      "mac-installer.yml",
      "mac-placement-probe-leg.yml",
      "mac-update.yml",
    ]);
  });

  // A release says what started it once, in its resolve job's `trigger`
  // output; every later job's name and every workflow it calls read that.
  it("names a release's later jobs from the resolve job's trigger", () => {
    const { jobs } = workflow("release.yml");
    const trigger = (github: Record<string, unknown>, inputs: Record<string, unknown>) =>
      workflowString(jobs.resolve?.outputs?.trigger ?? "", { github, inputs });
    expect(trigger({ event_name: "workflow_dispatch" }, automaticAlpha)).toBe("Automatic alpha");
    expect(trigger({ event_name: "workflow_dispatch" }, { channel: "alpha", dry_run: true })).toBe(
      "Requested alpha rehearsal",
    );
    expect(trigger({ event_name: "workflow_dispatch" }, {})).toBe("Requested stable");
    const later = {
      needs: { resolve: { outputs: { trigger: "Any trigger" } } },
      inputs: {},
      matrix: { part: "check" },
    };
    for (const [id, job] of Object.entries(jobs)) {
      if (id === "resolve") continue;
      expect(workflowString(job.name ?? id, later), id).toMatch(/^Any trigger · /);
      if (job.uses)
        expect(workflowString(String(job.with?.trigger), later), id).toBe("Any trigger");
    }
  });

  it.each(
    SCENARIOS.map(
      (each) =>
        [
          `${each.file}: ${each.trigger} ${JSON.stringify(each.scenario.inputs ?? {})}`,
          each,
        ] as const,
    ),
  )(
    "%s leads every level of every job's name with the trigger that started it",
    (_label, { file, trigger, scenario }) => {
      const names = runJobNames(file, scenario);
      expect(names.length).toBeGreaterThan(0);
      if (file === "app-store-watch.yml") expect(names).toHaveLength(2);
      expect(TRIGGERS).toContain(trigger);
      for (const name of names) {
        for (const level of name.split(" / ")) {
          expect(splitLevel(level), name).toMatchObject({ trigger });
        }
      }
      expect(new Set(names).size, names.join("\n")).toBe(names.length);
    },
  );

  // INF-2480: main runs its checks part, with no Linux journeys, so the
  // alpha's proof reuses its checks and the alpha runs every journey itself.
  it("names main's full check so the alpha's proof reads both lanes, with no Linux journeys", () => {
    const source = "a".repeat(40);
    const names = runJobNames("main.yml", SCENARIOS[2]!.scenario);
    expect(names.filter((name) => name.includes("Linux journeys"))).toEqual([]);
    // INF-2646: the Linux checks are the code checks and build and the test groups beside them.
    expect(names).toEqual(
      expect.arrayContaining([
        "Main push · Desktop checks / Main push · Code checks and build (Linux)",
        "Main push · Desktop checks / Main push · Unit tests (Linux; group 1/3)",
        "Main push · Desktop checks / Main push · Unit tests (Linux; group 2/3)",
        "Main push · Desktop checks / Main push · Unit tests (Linux; group 3/3)",
        "Main push · Desktop checks / Main push · Integration tests (Linux; group 1/3)",
        "Main push · Desktop checks / Main push · Integration tests (Linux; group 2/3)",
        "Main push · Desktop checks / Main push · Integration tests (Linux; group 3/3)",
        "Main push · Desktop checks / Main push · Environment checks (Linux; group 1/2)",
        "Main push · Desktop checks / Main push · Environment checks (Linux; group 2/2)",
        "Main push · Desktop checks / Main push · Browser tests (Linux)",
        // On GitHub's Macs, which a project with no Mac queues of its own
        // reaches, the parallel journeys are seven groups beside the replay
        // and package job and the Mac's unit tests job, and the desktop
        // journeys ten (INF-10880).
        "Main push · Desktop checks / Main push · Replay and package (Mac)",
        "Main push · Desktop checks / Main push · Unit tests (Mac)",
        ...[1, 2, 3, 4, 5, 6, 7].map(
          (group) =>
            `Main push · Desktop checks / Main push · Parallel journeys (Mac; group ${group}/7)`,
        ),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(
          (group) =>
            `Main push · Desktop checks / Main push · Desktop journeys (Mac; group ${group}/10)`,
        ),
      ]),
    );
    const run = {
      id: 1,
      run_attempt: 1,
      path: ".github/workflows/main.yml",
      event: "push",
      head_branch: "main",
      head_sha: source,
      status: "completed",
      conclusion: "success",
      head_repository: { full_name: "infinitary-labs/infinitary-apps" },
      repository: { full_name: "infinitary-labs/infinitary-apps" },
      html_url: "https://github.com/infinitary-labs/infinitary-apps/actions/runs/1",
    };
    const jobs = names.map((name) => ({
      name,
      run_id: 1,
      run_attempt: 1,
      head_sha: source,
      status: "completed",
      conclusion: "success",
    }));
    expect(verifyMainEvidence(run, jobs, "infinitary-labs/infinitary-apps", source)).toMatchObject({
      runId: 1,
      journeys: false,
    });
    // A missing Mac lane is still an incomplete check, and so is any one of its
    // nineteen jobs: two native, seven parallel and ten desktop groups.
    const short = jobs.filter((job) => !job.name.includes("(Mac"));
    expect(() => verifyMainEvidence(run, short, "infinitary-labs/infinitary-apps", source)).toThrow(
      "every full-check owner",
    );
    const macJobs = jobs.filter((job) => job.name.includes("(Mac"));
    expect(macJobs).toHaveLength(19);
    for (const missing of macJobs)
      expect(
        () =>
          verifyMainEvidence(
            run,
            jobs.filter((job) => job !== missing),
            "infinitary-labs/infinitary-apps",
            source,
          ),
        missing.name,
      ).toThrow("every full-check owner");
    // So is any Linux test group missing a part, or one part that did not
    // pass: a skipped part counts for nothing (INF-2646).
    const linux = names.filter((name) =>
      /^Main push · Desktop checks \/ .* \(Linux(; group \d+\/\d+)?\)$/.test(name),
    );
    expect(linux).toHaveLength(10);
    for (const name of linux) {
      const without = jobs.filter((job) => job.name !== name);
      expect(
        () => verifyMainEvidence(run, without, "infinitary-labs/infinitary-apps", source),
        name,
      ).toThrow("every full-check owner");
      const skipped = jobs.map((job) =>
        job.name === name ? { ...job, conclusion: "skipped" } : job,
      );
      expect(
        () => verifyMainEvidence(run, skipped, "infinitary-labs/infinitary-apps", source),
        name,
      ).toThrow("every full-check owner");
    }
    // A run from before the split, its Linux checks in one job, still proves them.
    const before = [
      ...jobs.filter((job) => !linux.includes(job.name)),
      {
        ...jobs[0]!,
        name: "Main push · Desktop checks / Main push · Code, build and all test groups (Linux)",
      },
    ];
    expect(
      verifyMainEvidence(run, before, "infinitary-labs/infinitary-apps", source),
    ).toMatchObject({
      runId: 1,
    });
  });

  // The batch run's own job names, and the proof they give, are held in
  // tests/batch-pull.alpha.test.ts.
  it("names a covered push so the alpha follows it to the batch run", () => {
    const covered = runJobNames("main.yml", SCENARIOS[3]!.scenario).map((name) => ({
      name,
      run_id: 1,
      run_attempt: 1,
      head_sha: "a".repeat(40),
      status: "completed",
      conclusion: "success",
    }));
    expect(coveringBatch(covered)).toBe(41700000001);
  });

  it("reads a name from before the scheme as it was, and a partly renamed one as no known job", () => {
    expect(legacyJobName("verify / linux-e2e / journeys (desktop 3/4)")).toBe(
      "verify / linux-e2e / journeys (desktop 3/4)",
    );
    expect(legacyJobName("sweep / mac")).toBe("verify / mac");
    expect(legacyJobName("verify / Main push · Code, build and all test groups (Linux)")).toBe(
      "verify / Main push · Code, build and all test groups (Linux)",
    );
    expect(
      legacyJobName("Someone · Desktop checks / Someone · Code, build and all test groups (Linux)"),
    ).toBe("Someone · Desktop checks / Someone · Code, build and all test groups (Linux)");
  });
});
