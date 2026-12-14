import { type BatchChange, EMPTY_BATCH_RECORD } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchHostForge } from "../../../tests/helpers/batchHost";
import {
  AT,
  change,
  type Host,
  host,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { STORY } from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { createForgeResolver } from "../forge";
import { batchPlaceAttempt } from "../orchestrator/batchPlaceAttempt";
import { createChangeDelivery } from "../orchestrator/changeDelivery";
import { candidateHead } from "../orchestrator/mergeAuthorization";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { Batches } from "./batches";
import * as git from "./combine";
import { clashesEnded, combined, standing, toldRebuild } from "./line";
import { BatchRebuilds } from "./rebuild";
import type { StackReplay } from "./stackReplay";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.setConfig({ testTimeout: 20_000 });
const stores: ReturnType<typeof openInMemoryDatabase>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of stores.splice(0)) db.close();
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("The fixture did not save its batch record");
  return value;
}

// Intent: approved INF-9122 part 1 requires exact-delta reconciliation across membership moves,
// with historical bases preserved and no admission from revoked or stale reads.
async function excluded(
  replays = new Map<string, StackReplay>(),
  /** What the default branch holds before any change starts from it. */
  prepare?: (at: Host) => void,
) {
  const at = host();
  prepare?.(at);
  const branch = "infinitary-batch/meter";
  const approved = (candidate: BatchChange) => ({ ...candidate, approval: candidate.taskId });
  const parent = approved(change(at, PARSER));
  const blocked = approved(
    change(at, {
      taskId: "report-date",
      title: "fix(report): reject invalid dates",
      approvedAt: 3_000,
      files: {
        "src/parser.ts": "export const parse = (text: string) => Date.parse(text.trim());\n",
      },
    }),
  );
  const report = approved(
    change(at, {
      taskId: "report-columns",
      title: "fix(report): include the amount due",
      approvedAt: 5_000,
      files: { "src/report.ts": "export const rows = ['date', 'total', 'due'];\n" },
    }),
  );
  const db = openInMemoryDatabase();
  stores.push(db);
  const repos = new RepoRegistry(db, at.home);
  const id = "meter";
  const repo = seedProject(db, {
    id,
    name: "meter",
    path: at.home,
    origin: at.bare,
    delivery: "queue-pr",
  });
  const record = () => repos.get(id)?.batch ?? EMPTY_BATCH_RECORD;
  const save = (_id: string, next: ReturnType<typeof record>) =>
    required(repos.recordBatch(id, next)?.batch);
  const merged = new Map<string, string>();
  const parentBases = new Map<string, git.MergedBase>();
  const changedOn = (taskId: string) => merged.get(taskId);
  const combine = (changes: BatchChange[]) =>
    git.combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes,
      at: AT,
      merged: changedOn,
      mergedWith: changedOn,
      stackReplay: (child) => replays.get(child.head),
    });
  const first = await combine([parent, blocked, report]);
  const firstRecord = combined(EMPTY_BATCH_RECORD, first, { branch, at: AT, origin: at.bare });
  save(id, toldRebuild(firstRecord, blocked, AT).record);
  await git.pushBatch({ repoDir: at.home, branch, head: first.head, expected: null });
  const approvals = new Map([parent, blocked, report].map((item) => [item.taskId, item.head]));
  const wakes: { taskId: string; on: string }[] = [];
  const stopped: string[] = [];
  const exactUnavailable = new Set<string>();
  const settled: string[][] = [];
  const options = {
    now: () => AT + 2_000,
    approved: (task, head) => approvals.get(task) === head,
    rebuildApproval: (item) =>
      !exactUnavailable.has(item.taskId) && approvals.get(item.taskId) === item.head
        ? { id: item.taskId, generation: 1 }
        : undefined,
    live: () => true,
    forgeFor: createForgeResolver({}),
    mergedBase: (item) => parentBases.get(item.taskId),
    stackReplay: (_repo, child) => replays.get(child.head),
    merged: changedOn,
    taskNote: () => {},
    rebuild: ({ told, cancelled }) =>
      cancelled ? stopped.push(told.taskId) : wakes.push({ taskId: told.taskId, on: told.on }),
    settle: (tasks) => settled.push(tasks),
  } satisfies ConstructorParameters<typeof BatchRebuilds>[0]["options"];
  const reload = () =>
    new BatchRebuilds({
      options,
      record,
      save,
      stillAt: (item) => item.origin === repos.get(id)?.origin,
    });
  const scheduler = new Batches({
    ...options,
    approved: (task, head) => approvals.get(task) === head,
    live: () => true,
    repos,
    story: async () => undefined,
    sentBack: () => {},
    addressMoved: () => {},
    held: () => {},
    note: () => {},
  });
  async function move(changes: BatchChange[]) {
    const next = await combine(changes);
    const current = record();
    await git.pushBatch({
      repoDir: at.home,
      branch,
      head: next.head,
      expected: required(current.open).head,
    });
    save(id, combined(current, next, { branch, at: AT, origin: at.bare }));
    return next;
  }
  const place = () => standing(record(), blocked.taskId, blocked.head);
  return {
    approvals,
    db,
    repos,
    parentBases,
    stopped,
    exactUnavailable,
    merged,
    at,
    branch,
    first,
    parent,
    blocked,
    report,
    repo,
    record,
    save,
    move,
    reload,
    place,
    wakes,
    settled,
    scheduler,
  };
}

async function excludedStack() {
  const replays = new Map<string, StackReplay>();
  const home = await excluded(replays);
  const own = change(home.at, {
    taskId: "report-currency",
    title: "fix(report): include the invoice currency",
    from: home.parent.head,
    approvedAt: 6_000,
    files: { "src/report.ts": "export const rows = ['date', 'total', 'currency'];\n" },
  });
  const child = {
    ...own,
    approval: "report-currency",
    after: home.parent.taskId,
    base: home.parent.branch,
    admission: {
      approval: "report-currency",
      base: home.parent.head,
      parent: {
        child: own.head,
        task: home.parent.taskId,
        branch: home.parent.branch,
        head: home.parent.head,
        base: home.first.base,
        permission: home.parent.approval,
      },
    },
  };
  const dial = change(home.at, {
    taskId: "dial",
    title: "feat: add a dial",
    approvedAt: 1_000,
    files: { "src/dial.ts": "export const dial = true;\n" },
  });
  run(home.at.work, "push", "origin", `${dial.head}:refs/heads/main`);
  const parent = change(home.at, PARSER);
  replays.set(child.head, {
    original: { head: home.parent.head, base: home.first.base },
    steps: [{ head: parent.head, base: dial.head }],
  });
  home.approvals.set(parent.taskId, parent.head);
  home.approvals.set(child.taskId, child.head);
  const blocked = await home.move([parent, home.report, child]);
  expect(blocked.leftOut).toMatchObject([
    { change: { head: child.head }, ahead: home.report.taskId },
  ]);
  home.save(home.repo.id, toldRebuild(home.record(), child, AT).record);
  return { home, replays, parent, child, blocked };
}

describe("reconciling an already-directed exclusion", () => {
  it("reopens the ordinary line in approval order when the clash disappears after a reload", async () => {
    const home = await excluded();
    await home.move([home.report]);
    home.save(home.repo.id, { ...home.record(), line: [{ ...home.parent, at: 1_000 }] });
    const { taskId, head, branch, at: approvedAt } = home.blocked;
    const forge = new BatchHostForge(head);
    const delivery = setup({ forge, batches: () => home.scheduler });
    seedProject(delivery.db, {
      id: home.repo.id,
      name: "meter",
      path: home.at.home,
      origin: "https://github.com/acme/meter.git",
      delivery: "queue-pr",
    });
    insertTask(delivery.tasks, { id: taskId, repoId: home.repo.id, branch });
    delivery.readHead.mockResolvedValue(head);
    const body = "Reject invalid date values in reports.";
    const title = "fix(report): reject invalid date values";
    const squashSubject = "REPORT-24 Reject invalid dates";
    const story = {
      ...STORY,
      taskId,
      base: home.first.base,
      head,
      title,
      whatChanged: ["Reports reject dates the parser cannot read."],
      squash: { subject: squashSubject, body },
    };
    delivery.tasks.delivery.updateChangePresentation(taskId, () => ({
      revisions: [story],
      receipts: [],
    }));
    await delivery.presentations.confirmBranch(taskId, 1, forge, branch, title);
    home.exactUnavailable.add(home.report.taskId);
    expect(
      home
        .reload()
        .awaitingReconciliation(home.repo, home.record(), required(home.record().leftOut[0])),
    ).toBe(true);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.record().line.map(({ taskId }) => taskId)).toEqual([home.parent.taskId]);
    expect(home.place()).toBeUndefined();
    expect(home.stopped).toEqual([home.blocked.taskId]);
    const guard = { head, approvedAt, unattended: true, beforeDispatch: () => undefined };
    expect(
      await delivery.service.merges.merge(taskId, { ...guard, held: () => "guidance is waiting" }),
    ).toMatchObject({ stop: "guidance" });
    expect(
      await delivery.service.merges.merge(taskId, {
        ...guard,
        beforeDispatch: () => "the crewmate is still working",
      }),
    ).toMatchObject({ stop: "withdrawn" });
    expect(home.place()).toBeUndefined();
    expect(await delivery.service.merges.merge(taskId, guard)).toMatchObject({ stop: "queue" });
    await home.scheduler.pass(home.repo.id);
    expect(home.record().line.find((entry) => entry.taskId === taskId)).toMatchObject({
      title,
      squashSubject,
      body,
      at: approvedAt,
    });
    expect(home.record().line.map(({ taskId }) => taskId)).toEqual([
      home.parent.taskId,
      home.blocked.taskId,
    ]);
    expect(home.place()).toEqual({ state: "waiting", place: "line" });
    expect(home.record().rebuilds?.[0]).toMatchObject({ on: home.first.head, retired: true });
    expect(home.settled).toEqual([[home.blocked.taskId]]);
    expect(home.wakes).toEqual([]);
  });

  it("applies only the approved difference from a merged parent on the replacement tip", async () => {
    const home = await excluded();
    const child = {
      ...change(home.at, {
        taskId: "report-currency",
        title: "fix(report): include the currency",
        from: home.parent.head,
        approvedAt: 6_000,
        files: { "src/report.ts": "export const rows = ['date', 'total', 'currency'];\n" },
      }),
      approval: "report-currency",
      after: home.parent.taskId,
      base: home.parent.branch,
    };
    home.merged.set(home.parent.taskId, home.parent.head);
    home.approvals.set(child.taskId, child.head);
    const first = await home.move([home.blocked, home.report, child]);
    expect(first.leftOut.map(({ change }) => change.taskId)).toContain(child.taskId);
    home.save(home.repo.id, toldRebuild(home.record(), child, AT).record);
    const replacement = await home.move([home.blocked]);
    expect(await git.versionsClash(home.at.home, replacement.head, child.head)).toBe(true);
    expect(
      await git.versionsClash(home.at.home, replacement.head, child.head, home.parent.head),
    ).toBe(false);
    await home.reload().reconcileExcluded(home.repo);
    expect(standing(home.record(), child.taskId, child.head)).toBeUndefined();
    expect(home.settled).toContainEqual([child.taskId]);
    expect(home.wakes).toEqual([]);
  });

  // The approved host-apply plan keeps the original child approval when its intervening blocker leaves.
  it("retires the excluded child’s rebuild after its rebased parent loses the blocking member", async () => {
    const { home, parent, child } = await excludedStack();
    await home.move([parent]);
    await home.reload().reconcileExcluded(home.repo);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.record().rebuilds?.find((entry) => entry.taskId === child.taskId)).toMatchObject({
      head: child.head,
      retired: true,
      restoredApproval: child.approval,
    });
    expect(home.stopped.filter((id) => id === child.taskId)).toEqual([child.taskId]);
    expect(standing(home.record(), child.taskId, child.head)).toBeUndefined();
    expect(run(home.at.bare, "rev-parse", child.branch)).toBe(child.head);
  });

  // The final exclusion decision must still have the same proof after its last asynchronous read.
  it("keeps the exclusion when the replay evidence changes during the last branch read", async () => {
    const { home, parent, child, replays } = await excludedStack();
    await home.move([parent]);
    const prior = home.record();
    const read = git.readBatchBranches;
    vi.spyOn(git, "readBatchBranches").mockImplementation(async (input) => {
      const heads = await read(input);
      if (input.branches.includes(child.branch)) replays.delete(child.head);
      return heads;
    });
    await home.reload().reconcileExcluded(home.repo);
    expect(home.record().leftOut.find((item) => item.taskId === child.taskId)).toEqual(
      prior.leftOut.find((item) => item.taskId === child.taskId),
    );
    expect(home.record().rebuilds?.find((item) => item.taskId === child.taskId)).toEqual(
      prior.rebuilds?.find((item) => item.taskId === child.taskId),
    );
    expect(home.settled.flat()).not.toContain(child.taskId);
  });

  // A separately landed parent restores the receipt boundary, never an empty or assumed branch name.
  it("names the actual default branch when the excluded child's parent lands separately", async () => {
    const { home, parent, child, blocked } = await excludedStack();
    const landed = required(blocked.members.find((member) => member.head === parent.head)).commit;
    run(home.at.home, "push", "origin", `${landed}:refs/heads/main`);
    await home.move([home.report]);
    const tip = change(home.at, {
      taskId: "date-format-docs",
      title: "docs(report): document invoice dates",
      from: landed,
      approvedAt: 7_000,
      files: { "docs/dates.md": "Reports use the date printed on the invoice.\n" },
    }).head;
    run(home.at.work, "push", "origin", `${tip}:refs/heads/trunk`);
    run(home.at.bare, "symbolic-ref", "HEAD", "refs/heads/trunk");
    home.merged.set(parent.taskId, parent.head);
    home.parentBases.set(child.taskId, { versions: [home.parent.head], landed });
    await home.reload().reconcileExcluded(home.repo);
    const reason = home.record().leftOut.find((item) => item.taskId === child.taskId)?.reason;
    expect(reason).toContain(`parent merged separately at ${landed}`);
    expect(reason).toContain(`fetch trunk and bring only the commits after ${home.parent.head}`);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.filter((wake) => wake.taskId === child.taskId)).toEqual([
      { taskId: child.taskId, on: tip },
    ]);
    expect(home.record().rebuilds?.find((told) => told.taskId === child.taskId)).toMatchObject({
      branch: "trunk",
      on: tip,
      members: [],
      practice: true,
    });
    expect(standing(home.record(), child.taskId, child.head)).toEqual({
      state: "left-out",
      reason,
    });
    expect(home.stopped).not.toContain(child.taskId);
    expect(run(home.at.bare, "rev-parse", child.branch)).toBe(child.head);
  });

  it("gives a single usable target after member changes and only replaces unavailable SHA-only targets", async () => {
    const home = await excluded();
    const replacement = await home.move([home.parent]);
    await home.reload().reconcileExcluded(home.repo);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.map(({ on }) => on)).toEqual([replacement.head]);
    for (const key of ["user.name", "user.email"]) {
      run(home.at.home, "config", "--local", key, run(home.at.work, "config", "--local", key));
    }
    const tree = run(home.at.home, "rev-parse", `${replacement.head}^{tree}`);
    const descendant = run(
      home.at.home,
      "commit-tree",
      tree,
      "-p",
      replacement.head,
      "-m",
      "Retain prior version",
    );
    await git.pushBatch({
      repoDir: home.at.home,
      branch: home.branch,
      head: descendant,
      expected: replacement.head,
    });
    home.save(home.repo.id, {
      ...home.record(),
      open: { ...required(home.record().open), head: descendant },
    });
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.map(({ on }) => on)).toEqual([replacement.head]);
    const rewritten = run(
      home.at.home,
      "commit-tree",
      tree,
      "-p",
      replacement.base,
      "-m",
      "Rewrite story without its old commit",
    );
    await git.pushBatch({
      repoDir: home.at.home,
      branch: home.branch,
      head: rewritten,
      expected: descendant,
    });
    home.save(home.repo.id, {
      ...home.record(),
      open: { ...required(home.record().open), head: rewritten },
    });
    await home.reload().reconcileExcluded(home.repo);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.map(({ on }) => on)).toEqual([replacement.head, rewritten]);
    expect(home.record().rebuilds?.[0]?.earlier?.map(({ on }) => on)).toEqual([
      home.first.head,
      replacement.head,
    ]);
  });

  it("routes an invalidated carrier whose own difference clashes to one usable target without lifting a hold", async () => {
    const home = await excluded();
    run(home.at.work, "fetch", "origin", home.branch);
    const child = {
      ...change(home.at, {
        taskId: "report-rebuilt",
        title: "fix(report): include the invoice number",
        approvedAt: 6_000,
        from: home.first.head,
        // It also edits the parser line the parent changed, so its own difference clashes with a
        // batch that no longer carries the parent.
        files: {
          "src/report.ts": "export const rows = ['date', 'total', 'due', 'invoice'];\n",
          "src/parser.ts":
            "export const parse = (text: string) => new Date(text.concat('Z').trim());\n",
        },
      }),
      approval: "report-rebuilt",
      onBatch: {
        head: home.first.head,
        members: home.first.members.map(({ taskId, head }) => ({ taskId, head })),
      },
    };
    home.approvals.set(child.taskId, child.head);
    const prior = await home.move([home.parent, child]);
    expect(prior.leftOut[0]?.reason).toBe(git.LEFT_OUT_WORDS.batchChanged(home.first.head));
    home.save(home.repo.id, toldRebuild(home.record(), child, AT).record);
    const next = await home.move([home.report]);
    const record = home.record();
    const open = required(record.open);
    home.save(home.repo.id, {
      ...record,
      open: {
        ...open,
        hold: { at: AT, head: open.head, checks: ["report tests"], reason: "checks" },
      },
    });
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes).toEqual([]);
    home.save(home.repo.id, { ...home.record(), open });
    await home.reload().reconcileExcluded(home.repo);
    await home.reload().reconcileExcluded(home.repo);
    expect(standing(home.record(), child.taskId, child.head)).toMatchObject({
      state: "left-out",
      rebuild: { head: next.head },
    });
    expect(home.wakes.filter(({ taskId }) => taskId === child.taskId)).toEqual([
      { taskId: child.taskId, on: next.head },
    ]);
    expect(home.record().open?.members.map(({ taskId }) => taskId)).toEqual([home.report.taskId]);
  });

  // Intent: INF-10199's fix 1, which the captain picked: a rebuilt change whose carrier left the
  // batch is carried onto the batch's new version by itself when its own difference still
  // combines, and its crewmate is not told to rebuild.
  it("carries an invalidated carrier whose own difference still combines back in line with no wake", async () => {
    const home = await excluded();
    run(home.at.work, "fetch", "origin", home.branch);
    const child = {
      ...change(home.at, {
        taskId: "report-rebuilt",
        title: "fix(report): include the invoice number",
        approvedAt: 6_000,
        from: home.first.head,
        files: { "src/report.ts": "export const rows = ['date', 'total', 'due', 'invoice'];\n" },
      }),
      approval: "report-rebuilt",
      onBatch: {
        head: home.first.head,
        members: home.first.members.map(({ taskId, head }) => ({ taskId, head })),
      },
    };
    home.approvals.set(child.taskId, child.head);
    const prior = await home.move([home.parent, child]);
    expect(prior.leftOut[0]?.reason).toBe(git.LEFT_OUT_WORDS.batchChanged(home.first.head));
    home.save(home.repo.id, toldRebuild(home.record(), child, AT).record);
    await home.move([home.report]);
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.filter(({ taskId }) => taskId === child.taskId)).toEqual([]);
    expect(home.stopped).toContain(child.taskId);
    expect(home.settled).toContainEqual([child.taskId]);
    expect(home.record().leftOut.some(({ taskId }) => taskId === child.taskId)).toBe(false);
    expect(home.record().open?.members.map(({ taskId }) => taskId)).toEqual([home.report.taskId]);
  });

  // Intent: INF-10669's approved plan, from the captain's pick "a clash only in files a project
  // marks generated no longer leaves a change out": the excluded candidate's try against the
  // moved batch reads a clash as the combine does, so in a project whose batches regenerate, a
  // rebuilt change whose own difference clashes only in a marked file goes back in line and its
  // crewmate is not told to rebuild.
  it("carries an invalidated carrier whose own difference clashes only in a generated file back in line once the batches regenerate", async () => {
    const home = await excluded(new Map(), (at) => {
      write(at.work, ".gitattributes", "src/parser.ts linguist-generated\n");
      run(at.work, "add", "-A");
      run(at.work, "commit", "-m", "chore: mark the parser generated");
      run(at.work, "push", "origin", "HEAD:refs/heads/main");
    });
    run(home.at.work, "fetch", "origin", home.branch);
    const child = {
      ...change(home.at, {
        taskId: "report-rebuilt",
        title: "fix(report): include the invoice number",
        approvedAt: 6_000,
        from: home.first.head,
        files: {
          "src/report.ts": "export const rows = ['date', 'total', 'due', 'invoice'];\n",
          "src/parser.ts":
            "export const parse = (text: string) => new Date(text.concat('Z').trim());\n",
        },
      }),
      approval: "report-rebuilt",
      onBatch: {
        head: home.first.head,
        members: home.first.members.map(({ taskId, head }) => ({ taskId, head })),
      },
    };
    home.approvals.set(child.taskId, child.head);
    const prior = await home.move([home.parent, child]);
    expect(prior.leftOut[0]?.reason).toBe(git.LEFT_OUT_WORDS.batchChanged(home.first.head));
    home.save(home.repo.id, toldRebuild(home.record(), child, AT).record);
    await home.move([home.report]);
    home.save(home.repo.id, { ...home.record(), regenerated: AT });
    await home.reload().reconcileExcluded(home.repo);
    expect(home.wakes.filter(({ taskId }) => taskId === child.taskId)).toEqual([]);
    expect(home.settled).toContainEqual([child.taskId]);
    expect(home.record().leftOut.some(({ taskId }) => taskId === child.taskId)).toBe(false);
  });

  it.each(["line", "batch"] as const)(
    "does not let a late repair on a retired target replace the approval in the %s",
    async (place) => {
      const home = await excluded();
      run(home.at.work, "fetch", "origin", home.branch);
      await home.move([home.report]);
      const open = required(home.record().open);
      home.save(home.repo.id, { ...home.record(), open: { ...open, number: 31 } });
      await home.scheduler.pass(home.repo.id);
      expect(home.place()).toBeUndefined();
      expect(home.stopped).toEqual([home.blocked.taskId]);
      await home.scheduler.enqueue(home.repo.id, home.blocked);
      await home.scheduler.pass(home.repo.id);
      if (place === "batch") await home.move([home.report, home.blocked]);
      const tasks = new TaskService({ db: home.db, strict: true });
      const { taskId, title, branch, head, approval, at } = home.blocked;
      seedTask(tasks, {
        id: taskId,
        title,
        branch,
        repoId: home.repo.id,
        repoDir: home.at.home,
        worktreeDir: home.at.work,
        status: "idle",
      });
      const kept = standingApproval({
        id: approval,
        approvedHead: head,
        at,
        target: {
          repoId: home.repo.id,
          host: "",
          owner: "",
          name: "meter",
          branch,
          delivery: "direct-pr",
          method: "squash",
        },
      });
      seedDelivery(tasks, taskId, { mergeAuthorization: kept });
      const service = createChangeDelivery({
        tasks,
        repos: home.repos,
        forgeFor: createForgeResolver({}),
        batches: () => home.scheduler,
      });
      const late = change(home.at, {
        taskId: home.blocked.taskId,
        title: home.blocked.title,
        approvedAt: home.blocked.at,
        from: home.first.head,
        files: {
          "src/parser.ts": "export const parse = (text: string) => Date.parse(text.trim());\n",
        },
      });
      run(home.at.home, "fetch", "origin", late.branch);
      const conflictRepair = {
        fromHead: head,
        toHead: late.head,
        newBase: home.first.head,
        impact: "none" as const,
        changedPaths: ["src/parser.ts"],
        evidence: "Only the date parser changed from the original batch tip.",
        validation: "Compared the two parser trees.",
      };
      const saved = () => required(tasks.get(taskId)?.delivery?.mergeAuthorization);
      const answer = await service.checkTool.checkForCrew(taskId, { conflictRepair });
      expect(answer).toContain(`rebuild on ${home.first.head} is no longer needed`);
      expect(candidateHead(saved())).toBe(head);
      await home.scheduler.revise(home.repo.id, late);
      await home.scheduler.enqueue(home.repo.id, late);
      await home.scheduler.pass(home.repo.id);
      expect(home.place()).toMatchObject({ state: "waiting", place });
      expect(standing(home.record(), late.taskId, late.head)).toBeUndefined();
      if (place === "line") {
        home.save(home.repo.id, toldRebuild(home.record(), home.blocked, AT).record);
        expect(await service.checkTool.checkForCrew(taskId, { conflictRepair })).toContain(
          `rebuild on ${home.first.head} is no longer needed`,
        );
        expect(candidateHead(saved())).toBe(head);
      }
      // A fresh click at the same head does not inherit the old click's retired-target restriction.
      seedDelivery(tasks, taskId, { mergeAuthorization: { ...kept, id: "fresh-click" } });
      await service.checkTool.checkForCrew(taskId, { conflictRepair });
      expect(candidateHead(saved())).toBe(late.head);
    },
  );

  it.each(["older record", "moved branch", "unreadable probe"] as const)(
    "keeps actionable recovery after the blocker leaves: %s",
    async (cause) => {
      const home = await excluded();
      await home.move([home.report]);
      const record = home.record();
      if (cause === "older record") {
        const { candidate: _candidate, ...older } = required(record.leftOut[0]);
        home.save(home.repo.id, { ...record, leftOut: [older] });
      } else if (cause === "moved branch") {
        run(
          home.at.work,
          "push",
          "--force",
          "origin",
          `${home.parent.head}:refs/heads/${home.blocked.branch}`,
        );
      } else {
        vi.spyOn(git, "combine").mockRejectedValue(new Error("Git object temporarily unreadable"));
      }
      const owner = home.reload();
      await owner.reconcileExcluded(home.repo);
      if (cause === "unreadable probe") {
        expect(home.place()).toMatchObject({
          state: "left-out",
          rebuild: { head: home.first.head },
        });
        await owner.reconcileExcluded(home.repo);
      }
      await home.reload().reconcileExcluded(home.repo);
      const reason =
        cause === "moved branch" ? git.LEFT_OUT_WORDS.moved : git.LEFT_OUT_WORDS.rebuildUnverified;
      expect(home.place()).toEqual({ state: "left-out", reason });
      expect(home.settled).toEqual([[home.blocked.taskId]]);
      const swept = clashesEnded(home.record(), git.LEFT_OUT_WORDS.conflict);
      expect(swept.record.leftOut[0]).toMatchObject({
        taskId: home.blocked.taskId,
        ahead: home.parent.taskId,
        recovery: true,
      });
      expect(
        batchPlaceAttempt(createForgeResolver({})(home.repo), home.place(), home.blocked),
      ).toMatchObject({ stop: "conflict", plain: reason });
    },
  );

  it.each(["revocation", "generation move", "temporarily unreadable"] as const)(
    "does not admit after %s during the Git read",
    async (event) => {
      const home = await excluded();
      const current = await home.move([home.report]);
      let newer: string | undefined;
      const read = git.readBatchBranches;
      const spy = vi.spyOn(git, "readBatchBranches").mockImplementationOnce(async (input) => {
        const result = await read(input);
        if (event === "revocation") home.approvals.delete(home.blocked.taskId);
        if (event === "generation move") {
          newer = (await home.move([home.parent])).head;
        }
        if (event === "temporarily unreadable") throw new Error("The remote stopped answering");
        return result;
      });
      await home.reload().reconcileExcluded(home.repo);
      expect(home.place()).toMatchObject({ state: "left-out", rebuild: { head: home.first.head } });
      expect(home.settled).toEqual([]);
      spy.mockRestore();
      if (event === "revocation") return;
      if (event === "generation move") {
        await home.reload().reconcileExcluded(home.repo);
        expect(home.record().line).toEqual([]);
        expect(home.wakes.map(({ on }) => on)).toEqual([newer]);
        return;
      }
      await home.reload().reconcileExcluded(home.repo);
      expect(home.place()).toBeUndefined();
      expect(home.settled).toEqual([[home.blocked.taskId]]);
      expect(home.record().open?.head).toBe(current.head);
    },
  );
});
