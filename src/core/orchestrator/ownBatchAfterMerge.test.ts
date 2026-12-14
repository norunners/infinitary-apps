import type { AfterMergeShown, AfterMergeStep } from "@shared/afterMerge";
import type { ChangePresentation } from "@shared/changePresentation";
import { describe, expect, it } from "vitest";
import { BATCH_BASE } from "../../../tests/helpers/batchHost";
import {
  BRANCH,
  HEAD,
  home,
  keptMerge,
  REPO,
  STORY,
  TASK,
} from "../../../tests/helpers/ownBatchChangeHome";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { MergeAuthorization } from "../storage/taskRecords";
import { liveFirstmateTasks } from "../tasks/firstmateTasks";
import { renderWake } from "./wakes";

// Intent: finding 3 of the nightly session audit, the captain's pick "Start a task now to
// build it": a merge card listed a step for the first mate after merge ("Save and turn on
// the Outside intake thank-yous rule"), the captain clicked it, a repair the app accepted
// moved the change to a newer main, its batch merged, and no step was filed or named.
// "A step you saw on the card you clicked is filed, or the app says why not": the steps a
// batched merge files are the clicked card's, and when a merge files none of the steps the
// clicked card showed, the task's record says so and the first mate's wake names them.

const REPAIRED = "e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80912";
const CARD = `card-${TASK}-merge`;

/** The first mate's step INF-8706's merge card listed, in the shape its story declares it. */
const RULE_STEP: AfterMergeStep = {
  doer: "firstmate",
  title: "Save and turn on the Outside intake thank-yous rule",
  goal: "Save the Outside intake thank-yous rule on GitHub release_published with the prompt in the method page, and turn it on.",
  why: "The change moves thank-yous to a rule that runs on each published release; until it is saved and on, no thank-you goes out.",
};

/** The same step as the merge card showed it. */
const SHOWN: AfterMergeShown[] = [
  {
    doer: "firstmate",
    title: "Save and turn on the Outside intake thank-yous rule",
    goal: RULE_STEP.goal,
  },
];

/**
 * The story with its step, confirmed on the pushed branch; the merge card that showed it,
 * on the stack with its offer recorded; and the captain's click on it, kept as the
 * approval, carried by an accepted repair to REPAIRED when `repaired`.
 */
async function clicked(at: ReturnType<typeof home>, kept: ReturnType<typeof keptMerge>) {
  at.prepare({ ...STORY, afterMerge: [RULE_STEP] });
  await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 });
  kept.stack.put({
    id: CARD,
    taskId: TASK,
    author: "crewmate",
    priority: 30,
    title: STORY.title,
    meta: TASK,
    body: "<h3>Why</h3><p>A date with a time zone was read an hour off.</p>",
    actions: [{ id: "merge", label: "Merge in the next batch", default: true }],
    afterMerge: SHOWN,
    status: "ready",
    createdAt: 1_000,
  });
  const card = kept.stack.get(CARD);
  const offerId = card?.offerId as string;
  // The captain's click takes the card down, as the merge action's choice does.
  if (card) kept.stack.resolve(card, "merge", "merge");
  seedDelivery(at.tasks, TASK, {
    completionOffers: [
      { cardId: CARD, offerId, headSha: HEAD, at: 1_000, presentationRevision: 1 },
    ],
  });
  const approval: MergeAuthorization = {
    version: 1,
    id: "auth-1",
    generation: 1,
    issuer: "captain",
    at: 1_001,
    card: { id: CARD, offerId, actionId: "merge" },
    target: {
      repoId: REPO,
      host: "github.com",
      owner: "acme",
      name: "meter",
      branch: BRANCH,
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: HEAD,
    lineage: [],
    proceedWithOpen: false,
    status: "standing",
  };
  return {
    approval,
    /** The approval as the click leaves it, or as an accepted repair leaves it. */
    keep(repaired: boolean) {
      if (repaired) at.forge.pushed = REPAIRED;
      at.approvals.set(TASK, repaired ? REPAIRED : HEAD);
      at.tasks.delivery.recordPermissionRecords(TASK, {
        mergeAuthorization: repaired
          ? {
              ...approval,
              lineage: [
                {
                  fromHead: HEAD,
                  toHead: REPAIRED,
                  newBase: BATCH_BASE,
                  impact: "none",
                  changedPaths: [],
                  evidence: "The same change on main's newer version.",
                  validation: "The checks passed at the repaired version.",
                  generation: 1,
                  at: 2_000,
                },
              ],
            }
          : approval,
      });
    },
  };
}

/** The kept merge puts the change in line, its batch's checks pass, and the batch merges. */
async function mergeWithBatch(at: ReturnType<typeof home>, kept: ReturnType<typeof keptMerge>) {
  await kept.runMergeAuthorization(TASK);
  await at.pass();
  expect(at.open()?.members.map((member) => member.taskId)).toEqual([TASK]);
  at.forge.report([{ name: "build", state: "success" }], "clean");
  await at.pass();
  await kept.runMergeAuthorization(TASK);
  expect(at.tasks.get(TASK)).toMatchObject({ status: "done", closedReason: "merged" });
}

const settledWakes = (kept: ReturnType<typeof keptMerge>) =>
  kept.woke.flatMap((facts) => (facts.kind === "settled" ? [facts] : []));

describe("the after-merge steps of a change that merges with its batch", () => {
  it.each([false, true])(
    "files the clicked merge card's first mate step and names it in the wake (accepted repair: %s)",
    async (repaired) => {
      const at = home();
      const kept = keptMerge(at);
      (await clicked(at, kept)).keep(repaired);

      await mergeWithBatch(at, kept);

      const [row] = liveFirstmateTasks(at.tasks);
      expect(row).toMatchObject({ title: RULE_STEP.title, goal: RULE_STEP.goal });
      const [wake] = settledWakes(kept);
      expect(wake?.firstmateSteps).toEqual([
        { title: RULE_STEP.title, goal: RULE_STEP.goal, why: RULE_STEP.why, key: row?.key },
      ]);
      expect(wake?.unfiledSteps).toBeUndefined();
    },
  );

  // INF-3623, the captain's answer "Keep the card's lists; new ones need a new merge card".
  it("files the clicked card's step when its author confirmed a revised story after the click", async () => {
    const at = home();
    const kept = keptMerge(at);
    (await clicked(at, kept)).keep(false);
    const revised: ChangePresentation = {
      ...STORY,
      revision: 2,
      whatChanged: ["A date keeps the time zone it was written with."],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (ledger) => ({
      ...(ledger as NonNullable<typeof ledger>),
      revisions: [...(ledger?.revisions ?? []), revised],
    }));
    await at.service.publication.open(TASK, { title: STORY.title, presentation: 2 });

    await mergeWithBatch(at, kept);

    expect(liveFirstmateTasks(at.tasks).map((row) => row.title)).toEqual([RULE_STEP.title]);
  });

  it("files the clicked card's step from a ledger saved with only the repair's copy of the story", async () => {
    const at = home();
    const kept = keptMerge(at);
    (await clicked(at, kept)).keep(true);
    // As a ledger saved before the clicked revision was kept reads: the repair's copy of
    // the story, which names the revision it copies, and nothing else.
    const copy: ChangePresentation = {
      ...STORY,
      revision: 2,
      head: REPAIRED,
      afterMerge: [RULE_STEP],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (ledger) => ({
      ...(ledger as NonNullable<typeof ledger>),
      revisions: [copy],
      completion: {
        ...(ledger?.completion as NonNullable<NonNullable<typeof ledger>["completion"]>),
        revision: 2,
        head: REPAIRED,
        refreshOf: 1,
      },
    }));

    await mergeWithBatch(at, kept);

    expect(liveFirstmateTasks(at.tasks).map((row) => row.title)).toEqual([RULE_STEP.title]);
  });

  it("records and names the clicked card's steps when the merge files none of them", async () => {
    const at = home();
    const kept = keptMerge(at);
    (await clicked(at, kept)).keep(false);
    // A ledger saved before the clicked revision was kept: only a later revision with no
    // steps survives, and nothing on the record ties it to the one the card showed.
    const later: ChangePresentation = { ...STORY, revision: 2 };
    at.tasks.delivery.updateChangePresentation(TASK, (ledger) => ({
      ...(ledger as NonNullable<typeof ledger>),
      revisions: [later],
      completion: {
        ...(ledger?.completion as NonNullable<typeof ledger>["completion"] & {}),
        revision: 2,
      },
    }));

    await mergeWithBatch(at, kept);

    expect(liveFirstmateTasks(at.tasks)).toEqual([]);
    const note = at.tasks
      .timeline(TASK)
      .find((event) => event.data && "afterMergeUnfiled" in event.data);
    expect(note?.data?.afterMergeUnfiled).toMatchObject({ card: CARD, steps: SHOWN });
    const [wake] = settledWakes(kept);
    expect(wake?.unfiledSteps).toEqual(SHOWN);
    // The step's goal is a sentence of its own: its period is not doubled before the ask.
    expect(renderWake({ facts: wake })).toContain(
      `"${RULE_STEP.title}" (yours, a change in the app): Save the Outside intake thank-yous rule on GitHub release_published with the prompt in the method page, and turn it on. Do or file each one`,
    );
  });

  // A merge with no kept approval (a local branch, or a host with no checks) that leaves
  // its task open closes nothing, so who merged comes from the settle.
  it("records and names the steps of the captain's own click on a merge that keeps the task open", async () => {
    const at = home();
    const kept = keptMerge(at);
    kept.stack.put({
      id: CARD,
      taskId: TASK,
      author: "crewmate",
      priority: 30,
      title: STORY.title,
      meta: TASK,
      body: "<h3>Why</h3><p>A date with a time zone was read an hour off.</p>",
      actions: [{ id: "merge", label: "Merge", default: true }],
      afterMerge: SHOWN,
      status: "ready",
      createdAt: 1_000,
    });
    const offerId = kept.stack.get(CARD)?.offerId as string;
    seedDelivery(at.tasks, TASK, { mergeClick: { cardId: CARD, offerId, at: 1_001 } });
    const merged = (actor: "captain" | "app") =>
      kept.settle.reportOutcome(
        TASK,
        STORY.title,
        "merge-pr",
        undefined,
        { ok: true, continued: true, text: "Merged" },
        undefined,
        actor === "captain",
        actor,
      );

    merged("app");
    expect(settledWakes(kept).flatMap((wake) => wake.unfiledSteps ?? [])).toEqual([]);

    merged("captain");
    expect(at.tasks.get(TASK)?.status).not.toBe("done");
    const [wake] = settledWakes(kept).filter((facts) => facts.unfiledSteps);
    expect(wake?.unfiledSteps).toEqual(SHOWN);
    expect(
      at.tasks.timeline(TASK).filter((event) => event.data && "afterMergeUnfiled" in event.data),
    ).toHaveLength(1);
  });
});
