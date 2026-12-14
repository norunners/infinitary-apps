import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  METER_RISK,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { stageChangePresentation } from "../pi/changePresentation";
import { type ChangeDelivery, createChangeDelivery } from "./changeDelivery";
import { ChangePresentations } from "./changePresentations";
import { LOCAL_BRANCH_WORDS } from "./changePublication";
import { REBUILD_WORDS } from "./changeRebuild";
import type { CrewmateSpec } from "./crewSession";

// Intent: outside report #1119, reproduced by INF-12577 and fixed by INF-12904's goal: "Let
// check_change rebuild move a local-only task's branch, and make prepare_change and the local
// merge card name a mismatch between the checked-out branch and the task's branch." The
// reporter's crewmate moved a local-only task's work onto a newer release on a new branch:
// prepare_change saved a story the merge card never read, the merge card's refusal named no
// branch, and the rebuild declaration answered that the task has no CI to check.
//
// The change delivery is wired as homeCrew.ts and homeChangeDelivery.ts wire it, over real git
// in a project set to merge locally; no forge is ever read for such a task.

// Real git, not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
fakeCrewTimersEachTest();

// The first case chains a start, real git, a move and a local merge: 1.6 s at its fastest
// (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

const NEW = "inf/meter-on-newer-main";
const TITLE = "The meter reads true";
const evidence = "Rebuilt the meter fix on the newer main instead of rebasing the old branch.";

/** A task of a project that merges locally, started on its own branch in a real working copy. */
async function localTask() {
  const crewmate = fakeCrewmate();
  let delivery: ChangeDelivery | undefined;
  const service = () => {
    if (!delivery) throw new Error("The change delivery is wired after the harness.");
    return delivery;
  };
  const at = setup(crewmate, {
    realWorkspace: true,
    prepareChange: (id, input) => service().publication.preparePresentation(id, input),
    openChange: (id, input) => service().publication.open(id, input),
    mergeCardSteps: (id, story) => service().mergeCard.walk(id, story),
    completionPresentation: (id, revision, selected) =>
      service().publication.completionPresentation(id, revision, selected),
    validateLocalStory: (id) => service().publication.validateLocalStory(id),
    checkChange: (id, input) => service().checkTool.checkForCrew(id, input),
    checkCi: (id) => service().checks.readForOffer(id),
  });
  // Work that merges locally reaches no forge: every ask for one is kept here.
  const forgeAsks: string[] = [];
  delivery = createChangeDelivery({
    tasks: at.tasks,
    repos: at.repos,
    forgeFor: (repo) => {
      forgeAsks.push(repo?.path ?? "none");
      throw new Error("A task that merges locally reads no forge.");
    },
    presentations: new ChangePresentations({
      tasks: at.tasks,
      mediaDir: () => scratchDir("local-rebuild-media-"),
      head: (id) => service().publication.presentationHead(id),
      branch: (id) => service().publication.presentationBranch(id),
    }),
  });
  const { dir } = gitRepo("meter");
  const { repo } = await at.repos.setup({ kind: "adopt", path: dir, name: "meter" });
  at.repos.configure(repo.id, { delivery: "local-only", rigor: "quick" });
  const { taskId, started } = await at.supervisor.intake.commission({
    title: "Fix the meter",
    intent: intentOf("Fix the meter reading"),
    repoId: repo.id,
    shape: { rigor_ask: "quick" },
  });
  await started;
  await tick();
  // The captain's click puts the card's merge through, as with autonomy off.
  vi.spyOn(at.supervisor.facts, "taskAutonomy").mockReturnValue(false);
  const record = at.tasks.get(taskId);
  const worktree = record?.worktreeDir;
  const own = record?.branch;
  const spec = at.specs[0] as CrewmateSpec | undefined;
  if (!worktree || !own || !spec) throw new Error("The task started with no working copy.");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@l", ...args], {
      encoding: "utf8",
    }).trim();
  const commit = (cwd: string, file: string, text: string, message: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", message);
    return git(cwd, "rev-parse", "HEAD");
  };
  const stage = (base: string, head: string) =>
    stageChangePresentation(
      {
        title: TITLE,
        base,
        head,
        publishable: true,
        why: ["The meter read high."],
        whatChanged: ["The meter reads the true value."],
        before: ["The meter read high."],
        after: ["The meter reads true."],
        views: [],
        noPicture: "This changes a reading, not a view.",
        checked: [{ check: "Meter test", result: "Passed." }],
        verification: ["The meter test passed."],
        risk: METER_RISK,
        requiredActions: [],
        unfinished: [],
      },
      { taskId, worktree, dir: scratchDir("local-rebuild-stage-") },
    );
  const prepare = async (base: string, head: string) =>
    String(await spec.onPrepareChange?.(await stage(base, head)));
  const showMergeCard = async (id: string, story?: Awaited<ReturnType<typeof stage>>) =>
    String(await spec.onShowMergeCard?.({ card: { id }, ...(story ? { story } : {}) }));
  const emitMergeCard = (revision: number) =>
    spec.onCard?.({
      id: "merge-meter",
      presentationRevision: revision,
      title: TITLE,
      body: "",
      requiredActions: [],
      actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
    });
  // The task's own work, then a newer release on the project's main branch.
  const start = git(worktree, "rev-parse", "HEAD");
  const oldHead = commit(
    worktree,
    "meter.ts",
    "export const meter = 1;\n",
    "fix(meter): read true",
  );
  return {
    at,
    crewmate,
    taskId,
    dir,
    worktree,
    own,
    spec,
    git,
    commit,
    stage,
    prepare,
    showMergeCard,
    emitMergeCard,
    start,
    oldHead,
    forgeAsks,
  };
}

type LocalTask = Awaited<ReturnType<typeof localTask>>;

/** main gains a newer release, and the crewmate brings its work onto it on a new branch. */
function rebuildOnNewerMain(lab: LocalTask): { newMain: string; newHead: string } {
  const { git, dir, worktree, commit, oldHead } = lab;
  const newMain = commit(dir, "release.txt", "0.8.18\n", "chore(release): newer release");
  git(worktree, "switch", "-q", "-c", NEW, "main");
  git(worktree, "cherry-pick", oldHead);
  return { newMain, newHead: git(worktree, "rev-parse", "HEAD") };
}

describe("a task that merges locally, rebuilt on a new branch (#1119)", () => {
  it("names both branches until the rebuild is declared, then shows its merge card and lands the new branch", async () => {
    const lab = await localTask();
    const { at, taskId, own, dir, worktree, git } = lab;
    // A story on the task's own branch first, as the reporter's crewmate may have had.
    expect(await lab.prepare(lab.start, lab.oldHead)).toContain("Prepared presentation 1");
    const { newMain, newHead } = rebuildOnNewerMain(lab);

    // check_change's reading names both branches and the declaration.
    const reading = await lab.spec.onCheckChange?.();
    expect(reading).toContain(LOCAL_BRANCH_WORDS.elsewhere(own, NEW));
    // prepare_change on the new branch saves nothing and says why.
    expect(await lab.prepare(newMain, newHead)).toBe(LOCAL_BRANCH_WORDS.prepare(own, NEW));
    expect(at.tasks.delivery.changePresentation(taskId, NEW)).toBeUndefined();
    // show_merge_card and emit_card name both branches instead of a pull request.
    const refused = await lab.showMergeCard("merge-meter", await lab.stage(newMain, newHead));
    expect(refused).toContain(LOCAL_BRANCH_WORDS.card(own, NEW, true));
    expect(refused).not.toContain("pull request");
    await expect(lab.emitMergeCard(1)).rejects.toThrow(LOCAL_BRANCH_WORDS.elsewhere(own, NEW));
    expect(at.cards().some((card) => card.title === TITLE)).toBe(false);

    // The declaration moves the task's change to the new branch, keeping the old one.
    const moved = await lab.spec.onCheckChange?.({ rebuild: { branch: NEW, evidence } });
    expect(moved).toBe(REBUILD_WORDS.movedLocal(own, lab.oldHead, NEW));
    expect(at.tasks.get(taskId)?.branch).toBe(NEW);
    expect(at.tasks.get(taskId)?.delivery?.formerBranches).toEqual([
      { branch: own, head: lab.oldHead, at: expect.any(Number) },
    ]);
    expect(git(dir, "rev-parse", own)).toBe(lab.oldHead);
    expect(git(dir, "config", "--get", `branch.${NEW}.infinitaryTask`)).toBe(taskId);
    expect(await lab.spec.onCheckChange?.()).not.toContain(NEW);

    // Its story is prepared on the new branch, and its merge card shows.
    expect(await lab.prepare(newMain, newHead)).toContain("Prepared presentation 1");
    expect(await lab.showMergeCard("merge-meter")).toContain(
      "Showed the merge card from story revision 1",
    );
    await tick();
    const card = at.cards().find((entry) => entry.title === TITLE) as Card;
    expect(card.actions.filter((action) => action.effect?.kind === "merge")).toHaveLength(1);

    // The captain's click lands the rebuilt branch in the project's main branch.
    lab.crewmate.finishPrompt();
    await tick();
    at.supervisor.cardActions.act(card.id, "merge");
    await vi.waitFor(() =>
      expect(at.tasks.get(taskId)).toMatchObject({ status: "done", closedReason: "landed" }),
    );
    expect(git(dir, "rev-parse", "main")).toBe(newHead);
    expect(git(worktree, "show", "main:meter.ts")).toBe("export const meter = 1;");
    expect(lab.forgeAsks).toEqual([]);
  });

  it("refuses the branch its local merge lands in, moving nothing", async () => {
    const lab = await localTask();
    const { at, taskId, own, dir, worktree, git } = lab;
    // The project's folder lets go of main, so the working copy can check it out.
    git(dir, "checkout", "-q", "--detach");
    git(worktree, "switch", "-q", "main");

    const answer = await lab.spec.onCheckChange?.({ rebuild: { branch: "main", evidence } });

    expect(answer).toBe(REBUILD_WORDS.workGoesInto("main"));
    expect(at.tasks.get(taskId)?.branch).toBe(own);
    expect(git(dir, "config", "--get", `branch.${own}.infinitaryTask`)).toBe(taskId);
    expect(lab.forgeAsks).toEqual([]);
  });

  it("names the task's branch, not a pull request, when its merge card has no story", async () => {
    const lab = await localTask();

    await expect(lab.emitMergeCard(1)).rejects.toThrow(
      `This task's branch ${lab.own} has no prepared story. Prepare it with prepare_change before showing its merge card or merging.`,
    );
    expect(lab.at.cards().some((card) => card.title === TITLE)).toBe(false);
  });
});
