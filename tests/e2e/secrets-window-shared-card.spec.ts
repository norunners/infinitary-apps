import { generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { hostPlatform } from "../../src/core/platform";
import {
  SECRET_DEVICE_WORDS,
  SECRET_ROWS_WORDS,
  SECRETS_WORDS,
  secretRowField,
} from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot, windowShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { clickInBody, shownCard, shownEntry } from "./stack";
import { MAC_ONLY_TAG } from "./tags";
import { pressKey } from "./windowKeys";

/**
 * INF-10968's approved plan, part 2, for the outside request #901 (approving
 * a series of secret uses asked for the system password once per use): an
 * approving Mac's window answers a shared Secrets card of seven crew uses
 * with one press, one confirmation there and one signed list
 * (`infinitary-secrets-decision/2`), and the home runs every ticked row and
 * refuses the unticked one without asking anything itself (docs/secrets.md,
 * "Uses that wait together" and "Remote decisions").
 * Data: two apps on `launchSecrets`' disposable custody with counting
 * confirmations, the window's own P-256 approval key, one invented secret,
 * seven tasks and a shell script that notes each run.
 * Completion signal: both apps' confirmation counts, which runs the script
 * noted, and each use's end and approval in the home's history.
 * Prerequisites: Electron and the built renderer; macOS, since the home
 * names a window that reports macOS as an approver. No account, native
 * store or network beyond the loopback link between the two apps.
 */

const PRO = "MacBook Pro";
const AIR = "MacBook Air";
const LABEL = "Release signing key";
const TASKS = Array.from({ length: 7 }, (_, i) => ({
  id: `window-shared-task-${i}`,
  title: `Upload nightly build ${i + 1}`,
}));

test("an approving Mac's window allows a shared card's ticked rows with one press", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(hostPlatform() !== "darwin", "the home lists a window that reports macOS");
  test.setTimeout(240_000);
  const cwd = realpathSync(scratchDir("secrets-window-shared-card-"));
  const ran = join(cwd, "ran");
  writeFileSync(join(cwd, "upload.sh"), `test -n "$KEY" && echo "$1" >> "${ran}"\n`);
  const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").sort() : []);
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const own = {
    device: randomUUID(),
    privateKey: pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: PRO } });
  let air: LaunchedApp | undefined;
  try {
    const confirmations = (app: LaunchedApp["app"]) =>
      app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
    const ref = await pro.app.evaluate(
      (_electron, label) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const view = await services.secrets.put({
            label,
            value: "invented-release-signing-value",
            expectedVersion: 0,
            expectedRevision: null,
            environment: "",
          });
          return view.entries.find((entry) => entry.label === label)?.ref ?? "";
        }),
      LABEL,
    );

    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({
      approver: Buffer.from(JSON.stringify(own)),
      env: { INFINITARY_DEVICE_NAME: AIR },
    });
    const win = air;
    await win.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(win.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    const paired = (await pro.page.evaluate(() => window.infinitary.devices.list())).find(
      ({ name }) => name === AIR,
    );
    if (!paired) throw new Error("The home did not list the linked window");

    await test.step("the window's key is enrolled on the home", async () => {
      await pro.page.evaluate(
        (id) => window.infinitary.secrets.action({ kind: "ask-phone", paired: id }),
        paired.id,
      );
      await pressKey(
        shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(AIR)).getByRole("button", {
          name: SECRET_DEVICE_WORDS.confirm,
          exact: true,
        }),
        "Enter",
      );
      await expect
        .poll(async () =>
          (await pro.page.evaluate(() => window.infinitary.secrets.view())).devices.map(
            ({ device }) => device,
          ),
        )
        .toEqual([own.device]);
    });

    const asked = await pro.app.evaluate(
      (_electron, { ref, tasks, cwd }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const requests: string[] = [];
          for (const [i, task] of tasks.entries()) {
            services.tasks.create({ ...task, prompt: task.title, repoId: null });
            const receipt = await services.secrets.commandFor({ task: task.id }).inject({
              id: `upload-${i}`,
              reason: task.title,
              cwd,
              argv: ["/bin/sh", "upload.sh", `--run-${i}`],
              env: { KEY: ref },
            });
            requests.push(receipt.request);
          }
          return requests;
        }),
      { ref, tasks: TASKS, cwd },
    );
    const seven = SECRET_ROWS_WORDS.title(7);
    const homeBefore = await confirmations(pro.app);
    const windowBefore = await confirmations(win.app);

    await test.step("one press in the window allows six ticked rows and refuses the seventh", async () => {
      await resizeWindow(win.app, win.page, { width: 1280, height: 1100 });
      const card = shownCard(win.page, seven);
      await expect(card).toBeVisible({ timeout: 30_000 });
      const last = asked[6] ?? "";
      const box = cardBody(win.page, seven).locator(`input[name="${secretRowField(last)}"]`);
      await expect(box).toBeChecked();
      await clickInBody(box);
      await expect(box).not.toBeChecked();
      await regionShot(shownEntry(win.page), test.info().outputPath("window-shared-card.png"));
      await pressKey(card.getByRole("button", { name: SECRETS_WORDS.once, exact: true }), "Enter");
      await expect
        .poll(runs, { timeout: 30_000 })
        .toEqual(TASKS.slice(0, 6).map((_, i) => `--run-${i}`));
      await expect(shownCard(win.page, seven)).toHaveCount(0);
      await expect(win.page.getByText(seven)).toHaveCount(0);
      await windowShot(win.page, test.info().outputPath("window-after-press.png"));
      expect(await confirmations(win.app)).toBe(windowBefore + 1);
      expect(await confirmations(pro.app)).toBe(homeBefore);
      const ends = await pro.app.evaluate(
        (_electron, requests) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
            const view = await services.secrets.view();
            return requests.map((request) => {
              const item = view.history.find((one) => one.request === request);
              return [item?.state, item?.approval ?? null];
            });
          }),
        asked,
      );
      expect(ends).toEqual([
        ...TASKS.slice(0, 6).map(() => ["completed", "remote"]),
        ["denied", null],
      ]);
    });
  } finally {
    await air?.close();
    await pro.close();
  }
});
