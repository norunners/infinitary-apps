import { HERE } from "@shared/deviceNames";
import type { DeviceView } from "@shared/devices";
import { AUTOMATIC_COMPUTER, type PlacementFacts } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import type { ResourceObservation } from "@shared/resources";
import type { WorkShape } from "@shared/routingPolicy";
import type Database from "better-sqlite3";
import { AutomaticPlacement } from "../../src/core/placed/automaticPlacement";
import { ComputerResourceFeed } from "../../src/core/placed/computerResourceFeed";
import { ComputerResources } from "../../src/core/placed/computerResources";
import type { WorkDevices } from "../../src/core/placed/workDevices";
import type { RoutePreview, Router } from "../../src/core/routing/router";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { computerSelectors } from "./accountSelectors";
import { freshDatabase } from "./database";
import { orderPolicyOnlyRoute, preparePolicyOnlyRoute } from "./policyOnlyRouting";

/**
 * Automatic placement's world for its tests (src/core/placed/automaticPlacement*.test.ts):
 * this Mac's reading and facts, a project held to Apple silicon, a route,
 * another Mac out of reach, and the placement owner over a fresh database.
 */

export const KIB = 1024;
export const MAC = "a".repeat(64);
export const EPOCH = "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64";

/**
 * This Mac's reading, as Electron reported it on a 24 GiB Mac in ordinary
 * use (FI3-1733, SCR-380): room for 6.2 cores and 4.8 GiB once 20% of idle
 * CPU and 2.4 GiB are kept back. Two standard starts' room leaves 0.8 GiB.
 */
export function reading(sequence: number): ResourceObservation {
  return {
    epoch: EPOCH,
    sequence,
    status: "sampled",
    sampleMs: 250,
    cpu: { logicalCpus: 10, idleFraction: 0.77 },
    memory: {
      totalBytes: 25_165_824 * KIB,
      freeBytes: 356_672 * KIB,
      purgeableBytes: 335_184 * KIB,
      fileBackedBytes: 6_852_624 * KIB,
    },
  };
}

/** What this Mac reads about itself for a project it can clone. */
export const facts: PlacementFacts = {
  system: "macos",
  chip: "arm64",
  physicalComputerId: MAC,
  tools: { git: "available" },
  projectAccess: "available",
};

export const ledger: RepoView = {
  id: "repo-ledger",
  name: "ledger",
  path: "/projects/ledger",
  setupKind: "clone",
  kind: "project",
  origin: "https://github.com/o/ledger.git",
  host: { kind: "github", name: "github.com" },
  delivery: "direct-pr",
  autonomy: false,
  rigor: null,
  runsOn: AUTOMATIC_COMPUTER,
  placementRequirements: { systems: ["macos"], chips: ["arm64"] },
};

export const opus: RoutePreview = {
  result: {
    choice: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    bucket: "high",
    rule: "R1a",
  },
  reasons: [],
  preferenceRank: 0,
  requiresReasoningWait: false,
};

/** Another Mac paired with this one to run work, out of reach. */
export const macMini: DeviceView = {
  id: "mac-mini",
  kind: "mac",
  name: "Mac mini",
  pairedAt: Date.parse("2026-10-01T09:00:00Z"),
};

/**
 * One clock for the feed, its receiver and placement, moved by the fake
 * timers: by default it reads the same until they move it on. `more` names
 * the rest of placement's world, such as another computer and its reach.
 */
export type PlacementWorld = {
  db: Database.Database;
  tasks: TaskService;
  placement: AutomaticPlacement;
  running: Set<string>;
  task: (id: string, title: string) => ReturnType<typeof seedTask>;
  start: (
    record: ReturnType<typeof seedTask>,
    shape?: WorkShape,
    project?: RepoView,
  ) => ReturnType<AutomaticPlacement["choose"]>;
  dispose: () => void;
};

export function world(
  now: () => number = () => Date.now(),
  more: Partial<ConstructorParameters<typeof AutomaticPlacement>[0]> = {},
): PlacementWorld {
  const db: Database.Database = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const work = {
    onWorkDevice: () => () => {},
    inReach: () => false,
    version: () => undefined,
    ask: () => Promise.reject(new Error("No other computer is paired.")),
  } as unknown as WorkDevices;
  let sequence = 0;
  const resources = new ComputerResources({
    local: { read: async () => reading(++sequence) },
    work,
    now,
  });
  const feed = new ComputerResourceFeed({
    resources,
    computers: () => [{ computerId: null, label: HERE.This }],
    onComputers: () => () => {},
    onContact: () => () => {},
    emit: () => {},
    now,
  });
  const router = {
    prepare: preparePolicyOnlyRoute,
    inOrder: orderPolicyOnlyRoute,
    preview: () => opus,
    commit: (_taskId: string, preview: RoutePreview) => preview.result,
  } as unknown as Router;
  const running = new Set<string>();
  const placement = new AutomaticPlacement({
    selectors: () => computerSelectors(() => null),
    tasks,
    resources: feed,
    work,
    devices: () => [],
    router,
    repo: () => ledger,
    catalog: () => [],
    now,
    running: (task) => running.has(task.id),
    localFacts: async () => facts,
    home: () => ({ system: facts.system, chip: facts.chip }),
    ...more,
  });
  const task = (id: string, title: string) =>
    seedTask(tasks, { id, title, repoId: ledger.id, status: "queued" });
  const start = (
    record: ReturnType<typeof task>,
    shape: WorkShape = { kind: "fix" },
    project: RepoView = ledger,
  ) => placement.choose(record, project, record.title, shape);
  return {
    db,
    tasks,
    placement,
    running,
    task,
    start,
    dispose: () => {
      placement.dispose();
      feed.dispose();
    },
  };
}
