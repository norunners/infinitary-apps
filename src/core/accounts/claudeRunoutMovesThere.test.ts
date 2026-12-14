import type { AccountView } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors, computersSaying } from "../../../tests/helpers/accountSelectors";
import type { TaskRecord } from "../storage/taskRecords";
import { claudeRunOutTarget, startClaudeAccountCards } from "./claudeAccountCardsHost";

/**
 * Work on a computer that runs work, on a Claude account there that ran
 * out, from INF-8296's approved plan ("First mate and crew" move by
 * themselves when an account actually runs out, never by spend priority)
 * and the captain's answer to build that move on computers that run work:
 * it moves between turns to another of that computer's own Claude accounts
 * whose Use on allows the task's project, never to this Mac's or another
 * computer's (docs/subscriptions-tab.md, "Use on").
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const MINI = "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a";
const STUDIO = "0b9e8d7c-6a5f-4e3d-8c2b-1a0f9e8d7c6b";
const SPENT = { class: "no_headroom" as const, since: NOW - 60_000, resetsAt: NOW + 3_600_000 };
const CLAUDE_MODEL = { provider: "anthropic-claude", id: "claude-opus-5-5" };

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

/** That computer's own Claude reading: each account's percent of allowance left. */
type Room = Record<string, number>;

function signIns(accounts: AccountView[], room: Room = {}): ComputerSignIns {
  const providers = Object.entries(room).map(([accountId, percentRemaining]) => ({
    provider: "claude" as const,
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [{ id: "five_hour", label: "5h", percentRemaining }],
  }));
  return {
    providers: [],
    accounts,
    quota: providers.length
      ? { generatedAt: new Date(NOW).toISOString(), fetchedAt: NOW, providers }
      : null,
  };
}

/** One task, "Fix the login page", started on `max` on the Mac mini. */
function world(computers: Record<string, AccountView[]>, model = CLAUDE_MODEL, room: Room = {}) {
  const state = {
    computers,
    bound: `max@${MINI}`,
    moves: [] as { taskId: string; to: string; from: string }[],
    up: new Map<string, { id: string; body?: string }>(),
  };
  const said = (deviceId: string) =>
    state.computers[deviceId] ? signIns(state.computers[deviceId], room) : null;
  let tick = () => {};
  const host = startClaudeAccountCards({
    computerIds: () => Object.keys(state.computers),
    computers: () =>
      computersSaying(said, {
        now: () => NOW,
        names: { [MINI]: "Mac mini", [STUDIO]: "Mac Studio" },
      }),
    selectors: () => computerSelectors(said, { now: () => NOW, projectOf: () => "site" }),
    tasks: {
      listActive: () => [
        { id: "t1", title: "Fix the login page", deviceId: MINI } as unknown as TaskRecord,
      ],
    },
    boundAccount: (record) => (record.id === "t1" ? state.bound : undefined),
    waitsToRun: () => false,
    servedModel: () => model,
    switchAccount: async (taskId, to, ranOut) => {
      state.moves.push({ taskId, to, from: ranOut.fromLabel });
      state.bound = to;
      return { ok: true, said: { m: "crewmateSwitchDone" } as never };
    },
    couldNotMove: (_taskId, _from, error) => {
      throw error;
    },
    cards: {
      raiseHostCard: (card) => {
        state.up.set(card.id, card as { id: string; body?: string });
      },
      withdrawHostCard: (id) => {
        state.up.delete(id);
      },
    },
    ticker: {
      register: (_name, _cadence, run) => {
        tick = () => run(NOW);
        return () => {};
      },
    },
  });
  return { state, host, sync: () => tick() };
}

describe("work on a spent Claude account on a computer that runs work", () => {
  it("moves by itself to another of that computer's accounts its project may use, with no card", async () => {
    const { state, sync } = world({
      [MINI]: [
        claude("max", { cutOff: SPENT }),
        claude("seat", { useOn: ["acme"] }),
        claude("pro"),
      ],
    });
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([{ taskId: "t1", to: `pro@${MINI}`, from: "max@example.com" }]);
    expect(state.up.size).toBe(0);
  });

  it("moves to the account there with the most room, not the one pinned for crew work", async () => {
    const { state, sync } = world(
      {
        [MINI]: [
          claude("max", { cutOff: SPENT }),
          claude("pinned", { pinned: true }),
          claude("pro"),
        ],
      },
      CLAUDE_MODEL,
      { max: 0, pinned: 8, pro: 70 },
    );
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([{ taskId: "t1", to: `pro@${MINI}`, from: "max@example.com" }]);
  });

  it("never moves while the account still serves, however much more room another has", async () => {
    const { state, sync } = world(
      {
        [MINI]: [claude("max"), claude("pro")],
      },
      CLAUDE_MODEL,
      { max: 5, pro: 95 },
    );
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([]);
  });

  it("moves nothing and offers no card when only an account its project may not use has room there", async () => {
    const { state, sync } = world({
      [MINI]: [claude("max", { cutOff: SPENT }), claude("seat", { useOn: ["acme"] })],
    });
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([]);
    expect(state.up.size).toBe(0);
  });

  it("never moves to another computer's account, even one with room", async () => {
    const { state, sync } = world({
      [MINI]: [claude("max", { cutOff: SPENT })],
      [STUDIO]: [claude("pro")],
    });
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([]);
  });

  it("moves nothing for a task served another provider's model", async () => {
    const { state, sync } = world(
      {
        [MINI]: [claude("max", { cutOff: SPENT }), claude("pro")],
      },
      { provider: "openai-codex", id: "gpt-5.5" },
    );
    sync();
    await Promise.resolve();
    expect(state.moves).toEqual([]);
  });
});

describe("the account the first mate's cut-off wake reads as moving there", () => {
  const target = (accounts: AccountView[]) => {
    const said = (deviceId: string) => (deviceId === MINI ? signIns(accounts) : null);
    return claudeRunOutTarget({
      computers: () => computersSaying(said, { now: () => NOW }),
      selectors: () => computerSelectors(said, { now: () => NOW, projectOf: () => "site" }),
      servedModel: () => CLAUDE_MODEL,
    });
  };

  it("names the account there by its key, and nothing for an account that serves", () => {
    const accounts = [claude("max", { cutOff: SPENT }), claude("pro")];
    expect(target(accounts)("t1", `max@${MINI}`)).toBe(`pro@${MINI}`);
    expect(target(accounts)("t1", `pro@${MINI}`)).toBeUndefined();
  });

  it("passes over an account there that does not serve the task's model", () => {
    const said: ComputerSignIns = {
      ...signIns([claude("max", { cutOff: SPENT }), claude("roomy"), claude("pro")], {
        roomy: 90,
        pro: 40,
      }),
      served: [
        { accountId: "roomy", models: [{ provider: "anthropic-claude", id: "claude-haiku-5-5" }] },
        { accountId: "pro", models: [CLAUDE_MODEL] },
      ],
    };
    const target = claudeRunOutTarget({
      computers: () => computersSaying(() => said, { now: () => NOW }),
      selectors: () => computerSelectors(() => said, { now: () => NOW, projectOf: () => "site" }),
      servedModel: () => CLAUDE_MODEL,
    });
    expect(target("t1", `max@${MINI}`)).toBe(`pro@${MINI}`);
  });

  it("names nothing once the spent allowance's reset has passed", () => {
    const reset = { ...SPENT, resetsAt: NOW - 1 };
    const accounts = [claude("max", { cutOff: reset }), claude("pro")];
    expect(target(accounts)("t1", `max@${MINI}`)).toBeUndefined();
  });
});
