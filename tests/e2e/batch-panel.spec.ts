import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import * as words from "../../resources/runbooks/batches/panel/messages.generated";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { BATCH_HOLD_WORDS } from "../../src/renderer/src/settings/projectsWords";
import type { BatchRecord } from "../../src/shared/batches";
import * as m from "../../src/shared/i18n/messages.generated";
import { panelCommandId } from "../../src/shared/keyboard";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { panelBody } from "./frames";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { leaveSettings } from "./handoverCards";
import { launchApp, SHORT_TICK } from "./launch";
import { pressPointer, resizeWindow } from "./layout";
import { panelHeaderButton, shownPanelCardBody } from "./panelCards";
import { heroShot, regionShot, windowShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { nowRow, openGroup, recordCard } from "./rails";
import { settingsSection } from "./settings";
import { minimizeForLegacyView, shownCard, stageAtRest } from "./stack";
import {
  commandSearch,
  focusOn,
  pressKey,
  pressKeyTakingFrame,
  pressWindowKey,
  runFromSearch,
} from "./windowKeys";

/**
 * The Batches panel (docs/forge.md, "The Batches panel"), the captain's ask
 * for a panel on the Batched pull requests runbook, "similar to my rolling
 * alpha panel but only scoped to batched PRs", built from the approved plan.
 *
 * - Promised result: while the runbook is on, the right rail shows the
 *   project's held batch with who has it, the change waiting and the change
 *   left out, and a closed Last day; by keys alone the arrows move through
 *   it, Enter on Open in Settings opens the held batch in Settings →
 *   Projects, and command search's Show your batches puts up the details
 *   card with the failed check, the members and the batch that merged in
 *   the last day, where Enter on a member opens its task.
 * - Data: a batched project whose saved record holds an open batch held on
 *   a failed check, a change in line, a change left out and a batch that
 *   merged two hours ago, written through the registry's own writer before
 *   the launch, with each change's task seeded; a disposable GitHub serves
 *   the batch's pull request at the held version and its failed check.
 * - Completion signal: the panel's rows as drawn, the Settings section
 *   holding the held batch with focus inside it, the details card's rows and
 *   table row, and the task record card of the member pressed there.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */

const PANEL = "batches-panel";
const REPO = "repo-meterlab";
const HEAD = "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6";
const BRANCH = "infinitary-batch/7c41";
const FAILED = [
  { name: "build", status: "completed", conclusion: "success" },
  { name: "unit-tests", status: "completed", conclusion: "failure" },
];
const PASSED = [
  { name: "build", status: "completed", conclusion: "success" },
  { name: "unit-tests", status: "completed", conclusion: "success" },
];

const CHANGES = {
  parser: "fix(parser): read dates with a time zone",
  export: "feat(export): add a CSV export",
  legend: "fix(chart): keep the legend inside the chart",
  axis: "fix(chart): label the time axis in local time",
} as const;
type Change = keyof typeof CHANGES;
/** Each change's approved version. */
const HEADS: Record<Change, string> = {
  parser: "1111111111111111111111111111111111111111",
  export: "2222222222222222222222222222222222222222",
  legend: "3333333333333333333333333333333333333333",
  axis: "4444444444444444444444444444444444444444",
};

/** The held batch's fix and the commit its checks run at before approval. */
const FIX_HEAD = "5555555555555555555555555555555555555555";
const TRIAL_HEAD = "6666666666666666666666666666666666666666";
const RUNNING = [{ name: "unit-tests", status: "in_progress", conclusion: null }];

/** The latest report line of the held batch's repair, as the board keeps it. */
const REPAIR_REPORT = "The parser change breaks the date tests; a fix is on its branch.";

/** The panel on its rail. */
function batchesPanel(page: Page) {
  return page.locator(`[data-side-panel="${PANEL}"]`);
}

/**
 * A batched project whose saved record holds batch #31 of two changes held on
 * a failed check, a change in line, a change left out and a batch that merged
 * two hours ago, each change's task seeded, and with `repair` a task recorded
 * as the hold's repair: `working` waits on a rerun it asked for, which the app
 * watches, and `stopped` is idle with nothing watched; launched against a disposable GitHub serving the
 * batch's pull request and its failed check. With `trial`, that repair
 * declared its change the hold's fix and the batch's checks run with it
 * before approval (`OpenBatch.trial`): the pull request sits at that run's
 * commit, its checks still running.
 */
async function launchHeld({
  repair,
  trial = false,
  refusal,
  passed,
}: {
  repair: false | "working" | "stopped";
  trial?: boolean;
  refusal?: { kind: "fix" | "member"; reason: string; notCarried?: boolean };
  /** The checks a rerun declaration at the held version names. */
  passed?: string[];
}) {
  const userDataDir = scratchDir("infinitary-batch-panel-");
  const { repoDir } = seedRepo(userDataDir);
  const github = await startGitHubStub();
  github.serveNumbered({
    number: 31,
    branch: BRANCH,
    title: "Batch of 2 changes",
    headSha: trial ? TRIAL_HEAD : HEAD,
  });
  github.setChecks(trial ? RUNNING : refusal?.notCarried ? PASSED : FAILED);
  seedGitHubSignIn(userDataDir);

  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const now = Date.now();
  const keys = {} as Record<Change, string> & { repair?: string };
  for (const id of Object.keys(CHANGES) as Change[]) {
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: CHANGES[id],
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // The captain's merge click kept each change's approval at its version, as the
    // batch's members and the change in line carry it; the left-out one's is spent.
    if (id !== "axis")
      seedDelivery(tasks, `t-${id}`, {
        mergeAuthorization: {
          version: 1,
          id: `approval-${id}`,
          generation: 1,
          issuer: "captain",
          at: now - 3 * 60 * 60_000,
          card: { id: `card-${id}`, offerId: `offer-${id}`, actionId: "merge" },
          target: {
            repoId: REPO,
            host: "github.com",
            owner: "o",
            name: "meterlab",
            branch: `inf/${id}`,
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead: HEADS[id],
          lineage: [],
          proceedWithOpen: false,
          status: "standing",
        },
      });
  }
  const repairCopy = join(userDataDir, "worktrees", "t-repair");
  if (repair) {
    mkdirSync(repairCopy, { recursive: true });
    keys.repair = seedTask(tasks, {
      id: "t-repair",
      title: "Repair the held batch",
      repoId: REPO,
      repoDir,
      branch: "inf/repair",
      status: "idle",
      startPolicy: "on-request",
      outcome: REPAIR_REPORT,
      // A crewmate without its working copy is put back to open at launch.
      worktreeDir: repairCopy,
    }).key;
    if (refusal?.notCarried)
      seedDelivery(tasks, "t-repair", {
        mergeAuthorization: {
          version: 1,
          id: "approval-repair",
          generation: 1,
          issuer: "captain",
          at: now - 2 * 60_000,
          card: { id: "card-repair", offerId: "offer-repair", actionId: "merge" },
          target: {
            repoId: REPO,
            host: "github.com",
            owner: "o",
            name: "meterlab",
            branch: "inf/repair",
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead: FIX_HEAD,
          lineage: [],
          proceedWithOpen: false,
          status: "standing",
        },
      });
  }
  // The rerun it asked for, which the app watches; the next read is past the journey's end.
  if (repair === "working")
    seedDelivery(tasks, "t-repair", {
      headSha: HEAD,
      runWatches: [
        {
          runId: 51,
          name: "unit-tests",
          attempt: 2,
          since: now - 2 * 60_000,
          nextAt: now + 60 * 60_000,
        },
      ],
    });
  const change = (id: Change) => ({
    taskId: `t-${id}`,
    branch: `inf/${id}`,
    head: HEADS[id],
    title: CHANGES[id],
    body: "",
    at: now - 3 * 60 * 60_000,
  });
  const record: BatchRecord = {
    line: [change("legend")],
    open: {
      branch: BRANCH,
      base: "0000000000000000000000000000000000000000",
      head: HEAD,
      since: now - 50 * 60_000,
      number: 31,
      url: "https://github.com/o/meterlab/pull/31",
      members: [
        { ...change("parser"), commit: "a".repeat(40) },
        { ...change("export"), commit: HEAD },
        ...(refusal?.notCarried
          ? [
              {
                taskId: "t-repair",
                branch: "inf/repair",
                head: FIX_HEAD,
                title: "Repair the held batch",
                body: "",
                at: now - 2 * 60_000,
                heldBase: HEAD,
                commit: HEAD,
              },
            ]
          : []),
      ],
      hold: refusal?.notCarried
        ? { reason: "checks", head: HEAD, checks: [], detail: refusal.reason, at: now - 4 * 60_000 }
        : { reason: "checks", head: HEAD, checks: ["unit-tests"], at: now - 4 * 60_000 },
      holds: 1,
      ...(repair ? { repair: "t-repair" } : {}),
    },
    repairSet: {
      held: [HEAD],
      members: [
        {
          taskId: "t-parser",
          head: HEADS.parser,
          ...(refusal?.kind === "member"
            ? {
                refusal: {
                  head: HEADS.parser,
                  reason: refusal.reason,
                  at: now - 60_000,
                  cause: "approval" as const,
                },
              }
            : {}),
        },
        { taskId: "t-export", head: HEADS.export },
      ],
      sentBack: [],
      fixes:
        trial || refusal?.kind === "fix"
          ? [
              {
                taskId: "t-repair",
                ...(trial
                  ? {
                      trial: {
                        task: "t-repair",
                        version: FIX_HEAD,
                        head: TRIAL_HEAD,
                        base: "0000000000000000000000000000000000000000",
                        members: [
                          { ...change("parser"), commit: "a".repeat(40) },
                          { ...change("export"), commit: HEAD },
                          {
                            taskId: "t-repair",
                            branch: "inf/repair",
                            head: FIX_HEAD,
                            title: "Repair the held batch",
                            body: "",
                            at: now - 2 * 60_000,
                            heldBase: HEAD,
                            commit: TRIAL_HEAD,
                          },
                        ],
                        at: now - 2 * 60_000,
                      },
                    }
                  : {}),
                ...(refusal?.kind === "fix"
                  ? {
                      refusal: {
                        head: FIX_HEAD,
                        reason: refusal.reason,
                        at: now - 60_000,
                        cause: "combine" as const,
                      },
                    }
                  : {}),
              },
            ]
          : [],
      ...(passed ? { passed: { head: HEAD, checks: passed } } : {}),
    },
    receipts: [],
    leftOut: [
      {
        taskId: "t-axis",
        head: HEADS.axis,
        reason: "it no longer combines with the default branch",
        at: now - 30 * 60_000,
      },
    ],
    finished: [
      {
        number: 30,
        url: "https://github.com/o/meterlab/pull/30",
        formed: now - 3 * 60 * 60_000,
        ended: now - 2 * 60 * 60_000,
        outcome: "merged",
        members: [{ taskId: "t-parser", title: "an earlier change" }],
        holds: 0,
      },
    ],
  };
  new RepoRegistry(db, userDataDir).recordBatch(REPO, record);
  db.close();

  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys };
}

test("the Batches panel shows a held batch, its line and its last day, and points from each by keys", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys } = await launchHeld({ repair: false });
  const { app, page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);

    await test.step("collapsed, its header says what it holds; open, it shows each group", async () => {
      if ((await panel.getAttribute("data-side-panel-collapsed")) !== null) {
        await expect(panel).toContainText(words.batchesPanelWaitingCount({ count: 1 }));
        await expect(panel).toContainText(words.batchesPanelLeftOutCount({ count: 1 }));
        await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
      }
      await expect(panel).not.toHaveAttribute("data-side-panel-collapsed", "");
      await expect(body.locator("[data-batches-open]")).toContainText(
        words.batchesPanelBatchTitle({ number: "31", count: 2 }),
      );
      // Held, not checking; how many minutes depends on when the launch finished. The row's
      // trailing datum keeps only the minutes, so its name carries the held state.
      await expect(
        body.getByRole("button", {
          name: `${words.batchesPanelBatchTitle({ number: "31", count: 2 })} · ${words.batchesPanelHeld({ duration: "" }).trim()}`,
        }),
      ).toBeVisible();
      // No repair is recorded, so the panel says no one has the hold yet and leads with Try again
      // and its effect line.
      await expect(body.locator('[data-batches-who="none"]')).toHaveText(
        words.batchesPanelWhoNone(),
      );
      await expect(body.locator("[data-batches-try-again-effect]")).toHaveText(
        words.batchesPanelTryAgainEffect(),
      );
      await expect(body.locator("[data-batches-line]")).toContainText(
        words.batchesPanelWaiting({ count: 1 }),
      );
      await expect(body.locator('[data-batches-left-out="t-axis"]')).toContainText(keys.axis);
      // The Last day starts closed.
      await expect(body.locator("[data-batches-finished]")).toHaveCount(0);
    });

    await test.step("the arrows move through it, from the batch to the waiting row", async () => {
      const first = body.locator('[data-batches-stop="open:repo-meterlab"] button');
      await focusOn(first);
      await pressKey(first, "ArrowDown");
      // With no one answering the hold, Try again leads, ahead of Open in Settings.
      const tryAgain = body.locator('[data-batches-stop="try-again:repo-meterlab"]');
      await expect(tryAgain).toBeFocused();
      await pressKey(tryAgain, "ArrowDown");
      const answer = body.locator('[data-batches-stop="answer:repo-meterlab"]');
      await expect(answer).toBeFocused();
      // The batch's members are the details card's, so the next stop is the waiting row.
      await pressKey(answer, "ArrowDown");
      await expect(
        body.locator('[data-batches-stop="line:repo-meterlab"] button').first(),
      ).toBeFocused();
    });

    await test.step("Enter on Open in Settings opens the held batch in Settings → Projects", async () => {
      const answer = body.locator('[data-batches-stop="answer:repo-meterlab"]');
      await pressKeyTakingFrame(answer, "Enter");
      const projects = settingsSection(page, "projects");
      const held = projects.locator(`[data-batch-hold="${REPO}"]`);
      await expect(held).toBeVisible();
      await expect
        .poll(() => held.evaluate((node) => node.contains(node.ownerDocument.activeElement)))
        .toBe(true);
      // With no repair at work, Try again and Send back lead, unfolded, and no refusal line shows.
      await expect(held).toHaveAttribute("data-batch-hold-state", "none");
      await expect(held.locator("[data-batch-hold-answers]")).toHaveCount(0);
      await expect(held.locator("[data-batch-hold-refusal]")).toHaveCount(0);
      await expect(held.getByRole("button", { name: BATCH_HOLD_WORDS.tryAgain })).toBeVisible();
      await leaveSettings(page);
    });

    await test.step("Show your batches puts up the details card, where Enter on a member opens its task", async () => {
      await runFromSearch(app, page, panelCommandId(PANEL, "open"));
      const card = shownPanelCardBody(page, PANEL, "details");
      const open = card.locator("[data-batches-details-open]");
      await expect(open).toContainText(words.batchesPanelFailedNames({ names: "unit-tests" }));
      // The host's own reading of the batch's checks, once the app's pass read it.
      // Every word before the read time, which depends on when the pass ran.
      await expect(open).toContainText(
        words
          .batchesPanelChecksFull({ passed: "1", failed: "1", running: "0", time: "@" })
          .split("@")[0] as string,
      );
      await expect(card.locator('[data-batches-finished-row="30"]')).toContainText(
        words.batchesPanelMergedNumber({ number: "30" }),
      );
      await expect(card.locator("[data-batches-details-line]")).toContainText(keys.legend);
      const member = card.locator('[data-batches-stop="member:t-parser"]');
      await expect(member).toHaveText(keys.parser);
      await expect(card.locator('[data-batches-stop="member:t-export"]')).toHaveText(keys.export);
      await focusOn(member);
      await pressKey(member, "Enter");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "t-parser");
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's ask that the panel make a held batch's actual state clear "and don't
// mislead users into thinking they have to answer the hold": while a repair works on it,
// the panel names that repair and offers no answer, and Settings folds the answers away.
test("a held batch whose repair is working names it and asks nothing of the captain", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const { launched, github, keys } = await launchHeld({ repair: "working" });
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const repairKey = keys.repair as string;

    await test.step("the panel says the repair is working, with its latest report, and no answer", async () => {
      await expect(
        body.getByRole("button", {
          name: `${words.batchesPanelBatchTitle({ number: "31", count: 2 })} · ${words.batchesPanelRepairing({ duration: "" }).trim()}`,
        }),
      ).toBeVisible();
      // The row says what is happening, as the collapsed header does, not only that it is held.
      await expect(body.locator("[data-batches-open]")).toContainText(
        words.batchesPanelRepairing({ duration: "" }).trim(),
      );
      await expect(body.locator('[data-batches-who="repairing"]')).toHaveText(
        words.batchesPanelWhoRepairing({ key: repairKey }),
      );
      await expect(body.locator("[data-batches-report]")).toHaveText(REPAIR_REPORT);
      await expect(body.locator('[data-batches-control="try-again"]')).toHaveCount(0);
      await expect(body.locator('[data-batches-stop="answer:repo-meterlab"]')).toHaveCount(0);
      if (evidence) {
        await regionShot(panel, join(evidence, "batches-panel-repairing-after.png"));
        await heroShot(launched.app, page, {
          region: panel,
          name: "batches-panel-says-what-happens",
        });
      }
    });

    await test.step("the arrows reach the repair's key, and Enter opens its task", async () => {
      const first = body.locator('[data-batches-stop="open:repo-meterlab"] button');
      await focusOn(first);
      await pressKey(first, "ArrowDown");
      const repair = body.locator('[data-batches-repair="t-repair"]');
      await expect(repair).toBeFocused();
      await pressKey(repair, "Enter");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "t-repair");
    });

    await test.step("Settings names the repair and folds Try again and Send back away", async () => {
      await runFromSearch(launched.app, page, panelCommandId(PANEL, "open"));
      const card = shownPanelCardBody(page, PANEL, "details");
      await expect(card.locator('[data-batches-details-who="repairing"]')).toHaveText(
        words.batchesPanelWhoRepairing({ key: repairKey }),
      );
      await pressKeyTakingFrame(
        card.getByRole("button", { name: words.batchesPanelOpenSettings() }),
        "Enter",
      );
      const held = settingsSection(page, "projects").locator(`[data-batch-hold="${REPO}"]`);
      await expect(held).toBeVisible();
      await expect(held).toHaveAttribute("data-batch-hold-state", "repairing");
      await expect(held).toContainText(BATCH_HOLD_WORDS.heldTitle("repairing"));
      await expect(held.locator("[data-batch-hold-who]")).toHaveText(
        BATCH_HOLD_WORDS.who("repairing", repairKey) as string,
      );
      await expect(held.locator("[data-batch-hold-report]")).toHaveText(
        BATCH_HOLD_WORDS.latestReport(REPAIR_REPORT),
      );
      await expect(held.locator("[data-batch-hold-refusal]")).toHaveCount(0);
      const answers = held.locator("[data-batch-hold-answers]");
      await expect(answers).not.toHaveAttribute("open", "");
      await expect(answers.locator("summary")).toHaveText(BATCH_HOLD_WORDS.answerYourself);
      await expect(held.getByRole("button", { name: BATCH_HOLD_WORDS.tryAgain })).toBeHidden();
      await pressKey(answers.locator("summary"), "Enter");
      await expect(held.getByRole("button", { name: BATCH_HOLD_WORDS.tryAgain })).toBeVisible();
      await leaveSettings(page);
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-9564's approved part 2, from batch #611: a held batch whose repair stopped, with no check
// running, no fix joining and a rerun declaration that names another check than the one the hold
// names now, reads stuck in red, names the repair and leads with Try again, in the panel and
// Settings, instead of saying it merges once the other checks pass.
test("a held batch that nothing moves reads stuck and leads with Try again", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const { launched, github, keys } = await launchHeld({ repair: "stopped", passed: ["build"] });
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const repairKey = keys.repair as string;

    await test.step("the panel says nothing moves it, marks the failure red and leads with Try again", async () => {
      await expect(body.locator('[data-batches-who="stalled"]')).toHaveText(
        words.batchesPanelWhoStalled({ key: repairKey }),
      );
      // The batch's dot is red, in the danger tone the row's name carries.
      await expect(body.locator("[data-batches-open] [data-tone]").first()).toHaveAttribute(
        "data-tone",
        "danger",
      );
      await expect(body.locator("[data-batches-try-again-effect]")).toHaveText(
        words.batchesPanelTryAgainEffect(),
      );
      await expect(
        body.getByRole("button", {
          name: `${words.batchesPanelBatchTitle({ number: "31", count: 2 })} · ${words.batchesPanelHeld({ duration: "" }).trim()}`,
        }),
      ).toBeVisible();
      if (evidence) {
        await regionShot(panel, join(evidence, "batches-panel-stalled-after.png"));
        await heroShot(launched.app, page, { region: panel, name: "batches-stuck-reads-stuck" });
      }
    });

    await test.step("the arrows reach Try again first, then Open in Settings", async () => {
      const first = body.locator('[data-batches-stop="open:repo-meterlab"] button');
      await focusOn(first);
      await pressKey(first, "ArrowDown");
      const repair = body.locator('[data-batches-repair="t-repair"]');
      await expect(repair).toBeFocused();
      await pressKey(repair, "ArrowDown");
      const tryAgain = body.locator('[data-batches-stop="try-again:repo-meterlab"]');
      await expect(tryAgain).toBeFocused();
      await pressKey(tryAgain, "ArrowDown");
      await expect(body.locator('[data-batches-stop="answer:repo-meterlab"]')).toBeFocused();
    });

    await test.step("Settings shows it stuck, in danger, with Try again and Send back unfolded", async () => {
      const answer = body.locator('[data-batches-stop="answer:repo-meterlab"]');
      await pressKeyTakingFrame(answer, "Enter");
      const held = settingsSection(page, "projects").locator(`[data-batch-hold="${REPO}"]`);
      await expect(held).toBeVisible();
      await expect(held).toHaveAttribute("data-batch-hold-state", "stalled");
      await expect(held).toContainText(BATCH_HOLD_WORDS.heldTitle("stalled"));
      await expect(held.locator("[data-batch-hold-who]")).toHaveText(
        BATCH_HOLD_WORDS.who("stalled", repairKey) as string,
      );
      await expect(held.locator("[data-batch-hold-answers]")).toHaveCount(0);
      await expect(held.getByRole("button", { name: BATCH_HOLD_WORDS.tryAgain })).toBeVisible();
      if (evidence) await regionShot(held, join(evidence, "settings-batch-stalled-after.png"));
      await leaveSettings(page);
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's approved plan for a held batch's fix (docs/forge.md, "A held batch"): the
// Batches panel's details card and Settings say the fix is being checked before approval. The
// panel itself says only who has the hold: the approved plan for a calmer Batches panel moved the
// fix lines to the details card ("way too much information displayed in the batches panel").
test("a held batch whose checks run with its fix before approval says so in the details card and Settings", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const { launched, github, keys } = await launchHeld({ repair: "working", trial: true });
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const repairKey = keys.repair as string;
    const said = words.batchesPanelCheckingFix({ key: repairKey });

    await test.step("the panel names the repair, and its details card the fix the checks run with", async () => {
      // The run with the fix is under way, so the panel says its checks run with it now and its
      // header counts that run (the captain's ask after INF-10855).
      await expect(body.locator('[data-batches-who="fixing"]')).toHaveText(
        words.batchesPanelWhoFixRunning({ key: repairKey }),
      );
      await expect(body.locator("[data-batches-open]")).toContainText(
        words.batchesPanelCheckingFixFor({ duration: "" }).trim(),
      );
      if (evidence) await regionShot(panel, join(evidence, "batches-panel-trial-after.png"));
      await runFromSearch(launched.app, page, panelCommandId(PANEL, "open"));
      const card = shownPanelCardBody(page, PANEL, "details");
      await expect(card.locator("[data-batches-details-trial]")).toHaveText(said);
      await expect(body.locator("[data-batches-panel]")).not.toContainText(said);
    });

    await test.step("Settings' held batch says the same", async () => {
      const card = shownPanelCardBody(page, PANEL, "details");
      await pressKeyTakingFrame(
        card.getByRole("button", { name: words.batchesPanelOpenSettings() }),
        "Enter",
      );
      const held = settingsSection(page, "projects").locator(`[data-batch-hold="${REPO}"]`);
      await expect(held).toBeVisible();
      await expect(held.locator("[data-batch-hold-trial]")).toHaveText(
        BATCH_HOLD_WORDS.checkingFix(repairKey, "running"),
      );
      if (evidence) await regionShot(held, join(evidence, "settings-batch-trial-after.png"));
      await leaveSettings(page);
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

/** The left-out changes of `launchLeftOut`, one for each fact that names a next step. */
const LEFT_OUT = {
  merge: {
    title: "fix(parser): read dates with a time zone",
    reason: "it no longer combines with the default branch as it is now",
  },
  review: {
    title: "feat(export): add a CSV export",
    reason: "it no longer combines with the default branch as it is now",
  },
  rejoins: {
    title: "fix(chart): round the axis ticks",
    reason:
      "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  },
  checks: {
    title: "feat(chart): draw a legend for each series",
    reason:
      "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  },
  idle: {
    title: "docs(readme): explain the CSV export",
    reason: "it changes nothing on the default branch as it is now",
  },
} as const;
type LeftOutChange = keyof typeof LEFT_OUT;
const LEFT_OUT_HEAD = (n: number) => String(n).repeat(40);

/**
 * A batched project whose saved record leaves out five changes and holds no
 * open batch, each change's task seeded with the fact that names its next
 * step: a merge card up, an open review of it, the captain's approval kept
 * at a newer version whose checks run, the app watching the runs its idle
 * crewmate asked for, and an idle crewmate with nothing watched.
 */
async function launchLeftOut() {
  const userDataDir = scratchDir("infinitary-batch-left-out-");
  const { repoDir } = seedRepo(userDataDir);
  const github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);
  const now = Date.now();
  const keys = {} as Record<LeftOutChange | "reviewer", string>;
  const ids = Object.keys(LEFT_OUT) as LeftOutChange[];
  const workingCopy = (id: LeftOutChange) => {
    const dir = join(userDataDir, "worktrees", `t-${id}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  for (const id of ids)
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: LEFT_OUT[id].title,
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
      // A crewmate that still has its change keeps its working copy; without one the app puts
      // the task back to open at launch, and an open task's board row carries no watched runs.
      ...(id === "checks" || id === "idle" ? { worktreeDir: workingCopy(id) } : {}),
    }).key;
  // Its crewmate brought it up to date and put up a new merge card.
  cards.upsert({
    id: "card-merge",
    taskId: "t-merge",
    author: "crewmate",
    title: "Read dates with a time zone",
    meta: "crewmate",
    body: "<p>The parser reads dates with a time zone.</p>",
    priority: 0,
    actions: [{ id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } }],
    status: "ready",
    createdAt: now - 5 * 60_000,
  });
  // The host's review of its new version is open.
  keys.reviewer = seedTask(tasks, {
    id: "t-reviewer",
    title: "Review: add a CSV export",
    parentId: "t-review",
    shape: { kind: "review", kind_source: "host:review" },
    repoId: REPO,
    repoDir,
    status: "idle",
    startPolicy: "on-request",
  }).key;
  // The captain's approval carries to its rebuilt version, whose checks run.
  seedDelivery(tasks, "t-rejoins", {
    mergeAuthorization: {
      version: 1,
      id: "approval-rejoins",
      generation: 1,
      issuer: "captain",
      at: now - 60 * 60_000,
      card: { id: "card-rejoins", offerId: "offer-rejoins", actionId: "merge" },
      target: {
        repoId: REPO,
        host: "github.com",
        owner: "o",
        name: "meterlab",
        branch: "inf/rejoins",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: LEFT_OUT_HEAD(3),
      lineage: [
        {
          generation: 1,
          fromHead: LEFT_OUT_HEAD(3),
          toHead: LEFT_OUT_HEAD(7),
          newBase: "0".repeat(40),
          impact: "none",
          changedPaths: [],
          evidence:
            "Brought up to date with the default branch; the approved behavior is unchanged.",
          validation: "pnpm check:changed",
          at: now - 10 * 60_000,
        },
      ],
      proceedWithOpen: false,
      status: "standing",
      waiting: { on: "checks", head: LEFT_OUT_HEAD(7), at: now - 5 * 60_000 },
    },
  });
  // Its approval ended with its rebuild, and the app watches the journey and phone runs its
  // crewmate asked for on the new version; the next read is past the journey's end.
  seedDelivery(tasks, "t-checks", {
    headSha: LEFT_OUT_HEAD(8),
    runWatches: [
      {
        runId: 41,
        name: "journeys",
        attempt: 1,
        since: now - 20 * 60_000,
        nextAt: now + 60 * 60_000,
      },
      { runId: 42, name: "phone", attempt: 1, since: now - 20 * 60_000, nextAt: now + 60 * 60_000 },
    ],
  });
  const record: BatchRecord = {
    line: [],
    receipts: [],
    leftOut: ids.map((id, index) => ({
      taskId: `t-${id}`,
      head: LEFT_OUT_HEAD(index + 1),
      reason: LEFT_OUT[id].reason,
      at: now - 30 * 60_000,
    })),
  };
  new RepoRegistry(db, userDataDir).recordBatch(REPO, record);
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys };
}

// The captain's ask that the labels on the right say "what are we doing about each of these
// rows", and the approved plan's answers: the reason on rest or focus and in Show your batches,
// and a row that needs the captain brings its card forward.
test("each left-out row says its next step and who has it, and one that needs you brings its card forward", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const { launched, github, keys } = await launchLeftOut();
  const { app, page } = launched;
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);
    if (evidence) await regionShot(panel, join(evidence, "batches-panel-left-out-collapsed.png"));
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const row = (id: LeftOutChange) => body.locator(`[data-batches-left-out="t-${id}"]`);
    await expect(row("idle")).toBeVisible();
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-left-out.png"));
      await heroShot(app, page, { region: panel, name: "batch-left-out-next-step" });
    }

    await test.step("each row ends with its next step, bright where it needs you", async () => {
      // A crewmate that still has its change is named with what it does: waiting on the runs
      // the app watches for it, or idle with its task open; no one only once its task closed.
      const said: Record<LeftOutChange, [string, string]> = {
        merge: [words.batchesPanelNextMerge(), "merge"],
        review: [words.batchesPanelNextReview(), "review"],
        rejoins: [words.batchesPanelNextRejoins(), "rejoins"],
        checks: [words.batchesPanelNextChecks(), "checks"],
        idle: [words.batchesPanelNextIdle(), "idle"],
      };
      for (const id of Object.keys(said) as LeftOutChange[]) {
        const next = row(id).locator("[data-batches-next]");
        await expect(next).toHaveText(said[id][0]);
        await expect(next).toHaveAttribute("data-batches-next", said[id][1]);
      }
      // Only a step that needs you, or that no one has, asks for attention.
      await expect(row("merge").locator("[data-batches-next]")).toHaveAttribute(
        "data-batches-next-attention",
        "true",
      );
      for (const id of ["review", "rejoins", "checks", "idle"] as const)
        await expect(row(id).locator("[data-batches-next]")).toHaveAttribute(
          "data-batches-next-attention",
          "false",
        );
      // The reason left the row for its rest label, which its name carries too.
      await expect(row("review")).not.toContainText(LEFT_OUT.review.reason);
      await expect(
        row("review").getByRole("button", {
          name: `${keys.review} · ${words.batchesPanelLeftOut()} · ${words.batchesPanelNextReview()} · ${words.batchesPanelNextReviewSentence({ key: keys.reviewer })} ${words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.review.reason })}`,
        }),
      ).toBeVisible();
    });

    // The captain's ask that each left-out row's dot be drawn as the Tasks panel draws its task.
    await test.step("each row leads with its task's mark, as the Tasks panel draws it", async () => {
      const markOf = (mark: Locator) =>
        mark.evaluate(
          (element) =>
            `${element.getAttribute("data-task-mark")}${element.hasAttribute("data-task-wait") ? `:${element.getAttribute("data-task-wait")}` : ""}`,
        );
      await openGroup(page, "backlog");
      for (const id of Object.keys(LEFT_OUT) as LeftOutChange[]) {
        const drawn = nowRow(page, keys[id]).locator("[data-task-mark]");
        await expect(drawn).toBeVisible();
        const mark = row(id).locator("[data-task-mark]");
        await expect(mark).toBeVisible();
        // Batches' mark, then the Tasks panel's, equal once both read the same board.
        await expect
          .poll(async () => `${await markOf(mark)} = ${await markOf(drawn)}`)
          .toMatch(/^(\S+) = \1$/);
      }
      // The crewmate waiting on the runs the app watches, and the idle one.
      await expect(row("checks").locator("[data-task-mark]")).toHaveAttribute(
        "data-task-wait",
        "checks",
      );
      await expect(row("idle").locator("[data-task-mark]")).toHaveAttribute(
        "data-task-mark",
        "idle",
      );
    });

    await test.step("resting on a row, or focus on it, shows its next step and why it was left out", async () => {
      const button = row("review").locator("button");
      const said = `${words.batchesPanelNextReviewSentence({ key: keys.reviewer })} ${words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.review.reason })}`;
      // The pointer's rest draws the label inside the panel, beside the task's summary.
      // e2e-frame-actions: native -- This journey proves a real pointer's rest shows the row's label.
      await button.hover();
      await expect(body.locator("[data-icon-label]")).toHaveText(said);
      if (evidence) await windowShot(page, join(evidence, "batches-panel-left-out-rest.png"));
      await page.mouse.move(0, 0);
      await focusOn(button);
      await expect(body.locator("[data-icon-label]")).toHaveText(said);
    });

    await test.step("Enter on a row that needs you brings its card forward; another opens its task", async () => {
      await minimizeForLegacyView(page, "Read dates with a time zone");
      const merge = row("merge").locator("button");
      await focusOn(merge);
      await pressKey(merge, "Enter");
      await expect(shownCard(page, "Read dates with a time zone")).toBeVisible();
      await expect(recordCard(page)).toHaveCount(0);
      const idle = row("idle").locator("button");
      await focusOn(idle);
      await pressKey(idle, "Enter");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "t-idle");
    });

    await test.step("Show your batches gives each change its next step, then why it was left out", async () => {
      await runFromSearch(app, page, panelCommandId(PANEL, "open"));
      const card = shownPanelCardBody(page, PANEL, "details");
      const group = card.locator("[data-batches-details-left-out]");
      await expect(group.locator('[data-batches-details-next="t-rejoins"]')).toHaveText(
        words.batchesPanelNextRejoinsSentence(),
      );
      await expect(group.locator('[data-batches-details-why="t-rejoins"]')).toHaveText(
        words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.rejoins.reason }),
      );
      if (evidence) await regionShot(group, join(evidence, "batches-details-left-out.png"));
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

/**
 * A batched project with a 3-hour gap whose batch #31 of two changes runs its checks, and one
 * more change waiting in line; launched against a disposable GitHub serving the batch's pull
 * request with its checks still running. Each change is a real commit on its own branch, so the
 * app's own combine and push can form the next batch. `paused` instead has no batch open and all
 * three changes waiting with new batches paused, with Chromium's routed pointer for real presses.
 * With `part`, a fourth change waits too, built on another approved change whose task is still
 * open but out of line, as one sent back from its batch is while it is rebuilt.
 */
async function launchChecking({
  paused = false,
  part = false,
}: {
  paused?: boolean;
  part?: boolean;
} = {}) {
  const userDataDir = scratchDir("infinitary-batch-controls-");
  const { repoDir, branchHead } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  const heads = {} as Record<"parser" | "export" | "legend", string>;
  for (const id of ["parser", "export", "legend"] as const) {
    git("checkout", "--quiet", "-b", `inf/${id}`, "main");
    writeFileSync(join(repoDir, `${id}.txt`), `${CHANGES[id]}\n`);
    git("add", `${id}.txt`);
    git("commit", "--quiet", "-m", CHANGES[id]);
    heads[id] = branchHead(`inf/${id}`);
    git("checkout", "--quiet", "main");
  }
  const github = await startGitHubStub();
  github.serveNumbered({ number: 31, branch: BRANCH, title: "Batch of 2 changes", headSha: HEAD });
  // #31's branch was pushed before this copy was made; every later branch is the app's own push.
  github.headOf((branch) => (branch === BRANCH ? HEAD : branchHead(branch)));
  // The batch's unit tests run as workflow run 7, which its pull request started on its branch.
  github.setChecks(RUNNING.map((check) => ({ ...check, run: 7, branch: BRANCH })));
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  db.prepare("UPDATE repos SET batch_gap_minutes = 180 WHERE id = ?").run(REPO);
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const now = Date.now();
  const ids = ["parser", "export", "legend"] as const;
  const keys = {} as Record<(typeof ids)[number], string> & { base?: string; axis?: string };
  for (const id of ids) {
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: CHANGES[id],
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // The captain's merge click kept each change's approval at its version.
    seedDelivery(tasks, `t-${id}`, {
      mergeAuthorization: {
        version: 1,
        id: `approval-${id}`,
        generation: 1,
        issuer: "captain",
        at: now - 3 * 60 * 60_000,
        card: { id: `card-${id}`, offerId: `offer-${id}`, actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: `inf/${id}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: heads[id],
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
  }
  const change = (id: (typeof ids)[number]) => ({
    taskId: `t-${id}`,
    branch: `inf/${id}`,
    head: heads[id],
    title: CHANGES[id],
    body: "",
    at: now - 3 * 60 * 60_000,
  });
  const parts = [];
  if (part) {
    git("checkout", "--quiet", "-b", "inf/axis", "main");
    writeFileSync(join(repoDir, "axis.txt"), `${CHANGES.axis}\n`);
    git("add", "axis.txt");
    git("commit", "--quiet", "-m", CHANGES.axis);
    git("checkout", "--quiet", "main");
    keys.base = seedTask(tasks, {
      id: "t-base",
      title: "feat(chart): draw the time axis",
      repoId: REPO,
      repoDir,
      branch: "inf/base",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    keys.axis = seedTask(tasks, {
      id: "t-axis",
      title: CHANGES.axis,
      repoId: REPO,
      repoDir,
      branch: "inf/axis",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // Approved at this version, as the base's own approval stands while it is rebuilt.
    seedDelivery(tasks, "t-axis", {
      mergeAuthorization: {
        version: 1,
        id: "approval-axis",
        generation: 1,
        issuer: "captain",
        at: now - 2 * 60 * 60_000,
        card: { id: "card-axis", offerId: "offer-axis", actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: "inf/axis",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: branchHead("inf/axis"),
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    parts.push({
      taskId: "t-axis",
      branch: "inf/axis",
      head: branchHead("inf/axis"),
      title: CHANGES.axis,
      body: "",
      at: now - 2 * 60 * 60_000,
      after: "t-base",
      base: "inf/base",
    });
  }
  new RepoRegistry(db, userDataDir).recordBatch(
    REPO,
    paused
      ? {
          line: [...ids.map(change), ...parts],
          formed: now - 41 * 60_000,
          paused: { at: now - 105 * 60_000 },
          receipts: [],
          leftOut: [],
        }
      : {
          line: [change("legend")],
          open: {
            branch: BRANCH,
            base: "0000000000000000000000000000000000000000",
            head: HEAD,
            since: now - 41 * 60_000,
            number: 31,
            url: "https://github.com/o/meterlab/pull/31",
            members: [
              { ...change("parser"), commit: "a".repeat(40) },
              { ...change("export"), commit: HEAD },
            ],
          },
          formed: now - 41 * 60_000,
          receipts: [],
          leftOut: [],
        },
  );
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    gpuBenchmarking: paused,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys };
}

// The captain's ask for manual control of their batches - "stop current batch, start the waiting
// batch, hold the waiting batch (past the scheduled gap)" - on the Batches panel, and their answer
// on Stop: "Close it: changes go back in line, paused". The approved plan's done-when list: Pause
// holds the waiting batch, Resume lets it go, Stop closes the pull request, its changes wait
// paused, and the last day shows it stopped by the captain, and Start now forms the next batch at
// once. Its part 2: a running workflow on a disposable GitHub reads cancelled after Stop. Every
// feature works from the keyboard (docs/keyboard.md), so the panel is driven by keys.
test("the Batches panel pauses, resumes, stops and starts batches by keys", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking();
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);

    await test.step("Pause holds new batches in the captain's own words, and Resume lets them form", async () => {
      // A batch is open, so Start now waits for it to end; End reaches the waiting row's Pause.
      const first = at("open").locator("button").first();
      await focusOn(first);
      await pressKey(first, "End");
      await expect(at("pause")).toBeFocused();
      await expect(at("start-now")).toHaveCount(0);
      await pressKey(at("pause"), "Enter");
      await expect(body.locator("[data-batches-paused]")).toContainText(
        words
          .batchesPanelPausedLine({ time: "" })
          .replace(/\s*\.$/, "")
          .trim(),
      );
      // The keyboard stays on the control that took Pause's place.
      await expect(at("resume")).toBeFocused();
      await pressKey(at("resume"), "Enter");
      await expect(body.locator("[data-batches-paused]")).toHaveCount(0);
      await expect(at("pause")).toBeFocused();
    });

    await test.step("Stop asks first, and Keep it leaves the batch running", async () => {
      await pressKey(at("pause"), "Home");
      await pressKey(at("open").locator("button").first(), "ArrowDown");
      await expect(at("stop")).toBeFocused();
      await pressKey(at("stop"), "Enter");
      const confirm = body.locator("[data-batches-confirm]");
      await expect(confirm).toContainText(words.batchesPanelStopAsk({ number: "31" }));
      await expect(confirm).toContainText(words.batchesPanelStopSays({ count: 2 }));
      await expect(at("confirm")).toBeFocused();
      await pressKey(at("confirm"), "ArrowDown");
      await expect(at("keep")).toBeFocused();
      await pressKey(at("keep"), "Enter");
      await expect(confirm).toHaveCount(0);
      await expect(at("stop")).toBeFocused();
      expect(github.deletedBranches()).not.toContain(BRANCH);
      expect(github.cancelledCheckRuns()).toEqual([]);
    });

    await test.step("Stop batch closes the pull request and puts its changes back in line, paused", async () => {
      await pressKey(at("stop"), "Enter");
      await pressKey(at("confirm"), "Enter");
      // The app deletes the batch's branch only once GitHub reads its pull request closed.
      await expect.poll(() => github.deletedBranches(), { timeout: 30_000 }).toContain(BRANCH);
      // Its workflow run still running at the stopped version is cancelled.
      await expect.poll(() => github.cancelledCheckRuns(), { timeout: 30_000 }).toEqual([7]);
      await expect(body.locator("[data-batches-open]")).toHaveCount(0);
      await expect(body.locator("[data-batches-line]")).toContainText(
        words.batchesPanelWaiting({ count: 3 }),
      );
      await expect(body.locator("[data-batches-paused]")).toBeVisible();
      // The keyboard lands on the line its changes went back to.
      await expect(at("line").locator("button").first()).toBeFocused();
      await expect(at("resume")).toBeVisible();
      const lastDay = body.getByRole("button", { name: words.batchesPanelLastDay(), exact: false });
      await focusOn(lastDay);
      await pressKey(lastDay, "Enter");
      await expect(body.locator('[data-batches-finished="31"]')).toContainText(
        words.batchesPanelStopped(),
      );
      expect(github.pulls()).toEqual([]);
    });

    await test.step("Start now forms the next batch at once with the changes that went back", async () => {
      // The next batch's own checks start running at its new version.
      github.setChecks(RUNNING.map((check) => ({ ...check })));
      const line = at("line").locator("button").first();
      await focusOn(line);
      await pressKey(line, "ArrowDown");
      await expect(at("start-now")).toBeFocused();
      await pressKey(at("start-now"), "Enter");
      // The app combines and pushes the three changes and opens the batch's pull request, with
      // the three-hour gap since #31 formed under an hour gone.
      await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
      await expect(body.locator("[data-batches-open]")).toBeVisible();
      await expect(body.locator("[data-batches-paused]")).toHaveCount(0);
      await expect(at("open").locator("button").first()).toBeFocused();
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// A Stop whose close GitHub takes but cannot read back still pauses new batches, as the captain's
// answer on Stop has it ("Close it: changes go back in line, paused"), and says so in the app's
// words. It keeps the keyboard in the panel (docs/keyboard.md): the pressed button was disabled
// while it ran, and a refused Stop's confirm is gone, so focus goes back to Stop.
test("a Stop the app cannot finish says why, pauses new batches and keeps the keyboard on Stop", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking();
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
    // GitHub cannot read #31 back, so the app cannot tell whether it closed.
    github.setPullReadFailure(31, { status: 502, message: "Server Error" });
    const first = at("open").locator("button").first();
    await focusOn(first);
    await pressKey(first, "ArrowDown");
    await expect(at("stop")).toBeFocused();
    await pressKey(at("stop"), "Enter");
    await pressKey(at("confirm"), "Enter");
    await expect(body.locator("[data-batches-refused]")).toHaveText(
      m.batchesControlStopUnread({ label: "#31" }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-confirm]")).toHaveCount(0);
    await expect(at("stop")).toBeFocused();
    await expect(body.locator("[data-batches-paused]")).toBeVisible();
    await expect(at("resume")).toBeVisible();
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's ask "why there's "1 not checked yet" for a long time? why is that one not
// checked?" (INF-11415's answer): a part whose base was sent back from its batch is held out of
// practice until its base is back in line, and the panel counted it as not checked yet. It now
// says which change the part waits for, in the counts line and in the details card.
test("a waiting part whose base is out of line reads as waiting for that change", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys } = await launchChecking({ paused: true, part: true });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const base = keys.base ?? "";
    await expect(body.locator("[data-batches-line]")).toContainText(
      words.batchesPanelWaiting({ count: 4 }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      [
        words.batchesPanelPracticeFits({ count: 3 }),
        words.batchesPanelPracticeWaitsFor({ count: 1, key: base }),
      ].join(" · "),
      { timeout: 30_000 },
    );
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-waits-for-after.png"));
      await heroShot(launched.app, page, { region: panel, name: "batches-waits-for-change" });
    }
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    await expect(
      details
        .locator("[data-batches-details-line] li")
        .filter({ hasText: words.batchesPanelWaitsBase({ key: base }) }),
    ).toHaveCount(1, { timeout: 30_000 });
    if (evidence)
      await regionShot(
        details.locator("[data-batches-details-line]"),
        join(evidence, "batches-details-waits-for-after.png"),
      );
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain pressed Start now in a paused Batches panel with their own mouse and was told "Only
// your own click or key press in this panel changes a setting" (INF-8674): after the app had put
// focus back into a card's frame itself, closing command search, the window's page went on naming
// that card while Chromium had moved focus into the panel. Start now and Resume share one path, so
// both are pressed from that state; a script's click there still changes nothing.
test("a mouse press on Resume or Start now counts after command search closes back into a card", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking({ paused: true });
  const { page, app } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
    const paused = body.locator("[data-batches-paused]");
    const refused = body.locator("[data-batches-refused]");
    await expect(paused).toBeVisible({ timeout: 30_000 });
    // The captain's ask to see how the waiting changes fit (INF-11002's answer): the waiting row
    // counts them, and once the app's first passes try all three in the next batch, all fit.
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      words.batchesPanelPracticeFits({ count: 3 }),
      { timeout: 30_000 },
    );
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    // The waiting line's practice result arrives on its own, after the app's first passes, and
    // redraws the details card's waiting rows. Arriving between the pointer going down and
    // coming up, a redraw moved the press's target, so the press ended beside it and clicked
    // nothing. Every press waits for it.
    await expect(
      details
        .locator("[data-batches-details-line] li")
        .filter({ hasText: words.batchesPanelWaitsFits() }),
    ).toHaveCount(3, { timeout: 30_000 });
    // A heading in the details card: a press there focuses the card and runs nothing.
    const card = details.locator("[data-batches-details] h3").first();
    await expect(card).toBeVisible();
    const pageNamesCard = () =>
      page.evaluate(
        () =>
          document.activeElement instanceof HTMLIFrameElement &&
          document.activeElement.closest("[data-panel-card-page]") !== null,
      );
    // The captain's own press in the card, then command search opened and closed back into it.
    // The press is aimed once the host has given the card's frame the height its page draws and
    // the stage has centred the card at it, as the captain clicks a card that has come to rest:
    // after Resume the card's page drops its paused heading, the host shortens the card a few
    // frames later and the stage moves it down, so a press aimed in between lands on the card's
    // title row in the window's own page and focus never goes into the card's frame (INF-9563).
    // Command search opens only once the press has put focus in the card: the card's page handles
    // the press in its own process, and command search opened before it has gives focus back to
    // what held it before the press.
    const closeSearchIntoCard = async () => {
      await expect
        .poll(
          () =>
            details
              .locator("body")
              .evaluate((drawn) => innerHeight === Math.ceil(drawn.getBoundingClientRect().height)),
          { message: "the host has sized the details card to its page before the press" },
        )
        .toBe(true);
      await stageAtRest(page);
      await pressPointer(page, card);
      await expect
        .poll(pageNamesCard, { message: "the press has put focus in the card" })
        .toBe(true);
      await pressWindowKey(app, "k", ["meta"]);
      await expect(commandSearch(page).dialog).toBeVisible();
      await pressWindowKey(app, "Escape");
      await expect(commandSearch(page).dialog).toHaveCount(0);
      await expect.poll(pageNamesCard).toBe(true);
    };
    // A press in the panel is aimed once the host has given the panel's frame the height its page
    // draws: the page draws a change a moment before its frame takes the new height, and the rail
    // moves the panel with it.
    const pressInPanel = async (target: Locator) => {
      await expect
        .poll(
          () =>
            body
              .locator("body")
              .evaluate((drawn) => innerHeight === Math.ceil(drawn.getBoundingClientRect().height)),
          { message: "the host has sized the panel to its page before the press" },
        )
        .toBe(true);
      await pressPointer(page, target);
    };

    await test.step("a script's click in the panel while the card holds focus changes nothing", async () => {
      await closeSearchIntoCard();
      await at("resume").evaluate((button) => (button as HTMLButtonElement).click());
      await expect(refused).toHaveText(m.panelChangeNotAsked());
      await expect(paused).toBeVisible();
    });

    await test.step("the captain's own press on Resume lets new batches form", async () => {
      await closeSearchIntoCard();
      await pressInPanel(at("resume"));
      await expect(paused).toHaveCount(0);
      await expect(refused).toHaveCount(0);
      // The details card's page hears the batches apart from the panel's, and may drop its paused
      // heading after the panel has.
      await expect(details.locator("[data-batches-details-paused]")).toHaveCount(0);
    });

    await test.step("the captain's own press on Start now forms the next batch at once", async () => {
      await closeSearchIntoCard();
      await pressInPanel(at("start-now"));
      await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
      await expect(refused).toHaveCount(0);
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// INF-5323 / INF-9435 part 2: a held batch whose repair set recorded a refusal shows the
// refusal line inside Settings → Projects' hold box.
test("Settings hold box shows a repair-set refusal line when a fix could not be carried", async () => {
  test.setTimeout(3 * 60_000);
  const evidence = process.env.INFINITARY_E2E_EVIDENCE;
  const reason = "it conflicts with the held batch";
  const { launched, github, keys } = await launchHeld({
    repair: "stopped",
    refusal: { kind: "fix", reason, notCarried: true },
  });
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    await runFromSearch(launched.app, page, panelCommandId(PANEL, "open"));
    const card = shownPanelCardBody(page, PANEL, "details");
    await pressKeyTakingFrame(
      card.getByRole("button", { name: words.batchesPanelOpenSettings() }),
      "Enter",
    );
    const held = settingsSection(page, "projects").locator(`[data-batch-hold="${REPO}"]`);
    await expect(held).toBeVisible();
    const notCarriedTail = BATCH_HOLD_WORDS.notCarried("SINCE", 3).split("SINCE: ")[1] as string;
    const checksFailedTail = BATCH_HOLD_WORDS.checks("SINCE", [], 3).split("SINCE: ")[1] as string;
    const unitTestsFailedTail = BATCH_HOLD_WORDS.checks("SINCE", ["unit-tests"], 3).split(
      "SINCE: ",
    )[1] as string;
    await expect(held).toContainText(notCarriedTail);
    await expect(held).not.toContainText(checksFailedTail);
    await expect(held).not.toContainText(unitTestsFailedTail);
    const refusalLine = held.locator('[data-batch-hold-refusal="t-repair"]');
    await expect(refusalLine).toHaveCount(1);
    await expect(refusalLine).toBeVisible();
    await expect(refusalLine).toHaveText(
      BATCH_HOLD_WORDS.fixRefused(keys.repair as string, reason),
    );
    if (evidence) await regionShot(held, join(evidence, "settings-hold-box-after.png"));
  } finally {
    await launched.close();
    await github.close();
  }
});
