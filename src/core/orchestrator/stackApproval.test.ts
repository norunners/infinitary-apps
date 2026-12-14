import { type BatchChange, EMPTY_BATCH_RECORD } from "@shared/batches";
import { expect, it, vi } from "vitest";
import { BatchHostForge } from "../../../tests/helpers/batchHost";
import { AT, change, host, PARSER, run } from "../../../tests/helpers/combineHost";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { combine } from "../batches/combine";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { DependencySteers } from "./idleDependencySteers";
import { createOwnBatches } from "./ownBatches";
import { admittedStack, originalStackBase, stackReplayFor } from "./stackApproval";

vi.mock("../utilityQos", async (original) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(original),
);
vi.setConfig({ testTimeout: 25_000 });

// Intent: the approved host-apply plan preserves the exact child permission and sends one usable recovery across restarts only when the stack cannot travel together.
it.each(["unchanged", "changed", "clash"] as const)(
  "retains the approved child after two batch-owner starts: %s",
  async (mode) => {
    const at = host(),
      db = openInMemoryDatabase(),
      tasks = new TaskService({ db, strict: true });
    const url = "https://github.com/acme/meter.git";
    run(at.home, "config", `url.${at.bare}.insteadOf`, url);
    const repos = new RepoRegistry(db, at.home);
    const project = seedProject(db, {
      id: "meter",
      name: "Meter",
      path: at.home,
      origin: url,
      delivery: "queue-pr",
    });
    const repo = () => repos.get(project.id)!;
    const base = run(at.work, "rev-parse", "main");
    const parent = change(at, PARSER);
    const child = change(at, {
      taskId: "csv",
      title: "feat: export CSV",
      files: { "src/csv.ts": "export const csv = true;\n" },
      from: parent.head,
      approvedAt: 3000,
    });
    const mid = change(at, {
      taskId: "json",
      title: "feat: export reports",
      files:
        mode === "clash"
          ? { "src/csv.ts": "export const csv = false;\n" }
          : { "src/json.ts": "export const json = true;\n" },
      approvedAt: 2000,
    });
    const seed = (c: BatchChange, under?: BatchChange) =>
      seedTask(tasks, {
        id: c.taskId,
        title: c.title,
        branch: c.branch,
        status: "completed",
        repoDir: at.home,
        repoId: project.id,
        ...(under
          ? {
              shape: {
                kind: "implement",
                built_on: { task: under.taskId, head: under.head, branch: under.branch },
              },
            }
          : {}),
      });
    seed(parent);
    seed(mid);
    const later = seed(child, parent);
    const approval = (c: BatchChange) =>
      standingApproval({
        id: `approval-${c.taskId}`,
        approvedHead: c.head,
        target: {
          repoId: project.id,
          host: "github.com",
          owner: "acme",
          name: "meter",
          delivery: "direct-pr",
          method: "squash",
          branch: c.branch,
        },
      });
    const put = (line: BatchChange[]) =>
      repos.recordBatch(project.id, { ...EMPTY_BATCH_RECORD, line, paused: { at: AT } });
    const admit = (c: BatchChange, range: string) => ({
      ...c,
      admission: admittedStack(tasks, tasks.get(c.taskId), repo(), c.branch, c.head, range),
    });
    const pa = approval(parent);
    seedDelivery(tasks, parent.taskId, { headSha: parent.head, mergeAuthorization: pa });
    put([admit(parent, base)]);
    const binding = originalStackBase(tasks, later, repo(), child.head);
    expect(binding).toEqual({
      child: child.head,
      task: parent.taskId,
      branch: parent.branch,
      head: parent.head,
      base,
      permission: pa.id,
    });
    const ca = { ...approval(child), stackBase: binding };
    seedDelivery(tasks, child.taskId, { headSha: child.head, mergeAuthorization: ca });
    seedDelivery(tasks, mid.taskId, { headSha: mid.head, mergeAuthorization: approval(mid) });
    const admitted = { ...admit(child, base), base: parent.branch, after: parent.taskId };
    const movedBase = change(at, {
      taskId: "dial",
      title: "feat: add the dial",
      files: { "src/dial.ts": "export const dial = true;\n" },
      approvedAt: 1,
    }).head;
    run(at.work, "push", "origin", `${movedBase}:refs/heads/main`);
    const moved = change(
      at,
      mode === "changed"
        ? { ...PARSER, files: { "src/parser.ts": "export const parse = Date.parse;\n" } }
        : PARSER,
    );
    const step = {
      fromHead: parent.head,
      toHead: moved.head,
      newBase: movedBase,
      impact: "none" as const,
      changedPaths: [],
      evidence: "Rebased the date parser.",
      validation: "Checked the parser.",
      generation: 1,
      at: AT,
    };
    seedDelivery(tasks, parent.taskId, {
      headSha: moved.head,
      mergeAuthorization: { ...pa, lineage: [step] },
    });
    const current = admit(moved, movedBase);
    put([current, admit(mid, base), admitted]);
    const replay = () => stackReplayFor(tasks, repo(), admitted, current);
    expect(replay()?.original).toEqual({ head: parent.head, base });
    for (const bad of [
      { ...admitted, admission: undefined },
      { ...admitted, head: parent.head },
      { ...admitted, fork: "outside/meter" },
      {
        ...admitted,
        onBatch: { head: movedBase, members: [{ taskId: mid.taskId, head: mid.head }] },
      },
      { ...admitted, heldBase: movedBase },
    ])
      expect(stackReplayFor(tasks, repo(), bad, current)).toBeUndefined();
    const withFix = repo();
    expect(
      stackReplayFor(
        tasks,
        {
          ...withFix,
          batch: {
            ...(withFix.batch ?? { line: [], receipts: [], leftOut: [] }),
            repairSet: {
              held: [],
              members: [],
              sentBack: [],
              fixes: [{ taskId: admitted.taskId }],
            },
          },
        },
        admitted,
        current,
      ),
    ).toBeUndefined();
    const nextPermission = { ...pa, lineage: [step] };
    for (const altered of [
      { ...nextPermission, id: "another-click" },
      { ...nextPermission, status: "revoked" as const },
      { ...nextPermission, lineage: [{ ...step, fromHead: child.head }] },
      { ...nextPermission, target: { ...pa.target, name: "other-project" } },
    ]) {
      seedDelivery(tasks, parent.taskId, { mergeAuthorization: altered });
      expect(replay()).toBeUndefined();
    }
    seedDelivery(tasks, parent.taskId, { mergeAuthorization: nextPermission });
    const forge = new BatchHostForge(),
      inbox = new InboxStore(db);
    const start = () =>
      createOwnBatches({
        repos,
        tasks,
        inbox,
        forgeFor: () => forge,
        ticker: { now: () => AT, register: () => () => {} },
        presentations: { batchRegion: vi.fn() },
        firstmate: () => undefined,
        note: () => {},
        late: () => ({
          settling: {
            approvals: { endAuthorization: vi.fn() },
            kept: { runMergeAuthorization: vi.fn() },
          },
        }),
      });
    for (let boot = 0; boot < 2; boot++) {
      const batches = start();
      const ladder = new DependencySteers(
        {
          tasks,
          inbox,
          batchOf: (id) => batches.record(id),
          stackDisposition: batches.stackDisposition.bind(batches),
          steer: async (id, wake) => {
            if (!wake.once) throw new Error("Expected a named recovery");
            inbox.enqueueSteerOnce(id, { ...wake, once: wake.once });
          },
        },
        () => [],
      );
      if (boot === 0) ladder.followBase(tasks.get(later.id)!);
      await batches.pass(project.id);
      ladder.followBase(tasks.get(later.id)!);
      ladder.followBase(tasks.get(later.id)!);
      const wakes = inbox.pending(later.id);
      expect(wakes.map((w) => w.facts?.kind)).toEqual(
        mode === "unchanged" ? [] : [mode === "changed" ? "base-moved" : "batch-rebuild"],
      );
      if (mode === "clash") {
        const told = batches.record(project.id).rebuilds?.find((r) => r.taskId === child.taskId);
        expect(told?.members.map((c) => c.head)).toEqual([moved.head, mid.head]);
        expect(run(at.bare, "show", `${told?.on}:src/csv.ts`)).toBe("export const csv = false;");
      }
    }
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: repo().batch!.line,
      at: AT,
      stackReplay: (c, p) => stackReplayFor(tasks, repo(), c, p),
    });
    expect(result.members.map((c) => c.head)).toEqual([
      moved.head,
      mid.head,
      ...(mode === "unchanged" ? [child.head] : []),
    ]);
    expect(tasks.get(later.id)?.delivery?.mergeAuthorization).toEqual(ca);
    expect(tasks.get(later.id)?.shape?.built_on).toEqual(later.shape?.built_on);
    expect(run(at.bare, "rev-parse", child.branch)).toBe(child.head);
    if (mode === "unchanged") {
      // The first proof read is the boundary at which an outside push or a withdrawal can race the Git work.
      for (const movement of ["branch", "approval"] as const) {
        let movedOnce = false;
        const raced = await combine({
          repoDir: at.home,
          defaultBranch: "main",
          changes: repo().batch!.line,
          at: AT,
          stackReplay: (c, p) => {
            const evidence = stackReplayFor(tasks, repo(), c, p);
            if (!movedOnce) {
              movedOnce = true;
              if (movement === "branch")
                run(at.bare, "update-ref", `refs/heads/${mid.branch}`, base, mid.head);
              else
                seedDelivery(tasks, child.taskId, {
                  mergeAuthorization: { ...ca, status: "revoked" },
                });
            }
            return evidence;
          },
        });
        expect(raced.members.map((c) => c.head)).toEqual([moved.head, mid.head]);
        expect(raced.leftOut.map((c) => c.change.head)).toEqual([child.head]);
        if (movement === "branch")
          run(at.bare, "update-ref", `refs/heads/${mid.branch}`, mid.head, base);
        else seedDelivery(tasks, child.taskId, { mergeAuthorization: ca });
      }
      const landed = result.members[0]!.commit;
      run(at.home, "push", "origin", `${landed}:refs/heads/main`);
      seedDelivery(tasks, parent.taskId, {
        mergeAuthorization: {
          ...nextPermission,
          status: "consumed",
          receipt: { head: moved.head, sha: landed, at: AT },
        },
      });
      tasks.close(parent.taskId, { status: "done", reason: "merged", actor: "host" });
      put([admitted]);
      for (let boot = 0; boot < 2; boot++) await start().pass(project.id);
      const [wake, ...extra] = inbox.pending(child.taskId);
      expect(extra).toEqual([]);
      expect(wake?.facts).toMatchObject({
        kind: "batch-rebuild",
        branch: "main",
        on: landed,
        members: [],
      });
      expect(repo().batch?.rebuilds?.find((r) => r.taskId === child.taskId)?.head).toBe(child.head);
    }
    db.close();
  },
);
