import type { QuotaService } from "../../src/core/quota/quotaService";
import type { ModelSlots } from "../../src/core/routing/modelSlots";
import { Router } from "../../src/core/routing/router";
import type { PiModelRef } from "../../src/core/routing/routingEngine";
import type { DecisionStore } from "../../src/core/storage/decisionStore";
import type { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import type { TaskService } from "../../src/core/tasks/taskService";
import type { Slot } from "../../src/shared/modelSlots";
import type { CatalogModelView } from "../../src/shared/quota";
import type { WorkShape } from "../../src/shared/routingPolicy";
import { starterFor } from "./starters";

/**
 * Three routing decisions shaped like real rows of a person's record
 * (INF-11730's plan card, exported read-only by INF-11739): the levels each
 * model sat at and the readings it was ranked on, routed again through the
 * real router so the record saves what a decision saves today.
 *
 * - `fixOneHard` (INF-11731): a fix not yet reproduced asks for Hard, where
 *   Claude's Opus is the only model placed, and four offered models sit at
 *   no level.
 * - `reviewFell` (INF-9296): a review asks for Hard; Opus, placed at Hard
 *   and Normal, has used up its allowance, so the review falls to Normal and
 *   Antigravity's Gemini, which has no reading.
 * - `lookupOutlook` (INF-11696): a lookup at Simple, where Claude's Sonnet
 *   and Codex's Sol share an outlook and Sonnet's allowance is the likelier
 *   to go unused.
 */
// Each model is read from the starter table by the level it starts at, so
// the records follow the catalog; where a record places it is the record's.
const claude = (slot: Slot) => ({
  provider: "anthropic-claude",
  id: starterFor("anthropic-claude", slot),
});
const codex = (slot: Slot) => ({ provider: "openai-codex", id: starterFor("openai-codex", slot) });
const OPUS = claude("high");
const SONNET = claude("medium");
const FABLE = claude("premium");
const HAIKU = claude("low");
const SOL = codex("high");
const ASTRA = codex("premium");
const TERRA = codex("medium");
const LUNA = codex("low");
const NEON = { provider: "google-antigravity", id: starterFor("google-antigravity", "medium") };

type Placed = PiModelRef & { slots: Slot[] };

export type ModelWhyRecord = {
  id: string;
  title: string;
  shape: WorkShape;
  /** The models offered, each with the levels a person placed it at. */
  offered: Placed[];
  catalog: CatalogModelView[];
  /** The model the decision chose, which the crewmate is dispatched on. */
  chosen: PiModelRef;
};

function claudeRow(id: string, percent: number, spendPriority: number): CatalogModelView {
  return {
    provider: "claude",
    id,
    label: "Claude",
    effectivePercentRemaining: percent,
    spendPriority,
    lastsThroughReset: false,
  };
}

function codexRow(id: string, percent: number, spendPriority: number): CatalogModelView {
  return {
    provider: "codex",
    id,
    label: "Codex",
    effectivePercentRemaining: percent,
    spendPriority,
    lastsThroughReset: false,
  };
}

export const MODEL_WHY_RECORDS = {
  fixOneHard: {
    id: "why-fix-one-hard",
    title: "Fix the stuck merge queue",
    shape: { kind: "fix" },
    offered: [
      { ...OPUS, slots: ["high"] },
      { ...SONNET, slots: ["low"] },
      { ...FABLE, slots: ["premium"] },
      { ...SOL, slots: ["low"] },
      { ...ASTRA, slots: ["medium"] },
      { ...HAIKU, slots: [] },
      { ...TERRA, slots: [] },
      { ...LUNA, slots: [] },
      { ...NEON, slots: [] },
    ],
    catalog: [
      claudeRow(FABLE.id, 20, -0.808),
      claudeRow(OPUS.id, 20, -2.947),
      claudeRow(SONNET.id, 20, -2.947),
      codexRow(SOL.id, 88, -3.563),
      codexRow(ASTRA.id, 88, -3.563),
    ],
    chosen: OPUS,
  },
  reviewFell: {
    id: "why-review-fell",
    title: "Review the routing ledger change",
    shape: { kind: "review" },
    offered: [
      { ...OPUS, slots: ["high", "medium"] },
      { ...NEON, slots: ["medium"] },
      { ...SONNET, slots: ["low"] },
      { ...SOL, slots: ["low"] },
      { ...FABLE, slots: ["premium"] },
      { ...ASTRA, slots: ["premium"] },
      { ...HAIKU, slots: [] },
      { ...TERRA, slots: [] },
    ],
    catalog: [
      claudeRow(FABLE.id, 0, 8.566),
      claudeRow(OPUS.id, 0, -1.037),
      claudeRow(SONNET.id, 0, -1.037),
      codexRow(ASTRA.id, 48, -1.984),
      codexRow(SOL.id, 48, -1.984),
      { provider: "antigravity", id: NEON.id, label: "Antigravity" },
    ],
    chosen: NEON,
  },
  lookupOutlook: {
    id: "why-lookup-outlook",
    title: "Explain how placed work is counted",
    shape: { kind: "retrieval" },
    offered: [
      { ...OPUS, slots: ["high"] },
      { ...SONNET, slots: ["low"] },
      { ...FABLE, slots: ["premium"] },
      { ...SOL, slots: ["low"] },
      { ...ASTRA, slots: ["medium"] },
      { ...HAIKU, slots: [] },
      { ...TERRA, slots: [] },
    ],
    catalog: [
      claudeRow(FABLE.id, 20, -0.807),
      claudeRow(OPUS.id, 20, -2.945),
      claudeRow(SONNET.id, 20, -2.945),
      codexRow(SOL.id, 88, -3.469),
      codexRow(ASTRA.id, 88, -3.469),
    ],
    chosen: SONNET,
  },
} satisfies Record<string, ModelWhyRecord>;

/** A slot record holding exactly the record's placements, as a person's own. */
function slotsOf(record: ModelWhyRecord): ModelSlots {
  const key = (ref: PiModelRef) => `${ref.provider}/${ref.id}`;
  const placed = new Map(record.offered.map((model) => [key(model), model.slots]));
  return {
    routable: (available: PiModelRef[]) => {
      const models = available.flatMap((ref) =>
        (placed.get(key(ref)) ?? []).map((slot) => ({ ...ref, slot })),
      );
      return {
        models,
        placed: true,
        rung: "placed",
        note: `${new Set(models.map(key)).size} of ${available.length} available models have a slot`,
      };
    },
    slotsOf: (ref: PiModelRef) => placed.get(key(ref)) ?? [],
    reasoningChoice: () => undefined,
    listedAmong: () => new Set<string>(),
  } as unknown as ModelSlots;
}

/**
 * Routes one record through the real router over its readings and levels,
 * then dispatches and closes the task on the model it chose; returns the
 * choice so a caller can check it is the one the real row made.
 */
export function routeModelWhyRecord(
  record: ModelWhyRecord,
  stores: { tasks: TaskService; decisions: DecisionStore; settings: SettingsStore },
  accountOf: (provider: string) => string,
): PiModelRef | undefined {
  const router = new Router({
    decisions: stores.decisions,
    settings: stores.settings,
    quota: {
      latestModels: () => ({ generatedAt: new Date().toISOString(), models: record.catalog }),
      latest: () => undefined,
    } as unknown as QuotaService,
    availableModels: () => record.offered.map(({ provider, id }) => ({ provider, id })),
    slots: slotsOf(record),
  });
  seedTask(stores.tasks, {
    id: record.id,
    title: record.title,
    status: "queued",
    shape: record.shape,
  });
  const routed = router.decide(record.id, record.title, record.shape, {
    placed: { work: [], samples: [], charges: {} },
  });
  const choice = routed?.choice;
  if (!choice) return undefined;
  stores.tasks.starts.dispatch(record.id, {
    workspace: { repoDir: "", worktreeDir: "", branch: "" },
    accountId: accountOf(choice.provider),
    assignee: "crewmate",
    model: choice,
  });
  stores.tasks.close(record.id, { status: "done", reason: "settled", actor: "host" });
  return choice;
}
