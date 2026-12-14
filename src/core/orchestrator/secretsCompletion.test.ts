import { randomUUID } from "node:crypto";
import { FIRSTMATE_CARD_META } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { renderWake } from "./wakes";

fakeCrewTimersEachTest();

// INF-30: Ask releases the command channel, then the protected result resumes the requesting task.
describe("Secrets request completion", () => {
  it("spends a Secrets offer only from the trusted card controls, never its frame", async () => {
    // INF-1109: secret authority starts at the app's own chrome, not a card script.
    const h = setup(fakeCrewmate());
    const decide = vi.fn(async () => {});
    h.supervisor.hostOps.setSecretsDecision(decide);
    const offer = randomUUID();
    const cardId = "card-secrets-use-confirmation";
    h.supervisor.cards.hostCards.raiseHostCard({
      id: cardId,
      title: "Allow this use of your secrets?",
      body: "<p>Give the staging key to the checked deployment recipient once?</p>",
      meta: FIRSTMATE_CARD_META,
      actions: [
        {
          id: "allow",
          label: "Allow once",
          effect: { kind: "host", op: "secrets-decision", arg: offer },
        },
      ],
    });
    expect(() => h.supervisor.cardActions.act(cardId, "allow", "frame")).toThrow(
      "only from the card controls",
    );
    expect(decide).not.toHaveBeenCalled();
    h.supervisor.cardActions.act(cardId, "allow");
    expect(decide).toHaveBeenCalledExactlyOnceWith(offer, undefined);
  });

  // INF-10968's plan, part 1: a card listing several uses answers the rows
  // its click read; an older offer and a click allowing no row run nothing.
  it("hands a shared Secrets card's row answers to its decision and refuses an answer it cannot read", async () => {
    const h = setup(fakeCrewmate());
    const decide = vi.fn(async () => {});
    h.supervisor.hostOps.setSecretsDecision(decide);
    const cardId = "card-secrets-use-shared";
    const [a, b] = [randomUUID(), randomUUID()];
    const draw = (allow: string) =>
      h.supervisor.cards.hostCards.raiseHostCard({
        id: cardId,
        title: "Give secrets to 2 programs?",
        body: "<p>Two crew runs wait for the staging key.</p>",
        meta: FIRSTMATE_CARD_META,
        actions: [
          {
            id: "allow",
            label: "Only this time",
            effect: { kind: "host", op: "secrets-decision", arg: allow },
          },
        ],
      });
    draw("allow-once:first");
    const answers = [
      { name: `inf-secret-allow-${a}`, values: ["allow"], changed: false },
      { name: `inf-secret-allow-${b}`, values: [], changed: true },
    ];
    h.supervisor.cardActions.act(cardId, "allow", "chrome", { answers });
    expect(decide).toHaveBeenCalledExactlyOnceWith("allow-once:first", answers);
    draw("allow-once:second");
    expect(() =>
      h.supervisor.cardActions.act(cardId, "allow", "chrome", {
        answers: answers.map((one) => ({ ...one, values: [], changed: true })),
      }),
    ).toThrow("Tick at least one check");
    expect(() =>
      h.supervisor.cardActions.act(cardId, "allow", "chrome", {
        answers: [{ name: `inf-secret-allow-${a}`, values: ["always"], changed: true }],
      }),
    ).toThrow("Nothing ran");
    expect(() => h.supervisor.cardActions.act(cardId, "allow-older", "chrome")).toThrow(
      "This action changed",
    );
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it.each(["completed", "unknown"] as const)(
    "delivers %s once through the task inbox",
    async (state) => {
      const crewmate = fakeCrewmate();
      const h = setup(crewmate);
      const { taskId } = await h.supervisor.intake.commission({
        title: "Check the staging deployment",
        intent: intentOf("Check the staging deployment with its approved key"),
      });
      await tick();
      const endTurn = async () => {
        crewmate.emit({ type: "turn_end", taskId });
        crewmate.finishPrompt();
        await tick();
      };
      await endTurn();
      const prompts = crewmate.promptCalls.length;
      const receipt = {
        request: randomUUID(),
        state,
        ...(state === "completed" ? { exitCode: 0 } : {}),
      };
      h.supervisor.steer.secretsUseEnded(taskId, receipt);
      await tick();
      expect(crewmate.promptCalls).toHaveLength(prompts + 1);
      expect(crewmate.promptCalls.at(-1)).toBe(
        renderWake({ facts: { kind: "secrets-use-ended", receipt } }),
      );
      expect(
        h.tasks
          .timeline(taskId)
          .filter((event) => event.kind === "steered")
          .map((event) => event.actor),
      ).toEqual(["supervisor"]);
      await endTurn();
      h.supervisor.steer.secretsUseEnded(taskId, receipt);
      await tick();
      expect(crewmate.promptCalls).toHaveLength(prompts + 1);
    },
  );

  // INF-7106: a crewmate that reported it waits on the captain's approval of
  // a secret run kept waiting until the program ended, and the first mate
  // was told the task waited on the captain with no card up.
  it("delivers an approved use's start once, before its end, and ends the task's wait on the captain", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Deploy the staging service",
      intent: intentOf("Deploy the staging service with its approved key"),
    });
    await tick();
    const endTurn = async () => {
      crewmate.emit({ type: "turn_end", taskId });
      crewmate.finishPrompt();
      await tick();
    };
    h.specs[0]?.onReport?.("The deploy waits on the captain's Secrets approval.", undefined, {
      wait: { reason: "allow the deploy's secret run" },
    });
    await endTurn();
    expect(h.tasks.get(taskId)?.delivery?.captainWait).toEqual(
      expect.objectContaining({ reason: "allow the deploy's secret run" }),
    );
    const prompts = crewmate.promptCalls.length;
    const request = randomUUID();
    const started = renderWake({ facts: { kind: "secrets-use-started", request } });

    h.supervisor.steer.secretsUseStarted(taskId, request);
    await tick();
    expect(crewmate.promptCalls.slice(prompts)).toEqual([started]);
    expect(h.tasks.get(taskId)?.delivery?.captainWait).toBeUndefined();
    await endTurn();

    const receipt = { request, state: "completed" as const, exitCode: 0 };
    h.supervisor.steer.secretsUseStarted(taskId, request);
    h.supervisor.steer.secretsUseEnded(taskId, receipt);
    await tick();
    expect(crewmate.promptCalls.slice(prompts)).toEqual([
      started,
      renderWake({ facts: { kind: "secrets-use-ended", receipt } }),
    ]);
  });

  // INF-7106: a run that ends at once is told in order, each once.
  it("delivers a start and an end that arrive together in that order", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Check the staging service",
      intent: intentOf("Check the staging service with its approved key"),
    });
    await tick();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    const prompts = crewmate.promptCalls.length;
    const request = randomUUID();
    const receipt = { request, state: "completed" as const, exitCode: 0 };
    h.supervisor.steer.secretsUseStarted(taskId, request);
    h.supervisor.steer.secretsUseEnded(taskId, receipt);
    await tick();
    const started = renderWake({ facts: { kind: "secrets-use-started", request } });
    const ended = renderWake({ facts: { kind: "secrets-use-ended", receipt } });
    // The start opens the next turn and the end is steered into it.
    expect(crewmate.promptCalls.slice(prompts)).toEqual([started]);
    expect(crewmate.steer.mock.calls.map(([text]) => text)).toEqual([ended]);
    expect(
      h.tasks
        .timeline(taskId)
        .filter((event) => event.kind === "steered")
        .map((event) => event.text),
    ).toEqual([started, ended]);
  });
});
