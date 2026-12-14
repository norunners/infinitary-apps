import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";
import { BRANCH, HEAD, home, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import type { ForgeCheck } from "../forge";

// Intent: outside issue #355 and INF-10303's plan, with the captain's answers "Only the
// project's no-checks record; a change's declaration covers its branch" and "Count it as no
// checks only a minute after the batch's push". The rule, in one sentence: a batch merges on
// a reading where no check ran - none at all, or only skipped ones - only when its project's
// host runs no checks, or the project is recorded as running no pull request checks and at
// least a minute has passed since the app pushed the batch's version or opened its pull
// request, whatever its members declared for their own pushed branches; any other reading
// merges only when every check passed or was skipped.
//
// Bounded checks: every combination below, run on the real Batches over its stand-in host.

const CHANGES: BatchChange[] = [
  {
    taskId: "t-parser",
    branch: "fm/task-parser",
    head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
    title: "fix(parser): read dates with a time zone",
    body: "- Dates with a time zone are read as written.",
    at: 1_000,
  },
  {
    taskId: "t-export",
    branch: "fm/task-export",
    head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    title: "feat(export): add a CSV export",
    body: "- A report exports as CSV.",
    at: 2_000,
  },
];

const skipped = (name: string): ForgeCheck => ({ name, state: "skipped" });

const READINGS: Record<string, { checks: ForgeCheck[]; ran: "none" | "passed" | "other" }> = {
  "no check at all": { checks: [], ran: "none" },
  "only skipped checks": { checks: [skipped("lint"), skipped("deploy")], ran: "none" },
  "one passed beside a skipped one": { checks: [passed("lint"), skipped("deploy")], ran: "passed" },
  "one still running": { checks: [running("lint")], ran: "other" },
  "one failed": { checks: [failed("lint")], ran: "other" },
};

/**
 * Time since the batch's push, as it passes for one open batch: none, short of the minute,
 * the minute, and two hours. The harness's clock moves 1 ms each time the app reads it, so
 * 59 s stays short of the minute after a pass's own reads.
 */
const ELAPSED = [0, 59_000, 60_000, 2 * 60 * 60_000];

describe("when a batch merges with no check run (bounded check)", () => {
  it("merges an empty reading only on a host with no checks, or under the project's record a minute after the push", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    for (const hostWithoutChecks of [false, true])
      for (const record of [false, true])
        for (const [name, reading] of Object.entries(READINGS)) {
          // One batch of two changes, read at each time since its push in turn.
          const home = setup(undefined, { hostWithoutChecks });
          if (record) home.repos.configure(REPO, { requireChecks: false });
          for (const change of CHANGES) await home.approve(change);
          await home.pass();
          home.host.report(reading.checks);
          home.host.ready("clean");
          let since = 0;
          let mergedBefore = false;
          for (const elapsed of ELAPSED) {
            cases++;
            home.advance(elapsed - since);
            since = elapsed;
            await home.pass();
            const merged = home.host.merges.length > 0;
            const expected: boolean =
              mergedBefore ||
              reading.ran === "passed" ||
              (reading.ran === "none" && (hostWithoutChecks || (record && elapsed >= 60_000)));
            if (merged !== expected)
              outcomes.push(
                `${hostWithoutChecks ? "no-checks host" : "host with checks"}, record ${record}, ${name}, ${elapsed} ms: merged ${merged}, expected ${expected}`,
              );
            mergedBefore = merged;
          }
        }
    expect(cases).toBe(80);
    expect(outcomes).toEqual([]);
  }, 30_000);
});

// The same rule over a crewmate's declaration that its pushed branch runs no checks, made
// through the real check_change on the app's own records: the cause of #355 was a batch
// counting its members' declarations, so this check varies one beside the project's record.
describe("when a batch merges with no check run, whatever its members declared (bounded check)", () => {
  it("never counts a member's declaration for its own branch as the batch running no checks", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    for (const declared of [false, true])
      for (const record of [false, true])
        for (const [name, reading] of Object.entries(READINGS)) {
          const at = home();
          // The pushed branch ran no check, as a project whose workflows run on pull requests.
          at.forge.states = [];
          await at.confirmed();
          if (declared)
            expect(
              await at.service.checkTool.checkForCrew(TASK, {
                absentChecks: {
                  headSha: HEAD,
                  evidence:
                    "The project's lint workflow runs on pull requests and on pushes to main only.",
                  localGate: "pnpm lint passed at this version.",
                },
              }),
            ).toContain("Absence evidence stored for this version.");
          if (record) at.repos.configure(REPO, { requireChecks: false });
          at.guard();
          await at.batches.enqueue(REPO, {
            taskId: TASK,
            branch: BRANCH,
            head: HEAD,
            title: "fix(parser): read dates with a time zone",
            body: "- Dates with a time zone are read as written.",
            at: 10_000,
          });
          await at.pass();
          at.forge.report(reading.checks, "clean");
          let since = 0;
          let mergedBefore = false;
          for (const elapsed of ELAPSED) {
            cases++;
            at.advance(elapsed - since);
            since = elapsed;
            await at.pass();
            const merged = at.forge.calls.some((call) => call.startsWith("putIn"));
            const expected: boolean =
              mergedBefore ||
              reading.ran === "passed" ||
              (reading.ran === "none" && record && elapsed >= 60_000);
            if (merged !== expected)
              outcomes.push(
                `declared ${declared}, record ${record}, ${name}, ${elapsed} ms: merged ${merged}, expected ${expected}`,
              );
            mergedBefore = merged;
          }
        }
    expect(cases).toBe(80);
    expect(outcomes).toEqual([]);
  }, 60_000);
});
