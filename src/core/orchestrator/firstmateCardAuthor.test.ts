import { cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { CODEX_MODEL, setupWithFlagship } from "../../../tests/helpers/firstmateFlagship";
import { fakeClockEachTest, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { legacyCardSnapshot } from "../connection/cardCompatibility";
import type { WritingModel } from "../session/session";

// The approved card-header plan: only replacing authored content changes its attribution.
const models: (WritingModel | undefined)[] = [
  { model: "GPT-6.2 Astra", modelEffort: "medium" },
  { model: "Claude Opus 5.5" },
  undefined,
];
const panel = {
  title: "The panels plan is already in your project",
  body: "<p>Both panels pieces are planned in your project already.</p>",
  actions: [],
};
const stamp = (c: { model?: string; modelEffort?: string } | undefined) => [
  c?.model,
  c?.modelEffort,
];

function withCardStore(check: (fixture: ReturnType<typeof setup>) => void): void {
  const fixture = setup();
  const services: ReturnType<typeof fixture.make>[] = [];
  try {
    check({
      ...fixture,
      make(...args) {
        const cards = fixture.make(...args);
        services.push(cards);
        return cards;
      },
    });
  } finally {
    for (const cards of services) cards.dispose();
    fixture.db.close();
  }
}

describe("first mate card versions", () => {
  it("sends the saved model without effort to a paired desktop with a strict older decoder", () => {
    withCardStore(({ make }) => {
      const live = make();
      const id = live.addFirstmateCard(panel, undefined, models[0]);
      const card = live.get(id);
      const older = legacyCardSnapshot([card], {
        updates: true,
        ended: true,
        annotations: true,
        files: true,
        fileOrigins: true,
        through: true,
        skipped: true,
        places: true,
        liveReads: true,
        answeredByCrewmate: true,
        sent: true,
      }) as unknown[];
      const saved = cardSchema.omit({ modelEffort: true }).parse(older[0]);
      expect(saved.model).toBe("GPT-6.2 Astra");
    });
  });
  it("keeps the writing request with the content through another emit and a restart", () => {
    withCardStore(({ make, cardStore }) => {
      for (const first of models)
        for (const next of models)
          for (const changed of [false, true]) {
            const live = make();
            const id = live.addFirstmateCard(panel, undefined, first);
            const other = live.addFirstmateCard(panel, undefined, next);
            live.addFirstmateCard(
              {
                ...panel,
                id,
                ...(changed ? { body: "<p>Both panels pieces are now built.</p>" } : {}),
                reply: "Both panels are accounted for.",
              },
              undefined,
              next,
            );
            const reopened = make();
            expect(stamp(reopened.get(id))).toEqual(stamp(changed ? next : first));
            expect(stamp(reopened.get(other))).toEqual(stamp(next));
            if (changed) expect(stamp(cardStore.history(id)[0])).toEqual(stamp(first));
            const offers = cardStore.observations(id).filter((o) => o.kind === "offer");
            expect(stamp(offers[0]?.payload)).toEqual(stamp(first));
            expect(stamp(offers.at(-1)?.payload)).toEqual(stamp(changed ? next : first));
          }
    });
  });
});

// The actual tool keeps the old attachment while a named choice replaces Auto mid-turn.
describe("a first mate card during a seat change", () => {
  fakeClockEachTest();
  it("uses the request on Auto, then the new attachment, with both headers kept", async () => {
    const grok = { provider: "xai", id: "grok-4.6" };
    const f = setupWithFlagship({
      accounts: [
        { id: "acct_codex", providerId: "openai-codex", label: "Codex", enabled: true },
        { id: "acct_grok", providerId: "xai", label: "Grok", enabled: true },
      ],
      availableModels: [CODEX_MODEL, grok],
    });
    f.setHeadroom("acct_codex", 40);
    f.setHeadroom("acct_grok", 60);
    await f.agent.converse("Which project holds the panels plan?");
    const old = f.sessions[0];
    if (!old) throw new Error("Auto did not attach");
    old.writingModel = () => ({ model: "GPT-5.5", modelEffort: "medium" });
    await f.agent.applyModelSetting(grok);
    expect(f.settings.getFirstmateModel()).toEqual(grok);
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("plan", { ...panel, id: "panels-plan", answering: true });
    old.emitTurnEnd("");
    old.resolveNextPrompt();
    await tick();
    await f.agent.converse("What did the second panel add?");
    const next = f.sessions[1];
    const spec = f.specs[1];
    if (!next || !spec) throw new Error("The named model did not attach");
    next.writingModel = () => ({ model: "Grok 4.6" });
    await toolsOf([spec])
      .get("emit_card")
      ?.execute("addition", {
        ...panel,
        id: "panels-added",
        ask_id: f.tasks.capture.listAsks().at(-1)?.id,
        title: "The second panel shows recent work",
        answering: true,
      });
    expect(stamp(f.supervisor.cards.get("card-fm-panels-plan"))).toEqual(["GPT-5.5", "medium"]);
    expect(stamp(f.supervisor.cards.get("card-fm-panels-added"))).toEqual(["Grok 4.6", undefined]);
    next.emitTurnEnd("");
    next.resolveNextPrompt();
    await tick();
  });
});
