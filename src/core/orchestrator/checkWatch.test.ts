import { BATCH_STATUS_WORDS } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { LEFT_OUT_WORDS } from "../batches/combine";
import type { ForgeReadiness } from "../forge";
import { REQUEST_QUIET_MS } from "../session/requestLimit";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import type { MergeWait } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  armWatch,
  CHECK_REFRESH_MS,
  CHECK_WATCH_BOUND_MS,
  CHECK_WATCH_FAST_MS,
  CheckWatcher,
  type CheckWatcherHost,
  checkWatchOnce,
  type WatchedReading,
} from "./checkWatch";
import { BATCH_SENT_BACK_WORDS } from "./deliveryWakes";
import {
  COVERED_BATCH_STEP,
  COVERED_OUTSIDE_LEFT_OUT_STEP,
  coveredNextStep,
  keptApprovalLine,
} from "./mergeAuthorization";
import { renderWake, type TypedWake } from "./wakes";

/**
 * The check watch's own clock and outcomes (docs/forge.md, "The check
 * watch"), over the real task record and inbox with a scripted read. The
 * whole path - check_change, the supervisor's tick and steer, a restart -
 * is `crewWatch.git.test.ts` ("the host's check watch").
 */

const HEAD = "cafe0001feedbeef";
const minutes = (n: number) => n * 60_000;

function setup(extra: Partial<CheckWatcherHost> = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: clock });
  const inbox = new InboxStore(db, { now: clock });
  seedTask(tasks, { id: "t1", title: "Ship it", status: "completed", branch: "fm/task-t1" });
  const start = now;
  seedDelivery(tasks, "t1", { ciWatch: armWatch(undefined, HEAD, start) });
  /** What the next read answers; a function reads the moment it is asked. */
  let next: WatchedReading | (() => WatchedReading) = {
    kind: "pending",
    head: HEAD,
    change: "PR #7",
    pending: [{ name: "linux-checks", state: "pending" }],
  };
  const reads: number[] = [];
  const steers: TypedWake[] = [];
  const kept: string[] = [];
  const watcher = new CheckWatcher({
    tasks,
    inbox,
    runKept: (taskId) => kept.push(taskId),
    read: async () => {
      reads.push(now - start);
      return typeof next === "function" ? next() : next;
    },
    steer: async (taskId, wake) => {
      steers.push(wake);
      if (wake.once) inbox.enqueueSteerOnce(taskId, { ...wake, once: wake.once });
    },
    ...extra,
  });
  return {
    watcher,
    tasks,
    inbox,
    reads,
    steers,
    kept,
    start,
    answer: (reading: WatchedReading | (() => WatchedReading)) => {
      next = reading;
    },
    at: async (ms: number) => {
      now = start + ms;
      await watcher.poll(now);
    },
    watch: () => tasks.get("t1")?.delivery?.ciWatch,
  };
}

describe("CheckWatcher", () => {
  // INF-1555 F21: a refused reading ends or reports through the existing unreadable path, never a running timeout.
  it.each([true, false])(
    "reports a refusal once without a running watch (already watched: %s)",
    async (watched) => {
      const { tasks, start, answer, at, steers, watch } = setup();
      const problem = "GitHub refused access to the remaining checks.";
      seedDelivery(tasks, "t1", {
        ci: "pending",
        ciAt: start,
        prNumber: 7,
        ciWatch: watched ? armWatch(undefined, HEAD, start) : undefined,
        ciObservation: { id: "refused-list", signature: "refused-list", forwarded: false },
      });
      answer({ kind: "failed", transient: false, problem, observationId: "refused-list" });
      await at(minutes(watched ? 1 : 5));
      expect(steers).toHaveLength(1);
      expect(steers[0]?.facts).toMatchObject({
        kind: "checks-settled",
        outcome: "unreadable",
        problem,
      });
      expect(renderWake(steers[0]!)).not.toContain("still running");
      expect(watch()).toBeUndefined();
      expect(tasks.get("t1")?.delivery?.ciObservation?.forwarded).toBe(true);
      await at(CHECK_WATCH_BOUND_MS + minutes(5));
      expect(steers).toHaveLength(1);
    },
  );

  it("forwards an unacknowledged observation once across restart, without deciding readiness (INF-1177 piece 0)", async () => {
    const { tasks, inbox, at, start, answer, steers } = setup();
    seedDelivery(tasks, "t1", {
      ciWatch: undefined,
      ci: "green",
      ciAt: start,
      prNumber: 7,
      ciObservation: { id: "observation-one", signature: "failed-check-reading", forwarded: false },
    });
    const reading: WatchedReading = {
      kind: "finished",
      observationId: "observation-one",
      head: HEAD,
      change: "PR #7",
      checks: [{ name: "linux-checks", state: "failure" }],
    };
    answer(reading);
    await at(minutes(5));
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({
      once: "check-observation:observation-one",
      facts: { kind: "checks-settled", outcome: "observed", checks: reading.checks },
    });
    expect(tasks.get("t1")?.delivery).toMatchObject({
      ci: "green",
      ciObservation: { forwarded: true },
    });
    // The inbox committed, but a crash preceded the delivery acknowledgement.
    seedDelivery(tasks, "t1", {
      ciObservation: { id: "observation-one", signature: "failed-check-reading", forwarded: false },
    });
    const restarted = new CheckWatcher({
      tasks,
      inbox,
      read: async () => reading,
      steer: async (_id, wake) => {
        steers.push(wake);
      },
    });
    await restarted.poll(start + minutes(10));
    expect(steers).toHaveLength(1);
    expect(tasks.get("t1")?.delivery?.ciObservation?.forwarded).toBe(true);
    await restarted.poll(start + minutes(15));
    expect(steers).toHaveLength(1);
  });

  it("does not repeat a watched finish as a quiet-refresh notice after a restart (INF-1177 piece 0)", async () => {
    const { tasks, inbox, at, start, answer, steers } = setup();
    seedDelivery(tasks, "t1", {
      ci: "pending",
      ciAt: start,
      prNumber: 7,
      ciObservation: { id: "watched-finish", signature: "finished-reading", forwarded: false },
    });
    const reading: WatchedReading = {
      kind: "finished",
      observationId: "watched-finish",
      head: HEAD,
      change: "PR #7",
      checks: [{ name: "linux-checks", state: "success" }],
    };
    answer(reading);
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const receipt = tasks.get("t1")!.delivery!.ciObservation!;
    expect(receipt.notice).toBe(steers[0]!.once);
    seedDelivery(tasks, "t1", { ciObservation: { ...receipt, forwarded: false } });
    const restarted = new CheckWatcher({
      tasks,
      inbox,
      read: async () => reading,
      steer: async (_id, wake) => {
        steers.push(wake);
      },
    });
    await restarted.poll(start + minutes(6));
    expect(steers).toHaveLength(1);
    expect(tasks.get("t1")!.delivery!.ciObservation!.forwarded).toBe(true);
    expect(tasks.get("t1")!.delivery!.ci).toBe("pending");
  });

  it("quietly refreshes finished checks, backs off refusals and stops on close", async () => {
    const { tasks, reads, steers, at, start, answer } = setup();
    seedDelivery(tasks, "t1", { ciWatch: undefined, ci: "green", ciAt: start, prNumber: 7 });
    answer({ kind: "failed", transient: false, problem: "sign in again", signIn: true });
    await at(minutes(4));
    expect(reads).toEqual([]);
    await at(minutes(5));
    await at(minutes(6));
    expect(reads).toEqual([minutes(5)]);
    await at(minutes(10));
    expect(reads).toEqual([minutes(5), minutes(10)]);
    expect(steers).toEqual([]);
    tasks.close("t1", { status: "dropped", reason: "discarded", actor: "captain", text: "gone" });
    await at(minutes(20));
    expect(reads).toHaveLength(2);
  });

  // The merge batch's check-refresh journey (tests/e2e/check-refresh.spec.ts)
  // aged a reading the turn-end read had just recorded, and the quiet refresh
  // waited five more minutes: that pass's own mark outlived the reading.
  it("counts the quiet refresh from a recorded reading's own time, whichever pass read it", async () => {
    const { tasks, reads, at, start, answer } = setup();
    seedDelivery(tasks, "t1", { ciWatch: undefined, ci: "green", ciAt: start, prNumber: 7 });
    // Each read records its time on the task, as `ChangeChecks.readWatched` does.
    answer(() => {
      seedDelivery(tasks, "t1", { ciAt: start + (reads.at(-1) ?? 0) });
      return {
        kind: "finished",
        head: HEAD,
        change: "PR #7",
        checks: [{ name: "linux-checks", state: "success" }],
      };
    });
    tasks.turns.markIdle("t1", { at: start + minutes(1) });
    await at(minutes(1) + 1_000);
    expect(reads).toEqual([minutes(1) + 1_000]);
    const readAt = tasks.get("t1")?.delivery?.ciAt ?? 0;
    expect(readAt).toBe(start + minutes(1) + 1_000);
    seedDelivery(tasks, "t1", { ciAt: readAt - CHECK_REFRESH_MS });
    await at(minutes(1) + 2_000);
    expect(reads).toEqual([minutes(1) + 1_000, minutes(1) + 2_000]);
  });

  it("reads every minute for 10 minutes, then every 2, writing nothing but its clock", async () => {
    const { reads, steers, at, watch } = setup();
    for (let minute = 1; minute <= 30; minute++) await at(minutes(minute));
    expect(reads).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30].map(minutes),
    );
    expect(steers).toEqual([]);
    expect(watch()).toMatchObject({ head: HEAD, tries: 20 });
  });

  it("wakes once when the checks are still running at its bound, naming them, and stops", async () => {
    const { reads, steers, at, watch } = setup();
    for (let minute = 1; minute <= 130; minute++) await at(minutes(minute));
    expect(steers).toHaveLength(1);
    expect(steers[0]?.once).toBe(`check-watch:${HEAD}:1000000:end`);
    expect(renderWake(steers[0] as TypedWake)).toBe(
      "The checks on PR #7 at cafe000 are still running after 2h: linux-checks (pending). The app stopped watching them: read them with check_change, and report a blocker if they never finish.",
    );
    expect(watch()).toBeUndefined();
    const readsAtEnd = reads.length;
    await at(minutes(200));
    expect(reads).toHaveLength(readsAtEnd);
    expect(reads.at(-1)).toBeGreaterThanOrEqual(CHECK_WATCH_BOUND_MS);
  });

  it("reads again after a host hiccup, and ends with one wake on a refusal", async () => {
    const { steers, answer, at, watch } = setup();
    answer({ kind: "failed", transient: true, problem: "could not reach GitHub" });
    await at(minutes(1));
    await at(minutes(2));
    expect(steers).toEqual([]);
    expect(watch()).toMatchObject({ tries: 2 });
    answer({ kind: "failed", transient: false, problem: "GitHub answered 404 to GET /repos/o/r" });
    await at(minutes(4));
    expect(steers.map((wake) => renderWake(wake))).toEqual([
      "The app could not read the checks on your pull request, so it stopped watching them: GitHub answered 404 to GET /repos/o/r. Read them with check_change; if that fails too, report it as a blocker.",
    ]);
    expect(watch()).toBeUndefined();
  });

  it("wakes once when the change is gone", async () => {
    const { steers, answer, at, watch } = setup();
    answer({ kind: "gone" });
    await at(minutes(1));
    await at(minutes(2));
    expect(steers.map((wake) => renderWake(wake))).toEqual([
      "Your pull request is no longer open where the project lives, so the app stopped watching its checks. Read it with check_change and carry on.",
    ]);
    expect(watch()).toBeUndefined();
  });

  it("leaves a watch a newer reading re-armed while its read was out to that reading", async () => {
    const { tasks, steers, answer, at, watch, start } = setup();
    const newer = armWatch(undefined, "beadbeef00000002", start + minutes(1));
    answer(() => {
      // The crewmate pushed and read the new head while the host was asking.
      seedDelivery(tasks, "t1", { ciWatch: newer });
      return {
        kind: "finished",
        head: HEAD,
        change: "PR #7",
        checks: [{ name: "linux-checks", state: "success" }],
      };
    });
    await at(minutes(1));
    expect(steers).toEqual([]);
    expect(watch()).toEqual(newer);
  });

  it("never wakes a task that closed while its read was out", async () => {
    const { tasks, steers, answer, at } = setup();
    answer(() => {
      tasks.close("t1", { status: "dropped", reason: "discarded", actor: "captain", text: "gone" });
      return {
        kind: "finished",
        head: HEAD,
        change: "PR #7",
        checks: [{ name: "linux-checks", state: "success" }],
      };
    });
    await at(minutes(1));
    expect(steers).toEqual([]);
  });

  it("clears a watch whose wake already went out without reading or waking again", async () => {
    const { inbox, reads, steers, at, watch } = setup();
    const standing = watch();
    if (!standing) throw new Error("no watch armed");
    inbox.enqueueSteerOnce("t1", {
      facts: {
        kind: "checks-settled",
        outcome: "finished",
        head: HEAD,
        checks: [{ name: "linux-checks", state: "success" }],
      },
      once: checkWatchOnce(standing),
    });
    await at(minutes(1));
    expect(reads).toEqual([]);
    expect(steers).toEqual([]);
    expect(watch()).toBeUndefined();
  });
});

/**
 * INF-4018: the batch check passed a version the captain had already
 * approved, and the watch's "offer its merge when ready" sent the crewmate
 * to raise a repeat card that ended the click. A version the standing
 * approval covers gets no such wake.
 */
// INF-6241: a project that merges in batches has no pull request per task,
// so the app learned a push from the crewmate's shell only when the crewmate
// said so, and a reworked merge card came back on its first version.
describe("CheckWatcher on a branch-only change (INF-6241)", () => {
  const PUSHED = "beef0002cafef00d";

  function branchOnly(awaited = false) {
    const flags = { branch: true, awaited };
    const at = setup({
      readsBranch: () => flags.branch,
      versionAwaited: () => flags.awaited,
    });
    seedDelivery(at.tasks, "t1", {
      ciWatch: undefined,
      ci: "green",
      ciAt: at.start,
      headSha: HEAD,
    });
    // Each read records its time on the task, as `ChangeChecks.readWatched` does.
    const finishedAt =
      (head: string): (() => WatchedReading) =>
      () => {
        seedDelivery(at.tasks, "t1", { ciAt: at.start + (at.reads.at(-1) ?? 0), headSha: head });
        return {
          kind: "finished",
          head,
          change: "fm/task-t1",
          checks: [{ name: "linux", state: "success" }],
        };
      };
    at.answer(finishedAt(HEAD));
    const record = () => {
      const live = at.tasks.get("t1");
      if (!live) throw new Error("The task is gone");
      return live;
    };
    return { ...at, flags, finishedAt, record };
  }

  it("reads it once after a turn ends, owing that read until it finishes, and never on the quiet refresh", async () => {
    const at = branchOnly();
    await at.at(CHECK_REFRESH_MS + minutes(1));
    expect(at.reads).toEqual([]);
    at.tasks.turns.markIdle("t1", { at: at.start + minutes(7) });
    expect(at.watcher.afterTurnReadOwed(at.record())).toBe(true);
    await at.at(minutes(7) + 1_000);
    expect(at.reads).toEqual([minutes(7) + 1_000]);
    expect(at.watcher.afterTurnReadOwed(at.record())).toBe(false);
    await at.at(minutes(30));
    expect(at.reads).toHaveLength(1);
  });

  it("counts a failed read as done, so a failure holds nothing", async () => {
    const at = branchOnly();
    at.answer({ kind: "failed", transient: true, problem: "The host did not answer." });
    at.tasks.turns.markIdle("t1", { at: at.start + minutes(1) });
    await at.watcher.readAfterTurn("t1", at.start + minutes(1) + 1_000);
    expect(at.reads).toHaveLength(1);
    expect(at.watcher.afterTurnReadOwed(at.record())).toBe(false);
  });

  it("reads it when a run watch starts on it and on each fast tick while its merge card waits", async () => {
    const at = branchOnly();
    seedDelivery(at.tasks, "t1", {
      runWatches: [
        {
          runId: 42,
          name: "linux",
          attempt: 1,
          since: at.start + minutes(2),
          nextAt: at.start + minutes(3),
          failureSeen: false,
        },
      ],
    });
    await at.at(minutes(2) + 1_000);
    expect(at.reads).toEqual([minutes(2) + 1_000]);
    await at.at(minutes(3));
    expect(at.reads).toHaveLength(1);
    at.flags.awaited = true;
    await at.at(minutes(2) + 1_000 + CHECK_WATCH_FAST_MS);
    await at.at(minutes(2) + 1_000 + CHECK_WATCH_FAST_MS + 1_000);
    expect(at.reads).toEqual([minutes(2) + 1_000, minutes(2) + 1_000 + CHECK_WATCH_FAST_MS]);
  });

  it("leaves a change the app does not read as a branch alone", async () => {
    const at = branchOnly(true);
    at.flags.branch = false;
    at.tasks.turns.markIdle("t1", { at: at.start + minutes(1) });
    expect(at.watcher.afterTurnReadOwed(at.record())).toBe(false);
    await at.at(minutes(10));
    expect(at.reads).toEqual([]);
  });

  it.each([
    ["no check started", { pending: [], noneStarted: true }, false],
    [
      "only a check waiting for a person",
      { pending: [{ name: "deploy", state: "pending", manual: true }] },
      false,
    ],
    ["a check running", { pending: [{ name: "linux", state: "pending" }] }, true],
  ] as const)("at a new version with %s, arms a watch: %s", async (_name, reading, arms) => {
    const at = branchOnly();
    at.answer(() => {
      seedDelivery(at.tasks, "t1", { ciAt: at.start + minutes(1) + 1_000, headSha: PUSHED });
      return {
        kind: "pending",
        head: PUSHED,
        change: "fm/task-t1",
        ...reading,
        pending: [...reading.pending],
      };
    });
    at.tasks.turns.markIdle("t1", { at: at.start + minutes(1) });
    await at.at(minutes(1) + 1_000);
    expect(at.watch() !== undefined).toBe(arms);
  });
});

describe("CheckWatcher at a version the captain's approval covers (INF-4018)", () => {
  function approve(tasks: TaskService) {
    seedDelivery(tasks, "t1", {
      prNumber: 7,
      headSha: HEAD,
      mergeAuthorization: {
        version: 1,
        id: "kept-1",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "card-t1-merge", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: "meter",
          host: "github.com",
          owner: "octo",
          name: "meter",
          prNumber: 7,
          branch: "fm/task-t1",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: HEAD,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
        waiting: { on: "queue", head: HEAD, at: 1 },
      },
    });
  }

  // The reviewer's finding on PR #1673: that wake was the turn whose end ran
  // the kept merge, so the watch runs the approval in its place.
  it("sends no wake when every check passed there, and runs the approval instead", async () => {
    const { tasks, answer, at, steers, kept, watch } = setup();
    approve(tasks);
    answer({
      kind: "finished",
      head: HEAD,
      change: "PR #7",
      checks: [
        { name: "typecheck-lint-build", state: "success" },
        { name: "infinitary/queue", state: "success" },
      ],
    });
    await at(minutes(1));
    expect(steers).toEqual([]);
    expect(kept).toEqual(["t1"]);
    expect(watch()).toBeUndefined();
  });

  it("still wakes on a failure there, with the approval's line and no merge offer", async () => {
    const { tasks, answer, at, steers, kept } = setup();
    approve(tasks);
    answer({
      kind: "finished",
      head: HEAD,
      change: "PR #7",
      checks: [
        { name: "typecheck-lint-build", state: "failure" },
        { name: "infinitary/queue", state: "success" },
      ],
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const words = renderWake(steers[0]!);
    expect(words).toContain(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(words).toContain("Put up no merge card: the approval waits for these checks.");
    expect(words).toContain("Merge anyway case");
    expect(words).not.toContain("offer its merge when ready");
    expect(kept).toEqual([]);
  });

  // INF-3208 (docs/forge.md, "A held batch"): no checks override passes a
  // batch, so a failed batch check wakes with the repair's route alone.
  it("wakes on a failed batch there with the repair's route, never Merge anyway", async () => {
    const { tasks, answer, at, steers, kept } = setup();
    approve(tasks);
    const words = BATCH_STATUS_WORDS.failed(["typecheck-lint-build"]);
    seedDelivery(tasks, "t1", { queueStatus: { head: HEAD, kind: "failed", words } });
    answer({
      kind: "finished",
      head: HEAD,
      change: "PR #7",
      checks: [
        { name: "typecheck-lint-build", state: "success" },
        { name: "infinitary/queue", state: "failure" },
      ],
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const approval = tasks.get("t1")?.delivery?.mergeAuthorization;
    if (!approval) throw new Error("No approval");
    const said = renderWake(steers[0]!);
    expect(said).toContain(coveredNextStep(approval, "batch"));
    expect(said).not.toContain("Merge anyway case");
    expect(kept).toEqual([]);
  });

  // A reviewed outside pull request its click put in line (docs/forge.md, "An outside pull
  // request in a batch"), with the batch check its last reading kept.
  function outsideInBatch(queueStatus: { kind: "failed"; words: string; leftOut?: true }) {
    const watched = setup();
    approve(watched.tasks);
    seedDelivery(watched.tasks, "t1", {
      checkTarget: {
        id: "review-7",
        kind: "github",
        host: "github.com",
        owner: "octo",
        name: "meter",
        number: 7,
        headSha: HEAD,
        headRepo: "lin/meter",
        base: "main",
        branch: "patch-1",
        method: "squash",
        title: "feat(report): add a total row",
        at: 1,
        batch: true,
      },
      queueStatus: { head: HEAD, ...queueStatus },
    });
    watched.answer({
      kind: "finished",
      head: HEAD,
      change: "PR #7",
      checks: [
        { name: "typecheck-lint-build", state: "success" },
        { name: "infinitary/queue", state: "failure" },
      ],
    });
    return watched;
  }

  // Intent: INF-7279's approved plan, "If a batch is held because of the outside change's own
  // code, the change goes back to its review task. That task shows a changes-requested reply on a
  // card and sends it only on the captain's click" - a failed batch of one included.
  it("wakes a reviewed outside pull request's task on its failed batch with the reply to its author, not a repair of its own", async () => {
    const { at, steers } = outsideInBatch({
      kind: "failed",
      words: BATCH_STATUS_WORDS.failed(["typecheck-lint-build"]),
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const said = renderWake(steers[0]!);
    expect(said).toContain(BATCH_SENT_BACK_WORDS.outside);
    expect(said).not.toContain(COVERED_BATCH_STEP);
  });

  // The same plan keeps the changes-requested reply for a batch failing on the contributor's own
  // code: one left out, here because their branch moved past the approved version, failed nothing.
  it("asks the contributor for no changes when its batch left their pull request out", async () => {
    const { at, steers } = outsideInBatch({
      kind: "failed",
      words: BATCH_STATUS_WORDS.leftOut(LEFT_OUT_WORDS.moved),
      leftOut: true,
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const said = renderWake(steers[0]!);
    expect(said).toContain(COVERED_OUTSIDE_LEFT_OUT_STEP);
    expect(said).not.toContain(BATCH_SENT_BACK_WORDS.outside);
  });

  // INF-4161: the pull request merged outside the app while the approval
  // waited on a conflict, between the pass's merge read and its check read.
  // The wake that it is no longer open asked for a repair of that merge.
  it("asks for no repair when the pull request it waits on merged outside the app", async () => {
    const { tasks, answer, at, steers, kept } = setup();
    approve(tasks);
    const approval = tasks.get("t1")?.delivery?.mergeAuthorization;
    if (!approval) throw new Error("No approval");
    const waiting = { ...approval, waiting: { on: "conflict" as const, head: HEAD, at: 1 } };
    seedDelivery(tasks, "t1", { mergeAuthorization: waiting });
    // The read records the merge as the check reading does, and the change is gone.
    answer(() => {
      seedDelivery(tasks, "t1", { ci: "merged", headSha: HEAD });
      return { kind: "gone" };
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    const [wake] = steers;
    if (!wake) throw new Error("The merge woke no one.");
    const words = renderWake(wake);
    expect(words).toContain("is no longer open where the project lives");
    expect(words).not.toContain(keptApprovalLine(waiting));
    expect(words).not.toContain("conflictRepair");
    expect(kept).toEqual([]);
  });

  it("offers the merge as before at a version the approval does not cover", async () => {
    const { tasks, answer, at, steers } = setup();
    approve(tasks);
    const pushed = "cafe0002feedbeef";
    seedDelivery(tasks, "t1", { headSha: pushed, ciWatch: armWatch(undefined, pushed, 1_000_000) });
    answer({
      kind: "finished",
      head: pushed,
      change: "PR #7",
      checks: [{ name: "typecheck-lint-build", state: "success" }],
    });
    await at(minutes(1));
    expect(steers).toHaveLength(1);
    expect(renderWake(steers[0]!)).toContain("offer its merge when ready");
  });

  // INF-7527 part B: the watch's read of main's checks never finished, and
  // the task was not read again until the app restarted twelve hours later.
  it("lets go of a read that never answers and reads the task again on a later pass", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let stuck = true;
      const reads: number[] = [];
      const { at } = setup({
        read: () => {
          reads.push(reads.length);
          if (stuck) return new Promise<WatchedReading>(() => {});
          return Promise.resolve({ kind: "pending", head: HEAD, change: "PR #7", pending: [] });
        },
      });
      const first = at(minutes(1));
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toHaveLength(1);
      // Still out: the next pass never doubles it.
      await at(minutes(2));
      expect(reads).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
      await first;
      stuck = false;
      await at(minutes(7));
      expect(reads).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

// Issue #1170: GitHub's branch rules held a kept merge for a minute after its
// checks passed, and a quiet read that then found the pull request clean did
// nothing, so the merge waited for its next timed try. The rule, from the kept
// merge's own words ("runs once GitHub allows it"): a quiet read runs the
// approval exactly when it waits on the branch's rules at the version read and
// GitHub reads that version clean; any other wait, readiness or version runs nothing.
describe("CheckWatcher while a kept merge waits on the branch's rules (#1170)", () => {
  const PUSHED = "cafe0002feedbeef";
  const OLDER = "cafe0000feedbeef";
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
  const EVERY_READINESS: (ForgeReadiness | undefined)[] = [
    "clean",
    "conflict",
    "behind",
    "blocked",
    "computing",
    "draft",
    undefined,
  ];
  /** Where the reading and the recorded wait stand against the approved version. */
  const VERSIONS = [
    { name: "both at the approved version", read: HEAD, waited: HEAD },
    { name: "a push the approval does not cover", read: PUSHED, waited: HEAD },
    { name: "a wait recorded at an older version", read: HEAD, waited: OLDER },
  ] as const;

  /**
   * Records the pull request's checks as read and told at `ciAt`, its approval
   * waiting on `on` at `waited`.
   */
  function wait(
    watched: ReturnType<typeof setup>,
    on: MergeWait,
    waited: string,
    observation: { forwarded: boolean },
    ciAt: number,
  ) {
    seedDelivery(watched.tasks, "t1", {
      ciWatch: undefined,
      ci: "green",
      ciAt,
      prNumber: 7,
      headSha: HEAD,
      ciObservation: { id: "passed-once", signature: "passed-once", ...observation },
      mergeAuthorization: {
        version: 1,
        id: "kept-1",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "card-t1-merge", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: "meter",
          host: "github.com",
          owner: "octo",
          name: "meter",
          prNumber: 7,
          branch: "fm/task-t1",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: HEAD,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
        waiting: { on, head: waited, at: 1 },
      },
    });
  }

  const passed = (head: string, readiness: ForgeReadiness | undefined): WatchedReading => ({
    kind: "finished",
    observationId: "passed-once",
    head,
    change: "PR #7",
    checks: [{ name: "typecheck-lint-build", state: "success" }],
    ...(readiness ? { readiness } : {}),
  });

  it("runs the approval exactly when it waits on the rules at the version GitHub reads clean, for every wait, readiness and version", async () => {
    // One record and watcher serve every case, since a database per case
    // takes minutes: each case writes its own wait and reading, and its quiet
    // refresh comes due one interval after the last case's.
    const watched = setup();
    const { answer, at, kept, start, steers } = watched;
    let due = 0;
    for (const on of Object.keys(EVERY_WAIT) as MergeWait[])
      for (const readiness of EVERY_READINESS)
        for (const version of VERSIONS) {
          wait(watched, on, version.waited, { forwarded: true }, start + due);
          kept.length = 0;
          steers.length = 0;
          answer(passed(version.read, readiness));
          due += CHECK_REFRESH_MS;
          await at(due);
          const runs =
            on === "protected" &&
            readiness === "clean" &&
            version.read === HEAD &&
            version.waited === HEAD;
          const named = `${on}, ${readiness ?? "unread"}, ${version.name}`;
          // Soft, so a failing run names every case the rule breaks.
          expect.soft(kept, named).toEqual(runs ? ["t1"] : []);
          expect.soft(steers, named).toEqual([]);
        }
  });

  it("runs the approval once when the same read also brings passed checks nobody was told of", async () => {
    const watched = setup();
    wait(watched, "protected", HEAD, { forwarded: false }, watched.start);
    watched.answer(passed(HEAD, "clean"));
    await watched.at(CHECK_REFRESH_MS);
    expect(watched.kept).toEqual(["t1"]);
  });
});

describe("armWatch", () => {
  it("keeps the watch on the head it already reads, and starts over on a new one", () => {
    const first = armWatch(undefined, HEAD, 0);
    expect(first).toEqual({ head: HEAD, since: 0, nextAt: minutes(1), tries: 0 });
    const read = { ...first, tries: 3, nextAt: minutes(8) };
    expect(armWatch(read, HEAD, minutes(7))).toBe(read);
    expect(armWatch(read, "beadbeef", minutes(7))).toEqual({
      head: "beadbeef",
      since: minutes(7),
      nextAt: minutes(8),
      tries: 0,
    });
  });
});
