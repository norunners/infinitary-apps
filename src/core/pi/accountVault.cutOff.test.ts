import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CutOff } from "@shared/authFailure";
import type { AuthNotice, AuthPromptView } from "@shared/providers";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type AccountBackend,
  type AccountLoginRequest,
  type AccountRef,
  statusFromHealth,
} from "../accounts/accountBackend";
import type {
  CredentialHealth,
  CredentialStamp,
  RenewalOutcome,
  RenewReason,
} from "../accounts/credentialHealth";
import { CredentialHealthService } from "../accounts/credentialHealthService";
import { checkMissingLogin } from "../accounts/loginMissing";
import { createNormalizerState, fmEventsFromClaudeMessage } from "../claude/claudeEvents";
import { claudeAvailableModels } from "../claude/claudeModels";
import { appPathsFor } from "../paths";
import { createQuotaFetcher } from "../quota/fetchQuota";
import { PushedQuotaStore, withRejectedReadings } from "../quota/pushedQuota";
import { lowestLeft, recordCutOff } from "../quota/spentAllowance";
import { openInMemoryDatabase } from "../storage/db";
import type { AuthInteractionBridge } from "./piAuth";

/**
 * The vault runs against a fake ModelRuntime keyed by authPath: login
 * writes a marker credential file (as Pi would), logout deletes it, and
 * status reads it - so the isolation and lifecycle guarantees are asserted
 * against the real directory tree.
 */

type FakeRuntime = {
  authPath: string;
  login: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
  hasConfiguredAuth: (providerId: string) => boolean;
  checkAuth: (providerId: string) => Promise<{ type: "oauth" } | undefined>;
  isUsingOAuth: () => boolean;
  getAuth: ReturnType<typeof vi.fn>;
  getAvailableSnapshot: () => { provider: string; id: string }[];
  getModel: () => undefined;
  getModels: () => [];
  getProvider: () => undefined;
  registerNativeProvider: () => void;
};

const fakes = vi.hoisted(() => ({
  runtimes: [] as { authPath: string; runtime: FakeRuntime; getAuth: FakeRuntime["getAuth"] }[],
  failNextCreate: { value: false },
  failNextLogin: { value: false },
}));

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  // Pi's own read of a stored credential, as the Copilot meter uses it.
  readStoredCredential: (await importOriginal<typeof import("@earendil-works/pi-coding-agent")>())
    .readStoredCredential,
  ModelRuntime: {
    create: vi.fn(async (options: { authPath: string; modelsPath: string }) => {
      if (fakes.failNextCreate.value) {
        fakes.failNextCreate.value = false;
        throw new Error("runtime create failed");
      }
      const runtime: FakeRuntime = {
        authPath: options.authPath,
        login: vi.fn(async (providerId: string) => {
          if (fakes.failNextLogin.value) {
            fakes.failNextLogin.value = false;
            throw new Error("Sign in cancelled");
          }
          writeFileSync(options.authPath, JSON.stringify({ [providerId]: { type: "oauth" } }));
        }),
        logout: vi.fn(async () => {}),
        hasConfiguredAuth: () => existsSync(options.authPath),
        checkAuth: async () => (existsSync(options.authPath) ? { type: "oauth" } : undefined),
        isUsingOAuth: () => true,
        getAuth: vi.fn(async () => ({ auth: { apiKey: "resolved-token" } })),
        getAvailableSnapshot: () => [
          { provider: "openai-codex", id: "gpt-5.5" },
          { provider: "anthropic", id: "claude-opus-5" },
        ],
        getModel: () => undefined,
        getModels: () => [],
        getProvider: () => undefined,
        registerNativeProvider: () => {},
      };
      // Keep the upstream mock before the app wraps getAuth with its routing guard.
      fakes.runtimes.push({ authPath: options.authPath, runtime, getAuth: runtime.getAuth });
      return runtime;
    }),
  },
}));

const { AccountVault } = await import("./accountVault");

function bridge(): AuthInteractionBridge & { notices: AuthNotice[]; prompts: AuthPromptView[] } {
  const notices: AuthNotice[] = [];
  const prompts: AuthPromptView[] = [];
  return {
    notices,
    prompts,
    prompt: async (prompt) => {
      prompts.push(prompt);
      return "answer";
    },
    notify: (notice) => {
      notices.push(notice);
    },
    openExternal: async () => {},
  };
}

function freshPaths() {
  return appPathsFor(scratchDir("infinitary-vault-"));
}

beforeEach(() => {
  fakes.runtimes.length = 0;
  fakes.failNextCreate.value = false;
});

/**
 * The cut-off contract on the account (W1 S7, docs/quota.md "Typed
 * cut-offs"): a typed cut-off a session observed is a durable fact on the
 * account, read through one predicate, and it clears only when a fact
 * changes - never on a timer, and a refusal never renews.
 */

describe("a typed cut-off on the account", () => {
  type Facts = {
    health: CredentialHealth;
    stamp: CredentialStamp;
    now: number;
  };

  function claudeWorld(initial: Partial<Facts> = {}) {
    const facts: Facts = {
      health: { state: "healthy", authType: "oauth" },
      stamp: { login: "login-a", written: "file:1", client: "2.1.234" },
      now: 1_800_000_000_000,
      ...initial,
    };
    const renew = vi.fn(
      async (_account: AccountRef, _reason: RenewReason): Promise<RenewalOutcome> => ({
        outcome: "renewed",
      }),
    );
    const login = vi.fn(async (_request: AccountLoginRequest) => {});
    const backend: AccountBackend = {
      id: "claude",
      authTypes: () => ["oauth"],
      login,
      logout: async () => undefined,
      health: async () => ({ ...facts.health, stamp: { ...facts.stamp } }),
      renew,
      status: async () => statusFromHealth(facts.health),
      binding: () => ({ via: "default-login" }),
    };
    const paths = freshPaths();
    const open = () =>
      AccountVault.create(paths, {
        backends: [backend],
        modelsForAccount: ({ providerId }) =>
          providerId === CLAUDE_PROVIDER_ID ? claudeAvailableModels() : [],
        now: () => facts.now,
      });
    return { facts, renew, login, paths, open };
  }

  async function signedInClaude(world: ReturnType<typeof claudeWorld>) {
    const vault = world.open();
    const account = await vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(vault.availableModels()).toEqual(claudeAvailableModels());
    return { vault, id: account.id };
  }

  it("withholds a refused login everywhere at once, while it stays connected", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);

    vault.noteCutOff(id, { class: "refused" });

    // The synchronous readers see it before any read completes.
    expect(vault.servesSync(id)).toBe(false);
    expect(vault.withheldReason(id)).toBe("refused");
    expect(vault.availableModels()).toEqual([]);
    expect(vault.availableModelsByAccount()).toEqual([]);
    // Not a sign-out: nothing proved the credential bad.
    expect(vault.connectedSync(id)).toBe(true);
    expect(await vault.health(id, { refresh: true })).toMatchObject({
      state: "degraded",
      reason: "refused",
    });
    const [view] = await vault.views();
    expect(view).toMatchObject({ connected: true });
    expect(view?.needsReauth).toBeUndefined();
    expect(await vault.sweepLiveness()).toEqual([]);
  });

  it("says the cut-off in the account's row, as a computer that runs work tells its home, until it clears", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    expect((await vault.views())[0]?.cutOff).toBeUndefined();

    vault.noteCutOff(id, { class: "signed_out" });
    expect((await vault.views())[0]?.cutOff).toEqual({
      class: "signed_out",
      since: world.facts.now,
    });
    // A spent allowance names its reset; the stamp never leaves the vault.
    const spent = claudeWorld();
    const held = await signedInClaude(spent);
    held.vault.noteCutOff(held.id, { class: "no_headroom", resetsAt: spent.facts.now + 60_000 });
    expect((await held.vault.views())[0]?.cutOff).toEqual({
      class: "no_headroom",
      since: spent.facts.now,
      resetsAt: spent.facts.now + 60_000,
    });

    // Signed in again: the credential is written anew, and the row says none.
    world.facts.stamp = { ...world.facts.stamp, written: "file:2" };
    await vault.health(id, { refresh: true });
    expect((await vault.views())[0]?.cutOff).toBeUndefined();
  });

  // INF-443 piece 1, question 2: credits added before the reset end the hold.
  it("ends a spent allowance early when a later reading shows more left than at the refusal, and not before", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const resetsAt = world.facts.now + 600 * 60_000;
    vault.noteCutOff(id, { class: "no_headroom", resetsAt }, { leftPercent: 19 });
    expect(vault.cutOff(id)).toMatchObject({ class: "no_headroom", resetsAt, leftPercent: 19 });

    expect(vault.noteReading(id, 19)).toBe(false);
    expect(vault.noteReading(id, 3)).toBe(false);
    expect(vault.cutOff(id)?.class).toBe("no_headroom");
    // The hold is not a row's own field.
    expect((await vault.views())[0]?.cutOff).toEqual({
      class: "no_headroom",
      since: world.facts.now,
      resetsAt,
    });

    // Credits were added: more left than at the refusal.
    const heard: string[] = [];
    vault.onCutOffChange((accountId) => heard.push(accountId));
    expect(vault.noteReading(id, 64)).toBe(true);
    expect(vault.cutOff(id)).toBeUndefined();
    await Promise.resolve();
    expect(heard).toEqual([id]);
  });

  // INF-4104 piece 2: Keep going on credits, and a top-up ending the hold.
  it("saves Keep going on credits on the account and ends a spent allowance's hold when credits answer again", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 60_000 });
    expect(vault.noteCreditsAvailable(id)).toBe(false);
    expect(vault.cutOff(id)?.class).toBe("no_headroom");

    vault.setKeepGoingOnCredits(id, true);
    expect((await vault.views())[0]?.keepGoingOnCredits).toBe(true);
    expect(world.open().keepsGoingOnCredits(id)).toBe(true);
    // The provider's refusal still holds: the switch serves nothing yet.
    expect(vault.servesOnCredits(id)).toBe(false);
    expect(vault.noteCreditsAvailable(id)).toBe(true);
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesOnCredits(id)).toBe(true);

    vault.setKeepGoingOnCredits(id, false);
    expect((await vault.views())[0]?.keepGoingOnCredits).toBeUndefined();
  });

  it("refuses Keep going on credits for a provider that sells no credits past its allowance", async () => {
    const vault = AccountVault.create(freshPaths());
    const account = await vault.add("xai", "oauth", bridge());
    expect(() => vault.setKeepGoingOnCredits(account.id, true)).toThrow(
      "This account cannot keep going on credits.",
    );
    expect(vault.keepsGoingOnCredits(account.id)).toBe(false);
  });

  // INF-5478's plan, piece 2: Use saved resets on their own is a Codex account's switch, off unless turned on.
  it("saves Use saved resets on their own on a Codex account only, off by default", async () => {
    const vault = AccountVault.create(freshPaths());
    const codex = await vault.add("openai-codex", "oauth", bridge());
    expect(vault.usesSavedResets(codex.id)).toBe(false);
    vault.setUseSavedResets(codex.id, true);
    expect((await vault.views()).find((view) => view.id === codex.id)?.useSavedResets).toBe(true);
    vault.setUseSavedResets(codex.id, false);
    expect(
      (await vault.views()).find((view) => view.id === codex.id)?.useSavedResets,
    ).toBeUndefined();

    const grok = await vault.add("xai", "oauth", bridge());
    expect(() => vault.setUseSavedResets(grok.id, true)).toThrow(
      "Only a Codex account can use saved resets on its own.",
    );
    expect(vault.usesSavedResets(grok.id)).toBe(false);
  });

  it("keeps a lower reading than the one it saw, and ends on a reading above that", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(
      id,
      { class: "no_headroom", resetsAt: world.facts.now + 60_000 },
      { leftPercent: 20 },
    );
    // The sensor catching up with the refusal: the hold now stands on 0%.
    expect(vault.noteReading(id, 0)).toBe(false);
    expect(vault.cutOff(id)).toMatchObject({ class: "no_headroom", leftPercent: 0 });
    // The allowance came back, though not above the reading first seen.
    expect(vault.noteReading(id, 20)).toBe(true);
    expect(vault.cutOff(id)).toBeUndefined();
  });

  // Reported: after a Fable reset, Claude's "weekly (with overage)" meter read 0
  // in Infinitary while every other meter was green and the Claude client
  // served. The client streams the Fable limit's refusal as
  // seven_day_overage_included with the week's reset; a Fable reset gives the
  // usage back but keeps that reset time. Wired as homeQuota wires the sensor,
  // the refusal and the hold; only the vendor is stood in, in the client's
  // stream shape and the usage endpoint's (fetchQuota.test.ts's capture).
  it("ends a Claude refusal's hold and its 0% meter once a reading after a Fable reset shows the allowance back", async () => {
    const world = claudeWorld({ now: Date.parse("2026-11-10T17:00:00Z") });
    const { vault, id } = await signedInClaude(world);
    const pushed = new PushedQuotaStore(openInMemoryDatabase());
    const fableWeekResets = Date.parse("2026-11-14T17:00:00Z");
    const usage = (fableUsed: number) => ({
      five_hour: { utilization: 12, resets_at: "2026-11-11T20:00:00Z" },
      seven_day: { utilization: 41, resets_at: "2026-11-14T17:00:00Z" },
      extra_usage: { is_enabled: false, utilization: 0 },
      limits: [
        { kind: "session", group: "session", percent: 12, resets_at: "2026-11-11T20:00:00Z" },
        { kind: "weekly_all", group: "weekly", percent: 41, resets_at: "2026-11-14T17:00:00Z" },
        {
          kind: "weekly_scoped",
          group: "weekly",
          percent: fableUsed,
          resets_at: "2026-11-14T17:00:00Z",
          scope: { model: { id: null, display_name: "Fable" } },
        },
      ],
    });
    let answer = usage(98);
    // homeQuota's sensor wiring.
    const sensedLeft = new Map<string, number>();
    const refresh = createQuotaFetcher({
      auth: {
        accounts: () => [
          {
            accountId: id,
            accountLabel: "Personal",
            quotaId: "claude",
            piId: "anthropic",
            providerLabel: "Claude",
          },
        ],
        resolve: async () => ({ apiKey: "stand-in", usingOAuth: true }),
      },
      http: async () => ({ status: 200, json: answer }),
      models: () => [],
      now: () => world.facts.now,
      onAccepted: (accountId, windows) => {
        vault.noteAccepted(accountId);
        const left = lowestLeft(windows);
        if (left !== undefined) sensedLeft.set(accountId, left);
        if (left !== undefined && vault.noteReading(accountId, left)) {
          for (const window of pushed.windowsFor(accountId)) {
            if (window.status === "rejected")
              pushed.record(accountId, { ...window, status: "allowed", at: world.facts.now });
          }
        }
      },
      overlay: (view, now) =>
        view.accountId ? withRejectedReadings(view, pushed.windowsFor(view.accountId), now) : view,
    });
    const zeroMeters = async () =>
      (await refresh("demand")).snapshot.providers[0]?.windows
        .filter((window) => window.percentRemaining === 0)
        .map((window) => window.id);

    // Fable nearly spent, then the client refuses a turn on the Fable limit.
    await refresh("interval");
    world.facts.now = Date.parse("2026-11-10T18:00:00Z");
    const state = createNormalizerState();
    for (const message of [
      {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "rejected",
          resetsAt: fableWeekResets / 1000,
          rateLimitType: "seven_day_overage_included",
          overageStatus: "rejected",
          overageDisabledReason: "out_of_credits",
          isUsingOverage: false,
        },
      },
      {
        type: "assistant",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "You've hit your Fable limit" }],
        },
        parent_tool_use_id: null,
        error: "rate_limit",
      },
      {
        type: "result",
        subtype: "success",
        is_error: true,
        result: "You've hit your Fable limit",
        api_error_status: 429,
        total_cost_usd: 0,
        modelUsage: {},
      },
    ]) {
      const out = fmEventsFromClaudeMessage(message, "task-1", state);
      // homeQuota's recordClaudeRateLimit and noteCutOff.
      if (out.rateLimit?.windowId) {
        pushed.record(id, {
          windowId: out.rateLimit.windowId,
          status: out.rateLimit.status,
          ...(out.rateLimit.resetsAt !== undefined ? { resetsAt: out.rateLimit.resetsAt } : {}),
          at: world.facts.now,
        });
      }
      const cutOff = out.failure?.cutOff;
      if (cutOff) {
        recordCutOff(
          {
            providerOf: (accountId) => vault.get(accountId)?.providerId,
            latest: () => undefined,
            sensedLeft: (accountId) => sensedLeft.get(accountId),
            hold: (accountId, held, seen) => vault.noteCutOff(accountId, held, seen),
            holding: (accountId) => vault.cutOff(accountId)?.class === "no_headroom",
            refuse: () => {},
            refresh: () => {},
          },
          id,
          cutOff,
          world.facts.now,
        );
      }
    }
    expect(vault.cutOff(id)).toMatchObject({ class: "no_headroom", resetsAt: fableWeekResets });
    expect(await zeroMeters()).toEqual(["seven_day_overage_included"]);

    // The Fable reset is used: the usage answer is green, the week's reset unchanged.
    world.facts.now = Date.parse("2026-11-11T17:00:00Z");
    answer = usage(3);
    expect(await zeroMeters()).toEqual([]);
    expect(vault.cutOff(id)).toBeUndefined();
  });

  it("holds against the first reading after a hold that recorded none, and never ends a refusal on a reading", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 60_000 });
    expect(vault.noteReading(id, 90)).toBe(false);
    expect(vault.cutOff(id)).toMatchObject({ class: "no_headroom", leftPercent: 90 });

    const refused = claudeWorld();
    const held = await signedInClaude(refused);
    held.vault.noteCutOff(held.id, { class: "refused" });
    expect(held.vault.noteReading(held.id, 90)).toBe(false);
    expect(held.vault.cutOff(held.id)?.class).toBe("refused");
  });

  it("survives a restart, stamped with the login and client it was seen under", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });

    const reopened = world.open();
    // Before any read the durable fact already withholds the account.
    expect(reopened.servesSync(id)).toBe(false);
    expect(reopened.withheldReason(id)).toBe("refused");
    expect(reopened.cutOff(id)).toEqual({
      class: "refused",
      since: world.facts.now,
      stamp: { login: "login-a", written: "file:1", client: "2.1.234" },
    });
    await reopened.status(id, { refresh: true });
    expect(reopened.servesSync(id)).toBe(false);
    expect(reopened.availableModels()).toEqual([]);
  });

  // INF-8330: the Settings row names a credits refusal only if the vault
  // keeps that it was one, across a restart, on the view it sends.
  it("keeps that a refusal asked for credits, across a restart and on the account view", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "refused", credits: true });
    await vault.health(id, { refresh: true });

    const reopened = world.open();
    expect(reopened.withheldReason(id)).toBe("refused");
    expect(reopened.cutOff(id)).toMatchObject({ class: "refused", credits: true });
    const [view] = await reopened.views();
    expect(view?.cutOff).toEqual({ class: "refused", since: world.facts.now, credits: true });
  });

  it("reads a registry an older build wrote as no cut-off, and drops a shape it cannot read", () => {
    const world = claudeWorld();
    mkdirSync(world.paths.accountsDir, { recursive: true });
    const row = {
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Claude",
      enabled: true,
      createdAt: 1,
    };
    writeFileSync(
      join(world.paths.accountsDir, "registry.json"),
      JSON.stringify({
        version: 1,
        accounts: [
          { ...row, id: "acct_old" },
          { ...row, id: "acct_bad", cutOff: { class: "banned", since: 1, stamp: {} } },
          {
            ...row,
            id: "acct_new",
            cutOff: { class: "refused", since: 5, stamp: { login: "x", written: 7 } },
          },
        ],
        pins: {},
      }),
    );
    const vault = world.open();
    expect(vault.get("acct_old")).toMatchObject({ id: "acct_old", label: "Claude" });
    expect(vault.cutOff("acct_old")).toBeUndefined();
    expect(vault.cutOff("acct_bad")).toBeUndefined();
    // A stamp part of a shape this build does not know is simply unseen.
    expect(vault.cutOff("acct_new")).toEqual({
      class: "refused",
      since: 5,
      stamp: { login: "x" },
    });
  });

  it("clears a refusal on a changed client or login, or the captain's word - never on a renewal's rewrite or the clock", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });

    // The live credential renewed itself, and a day went by: still refused.
    world.facts.stamp = { ...world.facts.stamp, written: "file:2" };
    world.facts.now += 24 * 60 * 60 * 1000;
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("refused");
    expect(vault.servesSync(id)).toBe(false);

    // A read that cannot see the login is not a changed login.
    world.facts.stamp = { written: "file:2", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("refused");

    world.facts.stamp = { login: "login-a", written: "file:2", client: "2.1.300" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
    expect(vault.availableModels()).toEqual(claudeAvailableModels());

    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });
    world.facts.stamp = { ...world.facts.stamp, login: "login-b" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toBeUndefined();

    // The captain's "Try Claude again" clears it with nothing else changed.
    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });
    expect(vault.tryAgain(id)).toBe(true);
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
    expect(vault.tryAgain(id)).toBe(false);
  });

  it("tells a listener each cut-off recorded or cleared, after the fact is saved and the caller's own work", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const heard: { accountId: string; serves: boolean | undefined }[] = [];
    const stop = vault.onCutOffChange((accountId) =>
      heard.push({ accountId, serves: vault.servesSync(accountId) }),
    );
    vault.noteCutOff(id, { class: "refused" });
    // Not inside the note: the caller finishes first.
    expect(heard).toEqual([]);
    await Promise.resolve();
    expect(heard).toEqual([{ accountId: id, serves: false }]);
    vault.noteCutOff(id, { class: "refused" });
    await Promise.resolve();
    expect(heard).toHaveLength(1);
    expect(vault.tryAgain(id)).toBe(true);
    await Promise.resolve();
    expect(heard).toEqual([
      { accountId: id, serves: false },
      { accountId: id, serves: true },
    ]);
    // A spent allowance is heard when it is recorded and when its reset passes.
    world.facts.now += 1;
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 1_000 });
    world.facts.now += 1_000;
    expect(vault.cutOff(id)).toBeUndefined();
    await Promise.resolve();
    expect(heard).toHaveLength(4);
    stop();
    vault.noteCutOff(id, { class: "refused" });
    await Promise.resolve();
    expect(heard).toHaveLength(4);
  });

  it("never renews a refused login: not on the tick, not on the sensor's rejection", async () => {
    // An expiring credential: the tick WOULD renew it (the control).
    const world = claudeWorld({ health: { state: "expiring", authType: "oauth" } });
    const { vault, id } = await signedInClaude(world);
    const service = new CredentialHealthService({
      host: {
        listEnabled: () => vault.list().map((account) => ({ accountId: account.id })),
        health: (accountId) => vault.health(accountId, { refresh: true }),
        renew: (accountId, reason) => vault.renew(accountId, reason),
      },
    });
    await service.tick();
    expect(world.renew).toHaveBeenCalledTimes(1);

    vault.noteCutOff(id, { class: "refused" });
    for (let tick = 0; tick < 5; tick++) await service.tick();
    expect(await vault.renew(id, "vendor_rejected")).toEqual({ outcome: "withheld" });
    expect(world.renew).toHaveBeenCalledTimes(1);
  });

  it("holds a lost sign-in until the store is written again, and lets proof say sign in again", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "signed_out" });
    expect(vault.servesSync(id)).toBe(false);
    // Only proof shows "sign in again": this is a withheld, connected account.
    expect(await vault.health(id, { refresh: true })).toMatchObject({
      state: "degraded",
      reason: "signed_out",
    });
    expect(vault.connectedSync(id)).toBe(true);
    // A lost sign-in is the one cut-off a renewal may answer (only a 401 renews).
    expect(await vault.renew(id, "vendor_rejected")).toEqual({ outcome: "renewed" });

    // Proof arrives: the sign-out reads as the sign-out it is.
    world.facts.health = { state: "needs_reauth", reason: "refresh_token_lapsed" };
    expect(await vault.health(id, { refresh: true })).toMatchObject({ state: "needs_reauth" });
    expect(vault.connectedSync(id)).toBe(false);
    expect(vault.cutOff(id)?.class).toBe("signed_out");

    // The person signs in again: the store is written, and the fact clears.
    world.facts.health = { state: "healthy", authType: "oauth" };
    world.facts.stamp = { ...world.facts.stamp, written: "file:2" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
  });

  it("reads the store again when the client finds no login, and records a sign-out only where the store holds none", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const record = (accountId: string, cutOff: CutOff) => vault.noteCutOff(accountId, cutOff);
    const heard: string[] = [];
    vault.onCutOffChange((accountId) => heard.push(accountId));

    // The client could not reach its store: macOS refused its Keychain lookup.
    world.facts.health = { state: "degraded", reason: "keychain_unavailable" };
    await checkMissingLogin(vault, id, record);
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.connectedSync(id)).toBe(true);
    expect(await vault.health(id)).toMatchObject({
      state: "degraded",
      reason: "keychain_unavailable",
    });
    const [degraded] = await vault.views();
    expect(degraded).toMatchObject({ connected: true });
    expect(degraded?.needsReauth).toBeUndefined();
    expect(degraded?.cutOff).toBeUndefined();

    // The store still holds the login: nothing to record.
    world.facts.health = { state: "healthy", authType: "oauth" };
    await checkMissingLogin(vault, id, record);
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
    expect(heard).toEqual([]);

    // The store holds no login at all: that is the lost sign-in.
    world.facts.health = { state: "unsigned" };
    world.facts.stamp = {};
    await checkMissingLogin(vault, id, record);
    expect(vault.cutOff(id)?.class).toBe("signed_out");
    expect(vault.connectedSync(id)).toBe(false);
    expect(heard).toEqual([id]);
  });

  it("asks nothing of an account it does not hold when a client finds no login", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const record = vi.fn();
    await checkMissingLogin(vault, "acct_gone", record);
    expect(record).not.toHaveBeenCalled();
    expect(vault.cutOff("acct_gone")).toBeUndefined();
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
  });

  it("clears a sign-out when the same login is accepted again, without a rewrite", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "signed_out" });
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("signed_out");
    expect(vault.servesSync(id)).toBe(false);

    // A good allowance reading, or a turn that succeeded, is the provider
    // accepting this login. The stamp did not move.
    vault.noteAccepted(id);
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);

    // A refusal is not a credential problem, so acceptance does not clear it.
    vault.noteCutOff(id, { class: "refused" });
    vault.noteAccepted(id);
    expect(vault.cutOff(id)?.class).toBe("refused");

    // Signing in again to the same login rewrites nothing, and still clears
    // a sign-out.
    expect(vault.tryAgain(id)).toBe(true);
    vault.noteCutOff(id, { class: "signed_out" });
    await vault.signIn(id, bridge());
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.servesSync(id)).toBe(true);
  });

  // The captain's answer to review finding F5: a Claude account's sign-in
  // holds its new login against the login the row last read.
  it("gives a Claude sign-in the login the account last read", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    expect(world.login.mock.calls[0]?.[0]).not.toHaveProperty("formerLogin");
    await vault.health(id, { refresh: true });

    await vault.signIn(id, bridge());

    expect(world.login.mock.calls[1]?.[0]).toMatchObject({ again: true, formerLogin: "login-a" });
  });

  it("adopts the stamp from the first read that can see it, never counting that as a change", async () => {
    const world = claudeWorld({ stamp: {} });
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "signed_out" });
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.stamp).toEqual({});

    world.facts.stamp = { login: "login-a", written: "file:1" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toMatchObject({
      class: "signed_out",
      stamp: { login: "login-a", written: "file:1" },
    });

    world.facts.stamp = { login: "login-a", written: "file:2" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toBeUndefined();
  });

  it("never lets a looser cut-off replace a standing refusal", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });
    const refused = vault.cutOff(id);

    // A turn already in flight settles on a spent allowance: the refusal stands,
    // and the allowance's reset does not clear it.
    const resetsAt = world.facts.now + 60 * 60 * 1000;
    vault.noteCutOff(id, { class: "no_headroom", resetsAt });
    expect(vault.cutOff(id)).toEqual(refused);
    expect(vault.servesSync(id)).toBe(false);
    world.facts.now = resetsAt + 1;
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("refused");
    expect(vault.servesSync(id)).toBe(false);
    expect(await vault.renew(id, "vendor_rejected")).toEqual({ outcome: "withheld" });

    // Another settles on a lost sign-in, and then the store renews itself:
    // still refused.
    vault.noteCutOff(id, { class: "signed_out" });
    expect(vault.cutOff(id)?.class).toBe("refused");
    world.facts.stamp = { ...world.facts.stamp, written: "file:2" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("refused");
    expect(vault.servesSync(id)).toBe(false);
  });

  it("lets a stricter cut-off replace a looser one", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 60_000 });
    vault.noteCutOff(id, { class: "signed_out" });
    expect(vault.cutOff(id)?.class).toBe("signed_out");
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 60_000 });
    expect(vault.cutOff(id)?.class).toBe("signed_out");
    vault.noteCutOff(id, { class: "refused" });
    expect(vault.cutOff(id)?.class).toBe("refused");
  });

  it("keeps the first sighting when the same cut-off is seen again", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    vault.noteCutOff(id, { class: "refused" });
    await vault.health(id, { refresh: true });
    const first = vault.cutOff(id);
    world.facts.now += 60_000;
    vault.noteCutOff(id, { class: "refused" });
    expect(vault.cutOff(id)).toEqual(first);
  });

  it("clears a spent allowance when the machine's login changes, not on a rewrite or a read that cannot see the login", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const resetsAt = world.facts.now + 60 * 60 * 1000;
    vault.noteCutOff(id, { class: "no_headroom", resetsAt });
    await vault.health(id, { refresh: true });

    // A routine rewrite of the same login, or a read that cannot see it.
    world.facts.stamp = { ...world.facts.stamp, written: "file:2" };
    await vault.health(id, { refresh: true });
    world.facts.stamp = { written: "file:3", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)?.class).toBe("no_headroom");

    // Another login is signed in: the old login's allowance no longer holds.
    world.facts.stamp = { login: "login-b", written: "file:4", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    expect(vault.cutOff(id)).toBeUndefined();
    expect(world.open().cutOff(id)).toBeUndefined();
  });

  // INF-1079: the captain switches Claude's login elsewhere when one runs out.
  // INF-2318: the next store reading owns Claude's row, not its old saved label.
  it("updates Claude's label from health or allowance and keeps it through an unreadable read", async () => {
    const world = claudeWorld({
      health: { state: "healthy", authType: "oauth", identity: { label: "alex.one@example.com" } },
    });
    const { vault, id } = await signedInClaude(world);
    await vault.health(id, { refresh: true });
    expect(vault.get(id)?.label).toBe("alex.one@example.com");
    // An allowance read carries only the non-secret projection into the vault.
    vault.noteCredentialRead(
      id,
      { login: "login-b", written: "file:2" },
      { label: "alex.two@example.com" },
    );
    expect(vault.get(id)?.label).toBe("alex.two@example.com");
    world.facts.stamp = {};
    world.facts.health = { state: "degraded", reason: "unknown" };
    await vault.health(id, { refresh: true });
    expect(await vault.views()).toContainEqual(
      expect.objectContaining({ id, label: "alex.two@example.com", connected: true }),
    );
    expect(world.open().get(id)?.label).toBe("alex.two@example.com");
  });

  it("INF-3307 audit: one failed registry write during a health read does not break later reads", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const world = claudeWorld({
        health: {
          state: "healthy",
          authType: "oauth",
          identity: { label: "alex.one@example.com" },
        },
      });
      const { vault, id } = await signedInClaude(world);
      await vault.health(id, { refresh: true });
      expect(vault.get(id)?.label).toBe("alex.one@example.com");

      // The client now names another email, and the registry cannot be
      // written at that moment (a directory stands where the file was).
      const registry = join(world.paths.accountsDir, "registry.json");
      rmSync(registry);
      mkdirSync(registry);
      world.facts.health = {
        state: "healthy",
        authType: "oauth",
        identity: { label: "alex.two@example.com" },
      };
      await vault.health(id, { refresh: true }).catch(() => undefined);

      // The disk recovers; the next reads - a refresh, and the Subscriptions
      // list once its cached status is stale - answer again, no restart.
      rmSync(registry, { recursive: true });
      expect(await vault.health(id, { refresh: true })).toMatchObject({ state: "healthy" });
      vi.setSystemTime(Date.now() + 60_000);
      expect(await vault.views()).toContainEqual(expect.objectContaining({ id, connected: true }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("hears another login once from the unified health read and across a restart", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    await vault.health(id, { refresh: true });
    const heard: string[] = [];
    vault.onLoginChange((accountId) => heard.push(accountId));

    // A read that cannot see the login, or sees the same one, is no change.
    world.facts.stamp = { written: "file:2", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    world.facts.stamp = { login: "login-a", written: "file:3", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    await vi.waitFor(() => expect(vault.loginSync(id)).toBe("login-a"));
    expect(heard).toEqual([]);

    // Another login, seen in the next health read: what stood on the old
    // login ends, a spent allowance included.
    vault.noteCutOff(id, { class: "no_headroom", resetsAt: world.facts.now + 3_600_000 });
    // Let the cut-off's own health read finish before the external swap.
    await vault.health(id, { refresh: true });
    world.facts.stamp = { login: "login-b", written: "file:4", client: "2.1.234" };
    await vault.health(id, { refresh: true });
    await vi.waitFor(() => expect(heard).toEqual([id]));
    expect(vault.cutOff(id)).toBeUndefined();
    expect(vault.loginSync(id)).toBe("login-b");

    // Switched while the app was closed: the next start's first read hears it.
    world.facts.stamp = { login: "login-c", written: "file:5", client: "2.1.234" };
    const reopened = world.open();
    const afterRestart: string[] = [];
    reopened.onLoginChange((accountId) => afterRestart.push(accountId));
    await reopened.health(id, { refresh: true });
    await vi.waitFor(() => expect(afterRestart).toEqual([id]));
  });

  // INF-8652 part 1: Claude's 429 wait is kept on the account's own row on
  // this computer, survives a restart, ends with a login change and never
  // touches a sibling account.
  it("keeps Claude's saved wait on the account's row across a restart until the login changes", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const sibling = (await vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge())).id;
    await vault.health(id, { refresh: true });
    const until = world.facts.now + 3_600_000;
    vault.setQuotaWait(id, { until, login: "login-a" });

    const reopened = world.open();
    expect(reopened.quotaWait(id)).toEqual({ until, login: "login-a" });
    expect(reopened.quotaWait(sibling)).toBeUndefined();
    const row = (
      JSON.parse(readFileSync(join(world.paths.accountsDir, "registry.json"), "utf8")) as {
        accounts: { id: string; quotaWait?: unknown }[];
      }
    ).accounts.find((account) => account.id === id);
    expect(row?.quotaWait).toEqual({ until, login: "login-a" });

    world.facts.stamp = { login: "login-b", written: "file:2", client: "2.1.234" };
    await reopened.health(id, { refresh: true });
    expect(reopened.quotaWait(id)).toBeUndefined();
    expect(world.open().quotaWait(id)).toBeUndefined();
  });

  it("moves an account's accepted mark on each accepted turn, and only that account's", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const sibling = (await vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge())).id;
    expect(vault.acceptedMark(id)).toBe(0);
    vault.noteAccepted(id);
    vault.noteAccepted(id);
    expect(vault.acceptedMark(id)).toBe(2);
    expect(vault.acceptedMark(sibling)).toBe(0);
  });

  it("holds a spent allowance until its reset without withholding the account", async () => {
    const world = claudeWorld();
    const { vault, id } = await signedInClaude(world);
    const resetsAt = world.facts.now + 60 * 60 * 1000;

    // No reset named: nothing could clear it, so it is not held.
    vault.noteCutOff(id, { class: "no_headroom" });
    expect(vault.cutOff(id)).toBeUndefined();

    vault.noteCutOff(id, { class: "no_headroom", resetsAt });
    expect(vault.cutOff(id)).toMatchObject({ class: "no_headroom", resetsAt });
    // The quota reading carries a spent allowance; serveability does not.
    expect(vault.servesSync(id)).toBe(true);
    expect(vault.availableModels()).toEqual(claudeAvailableModels());
    expect(await vault.renew(id, "vendor_rejected")).toEqual({ outcome: "renewed" });

    world.facts.now = resetsAt - 1;
    expect(vault.cutOff(id)?.class).toBe("no_headroom");
    world.facts.now = resetsAt;
    expect(vault.cutOff(id)).toBeUndefined();
    expect(world.open().cutOff(id)).toBeUndefined();
  });
});
