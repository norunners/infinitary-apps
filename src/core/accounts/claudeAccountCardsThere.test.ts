import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors, computersSaying } from "../../../tests/helpers/accountSelectors";
import type { TaskRecord } from "../storage/taskRecords";
import { startClaudeAccountCards } from "./claudeAccountCardsHost";

/**
 * The Claude account cards for a computer that runs work, from the
 * captain's answers on the plan for more than one Claude subscription:
 * claude-folder "always" (an account connected before the update signs in
 * once into a folder of its own, there too) and claude-midtask "stay" (a
 * spent account's work waits, and a card offers to move it now).
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const MINI = "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a";

type Card = { id: string; title: string; body?: string; actions?: { effect?: unknown }[] };

function claude(id: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId: "anthropic-claude",
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder",
    ...extra,
  };
}

/** The Mac mini's accounts as it last said them, and its started tasks each waiting on one. */
function world(accounts: AccountView[]) {
  const state = {
    signIns: { providers: [], accounts, quota: null } as ComputerSignIns | null,
    listed: true,
    waiting: new Map<string, { id: string; title: string; project: string | null }[]>(),
    /** The tasks whose lane holds a turn waiting to run. */
    stopped: new Set<string>(),
    up: new Map<string, Card>(),
    withdrawn: [] as string[],
    /** How many times the rules read the computer's sign-ins through the computer port. */
    portReads: 0,
  };
  const said = (deviceId: string) => (deviceId === MINI ? state.signIns : null);
  const portSaid = (deviceId: string) => {
    state.portReads += 1;
    return said(deviceId);
  };
  const started = () =>
    [...state.waiting].flatMap(([accountId, tasks]) =>
      tasks.map(
        (task) =>
          ({
            id: task.id,
            title: task.title,
            projectId: task.project,
            deviceId: MINI,
            bound: `${accountId}@${MINI}`,
          }) as unknown as TaskRecord,
      ),
    );
  let tick = () => {};
  const host = startClaudeAccountCards({
    computerIds: () => (state.listed ? [MINI] : []),
    computers: () => computersSaying(portSaid, { now: () => NOW, names: { [MINI]: "Mac mini" } }),
    // Where the switch card offers the move, by the rule every computer chooses by.
    selectors: () =>
      computerSelectors(said, {
        now: () => NOW,
        projectOf: (taskId) =>
          [...state.waiting.values()].flat().find((task) => task.id === taskId)?.project ?? null,
      }),
    tasks: { listActive: started },
    boundAccount: (record) => (record as unknown as { bound: string }).bound,
    waitsToRun: (taskId) => state.stopped.has(taskId),
    // Work served no Claude model waits: nothing moves it by itself.
    servedModel: () => undefined,
    switchAccount: async () => {
      throw new Error("nothing moves by itself here");
    },
    couldNotMove: (_taskId, _from, error) => {
      throw error;
    },
    cards: {
      raiseHostCard: (card) => {
        state.up.set(card.id, card as Card);
      },
      withdrawHostCard: (id) => {
        state.up.delete(id);
        state.withdrawn.push(id);
      },
    },
    ticker: {
      register: (_name, _cadence, run) => {
        tick = () => run(NOW);
        return () => {};
      },
    },
  });
  return {
    state,
    cards: { sync: () => tick(), signInEnded: host.signInEnded },
    tasksChanged: host.tasksChanged,
  };
}

describe("the card asking an older Claude account on a computer to sign in once more", () => {
  it("asks once for an account there on that computer's Terminal login, and its Sign in names it there", () => {
    const { state, cards } = world([claude("alex", { claudeLogin: "terminal" }), claude("sam")]);
    cards.sync();
    const id = `card-claude-own-folder-alex@${MINI}`;
    expect([...state.up.keys()]).toEqual([id]);
    expect(state.up.get(id)?.title).toBe("Sign in to alex@example.com on Mac mini once more");
    expect(state.up.get(id)?.actions?.[0]?.effect).toEqual({
      kind: "host",
      op: "restore-account",
      arg: `alex@${MINI}`,
    });
    state.up.clear();
    cards.sync();
    expect(state.up.size).toBe(0);
  });

  it("withdraws once the account there has its own folder, or the computer lets it go", () => {
    const { state, cards } = world([claude("alex", { claudeLogin: "terminal" })]);
    cards.sync();
    state.signIns = { providers: [], accounts: [claude("alex")], quota: null };
    cards.sync();
    expect(state.withdrawn).toEqual([`card-claude-own-folder-alex@${MINI}`]);

    const gone = world([claude("alex", { claudeLogin: "terminal" })]);
    gone.cards.sync();
    gone.state.signIns = null;
    gone.cards.sync();
    expect(gone.state.withdrawn).toEqual([]);
    gone.state.listed = false;
    gone.cards.sync();
    expect(gone.state.withdrawn).toEqual([`card-claude-own-folder-alex@${MINI}`]);
  });

  // The approved plan: the card names the row's email and organization, so the
  // captain signs in as the same person, on a computer that runs work too.
  it("names the organization the account there last signed in under", () => {
    const { state, cards } = world([
      claude("alex", { claudeLogin: "terminal", organization: "Builder's Studio" }),
    ]);
    cards.sync();
    expect(state.up.get(`card-claude-own-folder-alex@${MINI}`)?.body).toContain(
      "Sign in as alex@example.com in Builder&#39;s Studio",
    );
  });

  // The card is the only way to that sign-in, so a sign-in there that leaves
  // the account on the computer's Terminal login asks again.
  it("asks again after a sign-in there that left it on the Terminal's login, keeps it while the computer is silent, and goes once it moved", () => {
    const { state, cards } = world([claude("alex", { claudeLogin: "terminal" })]);
    const id = `card-claude-own-folder-alex@${MINI}`;
    cards.sync();
    state.up.clear();
    cards.sync();
    expect(state.up.size).toBe(0);
    cards.signInEnded(`alex@${MINI}`);
    expect([...state.up.keys()]).toEqual([id]);
    // A computer that has said nothing since keeps its card.
    state.signIns = null;
    cards.signInEnded(`alex@${MINI}`);
    expect([...state.up.keys()]).toEqual([id]);
    expect(state.withdrawn).toEqual([]);
    state.signIns = { providers: [], accounts: [claude("alex")], quota: null };
    cards.signInEnded(`alex@${MINI}`);
    expect(state.withdrawn).toEqual([id]);
  });

  it("never asks an account set up with access for Claude Code, or one turned off", () => {
    const { state, cards } = world([
      claude("org", { claudeLogin: "terminal", access: "organization" }),
      claude("off", { claudeLogin: "terminal", enabled: false }),
    ]);
    cards.sync();
    expect(state.up.size).toBe(0);
  });
});

describe("the card offering to move work waiting on a spent Claude account there", () => {
  const spent = { class: "no_headroom" as const, since: NOW - 60_000, resetsAt: NOW + 3_600_000 };

  it("offers the work there a move to another account of that computer, and goes when nothing waits", () => {
    const { state, cards } = world([claude("max", { cutOff: spent }), claude("pro")]);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "site" },
    ]);
    cards.sync();
    const id = `card-claude-switch-max@${MINI}`;
    const card = state.up.get(id);
    expect(card?.title).toBe("Move waiting Claude work to pro@example.com?");
    expect(card?.body).toContain("Fix the login page");
    expect(card?.body).toContain("This work runs on Mac mini");
    expect(card?.actions?.[0]?.effect).toEqual({
      kind: "host",
      op: "switch-claude-account",
      arg: `max@${MINI}:pro@${MINI}:t-fix-the-login-page`,
    });
    state.waiting.clear();
    cards.sync();
    expect(state.withdrawn).toEqual([id]);
  });

  // The captain's pick on finding 7 of the Dec 5 session audit: the card
  // counts work the spent account stopped apart from idle work that only
  // moves along with the click.
  it("counts work stopped until the reset apart from idle work, and redraws when idle work stops", () => {
    const { state, cards } = world([claude("max", { cutOff: spent }), claude("pro")]);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "site" },
      { id: "t-write-the-docs", title: "Write the docs", project: "site" },
      { id: "t-update-the-footer", title: "Update the footer", project: "site" },
    ]);
    state.stopped.add("t-fix-the-login-page");
    cards.sync();
    const id = `card-claude-switch-max@${MINI}`;
    expect(state.up.get(id)?.body).toContain(
      "<p><strong>1 task stopped until the reset:</strong></p><ul><li>Fix the login page</li></ul>" +
        "<p><strong>2 idle tasks, which move with the click too:</strong></p>" +
        "<ul><li>Write the docs</li><li>Update the footer</li></ul>",
    );
    state.up.clear();
    state.stopped.add("t-write-the-docs");
    state.stopped.add("t-update-the-footer");
    cards.sync();
    const body = state.up.get(id)?.body;
    expect(body).toContain("<p><strong>3 tasks stopped until the reset:</strong></p>");
    expect(body).not.toContain("idle");
  });

  // The captain's ask (docs/subscriptions-tab.md, "Use on"): the card never
  // offers an account there whose Use on leaves the waiting work's project out.
  it("offers nothing when the only account there with room leaves the work's project out", () => {
    const { state, cards } = world([
      claude("max", { cutOff: spent }),
      claude("seat", { useOn: ["acme"] }),
    ]);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "site" },
    ]);
    cards.sync();
    expect(state.up.size).toBe(0);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "acme" },
    ]);
    cards.sync();
    expect(state.up.get(`card-claude-switch-max@${MINI}`)?.title).toBe(
      "Move waiting Claude work to seat@example.com?",
    );
  });

  it("offers nothing while the account still has allowance, or nothing there has room", () => {
    const { state, cards } = world([claude("max"), claude("pro", { cutOff: spent })]);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "site" },
    ]);
    cards.sync();
    expect(state.up.size).toBe(0);
    state.signIns = {
      providers: [],
      accounts: [claude("max", { enabled: false }), claude("pro", { cutOff: spent })],
      quota: null,
    };
    state.waiting.set("pro", [
      { id: "t-write-the-docs", title: "Write the docs", project: "site" },
    ]);
    cards.sync();
    expect(state.up.size).toBe(0);
  });
});

function antigravity(id: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth",
    label: id === "ag1" ? "Personal" : "Work",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...extra,
  };
}

describe("one-active provider switch cards through startClaudeAccountCards", () => {
  function oneActiveWorld(accounts: AccountView[]) {
    const state = {
      signIns: { providers: [], accounts, quota: null } as ComputerSignIns | null,
      tasks: [] as {
        id: string;
        title: string;
        project: string | null;
        bound?: string;
        provider: string;
      }[],
      up: new Map<string, Card>(),
      withdrawn: [] as [string, string][],
    };
    const said = (deviceId: string) => (deviceId === MINI ? state.signIns : null);
    const cards = startClaudeAccountCards({
      computerIds: () => [MINI],
      computers: () => computersSaying(said, { now: () => NOW, names: { [MINI]: "Mac mini" } }),
      selectors: () =>
        computerSelectors(said, {
          now: () => NOW,
          projectOf: (taskId) => state.tasks.find((task) => task.id === taskId)?.project ?? null,
        }),
      tasks: {
        listActive: () =>
          state.tasks.map(
            (task) =>
              ({
                id: task.id,
                title: task.title,
                projectId: task.project,
                deviceId: MINI,
                bound: task.bound ? `${task.bound}@${MINI}` : undefined,
              }) as unknown as TaskRecord,
          ),
      },
      boundAccount: (record) => (record as unknown as { bound?: string }).bound,
      waitsToRun: () => false,
      servedModel: (taskId) => {
        const task = state.tasks.find((entry) => entry.id === taskId);
        return task ? { provider: task.provider, id: "gemini-3-pro" } : undefined;
      },
      switchAccount: async () => {
        throw new Error("one-active never moves by itself");
      },
      couldNotMove: (_taskId, _from, error) => {
        throw error;
      },
      cards: {
        raiseHostCard: (card) => {
          state.up.set(card.id, card as Card);
        },
        withdrawHostCard: (id, reason) => {
          state.up.delete(id);
          state.withdrawn.push([id, reason]);
        },
      },
      ticker: { register: () => () => {} },
    });
    return { state, cards };
  }

  it("raises one card for a resumed sole account via host activeAccount + roomElsewhere, and withdraws with Nothing waits", () => {
    const { state, cards } = oneActiveWorld([
      antigravity("ag1", { enabled: false, pinned: false }),
    ]);
    state.tasks = [
      {
        id: "t-bound",
        title: "Build the settings view",
        project: "site",
        bound: "ag1",
        provider: ANTIGRAVITY_PROVIDER_ID,
      },
    ];
    // Paused sole account: no account has room.
    cards.sync();
    expect(state.up.size).toBe(0);

    // Resumed sole account (still unpinned): host wires activeAccount + includeSelf -> AccountSelector.roomElsewhere offers ag1 itself.
    state.signIns = {
      providers: [],
      accounts: [antigravity("ag1", { enabled: true, pinned: false })],
      quota: null,
    };
    cards.sync();
    expect(state.up.size).toBe(1);
    const cardId = `card-claude-switch-${ANTIGRAVITY_PROVIDER_ID}@${MINI}`;
    const card = state.up.get(cardId);
    expect(card?.title).toBe("Make Personal the active Antigravity account?");
    expect(card?.body).toContain("No Antigravity account is active, so this work is waiting:");
    expect(card?.body).toContain("Build the settings view");
    expect(card?.body).toContain("Waiting work carries on there.");
    expect(card?.body).not.toContain("start a new conversation");

    // Once Personal becomes active (pinned), card withdraws with "Nothing waits on it now."
    state.signIns = {
      providers: [],
      accounts: [antigravity("ag1", { enabled: true, pinned: true })],
      quota: null,
    };
    cards.sync();
    expect(state.up.size).toBe(0);
    expect(state.withdrawn).toEqual([[cardId, m.cardClaudeSwitchNothingWaits()]]);
  });

  it("merges bound and unbound waiting work into one card per provider while none is active", () => {
    const { state, cards } = oneActiveWorld([
      antigravity("ag1", { enabled: false, pinned: false }),
      antigravity("ag2", { enabled: true, pinned: false }),
    ]);
    state.tasks = [
      {
        id: "t-bound",
        title: "Build the settings view",
        project: "site",
        bound: "ag1",
        provider: ANTIGRAVITY_PROVIDER_ID,
      },
      {
        id: "t-unbound",
        title: "Review the API routes",
        project: "site",
        provider: ANTIGRAVITY_PROVIDER_ID,
      },
    ];
    cards.sync();
    // Strictly one card for the provider (never two: neither a separate paused ag1 card nor a second unbound card),
    // listing both bound and unbound work.
    expect(state.up.size).toBe(1);
    const cardId = `card-claude-switch-${ANTIGRAVITY_PROVIDER_ID}@${MINI}`;
    const card = state.up.get(cardId);
    expect(card?.title).toBe("Make Work the active Antigravity account?");
    expect(card?.body).toContain("Build the settings view");
    expect(card?.body).toContain("Review the API routes");

    // Once ag2 becomes active and bound work moves onto it, that single card withdraws with "Nothing waits on it now."
    state.signIns = {
      providers: [],
      accounts: [
        antigravity("ag1", { enabled: false, pinned: false }),
        antigravity("ag2", { enabled: true, pinned: true }),
      ],
      quota: null,
    };
    state.tasks = [
      {
        id: "t-bound",
        title: "Build the settings view",
        project: "site",
        bound: "ag2",
        provider: ANTIGRAVITY_PROVIDER_ID,
      },
      {
        id: "t-unbound",
        title: "Review the API routes",
        project: "site",
        bound: "ag2",
        provider: ANTIGRAVITY_PROVIDER_ID,
      },
    ];
    cards.sync();
    expect(state.up.size).toBe(0);
    expect(state.withdrawn).toEqual([[cardId, m.cardClaudeSwitchNothingWaits()]]);
  });
});

// INF-10903: the home's read of its sign-ins opens every Claude account's
// folder record, and a sync after task changes read them anew for each
// account it asked about, so its folder reads grew with the square of the
// accounts.
describe("one sync's read of a computer's sign-ins", () => {
  const spent = { class: "no_headroom" as const, since: NOW - 60_000, resetsAt: NOW + 3_600_000 };

  it("reads each computer's sign-ins once a sync, however many accounts it has", async () => {
    const { state, cards, tasksChanged } = world([
      claude("max", { cutOff: spent }),
      claude("pro"),
      claude("team"),
      claude("work"),
      claude("lab"),
    ]);
    state.waiting.set("max", [
      { id: "t-fix-the-login-page", title: "Fix the login page", project: "site" },
    ]);
    state.portReads = 0;
    cards.sync();
    expect(state.portReads).toBe(1);
    expect(state.up.get(`card-claude-switch-max@${MINI}`)?.body).toContain("Fix the login page");
    state.portReads = 0;
    tasksChanged();
    await Promise.resolve();
    expect(state.portReads).toBe(1);
  });
});
