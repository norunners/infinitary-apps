/**
 * Starts a spent allowance stopped (INF-8950 finding 2, docs/routing.md "A
 * start a spent allowance stops"): one card and one first mate wake per
 * computer and level whatever number of tasks it stops, and the captain's
 * answer on that card holding for later starts until the allowance resets.
 * Each case drives a real CrewSupervisor and a real Router through the crew
 * harness and reads the cards, the wakes and the sessions it opened.
 */
import * as m from "@shared/i18n/messages.generated";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  haiku,
  opus,
  type SpentReading,
  spentClaudeRouter,
} from "../../../tests/helpers/spentClaudeRouter";
import type { RankedModel } from "../routing/placedWork";
import { requiresReasoningWait } from "../routing/router";
import { spentAllowanceOf } from "../routing/spentAllowance";
import { openInMemoryDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { decideHeld, spentStartCard, spentStartCardId } from "./spentStarts";

fakeCrewTimersEachTest();

const HOUR = 60 * 60 * 1000;
const CARD = spentStartCardId("local", "high");
const HEAD = "0123456789abcdef0123456789abcdef01234567";

function world(resetIn = 3 * HOUR, extras: Parameters<typeof setup>[1] = {}) {
  const resetsAt = Date.now() + resetIn;
  const reading: SpentReading = { resetsAtMs: resetsAt };
  const harness = setup(fakeCrewmate(), {
    ...extras,
    realRouter: (db) => spentClaudeRouter(db, reading),
    accountlessServes: () => false,
    accounts: {
      selectForSpawn: () => "acct_claude",
      reselectForResume: () => ({ changed: false }),
      labelOf: () => "Claude",
    },
  });
  const commission = (title: string) =>
    harness.supervisor.intake.commission({
      title,
      intent: intentOf(title.toLowerCase()),
      shape: { intelligence: "high" },
    });
  // The spent-allowance wakes the first mate's real inbox keeps, which drops a repeat.
  const spentWakes = () => {
    const inbox = new InboxStore(openInMemoryDatabase());
    return harness.opWakes
      .filter(
        (sent) =>
          inbox.enqueueWake(FIRSTMATE_RECIPIENT, sent.wake, sent.origin, sent.ref) !== null &&
          sent.line.includes("allowance for hard tasks"),
      )
      .map((sent) => sent.line);
  };
  const card = () => harness.cards().find((shown) => shown.id === CARD);
  return { ...harness, resetsAt, reading, commission, spentWakes, card };
}

describe("a start a spent allowance stops", () => {
  it("raises one card and tells the first mate once, naming the cause and every task it stopped", async () => {
    const { commission, spentWakes, card, ops, sessionSpecs } = world();
    const first = await commission("Rework the sync engine");
    const second = await commission("Port the settings screen");
    await first.started;
    await second.started;
    await tick();
    expect(sessionSpecs).toHaveLength(0);
    expect(card()?.title).toBe(m.cardSpentStartTitle({ where: m.cardSpentStartHere() }));
    expect(card()?.body).toContain("Rework the sync engine");
    expect(card()?.body).toContain("Port the settings screen");
    expect(card()?.actions?.map((action) => action.label)).toEqual([
      m.cardSpentStartRun({ model: "Claude Haiku 5.5" }),
      m.cardSpentStartWait({ provider: "Claude" }),
    ]);
    // Neither task is told one by one as a failed start.
    expect(ops.filter((line) => line.includes("tries it again"))).toEqual([]);
    expect(spentWakes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(1);
    expect(spentWakes()[0]).toContain("Claude Haiku 5.5");
    expect(spentWakes()[0]).toContain('"Rework the sync engine"');
    expect(spentWakes()[0]).toContain('"Port the settings screen"');
  });

  it("starts every stopped task on the captain's model and holds it for later starts until the reset", async () => {
    const { commission, supervisor, sessionSpecs, card, tasks, spentWakes } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    expect(sessionSpecs[0]?.model).toEqual(haiku);
    expect(tasks.get(first.taskId)?.shape?.override_model_id).toBe(`${haiku.provider}/${haiku.id}`);
    expect(card()).toBeUndefined();
    // A later start that joins the wait goes to the same model without a card.
    const later = await commission("Port the settings screen");
    await later.started;
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(2));
    expect(sessionSpecs[1]?.model).toEqual(haiku);
    expect(card()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toEqual([]);
  });

  // INF-9362 F34, the captain's pick b: Run on starts only the listed tasks that may use the model.
  it("starts only the listed tasks that may use the captain's model and tells the first mate the rest", async () => {
    const { commission, supervisor, sessionSpecs, tasks, reading, spentWakes, resetsAt } = world();
    // Use on leaves the settings screen's project no account that serves Haiku.
    reading.servesProject = (taskId, modelId) =>
      !(modelId === haiku.id && tasks.get(taskId ?? "")?.title === "Port the settings screen");
    const kept = await commission("Port the settings screen");
    const first = await commission("Rework the sync engine");
    await kept.started;
    await first.started;
    await tick();
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    await tick();
    expect(sessionSpecs).toHaveLength(1);
    expect(tasks.get(first.taskId)?.shape?.override_model_id).toBe(`${haiku.provider}/${haiku.id}`);
    expect(tasks.get(kept.taskId)?.shape?.override_model_id).toBeUndefined();
    expect(tasks.get(kept.taskId)?.status).toBe("open");
    const told = spentWakes();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("The captain chose Run on Claude Haiku 5.5");
    expect(told[0]).toContain('"Port the settings screen"');
    expect(told[0]).not.toContain('"Rework the sync engine"');
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now() + 60_000);
    const reset = spentWakes().filter((line) => line.includes("reset. These tasks"));
    expect(reset).toHaveLength(1);
    expect(reset[0]).toContain('"Port the settings screen"');
    expect(reset[0]).not.toContain('"Rework the sync engine"');
  });

  // INF-9362 F36: a task fits the captain's model wherever its own stop had room on it, not only among the three it names.
  it("starts a listed task whose own stop had room on the captain's model beyond the three it names", async () => {
    const { commission, supervisor, sessionSpecs, tasks, reading } = world();
    reading.more = ["one", "two", "three"].map((id) => ({
      id: `claude-${id}`,
      label: `Claude ${id}`,
    }));
    // Use on leaves the settings screen's project only Haiku, so its card offers Haiku first.
    reading.servesProject = (taskId, modelId) =>
      modelId === haiku.id ||
      modelId === opus.id ||
      tasks.get(taskId ?? "")?.title !== "Port the settings screen";
    const first = await commission("Rework the sync engine");
    await first.started;
    const last = await commission("Port the settings screen");
    await last.started;
    await tick();
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(2));
    expect(sessionSpecs.map((spec) => spec.model)).toEqual([haiku, haiku]);
    expect(tasks.get(first.taskId)?.shape?.override_model_id).toBe(`${haiku.provider}/${haiku.id}`);
  });

  // INF-9185 F4: told one by one, so none waits silently, naming the captain's Wait.
  it("tells later starts one by one after the captain chose to wait, naming that choice", async () => {
    const { commission, supervisor, sessionSpecs, card, spentWakes } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    supervisor.cardActions.act(CARD, "wait");
    await tick();
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    expect(sessionSpecs).toHaveLength(0);
    expect(card()).toBeUndefined();
    const told = spentWakes().filter((line) => line.includes('"Port the settings screen"'));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("The captain chose Wait for Claude on the app's card");
  });

  // INF-10769, the captain's decline answer: "Wait for Claude: your first mate starts them at the reset".
  it("says on the card that Wait keeps them stopped until the reset, then tells the first mate to start every task it held", async () => {
    const { commission, supervisor, card, spentWakes, resetsAt } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(card()?.body).toContain("then your first mate starts them.");
    supervisor.cardActions.act(CARD, "wait");
    await tick();
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now());
    await tick();
    const reset = spentWakes().filter((line) => line.includes(" reset. "));
    expect(reset).toHaveLength(1);
    expect(reset[0]).toContain(
      "The captain chose Wait for Claude on the app's card, so start each of them now",
    );
    expect(reset[0]).toContain('"Rework the sync engine"');
    expect(reset[0]).toContain('"Port the settings screen"');
  });

  // INF-10769, every approach (1): the card retires once its listed work started by another path.
  it("lists only the tasks still waiting once one starts elsewhere, and goes once all have started", async () => {
    const { commission, supervisor, card, cardStore, tasks, reading, sessionSpecs } = world();
    const first = await commission("Rework the sync engine");
    const second = await commission("Port the settings screen");
    await first.started;
    await second.started;
    await tick();
    reading.opusLeft = 40;
    await supervisor.starts.startQueuedNow(tasks.get(first.taskId)?.key ?? "");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    await tick();
    expect(card()?.body).not.toContain("Rework the sync engine");
    expect(card()?.body).toContain("Port the settings screen");
    await supervisor.starts.startQueuedNow(tasks.get(second.taskId)?.key ?? "");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(2));
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartStarted());
  });

  // INF-10769, every approach (1): a listed task dropped waits no more; an emptied list never becomes the next-work card.
  it("goes once its only listed task is dropped, and a later stop asks afresh about that work", async () => {
    const { commission, card, cardStore, tasks, spentWakes } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    tasks.close(first.taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartStarted());
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    expect(card()?.title).toBe(m.cardSpentStartTitle({ where: m.cardSpentStartHere() }));
    expect(card()?.body).toContain("Port the settings screen");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes().filter((line) => line.includes('"Port the settings screen"'))).toHaveLength(
      1,
    );
  });

  // INF-10769, every approach (2): a reading with room before the predicted reset ends the group as the reset does.
  it("goes when a reading shows room again before the reset, and tells the first mate the tasks still waiting", async () => {
    const { commission, supervisor, card, cardStore, reading, spentWakes } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    await supervisor.starts.spent.allowanceRead("local");
    expect(card()).toBeDefined();
    expect(spentWakes()).toHaveLength(1);
    reading.opusLeft = 40;
    await supervisor.starts.spent.allowanceRead("local");
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartBack());
    expect(spentWakes()).toHaveLength(2);
    expect(spentWakes()[1]).toContain("has room again before its reset");
    expect(spentWakes()[1]).toContain('"Rework the sync engine"');
  });

  // INF-10774 review finding probe-without-task: a reading weighs the room the waiting task's own start would find.
  it("goes when the room is on an account whose Use on names the waiting task's project", async () => {
    const { commission, supervisor, card, cardStore, reading } = world();
    // The Opus account serves only projects its Use on names, so a route with no task finds none.
    reading.servesProject = (taskId, modelId) => modelId !== opus.id || taskId !== undefined;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(card()).toBeDefined();
    reading.opusLeft = 40;
    await supervisor.starts.spent.allowanceRead("local");
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartBack());
  });

  // INF-10774 review finding no-reset-wait-covers-later: with no reset reading, Wait also holds later stops until a reading shows room.
  it("with no reading of the reset, holds later stops after Wait and tells the first mate to start them all once a reading shows room", async () => {
    const { commission, supervisor, reading, spentWakes } = world();
    reading.resetsAtMs = undefined;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    supervisor.cardActions.act(CARD, "wait");
    await tick();
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    expect(
      spentWakes().filter((line) =>
        line.includes(
          "The captain chose Wait for Claude on the app's card for the work it stops there",
        ),
      ),
    ).toHaveLength(1);
    reading.opusLeft = 40;
    await supervisor.starts.spent.allowanceRead("local");
    await tick();
    const back = spentWakes().filter((line) => line.includes("has room again before its reset"));
    expect(back).toHaveLength(1);
    expect(back[0]).toContain(
      "The captain chose Wait for Claude on the app's card, so start each of them now",
    );
    expect(back[0]).toContain('"Rework the sync engine"');
    expect(back[0]).toContain('"Port the settings screen"');
  });

  // INF-10774 review finding stale-no-room-note: the note with no room and no reset goes once its work starts elsewhere too.
  it("takes down a note with no room and no reading of the reset once its only listed task is dropped", async () => {
    const { commission, card, cardStore, reading, spentWakes, tasks } = world();
    reading.resetsAtMs = undefined;
    reading.haikuLeft = 0;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(1);
    expect(card()).toBeDefined();
    tasks.close(first.taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartStarted());
  });

  // INF-10769, the captain's approach answer: "your first mate can answer it from your words".
  it("runs the card's own answer from the captain's words and takes the card down as answered", async () => {
    const { commission, supervisor, card, cardStore, sessionSpecs } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(supervisor.starts.spent.cardsUp()).toEqual([
      expect.objectContaining({
        computer: "local",
        level: "high",
        models: [{ model: `${haiku.provider}/${haiku.id}`, label: "Claude Haiku 5.5" }],
      }),
    ]);
    expect(() =>
      supervisor.starts.spent.answerFromWords("local", "high", `${opus.provider}/${opus.id}`),
    ).toThrow(/has no room there/);
    expect(() => supervisor.starts.spent.answerFromWords("local", "medium", "wait")).toThrow(
      /No spent-start card is up/,
    );
    supervisor.starts.spent.answerFromWords("local", "high", `${haiku.provider}/${haiku.id}`);
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    expect(sessionSpecs[0]?.model).toEqual(haiku);
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(m.cardSpentStartAnswered());
  });

  // INF-10769: close_card keeps refusing the app's card, and its refusal names the way that answers it.
  it("refuses the first mate's close of the card and names the answer from the captain's words", async () => {
    const { commission, supervisor, card } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(() => supervisor.cards.close(CARD, { kind: "firstmate" })).toThrow(
      /app_change spent-start/,
    );
    expect(card()).toBeDefined();
  });

  // INF-9185 F1, the captain's pick c: a Review carefully press that finds no model asks on the card too.
  it("asks on the card when a Review carefully press finds no model, and the next press runs on the captain's model", async () => {
    const { supervisor, sessionSpecs, card, workspace, tasks } = world();
    const builder = await supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("fix it"),
      shape: { intelligence: "low" },
    });
    await builder.started;
    await tick();
    vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
    // The press's own call (`reviewFromCard`): nobody waits behind it, so its record goes.
    await expect(
      supervisor.intake.commissionReview(
        { title: "Review: Fix the meter test", intent: intentOf("fix it") },
        builder.taskId,
      ),
    ).rejects.toThrow(/allowance for hard tasks is spent/);
    await tick();
    expect(tasks.list().filter((task) => task.title.startsWith("Review"))).toEqual([]);
    expect(sessionSpecs).toHaveLength(1);
    expect(card()?.body).toContain(
      "Claude has used up its allowance for hard tasks on this computer, so work could not start there.",
    );
    // INF-9185 F19: nothing waits on the card, so it offers the next start there and says to press again.
    expect(card()?.title).toBe(m.cardSpentStartTitleNext({ where: m.cardSpentStartHere() }));
    expect(card()?.body).toContain(m.cardSpentStartRoomNext({ models: "Claude Haiku 5.5" }));
    expect(card()?.actions?.[0]?.label).toBe(m.cardSpentStartRun({ model: "Claude Haiku 5.5" }));
    supervisor.cardActions.act(CARD, "run-0");
    await tick();
    expect(card()).toBeUndefined();
    await supervisor.intake.commissionReview(
      { title: "Review: Fix the meter test", intent: intentOf("fix it") },
      builder.taskId,
    );
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(2));
    expect(sessionSpecs[1]?.model).toEqual(haiku);
  });

  // INF-9185 F19: with no reset to hold a choice until, a press that lists nothing gets a note.
  it("shows a note with no choice when a Review carefully press finds no model and no reading names a reset", async () => {
    const { supervisor, card, workspace, reading } = world();
    reading.resetsAtMs = undefined;
    const builder = await supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("fix it"),
      shape: { intelligence: "low" },
    });
    await builder.started;
    await tick();
    vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
    await expect(
      supervisor.intake.commissionReview(
        { title: "Review: Fix the meter test", intent: intentOf("fix it") },
        builder.taskId,
      ),
    ).rejects.toThrow(/allowance for hard tasks is spent/);
    await tick();
    expect(card()?.actions).toEqual([]);
    expect(card()?.body).toContain(m.cardSpentStartRoomAsk({ models: "Claude Haiku 5.5" }));
    // INF-9185 F27: a card with nothing to choose sits at a note's priority (hostCards.ts), below every decision.
    expect(card()?.priority).toBe(25);
  });

  // INF-9185 F26: a press's record is gone, so beside listed tasks the card says to press again, in either order.
  for (const order of ["queued task first", "press first"] as const) {
    it(`says to start the stopped work again when a press stops beside a listed task, ${order}`, async () => {
      const { supervisor, commission, card, workspace } = world();
      const builder = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix it"),
        shape: { intelligence: "low" },
      });
      await builder.started;
      await tick();
      vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
      const queued = async () => {
        await (await commission("Rework the sync engine")).started;
        await tick();
      };
      const press = async () => {
        await expect(
          supervisor.intake.commissionReview(
            { title: "Review: Fix the meter test", intent: intentOf("fix it") },
            builder.taskId,
          ),
        ).rejects.toThrow(/allowance for hard tasks is spent/);
        await tick();
      };
      if (order === "queued task first") {
        await queued();
        expect(card()?.body).not.toContain(m.cardSpentStartAgain());
        await press();
      } else {
        await press();
        await queued();
      }
      expect(card()?.title).toBe(m.cardSpentStartTitle({ where: m.cardSpentStartHere() }));
      expect(card()?.body).toContain("Rework the sync engine");
      expect(card()?.body).toContain(m.cardSpentStartAgain());
    });
  }

  // INF-9185 F1, the captain's pick c: model selection holds the answer for every start, a review included.
  it("starts a review the first mate spawns after the captain's answer on the captain's model", async () => {
    const { supervisor, sessionSpecs, card, workspace, spentWakes } = world();
    const builder = await supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("fix it"),
      shape: { intelligence: "high" },
    });
    await builder.started;
    await tick();
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
    // A review routes at high, the level whose allowance is spent.
    const review = await supervisor.intake.commission({
      title: "Review",
      intent: intentOf("review it"),
      shape: { review_of: builder.taskId },
    });
    await review.started;
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(2));
    expect(sessionSpecs[1]?.model).toEqual(haiku);
    expect(card()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toEqual([]);
  });

  // INF-9185 F17: docs/routing.md, "A premium ask or an escalation still waits on its level's reset instead".
  it("leaves an escalation at the spent level waiting for its reset, not on the captain's model", async () => {
    const router = spentClaudeRouter(openInMemoryDatabase(), { resetsAtMs: Date.now() + HOUR });
    const options = await router.prepare({});
    const held = () => `${haiku.provider}/${haiku.id}`;
    const escalation: WorkShape = {
      kind: "implement",
      escalation: { from: "SCR-1", attempt: 1, floor: "high" },
    };
    const escalated = decideHeld(router, "t1", "Rework the sync engine", escalation, options, held);
    expect(escalated.choice).toBeUndefined();
    expect(requiresReasoningWait(escalation, escalated)).toBe(true);
    const plain = decideHeld(
      router,
      "t2",
      "Port the settings screen",
      { kind: "implement", intelligence: "high" },
      options,
      held,
    );
    expect(plain.choice).toMatchObject(haiku);
  });

  // INF-9362 F35: docs/routing.md, "A named model routes only when it can serve; otherwise every start waits".
  it("leaves work that names a model no sign-in serves waiting for it, not on the captain's model", async () => {
    // Every Claude level spent, so the named model's fallback ladder finds nothing.
    const router = spentClaudeRouter(openInMemoryDatabase(), {
      resetsAtMs: Date.now() + HOUR,
      haikuLeft: 0,
    });
    const options = await router.prepare({});
    const held = () => `${haiku.provider}/${haiku.id}`;
    const named: WorkShape = { kind: "implement", override_model_id: "openai/gpt-5.5" };
    const routed = decideHeld(router, "t1", "Rework the sync engine", named, options, held);
    expect(routed.choice).toBeUndefined();
    expect(routed.named).not.toBe(true);
  });

  // INF-9185 F13: the captain's Run on ends at the reset.
  it("starts nothing on the captain's model after the reset and asks again", async () => {
    const { commission, supervisor, sessionSpecs, card, resetsAt, reading } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now() + 60_000);
    // Spent again by the next reading, with its next reset.
    reading.resetsAtMs = resetsAt + 5 * HOUR;
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    expect(sessionSpecs).toHaveLength(1);
    expect(card()?.body).toContain("Port the settings screen");
  });

  // INF-9185 F2, the captain's pick b, as INF-10774's review answer keeps it for Run on (Wait reaches later stops until room returns): with no reset time, Run on covers only the listed tasks.
  it("with no reading of the reset, runs only the listed tasks on the captain's model and asks again for a later one", async () => {
    const { commission, supervisor, sessionSpecs, card, reading } = world();
    reading.resetsAtMs = undefined;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(card()?.body).toContain(m.cardSpentStartRoomUnread({ models: "Claude Haiku 5.5" }));
    supervisor.cardActions.act(CARD, "run-0");
    await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
    expect(sessionSpecs[0]?.model).toEqual(haiku);
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    expect(sessionSpecs).toHaveLength(1);
    expect(card()?.body).toContain("Port the settings screen");
    expect(card()?.body).not.toContain("Rework the sync engine");
  });

  // INF-9185 F2: a note with no room and no reset reading asks nothing more once told, so a later stop is told too.
  it("with no room and no reading of the reset, tells the first mate again about a later stop", async () => {
    const { commission, card, reading, spentWakes } = world();
    reading.resetsAtMs = undefined;
    reading.haikuLeft = 0;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    expect(card()?.body).toContain(m.cardSpentStartNoRoomUnread());
    expect(card()?.actions?.map((action) => action.label)).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(1);
    const later = await commission("Port the settings screen");
    await later.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(2);
    expect(spentWakes()[1]).toContain("Port the settings screen");
  });

  // INF-9185 F18: the no-room wake's own advice, update_task start_now, retries the same task, which is told again.
  it("with no room and no reading of the reset, tells the first mate again when the same task is retried", async () => {
    const { commission, reading, spentWakes, supervisor, tasks } = world();
    reading.resetsAtMs = undefined;
    reading.haikuLeft = 0;
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(1);
    await supervisor.starts.startQueuedNow(tasks.get(first.taskId)?.key ?? "");
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(2);
    expect(spentWakes()[1]).toContain("Rework the sync engine");
  });

  // INF-9185 F5: a monthly allowance resets past setTimeout's longest delay.
  it("keeps the card up until a reset forty days away", async () => {
    const { commission, card } = world(40 * 24 * HOUR);
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(30 * 24 * HOUR);
    expect(card()).toBeDefined();
    await vi.advanceTimersByTimeAsync(10 * 24 * HOUR);
    await tick();
    expect(card()).toBeUndefined();
  });

  // INF-9185 F3: a restart forgets the answer, so a card it left would have buttons that do nothing.
  // F14: its reason names the restart, since the allowance is usually still spent.
  it("withdraws a card a previous run left when the app starts, saying the app restarted", async () => {
    const { card, cardStore } = world(3 * HOUR, {
      savedCards: [
        {
          id: CARD,
          author: "host",
          title: "This computer's allowance stopped tasks",
          body: "<p>Rework the sync engine</p>",
          meta: "app",
          status: "ready",
          priority: 10,
          createdAt: Date.now(),
          actions: [],
        },
      ],
    });
    await tick();
    expect(card()).toBeUndefined();
    expect(cardStore.resolutionOf(CARD)?.action).toBe(
      "The app restarted; the next stopped start asks again",
    );
  });
});

// INF-9185 F6: a weekly reset never reads as today's.
describe("the spent-start card's reset", () => {
  it("names the weekday of a reset days away", () => {
    // Friday 4 December 2026, 9am, and the following Monday, 5pm, in this computer's time.
    const now = new Date(2026, 11, 4, 9).getTime();
    const monday = new Date(2026, 11, 7, 17).getTime();
    const card = spentStartCard(
      {
        deviceId: "local",
        who: "This computer",
        where: "This computer",
        bucket: "high",
        spent: { providers: ["anthropic-claude"], resetsAt: monday, room: [], withRoom: [] },
      },
      ["Rework the sync engine"],
      now,
    );
    expect(card.body).toContain("Mon");
    expect(card.body).toContain("5:00");
  });

  it("takes the card down at the reset and tells the first mate the tasks still waiting", async () => {
    const { commission, card, spentWakes, resetsAt } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(spentWakes()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now());
    await tick();
    expect(card()).toBeUndefined();
    expect(spentWakes()).toHaveLength(2);
    expect(spentWakes()[1]).toContain("reset");
    expect(spentWakes()[1]).toContain('"Rework the sync engine"');
  });
});

// INF-10658: the card offered GPT-5.6 Luna and Sol, older generations kept
// by name only, because Codex models tie on their shared allowance. Its
// buttons follow the captain's placements nearest the spent level instead.
describe("the spent-start card's models", () => {
  it("offers the listed models placed nearest the spent level, the first as its default", () => {
    const codex = [
      ["gpt-5.6-luna", "GPT-5.6 Luna"],
      ["gpt-5.6-sol", "GPT-5.6 Sol"],
      ["gpt-6.2-astra", "GPT-6.2 Astra"],
      ["gpt-6.2-sol", "GPT-6.2 Sol"],
    ];
    const resetsAt = new Date(2026, 11, 8, 1).getTime();
    const spent = spentAllowanceOf(
      ["anthropic-claude"],
      [
        {
          provider: "claude",
          id: "claude-opus-5-5",
          label: "Claude Opus 5.5",
          effectivePercentRemaining: 0,
          resetsAtMs: resetsAt,
        },
        ...codex.map(([id, label]) => ({
          provider: "codex",
          id,
          label,
          effectivePercentRemaining: 72,
        })),
      ] as RankedModel[],
      [opus, ...codex.map(([id]) => ({ provider: "openai-codex", id: id as string }))],
      [],
      {
        level: "high",
        levels: [
          { ...opus, slot: "high" },
          { ...opus, slot: "medium" },
          { provider: "openai-codex", id: "gpt-6.2-astra", slot: "premium" },
          { provider: "openai-codex", id: "gpt-6.2-sol", slot: "low" },
        ],
        listed: new Set([
          "anthropic-claude/claude-opus-5-5",
          "openai-codex/gpt-6.2-astra",
          "openai-codex/gpt-6.2-sol",
        ]),
      },
    );
    if (!spent) throw new Error("no spent allowance");
    const card = spentStartCard(
      { deviceId: "local", who: "This computer", where: "This computer", bucket: "high", spent },
      ["Investigate batch with many left-out changes"],
      new Date(2026, 11, 8, 0, 46).getTime(),
    );
    expect(card.actions?.map((action) => [action.label, action.default === true])).toEqual([
      [m.cardSpentStartRun({ model: "GPT-6.2 Astra" }), true],
      [m.cardSpentStartRun({ model: "GPT-6.2 Sol" }), false],
      [m.cardSpentStartWait({ provider: "Claude" }), false],
    ]);
    expect(card.body).not.toContain("GPT-5.6");
  });
});
