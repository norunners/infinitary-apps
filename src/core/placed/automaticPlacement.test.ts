import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chipWords, HERE } from "@shared/deviceNames";
import type { ComputerReach, DeviceView } from "@shared/devices";
import {
  PLACEMENT_FACTS_ORDER,
  PLACEMENT_FACTS_SINCE,
  PLACEMENT_HELD_WAIT,
  PLACEMENT_MODEL_WAIT,
  type PlacementFacts,
  placementCandidateLines,
  placementNamedModelWait,
} from "@shared/placement";
import type { RepoView } from "@shared/repos";
import type { ResourceObservation } from "@shared/resources";
import type { WorkShape } from "@shared/routingPolicy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EPOCH,
  facts,
  KIB,
  ledger,
  macMini,
  opus,
  reading,
  world,
} from "../../../tests/helpers/automaticPlacementWorld";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ForgeSignInStore, ForgeSignIns } from "../forge";
import type { RoutePreview, Router } from "../routing/router";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { AutomaticPlacement } from "./automaticPlacement";
import { type ComputerChoiceComputer, computerAskKey } from "./computerChoice";
import { ComputerResourceFeed } from "./computerResourceFeed";
import { ComputerResources } from "./computerResources";
import { memoryUsedBytes } from "./memoryUsed";
import type { WorkDevices } from "./workDevices";

/**
 * INF-25 (recreated from FI3-1762, found on FI3-1757): each Automatic start
 * sets aside a standard task's half core and 2 GiB on the computer it chose,
 * until a reading taken after that task was seen running includes it. The
 * app saw a task running only while choosing a computer for another one, so
 * the first start after a quiet spell still counted every recent start: at
 * 1:03 AM FI3-1741 waited for memory beside two tasks that had run for two
 * and a half minutes, and started 1.7 s later once their room was freed.
 */

describe("AutomaticPlacement's room set aside for starting tasks", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-14T08:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the first task after a quiet spell beside two tasks that are running and measured", async () => {
    const w = world();
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      expect(await w.start(footer)).toMatchObject({ computerId: null });
      // The second starts while the first still prepares: its room counts.
      expect(await w.start(totals)).toMatchObject({ computerId: null });
      w.running.add(footer.id);
      w.running.add(totals.id);

      await vi.advanceTimersByTimeAsync(150_000);
      const header = w.task("header", "Fix the ledger header");
      expect(await w.start(header)).toMatchObject({ computerId: null });
      expect(w.tasks.get(footer.id)?.placement?.reservation).toBe("observed");
      expect(w.tasks.get(totals.id)?.placement?.reservation).toBe("observed");
      expect(w.tasks.get(header.id)?.placement?.reservation).toBe("pending");
      // INF-396: the placement record saves the figure already on the reading.
      const saved = w.tasks
        .get(footer.id)
        ?.placement?.snapshot.candidates.find((row) => row.computerId === null)?.reading;
      expect(saved?.status).toBe("fresh");
      if (saved?.status === "fresh") {
        expect(saved.memoryUsedBytes).toBe(memoryUsedBytes(saved.observation.memory));
      }
    } finally {
      w.dispose();
    }
  });

  // A running task is seen just before the reading that frees its room is
  // asked for: at the same moment by a clock that has not moved, or a moment
  // before by one that moves on every read.
  it.each([
    ["a clock that reads the same within a moment", () => () => Date.now()],
    [
      "a clock that moves on with every read",
      () => {
        let reads = 0;
        return () => Date.now() + ++reads;
      },
    ],
  ])("frees the room of tasks that began running in a quiet spell on %s", async (_name, clock) => {
    const w = world(clock());
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      await w.start(footer);
      await w.start(totals);
      // Their working copies took long enough that the readings had stopped.
      await vi.advanceTimersByTimeAsync(150_000);
      w.running.add(footer.id);
      w.running.add(totals.id);
      const header = w.task("header", "Fix the ledger header");
      expect(await w.start(header)).toMatchObject({ computerId: null });
      expect(w.tasks.get(footer.id)?.placement?.reservation).toBe("observed");
      expect(w.tasks.get(totals.id)?.placement?.reservation).toBe("observed");
    } finally {
      w.dispose();
    }
  });

  it("keeps the room of tasks that have not started running, and says that is why it waits", async () => {
    const w = world();
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      await w.start(footer);
      await w.start(totals);

      await vi.advanceTimersByTimeAsync(150_000);
      const header = w.task("header", "Fix the ledger header");
      expect(await w.start(header)).toEqual({ wait: { kind: "room", words: PLACEMENT_HELD_WAIT } });
      expect(w.tasks.get(footer.id)?.placement?.reservation).toBe("pending");
      expect(w.tasks.get(totals.id)?.placement?.reservation).toBe("pending");
      expect(w.tasks.get(header.id)?.placement).toBeNull();
    } finally {
      w.dispose();
    }
  });

  // INF-3366 (row 8 of INF-3307's audit): a task closed once its working
  // copy had begun kept its room for good, across restarts, since only a
  // sample of it running or its working copy's cleanup there freed it, and
  // a closed task never runs and may have no working copy to clean up.
  it("frees the room of tasks closed after their working copies began", async () => {
    const w = world();
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      await w.start(footer);
      await w.start(totals);
      w.tasks.placement.beginPlacementPreparation(footer.id);
      w.tasks.placement.beginPlacementPreparation(totals.id);
      w.tasks.close(footer.id, { status: "dropped", reason: "cancelled", actor: "captain" });
      w.tasks.close(totals.id, { status: "dropped", reason: "cancelled", actor: "captain" });

      await vi.advanceTimersByTimeAsync(150_000);
      const header = w.task("header", "Fix the ledger header");
      expect(await w.start(header)).toMatchObject({ computerId: null });
      const recovered = new TaskService({ db: w.db, strict: true });
      expect(recovered.placement.pendingPlacements().map((task) => task.id)).toEqual([header.id]);
    } finally {
      w.dispose();
    }
  });
});

/**
 * INF-464, the captain's pick on INF-460: placement carries the core's one
 * reach value (`reachFrom`) as it is, with no connecting flag made from it.
 * A computer whose connection is being made reads connecting; one this Mac
 * tries again after a drop reads out of reach.
 */
describe("AutomaticPlacement's words for a computer out of reach", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-14T08:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const reaches = [
    ["connecting", "connecting"],
    ["reconnecting", "out of reach"],
  ] as const satisfies readonly (readonly [ComputerReach, string])[];

  it.each(reaches)(
    "saves a %s computer's reach as it is on the start's explanation, which reads %s",
    async (reach, words) => {
      const w = world(undefined, { devices: () => [macMini], reachOf: () => reach });
      try {
        const footer = w.task("footer", "Fix the ledger footer");
        expect(await w.start(footer)).toMatchObject({ computerId: null });
        const snapshot = w.tasks.get(footer.id)?.placement?.snapshot;
        if (!snapshot) throw new Error("The start saved no explanation.");
        expect(snapshot.candidates.find((row) => row.computerId === macMini.id)?.reach).toBe(reach);
        expect(
          placementCandidateLines(snapshot).find((line) => line.startsWith("Mac mini: ")),
        ).toMatch(new RegExp(`^Mac mini: ${words}; `));
      } finally {
        w.dispose();
      }
    },
  );

  it.each(reaches)("names a %s computer %s in a waiting start's words", async (reach, words) => {
    const w = world(undefined, {
      devices: () => [macMini],
      reachOf: () => reach,
      // This Mac cannot clone the project, so the start waits for a computer.
      localFacts: async () => ({ ...facts, projectAccess: "unavailable" }),
    });
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const waited = await w.start(footer);
      expect(waited).toMatchObject({ wait: { kind: "other" } });
      expect(waited && "wait" in waited ? waited.wait.words : "").toContain(
        `${HERE.This}: project unavailable. Mac mini: ${words}; `,
      );
    } finally {
      w.dispose();
    }
  });

  // docs/devices.md, "Restarting": a placement names a computer the home restarts as restarting.
  it("names a computer the home restarts restarting in a waiting start's words", async () => {
    const w = world(undefined, {
      devices: () => [macMini],
      reachOf: () => "out-of-reach",
      updatingOf: (deviceId) => deviceId === macMini.id,
      restartingOf: (deviceId) => deviceId === macMini.id,
      localFacts: async () => ({ ...facts, projectAccess: "unavailable" }),
    });
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const waited = await w.start(footer);
      expect(waited && "wait" in waited ? waited.wait.words : "").toContain(
        `${HERE.This}: project unavailable. Mac mini: restarting; `,
      );
    } finally {
      w.dispose();
    }
  });
});

/**
 * INF-720, the captain's Fix 4: INF-653 and INF-665 needed Linux, and no
 * computer paired with this one runs it, so each waited hours on "different
 * required system" until the first mate happened to look. A wait says so as
 * a fact of its own only when every computer's system is known and none runs
 * it: a paired computer that runs it can end the wait, in reach or not.
 */
describe("AutomaticPlacement's wait for a system no computer runs", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-14T08:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const either: RepoView = {
    ...ledger,
    placementRequirements: { systems: ["macos", "linux"], chips: ["arm64"] },
  };
  /** A task that compares test failures on Linux, as INF-653 did. */
  const onLinux: WorkShape = { kind: "fix", placement_requirements: { systems: ["linux"] } };

  it("says no computer runs Linux while this computer and the Mac mini both run macOS", async () => {
    const w = world(undefined, {
      devices: () => [{ ...macMini, system: "macos" }],
      repo: () => either,
    });
    try {
      const compare = w.task("compare", "Compare the Linux test failures on main");
      expect(await w.start(compare, onLinux, either)).toMatchObject({
        wait: { kind: "other" },
        unserved: {
          required: ["linux"],
          computers: [
            { name: HERE.This, system: "macos" },
            { name: "Mac mini", system: "macos" },
          ],
        },
      });
      expect(w.tasks.get(compare.id)?.placement).toBeNull();
    } finally {
      w.dispose();
    }
  });

  it.each([
    ["runs Linux and is out of reach", { ...macMini, kind: "work", system: "linux" }],
    ["never said what it runs", macMini],
  ] as const satisfies readonly (readonly [string, DeviceView])[])(
    "says nothing of it while a paired computer %s",
    async (_name, device) => {
      const w = world(undefined, { devices: () => [device], repo: () => either });
      try {
        const compare = w.task("compare", "Compare the Linux test failures on main");
        const waited = await w.start(compare, onLinux, either);
        expect(waited).toMatchObject({ wait: { kind: "other" } });
        expect(waited && "unserved" in waited).toBe(false);
      } finally {
        w.dispose();
      }
    },
  );
});

/**
 * INF-1456: a person added an Intel Mac mini beside their Apple-silicon
 * MacBook, and Automatic never used it for a project that declared no
 * computer requirements: the chip was filled from the MacBook's own, and
 * only Task Details said "different required architecture". The start now
 * names the computer it left out, why, and the project change that lets it
 * in, whichever computer took the task.
 */
describe("AutomaticPlacement's word on an added computer it leaves out", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-14T08:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The project in the report: Automatic, with no computer requirements. */
  const scheduler: RepoView = { ...ledger, placementRequirements: undefined };
  const intelMini = {
    system: "macos",
    chip: "x64",
    physicalComputerId: "b".repeat(64),
    tools: { git: "available" },
    projectAccess: "available",
    signIns: null,
  } as const;

  it("starts here and names the Intel Mac mini, held to this computer's Apple silicon", async () => {
    const w = world(undefined, {
      devices: () => [{ ...macMini, kind: "work", system: "macos", chip: "x64" }],
      repo: () => scheduler,
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => intelMini,
      } as unknown as WorkDevices,
    });
    try {
      const rotate = w.task("rotate", "Remove and rotate scheduler mail credentials");
      expect(await w.start(rotate, { kind: "fix" }, scheduler)).toMatchObject({
        computerId: null,
        leftOut: [
          {
            computerId: macMini.id,
            name: "Mac mini",
            took: HERE.This,
            reasons: [{ kind: "chip", runs: "x64", heldTo: ["arm64"] }],
            widened: { chips: ["arm64", "x64"] },
          },
        ],
      });
      const snapshot = w.tasks.get(rotate.id)?.placement?.snapshot;
      if (!snapshot) throw new Error("The start saved no explanation.");
      expect(
        placementCandidateLines(snapshot).find((line) => line.startsWith("Mac mini: ")),
      ).toMatch(
        new RegExp(
          `^Mac mini: Intel, while this task was held to Apple silicon, inherited from ${HERE.this}[;.]`,
        ),
      );
    } finally {
      w.dispose();
    }
  });
});

/**
 * INF-4260's piece 10 (INF-4611): a Windows PC runs a home's work, and
 * answers Automatic's checks with its own system, Windows. A home on Windows
 * inherits Windows for a project that declares no system, so its Automatic
 * starts a task on that PC once this one cannot, where the answer once had no
 * word for Windows and the PC's every check read unknown.
 */
describe("Automatic on a Windows home with a Windows PC that runs work", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-11-17T18:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const notes: RepoView = { ...ledger, placementRequirements: undefined };
  const homeFacts: PlacementFacts = {
    system: "windows",
    chip: "x64",
    physicalComputerId: "c".repeat(64),
    tools: { git: "unavailable" },
    projectAccess: "available",
  };
  /** The other PC, as its work mode answers the home's placement order. */
  const pc: DeviceView = {
    id: "desk-pc",
    kind: "mac",
    name: "Desk PC",
    pairedAt: Date.parse("2026-11-17T17:00:00Z"),
    system: "windows",
    chip: "x64",
  };

  it("starts the task on the other Windows PC, which answers that it runs Windows", async () => {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const resource = {
      status: "fresh" as const,
      observation,
      ageMs: 0,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    };
    const w = world(undefined, {
      devices: () => [pc],
      repo: () => notes,
      localFacts: async () => homeFacts,
      home: () => ({ system: "windows", chip: "x64" }),
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => ({
          system: "windows",
          chip: "x64",
          physicalComputerId: "d".repeat(64),
          tools: { git: "available" },
          projectAccess: "available",
          signIns: { providers: [], accounts: [], quota: null, served: [] },
        }),
      } as unknown as WorkDevices,
      resources: {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => ({
          computers: [
            { computerId: null, reading: resource },
            { computerId: pc.id, reading: resource },
          ],
        }),
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed,
    });
    try {
      const task = w.task("index", "Index the meeting notes by date");
      expect(await w.start(task, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
      const snapshot = w.tasks.get(task.id)?.placement?.snapshot;
      expect(snapshot?.candidates.find((row) => row.computerId === pc.id)).toMatchObject({
        system: "windows",
      });
    } finally {
      w.dispose();
    }
  });

  // INF-10846's approved plan: after the person at a computer says Not now to
  // a task's start, Automatic chooses among the other computers for it.
  it("leaves out the PC whose person said Not now to that task, and only for that task", async () => {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const resource = {
      status: "fresh" as const,
      observation,
      ageMs: 0,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    };
    const w = world(undefined, {
      devices: () => [pc],
      repo: () => notes,
      localFacts: async () => homeFacts,
      home: () => ({ system: "windows", chip: "x64" }),
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => ({
          system: "windows",
          chip: "x64",
          physicalComputerId: "d".repeat(64),
          tools: { git: "available" },
          projectAccess: "available",
          signIns: { providers: [], accounts: [], quota: null, served: [] },
        }),
      } as unknown as WorkDevices,
      resources: {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => ({
          computers: [
            { computerId: null, reading: resource },
            { computerId: pc.id, reading: resource },
          ],
        }),
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed,
    });
    try {
      const task = w.task("index", "Index the meeting notes by date");
      expect(await w.start(task, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
      const placed = w.tasks.get(task.id)?.placement;
      if (!placed) throw new Error("The start saved no placement.");
      w.tasks.placement.releasePlacement(task.id, placed.snapshot.orderId, "ended");
      w.placement.refusedThere(task.id, pc.id);

      // This computer has no git, so with the PC left out no computer fits it now: it waits.
      expect(await w.start(task, { kind: "fix" }, notes)).toBeUndefined();
      expect(w.tasks.get(task.id)?.placement?.reservation).toBe("ended");
      // Another task may still run on that PC.
      const other = w.task("dates", "Sort the meeting notes");
      expect(await w.start(other, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
    } finally {
      w.dispose();
    }
  });
});

/**
 * INF-9381: alpha 126's Windows check waited three minutes for a task to
 * start on a fresh Windows 11 PC, told each minute that the PC had no spare
 * processing capacity. Its logged readings (windows.yml run 47522811338)
 * show why: with no task active and no screen reading, each start read a
 * quarter-second window, which read no idle processor while Automatic's own
 * probes ran in it, and nearly none in a burst as the task was created, while
 * the two-second reading after each read a third or more idle.
 */
describe("Automatic's reading of a fresh Windows 11 PC", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-05T13:54:27Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const project: RepoView = { ...ledger, placementRequirements: undefined };
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** The PC's reading over `sampleMs`, `idleFraction` of its six processors idle, with its logged memory. */
  const pcReading = (sequence: number, sampleMs: number, idleFraction: number) =>
    ({
      epoch: EPOCH,
      sequence,
      status: "sampled",
      sampleMs,
      cpu: { logicalCpus: 6, idleFraction },
      memory: {
        totalBytes: 8_387_520 * KIB,
        freeBytes: 3_091_496 * KIB,
        availableBytes: 3_091_496 * KIB,
      },
    }) satisfies ResourceObservation;
  const pcFacts: PlacementFacts = {
    system: "windows",
    chip: "x64",
    physicalComputerId: "c".repeat(64),
    tools: { git: "available" },
    projectAccess: "available",
  };

  /** Placement on the PC, its sampler's reads answered by `read` and its own probes by `probe`. */
  function pc(read: () => Promise<ResourceObservation>, probe: () => Promise<PlacementFacts>) {
    const resources = new ComputerResources({
      local: { read },
      work: { onWorkDevice: () => () => {}, inReach: () => false } as unknown as WorkDevices,
      now: () => Date.now(),
    });
    const feed = new ComputerResourceFeed({
      resources,
      computers: () => [{ computerId: null, label: HERE.This }],
      onComputers: () => () => {},
      onContact: () => () => {},
      emit: () => {},
      now: () => Date.now(),
    });
    const w = world(undefined, {
      repo: () => project,
      resources: feed,
      home: () => ({ system: "windows", chip: "x64" }),
      localFacts: probe,
    });
    const task = w.task("installed", "Write the installed app's note");
    return {
      start: () => w.start(task, { kind: "fix" }, project),
      decidedOn: () => {
        const saved = w.tasks
          .get(task.id)
          ?.placement?.snapshot.candidates.find((row) => row.computerId === null)?.reading;
        return saved?.status === "fresh" ? saved.observation : undefined;
      },
      dispose: () => {
        w.dispose();
        feed.dispose();
      },
    };
  }

  it("starts a task on the PC's first reading, taken before Automatic probes it", async () => {
    let probing = 0;
    let probes = 0;
    let sequence = 0;
    const p = pc(
      // A quarter-second window reads no idle processor if a probe ran in it,
      // otherwise the 57% idle the PC read beside its probes.
      async () => {
        const before = probes;
        const busy = probing > 0;
        await later(261);
        return pcReading(++sequence, 261, busy || probes > before ? 0 : 0.57);
      },
      // Its registry read and `git ls-remote` took 296 ms.
      async () => {
        probing++;
        probes++;
        await later(296);
        probing--;
        return pcFacts;
      },
    );
    try {
      const started = p.start();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await started).toMatchObject({ computerId: null });
      expect(p.decidedOn()).toMatchObject({ sequence: 1, cpu: { idleFraction: 0.57 } });
    } finally {
      p.dispose();
    }
  });

  it("starts a task on the PC when its quarter-second reading falls in a burst", async () => {
    // The PC's logged readings as the task was created: a quarter-second
    // window with no idle processor, then the feed's next rounds.
    const logged = [pcReading(2, 261, 0), pcReading(3, 1741, 0.525), pcReading(4, 2014, 0.57)];
    let reads = 0;
    const p = pc(
      async () => {
        const reading = logged[Math.min(reads++, logged.length - 1)];
        if (!reading) throw new Error("The logged readings are missing.");
        await later(reads === 1 ? reading.sampleMs : 15);
        return reading;
      },
      async () => pcFacts,
    );
    try {
      const started = p.start();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await started).toMatchObject({ computerId: null });
      expect(p.decidedOn()).toMatchObject({ sampleMs: 1741, cpu: { idleFraction: 0.525 } });
    } finally {
      p.dispose();
    }
  });
});

/**
 * Review INF-1772 R6, the captain: "Add the planned checks back"; and R8:
 * "we should try to support all projects, except for when the project is on
 * a forge that isn't signed in on the destination machine". A started task
 * moves only to a computer that can run it, read as a start reads it, and a
 * move back home is read the same way.
 */
describe("AutomaticPlacement's word on a computer a started task cannot move to", () => {
  const record = { shape: { kind: "fix" } as WorkShape };
  /** The Mac mini's own sign-ins where projects live, as its facts answer names them. */
  const signedInTo = (...hosts: { host: string; state: "ok" | "needs_reauth" }[]) => ({
    providers: [],
    accounts: [],
    quota: null,
    forges: {
      signIns: hosts.map(({ host, state }) => ({
        host,
        name: "GitHub",
        login: "kunchenguid",
        state,
        since: 1,
      })),
      hosts: [{ host: "github.com", name: "GitHub" }],
    },
  });
  const mini = {
    system: "macos",
    chip: "arm64",
    physicalComputerId: "b".repeat(64),
    tools: { git: "available" },
    projectAccess: "available",
    signIns: signedInTo({ host: "github.com", state: "ok" }),
  } as const;
  const answering = (answer: object) =>
    world(undefined, {
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => answer,
      } as unknown as WorkDevices,
    });
  const notSignedIn = "Mac mini is not signed in to github.com, where ledger lives.";

  it("takes a computer that runs the project, and names what stops one that cannot", async () => {
    for (const [answer, refusal] of [
      [mini, undefined],
      [
        { ...mini, chip: "x64" },
        `Mac mini has ${chipWords("x64", "macos")}, and this task runs on ${chipWords("arm64", "macos")}.`,
      ],
      [
        { ...mini, tools: { git: "unavailable" } },
        "Mac mini does not have git, which this task needs.",
      ],
      [{ ...mini, signIns: signedInTo() }, notSignedIn],
      [
        { ...mini, signIns: signedInTo({ host: "github.com", state: "needs_reauth" }) },
        notSignedIn,
      ],
      [
        { ...mini, signIns: null },
        "Infinitary could not read whether Mac mini is signed in to github.com.",
      ],
    ] as const) {
      const w = answering(answer);
      try {
        expect(await w.placement.moveRefusal(record, ledger, macMini.id, "Mac mini")).toEqual(
          refusal === undefined ? undefined : { text: refusal },
        );
      } finally {
        w.dispose();
      }
    }
  });

  // Review INF-1772 round 2 R6: a public project answers a read without any
  // sign-in, so reaching it is not the destination's sign-in to its forge.
  it("refuses a computer that reaches a public project but is not signed in to its forge", async () => {
    const w = answering({ ...mini, projectAccess: "available", signIns: signedInTo() });
    try {
      expect(await w.placement.moveRefusal(record, ledger, macMini.id, "Mac mini")).toEqual({
        text: notSignedIn,
      });
    } finally {
      w.dispose();
    }
  });

  it("moves a project kept on this computer only, with no forge to sign in to", async () => {
    const w = answering({ ...mini, signIns: signedInTo() });
    try {
      const kept: RepoView = { ...ledger, origin: null, host: null, setupKind: "init" };
      expect(await w.placement.moveRefusal(record, kept, macMini.id, "Mac mini")).toBeUndefined();
      const path: RepoView = { ...ledger, origin: "/Users/kun/code/ledger", host: null };
      expect(await w.placement.moveRefusal(record, path, macMini.id, "Mac mini")).toBeUndefined();
    } finally {
      w.dispose();
    }
  });

  // Review INF-1772 round 3 R6: a move back home reads this computer's own
  // sign-ins and their health, as a move to another computer reads that one's.
  it("reads this computer's own sign-ins and their health for a move back home", async () => {
    const notHere = `${HERE.This} is not signed in to github.com, where ledger lives.`;
    for (const [listed, refusal] of [
      [signedInTo().forges.signIns, notHere],
      [signedInTo({ host: "github.com", state: "needs_reauth" }).forges.signIns, notHere],
      [signedInTo({ host: "github.com", state: "ok" }).forges.signIns, undefined],
      [undefined, `Infinitary could not read whether ${HERE.This} is signed in to github.com.`],
    ] as const) {
      const w = world(undefined, listed ? { forgeSignIns: () => [...listed] } : {});
      try {
        expect(await w.placement.moveRefusal(record, ledger, null, HERE.This)).toEqual(
          refusal === undefined ? undefined : { text: refusal },
        );
      } finally {
        w.dispose();
      }
    }
  });

  // Review INF-1772 round 4 R6: the owner lists an unreadable sign-in file,
  // and one whose health is not read yet, as a sign-in in unknown health;
  // both destinations name it unread, read through the real owner's view.
  it("reads an unreadable or unread sign-in through its owner as unread, on both computers", async () => {
    const root = join(scratchDir("infinitary-move-forges-"), "forges");
    const store = new ForgeSignInStore(root);
    let answer: "ok" | "rejected" = "ok";
    const owner = new ForgeSignIns({
      store,
      providers: [
        {
          host: "github.com",
          name: "GitHub",
          start: async () => {
            throw new Error("No sign-in starts in this test.");
          },
          wait: async () => ({ outcome: "denied" }),
          whoAmI: async () =>
            answer === "ok"
              ? { state: "ok", login: "kunchenguid" }
              : { state: "rejected", status: 401 },
        },
      ],
      projectsOn: () => 1,
      push: () => {},
    });
    const unread = (name: string) =>
      `Infinitary could not read whether ${name} is signed in to github.com.`;
    const lapsed = (name: string) => `${name} is not signed in to github.com, where ledger lives.`;
    const read = async (): Promise<[string | undefined, string | undefined]> => {
      const home = world(undefined, { forgeSignIns: () => owner.view().signIns });
      const there = answering({ ...mini, signIns: { ...signedInTo(), forges: owner.view() } });
      try {
        return [
          (await home.placement.moveRefusal(record, ledger, null, HERE.This))?.text,
          (await there.placement.moveRefusal(record, ledger, macMini.id, "Mac mini"))?.text,
        ];
      } finally {
        home.dispose();
        there.dispose();
      }
    };
    mkdirSync(join(root, "github.com"), { recursive: true });
    writeFileSync(join(root, "github.com", "sign-in.json"), "{broken");
    await owner.checkHealth();
    expect(owner.view().signIns.map((each) => each.host)).toEqual(["github.com"]);
    expect(await read()).toEqual([unread(HERE.This), unread("Mac mini")]);
    store.write("github.com", {
      token: "gho_x",
      scopes: ["repo"],
      login: "kunchenguid",
      createdAt: 1,
    });
    expect(await read()).toEqual([unread(HERE.This), unread("Mac mini")]);
    await owner.checkHealth();
    expect(await read()).toEqual([undefined, undefined]);
    answer = "rejected";
    await owner.checkHealth();
    expect(await read()).toEqual([lapsed(HERE.This), lapsed("Mac mini")]);
  });

  // INF-7295's plan, the captain's "why do we have tasks that can't be read?":
  // a computer that stops answering while it is read says so as a fact, so
  // the home move's Ready list names that computer, never the task.
  it("says the computer did not answer when its facts ask is lost or its connection is gone, never for a computer on an older version", async () => {
    const unread = "Infinitary could not read what Mac mini runs.";
    const asked = (version: { contract: string } | undefined) =>
      world(undefined, {
        work: {
          onWorkDevice: () => () => {},
          inReach: () => true,
          version: () => version,
          ask: () => Promise.reject(new Error("Mac mini is out of reach.")),
        } as unknown as WorkDevices,
      });
    for (const [version, refusal] of [
      [{ contract: PLACEMENT_FACTS_SINCE }, { text: unread, unanswered: true }],
      [undefined, { text: unread, unanswered: true }],
      [{ contract: "1.0.0" }, { text: unread }],
    ] as const) {
      const w = asked(version);
      try {
        expect(await w.placement.moveRefusal(record, ledger, macMini.id, "Mac mini")).toEqual(
          refusal,
        );
      } finally {
        w.dispose();
      }
    }
  });
});

/** INF-1870: resolve current basis execution inside admission, not from the start's old record. */
describe("Automatic starts beside their direct answered basis", () => {
  function basisWorld(afterFacts: () => void = () => {}, atAdmission: () => void = () => {}) {
    let snapshots = 0;
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const resource = {
      status: "fresh" as const,
      observation,
      ageMs: 0,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    };
    const work = {
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async (_id: string, order: string) => {
        expect(order).toBe(PLACEMENT_FACTS_ORDER);
        return {
          ...facts,
          physicalComputerId: "b".repeat(64),
          signIns: { providers: [], accounts: [], quota: null, served: [] },
        };
      },
    } as unknown as WorkDevices;
    return world(undefined, {
      devices: () => [macMini],
      work,
      // Reuse the captured Mac reading, for two independent computers; room
      // differences below are real pending reservations, not invented samples.
      resources: {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => {
          if (++snapshots === 2) atAdmission();
          return {
            computers: [
              { computerId: null, reading: resource },
              { computerId: macMini.id, reading: resource },
            ],
          };
        },
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed,
      localFacts: async () => {
        await Promise.resolve();
        afterFacts();
        return facts;
      },
    });
  }
  const answered = (w: ReturnType<typeof basisWorld>, id: string, deviceId?: string) =>
    seedTask(w.tasks, {
      id,
      title: `Plan ${id}`,
      status: "idle",
      outcome: "The plan is ready.",
      repoId: "another-project",
      ...(deviceId ? { deviceId } : {}),
    });
  const continuation = (w: ReturnType<typeof basisWorld>, id: string, basis: string) => {
    const task = w.task(id, `Build ${id}`);
    w.tasks.updateFields(task.id, { basis }, "firstmate");
    return w.tasks.get(task.id)!;
  };
  const move = (w: ReturnType<typeof basisWorld>, id: string, deviceId: string | null) =>
    w.tasks.placement.commitComputerMove(id, {
      deviceId,
      repoDir: "/ledger",
      worktreeDir: "/ledger/work",
      branch: "plan",
      actor: "firstmate",
      text: "The task moved.",
      move: {
        from: deviceId === null ? macMini.id : "this-mac",
        to: deviceId ?? "this-mac",
        by: "firstmate",
        at: Date.now(),
        phase: "retiring",
      },
    });

  it.each([null, macMini.id])(
    "prefers a recorded %s basis even when a pending start leaves less room there",
    async (computerId) => {
      const w = basisWorld();
      try {
        const basis = answered(w, "basis", computerId ?? undefined);
        const first = continuation(w, "first", basis.key);
        expect(await w.start(first)).toMatchObject({ computerId });
        const next = continuation(w, "next", basis.key);
        expect(await w.start(next)).toMatchObject({ computerId });
        const snapshot = w.tasks.get(next.id)?.placement?.snapshot;
        expect(snapshot?.basis).toEqual({ taskId: basis.id, taskKey: basis.key, computerId });
        expect(w.tasks.get(next.id)?.shape?.runs_on_ask).toBeUndefined();
        expect(placementCandidateLines(snapshot!)).toContainEqual(
          expect.stringContaining("the basis computer was preferred"),
        );
      } finally {
        w.dispose();
      }
    },
  );

  it("does not treat an unstarted answer as home execution", async () => {
    const w = basisWorld();
    try {
      const cold = w.task("cold", "An unstarted answer");
      w.tasks.turns.recordReport(cold.id, { text: "The answer is ready without execution." });
      // Occupy home first, so ordinary ranking chooses the remote.
      await w.start(w.task("occupy", "Preparing here"));
      const task = continuation(w, "next", cold.key);
      expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(task.id)?.placement?.snapshot.basis).toBeUndefined();
      expect(w.tasks.get(cold.id)?.startedAt).toBeNull();
    } finally {
      w.dispose();
    }
  });

  it("restarts a changed-spec comparison, then uses its current basis and keeps the commitment", async () => {
    let change = () => {};
    const w = basisWorld(() => change());
    try {
      const home = answered(w, "home");
      const there = answered(w, "there", macMini.id);
      const task = continuation(w, "next", home.key);
      change = () => {
        w.tasks.updateFields(task.id, { basis: there.key }, "firstmate");
        change = () => {};
      };
      // The existing stale-spec guard restarts when the grounding itself
      // changes during facts; the new comparison must read the new basis.
      expect(await w.start(task)).toBeUndefined();
      expect(w.tasks.get(task.id)?.placement).toBeNull();
      expect(await w.start(w.tasks.get(task.id)!)).toMatchObject({ computerId: macMini.id });
      const committed = w.tasks.get(task.id)?.placement;
      expect(committed?.snapshot.basis?.taskId).toBe(there.id);
      // The existing owner refuses changing grounding after a commitment.
      expect(() => w.tasks.updateFields(task.id, { basis: home.key }, "firstmate")).toThrow(
        "has not started",
      );
      expect(await w.start(w.tasks.get(task.id)!)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(task.id)?.placement).toEqual(committed);
    } finally {
      w.dispose();
    }
  });

  it("uses a committed move made during comparison, not its historical start or a planned move", async () => {
    let change = () => {};
    const w = basisWorld(() => change());
    try {
      const basis = answered(w, "basis");
      const task = continuation(w, "next", basis.key);
      change = () => {
        move(w, basis.id, macMini.id);
        change = () => {};
      };
      expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      const committed = w.tasks.get(task.id)?.placement;
      move(w, basis.id, null);
      expect(await w.start(w.tasks.get(task.id)!)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(task.id)?.placement).toEqual(committed);
    } finally {
      w.dispose();
    }
  });

  it("keeps concurrent starts within atomic reservations and preserves uncertain preparation", async () => {
    const w = basisWorld();
    try {
      const basis = answered(w, "basis", macMini.id);
      const tasks = ["one", "two", "three"].map((id) => continuation(w, id, basis.key));
      const starts = await Promise.all(tasks.map((task) => w.start(task)));
      expect(
        starts.map((start) => (start && "computerId" in start ? start.computerId : "waiting")),
      ).toEqual([macMini.id, macMini.id, null]);
      const first = tasks[0]!;
      const held = w.tasks.get(first.id)?.placement;
      move(w, basis.id, null);
      expect(await w.start(first)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(first.id)?.placement).toEqual(held);
    } finally {
      w.dispose();
    }
  });

  it.each(["absent", "unresolved", "unanswered"] as const)(
    "adds no locality or wait for an %s basis",
    async (kind) => {
      const w = basisWorld();
      try {
        await w.start(w.task("occupy", "Preparing here"));
        const unready = seedTask(w.tasks, {
          id: "unready",
          title: "An unanswered basis",
          status: "idle",
        });
        const task = w.tasks.create({
          id: "next",
          title: "Continue",
          prompt: "Continue",
          repoId: ledger.id,
          shape: {
            kind: "fix",
            ...(kind === "absent"
              ? {}
              : { basis: kind === "unresolved" ? "not-created" : unready.key }),
          },
        });
        expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
        expect(w.tasks.get(task.id)?.placement?.snapshot.basis).toBeUndefined();
      } finally {
        w.dispose();
      }
    },
  );

  it("ignores a planned destination until the basis move commits", async () => {
    const w = basisWorld();
    try {
      const basis = answered(w, "basis", macMini.id);
      w.tasks.placement.setComputerMove(basis.id, {
        from: macMini.id,
        to: "this-mac",
        by: "firstmate",
        at: Date.now(),
        phase: "waiting",
      });
      const next = continuation(w, "next", basis.key);
      expect(await w.start(next)).toMatchObject({ computerId: macMini.id });
    } finally {
      w.dispose();
    }
  });

  it("retains the committed destination and provenance through restart during uncertain preparation", async () => {
    const w = basisWorld();
    try {
      const basis = answered(w, "basis", macMini.id);
      const next = continuation(w, "next", basis.key);
      await w.start(next);
      w.tasks.placement.beginPlacementPreparation(next.id);
      const before = w.tasks.get(next.id)?.placement;
      move(w, basis.id, null);
      const recovered = new TaskService({ db: w.db, strict: true });
      expect(recovered.get(next.id)?.placement).toEqual(before);
      expect(recovered.get(next.id)?.deviceId).toBe(macMini.id);
      expect(await w.start(w.tasks.get(next.id)!)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(next.id)?.placement).toEqual(before);
    } finally {
      w.dispose();
    }
  });

  it("re-reads the declared relation inside commitment immediately after the final resource read", async () => {
    let change = () => {};
    const w = basisWorld(
      () => {},
      () => change(),
    );
    try {
      const home = answered(w, "home");
      const there = answered(w, "there", macMini.id);
      const next = continuation(w, "next", home.key);
      change = () => w.tasks.updateFields(next.id, { basis: there.key }, "firstmate");
      expect(await w.start(next)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(next.id)?.placement?.snapshot.basis?.taskId).toBe(there.id);
    } finally {
      w.dispose();
    }
  });
});

/**
 * INF-1729, direction A: QUIL-110, filed by the app when QUIL-108 merged,
 * started on the MacBook because Automatic chose This computer, against the
 * captain's direction that work goes to the Mac mini. With the computer
 * question on, the decision model picks among the computers that can run
 * the task; with it off, or unsure, the ordinary rules choose.
 */
describe("Automatic asks the decision model which computer starts a new task", () => {
  function pickWorld(
    chooser: ConstructorParameters<typeof AutomaticPlacement>[0]["chooser"],
    more: Partial<ConstructorParameters<typeof AutomaticPlacement>[0]> = {},
  ) {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const resource = {
      status: "fresh" as const,
      observation,
      ageMs: 0,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    };
    const work = {
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async () => ({
        ...facts,
        physicalComputerId: "b".repeat(64),
        signIns: { providers: [], accounts: [], quota: null, served: [] },
      }),
    } as unknown as WorkDevices;
    return world(undefined, {
      devices: () => [macMini],
      work,
      homeName: () => "Kun's MacBook Pro",
      ...(chooser ? { chooser } : {}),
      resources: {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => ({
          computers: [
            { computerId: null, reading: resource },
            { computerId: macMini.id, reading: resource },
          ],
        }),
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed,
      ...more,
    });
  }

  it("starts on the picked computer, handing it both computers, and says why", async () => {
    const asked: unknown[] = [];
    const w = pickWorld({
      allowed: () => true,
      pick: async (_record, _repo, _shape, computers) => {
        asked.push(computers);
        return { computerId: macMini.id, mode: "start", source: "jev/jev-1.13.0" };
      },
    });
    try {
      const task = w.task("follow", "Continue: ship the ledger export");
      expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      expect(asked).toEqual([
        [
          expect.objectContaining({
            computerId: null,
            name: "Kun's MacBook Pro",
            here: true,
            status: "room",
          }),
          expect.objectContaining({
            computerId: macMini.id,
            name: "Mac mini",
            here: false,
            status: "room",
          }),
        ],
      ]);
      expect(w.tasks.get(task.id)?.placement?.snapshot.picked).toEqual({
        source: "jev/jev-1.13.0",
      });
      expect(w.tasks.timeline(task.id).map((event) => event.text)).toContain(
        "Automatic chose Mac mini: the decision model picked it, reading your standing directions (answered by jev/jev-1.13.0).",
      );
    } finally {
      w.dispose();
    }
  });

  it("keeps the ordinary rules when the model is unsure, and asks once", async () => {
    let asks = 0;
    const w = pickWorld({
      allowed: () => true,
      pick: async () => {
        asks += 1;
        return undefined;
      },
    });
    try {
      const task = w.task("unsure", "Fix the ledger totals");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
      expect(w.tasks.get(task.id)?.placement?.snapshot.picked).toBeUndefined();
    } finally {
      w.dispose();
    }
  });

  it("asks nothing while the switch is off", async () => {
    let asks = 0;
    const w = pickWorld({
      allowed: () => false,
      pick: async () => {
        asks += 1;
        return { computerId: macMini.id, mode: "start" };
      },
    });
    try {
      expect(await w.start(w.task("off", "Fix the ledger header"))).toMatchObject({
        computerId: null,
      });
      expect(asks).toBe(0);
    } finally {
      w.dispose();
    }
  });

  // INF-10678: the answer depends on the task's priority and the directions
  // that apply, so a change to either asks again; an unchanged pass does not.
  it("asks again when the task's priority or the applying directions change, and not on an unchanged pass", async () => {
    let asks = 0;
    let directions = ["Code changes run on the Mac mini."];
    const w = pickWorld({
      allowed: () => true,
      askKey: (record) => computerAskKey(record.priority, directions),
      pick: async () => {
        asks += 1;
        return { computerId: macMini.id, mode: "wait" };
      },
    });
    try {
      for (const id of ["one", "two", "three"]) await w.start(w.task(id, `Preparing ${id}`));
      asks = 0;
      const task = w.task("waits", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ wait: { kind: "room" } });
      expect(await w.start(task)).toMatchObject({ wait: { kind: "room" } });
      expect(asks).toBe(1);
      w.tasks.updateFields(task.id, { priority: 0 }, "firstmate");
      await w.start(w.tasks.get(task.id) ?? task);
      expect(asks).toBe(2);
      directions = [...directions, "Keep the Mac mini for urgent work."];
      await w.start(w.tasks.get(task.id) ?? task);
      expect(asks).toBe(3);
      await w.start(w.tasks.get(task.id) ?? task);
      expect(asks).toBe(3);
    } finally {
      w.dispose();
    }
  });

  // The captain's answer on INF-10859's review: keep the model's answers and
  // re-check room on every pass, so a waiting task follows a computer that
  // frees up without asking the model again.
  it("reads a kept answer again against each computer's room on every pass, without asking again", async () => {
    let asks = 0;
    let freed = false;
    const reread: ComputerChoiceComputer[][] = [];
    const w = pickWorld({
      allowed: () => true,
      pick: async () => {
        asks += 1;
        return {
          computerId: macMini.id,
          mode: "wait",
          reread: (computers) => {
            reread.push([...computers]);
            return freed
              ? { computerId: null, mode: "start" }
              : { computerId: macMini.id, mode: "wait" };
          },
        };
      },
    });
    try {
      for (const id of ["one", "two", "three"]) await w.start(w.task(id, `Preparing ${id}`));
      asks = 0;
      reread.length = 0;
      const task = w.task("waits", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ wait: { kind: "room" } });
      freed = true;
      expect(await w.start(task)).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
      expect(reread).toHaveLength(2);
      expect(reread[1]?.map((computer) => [computer.computerId, computer.status])).toEqual([
        [null, "room"],
        [macMini.id, "busy"],
      ]);
    } finally {
      w.dispose();
    }
  });

  // The captain's words: "otherwise still deterministic selection".
  it("drops a kept answer once the switch is off, and today's rules choose", async () => {
    let allowed = true;
    let asks = 0;
    const w = pickWorld({
      allowed: () => allowed,
      pick: async () => {
        asks += 1;
        return { computerId: macMini.id, mode: "wait" };
      },
    });
    try {
      for (const id of ["one", "two", "three"]) await w.start(w.task(id, `Preparing ${id}`));
      const task = w.task("waits", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ wait: { kind: "room" } });
      allowed = false;
      expect(await w.start(task)).toMatchObject({ computerId: null });
      expect(asks).toBe(4);
    } finally {
      w.dispose();
    }
  });

  // INF-10678's rule, checked over every case up to its bound: with the use
  // off, a new task is placed exactly where it is placed when the decision
  // model was never asked, whatever it answered before. Every kept answer
  // (start or wait on either computer, or unsure) with zero to three tasks
  // already started on the Mac mini.
  it("with the use off, places a task as if the model had never been asked, for every kept answer", async () => {
    const answers = [
      undefined,
      { computerId: null, mode: "start" as const },
      { computerId: null, mode: "wait" as const },
      { computerId: macMini.id, mode: "start" as const },
      { computerId: macMini.id, mode: "wait" as const },
    ];
    const place = async (filled: number, answer: (typeof answers)[number] | "never") => {
      let phase: "fill" | "ask" | "off" = "fill";
      const w = pickWorld({
        allowed: () => phase !== "off",
        pick: async () =>
          phase === "fill"
            ? { computerId: macMini.id, mode: "start" }
            : answer === "never"
              ? undefined
              : answer,
      });
      try {
        for (let at = 0; at < filled; at += 1)
          await w.start(w.task(`fill${at}`, `Preparing ${at}`));
        const task = w.task("new", "Fix the ledger footer");
        if (answer !== "never") {
          phase = "ask";
          await w.start(task);
          // A start already placed it: nothing is left for the switch to change.
          if (w.tasks.get(task.id)?.placement) return "placed-while-on";
        }
        phase = "off";
        const result = await w.start(w.tasks.get(task.id) ?? task);
        return result && "computerId" in result
          ? `start ${result.computerId}`
          : JSON.stringify(result);
      } finally {
        w.dispose();
      }
    };
    let cases = 0;
    for (let filled = 0; filled <= 3; filled += 1) {
      const never = await place(filled, "never");
      for (const answer of answers) {
        const off = await place(filled, answer);
        if (off === "placed-while-on") continue;
        cases += 1;
        expect(off, JSON.stringify({ filled, answer })).toBe(never);
      }
    }
    expect(cases).toBeGreaterThan(0);
  });

  it("tells each computer whether it serves the best model", async () => {
    const asked: ComputerChoiceComputer[][] = [];
    const w = pickWorld({
      allowed: () => true,
      pick: async (_record, _repo, _shape, computers) => {
        asked.push(computers);
        return undefined;
      },
    });
    try {
      await w.start(w.task("new", "Fix the ledger totals"));
      // Both serve the same model here, so each serves the best one.
      expect(asked[0]?.map((computer) => computer.bestModel)).toEqual([true, true]);
    } finally {
      w.dispose();
    }
  });

  it("waits for room on the picked computer with words naming the pick", async () => {
    let mode: "start" | "wait" = "start";
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({ computerId: macMini.id, mode }),
    });
    try {
      for (const id of ["one", "two", "three"])
        expect(await w.start(w.task(id, `Preparing ${id}`))).toMatchObject({
          computerId: macMini.id,
        });
      mode = "wait";
      expect(await w.start(w.task("waits", "Fix the ledger footer"))).toMatchObject({
        wait: {
          kind: "room",
          words:
            "Waiting for room on Mac mini: the decision model picked it, reading your standing directions. Existing work stays where it started.",
        },
      });
    } finally {
      w.dispose();
    }
  });

  it("with no answer, keeps a follow-up beside the computer the task it was filed from ran on", async () => {
    const w = pickWorld(undefined);
    try {
      const origin = seedTask(w.tasks, {
        id: "origin",
        title: "Ship the ledger export",
        status: "completed",
        outcome: "Merged.",
        repoId: ledger.id,
        deviceId: macMini.id,
      });
      const follow = w.task("follow", "Continue: ship the ledger export");
      w.tasks.graph.link(follow.id, origin.id, "discovered-from", "host");
      expect(await w.start(follow)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(follow.id)?.placement?.snapshot.basis?.taskId).toBe(origin.id);
    } finally {
      w.dispose();
    }
  });

  // INF-1389: the captain named Fable for a task, and it started on a Mac mini
  // with no Fable sign-in, on another model. A named model now starts only
  // where it is served, whatever the decision model picks, or the task waits
  // and says so, naming the model, for the first mate to ask the captain.
  describe("with a model the captain named", () => {
    const fable = "claude-fable-5-2";
    const named: WorkShape = { kind: "fix", override_model_id: fable };
    const serves: RoutePreview = {
      ...opus,
      result: { ...opus.result, choice: { provider: "anthropic-claude", id: fable }, rule: "R0" },
      named: { model: fable, served: true, exact: false },
    };
    const substitutes: RoutePreview = {
      ...opus,
      preferenceRank: 1,
      named: { model: fable, served: false, exact: false },
    };
    /** Routing where `here` answers for this computer and `there` for the Mac mini's own sign-ins. */
    const routing = (here: RoutePreview, there: RoutePreview) =>
      ({
        prepare: preparePolicyOnlyRoute,
        inOrder: orderPolicyOnlyRoute,
        dynamicEnabled: () => true,
        preview: (_prompt: string, _shape: WorkShape, prepared: { pool?: unknown }) =>
          prepared.pool ? there : here,
        commit: (_taskId: string, preview: RoutePreview) => preview.result,
      }) as unknown as Router;

    it("starts where it is served, never on the Mac mini the decision model would pick", async () => {
      let asks = 0;
      const w = pickWorld(
        {
          allowed: () => true,
          pick: async () => {
            asks += 1;
            return { computerId: macMini.id, mode: "start" };
          },
        },
        { router: routing(serves, substitutes) },
      );
      try {
        const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
        expect(await w.start(task, named)).toMatchObject({
          computerId: null,
          routed: serves.result,
        });
        // Only one computer serves it, so there is nothing to choose between.
        expect(asks).toBe(0);
      } finally {
        w.dispose();
      }
    });

    it("waits, naming the model, when no computer serves it", async () => {
      const w = pickWorld(undefined, { router: routing(substitutes, substitutes) });
      try {
        const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
        expect(await w.start(task, named)).toEqual({
          wait: { kind: "model", words: placementNamedModelWait(fable) },
          namedUnserved: fable,
        });
        expect(w.tasks.get(task.id)?.placement).toBeNull();
      } finally {
        w.dispose();
      }
    });

    it("waits on the computer it chose, never swapping, once that computer stops serving it", async () => {
      let here = serves;
      const router = routing(serves, substitutes);
      const w = pickWorld(undefined, {
        router: { ...router, preview: () => here } as unknown as Router,
      });
      try {
        const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
        expect(await w.start(task, named)).toMatchObject({ computerId: null });
        const committed = w.tasks.get(task.id)?.placement;
        expect(committed).not.toBeNull();
        // The sign-in that served it went away before the crewmate opened.
        here = substitutes;
        expect(await w.start(w.tasks.get(task.id) ?? task, named)).toEqual({
          wait: { kind: "model", words: placementNamedModelWait(fable) },
          namedUnserved: fable,
        });
        expect(w.tasks.get(task.id)?.placement).toEqual(committed);
      } finally {
        w.dispose();
      }
    });

    // Outside issue #227 review: a name that is the whole key on one computer and only another
    // provider's model's own id on another names the key, so neither the decision model's pick
    // nor a recheck after the key goes away ever starts the task on the colliding model.
    describe("named by a whole key another provider's model has as its own id", () => {
      const key = "anthropic-claude/claude-fable-5";
      const byKey: WorkShape = { kind: "fix", override_model_id: key };
      const exact: RoutePreview = {
        ...opus,
        preferenceRank: 0,
        result: {
          ...opus.result,
          choice: { provider: "anthropic-claude", id: "claude-fable-5" },
          rule: "R0",
        },
        named: { model: key, served: true, exact: true },
      };
      const collision: RoutePreview = {
        ...opus,
        preferenceRank: 0,
        result: {
          ...opus.result,
          choice: { provider: "fm-custom-0123456789abcdef", id: key },
          rule: "R0",
        },
        named: { model: key, served: true, exact: false },
      };

      it("starts on the computer serving the key, never on the Mac mini the decision model picks", async () => {
        const w = pickWorld(
          {
            allowed: () => true,
            pick: async () => ({ computerId: macMini.id, mode: "start" }),
          },
          { router: routing(exact, collision) },
        );
        try {
          const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
          expect(await w.start(task, byKey)).toMatchObject({ computerId: null });
          expect(w.tasks.get(task.id)?.placement?.snapshot.model).toEqual({
            provider: "anthropic-claude",
            id: "claude-fable-5",
          });
        } finally {
          w.dispose();
        }
      });

      it("starts on the computer it chose once the waiting task is renamed to the model that computer serves", async () => {
        const renamedKey = `fm-custom-0123456789abcdef/${key}`;
        const renamed: WorkShape = { kind: "fix", override_model_id: renamedKey };
        let here = exact;
        const router = routing(exact, collision);
        const w = pickWorld(undefined, {
          router: { ...router, preview: () => here } as unknown as Router,
        });
        try {
          const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
          expect(await w.start(task, byKey)).toMatchObject({ computerId: null });
          here = collision;
          expect(await w.start(w.tasks.get(task.id) ?? task, byKey)).toMatchObject({
            namedUnserved: key,
          });
          // The first mate names the model this computer now serves, as the wait asks.
          here = { ...collision, named: { model: renamedKey, served: true, exact: true } };
          expect(await w.start(w.tasks.get(task.id) ?? task, renamed)).toMatchObject({
            computerId: null,
            routed: { choice: { provider: "fm-custom-0123456789abcdef", id: key } },
          });
        } finally {
          w.dispose();
        }
      });

      it("starts on the computer it chose once renamed to a whole key that is the committed model's own id", async () => {
        const customKey = `fm-custom-0123456789abcdef/${key}`;
        const byCustomKey: WorkShape = { kind: "fix", override_model_id: customKey };
        let here: RoutePreview = {
          ...collision,
          named: { model: customKey, served: true, exact: true },
        };
        const router = routing(exact, collision);
        const w = pickWorld(undefined, {
          router: { ...router, preview: () => here } as unknown as Router,
        });
        try {
          const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
          expect(await w.start(task, byCustomKey)).toMatchObject({ computerId: null });
          expect(w.tasks.get(task.id)?.placement?.snapshot.model).toEqual({
            provider: "fm-custom-0123456789abcdef",
            id: key,
          });
          // Renamed to anthropic-claude/claude-fable-5, which this computer now serves as its key.
          here = exact;
          expect(await w.start(w.tasks.get(task.id) ?? task, byKey)).toMatchObject({
            computerId: null,
            routed: { choice: { provider: "anthropic-claude", id: "claude-fable-5" } },
          });
        } finally {
          w.dispose();
        }
      });

      it("waits on the computer it chose once that computer serves only the colliding model", async () => {
        let here = exact;
        const router = routing(exact, collision);
        const w = pickWorld(undefined, {
          router: { ...router, preview: () => here } as unknown as Router,
        });
        try {
          const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
          expect(await w.start(task, byKey)).toMatchObject({ computerId: null });
          const committed = w.tasks.get(task.id)?.placement;
          // The anthropic-claude sign-in went away; the custom provider still serves its model.
          here = collision;
          expect(await w.start(w.tasks.get(task.id) ?? task, byKey)).toEqual({
            wait: { kind: "model", words: placementNamedModelWait(key) },
            namedUnserved: key,
          });
          expect(w.tasks.get(task.id)?.placement).toEqual(committed);
        } finally {
          w.dispose();
        }
      });
    });

    it("says nothing of the model when the computer that serves it is refused for another reason", async () => {
      const w = pickWorld(undefined, {
        router: routing(serves, substitutes),
        // This computer serves the model but cannot clone the project.
        localFacts: async () => ({ ...facts, projectAccess: "unavailable" }),
      });
      try {
        const task = w.task("fable", "Find why the phone hides the Mac mini's crew");
        expect(await w.start(task, named)).toEqual({
          wait: { kind: "model", words: PLACEMENT_MODEL_WAIT },
        });
      } finally {
        w.dispose();
      }
    });
  });
});
