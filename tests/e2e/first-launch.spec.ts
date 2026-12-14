import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { STANDARD_PLACEHOLDER } from "@shared/firstRun";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import {
  STAGE_GREETING_STARTERS,
  STAGE_GREETING_SUB,
  STAGE_GREETING_TITLE,
} from "@shared/stageGreeting";
import { WELCOME_FIRSTMATE_STARTER, WELCOME_TITLE } from "@shared/welcome";
import { GATE_HOME_TITLE, gateIntro } from "../../src/renderer/src/app/firstRunGateWords";
import { scratchDir } from "../helpers/scratchDirs";
import { expectClaudeConnected } from "./claudeAccount";
import { claudeSeatRequests, NO_CLAUDE_LOGIN_USER, otherSeatRequests } from "./claudeSeat";
import {
  DICTATION_KEY,
  firstRunHintOnThisComputer,
  hintOnThisComputer,
  holdPastTheHold,
} from "./dictation";
import {
  chooseWhereFirstMateLives,
  committedStageGreeting,
  EARLY_WORDS,
  reloadTypingEarly,
} from "./firstLaunch";
import { type LaunchedApp, launchApp } from "./launch";
import { atRest, expectClearOf, minimumWindowSize, resizeWindow, within } from "./layout";
import { claudeAccountFolder, signedInClaudeHome, writeMockClaudeClient } from "./mockClaudeClient";
import { MOCK_KEY_PROVIDER_ID, mockProviderOverrideModelsJson } from "./mockModels";
import { ANSWER_PROMPT_MARKER, MOCK_ANSWER_TITLE, startMockProvider } from "./mockProvider";
import { movePanelTo } from "./panelLayout";
import { promptInput } from "./prompt";
import { seedQuotaFixture } from "./quotaFixtures";
import { cardReply, expectNoCard, showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * The first launch (captain decisions 2026-09-19; docs/first-launch.md).
 *
 * A fresh install has no model that can answer, so the stage carries the
 * gate - a caption under the character and the provider chip row, with the
 * input disabled and hold-to-talk ignored - and the Intelligence tab shows
 * nothing it has not measured. Connecting through the stage's own chip (a
 * key pasted into the provider's own prompt: the one sign-in that needs no
 * browser) closes the gate, the caption dissolves, the input reads the
 * first-run hint, and the host commits one approved Firstmate-owned note without inference. The captain's first turn returns the standard hint, and a
 * relaunch keeps all of it.
 *
 * The models.json here defines no custom provider: the base runtime serves
 * nothing, and the key-signed account's runtime - reading the same
 * app-scoped file - sends every turn to the mock server.
 */
let launched: LaunchedApp;
// Made per launch, never at module load: Playwright's runner loads this file
// too, and a directory made there outlives every worker's cleanup.
const clients = () => ({
  INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")),
});

async function connectThroughGate(page: Page): Promise<void> {
  const gate = page.locator("[data-first-run-gate]");
  await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
  await chooseWhereFirstMateLives(page, "here");
  await gate.locator(`[data-connect-provider="${MOCK_KEY_PROVIDER_ID}"]`).click();
  await gate.locator("[data-connect-method]").getByRole("button", { name: "API key" }).click();
  const aside = gate.locator("[data-connect-aside]");
  await aside.locator("input[type='password']").fill("sk-first-launch");
  await aside.getByRole("button", { name: "Submit" }).click();
}

/** The Tasks panel on its rail, collapsed: the header the welcome's words point at. */
const collapsedTasks = (page: Page) =>
  page.locator('[data-rail="right"] > [data-side-panel="now"][data-side-panel-collapsed]');

test.beforeEach(async () => {
  const provider = await startMockProvider();
  launched = await launchApp({
    reuseMockProvider: provider,
    modelsJson: mockProviderOverrideModelsJson,
    env: clients(),
  });
});

test.afterEach(async () => {
  if (launched) {
    await launched.close();
    await launched.mockProvider?.close();
  }
});

test("first-launch cards stay reachable with collapsed, expanded or one-sided panels", async () => {
  const { app, page } = launched;
  const gate = page.locator("[data-first-run-gate]");
  await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
  // Captain, INF-417: the first screen's heading and the first mate's introduction.
  await expect(gate.locator("[data-gate-title]")).toHaveText(GATE_HOME_TITLE);
  await expect(gate.locator("[data-mac-choice]")).toHaveText(gateIntro());
  await connectThroughGate(page);
  await committedStageGreeting(page);
  await promptInput(page).fill(`Where should I begin? ${ANSWER_PROMPT_MARKER}`);
  await promptInput(page).press("Enter");
  await expect(shownCard(page, MOCK_ANSWER_TITLE)).toBeVisible({ timeout: 30_000 });
  const layer = page.locator("[data-card-layer]");
  const readings: unknown[] = [];
  const reachable = async (state: string) => {
    await atRest(layer);
    await expectClearOf(
      page,
      layer.locator("[data-card-presentation]"),
      page.locator("[data-prompt-dock]"),
    );
    readings.push(
      await layer.evaluate((element) => ({
        window: window.innerWidth,
        card: element.getBoundingClientRect().toJSON(),
      })),
    );
    await page.screenshot({ path: test.info().outputPath(`${state}.png`) });
  };
  await expect(page.locator('[data-rail="left"] > [data-side-panel="activity"]')).toHaveAttribute(
    "data-side-panel-collapsed",
  );
  await expect(collapsedTasks(page)).toBeVisible();
  await reachable("fresh-collapsed-both");
  for (const size of [await minimumWindowSize(app), { width: 1280, height: 800 }]) {
    await resizeWindow(app, page, size);
    await reachable(`collapsed-${size.width}`);
  }
  await resizeWindow(app, page, { width: 1200, height: 800 });
  for (const x of ["left", "right"] as const) {
    await movePanelTo(
      page,
      "activity",
      { x, y: "bottom" },
      { collapsedPanels: { activity: false }, hiddenPanels: {} },
    );
    await expect(page.locator(`[data-rail="${x}"] > [data-side-panel="activity"]`)).toBeVisible();
    await reachable(`expanded-${x}`);
    await page.getByRole("button", { name: "Collapse Activity" }).click();
    await reachable(`collapsed-${x}`);
  }
  await page.evaluate(() =>
    window.infinitary.settings.setLayout({
      collapsedPanels: {},
      hiddenPanels: { activity: true },
      placements: {},
    }),
  );
  await reachable("tasks-only-right");
  await page.evaluate(() =>
    window.infinitary.settings.setLayout({
      collapsedPanels: {},
      hiddenPanels: { activity: true, now: true },
      placements: {},
    }),
  );
  await reachable("no-panels");
  await showCard(page, MOCK_ANSWER_TITLE);
  await cardReply(page).field.fill("Where should I begin?");
  await cardReply(page).field.press("Enter");
  await expect(layer.locator("[data-card-thread]")).toBeVisible({ timeout: 30_000 });
  for (const x of ["left", "right"] as const) {
    await movePanelTo(
      page,
      "activity",
      { x, y: "bottom" },
      { collapsedPanels: { activity: false }, hiddenPanels: {} },
    );
    for (const width of [1200, 1728]) {
      await resizeWindow(app, page, { width, height: width === 1728 ? 1000 : 800 });
      await reachable(`thread-${x}-${width}`);
    }
  }
  writeFileSync(
    test.info().outputPath("card-reachability.json"),
    JSON.stringify(readings, null, 2),
  );
});

// Source: user feedback that the first answer hid behind the welcome (INF-9573, part stage-greeting).
test("fresh key setup shows the stage greeting without inference, restores it, and clears it on the first turn", async () => {
  const { page, mockProvider } = launched;
  if (!mockProvider) throw new Error("no mock provider");
  mockProvider.failFirstmate(true);
  const gate = page.locator("[data-first-run-gate]");
  await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
  await expect(promptInput(page)).toBeDisabled();
  await page.keyboard.down(DICTATION_KEY);
  await holdPastTheHold(page);
  await expect(page.locator("[data-screen-label]")).toHaveAttribute(
    "data-screen-label",
    "Null state",
  );
  await page.keyboard.up(DICTATION_KEY);
  await chooseWhereFirstMateLives(page, "here");
  await gate.locator(`[data-connect-provider="${MOCK_KEY_PROVIDER_ID}"]`).click();
  const choice = gate.locator("[data-connect-method]");
  await choice.getByRole("button", { name: "API key" }).click();
  const aside = gate.locator("[data-connect-aside]");
  await aside.locator("input[type='password']").fill("sk-first-launch");
  await page.screenshot({ path: test.info().outputPath("first-launch-api-key.png") });
  await aside.getByRole("button", { name: "Submit" }).click();
  await expect(promptInput(page)).toBeEnabled();
  await expect(page.getByPlaceholder(firstRunHintOnThisComputer())).toBeEnabled();
  const initial = await committedStageGreeting(page);
  await expectNoCard(page, WELCOME_TITLE);
  expect(mockProvider.requestBodies()).toEqual([]);

  const min = await minimumWindowSize(launched.app);
  await resizeWindow(launched.app, page, min);
  const greeting = page.locator("[data-stage-greeting]");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((theme) => window.infinitary.settings.setAppearance({ theme }), theme);
    await expect(page.locator("[data-theme]").first()).toHaveAttribute("data-theme", theme);
    await expect(greeting.locator("[data-stage-greeting-title]")).toHaveText(STAGE_GREETING_TITLE);
    await expect(greeting.locator("[data-stage-greeting-sub]")).toHaveText(STAGE_GREETING_SUB);
    await expectClearOf(page, greeting, page.locator("[data-prompt-dock]"));
    const input = await promptInput(page).boundingBox();
    const viewport = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    if (!input || !viewport) throw new Error("missing input bounds");
    expect(within(input, { x: 0, y: 0, ...viewport })).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`stage-greeting-ready-${theme}.png`) });
  }
  await promptInput(page).fill("a draft stays here");
  await page.evaluate(() => window.infinitary.app.firstRun());
  await expect(promptInput(page)).toHaveValue("a draft stays here");
  await expect(promptInput(page)).toBeFocused();

  const { userDataDir, homeDir } = launched;
  await launched.close();
  launched = await launchApp({
    userDataDir,
    homeDir,
    reuseMockProvider: mockProvider,
    modelsJson: mockProviderOverrideModelsJson,
    env: clients(),
  });
  const restored = await committedStageGreeting(launched.page);
  expect(restored.record).toEqual(initial.record);
  expect(mockProvider.requests()).toBe(0);

  // Pressing Build something new drafts "Build me " without sending; sending clears the greeting
  // and brings the first answer card up alone in front, with the greeting words in first-mate context.
  mockProvider.failFirstmate(false);
  await launched.page.locator('[data-stage-starter="build"]').click();
  await expect(promptInput(launched.page)).toHaveValue("Build me ");
  await promptInput(launched.page).fill(`Build me a habit tracker ${ANSWER_PROMPT_MARKER}`);
  await promptInput(launched.page).press("Enter");
  await expect(launched.page.locator("[data-stage-greeting]")).toHaveCount(0);
  await expect(
    launched.page.getByPlaceholder(hintOnThisComputer(STANDARD_PLACEHOLDER)),
  ).toBeVisible();
  await expect.poll(() => mockProvider.requestBodies().length).toBeGreaterThan(0);
  expect(mockProvider.requestBodies()[0]).toContain(STAGE_GREETING_TITLE);
  await expect(shownCard(launched.page, MOCK_ANSWER_TITLE)).toBeVisible({ timeout: 30_000 });
  const cards = await launched.page.evaluate(() => window.infinitary.cards.list());
  expect(cards.map((c) => c.title)).toEqual([MOCK_ANSWER_TITLE]);
  const afterTurn = await launched.page.evaluate(() => window.infinitary.app.firstRun());
  expect(afterTurn.firstTurnAt).not.toBeNull();
  await launched.close();
  launched = await launchApp({
    userDataDir,
    homeDir,
    reuseMockProvider: mockProvider,
    modelsJson: mockProviderOverrideModelsJson,
    env: clients(),
  });
  await expect(promptInput(launched.page)).toBeEnabled();
  await expect(launched.page.locator("[data-stage-greeting]")).toHaveCount(0);
  expect(await launched.page.evaluate(() => window.infinitary.app.firstRun())).toEqual(afterTurn);
});

test("the stage greeting's starters draft by keys, and folder and firstmate starters open the folder picker", async () => {
  const { app, page, mockProvider } = launched;
  if (!mockProvider) throw new Error("no mock provider");
  mockProvider.failFirstmate(true);
  await connectThroughGate(page);
  await committedStageGreeting(page);
  await resizeWindow(app, page, await minimumWindowSize(app));

  const greeting = page.locator("[data-stage-greeting]");
  const prompt = promptInput(page);
  const requests = mockProvider.requests();

  await test.step("outcome starters put their words in the message box by keys without sending", async () => {
    const [build, , clone, find] = STAGE_GREETING_STARTERS;
    await pressKey(greeting.locator('[data-stage-starter="build"]'), "Enter");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(build.words);
    expect(await prompt.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(
      build.words.length,
    );
    await pressKey(greeting.locator('[data-stage-starter="clone"]'), " ");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(clone.words);
    await pressKey(greeting.locator('[data-stage-starter="find"]'), "Enter");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(find.words);
    await expect(greeting).toBeVisible();
    expect(mockProvider.requests()).toBe(requests);
    expect((await page.evaluate(() => window.infinitary.app.firstRun())).firstTurnAt).toBeNull();
  });

  const standInPicker = (path: string | null) =>
    app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (async () =>
        chosen
          ? { canceled: false, filePaths: [chosen] }
          : { canceled: true, filePaths: [] }) as typeof dialog.showOpenDialog;
    }, path);

  await test.step("the folder starter opens the folder picker, adds the project, and drafts In <project>, ", async () => {
    const folderButton = greeting.locator('[data-stage-starter="folder"]');
    const projects = () => page.evaluate(() => window.infinitary.repos.list());
    const before = await projects();
    await prompt.fill("my own words");
    await standInPicker(null);
    await pressKey(folderButton, "Enter");
    await expect(prompt).toHaveValue("my own words");
    expect(await projects()).toEqual(before);

    const folder = scratchDir("infinitary-greeting-folder-");
    await standInPicker(folder);
    await pressKey(folderButton, "Enter");
    await expect.poll(async () => (await projects()).length).toBe(before.length + 1);
    const added = (await projects()).find((repo) => !before.some((had) => had.id === repo.id));
    if (!added) throw new Error("the folder starter added no project");
    expect(added.path.endsWith(basename(folder))).toBe(true);
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(`In ${added.name}, my own words`);
    await expect(greeting).toBeVisible();
    expect((await page.evaluate(() => window.infinitary.app.firstRun())).firstTurnAt).toBeNull();
  });

  await test.step("the kunchenguid/firstmate starter opens the folder picker and drafts the migration ask", async () => {
    const firstmateButton = greeting.locator('[data-stage-starter="firstmate"]');
    await expect(firstmateButton).toHaveText(WELCOME_FIRSTMATE_STARTER.label);
    await prompt.fill("");
    await standInPicker(null);
    await pressKey(firstmateButton, "Enter");
    await expect(prompt).toHaveValue("");

    const folder = scratchDir("infinitary-greeting-firstmate-");
    await standInPicker(folder);
    await pressKey(firstmateButton, "Enter");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(
      `Move my projects over from the kunchenguid/firstmate folder at ${folder}`,
    );
    await expect(greeting).toBeVisible();
  });
});

// The approved ready-to-type plan: the box takes keys from the first frame,
// and only a send waits for the gate's read (docs/composer.md, "At launch").
test("a fresh profile keeps words typed before it has read the gate, sends none, and still gets its stage greeting", async () => {
  const { page, mockProvider } = launched;
  if (!mockProvider) throw new Error("no mock provider");
  mockProvider.failFirstmate(true);
  const gate = page.locator("[data-first-run-gate]");
  await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
  await reloadTypingEarly(page);
  await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
  const early = await page.evaluate(() => window.earlyInput);
  expect(early.seen).toBeGreaterThan(0);
  expect(early.took).toEqual([EARLY_WORDS]);
  expect(await page.evaluate(() => window.infinitary.app.firstRun())).toMatchObject({
    gateOpen: true,
    welcomeState: "pending",
    firstTurnAt: null,
  });
  await expect(promptInput(page)).toHaveValue(EARLY_WORDS);
  await page.screenshot({ path: test.info().outputPath("early-typing-gate.png") });

  await connectThroughGate(page);
  await expect(page.getByPlaceholder(firstRunHintOnThisComputer())).toBeEnabled();
  await committedStageGreeting(page);
  expect(mockProvider.requestBodies()).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("early-typing-greeting.png") });
});

test("a Mac with only Claude: connecting it on the stage closes the gate, and the Firstmate answers on Claude", async () => {
  // A person who already uses Claude Code on this Mac, and nothing else.
  // Connect never takes the Terminal's login: it signs in afresh into the
  // new account's own folder, and the Firstmate runs there (W1 S12;
  // docs/claude-client.md, "Each Claude account's own folder"), through the
  // SDK's own client against the mock provider. The app runs as a user the
  // Keychain holds no Claude login for, so no read reaches the person's own
  // (tests/e2e/claudeSeat.ts).
  const mockProvider = await startMockProvider();
  mockProvider.failFirstmate(true);
  const quotaDir = seedQuotaFixture(scratchDir("infinitary-quota-fixture-"), {
    generatedAt: new Date().toISOString(),
    fetchedAt: Date.now(),
    providers: [],
  });
  const app = await launchApp({
    reuseMockProvider: mockProvider,
    modelsJson: mockProviderOverrideModelsJson,
    claudeTurns: { credential: "subscription", maxRetries: 0 },
    prepareHome: signedInClaudeHome,
    env: { USER: NO_CLAUDE_LOGIN_USER, INFINITARY_QUOTA_FIXTURE_DIR: quotaDir },
  });
  try {
    const { page } = app;
    const gate = page.locator("[data-first-run-gate]");
    await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath("first-launch-claude-caption.png") });

    // Claude signs in one way: the chip runs Claude Code's own sign-in into
    // a folder of the account's own.
    await chooseWhereFirstMateLives(page, "here");
    await gate.locator(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`).click();
    // An immediately arriving card can replace the null-state layer before
    // a test samples the caption's transient fade; assert the ready outcome.
    await expect(gate).toHaveCount(0, { timeout: 30_000 });
    const connected = await page.evaluate(async () =>
      (await window.infinitary.accounts.list()).find(
        (account) => account.providerId === "anthropic-claude",
      ),
    );
    if (!connected) throw new Error("The stage did not register the Claude account");
    await expectClaudeConnected(page, connected.id);
    expect(
      existsSync(join(claudeAccountFolder(app.homeDir, connected.id), "stub-credential")),
    ).toBe(true);
    const input = page.getByPlaceholder(firstRunHintOnThisComputer());
    await expect(input).toBeEnabled({ timeout: 10_000 });

    await committedStageGreeting(page);
    expect(mockProvider.requestBodies()).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("stage-greeting-claude-ready.png") });
    mockProvider.failFirstmate(false);
    expect(otherSeatRequests(mockProvider)).toEqual([]);
    const model = await page.evaluate(() => window.infinitary.settings.getFirstmateModel());
    expect(model?.provider).toBe(CLAUDE_PROVIDER_ID);

    await input.click();
    await input.fill(`what can you do? ${ANSWER_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(page.locator("[data-stage-greeting]")).toHaveCount(0);
    await expect
      .poll(
        () =>
          claudeSeatRequests(mockProvider).filter((body) => body.includes(ANSWER_PROMPT_MARKER))
            .length,
        { timeout: 45_000 },
      )
      .toBeGreaterThan(0);
    await expect(page.getByPlaceholder(hintOnThisComputer(STANDARD_PLACEHOLDER))).toBeVisible({
      timeout: 10_000,
    });
    // Request delivery and an idle input can precede the card broadcast.
    // Wait for the persisted answer itself, not an intermediate turn signal.
    await expect
      .poll(() =>
        page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title)),
      )
      .toContain(MOCK_ANSWER_TITLE);
  } finally {
    await app.close();
    await mockProvider.close();
  }
});
