import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { Card } from "@shared/cards";
import {
  CLAUDE_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  runComingSoonProviders,
  setComingSoonProviders,
} from "@shared/providers";
import { type ComputerSignIns, computerSignInsSchema } from "@shared/signIns";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withoutComingSoon } from "../models/piAccountLists";
import type { AccountBackend } from "./accountBackend";
import { syncComingSoonCards } from "./comingSoon";
import { buildProviderViews } from "./providerViews";

// An earlier ask, kept for the next provider turned off (these cases turn
// Antigravity off themselves): turn Antigravity off for now. A new install sees its chip greyed
// out, saying coming soon; a person with an Antigravity sign-in is asked to
// move to another provider.
beforeEach(() => {
  setComingSoonProviders([ANTIGRAVITY_PROVIDER_ID]);
  runComingSoonProviders(false);
});
afterEach(() => {
  setComingSoonProviders([]);
  runComingSoonProviders(true);
});

const COMING_SOON = {
  note: "coming soon",
  detail:
    "Infinitary has turned Antigravity off for now. It is coming back soon; until then, use another subscription.",
  comingSoon: true,
};

/** The Antigravity backend's chip questions, each counted, as `buildProviderViews` would ask them. */
function antigravityBackend() {
  const asked: string[] = [];
  const backend = {
    id: "antigravity",
    authTypes: () => {
      asked.push("authTypes");
      return ["oauth"];
    },
    unavailable: () => {
      asked.push("unavailable");
      return undefined;
    },
  } as unknown as AccountBackend;
  return { backend, asked };
}

describe("the Antigravity chip while it is off", () => {
  it("is greyed out as coming soon on a new install, without asking its program", () => {
    const { backend, asked } = antigravityBackend();
    const views = buildProviderViews({
      piProviders: () => [],
      backends: new Map([["antigravity", backend]]),
      accounts: () => [],
      comingSoonHeld: () => [],
    });
    expect(views).toEqual([
      {
        id: ANTIGRAVITY_PROVIDER_ID,
        name: "Antigravity",
        tier: "subscription",
        authTypes: [],
        unavailable: COMING_SOON,
        connected: false,
        billedPerToken: false,
      },
    ]);
    expect(asked).toEqual([]);
  });

  it("says a sign-in is held here when the computer keeps one", () => {
    const views = buildProviderViews({
      piProviders: () => [],
      backends: new Map(),
      accounts: () => [],
      comingSoonHeld: () => [ANTIGRAVITY_PROVIDER_ID],
    });
    expect(views.find((view) => view.id === ANTIGRAVITY_PROVIDER_ID)?.connected).toBe(true);
  });
});

/** What a work computer built before Antigravity went off says of its sign-ins. */
const OLDER_COMPUTER: ComputerSignIns = computerSignInsSchema.parse({
  providers: [
    {
      id: CLAUDE_PROVIDER_ID,
      name: "Claude",
      tier: "subscription",
      authTypes: ["oauth"],
      connected: true,
      activeAuthType: "oauth",
      billedPerToken: false,
    },
    {
      id: ANTIGRAVITY_PROVIDER_ID,
      name: "Antigravity",
      tier: "subscription",
      authTypes: ["oauth"],
      connected: true,
      activeAuthType: "oauth",
      billedPerToken: false,
    },
  ],
  accounts: [
    {
      id: "acct_claude_work",
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Work",
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: Date.parse("2026-11-02T17:00:00Z"),
    },
    {
      id: "acct_antigravity_personal",
      providerId: ANTIGRAVITY_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      connected: true,
      pinned: true,
      createdAt: Date.parse("2026-12-01T00:00:00Z"),
      plan: "Google AI Pro",
      antigravityLogin: "own-folder",
    },
  ],
  quota: {
    generatedAt: "2026-12-09T22:00:00.000Z",
    fetchedAt: Date.parse("2026-12-09T22:00:00Z"),
    providers: [
      {
        provider: "claude",
        label: "Claude",
        accountId: "acct_claude_work",
        status: "ok",
        stale: false,
        windows: [],
      },
      {
        provider: "antigravity",
        label: "Antigravity",
        accountId: "acct_antigravity_personal",
        status: "ok",
        stale: false,
        windows: [],
      },
    ],
  },
  served: [
    {
      accountId: "acct_claude_work",
      models: [{ provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5", name: "Claude Opus 5.5" }],
    },
    {
      accountId: "acct_antigravity_personal",
      models: [
        { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      ],
    },
  ],
});

/** Every subset of `pool`, in the pool's order. */
function everyMix<T>(pool: readonly T[]): T[][] {
  return Array.from({ length: 2 ** pool.length }, (_, mask) =>
    pool.filter((_, at) => (mask >> at) & 1),
  );
}

/**
 * The sign-ins a work computer built before Antigravity went off can hold:
 * the older computer's Claude and Antigravity accounts, and a second
 * Antigravity account and a Codex account it paused, each with its allowance
 * row and the models it serves.
 */
const WORK_POOL = [
  ...OLDER_COMPUTER.accounts.map((account) => ({
    account,
    quota: OLDER_COMPUTER.quota?.providers.find((row) => row.accountId === account.id),
    served: OLDER_COMPUTER.served?.find((row) => row.accountId === account.id),
  })),
  ...computerSignInsSchema
    .parse({
      providers: [],
      accounts: [
        {
          id: "acct_antigravity_work",
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Work",
          enabled: false,
          connected: true,
          pinned: false,
          createdAt: Date.parse("2026-12-03T00:00:00Z"),
          plan: "Google AI Ultra",
          antigravityLogin: "own-folder",
        },
        {
          id: "acct_codex_home",
          providerId: CODEX_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Home",
          enabled: false,
          connected: true,
          pinned: false,
          createdAt: Date.parse("2026-10-14T09:00:00Z"),
        },
      ],
      quota: null,
    })
    .accounts.map((account) => ({
      account,
      quota: {
        provider: account.providerId === CODEX_PROVIDER_ID ? "codex" : "antigravity",
        label: account.providerId === CODEX_PROVIDER_ID ? "Codex" : "Antigravity",
        accountId: account.id,
        status: "ok" as const,
        stale: false,
        windows: [],
      },
      served: {
        accountId: account.id,
        models: [
          account.providerId === CODEX_PROVIDER_ID
            ? { provider: CODEX_PROVIDER_ID, id: "gpt-5.5-codex", name: "GPT-5.5 Codex" }
            : { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-4-helium", name: "Gemini 4 Helium" },
        ],
      },
    })),
];

describe("an older work computer's Antigravity sign-ins, as the home reads them", () => {
  // The ask: turn Antigravity off for now. A bounded check over every mix of
  // the four sign-ins above (16 mixes): no Antigravity sign-in on a work
  // computer is listed for work, models or allowance, every other one is
  // listed as that computer sent it, and its chip there reads coming soon.
  it("lists no Antigravity sign-in, allowance or model and keeps every other one, in every mix", () => {
    const mixes = everyMix(WORK_POOL);
    expect(mixes).toHaveLength(16);
    for (const mix of mixes) {
      const holdsAntigravity = mix.some(
        ({ account }) => account.providerId === ANTIGRAVITY_PROVIDER_ID,
      );
      const sent: ComputerSignIns = {
        ...OLDER_COMPUTER,
        providers: OLDER_COMPUTER.providers.map((view) =>
          view.id === ANTIGRAVITY_PROVIDER_ID ? { ...view, connected: holdsAntigravity } : view,
        ),
        accounts: mix.map(({ account }) => account),
        quota: OLDER_COMPUTER.quota
          ? {
              ...OLDER_COMPUTER.quota,
              providers: mix.flatMap(({ quota }) => (quota ? [quota] : [])),
            }
          : null,
        served: mix.flatMap(({ served }) => (served ? [served] : [])),
      };
      const kept = mix.filter(({ account }) => account.providerId !== ANTIGRAVITY_PROVIDER_ID);
      const read = withoutComingSoon(sent);
      const what = mix.map(({ account }) => account.id).join(", ") || "no sign-in";
      expect(read?.accounts, what).toEqual(kept.map(({ account }) => account));
      expect(read?.quota?.providers, what).toEqual(kept.map(({ quota }) => quota));
      expect(read?.served, what).toEqual(kept.map(({ served }) => served));
      expect(read?.providers, what).toEqual(
        sent.providers.map((view) =>
          view.id === ANTIGRAVITY_PROVIDER_ID
            ? {
                id: ANTIGRAVITY_PROVIDER_ID,
                name: "Antigravity",
                tier: "subscription",
                authTypes: [],
                unavailable: COMING_SOON,
                connected: holdsAntigravity,
                billedPerToken: false,
              }
            : view,
        ),
      );
    }
  });

  it("reads it whole while Antigravity runs", () => {
    runComingSoonProviders(true);
    expect(withoutComingSoon(OLDER_COMPUTER)).toBe(OLDER_COMPUTER);
  });
});

/**
 * A card stack that keeps every card raised, as the store keeps its rows,
 * and takes down a card still up when asked, as the host's stack does.
 */
function cardStack(stored: string[] = [], up: string[] = []) {
  const raised: Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">[] = [];
  const kept = new Set(stored);
  const open = new Set(up);
  const withdrawn: { id: string; reason: string }[] = [];
  return {
    raised,
    open,
    withdrawn,
    cards: {
      stored: (id: string) => (kept.has(id) ? ({ id } as Card) : undefined),
      hostCards: {
        raiseHostCard: (card: (typeof raised)[number]) => {
          raised.push(card);
          kept.add(card.id);
          open.add(card.id);
        },
        withdrawHostCard: (id: string, reason: string) => {
          if (!open.delete(id)) return;
          withdrawn.push({ id, reason });
        },
      },
    },
  };
}

describe("the card asking to move off Antigravity", () => {
  it("goes up once for a sign-in on this computer, landing on the Intelligence tab", () => {
    const { raised, cards } = cardStack();
    const sync = () =>
      syncComingSoonCards({
        heldHere: () => [ANTIGRAVITY_PROVIDER_ID],
        computers: () => [],
        cards,
      });
    sync();
    sync();
    expect(raised).toHaveLength(1);
    expect(raised[0]?.id).toBe(`card-coming-soon-${ANTIGRAVITY_PROVIDER_ID}`);
    expect(raised[0]?.title).toBe("Antigravity is off for now");
    expect(raised[0]?.body).toBe(
      "<p>Infinitary has turned Antigravity off for now, so your Antigravity sign-in no longer runs your first mate or crew.</p>" +
        "<p>Connect another subscription in Settings → Intelligence to keep working. Your Antigravity sign-in stays saved for when it comes back.</p>",
    );
    expect(raised[0]?.actions).toEqual([
      {
        id: "open-settings",
        label: "Open settings",
        variant: "primary",
        default: true,
        effect: { kind: "open", target: "subscriptions" },
      },
    ]);
  });

  it("goes up for a sign-in on a work computer", () => {
    const { raised, cards } = cardStack();
    syncComingSoonCards({
      heldHere: () => [],
      computers: () => [null, withoutComingSoon(OLDER_COMPUTER)],
      cards,
    });
    expect(raised.map((card) => card.id)).toEqual([`card-coming-soon-${ANTIGRAVITY_PROVIDER_ID}`]);
  });

  it("stays down once answered, and for a person who never signed in to Antigravity", () => {
    const answered = cardStack([`card-coming-soon-${ANTIGRAVITY_PROVIDER_ID}`]);
    syncComingSoonCards({
      heldHere: () => [ANTIGRAVITY_PROVIDER_ID],
      computers: () => [],
      cards: answered.cards,
    });
    expect(answered.raised).toEqual([]);
    const never = cardStack();
    syncComingSoonCards({
      heldHere: () => [],
      computers: () => [
        withoutComingSoon({
          ...OLDER_COMPUTER,
          providers: OLDER_COMPUTER.providers.map((view) =>
            view.id === ANTIGRAVITY_PROVIDER_ID
              ? { ...view, connected: false, activeAuthType: undefined }
              : view,
          ),
          accounts: OLDER_COMPUTER.accounts.slice(0, 1),
        }),
      ],
      cards: never.cards,
    });
    expect(never.raised).toEqual([]);
  });
});

// The ask: Antigravity comes back for crewmates, and the card that asked its
// sign-ins to move is withdrawn.
describe("the card asking to move off a provider on again", () => {
  it("comes down once the provider is on, and no new one goes up", () => {
    const id = `card-coming-soon-${ANTIGRAVITY_PROVIDER_ID}`;
    const stack = cardStack([id], [id]);
    setComingSoonProviders([]);
    syncComingSoonCards({
      heldHere: () => [ANTIGRAVITY_PROVIDER_ID],
      computers: () => [OLDER_COMPUTER],
      cards: stack.cards,
    });
    expect(stack.withdrawn.map((card) => card.id)).toEqual([id]);
    expect(stack.open.has(id)).toBe(false);
    expect(stack.raised).toEqual([]);
  });

  it("stays up while the provider is still off", () => {
    const id = `card-coming-soon-${ANTIGRAVITY_PROVIDER_ID}`;
    const stack = cardStack([id], [id]);
    syncComingSoonCards({
      heldHere: () => [ANTIGRAVITY_PROVIDER_ID],
      computers: () => [],
      cards: stack.cards,
    });
    expect(stack.withdrawn).toEqual([]);
    expect(stack.open.has(id)).toBe(true);
  });
});
