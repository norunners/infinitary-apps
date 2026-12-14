import { BATCH_STATUS_WORDS, WORDS_WAIT_MS } from "@shared/batches";
import { describe, expect, it } from "vitest";
import {
  type Change,
  EXPORT,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import { batchesViewOf } from "../batches/viewSources";
import type { MergeAuthorization, QueueApprovalRemoval } from "../storage/taskRecordTypes";
import type { ChangeChecks } from "./changeChecks";
import { ChangeContext, type ChangeDeliveryOptions } from "./changeContext";
import { ChangeMerge } from "./changeMerge";
import { KeptApproval } from "./keptApproval";
import {
  declareMergeGuidance,
  outstandingGuidance,
  standingAuthorization,
} from "./mergeAuthorization";
import type { SettleServiceHost } from "./settleHost";
import { SettleLocks } from "./settleLocks";

// Intent: the captain's words on INF-11419's card, "we should not take PRs out of a batch
// unnecessarily like that", and the plan they approved (keep-batch-place): words to a crewmate
// whose change is in line or in its batch leave it there; the batch's last look waits for the
// crewmate's declaration; a none declaration lets it merge; changed-work takes the change out at
// once; and with no answer 30 minutes after the checks passed that change leaves the batch
// (the captain's pick, "Wait up to 30 minutes for the answer, then leave that change out").
describe("the captain's words to a crewmate whose change is in its batch, wired to the task record", () => {
  /** The app's kept approval, whose removals reach the batch through the merge's own removal. */
  function kept(at: ReturnType<typeof home>) {
    const merges = new ChangeMerge(
      new ChangeContext({
        tasks: at.tasks,
        repos: at.repos,
        batches: () => at.batches(),
      } as unknown as ChangeDeliveryOptions),
      {} as ChangeChecks,
    );
    return new KeptApproval(
      {
        tasks: at.tasks,
        now: () => 30_000,
        broadcastEvent: () => {},
        removeQueuedApproval: (taskId: string, removal: QueueApprovalRemoval) =>
          merges.removeQueuedApproval(taskId, removal),
      } as unknown as SettleServiceHost,
      new SettleLocks({} as never),
    );
  }

  /** PARSER and EXPORT in one batch, then the captain's words reach PARSER's crewmate. */
  async function wordsInBatch() {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    const approvals = kept(at);
    const mark = approvals.holdForGuidance(PARSER.id);
    expect(mark).toBe(1);
    await approvals.queueMarksSettled(PARSER.id);
    await at.pass();
    return { at, approvals, mark: mark as number };
  }

  /** The crewmate's check_change captainGuidance, as the tool records it and acts on it. */
  async function declare(
    at: ReturnType<typeof home>,
    approvals: KeptApproval,
    mark: number,
    impact: "none" | "changed-work",
  ) {
    const said = declareMergeGuidance(
      at.tasks,
      PARSER.id,
      { mark, impact, evidence: "read the captain's words" },
      30_000,
    );
    expect(said.read).toBe(true);
    if (impact === "changed-work") approvals.guidanceChangedWork(PARSER.id);
    await approvals.queueMarksSettled(PARSER.id);
  }

  const merges = (at: ReturnType<typeof home>) =>
    at.forge.calls.filter((call) => call.startsWith("putIn"));

  it("keeps every member and the batch's version when the captain's words reach a member's crewmate", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    const version = at.record().open?.head;
    const pushed = at.forge.batchHead;
    const approvals = kept(at);
    approvals.holdForGuidance(PARSER.id);
    await approvals.queueMarksSettled(PARSER.id);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
    expect(at.record().open?.head).toBe(version);
    expect(at.record().open?.stale).toBeUndefined();
    expect(at.forge.batchHead).toBe(pushed);
    expect(at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.queueRemovals).toBeUndefined();
  });

  it("keeps a change waiting in line in its place when the captain's words reach its crewmate", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    at.approve(EXPORT);
    const approvals = kept(at);
    approvals.holdForGuidance(EXPORT.id);
    await approvals.queueMarksSettled(EXPORT.id);
    await at.pass();
    expect(at.record().line.map((change) => change.taskId)).toEqual([EXPORT.id]);
  });

  it("takes a change whose crewmate has not yet answered the captain's words into the batch that forms", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    const approvals = kept(at);
    approvals.holdForGuidance(PARSER.id);
    await approvals.queueMarksSettled(PARSER.id);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
  });

  it("sends no merge while a member's words wait, names that task, and merges once its crewmate declares none", async () => {
    const { at, approvals, mark } = await wordsInBatch();
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    await at.pass();
    expect(merges(at)).toEqual([]);
    const key = at.tasks.get(PARSER.id)?.key as string;
    expect(at.record().open?.waits).toEqual([{ taskId: PARSER.id, since: expect.any(Number) }]);
    const version = at.record().open?.head as string;
    for (const member of [PARSER, EXPORT])
      expect(at.batches().status(REPO, member.id, member.head)?.words).toBe(
        BATCH_STATUS_WORDS.waitsFor(key),
      );
    const view = batchesViewOf({ repos: at.repos, batches: at.batches(), tasks: at.tasks });
    expect(view.repos[0]?.open?.waits).toEqual([
      { taskId: PARSER.id, key, title: PARSER.title, since: expect.any(Number) },
    ]);
    await declare(at, approvals, mark, "none");
    await at.pass();
    expect(merges(at)).toEqual([`putIn infinitary-batch/3fa9c1d2 ${version} rebase`]);
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([PARSER.id, EXPORT.id]);
  });

  it("stops naming the task it waited for once its crewmate answers, while the host's merge queue holds the batch", async () => {
    const { at, approvals, mark } = await wordsInBatch();
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    expect(at.record().open?.waits).toHaveLength(1);
    const putIn = at.forge.putIn.bind(at.forge);
    at.forge.putIn = async (...args: Parameters<typeof putIn>) => ({
      ...(await putIn(...args)),
      queued: true as const,
    });
    await declare(at, approvals, mark, "none");
    await at.pass();
    expect(at.record().open?.queued).toBe(at.record().open?.head);
    expect(at.record().open?.waits).toBeUndefined();
    expect(at.batches().status(REPO, EXPORT.id, EXPORT.head)?.words).not.toBe(
      BATCH_STATUS_WORDS.waitsFor(at.tasks.get(PARSER.id)?.key as string),
    );
  });

  it("takes the change out of its batch at once when its crewmate declares that the words changed the work", async () => {
    const { at, approvals, mark } = await wordsInBatch();
    await declare(at, approvals, mark, "changed-work");
    // Before any pass: the declaration itself took it out.
    expect(at.members()).toEqual([EXPORT.id]);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([EXPORT.id]);
  });

  it("leaves out a member whose crewmate has not answered 30 minutes after the checks passed, and the rest merge", async () => {
    const { at } = await wordsInBatch();
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    const since = at.record().open?.waits?.[0]?.since as number;
    const version = at.record().open?.head as string;
    // The captain's pick on the plan: wait up to 30 minutes, then leave that change out. Each
    // clock read moves the test clock by 1 ms, so a minute on each side of the mark keeps every
    // pass's reads inside it.
    at.advance(29 * 60_000);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
    expect(at.record().open?.waits?.[0]?.since).toBe(since);
    expect(merges(at)).toEqual([]);
    at.advance(2 * 60_000);
    await at.pass();
    // PARSER left; EXPORT combined again alone, and the stand-in host reads that version green.
    const [merge, ...more] = merges(at);
    expect(more).toEqual([]);
    expect(merge).not.toContain(version);
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([EXPORT.id]);
    expect(at.record().line).toEqual([]);
    // Its approval still stands, so its kept merge puts it back in line once its crewmate answers.
    expect(at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.status).toBe("standing");
  });

  it("withdraws nothing at a restart while a member's words wait", async () => {
    const { at, approvals } = await wordsInBatch();
    at.restart();
    const approval = at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization as MergeAuthorization;
    approvals.restoreQueueMarks(PARSER.id, approval);
    await approvals.queueMarksSettled(PARSER.id);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
  });
});

// Rule (the same plan, part 6): no batch sends its merge while any member's crewmate has not
// declared the captain's words to it; and (part 2) a change whose words wait when its batch forms
// still joins it. Bounded check: every assignment, for three members, of no words, words before
// the batch forms, words after it formed, words set aside before they reached the crewmate, words
// declared none, words declared none and then newer words, or words declared changed-work, each
// with the checks passing before or 30 minutes before the declarations, run on the real Batches
// and kept approval; each merge the host is sent is read against the task record at that moment.
describe("no batch merges a member whose crewmate has not declared the captain's words", () => {
  const STATES = [
    "plain",
    "before",
    "held",
    "set-aside",
    "none",
    "none-then-new",
    "changed-work",
  ] as const;
  type State = (typeof STATES)[number];
  const MEMBERS = [PARSER, EXPORT, LEGEND];
  // One test per first member's state and timing keeps each within the unit budget.
  const groups: { first: State; late: boolean; cases: State[][] }[] = [];
  for (const late of [false, true])
    for (const first of STATES) {
      const cases: State[][] = [];
      for (const b of STATES) for (const c of STATES) cases.push([first, b, c]);
      groups.push({ first, late, cases });
    }

  it.each(groups)(
    "holds for every case whose first member's words are $first, late $late",
    async ({ late, cases }) => {
      for (const states of cases) {
        let sent = 0;
        const at = home();
        const approvals = new KeptApproval(
          {
            tasks: at.tasks,
            now: () => 30_000,
            broadcastEvent: () => {},
            removeQueuedApproval: (taskId: string, removal: QueueApprovalRemoval) =>
              new ChangeMerge(
                new ChangeContext({
                  tasks: at.tasks,
                  repos: at.repos,
                  batches: () => at.batches(),
                } as unknown as ChangeDeliveryOptions),
                {} as ChangeChecks,
              ).removeQueuedApproval(taskId, removal),
          } as unknown as SettleServiceHost,
          new SettleLocks({} as never),
        );
        const broken: string[] = [];
        const putIn = at.forge.putIn.bind(at.forge);
        at.forge.putIn = async (...args: Parameters<typeof putIn>) => {
          for (const member of at.record().open?.members ?? []) {
            const top = standingAuthorization(at.tasks.get(member.taskId)?.delivery);
            if (!top || outstandingGuidance(top) !== undefined) broken.push(member.taskId);
          }
          sent++;
          return putIn(...args);
        };
        const green = async () => {
          at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
          await at.pass();
        };
        const settled = async () => {
          for (const change of MEMBERS) await approvals.queueMarksSettled(change.id);
        };
        const marks = new Map<string, number>();
        const words = (change: Change) =>
          marks.set(change.id, approvals.holdForGuidance(change.id) as number);
        const of = (state: State) => MEMBERS.filter((_, index) => states[index] === state);
        for (const change of MEMBERS) at.approve(change);
        for (const change of of("before")) words(change);
        await settled();
        await at.pass();
        const formed = at.members() ?? [];
        const leftAtForming = MEMBERS.filter((change) => !formed.includes(change.id)).map(
          (change) => change.id,
        );
        for (const [index, state] of states.entries()) {
          const change = MEMBERS[index] as Change;
          if (state === "plain" || state === "before") continue;
          words(change);
          if (state === "set-aside")
            approvals.strandGuidance(change.id, [{ row: 1, mark: marks.get(change.id) as number }]);
        }
        await settled();
        await green();
        if (late) {
          at.advance(WORDS_WAIT_MS);
          await green();
          await green();
        }
        for (const [index, state] of states.entries()) {
          const change = MEMBERS[index] as Change;
          if (state !== "none" && state !== "none-then-new" && state !== "changed-work") continue;
          const impact = state === "changed-work" ? "changed-work" : "none";
          declareMergeGuidance(
            at.tasks,
            change.id,
            { mark: marks.get(change.id) as number, impact, evidence: "read them" },
            30_000,
          );
          if (impact === "changed-work") approvals.guidanceChangedWork(change.id);
          if (state === "none-then-new") words(change);
          await approvals.queueMarksSettled(change.id);
          await green();
        }
        await green();
        await green();
        // Once every crewmate answered and one change still stands, the batch merges: the check's
        // reading at the merge ran, and waiting never stalls a batch with nothing left to wait for.
        // Late, every member with words left at 30 minutes, before its answer (its crewmate's kept
        // merge puts it back in line, outside this check), so a change with no words merges alone.
        const answered = late
          ? states.includes("plain")
          : states.every((state) => ["plain", "none", "changed-work"].includes(state)) &&
            states.some((state) => state !== "changed-work");
        expect({
          states,
          late,
          broken,
          leftAtForming,
          merges: answered ? sent > 0 : "any",
        }).toEqual({
          states,
          late,
          broken: [],
          leftAtForming: [],
          merges: answered ? true : "any",
        });
      }
    },
  );
});
