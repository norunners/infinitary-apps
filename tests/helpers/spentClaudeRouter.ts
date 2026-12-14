import type { QuotaService } from "@core/quota/quotaService";
import type { ModelSlots } from "@core/routing/modelSlots";
import { Router } from "@core/routing/router";
import type { AppDatabase } from "@core/storage/db";
import { DecisionStore } from "@core/storage/decisionStore";
import { SettingsStore } from "@core/storage/settingsStore";
import type { CatalogModelView } from "@shared/quota";

export const opus = { provider: "anthropic-claude", id: "claude-opus-5-5" };
export const haiku = { provider: "anthropic-claude", id: "claude-haiku-5-5" };

/** The Claude reading: Opus's reset, and what Opus and Haiku have left (Opus 0, Haiku 64 unless set). */
export type SpentReading = {
  resetsAtMs: number | undefined;
  haikuLeft?: number;
  opusLeft?: number;
  /** Other Claude models at low with an allowance of their own and room, ranked before Haiku. */
  more?: { id: string; label: string }[];
  /** Whether Use on leaves the task an account serving the model; every account is on All projects when unset. */
  servesProject?: (taskId: string | undefined, modelId: string | undefined) => boolean;
};

/**
 * This Mac's sign-in to Claude: Opus at high and medium with its allowance
 * spent until `resetsAtMs`, and Haiku at low with room. A high task's ladder
 * reaches medium and stops there, so no model takes it. The reading is read
 * at each routing, so a test can spend or refill an allowance part way.
 */
export function spentClaudeRouter(db: AppDatabase, reading: SpentReading) {
  const more = () => reading.more ?? [];
  const slots = (): Record<string, string[]> => ({
    [`${opus.provider}/${opus.id}`]: ["high", "medium"],
    [`${haiku.provider}/${haiku.id}`]: ["low"],
    ...Object.fromEntries(more().map((model) => [`${haiku.provider}/${model.id}`, ["low"]])),
  });
  const slotsOf = (model: { provider: string; id: string }) =>
    slots()[`${model.provider}/${model.id}`] ?? [];
  // The ranked row as the placed-work ranking leaves it, with the reading's reset.
  const opusRow = {
    provider: "claude",
    id: opus.id,
    label: "Claude Opus 5.5",
    get effectivePercentRemaining() {
      return reading.opusLeft ?? 0;
    },
    get resetsAtMs() {
      return reading.resetsAtMs;
    },
  };
  const haikuRow = {
    provider: "claude",
    id: haiku.id,
    label: "Claude Haiku 5.5",
    get effectivePercentRemaining() {
      return reading.haikuLeft ?? 64;
    },
  };
  const catalog = () =>
    [
      opusRow,
      ...more().map((model) => ({ ...model, provider: "claude", effectivePercentRemaining: 50 })),
      haikuRow,
    ] as CatalogModelView[];
  return new Router({
    settings: new SettingsStore(db),
    decisions: new DecisionStore(db),
    quota: {
      latestModels: () => ({ generatedAt: "now", models: catalog() }),
      latest: () => undefined,
    } as unknown as QuotaService,
    availableModels: () => [
      opus,
      ...more().map(({ id }) => ({ provider: haiku.provider, id })),
      haiku,
    ],
    servesProject: (_provider, taskId, modelId) => reading.servesProject?.(taskId, modelId) ?? true,
    slots: {
      routable: (available: { provider: string; id: string }[]) => ({
        models: available.flatMap((model) => slotsOf(model).map((slot) => ({ ...model, slot }))),
        note: "",
      }),
      slotsOf,
      listedAmong: (served: { provider: string; id: string }[]) =>
        new Set(served.map((model) => `${model.provider}/${model.id}`)),
      namedSlots: (named: string) => slots()[named] ?? [],
      reasoningChoice: () => undefined,
      nameOf: () => undefined,
    } as unknown as ModelSlots,
  });
}
