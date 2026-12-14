import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { crewmateCardPicturesDir } from "../paths";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const BUILDER_REPORT =
  "Intent: the meter test passes ten runs in a row. What changed: the test awaits the queue flush. Verified: pnpm test on the final commit; PR is green. Risk: low. Not done: nothing.";
const HEAD = "0123456789abcdef0123456789abcdef01234567";

describe("a reviewer's brief for a run that carries observations", () => {
  it("serves the reader a carried observation's home run and its kept file", async () => {
    // INF-11899 part F: a run carries an unchanged scenario's observation by
    // reference; its evidence stays on the earlier run, which the proof read
    // is served beside it.
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const { supervisor, tasks, repos, paths, workspace } = setup(builder);
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId: builderId } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix it"),
        repoId: view.id,
      });
      await tick();
      await reportTurn(builder, builderId, BUILDER_REPORT);
      vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
      const transcript = "pnpm test src/meter.test.ts: 10 of 10 passed\n";
      const file = `${builderId}-meter-run.txt`;
      const pictures = crewmateCardPicturesDir(paths, builderId);
      mkdirSync(pictures, { recursive: true });
      writeFileSync(join(pictures, file), transcript);
      const scenario = {
        id: "meter-run",
        source: "fix it",
        importance: "required" as const,
        action: "Run the meter test",
        expected: "It passes ten runs in a row.",
        adverse: "A failed run is a failure.",
        environment: "The test runner",
        signal: "Ten passes.",
        boundary: "The meter test",
      };
      const observed = {
        scenario: scenario.id,
        result: "pass" as const,
        live: true,
        actual: "Ten of ten passed.",
        evidence: ["meter-run"],
        standIns: [],
        unproven: [],
        attempted: [],
      };
      const run = {
        kind: "run" as const,
        head: HEAD,
        scenarioRevision: 1,
        deviceId: null,
        completion: "complete" as const,
        verdict: "go" as const,
        reason: "Ten of ten passed.",
      };
      seedDelivery(tasks, builderId, {
        liveValidation: {
          scenarioRevision: 1,
          scenarios: [scenario],
          plans: [{ revision: 1, reason: "fix it", scenarios: [scenario], at: 1 }],
          runs: [
            {
              ...run,
              id: "first",
              revision: 1,
              at: 2,
              observations: [observed],
              evidence: [
                {
                  id: "meter-run",
                  description: "The meter test's ten runs",
                  digest: createHash("sha256").update(transcript).digest("hex"),
                  bytes: Buffer.byteLength(transcript),
                  file,
                  text: transcript,
                },
              ],
            },
            {
              ...run,
              id: "second",
              revision: 2,
              at: 3,
              observations: [{ ...observed, carriedFrom: 1 }],
              evidence: [],
            },
          ],
          reviews: [],
          permissions: [],
        },
      });
      await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix it"),
        shape: { review_of: builderId },
      });
      const [opened] = tasks.graph
        .children(builderId)
        .filter((child) => child.shape?.kind === "review");
      expect(opened?.prompt).toContain(
        `Read these kept proof files on this computer: ${JSON.stringify([
          { run: 1, id: "meter-run", file: join(pictures, file) },
        ])}`,
      );
      const assigned = opened?.prompt
        ?.split("\n")
        .find((line) => line.startsWith("Assigned live-validation record: "));
      expect(
        JSON.parse(assigned?.slice("Assigned live-validation record: ".length) ?? "null").runs.map(
          (item: { revision: number }) => item.revision,
        ),
      ).toEqual([1, 2]);
    } finally {
      repo.dispose();
    }
  });
});
