import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { presentationCommitMessage, presentationMarkdownText } from "../../src/core/forge";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { SETTLE_FACTS_OPEN } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import { type MergeReview, mergeRuleWords } from "../../src/shared/mergeReview";
import { MERGE_WORDS, SKIP_RULES_MERGE_WORDS } from "../../src/shared/vocabulary";
import { NEVER_SENT_AGAIN } from "../../src/shared/writeAsk";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import {
  SKIP_RULES_CARD_TITLE,
  SKIP_RULES_FAILED_CHECK,
  SKIP_RULES_MERGE_MARKER,
  SKIP_RULES_PULL,
} from "./apiWriteCases";
import { startDemo } from "./demo";
import { cardBody } from "./frames";
import { type StubReview, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { GITLAB_STUB_PROJECT, seedGitLabSignIn, startGitLabStub } from "./gitlabStub";
import { launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { expandDock, noteLines, nowRow, putInLine, taskKey, taskLine } from "./rails";
import { readSavedData } from "./savedData";
import { MOCK_GITHUB_STORY } from "./scenarios/changeStory";
import {
  CONTRIBUTOR_PULL,
  CONTRIBUTOR_REVIEW_MARKER,
  CONTRIBUTOR_REVIEW_TITLE,
  contributorReview,
  contributorReviewAfter,
} from "./scenarios/contributorReview";
import {
  CONTRIBUTOR_STORY_MARKER,
  CONTRIBUTOR_STORY_TITLE,
  contributorStory,
} from "./scenarios/contributorStory";
import { SKIP_RULES_ASKING_AGAIN, skipRules } from "./scenarios/skipRules";
import { expectNoCard, factsStrip, showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * FI3-1543: one merge request covers the task's own pull request and one
 * the task adopted. Autonomy is off. Nothing merges until the captain's key
 * on the button, and either click continues its task (INF-2490). INF-2744
 * asks every merge on the one merge card, whose `after: continue` says the
 * task goes on, and a task may have several merge cards up at once ("a
 * request is just like calling a tool").
 */

const MERGE = MERGE_WORDS["merge-pr"];
const ADOPTED_HEAD = "4fc9140d92b3a9d25937dec0ff4f9754fdc8c8e4";
const ADOPTED_BRANCH = "release-please--branches--main";

function seedRepo(userDataDir: string, taskId: string) {
  const repoDir = join(userDataDir, "repo");
  const worktreeDir = join(userDataDir, "worktree");
  const branch = `fm/task-${taskId}`;
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString();
  git("init", "--initial-branch=main", repoDir);
  git("-C", repoDir, "config", "user.name", "Test");
  git("-C", repoDir, "config", "user.email", "test@localhost");
  git("-C", repoDir, "commit", "--allow-empty", "-m", "init");
  git("-C", repoDir, "worktree", "add", "-b", branch, worktreeDir);
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(worktreeDir, "feature.txt"), "The crewmate's work.\n");
  git("-C", worktreeDir, "add", "feature.txt");
  git("-C", worktreeDir, "commit", "-m", "feat: the crewmate's work");
  const headSha = git("-C", worktreeDir, "rev-parse", "HEAD").trim();
  return { repoDir, worktreeDir, branch, headSha };
}

function seedReviewCard(
  db: ReturnType<typeof openDatabase>,
  taskId: string,
  review: MergeReview,
  title: string,
  body: string,
  own = false,
  reviews: MergeReview[] = [review],
) {
  seedDelivery(new TaskService({ db, strict: true }), taskId, {
    mode: "direct-pr",
    // A crewmate that opened its own pull request records it on the task.
    ...(own ? { prNumber: review.number } : {}),
    mergeReviews: reviews,
    // A saved review records the scripted reviewer's judgment of this exact
    // candidate; the captain's separate key remains the merge authorization.
    ciRepair: {
      failures: [],
      diagnoses: [],
      repairs: [],
      declarations: reviews.map((each) => ({
        headSha: each.headSha,
        verdict: "ready" as const,
        at: each.at,
        evidence: "The scripted reviewer read the arranged checks for this candidate.",
      })),
    },
  });
  new CardStore(db).upsert({
    id: `card-${taskId}-merge-${review.number}`,
    taskId,
    author: "crewmate",
    priority: 30,
    title,
    meta: "crewmate 1",
    body,
    status: "ready",
    createdAt: Date.now(),
    actions: [
      {
        id: "merge",
        label: MERGE,
        default: true,
        effect: { kind: "merge", review: review.id, after: "continue" },
      },
      { id: "not-now", label: "Not now" },
    ],
  });
}

// INF-2490 (the captain's answer to INF-2489's question 3): a continuing
// merge whichever branch its pull request is on; INF-2744 makes it a merge
// card whose `after: continue` keeps the task open.
test("a merge card that continues the task merges its own pull request and the task continues (INF-2744)", async () => {
  const userDataDir = scratchDir("infinitary-request-own-");
  const taskId = "owntask";
  const repo = seedRepo(userDataDir, taskId);
  const github = await startGitHubStub();
  const change = {
    number: 55,
    title: "feat: the crewmate's work",
    body: "The crewmate's work, ready to go in.",
  };
  // GitHub answers the pull request by its number with the task's branch as
  // its head, which the click re-reads before it merges.
  github.serveNumbered({ ...change, branch: repo.branch, headSha: repo.headSha });
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-pr",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: taskId,
    title: "Ship the pull request",
    status: "idle",
    repoId: "repo-pr",
    repoDir: repo.repoDir,
    worktreeDir: repo.worktreeDir,
    branch: repo.branch,
  });
  const review: MergeReview = {
    id: "mrowned000001",
    kind: "github",
    host: "github.com",
    owner: "o",
    name: "r",
    number: change.number,
    headSha: repo.headSha,
    base: "main",
    branch: repo.branch,
    method: "squash",
    title: change.title,
    at: Date.now(),
  };
  const title = "Merge the task's pull request";
  seedReviewCard(
    db,
    taskId,
    review,
    title,
    "<p>The task opened this pull request. Merging it keeps the task open.</p>",
    true,
  );
  db.close();

  const launched = await launchApp({ userDataDir, env: github.env });
  try {
    const { page } = launched;
    await expect(shownCard(page, title)).toBeVisible();
    expect(github.merges()).toEqual([]);
    await regionShot(shownCard(page, title), test.info().outputPath("own-review.png"));
    const button = page.getByRole("button", { name: MERGE, exact: true });
    await pressKey(button, "Enter");
    await expectNoCard(page, title);
    await expect
      .poll(() => github.merges(), { timeout: 20_000 })
      .toEqual([
        {
          number: 55,
          sha: repo.headSha,
          method: "squash",
          title: change.title,
          message: change.body,
        },
      ]);
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), taskId))
      .toMatchObject({ status: "active" });
    expect(existsSync(repo.worktreeDir)).toBe(true);
  } finally {
    await launched.close();
    await github.close();
  }
});

/**
 * A crewmate's pull request GitHub holds for `review`, with the merge card
 * and the offer the host published for it once the checks passed. The check
 * watch reads the pull request again as the app starts, and GitHub's review
 * with it.
 */
async function seedReviewedOffer(
  dir: string,
  review: StubReview,
  /** The crew's review draft instead: `review` is what GitHub holds it for once it is ready. */
  draft?: { files: string[]; codeOwners: string },
) {
  const userDataDir = scratchDir(`infinitary-request-${dir}-`);
  const taskId = "reviewtask";
  const repo = seedRepo(userDataDir, taskId);
  const github = await startGitHubStub();
  const change = {
    number: 56,
    title: "feat: the crewmate's work",
    body: "The crewmate's work, waiting on a review.",
  };
  github.serveNumbered({
    ...change,
    branch: repo.branch,
    headSha: repo.headSha,
    ...(draft ? { draft: true, files: draft.files, readyReview: review } : {}),
  });
  if (draft) github.setCheckFiles({ ".github/CODEOWNERS": draft.codeOwners });
  else github.setReview(change.number, review);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-pr",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: taskId,
    title: "Ship the reviewed pull request",
    status: "idle",
    repoId: "repo-pr",
    repoDir: repo.repoDir,
    worktreeDir: repo.worktreeDir,
    branch: repo.branch,
  });
  const title = "The crewmate's work is ready";
  const cardId = `card-${taskId}-ready`;
  const offerId = "offer-review";
  seedDelivery(tasks, taskId, {
    mode: "direct-pr",
    prNumber: change.number,
    prUrl: `https://github.com/o/r/pull/${change.number}`,
    changeLabel: `#${change.number}`,
    headSha: repo.headSha,
    ci: "green",
    ciAt: Date.now(),
    ciWatch: { head: repo.headSha, since: 0, nextAt: 0, tries: 0 },
    ...(draft ? { reviewDraft: { number: change.number, draft: true } } : {}),
    completionOffers: [
      {
        cardId,
        offerId,
        headSha: repo.headSha,
        prNumber: change.number,
        at: Date.now(),
        destination: {
          repoId: "repo-pr",
          origin: "https://github.com/o/r.git",
          branch: repo.branch,
        },
      },
    ],
  });
  new CardStore(db).upsert({
    id: cardId,
    lifecycleId: `lifecycle-${taskId}`,
    offerId,
    taskId,
    author: "crewmate",
    priority: 30,
    title,
    meta: "crewmate 1",
    body: `<p>The checks passed. GitHub still asks for a review.</p>${SETTLE_FACTS_OPEN}</div>`,
    status: "ready",
    createdAt: Date.now(),
    actions: [
      {
        id: "merge",
        label: MERGE,
        variant: "primary",
        default: true,
        effect: { kind: "merge", after: "close" },
      },
    ],
  });
  db.close();
  return { userDataDir, taskId, repo, github, change, title };
}

// INF-8759's approved plan, piece 1: a pull request GitHub still holds for a
// review its rules require reads Merge once approved and names who it waits
// on, code owners marked; the click keeps the approval, the task waits on
// that review, and once GitHub reads the approved version clean the app
// merges it on its own.
test("a review the host requires names its reviewers, the click waits for it, and an approval merges (INF-8759)", async () => {
  // GitHub asks Alice, and the web owners team as code owners.
  const REVIEWERS = "@alice, @octo/web-owners";
  const { userDataDir, taskId, repo, github, change, title } = await seedReviewedOffer("review", {
    decision: "REVIEW_REQUIRED",
    requested: [{ login: "alice" }, { team: "web-owners", codeOwner: true }],
  });

  let launched = await launchApp({ userDataDir, env: { ...github.env, ...SHORT_TICK } });
  try {
    const { page } = launched;
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    const button = page.getByRole("button", { name: MERGE_WORDS.onceApproved, exact: true });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await expect(factsStrip(cardBody(page, title)).approval).toContainText(
      m.settleApprovalWaitsOnSomeOwners({ who: REVIEWERS, owners: "@octo/web-owners" }),
    );
    // INF-8759 piece 2: the project learns from this first pull request held
    // for a review that its merges need one, naming the task and number.
    await expect
      .poll(() =>
        readSavedData(userDataDir, (db) => {
          const row = db
            .prepare("SELECT review_gate_json FROM repos WHERE id = ?")
            .get("repo-pr") as { review_gate_json: string | null } | undefined;
          return row?.review_gate_json ? JSON.parse(row.review_gate_json) : undefined;
        }),
      )
      .toMatchObject({ state: "on", from: "pull", number: change.number });
    await regionShot(card, test.info().outputPath("evidence", "review-card.png"));
    await heroShot(launched.app, page, {
      region: card,
      anchors: [button],
      name: "merge-once-approved",
      dir: test.info().outputPath("hero"),
    });
    await pressKey(button, "Enter");
    await expectNoCard(page, title);
    // GitHub refused the merge for the review: the approval waits on it.
    await expect
      .poll(
        () =>
          readSavedData(
            userDataDir,
            (db) => new TaskStore(db).get(taskId)?.delivery?.mergeAuthorization?.waiting?.on,
          ),
        { timeout: 20_000 },
      )
      .toBe("review");
    expect(github.merges()).toEqual([]);
    // The task rests on the reviewers it waits for, and Activity says why.
    await expandDock(page, "now");
    const key = await taskKey(page, "Ship the reviewed pull request");
    await expect(nowRow(page, key).locator("[data-now-word]")).toContainText("@alice");
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    expect(board.tasks.find((row) => row.id === taskId)?.workPosture).toMatchObject({
      state: "idle",
      review: { state: "required", who: REVIEWERS },
    });
    await expandDock(page, "activity");
    await expect(
      noteLines(page, key).filter({
        hasText: m.keptReview({ who: REVIEWERS }),
      }),
    ).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath("evidence", "review-waits.png") });
    // The reviewers approve on GitHub. The kept merge reads the review again
    // every 5 minutes, which a journey cannot wait out, and on every start
    // (unit tests own the 5-minute read); the start stands in for it.
    github.setReview(change.number, undefined);
    await launched.close();
    launched = await launchApp({ userDataDir, env: { ...github.env, ...SHORT_TICK } });
    await expect
      .poll(() => github.merges(), { timeout: 60_000 })
      .toEqual([
        {
          number: change.number,
          sha: repo.headSha,
          method: "squash",
          title: change.title,
          message: change.body,
        },
      ]);
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-8780 f1, the captain's answer, on the crew's draft (INF-8759 piece 2):
// "Show Merge the pull request for such sign-ins; still merges at once". The
// administrator's click marks the draft ready, once, and merges it at once
// at the approved version. tests/e2e/review-draft.spec.ts carries the draft
// from publication to a reviewer's approval.
test("a sign-in GitHub lets skip the review sees Merge the pull request on the crew's draft, and its click marks it ready and merges at once (INF-8759)", async () => {
  const review: StubReview = {
    decision: "REVIEW_REQUIRED",
    requested: [{ login: "alice" }],
    adminMayMerge: true,
  };
  const { userDataDir, taskId, repo, github, change, title } = await seedReviewedOffer(
    "review-draft-admin",
    review,
    { files: ["src/billing/meter.ts"], codeOwners: "/src/billing/ @alice\n" },
  );
  // GitHub says the sign-in may merge past the rules while it is still a draft.
  github.setReview(change.number, review);
  const launched = await launchApp({ userDataDir, env: { ...github.env, ...SHORT_TICK } });
  try {
    const { page } = launched;
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    const button = page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: MERGE_WORDS.sendForReview })).toHaveCount(0);
    await expect(factsStrip(cardBody(page, title)).approval).toContainText(
      m.settleApprovalDraftSignInMaySkip(),
    );
    await regionShot(card, test.info().outputPath("evidence", "admin-draft-card.png"));
    expect(github.readied()).toEqual([]);
    await pressKey(button, "Enter");
    await expect
      .poll(() => github.merges().map((merge) => ({ number: merge.number, sha: merge.sha })), {
        timeout: 30_000,
      })
      .toEqual([{ number: change.number, sha: repo.headSha }]);
    expect(github.readied()).toEqual([change.number]);
    expect(github.reviewRequests()).toEqual([]);
    await expect
      .poll(() => readSavedData(userDataDir, (db) => new TaskStore(db).get(taskId)?.status), {
        timeout: 20_000,
      })
      .toBe("done");
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-8759's approved plan, the captain's answer to its question 2: "a, but
// we should find a way to tell the user about the PR comments runbook". A
// reviewer's changes request, read while that runbook is off as a new home
// has it, names the reviewer on the card and tells the captain once that the
// runbook lets the crew answer review comments (pullReviews.test.ts owns
// that a second reading of the same request tells nothing more).
test("a changes request names its reviewer and tells the captain once about the Pull request comments runbook (INF-8759)", async () => {
  const { userDataDir, github, title } = await seedReviewedOffer("review-changes", {
    decision: "CHANGES_REQUESTED",
    changesBy: ["bob"],
  });
  const launched = await launchApp({ userDataDir, env: { ...github.env, ...SHORT_TICK } });
  try {
    const { page } = launched;
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    await expect(factsStrip(cardBody(page, title)).approval).toContainText(
      m.settleApprovalChangesBy({ who: "@bob" }),
      { timeout: 30_000 },
    );
    await expect(
      page.getByRole("button", { name: MERGE_WORDS.onceApproved, exact: true }),
    ).toBeVisible();
    const key = await taskKey(page, "Ship the reviewed pull request");
    await expandDock(page, "activity");
    await expect(
      noteLines(page, key).filter({ hasText: m.mergeReviewChangesRunbook({ who: "@bob" }) }),
    ).toHaveCount(1, { timeout: 20_000 });
    await regionShot(card, test.info().outputPath("evidence", "changes-requested-card.png"));
    await page.screenshot({ path: test.info().outputPath("evidence", "changes-runbook-told.png") });
    expect(github.merges()).toEqual([]);
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-8780 f1, the captain's answer: "Show Merge the pull request for such
// sign-ins; still merges at once". A sign-in GitHub lets merge past the
// review is offered the plain merge, told it may merge without the review,
// and its click merges at once; Activity says the review was skipped.
test("a sign-in GitHub lets skip the review sees Merge the pull request, and its click merges at once (INF-8780)", async () => {
  const { userDataDir, repo, github, change, title } = await seedReviewedOffer("review-admin", {
    decision: "REVIEW_REQUIRED",
    requested: [{ login: "alice" }],
    adminMayMerge: true,
  });
  const launched = await launchApp({ userDataDir, env: { ...github.env, ...SHORT_TICK } });
  try {
    const { page } = launched;
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    await expect(factsStrip(cardBody(page, title)).approval).toContainText(
      m.settleApprovalSignInMaySkip({ state: m.settleApprovalWaitsOn({ who: "@alice" }) }),
      { timeout: 30_000 },
    );
    const button = page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true });
    await expect(button).toBeVisible();
    await expect(page.getByRole("button", { name: MERGE_WORDS.onceApproved })).toHaveCount(0);
    await regionShot(card, test.info().outputPath("evidence", "admin-review-card.png"));
    // Read before the click: the merge closes the task.
    const key = await taskKey(page, "Ship the reviewed pull request");
    await pressKey(button, "Enter");
    await expect
      .poll(() => github.merges(), { timeout: 30_000 })
      .toEqual([
        {
          number: change.number,
          sha: repo.headSha,
          method: "squash",
          title: change.title,
          message: change.body,
        },
      ]);
    await expandDock(page, "activity");
    await expect(
      putInLine(page, key).filter({
        hasText: m.mergedChangeSkippedReview({
          change: `#${change.number}`,
          place: "GitHub",
          who: "@alice",
        }),
      }),
    ).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath("evidence", "admin-merged.png") });
  } finally {
    await launched.close();
    await github.close();
  }
});

test("a merge card for an adopted pull request merges that pull request and leaves the task open (INF-2744)", async () => {
  const userDataDir = scratchDir("infinitary-request-adopted-");
  const taskId = "adoptask";
  const repo = seedRepo(userDataDir, taskId);
  const github = await startGitHubStub();
  github.serveNumbered({
    number: 151,
    branch: ADOPTED_BRANCH,
    title: "feat: start the 0.1.20 upload",
    body: "Release notes only.",
    headSha: ADOPTED_HEAD,
  });
  github.setChecks([]);
  github.priorPullRequestWorkflows(true);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-pr",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: taskId,
    title: "Watch the release",
    status: "idle",
    repoId: "repo-pr",
    repoDir: repo.repoDir,
    worktreeDir: repo.worktreeDir,
    branch: repo.branch,
  });
  const review: MergeReview = {
    id: "mradopted0001",
    kind: "github",
    host: "github.com",
    owner: "o",
    name: "r",
    number: 151,
    headSha: ADOPTED_HEAD,
    base: "main",
    branch: ADOPTED_BRANCH,
    method: "squash",
    title: "feat: start the 0.1.20 upload",
    absentChecks: {
      headSha: ADOPTED_HEAD,
      evidence: "The workflow excludes the three release files, and this head has no check run.",
      localGate: "pnpm typecheck && pnpm check && pnpm lint:adherence passed at this version.",
    },
    at: Date.now(),
  };
  const title = "Merge the release pull request";
  seedReviewCard(
    db,
    taskId,
    review,
    title,
    "<p>Someone else opened pull request 151. Merging it starts the upload and leaves this task open.</p>",
  );
  db.close();

  const launched = await launchApp({ userDataDir, env: github.env });
  try {
    const { page } = launched;
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    expect(github.merges()).toEqual([]);
    expect(github.requests().some((request) => request.startsWith("PUT "))).toBe(false);
    await regionShot(card, test.info().outputPath("adopted-review.png"));
    await heroShot(launched.app, page, {
      region: card,
      anchors: [page.getByRole("button", { name: MERGE, exact: true })],
      name: "merge-a-pull-request-you-did-not-open",
      dir: test.info().outputPath("hero"),
    });
    const button = page.getByRole("button", { name: MERGE, exact: true });
    await pressKey(button, "Enter");
    await expectNoCard(page, title);
    await expect
      .poll(() => github.merges(), { timeout: 20_000 })
      .toEqual([
        {
          number: 151,
          sha: ADOPTED_HEAD,
          method: "squash",
          title: "feat: start the 0.1.20 upload",
          message: "",
        },
      ]);
    expect(github.requests().some((request) => request.startsWith("PATCH "))).toBe(false);
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), taskId))
      .toMatchObject({ status: "active" });
    expect(existsSync(repo.worktreeDir)).toBe(true);
    await expandDock(page, "activity");
    await regionShot(
      page.locator("[data-side-panel='activity']"),
      test.info().outputPath("adopted-task-stays.png"),
    );
  } finally {
    await launched.close();
    await github.close();
  }
});

test("a merge card for an adopted pull request waits while GitHub works out whether it can merge, then merges it (INF-2744)", async () => {
  // INF-457: the captain's two clicks on PR #94 were refused because GitHub,
  // just after main moved, answered mergeable null (state unknown) to the
  // click's one read, and clean to reads seconds later at the same head.
  const userDataDir = scratchDir("infinitary-request-undecided-");
  const taskId = "undecided";
  const repo = seedRepo(userDataDir, taskId);
  const github = await startGitHubStub();
  github.serveNumbered({
    number: 151,
    branch: ADOPTED_BRANCH,
    title: "feat: start the 0.1.20 upload",
    headSha: ADOPTED_HEAD,
    undecidedReads: 2,
  });
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-pr",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: taskId,
    title: "Watch the release",
    status: "idle",
    repoId: "repo-pr",
    repoDir: repo.repoDir,
    worktreeDir: repo.worktreeDir,
    branch: repo.branch,
  });
  const review: MergeReview = {
    id: "mrundecided01",
    kind: "github",
    host: "github.com",
    owner: "o",
    name: "r",
    number: 151,
    headSha: ADOPTED_HEAD,
    base: "main",
    branch: ADOPTED_BRANCH,
    method: "squash",
    title: "feat: start the 0.1.20 upload",
    at: Date.now(),
  };
  const title = "Merge the release pull request";
  seedReviewCard(
    db,
    taskId,
    review,
    title,
    "<p>Someone else opened pull request 151. Merging it starts the upload and leaves this task open.</p>",
  );
  db.close();

  const launched = await launchApp({ userDataDir, env: github.env });
  try {
    const { page } = launched;
    await expect(shownCard(page, title)).toBeVisible();
    const read = "GET /repos/o/r/pulls/151";
    expect(github.requests().filter((request) => request === read)).toEqual([]);
    await pressKey(page.getByRole("button", { name: MERGE, exact: true }), "Enter");
    await expectNoCard(page, title);
    await expect
      .poll(() => github.merges(), { timeout: 30_000 })
      .toEqual([
        {
          number: 151,
          sha: ADOPTED_HEAD,
          method: "squash",
          title: "feat: start the 0.1.20 upload",
          message: "",
        },
      ]);
    // Two undecided answers, then the clean one, and only then the merge.
    const requests = github.requests();
    const merge = requests.indexOf("PUT /repos/o/r/pulls/151/merge-async");
    expect(merge).toBeGreaterThan(0);
    expect(requests.slice(0, merge).filter((request) => request === read)).toHaveLength(3);
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), taskId))
      .toMatchObject({ status: "active" });
    await expandDock(page, "activity");
    await expect(taskLine(page, await taskKey(page, "Watch the release"), "note")).toBeVisible();
    await regionShot(
      page.locator("[data-side-panel='activity']"),
      test.info().outputPath("undecided-merged.png"),
    );
    await test.info().attach("undecided-merge", {
      body: requests.join("\n"),
      contentType: "text/plain",
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-2744, the captain's words: "a single task can request many merges - a
// request is just like calling a tool". One task holds two merge cards at
// once, its own pull request's and an adopted one's; each click merges its
// own pull request alone, and the task continues after both.
test("one task holds a merge card for each of two pull requests, and each click merges its own (INF-2744)", async () => {
  const userDataDir = scratchDir("infinitary-request-two-");
  const taskId = "twotask";
  const repo = seedRepo(userDataDir, taskId);
  const github = await startGitHubStub();
  const own = { number: 55, title: "feat: the crewmate's work", body: "The crewmate's work." };
  github.serveNumbered({ ...own, branch: repo.branch, headSha: repo.headSha });
  github.serveNumbered({
    number: 151,
    branch: ADOPTED_BRANCH,
    title: "feat: start the 0.1.20 upload",
    headSha: ADOPTED_HEAD,
  });
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-pr",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: taskId,
    title: "Ship the work and its release",
    status: "idle",
    repoId: "repo-pr",
    repoDir: repo.repoDir,
    worktreeDir: repo.worktreeDir,
    branch: repo.branch,
  });
  const at = Date.now();
  const ownReview: MergeReview = {
    id: "mrtwoown00001",
    kind: "github",
    host: "github.com",
    owner: "o",
    name: "r",
    number: own.number,
    headSha: repo.headSha,
    base: "main",
    branch: repo.branch,
    method: "squash",
    title: own.title,
    at,
  };
  const adoptedReview: MergeReview = {
    ...ownReview,
    id: "mrtwoadopted1",
    number: 151,
    headSha: ADOPTED_HEAD,
    branch: ADOPTED_BRANCH,
    title: "feat: start the 0.1.20 upload",
  };
  const reviews = [ownReview, adoptedReview];
  const ownTitle = "Merge the task's pull request";
  const adoptedTitle = "Merge the release pull request";
  seedReviewCard(db, taskId, ownReview, ownTitle, "<p>The task's own work.</p>", true, reviews);
  seedReviewCard(
    db,
    taskId,
    adoptedReview,
    adoptedTitle,
    "<p>Someone else opened pull request 151.</p>",
    false,
    reviews,
  );
  db.close();

  const launched = await launchApp({ userDataDir, env: github.env });
  try {
    const { page } = launched;
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.infinitary.cards.list()))
          .filter((card) => card.taskId === taskId)
          .map((card) => card.title)
          .sort(),
      )
      .toEqual([adoptedTitle, ownTitle].sort());
    expect(github.merges()).toEqual([]);
    for (const [title, number] of [
      [ownTitle, own.number],
      [adoptedTitle, 151],
    ] as const) {
      await showCard(page, title);
      const card = shownCard(page, title);
      await pressKey(card.getByRole("button", { name: MERGE, exact: true }), "Enter");
      await expectNoCard(page, title);
      await expect
        .poll(() => github.merges().map((merge) => merge.number), { timeout: 20_000 })
        .toContain(number);
    }
    expect(github.merges().map((merge) => merge.number)).toEqual([own.number, 151]);
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), taskId))
      .toMatchObject({ status: "active" });
    expect(existsSync(repo.worktreeDir)).toBe(true);
  } finally {
    await launched.close();
    await github.close();
  }
});

test("a merge that skips the branch rules is prepared by its crewmate, named on the card, and sent once on the captain's key", async () => {
  const userDataDir = scratchDir("infinitary-request-skip-");
  // A project on GitHub whose release pull request waits on a code owner's
  // review and has one failed check; the captain's account may skip both.
  const repoDir = join(userDataDir, "shipyard");
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString();
  mkdirSync(repoDir);
  git("init", "--initial-branch=main", repoDir);
  git("-C", repoDir, "config", "user.name", "Test");
  git("-C", repoDir, "config", "user.email", "test@localhost");
  git("-C", repoDir, "commit", "--allow-empty", "-m", "init");
  const github = await startGitHubStub();
  github.serveNumbered({ ...SKIP_RULES_PULL, mergeableState: "blocked" });
  github.setChecks([{ name: SKIP_RULES_FAILED_CHECK, status: "completed", conclusion: "failure" }]);
  const rules = [
    { type: "deletion" },
    { type: "non_fast_forward" },
    { type: "pull_request", parameters: { allowed_merge_methods: ["squash"] } },
    { type: "required_status_checks" },
  ];
  github.setRulesets([{ id: 17860669, name: "main", bypass: "always", rules }]);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-shipyard",
    path: repoDir,
    name: "shipyard",
    setupKind: "clone",
    origin: "https://github.com/octo/shipyard.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();

  const launched = await launchApp({
    scenarios: [skipRules],
    withMockProvider: true,
    userDataDir,
    env: github.env,
  });
  try {
    const { page } = launched;
    const title = `shipyard ${SKIP_RULES_MERGE_MARKER}`;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    const card = shownCard(page, SKIP_RULES_CARD_TITLE);
    await expect(card).toBeVisible({ timeout: 45_000 });
    // The host drew what the click does: every rule that can hold the merge
    // and the failed check, never the rules that only guard the branch.
    const strip = cardBody(page, SKIP_RULES_CARD_TITLE).locator('[data-inf-call="merge"]');
    const named = rules.flatMap((rule) => mergeRuleWords(rule.type) ?? []);
    await expect(strip.locator('[data-inf-skip="rule"]')).toHaveCount(named.length);
    for (const words of named) await expect(strip).toContainText(words);
    await expect(strip.locator('[data-inf-skip="check"]')).toHaveCount(1);
    await expect(strip.locator('[data-inf-skip="check"]')).toContainText(SKIP_RULES_FAILED_CHECK);
    expect(github.asyncMerges()).toEqual([]);
    expect(github.requests().some((request) => request.startsWith("PUT "))).toBe(false);
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence) {
      // A crewmate's evidence run, and the change's hero pair (docs/testing.md "A hero picture"),
      // in a window tall enough to show the whole strip.
      await resizeWindow(launched.app, page, { width: 1100, height: 860 });
      await regionShot(card, join(evidence, "skip-rules-card.png"));
      await heroShot(launched.app, page, {
        region: card,
        anchors: [page.getByRole("button", { name: SKIP_RULES_MERGE_WORDS, exact: true })],
        name: "merge-past-branch-rules",
      });
    }
    await pressKey(
      page.getByRole("button", { name: SKIP_RULES_MERGE_WORDS, exact: true }),
      "Enter",
    );
    await expectNoCard(page, SKIP_RULES_CARD_TITLE);
    // Once after it: the asynchronous merge that skips the rules, squash, at
    // the version the crewmate read, and never the ordinary merge.
    const once = [
      {
        number: SKIP_RULES_PULL.number,
        sha: SKIP_RULES_PULL.headSha,
        method: "squash",
        action: "direct_merge",
        bypass: true,
        title: SKIP_RULES_PULL.title,
        message: "",
      },
    ];
    await expect.poll(() => github.asyncMerges(), { timeout: 20_000 }).toEqual(once);
    expect(github.merges()).toEqual([]);
    // The crewmate hears it once and asks again with the same review: the
    // revised card is refused and nothing is sent a second time.
    let id = "";
    await expect
      .poll(
        async () => {
          const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
            (row) => row.title === title,
          );
          id = task?.id ?? "";
          const detail = id
            ? await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)
            : undefined;
          return detail?.outcome ?? "";
        },
        { timeout: 45_000 },
      )
      .toMatch(new RegExp(`${SKIP_RULES_ASKING_AGAIN} Card refused[^\\n]*${NEVER_SENT_AGAIN}`));
    expect(github.asyncMerges()).toEqual(once);
    // The adopted pull request merged; the task stays open with its working copy.
    await expect
      .poll(() => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))
      .toMatchObject({ status: "active" });
    const transcript = `${github.requests().join("\n")}\n\nAsync merges:\n${JSON.stringify(github.asyncMerges(), null, 2)}`;
    await test.info().attach("skip-rules-merge", { body: transcript, contentType: "text/plain" });
    if (evidence) writeFileSync(join(evidence, "skip-rules-merge.txt"), transcript);
  } finally {
    await launched.close();
    await github.close();
  }
});

// Accepted contributor plan A. Real git owns the contribution; a local host
// serves the fork's source and successful checks. A scripted crewmate reads
// its code before check_change and emits a merge card. Enter merges only
// that head, as its own pull request: the batched project's rules allow no
// merge commit, so the outside pull request cannot join its batch
// (INF-7279's approved plan; docs/forge.md, "An outside pull request in a
// batch"). No real account, contributed package scripts or shared host
// changes are involved.
test("a crewmate reads a fork and the captain's keyboard merge merges its reviewed version", async () => {
  const userDataDir = scratchDir("infinitary-contributor-review-");
  const repo = seedRepo(userDataDir, "forkfixture");
  execFileSync("git", ["-C", repo.repoDir, "branch", "contribution", repo.headSha]);
  const github = await startGitHubStub();
  github.serveNumbered({
    number: CONTRIBUTOR_PULL,
    branch: "contribution",
    title: "fix: read the meter on time",
    body: "The contributor's explanation stays here.",
    headSha: repo.headSha,
    headRepo: "contributor/r",
    headRepoId: 912,
  });
  github.setChecks([{ name: "build", status: "completed", conclusion: "success" }]);
  github.setMergeButtons({ squash: true, merge: false, rebase: true });
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-forks",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const demo = await startDemo({
    userDataDir,
    withMockProvider: true,
    scenarios: [contributorReview],
    env: github.env,
    size: { width: 1280, height: 800 },
  });
  const launched = demo.launched;
  try {
    const { page } = launched;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} r ${CONTRIBUTOR_REVIEW_MARKER}`);
    await input.press("Enter");
    const card = shownCard(page, CONTRIBUTOR_REVIEW_TITLE);
    await expect(card).toBeVisible({ timeout: 45_000 });
    expect(github.merges()).toEqual([]);
    await regionShot(card, test.info().outputPath("contributor-review.png"));
    await demo.record("Merge the reviewed fork", "window", async () => {
      await demo.step(async () => {
        await pressKey(page.getByRole("button", { name: MERGE, exact: true }), "Enter");
        await expect
          .poll(() => github.merges(), { timeout: 30_000 })
          .toEqual([
            expect.objectContaining({
              number: CONTRIBUTOR_PULL,
              sha: repo.headSha,
              method: "squash",
            }),
          ]);
        await expectNoCard(page, CONTRIBUTOR_REVIEW_TITLE);
      });
    });
    await demo.finish({
      dir: test.info().outputPath("demo"),
      name: "reviewed-fork-merges",
      format: "mp4",
    });
    // The batch check belongs to a batch pull request: the app writes no
    // status on a contributor's version.
    expect(github.statuses(repo.headSha)).toEqual([]);
    const requests = github.requests();
    expect(
      requests.some((request) => request.startsWith(`GET /repos/o/r/pulls/${CONTRIBUTOR_PULL}`)),
    ).toBe(true);
    expect(requests.some((request) => request.startsWith("PATCH "))).toBe(false);
    await test.info().attach("fork-review-merge", {
      body: JSON.stringify(
        { requests, merges: github.merges(), statuses: github.statuses(repo.headSha) },
        null,
        2,
      ),
      contentType: "application/json",
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-7279's approved plan, for the captain's question "is there a way to
// make outside prs join my batches, but we don't end up losing attribution
// and crediting the contributor": on a batched GitHub project whose rules
// allow a merge commit, the click on a reviewed outside pull request sends
// one approving review at that version and puts it in line; the batch
// carries the contributor's own commit unchanged as the second parent of
// one merge commit, merges with a merge commit, and leaves the outside pull
// request to GitHub to read merged, never closing it with a note. Real git
// owns the contribution, its pull request ref and the app's combine; a local
// host serves the project, the fork's pull request and the batch's checks.
// Both merge cards a fork review may show put it in line: the card naming
// its review and the saved-story card, whose approval names the review only
// by its pull request.
for (const card of ["review", "story"] as const) {
  test(`a reviewed outside pull request joins the next batch from its ${card} card, approved once, with its author's commit unchanged, and its task closes merged`, async () => {
    test.setTimeout(3 * 60_000);
    const userDataDir = scratchDir(`infinitary-outside-batch-${card}-`);
    const repo = seedRepo(userDataDir, "outsidebatch");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo.repoDir, ...args], { stdio: "pipe" })
        .toString()
        .trim();
    // e2e-fixture: input -- The contributor's own commit, which the batch must carry unchanged.
    git("switch", "--quiet", "-c", "contribution", "main");
    writeFileSync(join(repo.repoDir, "meter.txt"), "The meter reads on time.\n");
    git("add", "meter.txt");
    git(
      "-c",
      "user.name=Lin Contributor",
      "-c",
      "user.email=lin@example.org",
      "commit",
      "-m",
      "fix: read the meter on time",
    );
    const contributed = git("rev-parse", "HEAD");
    git("switch", "--quiet", "main");
    // GitHub keeps a fork's pull request in the project as this ref.
    git("update-ref", `refs/pull/${CONTRIBUTOR_PULL}/head`, contributed);
    const github = await startGitHubStub();
    github.headOf((branch) => git("rev-parse", `refs/heads/${branch}`));
    github.onPutIn((sha) => {
      git("merge", "--ff-only", sha);
    });
    github.serveNumbered({
      number: CONTRIBUTOR_PULL,
      branch: "contribution",
      title: "fix: read the meter on time",
      body: "The contributor's explanation stays here.",
      headSha: contributed,
      headRepo: "contributor/r",
      headRepoId: 912,
    });
    const passed = [{ name: "build", status: "completed", conclusion: "success" }];
    github.setChecks(passed);
    github.setOpenedChecks(passed);
    seedGitHubSignIn(userDataDir);
    const db = openDatabase(userDataDir);
    seedProject(db, {
      id: "repo-forks",
      path: repo.repoDir,
      name: "r",
      setupKind: "clone",
      origin: "https://github.com/o/r.git",
      runsOn: null,
      delivery: "queue-pr",
      rigor: "quick",
    });
    seedHostedOrigins(db, userDataDir);
    db.close();
    const launched = await launchApp({
      withMockProvider: true,
      scenarios: [
        card === "review"
          ? contributorReviewAfter("close")
          : contributorStory(CONTRIBUTOR_PULL, "close"),
      ],
      userDataDir,
      env: { ...github.env, ...SHORT_TICK },
    });
    try {
      const { page } = launched;
      const input = promptInput(page);
      const marker = card === "review" ? CONTRIBUTOR_REVIEW_MARKER : CONTRIBUTOR_STORY_MARKER;
      await input.fill(`${SPAWN_PROMPT_MARKER} r ${marker}`);
      await input.press("Enter");
      const shown = shownCard(
        page,
        card === "review" ? CONTRIBUTOR_REVIEW_TITLE : CONTRIBUTOR_STORY_TITLE,
      );
      await expect(shown).toBeVisible({ timeout: 45_000 });
      expect(github.reviews()).toEqual([]);
      const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find((row) =>
        row.title.includes(marker),
      );
      if (!task) throw new Error("The review task was not recorded");
      // The saved-story card's story is the crew's one comment; the batch adds none.
      const comments = github.commentsOn(CONTRIBUTOR_PULL);
      await regionShot(shown, test.info().outputPath("evidence", `outside-batch-${card}-card.png`));
      await pressKey(page.getByRole("button", { name: MERGE_WORDS.batch, exact: true }), "Enter");
      await expect
        .poll(() => github.reviews(), { timeout: 30_000 })
        .toEqual([
          { number: CONTRIBUTOR_PULL, body: { commit_id: contributed, event: "APPROVE" } },
        ]);
      await expect
        .poll(() => github.merges().map((merge) => merge.method), { timeout: 90_000 })
        .toEqual(["merge"]);
      const [batch] = github.merges();
      if (!batch) throw new Error("The batch did not merge");
      expect(batch.number).not.toBe(CONTRIBUTOR_PULL);
      // The default branch holds one merge commit whose second parent is the contributor's own commit.
      const tip = git("rev-parse", "main");
      expect(git("rev-parse", `${tip}^2`)).toBe(contributed);
      expect(git("log", "-1", "--format=%an|%s", contributed)).toBe(
        "Lin Contributor|fix: read the meter on time",
      );
      expect(git("log", "-1", "--format=%B", tip)).toContain(
        `Infinitary-Outside-Pull-Request: contributor/r#${CONTRIBUTOR_PULL}`,
      );
      // GitHub reads the outside pull request merged; the app neither closes nor comments on it.
      const requests = github.requests();
      expect(requests).not.toContain(`PATCH /repos/o/r/pulls/${CONTRIBUTOR_PULL}`);
      expect(requests).not.toContain(`PUT /repos/o/r/pulls/${CONTRIBUTOR_PULL}/merge`);
      expect(github.commentsOn(CONTRIBUTOR_PULL)).toEqual(comments);
      expect(github.reviews()).toHaveLength(1);
      // The review task's kept approval reads the batch's receipt and closes the task as merged.
      await expect
        .poll(
          () =>
            readSavedData(userDataDir, (db) => {
              const record = new TaskStore(db).get(task.id);
              return record && { status: record.status, closedReason: record.closedReason };
            }),
          { timeout: 60_000 },
        )
        .toEqual({ status: "done", closedReason: "merged" });
      await test.info().attach(`outside-pull-request-batch-${card}`, {
        body: JSON.stringify(
          {
            requests,
            merges: github.merges(),
            reviews: github.reviews(),
            main: git("log", "--format=%H %P|%an|%s", "-3", "main"),
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
    } finally {
      await launched.close();
      await github.close();
    }
  });
}

// Careful proof for accepted piece A and the captain's title choice. Each
// case runs the actual app, git, publisher, forge and saved approval against
// one private HTTP stand-in. Real host permissions/events remain INF-3569's
// declared gap. The result is the retained comment, original request text,
// merged head and squash payload, not a claim about a real model's judgment.
for (const kind of ["github", "gitlab"] as const) {
  test(`${kind}: the app publishes a fork story and merges the fork's version under the story's title`, async () => {
    const userDataDir = scratchDir("infinitary-contributor-story-");
    const repoDir = join(userDataDir, "meterlab");
    const bare = join(userDataDir, "host.git");
    const git = (...args: string[]) =>
      execFileSync("git", args, { stdio: "pipe" }).toString().trim();
    const host = kind === "github" ? "github.com" : "gitlab.com";
    const fullName = kind === "github" ? "o/r" : GITLAB_STUB_PROJECT;
    const origin = `https://${host}/${fullName}.git`;
    git("init", "--initial-branch=main", repoDir);
    git("-C", repoDir, "config", "user.name", "Test");
    git("-C", repoDir, "config", "user.email", "test@localhost");
    git("-C", repoDir, "config", "commit.gpgsign", "false");
    git("-C", repoDir, "config", "core.hooksPath", "/dev/null");
    git("-C", repoDir, "commit", "--allow-empty", "-m", "chore: seed the meter");
    git("-C", repoDir, "switch", "-c", "contribution");
    // e2e-fixture: input -- The contributor's actual commit is read by the scripted reviewer.
    writeFileSync(join(repoDir, "meter.txt"), "The meter reads on time.\n");
    git("-C", repoDir, "add", "meter.txt");
    git("-C", repoDir, "commit", "-m", "fix: keep the meter reading current");
    const head = git("-C", repoDir, "rev-parse", "HEAD");
    git("-C", repoDir, "switch", "main");
    git("init", "--bare", "--initial-branch=main", bare);
    git("-C", repoDir, "remote", "add", "origin", origin);
    git("-C", repoDir, "config", `url.${bare}.insteadOf`, origin);
    git("-C", repoDir, "push", "origin", "main", "contribution");
    git("-C", repoDir, "fetch", "origin");
    const github = kind === "github" ? await startGitHubStub() : undefined;
    const gitlab = kind === "gitlab" ? await startGitLabStub(host) : undefined;
    const stub = github ?? gitlab;
    if (!stub) throw new Error("The proof needs its isolated host");
    stub.headOf((branch) => git("-C", bare, "rev-parse", `refs/heads/${branch}`));
    const original = {
      title: "Fix typo",
      description: "The contributor's original explanation stays here.",
    };
    let number = CONTRIBUTOR_PULL;
    if (github) {
      github.serveNumbered({
        number,
        branch: "contribution",
        title: original.title,
        body: original.description,
        headSha: head,
        headRepo: "contributor/r",
        headRepoId: 99,
      });
      github.setChecks([{ name: "build", status: "completed", conclusion: "success" }]);
      // A project allowing no merge commit merges an outside pull request alone, as this proof's.
      github.setMergeButtons({ squash: true, merge: false, rebase: true });
      seedGitHubSignIn(userDataDir);
    }
    if (gitlab) {
      number = gitlab.openMergeRequest({
        branch: "contribution",
        title: original.title,
        description: original.description,
        sourceProjectId: 99,
      });
      gitlab.protectMedia(true);
      seedGitLabSignIn(userDataDir, host);
    }
    const db = openDatabase(userDataDir);
    seedProject(db, {
      id: "repo-contributor",
      path: repoDir,
      name: "meterlab",
      setupKind: "clone",
      origin,
      runsOn: null,
      delivery: "queue-pr",
      rigor: "quick",
    });
    seedHostedOrigins(db, userDataDir);
    db.close();
    const scenario = contributorStory(number);
    const demo = await startDemo({
      userDataDir,
      withMockProvider: true,
      scenarios: [scenario],
      env: stub.env,
      size: { width: 1280, height: 1000 },
    });
    const launched = demo.launched;
    try {
      const { page } = launched;
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${CONTRIBUTOR_STORY_MARKER}`);
      await input.press("Enter");
      const card = shownCard(page, CONTRIBUTOR_STORY_TITLE);
      await expect(card).toBeVisible({ timeout: 45_000 });
      const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find((task) =>
        task.title.includes(CONTRIBUTOR_STORY_MARKER),
      );
      if (!task) throw new Error("The proof task was not recorded");
      const approval = () =>
        readSavedData(
          userDataDir,
          (db) => new TaskStore(db).get(task.id)?.delivery?.mergeAuthorization,
        );
      const comments = () => stub.comments(number);
      const text = () => stub.requestText(number);
      const keepProof = () =>
        test.info().attach(`${kind}-contributor-story-proof`, {
          body: JSON.stringify(
            {
              kind,
              request: number,
              head,
              original,
              after: text(),
              comments: comments(),
              approval: approval(),
              merges: stub.merges(),
              requests: stub.requests(),
            },
            null,
            2,
          ),
          contentType: "application/json",
        });
      expect(text()).toEqual(original);
      expect(comments()).toHaveLength(1);
      expect(comments()[0]?.body).toContain(
        `# ${presentationMarkdownText(CONTRIBUTOR_STORY_TITLE)}`,
      );
      expect(stub.merges()).toEqual([]);
      expect(approval()).toBeUndefined();
      await regionShot(card, test.info().outputPath(`${kind}-contributor-story.png`));
      await demo.record("Merge the contributor's story", "window", async () => {
        await demo.step(async () => {
          await pressKey(page.getByRole("button", { name: MERGE, exact: true }), "Enter");
          // The merge itself is the completion signal, never a clock: the
          // fork's version merges as its own pull request at the click.
          try {
            await expect.poll(() => stub.merges(), { timeout: 30_000 }).toHaveLength(1);
          } catch (error) {
            await keepProof();
            throw error;
          }
          await expectNoCard(page, CONTRIBUTOR_STORY_TITLE);
        });
      });
      await demo.finish({
        dir: test.info().outputPath("demo"),
        name: `${kind}-contributor-story`,
        format: "mp4",
      });
      await expect.poll(approval).toMatchObject({ status: "consumed", receipt: { head } });
      const summary = presentationCommitMessage(MOCK_GITHUB_STORY);
      if (github)
        expect(github.merges()).toEqual([
          {
            number,
            sha: head,
            method: "squash",
            title: CONTRIBUTOR_STORY_TITLE,
            message: summary,
          },
        ]);
      if (gitlab)
        expect(gitlab.merges()).toEqual([
          {
            iid: number,
            sha: head,
            squash: true,
            message: `${CONTRIBUTOR_STORY_TITLE}\n\n${summary}`,
          },
        ]);
      expect(text()).toEqual(original);
      expect(comments()).toHaveLength(1);
      const requests = stub.requests();
      const nativeWrite =
        kind === "github"
          ? `PATCH /repos/${fullName}/pulls/${number}`
          : `PUT /api/v4/projects/${encodeURIComponent(fullName)}/merge_requests/${number}`;
      expect(requests).not.toContain(nativeWrite);
      await keepProof();
    } finally {
      await launched.close();
      await stub.close();
    }
  });
}
