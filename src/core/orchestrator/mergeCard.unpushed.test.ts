/**
 * A merge card whose task branch holds commits that were never pushed
 * (INF-7438's reproduction): a direct-pr task's card offers pull request #7
 * at version A, the captain replies under it, the crewmate commits six more
 * commits (version B) and pushes nothing, and a review passes B. The card,
 * opened while its crewmate works on it, offers no Merge: a merge would
 * merge A and leave B's commits out, so the click is refused with a line
 * saying the crewmate must push, and the strip calls B's review a pass at a
 * newer version, never an earlier one. While B is unpushed the card stays
 * away from the captain (INF-8206, "keeps an answered card away").
 *
 * Real git: a project folder whose origin (named as GitHub's) is a bare
 * repository here, so the push of A is a real push and B is really
 * unpushed. The pull request host is the KeptForge stand-in.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, mergeEffectOf } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { REVIEW_EARLIER_WORDS } from "@shared/vocabulary";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  completionBody,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reviewTurn,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo, KeptForge } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { removeOnceGitEnds } from "../../../tests/helpers/trackedGit";
import type { TaskRecord } from "../storage/taskRecords";
import { type ChangeDelivery, createChangeDelivery } from "./changeDelivery";
import { CHECK_REFRESH_MS } from "./checkWatch";
import { JOB_BOUND_MS } from "./idleLadder";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.mock("../workspace/gitProcess", async (importOriginal) =>
  (await import("../../../tests/helpers/trackedGit")).trackedGitProcess(importOriginal),
);

fakeCrewTimersEachTest();

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const merges = (card: Card | undefined) =>
  (card?.actions ?? []).filter((action) => mergeEffectOf(action) !== undefined);

/**
 * A direct-pr task in a real project whose crewmate pushed version A and
 * showed its merge card for it.
 */
async function shownAtA() {
  const forge = new KeptForge();
  const crewmate = fakeCrewmate();
  const reviewer = fakeCrewmate();
  let delivery: ChangeDelivery | undefined;
  const service = () => {
    if (!delivery) throw new Error("check service not ready");
    return delivery;
  };
  const h = setup(crewmate, {
    realWorkspace: true,
    crewmates: [reviewer],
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
    readCheckWatch: (id) => service().checks.readWatched(id),
  });
  delivery = createChangeDelivery({
    tasks: h.tasks,
    repos: h.repos,
    forgeFor: () => forge,
    validateRange: async () => {},
  });

  const project = gitRepo("meter");
  const bare = scratchDir("infinitary-origin-");
  execFileSync("git", ["init", "--bare", "--quiet", bare]);
  const origin = "https://github.com/o/r.git";
  execFileSync("git", ["-C", project.dir, "remote", "add", "origin", origin]);
  execFileSync("git", ["-C", project.dir, "config", `url.${bare}.insteadOf`, origin]);
  execFileSync("git", ["-C", project.dir, "push", "--quiet", "origin", "main"]);
  const { repo } = await h.repos.setup({ kind: "adopt", path: project.dir, name: "meter" });
  h.repos.configure(repo.id, { delivery: "direct-pr", rigor: "quick" });

  const { taskId, started } = await h.supervisor.intake.commission({
    title: "Ship the meter",
    intent: intentOf("Ship the meter fix"),
    repoId: repo.id,
  });
  await started;
  await tick();
  const task = h.tasks.get(taskId);
  const worktree = task?.worktreeDir;
  const branch = task?.branch;
  if (!worktree || !branch) throw new Error("no working copy");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", worktree, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();

  // Version A, pushed; the crewmate's merge card is shown for it.
  writeFileSync(join(worktree, "meter.ts"), "export const meter = 1;\n");
  git("add", "meter.ts");
  git("commit", "--quiet", "-m", "fix: read the meter");
  git("push", "--quiet", "-u", "origin", branch);
  const A = git("rev-parse", "HEAD");
  forge.headSha = A;
  await h.specs[0]?.onCard?.({
    requiredActions: [],
    title: "Ready to merge",
    body: completionBody("<p>The PR is ready.</p><p>CI is green on the tested head.</p>"),
    actions: [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
  });
  crewmate.finishPrompt();
  await tick();
  const shown = h.cards().find((entry) => entry.title === "Ready to merge") as Card;
  expect(merges(shown)).toHaveLength(1);

  return {
    forge,
    crewmate,
    reviewer,
    service,
    h,
    project,
    taskId,
    worktree,
    branch,
    git,
    A,
    shown,
  };
}

describe("a merge card while its task branch holds unpushed commits (INF-7438)", () => {
  it("refuses Merge while the newer commits are unpushed, tells the crewmate to push, and calls their review a newer pass", async () => {
    const { forge, crewmate, reviewer, h, project, taskId, branch, git, A, shown, worktree } =
      await shownAtA();
    // The captain asks for changes; the crewmate commits six, pushes
    // nothing, answers in the thread and ends its turn.
    h.supervisor.cardActions.replyFromView(
      shown.id,
      "Please also make the night reading true.",
      undefined,
      null,
    );
    await tick();
    for (let i = 1; i <= 6; i++) {
      writeFileSync(join(worktree, `night${i}.ts`), `export const night${i} = ${i};\n`);
      git("add", `night${i}.ts`);
      git("commit", "--quiet", "-m", `fix: night reading part ${i}`);
    }
    const B = git("rev-parse", "HEAD");
    await h.specs[0]?.onReply?.({
      cardId: shown.id,
      text: "I made the night reading true in six commits.",
      answersMessage: askedOn(h.supervisor, shown.id),
    });
    await tick();
    expect(git("rev-list", "--count", `origin/${branch}..HEAD`)).toBe("6");
    await endTurn(crewmate, taskId, "Made the night reading true in six commits.");
    await tick();
    await tick();

    // A review runs on version B and passes.
    const { taskId: reviewId } = await h.supervisor.intake.commission({
      title: "Review",
      intent: intentOf("Ship the meter fix"),
      shape: { review_of: taskId },
    });
    await vi.waitFor(() => expect(h.tasks.get(reviewId)?.delivery?.headSha).toBe(B));
    await vi.waitFor(() => expect(reviewer.promptCalls.length).toBeGreaterThan(0));
    await reviewTurn(h, reviewer, 1, reviewId, "No findings.", { code: "clear" });
    await tick();
    expect(h.tasks.get(taskId)?.delivery).toMatchObject({ reviewSha: B, headSha: A });

    // Opened half way, the card offers no Merge and says the commits are not
    // pushed, and its strip and the first mate's status line call B's pass a
    // newer one.
    const back = h.cards().find((entry) => entry.id === shown.id);
    const body = text(back?.body ?? "");
    expect(merges(back)).toEqual([]);
    expect(body).toContain(m.mergeHeldUnpushed());
    expect(body).toContain(`Review ${m.recordReviewPassedNewer()}`);
    expect(body).not.toContain(REVIEW_EARLIER_WORDS);
    expect(h.supervisor.facts.crewStatus(taskId)[0]?.review).toBe(
      `review passed at ${B.slice(0, 7)} only, a newer version than ${A.slice(0, 7)} on offer that is not pushed`,
    );

    // The captain's click on the Merge the card held is refused, and nothing merges.
    expect(() => h.supervisor.cardActions.act(shown.id, "merge")).toThrow(m.mergeRefusedUnpushed());
    await tick();
    await endTurn(crewmate, taskId);
    await tick();
    await tick();
    expect(forge.merges).toEqual([]);
    expect(h.tasks.get(taskId)?.closedReason ?? null).toBeNull();

    // The crewmate was told to push the commits, never that the pull request moved.
    const told = [
      ...crewmate.promptCalls,
      ...crewmate.steer.mock.calls.map((call) => call[0]),
    ].find((line) => line.includes(`Your merge card ${shown.id}`));
    expect(told).toContain(
      `holds commits newer than it, up to ${B.slice(0, 7)}, that were never pushed`,
    );
    expect(told).toContain("Push them");

    // Once the crewmate pushes, the next read of the change clears the
    // reading, and the card, held until the crewmate shows it again at the
    // pushed version, no longer holds Merge for unpushed commits.
    git("push", "--quiet", "origin", branch);
    forge.headSha = B;
    // An earlier pass may still be reading, so each try polls again.
    await vi.waitFor(async () => {
      await h.supervisor.watch.pollCheckWatches(Date.now() + CHECK_REFRESH_MS);
      expect(h.tasks.get(taskId)?.delivery?.headSha).toBe(B);
    });
    await vi.waitFor(() => expect(h.tasks.get(taskId)?.delivery?.unpushed).toBeUndefined());
    await tick();
    const pushedCard = h.cards().find((entry) => entry.id === shown.id) as Card;
    expect(h.supervisor.cardActions.merges.mergeBehind(pushedCard)?.why).not.toBe("unpushed");
    expect(text(pushedCard.body)).not.toContain(m.mergeHeldUnpushed());
    await removeOnceGitEnds(project.dir);
  });

  // INF-8100's record (INF-8206): the captain asked for a change under the
  // merge card; the crewmate committed it, pushed nothing, answered in the
  // thread and ended its turn, and the card came back still at version A.
  it("keeps an answered card away while its revision is committed but unpushed, until its bound", async () => {
    const { crewmate, h, project, taskId, worktree, git, shown } = await shownAtA();
    h.supervisor.cardActions.replyFromView(
      shown.id,
      "Why not put Edit command in the three-dot menu?",
      undefined,
      null,
    );
    await tick();
    writeFileSync(join(worktree, "menu.ts"), "export const editInMenu = true;\n");
    git("add", "menu.ts");
    git("commit", "--quiet", "-m", "fix: move Edit command into the menu");
    const B = git("rev-parse", "HEAD");
    await h.specs[0]?.onReply?.({
      cardId: shown.id,
      text: "I moved Edit command into the menu; it is committed but not pushed yet.",
      answersMessage: askedOn(h.supervisor, shown.id),
    });
    await tick();
    await endTurn(crewmate, taskId, "Moved Edit command into the menu.");
    await tick();
    await vi.waitFor(() => expect(h.tasks.get(taskId)?.delivery?.unpushed?.head).toBe(B));
    h.supervisor.cards.recheckHeld();
    await tick();
    expect(h.supervisor.cards.get(shown.id)?.awaiting).toBe("close-out");
    const returned = () =>
      h.tasks
        .timeline(taskId)
        .filter(
          (event) => event.kind === "card_raised" && event.ref === shown.id && event.data?.returned,
        );
    expect(returned()).toEqual([]);

    // A crewmate that never pushes cannot keep the card away for good: past
    // the background-job bound from the captain's reply, it returns.
    // The app steers the crewmate to push (INF-7438); its turn ends with
    // nothing pushed, and the read after it finds B still unpushed.
    await endTurn(crewmate, taskId);
    await vi.waitFor(() =>
      expect(h.supervisor.watch.afterTurnReadOwed(h.tasks.get(taskId) as TaskRecord)).toBe(false),
    );
    expect(h.tasks.get(taskId)?.delivery?.unpushed?.head).toBe(B);
    h.supervisor.cards.recheckHeld();
    await tick();
    expect(h.supervisor.cards.get(shown.id)?.awaiting).toBe("close-out");
    vi.setSystemTime(Date.now() + JOB_BOUND_MS);
    h.supervisor.cards.recheckHeld();
    await tick();
    expect(h.supervisor.cards.get(shown.id)?.awaiting).toBeUndefined();
    expect(returned().map((event) => event.data?.heldFor)).toEqual(["tip"]);
    await removeOnceGitEnds(project.dir);
  });

  it("holds a Merge that waited for the crewmate's turn while that turn left commits unpushed", async () => {
    const { forge, crewmate, h, project, taskId, worktree, git, A, shown } = await shownAtA();

    // The captain asks for one more fix, and clicks Merge while the
    // crewmate works on it: the click waits for the turn to end.
    h.supervisor.cardActions.replyFromView(
      shown.id,
      "Also make the night reading true.",
      undefined,
      null,
    );
    await tick();
    const clicked = h.supervisor.cardActions.act(shown.id, "merge");
    await tick();

    // The turn commits the fix and pushes nothing.
    writeFileSync(join(worktree, "night.ts"), "export const night = 1;\n");
    git("add", "night.ts");
    git("commit", "--quiet", "-m", "fix: night reading");
    const B = git("rev-parse", "HEAD");
    await endTurn(crewmate, taskId, "Made the night reading true.");

    await Promise.resolve(clicked);

    // The merge step reads the working copy itself, before the watch has:
    // the approval waits at A, nothing merges, and the task's record says why.
    await vi.waitFor(() =>
      expect(h.tasks.get(taskId)?.delivery?.mergeAuthorization?.waiting).toMatchObject({
        on: "repair",
        head: A,
      }),
    );
    expect(forge.merges).toEqual([]);
    expect(h.tasks.get(taskId)?.closedReason ?? null).toBeNull();
    const notes = h.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "note")
      .map((event) => event.text);
    expect(notes.join("\n")).toContain(
      `the task's branch holds 1 commit past ${A}, the version the captain approved, up to ${B}, that were never pushed`,
    );
    // The first mate's note on that wait names the push, not only a moved pull request.
    expect(notes.join("\n")).toContain(
      `The pull request is past the version the approval covers (${A}), or the task's branch holds commits past it that were never pushed. Steer the crewmate to push any such commits`,
    );
    await removeOnceGitEnds(project.dir);
  });

  it("refuses a merge sent with no approval while the task branch holds unpushed commits", async () => {
    const { forge, service, h, project, taskId, worktree, git, A } = await shownAtA();
    writeFileSync(join(worktree, "night.ts"), "export const night = 1;\n");
    git("add", "night.ts");
    git("commit", "--quiet", "-m", "fix: night reading");
    const B = git("rev-parse", "HEAD");

    const result = await service().merges.merge(taskId);

    expect(result.ok).toBe(false);
    expect(result.text).toContain(
      `the task's branch holds 1 commit past ${A}, the version the pull request is at, up to ${B}, that were never pushed`,
    );
    expect(forge.merges).toEqual([]);
    expect(h.tasks.get(taskId)?.closedReason ?? null).toBeNull();
    await removeOnceGitEnds(project.dir);
  });
});
