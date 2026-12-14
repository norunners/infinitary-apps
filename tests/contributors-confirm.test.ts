import { describe, expect, it } from "vitest";
import { groupConfirmFiles } from "../scripts/group-confirm.mjs";
import { loadYamlFile, workflowString, workflowValue } from "./helpers/releaseWorkflows";

// The captain's pick on INF-11745, "Confirm failed tests on outside pull
// request checks, as our batch does": an outside pull request's checks
// confirm a failed test file three rounds on the same version on GitHub's
// machines, in the job that failed, so a group passes in its own job when
// its confirm passes (docs/testing.md, "An outside contributor's pull
// request"). Before it, one flaky journey sent the pull request back to its
// author and a rerun of every job the contributor stop had cancelled.

type Step = {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  "continue-on-error"?: boolean | string;
};
type Job = { steps?: Step[]; with?: Record<string, unknown> };
const jobs = (file: string) =>
  (loadYamlFile(`.github/workflows/${file}`) as { jobs: Record<string, Job> }).jobs;

const verify = jobs("verify.yml");
const lane = verify.lane?.steps ?? [];
const journeys = jobs("source-journeys.yml")["source-desktop"]?.steps ?? [];
const step = (steps: Step[], key: string) =>
  steps.find((each) => each.id === key || each.name === key);

/** Whether a step runs, given the call's inputs and its earlier steps' outcomes. */
const runs = (each: Step | undefined, inputs: object, outcomes: Record<string, string>) =>
  workflowValue(each?.if ?? "", {
    inputs,
    steps: Object.fromEntries(Object.entries(outcomes).map(([id, outcome]) => [id, { outcome }])),
  });
const keepsGoing = (each: Step | undefined, inputs: object) =>
  workflowString(String(each?.["continue-on-error"]), { inputs });

// The tail of the failed Desktop journeys (Mac; group 10/10) job of outside
// pull request #904's contributors run 48511527262, attempt 5, as GitHub
// handed out its log: Playwright's closing list after its failure details.
const FREEZE = "tests/e2e/main-thread-freeze.spec.ts";
const macLog = [
  "2026-12-10T11:04:34.7708250Z         pnpm exec playwright show-trace test-results/runs/20261210T105314Z-6559/main-thread-freeze-the-mai-bbbde-a-record-the-captain-s-size-desktop/trace.zip",
  "2026-12-10T11:04:34.7710800Z ",
  "2026-12-10T11:04:34.7714690Z ",
  "2026-12-10T11:04:34.7715090Z   1 failed",
  `2026-12-10T11:04:34.7722460Z     [desktop] › ${FREEZE}:118:1 › the main thread never spends 250 ms of its own processor time at once on a record the captain's size `,
  "2026-12-10T11:04:34.7723610Z   17 passed (11.3m)",
].join("\n");
// The same closing list as the job's own copy of its log holds it, with no time before each line.
const jobLog = macLog.replace(/^\S+Z /gm, "");
// The browser group's failure on main check #109, as Vitest printed it.
const BROWSER = "tests/browser/card-overlay-width.test.tsx";
const vitestLog = [
  ` FAIL  |browser| ${BROWSER} > the tradeoff card in a right-to-left window > keeps its trailing air`,
  "AssertionError: expected 15 to be 16 // Object.is equality",
  "",
  " Test Files  1 failed | 225 passed (226)",
  "      Tests  1 failed | 1386 passed (1387)",
].join("\n");

describe("an outside pull request's confirm of a failed group", () => {
  it("is asked for by the outside call alone, beside the Linux test groups' confirm", () => {
    expect(jobs("contributors.yml").sweep?.with).toMatchObject({
      confirm_in_group: true,
      confirm_lanes_in_group: true,
    });
    // Main keeps its Linux-only confirm, and the batch its own confirm jobs.
    expect(jobs("main.yml").verify?.with).not.toHaveProperty("confirm_lanes_in_group");
    expect(jobs("batch-checks.yml").sweep?.with).not.toHaveProperty("confirm_lanes_in_group");
    expect(
      workflowValue(String(verify["linux-e2e"]?.with?.confirm_in_group), {
        inputs: { confirm_lanes_in_group: true },
      }),
    ).toBe(true);
    expect(workflowValue(String(verify["linux-e2e"]?.with?.confirm_in_group), { inputs: {} })).toBe(
      false,
    );
  });

  it("lets a Mac lane's confirm decide the lane, and leaves every other caller's failure standing", () => {
    for (const key of ["unit", "e2e"]) {
      const tests = step(lane, key);
      expect(keepsGoing(tests, { confirm_lanes_in_group: true }), key).toBe("true");
      for (const inputs of [{ confirm_lanes_in_group: false }, {}])
        expect(keepsGoing(tests, inputs), key).toBe("false");
      expect(tests?.run, key).toContain('| tee "$RUNNER_TEMP/lane-tests.log"');
    }
    const reader = step(lane, "confirm-read");
    const confirm = step(lane, "Confirm the failed test files, three rounds");
    const outside = { confirm_lanes_in_group: true };
    expect(workflowString(reader?.env?.LOG ?? "", { runner: { temp: "/tmp/runner" } })).toBe(
      "/tmp/runner/lane-tests.log",
    );
    expect(runs(reader, outside, { unit: "skipped", e2e: "failure" })).toBe(true);
    expect(runs(reader, outside, { unit: "failure", e2e: "skipped" })).toBe(true);
    expect(runs(confirm, outside, { e2e: "failure", "confirm-read": "success" })).toBe(true);
    expect(runs(reader, outside, { unit: "skipped", e2e: "success" })).toBe(false);
    expect(runs(confirm, outside, { e2e: "failure", "confirm-read": "failure" })).toBe(false);
    expect(runs(reader, { confirm_lanes_in_group: false }, { e2e: "failure" })).toBe(false);
    expect(
      workflowString(confirm?.env?.FILES ?? "", {
        steps: { "confirm-read": { outputs: { files: FREEZE } } },
      }),
    ).toBe(FREEZE);
    expect(confirm?.run).toContain('node scripts/batch-confirm.ts --files "$FILES"');
  });

  it("lets a Linux journey group's confirm decide the group, on the virtual screen", () => {
    const run = step(journeys, "journeys");
    const full = { confirm_in_group: true, suite: "full" };
    expect(keepsGoing(run, full)).toBe("true");
    // A request's affected journeys keep their own three rounds, which no confirm stands in for.
    expect(keepsGoing(run, { confirm_in_group: true, suite: "affected" })).toBe("false");
    expect(keepsGoing(run, { suite: "full" })).toBe("false");
    expect(run?.run).toContain('| tee "$RUNNER_TEMP/journeys.log"');
    const reader = step(journeys, "confirm-read");
    const confirm = step(journeys, "Confirm the failed journey files, three rounds");
    expect(runs(reader, full, { journeys: "failure" })).toBe(true);
    expect(runs(confirm, full, { journeys: "failure", "confirm-read": "success" })).toBe(true);
    expect(runs(reader, full, { journeys: "success" })).toBe(false);
    expect(
      runs(reader, { confirm_in_group: true, suite: "affected" }, { journeys: "failure" }),
    ).toBe(false);
    expect(confirm?.run?.split("\n")[0]).toBe(
      'scripts/on-screen.sh node scripts/batch-confirm.ts --files "$FILES"',
    );
  });

  it("reads the failed files from a journey or unit log", () => {
    expect(groupConfirmFiles(macLog)).toEqual({ files: [FREEZE] });
    expect(groupConfirmFiles(vitestLog)).toEqual({ files: [BROWSER] });
    expect(groupConfirmFiles(jobLog)).toEqual({ files: [FREEZE] });
  });

  it("keeps the group failed when no rerun of its failed files answers it", () => {
    // A run its time limit stopped printed no closing summary.
    expect(groupConfirmFiles(jobLog.split("\n").slice(0, 3).join("\n")).error?.title).toBe(
      "The tests did not finish",
    );
    // A run that stopped at its run limit left journeys unrun beside the one it names.
    for (const unrun of [
      "  2 interrupted",
      "  40 did not run",
      "  1 error was not a part of any test, see above for details",
    ])
      expect(groupConfirmFiles(`${jobLog}\n${unrun}`).error?.title, unrun).toBe(
        "Not every test ran",
      );
    // A run that failed with no failed file named, such as a setup error.
    expect(groupConfirmFiles(" Test Files  no tests\n").error?.title).toBe("No failed test file");
    expect(groupConfirmFiles("  1 failed\n").error?.title).toBe("No failed test file");
  });
});
