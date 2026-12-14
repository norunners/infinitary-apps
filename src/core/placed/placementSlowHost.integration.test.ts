import { execFileSync } from "node:child_process";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import type { DeviceView } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { AUTOMATIC_COMPUTER, PLACEMENT_FACTS_ORDER } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import { RESOURCE_ORDER, type ResourceObservation } from "@shared/resources";
import type { ComputerSignIns } from "@shared/signIns";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { captureLoginPath } from "../hostEnv";
import { thisDeviceSystem } from "../platform";
import type { RoutePreview, Router } from "../routing/router";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { AutomaticPlacement } from "./automaticPlacement";
import { ComputerResourceFeed } from "./computerResourceFeed";
import { ComputerResources } from "./computerResources";
import { answerPlacementFacts } from "./placementFacts";
import type { WorkDevices } from "./workDevices";

// A comparison against the slow host waits out Automatic's 5 s limit once;
// 15 s covers three times that.
vi.setConfig({ testTimeout: 15_000 });

// Git at the run's own priority: under a loaded Mac's utility clamp the
// refused read could outlast the 5 s limit and read as a time-out
// (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside issue #1161: on a 16 GB Windows PC short of memory, tasks waited
 * for hours while their wait line switched every few minutes between
 * "Waiting for a compatible computer with spare memory to start." and
 * "This computer: project access could not be checked.", as the project's
 * `git ls-remote` answered under or over Automatic's 5 s limit. Each switch
 * added an Activity line and started the wait's time again. A read that
 * only ran out of time says nothing about access, and room refused that
 * computer either way, so the wait now stays the memory wait.
 */
const MEMORY_WAIT =
  "Waiting for a compatible computer with spare memory to start. Existing work stays where it started.";

/** A project host that takes connections and never answers one. */
let slowHost: ReturnType<typeof createServer>;
const held = new Set<Socket>();
let slowOrigin = "";

beforeAll(async () => {
  slowHost = createServer((socket) => {
    held.add(socket);
    socket.on("close", () => held.delete(socket));
  });
  await new Promise<void>((resolve) => slowHost.listen(0, "127.0.0.1", resolve));
  const address = slowHost.address();
  if (!address || typeof address === "string") throw new Error("The host has no port.");
  slowOrigin = `http://127.0.0.1:${address.port}/o/ledger.git`;
  // The app asks the login shell once at startup, never during a start.
  await captureLoginPath();
});

afterAll(async () => {
  for (const socket of held) socket.destroy();
  await new Promise<void>((resolve) => slowHost.close(() => resolve()));
});

/** A project in a plain Git folder, whose listing answers at once. */
function answeringOrigin(): string {
  const bare = join(scratchDir("infinitary-slow-host-origin-"), "ledger.git");
  execFileSync("git", ["init", "--bare", "--quiet", bare]);
  return bare;
}

/** A project host whose port takes no connection: git fails on its own at once. */
async function refusingOrigin(): Promise<string> {
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const address = closed.address();
  if (!address || typeof address === "string") throw new Error("The host has no port.");
  await new Promise<void>((resolve) => closed.close(() => resolve()));
  return `http://127.0.0.1:${address.port}/o/ledger.git`;
}

/**
 * A 24 GiB Mac with 3 GiB free: about 0.6 GiB of room once its 2.4 GiB
 * margin is kept, under the 2 GiB a standard task asks.
 */
function shortReading(sequence: number): ResourceObservation {
  return {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence,
    status: "sampled",
    sampleMs: 250,
    cpu: { logicalCpus: 10, idleFraction: 0.77 },
    memory: {
      totalBytes: 24 * 1024 ** 3,
      freeBytes: 3 * 1024 ** 3,
      purgeableBytes: 0,
      fileBackedBytes: 0,
    },
  };
}

const opus: RoutePreview = {
  result: {
    choice: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    bucket: "high",
    rule: "R1a",
  },
  reasons: [],
  preferenceRank: 0,
  requiresReasoningWait: false,
};

function ledgerAt(origin: string): RepoView {
  return {
    id: "repo-ledger",
    name: "ledger",
    path: scratchDir("infinitary-slow-host-"),
    setupKind: "clone",
    kind: "project",
    origin,
    host: { kind: "git", name: "127.0.0.1" },
    delivery: "direct-pr",
    autonomy: false,
    rigor: null,
    runsOn: AUTOMATIC_COMPUTER,
  };
}

/** Automatic over this computer's own read, and the computers `work` pairs. */
function automatic(options: {
  repo: () => RepoView;
  work: WorkDevices;
  local: () => Promise<ResourceObservation>;
  computers: { computerId: string | null; label: string }[];
  devices?: DeviceView[];
}) {
  const tasks = new TaskService({ db: freshDatabase(), strict: true });
  const resources = new ComputerResources({ local: { read: options.local }, work: options.work });
  const feed = new ComputerResourceFeed({
    resources,
    computers: () => options.computers,
    onComputers: () => () => {},
    onContact: () => () => {},
    emit: () => {},
  });
  const placement = new AutomaticPlacement({
    selectors: () => computerSelectors(() => null),
    tasks,
    resources: feed,
    work: options.work,
    devices: () => options.devices ?? [],
    router: {
      prepare: preparePolicyOnlyRoute,
      inOrder: orderPolicyOnlyRoute,
      preview: () => opus,
      commit: (_taskId: string, preview: RoutePreview) => preview.result,
    } as unknown as Router,
    repo: options.repo,
    catalog: () => [],
    running: () => false,
    home: () => thisDeviceSystem(),
  });
  const record = seedTask(tasks, {
    id: "footer",
    title: "Fix the ledger footer",
    repoId: "repo-ledger",
    status: "queued",
  });
  return {
    choose: (repo: RepoView) => placement.choose(record, repo, record.title, { kind: "fix" }),
    dispose: () => {
      placement.dispose();
      feed.dispose();
    },
  };
}

const unpaired = {
  onWorkDevice: () => () => {},
  inReach: () => false,
  version: () => undefined,
  ask: () => Promise.reject(new Error("No other computer is paired.")),
} as unknown as WorkDevices;

describe("Automatic placement on a computer short of memory whose project host is slow", () => {
  it("waits for memory whether the host answers in time or not", async () => {
    let ledger = ledgerAt(slowOrigin);
    let sequence = 0;
    const home = automatic({
      repo: () => ledger,
      work: unpaired,
      local: async () => shortReading(++sequence),
      computers: [{ computerId: null, label: HERE.This }],
    });
    try {
      const slow = await home.choose(ledger);
      ledger = ledgerAt(answeringOrigin());
      const answered = await home.choose(ledger);
      expect(slow).toMatchObject({ wait: { kind: "room", words: MEMORY_WAIT } });
      expect(answered).toMatchObject({ wait: { kind: "room", words: MEMORY_WAIT } });
    } finally {
      home.dispose();
    }
  });

  it("names project access when git fails on its own rather than running out of time", async () => {
    const ledger = ledgerAt(await refusingOrigin());
    let sequence = 0;
    const home = automatic({
      repo: () => ledger,
      work: unpaired,
      local: async () => shortReading(++sequence),
      computers: [{ computerId: null, label: HERE.This }],
    });
    try {
      expect(await home.choose(ledger)).toMatchObject({
        wait: {
          kind: "other",
          words:
            "Waiting for a computer that can take this task. This computer: project access could not be checked. Existing work stays where it started.",
        },
      });
    } finally {
      home.dispose();
    }
  });
});

/** The Mac mini, paired to run work and joined as another user of this Mac. */
const macMini: DeviceView = {
  id: "mac-mini",
  kind: "mac",
  name: "Mac mini",
  pairedAt: Date.parse("2026-10-01T09:00:00Z"),
};

/** The Mac mini's own sign-ins, as it lists them for its home: Claude, serving Opus there. */
const signedInThere: ComputerSignIns = {
  providers: [],
  accounts: [
    {
      id: "acct_claude_there",
      providerId: "anthropic-claude",
      kind: "subscription_oauth",
      label: "Claude",
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: Date.parse("2026-10-01T09:05:00Z"),
    },
  ],
  quota: null,
  served: [
    {
      accountId: "acct_claude_there",
      models: [{ provider: "anthropic-claude", id: "claude-opus-5-5" }],
    },
  ],
};

describe("Automatic placement on a computer that runs work, short of memory, whose project host is slow", () => {
  it("waits for that computer's memory, as its answer says the read only ran out of time", async () => {
    const ledger = ledgerAt(slowOrigin);
    const there = scratchDir("infinitary-slow-host-there-");
    let sequence = 0;
    // Each order and answer crosses the network between the two computers
    // as JSON; the Mac mini answers with the code its work mode runs.
    const travel = <T>(value: T): Promise<T> =>
      new Promise((resolve) => setTimeout(() => resolve(JSON.parse(JSON.stringify(value))), 20));
    const work = {
      onWorkDevice: () => () => {},
      inReach: (id: string) => id === macMini.id,
      version: () => ({ contract: PROTOCOL_VERSION }),
      ask: async (id: string, order: string, args: unknown) => {
        if (id !== macMini.id) throw new Error(`${id} is not paired.`);
        const arrived = await travel(args);
        if (order === RESOURCE_ORDER) return travel(shortReading(++sequence));
        if (order === PLACEMENT_FACTS_ORDER)
          return travel(await answerPlacementFacts(arrived, there, async () => signedInThere));
        throw new Error(`The Mac mini takes no ${order} here.`);
      },
    } as unknown as WorkDevices;
    // This computer's own reading failed, so only the Mac mini is compared for room.
    const home = automatic({
      repo: () => ledger,
      work,
      local: () => Promise.reject(new Error("The memory read failed.")),
      computers: [
        { computerId: null, label: HERE.This },
        { computerId: macMini.id, label: macMini.name },
      ],
      devices: [macMini],
    });
    try {
      expect(await home.choose(ledger)).toMatchObject({
        wait: { kind: "room", words: MEMORY_WAIT },
      });
    } finally {
      home.dispose();
    }
  });
});
