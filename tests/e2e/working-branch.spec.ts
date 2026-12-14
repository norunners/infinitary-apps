import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { seedRepo } from "./githubStub";
import { launchApp } from "./launch";
import { heroShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { projectLine, projectSettings } from "./projects";
import { readSavedData } from "./savedData";
import { pressKey } from "./windowKeys";

/**
 * The captain's working-branch setting: Settings → Projects shows Working
 * branch, Enter saves a name, and a name with a space is refused with the
 * record unchanged. The completion signal is the saved `working_branch`.
 * Requires desktop Electron and local git; no sign-in or shared project.
 */
test("a project's working branch is saved by keys and a space is refused", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-working-branch-");
  const { repoDir } = seedRepo(userDataDir);
  // A save is refused for a branch missing where the project lives, so staging exists there.
  execFileSync("git", ["-C", repoDir, "branch", "staging"], { stdio: "pipe" });
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({ withMockProvider: true, userDataDir });
  try {
    const { page, app } = launched;
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 900);
    });
    const saved = () =>
      readSavedData(
        userDataDir,
        (savedDb) =>
          (
            savedDb
              .prepare("SELECT working_branch FROM repos WHERE id = ?")
              .get("repo-meterlab") as {
              working_branch: string | null;
            }
          ).working_branch,
      );

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Projects", exact: true }).click();
    await pressKey(projectLine(page, "repo-meterlab").getByRole("button"), "Enter");
    const row = projectSettings(page, "repo-meterlab");
    const field = row.getByRole("textbox", { name: "Working branch" });
    await expect(field).toBeVisible();
    await expect(field).toHaveValue("");
    expect(await saved()).toBeNull();

    const label = (name: string) =>
      page.locator("[data-project-group-label]").filter({ hasText: name });
    // The row, not the field: the padded crop has to end on a whole row.
    const policyRow = (title: string) =>
      row
        .getByText(title, { exact: true })
        .locator("xpath=ancestor::div[contains(@style,'border-top')][1]");
    const repositories = label("Repositories");
    const save = row.getByRole("button", { name: "Save" }).first();
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR) {
      await heroShot(app, page, {
        region: policyRow("Working branch"),
        anchors: [
          repositories,
          label("Changes"),
          policyRow("Where changes go"),
          policyRow("Require pull request checks"),
          policyRow("Ask before merging"),
          policyRow("Rigor"),
        ],
        name: "working-branch",
        ready: async () => {
          await repositories.scrollIntoViewIfNeeded();
        },
      });
    }
    await field.fill("staging");
    await expect(save).toBeEnabled();
    await pressKey(field, "Enter");
    await expect.poll(saved).toBe("staging");
    await expect(save).toBeDisabled();

    await field.fill("has space");
    await expect(field).toHaveValue("has space");
    await expect(save).toBeEnabled();
    await pressKey(field, "Enter");
    await expect(row.getByRole("alert")).toContainText("branch name");
    await expect.poll(saved).toBe("staging");

    await field.fill("");
    await pressKey(field, "Enter");
    await expect.poll(saved).toBeNull();

    await field.fill("-staging");
    await pressKey(field, "Enter");
    await expect(row.getByRole("alert")).toContainText("branch name");
    await expect.poll(saved).toBeNull();
  } finally {
    await launched.close();
  }
});
