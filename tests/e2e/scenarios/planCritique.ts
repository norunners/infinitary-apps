import {
  PLAN_CRITIQUE_BRIEF_OPENING,
  PLAN_CRITIQUE_FINDINGS_OPENING,
} from "../../../src/core/orchestrator/planCritiqueWords";
import type { PlanCritiqueVerdict } from "../../../src/shared/planCritique";
import type { Scenario } from "../mockProvider";

/**
 * A plan card a person can have critiqued (#426's plan, part
 * critique-button). A first mate turn carrying `PLAN_CRITIQUE_MARKER`
 * spawns a read-only planning task; its mock planner puts up a ready plan
 * card of two parts and reports. The critic the Critique press starts
 * reports `PLAN_CRITIQUE_VERDICT`, and the planner, told the findings once,
 * revises the same card with them folded in.
 */
export const PLAN_CRITIQUE_MARKER = "plan it for critique:";
export const PLAN_CRITIQUE_CARD_ID = "plan-meter-first-paint";
export const PLAN_CRITIQUE_CARD_TITLE = "Plan: read the meter on its first paint";
export const PLAN_CRITIQUE_APPROVE = "Build this plan";
export const PLAN_CRITIQUE_REPORT =
  "The plan card is up: two parts, the read on first paint and its page in the docs.";

export const PLAN_CRITIQUE_BODY =
  "<p>The meter shows a dash until its first poll, because the first read waits for the poll timer.</p>" +
  "<p>The plan reads the meter once on the first paint, then keeps the poll as it is.</p>" +
  "<details><summary>What I checked</summary><p>The poll timer starts after the window shows, so the first read lands one interval late.</p></details>";

export const PLAN_CRITIQUE_PARTS = [
  {
    id: "first-read",
    title: "Read the meter on its first paint",
    goal: "Read the meter once when its view first paints, so it never shows a dash while the poll timer waits.",
    kind: "implement",
    needs: [],
  },
  {
    id: "meter-page",
    title: "Say on the meter's page when it reads",
    goal: "The meter's docs page says it reads on the first paint and then on every poll.",
    kind: "implement",
    needs: [{ on: "first-read" }],
  },
];

export const PLAN_CRITIQUE_ACTIONS = [
  { id: "approve", label: PLAN_CRITIQUE_APPROVE, default: true },
  { id: "save", label: "Save and defer" },
  { id: "abandon", label: "Abandon", declines: true },
];

/** The critic's typed verdict: one serious finding, one worth raising, each naming a part or a section. */
export const PLAN_CRITIQUE_VERDICT: PlanCritiqueVerdict = {
  verdict: "findings",
  findings: [
    {
      id: "F1",
      seriousness: "serious",
      where: "part first-read",
      sentence:
        "Reading on the first paint adds a second path beside the poll, so the two can disagree.",
      instead: "Start the poll at once instead of after the window shows, and keep one path.",
      way: "change-plan",
      evidence: "The plan's own check says the timer starts after the window shows.",
    },
    {
      id: "F2",
      seriousness: "worth-raising",
      where: "part meter-page",
      sentence: "A docs page for when the meter reads is more than this fix needs.",
      instead: "Ask whether the page is wanted at all.",
      way: "ask-captain",
      evidence: "The ask names only the dash on first paint.",
    },
  ],
  blocked_reason: "",
};
export const PLAN_CRITIQUE_CRITIC_REPORT =
  "Critiqued the plan: one serious finding, one worth raising.";
/** What the planner hears once the critique reports (`critiqueFindingsWords`). */
export const PLAN_CRITIQUE_FINDINGS_NEEDLE = PLAN_CRITIQUE_FINDINGS_OPENING;
export const PLAN_CRITIQUE_FOLD = "Critique findings";
export const PLAN_CRITIQUE_REVISED_BODY =
  "<p>The meter shows a dash until its first poll, because the first read waits for the poll timer.</p>" +
  "<p>The plan starts the poll at once, so the first read lands on the first paint and there is one path.</p>" +
  `<details><summary>${PLAN_CRITIQUE_FOLD}</summary><ul>` +
  "<li>F1, serious: agreed; the plan now starts the poll at once instead of adding a read.</li>" +
  "<li>F2, worth raising: dropped the docs page part; the fix needs none.</li>" +
  "</ul></details>";
export const PLAN_CRITIQUE_REVISED_REPORT =
  "Revised the plan card with the critique's findings folded in.";

export const planCritique: Scenario = () => {
  return ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!wantsStream) return undefined;
    if (isFirstmate) {
      if (hasToolResults || !latestUserTail.includes(PLAN_CRITIQUE_MARKER)) return undefined;
      const title =
        latestUserTail.match(/plan it for critique: ([^"\\]+)/)?.[1]?.trim() ?? "Mock plan";
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title,
              goal: `Plan ${title} and put the plan up for approval.`,
              user_words: `${PLAN_CRITIQUE_MARKER} ${title}`,
              constraints: [{ kind: "read-only" }],
              shape: { kind: "plan" },
            },
          },
        ],
      };
    }
    // The critic's brief also quotes the captain's words, marker included, so it is read first.
    if (latestUserTail.includes(PLAN_CRITIQUE_BRIEF_OPENING)) {
      if (hasToolResults) return { text: "done" };
      return {
        calls: [
          {
            name: "report",
            args: { text: PLAN_CRITIQUE_CRITIC_REPORT, result: PLAN_CRITIQUE_VERDICT },
          },
        ],
      };
    }
    if (latestUserTail.includes(PLAN_CRITIQUE_FINDINGS_NEEDLE)) {
      if (hasToolResults) return { text: "done" };
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: PLAN_CRITIQUE_CARD_ID,
              title: PLAN_CRITIQUE_CARD_TITLE,
              body: PLAN_CRITIQUE_REVISED_BODY,
              actions: PLAN_CRITIQUE_ACTIONS,
              parts: PLAN_CRITIQUE_PARTS.slice(0, 1),
            },
          },
          { name: "report", args: { text: PLAN_CRITIQUE_REVISED_REPORT } },
        ],
      };
    }
    if (latestUserTail.includes(PLAN_CRITIQUE_MARKER)) {
      if (hasToolResults) return { text: "done" };
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: PLAN_CRITIQUE_CARD_ID,
              title: PLAN_CRITIQUE_CARD_TITLE,
              body: PLAN_CRITIQUE_BODY,
              actions: PLAN_CRITIQUE_ACTIONS,
              parts: PLAN_CRITIQUE_PARTS,
            },
          },
          { name: "report", args: { text: PLAN_CRITIQUE_REPORT } },
        ],
      };
    }
    return undefined;
  };
};
