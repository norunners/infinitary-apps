import type { AccountView } from "@shared/accounts";
import { CLAUDE_CLIENT_MISSING_TEXT, CLIENT_MISSING } from "@shared/claudeClient";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { type AccountDecisionInput, DecisionStore } from "../storage/decisionStore";
import { AccountSelectors, SelectionMarks } from "./accountChoice";

/**
 * The captain's ask, applied on a computer that runs work by the same
 * selector this Mac's own accounts use (INF-8661 part 3): each account there
 * serves All projects or only Selected projects, by its Use on
 * (docs/subscriptions-tab.md, "Use on"); a spent account's work waits with a
 * card offering the move (claude-midtask "stay"); and the comparison a start
 * there records (INF-8747: every candidate, why each was skipped, and why
 * the winner won).
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const DEVICE = "mac-mini";
const PROVIDER = "anthropic-claude";
const OPUS = "claude-opus-5-5";

function claude(id: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId: PROVIDER,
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

/** A Claude allowance reading there, with a five-hour window at `percentRemaining`. */
function reading(accountId: string, percentRemaining: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5h",
        percentRemaining,
        resetsAtMs: NOW + 3_600_000,
        windowSeconds: 5 * 3600,
      },
    ],
  };
}

function there(accounts: AccountView[], room: Record<string, number>): ComputerSignIns {
  return {
    providers: [],
    accounts,
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: Object.entries(room).map(([id, percent]) => reading(id, percent)),
    },
    served: accounts.map((account) => ({
      accountId: account.id,
      models: [{ provider: PROVIDER, id: OPUS }],
    })),
  };
}

/**
 * Every computer's selectors over one report, each task in the project
 * `projects` names, or in none.
 */
function selectorsFor(signIns: ComputerSignIns, projects: Record<string, string> = {}) {
  const projectOf = (taskId: string) => projects[taskId] ?? null;
  const recorded: AccountDecisionInput[] = [];
  const decisions = {
    recordAccount: (input: AccountDecisionInput) => recorded.push(input),
    latestRouting: () => undefined,
  };
  const selectors = new AccountSelectors({
    home: () => null,
    said: () => signIns,
    projectOf,
    decisions,
    marks: new SelectionMarks(() => NOW),
    now: () => NOW,
  });
  return { selectors, recorded };
}

describe("keeping a task to the accounts its project may use on a computer", () => {
  const seat = claude("seat", { useOn: ["acme"] });
  const max = claude("max");
  const projects = { "task-acme": "acme", "task-home": "home" };

  it("binds the limited account there for its project, and never for another, whatever has more room", () => {
    const at = selectorsFor(there([seat, max], { seat: 20, max: 90 }), projects).selectors.at(
      DEVICE,
    );
    expect(at.offers("seat", "task-acme")).toBe(true);
    expect(at.offers("seat", "task-home")).toBe(false);
    expect(at.crewAccount(PROVIDER, OPUS, undefined, "task-home")).toBe("max");
    const only = selectorsFor(there([seat], { seat: 20 }), projects).selectors.at(DEVICE);
    expect(only.crewAccount(PROVIDER, OPUS, undefined, "task-acme")).toBe("seat");
  });

  it("binds nothing there for a project only a left-out account would serve", async () => {
    const at = selectorsFor(there([seat], { seat: 90 }), projects).selectors.at(DEVICE);
    expect(await at.selectForSpawn("task-home", PROVIDER, { model: OPUS })).toBeUndefined();
    expect(at.servesProject(PROVIDER, "task-home", OPUS)).toBe(false);
  });

  it("leaves an account on All projects in, and a limited one out of work tied to no project", () => {
    const at = selectorsFor(there([seat, max], { seat: 90, max: 30 })).selectors.at(DEVICE);
    expect(at.offers("seat", "task-none")).toBe(false);
    expect(at.offers("max", "task-none")).toBe(true);
    expect(at.crewAccount(PROVIDER, OPUS, undefined, "task-none")).toBe("max");
  });
});

describe("where work waiting on a spent account there could move", () => {
  const spent = claude("max", {
    cutOff: { class: "no_headroom", since: NOW - 60_000, resetsAt: NOW + 3_600_000 },
  });

  it("offers only an account the work's project may use, even when a left-out one has more room", () => {
    const signIns = there([spent, claude("seat", { useOn: ["acme"] }), claude("pro")], {
      max: 0,
      seat: 95,
      pro: 40,
    });
    const at = selectorsFor(signIns).selectors.at(DEVICE);
    expect(at.roomElsewhere(PROVIDER, "max", "home")).toBe("pro");
    expect(at.roomElsewhere(PROVIDER, "max", "acme")).toBe("seat");
  });

  it("moves work by itself only onto an account its project may use", () => {
    const signIns = there([spent, claude("seat", { useOn: ["acme"] })], { max: 0, seat: 95 });
    const at = selectorsFor(signIns).selectors.at(DEVICE);
    expect(at.runOutTarget(PROVIDER, "max", OPUS, "home")).toBeUndefined();
    expect(at.runOutTarget(PROVIDER, "max", OPUS, "acme")).toBe("seat");
  });

  it("offers nothing when no other account there serves with allowance left", () => {
    const signIns = there([spent, claude("pro"), claude("off", { enabled: false })], {
      max: 0,
      pro: 0,
      off: 90,
    });
    const at = selectorsFor(signIns).selectors.at(DEVICE);
    expect(at.runOutTarget(PROVIDER, "max", OPUS, "home")).toBeUndefined();
    expect(at.roomElsewhere(PROVIDER, "max", "home")).toBeUndefined();
  });
});

describe("what a start on a computer records", () => {
  it("records every account there, why each was skipped and why the winner won, by its key there", async () => {
    const signIns = there(
      [
        claude("room"),
        claude("low"),
        claude("off", { enabled: false }),
        claude("out", { needsReauth: true }),
        claude("noclient", { detail: CLAUDE_CLIENT_MISSING_TEXT }),
      ],
      { room: 80, low: 10 },
    );
    const { selectors, recorded } = selectorsFor(signIns);
    const accountId = await selectors.at(DEVICE).selectForSpawn("task", PROVIDER, { model: OPUS });
    expect(accountId).toBe("room");
    expect(recorded).toHaveLength(1);
    const [row] = recorded;
    expect(row?.accountId).toBe("room@mac-mini");
    expect(row?.facts).toMatchObject({ kind: "account-candidates", computer: DEVICE });
    const statuses =
      row?.facts?.kind === "account-candidates"
        ? row.facts.candidates.map((candidate) => [candidate.accountId, candidate.status])
        : [];
    expect(statuses).toEqual([
      ["room@mac-mini", "picked"],
      ["low@mac-mini", "eligible"],
      ["off@mac-mini", "skipped: disabled"],
      ["out@mac-mini", "skipped: needs sign in"],
      // The same typed reason the home's vault gives (`AccountVault.withheldReason`), on every computer.
      ["noclient@mac-mini", `skipped: withheld (${CLIENT_MISSING})`],
    ]);
    expect(row?.reasons.some((reason) => reason.startsWith("picked room@example.com"))).toBe(true);
  });
});

// INF-5438 round 6 finding 9: a wait for a model on a computer that runs work
// compares what that computer's sign-ins serve now; a cut-off for spent
// allowance stops holding once its reset passes, with no new report.
describe("what a computer's sign-ins serve now", () => {
  it("changes once a sign-in's cut-off for spent allowance resets, with no new report", () => {
    const clock = { now: 1_000_000 };
    const said = {
      providers: [],
      accounts: [
        { id: "there-codex", cutOff: { class: "no_headroom", resetsAt: clock.now + 60_000 } },
      ],
      quota: null,
    } as unknown as ComputerSignIns;
    const there = computerSelectors(() => said, { now: () => clock.now }).at("mini");
    const cut = there.servingState();
    clock.now += 30_000;
    expect(there.servingState()).toBe(cut);
    clock.now += 60_000;
    expect(there.servingState()).not.toBe(cut);
  });
});

// INF-11370 (INF-11366's plan, part 1, gap 12): equal accounts take turns
// by when the home last picked each, kept in the home's one record, so the
// turns go on across a restart on a computer that runs work as on the home.
describe("taking turns among equal accounts across a restart", () => {
  afterEach(() => vi.useRealTimers());

  it("picks the account picked longest ago after the home restarts, from its record", async () => {
    vi.useFakeTimers();
    const db = freshDatabase();
    const ledger = new DecisionStore(db);
    // Two accounts with no reading: neither ranks above the other.
    const said = there([claude("first"), claude("second")], {});
    const selectorsOver = () =>
      new AccountSelectors({
        home: () => null,
        said: () => said,
        projectOf: () => null,
        decisions: ledger,
        marks: new SelectionMarks(Date.now, (key) => ledger.lastAccountPick(key)),
        now: Date.now,
      });
    const pick = async (selectors: AccountSelectors, at: number) => {
      vi.setSystemTime(at);
      const picked = await selectors.at(DEVICE).pickForSpawn("task", PROVIDER, { model: OPUS });
      picked.record();
      picked.selected();
      return picked.accountId;
    };

    const before = selectorsOver();
    const one = await pick(before, NOW);
    const two = await pick(before, NOW + 60_000);
    expect([one, two].sort()).toEqual(["first", "second"]);

    // A new process: nothing in memory, only the record.
    const after = selectorsOver();
    expect(await pick(after, NOW + 120_000)).toBe(one);
    db.close();
  });
});
