/**
 * Critique on a ready plan card (#426's plan, part critique-button;
 * docs/delivery-rigor.md, "Critiquing a plan"). The captain's words: the app
 * adds Critique to a ready plan card while no critique is open on the version
 * shown, left of the default so it takes the 2 key, and Critique again once
 * the plan changed; the press closes, approves and files nothing; it starts
 * a review child of the planner; the findings go to the planner once; and
 * the card carries one Critique line.
 */

import * as m from "@shared/i18n/messages.generated";
import {
  isPlanCritique,
  PLAN_CRITIQUE_ACTION,
  type PlanCritiqueVerdict,
} from "@shared/planCritique";
import { asksTheSame } from "@shared/quietRevision";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { lintCardShape } from "../pi/cardLint";
import { seedProject } from "../workspace/seedProject";
import { taskResultResponse } from "./answerTaskResponse";
import { automaticChoice } from "./automaticChoice";
import { cardChanges } from "./cardChanges";
import { critiqueActionFor, critiqueLine } from "./planCritiques";
import { PLAN_CRITIQUE_FINDINGS_OPENING } from "./planCritiqueWords";

fakeCrewTimersEachTest();
// The plan card a critique reads is kept where pasted files are.
initOverflowDir(scratchDir("plan-critique-overflow-"));

/** The model routing gives the critique; the line names a model without a display name by its id. */
const CRITIC_MODEL = "mock-1";

const PLAN = {
  id: "meter-plan",
  title: "Plan: read the meter on its first paint",
  body: "<p>The plan reads the meter once on the first paint.</p>",
  actions: [
    { id: "build", label: "Build it", default: true },
    { id: "later", label: "Save and defer" },
  ],
};

const VERDICT: PlanCritiqueVerdict = {
  verdict: "findings",
  findings: [
    {
      id: "F1",
      seriousness: "serious",
      where: "whole plan",
      sentence: "A second read path beside the poll can disagree with it.",
      instead: "Start the poll at once.",
      way: "change-plan",
      evidence: "The plan's body says the poll starts after the window shows.",
    },
    {
      id: "F2",
      seriousness: "worth-raising",
      where: "section Why",
      sentence: "The ask names only the dash, not a docs page.",
      instead: "Ask whether the page is wanted.",
      way: "ask-captain",
      evidence: "The captain's words.",
    },
  ],
  blocked_reason: "",
};

/**
 * Until the critic hears its brief: its start hands the plan card over as a
 * file, which reads it from disk, so the fake clock alone does not get there.
 * The disk's pace is the machine's, so the wait is bounded by the real clock
 * (`hrtime`, which the fake timers leave alone), while the fake clock moves at
 * most 40 ticks, as far as the start's own timers need.
 */
async function briefed(critic: ReturnType<typeof fakeCrewmate>): Promise<void> {
  const deadline = process.hrtime.bigint() + 20_000_000_000n;
  for (let round = 0, ticks = 0; critic.promptCalls.length === 0; round += 1) {
    if (process.hrtime.bigint() > deadline) break;
    await new Promise((resolve) => setImmediate(resolve));
    if (round % 50 === 0 && ticks < 40) {
      ticks += 1;
      await tick();
    }
  }
  expect(critic.promptCalls).toHaveLength(1);
}

async function planned(
  card: Record<string, unknown> = PLAN,
  routing: Parameters<typeof setup>[1] = {
    routedModel: { provider: "fm-mock", id: CRITIC_MODEL },
  },
  critic = fakeCrewmate(),
) {
  const planner = fakeCrewmate();
  const h = setup(planner, { crewmates: [critic], ...routing });
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/meter-co/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Plan the meter's first paint",
    intent: {
      ...intentOf("plan reading the meter on its first paint"),
      constraints: [{ kind: "read-only" }],
    },
    repoId: "meter",
    shape: { kind: "plan" },
  });
  await tick();
  await h.specs[0]?.onCard?.(card as never);
  await endTurn(planner, taskId, "The plan is up.");
  await tick();
  const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  const critiques = () =>
    h.tasks.graph.children(taskId).filter((child) => isPlanCritique(child.shape));
  const resolved = () =>
    h.tasks.timeline(taskId).filter((event) => event.kind === "card_resolved").length;
  const press = (words?: string) => {
    const card = shown();
    if (!card) throw new Error("no plan card");
    return h.supervisor.cardActions.act(
      card.id,
      PLAN_CRITIQUE_ACTION,
      "chrome",
      words
        ? { answers: [{ name: "anything_else", values: [], changed: true, written: words }] }
        : undefined,
    );
  };
  return { ...h, planner, critic, taskId, shown, critiques, resolved, press };
}

describe("Critique on a ready plan card", () => {
  it("is offered after the plan's own choices, so the footer puts it left of the default", async () => {
    const h = await planned();
    const actions = h.shown()?.actions ?? [];
    // The footer draws the app's ghost Decline first, then the rest in order with the default last.
    expect(
      actions.filter((action) => action.variant !== "ghost" && !action.default).at(-1),
    ).toMatchObject({
      id: PLAN_CRITIQUE_ACTION,
      label: m.cardPlanCritique(),
      critique: true,
    });
    expect(actions.filter((action) => action.critique)).toHaveLength(1);
    expect(actions.find((action) => action.default)?.id).toBe("build");
  });

  it("is not offered on a plan card that still asks a question", async () => {
    const h = await planned({ ...PLAN, asking: true });
    expect(h.shown()?.actions.some((action) => action.critique)).toBe(false);
  });

  it("keeps the card up, resolves nothing and starts one critique child of the planner", async () => {
    const h = await planned();
    const cardId = h.shown()?.id;
    expect(h.press("Look hard at part two")).toEqual({});
    await tick();
    expect(h.shown()?.id).toBe(cardId);
    expect(h.resolved()).toBe(0);
    expect(h.tasks.get(h.taskId)?.status).not.toBe("done");
    const [critique] = h.critiques();
    expect(h.critiques()).toHaveLength(1);
    expect(critique?.parentId).toBe(h.taskId);
    // The words sent with the press reach the critic's brief.
    expect(critique?.prompt ?? "").toContain("Look hard at part two");
    // While it runs, the card offers no Critique and says it runs.
    expect(h.shown()?.actions.some((action) => action.critique)).toBe(false);
    expect(h.shown()?.body).toContain("data-inf-plan-critique");
  });

  it("keeps the planner's report in the critic's basis, with no review assignment named", async () => {
    // The planner's turn ended with "The plan is up.", its recorded answer.
    const h = await planned();
    h.press();
    await briefed(h.critic);
    const brief = h.critic.promptCalls[0] ?? "";
    expect(brief).toContain("Its report - the final answer it recorded:\nThe plan is up.");
    expect(brief).not.toContain("your review assignment carries");
  });

  it("draws its line and hides Critique without the card reading as revised", async () => {
    const h = await planned();
    const before = h.shown();
    if (!before) throw new Error("no plan card");
    h.press();
    await briefed(h.critic);
    const after = h.shown();
    if (!after) throw new Error("no plan card");
    expect(after.body).not.toBe(before.body);
    expect(cardChanges(before, after, 0)).toBeUndefined();
    expect(asksTheSame(before, after)).toBe(true);
  });

  it("sends the verdict to the planner once, counts it on the line and closes the critique", async () => {
    const h = await planned();
    h.press();
    await briefed(h.critic);
    const critique = h.critiques()[0];
    if (!critique) throw new Error("no critique started");
    const running = h.shown();
    if (!running) throw new Error("no plan card");
    const before = h.planner.promptCalls.length;
    await h.specs[1]?.onReport?.("Critiqued the plan.", undefined, { result: VERDICT });
    await reportTurn(h.critic, critique.id, "Critiqued the plan.");
    await tick();
    const told = h.planner.promptCalls
      .slice(before)
      .filter((prompt) => prompt.includes(PLAN_CRITIQUE_FINDINGS_OPENING));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("F1 (serious");
    expect(told[0]).toContain("F2 (worth-raising");
    expect(h.tasks.get(critique.id)?.status).toBe("done");
    expect(h.shown()?.body).toContain(
      m.cardPlanCritiqueDone({ model: CRITIC_MODEL, serious: "1", worthRaising: "1" }),
    );
    // A finished critique at this very version offers no Critique until the plan changes.
    expect(h.shown()?.actions.some((action) => action.critique)).toBe(false);
    const done = h.shown();
    if (!done) throw new Error("no plan card");
    expect(asksTheSame(running, done)).toBe(true);
  });

  it("never answers the plan, and Decide automatically still takes the plan's own default", async () => {
    const h = await planned();
    const card = h.shown();
    if (!card) throw new Error("no plan card");
    const record = h.tasks.get(h.taskId);
    expect(taskResultResponse(card, record, PLAN_CRITIQUE_ACTION, "captain")).toBe(false);
    expect(taskResultResponse(card, record, "build", "captain")).toBe(true);
    const choice = automaticChoice(card, {
      setting: { value: "choose", source: "task" },
      task: { status: "active", kind: "work", repoKind: "clone", unsafeDataReader: false },
      allowance: false,
      validationDecision: false,
    });
    expect(choice?.action.id).toBe("build");
  });

  it("is not counted among the plan's own choices by the card lint", () => {
    const actions = [
      { id: "build", label: "Build it", default: true },
      { id: "later", label: "Save and defer" },
      { id: "narrow", label: "Build part one only" },
      { id: PLAN_CRITIQUE_ACTION, label: m.cardPlanCritique(), critique: true as const },
    ];
    expect(lintCardShape({ title: PLAN.title, body: PLAN.body, actions })).toBeUndefined();
  });

  it("offers Critique again once the planner revises the card, and says the critique read an earlier version", async () => {
    const h = await planned();
    h.press();
    await briefed(h.critic);
    const critique = h.critiques()[0];
    if (!critique) throw new Error("no critique started");
    await h.specs[1]?.onReport?.("Critiqued the plan.", undefined, { result: VERDICT });
    await reportTurn(h.critic, critique.id, "Critiqued the plan.");
    await tick();
    const critiqued = h.shown();
    if (!critiqued) throw new Error("no plan card");
    await h.specs[0]?.onCard?.({
      ...PLAN,
      body: "<p>The plan starts the poll at once.</p><details><summary>Critique findings</summary><p>F1 taken.</p></details>",
    } as never);
    await endTurn(h.planner, h.taskId, "Revised the plan.");
    await tick();
    const again = h.shown()?.actions.filter((action) => action.critique) ?? [];
    expect(again).toMatchObject([{ id: PLAN_CRITIQUE_ACTION, label: m.cardPlanCritiqueAgain() }]);
    const revised = h.shown();
    if (!revised) throw new Error("no plan card");
    expect(asksTheSame(critiqued, revised)).toBe(false);
    expect(h.shown()?.body).toContain(m.cardPlanCritiqueEarlier({ model: CRITIC_MODEL }));
    expect(h.resolved()).toBe(0);
  });

  it("says on the line why a critique did not run, and offers Critique again at once", () => {
    const run = {
      cardId: PLAN.id,
      version: "v1",
      state: "not-run" as const,
      at: 0,
    };
    expect(critiqueLine({ ...run, notRun: "no-model" }, "v1")).toContain(
      m.cardPlanCritiqueNoModel(),
    );
    expect(critiqueLine({ ...run, notRun: "stopped" }, "v1")).toContain(
      m.cardPlanCritiqueStopped(),
    );
    expect(
      critiqueLine({ ...run, notRun: "blocked", why: "the card file was empty" }, "v1"),
    ).toContain(m.cardPlanCritiqueBlocked({ reason: "the card file was empty" }));
    expect(critiqueActionFor({ ...run, notRun: "failed" }, "v1")?.label).toBe(m.cardPlanCritique());
    expect(critiqueActionFor({ ...run, state: "running" }, "v1")).toBeUndefined();
  });

  it("closes a critique that reports no verdict as not run, and offers Critique again", async () => {
    const h = await planned();
    h.press();
    await briefed(h.critic);
    const critique = h.critiques()[0];
    if (!critique) throw new Error("no critique started");
    const running = h.shown();
    if (!running) throw new Error("no plan card");
    const before = h.planner.promptCalls.length;
    await reportTurn(h.critic, critique.id, "I read the plan and it looks fine.");
    await tick();
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "not-run",
      notRun: "failed",
    });
    expect(h.tasks.get(critique.id)?.status).toBe("done");
    expect(h.shown()?.body).toContain(m.cardPlanCritiqueFailed());
    expect(h.shown()?.actions.filter((action) => action.critique)).toHaveLength(1);
    const notRun = h.shown();
    if (!notRun) throw new Error("no plan card");
    expect(asksTheSame(running, notRun)).toBe(true);
    expect(h.planner.promptCalls.slice(before).join("\n")).not.toContain(
      PLAN_CRITIQUE_FINDINGS_OPENING,
    );
  });

  it("marks the critique not run when its start ends without starting one", async () => {
    const h = await planned();
    const start = vi
      .spyOn(h.supervisor.intake, "commissionCritique")
      .mockResolvedValue({ taskId: "never", crewmate: "none" });
    h.press();
    await tick();
    expect(start).toHaveBeenCalledOnce();
    expect(h.critiques()).toHaveLength(0);
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "not-run",
      notRun: "failed",
    });
    expect(h.shown()?.actions.filter((action) => action.critique)).toHaveLength(1);
  });

  it("keeps the card's marked yes on the offer the redrawn card shows", async () => {
    const h = await planned({
      ...PLAN,
      allows: { action: "build", covers: "Build the plan's parts." },
    });
    const offerOf = () =>
      h.tasks
        .get(h.taskId)
        ?.delivery?.allowanceOffers?.find((entry) => entry.card === h.shown()?.id);
    expect(offerOf()?.offer).toBe(h.shown()?.offerId);
    const before = h.shown()?.offerId;
    h.press();
    await briefed(h.critic);
    expect(h.shown()?.offerId).not.toBe(before);
    expect(offerOf()).toMatchObject({ offer: h.shown()?.offerId, action: "build" });
  });

  it("starts no critique on a model no sign-in serves", async () => {
    const h = await planned();
    const plannerKey = h.tasks.get(h.taskId)?.key || h.taskId;
    await expect(
      h.supervisor.intake.commission({
        title: "Critique the plan",
        intent: intentOf("critique it on fable"),
        shape: { review_of: h.taskId, override_model_id: "claude-fable-5-1" },
      }),
    ).rejects.toThrow(
      `No sign-in on ${plannerKey}'s computer serves claude-fable-5-1, the model named for this review`,
    );
    await tick();
    expect(h.critiques()).toEqual([]);
  });

  // As every other start (`starts.ts`): with no model routed, the runtime that serves without an account takes it.
  const UNROUTED = { routeResult: { bucket: "high" as const, rule: "R2" as const } };

  it("starts the critique on this Mac's own runtime when routing chose no model", async () => {
    const h = await planned(PLAN, { ...UNROUTED, accountlessServes: () => true });
    h.press();
    await briefed(h.critic);
    expect(h.critiques()).toHaveLength(1);
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "running",
      reviewId: h.critiques()[0]?.id,
      model: CRITIC_MODEL,
    });
    expect(h.shown()?.body).toContain(m.cardPlanCritiqueRunning({ model: CRITIC_MODEL }));
  });

  it("says no model can take the critique when routing chose none and no runtime serves one", async () => {
    // The planner started while the runtime served one; by the press it serves none.
    let serves = true;
    const h = await planned(PLAN, { ...UNROUTED, accountlessServes: () => serves });
    serves = false;
    h.press();
    await tick();
    expect(h.critiques()).toEqual([]);
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "not-run",
      notRun: "no-model",
    });
    expect(h.shown()?.body).toContain(m.cardPlanCritiqueNoModel());
    expect(h.shown()?.actions.filter((action) => action.critique)).toHaveLength(1);
  });

  it("names the model the critique ran on when routing chose none", async () => {
    const h = await planned(
      PLAN,
      { ...UNROUTED, accountlessServes: () => true },
      fakeCrewmate({ model: { provider: "fm-mock", id: CRITIC_MODEL } }),
    );
    h.press();
    await briefed(h.critic);
    const critique = h.critiques()[0];
    if (!critique) throw new Error("no critique started");
    await h.specs[1]?.onReport?.("Critiqued the plan.", undefined, { result: VERDICT });
    await reportTurn(h.critic, critique.id, "Critiqued the plan.");
    await tick();
    expect(h.shown()?.body).toContain(
      m.cardPlanCritiqueDone({ model: CRITIC_MODEL, serious: "1", worthRaising: "1" }),
    );
  });
});
