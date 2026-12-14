/**
 * Careful work committed with no review open (INF-7116 fix 3): INF-6937's
 * builder reported its Careful fix "committed and ready for the Careful code
 * review" while a notice it had already heard sat on its lane, so the sort
 * filed the report routine and nobody started the review for 31 hours. The
 * host starts no Careful review by itself, so the report wakes the first
 * mate and the crew status names the wait.
 * Each case drives a real CrewSupervisor through the crew harness with a
 * stand-in for what git answers of the task branch, and reads what it sorts,
 * wakes and answers.
 */
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { IDLE_WAKE_MS } from "./idleLadder";
import { carefulUnreviewedText } from "./reportWakes";

fakeCrewTimersEachTest();

const REPORT =
  "Intent: the meter test passes. What changed: the test awaits the flush. Verified: pnpm test. Risk: low. Not done: nothing. The fix is committed and ready for the Careful code review.";
const HEAD = "9c2e4b1a7d3f5e6c8b0a1d2e3f4a5b6c7d8e9f01";
// What a start refused for a spent allowance says (INF-10760's own refusal, its computer unnamed).
const SPENT =
  "This Mac's Claude allowance for hard tasks is spent; it resets 1pm. Signed in there with room: GPT-5.6 Luna, GPT-5.6 Sol.";
const HOUR = 60 * 60 * 1000;
// Later commits on the same branch.
const NEWER = "5d1f0e2c3b4a69788796a5b4c3d2e1f0a9b8c7d6";
const NEWEST = "a3e9c71b2f4d6085e7c1b9a3d5f20e4c8b6a1d97";
const LATEST = "e7b2d94f1a6c3085d2e9b7a4c1f60d38e5b2a917";
// The report wake's words that ask the first mate to start the review now.
const START_NOW = "start its review with review_of at that version";
const HELD =
  "Start no review now: the builder's next report without a check-back wakes you to start it.";

/** A plain report call, one naming a check-back (with needs_firstmate), or a turn's closing words. */
type Report = "call" | "checkBack" | "checkBackAsk" | "closing";

describe("Careful work committed with no review open", () => {
  async function builder() {
    const crewmate = fakeCrewmate();
    // A background job of the builder's, as the job registry reports it.
    const job = { running: false };
    const h = setup(crewmate, { hasRunningJobs: () => job.running });
    seedProject(h.db, {
      id: "meterlab",
      name: "Meterlab",
      path: scratchDir("inf-careful-review-"),
      origin: "https://github.com/octo/meterlab.git",
      delivery: "queue-pr",
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("fix the meter test"),
      repoId: "meterlab",
      shape: { rigor_ask: "reviewed" },
    });
    await tick();
    // What git answers of the task's branch: commits of its own at `head`.
    const commit = (head = HEAD) => {
      vi.mocked(h.workspace.taskWorkStatus).mockResolvedValue({ dirty: false, unlandedCommits: 1 });
      vi.mocked(h.workspace.branchHead).mockResolvedValue(head);
      return head;
    };
    const report = async () => {
      const onReport = h.specs.at(-1)?.onReport;
      if (!onReport) throw new Error("Missing production report callback");
      await onReport(REPORT, "Committed, ready for its Careful review", {});
      await endTurn(crewmate, taskId);
    };
    // The first report ends the turn the commission started; each later one needs its own.
    let inTurn = true;
    /** One turn of the builder's, ending in a report of the given kind. */
    const reports = async (kind: Report, text: string) => {
      if (!inTurn) {
        const turns = crewmate.promptCalls.length;
        await h.supervisor.steer.steerCrewmate(taskId, "Say where the fix stands.");
        await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(turns + 1));
      }
      inTurn = false;
      const onReport = h.specs.at(-1)?.onReport;
      if (!onReport) throw new Error("Missing production report callback");
      if (kind === "call") await onReport(text, undefined, {});
      if (kind === "checkBack" || kind === "checkBackAsk")
        await onReport(text, undefined, {
          checkBack: { minutes: 20, waitingFor: "the meter suite" },
          ...(kind === "checkBackAsk" ? { needsFirstmate: text } : {}),
        });
      // Closing words are the turn's own text, with no report call.
      job.running = kind === "closing";
      await endTurn(crewmate, taskId, text);
      job.running = false;
    };
    const lastSort = () => h.sorts.filter((sort) => sort.taskId === taskId).at(-1);
    const wake = () => h.ops.filter((line) => line.includes(`reported on task ${taskId}`)).at(-1);
    const review = () => h.supervisor.facts.crewStatus(taskId)[0]?.review;
    // A review the first mate started whose start was refused, as the host's start leaves it.
    const refusedReview = () => {
      seedTask(h.tasks, {
        id: "review-of-meter",
        parentId: taskId,
        title: "Review: Fix the meter test",
        status: "queued",
        shape: { kind: "review", kind_source: "host:review" },
      });
      h.tasks.starts.returnStart("review-of-meter", { kind: "failed", reason: SPENT });
      return h.tasks.get("review-of-meter")?.key || "review-of-meter";
    };
    return { h, taskId, commit, report, reports, lastSort, wake, review, refusedReview };
  }

  it("wakes the first mate with the committed version and names the wait in crew status", async () => {
    const b = await builder();
    const head = b.commit();
    await b.report();
    expect(b.lastSort()).toMatchObject({ rule: "careful-unreviewed", verdict: "captain" });
    expect(b.wake()).toContain(carefulUnreviewedText({ head }));
    expect(b.review()).toBe(
      `waiting for its Careful review: committed at ${head.slice(0, 7)}, no review open and no pass covering it`,
    );
  });

  it("says nothing of it before the branch holds a commit of its own", async () => {
    const b = await builder();
    // A branch with no commits of its own still names a version: the base it started on.
    vi.mocked(b.h.workspace.branchHead).mockResolvedValue(HEAD);
    await b.report();
    expect(b.lastSort()?.rule).not.toBe("careful-unreviewed");
    expect(b.review()).toBeUndefined();
  });

  it("says nothing of it while a review of the task is open", async () => {
    const b = await builder();
    b.commit();
    seedTask(b.h.tasks, {
      id: "review-of-meter",
      parentId: b.taskId,
      title: "Review: Fix the meter test",
      status: "running",
      shape: { kind: "review", kind_source: "host:review" },
    });
    await b.report();
    expect(b.lastSort()?.rule).not.toBe("careful-unreviewed");
    expect(b.review()).not.toContain("waiting for its Careful review");
  });

  // INF-11397 part 2: INF-10752's review INF-10760 could not start for a
  // spent allowance and counted as open, so nothing woke anyone for 32 hours.
  it("wakes the first mate naming a review whose start was refused, its reason and its wait", async () => {
    const b = await builder();
    b.commit();
    const key = b.refusedReview();
    vi.advanceTimersByTime(32 * HOUR);
    await b.report();
    expect(b.lastSort()).toMatchObject({ rule: "careful-unreviewed", verdict: "captain" });
    const wake = b.wake() ?? "";
    expect(wake).toContain(`its review ${key} could not start (${SPENT})`);
    expect(wake).toContain("has waited 1d 8h since its start was first refused");
    expect(wake).toContain(`start ${key} when it can rather than filing another review`);
    expect(wake).not.toContain("start its review with review_of");
    expect(b.review()).toContain(`its review ${key} could not start (${SPENT})`);
  });

  it("wakes the first mate once its builder idles after its review's start was refused", async () => {
    const b = await builder();
    b.commit();
    await b.report();
    const key = b.refusedReview();
    const idleWakes = () => b.h.ops.filter((line) => line.includes('"held": "idle-stall"'));
    const start = Date.now();
    b.h.supervisor.watch.reconcileIdle(start);
    b.h.supervisor.watch.reconcileIdle(start + IDLE_WAKE_MS);
    b.h.supervisor.watch.reconcileIdle(start + IDLE_WAKE_MS + IDLE_WAKE_MS);
    await tick();
    expect(idleWakes()).toHaveLength(1);
    expect(idleWakes()[0]).toContain(`It waits on its review: its review ${key} could not start`);
    expect(idleWakes()[0]).toContain("so the host did not nudge it");
  });

  it("says nothing of it while a review queued normally waits to start", async () => {
    const b = await builder();
    b.commit();
    seedTask(b.h.tasks, {
      id: "review-of-meter",
      parentId: b.taskId,
      title: "Review: Fix the meter test",
      status: "queued",
      startPolicy: "when-ready",
      shape: { kind: "review", kind_source: "host:review" },
    });
    await b.report();
    expect(b.lastSort()?.rule).not.toBe("careful-unreviewed");
    expect(b.review()).not.toContain("waiting for its Careful review");
  });

  it("says nothing of it once a passed review covers the committed version", async () => {
    const b = await builder();
    const head = b.commit();
    seedDelivery(b.h.tasks, b.taskId, { reviewVerdict: "pass", reviewSha: head });
    await b.report();
    expect(b.lastSort()?.rule).not.toBe("careful-unreviewed");
    expect(b.review()).toBe(`review passed at ${head.slice(0, 7)}`);
  });

  it("says nothing of the version its last report read once a later version's review passed", async () => {
    const b = await builder();
    b.commit();
    await b.report();
    // Fix rounds that end in closing text read no version; the review passed at their last one.
    seedDelivery(b.h.tasks, b.taskId, {
      reviewVerdict: "pass",
      reviewSha: "5d1f0e2c3b4a69788796a5b4c3d2e1f0a9b8c7d6",
      reviewedAt: Date.now(),
    });
    expect(b.review()).toBe("review passed at 5d1f0e2");
  });

  it("says nothing of the version its last report read once a review of the task started since", async () => {
    const b = await builder();
    b.commit();
    await b.report();
    seedTask(b.h.tasks, {
      id: "review-of-meter",
      parentId: b.taskId,
      title: "Review: Fix the meter test",
      status: "cancelled",
      shape: { kind: "review", kind_source: "host:review" },
    });
    expect(b.review()).toBeUndefined();
  });

  it("says nothing of it once the captain lowers the task to Default care", async () => {
    const b = await builder();
    b.commit();
    await b.report();
    b.h.tasks.updateFields(b.taskId, { policies: { rigor: "standard" } }, "captain");
    expect(b.review()).toBeUndefined();
  });

  // INF-11936: a builder that committed early and reported "tests still
  // running, check back in 20 minutes" woke the first mate to start the
  // review of a version it was not done with. Rule: with no review open,
  // a report wakes the first mate to start the review of the builder's
  // newest committed version exactly when it is a report call naming no
  // check-back, never on one naming a check-back, with or without
  // needs_firstmate, or on a turn's closing words while a job runs; a
  // check-back report that still wakes it says to start no review now.
  // Bounded: every order of up to four steps over a new commit, a
  // check-back report, one that also asks the first mate to act, closing
  // words while a job runs and a plain report, so a new commit can fall
  // between a held report and the next plain one.
  type Step = "commit" | Report;
  const STEPS: Step[] = ["commit", "checkBack", "checkBackAsk", "closing", "call"];
  const orders = (length: number): Step[][] =>
    length === 0
      ? [[]]
      : orders(length - 1).flatMap((rest) => STEPS.map((step) => [...rest, step]));
  const runs = [1, 2, 3, 4].flatMap((length) => orders(length));
  const heads = [HEAD, NEWER, NEWEST, LATEST];

  it(`wakes the first mate to start the review only on a report without a check-back (${runs.length} orders)`, async () => {
    for (const sequence of runs) {
      const b = await builder();
      let head: string | undefined;
      let commits = 0;
      for (const [index, step] of sequence.entries()) {
        const label = `${sequence.join(",")} @${index}`;
        if (step === "commit") {
          head = b.commit(heads[commits++]);
          continue;
        }
        const sorts = b.h.sorts.length;
        const ops = b.h.ops.length;
        const text = `${step} ${index}: the meter fix, as it stands.`;
        await b.reports(step, text);
        const woke = b.h.ops.slice(ops).filter((line) => line.includes(text));
        const careful = b.h.sorts
          .slice(sorts)
          .filter((sort) => sort.taskId === b.taskId && sort.rule === "careful-unreviewed");
        if (step === "call" && head) {
          expect(careful, label).toHaveLength(1);
          expect(woke, label).toHaveLength(1);
          expect(woke[0], label).toContain(`committed at ${head.slice(0, 7)}`);
          expect(woke[0], label).toContain(START_NOW);
        } else {
          expect(careful, label).toEqual([]);
          for (const line of woke) expect(line, label).not.toContain(START_NOW);
        }
        // Its ask still wakes the first mate, at the turn's end with the held words.
        if (step === "checkBackAsk") {
          expect(woke.length, label).toBeGreaterThan(0);
          if (head) {
            expect(woke.at(-1), label).toContain(`committed at ${head.slice(0, 7)}`);
            expect(woke.at(-1), label).toContain(HELD);
          }
        }
      }
    }
  }, 240_000);

  // A report another row still wakes on, such as needs_firstmate beside its
  // check-back, must not ask the first mate to start the review either.
  it("tells the first mate a check-back report that asks it to act is not ready for its review", async () => {
    const b = await builder();
    b.commit();
    await b.reports("call", REPORT);
    const newer = b.commit(NEWER);
    const ops = b.h.ops.length;
    const text = "The meter fix is committed; please steer the flush owner while my tests run.";
    await b.reports("checkBackAsk", text);
    const woke = b.h.ops.slice(ops).filter((line) => line.includes(text));
    // The mid-turn relay, which reads the version the last report read, and the turn's end.
    expect(woke).toEqual([
      expect.stringContaining(`committed at ${HEAD.slice(0, 7)}`),
      expect.stringContaining(`committed at ${newer.slice(0, 7)}`),
    ]);
    for (const line of woke) {
      expect(line).toContain(HELD);
      expect(line).not.toContain(START_NOW);
    }
    await b.reports("call", REPORT);
    expect(b.lastSort()).toMatchObject({ rule: "careful-unreviewed", verdict: "captain" });
    expect(b.wake()).toContain(`committed at ${newer.slice(0, 7)}`);
    expect(b.wake()).toContain(START_NOW);
  });

  // INF-11983's F2: row 0d wakes on a check-back report too and asks for the
  // review that reads unread proof, so the same wake must not also say to
  // start no review.
  it("keeps asking for the review that reads unread proof on a check-back report", async () => {
    const b = await builder();
    b.commit();
    seedDelivery(b.h.tasks, b.taskId, {
      validationHead: HEAD,
      liveValidation: { ...noSurfaceProof(HEAD), reviews: [] },
    });
    const text = "Recorded the live validation run; the meter suite still runs.";
    await b.reports("checkBack", text);
    expect(b.lastSort()).toMatchObject({ rule: "proof-unread", verdict: "captain" });
    expect(b.wake()).toContain("waits for an independent reader");
    expect(b.wake()).toContain(START_NOW);
    expect(b.wake()).not.toContain(HELD);
  });
});
