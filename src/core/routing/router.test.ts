import { modelChoiceLine } from "@shared/modelChoice";
import { STARTER_SLOTS } from "@shared/modelSlots";
import { CREW_NEAR_FLOOR_PERCENT } from "@shared/quotaSignals";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import { choiceOver } from "../../../tests/helpers/accountSelectors";
import { SpentStart } from "../orchestrator/spentStarts";
import { downgradeLine } from "../orchestrator/starts";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { AccountSelector } from "./accountRouter";
import { computerPool } from "./computerPool";
import { modelChoiceOf } from "./modelChoice";
import { ModelSlots } from "./modelSlots";
import { Router } from "./router";

const UNCLEAR: WorkShape = { kind: "unclear", kind_source: "none" };

/** The captain named a model (R0). */
function override(id: string): WorkShape {
  return { ...UNCLEAR, override_model_id: id };
}

function fakeQuota(models: unknown): QuotaService {
  return {
    latestModels: () => models,
    latest: () => undefined,
  } as unknown as QuotaService;
}

describe("Router", () => {
  it("records every decision with its reasons", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "codex",
            id: "gpt-5.5",
            label: "gpt-5.5",
            effectivePercentRemaining: 80,
          },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
    });
    const result = router.decide("task-1", "add a settings row", UNCLEAR, {
      placed: { work: [], samples: [], charges: {} },
    });
    expect(result?.choice).toEqual({ provider: "openai-codex", id: "gpt-5.5" });
    expect(result?.rule).toBe("R8");
    const row = db.prepare("SELECT * FROM routing_decisions WHERE task_id = ?").get("task-1") as {
      provider: string;
      model: string;
      bucket: string;
      rule: string;
      served: string | null;
      reasons_json: string;
    };
    expect(row.provider).toBe("openai-codex");
    expect(row.model).toBe("gpt-5.5");
    expect(row.rule).toBe("R8");
    expect(JSON.parse(row.reasons_json).join(" ")).toContain("picked codex/gpt-5.5");
  });

  it("names one offering for the settle card's crewmate fact: catalog label first, raw id as fallback (review F1)", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        {
          accountId: "acct-codex",
          accountLabel: "personal",
          providerId: "openai-codex",
          models: [{ provider: "openai-codex", id: "gpt-5.5" }],
        },
      ],
      quotaModels: () => ({
        generatedAt: "now",
        models: [{ provider: "codex", id: "gpt-5.5", label: "GPT-5.5" }],
      }),
    });
    const quota = fakeQuota({
      generatedAt: "now",
      models: [
        { provider: "codex", id: "gpt-5.5", label: "GPT-5.5", effectivePercentRemaining: 80 },
      ],
    });
    const availableModels = () => [{ provider: "openai-codex", id: "gpt-5.5" }];
    const labeled = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota,
      availableModels,
      slots,
    });
    expect(labeled.modelLabel({ provider: "openai-codex", id: "gpt-5.5" })).toBe("GPT-5.5");
    expect(labeled.modelLabel({ provider: "fm-mock", id: "mock-1" })).toBe("mock-1");
    const unlabeled = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota,
      availableModels,
    });
    expect(unlabeled.modelLabel({ provider: "openai-codex", id: "gpt-5.5" })).toBe("gpt-5.5");
  });

  it("records the tier it served beside the tier it asked for (S5)", () => {
    // The downgrade rate is the one S5 number the reasons prose could only
    // ever answer with a regex over English. The column carries it either
    // way, so "nothing fell back" is a recorded fact and not an absence.
    function routerWithSlot(slot: "high" | "medium") {
      const db = openInMemoryDatabase();
      const settings = new SettingsStore(db);
      const slots = new ModelSlots({
        settings,
        accounts: () => [
          {
            accountId: "acct-codex",
            accountLabel: "personal",
            providerId: "openai-codex",
            models: [{ provider: "openai-codex", id: "gpt-5.6-terra" }],
          },
        ],
        quotaModels: () => undefined,
      });
      slots.reconcile();
      for (const other of ["premium", "high", "medium", "low"] as const) {
        slots.setSlotMembership("openai-codex/gpt-5.6-terra", other, other === slot);
      }
      const router = new Router({
        decisions: new DecisionStore(db),
        settings,
        quota: fakeQuota({
          generatedAt: "now",
          models: [
            {
              provider: "codex",
              id: "gpt-5.6-terra",
              label: "terra",
              effectivePercentRemaining: 50,
            },
          ],
        }),
        availableModels: () => [{ provider: "openai-codex", id: "gpt-5.6-terra" }],
        slots,
      });
      return { db, router };
    }
    function decide(
      slot: "high" | "medium",
      shape: WorkShape = UNCLEAR,
    ): { bucket: string; served: string | null } {
      const { db, router } = routerWithSlot(slot);
      router.decide("task-tier", "work from its recorded shape", shape, {
        placed: { work: [], samples: [], charges: {} },
      });
      return db
        .prepare("SELECT bucket, served FROM routing_decisions WHERE task_id = ?")
        .get("task-tier") as { bucket: string; served: string | null };
    }
    // R8 asks for high. The high-slotted model serves it as asked.
    expect(decide("high")).toEqual({ bucket: "high", served: "high" });
    // The same ask with only a medium-slotted model: the ladder falls back.
    expect(decide("medium")).toEqual({ bucket: "high", served: "medium" });
    const build: WorkShape = {
      kind: "implement",
      kind_source: "classifier:test",
      basis: "FM3K-7",
      basis_verified: true,
    };
    // R4 asks medium, and only falls back to high when medium cannot serve.
    expect(decide("medium", build)).toEqual({ bucket: "medium", served: "medium" });
    expect(decide("high", build)).toEqual({ bucket: "medium", served: "high" });
    expect(decide("high", { ...build, basis_verified: false })).toEqual({
      bucket: "high",
      served: "high",
    });
  });

  it("names the withheld account that kept a task from the slot it asked for (FI3-1375)", () => {
    // A sign-out mark keeps Claude's high model out of the pool, so a high
    // ask falls to Codex's medium model while Claude's allowance is fine.
    // Only when signing in would bring the slot back is the account why.
    function decideWithOpusAt(percent: number) {
      const db = openInMemoryDatabase();
      const settings = new SettingsStore(db);
      const opus = { provider: "anthropic-claude", id: "claude-opus-5-5" };
      const terra = { provider: "openai-codex", id: "gpt-5.6-terra" };
      const slots = new ModelSlots({
        settings,
        accounts: () => [
          {
            accountId: "acct-codex",
            accountLabel: "work",
            providerId: "openai-codex",
            models: [terra],
          },
          {
            accountId: "acct-claude",
            accountLabel: "personal",
            providerId: "anthropic-claude",
            models: [opus],
          },
        ],
        quotaModels: () => undefined,
      });
      slots.reconcile();
      for (const slot of ["premium", "high", "medium", "low"] as const) {
        slots.setSlotMembership("openai-codex/gpt-5.6-terra", slot, slot === "medium");
        slots.setSlotMembership("anthropic-claude/claude-opus-5-5", slot, slot === "high");
      }
      const router = new Router({
        decisions: new DecisionStore(db),
        settings,
        quota: fakeQuota({
          generatedAt: "now",
          models: [
            { provider: "codex", id: terra.id, label: "terra", effectivePercentRemaining: 60 },
            { provider: "claude", id: opus.id, label: "opus", effectivePercentRemaining: percent },
          ],
        }),
        availableModels: () => [terra],
        slots,
        withheldModels: () => [{ ...opus, reason: "signed_out" }],
      });
      return router.decide("task-held", "tidy the hull fittings", UNCLEAR, {
        placed: { work: [], samples: [], charges: {} },
      });
    }
    expect(decideWithOpusAt(64)).toMatchObject({
      bucket: "high",
      servedBucket: "medium",
      choice: { provider: "openai-codex", id: "gpt-5.6-terra" },
      withheld: { provider: "anthropic-claude", reason: "signed_out" },
    });
    // Its allowance spent too: signing in would not serve high, so the
    // fallback is the allowance's, as before.
    const spent = decideWithOpusAt(0);
    expect(spent).toMatchObject({ bucket: "high", servedBucket: "medium" });
    expect(spent?.withheld).toBeUndefined();
  });

  // INF-11370 (INF-11366's plan, part 1, gap 8): a withheld account on a
  // computer that runs work gives the downgrade the same words as this Mac's.
  it("names a computer's signed-out account and that computer when its pool serves a lower level", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const now = Date.now();
    const opus = { provider: "anthropic-claude", id: "claude-opus-5-5" };
    const terra = { provider: "openai-codex", id: "gpt-5.6-terra" };
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        {
          accountId: "acct-codex",
          accountLabel: "work",
          providerId: "openai-codex",
          models: [terra],
        },
        {
          accountId: "acct-claude",
          accountLabel: "personal",
          providerId: "anthropic-claude",
          models: [opus],
        },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    for (const slot of ["premium", "high", "medium", "low"] as const) {
      slots.setSlotMembership("openai-codex/gpt-5.6-terra", slot, slot === "medium");
      slots.setSlotMembership("anthropic-claude/claude-opus-5-5", slot, slot === "high");
    }
    // This Mac serves Claude's high model; the work computer's own Claude sign-in is signed out.
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({ generatedAt: "now", models: [] }),
      availableModels: () => [opus, terra],
      slots,
    });
    const row = (id: string, providerId: string, extra = {}) => ({
      id,
      providerId,
      kind: "subscription_oauth" as const,
      label: id,
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 1,
      ...extra,
    });
    const signIns = {
      providers: [],
      accounts: [
        row("acct-codex", "openai-codex"),
        row("acct-claude", "anthropic-claude", {
          cutOff: { class: "signed_out", since: now - 60_000 },
        }),
      ],
      quota: null,
    };
    const pool = computerPool(
      "Kun's Mac mini",
      signIns,
      [
        { ...terra, name: "GPT-5.6 Terra" },
        { ...opus, name: "Claude Opus 5.5" },
      ],
      now,
      choiceOver("mac-mini", signIns, () => now),
    );
    const routed = router.decide("task-there", "tidy the hull fittings", UNCLEAR, {
      pool,
      placed: { work: [], samples: [], charges: {} },
    });
    expect(routed).toMatchObject({
      bucket: "high",
      servedBucket: "medium",
      choice: terra,
      withheld: { provider: "anthropic-claude", reason: "signed_out", place: "Kun's Mac mini" },
    });
    const line = downgradeLine("Hull fittings", "medium", routed!);
    expect(line).toContain("until you sign in again");
    expect(line).not.toContain("used up");
  });

  it("leads the record with the shape and the rule that chose the tier", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
    });
    const result = router.decide(
      "task-shape",
      "fix the flaky retry test",
      {
        kind: "fix",
        kind_source: "classifier:xai/grok-4.6",
        basis: "FM3K-12",
        basis_verified: true,
      },
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.bucket).toBe("medium");
    expect(result?.rule).toBe("R6");
    const row = db
      .prepare("SELECT rule, reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-shape") as { rule: string; reasons_json: string };
    expect(row.rule).toBe("R6");
    expect((JSON.parse(row.reasons_json) as string[]).slice(0, 3)).toEqual([
      "shape kind=fix (classifier:xai/grok-4.6)",
      "basis FM3K-12 verified",
      "rule R6: fix on the verified basis FM3K-12 -> medium",
    ]);
  });

  it("records a claimed basis that did not check out as unverified", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
    });
    const result = router.decide(
      "task-unverified",
      "implement the thing",
      {
        kind: "implement",
        basis: "FM3K-99",
        basis_verified: false,
      },
      { placed: { work: [], samples: [], charges: {} } },
    );
    // R3: an unverified spec never buys the cheaper tier.
    expect(result?.rule).toBe("R3");
    expect(result?.bucket).toBe("high");
    const row = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-unverified") as { reasons_json: string };
    expect(JSON.parse(row.reasons_json) as string[]).toContain("basis FM3K-99 unverified");
  });

  it("still evaluates and records a route after an older client attempts to turn routing off", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setRoutingSettings({ dynamicRouting: false, pins: [] });
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota(undefined),
      availableModels: () => [],
    });
    expect(
      router.decide("task-2", "anything", UNCLEAR, {
        placed: { work: [], samples: [], charges: {} },
      }),
    ).toMatchObject({ rule: "R8" });
    expect(db.prepare("SELECT COUNT(*) as n FROM routing_decisions").get()).toEqual({ n: 1 });
  });

  it("records the slot and capability skips in the audit trail", () => {
    // The routing_decisions row is what made the 2026-09-01 dogfood bug
    // diagnosable at all; the two new boundaries have to land in it too, or
    // "why did it not pick that model" becomes unanswerable again.
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        {
          accountId: "acct-codex",
          accountLabel: "personal",
          providerId: "openai-codex",
          models: [
            { provider: "openai-codex", id: "gpt-5.6-sol" },
            { provider: "openai-codex", id: "gpt-5.6-terra" },
          ],
        },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    slots.setSlotMembership("openai-codex/gpt-5.6-terra", "medium", true);
    slots.setSlotMembership("openai-codex/gpt-5.6-sol", "high", false);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "codex",
            id: "gpt-5.6-sol",
            label: "sol",
            effectivePercentRemaining: 90,
          },
          {
            provider: "codex",
            id: "gpt-5.6-terra",
            label: "terra",
            effectivePercentRemaining: 50,
          },
        ],
      }),
      availableModels: () => [
        { provider: "openai-codex", id: "gpt-5.6-sol" },
        { provider: "openai-codex", id: "gpt-5.6-terra" },
      ],
      slots,
      capabilityFor: () => ({ reasoning: true, input: ["text"], contextWindow: 272_000 }),
    });
    const result = router.decide(
      "task-skips",
      "investigate the race condition in the retry helper",
      UNCLEAR,
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.choice).toEqual({ provider: "openai-codex", id: "gpt-5.6-terra" });
    const row = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-skips") as { reasons_json: string };
    const reasons = JSON.parse(row.reasons_json) as string[];
    expect(reasons).toContain("1 of 2 available models have a slot");
    expect(reasons).toContain("skipped openai-codex/gpt-5.6-sol: not in a slot");
  });

  it("an exact model id override wins over the tier the table would ask for", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.6-luna", label: "luna", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [
        { provider: "openai-codex", id: "gpt-5.6-luna" },
        { provider: "openai-codex", id: "gpt-6-astra" },
      ],
    });
    const result = router.decide("task-pin", "use gpt-6-astra for this", override("gpt-6-astra"), {
      placed: { work: [], samples: [], charges: {} },
    });
    expect(result?.choice).toEqual({ provider: "openai-codex", id: "gpt-6-astra" });
    const row = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-pin") as { reasons_json: string };
    expect(JSON.parse(row.reasons_json) as string[]).toContain("pinned openai-codex/gpt-6-astra");
  });

  it("binds a provider-qualified spawn pin instead of falling through to another provider", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-6-astra", label: "Astra", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [
        { provider: "anthropic-claude", id: "claude-fable-5" },
        { provider: "github-copilot", id: "claude-fable-5" },
        { provider: "openai-codex", id: "gpt-6-astra" },
      ],
    });
    const result = router.decide(
      "task-fable-pin",
      "use Anthropic Fable for this",
      override("anthropic-claude/claude-fable-5"),
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.choice).toEqual({ provider: "anthropic-claude", id: "claude-fable-5" });
  });

  it("silently ignores an unavailable model pin but records the reason", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.6-luna", label: "luna", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.6-luna" }],
    });
    const result = router.decide(
      "task-no-pin",
      "use a model nobody offers",
      override("anthropic-claude/claude-fable-5"),
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.choice).toEqual({ provider: "openai-codex", id: "gpt-5.6-luna" });
    const row = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-no-pin") as { reasons_json: string };
    expect(JSON.parse(row.reasons_json) as string[]).toContain(
      "requested pin anthropic-claude/claude-fable-5 is not available; ignoring it",
    );
  });

  // INF-1389: Automatic places a task the captain named a model for only on
  // a computer whose routing serves it, so each preview says whether it does.
  // INF-5438 finding 5: once every account here said what it serves - the
  // last sign-in removed - an empty pool holds no model but a pin or level;
  // a pool not read yet still holds every model.
  it("holds a model on no level once this Mac's pool is read and empty, and cannot say while it is unread", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({ settings, accounts: () => [], quotaModels: () => undefined });
    let read = false;
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota(undefined),
      availableModels: () => [],
      slots,
      poolRead: () => read,
    });
    const sol = { provider: "openai-codex", id: "gpt-6.1-sol" };
    // An unread pool is not membership: the answer is unknown, so a caller defers.
    expect(router.holdsAtALevel(sol)).toBeUndefined();
    read = true;
    expect(router.holdsAtALevel(sol)).toBe(false);
  });

  // INF-5438 round 7 finding 10: with no placements of the person's own, the
  // defaults standing in leave a model out only once every account here said
  // what it serves: one account answering first is no exclusion of the rest.
  it("cannot say a model is off the defaults while an account here has not said what it serves", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({ settings, accounts: () => [], quotaModels: () => undefined });
    const sol = { provider: "openai-codex", id: "gpt-6.1-sol" };
    const terra = { provider: "openai-codex", id: "gpt-6.1-terra" };
    const available = [terra];
    let read = false;
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota(undefined),
      availableModels: () => available,
      slots,
      poolRead: () => read,
    });
    // Terra's account answered; Sol's has not.
    expect(router.holdsAtALevel(sol)).toBeUndefined();
    available.push(sol);
    read = true;
    expect(router.holdsAtALevel(sol)).toBe(true);
    // Every account answered, and none serves Sol.
    available.splice(available.indexOf(sol), 1);
    expect(router.holdsAtALevel(sol)).toBe(false);
  });

  // INF-5438 finding 11: a routing row an older app wrote before `facts.named`
  // still says whether its model was named - by its selection, then its rule.
  it("reads whether an older routing row named its model, by its selection and then its rule", () => {
    const db = openInMemoryDatabase();
    const decisions = new DecisionStore(db);
    const router = new Router({
      decisions,
      settings: new SettingsStore(db),
      quota: fakeQuota(undefined),
      availableModels: () => [],
    });
    const row = (taskId: string, rule: string, decidedBy?: "named" | "runway-order") =>
      decisions.recordRouting({
        taskId,
        provider: "openai-codex",
        model: "gpt-6.1-sol",
        bucket: "high",
        served: "high",
        rule,
        reasons: ["Use the available model for the work."],
        // As an older app wrote it: the selection, with no named flag.
        ...(decidedBy
          ? {
              facts: {
                kind: "routing-candidates" as const,
                candidates: [],
                selection: { version: 1 as const, decidedBy, floorPercent: 0, computer: "home" },
              },
            }
          : {}),
      });
    // A move to a model the captain named recorded its selection, not its rule.
    row("moved-named", "R8", "named");
    // A routed start recorded its order.
    row("routed", "R8", "runway-order");
    // A start that named its model before selections were recorded.
    row("named-start", "R0");
    expect(router.servedChoice("moved-named")?.named).toBe(true);
    expect(router.servedChoice("routed")?.named).toBe(false);
    expect(router.servedChoice("named-start")?.named).toBe(true);
  });

  it("says whether a preview serves the model the captain named", () => {
    const db = openInMemoryDatabase();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.6-luna", label: "luna", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [
        { provider: "openai-codex", id: "gpt-5.6-luna" },
        { provider: "anthropic-claude", id: "claude-fable-5" },
      ],
    });
    const placed = { placed: { work: [], samples: [], charges: {} } };
    expect(router.preview("build it", override("claude-fable-5"), placed)?.named).toEqual({
      model: "claude-fable-5",
      served: true,
      exact: false,
    });
    expect(router.preview("build it", override("claude-nobody-offers"), placed)?.named).toEqual({
      model: "claude-nobody-offers",
      served: false,
      exact: false,
    });
    expect(router.preview("build it", UNCLEAR, placed)?.named).toBeUndefined();
  });

  // Outside issue #227: a custom connection keeps its server's ids, so a model
  // named by its own id may hold a slash and must still start.
  it("serves a named model by its own id even when that id holds a slash", () => {
    const db = openInMemoryDatabase();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({ generatedAt: "now", models: [] }),
      availableModels: () => [
        { provider: "fm-custom-0123456789abcdef", id: "claude/claude-haiku-5-5" },
        { provider: "anthropic-claude", id: "claude-fable-5" },
      ],
    });
    const placed = { placed: { work: [], samples: [], charges: {} } };
    for (const name of [
      "claude/claude-haiku-5-5",
      "fm-custom-0123456789abcdef/claude/claude-haiku-5-5",
    ]) {
      const preview = router.preview("build it", override(name), placed);
      // Only the whole key is served exactly; the own id is served as that model's own id.
      expect(preview?.named).toEqual({ model: name, served: true, exact: name.startsWith("fm-") });
      expect(preview?.result.choice).toMatchObject({
        provider: "fm-custom-0123456789abcdef",
        id: "claude/claude-haiku-5-5",
      });
    }
  });

  // Outside issue #227 review. Rule: a named model resolves to the offering whose whole
  // provider/model key is the name when one is available, otherwise to one whose own id is
  // the name, whatever order the available models come in. Bounded check: every ordered list
  // of up to three distinct offerings drawn from six, against every name below.
  it("resolves a named model whole key first, then own id, for every list of up to three offerings", () => {
    const A = "fm-custom-aaaaaaaaaaaaaaaa";
    const B = "fm-custom-bbbbbbbbbbbbbbbb";
    const ids = ["m", `${A}/m`, `${B}/m`];
    const offerings = [A, B].flatMap((provider) => ids.map((id) => ({ provider, id })));
    const names = ["m", `${A}/m`, `${B}/m`, `${A}/${A}/m`, `${B}/${A}/m`, "absent"];
    const lists: (typeof offerings)[] = [[]];
    for (let size = 1; size <= 3; size += 1)
      for (const list of lists.filter((one) => one.length === size - 1))
        for (const next of offerings) if (!list.includes(next)) lists.push([...list, next]);
    expect(lists).toHaveLength(1 + 6 + 30 + 120);
    const placed = { placed: { work: [], samples: [], charges: {} } };
    // `preview` records nothing, so every list's router reads one database.
    // Two migrated databases for each of the 157 routers held about 9 GB in
    // one test worker, enough to starve a hosted Linux runner of memory.
    const db = openInMemoryDatabase();
    const decisions = new DecisionStore(db);
    const settings = new SettingsStore(db);
    for (const list of lists) {
      const router = new Router({
        decisions,
        settings,
        quota: fakeQuota({ generatedAt: "now", models: [] }),
        availableModels: () => list,
      });
      for (const name of names) {
        const preview = router.preview("build it", override(name), placed);
        const whole = list.find((model) => `${model.provider}/${model.id}` === name);
        const own = list.some((model) => model.id === name);
        const facts = JSON.stringify({ list, name });
        expect(preview?.named?.served, facts).toBe(whole !== undefined || own);
        if (whole) expect(preview?.result.choice, facts).toEqual(whole);
        else if (own) expect(preview?.result.choice?.id, facts).toBe(name);
      }
    }
  });

  // A custom connection's server may name its models provider-first
  // (anthropic-claude/claude-fable-5): a whole key still names the provider
  // it spells, as it did before own ids with a slash matched.
  it("picks a whole provider/model key over a model whose own id is that same text", () => {
    const db = openInMemoryDatabase();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({ generatedAt: "now", models: [] }),
      availableModels: () => [
        { provider: "fm-custom-0123456789abcdef", id: "anthropic-claude/claude-fable-5" },
        { provider: "anthropic-claude", id: "claude-fable-5" },
      ],
    });
    const placed = { placed: { work: [], samples: [], charges: {} } };
    expect(
      router.preview("build it", override("anthropic-claude/claude-fable-5"), placed)?.result
        .choice,
    ).toMatchObject({ provider: "anthropic-claude", id: "claude-fable-5" });
  });

  it("records a capability skip with the def's own numbers", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "codex",
            id: "gpt-5.3-codex-spark",
            label: "spark",
            effectivePercentRemaining: 90,
          },
          {
            provider: "codex",
            id: "gpt-5.6-luna",
            label: "luna",
            effectivePercentRemaining: 50,
          },
        ],
      }),
      availableModels: () => [
        { provider: "openai-codex", id: "gpt-5.3-codex-spark" },
        { provider: "openai-codex", id: "gpt-5.6-luna" },
      ],
      capabilityFor: (ref) => ({
        reasoning: true,
        input: ["text"],
        contextWindow: ref.id === "gpt-5.3-codex-spark" ? 128_000 : 272_000,
      }),
    });
    // A prompt long enough that the 128k model genuinely cannot hold it
    // (700k characters is ~175k tokens, plus the session's own headroom).
    const result = router.decide("task-context", "x".repeat(700_000), UNCLEAR, {
      placed: { work: [], samples: [], charges: {} },
    });
    expect(result?.choice).toEqual({ provider: "openai-codex", id: "gpt-5.6-luna" });
    const row = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("task-context") as { reasons_json: string };
    expect(JSON.parse(row.reasons_json) as string[]).toContain(
      "skipped openai-codex/gpt-5.3-codex-spark: the turn needs ~183k tokens and its context window is 128k",
    );
  });

  it("places a Claude-only install's chore on Claude's low model before any allowance is read (INF-2654)", () => {
    // No reading has landed: the quota service has no catalog yet, and the
    // starter map is the only slot record.
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const claude = Object.keys(STARTER_SLOTS["anthropic-claude"] ?? {}).map((id) => ({
      provider: "anthropic-claude",
      id,
    }));
    const low = Object.entries(STARTER_SLOTS["anthropic-claude"] ?? {}).find(([, slots]) =>
      slots.includes("low"),
    )?.[0];
    expect(low).toBeDefined();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota(undefined),
      availableModels: () => claude,
      slots: new ModelSlots({
        settings,
        accounts: () => [
          {
            accountId: "acct-claude",
            accountLabel: "personal",
            providerId: "anthropic-claude",
            models: claude,
          },
        ],
        quotaModels: () => undefined,
      }),
    });
    const result = router.decide(
      "task-chore",
      "tidy the rivet gauge",
      {
        kind: "chore",
        kind_source: "classifier:test",
      },
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.choice).toEqual({ provider: "anthropic-claude", id: low });
    expect(result?.servedBucket).toBeUndefined();
    expect(result?.unserveable).toBeUndefined();
  });

  // INF-8950 finding 2: a high task whose Claude allowance at high and
  // medium is spent found no model, while Claude Haiku at low had room. The
  // failed start names that cause, read from the same routing decision.
  it("names the spent allowance and the signed-in models with room when a level finds nothing", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const models = [
      { provider: "anthropic-claude", id: "claude-opus-5-5" },
      { provider: "anthropic-claude", id: "claude-haiku-5-5" },
    ];
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        {
          accountId: "acct-claude",
          accountLabel: "personal",
          providerId: "anthropic-claude",
          models,
        },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    for (const slot of ["premium", "high", "medium", "low"] as const) {
      slots.setSlotMembership(
        "anthropic-claude/claude-opus-5-5",
        slot,
        slot === "high" || slot === "medium",
      );
      slots.setSlotMembership("anthropic-claude/claude-haiku-5-5", slot, slot === "low");
    }
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "claude",
            id: "claude-opus-5-5",
            label: "Claude Opus 5.5",
            effectivePercentRemaining: 0,
          },
          {
            provider: "claude",
            id: "claude-haiku-5-5",
            label: "Claude Haiku 5.5",
            effectivePercentRemaining: 64,
          },
        ],
      }),
      availableModels: () => models,
      slots,
    });
    const result = router.decide(
      "task-1",
      "rework the sync engine",
      { ...UNCLEAR, intelligence: "high" },
      {
        placed: { work: [], samples: [], charges: {} },
      },
    );
    expect(result?.choice).toBeUndefined();
    expect(result?.spent).toEqual({
      providers: ["anthropic-claude"],
      room: [{ model: "anthropic-claude/claude-haiku-5-5", label: "Claude Haiku 5.5" }],
      withRoom: ["anthropic-claude/claude-haiku-5-5"],
    });
  });
  // INF-10658: the failed start named older Codex generations kept by name
  // only. It names models on the person's list, by their placements.
  it("names only listed models with room, the person's level nearest the spent one first", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const opus = { provider: "anthropic-claude", id: "claude-opus-5-5" };
    // GPT-5.6 Luna and Sol are older generations of GPT-6 Luna and GPT-6.2 Sol.
    const codex = ["gpt-5.6-luna", "gpt-5.6-sol", "gpt-6-luna", "gpt-6.2-astra", "gpt-6.2-sol"].map(
      (id) => ({ provider: "openai-codex", id }),
    );
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        {
          accountId: "acct-claude",
          accountLabel: "personal",
          providerId: "anthropic-claude",
          models: [opus],
        },
        {
          accountId: "acct-codex",
          accountLabel: "work",
          providerId: "openai-codex",
          models: codex,
        },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    const placed: Record<string, string> = {
      "anthropic-claude/claude-opus-5-5": "high",
      "openai-codex/gpt-6.2-astra": "premium",
      "openai-codex/gpt-6.2-sol": "low",
    };
    for (const key of [`${opus.provider}/${opus.id}`, ...codex.map((m) => `${m.provider}/${m.id}`)])
      for (const slot of ["premium", "high", "medium", "low"] as const)
        slots.setSlotMembership(key, slot, placed[key] === slot);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "claude",
            id: opus.id,
            label: "Claude Opus 5.5",
            effectivePercentRemaining: 0,
          },
          // One shared Codex reading, in the catalog's id order.
          ...codex.map((model) => ({
            provider: "codex",
            id: model.id,
            label: model.id,
            effectivePercentRemaining: 72,
          })),
        ],
      }),
      availableModels: () => [opus, ...codex],
      slots,
    });
    const result = router.decide(
      "task-1",
      "rework the sync engine",
      { ...UNCLEAR, intelligence: "high" },
      { placed: { work: [], samples: [], charges: {} } },
    );
    expect(result?.choice).toBeUndefined();
    expect(result?.spent?.room.map((model) => model.model)).toEqual([
      "openai-codex/gpt-6.2-astra",
      "openai-codex/gpt-6.2-sol",
      "openai-codex/gpt-6-luna",
    ]);
  });
  // INF-9287 F33: a custom connection with an allowance reader can be the
  // spent one, and its provider id is an internal one, so the failed start
  // names it by the label the person gave the connection.
  it("names a spent custom connection by its own label, never its internal id", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const gateway = "fm-custom-0123456789abcdef";
    const models = [{ provider: gateway, id: "big-model" }];
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        { accountId: "acct-gateway", accountLabel: "Office gateway", providerId: gateway, models },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    for (const slot of ["premium", "high", "medium", "low"] as const)
      slots.setSlotMembership(`${gateway}/big-model`, slot, slot === "high");
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: gateway, id: "big-model", label: "Big model", effectivePercentRemaining: 0 },
        ],
      }),
      availableModels: () => models,
      slots,
    });
    const result = router.decide(
      "task-1",
      "rework the sync engine",
      { ...UNCLEAR, intelligence: "high" },
      {
        placed: {
          work: [],
          samples: [],
          charges: {},
          readings: [
            {
              provider: gateway,
              label: "Office gateway",
              accountId: "acct-gateway",
              status: "ok",
              stale: false,
              windows: [],
            },
          ],
        },
      },
    );
    const spent = result?.spent;
    expect(spent?.providers).toEqual([gateway]);
    if (!spent) return;
    const failure = new SpentStart({
      deviceId: "local",
      who: "This computer",
      where: "this computer",
      bucket: "high",
      spent,
    });
    expect(failure.message).toContain("This computer's Office gateway allowance for hard tasks");
    expect(failure.message).not.toContain(gateway);
  });
});

describe("Router - reviewer placement (R9, delivery rigor phase 3)", () => {
  it("records R9 as the rule on a decision placed away from the builder's provider, and reads that provider off the record", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 80 },
          { provider: "grok", id: "grok-4.6", label: "grok", effectivePercentRemaining: 70 },
        ],
      }),
      availableModels: () => [
        { provider: "openai-codex", id: "gpt-5.5" },
        { provider: "xai", id: "grok-4.6" },
      ],
    });
    // The builder routed to codex (no slot record: everything is medium).
    const builder = router.decide("builder", "fix the meter test", UNCLEAR, {
      placed: { work: [], samples: [], charges: {} },
    });
    expect(builder?.choice?.provider).toBe("openai-codex");
    expect(router.servedProvider("builder")).toBe("openai-codex");
    expect(router.servedProvider("never-routed")).toBeUndefined();

    const review: WorkShape = {
      kind: "review",
      kind_source: "host:review",
      basis: "builder",
      basis_verified: true,
    };
    const placed = router.decide("reviewer", "review the PR", review, {
      ...{
        avoidProvider: "openai-codex",
      },
      placed: { work: [], samples: [], charges: {} },
    });
    expect(placed?.choice).toEqual({ provider: "xai", id: "grok-4.6" });
    expect(placed?.rule).toBe("R9");
    const row = db
      .prepare("SELECT rule, provider, reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("reviewer") as { rule: string; provider: string; reasons_json: string };
    expect(row.rule).toBe("R9");
    expect(row.provider).toBe("xai");
    const reasons = JSON.parse(row.reasons_json) as string[];
    // The tier row it rode on is still on the record, so the rule reads
    // top to bottom: placement, then the tier the kind routed to.
    expect(reasons.join("\n")).toContain(
      "rule R9: reviewer placement away from openai-codex; tier from rule R2: review -> high",
    );
    expect(reasons).toContain(
      "rule R9: preferred a provider other than openai-codex (the builder's) at medium",
    );
  });

  // INF-849: a started task moves off the provider that failed it, never
  // back onto it, where R9's preference would fall back.
  it("leaves a provider out entirely for a move, and finds nothing when only it serves", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    let available = [
      { provider: "github-copilot", id: "gpt-5.5" },
      { provider: "openai-codex", id: "gpt-5.5" },
    ];
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => available,
    });
    const moved = router.preview("promote the alpha", UNCLEAR, {
      ...{
        withoutProvider: "github-copilot",
      },
      placed: { work: [], samples: [], charges: {} },
    });
    expect(moved?.result.choice).toEqual({ provider: "openai-codex", id: "gpt-5.5" });
    expect(moved?.reasons).toContain("left out github-copilot, the provider the task moved off");
    available = [{ provider: "github-copilot", id: "gpt-5.5" }];
    expect(
      router.preview("promote the alpha", UNCLEAR, {
        ...{ withoutProvider: "github-copilot" },
        placed: { work: [], samples: [], charges: {} },
      })?.result.choice,
    ).toBeUndefined();
  });

  it("routes work to a restored Antigravity account, but never an unsafe data reader", () => {
    // INF-7957's approved plan restores Antigravity crewmates; a reader's
    // session must be fenced (docs/agents-reach.md), which the program's own
    // tools cannot be, so a reader finds nothing when only Antigravity serves.
    const db = openInMemoryDatabase();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "antigravity",
            id: "gemini-3-pro",
            label: "Gemini 3 Pro",
            effectivePercentRemaining: 90,
          },
        ],
      }),
      availableModels: () => [{ provider: "google-antigravity", id: "gemini-3-pro" }],
    });
    const placed = { work: [], samples: [], charges: {} };
    expect(router.preview("summarize the notes", UNCLEAR, { placed })?.result.choice).toEqual({
      provider: "google-antigravity",
      id: "gemini-3-pro",
    });
    expect(
      router.preview("summarize the notes", { ...UNCLEAR, unsafe_data_reader: true }, { placed })
        ?.result.choice,
    ).toBeUndefined();
  });

  it("routes a task among the pool it is given - another computer's own sign-ins - and never this Mac's", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    // This Mac is signed in to Codex alone, with allowance to spare.
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 90 },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
    });
    const pool = {
      available: [{ provider: "anthropic-claude", id: "claude-sonnet-5-5" }],
      catalog: [{ provider: "claude", id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }],
      note: "Mac mini's own sign-ins (anthropic-claude): 1 model",
    };
    const there = router.decide("placed", "add a settings row", UNCLEAR, {
      ...{ pool },
      placed: { work: [], samples: [], charges: {} },
    });
    expect(there?.choice).toEqual({ provider: "anthropic-claude", id: "claude-sonnet-5-5" });
    const row = db
      .prepare("SELECT provider, model, reasons_json FROM routing_decisions WHERE task_id = ?")
      .get("placed") as { provider: string; model: string; reasons_json: string };
    expect(row).toMatchObject({ provider: "anthropic-claude", model: "claude-sonnet-5-5" });
    expect(JSON.parse(row.reasons_json)).toContain(
      "routed among Mac mini's own sign-ins (anthropic-claude): 1 model",
    );
    settings.setRoutingSettings({
      ...settings.getRoutingSettings(),
      pins: [{ provider: "codex", id: "gpt-5.5" }],
    });
    expect(
      router.decide("pinned", "add a settings row", UNCLEAR, {
        ...{ pool },
        placed: { work: [], samples: [], charges: {} },
      })?.choice,
    ).toEqual({
      provider: "anthropic-claude",
      id: "claude-sonnet-5-5",
    });
    // A computer signed in to nothing serves nothing, rather than this Mac's model.
    const empty = router.decide("bare", "add a settings row", UNCLEAR, {
      ...{
        pool: { available: [], catalog: [], note: "Mac mini's own sign-ins (none): 0 models" },
      },
      placed: { work: [], samples: [], charges: {} },
    });
    expect(empty?.choice).toBeUndefined();
    expect(
      router.decide("here", "add a settings row", UNCLEAR, {
        placed: { work: [], samples: [], charges: {} },
      })?.choice,
    ).toEqual({
      provider: "openai-codex",
      id: "gpt-5.5",
    });
  });

  // INF-4275: a computer's spent allowance offers its own run-out card, naming that computer.
  it("names the spent providers of a computer's own sign-ins, and that computer, once the decision is committed", () => {
    const db = openInMemoryDatabase();
    const spent: [string[], string | undefined][] = [];
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 90 },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
      onSpentAt: (providers, deviceId) => spent.push([providers, deviceId]),
    });
    const pool = {
      available: [{ provider: "openai-codex", id: "gpt-5.5" }],
      catalog: [
        { provider: "codex", id: "gpt-5.5", label: "gpt-5.5", effectivePercentRemaining: 0 },
      ],
      note: "Mac mini's own sign-ins (openai-codex): 1 model",
      deviceId: "mini",
    };
    const prepared = { pool, placed: { work: [], samples: [], charges: {} } };
    // The first mate asked for medium, the only level that model sits at.
    const shape: WorkShape = { ...UNCLEAR, intelligence: "medium" };
    expect(router.preview("add a settings row", shape, prepared)?.result.choice).toBeUndefined();
    expect(spent).toEqual([]);
    router.decide("placed", "add a settings row", shape, prepared);
    expect(spent).toEqual([[["openai-codex"], "mini"]]);
  });

  // INF-5478's plan, piece 2: a crew task kept going on credits is work that
  // waits on a spent allowance, so a saved reset is weighed then; credits serve it until the reset lands.
  it("names the provider a committed decision keeps going on credits, only once committed", () => {
    const db = openInMemoryDatabase();
    const credits: [string[], string | undefined][] = [];
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "codex",
            id: "gpt-5.5",
            label: "gpt-5.5",
            effectivePercentRemaining: 0,
            onCredits: true,
          },
        ],
      }),
      availableModels: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
      onCreditsAt: (providers, deviceId) => credits.push([providers, deviceId]),
    });
    const shape: WorkShape = { ...UNCLEAR, intelligence: "medium" };
    const prepared = { placed: { work: [], samples: [], charges: {} } };
    expect(router.preview("add a settings row", shape, prepared)?.result.choice).toEqual({
      provider: "openai-codex",
      id: "gpt-5.5",
    });
    expect(credits).toEqual([]);
    router.decide("here", "add a settings row", shape, prepared);
    expect(credits).toEqual([[["openai-codex"], undefined]]);
  });

  // INF-443 piece 2: the captain asked why so many tasks went to one
  // provider whose allowance was tight; the record must show every
  // candidate's score and reading, the 0% ones the router skips included.
  it("saves every candidate's score and reading with the decision, skipped ones too", () => {
    const db = openInMemoryDatabase();
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          {
            provider: "grok",
            id: "grok-4.6",
            label: "Grok 4.6",
            effectivePercentRemaining: 12,
            paceStatus: "ahead",
            spendPriority: 3.5,
          },
          {
            provider: "codex",
            id: "gpt-5.5",
            label: "gpt-5.5",
            effectivePercentRemaining: 80,
            paceStatus: "on_pace",
            spendPriority: 0.4,
          },
          { provider: "claude", id: "opus", label: "Opus", effectivePercentRemaining: 0 },
        ],
      }),
      availableModels: () => [
        { provider: "xai", id: "grok-4.6" },
        { provider: "openai-codex", id: "gpt-5.5" },
        { provider: "anthropic-claude", id: "opus" },
      ],
    });
    router.decide("task-1", "add a settings row", UNCLEAR, {
      placed: { work: [], samples: [], charges: {} },
    });
    const row = db
      .prepare("SELECT facts_json FROM decisions WHERE kind = 'routing' AND task_id = ?")
      .get("task-1") as { facts_json: string };
    expect(JSON.parse(row.facts_json)).toEqual({
      kind: "routing-candidates",
      candidates: [
        {
          provider: "xai",
          model: "grok-4.6",
          percentRemaining: 12,
          pace: "ahead",
          spendPriority: 3.5,
          band: "conserve",
          status: "picked at medium",
          // INF-11730: the levels it is placed at and what became of it.
          levels: ["medium"],
          outcome: "chosen",
        },
        {
          provider: "openai-codex",
          model: "gpt-5.5",
          percentRemaining: 80,
          pace: "on_pace",
          spendPriority: 0.4,
          band: "conserve",
          status: "eligible at medium",
          // INF-11730: the levels it is placed at and what became of it.
          levels: ["medium"],
          outcome: "could-take",
        },
        {
          provider: "anthropic-claude",
          model: "opus",
          percentRemaining: 0,
          band: "near_floor",
          status: "skipped: exhausted at medium",
          // INF-11730: the levels it is placed at and what became of it.
          levels: ["medium"],
          outcome: "used-up",
        },
      ],
      // INF-1714: how the choice was made, under which near-floor, for which computer.
      selection: {
        version: 1,
        decidedBy: "spend-priority",
        floorPercent: CREW_NEAR_FLOOR_PERCENT,
        computer: "home",
      },
    });
  });

  // INF-3782: a person placed two custom connection models in high and the
  // first listed one won every start. They take turns, read from the saved
  // routing record, so a restart continues the turn and a preview, which
  // writes nothing, never advances it.
  describe("models no allowance is read for take turns (INF-3782)", () => {
    const custom = "fm-custom-0123456789abcdef";
    const opus = { provider: custom, id: "opus-5.5" };
    const sol = { provider: custom, id: "gpt-sol-6.1" };
    const placed = { placed: { work: [], samples: [], charges: {} } };

    function world(place: boolean) {
      const db = openInMemoryDatabase();
      const settings = new SettingsStore(db);
      const slots = new ModelSlots({
        settings,
        accounts: () => [
          {
            accountId: "acct-custom",
            accountLabel: "my connection",
            providerId: custom,
            models: [opus, sol],
          },
        ],
        quotaModels: () => undefined,
      });
      slots.reconcile();
      if (place) {
        for (const ref of [opus, sol]) slots.setSlotMembership(`${custom}/${ref.id}`, "high", true);
      }
      const router = () =>
        new Router({
          decisions: new DecisionStore(db),
          settings,
          quota: fakeQuota({ generatedAt: "now", models: [] }),
          availableModels: () => [opus, sol],
          slots,
        });
      return { db, router };
    }

    it("alternates starts, keeps a preview's answer and continues after a restart", () => {
      const { db, router } = world(true);
      const first = router();
      expect(first.decide("task-1", "build it", UNCLEAR, placed)?.choice).toEqual(opus);
      expect(first.preview("build it", UNCLEAR, placed)?.result.choice).toEqual(sol);
      expect(first.preview("build it", UNCLEAR, placed)?.result.choice).toEqual(sol);
      expect(first.decide("task-2", "build it", UNCLEAR, placed)?.choice).toEqual(sol);
      // A fresh Router over the same saved record is a restart of the app.
      expect(router().decide("task-3", "build it", UNCLEAR, placed)?.choice).toEqual(opus);

      const choice = modelChoiceOf(
        { id: "task-2", model: `${custom}/gpt-sol-6.1` },
        new DecisionStore(db),
      );
      expect(choice?.turns).toBe(true);
      expect(choice?.decidedBy).toBe("runway-order");
      expect(choice?.candidates.map((candidate) => [candidate.model, candidate.picked])).toEqual([
        [`${custom}/opus-5.5`, false],
        [`${custom}/gpt-sol-6.1`, true],
      ]);
      expect(
        modelChoiceLine(
          choice ?? { decidedBy: "band", floorPercent: 0, candidates: [] },
          (model) => model,
        ),
      ).toBe(
        "No allowance is read for these models, so they take turns; it was the one picked least recently.",
      );
    });

    it("keeps today's order among models the app placed only as a fallback", () => {
      // Only OpenRouter signed in, none of its models placed or listed: the
      // slot record's fallback puts each at medium, and they never rotate.
      const db = openInMemoryDatabase();
      const settings = new SettingsStore(db);
      const models = [
        { provider: "openrouter", id: "some/experimental-model" },
        { provider: "openrouter", id: "other/experimental-model" },
      ];
      const router = new Router({
        decisions: new DecisionStore(db),
        settings,
        quota: fakeQuota({ generatedAt: "now", models: [] }),
        availableModels: () => models,
        slots: new ModelSlots({ settings, accounts: () => [], quotaModels: () => undefined }),
      });
      for (const task of ["task-1", "task-2", "task-3"]) {
        expect(router.decide(task, "build it", UNCLEAR, placed)?.choice).toEqual(models[0]);
      }
    });

    it("counts a named model's start as its turn", () => {
      const { router } = world(true);
      const named = router().decide("task-1", "build it", override("opus-5.5"), placed);
      expect(named?.choice).toEqual(opus);
      expect(router().decide("task-2", "build it", UNCLEAR, placed)?.choice).toEqual(sol);
    });
  });
});

// The captain's account Use on ask (docs/subscriptions-tab.md, "Use on"): a
// task's wait names Use on only when Use on alone keeps from it the model it
// names, matched as its pin is matched, or every model where it runs.
describe("Use on alone keeping a task's models", () => {
  const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
  const GPT = { provider: "openai-codex", id: "gpt-5.5" };
  function routerWith(blocked: readonly string[]) {
    const db = openInMemoryDatabase();
    return new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "claude", id: OPUS.id, label: "opus", effectivePercentRemaining: 80 },
          { provider: "codex", id: GPT.id, label: "gpt-5.5", effectivePercentRemaining: 80 },
        ],
      }),
      availableModels: () => [OPUS, GPT],
      servesProject: (provider) => !blocked.includes(provider),
    });
  }
  const decide = (router: Router, shape: WorkShape) =>
    router.decide("task-1", "trim the log", shape, {
      taskId: "task-1",
      placed: { work: [], samples: [], charges: {} },
    });

  it("blames Use on for a bare or provider-named model only it keeps out, even with another provider allowed", () => {
    const router = routerWith(["anthropic-claude"]);
    expect(decide(router, override(OPUS.id))?.useOnOnly).toBe(true);
    expect(decide(router, override(`${OPUS.provider}/${OPUS.id}`))?.useOnOnly).toBe(true);
    // Another provider still serves the task, so Use on is not what leaves it nothing.
    const automatic = decide(router, UNCLEAR);
    expect(automatic?.choice).toEqual(GPT);
    expect(automatic?.useOnOnly).toBeUndefined();
  });

  it("never blames Use on for a model nothing here offers, nor while the model's provider is allowed", () => {
    const blocked = routerWith(["anthropic-claude", "openai-codex"]);
    expect(decide(blocked, override("moonshot/kimi-k3"))?.useOnOnly).toBeUndefined();
    expect(
      decide(blocked, override("anthropic-claude/claude-nonesuch"))?.useOnOnly,
    ).toBeUndefined();
    expect(decide(blocked, UNCLEAR)?.useOnOnly).toBe(true);
    const open = routerWith([]);
    expect(decide(open, override(OPUS.id))?.useOnOnly).toBeUndefined();
    expect(decide(open, UNCLEAR)?.useOnOnly).toBeUndefined();
  });

  // The model, not only its provider, through Router's own callback and the real selector:
  // a model only a left-out account lists is kept from the task while an allowed sibling
  // serves another, and the evaluation reads each account's model list once.
  it("keeps from a task a model only a left-out account serves, reading the model lists once", () => {
    const SOL = { provider: "openai-codex", id: "gpt-6.1-sol" };
    let reads = 0;
    const db = openInMemoryDatabase();
    const accounts = new AccountSelector({
      pool: {
        list: (providerId?: string) =>
          providerId === undefined || providerId === "openai-codex"
            ? ["seat", "max"].map((id) => ({
                id,
                providerId: "openai-codex",
                label: id,
                enabled: true,
              }))
            : [],
        pinnedAccount: () => undefined,
        connectedSync: () => true,
        withheldReason: () => undefined,
        markSelected: () => {},
        limitedToSync: (accountId) => (accountId === "seat" ? ["project-acme"] : undefined),
      },
      quota: { latest: () => undefined },
      accountModels: () => {
        reads += 1;
        return [
          { accountId: "seat", models: [SOL] },
          { accountId: "max", models: [GPT] },
        ];
      },
      flagshipAccountId: () => null,
      decisions: new DecisionStore(db),
      projectOf: () => "project-other",
    });
    const router = new Router({
      decisions: new DecisionStore(db),
      settings: new SettingsStore(db),
      quota: fakeQuota({
        generatedAt: "now",
        models: [
          { provider: "codex", id: GPT.id, label: "gpt-5.5", effectivePercentRemaining: 80 },
          { provider: "codex", id: SOL.id, label: "sol", effectivePercentRemaining: 90 },
        ],
      }),
      availableModels: () => [GPT, SOL],
      servesProject: (provider, taskId, modelId, placed) =>
        accounts.servesProject(provider, taskId, modelId, placed),
    });
    expect(decide(router, override(SOL.id))?.useOnOnly).toBe(true);
    expect(reads).toBe(1);
    const automatic = decide(router, UNCLEAR);
    expect(automatic?.choice).toEqual(GPT);
    expect(automatic?.useOnOnly).toBeUndefined();
  });

  // The record's model menu (docs/task-record.md, "The model menu"): a model
  // placed in Settings that Use on keeps from a task on another computer
  // reads as the person's settings, not as a missing sign-in.
  it("gives the model menu's settings reason to a model Use on leaves out of a computer's pool", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({
      settings,
      accounts: () => [
        { accountId: "a-claude", accountLabel: "work", providerId: OPUS.provider, models: [OPUS] },
        { accountId: "a-codex", accountLabel: "personal", providerId: GPT.provider, models: [GPT] },
      ],
      quotaModels: () => undefined,
    });
    slots.reconcile();
    slots.setSlotMembership(`${OPUS.provider}/${OPUS.id}`, "high", true);
    slots.setSlotMembership(`${GPT.provider}/${GPT.id}`, "high", true);
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: fakeQuota({ generatedAt: "now", models: [] }),
      availableModels: () => [],
      slots,
    });
    const there = (leftOut: (typeof OPUS)[]) =>
      router
        .switchModels("trim the log", UNCLEAR, {
          taskId: "task-1",
          pool: { available: [GPT], catalog: [], note: "the Mac mini's sign-ins", leftOut },
          placed: { work: [], samples: [], charges: {} },
        })
        .find(({ ref }) => ref.id === OPUS.id)?.miss;
    expect(there([OPUS])).toBe("kept");
    expect(there([])).toBe("unserved");
  });

  it("reads what a computer's pool says Use on alone keeps out there", () => {
    const there = (leftOut: (typeof OPUS)[]) =>
      routerWith([]).decide("task-1", "trim the log", override(OPUS.id), {
        taskId: "task-1",
        pool: { available: [GPT], catalog: [], note: "the Mac mini's sign-ins", leftOut },
        placed: { work: [], samples: [], charges: {} },
      });
    expect(there([OPUS])?.useOnOnly).toBe(true);
    expect(there([])?.useOnOnly).toBeUndefined();
  });
});
