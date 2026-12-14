import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";
import { runAntigravityMultiAccount } from "@shared/providers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pinOneActiveOnPause } from "../pi/oneActiveRegistry";
import { ClaudeAccountCards } from "./claudeAccountCards";

/**
 * Intent: the captain's words "our antigravity integration should just use
 * whatever sign-in that lives with their agy cli. we should not separately
 * manage sign-ins ... disable the multi-account feature all together", with
 * the approved plan's cards: no card asks to move an Antigravity account into
 * a folder of its own, and "one host card on each computer whose setup
 * changed", naming that computer when it runs work. The lone account stays
 * active: "a resume pins it again".
 */

beforeEach(() => runAntigravityMultiAccount(false));
afterEach(() => runAntigravityMultiAccount(true));

type Moved = { label: string; removed: string[]; at: number; computer: string | null };

function world(where?: string) {
  const state = {
    accounts: [
      { id: "acct_agy", label: "Personal", enabled: true, providerId: ANTIGRAVITY_PROVIDER_ID },
    ],
    moved: undefined as Moved | undefined,
    up: new Map<string, { id: string; title: string; body?: string }>(),
    withdrawn: [] as string[],
  };
  const cards = new ClaudeAccountCards({
    accounts: () => state.accounts,
    ...(where !== undefined ? { where: () => where } : {}),
    organization: () => undefined,
    onTerminalLogin: () => false,
    onAccess: () => false,
    spent: () => false,
    waitingOn: () => [],
    roomElsewhere: () => undefined,
    activeAccount: () => "acct_agy",
    antigravityMoved: () => state.moved,
    cards: {
      raiseHostCard: (card) => {
        state.up.set(card.id, card);
      },
      withdrawHostCard: (id) => {
        state.up.delete(id);
        state.withdrawn.push(id);
      },
    },
  });
  return { state, cards };
}

describe("Antigravity's cards while it keeps one account", () => {
  it("takes down a card an earlier version left asking to move the account into a folder of its own", () => {
    const { state, cards } = world();
    state.up.set("card-antigravity-own-folder-acct_agy", {
      id: "card-antigravity-own-folder-acct_agy",
      title: "Sign in to Personal once more",
    });
    cards.sync();
    expect([...state.up.keys()]).toEqual([]);
    expect(state.withdrawn).toEqual(["card-antigravity-own-folder-acct_agy"]);
  });

  it("raises one card for the home's move, and none again for the same move", () => {
    const { state, cards } = world();
    state.moved = { label: "Personal", removed: ["acct_work"], at: 1_000, computer: null };
    cards.sync();
    const card = state.up.get("card-antigravity-agy-sign-in");
    expect(card?.title).toBe("Antigravity now uses Antigravity CLI's own sign-in");
    expect(card?.body).toContain(
      "Personal now runs on that sign-in, and Infinitary deleted the Antigravity sign-ins it had saved.",
    );
    expect(card?.body).toContain("removed the others on this computer");
    expect(state.withdrawn).toContain("card-antigravity-own-folder-acct_work");
    state.up.clear();
    cards.sync();
    expect(state.up.size).toBe(0);
  });

  it("names the computer that runs work on its own card, and says nothing of others when none was removed", () => {
    const { state, cards } = world("on Mac mini");
    state.moved = { label: "Personal", removed: [], at: 2_000, computer: "dev_mini" };
    cards.sync();
    const card = state.up.get("card-antigravity-agy-sign-in-dev_mini");
    expect(card?.body).toContain(
      "Personal on Mac mini now runs on that computer&#39;s Antigravity CLI sign-in",
    );
    expect(card?.body).not.toContain(m.cardAntigravityAgySignInRemovedThere());
    expect(state.up.has("card-antigravity-agy-sign-in")).toBe(false);
  });
});

describe("the lone Antigravity account's pin", () => {
  it("comes back when the paused account resumes, and stays off on the several-account path", () => {
    for (const [several, pinnedAfterResume] of [
      [false, true],
      [true, false],
    ] as const) {
      runAntigravityMultiAccount(several);
      const registry = {
        accounts: [],
        pins: { [ANTIGRAVITY_PROVIDER_ID]: "acct_one" } as Record<string, string>,
      };
      pinOneActiveOnPause(registry, ANTIGRAVITY_PROVIDER_ID, "acct_one", false);
      expect(registry.pins[ANTIGRAVITY_PROVIDER_ID], String(several)).toBeUndefined();
      pinOneActiveOnPause(registry, ANTIGRAVITY_PROVIDER_ID, "acct_one", true);
      expect(registry.pins[ANTIGRAVITY_PROVIDER_ID] === "acct_one", String(several)).toBe(
        pinnedAfterResume,
      );
    }
  });
});
