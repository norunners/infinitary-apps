/**
 * A started task's cards through a switch to another model (INF-11647's
 * approved plan, part ask-keeps-card): the crewmate's card-reply rule now
 * leaves a card up when the captain's words ask to continue the same work
 * on another model, because the switch keeps the task's cards. This case
 * pins that the host keeps that promise: the card the crewmate raised
 * before the switch, and the picks and words the captain had not sent yet,
 * are still there once the task runs on the new model.
 */

import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";

fakeCrewTimersEachTest();

const STORE_QUESTION = `<p>Two ways to store the meter readings.</p>
<fieldset data-inf-options-only><legend>Where readings live</legend>
<input type="radio" name="store" id="store-sqlite" value="sqlite" required><label for="store-sqlite">SQLite file</label>
<input type="radio" name="store" id="store-json" value="json" required><label for="store-json">JSON files</label>
</fieldset>`;

describe("a switch to another model", () => {
  it("keeps a crewmate's open card and the captain's unsent picks and words", async () => {
    const claude = { provider: CLAUDE_PROVIDER_ID, id: "claude-fable-5" };
    const codex = { provider: "openai-codex", id: "gpt-6.1-sol" };
    const crewmate = fakeCrewmate({ model: claude });
    const moved = fakeCrewmate({
      model: codex,
      sessionId: "s-moved",
      resume: { backend: "pi", sessionFile: "/tmp/s-moved.jsonl" },
    });
    const h = setup(crewmate, {
      routedModel: claude,
      crewmates: [moved],
      movePick: (shape) =>
        shape.override_model_id === "openai-codex/gpt-6.1-sol" ? codex : undefined,
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Store the meter readings",
      intent: intentOf("store the meter readings"),
    });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    await h.specs[0]?.onCard?.({
      id: "readings-store",
      title: "Pick the readings store",
      body: STORE_QUESTION,
      actions: [
        { id: "build", label: "Build it", default: true },
        { id: "not-now", label: "Not now", declines: true },
      ] as never,
    });
    await endTurn(crewmate, taskId, "The store question is up.");
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
    expect(card?.title).toBe("Pick the readings store");
    const cardId = card?.id ?? "";

    // The captain picks JSON files and starts a reply, sending neither.
    const picked = { name: "store", values: ["json"], labels: ["JSON files"], changed: true };
    const words = "and keep a week of readings";
    expect(
      h.cardDrafts.change(cardId, {
        since: 0,
        ...(card?.lifecycleId ? { lifecycle: card.lifecycleId } : {}),
        answers: [picked],
        words,
      }),
    ).not.toHaveProperty("refused");

    // The first mate switches the task while its crewmate works, so the
    // switch waits for that turn to end.
    await h.supervisor.steer.steerCrewmate(taskId, "Carry on with the store.", "firstmate");
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(2));
    const asked = await h.supervisor.moves.requestMove(taskId, {
      by: "firstmate",
      model: "openai-codex/gpt-6.1-sol",
    });
    expect(asked.ok).toBe(true);
    await endTurn(crewmate, taskId);
    await vi.waitFor(() => expect(h.specs).toHaveLength(2));
    await tick();

    expect(h.tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-sol");
    expect(h.tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "firstmate",
      "your first mate switched it from claude-fable-5 to gpt-6.1-sol on Codex",
    ]);
    expect(h.supervisor.cards.snapshot().map((entry) => entry.id)).toContain(cardId);
    expect(h.supervisor.cards.shown(cardId)?.body).toBe(STORE_QUESTION);
    const draft = h.cardDrafts.read().find((entry) => entry.cardId === cardId);
    expect(draft?.answers).toEqual([picked]);
    expect(draft?.words).toBe(words);
  });
});
