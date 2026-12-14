import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { keptPagesIn } from "../../src/core/browser/keptPages";
import { appPathsFor } from "../../src/core/paths";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { expectRecordBody, recordCard, taskFact } from "./rails";
import { clickInBody, shownCard } from "./stack";

import { taskTabs } from "./taskBrowser";

test("the enterprise controls plan hides the Browser tab and a previously saved browser door", async () => {
  const userDataDir = scratchDir("infinitary-managed-browser-record-");
  const policyDir = scratchDir("infinitary-managed-browser-policy-");
  const policyFile = join(policyDir, "managed-policy.json");
  writeFileSync(policyFile, '{"disableBrowser":true}');
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const task = seedTask(tasks, {
    id: "site-review",
    title: "Review the project’s website",
    status: "completed",
    outcome: "The website review is ready.",
  });
  tasks.close(task.id, {
    status: "done",
    reason: "answered",
    actor: "captain",
    text: "Review complete",
  });
  keptPagesIn((id) => join(appPathsFor(userDataDir).crewmatesDir, id)).write(task.id, {
    fact: {
      state: "stopped",
      stopped: "gone",
      quit: true,
      at: Date.now(),
      url: "http://localhost:5173/",
      site: "localhost:5173",
      session: "previous-run",
      generation: 1,
    },
  });
  new CardStore(db).upsert({
    id: "site-review-note",
    taskId: task.id,
    title: "Website review",
    author: "crewmate",
    priority: 50,
    meta: "Website",
    body: '<p>The review is ready.</p><a href="https://example.com/">Reference site</a>',
    status: "ready",
    createdAt: Date.now(),
    attachment: { kind: "page", label: "Open", taskId: task.id, path: "index.html" },
    actions: [],
  });
  db.close();

  const launched = await launchApp({
    userDataDir,
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
  });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const note = shownCard(page, "Website review");
    await expect(note.getByRole("button", { name: "Got it" })).toBeVisible();
    await expect(note.getByRole("button", { name: "Open", exact: true })).toHaveCount(0);
    await app.evaluate(({ shell }) => {
      const captured: string[] = [];
      (globalThis as unknown as { managedExternalUrls: string[] }).managedExternalUrls = captured;
      shell.openExternal = async (url) => {
        captured.push(url);
      };
    });
    await clickInBody(
      cardBody(page, "Website review").getByRole("link", { name: "Reference site" }),
    );
    await expect
      .poll(() =>
        app.evaluate(
          () => (globalThis as unknown as { managedExternalUrls: string[] }).managedExternalUrls,
        ),
      )
      .toEqual(["https://example.com/"]);
    await note.getByRole("link", { name: task.key, exact: true }).first().click();
    await expectRecordBody(page);
    await expect(taskTabs(page).strip).toBeVisible();
    await expect(taskTabs(page).strip.locator('[data-task-tab="browser"]')).toHaveCount(0);
    const openBrowser = taskFact(recordCard(page), "browser").locator("[data-browser-open]");
    await expect(openBrowser).toHaveCount(0);
    await regionShot(recordCard(page), test.info().outputPath("managed-task-browser.png"));
    await heroShot(app, page, {
      name: "managed-task-browser",
      region: recordCard(page),
      dir: test.info().outputPath("release-pictures"),
    });
    writeFileSync(policyFile, '{"disableBrowser":false}');
    await expect(taskTabs(page).strip.locator('[data-task-tab="browser"]')).toBeVisible();
    await expect(openBrowser).toBeVisible();
    await regionShot(recordCard(page), test.info().outputPath("task-card-after-policy-lift.png"));
  } finally {
    await launched.close();
  }
});

test("the enterprise controls plan still hands a person’s account sign-in to the default browser", async () => {
  const policyDir = scratchDir("infinitary-managed-sign-in-policy-");
  writeFileSync(join(policyDir, "managed-policy.json"), '{"disableBrowser":true}');
  const launched = await launchApp({
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
  });
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const captured: string[] = [];
      (globalThis as unknown as { managedExternalUrls: string[] }).managedExternalUrls = captured;
      shell.openExternal = async (url) => {
        captured.push(new URL(url).origin);
      };
    });
    const gate = page.locator('[data-first-run-gate="open"]');
    await page.locator('[data-gate-choice="here"]').click();
    await gate.locator('[data-connect-provider="openai-codex"]').click();
    const step = gate.locator('[data-sign-in-step="openai-codex"]');
    await step.getByRole("button", { name: /^Browser login/ }).click();
    await expect
      .poll(() =>
        app.evaluate(
          () => (globalThis as unknown as { managedExternalUrls: string[] }).managedExternalUrls,
        ),
      )
      .toEqual(["https://auth.openai.com"]);
  } finally {
    await launched.close();
  }
});
