import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { HEAD, PR, standingApproval, TASK } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { CarefulApproval, CompletionOffer } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  carefulRepairSkipsReview,
  carefulRepairValidation,
  currentCarefulApproval,
  detachedRepairAssessment,
  recordCarefulApproval,
  recordCarefulRepair,
  requireRepairAttestation,
  routineRepairReviewDeferred,
} from "./carefulRepair";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import {
  ASSESSMENT_BOUND_MS,
  candidateHead,
  decideMergeRepair,
  declareMergeRepair,
  standingAuthorization,
} from "./mergeAuthorization";
import { acceptedValidationOf, reviewCoversHead } from "./reviewCarry";
import { Reviews, type ReviewsHost } from "./reviews";
import { StoryValidation } from "./storyValidation";
import type { TypedWake } from "./wakes";

const BRANCH = "fm/task-meter";
const NEXT = "7b6f749c811c430d21066f170643eba803be21ea";
const BASE = "1fa47f8f13a0022c4dc4e0dd65b5c1c09a082032";
const OFFER: CompletionOffer = {
  cardId: "card-done",
  offerId: "offer-1",
  headSha: HEAD,
  prNumber: PR,
  destination: { repoId: "project", origin: "https://github.com/o/meter.git", branch: BRANCH },
  at: 20,
};
const PROOF = noSurfaceProof(HEAD, "docs-review", "The manual wording changes no running surface.");

it("keeps review routing independent of merge authority across the approved repair boundary", () => {
  // INF-10745: only an attributable approval of the same change ends its routine review.
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: TASK,
      title: "Clarify the meter manual",
      status: "idle",
      repoId: "project",
      branch: BRANCH,
      shape: { kind: "fix", rigor_ask: "reviewed" },
    });
    let cases = 0;
    for (const source of ["captain", "autonomy", "legacy"] as const)
      for (const currentTarget of ["original", "other-request"] as const)
        for (const originRead of ["confirmed", "unreadable"] as const)
          for (const from of [HEAD, BASE])
            for (const scope of ["same-change", "unchanged-work-only"] as const)
              for (const impact of ["none", "changed-work", "unknown"] as const) {
                cases++;
                const clue = `${source}, ${currentTarget}, ${originRead}, ${from}, ${scope}, ${impact}`;
                seedDelivery(tasks, TASK, {
                  prNumber: PR,
                  prBase: "main",
                  reviewSha: HEAD,
                  reviewVerdict: "pass",
                  completionOffers: [OFFER],
                  liveValidation: PROOF,
                  carefulApprovals: undefined,
                  mergeAuthorization: standingApproval({
                    issuer: source === "autonomy" ? source : "captain",
                  }),
                });
                const original = tasks.get(TASK)!;
                if (source === "captain") recordCarefulApproval(tasks, original, OFFER, 21);
                const captured = currentCarefulApproval(tasks.get(TASK));
                expect(Boolean(captured), clue).toBe(source === "captain");
                if (captured && scope !== captured.scope)
                  seedDelivery(tasks, TASK, { carefulApprovals: [{ ...captured, scope }] });
                if (currentTarget === "other-request")
                  seedDelivery(tasks, TASK, { prNumber: PR + 1 });
                declareMergeRepair(
                  tasks,
                  TASK,
                  {
                    fromHead: from,
                    toHead: NEXT,
                    newBase: BASE,
                    impact,
                    changedPaths: [],
                    evidence: "Compared the manual against its base.",
                    validation: "Checked the example still reads as intended.",
                  },
                  {
                    known: true,
                    toHeadHere: true,
                    baseInTo: true,
                    approvedPaths: ["docs/meter.md"],
                    repairedPaths: ["docs/meter.md"],
                  },
                  31,
                  undefined,
                  originRead === "confirmed",
                );
                const reloaded = new TaskService({ db, strict: true }).get(TASK)!;
                const history = currentCarefulApproval(reloaded);
                const skipped = carefulRepairSkipsReview(history, NEXT);
                const permittedOutcomes =
                  scope === "same-change" ? ["none", "changed-work"] : ["none"];
                expect(skipped, clue).toBe(
                  source === "captain" &&
                    currentTarget === "original" &&
                    originRead === "confirmed" &&
                    from === HEAD &&
                    permittedOutcomes.includes(impact),
                );
                expect(carefulRepairSkipsReview(history, BASE), clue).toBe(false);
                const authority = standingAuthorization(reloaded.delivery);
                expect(Boolean(authority), clue).toBe(impact !== "changed-work");
                expect(authority && candidateHead(authority) === NEXT, clue).toBe(
                  impact === "changed-work" ? undefined : impact === "none" && from === HEAD,
                );
                const shown = carefulRepairValidation(reloaded, NEXT);
                expect(Boolean(shown), clue).toBe(skipped);
                if (shown) {
                  expect(shown.head).toBe(HEAD);
                  expect(shown.verdict).toBeUndefined();
                  expect(acceptedValidationOf(reloaded.delivery, NEXT).ready).toBe(false);
                  expect(reviewCoversHead(reloaded.delivery, NEXT)).toBe(false);
                }
              }
    expect(cases).toBe(144);
  } finally {
    db.close();
  }
});

it("does not make an unknown declaration review or merge permission before the assessment decides", () => {
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: TASK,
      title: "Clarify the meter manual",
      status: "idle",
      repoId: "project",
      branch: BRANCH,
      shape: { kind: "fix", rigor_ask: "reviewed" },
    });
    seedDelivery(tasks, TASK, {
      prNumber: PR,
      prBase: "main",
      reviewSha: HEAD,
      reviewVerdict: "pass",
      completionOffers: [OFFER],
      liveValidation: PROOF,
      mergeAuthorization: standingApproval(),
    });
    recordCarefulApproval(tasks, tasks.get(TASK)!, OFFER, 21);
    declareMergeRepair(
      tasks,
      TASK,
      {
        fromHead: HEAD,
        toHead: NEXT,
        newBase: BASE,
        impact: "unknown",
        changedPaths: [],
        evidence: "The word could affect the example.",
        validation: "Checked the example's output.",
      },
      {
        known: true,
        toHeadHere: true,
        baseInTo: true,
        approvedPaths: ["docs/meter.md"],
        repairedPaths: ["docs/meter.md"],
      },
      31,
      undefined,
      true,
    );
    const current = tasks.get(TASK)!;
    expect(routineRepairReviewDeferred(current, NEXT)).toBe(true);
    expect(carefulRepairValidation(current, NEXT)).toBeUndefined();
    const pending = standingAuthorization(current.delivery)!;
    expect(pending.waiting?.on).toBe("evidence");
    expect(candidateHead(pending)).toBe(HEAD);
    seedDelivery(tasks, TASK, {
      mergeAuthorization: {
        ...pending,
        undecided: { ...pending.undecided!, assessment: { taskId: "assessor", at: 32 } },
      },
    });
    expect(decideMergeRepair(tasks, TASK, "assessor", "changed-work", 40)).toMatchObject({
      decided: "ended",
      head: NEXT,
    });
    const resolved = tasks.get(TASK)!;
    expect(standingAuthorization(resolved.delivery)).toBeUndefined();
    expect(carefulRepairValidation(resolved, NEXT)?.head).toBe(HEAD);
    expect(currentCarefulApproval(resolved)?.repair).toMatchObject({
      impact: "changed-work",
      toHead: NEXT,
    } satisfies Partial<NonNullable<CarefulApproval["repair"]>>);
  } finally {
    db.close();
  }
});

it.each(["none", "changed-work", "expired"] as const)(
  "settles a detached repair once without creating merge authority: %s",
  async (result) => {
    // INF-10745: the bounded assessment applies to the repair, not to any right to merge.
    const db = freshDatabase();
    try {
      let now = 31;
      const tasks = new TaskService({ db, now: () => now, strict: true });
      seedTask(tasks, {
        id: TASK,
        title: "Clarify the meter manual",
        status: "idle",
        repoId: "project",
        branch: BRANCH,
        shape: { kind: "fix", rigor_ask: "reviewed" },
      });
      seedDelivery(tasks, TASK, {
        prNumber: PR,
        prBase: "main",
        reviewSha: HEAD,
        reviewVerdict: "pass",
        completionOffers: [OFFER],
        liveValidation: PROOF,
      });
      const read = () => tasks.get(TASK)!;
      recordCarefulApproval(tasks, read(), OFFER, 21);
      recordCarefulRepair(
        tasks,
        read(),
        currentCarefulApproval(read())!,
        {
          fromHead: HEAD,
          toHead: NEXT,
          newBase: BASE,
          impact: "unknown",
          changedPaths: [],
          evidence: "The revised wording might change the example’s meaning.",
          validation: "Read the example against the manual.",
          generation: 0,
          at: now,
        },
        true,
      );
      const wakes: TypedWake[] = [];
      const reviews = new Reviews(
        { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
        {
          now: () => now,
          steer: async (_id: string, wake: TypedWake) => wakes.push(wake),
          startTask: async () => {},
          settling: {
            closing: {
              closeTask: async (id: string) =>
                tasks.close(id, { status: "done", reason: "finished", actor: "host" }),
            },
          },
        } as unknown as ReviewsHost,
      );
      expect(carefulRepairValidation(read(), NEXT)).toBeUndefined();
      reviews.assessRepair(TASK);
      reviews.assessRepair(TASK);
      const reader = detachedRepairAssessment(read())!.repair.assessment!.taskId;
      await expect
        .poll(() => tasks.graph.children(TASK).map((record) => record.id))
        .toEqual([reader]);
      if (result === "expired") {
        now += ASSESSMENT_BOUND_MS + 1;
        reviews.assessRepair(TASK);
      } else {
        await reviews.settleRepairAssessment(
          { id: reader },
          `impact: ${result}\nRead this repair against the manual.`,
        );
      }
      reviews.assessRepair(TASK);
      expect(wakes.map((wake) => wake.facts)).toEqual([
        {
          kind: "repair-assessed",
          head: NEXT,
          verdict: result === "expired" ? "failed" : result,
          detached: true,
        },
      ]);
      expect(detachedRepairAssessment(read())).toBeUndefined();
      expect(read().delivery?.mergeAuthorization).toBeUndefined();
      expect(carefulRepairValidation(read(), NEXT)?.head).toBe(
        result === "expired" ? undefined : HEAD,
      );
      if (result !== "expired") {
        requireRepairAttestation(tasks, read(), currentCarefulApproval(read())!, NEXT);
        expect(routineRepairReviewDeferred(read(), NEXT)).toBe(false);
        expect(carefulRepairValidation(read(), NEXT)).toBeUndefined();
        const story = new StoryValidation(tasks.get.bind(tasks), () => {
          throw new Error("No accepted proof files");
        });
        expect(story.repairAttestationRequired(TASK, NEXT)).toBe(true);
        expect(acceptedValidationOf(read().delivery, NEXT).ready).toBe(false);
      }
    } finally {
      db.close();
    }
  },
);

it("shows a carried observation's evidence from the run that kept it on the repair's rows", () => {
  // INF-11899 part F: a run carries an unchanged scenario by reference; its
  // evidence stays on the earlier run, which the repair card reads too.
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: TASK,
      title: "Clarify the meter manual",
      status: "idle",
      repoId: "project",
      branch: BRANCH,
      shape: { kind: "fix", rigor_ask: "reviewed" },
    });
    const scenario = {
      id: "manual-example",
      source: "Clarify the meter manual.",
      importance: "required" as const,
      action: "Open the manual's example",
      expected: "The example reads as the meter behaves.",
      adverse: "A wrong reading is a failure.",
      environment: "The running app",
      signal: "The example matches the meter.",
      boundary: "The running app",
    };
    const observed = {
      scenario: scenario.id,
      result: "pass" as const,
      live: true,
      actual: "The example matched the meter.",
      evidence: ["recording"],
      standIns: [],
      unproven: [],
      attempted: [],
    };
    const run = { kind: "run" as const, head: HEAD, scenarioRevision: 1, deviceId: null };
    seedDelivery(tasks, TASK, {
      prNumber: PR,
      prBase: "main",
      reviewSha: HEAD,
      reviewVerdict: "pass",
      completionOffers: [OFFER],
      mergeAuthorization: standingApproval(),
      liveValidation: {
        scenarioRevision: 1,
        scenarios: [scenario],
        plans: [{ revision: 1, reason: "The manual's example.", scenarios: [scenario], at: 1 }],
        runs: [
          {
            ...run,
            id: "first",
            revision: 1,
            at: 2,
            completion: "complete",
            verdict: "go",
            reason: "The example matched.",
            observations: [observed],
            evidence: [
              {
                id: "recording",
                description: "The manual beside the meter",
                digest: "a".repeat(64),
                bytes: 10,
                file: `${TASK}-recording.txt`,
              },
            ],
          },
          {
            ...run,
            id: "second",
            revision: 2,
            at: 3,
            completion: "complete",
            verdict: "go",
            reason: "Nothing the example reads changed.",
            observations: [{ ...observed, carriedFrom: 1 }],
            evidence: [],
          },
        ],
        reviews: [
          {
            kind: "review",
            head: HEAD,
            revision: 2,
            code: "clear",
            coverage: "complete",
            coverageReason: "The scenario covers the manual.",
            effects: [],
            omitted: [],
            verdict: "go",
            reason: "The carried example still matches.",
            reviewer: "reader",
            scenarioRevision: 1,
            at: 4,
          },
        ],
        permissions: [],
      },
    });
    recordCarefulApproval(tasks, tasks.get(TASK)!, OFFER, 21);
    expect(currentCarefulApproval(tasks.get(TASK))?.proofRevision).toBe(2);
    declareMergeRepair(
      tasks,
      TASK,
      {
        fromHead: HEAD,
        toHead: NEXT,
        newBase: BASE,
        impact: "none",
        changedPaths: [],
        evidence: "Only a comment changed.",
        validation: "Read the example against the manual.",
      },
      {
        known: true,
        toHeadHere: true,
        baseInTo: true,
        approvedPaths: ["docs/meter.md"],
        repairedPaths: ["docs/meter.md"],
      },
      31,
      undefined,
      true,
    );
    const shown = carefulRepairValidation(tasks.get(TASK), NEXT);
    expect(shown?.rows.map((row) => row.evidence.map((item) => item.description))).toEqual([
      ["The manual beside the meter"],
    ]);
  } finally {
    db.close();
  }
});
