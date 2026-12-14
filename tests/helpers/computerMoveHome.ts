/**
 * The real-Git home and stand-in work computers for started-task moves
 * (docs/helper.md, “Moving a started task”). Each suite keeps its own teardown
 * queue so a stopped supervisor drains its move and workspace before cleanup.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { CrewSupervisor } from "../../src/core/orchestrator/crewSupervisor";
import type { CrewSupervisorOptions } from "../../src/core/orchestrator/crewSupervisorOptions";
import { crewmateEvidenceDir } from "../../src/core/paths";
import { PI_CONTROL_PROFILE } from "../../src/core/pi/controlProfile";
import type { CrewMachines } from "../../src/core/placed/crewMachines";
import type { SessionSpec } from "../../src/core/session/session";
import type { TaskService } from "../../src/core/tasks/taskService";
import { git } from "../../src/core/workspace/git";
import { packWork, unpackWork } from "../../src/core/workspace/workMove";
import type {
  DependencyInstall,
  WorkspaceService as RealWorkspaceService,
} from "../../src/core/workspace/workspaceService";
import { type FakeCrewmate, fakeCrewmate, intentOf, reboot, setup } from "./crewHarness";
import { deferred } from "./deferred";
import { scratchDir } from "./scratchDirs";

export const REAL_GIT_WAIT = { timeout: 8_000, interval: 25 };
export const MINI = "mini-device";
export const author = ["-c", "user.name=T", "-c", "user.email=t@l"];
export const AIR = "air-device";

const NAMES: Record<string, string> = { [MINI]: "Kun's Mac mini", [AIR]: "Kun's MacBook Air" };

export function computerMoveHome() {
  const movingFixtures: {
    supervisor: CrewSupervisor;
    workspace: RealWorkspaceService;
    tasks: TaskService;
  }[] = [];
  afterEach(async () => {
    for (const { supervisor, workspace, tasks } of movingFixtures.splice(0)) {
      await supervisor.disposeAll();
      // Quit is bounded. Drain actual move work before its pool, but do not
      // ask this stopped launch to reopen a durably deferred conversation.
      await movesFinished(tasks, supervisor);
      await workspace.poolSettled();
      await workspace.deletionsSettled();
    }
  });
  function movesFinished(tasks: TaskService, supervisor: CrewSupervisor): Promise<void> {
    return vi.waitFor(() => {
      const unfinished = tasks.list().filter((task) => {
        const move = task.shape?.computer_move;
        if (!move || move.phase === "waiting") return false;
        // A committed move cannot retire its source until it reopens. Once
        // this launch's operation ends, that record belongs to the next one.
        // An install still in flight remains busy, even after bounded quit.
        if (
          move.phase === "retiring" &&
          (move.restartFrom !== undefined || move.preparing) &&
          !supervisor.sessions.conversationBusy(task.id)
        )
          return false;
        return true;
      });
      expect(unfinished.map((task) => task.id)).toEqual([]);
    }, REAL_GIT_WAIT);
  }
  beforeEach(() => {
    vi.useRealTimers();
  });

  /**
   * A project with an origin, a task started here, and two computers that
   * take moves: the Mac mini and the MacBook Air. `moveIn` says how a
   * computer takes the work: it fails before copying, fails after it
   * copied (its answer lost on the way), or waits until `arrive` lets it,
   * `copied` once its copy is whole.
   */
  async function startedHere(
    options: {
      moveIn?: "fail" | "fail-after-copy" | "wait";
      bootFails?: boolean;
      /** Runs while a conversation opens there, before that computer answers. */
      opening?: () => void;
      install?: () => Promise<DependencyInstall>;
      retire?: () => Promise<void>;
      browser?: { current: TaskBrowserFact | undefined; withCaptain?: boolean };
      crewmates?: FakeCrewmate[];
      /** Whether a command the task started still runs, as the home's job list and lines read it. */
      jobs?: { running: boolean };
      /** The home telling a computer's line its moving list changed. */
      moveChangedLine?: CrewSupervisorOptions["moveChangedLine"];
    } = {},
  ) {
    const crewmate = fakeCrewmate();
    const boots = [MINI, AIR, MINI].map((machine, n) =>
      fakeCrewmate({
        sessionId: `s-${machine}-${n}`,
        resume: { backend: "pi", sessionFile: `/${machine}/s-${n}.jsonl` },
      }),
    );
    const boot = boots[0] as FakeCrewmate;
    const root = scratchDir("infinitary-move-there-");
    const thereOf = (machine: string) => join(root, machine);
    const there = thereOf(MINI);
    const opened: SessionSpec[] = [];
    let bootFails = options.bootFails === true;
    const factory = {
      backend: "pi" as const,
      controlProfile: PI_CONTROL_PROFILE,
      open: async (spec: SessionSpec) => {
        if (bootFails) {
          bootFails = false;
          throw new Error("Kun's Mac mini did not answer in time");
        }
        opened.push(spec);
        const boot = boots[opened.length - 1] as FakeCrewmate;
        options.opening?.();
        return boot;
      },
    };
    const arrive = deferred<void>();
    const copied = deferred<void>();
    const moveIn = vi.fn(
      async (
        machine: string,
        _taskId: string,
        _attempt: string,
        input: { repoId: string | null; head: string; branch: string; pack: string },
      ) => {
        if (options.moveIn === "fail") throw new Error("the Mac mini's disk is full");
        // The computer's own side: a copy of the project at the moved
        // commit, with the pack unpacked into it and its task folders.
        const work = join(thereOf(machine), "work");
        await git(root, ["clone", "--quiet", h.repo.path, work]);
        await git(work, ["checkout", "--quiet", "-B", input.branch, input.head]);
        await unpackWork(work, input.pack, { evidence: join(thereOf(machine), "evidence") });
        copied.resolve();
        // A computer that holds the work but has not answered yet.
        if (options.moveIn === "wait") await arrive.promise;
        if (options.moveIn === "fail-after-copy")
          throw new Error("the answer from Kun's Mac mini was lost on the way");
        return { cwd: work, branch: input.branch };
      },
    );
    // A computer's own side of packing: its copy and folders, as it holds them.
    const moveOut = vi.fn(
      async (machine: string, _taskId: string, _attempt: string, pack: string) => {
        const { manifest } = await packWork(
          join(thereOf(machine), "work"),
          h.branch,
          { evidence: join(thereOf(machine), "evidence") },
          pack,
        );
        // Its branch comes home first, as the real one's bundle brings it.
        await git(h.repo.path, [
          "fetch",
          "--quiet",
          join(thereOf(machine), "work"),
          `${h.branch}:refs/heads/${h.branch}`,
        ]);
        return { head: manifest.head, branch: manifest.branch, repoDir: h.repo.path };
      },
    );
    // That computer's side of letting a copy go: its working copy and the
    // task's folders there are removed for good (the real owners' removal is
    // placedWorkingCopies.test.ts's move journey).
    const retireMoved = vi.fn(async (machine: string) => {
      await options.retire?.();
      await rm(thereOf(machine), { recursive: true, force: true });
    });
    const install = vi.fn(
      options.install ?? (async (): Promise<DependencyInstall> => ({ outcome: "skipped" })),
    );
    const reach: Record<string, boolean> = { mini: true, air: true };
    /** When the Mac mini came back and began catching up, while it has not yet. */
    const catchingUp: { mini?: number } = {};
    const machines = {
      computers: () => [MINI, AIR],
      ready: (id: string) => (id === AIR ? reach.air : reach.mini),
      catchingUpSince: (id: string) => (id === MINI ? catchingUp.mini : undefined),
      takesMoves: () => true,
      nameOf: (id: string) => NAMES[id],
      placeOf: (id: string) => ({ label: NAMES[id], where: `on ${NAMES[id]}` }),
      signInWait: () => undefined,
      folders: (id: string) => ({
        work: join(thereOf(id), "work"),
        sessions: join(thereOf(id), "sessions"),
      }),
      factories: () => ({ pi: factory, claude: { ...factory, backend: "claude" as const } }),
      served: async () => ({ accounts: { has: () => true }, modelAccounts: { has: () => true } }),
      servingAccount: () => undefined,
      accountOf: () => undefined,
      signInsOf: async () => null,
      cutOffOf: () => undefined,
      knows: () => false,
      install,
      moveIn,
      moveOut,
      retireMoved,
      // What this Mac holds of the task's branch (the real read is
      // placedWorkingCopies.test.ts's): the commit its repository names.
      homeCopy: async (taskId: string) => {
        const branch = h.tasks.get(taskId)?.branch ?? "";
        const head = await git(h.repo.path, [
          "rev-parse",
          "--verify",
          "--quiet",
          `refs/heads/${branch}`,
        ]).catch(() => "");
        const known = h.tasks.get(taskId)?.shape?.home_copy;
        return head
          ? {
              head,
              ...(known?.sha === head ? { at: known.at } : {}),
              branch,
              repoDir: h.repo.path,
            }
          : undefined;
      },
    } as unknown as CrewMachines;
    const browser = options.browser;
    const h0 = setup(crewmate, {
      realWorkspace: true,
      machines,
      ...(options.crewmates ? { crewmates: options.crewmates } : {}),
      ...(options.jobs ? { hasRunningJobs: () => options.jobs?.running === true } : {}),
      ...(options.moveChangedLine ? { moveChangedLine: options.moveChangedLine } : {}),
      ...(browser
        ? {
            browsers: {
              forTask: () => undefined,
              fact: () => browser.current,
              withCaptain: () => browser.withCaptain === true,
              requestHelp: async () => ({ ok: false, text: "no browser" }),
              takeControl: async () => ({ ok: false, text: "no browser" }),
            } as unknown as CrewSupervisorOptions["browsers"],
          }
        : {}),
    });
    movingFixtures.push({
      supervisor: h0.supervisor,
      workspace: h0.realWorkspace as RealWorkspaceService,
      tasks: h0.tasks,
    });
    const { repo } = await h0.repos.setup({ kind: "init", name: "meter" });
    writeFileSync(join(repo.path, "meter.ts"), "export const unit = 'kWh';\n");
    await git(repo.path, ["add", "meter.ts"]);
    await git(repo.path, [...author, "commit", "--quiet", "-m", "chore: start"]);
    const remote = join(scratchDir("infinitary-move-origin-"), "origin.git");
    await git(dirname(remote), ["init", "--bare", "--initial-branch=main", remote]);
    h0.repos.configure(repo.id, { origin: remote, delivery: "direct-pr" });
    const h = {
      ...h0,
      crewmate,
      boot,
      boots,
      opened,
      moveIn,
      moveOut,
      retireMoved,
      install,
      arrive,
      copied,
      machines,
      repo,
      there,
      thereOf,
      reach,
      catchingUp,
      taskId: "",
      /** The branch its start named, which every move keeps. */
      branch: "",
    };
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Fix the meter's unit."),
      repoId: repo.id,
    });
    h.taskId = taskId;
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    const cwd = h.tasks.get(taskId)?.worktreeDir ?? "";
    h.branch = h.tasks.get(taskId)?.branch ?? "";
    writeFileSync(join(cwd, "meter.ts"), "export const unit = 'Wh';\n");
    await git(cwd, [...author, "commit", "--quiet", "-am", "fix: meter unit"]);
    writeFileSync(join(cwd, "staged.ts"), "export const staged = true;\n");
    await git(cwd, ["add", "staged.ts"]);
    writeFileSync(join(cwd, "meter.ts"), "export const unit = 'mWh';\n");
    writeFileSync(join(cwd, "notes.md"), "untracked notes\n");
    mkdirSync(crewmateEvidenceDir(h.paths, taskId), { recursive: true });
    writeFileSync(join(crewmateEvidenceDir(h.paths, taskId), "before.txt"), "evidence\n");
    return { ...h, taskId, cwd };
  }

  /** The next launch: a new supervisor over the same record, inbox and computers. */
  function relaunched(
    h: Awaited<ReturnType<typeof startedHere>>,
    extra: Partial<CrewSupervisorOptions> = {},
  ) {
    const reopened = fakeCrewmate();
    const fresh = reboot(
      h,
      vi.fn(async () => reopened),
      {
        workspace: h.realWorkspace as RealWorkspaceService,
        machines: h.machines,
        ...extra,
      },
    );
    fresh.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    return { fresh, reopened };
  }

  return { startedHere, relaunched, movesFinished };
}
