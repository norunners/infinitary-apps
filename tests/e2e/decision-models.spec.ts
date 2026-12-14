import { existsSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CLASSIFIER_MAX_OUTPUT_TOKENS } from "../../src/core/orchestrator/seat";
import { KIND_CLASSIFIER_OPENING } from "../../src/core/pi/piResources";
import { MODELS_WORDS } from "../../src/renderer/src/settings/modelsWords";
import {
  DECISION_MODEL_CATALOG,
  type DecisionOffering,
  decisionCheckLine,
  decisionConsent,
  decisionKeyRejectedNote,
  decisionModelRow,
  providerDecisionConsent,
  providerDecisionLine,
} from "../../src/shared/decisions";
import {
  DECISION_APPROVAL_VERSION,
  DECISION_FIRST_APPROVAL_VERSION,
} from "../../src/shared/decisionUses";
import * as m from "../../src/shared/i18n/messages.generated";
import { OPENCODE_GO_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { CLAUDE_SEAT_ACCOUNT, launchClaudeSeat, say } from "./claudeSeat";
import { type LaunchedApp, launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import {
  CLASSIFY_CHORE_MARKER,
  type MockProviderServer,
  SPAWN_PROMPT_MARKER,
  startMockProvider,
} from "./mockProvider";
import { modelsSection } from "./modelsBoard";
import { promptInput } from "./prompt";
import { seedQuotaFixture } from "./quotaFixtures";
import { feedLine, startedLine, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * Decision models (S7b, captain-approved design
 * `fm3000-decision-models-s7-design-s1/report.md`). The three things this
 * spec is here to hold:
 *
 * - **Off by default means zero requests.** A fresh install spawns a
 *   crewmate - which classifies - and the stub endpoint never hears from
 *   it. That is the whole of "the user acts twice or nothing leaves".
 * - **On means ONE bounded request per spawn**, and the answer reaches the
 *   record as `classifier:jev/<model>`.
 * - **A vendor 401 is honest**: one feed line, the row says `key rejected`,
 *   and one of the user's own subscription models answers in its place with
 *   the reason on the routing decision - never a stall and never a card.
 *
 * - **A machine with only Claude signed in classifies on Claude**: the
 *   question goes to the machine's own client once, with room for hidden
 *   thinking before its one word (INF-1451), and the kind it answers
 *   reaches the record under Claude's model.
 *
 * The consent reaches the form from its shared owner; the focused consent
 * test owns the wording, while this journey holds the opt-in boundary.
 *
 * Like the live quota sensor's spec, only the endpoint's address is
 * redirected (a dev/e2e-gated override a packaged build refuses to read).
 * No real key exists anywhere in this file.
 *
 * Two apps, because the halves want opposite worlds: the Models board only
 * renders once an account's models are in the pool, and an account with a
 * fake credential cannot serve a crewmate turn. So the surface runs against
 * a seeded account the way the other Settings specs do, and the calls run
 * against the mock provider, driving the same four channels the buttons
 * drive.
 */

const STUB_KEY = "ts-live-e2e-0000000000";

type StubJev = {
  server: Server;
  url: string;
  /** Every request the app made, in order: what it sent and with which bearer. */
  seen: { bearer: string; contentType: string; body: unknown }[];
  /** 200 answers with a choice; set to 401 to play the vendor rejecting the key. */
  status: number;
  choice: string;
  confidence: number;
  /** The model the reply names as having answered. */
  served: string;
  /** The cost the reply states for the call, when it states one. */
  cost?: number;
};

async function startStubJev(): Promise<StubJev> {
  const stub: StubJev = {
    server: createServer(),
    url: "",
    seen: [],
    status: 200,
    choice: "chore",
    confidence: 0.93,
    served: "jev-1.13.0",
  };
  stub.server.on("request", (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = undefined;
      }
      stub.seen.push({
        bearer: (request.headers.authorization ?? "").replace(/^Bearer /, ""),
        contentType: request.headers["content-type"] ?? "",
        body,
      });
      if (stub.status !== 200) {
        response.writeHead(stub.status, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      // Respan's Span-01 models answer only their own span format, so a choice
      // question is a request they reject (INF-8891).
      if (String((body as { model?: unknown } | undefined)?.model).startsWith("respan/")) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unsupported question type" }));
        return;
      }
      const questions = Object.keys((body as { questions?: object } | undefined)?.questions ?? {});
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          model: stub.served,
          answers: {
            kind: {
              type: "choice",
              choice: stub.choice,
              confidence: stub.confidence,
              probabilities: { [stub.choice]: stub.confidence },
            },
            // The test question asked when a model is picked: "red" is a color.
            ...(questions.includes("check")
              ? {
                  check: {
                    type: "choice",
                    choice: "color",
                    confidence: 0.97,
                    probabilities: { color: 0.97 },
                  },
                }
              : {}),
          },
          usage: {
            input_tokens: 412,
            output_tokens: 0,
            ...(stub.cost === undefined ? {} : { cost: stub.cost }),
          },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => stub.server.listen(0, "127.0.0.1", resolve));
  const { port } = stub.server.address() as AddressInfo;
  stub.url = `http://127.0.0.1:${port}/v1/systemone`;
  return stub;
}

type TaskRow = { id: string; key: string; title: string; shape_json: string | null };

function readTasks(userDataDir: string): TaskRow[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare("SELECT id, key, title, shape_json FROM task_records ORDER BY created_at, seq")
        .all() as TaskRow[],
  );
}

function readReasons(userDataDir: string, taskId: string): string[] {
  return readSavedData(userDataDir, (db) =>
    (
      db
        .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ? ORDER BY id")
        .all(taskId) as { reasons_json: string }[]
    ).flatMap((row) => JSON.parse(row.reasons_json) as string[]),
  );
}

function readUsage(userDataDir: string): { provider: string | null; model: string | null }[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db.prepare("SELECT provider, model FROM usage_events ORDER BY id").all() as {
        provider: string | null;
        model: string | null;
      }[],
  );
}

function shapeOf(task: TaskRow): Record<string, unknown> {
  return JSON.parse(task.shape_json ?? "{}") as Record<string, unknown>;
}

/** Spawns one crewmate and waits for the classify-then-dispatch to land. */
async function spawnIn(launched: LaunchedApp, title: string): Promise<TaskRow> {
  const { page, userDataDir } = launched;
  const before = readTasks(userDataDir).length;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  await expect(startedLine(page, await taskKey(page, title))).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => readTasks(userDataDir).length, { timeout: 20_000 }).toBe(before + 1);
  const tasks = readTasks(userDataDir);
  return tasks[tasks.length - 1] as TaskRow;
}

let stub: StubJev;

test.beforeAll(async () => {
  stub = await startStubJev();
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => stub.server.close(() => resolve()));
});

/** One signed-in account, so the Models board has models to show. */
function seedCodexAccount(userDataDir: string): void {
  seedAccountStore(userDataDir, "openai-codex", "acct_codex_decisions", {
    recursive: true,
    mode: 0o700,
  });
  seedAccountAuth(
    userDataDir,
    "openai-codex",
    "acct_codex_decisions",
    {
      "openai-codex": {
        type: "oauth",
        access: "fake-access",
        refresh: "fake-refresh",
        expires: Date.now() + 30 * 24 * 3600 * 1000,
      },
    },
    { mode: 0o600 },
  );
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: "acct_codex_decisions",
        providerId: "openai-codex",
        label: "Personal",
        kind: "subscription_oauth",
        createdAt: Date.now(),
        enabled: true,
      },
    ],
    {},
    { mode: 0o600 },
  );
}

/** That account's allowance and its one model, the reading the Models board draws from. */
function codexQuotaFixture(): string {
  return seedQuotaFixture(
    scratchDir("infinitary-decisions-quota-"),
    {
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: [
        {
          provider: "codex",
          label: "Codex",
          accountId: "acct_codex_decisions",
          accountLabel: "Personal",
          status: "ok",
          stale: false,
          windows: [{ id: "weekly", label: "weekly", percentRemaining: 62 }],
        },
      ],
    },
    {
      generatedAt: new Date().toISOString(),
      models: [{ provider: "codex", id: "gpt-5.5", label: "gpt-5.5" }],
    },
  );
}

test.describe("the surface", () => {
  let launched: LaunchedApp;

  /** Idempotent: a test that left Settings open finds it open. */
  async function openDecisions(page: Page) {
    const settings = page.getByRole("button", { name: "Settings" });
    if (await settings.isVisible().catch(() => false)) await settings.click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const models = modelsSection(page);
    await expect(models).toBeVisible({ timeout: 20_000 });
    const head = models.getByRole("button", { name: /^Models/ });
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    return page.locator('[data-slot-group="decisions"]');
  }

  async function closeSettings(page: Page) {
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-screen-label]")).not.toHaveAttribute(
      "data-screen-label",
      "Settings",
    );
  }

  test.beforeAll(async () => {
    const fixtureDir = codexQuotaFixture();
    const userDataDir = scratchDir("infinitary-e2e-decisions-ui-");
    seedCodexAccount(userDataDir);
    launched = await launchApp({
      userDataDir,
      env: { INFINITARY_JEV_URL: stub.url, INFINITARY_QUOTA_FIXTURE_DIR: fixtureDir },
    });
  });

  test.afterAll(async () => {
    await launched.close();
  });

  test("turning it on takes the consent and the key, and stores neither in the row; removing it takes them back", async () => {
    const { page, userDataDir } = launched;
    await test.step("turning it on takes the consent and the key, and stores neither in the row", async () => {
      const group = await openDecisions(page);

      await group.getByRole("button", { name: "Decision model actions" }).click();
      await page.getByRole("menuitem", { name: "Use Jev (TypeSafe)" }).click();

      const dialog = page.getByRole("dialog", { name: "Turn on Jev" });
      const native = DECISION_MODEL_CATALOG.find((model) => model.id === "jev");
      if (!native) throw new Error("Jev is missing from the decision catalog");
      for (const paragraph of decisionConsent(native))
        await expect(dialog).toContainText(paragraph);
      const field = dialog.getByLabel("Jev key");
      // Write-only: a password field, empty, and nothing can read a stored key
      // back into it.
      await expect(field).toHaveAttribute("type", "password");
      await expect(field).toHaveValue("");
      await expect(field).toBeFocused();
      await field.fill(STUB_KEY);
      await dialog.getByRole("button", { name: "Turn on" }).click();
      await expect(dialog).toHaveCount(0);

      await expect
        .poll(() => page.evaluate(() => window.infinitary.models.decisions()))
        .toMatchObject({ settings: { answerer: { kind: "native", id: "jev" } } });

      // The key is its own 0600 file in its own 0700 directory - never the
      // settings row, which is read, exported and pushed.
      const keyFile = join(userDataDir, "decisions", "jev", "key");
      await expect.poll(() => existsSync(keyFile), { timeout: 10_000 }).toBe(true);
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
      expect(statSync(join(userDataDir, "decisions", "jev")).mode & 0o777).toBe(0o700);
      const row = readSavedData(
        userDataDir,
        (db) =>
          db.prepare("SELECT value FROM settings WHERE key = 'decisions'").get() as
            | { value: string }
            | undefined,
      );
      expect(row?.value ?? "").not.toContain(STUB_KEY);
      // Approved on this version's screen, which covers every use.
      expect(JSON.parse(row?.value ?? "{}").egress?.jev).toEqual({
        enabled: true,
        consentedVersion: DECISION_APPROVAL_VERSION,
      });
    });

    await test.step("removing it takes the key, the switch and the pick with it", async () => {
      const group = await openDecisions(page);
      await group.getByRole("button", { name: "Decision model actions" }).click();
      await page.getByRole("menuitem", { name: "Remove Jev" }).click();
      await expect
        .poll(() => page.evaluate(() => window.infinitary.models.decisions()))
        .toMatchObject({ settings: { answerer: { kind: "adapted", offering: "auto" } } });
      await closeSettings(page);

      await expect
        .poll(() => existsSync(join(userDataDir, "decisions", "jev")), { timeout: 10_000 })
        .toBe(false);
    });
  });

  test("Gemini Decision 1 turns on from the same menu, with Google's consent rows and a write-only key", async () => {
    const { page, userDataDir } = launched;
    const group = await openDecisions(page);
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await page.getByRole("menuitem", { name: "Use Gemini Decision 1 (Google)" }).click();

    const dialog = page.getByRole("dialog", { name: "Turn on Gemini Decision 1" });
    const native = DECISION_MODEL_CATALOG.find((model) => model.id === "gemini");
    if (!native) throw new Error("Gemini Decision 1 is missing from the decision catalog");
    for (const paragraph of decisionConsent(native)) await expect(dialog).toContainText(paragraph);
    const field = dialog.getByLabel("Gemini Decision 1 key");
    await expect(field).toHaveAttribute("type", "password");
    await expect(field).toBeFocused();
    await field.fill("AIza-e2e-stand-in-0000");
    await dialog.getByRole("button", { name: "Turn on" }).click();
    await expect(dialog).toHaveCount(0);

    await expect
      .poll(() => page.evaluate(() => window.infinitary.models.decisions()))
      .toMatchObject({ settings: { answerer: { kind: "native", id: "gemini" } } });
    // Its own approval: turning Gemini on never approves Jev.
    const row = readSavedData(
      userDataDir,
      (db) =>
        db.prepare("SELECT value FROM settings WHERE key = 'decisions'").get() as
          | { value: string }
          | undefined,
    );
    const egress = JSON.parse(row?.value ?? "{}").egress;
    expect(egress.gemini).toEqual({ enabled: true, consentedVersion: DECISION_APPROVAL_VERSION });
    expect(egress.jev).toBeUndefined();
    expect(row?.value ?? "").not.toContain("AIza-e2e-stand-in-0000");
    expect(statSync(join(userDataDir, "decisions", "gemini", "key")).mode & 0o777).toBe(0o600);

    await group.getByRole("button", { name: "Decision model actions" }).click();
    await page.getByRole("menuitem", { name: "Remove Gemini Decision 1" }).click();
    await expect
      .poll(() => existsSync(join(userDataDir, "decisions", "gemini")), { timeout: 10_000 })
      .toBe(false);
    await closeSettings(page);
  });
});

test.describe("the calls", () => {
  let launched: LaunchedApp;

  const spawn = (title: string) => spawnIn(launched, title);

  /**
   * Turns Jev on through the channels the form's button drives; the surface
   * half above proves the button drives them.
   */
  async function turnOnJev(): Promise<void> {
    const { page } = launched;
    const view = await page.evaluate(
      (key) => window.infinitary.models.setDecisionKey("jev", key),
      STUB_KEY,
    );
    expect(view.natives[0]).toMatchObject({ keyStored: true, consented: true });
    await page.evaluate(() =>
      window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "native", id: "jev" },
        egress: { jev: { enabled: true, consentedVersion: 1 } },
      }),
    );
  }

  test.beforeAll(async () => {
    launched = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_JEV_URL: stub.url },
    });
  });

  test.afterAll(async () => {
    await launched.close();
  });

  test("off by default: a fresh install classifies a spawn without touching the endpoint", async () => {
    const { userDataDir } = launched;
    const task = await spawn("Meter fix");

    // The classification happened - on one of the captain's own subscription
    // models, through the adapter, exactly as it did before S7.
    expect(String(shapeOf(task).kind_source ?? "")).toMatch(/^classifier/);
    expect(String(shapeOf(task).kind_source ?? "")).not.toContain("jev");
    expect(shapeOf(task).kind_detail).toBeUndefined();

    // And nothing left the machine for the new endpoint. Not "we did not
    // show it" - the endpoint was never called.
    expect(stub.seen).toEqual([]);
    // No key store exists either: the directory is made by a write, and
    // there has been no write.
    expect(existsSync(join(userDataDir, "decisions"))).toBe(false);
  });

  test("turned on, it answers one bounded request per spawn", async () => {
    const { userDataDir } = launched;
    stub.status = 200;
    await turnOnJev();

    const before = stub.seen.length;
    const task = await spawn("Wire the meter");

    // ONE request per spawn, with the captain's own key as a bearer and
    // nothing claiming to be a browser.
    const calls = stub.seen.slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.bearer).toBe(STUB_KEY);
    expect(calls[0]?.contentType).toBe("application/json");
    const sent = calls[0]?.body as {
      model: string;
      state: Record<string, unknown>;
      questions: Record<string, { criteria: Record<string, string> }>;
    };
    expect(sent.model).toBe("jev-latest");
    // Only the bounded fact set the consent copy enumerates.
    for (const name of Object.keys(sent.state)) {
      expect(["title", "goal", "user_words", "how_to_work", "repository", "basis"]).toContain(name);
    }
    // The abstention is withheld from the model, so its own distribution is
    // over the real options.
    expect(Object.keys(sent.questions.kind?.criteria ?? {})).not.toContain("unclear");

    // The answer reaches the record as the native model, and its certainty
    // is prose on the routing decision rather than a typed field.
    expect(shapeOf(task).kind).toBe("chore");
    expect(shapeOf(task).kind_source).toBe("classifier:jev/jev-1.13.0");
    expect(shapeOf(task)).not.toHaveProperty("kind_confidence");
    expect(shapeOf(task).kind_detail).toBe("p=0.93");
    expect(readReasons(userDataDir, task.id).join("\n")).toContain(
      "shape kind=chore (classifier:jev/jev-1.13.0)",
    );
    expect(readUsage(userDataDir)).toContainEqual({ provider: "typesafe", model: "jev-1.13.0" });
  });

  test("a rejected key is one feed line, a row that says so, and the captain's own model answering", async () => {
    const { page, userDataDir } = launched;
    await turnOnJev();
    stub.status = 401;
    const before = stub.seen.length;
    const task = await spawn("Read the trailer");

    // It tried once, was refused, and one of the captain's own subscription
    // models answered in its place - never a stall, never a card.
    expect(stub.seen.slice(before)).toHaveLength(1);
    expect(String(shapeOf(task).kind_source ?? "")).toMatch(/^classifier/);
    expect(String(shapeOf(task).kind_source ?? "")).not.toContain("jev");
    expect(String(shapeOf(task).kind_detail ?? "")).toContain(
      "decision model jev failed: key-rejected",
    );
    expect(readReasons(userDataDir, task.id).join("\n")).toContain("decision model jev failed");

    await expect(feedLine(page, decisionKeyRejectedNote(decisionModelRow("jev").name))).toBeVisible(
      {
        timeout: 20_000,
      },
    );
    const view = await page.evaluate(() => window.infinitary.models.decisions());
    expect(view.natives[0]?.state).toBe("key-rejected");
  });

  test("removing it stops the requests where they stand", async () => {
    const { page, userDataDir } = launched;
    await turnOnJev();
    await page.evaluate(() => window.infinitary.models.removeDecisionKey("jev"));
    await expect
      .poll(() => existsSync(join(userDataDir, "decisions", "jev")), { timeout: 10_000 })
      .toBe(false);

    stub.status = 200;
    const before = stub.seen.length;
    const task = await spawn("Back to our own");
    expect(stub.seen.slice(before)).toEqual([]);
    expect(String(shapeOf(task).kind_source ?? "")).not.toContain("jev");
  });
});

/**
 * Intent: INF-11679 - where the app keeps Secrets, a decision model's key
 * lives there, a key an earlier version kept in its own file moves in, and
 * each decision uses it with no question, since turning the model on with its
 * key was the consent.
 */
test("with Secrets, Jev's key moves in from its file, answers with no question, and is listed as kept for a decision model", async () => {
  const userDataDir = scratchDir("infinitary-decisions-secrets-");
  const keyDir = join(userDataDir, "decisions", "jev");
  // A run without Secrets keeps the key in its file, as every earlier version did.
  const earlier = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await earlier.page.evaluate(
      (key) => window.infinitary.models.setDecisionKey("jev", key),
      STUB_KEY,
    );
    expect(existsSync(join(keyDir, "key"))).toBe(true);
  } finally {
    await earlier.close();
  }
  let launched: LaunchedApp | undefined = await launchSecrets({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_JEV_URL: stub.url },
  });
  const savedText = () =>
    readSavedData(userDataDir, (db) =>
      JSON.stringify(db.prepare("SELECT key, value FROM settings").all()),
    );
  const jevKeys = async (page: Page) =>
    (await page.evaluate(() => window.infinitary.secrets.view())).entries.filter(
      (entry) => entry.consumer === "decision-models",
    );
  try {
    const first = launched;
    const { page } = first;
    await test.step("the earlier file moves into Secrets at start", async () => {
      await expect.poll(() => existsSync(keyDir), { timeout: 20_000 }).toBe(false);
      expect(await jevKeys(page)).toMatchObject([{ label: "Jev key", kept: true }]);
      const view = await page.evaluate(() => window.infinitary.models.decisions());
      expect(view.natives[0]).toMatchObject({ id: "jev", keyStored: true });
      expect(savedText()).not.toContain(STUB_KEY);
    });

    await test.step("a spawn's decision reaches Jev with the moved key, asking nothing", async () => {
      stub.status = 200;
      // The first approval screen covers task classification alone, so a
      // spawn asks Jev exactly one question; the later screen also turns on
      // default-on uses, and one of them can ask Jev again in the same spawn.
      await page.evaluate(
        (version) =>
          window.infinitary.models.setDecisions({
            version: 1,
            answerer: { kind: "native", id: "jev" },
            egress: { jev: { enabled: true, consentedVersion: version } },
          }),
        DECISION_FIRST_APPROVAL_VERSION,
      );
      const before = stub.seen.length;
      const task = await spawnIn(first, "Sweep the porch");
      expect(stub.seen.slice(before).map((call) => call.bearer)).toEqual([STUB_KEY]);
      expect(shapeOf(task).kind_source).toBe("classifier:jev/jev-1.13.0");
      const { history } = await page.evaluate(() => window.infinitary.secrets.view());
      expect(history.find((line) => line.state === "completed")).toMatchObject({ signIn: true });
      expect(
        await first.app.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations,
        ),
      ).toBe(0);
    });

    await test.step("a key given in Settings replaces it in Secrets", async () => {
      const replaced = "ts-live-e2e-1111111111";
      await page.evaluate((key) => window.infinitary.models.setDecisionKey("jev", key), replaced);
      expect(await jevKeys(page)).toHaveLength(1);
      expect(existsSync(keyDir)).toBe(false);
      expect(savedText()).not.toContain(replaced);
      const before = stub.seen.length;
      await spawnIn(first, "Oil the hinge");
      expect(stub.seen.slice(before).map((call) => call.bearer)).toEqual([replaced]);
    });

    // The spawns above need the mock provider alone, since an account with a
    // fake credential cannot serve a crewmate turn, while the Decisions row
    // sits on the Models board, which draws only once an account's models are
    // in. So the row's half restarts with one; the computer's custody outlives
    // the app, so the restart opens the same Secrets.
    const slots = await first.app.evaluate(() =>
      [...(globalThis as SecretsJourneyGlobal).secretsJourney.custody.slots].map(
        ([slot, bytes]) => [slot, bytes.toString("base64")] as const,
      ),
    );
    await first.close();
    launched = undefined;
    seedCodexAccount(userDataDir);
    const second = await launchSecrets({
      userDataDir,
      withMockProvider: true,
      leftCustody: new Map(slots.map(([slot, bytes]) => [slot, Buffer.from(bytes, "base64")])),
      env: { INFINITARY_JEV_URL: stub.url, INFINITARY_QUOTA_FIXTURE_DIR: codexQuotaFixture() },
    });
    launched = second;

    await test.step("after a restart, Secrets lists it as kept for a decision model, and Manage opens the Decisions row", async () => {
      expect(await jevKeys(second.page)).toMatchObject([{ label: "Jev key", kept: true }]);
      await runFromSearch(second.app, second.page, "settings.secrets");
      const secret = settingsSection(second.page, "secrets").locator("li[data-secret-row]", {
        hasText: m.settingsDecisionsKeyLabel({ model: "Jev" }),
      });
      const summary = secret.locator(":scope > details > summary");
      await focusOn(summary);
      await pressKey(summary, "Enter");
      await expect(secret.locator('[data-secrets-kept="decision-models"]')).toContainText(
        m.settingsSecretsKeptDecisionModels(),
      );
      await pressKey(
        secret.getByRole("button", { name: m.settingsSecretsManageInIntelligence() }),
        "Enter",
      );
      await expect(
        second.page.locator('[data-decision-row="answerer"]').getByRole("button", {
          name: m.settingsDecisionsActions(),
        }),
      ).toBeFocused();
    });

    await test.step("Remove forgets it", async () => {
      const view = await second.page.evaluate(() =>
        window.infinitary.models.removeDecisionKey("jev"),
      );
      expect(view.natives[0]).toMatchObject({ keyStored: false });
      expect(await jevKeys(second.page)).toEqual([]);
    });
  } finally {
    await launched?.close();
  }
});

/**
 * Claude's allowance from a fixture and, when asked, its model catalog: the
 * catalog ranks the slotted models for the walk. Without one - before the
 * first reading, or when it fails - the slots alone must still put the
 * cheapest first.
 */
function claudeQuotaFixture(withCatalog: boolean): string {
  const now = Date.now();
  return seedQuotaFixture(
    scratchDir("infinitary-decisions-claude-quota-"),
    {
      generatedAt: new Date(now).toISOString(),
      fetchedAt: now,
      providers: [
        {
          provider: "claude",
          label: "Claude",
          accountId: CLAUDE_SEAT_ACCOUNT,
          accountLabel: "kun@example.com",
          status: "ok",
          stale: false,
          windows: [{ id: "five_hour", label: "session", percentRemaining: 80 }],
        },
      ],
    },
    withCatalog
      ? {
          generatedAt: new Date(now).toISOString(),
          models: ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-5-5"].map((id) => ({
            provider: "claude",
            id,
            label: id,
          })),
        }
      : undefined,
  );
}

for (const world of [
  { name: "a Claude-only machine", withCatalog: true },
  { name: "a Claude-only machine with no model catalog", withCatalog: false },
]) {
  test.describe(world.name, () => {
    let mockProvider: MockProviderServer;
    let launched: LaunchedApp;

    test.beforeAll(async () => {
      mockProvider = await startMockProvider();
      launched = await launchClaudeSeat({
        mockProvider,
        env: { INFINITARY_QUOTA_FIXTURE_DIR: claudeQuotaFixture(world.withCatalog) },
      });
    });

    test.afterAll(async () => {
      await launched.close();
      await mockProvider.close();
    });

    test("classifies a spawn's kind on the machine's own Claude client", async () => {
      const { page, userDataDir } = launched;
      const title = `Please ${CLASSIFY_CHORE_MARKER}`;
      await say(page, `${SPAWN_PROMPT_MARKER} ${title}`);
      await expect(startedLine(page, await taskKey(page, title))).toBeVisible({
        timeout: 30_000,
      });
      const task = readTasks(userDataDir).find((row) => row.title === title);
      expect(task).toBeDefined();

      // The kind came from Claude's cheapest slotted model, answering the one
      // question through the adapter - not an abstention, not a failure.
      expect(shapeOf(task as TaskRow).kind).toBe("chore");
      expect(shapeOf(task as TaskRow).kind_source).toBe(
        "classifier:anthropic-claude/claude-haiku-5-5",
      );

      // The machine's own client asked it, once. Claude counts hidden thinking
      // as output, so the app sends no word-sized cap that thinking could use
      // up before the answer (INF-1451); the allowance is the client's own.
      const headers = mockProvider.requestHeaders();
      const asked = mockProvider
        .requestBodies()
        .filter(
          (body, index) =>
            body.includes(KIND_CLASSIFIER_OPENING) &&
            body.includes(CLASSIFY_CHORE_MARKER) &&
            headers[index]?.["user-agent"]?.startsWith("claude-cli/") === true,
        )
        .map(
          (body) => JSON.parse(body) as { model?: string; max_tokens?: number; thinking?: unknown },
        );
      expect(asked).toEqual([expect.objectContaining({ model: "claude-haiku-5-5" })]);
      expect(asked[0]?.max_tokens).toBeGreaterThan(CLASSIFIER_MAX_OUTPUT_TOKENS);

      expect(readUsage(userDataDir)).toContainEqual({
        provider: "anthropic-claude",
        model: "claude-haiku-5-5",
      });
    });
  });
}

test("a chosen model answers decisions in use or not, and a chosen model that is gone is never named", async () => {
  const mockProvider = await startMockProvider();
  const launched = await launchClaudeSeat({
    mockProvider,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: claudeQuotaFixture(true) },
  });
  const { page, userDataDir } = launched;
  const askedModels = () =>
    mockProvider
      .requestBodies()
      .filter((body) => body.includes(KIND_CLASSIFIER_OPENING))
      .map((body) => (JSON.parse(body) as { model?: string }).model);
  const spawn = async (title: string) => {
    await say(page, `${SPAWN_PROMPT_MARKER} ${title}`);
    await expect(startedLine(page, await taskKey(page, title))).toBeVisible({ timeout: 30_000 });
    const task = readTasks(userDataDir).find((row) => row.title === title);
    if (!task) throw new Error(`no task titled ${title}`);
    return shapeOf(task);
  };
  const openDecisions = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const head = modelsSection(page).getByRole("button", { name: /^Models/ });
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    return page.locator('[data-slot-group="decisions"]');
  };
  try {
    const chosen = "claude-sonnet-5-5";
    const before = await page.evaluate(() => window.infinitary.models.slots());
    const row = before.models.find(
      (model) => model.provider === "anthropic-claude" && model.id === chosen,
    );
    if (!row) throw new Error(`${chosen} is not listed`);
    for (const slot of row.slots) {
      await page.evaluate(
        ([key, level]) =>
          window.infinitary.models.setSlotMembership(key as string, level as "medium", false),
        [`anthropic-claude/${chosen}`, slot],
      );
    }
    const group = await openDecisions();
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await page.getByRole("menuitem", { name: "Use a specific model", exact: true }).click();
    await group
      .getByRole("button", { name: `Answer decisions with ${row.label}`, exact: true })
      .click();
    await expect
      .poll(async () => (await page.evaluate(() => window.infinitary.models.decisions())).pinned)
      .toBe("ready");
    await expect(group).toContainText(row.label);
    await page.keyboard.press("Escape");
    const asked = askedModels().length;
    const picked = await spawn(`Please ${CLASSIFY_CHORE_MARKER} on the chosen model`);
    expect(picked.kind_source).toBe(`classifier:anthropic-claude/${chosen}`);
    expect(askedModels().slice(asked)).toEqual([chosen]);

    const gone = "claude-sonnet-4-5";
    await page.evaluate(
      (offering) =>
        window.infinitary.models.setDecisions({
          version: 1,
          answerer: { kind: "adapted", offering },
          egress: {},
        }),
      `anthropic-claude/${gone}`,
    );
    expect((await page.evaluate(() => window.infinitary.models.decisions())).pinned).toBe(
      "fallback",
    );
    const reopened = await openDecisions();
    await expect(reopened.locator('[data-decision-row="answerer"]')).toBeVisible();
    await expect(reopened).not.toContainText(gone);
    await expect(modelsSection(page)).not.toContainText(gone);
    await page.keyboard.press("Escape");
    const walked = await spawn(`Please ${CLASSIFY_CHORE_MARKER} with the chosen model gone`);
    expect(walked.kind_source).toBe("classifier:anthropic-claude/claude-haiku-5-5");
  } finally {
    await launched.close();
    await mockProvider.close();
  }
});

test("OpenRouter selection uses its account, records what served it, remembers consent and falls back on no credit", async () => {
  const local = await startStubJev();
  // OpenRouter's reply names the dated model that answered and the cost of
  // the call, which is not Pi's catalog price for the same tokens.
  local.served = "typesafe/jev-1.13-20260917";
  local.cost = 0.0000317;
  const userDataDir = scratchDir("infinitary-e2e-openrouter-decisions-");
  const accountId = "acct_openrouter_decisions";

  seedAccountStore(userDataDir, "openrouter", accountId, { recursive: true, mode: 0o700 });
  seedAccountAuth(
    userDataDir,
    "openrouter",
    accountId,
    { openrouter: { type: "api_key", key: "fake-openrouter-decisions" } },
    { mode: 0o600 },
  );
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: accountId,
        providerId: "openrouter",
        label: "Personal",
        kind: "api_key",
        createdAt: Date.now(),
        enabled: true,
      },
    ],
    { openrouter: accountId },
    { mode: 0o600 },
  );
  const fixtureDir = seedQuotaFixture(
    scratchDir("infinitary-openrouter-decisions-quota-"),
    {
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: [
        {
          provider: "openrouter",
          label: "OpenRouter",
          accountId,
          accountLabel: "Personal",
          status: "ok",
          stale: false,
          windows: [],
        },
      ],
    },
    {
      generatedAt: new Date().toISOString(),
      models: [{ provider: "openrouter", id: "openai/gpt-4o-mini", label: "GPT-4o mini" }],
    },
  );
  const env = {
    INFINITARY_QUOTA_FIXTURE_DIR: fixtureDir,
    INFINITARY_OPENROUTER_DECISIONS_BASE_URL: local.url.replace(/\/systemone$/, ""),
  };
  const modelsJson = (port: number) => {
    const config = JSON.parse(mockModelsJson(port));
    config.providers.openrouter = { baseUrl: `http://127.0.0.1:${port}/v1` };
    return JSON.stringify(config);
  };
  let launched = await launchApp({ userDataDir, withMockProvider: true, modelsJson, env });
  await launched.page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
  const open = async () => {
    const page = launched.page;
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const head = modelsSection(page).getByRole("button", { name: /^Models/ });
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    return page.locator('[data-slot-group="decisions"]');
  };
  const spawn = async (title: string) => {
    await say(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
    await expect(startedLine(launched.page, await taskKey(launched.page, title))).toBeVisible({
      timeout: 30_000,
    });
    return readTasks(userDataDir).find((row) => row.title === title) as TaskRow;
  };
  try {
    let group = await open();
    const offered = (
      await launched.page.evaluate(() => window.infinitary.models.decisions())
    ).providers?.find((entry) => entry.provider === "openrouter")?.models;
    expect(offered).toBeDefined();
    expect(offered?.length).toBeGreaterThan(0);
    const offering = (id: string): DecisionOffering => {
      const model = offered?.find((entry) => entry.id === id);
      if (!model) throw new Error(`OpenRouter offers no ${id}`);
      return model;
    };
    const jev = offering("typesafe/jev-1.13");
    const kev = offering("jaredpalmer/kev-4b");
    expect(local.seen).toHaveLength(0);
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await launched.page
      .getByRole("menuitem", { name: MODELS_WORDS.decisionModelFrom("OpenRouter") })
      .click();
    const picker = group.getByRole("group", { name: "OpenRouter decision models" });
    await expect(picker.getByRole("button")).toHaveCount(offered?.length ?? 0);
    // Every decision model OpenRouter lists is offered, Respan's included (INF-8891).
    await expect(picker.getByRole("button", { name: /^Span-01 ·/ })).toBeVisible();
    await picker.getByRole("button", { name: /^Jev 1.13/ }).click();
    const dialog = launched.page.getByRole("dialog", {
      name: "Turn on Jev 1.13 through OpenRouter",
    });
    for (const sentence of providerDecisionConsent(jev, "openrouter"))
      await expect(dialog).toContainText(sentence);
    await expect(dialog.locator("input")).toHaveCount(0);
    await dialog.screenshot({ path: test.info().outputPath("openrouter-consent.png") });
    await dialog.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(group).toContainText(providerDecisionLine(jev, "openrouter"));
    await group.screenshot({ path: test.info().outputPath("openrouter-on.png") });
    // The pick turned on only after Jev answered the one test question, which
    // carries none of the person's words (INF-8891, check on pick).
    const checks = () =>
      local.seen.filter(
        (call) => "check" in ((call.body as { questions?: object }).questions ?? {}),
      );
    expect(checks()).toHaveLength(1);
    expect(checks()[0]?.body).toMatchObject({
      model: "typesafe/jev-1.13",
      state: { word: "red" },
    });
    // Span-01 refuses a choice question: its check leaves Jev the pick and
    // marks Span-01 until a later check passes.
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await launched.page
      .getByRole("menuitem", { name: MODELS_WORDS.decisionModelFrom("OpenRouter") })
      .click();
    const span = offering("respan/span-01");
    await picker.getByRole("button", { name: /^Span-01 ·/ }).click();
    await expect(picker.getByRole("status")).toHaveText(
      decisionCheckLine({ model: span.id, outcome: "refused" }, span, "openrouter") ?? "",
    );
    await expect(picker.getByRole("button", { name: /^Span-01 ·/ })).toContainText(
      m.settingsDecisionsCannotAnswer(),
    );
    expect(
      (await launched.page.evaluate(() => window.infinitary.models.decisions())).settings.answerer,
    ).toEqual({ kind: "provider", provider: "openrouter", model: "typesafe/jev-1.13" });
    await expect(group).toContainText(providerDecisionLine(jev, "openrouter"));
    await launched.page.keyboard.press("Escape");
    const checked = local.seen.length;
    const task = await spawn("OpenRouter decision work");
    // The captain asked that decision models be treated like the person's other
    // models, under one approval that covers every use: the captain's message
    // is checked on the chosen model too, so OpenRouter sees one reply check
    // and one classification, both on the person's own account
    // (docs/decision-models.md, "The uses").
    const asked = () =>
      local.seen
        .slice(checked)
        .flatMap((call) => Object.keys((call.body as { questions?: object }).questions ?? {}))
        .sort();
    await expect.poll(asked).toEqual(["correction", "kind"]);
    expect(local.seen.slice(checked).map((call) => call.bearer)).toEqual([
      "fake-openrouter-decisions",
      "fake-openrouter-decisions",
    ]);
    expect(new Set(local.seen.map((call) => call.bearer))).toEqual(
      new Set(["fake-openrouter-decisions"]),
    );
    expect(shapeOf(task)).toMatchObject({
      kind: "chore",
      kind_source: "classifier:openrouter/typesafe/jev-1.13-20260917",
      kind_detail: "p=0.93",
    });
    expect(readUsage(userDataDir)).toContainEqual({
      provider: "openrouter",
      model: "typesafe/jev-1.13-20260917",
    });
    const billed = readSavedData(userDataDir, (db) =>
      db
        .prepare(
          "SELECT task_id, account_id, model, model_source, input, cost, cost_source FROM usage_events WHERE provider = 'openrouter'",
        )
        .all(),
    );
    expect(billed).toContainEqual({
      task_id: task.id,
      account_id: accountId,
      model: "typesafe/jev-1.13-20260917",
      model_source: "served",
      input: 412,
      cost: 0.0000317,
      cost_source: "reported",
    });
    // The row's last answer belongs to the pick, whichever model served it.
    expect(
      (await launched.page.evaluate(() => window.infinitary.models.decisions())).providers?.find(
        (entry) => entry.provider === "openrouter",
      )?.last,
    ).toMatchObject({ value: "chore", tokens: 412 });
    await launched.close();
    launched = await launchApp({ userDataDir, withMockProvider: true, modelsJson, env });
    await launched.page.evaluate(() =>
      window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
    );
    group = await open();
    await expect(group).toContainText(providerDecisionLine(jev, "openrouter"));
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await launched.page
      .getByRole("menuitem", { name: MODELS_WORDS.decisionModelFrom("OpenRouter") })
      .click();
    await group.getByRole("button", { name: /^Kev 4B/ }).click();
    await expect(group).toContainText(providerDecisionLine(kev, "openrouter"));
    expect(checks().at(-1)?.body).toMatchObject({ model: "jaredpalmer/kev-4b" });
    await expect(launched.page.getByRole("dialog")).toHaveCount(0);
    await launched.page.keyboard.press("Escape");
    local.status = 402;
    const fallback = await spawn(`Please ${CLASSIFY_CHORE_MARKER}`);
    expect(shapeOf(fallback).kind_detail).toContain("decision model openrouter failed: no-credit");
    expect(shapeOf(fallback).kind).toBe("chore");
    expect(String(shapeOf(fallback).kind_source)).toMatch(/^classifier:openrouter\//);
    expect(shapeOf(fallback).kind_detail).toContain("answered by adapted:openrouter/");
    const journey = test.info().outputPath("openrouter-journey.json");
    writeFileSync(
      journey,
      JSON.stringify(
        { sent: local.seen, shape: shapeOf(task), billed, fallback: shapeOf(fallback) },
        null,
        2,
      ),
    );
    await test
      .info()
      .attach("OpenRouter decision journey", { path: journey, contentType: "application/json" });
    // Signing out removes the choice without removing the stored pick.
    await launched.page.evaluate((id) => window.infinitary.accounts.remove(id), accountId);
    const signedOut = await launched.page.evaluate(() => window.infinitary.models.decisions());
    expect(signedOut.providers).toEqual([]);
    expect(signedOut.settings.answerer).toEqual({
      kind: "provider",
      provider: "openrouter",
      model: "jaredpalmer/kev-4b",
    });
    await launched.page.getByRole("button", { name: "Settings", exact: true }).click();
    await launched.page.getByRole("tab", { name: "Intelligence" }).click();
    await expect(
      launched.page.getByRole("menuitem", {
        name: MODELS_WORDS.decisionModelFrom("OpenRouter"),
        exact: true,
      }),
    ).toHaveCount(0);
  } finally {
    await launched.close();
    local.server.closeAllConnections();
    await new Promise<void>((resolve) => local.server.close(() => resolve()));
  }
});

test("OpenCode Go's decision model is chosen from its own row, named with its cost, and answers on the Go account", async () => {
  // Intent: the approved plan for OpenCode Go's decision models - each
  // enabled, signed-in account whose catalog lists one offers "Use a
  // decision model from", the approval screen names the provider, the maker
  // and the cost, and the calls go to Go's decision address under the Go key.
  test.setTimeout(180_000);
  const local = await startStubJev();
  local.served = "jev-1.14.0";
  const userDataDir = scratchDir("infinitary-e2e-opencode-go-decisions-");
  const accountId = "acct_opencode_go_decisions";
  const goKey = "fake-opencode-go-decisions";
  seedAccountStore(userDataDir, OPENCODE_GO_PROVIDER_ID, accountId, {
    recursive: true,
    mode: 0o700,
  });
  seedAccountAuth(
    userDataDir,
    OPENCODE_GO_PROVIDER_ID,
    accountId,
    { [OPENCODE_GO_PROVIDER_ID]: { type: "api_key", key: goKey } },
    { mode: 0o600 },
  );
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: accountId,
        providerId: OPENCODE_GO_PROVIDER_ID,
        label: "Go",
        kind: "api_key",
        createdAt: Date.now(),
        enabled: true,
      },
    ],
    {},
    { mode: 0o600 },
  );
  const fixtureDir = seedQuotaFixture(
    scratchDir("infinitary-opencode-go-decisions-quota-"),
    {
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: [
        {
          provider: OPENCODE_GO_PROVIDER_ID,
          label: "OpenCode Go",
          accountId,
          accountLabel: "Go",
          status: "ok",
          stale: false,
          windows: [],
        },
      ],
    },
    {
      generatedAt: new Date().toISOString(),
      models: [{ provider: OPENCODE_GO_PROVIDER_ID, id: "gpt-6-luna", label: "GPT-6 Luna" }],
    },
  );
  // Go's chat models answer on the mock too, so a fallback never leaves this computer.
  const modelsJson = (port: number) => {
    const config = JSON.parse(mockModelsJson(port));
    config.providers[OPENCODE_GO_PROVIDER_ID] = { baseUrl: `http://127.0.0.1:${port}/v1` };
    return JSON.stringify(config);
  };
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    modelsJson,
    env: {
      INFINITARY_QUOTA_FIXTURE_DIR: fixtureDir,
      INFINITARY_OPENCODE_GO_DECISIONS_BASE_URL: local.url.replace(/\/systemone$/, ""),
    },
  });
  try {
    const { page } = launched;
    await page.evaluate(() =>
      window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
    );
    const offered = (
      await page.evaluate(() => window.infinitary.models.decisions())
    ).providers?.find((entry) => entry.provider === OPENCODE_GO_PROVIDER_ID)?.models;
    // The captain chose to offer all three of Go's decision models, with no scoring run first,
    // in the order Pi 1.8.0's opencode-go catalog lists them.
    expect(offered?.map((model) => model.id)).toEqual([
      "gemini-decision-1",
      "gpt-6-luna-decision",
      "jev-1.14",
    ]);
    const jev = offered?.find((model) => model.id === "jev-1.14");
    expect(jev).toEqual({
      id: "jev-1.14",
      name: "Jev 1.14",
      vendor: "TypeSafe",
      inputPrice: 0.042,
    });
    if (!jev) return;
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const head = modelsSection(page).getByRole("button", { name: /^Models/ });
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    const group = page.locator('[data-slot-group="decisions"]');
    await group.getByRole("button", { name: "Decision model actions" }).click();
    await page
      .getByRole("menuitem", { name: MODELS_WORDS.decisionModelFrom("OpenCode Go") })
      .click();
    const picker = group.getByRole("group", { name: "OpenCode Go decision models" });
    await expect(picker.getByRole("button")).toHaveCount(offered?.length ?? 0);
    await picker.getByRole("button", { name: /^Jev 1.14 · \$0.042/ }).click();
    const dialog = page.getByRole("dialog", { name: "Turn on Jev 1.14 through OpenCode Go" });
    for (const sentence of providerDecisionConsent(jev, OPENCODE_GO_PROVIDER_ID))
      await expect(dialog).toContainText(sentence);
    expect(local.seen).toHaveLength(0);
    await dialog.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(group).toContainText(providerDecisionLine(jev, OPENCODE_GO_PROVIDER_ID));
    // Go answered the test question on the Go account before the pick turned on.
    expect(local.seen).toHaveLength(1);
    await page.keyboard.press("Escape");
    const title = "OpenCode Go decision work";
    await say(page, `${SPAWN_PROMPT_MARKER} ${title}`);
    await expect(startedLine(page, await taskKey(page, title))).toBeVisible({ timeout: 30_000 });
    const task = readTasks(userDataDir).find((row) => row.title === title) as TaskRow;
    await expect.poll(() => local.seen.length).toBeGreaterThan(1);
    expect(new Set(local.seen.map((call) => call.bearer))).toEqual(new Set([goKey]));
    expect(shapeOf(task)).toMatchObject({
      kind: "chore",
      kind_source: "classifier:opencode-go/jev-1.14.0",
    });
    expect(readUsage(userDataDir)).toContainEqual({
      provider: OPENCODE_GO_PROVIDER_ID,
      model: "jev-1.14.0",
    });
    // A Go call that fails leaves the work to the person's own models, with the reason recorded.
    local.status = 402;
    const failedTitle = "OpenCode Go decision that fails";
    await say(page, `${SPAWN_PROMPT_MARKER} ${failedTitle}`);
    await expect(startedLine(page, await taskKey(page, failedTitle))).toBeVisible({
      timeout: 30_000,
    });
    const failed = readTasks(userDataDir).find((row) => row.title === failedTitle) as TaskRow;
    expect(shapeOf(failed).kind_detail).toContain("decision model opencode-go failed: no-credit");
    expect(String(shapeOf(failed).kind_source)).not.toMatch(/^classifier:opencode-go\/jev/);
    // Signing out of Go hides its choice and keeps the stored pick.
    await page.evaluate((id) => window.infinitary.accounts.remove(id), accountId);
    const signedOut = await page.evaluate(() => window.infinitary.models.decisions());
    expect(signedOut.providers).toEqual([]);
    expect(signedOut.settings.answerer).toEqual({
      kind: "provider",
      provider: OPENCODE_GO_PROVIDER_ID,
      model: "jev-1.14",
    });
    // With Go signed out, the next decision asks Go nothing and the person's own models answer.
    const askedOfGo = local.seen.length;
    const afterTitle = `After Go ${CLASSIFY_CHORE_MARKER}`;
    await say(page, `${SPAWN_PROMPT_MARKER} ${afterTitle}`);
    await expect(startedLine(page, await taskKey(page, afterTitle))).toBeVisible({
      timeout: 30_000,
    });
    const after = shapeOf(
      readTasks(userDataDir).find((row) => row.title === afterTitle) as TaskRow,
    );
    expect(local.seen).toHaveLength(askedOfGo);
    // fm-mock/mock-1 is the person's own model this test set at its start.
    expect(after).toMatchObject({ kind: "chore", kind_source: "classifier:fm-mock/mock-1" });
  } finally {
    await launched.close();
    local.server.closeAllConnections();
    await new Promise<void>((resolve) => local.server.close(() => resolve()));
  }
});

/**
 * Gemini Decision 1 (plan part gemini-decision-native): Google's Decisions API
 * on the person's own AI Studio key, against a stand-in server. The reply is
 * Google's documented shape: answers keyed by question id, and
 * `usage.total_input_tokens` with no cost. No request reaches Google.
 */
const GEMINI_KEY = "AIza-e2e-stand-in-0000";

type StubGemini = {
  server: Server;
  url: string;
  seen: { key: string; path: string; body: unknown }[];
  /** 200 answers with a choice; 401 plays Google rejecting the key, 403 a project that needs verifying. */
  status: number;
};

async function startStubGemini(): Promise<StubGemini> {
  const stub: StubGemini = { server: createServer(), url: "", seen: [], status: 200 };
  stub.server.on("request", (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = undefined;
      }
      stub.seen.push({
        key: String(request.headers["x-goog-api-key"] ?? ""),
        path: request.url ?? "",
        body,
      });
      response.writeHead(stub.status, { "content-type": "application/json" });
      if (stub.status !== 200) {
        response.end(JSON.stringify({ error: { code: stub.status, status: "ERROR" } }));
        return;
      }
      response.end(
        JSON.stringify({
          answers: {
            kind: {
              type: "choice",
              choice: "chore",
              probabilities: { chore: 0.91, fix: 0.09 },
              confidence: 0.91,
            },
          },
          usage: { total_input_tokens: 412 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => stub.server.listen(0, "127.0.0.1", resolve));
  const { port } = stub.server.address() as AddressInfo;
  stub.url = `http://127.0.0.1:${port}/v1beta/decisions`;
  return stub;
}

test.describe("Gemini Decision 1", () => {
  let launched: LaunchedApp;
  let gemini: StubGemini;

  async function spawn(title: string): Promise<TaskRow> {
    const { page, userDataDir } = launched;
    const before = readTasks(userDataDir).length;
    const input = promptInput(page);
    await input.click();
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    await expect(startedLine(page, await taskKey(page, title))).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => readTasks(userDataDir).length, { timeout: 20_000 }).toBe(before + 1);
    return readTasks(userDataDir).at(-1) as TaskRow;
  }

  async function turnOnGemini(): Promise<void> {
    const { page } = launched;
    const view = await page.evaluate(
      (key) => window.infinitary.models.setDecisionKey("gemini", key),
      GEMINI_KEY,
    );
    expect(view.natives.find((native) => native.id === "gemini")).toMatchObject({
      keyStored: true,
      consented: true,
    });
    await page.evaluate(() =>
      window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "native", id: "gemini" },
        egress: { gemini: { enabled: true, consentedVersion: 1 } },
      }),
    );
  }

  test.beforeAll(async () => {
    gemini = await startStubGemini();
    launched = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_GEMINI_DECISIONS_URL: gemini.url },
    });
  });

  test.afterAll(async () => {
    await launched.close();
    await new Promise<void>((resolve) => gemini.server.close(() => resolve()));
  });

  test("a fresh install makes zero requests to Google", async () => {
    const task = await spawn("Meter fix");
    expect(String(shapeOf(task).kind_source ?? "")).not.toContain("gemini");
    expect(gemini.seen).toEqual([]);
    expect(existsSync(join(launched.userDataDir, "decisions"))).toBe(false);
  });

  test("turned on, one request per spawn carries the key in x-goog-api-key and the answer is attributed to Gemini", async () => {
    const { userDataDir } = launched;
    gemini.status = 200;
    await turnOnGemini();
    const before = gemini.seen.length;
    const task = await spawn("Wire the meter");

    const calls = gemini.seen.slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.key).toBe(GEMINI_KEY);
    const sent = calls[0]?.body as {
      model: string;
      input: string;
      questions: Record<string, { type: string; criteria: Record<string, string> }>;
    };
    expect(sent.model).toBe("gemini-decision-1");
    expect(typeof sent.input).toBe("string");
    expect(sent.questions.kind?.type).toBe("choice");
    expect(Object.keys(sent.questions.kind?.criteria ?? {})).not.toContain("unclear");

    expect(shapeOf(task).kind).toBe("chore");
    expect(shapeOf(task).kind_source).toBe("classifier:gemini/gemini-decision-1");
    expect(shapeOf(task).kind_detail).toBe("p=0.91");
    expect(readUsage(userDataDir)).toContainEqual({
      provider: "google",
      model: "gemini-decision-1",
    });
    const keyFile = join(userDataDir, "decisions", "gemini", "key");
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  });

  test("a 403 is a passing state: your own models answer and the row keeps saying ready", async () => {
    const { page, userDataDir } = launched;
    await turnOnGemini();
    gemini.status = 403;
    const before = gemini.seen.length;
    const task = await spawn("Verify the project");
    expect(gemini.seen.slice(before)).toHaveLength(1);
    expect(String(shapeOf(task).kind_detail ?? "")).toContain(
      "decision model gemini failed: http-403",
    );
    expect(readReasons(userDataDir, task.id).join("\n")).toContain("decision model gemini failed");
    const view = await page.evaluate(() => window.infinitary.models.decisions());
    expect(view.natives.find((native) => native.id === "gemini")?.state).toBe("ready");
  });

  test("Google's 401 is the one rejection: one feed line and a row that says so", async () => {
    const { page } = launched;
    await turnOnGemini();
    gemini.status = 401;
    await spawn("Read the trailer");
    await expect(
      feedLine(page, decisionKeyRejectedNote(decisionModelRow("gemini").name)),
    ).toBeVisible({ timeout: 20_000 });
    const view = await page.evaluate(() => window.infinitary.models.decisions());
    expect(view.natives.find((native) => native.id === "gemini")?.state).toBe("key-rejected");
  });

  test("removing the key stops the requests", async () => {
    const { page, userDataDir } = launched;
    await turnOnGemini();
    expect(existsSync(join(userDataDir, "decisions", "gemini"))).toBe(true);
    await page.evaluate(() => window.infinitary.models.removeDecisionKey("gemini"));
    await expect
      .poll(() => existsSync(join(userDataDir, "decisions", "gemini")), { timeout: 10_000 })
      .toBe(false);
    gemini.status = 200;
    const before = gemini.seen.length;
    await spawn("Back to our own");
    expect(gemini.seen.slice(before)).toEqual([]);
  });
});
