/**
 * The resting builder's lane gate, a bounded check (INF-10951's approved plan,
 * part 1, "Formal verification": "while it rests with no open conversation, no
 * listed kind starts a model turn, and no other row is dropped").
 *
 * The rule, from the plan's words: while every standing approval on the task
 * waits at its current version on the batch line, the host's merge queue, the
 * host's required review, checks still running with none failed, or the host
 * still working out the merge, and no conversation is open, a row of a listed
 * notice kind leaves the lane with one timeline line; every other row, and
 * every row in any other state, stays on the lane for its delivery.
 *
 * A background job's end is never a listed kind: an approved builder whose
 * own job ended while it rested - exited, or cut off by an app quit, a crash
 * or its client's end and told at the next start - hears that end as a turn,
 * so every variant of it stays on the lane in every state.
 *
 * Every case runs the real gate (`CrewFacts.keepRestingQuiet`, which reads
 * `keptMergeRestsNow` and `quietRow`) over a lane holding one row of every
 * wake kind and variant at once, against every kept-merge wait.
 */
import type { ForgeCheckState } from "@shared/checkSnapshot";
import { inLanguage } from "@shared/i18n/current";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { wordSaid } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { HEAD, PR, standingApproval } from "../../../tests/helpers/settleHarness";
import type { InboxRow } from "../storage/inboxStore";
import type { MergeAuthorization, MergeWait, TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import { CrewFacts } from "./crewFacts";
import { longChecksWake, restingNotedLine } from "./restingBuilder";
import { renderWake, WAKE_KINDS, type WakeFacts } from "./wakes";

const NEWER = "b".repeat(40);

/** Every kept-merge wait; the compiler holds the list complete. */
const EVERY_WAIT: Record<MergeWait, true> = {
  conflict: true,
  repair: true,
  evidence: true,
  checks: true,
  cap: true,
  protected: true,
  review: true,
  computing: true,
  draft: true,
  "sign-in": true,
  transient: true,
  outcome: true,
  refused: true,
  guidance: true,
  queue: true,
  "host-queue": true,
  "host-removed": true,
  questions: true,
};

/** The waits the plan names as resting; checks only while none failed. */
const RESTING: ReadonlySet<MergeWait> = new Set(["queue", "host-queue", "review", "computing"]);

type Variant = { label: string; facts: WakeFacts };

/** The rows the plan quiets, by label, typed from its list. */
const QUIET_LABELS = new Set([
  "merge-line",
  "checks-settled:running",
  "checks-settled:observed-running",
  "merge-continued:refused",
  "batch-trial-not-started",
  "base-approval-ended",
  "dependency-closed",
  "run-watch:passed",
  "job-bound",
  "batch-rebuild:cancelled",
]);

const check = (state: ForgeCheckState, manual?: true) => ({
  name: "build",
  state,
  ...(manual ? { manual } : {}),
});

/** One row per kind, and for the kinds the plan reads further, one per case it names. */
function variants(): Variant[] {
  const of = (facts: Record<string, unknown>) => facts as unknown as WakeFacts;
  const rows: Variant[] = [];
  for (const kind of WAKE_KINDS) {
    if (kind === "checks-settled") {
      const settled = (label: string, fields: Record<string, unknown>) =>
        rows.push({ label: `checks-settled:${label}`, facts: of({ kind, ...fields }) });
      settled("running", { outcome: "timed-out", head: HEAD, checks: [check("pending")] });
      settled("observed-running", { outcome: "observed", head: HEAD, checks: [check("pending")] });
      settled("none-started", { outcome: "timed-out", head: HEAD, noneStarted: true, checks: [] });
      settled("failed", { outcome: "failed", head: HEAD, checks: [check("failure")] });
      settled("first-failure", {
        outcome: "first-failure",
        head: HEAD,
        checks: [check("failure"), check("pending")],
      });
      settled("observed-red", {
        outcome: "observed",
        head: HEAD,
        checks: [check("pending"), check("failure")],
      });
      settled("manual", { outcome: "observed", head: HEAD, checks: [check("pending", true)] });
      settled("finished", { outcome: "finished", head: HEAD, checks: [check("success")] });
      settled("unreadable", { outcome: "unreadable", head: HEAD, problem: "no answer" });
      settled("other-version", { outcome: "timed-out", head: NEWER, checks: [check("pending")] });
      continue;
    }
    if (kind === "merge-continued") {
      const base = { kind, change: `#${PR}`, text: "words" };
      rows.push({ label: "merge-continued:refused", facts: of({ ...base, ok: false }) });
      rows.push({ label: "merge-continued:merged", facts: of({ ...base, ok: true }) });
      rows.push({
        label: "merge-continued:unknown",
        facts: of({ ...base, ok: false, unknown: true }),
      });
      continue;
    }
    if (kind === "run-watch") {
      for (const outcome of ["passed", "failed", "first-failure", "cancelled", "unreadable"])
        rows.push({
          label: `run-watch:${outcome}`,
          facts: of({ kind, outcome, runId: 1, name: "ci" }),
        });
      continue;
    }
    if (kind === "batch-rebuild") {
      const base = {
        kind,
        head: HEAD,
        reason: "clash",
        branch: "batch",
        on: NEWER,
        members: [],
        approval: "kept",
      };
      rows.push({ label: "batch-rebuild:cancelled", facts: of({ ...base, cancelled: true }) });
      rows.push({ label: "batch-rebuild:rebuild", facts: of(base) });
      continue;
    }
    if (kind === "job-exit") {
      // Each way a job's end reaches its owner (`jobEnd`, `JobEnds.clientEnded`).
      const base = { kind, to: "crewmate", jobId: "j1", command: "pnpm vitest run", tail: "" };
      const end = (label: string, fields: Record<string, unknown>) =>
        rows.push({ label: `job-exit:${label}`, facts: of({ ...base, ...fields }) });
      end("exited", { exitCode: 0, durationMs: 4000 });
      end("failed", { exitCode: 1, durationMs: 4000 });
      end("quit", { exitCode: null, durationMs: 4000, interrupted: "quit" });
      end("crash", { exitCode: null, durationMs: 0, interrupted: "crash" });
      end("client", { exitCode: null, durationMs: 4000, interrupted: "client" });
      continue;
    }
    if (kind === "dependency-closed") {
      const dependency = { key: "INF-2763", title: "Repair main", pullRequest: 1062 };
      rows.push({ label: kind, facts: of({ kind, dependency, closed: "done", wait: "blocks" }) });
      continue;
    }
    rows.push({ label: kind, facts: of({ kind }) });
  }
  return rows;
}

type Approval = { label: string; approval?: MergeAuthorization };

function approvals(): Approval[] {
  const at = (on: MergeWait) => ({ on, head: HEAD, at: 1 });
  return [
    { label: "none" },
    { label: "standing, not waiting", approval: standingApproval() },
    ...(Object.keys(EVERY_WAIT) as MergeWait[]).map((on) => ({
      label: `standing on ${on}`,
      approval: standingApproval({ waiting: at(on) }),
    })),
    {
      label: "ended in the queue",
      approval: standingApproval({ status: "consumed", waiting: at("queue") }),
    },
    {
      label: "waiting at an older version",
      approval: standingApproval({ waiting: { on: "queue", head: NEWER, at: 1 } }),
    },
  ];
}

const READINGS = {
  running: { headSha: HEAD, items: [check("pending")], absenceDeclared: false },
  red: { headSha: HEAD, items: [check("pending"), check("failure")], absenceDeclared: false },
  manual: { headSha: HEAD, items: [check("pending", true)], absenceDeclared: false },
  unread: undefined,
} as const;

type State = {
  approval: Approval;
  reading: keyof typeof READINGS;
  moved: boolean;
  open: boolean;
  status: "active" | "done";
};

function recordOf(state: State): TaskRecord {
  return {
    id: "task-1",
    kind: "work",
    status: state.status,
    branch: "fm/task-meter",
    delivery: {
      mode: "queue-pr",
      prNumber: PR,
      headSha: HEAD,
      ...(READINGS[state.reading] ? { checks: READINGS[state.reading] } : {}),
      ...(state.approval.approval ? { mergeAuthorization: state.approval.approval } : {}),
      ...(state.moved ? { unpushed: { pushed: HEAD, head: NEWER, commits: [NEWER] } } : {}),
    },
  } as unknown as TaskRecord;
}

/** What the rule says rests, worked out from the plan's words, never from the code under test. */
function rests(state: State): boolean {
  const kept = state.approval.approval;
  if (state.status !== "active" || state.moved || kept?.status !== "standing") return false;
  const wait = kept.waiting;
  if (!wait || wait.head !== HEAD) return false;
  if (wait.on === "checks") return state.reading === "running";
  return RESTING.has(wait.on);
}

/** Runs the real gate over a lane holding every variant once, and answers which rows it kept. */
function runGate(state: State, rows: readonly Variant[]) {
  const record = recordOf(state);
  const lane = rows.map(
    (row, at) =>
      ({
        id: at + 1,
        recipient: record.id,
        facts: row.facts,
        deliveredAt: null,
        escalatedAt: null,
      }) as unknown as InboxRow,
  );
  // A row already in a turn's hands, and words with no kind, are never the gate's.
  const inFlight = {
    id: lane.length + 1,
    recipient: record.id,
    facts: { kind: "merge-line", line: "queue", head: HEAD },
    deliveredAt: 5,
    escalatedAt: null,
  } as unknown as InboxRow;
  const words = {
    id: lane.length + 2,
    recipient: record.id,
    text: "Carry on.",
    deliveredAt: null,
    escalatedAt: null,
  } as unknown as InboxRow;
  const acked: number[] = [];
  const noted: unknown[] = [];
  const told: (string | undefined)[] = [];
  const core = {
    hooks: () => ({ notifyOp: (wake: { once?: string }) => told.push(wake.once) }),
    tasks: new Map(state.open ? [[record.id, {}]] : []),
    moves: { isMoving: () => false },
    options: {
      tasks: {
        get: (id: string) => (id === record.id ? record : undefined),
        graph: { openChildren: () => [] },
        note: (_id: string, _text: string, options: { data: { restingKept?: string } }) =>
          noted.push(options.data.restingKept),
      },
      inbox: {
        allFor: () => [...lane, inFlight, words],
        ack: (ids: number[]) => acked.push(...ids),
      },
    },
  } as unknown as CrewCore;
  new CrewFacts(core).keepRestingQuiet(record.id);
  return { acked, noted, told, inFlight: inFlight.id, words: words.id };
}

function* states(): Generator<State> {
  for (const approval of approvals())
    for (const reading of Object.keys(READINGS) as (keyof typeof READINGS)[])
      for (const moved of [false, true])
        for (const open of [false, true])
          for (const status of ["active", "done"] as const)
            yield { approval, reading, moved, open, status };
}

describe("a resting builder's lane gate (INF-10951), every kind against every kept-merge wait", () => {
  it("quiets a listed kind only while the change rests with no conversation open, and keeps every other row", () => {
    const rows = variants();
    // The bound: every wake kind the compiler knows, each variant the plan reads further.
    expect(rows.length).toBeGreaterThan(WAKE_KINDS.length);
    let cases = 0;
    let quieted = 0;
    let jobEndsWhileResting = 0;
    for (const state of states()) {
      const expected = rests(state) && !state.open;
      const { acked, noted, told, inFlight, words } = runGate(state, rows);
      const want = rows.flatMap((row, at) =>
        expected && QUIET_LABELS.has(row.label) ? [at + 1] : [],
      );
      const name = `${state.approval.label}, checks ${state.reading}, ${state.moved ? "moved" : "current"}, ${state.open ? "open" : "closed"}, ${state.status}`;
      expect(acked, name).toEqual(want);
      expect(acked, name).not.toContain(inFlight);
      expect(acked, name).not.toContain(words);
      // One timeline line for each row quieted, naming its kind.
      expect(noted, name).toEqual(want.map((id) => rows[id - 1]?.facts.kind));
      // The captain's choice on the review: checks still running past the watch's bound tell the
      // first mate once per version, and nothing else kept does.
      const long = want.some((id) => rows[id - 1]?.label === "checks-settled:running");
      expect(told, name).toEqual(long ? [`kept-checks-long:task-1:${HEAD}`] : []);
      cases += rows.length;
      quieted += want.length;
      if (expected)
        jobEndsWhileResting += rows.filter((row) => row.facts.kind === "job-exit").length;
    }
    // Both sides of the rule were reached, and every job's end was offered while the builder rests.
    expect(quieted).toBeGreaterThan(0);
    expect(cases).toBeGreaterThan(quieted);
    expect(jobEndsWhileResting).toBeGreaterThan(0);
  });
});

// The goal's "every new timeline line in every catalog language" (INF-10951,
// part 1), and AGENTS.md's "Every word a person reads ... goes in the
// catalog in every catalog language": a kept row's line says its news in the
// catalog's words for its kind, never the wake's English text for the model.
describe("a resting builder's timeline line for a kept row", () => {
  const kept = variants().filter((row) => QUIET_LABELS.has(row.label));
  const named = (row: Variant) =>
    row.facts.kind === "dependency-closed"
      ? "INF-2763"
      : row.facts.kind === "run-watch"
        ? "ci"
        : undefined;

  it("is worded in every catalog language for each kind kept, naming only the task or run", () => {
    expect(kept.map((row) => row.label).sort()).toEqual([...QUIET_LABELS].sort());
    for (const row of kept) {
      const facts = row.facts;
      const line = restingNotedLine({ facts });
      const english = inLanguage("en", () => wordSaid(line.said));
      const wake = renderWake({ facts }).trim().split("\n")[0] ?? "";
      expect(english, row.label).toBeDefined();
      if (wake) expect(english, row.label).not.toContain(wake);
      for (const language of CATALOG_LANGUAGES) {
        const worded = inLanguage(language, () => wordSaid(line.said));
        expect(worded, `${row.label} in ${language}`).toBeDefined();
        if (language !== "en") expect(worded, `${row.label} in ${language}`).not.toBe(english);
        const name = named(row);
        if (name) expect(worded, `${row.label} in ${language}`).toContain(name);
      }
    }
  });
});

// INF-12070: a resting change whose only pending check was the batch line's own mark read to the
// first mate as checks still running, so it waited on checks that had finished while no batch took
// the change. The mark is the app's own, never a running check.
describe("the first mate's wake when a resting change's checks run past the watch", () => {
  const record = { id: "task-1", title: "Fix the footer" };
  const timedOut = (checks: { name: string; state: ForgeCheckState }[]): WakeFacts => ({
    kind: "checks-settled",
    outcome: "timed-out",
    change: `PR #${PR}`,
    head: HEAD,
    checks,
    waitedMs: 2 * 60 * 60_000,
  });
  const outcomeOf = (facts: WakeFacts) => {
    const wake = longChecksWake(record, facts);
    return wake?.facts?.kind === "settled" ? wake.facts.outcome : undefined;
  };

  it("says the change waits for a batch when only the batch line's mark is pending", () => {
    const outcome = outcomeOf(
      timedOut([
        { name: "linux-checks", state: "success" },
        { name: "mac-checks", state: "success" },
        { name: "infinitary/queue", state: "pending" },
      ]),
    );
    expect(outcome).toContain("whose own checks have finished");
    expect(outcome).toContain("the change waits for a batch to take it");
    expect(outcome).not.toContain("still run");
  });

  it("names only the change's own checks still running, and that a batch follows", () => {
    const outcome = outcomeOf(
      timedOut([
        { name: "linux-checks", state: "pending" },
        { name: "mac-checks", state: "success" },
        { name: "infinitary/queue", state: "pending" },
      ]),
    );
    expect(outcome).toContain(
      `the checks of ${HEAD}, which still run (linux-checks) past the host's watch of them, and then waits for a batch to take it`,
    );
  });
});
