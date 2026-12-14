import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CustomApiInput } from "@shared/customApi";
import type { DeviceView } from "@shared/devices";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import type { LimitRefusal } from "@shared/signIns";
import { describe, expect, it, vi } from "vitest";
import {
  type CopyFixture,
  computerContract,
  LIST_READ,
  LISTED,
  ownStore,
  readerCheck,
} from "../../../tests/helpers/computerContract";
import { copiesThere } from "../../../tests/helpers/copiesThere";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError, type WorkDeviceVersion } from "../connection/connection";
import { CONTRACT_CHANGES, contractChange } from "../connection/contractChanges";
import { DeviceSignIns } from "../devices/deviceSignIns";
import type { HeldForges } from "../helper/forges";
import { SignInHost } from "../helper/signIns";
import { WorkingCopies } from "../helper/workingCopies";
import { appPathsFor } from "../paths";
import { fixture, input } from "../pi/customApiAccountsFixture";
import { SaidPolicies } from "../policy/computerPolicies";
import { createManagedPolicy } from "../policy/managedPolicy";
import { reportPolicy } from "../policy/reportPolicy";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { git } from "../workspace/git";
import { type TaskWorkspace, WorkspaceService } from "../workspace/workspaceService";
import { ComputerPort } from "./computers";
import type { ComputerCopiesSide } from "./copies";
import { deviceComputer } from "./deviceComputer";
import { homeComputer } from "./homeComputer";
import { homeCopies } from "./homeCopies";

// Integration budget (docs/test-cohorts.md): the working copy facts run
// real git on both sides, each making a project and a task's copy of it.
vi.setConfig({ testTimeout: 10_000 });

/** One GitHub host offered on both sides so forge sign-in and cancel run against both adapters. */
const GITHUB_FORGES = { signIns: [], hosts: [{ host: "github.com", name: "GitHub" }] };

/** A project where it lives, with one commit on `main`, and the home's clone of it. */
async function copyProject(prefix: string) {
  const root = scratchDir(prefix);
  const origin = join(root, "origin.git");
  await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const seed = join(root, "seed");
  await git(root, ["clone", "--quiet", origin, seed]);
  writeFileSync(join(seed, "README.md"), "# website\n");
  await git(seed, ["add", "-A"]);
  await git(seed, [
    ...["-c", "user.name=Crewmate", "-c", "user.email=crew@localhost"],
    ...["commit", "-q", "-m", "chore: start the website"],
  ]);
  await git(seed, ["push", "--quiet", "origin", "HEAD:main"]);
  const home = join(root, "home");
  await git(root, ["clone", "--quiet", origin, home]);
  return { origin, home };
}

/**
 * The home's own working copies over real git (`homeCopiesOf`'s rule): a
 * task's copy is its record's, and its task closes when the suite says so.
 */
function homeCopyWorld(prefix: string): { side: ComputerCopiesSide; fixture: CopyFixture } {
  const workspace = new WorkspaceService(appPathsFor(scratchDir(`${prefix}copies-`)), {
    pool: false,
  });
  const made = new Map<string, TaskWorkspace>();
  const closed = new Set<string>();
  let project: Promise<{ home: string }> | undefined;
  return {
    side: homeCopies(
      workspace,
      async (taskId) => made.get(taskId) ?? null,
      (taskId) => closed.has(taskId),
    ),
    fixture: {
      prepare: async (taskId) => {
        project ??= copyProject(`${prefix}project-`);
        const copy = await workspace.createTaskWorktree(taskId, (await project).home);
        made.set(taskId, copy);
        return copy.cwd;
      },
      close: (taskId) => closed.add(taskId),
    },
  };
}

/**
 * A computer that runs work's own working copies over real git, read
 * through the home's real side for it (`copiesThere`); its task records
 * place each task there and close it when the suite says so.
 */
function remoteCopyWorld(
  prefix: string,
  inReach: () => boolean,
): { side: ComputerCopiesSide; fixture: CopyFixture } {
  const dataDir = scratchDir(`${prefix}copies-`);
  const copies = new WorkingCopies(dataDir, { pool: false });
  const closed = new Set<string>();
  let project: Promise<{ origin: string }> | undefined;
  const placed = copiesThere({
    dataDir,
    copies,
    inReach,
    records: (taskId) => ({
      id: taskId,
      deviceId: MINI.id,
      status: closed.has(taskId) ? "dropped" : "active",
    }),
  });
  return {
    side: placed.copiesOn(MINI.id),
    fixture: {
      prepare: async (taskId) => {
        project ??= copyProject(`${prefix}project-`);
        return (await copies.prepare(taskId, { origin: (await project).origin })).dir;
      },
      close: (taskId) => closed.add(taskId),
      // The computer finds a branch left with no folder at its start (`WorkingCopies.sweep`).
      started: async () => {
        await copies.findLeftovers();
      },
    },
  };
}

/** The computer that runs work said hello on this contract, listing every change. */
const SAID_HELLO: WorkDeviceVersion = {
  contract: "16.0.0",
  takesWork: true,
  changes: [...CONTRACT_CHANGES.names],
};

/** The home's adapter over a store `ownStore` made, with what its upkeep was asked to do. */
async function homeWorld(prefix: string) {
  const { vault, accounts, loginControl } = await ownStore(prefix);
  const copies = homeCopyWorld(prefix);
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const told = { modelsChanged: 0, forgeCancels: 0 };
  const policyFolder = scratchDir("infinitary-computer-port-policy-");
  const policy = await createManagedPolicy({ standIns: { policyDir: policyFolder } });
  const reading: { latest: QuotaSnapshotView | null; refused: LimitRefusal[] } = {
    latest: null,
    refused: [],
  };
  const computer = homeComputer({
    policy,
    providers: () => [],
    forges: {
      view: () => ({ ...GITHUB_FORGES, flow: null, ended: null }),
      signIn: () => ({
        host: "github.com",
        userCode: "ABCD",
        verificationUri: "https://github.com/login/device",
        expiresAt: 1,
      }),
      signInWithBrowser: () => ({
        host: "gitlab.com",
        userCode: "EFGH",
        verificationUri: "https://gitlab.com/oauth",
        expiresAt: 1,
      }),
      signInWithKey: async () => ({ ok: true as const, host: "gitlab.com" }),
      signInWithCli: async () => ({ ok: true as const, host: "github.com" }),
      cancel: () => {
        told.forgeCancels += 1;
      },
      setCommitIdentity: () => {},
      signOut: () => {},
    },
    vault,
    homeQuota: {
      quota: { latest: () => reading.latest ?? undefined },
      refusedForLimit: () => reading.refused,
      setKeepGoingOnCredits: (accountId, on) => vault.setKeepGoingOnCredits(accountId, on),
      setAllowanceReader: async (accountId, command) =>
        vault.setAllowanceReader(accountId, command ?? undefined),
      checkReader: async (command) => readerCheck(command),
    },
    upkeep: {
      served: {
        forget: () => {},
        refresh: () => undefined,
        reads: () => true,
        read: (accountId) =>
          accountId === LIST_READ(accounts)
            ? { models: LISTED().map((id) => ({ id })), at: 0 }
            : undefined,
        speeds: () => undefined,
        speedExpiresAt: () => undefined,
      },
      settings,
      slots: { forgetProvider: () => {}, reconcile: () => {} },
      firstmate: {
        disconnectAccount: async () => {},
        boundAccount: () => null,
        isBusy: () => false,
      },
      sessions: { disconnectAccount: async () => {}, accountHasActiveTurns: () => false },
      emit: () => {
        told.modelsChanged += 1;
      },
    },
    firstRun: () => ({ reconcile: () => {} }),
    now: Date.now,
    copies: copies.side,
  });
  const close = async () => {
    policy.stop();
    await vault.swept();
    db.close();
  };
  return {
    computer,
    vault,
    settings,
    told,
    accounts,
    loginControl,
    copyFixture: copies.fixture,
    policyFolder,
    policyRead: () => policy.refresh(),
    meter: {
      reads: (snapshot: QuotaSnapshotView | null) => {
        reading.latest = snapshot;
      },
      refused: (refusal: LimitRefusal) => {
        reading.refused.push(refusal);
      },
    },
    close,
  };
}

/** A custom connection on a token command, checked against a stand-in model API, with no allowance reader. */
async function customConnection(): Promise<CustomApiInput> {
  const api = await fixture();
  return {
    ...input(api.baseUrl),
    label: "Team hub",
    key: "",
    tokenCommand: { command: "printf hub-token-0001", refreshSeconds: 300 },
  };
}

computerContract("the home's own", async () => {
  const {
    computer,
    vault,
    told,
    accounts,
    loginControl,
    copyFixture,
    policyFolder,
    policyRead,
    meter,
    close,
  } = await homeWorld("infinitary-computer-port-home-");
  return {
    world: {
      computer,
      vault,
      customConnection,
      loginControl,
      copyFixture,
      forgeCancels: () => told.forgeCancels,
      policyFolder,
      policyRead,
      meter,
      close,
    },
    accounts,
  };
});

describe("the home's own computer, signing out", () => {
  // A removed flagship un-pins, so the first mate re-derives its account (homeComputer.ts, removeHere).
  it("clears the first mate's account when that account is removed, and says the models changed", async () => {
    const home = await homeWorld("infinitary-computer-port-home-out-");
    try {
      home.settings.setFirstmateAccount(home.accounts.claude);
      await home.computer.signIns.set({ kind: "remove", accountId: home.accounts.claude });
      expect(home.settings.getFirstmateAccount()).toBeNull();
      expect(home.told.modelsChanged).toBe(1);
    } finally {
      await home.close();
    }
  });

  it("keeps the first mate's account when another account is removed", async () => {
    const home = await homeWorld("infinitary-computer-port-home-other-");
    try {
      home.settings.setFirstmateAccount(home.accounts.claude);
      await home.computer.signIns.set({ kind: "remove", accountId: home.accounts.second });
      expect(home.settings.getFirstmateAccount()).toBe(home.accounts.claude);
    } finally {
      await home.close();
    }
  });
});

const MINI: DeviceView = { id: "mini", kind: "work", name: "Mac mini", pairedAt: 1 };

async function remoteWorld(prefix: string) {
  const { vault, accounts, loginControl } = await ownStore(prefix);
  let inReach = true;
  // The link between the two, called directly: the connection is not what this suite is about.
  let signIns: DeviceSignIns | undefined;
  let forgeCancels = 0;
  let stopForge: (() => void) | undefined;
  const reading: { latest: QuotaSnapshotView | null; refused: LimitRefusal[] } = {
    latest: null,
    refused: [],
  };
  const host = new SignInHost({
    accounts: {
      vault,
      providers: () => [],
      allowance: () => reading.latest,
      refusedForLimit: () => reading.refused,
      listRead: (accountId) => accountId === LIST_READ(accounts),
      readAllowance: async () => null,
      setKeepGoingOnCredits: (accountId, on) => vault.setKeepGoingOnCredits(accountId, on),
      noteCutOff: () => {},
      recordClaudeRateLimit: () => {},
      setAllowanceReader: (accountId, command) => vault.setAllowanceReader(accountId, command),
      checkReader: async (command) => readerCheck(command),
      accountList: LISTED,
      close: () => {},
    },
    forges: {
      view: () => GITHUB_FORGES,
      start: () =>
        new Promise<void>((resolve) => {
          stopForge = resolve;
        }),
      cancel: () => {
        forgeCancels += 1;
        stopForge?.();
      },
    } as unknown as HeldForges,
    tell: async (channel, args) => {
      if (!inReach || !signIns) throw new DeviceOutOfReachError();
      const [said] = args as [never];
      if (channel === "inf:work:sign-ins") return signIns.changed(MINI.id, said);
      if (channel === "inf:work:sign-in") return signIns.step(MINI.id, said);
      return { ok: true };
    },
    log: () => {},
    homeChanges: () => CONTRACT_CHANGES.names,
  });
  signIns = new DeviceSignIns({
    devices: () => [MINI],
    work: {
      ask: async (_deviceId, channel, args) => {
        if (!inReach) throw new DeviceOutOfReachError();
        return host.answer(channel, args);
      },
      onWorkDevice: () => () => {},
      inReach: () => inReach,
      version: () => SAID_HELLO,
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  const there = signIns;
  // That computer's own policy owner, saying what it reads to the home's
  // record of it as the helper does over inf:work:policy.
  const policyFolder = scratchDir("infinitary-computer-port-policy-there-");
  const ownPolicy = await createManagedPolicy({ standIns: { policyDir: policyFolder } });
  const policies = new SaidPolicies();
  const policyReport = reportPolicy(ownPolicy, {
    say: async (policy) => policies.heard(MINI.id, policy),
    heard: () => inReach,
  });
  policyReport.reached();
  const copies = remoteCopyWorld(prefix, () => inReach);
  const computer = deviceComputer(
    {
      signIns: there,
      policies,
      reachOf: () => (inReach ? "in-reach" : "out-of-reach"),
      versions: { version: () => SAID_HELLO },
      copies: { copiesOn: () => copies.side },
      now: Date.now,
    },
    MINI.id,
  );
  return {
    world: {
      computer,
      vault,
      customConnection,
      loginControl,
      copyFixture: copies.fixture,
      forgeCancels: () => forgeCancels,
      drop: () => {
        inReach = false;
      },
      policyFolder,
      policyRead: () => ownPolicy.refresh(),
      meter: {
        reads: (snapshot: QuotaSnapshotView | null) => {
          reading.latest = snapshot;
        },
        refused: (refusal: LimitRefusal) => {
          reading.refused.push(refusal);
        },
      },
      close: async () => {
        policyReport.stop();
        ownPolicy.stop();
        there.dispose();
        await host.close();
      },
    },
    there,
    accounts,
  };
}

computerContract("a computer that runs work's", async () => {
  const { world, accounts } = await remoteWorld("infinitary-computer-port-there-");
  return { world, accounts };
});

describe("ComputerPort.forSignIn", () => {
  it("resolves a running sign-in flow to its own computer and never falls back to the home", async () => {
    const home = await homeWorld("infinitary-computer-port-forsignin-home-");
    const remote = await remoteWorld("infinitary-computer-port-forsignin-there-");
    try {
      const port = new ComputerPort(
        home.computer,
        (deviceId) => {
          expect(deviceId).toBe(MINI.id);
          return remote.world.computer;
        },
        (signInId) => remote.there.deviceIdFor(signInId),
      );

      expect(port.forSignIn(undefined)?.id).toBeNull();
      expect(port.forSignIn("unknown-flow")).toBeNull();

      const unusedBridge = {
        stoppable: <T>(
          run: (b: {
            prompt: () => Promise<string>;
            notify: () => void;
            openExternal: () => Promise<void>;
            signal: AbortSignal;
          }) => Promise<T>,
        ) =>
          run({
            prompt: async () => "",
            notify: () => {},
            openExternal: async () => {},
            signal: new AbortController().signal,
          }),
      };
      const unusedFlowBridge = {
        answer: () => ({ ok: true as const }),
        cancel: () => ({ ok: true as const }),
      };

      const heldAnswer = remote.world.loginControl.holdNextPrompt();
      const started = await port
        .at(MINI.id)
        .signIns.add(CLAUDE_PROVIDER_ID, "oauth", {}, unusedBridge);
      expect("signInId" in started).toBe(true);
      const signInId = "signInId" in started ? started.signInId : "";
      await heldAnswer.prompted;

      const resolved = port.forSignIn(signInId);
      expect(resolved).not.toBeNull();
      expect(resolved?.id).toBe(MINI.id);
      expect(resolved?.place?.who).toBe("Mac mini");
      expect(resolved?.reach()).toBe("in-reach");
      expect(resolved?.supports(contractChange("computer-sign-in-channels"))).toBe(true);

      await vi.waitFor(async () => {
        expect(
          await resolved?.signIns.answer(
            heldAnswer.promptId,
            "via-port",
            unusedFlowBridge,
            signInId,
          ),
        ).toEqual({ ok: true });
      });
      expect(await heldAnswer.answered).toBe("via-port");

      const heldCancel = remote.world.loginControl.holdNextPrompt();
      const startedCancel = await port
        .at(MINI.id)
        .signIns.add(CLAUDE_PROVIDER_ID, "oauth", {}, unusedBridge);
      const cancelId = "signInId" in startedCancel ? startedCancel.signInId : "";
      await heldCancel.prompted;

      const cancelTarget = port.forSignIn(cancelId);
      expect(cancelTarget?.id).toBe(MINI.id);
      expect(await cancelTarget?.signIns.cancel(unusedFlowBridge, cancelId)).toEqual({ ok: true });
      expect(await heldCancel.cancelled).toBe(true);
    } finally {
      await remote.world.close();
      await home.close();
    }
  });
});
