import type { AccountView } from "@shared/accounts";
import type { QuotaProviderView } from "@shared/quota";
import type { WorkShape } from "@shared/routingPolicy";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choiceOver } from "../../../tests/helpers/accountSelectors";
import { noModelThere, spentStartOf } from "../orchestrator/spentStarts";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { computerPool } from "./computerPool";
import { ModelSlots } from "./modelSlots";
import { PlacedWorkScores } from "./placedWork";
import { Router } from "./router";

// The Dec 8 session audit, finding 4: a computer that runs work held its Claude sign-in as spent
// until 1:00 PM after a refusal, while its own reading of that account still showed room. Starts
// there said "has no subscription of its own ... Sign it in" 13 times, where this Mac says the
// allowance is spent. A spent sign-in there is one fact, the account's standing hold, and a start
// it stops names it on every computer.

const NOW = Date.parse("2026-12-08T16:34:00Z");
const RESET = Date.parse("2026-12-08T21:00:00Z");
const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const SOL = { provider: "openai-codex", id: "gpt-6.2-sol" };

function account(id: string, providerId: string, cutOff?: AccountView["cutOff"]): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: id,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...(cutOff ? { cutOff } : {}),
  };
}

function reading(provider: string, accountId: string, left: number): QuotaProviderView {
  return {
    provider,
    label: provider,
    accountId,
    accountLabel: accountId,
    status: "ok",
    stale: false,
    windows: [{ id: "five_hour", label: "5 hours", percentRemaining: left, resetsAtMs: RESET }],
  };
}

/** How the Mac mini says its Claude sign-in stands. */
type ClaudeThere =
  | "absent"
  | "room"
  | "spent-reading"
  | "held-room-reading"
  | "held-stale-reading"
  | "held-no-reading"
  | "held-on-credits";
const CLAUDE_STATES: ClaudeThere[] = [
  "absent",
  "room",
  "spent-reading",
  "held-room-reading",
  "held-stale-reading",
  "held-no-reading",
  "held-on-credits",
];

/** The Mac mini's word: its Claude sign-in as `claude` says, and Codex (GPT-6.2 Sol at low) signed in or not. */
function miniSaid(claude: ClaudeThere, codex: boolean): ComputerSignIns {
  const held = claude.startsWith("held");
  const claudeReading = (): QuotaProviderView[] => {
    if (claude === "held-no-reading") return [];
    const row = reading("claude", "acct-claude", claude === "spent-reading" ? 0 : 40);
    if (claude === "held-stale-reading") return [{ ...row, stale: true }];
    if (claude === "held-on-credits")
      return [{ ...row, keepGoingOnCredits: true, credits: { state: "available" } }];
    return [row];
  };
  return {
    providers: [],
    accounts: [
      ...(claude === "absent"
        ? []
        : [
            account(
              "acct-claude",
              "anthropic-claude",
              held ? { class: "no_headroom", since: NOW - 60_000, resetsAt: RESET } : undefined,
            ),
          ]),
      ...(codex ? [account("acct-codex", "openai-codex")] : []),
    ],
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [
        ...(claude === "absent" ? [] : claudeReading()),
        ...(codex ? [reading("codex", "acct-codex", 80)] : []),
      ],
    },
    served: [
      ...(claude === "absent" ? [] : [{ accountId: "acct-claude", models: [OPUS] }]),
      ...(codex ? [{ accountId: "acct-codex", models: [SOL] }] : []),
    ],
  };
}

function startThere(said: ComputerSignIns) {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const slots = new ModelSlots({
    settings,
    accounts: () => [
      { accountId: "a", accountLabel: "a", providerId: OPUS.provider, models: [OPUS] },
      { accountId: "b", accountLabel: "b", providerId: SOL.provider, models: [SOL] },
    ],
    quotaModels: () => undefined,
  });
  slots.reconcile();
  // Opus serves high and medium; GPT-6.2 Sol serves low, which a high task's ladder never reaches.
  for (const slot of ["premium", "high", "medium", "low"] as const) {
    slots.setSlotMembership(
      `${OPUS.provider}/${OPUS.id}`,
      slot,
      slot === "high" || slot === "medium",
    );
    slots.setSlotMembership(`${SOL.provider}/${SOL.id}`, slot, slot === "low");
  }
  const router = new Router({
    decisions: new DecisionStore(db),
    settings,
    quota: { latest: () => null, latestModels: () => null } as unknown as QuotaService,
    availableModels: () => [],
    slots,
    placedWork: new PlacedWorkScores(db, settings),
  });
  const pool = {
    ...computerPool(
      "Mac mini",
      said,
      [
        { ...OPUS, name: "Claude Opus 5.5" },
        { ...SOL, name: "GPT-6.2 Sol" },
      ],
      NOW,
      choiceOver("mini", said, () => NOW),
    ),
    deviceId: "mini",
  };
  const shape: WorkShape = { kind: "unclear", kind_source: "none", intelligence: "high" };
  const routed = router.decide("task-1", "rework the sync engine", shape, {
    pool,
    placed: { work: [], samples: [], charges: {} },
  });
  return { routed, failure: noModelThere(routed, "mini", "Mac mini") };
}

// Bounded check: every Claude state above, with and without Codex signed in there, on the real
// pool, account rule, router and start failure. The rule: a high task there that Claude alone
// could serve starts on Claude only when nothing holds or spends it; otherwise its failure names
// Claude's spent allowance whenever Claude is signed in there, and asks for a sign-in only when
// it is not.
describe("a start a held spent sign-in stops on a computer that runs work", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  for (const claude of CLAUDE_STATES)
    for (const codex of [false, true])
      it(`Claude ${claude}, Codex ${codex ? "signed in" : "absent"}`, () => {
        const { routed, failure } = startThere(miniSaid(claude, codex));
        if (claude === "room") {
          expect(routed.choice).toEqual(OPUS);
          return;
        }
        expect(routed.choice).toBeUndefined();
        const spent = spentStartOf(failure);
        if (claude === "absent") {
          expect(spent).toBeUndefined();
          expect(failure.message).toContain("Sign it in");
          return;
        }
        expect(spent?.deviceId).toBe("mini");
        expect(spent?.spent.providers).toEqual(["anthropic-claude"]);
        expect(spent?.spent.resetsAt).toBe(RESET);
        expect(spent?.spent.withRoom).toEqual(codex ? [`${SOL.provider}/${SOL.id}`] : []);
        expect(failure.message).not.toContain("Sign it in");
      });
});
