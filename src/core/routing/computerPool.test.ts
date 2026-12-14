import type { AccountView } from "@shared/accounts";
import { bandOf, SPEND_BANDS } from "@shared/quotaSignals";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { choiceOver, computerSelectors } from "../../../tests/helpers/accountSelectors";
import { heldBySignIn } from "../computers/accountChoice";
import { effectiveFromProvider } from "../quota/catalog";
import {
  actualComputerPool as actualPoolBy,
  computerBoardModels,
  computerPool as poolBy,
} from "./computerPool";
import { route } from "./routingEngine";

/**
 * What a computer that runs work can serve a task, from what it said of its
 * own sign-ins (docs/helper.md, "Its own sign-ins"): only the providers it
 * holds an account that serves, each with the account there, and the
 * allowance as read there.
 */

const NOW = Date.parse("2026-10-05T12:00:00Z");

/** This Mac's provider-wide catalog: every model it lists, signed in or not. */
const CATALOG = [
  { provider: "openai-codex", id: "gpt-6-sol", name: "GPT-6 Sol" },
  { provider: "openai-codex", id: "gpt-6-luna", name: "GPT-6 Luna" },
  { provider: "xai", id: "grok-4.3", name: "Grok 4.3" },
  { provider: "anthropic-claude", id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { provider: "anthropic-claude", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
];

/** A computer's pool, its accounts bound by that computer's selector, as the home binds them. */
const computerPool = (
  who: string,
  signIns: ComputerSignIns | null | undefined,
  catalog: Parameters<typeof poolBy>[2],
  nowMs: number,
) =>
  poolBy(
    who,
    signIns,
    catalog,
    nowMs,
    choiceOver(who, signIns, () => nowMs),
  );
const actualComputerPool = (
  who: string,
  signIns: ComputerSignIns | null,
  catalog: Parameters<typeof actualPoolBy>[2],
  nowMs: number,
) =>
  actualPoolBy(
    who,
    signIns,
    catalog,
    nowMs,
    choiceOver(who, signIns, () => nowMs),
  );

function account(id: string, providerId: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: id,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...extra,
  };
}

function said(accounts: AccountView[], quota: ComputerSignIns["quota"] = null): ComputerSignIns {
  return { providers: [], accounts, quota };
}

describe("computerPool", () => {
  it("offers only the models of the subscriptions that computer is signed in to", () => {
    const pool = computerPool(
      "Mac mini",
      said([account("acct_claude", "anthropic-claude")]),
      CATALOG,
      NOW,
    );
    expect(pool.available).toEqual([
      { provider: "anthropic-claude", id: "claude-opus-5-5" },
      { provider: "anthropic-claude", id: "claude-sonnet-5-5" },
    ]);
    expect(pool.catalog.map((model) => `${model.provider}/${model.id}`).sort()).toEqual([
      "claude/claude-opus-5-5",
      "claude/claude-sonnet-5-5",
    ]);
    expect(pool.accounts).toEqual(new Map([["anthropic-claude", "acct_claude"]]));
    expect(pool.note).toBe("Mac mini's own sign-ins (anthropic-claude): 2 models");
  });

  it("leaves out an account that cannot serve there: off, signed out, needing a new sign-in, or withheld", () => {
    const pool = computerPool(
      "Builder",
      said([
        account("acct_off", "openai-codex", { enabled: false }),
        account("acct_out", "xai", { connected: false }),
        account("acct_lapsed", "openai-codex", { needsReauth: true }),
        account("acct_noclient", "anthropic-claude", {
          detail: "Claude Code is not installed on this Mac.",
        }),
      ]),
      CATALOG,
      NOW,
    );
    expect(pool.available).toEqual([]);
    expect(pool.catalog).toEqual([]);
    expect(pool.accounts.size).toBe(0);
    expect(pool.note).toBe("Builder's own sign-ins (none): 0 models");
  });

  it("skips a sign-in a cut-off stands on there, for another there that serves", () => {
    const signIns = said([
      account("acct_claude", "anthropic-claude", {
        pinned: true,
        cutOff: { class: "signed_out", since: NOW - 60_000 },
      }),
      account("acct_codex", "openai-codex"),
    ]);
    const pool = computerPool("Mac mini", signIns, CATALOG, NOW);
    expect(pool.accounts).toEqual(new Map([["openai-codex", "acct_codex"]]));
    expect(pool.available.every((model) => model.provider === "openai-codex")).toBe(true);
    // Something there still serves, so nothing waits for the cut-off one.
    expect(heldBySignIn(signIns, NOW)).toBeUndefined();
  });

  it("waits for the sign-in a lost sign-in or a refusal alone keeps from serving, never for a spent allowance", () => {
    for (const cutOff of [
      { class: "signed_out" as const, since: NOW - 60_000 },
      { class: "refused" as const, since: NOW - 60_000 },
    ]) {
      const signIns = said([account("acct_claude", "anthropic-claude", { cutOff })]);
      expect(computerPool("Mac mini", signIns, CATALOG, NOW).available, cutOff.class).toEqual([]);
      expect(heldBySignIn(signIns, NOW)?.id, cutOff.class).toBe("acct_claude");
    }
    // The Dec 8 session audit, finding 4: a spent allowance keeps the sign-in's models, each
    // read as spent until the hold's reset, so a start there names the spent allowance rather
    // than a missing sign-in. INF-11370 (INF-11366's plan, one wait-or-fail rule): it is no
    // sign-in wait; the start routes and stops on INF-11308's run-out card instead.
    const held = said([
      account("acct_claude", "anthropic-claude", {
        cutOff: { class: "no_headroom", since: NOW - 60_000, resetsAt: NOW + 3_600_000 },
      }),
    ]);
    const heldPool = computerPool("Mac mini", held, CATALOG, NOW);
    expect(heldPool.available).toEqual([
      { provider: "anthropic-claude", id: "claude-opus-5-5" },
      { provider: "anthropic-claude", id: "claude-sonnet-5-5" },
    ]);
    expect(heldPool.catalog.map((model) => model.effectivePercentRemaining)).toEqual([0, 0]);
    expect(heldBySignIn(held, NOW)).toBeUndefined();
    // Past its reset a spent allowance stands no more: the sign-in serves again.
    const spent = said([
      account("acct_claude", "anthropic-claude", {
        cutOff: { class: "no_headroom", since: NOW - 60_000, resetsAt: NOW - 1 },
      }),
    ]);
    expect(computerPool("Mac mini", spent, CATALOG, NOW).accounts.get("anthropic-claude")).toBe(
      "acct_claude",
    );
    expect(heldBySignIn(spent, NOW)).toBeUndefined();
    // A sign-in that would not serve anyway is no cut-off's to wait for.
    const off = said([
      account("acct_claude", "anthropic-claude", {
        enabled: false,
        cutOff: { class: "signed_out", since: NOW - 60_000 },
      }),
    ]);
    expect(heldBySignIn(off, NOW)).toBeUndefined();
    expect(heldBySignIn(null, NOW)).toBeUndefined();
  });

  it("names the pinned account there for its provider, else the first that serves", () => {
    const pool = computerPool(
      "Mac mini",
      said([
        account("acct_codex_a", "openai-codex"),
        account("acct_codex_b", "openai-codex", { pinned: true }),
        account("acct_grok_a", "xai"),
        account("acct_grok_b", "xai"),
      ]),
      CATALOG,
      NOW,
    );
    expect(pool.accounts.get("openai-codex")).toBe("acct_codex_b");
    expect(pool.accounts.get("xai")).toBe("acct_grok_a");
  });

  // INF-8204, the captain's claude-moves answer: a computer that runs work ranks its Claude
  // accounts as this Mac ranks its own, by the pin, then the allowance band of its own reading.
  it("ranks a computer's Claude accounts by the pin, then the room each has there", () => {
    const reading = (accountId: string, percentRemaining: number) => ({
      provider: "claude",
      label: "Claude",
      accountId,
      status: "ok" as const,
      stale: false,
      // A reset ahead in a known cycle gives the reading a spend priority, as a real one has.
      windows: [
        {
          id: "five_hour",
          label: "5h",
          percentRemaining,
          resetsAtMs: NOW + 3_600_000,
          windowSeconds: 5 * 3600,
        },
      ],
    });
    const quota = {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [reading("acct_low", 5), reading("acct_room", 70)],
    };
    const models = [{ provider: "anthropic-claude", id: "claude-opus-5-5" }];
    const there = (low: Partial<AccountView>) => ({
      ...said(
        [account("acct_low", "anthropic-claude", low), account("acct_room", "anthropic-claude")],
        quota,
      ),
      served: [
        { accountId: "acct_low", models },
        { accountId: "acct_room", models },
      ],
    });
    const unpinned = actualComputerPool("Mac mini", there({}), CATALOG, NOW);
    expect(unpinned?.accounts.get("anthropic-claude")).toBe("acct_room");
    expect(unpinned?.modelAccounts.get("anthropic-claude/claude-opus-5-5")).toBe("acct_room");
    const pinned = actualComputerPool("Mac mini", there({ pinned: true }), CATALOG, NOW);
    expect(pinned?.modelAccounts.get("anthropic-claude/claude-opus-5-5")).toBe("acct_low");
  });

  // The same rule across many computers: one to four Claude accounts, each read at any
  // allowance or not read, with or without a pin. Fixed seed, so the run is deterministic.
  // A spent account, pinned or not, is passed over, as this Mac passes over its own (`selectAccount`).
  it("binds the pinned account there while it has room, else never one in a worse allowance band than another with room", () => {
    let seed = 8204;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      // The high bits: a power-of-two modulus leaves the low ones short cycles.
      return Math.floor(seed / 2 ** 16) % n;
    };
    const models = [{ provider: "anthropic-claude", id: "claude-opus-5-5" }];
    for (let round = 0; round < 500; round += 1) {
      const count = 1 + next(4);
      const pin = next(count + 1);
      const ids = Array.from({ length: count }, (_, i) => `acct_${i}`);
      const providers = ids.flatMap((accountId) => {
        const percent = next(12);
        if (percent === 11) return [];
        return [
          {
            provider: "claude",
            label: "Claude",
            accountId,
            status: "ok" as const,
            stale: false,
            windows: [
              {
                id: "five_hour",
                label: "5h",
                percentRemaining: percent * 10,
                resetsAtMs: NOW + (1 + next(5)) * 3_600_000,
                windowSeconds: 5 * 3600,
              },
            ],
          },
        ];
      });
      const signIns = {
        ...said(
          ids.map((id, i) => account(id, "anthropic-claude", { pinned: i === pin })),
          { generatedAt: new Date(NOW).toISOString(), fetchedAt: NOW, providers },
        ),
        served: ids.map((accountId) => ({ accountId, models })),
      };
      const bound = actualComputerPool("Mac mini", signIns, CATALOG, NOW)?.modelAccounts.get(
        "anthropic-claude/claude-opus-5-5",
      );
      const spent = (id: string) =>
        effectiveFromProvider(
          providers.find((row) => row.accountId === id),
          NOW,
        ).effectivePercentRemaining === 0;
      if (pin < count && !spent(`acct_${pin}`)) {
        expect(bound).toBe(`acct_${pin}`);
        continue;
      }
      const band = (id: string | undefined) =>
        SPEND_BANDS.indexOf(
          bandOf(
            effectiveFromProvider(
              providers.find((row) => row.accountId === id),
              NOW,
            ),
          ),
        );
      for (const id of ids.filter((id) => !spent(id)))
        expect(band(bound)).toBeLessThanOrEqual(band(id));
    }
  });

  // INF-8853: on a computer that runs work, every Claude sign-in sat at or under 10% of
  // its weekly allowance, so all shared the near-floor band, and the spent one (0%,
  // resetting soonest) had the highest spend priority. Opus was bound to it, read as
  // spent, and a review that asked for Opus found "no serveable catalog model".
  it("passes over a spent sign-in that resets soonest when every sign-in is near the floor, and routes to a model there", () => {
    const DAY = 86_400_000;
    const weekly = (accountId: string, percentRemaining: number, resetsInDays: number) => ({
      provider: "claude",
      label: "Claude",
      accountId,
      status: "ok" as const,
      stale: false,
      windows: [
        {
          id: "seven_day",
          label: "7d",
          percentRemaining,
          resetsAtMs: NOW + resetsInDays * DAY,
          windowSeconds: 7 * 86_400,
        },
      ],
    });
    const ids = ["acct_spent", "acct_gmail", "acct_four", "acct_three"];
    const models = [{ provider: "anthropic-claude", id: "claude-opus-5-5" }];
    const signIns = {
      ...said(
        ids.map((id) => account(id, "anthropic-claude")),
        {
          generatedAt: new Date(NOW).toISOString(),
          fetchedAt: NOW,
          providers: [
            weekly("acct_spent", 0, 0.5),
            weekly("acct_gmail", 6, 3),
            weekly("acct_four", 4, 4),
            weekly("acct_three", 3, 5),
          ],
        },
      ),
      served: ids.map((accountId) => ({ accountId, models })),
    };
    const pool = actualComputerPool("Mac mini", signIns, CATALOG, NOW);
    const bound = pool?.modelAccounts.get("anthropic-claude/claude-opus-5-5");
    expect(bound).not.toBe("acct_spent");
    expect(["acct_gmail", "acct_four", "acct_three"]).toContain(bound);
    const opus = pool?.catalog.find((model) => model.id === "claude-opus-5-5");
    expect(opus?.effectivePercentRemaining).toBeGreaterThan(0);
    const routed = route({
      catalog: pool?.catalog ?? [],
      available: pool?.available ?? [],
      slotted: [{ provider: "anthropic-claude", id: "claude-opus-5-5", slot: "medium" }],
      pins: [],
      bucket: "medium",
    });
    expect(routed.choice).toEqual({ provider: "anthropic-claude", id: "claude-opus-5-5" });
  });

  it("carries the allowance as that computer read it, and none it did not read", () => {
    const pool = computerPool(
      "Mac mini",
      said([account("acct_codex", "openai-codex"), account("acct_grok", "xai")], {
        generatedAt: new Date(NOW).toISOString(),
        fetchedAt: NOW,
        providers: [
          {
            provider: "codex",
            label: "Codex",
            accountId: "acct_codex",
            status: "ok",
            stale: false,
            windows: [{ id: "five_hour", label: "5h", percentRemaining: 0 }],
          },
        ],
      }),
      CATALOG,
      NOW,
    );
    const sol = pool.catalog.find((model) => model.id === "gpt-6-sol");
    const grok = pool.catalog.find((model) => model.id === "grok-4.3");
    // Spent there: the routing ladder skips it.
    expect(sol?.effectivePercentRemaining).toBe(0);
    // Unread is unknown, never zero.
    expect(grok?.effectivePercentRemaining).toBeUndefined();
  });

  // INF-5438 round 9 finding 8: the account a computer bound must have its
  // own allowance left there, not only list the model.
  it("reads a bound account whose allowance there is spent as serving nothing now", () => {
    const reading = (accountId: string, percentRemaining: number) => ({
      provider: "codex",
      label: "Codex",
      accountId,
      status: "ok" as const,
      stale: false,
      windows: [{ id: "five_hour", label: "5h", percentRemaining }],
    });
    const signIns = said(
      [account("acct_spent", "openai-codex"), account("acct_left", "openai-codex")],
      {
        generatedAt: new Date(NOW).toISOString(),
        fetchedAt: NOW,
        providers: [reading("acct_spent", 0), reading("acct_left", 60)],
      },
    );
    const sol = { provider: "openai-codex", id: "gpt-6-sol" };
    const there = computerSelectors(() => signIns, { now: () => NOW }).at("Mac mini");
    expect(there.servesNow("acct_spent", sol, null)).toBe(false);
    expect(there.servesNow("acct_left", sol, null)).toBe(true);
  });

  it("serves nothing for a computer that has said nothing", () => {
    for (const signIns of [null, undefined]) {
      const pool = computerPool("Mac mini", signIns, CATALOG, NOW);
      expect(pool.available).toEqual([]);
      expect(pool.accounts.size).toBe(0);
    }
  });

  it("adds a computer's checked custom models, and not an unchecked one", () => {
    const signIns = said([
      account("acct_custom", "fm-custom-0123456789abcdef", { kind: "api_key" }),
    ]);
    signIns.custom = [
      {
        accountId: "acct_custom",
        label: "Studio",
        baseUrl: "http://localhost:11434/v1",
        mode: "local",
        protocol: "openai-completions",
        keyPresent: false,
        noKey: true,
        headers: [],
        enabled: true,
        allowStorageDefault: false,
        certificates: [],
        models: [
          { id: "qwen", context: 1, output: 1, checked: true, state: "checked" },
          { id: "draft", context: 1, output: 1, checked: false, state: "untested" },
        ],
      },
    ];
    const pool = computerPool("Mac mini", signIns, CATALOG, NOW);
    expect(pool.available).toEqual([{ provider: "fm-custom-0123456789abcdef", id: "qwen" }]);
    expect(pool.accounts.get("fm-custom-0123456789abcdef")).toBe("acct_custom");
    expect(
      route({
        catalog: pool.catalog,
        available: pool.available,
        slotted: [{ provider: "fm-custom-0123456789abcdef", id: "qwen", slot: "medium" }],
        pins: [],
        bucket: "medium",
      }).choice,
    ).toEqual({ provider: "fm-custom-0123456789abcdef", id: "qwen" });
    expect(
      route({
        catalog: pool.catalog,
        available: pool.available,
        slotted: [],
        pins: [],
        bucket: "medium",
      }).choice,
    ).toBeUndefined();
  });

  // A work computer's custom connection with an allowance reader (docs/custom-api.md,
  // "An allowance reader"): routing reads the room that computer's reader read,
  // and a connection with no reading, or a reader that read nothing, stays unknown, never 0%.
  it("ranks a computer's custom connection by the reading its allowance reader took there, and leaves one with no reading or a failed reader unknown", () => {
    const provider = "fm-custom-0123456789abcdef";
    const hub = account("acct_hub", provider, { kind: "api_key" });
    const view = {
      accountId: "acct_hub",
      label: "Team hub",
      baseUrl: "https://hub.example.test/v1",
      mode: "public" as const,
      protocol: "openai-completions" as const,
      keyPresent: false,
      noKey: false,
      headers: [],
      enabled: true,
      allowStorageDefault: false,
      certificates: [],
      tokenCommand: { command: "~/bin/company-token", refreshSeconds: 300 },
      allowanceReader: "~/bin/hub-allowance",
      models: [
        {
          id: "hub-model",
          context: 200_000,
          output: 4096,
          checked: true,
          state: "checked" as const,
        },
      ],
    };
    const served = [{ accountId: "acct_hub", models: [{ provider, id: "hub-model" }] }];
    const read = said([hub], {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [
        {
          provider,
          label: "Team hub",
          accountId: "acct_hub",
          status: "ok",
          stale: false,
          measuredAt: NOW,
          windows: [{ id: "seven_day", label: "weekly", percentRemaining: 62 }],
        },
      ],
    });
    read.custom = [view];
    read.served = served;
    const unread = said([hub]);
    unread.custom = [view];
    unread.served = served;
    // What that computer sends home when its reader printed no reading (`readerOutcome`).
    const failed = said([hub], {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [
        {
          provider,
          label: "Team hub",
          accountId: "acct_hub",
          status: "unavailable",
          stale: false,
          reason: "reader_unreadable",
          windows: [],
        },
      ],
    });
    failed.custom = [view];
    failed.served = served;
    for (const pool of [
      computerPool("Work computer", read, CATALOG, NOW),
      actualComputerPool("Work computer", read, CATALOG, NOW),
    ])
      expect(pool?.catalog).toMatchObject([
        { provider, id: "hub-model", effectivePercentRemaining: 62 },
      ]);
    for (const pool of [
      computerPool("Work computer", unread, CATALOG, NOW),
      actualComputerPool("Work computer", unread, CATALOG, NOW),
    ]) {
      expect(pool?.available).toEqual([{ provider, id: "hub-model" }]);
      expect(pool?.catalog).toEqual([]);
    }
    for (const pool of [
      computerPool("Work computer", failed, CATALOG, NOW),
      actualComputerPool("Work computer", failed, CATALOG, NOW),
    ])
      expect(pool?.catalog.map((model) => model.effectivePercentRemaining ?? "unknown")).toEqual([
        "unknown",
      ]);
  });

  it("takes a computer's own list for a provider this Mac's catalog lacks", () => {
    const signIns = said([account("acct_or", "openrouter", { kind: "api_key" })]);
    signIns.served = [
      {
        accountId: "acct_or",
        models: [{ provider: "openrouter", id: "qwen/qwen3", name: "Qwen" }],
      },
    ];
    const pool = computerPool("Mac mini", signIns, CATALOG, NOW);
    expect(pool.available).toEqual([{ provider: "openrouter", id: "qwen/qwen3" }]);
    expect(pool.unowned).toEqual([{ provider: "openrouter", id: "qwen/qwen3" }]);
    expect(pool.catalog).toEqual([]);
    expect(
      route({
        catalog: pool.catalog,
        available: pool.available,
        unowned: pool.unowned,
        slotted: pool.available.map((model) => ({ ...model, slot: "medium" as const })),
        pins: [],
        bucket: "medium",
      }).choice,
    ).toEqual({ provider: "openrouter", id: "qwen/qwen3" });
  });
});

it("carries the executing computer's backend reasoning choices without inventing a home catalog", () => {
  const capabilities = { levels: ["low", "medium", "high"] as ("low" | "medium" | "high")[] };
  const rows = computerBoardModels(
    [
      {
        deviceId: "there",
        name: "Other Mac",
        onThisMac: false,
        reach: "in-reach",
        user: "captain",
        signIns: {
          accounts: [account("other", "xai")],
          providers: [],
          quota: null,
          served: [
            {
              accountId: "other",
              models: [{ provider: "xai", id: "grok-4.7", reasoningCapabilities: capabilities }],
            },
          ],
        },
      },
    ],
    [],
  );
  expect(rows[0]?.models[0]?.reasoningCapabilities).toEqual(capabilities);
});
