import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { passed, setup } from "../../../tests/helpers/batchesHarness";
import type { ForgeCheck, ForgeCheckState } from "../forge";
import { BATCH_WORKFLOWS_WAIT_MS } from "./workflows";

// Intent: INF-11058's daily velocity review, fix 1 as the captain checked it, "App change:
// merge a batch only after its own checks ran". A batch merged once its three fast
// pull_request_target workflows had passed, 63 seconds before GitHub registered its
// pull_request runs, its batch workflow among them, which then failed. The rule, in one
// sentence: a batch version merges only once every workflow the project's last finished batch
// reading ran has a run of its own at that version and every check there passed, unless
// BATCH_WORKFLOWS_WAIT_MS has passed since that version's push with the workflow still absent,
// as one whose paths leave the batch out never registers.
//
// The project and its host are `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};

/** A job of a GitHub workflow run, as `GitHubChecks.read` names its workflow and event. */
function job(
  name: string,
  state: ForgeCheckState,
  workflow: { id: number; name: string; event: string },
): ForgeCheck {
  return {
    name,
    state,
    run: workflow.id * 1000,
    workflow: workflow.id,
    workflowName: workflow.name,
    event: workflow.event,
  };
}

// The project's workflows, as this repository's batches run them.
const BATCH = { id: 101, name: "CI", event: "pull_request" };
const REVIEW = { id: 202, name: "Careful review", event: "pull_request_target" };

/** The first batch, of PARSER, merged with both workflows' checks passed; the second, of EXPORT, open. */
async function secondBatch(firstRan: ForgeCheck[]) {
  const home = setup();
  home.approve(PARSER);
  await home.pass();
  home.host.report(firstRan);
  home.host.ready("clean");
  await home.pass();
  expect(home.host.merges).toHaveLength(1);
  home.approve(EXPORT);
  await home.pass();
  expect(home.members()).toEqual(["t-export"]);
  home.host.ready("clean");
  return home;
}

const BOTH_PASSED = [
  job("Batch passed", "success", BATCH),
  job("Careful review", "success", REVIEW),
];

describe("a batch version whose own workflow has not registered yet", () => {
  it("waits for the workflow the last batch ran, and merges once its run passed", async () => {
    const home = await secondBatch(BOTH_PASSED);
    expect(home.record().workflows).toEqual([
      { workflow: 101, event: "pull_request", name: "CI" },
      { workflow: 202, event: "pull_request_target", name: "Careful review" },
    ]);

    // Only the fast pull_request_target run is on the version, and it passed.
    home.host.report([job("Careful review", "success", REVIEW)]);
    home.advance(92_000);
    await home.pass();
    expect(home.host.merges).toHaveLength(1);
    expect(home.record().workflows).toHaveLength(2);

    // The batch workflow registers and runs, then passes.
    home.host.report([
      job("Batch passed", "pending", BATCH),
      job("Careful review", "success", REVIEW),
    ]);
    await home.pass();
    expect(home.host.merges).toHaveLength(1);
    home.host.report(BOTH_PASSED);
    await home.pass();
    expect(home.host.merges).toHaveLength(2);
  });

  it("waits the same way at the version the app pushed again over a generated commit", async () => {
    const home = await secondBatch(BOTH_PASSED);
    const combined = home.open().head;
    const pushed = `9e${combined.slice(2)}`;
    home.host.branches.set(home.open().branch, pushed);
    home.host.generated.set(pushed, {
      parent: combined,
      title: "chore(phone): regenerate the phone's generated files in the batch",
    });
    await home.pass();
    const written = home.open().head;
    expect(home.open().generated).toBe(written);

    home.host.report([job("Careful review", "success", REVIEW)]);
    await home.pass();
    expect(home.host.merges).toHaveLength(1);
    home.host.report(BOTH_PASSED);
    await home.pass();
    expect(home.host.merges[1]).toMatchObject({ head: written });
  });

  it("holds on the batch workflow's failure once it registers", async () => {
    const home = await secondBatch(BOTH_PASSED);
    home.host.report([job("Careful review", "success", REVIEW)]);
    await home.pass();
    home.host.report([
      job("Batch passed", "failure", BATCH),
      job("Careful review", "success", REVIEW),
    ]);
    await home.pass();
    expect(home.host.merges).toHaveLength(1);
    expect(home.open().hold).toMatchObject({ reason: "checks", checks: ["Batch passed"] });
  });
});

// Bounded check: every combination below, run on the real Batches over its stand-in host.
describe("when a batch merges with a workflow of the last batch missing (bounded check)", () => {
  const READINGS: Record<string, { checks: ForgeCheck[]; ran: "passed" | "missing" | "other" }> = {
    "only the pull_request_target run, passed": {
      checks: [job("Careful review", "success", REVIEW)],
      ran: "missing",
    },
    "the batch run still running": {
      checks: [job("Batch passed", "pending", BATCH), job("Careful review", "success", REVIEW)],
      ran: "other",
    },
    "the batch run failed": {
      checks: [job("Batch passed", "failure", BATCH), job("Careful review", "success", REVIEW)],
      ran: "other",
    },
    "both runs passed": { checks: BOTH_PASSED, ran: "passed" },
  };
  // The harness's clock moves 1 ms each time the app reads it, so one ms short of the wait
  // stays short after a pass's own reads.
  const ELAPSED = [
    0,
    92_000,
    BATCH_WORKFLOWS_WAIT_MS - 1_000,
    BATCH_WORKFLOWS_WAIT_MS,
    2 * 3_600_000,
  ];

  it("merges a version missing a workflow the last batch ran only once the wait after its push passed", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    // Whether the first batch's checks named their workflows, as a GitHub reading does.
    for (const learned of [false, true])
      for (const [name, reading] of Object.entries(READINGS)) {
        const home = await secondBatch(learned ? BOTH_PASSED : [passed("lint")]);
        home.host.report(reading.checks);
        let since = 0;
        let mergedBefore = false;
        for (const elapsed of ELAPSED) {
          cases++;
          home.advance(elapsed - since);
          since = elapsed;
          await home.pass();
          const merged = home.host.merges.length > 1;
          const expected: boolean =
            mergedBefore ||
            reading.ran === "passed" ||
            (reading.ran === "missing" && (!learned || elapsed >= BATCH_WORKFLOWS_WAIT_MS));
          if (merged !== expected)
            outcomes.push(
              `learned ${learned}, ${name}, ${elapsed} ms: merged ${merged}, expected ${expected}`,
            );
          mergedBefore = merged;
        }
      }
    expect(cases).toBe(40);
    expect(outcomes).toEqual([]);
  }, 30_000);
});
