import { join } from "node:path";
import type { Batches } from "../../src/core/batches/batches";
import { batchesViewOf } from "../../src/core/batches/viewSources";
import { KeptApproval } from "../../src/core/orchestrator/keptApproval";
import { createOwnBatches } from "../../src/core/orchestrator/ownBatches";
import type { SettleServiceHost } from "../../src/core/orchestrator/settleHost";
import { SettleLocks } from "../../src/core/orchestrator/settleLocks";
import type { TypedWake } from "../../src/core/orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../src/core/storage/inboxStore";
import type { MergeAuthorization } from "../../src/core/storage/taskRecordTypes";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { seedProject } from "../../src/core/workspace/seedProject";
import type { BatchHoldRow } from "../../src/shared/batches";
import { BatchHostForge, standInGit } from "./batchHost";
import { freshDatabase } from "./database";
import { insertTask } from "./prCiHarness";
import { scratchDir } from "./scratchDirs";
import { standingApproval } from "./settleHarness";
import { seedDelivery } from "./taskDelivery";

/**
 * A person's own batches wired to a fresh task record and project list, as the app wires them,
 * over a stand-in host (its pull request and checks) and git; the owners the wiring only calls
 * are stand-ins that record what they heard.
 */
export const REPO = "repo-meter";
export const PARSER = {
  id: "parser01",
  title: "fix(parser): read dates with a time zone",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
};
export const EXPORT = {
  id: "export02",
  title: "feat(export): add a CSV export",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
};
export const LEGEND = {
  id: "legend03",
  title: "fix(chart): keep the legend inside the chart",
  head: "7e6d5c4b3a2918070f6e5d4c3b2a190817263544",
};
export type Change = typeof PARSER;
export const branchOf = (change: Change) => `fm/task-${change.id}`;

/** The captain's click on a change's merge card: no pull request of its own, at this version. */
export function approvalOf(
  change: Change,
  patch: Partial<MergeAuthorization> = {},
): MergeAuthorization {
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

export function home(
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
