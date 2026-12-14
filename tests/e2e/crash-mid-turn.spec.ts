import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { CRASH_HELD_WORDS } from "../../src/core/orchestrator/outageWakes";
import { RESTART_REPLAY_NOTE } from "../../src/core/orchestrator/wakes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import * as m from "../../src/shared/i18n/messages.generated";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { providerMessages, requestToolNames } from "./providerRequest";
import { openRecord, recordCard } from "./rails";
import { readSavedData } from "./savedData";
import { CRASH_REPLAY_PROMPT_MARKER, crashReplay } from "./scenarios/crashReplay";

/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"): a user's crewmate turn ran the app out of memory, and since
 * a cut never spends a try, every launch ran that turn again - seven
 * restarts in 41 minutes. The app is killed twice while one crewmate turn
 * runs, with no turn ending between, and the third launch runs it no more:
 * its lane is held with its message kept, its status says why, and the first
 * mate is told once with the ways on.
 */

const TITLE = `${CRASH_REPLAY_PROMPT_MARKER} on the release checklist`;

/** Ends the app the way an out-of-memory crash does: no quit, no disposal. */
async function crash(app: LaunchedApp): Promise<void> {
  const child = app.app.process();
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once("exit", () => resolve());
  });
  child.kill("SIGKILL");
  await exited;
}

test("a crewmate turn the app stops under twice in a row is held with its message kept, and the first mate is told once", async () => {
  // Its own app, since it kills and starts it again; one mock provider across every launch.
  test.setTimeout(360_000);
  const mockProvider = await startMockProvider({ scenarios: [crashReplay] });
  // A short grace, so the cut message is due again by the next launch's
  // sweep, and a short tick, so that sweep comes seconds after the launch.
  const env = { ...SHORT_TICK, INFINITARY_INBOX_GRACE_MS: "2000" };
  let app: LaunchedApp = await launchApp({ reuseMockProvider: mockProvider, env });
  /** Each time the crewmate was handed its message: a model call opening on words for it. */
  const deliveries = () =>
    mockProvider
      .requestBodies()
      .filter(
        (body) =>
          body.includes(CRASH_REPLAY_PROMPT_MARKER) &&
          !body.includes(FIRSTMATE_PERSONA) &&
          requestToolNames(body).includes("report") &&
          providerMessages(body).at(-1)?.role === "user",
      );
  /** The first mate's model calls that carry the held lane's wake. */
  const toldFirstmate = () =>
    mockProvider
      .requestBodies()
      .filter((body) => body.includes(FIRSTMATE_PERSONA) && body.includes(CRASH_HELD_WORDS));
  const relaunch = async () => {
    const { userDataDir, homeDir } = app;
    app = await launchApp({ reuseMockProvider: mockProvider, userDataDir, homeDir, env });
    await resizeWindow(app.app, app.page, { width: 1280, height: 900 });
  };
  let task = { id: "", key: "" };
  try {
    await resizeWindow(app.app, app.page, { width: 1280, height: 900 });

    await test.step("the captain asks for the work and its crewmate's turn runs", async () => {
      const input = promptInput(app.page);
      await expect(input).toBeEnabled({ timeout: 30_000 });
      await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
      await input.press("Enter");
      await expect.poll(() => deliveries().length, { timeout: 60_000 }).toBe(1);
      await expect.poll(() => mockProvider.heldRequests()).toBe(1);
      task = await app.page.evaluate(async (title) => {
        const found = (await window.infinitary.tasks.board()).tasks.find((t) => t.title === title);
        return { id: found?.id ?? "", key: found?.key ?? "" };
      }, TITLE);
    });
    expect(task.id).not.toBe("");

    await test.step("the app stops under the turn, and the next launch runs it again, saying so", async () => {
      await crash(app);
      await relaunch();
      await expect.poll(() => deliveries().length, { timeout: 120_000 }).toBe(2);
      expect(providerMessages(deliveries()[1] ?? "").at(-1)?.text).toContain(RESTART_REPLAY_NOTE);
    });

    await test.step("the app stops under the replayed turn too, and the third launch holds it", async () => {
      await crash(app);
      await relaunch();
      // Either way the launch goes, the record is photographed in the state it reached.
      await expect
        .poll(() => toldFirstmate().length > 0 || deliveries().length > 2, { timeout: 120_000 })
        .toBe(true);
      await openRecord(app.page, task.key, task.id);
      await regionShot(
        recordCard(app.page),
        test.info().outputPath("record-after-two-crashes.png"),
      );

      expect(deliveries()).toHaveLength(2);
      expect(toldFirstmate().length).toBeGreaterThan(0);
      // Its rows are kept and held, never in flight: no sweep hands them over.
      const rows = readSavedData(
        app.userDataDir,
        (db) =>
          db
            .prepare("SELECT delivered_at, stuck_at FROM inbox WHERE recipient = ?")
            .all(task.id) as { delivered_at: number | null; stuck_at: number | null }[],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.delivered_at).toBeNull();
        expect(row.stuck_at).not.toBeNull();
      }
      await expect(recordCard(app.page).locator("[data-record-attention-title]")).toHaveText(
        m.taskPostureCrashHeld(),
      );
      // Its Now line says it is held, and its bar offers no Continue, which would run the turn again.
      await expect(recordCard(app.page).locator('[data-task-fact="now"]')).toContainText(
        m.taskRecordCrashHeldNote(),
      );
      await expect(
        recordCard(app.page).getByRole("button", { name: m.recordContinue(), exact: true }),
      ).toHaveCount(0);
      // The release note's hero pair, taken once, on a run that keeps a task's evidence.
      if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
        await heroShot(app.app, app.page, {
          region: recordCard(app.page),
          name: "crash-held-turn",
        });
    });

    await test.step("the first mate hears it once, with the ways on", async () => {
      const wake = toldFirstmate()[0] ?? "";
      expect(wake).toContain(`update_task task ${task.key} unstick restart`);
      expect(wake).toContain("steer_crewmate");
      // Told once: a later first mate turn does not carry the same wake again.
      const held = providerMessages(toldFirstmate().at(-1) ?? "").filter(
        (message) => message.role === "user" && message.text.includes(CRASH_HELD_WORDS),
      );
      expect(held).toHaveLength(1);
    });
  } finally {
    writeFileSync(
      test.info().outputPath("deliveries.txt"),
      [
        ...deliveries().map(
          (body, index) =>
            `--- crewmate delivery ${index + 1}\n${providerMessages(body).at(-1)?.text ?? ""}`,
        ),
        ...toldFirstmate().map(
          (body, index) =>
            `--- first mate call ${index + 1} carrying the held wake\n${
              providerMessages(body)
                .filter((message) => message.text.includes(CRASH_HELD_WORDS))
                .map((message) => message.text)
                .join("\n") || ""
            }`,
        ),
      ].join("\n\n"),
    );
    await app.close();
    await mockProvider.close();
  }
});
