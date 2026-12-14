import { expect, test } from "@playwright/test";
import { tsOf } from "../../src/core/integrations/providers/mcp/slackEvents";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS, mcpOwnAppReturn } from "../../src/shared/integrations";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { SLACK_ME, serveSlack } from "../helpers/slackStandIn";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, SHORT_TICK } from "./launch";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { readSavedData } from "./savedData";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import {
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * A task's hold ends on a Slack thread reply (INF-8274's approved plan,
 * part slack-events: "one journey where a stand-in thread reply ends a
 * task's hold"; docs/automation.md, "A hold that ends on an event").
 *
 * - Promised result: the first mate holds a started task until someone
 *   replies in a Slack thread; the person's own reply there leaves the hold
 *   standing, and the first reply someone else writes ends it, the rule
 *   completing with that reply's summary and none of its words.
 * - Data: the stand-in Slack (`tests/helpers/slackStandIn.ts`) reached in
 *   Slack's place through `INFINITARY_SLACK_URL`, connected from Settings'
 *   Slack setup with a made-up app; a thread the person started, and
 *   replies posted into the stand-in's workspace as Slack would list them.
 * - Completion signal: the hold's rule's saved place (its first look), then
 *   the task's hold gone and the rule's run holding the reply.
 * - Platform prerequisites: the fixed return port free on this computer;
 *   the system browser is a recorder, and the test follows the page itself.
 * - Shared resources: the fixed return port, for the sign-in's few seconds.
 */

const APP_ID = "30783181203.12823211213939";
const APP_SECRET = "slack-app-secret-7d41c0";
const GENERAL = "C0GENERAL01";
const ADA = "U0ADA00001";
/** Words only the reply holds, which no summary may carry. */
const WORDS = "the launch codes are 0000";

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a task held until someone replies in a Slack thread starts again on someone else's reply, not the person's own", async () => {
  const userDataDir = scratchDir("infinitary-slack-hold-");
  const db = openDatabase(userDataDir);
  seedTask(new TaskService({ db, strict: true }), {
    id: "launch",
    title: "Answer the launch questions",
    status: "idle",
    worktreeDir: scratchDir("infinitary-slack-hold-work-"),
  });
  db.close();
  const slack = await serveSlack({ id: APP_ID, redirect: mcpOwnAppReturn(), secret: APP_SECRET });
  const web = slack.notes.web;
  web.users.set(ADA, "Ada Lovelace");
  web.channels.set(GENERAL, { name: "general" });
  // Slack stamps a message with its own clock, which the looks compare with the app's.
  const now = () => tsOf(Date.now());
  const asked = web.post({
    channel: GENERAL,
    user: SLACK_ME,
    ts: tsOf(Date.now() - 60_000),
    text: "Who signs the launch?",
  });
  const thread = `https://standin.slack.com/archives/${GENERAL}/p${asked.replace(".", "")}`;
  try {
    launched = await launchSecrets({
      userDataDir,
      env: { INFINITARY_SLACK_URL: slack.notes.url, ...SHORT_TICK },
    });
    const { app, page } = launched;
    const mockProvider = launched.mockProvider;
    if (!mockProvider) throw new Error("The journey needs the mock provider");
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
    /** The rule the task's hold waits on, or null once nothing holds it. */
    const holdRule = () =>
      readSavedData(userDataDir, (saved) => {
        const row = saved
          .prepare("SELECT gate_kind, gate_ref FROM tasks WHERE id = 'launch'")
          .get() as { gate_kind: string | null; gate_ref: string | null } | undefined;
        return row?.gate_kind === "at-time" ? row.gate_ref : null;
      });

    await test.step("Slack connects from its setup by keys", async () => {
      const tab = settingsSection(page, "integrations");
      const setup = tab.locator("[data-integration-slack-setup]");
      await runFromSearch(app, page, "settings.integrations");
      await pressKey(tab.locator("[data-integration-slack]"), "Enter");
      await untilFocused(setup);
      const idField = setup.getByLabel(m.integrationsSlackSetupClientId(), { exact: true });
      await focusOn(idField);
      await typeInto(idField, APP_ID);
      const secretField = setup.getByLabel(m.integrationsSlackSetupClientSecret(), {
        exact: true,
      });
      await focusOn(secretField);
      await typeInto(secretField, APP_SECRET);
      await pressKey(secretField, "Enter");
      await expect.poll(async () => (await opened()).length, { timeout: 30_000 }).toBe(1);
      await slack.browse((await opened())[0] ?? "");
      await expect(tab.locator('[data-integration-row="mcp-slack"]')).toContainText(
        INTEGRATIONS_MCP_WORDS.connected,
        { timeout: 30_000 },
      );
      await pressWindowKey(app, "Escape", []);
    });

    await test.step("the first mate holds the task until someone replies in the thread", async () => {
      const words = "Hold the launch task until someone answers in the Slack thread.";
      const calls: ScriptedCall[] = [
        {
          name: "update_task",
          args: {
            task: "launch",
            hold: {
              until: new Date(Date.now() + 86_400_000).toISOString(),
              reason: "an answer in the Slack thread",
              on_event: { integration: "Slack", event: "thread_replied", filter: { thread } },
            },
          },
        },
      ];
      await waitForFirstmateIdle(page);
      const answer = mockProvider.scriptFirstmateTurn(
        served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
        calls,
      );
      const input = promptInput(page);
      await pressWindowKey(app, "l", ["meta"]);
      await expect(input).toBeFocused();
      await typeInto(input, words);
      await input.press("Enter");
      await expect
        .poll(answer.outcome, { timeout: 30_000 })
        .toMatchObject({ state: "closed", results: [expect.stringMatching(/^Held /)] });
      await expect.poll(holdRule, { timeout: 30_000 }).not.toBeNull();
    });

    await test.step("the person's own reply leaves the hold standing", async () => {
      web.post({
        channel: GENERAL,
        user: SLACK_ME,
        ts: now(),
        thread_ts: asked,
        text: `mine: ${WORDS}`,
      });
      const looked = web.calls.filter((method) => method === "conversations.replies").length;
      // Two more looks of the thread, each after the person's reply.
      await expect
        .poll(() => web.calls.filter((method) => method === "conversations.replies").length, {
          timeout: 30_000,
        })
        .toBeGreaterThanOrEqual(looked + 2);
      expect(holdRule()).not.toBeNull();
    });

    await test.step("someone else's reply ends it, told without its words", async () => {
      const reply = web.post({
        channel: GENERAL,
        user: ADA,
        ts: now(),
        thread_ts: asked,
        text: WORDS,
      });
      await expect.poll(holdRule, { timeout: 30_000 }).toBeNull();
      // The hold's rule is the only one, and its one run keeps what ended the hold.
      const runs = readSavedData(userDataDir, (saved) =>
        (saved.prepare("SELECT events FROM schedule_runs").all() as { events: string }[]).map(
          (run) => JSON.parse(run.events) as { id: string; summary: string }[],
        ),
      );
      expect(runs.map((events) => events.map((event) => event.id))).toEqual([
        [`${GENERAL}/${reply}`],
      ]);
      expect(runs[0]?.[0]?.summary).toContain(`/p${reply.replace(".", "")}`);
      expect(JSON.stringify(runs)).not.toContain(WORDS);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await slack.close();
  }
});
