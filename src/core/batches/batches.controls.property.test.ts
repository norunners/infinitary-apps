import {
  type BatchChange,
  type BatchControl,
  type BatchRecord,
  repairFixesOf,
} from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";

// Intent: the captain's ask for manual control of their batches and their answer on Stop ("Close
// it: changes go back in line, paused"), as the approved plan writes its three rules:
// 1. While new batches are paused, no batch forms, and no change waiting in line joins one, except
//    a held batch's own approved fix, which still joins its held batch.
// 2. Start now forms a batch only when no batch is open.
// 3. A stopped batch never merges at the stopped version, and its changes go back to the front of
//    the line in their order, each with its approval.
// 4. The app cancels a batch's running checks only at a version the captain stopped, after its
//    pull request read closed, and once for each stop (part 2 of the plan).
// Each case is a seeded sequence of what the captain, the host and the app's passes do, applied
// to the real Batches service; the rules are checked after every step.

const HOUR = 60 * 60 * 1000;
const CASES = 20;
const STEPS = 30;
const SEED = 0x8493;

/** A small seeded generator (mulberry32), so every run tries the same sequences. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const CHANGES: BatchChange[] = [
  ["parser", "fix(parser): read dates with a time zone"],
  ["export", "feat(export): add a CSV export"],
  ["legend", "fix(chart): keep the legend inside the chart"],
  ["axis", "fix(chart): label the time axis in local time"],
  ["cache", "perf(cache): keep the last report in memory"],
].map(([name, title], index) => ({
  taskId: `t-${name}`,
  branch: `fm/task-${name}`,
  head: `${(index + 1).toString(16)}`.repeat(40),
  title: title as string,
  body: `- ${title}`,
  at: (index + 1) * 1_000,
}));

type Step =
  | { kind: "approve"; change: BatchChange }
  | { kind: "withdraw"; change: BatchChange }
  | { kind: "advance"; ms: number }
  | { kind: "pass" }
  | { kind: "checks"; state: "running" | "passed" | "failed" }
  | { kind: "ready" }
  | { kind: "restart" }
  | { kind: "control"; control: BatchControl["control"]; stale: boolean };

function stepOf(next: () => number, unapproved: BatchChange[]): Step {
  const roll = next();
  if (roll < 0.14 && unapproved.length)
    return {
      kind: "approve",
      change: unapproved[Math.floor(next() * unapproved.length)] as BatchChange,
    };
  // An approval ends, as when its task closes: the change leaves the line or its batch.
  const approved = CHANGES.filter((change) => !unapproved.includes(change));
  if (roll < 0.18 && approved.length)
    return {
      kind: "withdraw",
      change: approved[Math.floor(next() * approved.length)] as BatchChange,
    };
  if (roll < 0.24) return { kind: "advance", ms: Math.floor(next() * 4) * HOUR };
  if (roll < 0.4) return { kind: "pass" };
  if (roll < 0.5) {
    const states = ["running", "passed", "failed"] as const;
    return { kind: "checks", state: states[Math.floor(next() * 3)] as (typeof states)[number] };
  }
  if (roll < 0.56) return { kind: "ready" };
  if (roll < 0.6) return { kind: "restart" };
  const controls = ["start-now", "pause", "resume", "stop"] as const;
  return {
    kind: "control",
    control: controls[Math.floor(next() * 4)] as (typeof controls)[number],
    stale: next() < 0.15,
  };
}

/**
 * Rule 1 from `from` to `to`, while `from` was paused: no batch formed, and the open batch,
 * if any, carries none but its own changes.
 */
function notJoined(from: BatchRecord, to: BatchRecord, where: string) {
  if (!from.paused) return;
  if (!from.open) {
    expect(to.open, where).toBeUndefined();
    return;
  }
  const own = new Set(from.open.members.map((member) => member.taskId));
  for (const member of to.open?.members ?? []) expect(own.has(member.taskId), where).toBe(true);
}

async function runCase(seed: number) {
  const next = random(seed);
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  const unapproved = [...CHANGES];
  /** Every version the captain stopped. */
  const stopped = new Set<string>();
  /** How many Stops the app answered without a refusal. */
  let stops = 0;
  const trail: Step[] = [];
  for (let n = 0; n < STEPS; n++) {
    const step = stepOf(next, unapproved);
    trail.push(step);
    // A pass an approval or a control asked for runs first, so the step starts from a settled
    // record; rule 1 holds across that pass too.
    const unsettled = structuredClone(home.record());
    await home.pass();
    const settled = home.record();
    const settling = `seed ${seed}, settling pass before step ${n}: ${JSON.stringify(trail)}`;
    notJoined(unsettled, settled, settling);
    const before = structuredClone(settled);
    const approvalsBefore = new Map(home.approvals);
    let answer: unknown = "none";
    switch (step.kind) {
      case "approve":
        unapproved.splice(unapproved.indexOf(step.change), 1);
        await home.approve(step.change);
        break;
      case "withdraw":
        unapproved.push(step.change);
        home.approvals.delete(step.change.taskId);
        await home.batches.withdraw(REPO, step.change.taskId);
        break;
      case "advance":
        home.advance(step.ms);
        break;
      case "pass":
        await home.pass();
        break;
      case "checks":
        home.host.report([
          step.state === "running"
            ? running("build")
            : step.state === "passed"
              ? passed("build")
              : failed("build"),
        ]);
        break;
      case "ready":
        home.host.ready("clean");
        break;
      case "restart":
        await home.restart();
        break;
      case "control": {
        const control: BatchControl =
          step.control === "stop"
            ? {
                control: "stop",
                head: step.stale
                  ? (CHANGES[0]?.head as string)
                  : (before.open?.head ?? "0".repeat(40)),
              }
            : { control: step.control };
        answer = await home.batches.control(REPO, control);
        // A resume starts a pass of its own; let it finish before the rules are read.
        await home.pass();
        break;
      }
    }
    const after = home.record();
    const where = `seed ${seed}, step ${n}: ${JSON.stringify(trail)}`;

    // Rule 1: while paused, no batch forms and the line joins none - but by the captain's own
    // Start now or Resume. No step here approves a held batch's fix, so none joins one.
    const lifts =
      step.kind === "control" && (step.control === "start-now" || step.control === "resume");
    if (!lifts) notJoined(before, after, where);

    // Rule 2: Start now forms only when no batch is open; with one open it is refused and the batch is unchanged.
    if (step.kind === "control" && step.control === "start-now" && before.open) {
      expect(answer, where).toBeDefined();
      expect(after.open?.head, where).toBe(before.open.head);
    }

    // Rule 3: a stopped batch's changes go back first in line in their order, with their approvals.
    if (step.kind === "control" && step.control === "stop" && answer === undefined) {
      const open = before.open;
      expect(open, where).toBeDefined();
      if (!open) continue;
      stopped.add(open.head);
      const members = open.members.map(({ taskId, head }) => ({ taskId, head }));
      expect(
        after.line.slice(0, members.length).map(({ taskId, head }) => ({ taskId, head })),
        where,
      ).toEqual(members);
      for (const member of members)
        expect(home.approvals.get(member.taskId), where).toBe(approvalsBefore.get(member.taskId));
      expect(after.paused, where).toBeDefined();
    }
    // ...and never merges at the stopped version.
    for (const merge of home.host.merges) expect(stopped.has(merge.head), where).toBe(false);

    // Rule 4: every cancel is of a stopped version whose pull request read closed, one per stop.
    if (step.kind === "control" && step.control === "stop" && answer === undefined) stops += 1;
    for (const cancel of home.host.cancels) {
      expect(stopped.has(cancel.head), where).toBe(true);
      expect(cancel.state, where).toBe("closed");
    }
    expect(home.host.cancels.length, where).toBe(stops);
  }
  return { stops: stopped.size };
}

describe("batch controls, across seeded sequences", () => {
  it("never forms a batch while paused, starts one only when none is open, and never merges a stopped version", async () => {
    let stops = 0;
    for (let n = 0; n < CASES; n++) stops += (await runCase(SEED + n)).stops;
    // The sequences reach a successful Stop, so rule 3 is checked on real stops, not vacuously.
    expect(stops).toBeGreaterThan(0);
  });
});

// Intent: INF-9435 approved plan part 2 (held-repair-set), formal verification rule:
// Every version pushed for a held batch carries exactly its repair set's approved members
// less those sent back plus its approved fixes, and only an answer changes the set.
const HELD_SEED = 0x9435;
const HELD_CASES = 25;
const HELD_STEPS = 30;

const FIX_CHANGES: BatchChange[] = [
  ["fix-a", "fix(parser): repair held batch collision A"],
  ["fix-b", "fix(export): repair held batch collision B"],
].map(([name, title], index) => ({
  taskId: `t-${name}`,
  branch: `fm/task-${name}`,
  head: `${(index + 0xa).toString(16)}`.repeat(40),
  title: title as string,
  body: `- ${title}`,
  at: (index + 10) * 1_000,
}));

type HeldStep =
  | { kind: "approve-waiting"; index: number }
  | { kind: "declare-fix"; index: number }
  | { kind: "withdraw-fix"; index: number }
  | { kind: "approve-fix"; index: number; conflicting: boolean }
  | { kind: "send-back"; memberIndex: number; withFix: boolean }
  | { kind: "try-again" }
  | { kind: "declare-passed" }
  | { kind: "rules-hold" }
  | { kind: "behind" }
  | { kind: "reword"; memberIndex: number }
  | { kind: "move-branch" }
  | { kind: "revoke-member"; memberIndex: number }
  | { kind: "reapprove-member"; memberIndex: number; sameVersion: boolean }
  | { kind: "conflict-member"; memberIndex: number }
  | { kind: "checks"; state: "failed" | "running" | "passed" }
  | { kind: "pass" }
  | { kind: "restart" };

function heldStepOf(next: () => number): HeldStep {
  const roll = next();
  if (roll < 0.08) return { kind: "approve-waiting", index: 2 + Math.floor(next() * 3) };
  if (roll < 0.18) return { kind: "declare-fix", index: Math.floor(next() * 2) };
  if (roll < 0.24) return { kind: "withdraw-fix", index: Math.floor(next() * 2) };
  if (roll < 0.34)
    return { kind: "approve-fix", index: Math.floor(next() * 2), conflicting: next() < 0.25 };
  if (roll < 0.42)
    return { kind: "send-back", memberIndex: Math.floor(next() * 2), withFix: next() < 0.5 };
  if (roll < 0.48) return { kind: "try-again" };
  if (roll < 0.54) return { kind: "declare-passed" };
  if (roll < 0.6) return { kind: "rules-hold" };
  if (roll < 0.66) return { kind: "behind" };
  if (roll < 0.72) return { kind: "reword", memberIndex: Math.floor(next() * 2) };
  if (roll < 0.77) return { kind: "move-branch" };
  if (roll < 0.83) return { kind: "revoke-member", memberIndex: Math.floor(next() * 2) };
  if (roll < 0.89)
    return {
      kind: "reapprove-member",
      memberIndex: Math.floor(next() * 2),
      sameVersion: next() < 0.5,
    };
  if (roll < 0.93) return { kind: "conflict-member", memberIndex: Math.floor(next() * 2) };
  if (roll < 0.96) {
    const states = ["failed", "running", "passed"] as const;
    return { kind: "checks", state: states[Math.floor(next() * 3)] as (typeof states)[number] };
  }
  if (roll < 0.98) return { kind: "restart" };
  return { kind: "pass" };
}

async function runHeldCase(seed: number) {
  const next = random(seed);
  const home = setup();
  // Start with a 2-change batch held on failed checks.
  home.approve(CHANGES[0] as BatchChange);
  home.approve(CHANGES[1] as BatchChange);
  await home.pass();
  home.host.report([failed("unit-tests")]);
  await home.pass();
  const heldBranch = home.open().branch;
  let heldPushes = 0;
  let rewordCount = 0;
  let reapproveVersion = 0;
  const seenCombineRefusals = new Set<string>();

  for (let n = 0; n < HELD_STEPS; n++) {
    const before = structuredClone(home.record());
    if (!before.open || before.open.branch !== heldBranch) break;
    const pushesBefore = home.heard.pushes.length;
    const refusedBefore = home.heard.repairRefused.length;
    const step = heldStepOf(next);
    const where = `held seed ${seed}, step ${n}: ${JSON.stringify(step)}`;
    const isAnswer =
      step.kind === "declare-fix" ||
      step.kind === "withdraw-fix" ||
      step.kind === "send-back" ||
      step.kind === "try-again" ||
      step.kind === "declare-passed";

    switch (step.kind) {
      case "approve-waiting": {
        const waiting = CHANGES[step.index] as BatchChange;
        if (!home.approvals.has(waiting.taskId)) home.approve(waiting);
        await home.pass();
        break;
      }
      case "declare-fix": {
        const fix = FIX_CHANGES[step.index] as BatchChange;
        await home.batches.declareFix(REPO, fix.taskId, fix.head);
        await home.pass();
        break;
      }
      case "withdraw-fix": {
        const fix = FIX_CHANGES[step.index] as BatchChange;
        await home.batches.withdrawFix(REPO, fix.taskId);
        await home.pass();
        break;
      }
      case "approve-fix": {
        const fix = FIX_CHANGES[step.index] as BatchChange;
        if (step.conflicting) home.conflicting.add(fix.taskId);
        else home.conflicting.delete(fix.taskId);
        home.approve(fix);
        await home.pass();
        break;
      }
      case "send-back": {
        const member = before.open.members[step.memberIndex];
        if (member && before.open.hold) {
          await home.batches.answer(
            REPO,
            {
              action: "send-back",
              head: before.open.hold.head,
              changes: [{ taskId: member.taskId, reason: "broke unit-tests" }],
            },
            step.withFix ? FIX_CHANGES[0]?.taskId : undefined,
          );
          await home.pass();
        }
        break;
      }
      case "try-again": {
        if (before.open.hold) {
          await home.batches.answer(REPO, { action: "try-again", head: before.open.hold.head });
          await home.pass();
        }
        break;
      }
      case "declare-passed": {
        if (before.open.hold?.reason === "checks") {
          await home.batches.declarePassed(REPO, before.open.hold.head);
          await home.pass();
        }
        break;
      }
      case "rules-hold": {
        home.host.ready("blocked");
        await home.pass();
        home.host.ready("clean");
        break;
      }
      case "behind": {
        home.host.ready("behind");
        await home.pass();
        break;
      }
      case "reword": {
        const member = before.open.members[step.memberIndex];
        if (member) {
          rewordCount += 1;
          await home.batches.revise(REPO, {
            taskId: member.taskId,
            head: member.head,
            title: `${member.title} (${rewordCount})`,
            body: member.body,
          });
          await home.pass();
        }
        break;
      }
      case "move-branch": {
        home.host.branches.set(heldBranch, `${((n % 9) + 1).toString(16)}`.repeat(40));
        await home.pass();
        break;
      }
      case "revoke-member": {
        const member = before.open.members[step.memberIndex];
        if (member) {
          home.approvals.delete(member.taskId);
          await home.pass();
        }
        break;
      }
      case "reapprove-member": {
        const member = before.open.members[step.memberIndex];
        if (member) {
          if (step.sameVersion) {
            await home.approve(member);
          } else {
            reapproveVersion += 1;
            const head = `e${reapproveVersion.toString(16).padStart(39, "0")}`;
            await home.approve({ ...member, head });
          }
          await home.pass();
        }
        break;
      }
      case "conflict-member": {
        const member = before.open.members[step.memberIndex];
        if (member) {
          home.conflicting.add(member.taskId);
          await home.pass();
          // A second pass must not re-wake on the same combine refusal.
          await home.pass();
          home.conflicting.delete(member.taskId);
        }
        break;
      }
      case "checks": {
        home.host.report([
          step.state === "failed"
            ? failed("unit-tests")
            : step.state === "running"
              ? running("unit-tests")
              : passed("unit-tests"),
        ]);
        await home.pass();
        break;
      }
      case "restart": {
        await home.restart();
        break;
      }
      case "pass": {
        await home.pass();
        break;
      }
    }

    const after = home.record();
    const pushedNow = home.heard.pushes.length > pushesBefore;
    const sameBatch = after.open?.branch === heldBranch;

    // A combine refusal for the same (kind, taskId, head, reason) must not wake twice
    // while the held batch has not pushed a new version carrying it.
    if (pushedNow) seenCombineRefusals.clear();
    for (const ev of home.heard.repairRefused.slice(refusedBefore)) {
      if (ev.reason !== "its approval ended while the batch was held") {
        const key = `${ev.kind}:${ev.taskId}:${ev.head}:${ev.reason}`;
        expect(seenCombineRefusals.has(key), `${where} duplicate combine refusal wake ${key}`).toBe(
          false,
        );
        seenCombineRefusals.add(key);
      }
    }

    // No member with an active refusal in repairSet may be absent from open.members.
    if (sameBatch && after.open && after.repairSet) {
      const openIds = new Set(after.open.members.map((m) => m.taskId));
      for (const m of after.repairSet.members) {
        if (m.refusal && !after.repairSet.sentBack.includes(m.taskId)) {
          expect(openIds.has(m.taskId), `${where} orphan member refusal for ${m.taskId}`).toBe(
            true,
          );
        }
      }
    }

    if (pushedNow && sameBatch && after.open) {
      heldPushes += 1;
      const carriedIds = after.open.members.map((m) => m.taskId);
      const declaredFixIds = new Set(repairFixesOf(after));
      // Every non-fix waiting change (CHANGES[2..4]) must never appear in a held batch's push.
      for (const waiting of CHANGES.slice(2)) {
        expect(carriedIds, where).not.toContain(waiting.taskId);
      }
      // Sent-back members and approval-refused members must never appear in a push.
      const sentBackNow = new Set(after.repairSet?.sentBack ?? []);
      const sentBackStep =
        step.kind === "send-back" ? before.open.members[step.memberIndex]?.taskId : undefined;
      for (const id of sentBackNow) {
        expect(carriedIds, `${where} sent-back member ${id} in push`).not.toContain(id);
      }
      if (sentBackStep) {
        expect(carriedIds, `${where} sent-back member ${sentBackStep} in push`).not.toContain(
          sentBackStep,
        );
      }
      for (const m of before.repairSet?.members ?? []) {
        if (
          m.refusal?.cause === "approval" &&
          home.approvals.get(m.taskId) !== m.head &&
          m.taskId !== sentBackStep
        ) {
          expect(carriedIds, `${where} approval-refused member ${m.taskId} in push`).not.toContain(
            m.taskId,
          );
        }
      }
      // Every approved held member from before (less those sent back or whose approval ended)
      // must be carried in the pushed version.
      for (const member of before.open.members) {
        if (
          member.taskId !== sentBackStep &&
          !sentBackNow.has(member.taskId) &&
          !declaredFixIds.has(member.taskId) &&
          home.approvals.get(member.taskId) === member.head &&
          !home.conflicting.has(member.taskId)
        ) {
          expect(carriedIds, where).toContain(member.taskId);
        }
      }
      // Every approved, non-refused declared fix that was in line before a non-withdrawal combine
      // must be carried in the pushed version (never dropped by a `none` join).
      const beforeFixes = new Set(repairFixesOf(before));
      for (const entry of before.line) {
        if (
          beforeFixes.has(entry.taskId) &&
          declaredFixIds.has(entry.taskId) &&
          !home.conflicting.has(entry.taskId) &&
          home.approvals.get(entry.taskId) === entry.head &&
          step.kind !== "withdraw-fix"
        ) {
          expect(carriedIds, where).toContain(entry.taskId);
        }
      }
    }

    // While a checks-held batch stays open on a non-answer step without an approved fix joining,
    // its member list changes only on answers (prevents silent drop on green rerun / passed).
    if (!isAnswer && sameBatch && after.open && before.open.hold?.reason === "checks") {
      const beforeFixJoining = step.kind === "approve-fix";
      if (!beforeFixJoining) {
        expect(
          after.open.members.map((m) => [m.taskId, m.head]),
          `${where} held members changed without an answer`,
        ).toEqual(before.open.members.map((m) => [m.taskId, m.head]));
      }
    }

    // Only an answer changes the repair set's fixes, sentBack, members or declared pass
    // while the same batch stays held at the same version.
    if (!isAnswer && sameBatch && after.open?.hold) {
      expect(repairFixesOf(after), where).toEqual(repairFixesOf(before));
      if (before.open.hold && after.open.hold.head === before.open.hold.head) {
        expect(after.repairSet?.sentBack ?? [], where).toEqual(before.repairSet?.sentBack ?? []);
        if (before.repairSet?.passed?.head === after.open.hold.head) {
          expect(after.repairSet?.passed, where).toEqual(before.repairSet.passed);
        }
      }
    }
  }
  return heldPushes;
}

describe("a held batch's repair set, across seeded sequences", () => {
  it("carries only approved held members less sent-back plus approved fixes on every push, and only an answer changes the set", async () => {
    let pushes = 0;
    for (let n = 0; n < HELD_CASES; n++) pushes += await runHeldCase(HELD_SEED + n);
    expect(pushes).toBeGreaterThan(0);
  });
});
