/**
 * Real git for the crew supervisor's tests: a project folder with one
 * empty commit on main, and the captain's kept merge approval (FI3-304) as
 * its tests meet it - a direct-pr task on a real project folder whose
 * crewmate put its completion card up through the real checks gate, a
 * GitHub or GitLab stand-in, and that card clicked once. It is apart from
 * crewHarness.ts so a test file that spawns git says so in its own imports.
 */

import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Forge,
  type ForgeChange,
  type ForgeCheck,
  type ForgeCheckState,
  ForgeError,
  type ForgePull,
  type ForgeReadiness,
  type MergeAnswer,
} from "@core/forge";
import { type ChangeDelivery, createChangeDelivery } from "@core/orchestrator/changeDelivery";
import { ChangePresentations } from "@core/orchestrator/changePresentations";
import type { LineageFacts } from "@core/orchestrator/mergeAuthorization";
import type { SessionSpec } from "@core/session/session";
import { seedTask } from "@core/tasks/seedTask";
import type { Card } from "@shared/cards";
import type { CheckChangeInput } from "@shared/checkRepair";
import { expect, vi } from "vitest";
import {
  bundledRunbooks,
  completionBody,
  type FakeCrewmate,
  fakeCrewmate,
  intentOf,
  SETTLE_MERGE,
  setup,
  tick,
} from "./crewHarness";
import { scratchDir } from "./scratchDirs";

/** A project folder on main with one empty commit, named as the task's project. */
export function gitRepo(name = "meterlab") {
  const dir = scratchDir("infinitary-crew-git-");
  execFileSync("git", ["-C", dir, "init", "--initial-branch=main"]);
  execFileSync("git", [
    "-C",
    dir,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "--allow-empty",
    "-m",
    "init",
  ]);
  return { dir, name, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The host's refusal of the kept merge for a conflict, as GitHub words it. */
export const conflict =
  "GitHub answered 405 to PUT /repos/o/r/pulls/7/merge: Pull Request has merge conflicts";
/** The head the captain approved, the head a repair pushes, and the newer base it sits on. */
export const APPROVED = "approved0001";
export const REPAIRED = "repaired0002";
export const NEW_BASE = "mainmoved003";
/** What git reads of a repair that kept the approved work on the newer base. */
export const cleanFacts: Extract<LineageFacts, { known: true }> = {
  known: true,
  toHeadHere: true,
  baseInTo: true,
  approvedPaths: ["src/meter.ts"],
  repairedPaths: ["src/meter.ts"],
};
/** The crewmate's declaration of what a repair it pushed did to the approved work. */
export const repair = (
  impact: "none" | "changed-work" | "unknown",
  fromHead = APPROVED,
  changedPaths: string[] = [],
): CheckChangeInput => ({
  conflictRepair: {
    fromHead,
    toHead: REPAIRED,
    newBase: NEW_BASE,
    impact,
    changedPaths,
    evidence: "git range-diff shows the approved commit unchanged on the newer base",
    validation: "pnpm test src/meter.test.ts at the repaired head",
  },
});
/**
 * GitHub - or GitLab, with its merge request - as the approval meets it:
 * one pull request, its checks and readiness, and each merge it accepted.
 */
export class KeptForge implements Forge {
  readonly host: string;
  readonly place: string;
  readonly hasChecks = true;
  constructor(readonly kind: "github" | "gitlab" = "github") {
    this.host = kind === "github" ? "github.com" : "gitlab.com";
    this.place = kind === "github" ? "GitHub" : "GitLab";
  }
  headSha = APPROVED;
  states: ForgeCheckState[] = ["success"];
  /** Main's newest run of the checks, once a test gives one (INF-1915 fix 1). */
  branchChecks?: Forge["branchChecks"];
  mainRuns(states: ForgeCheckState[], sha = "ma1n0000feed") {
    this.branchChecks = async () => ({
      sha,
      checks: { items: states.map((state) => ({ name: "linux-checks", state })) },
    });
  }
  readiness: ForgeReadiness = "clean";
  /** The review the host reads with the pull request while it holds it (`ForgePull.review`). */
  review: ForgePull["review"];
  /** The merge request's answer when it refuses; undefined merges. */
  refuse: ForgeError | undefined;
  merged = false;
  referencedBranch?: string;
  merges: string[] = [];
  squashes: (string | undefined)[] = [];
  body = "";
  sends = 0;
  /** The host's merge names no version, as Bitbucket's does (`Forge.mergeNamesNoVersion`). */
  mergeNamesNoVersion?: true;
  /** The merges the host took and then said failed, by its own reference to each. */
  refusedTasks = new Set<string>();
  async mergeTaskRefused(_number: number, task: string) {
    return this.refusedTasks.has(task);
  }
  async listProjects() {
    return [];
  }
  async defaultBranch() {
    return "main";
  }
  async openChange(input: { branch: string }): Promise<ForgeChange> {
    return this.change(input.branch);
  }
  async changeFor(branch: string) {
    return this.merged || (this.referencedBranch && branch !== this.referencedBranch)
      ? null
      : this.change(branch);
  }
  /** Runs inside each checks read: what else happens while the gates are read. */
  duringChecks: () => void = () => {};
  async checks() {
    this.duringChecks();
    const items: ForgeCheck[] = this.states.map((state) => ({ name: "linux-checks", state }));
    return { items };
  }
  /** The branch has a merge queue of GitHub's own: a merge request is taken into it, never merged at once. */
  hostQueue = false;
  inQueue = false;
  queueReads = 0;
  /** Runs while the merge reads what it reads before its request leaves. */
  beforeLeaving: () => Promise<void> = async () => {};
  async putIn(
    _change: ForgeChange,
    headSha: string,
    _way?: unknown,
    beforeSend?: () => void,
  ): Promise<MergeAnswer> {
    // A failure before the request leaves sends nothing, as the host says.
    await this.beforeLeaving();
    if (this.refuse?.beforeSend) throw this.refuse;
    // A host whose merge names no version runs the caller's last check as the request leaves.
    if (this.mergeNamesNoVersion) beforeSend?.();
    this.sends += 1;
    if (this.refuse) throw this.refuse;
    if (this.hostQueue) {
      this.inQueue = true;
      return { queued: true };
    }
    this.merges.push(headSha);
    this.squashes.push(_change.squashMessage);
    this.merged = true;
    return { sha: `squash-${headSha}` };
  }
  async inHostQueue() {
    this.queueReads += 1;
    return this.inQueue;
  }
  queueMerges() {
    this.inQueue = false;
    this.merged = true;
  }
  /** Pull requests that read open whatever the task's own reads (INF-2490). */
  openNumbers = new Set<number>();
  /** Pull requests the host cannot read (INF-2546). */
  unreadable = new Set<number>();
  async pull(number: number): Promise<ForgePull> {
    if (this.unreadable.has(number))
      throw new ForgeError("transient", `GitHub answered 502 to GET /repos/o/r/pulls/${number}`);
    if (this.openNumbers.has(number))
      return {
        number,
        state: "open",
        merged: false,
        headSha: this.headSha,
        base: "main",
        readiness: "clean",
      };
    return {
      number,
      state: this.merged ? "closed" : "open",
      merged: this.merged,
      ...(this.merged ? { mergedSha: `squash-${this.headSha}` } : {}),
      headSha: this.headSha,
      base: "main",
      readiness: this.readiness,
      ...(this.review ? { review: this.review } : {}),
      ...(this.mergeNamesNoVersion ? { mergeNamesNoVersion: true as const } : {}),
      ...(this.referencedBranch
        ? { branch: this.referencedBranch, headRepo: "o/r", title: "fix: ship the meter" }
        : {}),
    };
  }
  async close() {}
  label(change: ForgeChange) {
    return this.kind === "gitlab" ? `!${change.number}` : `#${change.number}`;
  }
  url(change: ForgeChange) {
    return change.url;
  }
  private change(branch: string): ForgeChange {
    return {
      number: 7,
      url:
        this.kind === "gitlab"
          ? "https://gitlab.com/group/sub/r/-/merge_requests/7"
          : "https://github.com/o/r/pull/7",
      branch,
      headSha: this.headSha,
      title: "fix: ship the meter",
      body: this.body,
    };
  }
}
/**
 * A direct-pr task on a project that lives on GitHub whose crewmate put
 * its completion card up through the real checks gate and went idle:
 * the real check service, the real click, a GitHub stand-in.
 */
/** The goal a filed task records in place of the captain's words. */
export const FILED_GOAL = "The meter reads the same value after a restart.";

async function startFiled(harness: ReturnType<typeof setup>, repoId: string): Promise<string> {
  seedTask(harness.tasks, {
    id: "filed-meter",
    title: "Ship the meter",
    prompt: `Goal: ${FILED_GOAL}`,
    goal: FILED_GOAL,
    repoId,
    status: "queued",
    startPolicy: "on-request",
  });
  await harness.supervisor.starts.startQueuedNow("filed-meter");
  return "filed-meter";
}

export async function approved(
  where: {
    forgeFor?: (repo: import("@core/forge").ForgeRepo | undefined, own: KeptForge) => Forge;
    kind?: "github" | "gitlab";
    referenced?: boolean;
    internalStep?: boolean;
    /** Serve the bundled runbooks, so a care edit's notice carries the guidance it selects. */
    guidance?: boolean;
    /** Run the app's own check watch, so the shared tick reads the pull request as the app does. */
    checkWatch?: boolean;
    /** The home's usage ledger on the harness's database, which the quiet look reads. */
    usageLedger?: import("./crewHarness").SetupExtras["usageLedger"];
    /**
     * The task was filed, as a follow-up is, with a goal and no recorded
     * words of the captain's, then started (INF-4072 finding 1).
     */
    filed?: boolean;
    realRouter?: import("./crewHarness").SetupExtras["realRouter"];
    /** A stand-in router's model, and the reviewer question's chooser and models (INF-5021). */
    routedModel?: import("./crewHarness").SetupExtras["routedModel"];
    reviewerChooser?: import("./crewHarness").SetupExtras["reviewerChooser"];
    reviewerModels?: import("./crewHarness").SetupExtras["reviewerModels"];
    /** Each runtime's app-tool commands switch, and the task channel that grants them (INF-9584 part 6). */
    appToolCommands?: import("./crewHarness").SetupExtras["appToolCommands"];
    taskCommands?: import("./crewHarness").SetupExtras["taskCommands"];
    /** What the merge card asks the captain to do after the merge (INF-5396 finding 1). */
    requiredActions?: import("@shared/requiredActions").RequiredAction[];
    /**
     * Save the task's change story before its card goes up, through the
     * app's own story service: the hook seeds it and answers the revision
     * the merge card shows (INF-3623).
     */
    story?: (at: {
      tasks: import("@core/tasks/taskService").TaskService;
      taskId: string;
      branch: string;
      forge: KeptForge;
    }) => number;
    /** Whether a task's own background job still runs, as the job manager answers it. */
    hasRunningJobs?: (taskId: string) => boolean;
    /**
     * Each conversation of the builder's task is its own stand-in, told
     * apart by the conversation it resumes, and serves the model it was
     * opened on (INF-10951 part 2: a repair conversation beside the
     * builder's). Absent, every open of the builder's task is the builder.
     */
    conversations?: true;
  } = {},
) {
  const forge = new KeptForge(where.kind);
  if (where.referenced) forge.referencedBranch = "fm/task-earlier";
  let facts: LineageFacts = cleanFacts;
  const crewmate = fakeCrewmate();
  // The reviewer the app starts from Review carefully (INF-1875).
  const reviewer = fakeCrewmate();
  let delivery: ChangeDelivery | undefined;
  const service = () => {
    if (!delivery) throw new Error("check service not ready");
    return delivery;
  };
  const presentations = where.story
    ? (tasks: import("@core/tasks/taskService").TaskService) =>
        new ChangePresentations({
          tasks,
          mediaDir: () => scratchDir("infinitary-kept-story-"),
          head: async () => forge.headSha,
        })
    : undefined;
  // The builder's task is the first session's owner. Its conversation opened
  // again - after it rested while its approval waits (INF-10951) - is the
  // same builder, as a real resume is; every other task opens the reviewer.
  let builder: string | undefined;
  const opened: FakeCrewmate[] = [];
  // Each conversation after the builder's has a saved file that exists, as a real one's does,
  // so a wake that names its transcript (`CrewSessions.savedConversation`) finds it; the
  // builder keeps the stand-in's own token.
  const saved = where.conversations ? scratchDir("infinitary-crew-conversations-") : undefined;
  const conversationFile = (n: number) =>
    saved && n > 1 ? join(saved, `s${n}.jsonl`) : `/tmp/s${n}.jsonl`;
  const conversationFor = (spec: SessionSpec): FakeCrewmate => {
    const resume = spec.shape.turns === "rolling" ? spec.shape.record.resume : undefined;
    const token = resume?.backend === "pi" ? resume.sessionFile : undefined;
    // The task's first open is its builder's.
    if (opened.length === 0) {
      opened.push(crewmate);
      return crewmate;
    }
    const at = token
      ? opened.findIndex((each) => {
          const its = each.resume();
          return its?.backend === "pi" && its.sessionFile === token;
        })
      : -1;
    const known = opened[at];
    // A conversation reopened after it was let go is a new session on the same saved one.
    if (known && !known.disposed) return known;
    const n = known ? at + 1 : opened.length + 1;
    const sessionFile = conversationFile(n);
    if (n > 1) writeFileSync(sessionFile, "");
    const session = fakeCrewmate({
      sessionId: `s${n}`,
      resume: { backend: "pi", sessionFile },
      ...(spec.model ? { model: spec.model } : {}),
    });
    if (known) opened[at] = session;
    else opened.push(session);
    return session;
  };
  const harness = setup(crewmate, {
    open: async (spec) => {
      builder ??= spec.owner;
      if (spec.owner !== builder) return reviewer;
      return where.conversations ? conversationFor(spec) : crewmate;
    },
    ...(where.story
      ? {
          completionPresentation: (id: string, revision: number) =>
            service().publication.completionPresentation(id, revision),
        }
      : {}),
    ...(where.realRouter ? { realRouter: where.realRouter } : {}),
    ...(where.routedModel ? { routedModel: where.routedModel } : {}),
    ...(where.reviewerChooser ? { reviewerChooser: where.reviewerChooser } : {}),
    ...(where.reviewerModels ? { reviewerModels: where.reviewerModels } : {}),
    ...(where.appToolCommands ? { appToolCommands: where.appToolCommands } : {}),
    ...(where.taskCommands ? { taskCommands: where.taskCommands } : {}),
    checkCi: (id) => service().checks.readForOffer(id),
    mergePullRequest: (id, guard, beforeDispatch) =>
      service().merges.merge(id, guard, beforeDispatch),
    mergeReview: (id, reviewId, guard) => service().reviews.mergeReview(id, reviewId, guard),
    reviewGate: (id, reviewId) => service().reviews.reviewGate(id, reviewId),
    readPull: (id, prNumber, mergeTask, place) =>
      service().merges.pullState(id, prNumber, mergeTask, place),
    mergedStory: (id, pull) => service().merges.mergedStory(id, pull),
    openChange: (id, input) => service().publication.open(id, input),
    checkChange: (id, input) => service().checkTool.checkForCrew(id, input),
    ...(where.checkWatch ? { readCheckWatch: (id) => service().checks.readWatched(id) } : {}),
    ...(where.usageLedger ? { usageLedger: where.usageLedger } : {}),
    ...(where.guidance ? { runbooks: bundledRunbooks() } : {}),
    ...(where.hasRunningJobs ? { hasRunningJobs: where.hasRunningJobs } : {}),
  });
  delivery = createChangeDelivery({
    tasks: harness.tasks,
    repos: harness.repos,
    forgeFor: (repo) => where.forgeFor?.(repo, forge) ?? forge,
    validateRange: async () => {},
    lineageFacts: async () => facts,
    ...(presentations ? { presentations: presentations(harness.tasks) } : {}),
  });
  const { dir } = gitRepo("meter");
  execFileSync("git", [
    "-C",
    dir,
    "remote",
    "add",
    "origin",
    forge.kind === "gitlab" ? "https://gitlab.com/group/sub/r.git" : "https://github.com/o/r.git",
  ]);
  const { repo } = await harness.repos.setup({ kind: "adopt", path: dir, name: "meter" });
  harness.repos.configure(repo.id, {
    delivery: "direct-pr",
    rigor: "quick",
  });
  const taskId = where.filed
    ? await startFiled(harness, repo.id)
    : (
        await harness.supervisor.intake.commission({
          title: "Ship the meter",
          intent: intentOf("Ship the meter fix"),
          repoId: repo.id,
          ...(where.internalStep ? { shape: { internal_step: true } } : {}),
        })
      ).taskId;
  await tick();
  if (where.referenced) await service().checkTool.checkForCrew(taskId, { pull: 7 });
  const review = harness.tasks.get(taskId)?.delivery?.mergeReviews?.[0];
  const presentationRevision = where.story?.({
    tasks: harness.tasks,
    taskId,
    branch: harness.tasks.get(taskId)?.branch ?? "",
    forge,
  });
  const emit = (title: string) =>
    harness.specs[0]?.onCard?.({
      ...(presentationRevision === undefined ? {} : { presentationRevision }),
      requiredActions: where.requiredActions ?? [],
      title,
      body: completionBody("<p>The PR is ready.</p><p>CI is green on the tested head.</p>"),
      actions: review
        ? [
            {
              id: "merge",
              default: true,
              effect: { kind: "merge", review: review.id, after: "continue" },
            },
            { id: "not-now", label: "Not now" },
          ]
        : [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
    });
  await emit("Ready to merge");
  crewmate.finishPrompt();
  await tick();
  const card = harness.cards().find((entry) => entry.title === "Ready to merge") as Card;
  const authorization = () => harness.tasks.get(taskId)?.delivery?.mergeAuthorization;
  const declare = (input: CheckChangeInput) => harness.specs[0]?.onCheckChange?.(input);
  return {
    ...harness,
    crewmate,
    reviewer,
    /** With `conversations`, each conversation's newest session, in the order the conversations first opened, the builder's first. */
    opened,
    /** With `conversations`, the saved file of the nth conversation after the builder's (from 2). */
    conversationFile,
    forge,
    taskId,
    card,
    emit,
    declare,
    authorization,
    checkService: service(),
    setFacts: (next: LineageFacts) => {
      facts = next;
    },
  };
}
/** That card clicked once, and the host refusing the merge for a conflict. */
export async function kept(where: Parameters<typeof approved>[0] = {}) {
  const harness = await approved(where);
  harness.forge.refuse = new ForgeError(
    "refused",
    where.kind === "gitlab"
      ? "GitLab answered 422 to PUT /projects/group%2Fsub%2Fr/merge_requests/7/merge: Branch cannot be merged"
      : conflict,
  );
  harness.supervisor.cardActions.act(harness.card.id, "merge");
  await vi.waitFor(() =>
    expect(harness.authorization()?.waiting).toMatchObject({ on: "conflict" }),
  );
  harness.forge.refuse = undefined;
  return harness;
}
/** The crewmate's repair turn: it is steered, plays its moves, and ends. */
export async function repairTurn(
  harness: Awaited<ReturnType<typeof approved>>,
  moves: () => Promise<void>,
) {
  await harness.supervisor.steer.steerCrewmate(harness.taskId, "bring it up to date");
  await moves();
  harness.crewmate.finishPrompt();
  await tick();
}
export const editPolicies = (
  h: Awaited<ReturnType<typeof approved>>,
  policies: import("@shared/taskPolicies").TaskPolicyEdits,
) => {
  h.tasks.updateFields(h.taskId, { policies }, "firstmate");
  return h.supervisor.policiesChanged(h.taskId, policies);
};
