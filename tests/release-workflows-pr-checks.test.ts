import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { data, Evaluator, Lexer, Parser } from "@actions/expressions";
import { describe, expect, it, vi } from "vitest";
import { PROJECT_MAC_GROUP } from "../scripts/check-lanes.mjs";
import { laneOf } from "../scripts/journey-budget.ts";
import { STATUS } from "../scripts/journey-status.ts";
import { REACH_PARTS_AT_ONCE } from "../scripts/unit-repeats.ts";
import vitestConfig from "../vitest.config";
import {
  type CiJob,
  ciJobs,
  interpolated,
  loadCi,
  loadYamlFile,
  root,
  type WorkflowStep as Step,
  verifyLinuxTests,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-2267: portable workflow contracts keep the integration cohort and its isolation;
// native executable and bundle checks remain in the Mac-listed release-contract file.

// Preserve the original release-contract budget; discovery keeps its explicit budget.
vi.setConfig({ testTimeout: 10_000 });

/**
 * The branch check's jobs, in ci.yml's order: the three of INF-5577's review
 * and the browser tests beside them (INF-7808's velocity review, the
 * captain's pick "Run every browser test in its own job, beside the branch
 * check's other jobs").
 */
const BRANCH_CHECK = ["code-checks", "reached-tests", "browser-tests", "build"];

/**
 * INF-5493: the job that runs the parts past the first of a wide change's
 * tests, a machine per part. INF-8593's velocity review, the captain's pick
 * "Start later test parts together with part 1; each part counts the parts
 * itself and ends at once when the change needs fewer": parts 2 to
 * REACH_PARTS_AT_ONCE start beside the branch check's other jobs.
 */
const PARTS = "reached-tests-parts";
/** The branch check's own checkout of a pushed branch (ci.yml). */
const BRANCH_CHECKOUT = "Check out the branch with main, the batches and the release tags";

/** The jobs a change starts on its own, in ci.yml's order: the branch check's and the parts that start at once. */
const STARTED = ["code-checks", "reached-tests", "browser-tests", PARTS, "build"];

/** The parts PARTS starts, 2 to REACH_PARTS_AT_ONCE. */
const AT_ONCE = Array.from({ length: REACH_PARTS_AT_ONCE - 1 }, (_, index) => index + 2);

/** INF-5493: the parts past REACH_PARTS_AT_ONCE, once the code checks counted them. */
const WIDE = "reached-tests-wide-parts";

/** The pull request's checks and main's sweep jobs (ci.yml). */

describe("local packaging identity (electron-builder.dev.yml)", () => {
  /**
   * Captain: "ok move it too but as a separate task" extends INF-2224
   * to probes: retain the real PR gates, move all full sweeps to main.
   * Exercise the actual job condition with GitHub's expression evaluator,
   * including a release's own notes pull request, rather than looking for a
   * string. No upstream jobs: the implicit success() condition is true here.
   */
  // Captain's pick from INF-2588: a request checks code and build only unless
  // it asks for the sweep, so a lint before a pull request costs no sweep.
  it("starts no test sweep on a request that does not ask for it", () => {
    const names = ciJobs("workflow_dispatch", false).map((job) => job.id);
    expect(names).toEqual(["code-checks", "build"]);
  });

  it.each([
    ["requested full sweep", "workflow_dispatch", "", "refs/heads/fm/task-ci-contract"],
    ["ordinary proposal", "pull_request", "fm/task-ci-contract", "refs/pull/42/merge"],
    ["release notes and record", "pull_request", "fm/task-release-alpha", "refs/pull/471/merge"],
    // INF-3759's plan, piece 2: a pushed task branch runs what its pull
    // request runs, measured from the commit it left main at.
    ["pushed task branch", "push", "", "refs/heads/fm/task-ci-contract"],
  ])("runs the real Linux gate for %s", (_name, eventName, headRef, ref) => {
    const ci = loadCi();
    const change = eventName !== "workflow_dispatch";
    // The event must reach every job, not disappear behind a branch/path filter.
    expect(ci.on).toHaveProperty("pull_request", null);
    // INF-2340 (captain's route "drop-ci-main"): a push to main starts none of
    // these jobs, since main.yml's full check runs the same commands. The
    // captain's pick on INF-3759, "the pushed branch": each push of a task's
    // branch starts them (tests/batch-pull.test.ts holds which branches).
    expect(Object.keys(ci.on).toSorted()).toEqual(["pull_request", "push", "workflow_dispatch"]);
    const github = new data.Dictionary(
      { key: "event_name", value: new data.StringData(eventName) },
      { key: "head_ref", value: new data.StringData(headRef) },
      { key: "base_ref", value: new data.StringData(eventName === "pull_request" ? "main" : "") },
      { key: "ref", value: new data.StringData(ref) },
    );
    // INF-5577's review, the captain's pick "Split the branch check into
    // three jobs that run side by side": the branch check is three jobs,
    // whose steps together are the one gate a change passes, with the later
    // parts of a wide change's tests in two more (INF-5493).
    const gate = [...BRANCH_CHECK, PARTS, WIDE, "journeys-list"].flatMap(
      (id) => ci.jobs[id]?.steps ?? [],
    );
    // INF-2414 (captain: "why can't we catch release note problems before
    // merge?"): the pull request's notes step (docs/release-notes.md, "The
    // release check").
    // INF-7820's weekly audit, the captain's pick "Run the release notes
    // check with main's current rules": the step reads the branch merged onto
    // main, and a pull request's merge commit, which holds main already.
    const notes = gate.find((step) =>
      step.run?.startsWith("bash scripts/release-notes-change.sh "),
    );
    expect(notes?.run).toBe('bash scripts/release-notes-change.sh "$MAIN"');
    expect(ci.jobs["code-checks"]?.steps).toContain(notes);
    // INF-10199's velocity review, the captain's pick "check language words
    // and pages against main's current version": the language checks read
    // the branch merged onto main too, after the install their Keyboard page
    // check imports through ("the languages step (ci.yml)" below).
    const languages = gate.find((step) =>
      step.run?.startsWith("bash scripts/languages-on-main.sh "),
    );
    expect(languages?.run).toBe('bash scripts/languages-on-main.sh "$MAIN"');
    expect(languages?.env?.MAIN).toBe(notes?.env?.MAIN);
    expect(languages?.if).toBe(notes?.if);
    expect(ci.jobs["code-checks"]?.steps).toContain(languages);
    // INF-4500's weekly audit, addition 4 (the captain's choice: "Flag a
    // contract change that breaks phone views"): the flag reads the change
    // from its base and never fails the check.
    const phoneFlag = gate.find((step) =>
      step.run?.startsWith("node scripts/phone-contract-flag.ts "),
    );
    expect(phoneFlag?.run).toBe('node scripts/phone-contract-flag.ts --base "$CHANGE_BASE"');
    expect(phoneFlag?.["continue-on-error"]).toBeFalsy();
    // INF-6259's weekly audit, the captain's pick "Size headroom: refuse a
    // change that grows a code file past, or further past, 1,800 lines": the
    // code checks measure the change from its base and fail on a refusal.
    const headroom = gate.filter((step) =>
      step.run?.startsWith("node scripts/file-sizes.ts --headroom"),
    );
    expect(headroom.map((step) => step.run)).toEqual([
      'node scripts/file-sizes.ts --headroom --base "$CHANGE_BASE"',
    ]);
    expect(ci.jobs["code-checks"]?.steps).toContain(headroom[0]);
    expect(headroom[0]?.["continue-on-error"]).toBeFalsy();
    // INF-2915's plan: the paths step decides the build, the browser tests
    // and the critical path (scripts/pr-paths.ts).
    // The browser tests job reads its browser verdict and the build job its
    // build verdict, each from its own run of the step.
    const pathSteps = gate.filter((step) => step.id === "paths");
    expect(pathSteps.map((step) => step.run)).toEqual(
      Array(2).fill('node scripts/pr-paths.ts --base "$CHANGE_BASE"'),
    );
    const [paths] = pathSteps;
    // INF-3759's plan, piece 2: the step that says where the change starts,
    // which the notes, paths, reader and critical-path steps all read.
    // Each job finds it alike, so each skips alike on a batch's version.
    const bases = gate.filter((step) => step.name === "Find the change's base");
    expect(bases).toHaveLength(BRANCH_CHECK.length + 3);
    const [base] = bases;
    expect(base?.uses).toBe("./.github/actions/change-base");
    // Each job checks out with one of two steps, the same in every job: a
    // pull request's or a request's actions/checkout of two commits, and a
    // pushed branch's or a branch check request's fetch of main, the batch
    // branches, the release tags and the pushed commit (a daily velocity
    // review's fix, the captain's pick "Fetch only main, batch branches,
    // stable tags and the pushed commit in branch-check and docs site jobs,
    // instead of all 969 branches"). "the change's base (ci.yml)" below runs
    // the second.
    const checkouts = [...BRANCH_CHECK, PARTS, WIDE, "journeys-list"].map(
      (id) => ci.jobs[id]?.steps.slice(0, 2) ?? [],
    );
    const [[pullRequestCheckout, branchCheckout] = []] = checkouts;
    for (const pair of checkouts) expect(pair).toEqual([pullRequestCheckout, branchCheckout]);
    expect(pullRequestCheckout?.uses).toMatch(/^actions\/checkout@/);
    expect(pullRequestCheckout?.with).toEqual({ "fetch-depth": 2 });
    expect(branchCheckout?.name).toBe(BRANCH_CHECKOUT);
    for (const [event, branchCheck, pulled] of [
      ["pull_request", false, true],
      ["workflow_dispatch", false, true],
      ["workflow_dispatch", true, false],
      ["push", false, false],
    ] as const) {
      const contexts = { github: { event_name: event }, inputs: { branch_check: branchCheck } };
      expect(workflowValue(pullRequestCheckout?.if ?? "", contexts), event).toBe(pulled);
      expect(workflowValue(branchCheckout?.if ?? "", contexts), event).toBe(!pulled);
    }
    for (const other of bases) {
      expect(other.uses).toBe(base?.uses);
      expect(other.with).toEqual(base?.with);
    }
    // INF-2441 (captain's choice: "Run the tests that read each changed file
    // inside the pull request's build check"): the pull request's round of
    // the unit, integration and browser tests that read a changed file
    // (docs/testing.md). INF-5493: reached-tests runs its first part, and
    // reached-tests-parts and reached-tests-wide-parts each later part.
    const [reach, later, wideLater, ...others] = gate.filter(
      (step) =>
        step.run?.startsWith("node scripts/unit-repeats.ts --reach ") &&
        step.run.endsWith(" --run"),
    );
    expect(others).toEqual([]);
    expect(reach?.run).toBe(
      'node scripts/unit-repeats.ts --reach --base "$CHANGE_BASE" --part 1 --run',
    );
    expect(later?.run).toBe(
      'node scripts/unit-repeats.ts --reach --base "$CHANGE_BASE" --part "$PART" --run',
    );
    expect(wideLater?.run).toBe(later?.run);
    // INF-8593: each part that starts at once counts the parts itself after
    // its install, and its later steps run only when the version needs it.
    const partCount = gate.find((step) => step.id === "count");
    expect(partCount?.run).toBe(
      'node scripts/unit-repeats.ts --reach --base "$CHANGE_BASE" --needs-part "$PART"',
    );
    expect(ci.jobs[PARTS]?.steps).toContain(partCount);
    expect(ci.jobs[PARTS]?.strategy?.matrix).toEqual({ part: AT_ONCE });
    const partSteps = ci.jobs[PARTS]?.steps ?? [];
    expect(partSteps.indexOf(partCount ?? {})).toBe(
      partSteps.findIndex((step) => step.run === "pnpm install --frozen-lockfile") + 1,
    );
    for (const step of partSteps.slice(partSteps.indexOf(partCount ?? {}) + 1))
      expect(step.if, step.name ?? step.uses).toBe("${{ steps.count.outputs.run == 'true' }}");
    const count = gate.find((step) => step.id === "reach-parts");
    expect(count?.run).toBe(
      'node scripts/unit-repeats.ts --reach --base "$CHANGE_BASE" --later-parts',
    );
    expect(ci.jobs["code-checks"]?.steps).toContain(count);
    // INF-10224's weekly audit: the status that holds a branch until its journeys pass.
    // INF-12050's velocity review: read in its own short job so journeys start without
    // waiting for the rest of code-checks.
    const journeyStatus = gate.find((step) => step.name === "Journeys the change requests");
    expect(ci.jobs["journeys-list"]?.steps).toContain(journeyStatus);
    const testTools = gate.filter((step) => step.uses === "./.github/actions/linux-test-tools");
    expect(testTools).toHaveLength(3);
    for (const [tools, reader] of [
      [testTools[0], reach],
      [testTools[1], later],
      [testTools[2], wideLater],
    ]) {
      expect(tools?.if).toBe(reader?.if);
      expect(gate.indexOf(tools ?? {})).toBeLessThan(gate.indexOf(reader ?? {}));
      expect(gate.indexOf(tools ?? {})).toBeGreaterThan(-1);
    }
    // INF-2505, gated by INF-2915's plan: the browser project in the build
    // check, after installing the Chromium it draws in, which the browser
    // files the tests a change reaches and its later parts run draw in too.
    const chromium = gate.filter((step) => step.uses === "./.github/actions/browser-chromium");
    const browser = gate.find((step) => step.run?.startsWith("pnpm test --project browser"));
    expect(chromium).toHaveLength(4);
    expect(ci.jobs["browser-tests"]?.steps).toContain(browser);
    expect(ci.jobs["browser-tests"]?.steps.indexOf(chromium[2] ?? {})).toBeLessThan(
      ci.jobs["browser-tests"]?.steps.indexOf(browser ?? {}) ?? -1,
    );
    // INF-2915's plan: the build skips on a light version, and the critical
    // path runs inside the build check on the app it built.
    // The adherence lint runs on a request, as in main's check, never on a
    // pull request (INF-2915's plan).
    const adherence = gate.find((step) => step.run === "pnpm lint:adherence");
    expect(adherence).toBeDefined();
    const build = gate.find((step) => step.run === "pnpm build");
    const desktop = gate.find((step) => step.uses === "./.github/actions/linux-desktop");
    const criticalPath = gate.find((step) => step.id === "critical-path");
    const skips = gate.find(
      (step) => step.run === "node scripts/untagged-skips.ts playwright-report/source-results.json",
    );
    // INF-6748's velocity review, the captain's pick: the window's method
    // list journey runs beside the critical path on the same build.
    const windowMethods = gate.find((step) => step.id === "window-methods");
    const windowSkips = gate.find((step) => step.run?.includes("window-methods-results.json"));
    const evidence = gate.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
    for (const step of [build, desktop, criticalPath, skips, windowMethods, windowSkips, evidence])
      expect(step).toBeDefined();
    expect(windowMethods?.run).toContain("--files tests/e2e/phase0-guardrails.spec.ts");
    const gated = [
      pullRequestCheckout,
      branchCheckout,
      ...bases,
      notes,
      languages,
      phoneFlag,
      ...headroom,
      ...pathSteps,
      count,
      journeyStatus,
      partCount,
      reach,
      later,
      wideLater,
      ...testTools,
      ...chromium,
      browser,
      adherence,
      build,
      desktop,
    ];
    gated.push(criticalPath, skips, windowMethods, windowSkips);
    // The setup and code checks a branch built on a batch's version skips.
    const tailscalePaths = gate.find((step) => step.id === "tailscale-paths");
    expect(tailscalePaths?.run).toBeDefined();
    gated.push(tailscalePaths);
    const tailscaleTest = gate.find((step) => step.name === "Test built-in Tailscale helper");
    expect(tailscaleTest).toBeDefined();
    const setup = gate.filter(
      (step) =>
        [
          "./.github/actions/pnpm",
          "./.github/actions/node-headers",
          "./.github/actions/electron-download",
        ].includes(step.uses ?? "") ||
        step.uses?.startsWith("actions/setup-node@") ||
        step.uses?.startsWith("actions/setup-go@") ||
        step === tailscaleTest ||
        ["pnpm install --frozen-lockfile", "pnpm typecheck", "pnpm check"].includes(step.run ?? ""),
    );
    // Each job sets up and installs on its own; the code checks job alone
    // runs the typecheck, the lint, and the Go Tailscale helper tests.
    // The browser gate also sets up the hosted cache after it selects an install.
    expect(setup).toHaveLength(5 * (BRANCH_CHECK.length + 3) + 5);
    gated.push(...setup);
    for (const [id, job] of Object.entries(ci.jobs)) {
      // Neither hold-for-journeys nor cancel-journeys runs a gate step: both
      // are covered in "the journeys the change requests" below.
      if (id === "hold-for-journeys" || id === "cancel-journeys") continue;
      // INF-5493, INF-8593: the parts past the ones that start at once alone
      // wait, for the code checks' count of them, which says whether they
      // start: the wide machines below.
      expect(job.needs, id).toBe(id === WIDE ? "code-checks" : undefined);
      const expression = (id === WIDE ? "true" : (job.if ?? "true")).replace(
        /^\$\{\{\s*|\s*\}\}$/g,
        "",
      );
      const ast = new Parser(new Lexer(expression).lex().tokens, ["github", "inputs"], []).parse();
      const eligible = new Evaluator(
        ast,
        new data.Dictionary(
          { key: "github", value: github },
          {
            key: "inputs",
            value: new data.Dictionary(
              {
                key: "sweep",
                value: new data.BooleanData(_name === "requested full sweep"),
              },
              { key: "branch_check", value: new data.BooleanData(false) },
            ),
          },
        ),
      );
      const fullSweep = id === "unit-tests" || id === "integration-tests" || id === "probe-tests";
      // A request reaches no change's tests; its sweep runs them all.
      // journeys-list runs only on a pushed task branch or a branch_check request.
      const runs = fullSweep
        ? !change
        : id === "journeys-list"
          ? eventName === "push"
          : id === WIDE || !["reached-tests", "browser-tests", PARTS].includes(id) || change;
      expect(eligible.evaluate().coerceString(), id).toBe(String(runs));
      // A no-op success would not solve the problem: keep the real gate and
      // fail on any gate step's failure, without step-level skips beyond the
      // gate's pull request and changed-path steps, the critical path's
      // failure evidence and the steps a branch built on a batch's version
      // skips.
      // INI-9's plan: every job runs where LINUX_RUNNER sends it, the
      // placement service's shell-pc-linux places, and back on GitHub's
      // hosted Linux when the variable is unset.
      // This project's own pull request or push; an outside one is held below.
      const own = { event_name: eventName };
      expect(workflowString(job["runs-on"], { github: own, vars: {} }), id).toBe("ubuntu-24.04");
      expect(
        workflowString(job["runs-on"], { github: own, vars: { LINUX_RUNNER: "shell-pc-linux" } }),
        id,
      ).toBe("shell-pc-linux");
      expect(job["continue-on-error"], id).toBeFalsy();
      expect(
        job.steps.every(
          (step) =>
            !step["continue-on-error"] && (gated.includes(step) || step === evidence || !step.if),
        ),
        id,
      ).toBe(true);
    }
    // INF-2915's plan: the critical path is a step of the build check, so
    // ci.yml calls one other workflow: journeys.yml, for the journeys the
    // change's chooser lists, beside the branch check.
    expect(Object.keys(ci.calls)).toEqual(["journeys"]);
    // Every machine installs from the lockfile before it runs anything but a
    // change's base, notes, size headroom and paths steps, git and plain Node that need no
    // install and read the commits its checkout fetched: a pull request's
    // base parent, and for a pushed branch the commit it left main at; a
    // requested full sweep has no change to compare, and release.yml's notes
    // job covers each change on main. The jobs together run each check once:
    // a change runs the unit tests that read its changed files in the gate,
    // where no unit sweep runs, and a requested sweep runs none there; the
    // sweeps are the next case's.
    const install = "pnpm install --frozen-lockfile";
    const machines = ciJobs(eventName);
    // The base step is the shared action, which reads the ref the change left.
    const from = eventName === "pull_request" ? "HEAD^1" : "origin/main";
    for (const step of bases)
      expect(workflowValue(step.with?.from ?? "", { github: { event_name: eventName } })).toBe(
        from,
      );
    // A pushed branch's checkout is a script of its own, ahead of the others.
    const fetched =
      eventName === "push" && branchCheckout
        ? [interpolated(branchCheckout, { github: { event_name: eventName } })]
        : [];
    for (const { id, name, runs } of machines)
      expect(runs.slice(0, runs.indexOf(install) + 1), name).toEqual(
        !change || !BRANCH_CHECK.includes(id)
          ? [...fetched, install]
          : id === "code-checks"
            ? [
                ...fetched,
                `bash scripts/release-notes-change.sh ${from}`,
                headroom[0]?.run,
                phoneFlag?.run,
                install,
              ]
            : id === "reached-tests"
              ? [...fetched, install]
              : [...fetched, paths?.run, install],
      );
    const checks = machines
      .flatMap(({ runs }) => runs.slice(runs.indexOf(install) + 1))
      .filter((run) => !run.startsWith("pnpm test"));
    expect(checks.toSorted()).toEqual(
      [
        "pnpm build",
        "pnpm check",
        "pnpm typecheck",
        tailscalePaths?.run?.trim(),
        ...(change
          ? [
              count?.run,
              `bash scripts/languages-on-main.sh ${from}`,
              // A pushed task branch posts the status its journeys pass; a pull request has no request route.
              ...(eventName === "push" ? [journeyStatus?.run] : []),
              // Each part that starts at once counts the parts, and a change
              // of one part runs nothing more there.
              ...AT_ONCE.map((part) => partCount?.run?.replace('"$PART"', String(part))),
              reach?.run,
              criticalPath?.run,
              skips?.run,
              windowMethods?.run,
              windowSkips?.run,
            ]
          : ["pnpm lint:adherence"]),
      ].toSorted(),
    );
    // The browser project runs once: in a change's three browser test groups,
    // which cover it (INF-9365's velocity review, the captain's pick "Split
    // the browser tests into three jobs beside the others"), and in a
    // requested sweep's unit-tests, whose gate runs none.
    const browserRuns = machines.flatMap(({ id, runs }) =>
      runs.filter((run) => /^pnpm test .*--project browser\b/.test(run)).map((run) => [id, run]),
    );
    expect(browserRuns).toEqual(
      change
        ? [1, 2, 3].map((group) => [
            "browser-tests",
            `pnpm test --project browser --shard=${group}/3`,
          ])
        : [
            [
              "unit-tests",
              "pnpm test --project pure --project unit --project unit-isolated --project browser",
            ],
          ],
    );
    // Each job says what started it and what it checks (scripts/ci-job-names.mjs).
    const trigger = { pull_request: "Pull request", push: "Branch push" }[eventName];
    expect(
      machines.filter(({ id }) => BRANCH_CHECK.includes(id)).map(({ id, name }) => [id, name]),
    ).toEqual(
      trigger
        ? [
            ["code-checks", `${trigger} · Code checks (Linux)`],
            ["reached-tests", `${trigger} · Tests a change reaches (Linux)`],
            ...[1, 2, 3].map((group) => [
              "browser-tests",
              `${trigger} · Browser tests (Linux; group ${group}/3)`,
            ]),
            ["build", `${trigger} · Build and critical path (Linux)`],
          ]
        : [
            ["code-checks", "Manual request · Code checks (Linux)"],
            ["build", "Manual request · Build (Linux)"],
          ],
    );
    // INF-8593 and INF-10719: parts 2 to 8 start beside the others on every change, each
    // finding the change's base, installing and counting the parts; a change
    // of one part ends each there. A request starts none.
    const counting = (part: number) => partCount?.run?.replace('"$PART"', String(part));
    expect(machines.filter(({ id }) => id === PARTS).map(({ name, runs }) => [name, runs])).toEqual(
      trigger
        ? AT_ONCE.map((part) => [
            `${trigger} · Tests a change reaches (Linux; part ${part})`,
            [...fetched, install, counting(part)],
          ])
        : [],
    );
    // INF-5493: a change whose tests take three parts runs parts 2 and 3 on
    // those machines, and each later one ends after counting.
    const wide = ciJobs(eventName, undefined, undefined, undefined, 3);
    expect(wide.filter(({ id }) => id !== PARTS)).toEqual(
      machines.filter(({ id }) => id !== PARTS),
    );
    expect(wide.filter(({ id }) => id === PARTS).map(({ runs }) => runs)).toEqual(
      trigger
        ? AT_ONCE.map((part) =>
            part <= 3
              ? [...fetched, install, counting(part), later?.run?.replace('"$PART"', String(part))]
              : [...fetched, install, counting(part)],
          )
        : [],
    );
    // A change whose tests take two parts more than start at once runs
    // those at once and the code checks start the two past them, each
    // checking the count it was given.
    const most = REACH_PARTS_AT_ONCE + 2;
    const widest = ciJobs(eventName, undefined, undefined, undefined, most);
    expect(widest.filter(({ id }) => id === PARTS).map(({ runs }) => runs.at(-1))).toEqual(
      trigger ? AT_ONCE.map((part) => later?.run?.replace('"$PART"', String(part))) : [],
    );
    expect(widest.filter(({ id }) => id === WIDE).map(({ name, runs }) => [name, runs])).toEqual(
      trigger
        ? [most - 1, most].map((part) => [
            `${trigger} · Tests a change reaches (Linux; part ${part}/${most})`,
            [...fetched, install, wideLater?.run?.replace('"$PART"', `${part}/${most}`)],
          ])
        : [],
    );
    expect(wide.map(({ id }) => id)).not.toContain(WIDE);
  });

  // The captain's branch-check pick in INF-12505: only a change to the helper,
  // license generator or a generated notice needs Go and the license check.
  it("selects the Tailscale steps from the actual change against its base", () => {
    const steps = loadCi().jobs["code-checks"]?.steps ?? [];
    const select = steps.find((step) => step.id === "tailscale-paths");
    const setup = steps.find((step) => step.name === "Set up Go for Tailscale helper tests");
    const check = steps.find((step) => step.name === "Test built-in Tailscale helper");
    if (!select?.run || !setup?.if || !check?.if) throw new Error("Missing Tailscale gate");

    const cwd = scratchDir("tailscale-paths-");
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: "CI fixture",
      GIT_AUTHOR_EMAIL: "ci@example.test",
      GIT_COMMITTER_NAME: "CI fixture",
      GIT_COMMITTER_EMAIL: "ci@example.test",
    };
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    git("init", "-q");
    const paths = [
      "tailscale-helper/main.go",
      "scripts/generate-tailscale-licenses.ts",
      "android/app/src/main/assets/licenses/tailscale-NOTICE.txt",
      "docs/testing.md",
    ];
    for (const path of paths) {
      mkdirSync(join(cwd, dirname(path)), { recursive: true });
      copyFileSync(join(root, path), join(cwd, path));
    }
    git("add", "--", ...paths);
    const tree = git("write-tree");
    const base = git("commit-tree", tree, "-m", "Base files");
    const output = join(cwd, "step-output");
    for (let mask = 0; mask < 1 << paths.length; mask++) {
      const deleted = paths.filter((_, index) => mask & (1 << index));
      git("read-tree", tree);
      if (deleted.length) git("update-index", "--force-remove", "--", ...deleted);
      const changedTree = git("write-tree");
      const intermediate = git("commit-tree", changedTree, "-p", base, "-m", "Earlier change");
      for (const changeBase of [base, ""]) {
        const parent = changeBase ? intermediate : base;
        const head = git("commit-tree", changedTree, "-p", parent, "-m", "Checked version");
        git("update-ref", "HEAD", head);
        writeFileSync(output, "");
        execFileSync("bash", ["-e", "-c", select.run], {
          cwd,
          env: { ...env, GITHUB_OUTPUT: output, CHANGE_BASE: changeBase },
        });
        const outputs = Object.fromEntries(
          readFileSync(output, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => line.split("=", 2)),
        );
        const contexts = { steps: { "tailscale-paths": { outputs } } };
        const expected = deleted.some((path) => path !== "docs/testing.md");
        expect(
          [workflowValue(setup.if, contexts), workflowValue(check.if, contexts)],
          deleted.join(", "),
        ).toEqual([expected, expected]);
      }
    }
  });

  // The captain's ask on a held batch's repair: "cut whatever is redundant
  // in the repair's path back to the batch ... and we simply rely on them
  // being covered by the batch's checks run". A pushed branch built on a
  // batch's version runs its checkout and its base step, nothing else, so it
  // passes in about a minute; every check it skips runs in the batch's own
  // run (batch-checks.yml), the release notes included. A pull request and a
  // request never name a batch version, so they run as before.
  it("runs only the base step on a branch built on a batch's version", () => {
    const held = "c".repeat(40);
    for (const id of [...BRANCH_CHECK, PARTS, WIDE, "journeys-list"]) {
      const steps = loadCi().jobs[id]?.steps ?? [];
      const ran = steps.filter(
        (step) =>
          step.if === undefined ||
          workflowValue(step.if, {
            github: { event_name: "push" },
            inputs: {},
            runner: { environment: "github-hosted" },
            steps: {
              base: { outputs: { batch: held } },
              paths: { outputs: {} },
              "critical-path": { outcome: "skipped" },
            },
          }) === true,
      );
      expect(
        ran.map((step) => step.name ?? step.uses?.replace(/@.*/, "")),
        id,
      ).toEqual([BRANCH_CHECKOUT, "Find the change's base"]);
    }
    // The base step is the shared action, so no job runs a script of its own,
    // and no machine counts parts there, so however wide the change, no
    // later part runs and none past the ones that start at once starts
    // (INF-5493, INF-8593); each runs only the branch checkout's script.
    const checkout = loadCi().jobs["code-checks"]?.steps[1];
    expect(checkout?.name).toBe(BRANCH_CHECKOUT);
    const fetched = interpolated(checkout ?? {}, { github: { event_name: "push" } });
    expect(
      ciJobs("push", false, undefined, held, REACH_PARTS_AT_ONCE + 2).map(({ id, runs }) => [
        id,
        runs,
      ]),
    ).toEqual(
      [...STARTED, "journeys-list"]
        .flatMap((id) =>
          id === PARTS ? AT_ONCE.map(() => id) : id === "browser-tests" ? [id, id, id] : [id],
        )
        .map((id) => [id, [fetched]]),
    );
    // The batch's own run reads the notes and the phone contract flag from
    // the main version the batch left, which the check skips here.
    const notes = loadYamlFile(".github/workflows/batch-checks.yml") as {
      jobs: Record<string, { steps?: Step[] }>;
    };
    expect(notes.jobs.notes?.steps?.flatMap((step) => (step.run ? [step.run] : []))).toEqual([
      'node scripts/release-notes.ts batch --base "$BASE"',
      'node scripts/phone-contract-flag.ts --base "$BASE"',
    ]);
  });

  // INF-7512's velocity review, the captain's pick "Let a branch pushed only
  // to request another check start no branch check of its own ... The trade:
  // a diagnostic that needs the branch check asks for it by name": a request
  // naming branch_check starts the machines and runs the commands a push of
  // the same branch does, named as a request.
  it.each([
    [{ build: true, browser: true }, 1],
    [{ build: false, browser: false }, 1],
    [{ build: true, browser: true }, 3],
  ])(
    "runs a pushed branch's check on a request for the branch check, %j in %i parts",
    (paths, parts) => {
      const requested = ciJobs("workflow_dispatch", false, paths, "", parts, true);
      const pushed = ciJobs("push", false, paths, "", parts);
      expect(requested.map(({ id, runs }) => [id, runs])).toEqual(
        pushed.map(({ id, runs }) => [id, runs]),
      );
      expect(requested.map(({ name }) => name)).toEqual(
        pushed.map(({ name }) => name.replace(/^Branch push · /, "Manual request · ")),
      );
      // A request that names no branch_check keeps its own lighter check.
      expect(ciJobs("workflow_dispatch", false, paths, "", parts).map(({ id }) => id)).toEqual([
        "code-checks",
        "build",
      ]);
    },
  );

  // INF-2915's plan, the captain's direction B with the light profile: the
  // paths step's two verdicts decide what the pull request's gate runs past
  // its code checks and the unit, integration and browser tests that read a
  // changed file, which every version runs.
  it.each([
    [{ build: true, browser: true }, ["build", "browser", "critical path"]],
    [{ build: true, browser: false }, ["build", "critical path"]],
    [{ build: false, browser: true }, ["browser"]],
    [{ build: false, browser: false }, []],
  ])("runs only what the paths step decided for %j", (paths, expected) => {
    const runs = ciJobs("pull_request", false, paths).flatMap((job) => job.runs);
    const ran = [
      runs.includes("pnpm build") && "build",
      runs.some((run) => run.startsWith("pnpm test --project browser")) && "browser",
      runs.some((run) => run.includes("--files tests/e2e/critical-path.spec.ts")) &&
        "critical path",
    ].filter(Boolean);
    expect(ran).toEqual(expected);
    for (const always of ["pnpm typecheck", "pnpm check"]) expect(runs).toContain(always);
    expect(runs.some((run) => run.startsWith("node scripts/unit-repeats.ts --reach "))).toBe(true);
  });

  // INF-2915's plan: the startup fixtures, which caught nothing on 504 pull
  // request runs, leave the pull request; main's check runs them once per
  // push on hosted Ubuntu (linux-startup.yml, docs/testing.md "Linux
  // automatic startup fixtures").
  it("runs the Linux startup fixtures in main's check, not on a pull request", () => {
    const ci = loadCi();
    const fixtures = (job: CiJob) =>
      job.steps.some((step) => step.uses === "./.github/actions/linux-startup");
    expect(Object.values(ci.jobs).filter(fixtures)).toEqual([]);
    const main = loadYamlFile(".github/workflows/main.yml") as {
      jobs: Record<string, { uses?: string }>;
    };
    expect(Object.values(main.jobs).map((job) => job.uses)).toContain(
      "./.github/workflows/linux-startup.yml",
    );
  });

  /**
   * INF-2480's plan (captain: "path six-steps (launch, sign in, project,
   * first mate, crewmate card, merge)", done when "One desktop journey walks
   * the chosen path on Linux on every pull request"), INF-2507, and
   * INF-2915's plan (the captain's direction B: "the critical path inside
   * the build job"): every pull request that builds the app runs the
   * critical-path journey in the desktop lane, in the build check after the
   * build, on the Linux desktop the source desktop workflow prepares the
   * same way.
   */
  it("runs the critical-path journey inside the build check after the build", () => {
    const job = loadCi().jobs.build;
    const steps = job?.steps ?? [];
    const at = (find: (step: Step) => boolean) => steps.findIndex(find);
    const build = at((step) => step.run === "pnpm build");
    const desktop = at((step) => step.uses === "./.github/actions/linux-desktop");
    const journey = at((step) => step.id === "critical-path");
    expect(build).toBeGreaterThan(-1);
    expect(desktop).toBeGreaterThan(build);
    expect(journey).toBeGreaterThan(desktop);
    const step = steps[journey];
    const file = "tests/e2e/critical-path.spec.ts";
    expect(existsSync(join(root, file))).toBe(true);
    expect(laneOf(file)).toBe("desktop");
    // The change against where it starts, its base parent for a pull
    // request's merge commit: an edit to the journey runs it three rounds
    // and alone (scripts/journey-runs.ts).
    expect(step?.run).toBe(
      `scripts/on-screen.sh node scripts/journey-runs.ts --base "$CHANGE_BASE" --files ${file} --alone-out playwright-report/alone -- --project=desktop`,
    );
    // Every version of a pull request or a pushed branch that builds the
    // app, and no request.
    for (const [event, built, runs] of [
      ["pull_request", "true", true],
      ["pull_request", "false", false],
      ["push", "true", true],
      ["push", "false", false],
      ["workflow_dispatch", "", false],
    ] as const) {
      const contexts = {
        github: { event_name: event },
        inputs: event === "workflow_dispatch" ? { branch_check: false } : {},
        steps: { paths: { outputs: { build: built } } },
      };
      expect(workflowValue(steps[desktop]?.if ?? "true", contexts), `${event} ${built}`).toBe(runs);
      expect(workflowValue(step?.if ?? "true", contexts), `${event} ${built}`).toBe(runs);
    }
    const source = loadYamlFile(".github/workflows/source-journeys.yml") as {
      jobs: { "source-desktop": { steps: Step[] } };
    };
    expect(
      source.jobs["source-desktop"].steps.filter((candidate) =>
        candidate.uses?.endsWith("/.github/actions/linux-desktop"),
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["github-hosted", "false", false],
    ["github-hosted", "true", true],
    ["self-hosted", "true", false],
  ])("caches the browser install on %s with browser=%s: %s", (environment, browser, expected) => {
    // The X parser's new lock exposed a cold-cache failure when the browser install skips.
    const steps = loadCi().jobs["browser-tests"]?.steps ?? [];
    const contexts = {
      steps: { paths: { outputs: { browser } }, base: { outputs: { batch: "" } } },
      runner: { environment },
    };
    const cacheSteps = steps.filter((step) => {
      const cache = step.with?.cache;
      return (
        typeof cache === "string" &&
        (cache === "pnpm" ||
          (cache.includes("${{") && workflowValue(cache, contexts) === "pnpm")) &&
        workflowValue(step.if ?? "true", contexts) === true
      );
    });
    expect(cacheSteps).toHaveLength(expected ? 1 : 0);
  });

  // DOP-66 fix 1: the rebuilt shell PC image owns the pnpm store;
  // hosted runners still need setup-node's cache. DOP-251's plan: a job
  // LINUX_QUEUES sends to a self-hosted queue, such as the Mac mini's Linux
  // guests whose image bakes the store, restores no cache even while
  // LINUX_RUNNER is unset, so the cache follows the machine, not a variable.
  // Evaluate the real inputs of every Linux job that installs.
  it.each([
    ["hosted Linux", "github-hosted", {}, "pnpm"],
    // INF-2430's plan, piece 1: main's and a release's Linux jobs run hosted
    // while LINUX_RUNNER names the PC, and keep the cache.
    [
      "hosted Linux while LINUX_RUNNER is set",
      "github-hosted",
      { LINUX_RUNNER: "shell-pc-linux" },
      "pnpm",
    ],
    ["shell PC", "self-hosted", { LINUX_RUNNER: "shell-pc-linux" }, ""],
    ["a LINUX_QUEUES queue", "self-hosted", { LINUX_QUEUES: '{"ci":"mini-linux"}' }, ""],
  ])("selects the pnpm cache for %s", (_name, environment, vars, expected) => {
    const installs: string[] = [];
    for (const file of readdirSync(join(root, ".github/workflows")).filter((name) =>
      name.endsWith(".yml"),
    )) {
      const { jobs } = loadYamlFile(`.github/workflows/${file}`) as { jobs: Record<string, CiJob> };
      for (const [id, job] of Object.entries(jobs)) {
        if (!job.steps?.some((step) => step.run?.startsWith("pnpm install"))) continue;
        const setup = job.steps.find((step) => step.uses?.startsWith("actions/setup-node@"));
        const cache = setup?.with?.cache;
        // This scan covers cache expressions on the first Node setup only.
        // The browser job's separate cache step has its own cases above.
        if (typeof cache !== "string" || !cache.includes("${{")) continue;
        installs.push(`${file}:${id}`);
        const contexts = { vars, runner: { environment }, matrix: { lane: "linux-checks" } };
        expect(workflowString(cache, contexts), `${file}:${id}`).toBe(expected);
      }
    }
    expect(installs).toEqual(
      expect.arrayContaining([
        "ci.yml:code-checks",
        "ci.yml:reached-tests",
        "ci.yml:build",
        "ci.yml:journeys-list",
        "ci.yml:unit-tests",
        "ci.yml:integration-tests",
        "ci.yml:probe-tests",
        "replay.yml:replay-gate",
        "verify.yml:lane",
        "verify.yml:linux-tests",
        "linux-packages.yml:build",
        "linux-packages.yml:check",
        "source-journeys.yml:source-desktop",
        "journeys.yml:choose-journeys",
      ]),
    );
  });

  /**
   * FI3-1204 / INF-2224: main runs full sweeps on several machines at once, and
   * split it must still run every test: each vitest project in exactly one
   * job, or in shards of one count that together cover it. The captain
   * explicitly includes every probe, not just affected files.
   */
  const vitestProjects = () => {
    const projects = (vitestConfig.test?.projects ?? []).map((project) => {
      const name =
        typeof project === "object" && "test" in project ? project.test?.name : undefined;
      if (typeof name !== "string") throw new Error("every vitest project is named");
      return name;
    });
    expect(projects).toEqual(
      expect.arrayContaining(["pure", "unit", "unit-isolated", "integration", "probe"]),
    );
    return projects;
  };
  const vitestShards = (jobs: { name: string; runs: string[] }[], projects: string[]) => {
    const shardsOf = new Map<string, string[]>();
    for (const { name, runs } of jobs) {
      for (const run of runs) {
        // verify.yml's test groups keep their log for main's confirm.
        const kept = run.replace(/ 2>&1 \| tee "\$RUNNER_TEMP\/linux-tests\.log"$/, "");
        const [tool, script, ...args] = kept.split(/\s+/);
        if (tool !== "pnpm" || script !== "test") continue;
        const selected: string[] = [];
        let shard = "whole";
        for (let index = 0; index < args.length; index++) {
          const arg = args[index] ?? "";
          if (arg === "--project") selected.push(args[++index] ?? "");
          else if (arg.startsWith("--shard=")) shard = arg.slice("--shard=".length);
          else throw new Error(`${name} passes vitest an argument this check cannot read: ${arg}`);
        }
        for (const project of selected.length > 0 ? selected : projects) {
          shardsOf.set(project, [...(shardsOf.get(project) ?? []), shard]);
        }
      }
    }
    return shardsOf;
  };
  const coversOnce = (shards: string[]) => {
    const whole = shards.length === 1 && shards[0] === "whole";
    const cover = shards.map((_, index) => `${index + 1}/${shards.length}`);
    return whole || shards.toSorted().join() === cover.toSorted().join();
  };

  it("runs every vitest project once across ci.yml's sweep jobs, a sharded one in shards that cover it", () => {
    const projects = vitestProjects();
    const shardsOf = vitestShards(ciJobs("workflow_dispatch"), projects);
    expect([...shardsOf.keys()].toSorted()).toEqual(projects.toSorted());
    expect(shardsOf.get("probe")).toEqual(["whole"]);
    for (const [project, shards] of shardsOf) expect(coversOnce(shards), project).toBe(true);
  });

  /**
   * INF-2646 (the captain approved INF-2641's split of main's Linux tests
   * across GitHub's hosted machines): verify.yml's Linux test groups run every
   * vitest project, each in one group or in shards of one count that
   * together cover it, every probe included, so the split loses no file.
   * Each group is a machine of its own, and one red group skips no other.
   */
  it("runs every vitest project once across verify.yml's Linux test groups, a sharded one in shards that cover it", () => {
    const projects = vitestProjects();
    for (const inputs of [{}, { part: "checks", hosted: true, all_journeys: false }]) {
      const groups = verifyLinuxTests(inputs);
      expect(groups.map(({ name }) => name)).toEqual([
        "Manual request · Unit tests (Linux; group 1/3)",
        "Manual request · Unit tests (Linux; group 2/3)",
        "Manual request · Unit tests (Linux; group 3/3)",
        "Manual request · Integration tests (Linux; group 1/3)",
        "Manual request · Integration tests (Linux; group 2/3)",
        "Manual request · Integration tests (Linux; group 3/3)",
        "Manual request · Environment checks (Linux; group 1/2)",
        "Manual request · Environment checks (Linux; group 2/2)",
        "Manual request · Browser tests (Linux)",
      ]);
      const shardsOf = vitestShards(groups, projects);
      expect([...shardsOf.keys()].toSorted()).toEqual(projects.toSorted());
      for (const [project, shards] of shardsOf) expect(coversOnce(shards), project).toBe(true);
      // Every probe, in two groups that cover them, never a changed-path selection.
      expect(shardsOf.get("probe")?.toSorted()).toEqual(["1/2", "2/2"]);
      for (const { name, steps } of groups) {
        const tools = steps.findIndex(({ uses }) => uses?.endsWith("/linux-test-tools"));
        if (name.includes("Integration tests")) {
          expect(tools, name).toBeGreaterThanOrEqual(0);
          expect(tools, name).toBeLessThan(
            steps.findIndex(({ run }) => run?.startsWith("pnpm test ")),
          );
        } else {
          expect(tools, name).toBe(-1);
        }
      }
      const browser = groups.find(({ name }) => name.includes("Browser tests"))?.steps ?? [];
      const chromium = browser.findIndex(({ uses }) =>
        uses?.endsWith("/.github/actions/browser-chromium"),
      );
      expect(chromium).toBeGreaterThanOrEqual(0);
      expect(browser.findIndex(({ run }) => run?.startsWith("pnpm test "))).toBeGreaterThan(
        chromium,
      );
    }
    // The journeys part, and an installer check, run none of them.
    expect(verifyLinuxTests({ part: "journeys" })).toEqual([]);
    expect(verifyLinuxTests({ installer_only: true })).toEqual([]);
    expect(verifyLinuxTests({ installer_reuse: "reviewed declaration" })).toEqual([]);
    const job = (loadYamlFile(".github/workflows/verify.yml") as { jobs: Record<string, CiJob> })
      .jobs["linux-tests"];
    expect(job?.strategy?.["fail-fast"]).toBe(false);
    // Each group's test step keeps the full check's 60-minute limit.
    const test = job?.steps.find((step) => step.run?.startsWith("pnpm test "));
    expect(test?.["timeout-minutes"]).toBe(60);
  });
});

// INF-4960 kept outside pull requests off the project's runners by skipping
// them; the captain's choice on INF-5002, "Contributors run on GitHub; you
// approve each", runs them on GitHub's own machines instead (docs/public-ci.md,
// "Outside contributors"). The workflow contract is checked here; the owner's
// approval of each outside run is the host's gate.
describe("public CI admission", () => {
  const repository = "infinitary-labs/infinitary-apps";
  const contributor = "contributor/infinitary-apps";
  const paths = [
    ".github/workflows/ci.yml",
    ".github/workflows/docs-site.yml",
    ".github/workflows/batch-pull-request.yml",
    ".github/workflows/contributors.yml",
  ];
  type Job = {
    if?: string;
    needs?: string;
    "runs-on"?: string;
    strategy?: { matrix?: Record<string, unknown> | string };
    uses?: string;
    with?: Record<string, unknown>;
  };
  const jobsOf = (path: string) => loadYamlFile(path).jobs as Record<string, Job>;
  const pullRequest = (headRepo: string, branch: string) => ({
    event_name: "pull_request",
    repository,
    head_ref: branch,
    base_ref: "main",
    sha: "a".repeat(40),
    ref: "refs/pull/1/merge",
    run_attempt: "1",
    event: {
      repository: { default_branch: "main" },
      pull_request: { head: { repo: { full_name: headRepo } } },
    },
  });
  /** The jobs a pull request starts on its own, before any job's outputs. */
  function admitted(headRepo: string, branch: string) {
    const github = pullRequest(headRepo, branch);
    return paths.map((path) => {
      const jobs = jobsOf(path);
      return Object.keys(jobs).filter((name) => {
        const job = jobs[name];
        if (job?.needs) return false;
        return !job?.if || workflowValue(job.if, { github, inputs: { sweep: false } });
      });
    });
  }
  // Every routing variable naming one of the project's own machines.
  const ownMachines = {
    LINUX_RUNNER: "shell-pc-linux",
    LINUX_QUEUES: JSON.stringify(
      Object.fromEntries(
        ["light", "light_gate", "ci", "gate", "checks", "typecheck"].map((kind) => [
          kind,
          `q-${kind}`,
        ]),
      ),
    ),
    MAC_RUNNER: "mini-mac-any",
    MAC_QUEUES: '{"journeys":"q-journeys","split":"q-split","light":"q-light","native":"q-native"}',
    WINDOWS_RUNNER: "shell-pc-windows",
    WINDOWS_CLEAN_RUNNER: "shell-pc-win11",
  };
  const hostedLabel = /^(ubuntu-2\d\.04|macos-\d+|windows-20\d\d)$/;

  it("starts an outside pull request's checks, never the batch, even on a batch-like branch", () => {
    for (const branch of ["inf/ordinary", "infinitary-batch/reviewed"])
      expect(admitted(contributor, branch), branch).toEqual([
        STARTED,
        ["build-and-check"],
        [],
        ["paths"],
      ]);
  });

  it("runs every job an outside pull request reaches on GitHub's own machines", () => {
    const github = pullRequest(contributor, "inf/ordinary");
    const reached: string[] = [];
    const runner = (
      where: string,
      job: Job | undefined,
      inputs: Record<string, unknown>,
      matrix: Record<string, unknown> = {},
    ) => {
      const value = job?.["runs-on"] ?? "";
      const label = !value.includes("${{")
        ? value
        : workflowValue(value, { github, inputs, vars: ownMachines, matrix });
      reached.push(`${where} ${label}`);
      expect(label, where).toMatch(hostedLabel);
    };
    /** Each matrix a job's lanes take, from its declared values or its expression. */
    const lanes = (job: Job, inputs: Record<string, unknown>): Record<string, unknown>[] => {
      const matrix = job.strategy?.matrix;
      if (!matrix || typeof matrix === "string") return [{}];
      const rows: Record<string, unknown>[] = [];
      for (const [key, declared] of Object.entries(matrix)) {
        const value =
          typeof declared === "string" && declared.includes("${{")
            ? workflowValue(declared, { github, inputs, vars: ownMachines })
            : declared;
        if (!Array.isArray(value)) continue;
        if (key === "include") rows.push(...value);
        else rows.push(...value.map((one) => ({ [key]: one })));
      }
      return rows.length ? rows : [{}];
    };
    /** Every job a call reaches, with the inputs GitHub gives it: the caller's, over the defaults. */
    const follow = (file: string, passed: Record<string, unknown>) => {
      const workflow = loadYamlFile(file) as {
        on: { workflow_call?: { inputs?: Record<string, { default?: unknown }> } };
        jobs: Record<string, Job>;
      };
      const defaults = Object.fromEntries(
        Object.entries(workflow.on.workflow_call?.inputs ?? {}).map(([name, input]) => [
          name,
          input.default ?? null,
        ]),
      );
      const inputs = { ...defaults, ...passed };
      for (const [jobId, job] of Object.entries(workflow.jobs)) {
        const where = `${file}:${jobId}`;
        // A job the call skips by its own condition takes no machine; one
        // that waits on an earlier job's outputs is counted as reached.
        if (job.if && !job.if.includes("needs.") && !workflowValue(job.if, { github, inputs }))
          continue;
        if (job.uses) {
          const given = Object.fromEntries(
            Object.entries(job.with ?? {}).map(([name, value]) => [
              name,
              // A whole expression is read; text around one, such as an
              // artifact name, decides no machine and passes on as written.
              typeof value === "string" && /^\$\{\{[^}]*\}\}$/.test(value.trim())
                ? workflowValue(value, { github, inputs, matrix: {}, strategy: {} })
                : value,
            ]),
          );
          follow(String(job.uses).replace("./", ""), given);
          continue;
        }
        for (const matrix of lanes(job, inputs))
          runner([where, ...Object.values(matrix).map(String)].join(" "), job, inputs, matrix);
      }
    };
    const [ci = {}, docs = {}, , contributors = {}] = paths.map(jobsOf);
    for (const id of BRANCH_CHECK) runner(`ci.yml:${id}`, ci[id], { sweep: false });
    runner("docs-site.yml:build-and-check", docs["build-and-check"], {});
    runner("contributors.yml:paths", contributors.paths, {});
    const calls = Object.entries(contributors).filter(([, job]) => job.uses);
    expect(calls.map(([id, job]) => `${id} ${job.uses}`)).toEqual([
      "sweep ./.github/workflows/verify.yml",
      "journeys ./.github/workflows/journeys.yml",
      "startup ./.github/workflows/linux-startup.yml",
      "windows ./.github/workflows/windows.yml",
      "android ./.github/workflows/android.yml",
    ]);
    for (const [, call] of calls) follow(String(call.uses).replace("./", ""), { ...call.with });
    // The batch's Mac lanes reached GitHub's Mac, its Linux test groups and
    // journeys hosted Ubuntu, and the Windows build GitHub's Windows; the
    // PC's fresh Windows 11 check and the signed installer checks took none.
    // On GitHub's Macs the native work is two jobs and the parallel journeys several.
    for (const lane of [
      "mac",
      "mac-unit",
      "parallel-1",
      "parallel-2",
      "parallel-3",
      "parallel-4",
      "desktop-1",
      "desktop-2",
    ])
      expect(reached).toContain(`.github/workflows/verify.yml:lane ${lane} macos-15`);
    // The last desktop group, the journeys GitHub's Mac runs too close to a
    // fixed line, is left to the batch, which runs it on the project's Mac.
    expect(reached).toContain(".github/workflows/verify.yml:lane desktop-9 macos-15");
    expect(reached.filter((line) => line.includes(`:lane ${PROJECT_MAC_GROUP} `))).toEqual([]);
    expect(reached).toContain(".github/workflows/verify.yml:lane linux-checks ubuntu-24.04");
    expect(
      reached.some((line) => /verify\.yml:linux-tests Unit tests .* ubuntu-24\.04$/.test(line)),
    ).toBe(true);
    expect(reached).toContain(
      ".github/workflows/source-journeys.yml:source-desktop desktop 10 10 ubuntu-24.04",
    );
    // The edited journeys' rounds reached hosted Ubuntu and GitHub's Mac, and
    // the request-replacing job, which only a request needs, took none.
    expect(reached).toContain(".github/workflows/journeys.yml:choose-journeys ubuntu-24.04");
    expect(reached).toContain(".github/workflows/journeys.yml:affected-journeys macos-15");
    expect(reached.some((line) => line.includes("replace-older-request"))).toBe(false);
    expect(reached).toContain(".github/workflows/linux-startup.yml:runtime-facts ubuntu-24.04");
    expect(reached).toContain(".github/workflows/windows.yml:build windows-2025");
    expect(reached.some((line) => line.startsWith(".github/workflows/windows.yml:check"))).toBe(
      false,
    );
    // The Android build, its chooser and its emulator journeys reached hosted Ubuntu.
    expect(reached).toContain(".github/workflows/android.yml:checks ubuntu-24.04");
    expect(reached).toContain(".github/workflows/android.yml:request ubuntu-24.04");
    expect(
      reached.some((line) =>
        /^\.github\/workflows\/android\.yml:journeys .*ubuntu-24\.04$/.test(line),
      ),
    ).toBe(true);
    expect(reached.some((line) => line.includes("mac-installer.yml"))).toBe(false);
  });

  // Outside checks keep the batch selection, not its routing or how it
  // confirms (the batch in confirm jobs, an outside run in the failed job,
  // tests/contributors-confirm.test.ts): the branch check and full sweep
  // already cover the critical path.
  it("runs the swept batch's selection on an outside pull request", () => {
    const batch = jobsOf(".github/workflows/batch-checks.yml");
    const contributors = jobsOf(".github/workflows/contributors.yml");
    const called = (jobs: Record<string, Job>) =>
      new Set(Object.values(jobs).flatMap((job) => (job.uses ? [job.uses] : [])));
    for (const uses of called(batch))
      if (uses !== "./.github/workflows/source-journeys.yml")
        expect(called(contributors).has(uses), uses).toBe(true);
    const routing =
      "trigger ref mac_runner native_runner project_mac_runner fleet_tests confirm confirm_in_group confirm_lanes_in_group".split(
        " ",
      );
    const selection = (job: Job | undefined) =>
      Object.entries(job?.with ?? {})
        .filter(([name]) => !routing.includes(name))
        .sort();
    const skip = "skip_project_mac_group";
    expect(selection(contributors.sweep).filter(([name]) => name !== skip)).toEqual(
      selection(batch.sweep),
    );
    expect(contributors.sweep?.with?.mac_runner).toBe("macos-15");
    expect(contributors.sweep?.with?.project_mac_runner).toBe("macos-15");
    // The one lane the batch runs and the outside run does not: the group
    // GitHub's Mac runs too close to a fixed line, which the batch runs on
    // the project's Mac after the merge click.
    const verify = loadYamlFile(".github/workflows/verify.yml") as {
      on: { workflow_call: { inputs: Record<string, { default?: unknown }> } };
      jobs: { lane: { strategy: { matrix: { lane: string } } } };
    };
    const defaults = Object.fromEntries(
      Object.entries(verify.on.workflow_call.inputs).map(([name, input]) => [
        name,
        input.default ?? null,
      ]),
    );
    const lanesOf = (job: Job | undefined) =>
      workflowValue(verify.jobs.lane.strategy.matrix.lane, {
        inputs: { ...defaults, ...job?.with },
        vars: ownMachines,
      }) as string[];
    const batchLanes = lanesOf(batch.sweep);
    expect(batch.sweep?.with).not.toHaveProperty(skip);
    expect(batchLanes).toContain(PROJECT_MAC_GROUP);
    expect(batchLanes).toContain("desktop-9");
    expect(lanesOf(contributors.sweep)).toEqual(
      batchLanes.filter((lane) => lane !== PROJECT_MAC_GROUP),
    );
  });

  it("keeps the ordinary and swept internal PR routes, and starts no contributor job", () => {
    expect(admitted(repository, "inf/ordinary")).toEqual([STARTED, ["build-and-check"], [], []]);
    expect(admitted(repository, "infinitary-batch/reviewed")).toEqual([
      [],
      ["build-and-check"],
      ["checks"],
      [],
    ]);
  });
});

/**
 * INF-7820's weekly audit, the captain's pick "Run the release notes check
 * with main's current rules, not the branch's older copy": four changes passed
 * their own check and failed the batch on a docs page rule main gained after
 * they left it. The real step script runs in a scratch clone whose
 * scripts/release-notes.ts is a stand-in that prints which rules read which
 * notes and refuses what its rules refuse.
 */
describe("the release notes step (ci.yml)", () => {
  /** A stand-in for scripts/release-notes.ts: `rules` names it, `refuses` its rule. */
  const standIn = (rules: string, refuses: string) => `
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "release-notes", "changes");
const notes = readdirSync(dir).toSorted();
const refused = notes.filter((note) => (${refuses})(readFileSync(join(dir, note), "utf8")));
console.log("${rules} read " + notes.join(",") + " from " + process.argv.slice(2).join(" "));
if (refused.length > 0) {
  console.error("refused " + refused.join(","));
  process.exit(1);
}
`;
  const OLD_RULES = standIn("old rules", "() => false");
  const MAIN_RULES = standIn("main's rules", '(text) => !text.includes("pages")');

  function scratch() {
    const dir = scratchDir("infinitary-release-notes-step-");
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@localhost",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@localhost",
    };
    const work = join(dir, "work");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
    const commit = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        execFileSync("mkdir", ["-p", join(work, file, "..")]);
        writeFileSync(join(work, file), text);
      }
      git("add", "-A");
      git("commit", "-q", "-m", `change ${Object.keys(files).join(" ")}`);
    };
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "origin.git")], { env });
    execFileSync("git", ["clone", "-q", join(dir, "origin.git"), work], { env });
    git("checkout", "-q", "-b", "main");
    commit({
      "package.json": '{ "type": "module" }\n',
      "scripts/release-notes.ts": OLD_RULES,
      "release-notes/changes/first.json": "pages\n",
      "shared.txt": "first\n",
    });
    /** Pushes and fetches as the full checkout does, then runs the step at HEAD. */
    const step = () => {
      git("push", "-q", "--force", "--all", "origin");
      git("fetch", "-q", "--prune", "origin");
      const run = spawnSync(
        "bash",
        [join(root, "scripts/release-notes-change.sh"), "origin/main"],
        {
          cwd: work,
          env,
          encoding: "utf8",
        },
      );
      return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
    };
    return { git, commit, step };
  }

  it("refuses a branch's note that main's newer rules refuse, reading main's notes beside the branch's", () => {
    const { git, commit, step } = scratch();
    git("checkout", "-q", "-b", "inf/left-early");
    commit({ "release-notes/changes/branch.json": "no docs page named\n" });
    git("checkout", "-q", "main");
    commit({
      "scripts/release-notes.ts": MAIN_RULES,
      "release-notes/changes/later.json": "pages\n",
    });
    git("checkout", "-q", "inf/left-early");
    const main = git("rev-parse", "main");
    expect(step()).toEqual({
      status: 1,
      stdout: "main's rules read branch.json,first.json,later.json from change --base origin/main",
      stderr: "refused branch.json",
    });
    // The merge was checked out beside the working copy and removed after.
    expect(git("status", "--porcelain")).toBe("");
    expect(git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
    commit({ "release-notes/changes/branch.json": "pages\n" });
    expect(step()).toMatchObject({
      status: 0,
      stdout: "main's rules read branch.json,first.json,later.json from change --base origin/main",
    });
    expect(git("rev-parse", "origin/main")).toBe(main);
  });

  it("reads a branch that does not merge onto main with its own rules, and says why", () => {
    const { git, commit, step } = scratch();
    git("checkout", "-q", "-b", "inf/conflicting");
    commit({
      "shared.txt": "branch\n",
      "release-notes/changes/branch.json": "no docs page named\n",
    });
    git("checkout", "-q", "main");
    commit({ "scripts/release-notes.ts": MAIN_RULES, "shared.txt": "main\n" });
    git("checkout", "-q", "inf/conflicting");
    const run = step();
    expect(run).toMatchObject({
      status: 0,
      stdout: expect.stringContaining(
        "old rules read branch.json,first.json from change --base origin/main",
      ),
    });
    expect(run.stdout).toContain(
      "::notice title=Release notes::This branch does not merge onto origin/main",
    );
  });
});

/**
 * INF-10199's velocity review, the captain's pick "check language words and
 * pages against main's current version": Vietnamese reached main while
 * changes that left main before it were in flight; each passed its own check
 * and held the batch three times on its missing words and pages. The real
 * step script runs in a scratch clone whose three language checks are
 * stand-ins: the catalog check refuses a word some language in
 * `languages.txt` lacks, and every check prints what it read.
 */
describe("the languages step (ci.yml)", () => {
  const CATALOG_CHECK = `
import { existsSync, readFileSync } from "node:fs";
const languages = readFileSync("languages.txt", "utf8").trim().split("\\n");
const words = readFileSync("words/en.txt", "utf8").trim().split("\\n");
if (process.argv[2] === "--compiled") {
  console.log("compiled " + languages.join(","));
  process.exit(0);
}
const missing = languages.flatMap((tag) => {
  const have = existsSync("words/" + tag + ".txt") ? readFileSync("words/" + tag + ".txt", "utf8") : "";
  return words.filter((word) => !have.includes(word)).map((word) => tag + " lacks " + word);
});
console.log("catalog read " + languages.join(","));
if (missing.length > 0) {
  console.error(missing.join("\\n"));
  process.exit(1);
}
`;
  const KEYBOARD_CHECK = `
import { existsSync } from "node:fs";
console.log("keyboard read " + (existsSync("node_modules/borrowed") ? "the working copy's packages" : "no packages"));
`;
  const PAGES_CHECK = `console.log("pages read " + process.argv.slice(2).join(" "));\n`;

  function scratch() {
    const dir = scratchDir("infinitary-languages-step-");
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@localhost",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@localhost",
    };
    const work = join(dir, "work");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
    const commit = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(work, file, ".."), { recursive: true });
        writeFileSync(join(work, file), text);
      }
      git("add", "-A");
      git("commit", "-q", "-m", `change ${Object.keys(files).join(" ")}`);
    };
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "origin.git")], { env });
    execFileSync("git", ["clone", "-q", join(dir, "origin.git"), work], { env });
    git("checkout", "-q", "-b", "main");
    commit({
      ".gitignore": "node_modules\n",
      "package.json": '{ "type": "module" }\n',
      "scripts/generate-messages.ts": CATALOG_CHECK,
      "scripts/docs-site-keyboard.ts": KEYBOARD_CHECK,
      "scripts/docs-site-languages.ts": PAGES_CHECK,
      "languages.txt": "es\n",
      "words/en.txt": "Accounts\n",
      "words/es.txt": "Accounts (es)\n",
      "shared.txt": "first\n",
    });
    // The install the step runs after, which the merged checkout borrows.
    mkdirSync(join(work, "node_modules"));
    writeFileSync(join(work, "node_modules", "borrowed"), "");
    /** Pushes and fetches as the full checkout does, then runs the step at HEAD. */
    const step = () => {
      git("push", "-q", "--force", "--all", "origin");
      git("fetch", "-q", "--prune", "origin");
      const run = spawnSync("bash", [join(root, "scripts/languages-on-main.sh"), "origin/main"], {
        cwd: work,
        env,
        encoding: "utf8",
      });
      return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
    };
    return { git, commit, step };
  }

  it("refuses a branch's word that a language main gained after the branch left it lacks", () => {
    const { git, commit, step } = scratch();
    git("checkout", "-q", "-b", "inf/left-early");
    commit({
      "words/en.txt": "Accounts\nProjects\n",
      "words/es.txt": "Accounts (es)\nProjects (es)\n",
    });
    git("checkout", "-q", "main");
    commit({ "languages.txt": "es\nvi\n", "words/vi.txt": "Accounts (vi)\n" });
    git("checkout", "-q", "inf/left-early");
    const failed = step();
    expect(failed).toMatchObject({ status: 1, stderr: "vi lacks Projects" });
    expect(failed.stdout.split("\n")).toEqual([
      "Reading the branch merged onto origin/main: a failure below is a word or page main's languages need.",
      "compiled es,vi",
      "catalog read es,vi",
      // Every check runs past a failed one, so one run names everything to add.
      "keyboard read the working copy's packages",
      "pages read --check",
    ]);
    // The merge was checked out beside the working copy and removed after.
    expect(git("status", "--porcelain")).toBe("");
    expect(git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
    commit({ "words/vi.txt": "Projects (vi)\n" });
    expect(step()).toMatchObject({ status: 0, stderr: "" });
  });

  it("runs nothing more on a version that already holds main", () => {
    const { git, commit, step } = scratch();
    git("checkout", "-q", "-b", "inf/up-to-date");
    commit({ "words/en.txt": "Accounts\nProjects\n" });
    expect(step()).toEqual({
      status: 0,
      stdout: "This version holds origin/main, so pnpm check read its languages.",
      stderr: "",
    });
  });

  it("leaves a branch that does not merge onto main to its own check, and says why", () => {
    const { git, commit, step } = scratch();
    git("checkout", "-q", "-b", "inf/conflicting");
    commit({ "shared.txt": "branch\n", "words/en.txt": "Accounts\nProjects\n" });
    git("checkout", "-q", "main");
    commit({ "shared.txt": "main\n", "languages.txt": "es\nvi\n" });
    git("checkout", "-q", "inf/conflicting");
    const run = step();
    expect(run).toMatchObject({ status: 0, stderr: "" });
    expect(run.stdout).toBe(
      "::notice title=Languages on main::This branch does not merge onto origin/main without conflicts, so it is read as it stands; bring it up to date to read it with main's.",
    );
  });
});

// INF-10224's weekly audit, the captain's pick "Hold a change until the
// journeys its chooser names pass": the branch check's last job posts the
// status failed once its other jobs pass, and journeys.yml posts it success
// (docs/testing.md, "What a task branch requests"; INF-10364's review, the
// captain's pick "Turn it red from a last job once checks pass").
describe("the journeys the change requests (ci.yml, journeys.yml)", () => {
  const STEP = "Journeys the change requests";
  type Job = {
    if?: string;
    needs?: string[];
    permissions?: Record<string, string>;
    steps?: Step[];
  };
  const journeys = loadYamlFile(".github/workflows/journeys.yml") as {
    jobs: Record<string, Job>;
  };

  it("posts the status from journeys-list on a pushed branch or a branch check request only", () => {
    const listJob = loadCi().jobs["journeys-list"];
    const step = listJob?.steps.find((candidate) => candidate.name === STEP);
    expect(step?.run).toBe('node scripts/journey-status.ts branch --base "$CHANGE_BASE"');
    const runs = (event_name: string, branch_check: boolean, batch: string) =>
      workflowValue(listJob?.if ?? "", {
        github: { event_name },
        inputs: { branch_check },
      }) === true &&
      workflowValue(step?.if ?? "", {
        github: { event_name },
        inputs: { branch_check },
        steps: { base: { outputs: { batch } } },
      }) === true;
    expect(runs("push", false, "")).toBe(true);
    expect(runs("workflow_dispatch", true, "")).toBe(true);
    // A held batch's fix requests no journey, so a branch on a batch's version posts nothing.
    expect(runs("push", false, "c".repeat(40))).toBe(false);
    // A pull request and a plain request are no task branch's push.
    expect(runs("pull_request", false, "")).toBe(false);
    expect(runs("workflow_dispatch", false, "")).toBe(false);
  });

  it("requests the listed journeys once journeys-list reads the list, and cancels them when code-checks fails", () => {
    type CallJob = Job & {
      uses?: string;
      with?: Record<string, string>;
      concurrency?: string | { group: string; "cancel-in-progress"?: boolean };
    };
    const ci = loadYamlFile(".github/workflows/ci.yml") as {
      jobs: Record<string, CallJob>;
    };
    const call = ci.jobs.journeys;
    expect(call?.uses).toBe("./.github/workflows/journeys.yml");
    // Only journeys-list, which reads the list, comes first: code-checks and the other jobs run beside it.
    expect(call?.needs).toBe("journeys-list");
    const runs = (journeys: string, result = "success") =>
      workflowValue(
        call?.if ?? "",
        { needs: { "journeys-list": { result, outputs: { journeys } } } },
        { success: false, failure: false, always: true, cancelled: false },
      );
    expect(runs("3")).toBe(true);
    // An empty list, or a proof that already holds, requests nothing.
    expect(runs("")).toBe(false);
    expect(runs("3", "failure")).toBe(false);
    expect(call?.with?.files).toBe("${{ needs.journeys-list.outputs.journeys-files }}");
    expect(call?.with?.platforms).toBe("${{ needs.journeys-list.outputs.journeys-platforms }}");
    expect(call?.with?.mac_once).toBe(
      "${{ needs.journeys-list.outputs.journeys-mac-once == 'true' }}",
    );
    // INF-12050: cancel-journeys enters journeys' concurrency group with cancel-in-progress when code-checks fails.
    const cancel = ci.jobs["cancel-journeys"];
    expect(cancel?.needs).toEqual(["code-checks", "journeys-list"]);
    expect(call?.concurrency).toBe("ci-${{ github.run_id }}-${{ github.run_attempt }}-journeys");
    expect(cancel?.concurrency).toEqual({
      group: call?.concurrency,
      "cancel-in-progress": true,
    });
    const cancels = (codeChecks: string, journeys: string, cancelled = false) =>
      workflowValue(
        cancel?.if ?? "",
        {
          needs: {
            "code-checks": { result: codeChecks },
            "journeys-list": { outputs: { journeys } },
          },
        },
        { success: false, failure: false, always: true, cancelled },
      );
    expect(cancels("failure", "3")).toBe(true);
    expect(cancels("success", "3")).toBe(false);
    expect(cancels("failure", "")).toBe(false);
    expect(cancels("failure", "3", true)).toBe(false);
    // The covering run's status is read on the push the call runs under.
    const covers = journeys.jobs["choose-journeys"]?.steps?.find((step) => step.id === "covers");
    // INF-11579: the chooser reads the list from the base journeys-list
    // listed it from, a practice version here, as on a branch built on one.
    const practice = "548b360b43fb7e9e633f70622fd63251e6e9aa3c";
    const listBase = workflowValue(
      (
        loadYamlFile(".github/workflows/ci.yml") as {
          jobs: Record<string, { outputs?: Record<string, string> }>;
        }
      ).jobs["journeys-list"]?.outputs?.["journeys-base"] ?? "",
      { steps: { journeys: { outputs: { base: practice } } } },
    );
    const passed = workflowValue(String(call?.with?.change_base ?? ""), {
      needs: { "journeys-list": { outputs: { "journeys-base": listBase } } },
    });
    expect(workflowValue(covers?.env?.BASE ?? "", { inputs: { change_base: passed } })).toBe(
      practice,
    );
    // A request by hand names no base, so its chooser reads the list from main.
    expect(workflowValue(covers?.env?.BASE ?? "", { inputs: {} })).toBe("origin/main");
    const reads = (event_name: string, ref: string) =>
      workflowValue(covers?.if ?? "", { github: { event_name, ref } });
    expect(reads("push", "refs/heads/inf/x")).toBe(true);
    expect(reads("workflow_dispatch", "refs/heads/inf/x")).toBe(true);
    expect(reads("push", "refs/heads/main")).toBe(false);
    expect(reads("pull_request", "refs/pull/1/merge")).toBe(false);
  });

  it("lets only the jobs that post the status write statuses", () => {
    const ci = loadYamlFile(".github/workflows/ci.yml") as {
      permissions: Record<string, string>;
      jobs: Record<string, Job>;
    };
    expect(ci.permissions.statuses).toBeUndefined();
    const writers = (jobs: Record<string, Job>) =>
      Object.entries(jobs).flatMap(([id, job]) =>
        job.permissions?.statuses === "write" ? [id] : [],
      );
    expect(writers(ci.jobs)).toEqual(["journeys-list", "journeys", "hold-for-journeys"]);
    expect(ci.jobs["code-checks"]?.permissions).toBeUndefined();
    expect(ci.jobs["hold-for-journeys"]?.permissions).toEqual({ statuses: "write" });
    expect(ci.jobs["journeys-list"]?.permissions).toEqual({
      contents: "read",
      actions: "read",
      statuses: "write",
    });
    expect(writers(journeys.jobs)).toEqual(["mark-the-change-proved"]);
    expect(journeys.jobs["mark-the-change-proved"]?.permissions).toEqual({ statuses: "write" });
  });

  it("holds the change only after every other branch check job passed", () => {
    const ci = loadYamlFile(".github/workflows/ci.yml") as { jobs: Record<string, Job> };
    const hold = ci.jobs["hold-for-journeys"];
    const branchCheck = [
      "code-checks",
      "journeys-list",
      "reached-tests",
      "reached-tests-parts",
      "reached-tests-wide-parts",
      "browser-tests",
      "build",
      "journeys",
    ];
    expect([...(hold?.needs ?? [])].sort()).toEqual([...branchCheck].sort());
    expect(hold?.steps?.[0]?.with?.script).toContain(`context: status`);
    expect(hold?.steps?.[0]?.with?.script).toContain(`const status = '${STATUS}'`);
    expect(hold?.steps?.[0]?.with?.script).toContain("state: 'failure'");
    const holds = (journeys: string, results: Record<string, string> = {}) =>
      workflowValue(
        hold?.if ?? "",
        {
          needs: Object.fromEntries(
            branchCheck.map((id) => [
              id,
              {
                result: results[id] ?? (id === "reached-tests-wide-parts" ? "skipped" : "success"),
                outputs: id === "journeys-list" ? { journeys } : {},
              },
            ]),
          ),
        },
        { success: false, failure: false, always: true, cancelled: false },
      );
    expect(holds("3")).toBe(true);
    expect(holds("3", { "reached-tests-wide-parts": "success" })).toBe(true);
    // No journey without a proof: the step posted success or nothing.
    expect(holds("")).toBe(false);
    // A failed or cancelled job already holds the change; its repair is a new version.
    expect(holds("3", { build: "failure" })).toBe(false);
    expect(holds("3", { "reached-tests": "cancelled" })).toBe(false);
    expect(holds("3", { "code-checks": "failure" })).toBe(false);
    expect(holds("3", { "journeys-list": "failure" })).toBe(false);
  });

  it("marks the change proved only after a covering request's journey jobs all passed", () => {
    const mark = journeys.jobs["mark-the-change-proved"];
    expect(mark?.needs).toEqual(["choose-journeys", "linux-overflow", "affected-journeys"]);
    expect(mark?.steps?.[0]?.with?.script).toContain(`context: '${STATUS}'`);
    const marks = (proves: string, linux: string, mac: string, hosted = false) =>
      workflowValue(
        mark?.if ?? "",
        {
          inputs: { hosted },
          needs: {
            "choose-journeys": { result: "success", outputs: { proves } },
            "linux-overflow": { result: linux },
            "affected-journeys": { result: mac },
          },
        },
        { success: false, failure: false, always: true, cancelled: false },
      );
    expect(marks("true", "success", "success")).toBe(true);
    expect(marks("true", "success", "skipped")).toBe(true);
    // A narrower request, a failed journey, a Linux run that never ran, a contributor's call.
    expect(marks("false", "success", "success")).toBe(false);
    expect(marks("true", "failure", "success")).toBe(false);
    expect(marks("true", "success", "failure")).toBe(false);
    expect(marks("true", "skipped", "skipped")).toBe(false);
    expect(marks("true", "success", "success", true)).toBe(false);
    const covers = journeys.jobs["choose-journeys"]?.steps?.find((step) => step.id === "covers");
    expect(covers?.run).toBe(
      'node scripts/journey-status.ts covers --files "$NAMED" --platforms "$PLATFORMS" --base "$BASE"',
    );
  });
});
