import { join } from "node:path";
import type { BatchHoldRow } from "@shared/batches";
import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it, vi } from "vitest";
import { BatchHostForge, commitId, standInGit } from "../../../tests/helpers/batchHost";
import { freshDatabase } from "../../../tests/helpers/database";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { Batches, BatchesOptions } from "../batches/batches";
import { type CombineInput, LEFT_OUT_WORDS, type MergedBase } from "../batches/combine";
import { batchesViewOf } from "../batches/viewSources";
import { BATCH_WORDS } from "../batches/words";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import type { MergeAuthorization, QueueApprovalRemoval } from "../storage/taskRecordTypes";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import type { ChangeChecks } from "./changeChecks";
import { ChangeContext, type ChangeDeliveryOptions } from "./changeContext";
import { ChangeMerge } from "./changeMerge";
import { BATCH_SENT_BACK_WORDS } from "./deliveryWakes";
import { KeptApproval } from "./keptApproval";
import { coveredNextStep } from "./mergeAuthorization";
import { createOwnBatches, runBatchFacts, settleBatchMembers } from "./ownBatches";
import type { SettleServiceHost } from "./settleHost";
import { SettleLocks } from "./settleLocks";
import { TICK_PERIOD_MS } from "./ticker";
import { renderWake, type TypedWake } from "./wakes";

// Intent: the captain's approved plan for batches of their own, piece 1: "The merge
// click, or autonomy, keeps the approval at that version and puts the change in line";
// a change sent back goes back "with a reason" to its own crewmate; "A batch of one
// wakes its own crewmate. For a batch of several the first mate is told once"; and "A
// restart reconciles open batches from the host."
//
// The wiring runs over a fresh task record and project list; the stand-ins are the host
// (its pull request and checks), git, and the owners the wiring only calls.

const REPO = "repo-meter";
const PARSER = {
  id: "parser01",
  title: "fix(parser): read dates with a time zone",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
};
const EXPORT = {
  id: "export02",
  title: "feat(export): add a CSV export",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
};
const LEGEND = {
  id: "legend03",
  title: "fix(chart): keep the legend inside the chart",
  head: "7e6d5c4b3a2918070f6e5d4c3b2a190817263544",
};
type Change = typeof PARSER;
const branchOf = (change: Change) => `fm/task-${change.id}`;

/** The captain's click on a change's merge card: no pull request of its own, at this version. */
function approvalOf(change: Change, patch: Partial<MergeAuthorization> = {}): MergeAuthorization {
  return standingApproval({
    id: `approval-${change.id}`,
    target: {
      repoId: REPO,
      host: "github.com",
      owner: "acme",
      name: "meter",
      branch: branchOf(change),
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: change.head,
    ...patch,
  });
}

function home(
  git:
    | ReturnType<typeof standInGit>
    | ((forge: BatchHostForge) => ReturnType<typeof standInGit>)
    | undefined = undefined,
  /** Whether the start reads the stuck rule's sources, as the app's wiring does. */
  options: { stalled?: true } = {},
) {
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const repos = new RepoRegistry(db, join(scratchDir("infinitary-own-batches-"), "fleet"));
  seedProject(db, {
    id: REPO,
    name: "meter",
    path: "/code/meter",
    origin: "https://github.com/acme/meter.git",
    delivery: "queue-pr",
  });
  const forge = new BatchHostForge();
  let clock = 10_000;
  const tick = () => {
    clock += 1;
    return clock;
  };
  // The real kept approval's end: only a former address's change has its approval ended.
  const approvals = new KeptApproval(
    { tasks, now: () => clock } as unknown as SettleServiceHost,
    new SettleLocks({} as never),
  );
  // The real store's once rule: a wake naming a fact already told goes nowhere.
  const store = new InboxStore(db, { now: () => clock });
  const heard = {
    ran: [] as string[],
    steered: [] as { taskId: string; wake: TypedWake }[],
    told: [] as { wake: TypedWake; origin: string }[],
    regions: [] as string[],
    ticks: [] as { name: string; period: number; run: (now: number) => void }[],
  };
  /** The board's rows as the task protocol lists them, for the stuck rule. */
  const board: BatchHoldRow[] = [];
  /** One run of the app: the wiring as the app builds it when it starts. */
  const start = () =>
    createOwnBatches({
      repos,
      forgeFor: () => forge,
      ticker: {
        now: tick,
        register: (name, period, run) => {
          heard.ticks.push({ name, period, run });
          return () => {};
        },
      },
      tasks,
      presentations: {
        batchRegion: async (taskId, branch) => {
          heard.regions.push(`${taskId} ${branch}`);
          return {
            story: { projectText: "" } as never,
            region: `<!-- the story of ${taskId} -->`,
          };
        },
      },
      inbox: {
        enqueue: (taskId, wake) => {
          heard.steered.push({ taskId, wake: wake as TypedWake });
          return heard.steered.length;
        },
        enqueueWake: (taskId, wake, origin, ref) => {
          const id = store.enqueueWake(taskId, wake, origin, ref);
          if (id !== null) heard.steered.push({ taskId, wake: wake as TypedWake });
          return id;
        },
      },
      late: () => ({
        settling: {
          kept: {
            runMergeAuthorization: async (taskId) => {
              heard.ran.push(taskId);
            },
          },
          // The app's own ending of a kept approval, over the task record.
          approvals,
        },
      }),
      firstmate: () => ({
        notifyOp: (wake, origin, ref) => {
          if (wake.once && store.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref) === null)
            return null;
          heard.told.push({ wake, origin });
          return heard.told.length;
        },
      }),
      note: () => {},
      git: typeof git === "function" ? git(forge) : (git ?? standInGit(forge)),
      ...(options.stalled
        ? {
            stalled: {
              view: (own: Batches) => batchesViewOf({ repos, batches: own, tasks }),
              rows: () => board,
            },
          }
        : {}),
    });
  let batches = start();
  /** A change whose merge card the captain approved, put in line as the merge does. */
  const approve = (change: Change, approval: MergeAuthorization = approvalOf(change)) => {
    insertTask(tasks, { id: change.id, repoId: REPO, branch: branchOf(change) });
    seedDelivery(tasks, change.id, { mergeAuthorization: approval });
    batches.enqueue(REPO, {
      taskId: change.id,
      branch: branchOf(change),
      head: change.head,
      title: change.title,
      body: "",
      at: tick(),
    });
  };
  return {
    tasks,
    repos,
    forge,
    heard,
    board,
    approvals,
    approve,
    enqueue: (change: Parameters<Batches["enqueue"]>[1]) => batches.enqueue(REPO, change),
    pass: () => batches.pass(REPO),
    /** Time passes on the batches' clock. */
    advance(ms: number) {
      clock += ms;
    },
    members: () => batches.record(REPO).open?.members.map((member) => member.taskId),
    record: () => batches.record(REPO),
    batches: () => batches,
    restart() {
      heard.ticks.length = 0;
      batches = start();
    },
  };
}

describe("the batches of a person's own, wired to the task record", () => {
  it("carries a change only while a standing approval of the task's own branch covers that version", async () => {
    const at = home();
    at.approve(PARSER);
    // Approved at an earlier version than the one in line.
    at.approve(
      EXPORT,
      approvalOf(EXPORT, { approvedHead: "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7" }),
    );
    at.approve(LEGEND, approvalOf(LEGEND, { status: "revoked", reason: "withdrawn" }));
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
    expect(at.record().line).toEqual([]);
  });

  it("carries an approval that waits behind another of the same task, and none of a closed task", async () => {
    const at = home();
    // The approval in front is of a pull request the task reviewed; the task's own change waits behind it.
    at.approve(
      PARSER,
      approvalOf(PARSER, {
        id: "approval-review",
        review: { id: "review-1" } as MergeAuthorization["review"],
        queued: [approvalOf(PARSER)],
      }),
    );
    at.approve(EXPORT);
    at.tasks.close(EXPORT.id, { status: "dropped", reason: "cancelled", actor: "captain" });
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
  });

  // An outside pull request a review task approved on its saved-story card, put in line.
  function outsideApproved(at: ReturnType<typeof home>) {
    const head = "5d4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a";
    const review = {
      id: "review-111",
      kind: "github",
      host: "github.com",
      owner: "acme",
      name: "meter",
      number: 111,
      headSha: head,
      headRepo: "contributor/meter",
      base: "main",
      branch: "date-parsing",
      method: "squash",
      title: "fix(parser): accept a trailing Z",
      at: 1,
      batch: true,
    } satisfies MergeReview;
    insertTask(at.tasks, { id: "review01", repoId: REPO, branch: "fm/task-review01" });
    seedDelivery(at.tasks, "review01", {
      checkTarget: review,
      mergeAuthorization: standingApproval({
        id: "approval-outside",
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "acme",
          name: "meter",
          branch: "date-parsing",
          prNumber: 111,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: head,
      }),
    });
    at.enqueue({
      taskId: "review01",
      branch: "date-parsing",
      head,
      title: review.title,
      body: "",
      at: 1,
      number: 111,
      fork: "contributor/meter",
    });
    return head;
  }

  // Intent: INF-7279's approved plan, "The click on a reviewed fork pull request's merge card puts
  // the reviewed version in line" - the saved-story merge card included, whose kept approval names
  // the review only by its pull request's number and the contributor's branch.
  it("carries an outside pull request approved on its saved-story card, whose approval names its review only by number", async () => {
    const at = home();
    outsideApproved(at);
    await at.pass();
    expect(at.members()).toEqual(["review01"]);
  });

  // Intent: INF-7279's approved plan, "If a batch is held because of the outside change's own
  // code, the change goes back to its review task. That task shows a changes-requested reply on a
  // card and sends it only on the captain's click."
  it("tells an outside pull request's review task, once its batch sends it back, to ask its author for changes and never to repair it on the batch", async () => {
    const at = home();
    at.approve(PARSER);
    const head = outsideApproved(at);
    await at.pass();
    expect([...(at.members() ?? [])].sort()).toEqual([PARSER.id, "review01"]);
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    await at.batches().answer(REPO, {
      action: "send-back",
      head: at.forge.batchHead,
      changes: [{ taskId: "review01", reason: "its date test fails on the batch's version" }],
    });
    const sent = at.heard.steered.find((entry) => entry.taskId === "review01");
    expect(sent?.wake.facts).toMatchObject({ kind: "batch-sent-back", head, outside: true });
    const said = renderWake(sent!.wake);
    expect(said).toContain(BATCH_SENT_BACK_WORDS.outside);
    expect(said).not.toContain(BATCH_SENT_BACK_WORDS.reproof);
  });

  it("publishes each change's own story on a batch of several", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    expect(at.heard.regions).toEqual([
      `${PARSER.id} ${branchOf(PARSER)}`,
      `${EXPORT.id} ${branchOf(EXPORT)}`,
    ]);
    expect(at.forge.batch?.body).toContain(`<!-- the story of ${PARSER.id} -->`);
    expect(at.forge.batch?.body).toContain(`<!-- the story of ${EXPORT.id} -->`);
  });

  it("tells the first mate once about a held batch of several, naming each change by its task's key", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([
      { name: "build", state: "success" },
      { name: "unit-tests", state: "failure" },
    ]);
    await at.pass();
    await at.pass();
    expect(at.heard.told).toEqual([
      {
        origin: "agent",
        wake: {
          facts: {
            kind: "batch-held",
            project: { id: REPO, name: "meter" },
            change: "#31",
            url: "https://github.com/acme/meter/pull/31",
            head: at.forge.batchHead,
            checks: ["unit-tests"],
            members: [
              { task: at.tasks.get(PARSER.id)?.key, title: PARSER.title },
              { task: at.tasks.get(EXPORT.id)?.key, title: EXPORT.title },
            ],
          },
        },
      },
    ]);
    // Its members' own crewmates are not woken: the first mate starts one repair.
    expect(at.heard.ran).toEqual([]);
    expect(at.heard.steered).toEqual([]);
  });

  // Intent: the captain's ask that a held batch show who repairs it: once a repair is
  // recorded, a later hold of the same batch names that repair by its task's key, so the
  // first mate steers it rather than starting another.
  it("names the recorded repair by its task's key when the same batch holds again", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    // The repair is an open task of the project's: here the export change's own task.
    expect(await at.batches().markRepair(REPO, EXPORT.id)).toBeUndefined();
    const head = at.record().open?.head as string;
    expect(await at.batches().answer(REPO, { action: "try-again", head })).toBeUndefined();
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    expect(at.heard.told).toHaveLength(2);
    expect(at.heard.told.at(-1)?.wake.facts).toMatchObject({
      kind: "batch-held",
      repair: at.tasks.get(EXPORT.id)?.key,
    });
    expect(at.tasks.get(EXPORT.id)?.key).toMatch(/^[A-Z]+-\d+$/);
  });

  // Intent: INF-9564's plan, part stuck-batch-wakes-first-mate, with the captain's stuck_wake
  // answer "Show it in red and tell your first mate once": a held version that nothing moves
  // reaches the first mate once, naming the hold's checks and the repair's key and state.
  it("tells the first mate once when a held batch's repair stops and nothing else moves it", async () => {
    const at = home(undefined, { stalled: true });
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([
      { name: "build", state: "success" },
      { name: "unit-tests", state: "failure" },
    ]);
    await at.pass();
    const repair = "task-repair";
    insertTask(at.tasks, { id: repair, repoId: REPO });
    expect(await at.batches().markRepair(REPO, repair)).toBeUndefined();
    const look = () => at.heard.ticks.find((tick) => tick.name === "batches-stalled")?.run(0);
    const stalled = () =>
      at.heard.told.filter((told) => told.wake.facts.kind === "batch-stalled").map((t) => t.wake);
    const row = { id: repair, status: "active", waits: [], waitingCardId: null };
    at.board.push({ ...row, activity: "running" });
    look();
    look();
    expect(stalled()).toEqual([]);
    // Its crewmate ends its turn with no wait: the next look sees it stopped, the one after tells.
    at.board.splice(0, 1, { ...row, activity: "idle" });
    look();
    expect(stalled()).toEqual([]);
    look();
    look();
    const head = at.forge.batchHead;
    expect(stalled()).toEqual([
      {
        facts: {
          kind: "batch-stalled",
          project: { id: REPO, name: "meter" },
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          head,
          checks: ["unit-tests"],
          repair: { task: at.tasks.get(repair)?.key, status: "active", activity: "idle" },
        },
        once: `batch-stalled:${REPO}:${head}`,
      },
    ]);
    // A restart forgets its looks, and the inbox's once rule still holds that version.
    at.restart();
    at.heard.ticks.find((tick) => tick.name === "batches-stalled")?.run(0);
    at.heard.ticks.find((tick) => tick.name === "batches-stalled")?.run(0);
    expect(stalled()).toHaveLength(1);
  });

  // Intent: outside issue #355, INF-10303's plan spec 3: a batch version no check started on two
  // hours after its push wakes the first mate once, beside batch-stalled, so a project whose
  // pull requests run no checks, or a pull request the host never started runs for, never waits
  // in silence.
  it("tells the first mate once when no check has started on a batch version two hours after its push", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([], "clean");
    await at.pass();
    const told = () =>
      at.heard.told.filter((t) => t.wake.facts.kind === "batch-no-checks").map((t) => t.wake);
    at.advance(2 * 60 * 60_000 - 1_000);
    await at.pass();
    expect(told()).toEqual([]);
    at.advance(1_000);
    await at.pass();
    await at.pass();
    const head = at.forge.batchHead;
    expect(told()).toEqual([
      {
        facts: {
          kind: "batch-no-checks",
          project: { id: REPO, name: "meter" },
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          head,
          waitedMs: expect.any(Number),
          members: [at.tasks.get(PARSER.id)?.key, at.tasks.get(EXPORT.id)?.key],
        },
        once: `batch-no-checks:${REPO}:${head}`,
      },
    ]);
    expect(
      Number((told()[0]?.facts as { waitedMs?: number } | undefined)?.waitedMs),
    ).toBeGreaterThanOrEqual(7_200_000);
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
  });

  it("wakes the one change's own task when a batch of one fails, and tells the first mate nothing", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    expect(at.heard.ran).toEqual([PARSER.id]);
    expect(at.heard.told).toEqual([]);
  });

  // Intent: INF-5097 piece 1 with the captain's answer Keep: "a sent-back change's approval
  // is kept, as for a batch of one", and its crewmate and the batch's repair "see how many
  // times a change was sent back, why, and which checks never ran on it".
  it("keeps a sent-back change's approval and tells its crewmate why, how often it went back and what never ran, and the next held batch's repair hears it", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([
      { name: "unit-tests", state: "failure" },
      { name: "journeys", state: "cancelled" },
    ]);
    await at.pass();
    const first = "its date test fails on the batch's version";
    expect(
      await at.batches().answer(REPO, {
        action: "send-back",
        head: at.forge.batchHead,
        changes: [{ taskId: PARSER.id, reason: first }],
      }),
    ).toBeUndefined();
    expect(at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.status).toBe("standing");
    const approvalWords = (head: string) =>
      `The captain's merge approval is kept and covers ${head}. ${coveredNextStep(approvalOf(PARSER), "batch")}`;
    expect(at.heard.steered).toEqual([
      {
        taskId: PARSER.id,
        wake: {
          facts: {
            kind: "batch-sent-back",
            head: PARSER.head,
            reason: first,
            change: "#31",
            failed: ["unit-tests"],
            notRun: ["journeys"],
            earlier: [],
            approval: approvalWords(PARSER.head),
          },
        },
      },
    ]);
    // Its kept merge runs again to read the version sent back.
    await vi.waitFor(() => expect(at.heard.ran).toContain(PARSER.id));

    // The export merges alone; the parser's repair, approved under the kept approval, waits
    // in line with the legend, and their batch fails too.
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    const repaired = { ...PARSER, head: commitId("the parser's repair") };
    seedDelivery(at.tasks, PARSER.id, { mergeAuthorization: approvalOf(repaired) });
    at.enqueue({
      taskId: PARSER.id,
      branch: branchOf(PARSER),
      head: repaired.head,
      title: PARSER.title,
      body: "",
      at: 20_000,
    });
    at.approve(LEGEND);
    await at.pass();
    expect([...(at.members() ?? [])].sort()).toEqual([LEGEND.id, PARSER.id]);
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    // The first mate's held-batch wake carries the parser's earlier send-back for the repair's brief.
    expect(at.heard.told.at(-1)?.wake.facts).toMatchObject({
      kind: "batch-held",
      members: expect.arrayContaining([
        expect.objectContaining({
          task: at.tasks.get(PARSER.id)?.key,
          sentBack: [
            {
              head: PARSER.head,
              reason: first,
              change: "#31",
              failed: ["unit-tests"],
              notRun: ["journeys"],
            },
          ],
        }),
      ]),
    });
    const held = at.heard.told.at(-1)?.wake.facts as { members: { task?: string }[] } | undefined;
    const legend = held?.members.find((member) => member.task === at.tasks.get(LEGEND.id)?.key);
    expect(legend).toBeDefined();
    expect(legend).not.toHaveProperty("sentBack");

    const second = "its repair still fails the date test";
    await at.batches().answer(REPO, {
      action: "send-back",
      head: at.forge.batchHead,
      changes: [{ taskId: PARSER.id, reason: second }],
    });
    expect(at.heard.steered.at(-1)).toEqual({
      taskId: PARSER.id,
      wake: {
        facts: {
          kind: "batch-sent-back",
          head: repaired.head,
          reason: second,
          change: "#31",
          failed: ["unit-tests"],
          notRun: [],
          earlier: [
            {
              head: PARSER.head,
              reason: first,
              change: "#31",
              failed: ["unit-tests"],
              notRun: ["journeys"],
            },
          ],
          approval: approvalWords(repaired.head),
        },
      },
    });
    expect(at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.status).toBe("standing");
  });

  it("ends a former address's approvals with no send-back history, and a change sent back there comes back in a new version approved at the new address", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    const reason = "its date test fails on the batch's version";
    await at.batches().answer(REPO, {
      action: "send-back",
      head: at.forge.batchHead,
      changes: [{ taskId: PARSER.id, reason }],
    });
    await at.pass();
    expect(at.members()).toEqual([EXPORT.id]);
    at.approve(LEGEND);
    await at.pass();
    expect(at.record().line.map((entry) => entry.taskId)).toEqual([LEGEND.id]);

    at.repos.configure(REPO, { origin: "https://github.com/acme/new-meter.git" });
    await at.pass();
    expect(at.record().open).toBeUndefined();
    expect(at.record().line).toEqual([]);
    for (const change of [EXPORT, LEGEND])
      expect(at.tasks.get(change.id)?.delivery?.mergeAuthorization?.status).toBe("invalidated");
    expect(at.batches().sentBack(REPO, EXPORT.id)).toEqual([]);
    expect(at.batches().sentBack(REPO, LEGEND.id)).toEqual([]);
    // The captain's answer: the parser's send-back still stands at its version, which its
    // merge reads and does not put in line, even approved again at the new address.
    const moved = (change: Change): MergeAuthorization => {
      const fresh = approvalOf(change, { id: `approval-${change.id}-moved` });
      return { ...fresh, target: { ...fresh.target, name: "new-meter" } };
    };
    seedDelivery(at.tasks, PARSER.id, { mergeAuthorization: moved(PARSER) });
    expect(
      at
        .batches()
        .sentBack(REPO, PARSER.id)
        .map((entry) => entry.reason),
    ).toEqual([reason]);
    expect(at.batches().standing(REPO, PARSER.id, PARSER.head)).toMatchObject({
      state: "sent-back",
      reason,
    });
    const repaired = { ...PARSER, head: commitId("the parser's repair at the new address") };
    seedDelivery(at.tasks, PARSER.id, { mergeAuthorization: moved(repaired) });
    at.enqueue({
      taskId: PARSER.id,
      branch: branchOf(PARSER),
      head: repaired.head,
      title: PARSER.title,
      body: "",
      at: 31_000,
    });
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
    expect(at.record().open?.origin).toBe("https://github.com/acme/new-meter.git");
    expect(at.batches().sentBack(REPO, PARSER.id)).toHaveLength(1);
  });

  // Intent: the captain's approved plan for a held batch's declared fix: a red early run with the
  // fix "keeps the hold and the repair hears it before any approval", as does the fix's crewmate.
  it("tells the fix's crewmate and the batch's repair once when the batch's early run with the fix fails", async () => {
    const forge = { at: new BatchHostForge() };
    const plain = standInGit(forge.at);
    const git: ReturnType<typeof standInGit> = {
      ...plain,
      push: async (input) => {
        forge.at.batchHead = input.head;
      },
      // As git reads it (combine.held.test.ts): the fix's branch builds on the held version.
      combine: (input: CombineInput) =>
        plain.combine({
          ...input,
          changes: input.changes.map((change) =>
            input.fixTasks?.has(change.taskId)
              ? { ...change, heldBase: input.held?.at(-1) as string }
              : change,
          ),
        }),
    };
    const at = home(git);
    forge.at = at.forge;
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    const held = at.forge.batchHead;
    insertTask(at.tasks, { id: "repair04", repoId: REPO, branch: "fm/task-repair04" });
    insertTask(at.tasks, { id: LEGEND.id, repoId: REPO, branch: branchOf(LEGEND) });
    expect(await at.batches().declareFix(REPO, LEGEND.id, LEGEND.head)).toBeUndefined();
    // The first mate started another task as the hold's repair.
    expect(await at.batches().markRepair(REPO, "repair04")).toBeUndefined();
    const steered = at.heard.steered.length;

    await at.batches().revise(REPO, {
      taskId: LEGEND.id,
      branch: branchOf(LEGEND),
      head: LEGEND.head,
      title: LEGEND.title,
      body: "",
    });
    await at.pass();
    const trial = at.forge.batchHead;
    expect(trial).not.toBe(held);
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    await at.pass();

    const facts = {
      kind: "batch-trial-failed",
      head: LEGEND.head,
      held,
      trial,
      change: "#31",
      url: expect.any(String),
      checks: ["unit-tests"],
    };
    expect(at.heard.steered.slice(steered)).toEqual([
      { taskId: LEGEND.id, wake: { facts } },
      { taskId: "repair04", wake: { facts: { ...facts, fix: at.tasks.get(LEGEND.id)?.key } } },
    ]);
    expect(at.record().open).toMatchObject({ head: held, hold: { head: held } });
  });

  // Intent: INF-9970. A confirmed fix whose early run cannot start, though its combine left
  // nothing out, tells its crewmate and the batch's repair why, once, instead of returning silently.
  it("tells the fix's crewmate and the batch's repair once why the fix's early run did not start", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    const held = at.forge.batchHead;
    insertTask(at.tasks, { id: "repair04", repoId: REPO, branch: "fm/task-repair04" });
    insertTask(at.tasks, { id: LEGEND.id, repoId: REPO, branch: branchOf(LEGEND) });
    expect(await at.batches().declareFix(REPO, LEGEND.id, LEGEND.head)).toBeUndefined();
    expect(await at.batches().markRepair(REPO, "repair04")).toBeUndefined();
    const steered = at.heard.steered.length;
    const confirm = async () => {
      await at.batches().revise(REPO, {
        taskId: LEGEND.id,
        branch: branchOf(LEGEND),
        head: LEGEND.head,
        title: LEGEND.title,
        body: "",
      });
      await at.pass();
    };

    // As git reads it: the fix's branch does not build on the held version.
    await confirm();
    await confirm();

    const facts = {
      kind: "batch-trial-not-started",
      head: LEGEND.head,
      held,
      reason: BATCH_WORDS.trialOffHeld(held),
      change: "#31",
      url: expect.any(String),
    };
    expect(at.heard.steered.slice(steered)).toEqual([
      { taskId: LEGEND.id, wake: { facts } },
      { taskId: "repair04", wake: { facts: { ...facts, fix: at.tasks.get(LEGEND.id)?.key } } },
    ]);
    expect(at.forge.batchHead).toBe(held);
    expect(at.record().open).toMatchObject({ head: held, hold: { head: held } });
  });

  // When a joined fix cannot be carried on a later combine (e.g. behind a moved
  // default branch), the batch-repair-refused wake keeps `held` as the hold's version and
  // names the fix's verified base in its own `base` fact.
  it("names both the held batch version and the fix's base separately in batch-repair-refused", async () => {
    let conflictFix = false;
    const at = home((forge) => {
      const plain = standInGit(forge);
      return {
        ...plain,
        push: async (input) => {
          forge.batchHead = input.head;
        },
        combine: async (input: CombineInput) => {
          if (conflictFix) {
            const fix = input.changes.find((c) => input.fixTasks?.has(c.taskId));
            if (fix) {
              const rest = await plain.combine({
                ...input,
                changes: input.changes.filter((c) => c.taskId !== fix.taskId),
              });
              return {
                ...rest,
                leftOut: [...rest.leftOut, { change: fix, reason: "conflicts with moved main" }],
              };
            }
          }
          return plain.combine({
            ...input,
            changes: input.changes.map((change) =>
              input.fixTasks?.has(change.taskId)
                ? { ...change, heldBase: input.held?.at(-1) as string }
                : change,
            ),
          });
        },
      };
    });
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "failure" }]);
    await at.pass();
    const held = at.forge.batchHead;
    // Approve LEGEND (inserting its live task) and declare it the fix so it joins and releases the hold.
    at.approve(LEGEND);
    expect(await at.batches().declareFix(REPO, LEGEND.id, LEGEND.head)).toBeUndefined();
    await at.pass();
    await at.pass();
    const headWithFix = at.forge.batchHead;
    expect(headWithFix).not.toBe(held);
    const steered = at.heard.steered.length;

    // Default branch moves while checks pass; LEGEND now conflicts on the recombine.
    conflictFix = true;
    at.forge.report([{ name: "unit-tests", state: "success" }]);
    if (at.forge.batch) at.forge.batch.readiness = "behind";
    await at.pass();

    expect(at.heard.steered.slice(steered)).toEqual([
      {
        taskId: LEGEND.id,
        wake: {
          facts: {
            kind: "batch-repair-refused",
            role: "fix",
            head: LEGEND.head,
            held: headWithFix,
            base: held,
            reason: "conflicts with moved main",
            cause: "combine",
            change: "#31",
            url: expect.any(String),
          },
        },
      },
    ]);
  });

  it("reads its open batch from the host on the first pass after a start", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    const head = at.forge.batchHead;
    // The batch merged where the project lives while the app was closed.
    Object.assign(at.forge.batch as object, {
      state: "closed",
      merged: true,
      mergedSha: commitId(`merge of ${head}`),
    });
    at.restart();
    expect(at.heard.ticks.map(({ name, period }) => ({ name, period }))).toEqual([
      { name: "batches", period: TICK_PERIOD_MS },
    ]);
    at.heard.ticks[0]?.run(0);
    await expect.poll(() => at.record().open).toBeUndefined();
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([PARSER.id, EXPORT.id]);
    // Each member's kept merge runs again, to read its receipt and close its task.
    await expect.poll(() => at.heard.ran).toEqual([PARSER.id, EXPORT.id]);
  });

  it("lets other events run between batch member closes, even if one settlement fails", async () => {
    const order: string[] = [];
    const failure = new Error("task could not settle");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await settleBatchMembers([PARSER.id, EXPORT.id, LEGEND.id], async (id) => {
        order.push(`start ${id}`);
        if (id === PARSER.id) {
          await Promise.resolve();
          setImmediate(() => order.push("other event"));
          throw failure;
        }
        order.push(`close ${id}`);
      });
      expect(order).toEqual([
        `start ${PARSER.id}`,
        "other event",
        `start ${EXPORT.id}`,
        `close ${EXPORT.id}`,
        `start ${LEGEND.id}`,
        `close ${LEGEND.id}`,
      ]);
      expect(warn).toHaveBeenCalledWith("[batches] settling a batch member:", failure);
    } finally {
      warn.mockRestore();
    }
  });

  // Intent: INF-4574's change 3 - a crewmate whose run watch reads a batch run it is not a
  // member of learns that the batch's repair owns its failure, and a replaced run says so.
  it("tells a run's watcher which batch it checks, unless the watcher's change is in it", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    insertTask(at.tasks, { id: "watcher9", repoId: REPO, branch: "fm/task-watcher9" });
    const open = at.record().open;
    if (!open) throw new Error("no open batch");
    const owners = {
      tasks: at.tasks,
      repos: at.repos,
      batches: at.batches(),
      forgeFor: () => at.forge,
    };
    const run = { branch: open.branch, headSha: open.head };
    expect(runBatchFacts(owners, "watcher9", run)).toEqual({
      change: "#31",
      url: "https://github.com/acme/meter/pull/31",
      head: open.head,
      members: [
        { task: at.tasks.get(PARSER.id)?.key, title: PARSER.title },
        { task: at.tasks.get(EXPORT.id)?.key, title: EXPORT.title },
      ],
      current: true,
    });
    expect(
      runBatchFacts(owners, "watcher9", { ...run, headSha: commitId("an earlier batch version") })
        ?.current,
    ).toBe(false);
    // A member's own crewmate hears of its batch through the batch, not its run watch.
    expect(runBatchFacts(owners, PARSER.id, run)).toBeUndefined();
    expect(
      runBatchFacts(owners, "watcher9", { branch: "fm/task-watcher9", headSha: open.head }),
    ).toBeUndefined();
  });
});

// Intent: INF-7484's approved plan, from the captain's ask to use the time approved changes wait
// for a batch to resolve their clashes: a crewmate told while its change waits in line hears
// the practice version or the default branch it rebuilds on, under its kept approval, and no
// pull request, since a practice version is no batch's.
describe("a change told to rebuild while it waits, wired to the task record", () => {
  it("wakes its crewmate with the practice version or the default branch, naming no batch's pull request", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    const open = at.record().open as NonNullable<ReturnType<typeof at.record>["open"]>;
    at.approve(EXPORT);
    at.approve(LEGEND);
    // The real practice reads git, which this in-memory file does not run: the wiring's own
    // callback is handed the tells it makes.
    const { rebuild } = (at.batches() as unknown as { options: BatchesOptions }).options;
    const change = {
      taskId: LEGEND.id,
      branch: branchOf(LEGEND),
      head: LEGEND.head,
      title: LEGEND.title,
      body: "",
      at: 1,
    };
    const practice = commitId("a practice version");
    rebuild?.({
      change,
      reason: "it clashes with an approved change ahead of it in line",
      told: {
        taskId: LEGEND.id,
        head: LEGEND.head,
        on: practice,
        branch: "refs/infinitary/practice/1a2b3c4d",
        members: [
          { taskId: PARSER.id, head: PARSER.head },
          { taskId: EXPORT.id, head: EXPORT.head },
        ],
        at: 2,
        practice: true,
      },
      open,
      carries: [
        { taskId: PARSER.id, title: PARSER.title },
        { taskId: EXPORT.id, title: EXPORT.title },
      ],
    });
    rebuild?.({
      change,
      reason: LEFT_OUT_WORDS.conflict,
      told: {
        taskId: LEGEND.id,
        head: LEGEND.head,
        on: commitId("main"),
        branch: "main",
        members: [],
        at: 3,
        practice: true,
      },
      carries: [],
    });
    const facts = at.heard.steered
      .filter((entry) => entry.taskId === LEGEND.id)
      .map((entry) => entry.wake.facts);
    expect(facts).toEqual([
      {
        kind: "batch-rebuild",
        head: LEGEND.head,
        reason: "it clashes with an approved change ahead of it in line",
        waiting: "line",
        branch: "refs/infinitary/practice/1a2b3c4d",
        on: practice,
        members: [
          { task: at.tasks.get(PARSER.id)?.key, title: PARSER.title },
          { task: at.tasks.get(EXPORT.id)?.key, title: EXPORT.title },
        ],
        approval: `The captain's merge approval is kept and covers ${LEGEND.head}: impact none keeps it, with no new card.`,
      },
      {
        kind: "batch-rebuild",
        head: LEGEND.head,
        reason: LEFT_OUT_WORDS.conflict,
        waiting: "main",
        branch: "main",
        on: commitId("main"),
        members: [],
        approval: `The captain's merge approval is kept and covers ${LEGEND.head}: impact none keeps it, with no new card.`,
      },
    ]);
  });
});

// Intent: INF-7706's approved plan, piece A (INF-6854): a change still at the version a merged
// batch told it to rebuild has its crewmate told even when no approval covers that version,
// saying a new merge card is needed; any other tell still needs the kept approval.
describe("a change whose batch merged before its rebuild, wired to the task record", () => {
  it("wakes its crewmate with no approval and names the new merge card, only for that tell", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    const { rebuild } = (at.batches() as unknown as { options: BatchesOptions }).options;
    const change = { taskId: LEGEND.id, head: LEGEND.head };
    const told = {
      taskId: LEGEND.id,
      head: LEGEND.head,
      on: commitId("main"),
      branch: "main",
      members: [],
      at: 3,
      practice: true as const,
    };
    rebuild?.({ change, reason: LEFT_OUT_WORDS.conflict, told, carries: [] });
    const reason = LEFT_OUT_WORDS.rebuildOverdue(commitId("the merged batch"));
    rebuild?.({ change, reason, told, carries: [], merged: true });
    const facts = at.heard.steered
      .filter((entry) => entry.taskId === LEGEND.id)
      .map((entry) => entry.wake.facts);
    expect(facts).toEqual([
      {
        kind: "batch-rebuild",
        head: LEGEND.head,
        reason,
        waiting: "main",
        branch: "main",
        on: commitId("main"),
        members: [],
        unapproved: true,
        approval:
          "No merge approval of the captain's covers this version any more: once the new version's own checks pass, show a new merge card.",
      },
    ]);
  });
});

// Intent: INF-4517 piece 3 with the captain's choice on the review's question ("Follow the next
// part's commits; tell its crewmate to rebuild without it"): the wiring answers the batch, from
// the task record, which earlier part merged and which closed without merging.
describe("a later part built on an earlier part's approved version, wired to the task record", () => {
  it("names the version an earlier part merged at, and the version a later part was built on once its earlier part closed unmerged", async () => {
    const seen: {
      merged?: string;
      unmergedBase?: readonly string[];
      mergedBase?: MergedBase;
    }[] = [];
    const forge = new BatchHostForge();
    const git = standInGit(forge);
    const at = home({
      ...git,
      combine: async (input: CombineInput) => {
        for (const change of input.changes)
          if (change.after)
            seen.push({
              ...(input.merged?.(change.after) ? { merged: input.merged(change.after) } : {}),
              ...(input.unmergedBase?.(change) ? { unmergedBase: input.unmergedBase(change) } : {}),
              ...(input.mergedBase?.(change) ? { mergedBase: input.mergedBase(change) } : {}),
            });
        return git.combine({ ...input, changes: input.changes.filter((change) => !change.after) });
      },
    });
    const later = (id: string, base: Change) => {
      insertTask(at.tasks, {
        id,
        repoId: REPO,
        branch: `fm/task-${id}`,
        shape: {
          kind: "implement",
          built_on: { task: base.id, branch: branchOf(base), head: base.head },
        },
      });
      const change = { id, title: `feat(panel): ${id}`, head: commitId(id) };
      seedDelivery(at.tasks, id, { mergeAuthorization: approvalOf(change) });
      return at.enqueue({
        taskId: id,
        branch: `fm/task-${id}`,
        head: commitId(id),
        title: `feat(panel): ${id}`,
        body: "",
        at: 1,
        base: branchOf(base),
        after: base.id,
      });
    };
    // The export was approved, repaired under its kept approval, then dropped: its approval
    // ended unspent, and a later part may have been brought onto the repaired version.
    const repaired = commitId("export-repaired");
    insertTask(at.tasks, { id: EXPORT.id, repoId: REPO, branch: branchOf(EXPORT) });
    seedDelivery(at.tasks, EXPORT.id, {
      mergeAuthorization: approvalOf(EXPORT, {
        status: "revoked",
        reason: "the task closed",
        lineage: [
          {
            fromHead: EXPORT.head,
            toHead: repaired,
            newBase: commitId("main-newer"),
            impact: "none",
            changedPaths: [],
            evidence: "brought up to date with the default branch",
            validation: "the unit tests",
            generation: 1,
            at: 2,
          },
        ],
      }),
    });
    at.tasks.close(EXPORT.id, { status: "dropped", reason: "cancelled", actor: "captain" });
    insertTask(at.tasks, { id: PARSER.id, repoId: REPO, branch: branchOf(PARSER) });
    seedDelivery(at.tasks, PARSER.id, {
      mergeAuthorization: approvalOf(PARSER, { status: "consumed" }),
    });
    at.tasks.close(PARSER.id, { status: "done", reason: "merged", actor: "host" });
    await later("panel04", EXPORT);
    await later("zones05", PARSER);
    await at.pass();
    // Each combine of the line reads the same answers.
    expect(new Set(seen.map((answer) => JSON.stringify(answer)))).toEqual(
      new Set([
        JSON.stringify({ unmergedBase: [EXPORT.head, repaired] }),
        // The version it was built on merged: no other version of it may be carried.
        JSON.stringify({ merged: PARSER.head, mergedBase: { versions: [] } }),
      ]),
    );
  });
});

// Intent: INF-7706's approved plan, piece B: "When an approval ends while its change is in line,
// left out or in a batch, the crewmate and the first mate get one typed notice: the change left
// the line, and a new merge card puts it back", and "A clash that ends at a merge wakes the
// crewmate to rebuild even with no approval". Done when INF-7453's stop and merge replay with the
// crewmate hearing both.
describe("an approval that ends while its change waits, wired to the task record", () => {
  const STOP = "the first mate interrupted the crewmate";

  /**
   * The app's kept approval whose end takes the change out of the line through the merge's own
   * removal (`ChangeMerge.removeQueuedApproval`), as the delivery wiring hands it over.
   */
  function removing(at: ReturnType<typeof home>) {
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

  /** A stop of the task's crewmate, as `recordInterrupt` ends its approval, once the removal ran. */
  async function stop(approvals: KeptApproval, taskId: string) {
    expect(approvals.revokeMergeAuthorization(taskId, STOP)).toBe(true);
    await approvals.queueMarksSettled(taskId);
  }

  /** The kinds a task's own lane heard, and the first mate's, of the notices this piece adds. */
  function notices(at: ReturnType<typeof home>, taskId: string) {
    const ours = new Set(["approval-left-line", "batch-clash-merged"]);
    return {
      crewmate: at.heard.steered
        .filter((entry) => entry.taskId === taskId && ours.has(entry.wake.facts.kind))
        .map((entry) => entry.wake.facts),
      firstmate: at.heard.told
        .filter((entry) => ours.has(entry.wake.facts.kind))
        .map((entry) => entry.wake.facts),
    };
  }

  it("tells the crewmate and the first mate once when a stop ends the approval of a change in its batch", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
    await stop(removing(at), PARSER.id);
    await at.pass();
    await at.pass();
    // Its batch had no other change, so it ended.
    expect(at.record().open).toBeUndefined();
    const task = {
      id: PARSER.id,
      key: at.tasks.get(PARSER.id)?.key,
      title: at.tasks.get(PARSER.id)?.title,
    };
    const facts = {
      kind: "approval-left-line",
      task,
      head: PARSER.head,
      place: "batch",
      why: STOP,
      // The approval the stop ended, as the task record keeps it.
      ended: `approval-${PARSER.id}:${at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.generation}`,
    };
    expect(notices(at, PARSER.id)).toEqual({
      crewmate: [{ ...facts, lane: "crewmate" }],
      firstmate: [{ ...facts, lane: "firstmate" }],
    });
  });

  it("tells them when a change waiting in line loses its approval to a pass, and says nothing for a superseded one", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    at.approve(
      EXPORT,
      approvalOf(EXPORT, { status: "revoked", reason: "the captain withdrew it" }),
    );
    at.approve(LEGEND, approvalOf(LEGEND, { status: "superseded", reason: "a new card" }));
    await at.pass();
    expect(at.record().line).toEqual([]);
    expect(notices(at, EXPORT.id).crewmate).toMatchObject([
      { kind: "approval-left-line", lane: "crewmate", place: "line", head: EXPORT.head },
    ]);
    expect(notices(at, LEGEND.id).crewmate).toEqual([]);
    expect(at.heard.told.map((entry) => entry.wake.facts)).toMatchObject([
      { kind: "approval-left-line", lane: "firstmate", task: { id: EXPORT.id } },
    ]);
  });

  it("tells no one when the change had no place, or when the captain's guidance only holds the approval", async () => {
    const at = home();
    insertTask(at.tasks, { id: EXPORT.id, repoId: REPO, branch: branchOf(EXPORT) });
    seedDelivery(at.tasks, EXPORT.id, { mergeAuthorization: approvalOf(EXPORT) });
    at.approve(PARSER);
    await at.pass();
    const approvals = removing(at);
    await stop(approvals, EXPORT.id);
    approvals.holdForGuidance(PARSER.id);
    await approvals.queueMarksSettled(PARSER.id);
    await at.pass();
    expect(notices(at, EXPORT.id)).toEqual({ crewmate: [], firstmate: [] });
    expect(notices(at, PARSER.id)).toEqual({ crewmate: [], firstmate: [] });
  });

  /** EXPORT clashes only with PARSER ahead of it in the batch, as INF-7453 did with INF-7307. */
  const clashAhead = (forge: BatchHostForge) => {
    const git = standInGit(forge);
    return {
      ...git,
      combine: async (input: CombineInput) => {
        const left = input.changes.find((change) => change.taskId === EXPORT.id);
        const rest = input.changes.filter((change) => change !== left);
        const done = await git.combine({ ...input, changes: rest });
        if (!left || !rest.some((change) => change.taskId === PARSER.id)) return done;
        const reason = LEFT_OUT_WORDS.ahead(PARSER.title);
        const clash = { change: left, reason, ahead: PARSER.id, clash: true as const };
        return { ...done, leftOut: [...done.leftOut, clash] };
      },
    };
  };

  // Review finding on this piece: the inbox dedupes identical facts, so a second approval ending
  // at the same version and place must still be told, once per approval.
  it("tells each approval's end once, even when a second approval ends at the same version and place", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    const approvals = removing(at);
    const endedOf = () => {
      const ended = at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization;
      return `${ended?.id}:${ended?.generation}`;
    };
    await stop(approvals, PARSER.id);
    const first = endedOf();
    await at.pass();
    // The captain clicks a new merge card at the same version, and it goes back in its batch.
    seedDelivery(at.tasks, PARSER.id, {
      mergeAuthorization: approvalOf(PARSER, { id: "approval-parser01-again" }),
    });
    await at.enqueue({
      taskId: PARSER.id,
      branch: branchOf(PARSER),
      head: PARSER.head,
      title: PARSER.title,
      body: "",
      at: 20_000,
    });
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
    await stop(approvals, PARSER.id);
    const second = endedOf();
    await at.pass();
    const ends = (lane: "crewmate" | "firstmate") =>
      notices(at, PARSER.id)[lane].map((facts) => [facts.kind, "ended" in facts && facts.ended]);
    expect(first).not.toBe(second);
    const expected = [
      ["approval-left-line", first],
      ["approval-left-line", second],
    ];
    expect(ends("crewmate")).toEqual(expected);
    expect(ends("firstmate")).toEqual(expected);
  });

  // Review finding on this piece: an outside pull request in line is its author's branch, so the
  // merge's removal finds it by its version, and its review crewmate hears it as an outside one.
  it("tells an outside pull request's review crewmate, by the version the removal finds", async () => {
    const at = home();
    const review = {
      id: "review-23",
      kind: "github",
      host: "github.com",
      owner: "acme",
      name: "meter",
      number: 23,
      headSha: EXPORT.head,
      headRepo: "contributor/y",
      base: "main",
      branch: "contributor-branch",
      batch: true,
    } as MergeReview;
    const outside = approvalOf(EXPORT, {
      review,
      target: { ...approvalOf(EXPORT).target, branch: "contributor-branch", prNumber: 23 },
    });
    at.approve(EXPORT, outside);
    await at.pass();
    expect(at.members()).toEqual([EXPORT.id]);
    await stop(removing(at), EXPORT.id);
    await at.pass();
    expect(notices(at, EXPORT.id).crewmate).toMatchObject([
      { kind: "approval-left-line", place: "batch", head: EXPORT.head, outside: true },
    ]);
  });

  /**
   * INF-7453's state when the first mate stopped it: left out of the open batch for a clash with
   * PARSER ahead of it and told to rebuild on that batch's version; its rebuilt version accepted
   * under the kept approval, as a repair declared with impact none keeps it, while its checks
   * still read, so the kept merge has not yet put it in line.
   */
  async function rebuiltAfterClash(at: ReturnType<typeof home>) {
    at.approve(PARSER);
    at.approve(LEGEND);
    at.approve(EXPORT);
    await at.pass();
    const open = at.record().open as NonNullable<ReturnType<typeof at.record>["open"]>;
    expect(open.members.map((member) => member.taskId)).toEqual([PARSER.id, LEGEND.id]);
    expect(at.record().leftOut).toMatchObject([
      { taskId: EXPORT.id, ahead: PARSER.id, rebuild: { head: open.head, branch: open.branch } },
    ]);
    const rebuilt = commitId("EXPORT rebuilt on the open batch");
    seedDelivery(at.tasks, EXPORT.id, {
      mergeAuthorization: approvalOf(EXPORT, { approvedHead: rebuilt }),
    });
    await at.pass();
    expect(at.record().leftOut).toMatchObject([{ taskId: EXPORT.id, head: EXPORT.head }]);
    return rebuilt;
  }

  it("replays INF-7453: the stop tells the left-out change's crewmate, and the merge of the change ahead wakes it to rebuild with no approval", async () => {
    const at = home(clashAhead);
    const rebuilt = await rebuiltAfterClash(at);
    // 4:36 PM: the first mate's stop ends the approval of the rebuilt version through the
    // merge's own removal; the change it took out was left out at its earlier version.
    await stop(removing(at), EXPORT.id);
    expect(at.tasks.get(EXPORT.id)?.delivery?.mergeAuthorization).toMatchObject({
      status: "revoked",
      approvedHead: rebuilt,
    });
    await at.pass();
    expect(notices(at, EXPORT.id).crewmate).toMatchObject([
      { kind: "approval-left-line", lane: "crewmate", place: "left-out", head: EXPORT.head },
    ]);
    // A change in the batch moves to a new card, so the batch EXPORT was told to rebuild on
    // merges without it: that rebuild ask no longer stands, as one of #162's members changed.
    seedDelivery(at.tasks, LEGEND.id, {
      mergeAuthorization: approvalOf(LEGEND, { status: "superseded", reason: "a new card" }),
    });
    await at.pass();
    expect(at.members()).toEqual([PARSER.id]);
    // 6:13 PM: the batch carrying the change ahead merges.
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([PARSER.id]);
    await at.pass();
    expect(notices(at, EXPORT.id).crewmate).toEqual([
      expect.objectContaining({ kind: "approval-left-line", place: "left-out", head: EXPORT.head }),
      {
        kind: "batch-clash-merged",
        head: EXPORT.head,
        ahead: { task: at.tasks.get(PARSER.id)?.key, title: at.tasks.get(PARSER.id)?.title },
      },
    ]);
    expect(notices(at, EXPORT.id).firstmate).toMatchObject([
      { kind: "approval-left-line", lane: "firstmate", place: "left-out", head: EXPORT.head },
    ]);
  });

  it("wakes a left-out change once, with no approval, when its standing rebuild's batch merges with the change ahead", async () => {
    const at = home(clashAhead);
    await rebuiltAfterClash(at);
    await stop(removing(at), EXPORT.id);
    await at.pass();
    const before = at.heard.steered.length;
    // The default branch as the merge-time wake reads it.
    const main = commitId("main after the batch");
    at.forge.branchHead = async () => main;
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([PARSER.id, LEGEND.id]);
    await at.pass();
    const heard = at.heard.steered
      .slice(before)
      .filter((entry) => entry.taskId === EXPORT.id)
      .map((entry) => entry.wake.facts);
    expect(heard.map((facts) => facts.kind)).toEqual(["batch-rebuild"]);
    expect(heard[0]).toMatchObject({
      on: main,
      head: EXPORT.head,
      waiting: "main",
      unapproved: true,
    });
    // The clash's end is still recorded on the task's timeline; only its second wake is dropped.
    expect(
      at.tasks
        .timeline(EXPORT.id)
        .filter((event) => event.kind === "note")
        .map((event) => event.text),
    ).toContain(BATCH_WORDS.clashMerged);
  });

  it("leaves a clash that ends at a merge to the kept merge while the approval stands", async () => {
    const at = home(clashAhead);
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    at.forge.report([{ name: "unit-tests", state: "success" }], "clean");
    await at.pass();
    await at.pass();
    expect(at.record().receipts.map((receipt) => receipt.taskId)).toEqual([PARSER.id]);
    expect(notices(at, EXPORT.id)).toEqual({ crewmate: [], firstmate: [] });
    await vi.waitFor(() => expect(at.heard.ran).toContain(EXPORT.id));
  });
});
