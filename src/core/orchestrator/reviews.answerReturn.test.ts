import { execFileSync } from "node:child_process";
import type { LiveValidation, ValidationScenario } from "@shared/liveValidation";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CLOSE_CARD_TOOL, EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { decideValidation, recordValidation } from "../tasks/liveValidation";
import type { CrewmateSpec } from "./crewSession";
import { REVIEW_HANDOFF_NEXT, REVIEW_NEW_HEAD_NEXT } from "./reportWakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-9867: on Dec 6 review INF-9846 returned findings on INF-9808, whose
// one warning's fix was to hand another task's coordination to the first
// mate. INF-9808 answered with needs_firstmate and no commit; nothing had
// changed, so the host returned nothing to the reviewer, the first mate was
// told the host owns re-review handoffs, and both sides waited until the
// captain asked. The captain's words: "start a separate investigation + plan
// for how we avoid the fault that stalled our repair here"; its approved plan
// chose that the host returns such a report to the reviewer once per verdict.
const F1 = {
  id: "F1",
  severity: "warning" as const,
  file: "src/core/orchestrator/batchRepair.ts",
  line: 214,
  text: "The held batch's coordination with the other repair belongs to the first mate, not this change.",
  action: "auto-fix" as const,
};
// A finding for the captain, which the reviewer puts on its card in a turn
// of its own after the verdict.
const ASK = {
  id: "F2",
  severity: "warning" as const,
  file: "src/core/orchestrator/batchRepair.ts",
  line: 230,
  text: "Whether the held batch waits for the other repair is the captain's call.",
  action: "ask-user" as const,
};
const HAND_OVER =
  "F1 needs the other repair steered, which only the first mate can do; nothing to commit here.";
const AGAIN = "Still waiting on the code pass before the live proof; nothing new to commit.";

type Event = "call" | "ask" | "closing" | "checkBack" | "checkBackAsk" | "reverdict";

/** A Careful builder whose open review returned F1 at its committed head. */
async function reviewedBuilder(options: { card?: boolean; ask?: boolean } = {}) {
  const repo = gitRepo();
  const builder = fakeCrewmate();
  const reviewer = fakeCrewmate();
  // A background job of the builder's, as the job registry reports it.
  const job = { running: false };
  const env = setup(builder, {
    routedModel: { provider: "openai-codex", id: "gpt-5.5" },
    crewmates: [reviewer],
    hasRunningJobs: () => job.running,
  });
  const { supervisor, tasks, repos, workspace, specs } = env;
  const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId } = await supervisor.intake.commission({
    title: "Keep a held batch's fixes in one repair set",
    intent: intentOf("Repair the held batch"),
    repoId: view.id,
    shape: { rigor_ask: "reviewed" },
  });
  await tick();
  await reportTurn(builder, taskId, "The repair set is committed.");
  const head = execFileSync("git", ["-C", repo.dir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  vi.mocked(workspace.branchHead).mockResolvedValue(head);
  const { taskId: reviewId } = await supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Repair the held batch"),
    shape: { review_of: taskId },
  });
  await tick();
  // The reviewer's own Review finding card, put up in its verdict's turn.
  if (options.card)
    await bindTool(EMIT_CARD_TOOL, specs[1] as CrewmateSpec).run({
      title: "Review of the repair set",
      body: "<p>Who coordinates the other repair?</p>",
      actions: [
        { id: "first-mate", label: "The first mate", default: true },
        { id: "builder", label: "This change" },
      ],
    });
  await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 needs a hand-over.", {
    code: "findings",
    findings: options.ask ? [F1, ASK] : [F1],
  });
  const handoffs = (crew: ReturnType<typeof fakeCrewmate>, stage: string) =>
    [...crew.promptCalls, ...vi.mocked(crew.steer).mock.calls.map(([text]) => text)].filter(
      (text) => text.startsWith("Host handoff from") && text.includes(stage),
    );
  const builderTurn = async () => {
    const turns = builder.promptCalls.length;
    await supervisor.steer.steerCrewmate(taskId, "Say where F1 stands.");
    await vi.waitFor(() => expect(builder.promptCalls).toHaveLength(turns + 1));
  };
  // A fix handoff starts the builder's turn; a later report needs a turn of its own.
  let inTurn = true;
  /** One builder report of the given kind, ending its turn. */
  const builderReports = async (kind: Exclude<Event, "reverdict">, text: string) => {
    if (!inTurn) await builderTurn();
    inTurn = false;
    if (kind === "call") await specs[0]?.onReport?.(text);
    if (kind === "ask") await specs[0]?.onReport?.(text, undefined, { needsFirstmate: text });
    if (kind === "checkBack" || kind === "checkBackAsk")
      await specs[0]?.onReport?.(text, undefined, {
        checkBack: { minutes: 20, waitingFor: "the other repair's checks" },
        ...(kind === "checkBackAsk" ? { needsFirstmate: text } : {}),
      });
    await reportTurn(builder, taskId, text);
    await tick();
  };
  const reverdict = async () => {
    await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 still stands.", {
      code: "findings",
      findings: [F1],
    });
    inTurn = true;
  };
  return {
    ...env,
    repo,
    head,
    taskId,
    reviewId,
    reviewer,
    builder,
    rereads: () => handoffs(reviewer, REVIEW_HANDOFF_NEXT.reread),
    fixes: () => handoffs(builder, "Auto-fix findings"),
    builderReports,
    reverdict,
    job,
    /** The builder's completion card, which puts the merge to the captain. */
    showMergeCard: async () => {
      await bindTool(EMIT_CARD_TOOL, specs[0] as CrewmateSpec).run({
        title: "The repair set merges at the reviewed version",
        body: `<h3>Why</h3><p>The held batch needs one repair set.</p><h3>What changed</h3><p>The fixes travel together.</p><h3>Before</h3><p>Each fix went alone.</p><h3>After</h3><p>One set carries them.</p><p data-inf-no-picture>Nothing on screen changes.</p>`,
        actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
        risk: Object.fromEntries(
          ["blast", "behavior", "undo", "evidence", "sensitivity", "novelty", "deps"].map(
            (dimension) => [dimension, { level: "low", why: "One repair file." }],
          ),
        ),
        required_actions: [],
      });
    },
    closeReviewCard: async () => {
      const card = env.cardStore.listOpen().find((entry) => entry.taskId === reviewId);
      if (!card) throw new Error("no review card is up");
      await bindTool(CLOSE_CARD_TOOL, specs[1] as CrewmateSpec).run({ card_id: card.id });
      await tick();
    },
  };
}

describe("a builder's no-commit answer to its review's findings (INF-9867)", () => {
  it("returns to the reviewer once at the same version, and a second report wakes the first mate instead", async () => {
    const env = await reviewedBuilder();
    try {
      const { ops, sorts, tasks, reviewId } = env;
      expect(env.fixes()).toHaveLength(1);

      const before = ops.length;
      await env.builderReports("ask", HAND_OVER);
      // The reviewer reads the answer at the version its verdict read.
      expect(env.rereads()).toHaveLength(1);
      expect(env.rereads()[0]).toContain(`at ${env.head}: ${HAND_OVER}`);
      expect(tasks.get(reviewId)?.delivery?.headSha).toBe(env.head);
      // The first mate still hears the hand-over, told the host returned it.
      const asked = ops.slice(before).filter((line) => line.includes(HAND_OVER));
      expect(asked).toHaveLength(1);
      // A relay made mid-turn says the turn's end returns it; that end then
      // returns it and sends no second wake.
      expect(asked[0]).toContain(REVIEW_NEW_HEAD_NEXT.due);

      const second = ops.length;
      await env.builderReports("call", AGAIN);
      expect(env.rereads()).toHaveLength(1);
      expect(sorts.at(-1)?.rule).toBe("review-reread");
      expect(ops.slice(second)).toEqual([expect.stringContaining(REVIEW_NEW_HEAD_NEXT.spent)]);
    } finally {
      env.repo.dispose();
    }
  });

  // A report naming a check-back says its work still runs (its gate keeps the
  // builder moving), as do a turn's closing words while a job runs: neither is
  // the answer, so the verdict's one return waits for a report that is.
  it("returns no check-back report, nor closing words while its work moves, and returns the next report", async () => {
    const env = await reviewedBuilder();
    try {
      await env.builderReports("checkBack", "F1's hand-over waits on the other repair's checks.");
      expect(env.rereads()).toHaveLength(0);
      env.job.running = true;
      await env.builderReports("closing", "Still waiting on the other repair's checks.");
      expect(env.rereads()).toHaveLength(0);
      env.job.running = false;
      await env.builderReports("call", HAND_OVER);
      expect(env.rereads()).toHaveLength(1);
      expect(env.rereads()[0]).toContain(HAND_OVER);
    } finally {
      env.repo.dispose();
    }
  });

  // While the reviewer's own question card is up it is the captain's turn:
  // a report then is not returned, and once the card is gone the next is.
  it("returns no report while the reviewer's own card is up, and the next one once it is closed", async () => {
    const env = await reviewedBuilder({ card: true });
    try {
      const ops = env.ops.length;
      await env.builderReports("call", AGAIN);
      expect(env.rereads()).toHaveLength(0);
      expect(env.ops.slice(ops)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
      await env.closeReviewCard();
      await env.builderReports("call", HAND_OVER);
      expect(env.rereads()).toHaveLength(1);
      expect(env.rereads()[0]).toContain(HAND_OVER);
    } finally {
      env.repo.dispose();
    }
  });

  // A verdict holding a finding for the captain is the captain's turn from
  // the verdict on: the builder's fix report can land before the reviewer's
  // card turn puts the question up, and is still not read early (the batch
  // journey rigor-reviewed.spec.ts saw a same-version re-review from it).
  it("returns no report while its verdict asks the captain, even before the reviewer's card is up", async () => {
    const env = await reviewedBuilder({ ask: true });
    try {
      expect(env.cardStore.listOpen().filter((card) => card.taskId === env.reviewId)).toEqual([]);
      const ops = env.ops.length;
      await env.builderReports("call", HAND_OVER);
      expect(env.ops.slice(ops)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
      const again = env.ops.length;
      await env.builderReports("call", AGAIN);
      expect(env.ops.slice(again)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
    } finally {
      env.repo.dispose();
    }
  });

  // The builder's merge card up puts the version to the captain, as on the
  // captain's "stop the review and merge it" (the batch journey
  // agents-reach.spec.ts saw each report then re-reviewed): its report then
  // is not returned.
  it("returns no report while the builder's merge card is up", async () => {
    const env = await reviewedBuilder();
    try {
      await env.showMergeCard();
      const ops = env.ops.length;
      await env.builderReports("call", HAND_OVER);
      expect(env.rereads()).toHaveLength(0);
      expect(env.ops.slice(ops)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
    } finally {
      env.repo.dispose();
    }
  });

  // Batch #805 sent this change back: on the captain's "stop the review and
  // merge it" the merge click took the builder's merge card down, and the
  // builder's next report was re-reviewed at the same version
  // (agents-reach.spec.ts saw a fifth review row). A merge click after the
  // verdict already decided it.
  it("returns no report once the captain's merge click after the verdict took the card down", async () => {
    const env = await reviewedBuilder();
    try {
      const builderId = env.taskId;
      const reviewedAt = env.tasks.get(builderId)?.delivery?.reviewedAt ?? 0;
      seedDelivery(env.tasks, builderId, {
        mergeAuthorization: standingApproval({
          approvedHead: env.head,
          at: reviewedAt + 1,
          status: "consumed",
        }),
      });
      const ops = env.ops.length;
      await env.builderReports("call", HAND_OVER);
      expect(env.rereads()).toHaveLength(0);
      expect(env.ops.slice(ops)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
    } finally {
      env.repo.dispose();
    }
  });

  // The merge closes the builder before its review is dropped: a report
  // landing between the two is not re-reviewed.
  it("returns no report once the builder closed while its review is still open", async () => {
    const env = await reviewedBuilder();
    try {
      env.tasks.close(env.taskId, { status: "done", reason: "merged", actor: "host" });
      expect(env.tasks.get(env.reviewId)?.status).not.toBe("dropped");
      const ops = env.ops.length;
      await env.builderReports("call", HAND_OVER);
      expect(env.rereads()).toHaveLength(0);
      expect(env.ops.slice(ops)).toContainEqual(
        expect.stringContaining(REVIEW_NEW_HEAD_NEXT.captain),
      );
    } finally {
      env.repo.dispose();
    }
  });

  // Rule: after a review returns findings, every builder report made with
  // nothing changed - except a check-back or closing words while its work
  // still moves - is followed by a reviewer turn or by a first-mate wake
  // saying the host did not return it; exactly the first report after each
  // verdict goes to the reviewer, except while the decision is the
  // captain's (the verdict holds an ask-user finding, the reviewer's card
  // or the builder's merge card is up, the captain's merge click came after
  // the verdict, or the builder closed), when none does: the five example
  // cases above own that exception. Bounded: every sequence of up to three
  // events over a report call, a needs_firstmate report, closing words and
  // the reviewer's new findings verdict (only while it reads a returned
  // answer), each from a fresh review at an unchanged version.
  const EVENTS: Event[] = ["call", "ask", "closing", "reverdict"];
  const sequences = (length: number): Event[][] =>
    length === 0
      ? [[]]
      : sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
  const cases = [1, 2, 3]
    .flatMap((length) => sequences(length))
    // A reverdict needs the reviewer reading a returned answer: the first
    // report after each verdict is the one returned.
    .filter((sequence) => {
      let returned = false;
      for (const event of sequence) {
        if (event === "reverdict") {
          if (!returned) return false;
          returned = false;
        } else returned = true;
      }
      return true;
    });

  it(`follows every unchanged report with a reviewer turn or a wake saying none (${cases.length} sequences)`, async () => {
    for (const sequence of cases) {
      const env = await reviewedBuilder();
      try {
        // Whether a report since the last findings verdict already went back.
        let spent = false;
        for (const [step, event] of sequence.entries()) {
          const label = `${sequence.join(",")} @${step}`;
          if (event === "reverdict") {
            const fixes = env.fixes().length;
            await env.reverdict();
            expect(env.fixes(), label).toHaveLength(fixes + 1);
            spent = false;
            continue;
          }
          const rereads = env.rereads().length;
          const ops = env.ops.length;
          const text = `${event} ${step}: no new commit for F1.`;
          await env.builderReports(event, text);
          const woke = env.ops.slice(ops);
          if (!spent) {
            expect(env.rereads(), label).toHaveLength(rereads + 1);
            expect(env.rereads().at(-1), label).toContain(text);
            spent = true;
          } else {
            expect(env.rereads(), label).toHaveLength(rereads);
            expect(woke, label).toContainEqual(expect.stringContaining(REVIEW_NEW_HEAD_NEXT.spent));
            expect(woke.join("\n"), label).toContain(text);
          }
        }
      } finally {
        env.repo.dispose();
      }
    }
  }, 85_000);
});

// INF-11907 (INF-11899's approved plan, part a-review-when-ready): on Dec 10
// a rebuild's reviewer was handed 6 versions while all 17 of the builder's
// reports named a check-back, and 27 of its 42 rounds read no new code. The
// served fix rule says a report naming a check-back returns to no reviewer,
// and an effect's lifecycle records give the reviewer nothing new to read.
describe("a builder's report while its work still runs returns nothing to its reviewer", () => {
  /** A new commit on the builder's branch, as its working copy reads it. */
  async function commit(env: Awaited<ReturnType<typeof reviewedBuilder>>, message: string) {
    execFileSync("git", [
      "-C",
      env.repo.dir,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "--allow-empty",
      "-m",
      message,
    ]);
    const head = execFileSync("git", ["-C", env.repo.dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    vi.mocked(env.workspace.branchHead).mockResolvedValue(head);
    return head;
  }

  it("returns no check-back report at a new head, and the next report without one returns the newest head once", async () => {
    const env = await reviewedBuilder();
    try {
      await commit(env, "fix: hand F1 over");
      await env.builderReports("checkBack", "F1 is fixed; its tests still run.");
      expect(env.rereads()).toHaveLength(0);
      const newest = await commit(env, "test: cover the hand-over");
      await env.builderReports("checkBack", "Covered F1; the tests still run.");
      expect(env.rereads()).toHaveLength(0);

      await env.builderReports("call", "F1 is fixed and covered at the newest head.");
      expect(env.rereads()).toHaveLength(1);
      expect(env.rereads()[0]).toContain(`at ${newest}`);
      await reportTurn(env.reviewer, env.reviewId, "Read the builder's report.");
      await env.builderReports("call", "The tests passed; nothing new to commit.");
      expect(env.rereads()).toHaveLength(1);
    } finally {
      env.repo.dispose();
    }
  });

  // A held-back report that still wakes the first mate (needs_firstmate
  // beside its check-back) must not invite a steer of the reviewer: a first
  // mate steer records no once name, so the version would be read twice.
  it("tells the first mate a check-back report at a new head is held back, not to steer the reviewer", async () => {
    const env = await reviewedBuilder();
    try {
      await commit(env, "fix: hand F1 over");
      const ops = env.ops.length;
      const text = "F1 is fixed; please steer the other repair while my tests run.";
      await env.builderReports("checkBackAsk", text);
      expect(env.rereads()).toHaveLength(0);
      const woke = env.ops.slice(ops).filter((line) => line.includes(text));
      // The mid-turn relay (`answerReturn`) and the turn's end (`sortReport`).
      expect(woke).toEqual([
        expect.stringContaining("Its crewmate's turn goes on after this report"),
        expect.not.stringContaining("Its crewmate's turn goes on after this report"),
      ]);
      for (const line of woke) {
        expect(line).toContain(REVIEW_NEW_HEAD_NEXT.held);
        expect(line).not.toContain(REVIEW_NEW_HEAD_NEXT.none);
      }
    } finally {
      env.repo.dispose();
    }
  });

  // Rule: after a findings verdict, each version of the builder's goes to
  // the reviewer at most once, never on a report naming a check-back or a
  // turn's closing words while its work still moves, and the first report
  // without either after a new commit hands that commit over; at the
  // verdict's own version one answer goes, once per verdict. Bounded: every
  // sequence of up to three events over a new commit, a check-back report,
  // closing words while a job runs and a plain report, from a fresh
  // findings verdict.
  type Step = "commit" | "checkBack" | "closing" | "call";
  const STEPS: Step[] = ["commit", "checkBack", "closing", "call"];
  const orders = (length: number): Step[][] =>
    length === 0
      ? [[]]
      : orders(length - 1).flatMap((rest) => STEPS.map((step) => [...rest, step]));
  const runs = [1, 2, 3].flatMap((length) => orders(length));

  it(`hands each version to the reviewer once and never while its work still runs (${runs.length} sequences)`, async () => {
    for (const sequence of runs) {
      const env = await reviewedBuilder();
      try {
        let head = env.head;
        const returned = new Set<string>();
        for (const [index, step] of sequence.entries()) {
          const label = `${sequence.join(",")} @${index}`;
          if (step === "commit") {
            head = await commit(env, `fix: step ${index}`);
            continue;
          }
          const before = env.rereads().length;
          const ops = env.ops.length;
          const text = `${step} ${index}: where F1 stands.`;
          env.job.running = step === "closing";
          await env.builderReports(step, text);
          env.job.running = false;
          const handed = step === "call" && !returned.has(head);
          if (handed) {
            returned.add(head);
            expect(env.rereads(), label).toHaveLength(before + 1);
            expect(env.rereads().at(-1), label).toContain(`at ${head}: ${text}`);
            // The reviewer's turn ends before the next report comes.
            await reportTurn(env.reviewer, env.reviewId, "Read the builder's report.");
          } else {
            expect(env.rereads(), label).toHaveLength(before);
            // A second report at the verdict's version is its answer spent;
            // at a version handed over since, the reviewer already has it.
            if (step === "call")
              expect(env.ops.slice(ops), label).toContainEqual(
                expect.stringContaining(
                  REVIEW_NEW_HEAD_NEXT[head === env.head ? "spent" : "again"],
                ),
              );
          }
        }
      } finally {
        env.repo.dispose();
      }
    }
  }, 240_000);

  // The scenario the effect proves, and one persistent effect it needs.
  const SCENARIO: ValidationScenario = {
    id: "held-batch-repair",
    source: "Repair the held batch",
    importance: "required",
    action: "Push the repair set to a temporary branch and read its checks.",
    expected: "The batch's checks pass with the repair set.",
    adverse: "A fix left out of the set fails the batch again.",
    environment: "The project's own checks on a temporary branch.",
    signal: "Every check on the temporary branch passed.",
    boundary: "The project's CI",
  };
  const effect = (head: string) => ({
    kind: "effect" as const,
    id: "temporary-branch",
    head,
    scenario: SCENARIO.id,
    action: "Push the repair set to a temporary branch",
    destination: "The project's temporary branch",
    audience: "Project collaborators",
    visibility: "others" as const,
    persistent: true,
    purpose: "Run the batch's checks with the repair set",
    lastingEffects: "One short-lived branch",
    cleanup: "Delete the branch after its checks",
    access: "Project branch write",
    preChange: false,
    prerequisitePublication: false,
  });

  it("returns a new effect request and the captain's yes, and none of the effect's started and succeeded records", async () => {
    const env = await reviewedBuilder();
    try {
      const { tasks, taskId, head } = env;
      const ctx = { head, deviceId: null, at: Date.now() };
      // Each record goes through the recorder that keeps the builder's
      // validation, on top of what the builder's record holds now.
      const record = (next: (state: LiveValidation | undefined) => LiveValidation) =>
        seedDelivery(tasks, taskId, {
          liveValidation: next(tasks.get(taskId)?.delivery?.liveValidation),
        });
      // The reviewer's turn on a returned report ends before the next one comes.
      const read = () => reportTurn(env.reviewer, env.reviewId, "Read the builder's report.");
      // The answer once per verdict goes first, so each later return is the state's own.
      await env.builderReports("call", AGAIN);
      expect(env.rereads()).toHaveLength(1);
      await read();

      record((state) => {
        const planned = recordValidation(
          state,
          {
            kind: "plan",
            previousRevision: state?.scenarioRevision ?? 0,
            reason: "The repair set is proved on the project's checks.",
            scenarios: [SCENARIO],
          },
          ctx,
        );
        return recordValidation(planned, { kind: "request", request: effect(head) }, ctx);
      });
      await env.builderReports("call", "Asked to push the repair set to a temporary branch.");
      expect(env.rereads()).toHaveLength(2);
      await read();

      // Another reader clears the exact effect, and the captain says yes on its card.
      record((state) => {
        const cleared = recordValidation(
          state,
          {
            kind: "review",
            head,
            revision: 0,
            code: "clear",
            coverage: "complete",
            coverageReason: "The scenario covers the repair set.",
            effects: [effect(head).id],
            omitted: [],
            verdict: "inconclusive",
            reason: "The effect is the one the scenario needs.",
          },
          {
            ...ctx,
            reviewer: "another-reader",
            assignment: {
              head,
              revision: 0,
              scenarioRevision: state?.scenarioRevision ?? 0,
              effects: [effect(head).id],
            },
          },
        );
        const asked = recordValidation(
          cleared,
          { kind: "decision", request: effect(head).id, card: "ask", action: "allow" },
          { ...ctx, decision: { offer: "shown-offer" } },
        );
        return decideValidation(asked, {
          card: "ask",
          offer: "shown-offer",
          action: "allow",
          label: "Allow the temporary branch",
          head,
          at: ctx.at,
        });
      });
      await env.builderReports("call", "The captain allowed the temporary branch.");
      expect(env.rereads()).toHaveLength(3);
      await read();

      for (const state of ["started", "succeeded"] as const) {
        record((current) =>
          recordValidation(
            current,
            {
              kind: "effect-state",
              request: effect(head).id,
              state,
              evidence: `The temporary branch push ${state}.`,
            },
            ctx,
          ),
        );
        await env.builderReports("call", `The temporary branch push ${state}.`);
        expect(env.rereads(), state).toHaveLength(3);
      }
      expect(tasks.get(taskId)?.delivery?.liveValidation?.permissions[0]?.state).toBe("succeeded");
    } finally {
      env.repo.dispose();
    }
  });
});
