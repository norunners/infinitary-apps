// Crew work on a Claude account that ran out (INF-8296's approved plan, the
// captain's answer "First mate and crew" and the words "it should be based
// on an account actually running out"): it moves by itself to the account
// with the most room that its project may use, by each account's Use on
// (docs/subscriptions-tab.md, "Use on").
import type { Said } from "@shared/i18n/said";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import type { AccountFacts } from "../computers/accountFacts";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";
import { startClaudeAccountCards } from "./claudeAccountCardsHost";

type Account = {
  id: string;
  label: string;
  /** The projects it may serve; absent is All projects. */
  useOn?: string[];
  /** Percent left, as the allowance reading says; undefined reads nothing. */
  percent?: number;
  /** A spent allowance cut the account off (`AccountVault.cutOff` `no_headroom`). */
  spent?: boolean;
};
type Task = { id: string; title: string; accountId: string; busy: boolean; project?: string };
type Move = { taskId: string; from: string; to: string; fromSpent: boolean };

const DAY = 24 * 60 * 60 * 1000;
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
// A move never routes or records a decision, so one store serves every world.
const decisions = new DecisionStore(openInMemoryDatabase());

function world(accounts: Account[], tasks: Task[]) {
  const moves: Move[] = [];
  const cards = new Map<string, { id: string; body?: string }>();
  const byId = (id: string) => accounts.find((account) => account.id === id);
  // This Mac's own accounts as the computer port reads them (`ComputerSignInsSide.now`).
  const computers = {
    at: () => ({
      id: null,
      place: null,
      signIns: {
        now: () => ({
          accounts: accounts.map((account) => ({
            id: account.id,
            providerId: CLAUDE_PROVIDER_ID,
            label: account.label,
            enabled: true,
            onTerminalLogin: false,
            onAccess: false,
            spent: account.spent ?? false,
          })),
          allowance: null,
        }),
      },
    }),
  };
  const quota = {
    latest: (): QuotaSnapshotView => ({
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: accounts.map((account) => ({
        provider: "claude",
        label: "Claude",
        accountId: account.id,
        status: "ok" as const,
        stale: false,
        windows:
          account.percent === undefined
            ? []
            : [{ id: "weekly", label: "weekly", percentRemaining: account.percent }],
      })),
    }),
  };
  const projectOf = (taskId: string) => tasks.find((task) => task.id === taskId)?.project ?? "site";
  // This Mac's own account facts as every computer builds them (`ownAccountFacts`):
  // a run-out's cut-off stands until its reset, as the vault holds it.
  const facts = (): AccountFacts => ({
    accounts: accounts.map((account) => ({
      id: account.id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth" as const,
      label: account.label,
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 0,
      ...(account.useOn ? { useOn: account.useOn } : {}),
      ...(account.spent
        ? { cutOff: { class: "no_headroom" as const, since: 0, resetsAt: Date.now() + DAY } }
        : {}),
    })),
    quota: quota.latest(),
    served: [],
  });
  const records = () =>
    tasks.map(
      (task) =>
        ({
          id: task.id,
          title: task.title,
          accountId: task.accountId,
          deviceId: null,
          status: "active",
          projectId: task.project ?? "site",
        }) as unknown as TaskRecord,
    );
  const host = startClaudeAccountCards({
    computerIds: () => [],
    computers: () => computers,
    selectors: () => computerSelectors(() => null, { home: facts, projectOf, decisions }),
    tasks: { listActive: records },
    boundAccount: (record) => record.accountId ?? undefined,
    waitsToRun: () => false,
    servedModel: () => OPUS,
    // The move as `TaskMoves.switchAccount` makes it: a task mid-turn is refused.
    switchAccount: async (taskId, to): Promise<{ ok: boolean; said: Said }> => {
      const task = tasks.find((entry) => entry.id === taskId);
      if (!task || task.busy) return { ok: false, said: { m: "crewmateSwitchBusy" } };
      moves.push({
        taskId,
        from: task.accountId,
        to,
        fromSpent: byId(task.accountId)?.spent ?? false,
      });
      task.accountId = to;
      return { ok: true, said: { m: "crewmateSwitchDone" } };
    },
    couldNotMove: (_taskId, _from, error) => {
      throw error;
    },
    cards: {
      raiseHostCard: (card) => {
        cards.set(card.id, card);
      },
      withdrawHostCard: (id) => {
        cards.delete(id);
      },
    },
    ticker: { register: () => () => {} },
  });
  return { host, moves, cards };
}

/** Lets each started move, an async call, finish. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

describe("crew work on a Claude account that ran out", () => {
  it("moves each task to the account with the most room its project may use, with no card", async () => {
    const accounts: Account[] = [
      { id: "a", label: "Personal A", percent: 0, spent: true },
      { id: "b", label: "Personal B", percent: 15 },
      { id: "c", label: "Personal C", percent: 60 },
      { id: "w", label: "Work seat", useOn: ["acme"], percent: 95 },
    ];
    const tasks: Task[] = [
      { id: "t1", title: "Fix the login timeout", accountId: "a", busy: false },
      { id: "t2", title: "Write the release notes", accountId: "a", busy: false },
    ];
    const { host, moves, cards } = world(accounts, tasks);
    host.sync();
    await settle();
    expect(moves.map((move) => [move.taskId, move.to])).toEqual([
      ["t1", "c"],
      ["t2", "c"],
    ]);
    expect(cards.size).toBe(0);
  });

  it("moves nothing off an account that still serves, however the others rank", async () => {
    const accounts: Account[] = [
      { id: "a", label: "Personal A", percent: 3 },
      { id: "b", label: "Personal B", percent: 99 },
    ];
    const tasks: Task[] = [
      { id: "t1", title: "Fix the login timeout", accountId: "a", busy: false },
    ];
    const { host, moves, cards } = world(accounts, tasks);
    host.sync();
    await settle();
    expect(moves).toEqual([]);
    expect(cards.size).toBe(0);
  });

  it("waits, offering no move, when only an account its project may not use has room", async () => {
    const accounts: Account[] = [
      { id: "a", label: "Personal A", percent: 0, spent: true },
      { id: "b", label: "Personal B", percent: 0, spent: true },
      { id: "w", label: "Work seat", useOn: ["acme"], percent: 95 },
    ];
    const tasks: Task[] = [
      { id: "t1", title: "Fix the login timeout", accountId: "a", busy: false },
    ];
    const { host, moves, cards } = world(accounts, tasks);
    host.sync();
    await settle();
    expect(moves).toEqual([]);
    expect(cards.size).toBe(0);
  });

  it("moves a task of a project an account lists onto it", async () => {
    const accounts: Account[] = [
      { id: "a", label: "Personal A", percent: 0, spent: true },
      { id: "w", label: "Work seat", useOn: ["acme"], percent: 95 },
    ];
    const tasks: Task[] = [
      { id: "t1", title: "Fix the login timeout", accountId: "a", busy: false, project: "acme" },
    ];
    const { host, moves } = world(accounts, tasks);
    host.sync();
    await settle();
    expect(moves.map((move) => move.to)).toEqual(["w"]);
  });

  it("moves a task mid-turn once its turn ends, as its record changes", async () => {
    const accounts: Account[] = [
      { id: "a", label: "Personal A", percent: 0, spent: true },
      { id: "b", label: "Personal B", percent: 40 },
    ];
    const tasks: Task[] = [
      { id: "t1", title: "Fix the login timeout", accountId: "a", busy: true },
    ];
    const { host, moves, cards } = world(accounts, tasks);
    host.sync();
    await settle();
    expect(moves).toEqual([]);
    expect(cards.size).toBe(0);
    // The turn's end writes the task's record, which looks again at once.
    (tasks[0] as Task).busy = false;
    host.tasksChanged();
    host.tasksChanged();
    await settle();
    expect(moves.map((move) => move.to)).toEqual(["b"]);
  });
});

/** A small deterministic generator (mulberry32): the same seed gives the same runs. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

// The plan's rule R5 and the Use on rule, over generated runs of the real
// selector and move trigger: readings, run-outs, resets and busy turns on two
// to four accounts, each on All projects or limited, with up to four tasks in
// two projects.
describe("crew moves by themselves, over generated runs", () => {
  const SEED = 8296;
  const RUNS = 300;
  const STEPS = 10;

  it(`moves a task only off a spent account, only onto one its project may use, and never onto a spent one (seed ${SEED}, ${RUNS} runs)`, async () => {
    const random = generator(SEED);
    const USE_ON = [undefined, ["acme"], ["site"], ["acme", "site"]] as const;
    const PROJECTS = ["acme", "site"] as const;
    const READINGS = [undefined, 0, 5, 30, 60, 95] as const;
    let total = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const accounts: Account[] = Array.from(
        { length: 2 + Math.floor(random.pick([0, 1, 2])) },
        (_, index) => {
          const useOn = random.pick(USE_ON);
          return {
            id: `acct_${index}`,
            label: `Account ${index}`,
            ...(useOn ? { useOn: [...useOn] } : {}),
            percent: random.pick(READINGS),
          };
        },
      );
      const tasks: Task[] = Array.from(
        { length: 1 + Math.floor(random.pick([0, 1, 2, 3])) },
        (_, index) => ({
          id: `task_${index}`,
          title: `Task ${index}`,
          accountId: random.pick(accounts).id,
          busy: false,
          project: random.pick(PROJECTS),
        }),
      );
      const { host, moves } = world(accounts, tasks);
      let judged = 0;
      for (let step = 0; step < STEPS; step += 1) {
        for (const account of accounts) {
          if (random.chance(0.3)) account.percent = random.pick(READINGS);
          // A run-out cuts the account off; a reset ends the cut-off.
          const runsOut = random.chance(0.2);
          if (runsOut) account.spent = true;
          else if (account.spent && random.chance(0.2)) account.spent = false;
        }
        for (const task of tasks) task.busy = random.chance(0.3);
        const before = new Map(accounts.map((account) => [account.id, { ...account }]));
        host.sync();
        await settle();
        for (const move of moves.slice(judged)) {
          const from = before.get(move.from) as Account;
          const to = before.get(move.to) as Account;
          const context = `run ${run} step ${step}: ${move.taskId} ${move.from} -> ${move.to}`;
          // R5: only after its account is cut off as spent ...
          expect(from.spent, context).toBe(true);
          // ... only onto an account whose Use on allows the task's project ...
          const project = tasks.find((task) => task.id === move.taskId)?.project ?? "";
          if (to.useOn) expect(to.useOn, context).toContain(project);
          // ... and onto an account that serves, so it does not move again at once.
          expect(to.spent ?? false, context).toBe(false);
          expect(to.percent ?? 1, context).toBeGreaterThan(0);
        }
        total += moves.length - judged;
        judged = moves.length;
      }
    }
    // The runs reach the move they judge.
    expect(total).toBeGreaterThan(RUNS / 2);
  });
});
