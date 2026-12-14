import type { ModelsCatalogView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_WITH_OLDER,
  ANTIGRAVITY_WITHOUT_STARTERS,
  takeAntigravityStartersOut,
} from "../../../tests/fixtures/antigravity/offeredModels";
import {
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { type AccountModels, ModelSlots } from "../routing/modelSlots";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";

// The captain's words on the approved plan: "tell first mate how many models
// are in the off list but is still usable, and give first mate a way to see
// the full list when needed".

const codex: AccountModels = {
  accountId: "acct-codex",
  accountLabel: "personal",
  providerId: "openai-codex",
  models: [
    { provider: "openai-codex", id: "gpt-6-astra" },
    { provider: "openai-codex", id: "gpt-6.1-sol" },
  ],
};
const custom: AccountModels = {
  accountId: "acct-custom",
  accountLabel: "personal",
  providerId: "fm-mock",
  models: [{ provider: "fm-mock", id: "mock-1" }],
};
const catalog: ModelsCatalogView = {
  generatedAt: "now",
  models: [
    { provider: "codex", id: "gpt-6-astra", label: "GPT 6 Astra" },
    { provider: "codex", id: "gpt-6.1-sol", label: "GPT 6.1 Sol" },
  ],
};

/** The first mate wired to a real slot record, as the home wires it. */
function firstmateOver(accounts: AccountModels[], { seed }: { seed: boolean }) {
  const slots = new ModelSlots({
    settings: new SettingsStore(openInMemoryDatabase()),
    accounts: () => accounts,
    quotaModels: () => catalog,
  });
  // Seeding places the starter rows; Antigravity's go back out, so only Codex's stay.
  if (seed) {
    slots.reconcile();
    takeAntigravityStartersOut(slots);
  }
  const available = () => accounts.flatMap((account) => account.models);
  return setup({
    availableModels: available,
    quotaModels: () => catalog,
    slotsOf: (ref) => slots.slotsOf(ref),
    listedModels: () => slots.listedOf(available()),
    offeredModels: () => slots.view(),
    routingRung: () => slots.routable(available()).rung,
  });
}

async function modelList(accounts: AccountModels[], seed: boolean): Promise<string> {
  const { agent, session } = firstmateOver(accounts, { seed });
  await agent.converse("run this on Neon");
  const section = decodeContext(session.prompts[0] as string).models_by_intelligence_bucket;
  session.resolveNextPrompt();
  await tick();
  return String(section);
}

describe("the model list's off models", () => {
  fakeClockEachTest();

  it("counts the off models per provider, listed and by-name, under the placed ones, with no rows of theirs", async () => {
    const list = await modelList([codex, ANTIGRAVITY_WITH_OLDER], true);
    expect(list).toContain('openai-codex/gpt-6.1-sol "GPT 6.1 Sol" (Codex)');
    expect(list).toContain(
      "off, run only when named: 4 on Antigravity - app_state read models.offered lists their keys and names",
    );
    expect(list).not.toContain("gemini");
  });

  it("says routing uses every listed model at medium when nothing is placed", async () => {
    // No starter-map row among these, so routing falls past the starter rung to the listed one.
    // A custom provider answers the first mate, which Antigravity never serves; it has no starter row either.
    const list = await modelList([custom, ANTIGRAVITY_WITHOUT_STARTERS], false);
    expect(list).toContain("none placed");
    expect(list).toContain(
      "nothing placed, so automatic routing uses every listed model at medium (Normal); all offered also run when named: 1 on Antigravity, 1 on fm-mock - app_state read models.offered lists their keys and names",
    );
  });
});
