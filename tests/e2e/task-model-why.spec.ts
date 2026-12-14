import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { CLAUDE_MODELS } from "../../src/core/claude/claudeModels";
import type { QuotaService } from "../../src/core/quota/quotaService";
import { Router } from "../../src/core/routing/router";
import { openDatabase } from "../../src/core/storage/db";
import { DecisionStore } from "../../src/core/storage/decisionStore";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { MODEL_WHY_WORDS, modelChoiceLine } from "../../src/shared/modelChoice";
import { modelReasonLine } from "../../src/shared/modelReason";
import type { CatalogModelView } from "../../src/shared/quota";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { launchSignedInClaude } from "./claudeAccount";
import type { LaunchedApp } from "./launch";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { heroShot, regionShot } from "./pictures";
import { seedQuotaFixture } from "./quotaFixtures";
import {
  expandDock,
  nowRow,
  openGroup,
  recordCard,
  restOnRow,
  rowSummaryBody,
  taskFact,
} from "./rails";
import { starterFor } from "./starters";
import { pressKey } from "./windowKeys";

// INF-1714, the captain's pick A: the full task record explains why its
// crewmate got its model under Why this model, and the hover summary shows
// none of it; INF-11730 draws it as kind, then difficulty, then model, the
// sentence it replaced kept as the drawing's accessible name. The readings are INF-1680's
// recorded burst: Claude at 20% and Codex at 4%, both projected to run out
// before reset; the acceptance is that Claude wins.
const HOUR = 3600_000;
const CLAUDE = { provider: "anthropic-claude", id: starterFor("anthropic-claude", "high") };
const CODEX = { provider: "openai-codex", id: starterFor("openai-codex", "high") };
const CLAUDE_ACCOUNT = "acct_cl_personal";
const CODEX_ACCOUNT = "acct_cx_work";
const TITLE = "Audit the alpha release notes";

function seedAccounts(userDataDir: string, fixtureDir: string, now: number): void {
  seedQuotaFixture(fixtureDir, {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: [
      {
        provider: "claude",
        label: "Claude",
        accountId: CLAUDE_ACCOUNT,
        accountLabel: "Personal",
        status: "ok",
        stale: false,
        measuredAt: now - 4 * 60_000,
        windows: [
          {
            id: "seven_day",
            label: "weekly",
            percentRemaining: 20,
            resetsAtMs: now + 40 * HOUR,
            windowSeconds: 604_800,
          },
        ],
      },
      {
        provider: "codex",
        label: "Codex",
        accountId: CODEX_ACCOUNT,
        accountLabel: "Work",
        status: "ok",
        stale: false,
        measuredAt: now - 3 * 60_000,
        windows: [
          {
            id: "weekly",
            label: "weekly",
            percentRemaining: 4,
            resetsAtMs: now + 30 * HOUR,
            windowSeconds: 604_800,
          },
        ],
      },
    ],
  });

  seedAccountStore(userDataDir, "openai-codex", CODEX_ACCOUNT, { recursive: true });
  seedAccountAuth(
    userDataDir,
    "openai-codex",
    CODEX_ACCOUNT,
    {
      "openai-codex": {
        type: "oauth",
        access: "fake",
        refresh: "fake",
        expires: now + 30 * 24 * HOUR,
      },
    },
    {},
  );
  seedAccountStore(userDataDir, "anthropic-claude", CLAUDE_ACCOUNT, { recursive: true });
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: CLAUDE_ACCOUNT,
        providerId: "anthropic-claude",
        kind: "subscription_oauth",
        label: "Personal",
        enabled: true,
        createdAt: 1,
      },
      {
        id: CODEX_ACCOUNT,
        providerId: "openai-codex",
        kind: "subscription_oauth",
        label: "Work",
        enabled: true,
        createdAt: 2,
      },
    ],
    {},
    {},
  );
}

/** One crew start, routed by the real router over INF-1680's readings and dispatched. */
function startCrewTask(userDataDir: string): string {
  const models: CatalogModelView[] = [
    {
      provider: "codex",
      id: CODEX.id,
      label: "Codex",
      effectivePercentRemaining: 4,
      spendPriority: -3.3,
      lastsThroughReset: false,
    },
    {
      provider: "claude",
      id: CLAUDE.id,
      label: "Claude",
      effectivePercentRemaining: 20,
      spendPriority: -1.08,
      lastsThroughReset: false,
    },
  ];
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db });
    const decisions = new DecisionStore(db);
    const router = new Router({
      decisions,
      settings: new SettingsStore(db),
      quota: {
        latestModels: () => ({ generatedAt: new Date().toISOString(), models }),
        latest: () => undefined,
      } as unknown as QuotaService,
      availableModels: () => [CLAUDE, CODEX],
    });
    const id = "audit-notes";
    seedTask(tasks, { id, title: TITLE, status: "queued" });
    const routed = router.decide(
      id,
      TITLE,
      {
        kind: "implement",
        basis: "plan",
        basis_verified: true,
      },
      { placed: { work: [], samples: [], charges: {} } },
    );
    // INF-1714's acceptance: the larger remaining allowance wins over a near-floor one.
    expect(routed?.choice).toEqual(CLAUDE);
    decisions.recordAccount({
      taskId: id,
      provider: CLAUDE.provider,
      accountId: CLAUDE_ACCOUNT,
      reasons: [],
      facts: {
        kind: "account-candidates",
        candidates: [
          { accountId: CLAUDE_ACCOUNT, label: "Personal", percentRemaining: 20, status: "picked" },
        ],
      },
    });
    tasks.starts.dispatch(id, {
      workspace: { repoDir: "", worktreeDir: "", branch: "" },
      accountId: CLAUDE_ACCOUNT,
      assignee: "crewmate",
      model: CLAUDE,
    });
    tasks.close(id, { status: "done", reason: "settled", actor: "host" });
    return id;
  } finally {
    db.close();
  }
}

/** The record of a finished task, opened by keys from its row in the open Done group. */
async function openRecord(app: LaunchedApp, key: string): Promise<Locator> {
  await pressKey(nowRow(app.page, key), "Enter");
  await expect(recordCard(app.page)).toBeVisible();
  return taskFact(recordCard(app.page), "why");
}

/**
 * Why this model as the record draws it (INF-11730, the captain's drawing A):
 * open, its accessible name, the three steps in order with their values, and
 * each other model weighed. Read once the Model step has named the chosen
 * model, which loads after launch.
 */
async function readWhy(why: Locator) {
  const drawing = why.locator("[data-task-why-steps]");
  const model = drawing.locator(
    '[data-task-why-step="model"] [data-task-why-value] [data-task-why-name]',
  );
  await expect(model).not.toContainText(CLAUDE.id, { timeout: 20_000 });
  // INF-2384: the chosen model must resolve to the catalog's friendly name,
  // not merely to any string that happens to omit the raw id.
  const name = CLAUDE_MODELS.find((each) => each.id === CLAUDE.id)?.name;
  expect(name).toBeDefined();
  await expect(model).toHaveText(name ?? "");
  return {
    open: await why.evaluate((el) => (el as HTMLDetailsElement).open),
    label: await drawing.getAttribute("aria-label"),
    steps: await drawing.locator("[data-task-why-step]").evaluateAll((boxes) =>
      boxes.map((box) => ({
        step: box.getAttribute("data-task-why-step"),
        value: box.querySelector("[data-task-why-value]")?.textContent ?? "",
      })),
    ),
    others: await drawing.locator("[data-task-why-other]").evaluateAll((rows) =>
      rows.map((row) => ({
        model: row.getAttribute("data-task-why-other"),
        name: row.querySelector("[data-task-why-name]")?.textContent ?? "",
      })),
    ),
  };
}

test("the task record explains why its crewmate got its model, and the hover summary does not", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-model-why-");
  const fixtureDir = scratchDir("infinitary-model-why-quota-");
  seedAccounts(userDataDir, fixtureDir, Date.now());
  const taskId = startCrewTask(userDataDir);
  const options = {
    withMockProvider: true,
    userDataDir,
    env: {
      INFINITARY_QUOTA_FIXTURE_DIR: fixtureDir,
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-model-why-claude-")),
    },
  };
  let launched = await launchSignedInClaude(CLAUDE_ACCOUNT, {
    ...options,
  });
  const homeDir = launched.homeDir;
  // Where a picture-taking run keeps its pictures; a gate run takes none.
  const evidence = process.env.INFINITARY_MODEL_WHY_EVIDENCE;
  try {
    // INF-2384: this is a connected-account journey. Prove its prerequisite
    // through the app's own reads, before diagnosing a missing display name.
    const claude = await launched.page.evaluate(
      async ({ accountId, modelId }) => {
        const account = (await window.infinitary.accounts.list()).find(
          (each) => each.id === accountId,
        );
        const slots = await window.infinitary.models.slots();
        return {
          connected: account?.connected,
          models: [...slots.models, ...slots.byName].filter((model) => model.id === modelId),
        };
      },
      { accountId: CLAUDE_ACCOUNT, modelId: CLAUDE.id },
    );
    await test.info().attach("claude-model-prerequisite", {
      body: JSON.stringify(claude, null, 2),
      contentType: "application/json",
    });
    expect(claude.connected).toBe(true);
    const detail = await launched.page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    expect(detail.modelChoice).toMatchObject({
      decidedBy: "band",
      candidates: [
        { model: `${CLAUDE.provider}/${CLAUDE.id}`, picked: true, band: "conserve" },
        { model: `${CODEX.provider}/${CODEX.id}`, picked: false, band: "near_floor" },
      ],
    });
    if (!detail.modelReason || !detail.modelChoice) throw new Error("No model reason saved");
    const reason = modelReasonLine(detail.modelReason);

    await expandDock(launched.page, "now");
    await openGroup(launched.page, "landed");
    await restOnRow(launched.page, detail.key);
    await expect(rowSummaryBody(launched.page)).toHaveAttribute("data-crew-summary", taskId);
    await expect(taskFact(rowSummaryBody(launched.page), "model")).toBeVisible();
    await expect(taskFact(rowSummaryBody(launched.page), "why")).toHaveCount(0);
    if (evidence)
      await regionShot(rowSummaryBody(launched.page), join(evidence, "after-summary.png"));
    await launched.page.mouse.move(4, 400);

    let why = await openRecord(launched, detail.key);
    await expect(why.locator("summary")).toHaveText(MODEL_WHY_WORDS.summary);
    if (evidence)
      await regionShot(recordCard(launched.page), join(evidence, "after-record-closed.png"));
    await pressKey(why.locator("summary"), "Enter");
    const shown = await readWhy(why);
    if (evidence) {
      await regionShot(recordCard(launched.page), join(evidence, "after-record-open.png"));
      await heroShot(launched.app, launched.page, { region: why, name: "why-this-model-steps" });
    }
    const names = new Map([
      [
        `${CLAUDE.provider}/${CLAUDE.id}`,
        CLAUDE_MODELS.find((each) => each.id === CLAUDE.id)?.name,
      ],
      ...shown.others.map((other) => [other.model, other.name] as const),
    ]);
    expect(shown).toEqual({
      open: true,
      label: `${reason}. ${modelChoiceLine(detail.modelChoice, (model) => names.get(model) ?? model)}`,
      steps: [
        { step: "kind", value: m.modelWhyKindBuild() },
        { step: "difficulty", value: expect.any(String) },
        { step: "model", value: expect.stringContaining("20%") },
      ],
      others: [{ model: `${CODEX.provider}/${CODEX.id}`, name: expect.not.stringContaining("/") }],
    });
    // The model's reason lives only there: the footnote no longer says it.
    await expect(taskFact(recordCard(launched.page), "reason")).toHaveCount(0);

    await launched.page.evaluate(() => window.infinitary.quota.refresh());
    const refreshed = await readWhy(why);
    expect(refreshed).toEqual(shown);
    await launched.close();

    launched = await launchSignedInClaude(CLAUDE_ACCOUNT, { ...options, homeDir });
    await expandDock(launched.page, "now");
    await openGroup(launched.page, "landed");
    why = await openRecord(launched, detail.key);
    await pressKey(why.locator("summary"), "Enter");
    const restarted = await readWhy(why);
    expect(restarted).toEqual(shown);
    await test.info().attach("why-this-model-readings", {
      body: JSON.stringify({ initial: shown, refreshed, restarted }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await launched.close();
  }
});
