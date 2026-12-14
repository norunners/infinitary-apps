import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, type Page, test } from "@playwright/test";
import { ProtectedSecrets } from "../../src/core/secrets/protected";
import { ACTIONS } from "../../src/shared/actions";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_ASK_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRET_QUESTION_WORDS,
  SECRETS_KEYRING_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
  type SecretAction,
  type SecretsView,
  secretsNamed,
} from "../../src/shared/secrets";
import { connectClient } from "../helpers/connectionClient";
import { disposableCustody } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import { selectDevice } from "./deviceFixtures";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { feedLine } from "./rails";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * INF-7970's approved plan, part 1 (docs/secrets.md, "From a window on another
 * computer"), the uses half: a window on another computer follows Secrets
 * changed elsewhere as they happen; reviews and cancels a waiting request; ends
 * a temporary read with one feed line; exports Use history to its own computer
 * and deletes it behind a question only that window shows; keeps every
 * control only the first mate's window has off, refused when sent anyway; and
 * a value typed there reaches no diagnostics or saved file of either app.
 * Data: the first mate on `launchSecrets`' disposable custody, an invented
 * calendar credential whose broker records delivery instead of reaching
 * Google, and a second app joined to it as a window, both on this computer
 * with their own data.
 * Completion signal: the window's rows, waiting line, status lines and the
 * file its export saved; the home's feed lines, uses and Secrets view; and
 * each app's own files.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network. Shared resources: none beyond the loopback link between the two.
 */

const CALENDAR = "Planning calendar";
const ADDED_AT_HOME = "Release signing key";
const ADDED_WHILE_FAILING = "Support inbox token";
const ADDED_WHILE_AWAY = "Status page token";
const TYPED_HERE = "Sentry DSN";
const TOKEN = "ya29.invented-calendar-window-proof";
const TYPED_VALUE = "https://invented-window-typed@example.invalid/7";
const REPLACED_VALUE = "https://invented-window-replaced@example.invalid/8";
const PHONE = { device: "3D1F9B42-7A6C-4E85-B0D3-5C2E8F1A9B64", label: "Planning iPhone" };
/** A link the stand-in phone claims from this Mac itself: a view that only controls, saying it is a phone. */
const PAIRED_FROM_HERE = {
  kind: "mac",
  window: true,
  user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
} as const;
const AIR = "MacBook Air";
const PRO = "MacBook Pro";

test("a window on another computer follows Secrets, reviews, cancels and ends uses, and handles Use history there", async () => {
  test.setTimeout(240_000);
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: PRO } });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(
      async (_electron, { label, token }) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        fixture.readProbe = { deliveries: 0, credentialMatched: true };
        fixture.core.services.secrets.registerBroker(
          fixture.httpBroker({
            id: "calendar-window-proof",
            label,
            resolve: () => ({
              url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
              method: "GET",
              credentials: {
                access: {
                  ref: "planning-calendar",
                  delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
                },
              },
              operation: "Read planning meetings",
              read: true,
              result: "Calendar response to the trusted owner only",
            }),
            send: async (_url, options) => {
              const probe = fixture.readProbe;
              if (!probe) throw new Error("No calendar proof was prepared.");
              probe.deliveries += 1;
              probe.credentialMatched &&=
                new Headers(options?.headers).get("authorization") === `Bearer ${token}`;
              return new Response(JSON.stringify({ items: [] }));
            },
          }),
        );
        // A change to the calendar is no short read, so its card offers Always: a saved decision.
        fixture.core.services.secrets.registerBroker(
          fixture.httpBroker({
            id: "calendar-window-always",
            label,
            resolve: () => ({
              url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
              method: "POST",
              credentials: {
                access: {
                  ref: "planning-calendar",
                  delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
                },
              },
              operation: "Add a planning meeting",
              read: false,
              result: "Calendar response to the trusted owner only",
            }),
            send: async () => new Response(JSON.stringify({ id: "invented-meeting" })),
          }),
        );
      },
      { label: CALENDAR, token: TOKEN },
    );
    const request = (id: string, broker = "calendar-window-proof") =>
      pro.app.evaluate(
        async (_electron, { id, broker }) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
            {
              id,
              reason: "Read the next planning meeting",
              broker,
              input: { calendar: "primary" },
            },
            "",
          ),
        { id, broker },
      );
    const homeView = () =>
      pro.app.evaluate(
        () =>
          (
            globalThis as SecretsJourneyGlobal
          ).secretsJourney.core.services.secrets.view() as Promise<SecretsView>,
      );
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    // The same build as the first mate's, so no Update the app card takes either window's stage.
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    // Joining starts the window over as the other Mac's, so the call is not awaited in it.
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    const section = settingsSection(page, "secrets");
    const rowOf = (label: string) => section.locator("li[data-secret-row]", { hasText: label });
    const waiting = section.locator("[data-secret-waiting]");
    const title = SECRET_APPROVAL_CARD_WORDS.title(secretsNamed([CALENDAR]), null);

    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    const there = m.settingsSecretsOnlyThere({ mac: PRO });

    await test.step("before Secrets are set up on the first mate's computer, Add is off in the window and names that computer", async () => {
      // Where the first mate's computer cannot confirm the person, setting up still comes first.
      await pro.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.canConfirm = false;
      });
      await openSecrets(page);
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await expect(add).toHaveAttribute("aria-description", there);
      const move = section.locator("[data-secrets-move]");
      await expect(move).toHaveAttribute("aria-disabled", "true");
      await expect(move).toHaveAttribute("aria-description", there);
      // Storage that is not set up yet is not locked: the window offers no Unlock.
      await expect(section).not.toContainText(m.settingsSecretsUnlockToUse());
      await pro.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.canConfirm = true;
      });
      await pro.app.evaluate(
        async (_electron, { label, token }) => {
          await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
            ref: "planning-calendar",
            label,
            value: token,
            expectedVersion: 0,
            expectedRevision: null,
            environment: "",
          });
        },
        { label: CALENDAR, token: TOKEN },
      );
      await expect(rowOf(CALENDAR)).toBeVisible();
      await expect(add).not.toHaveAttribute("aria-disabled", "true");
      await expect(move).not.toHaveAttribute("aria-disabled", "true");
    });

    await test.step("a secret added on the first mate's computer shows in the open window without a reload, clearing a failed read's line", async () => {
      // A read that failed leaves the unavailable line; the next one that works takes it away.
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await pro.app.evaluate(() => {
        const secrets = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
        const view = secrets.view;
        (globalThis as { restoreSecretsView?: () => void }).restoreSecretsView = () => {
          secrets.view = view;
        };
        secrets.view = async () => {
          throw new Error("storage read failed");
        };
      });
      await openSettingsOn(page);
      await expect(section.getByText(SECRETS_WORDS.unavailable, { exact: true })).toBeVisible();
      await pro.app.evaluate(() =>
        (globalThis as { restoreSecretsView?: () => void }).restoreSecretsView?.(),
      );
      await expect(rowOf(ADDED_AT_HOME)).toHaveCount(0);
      await pro.app.evaluate(async (_electron, label) => {
        await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
          label,
          value: "invented-release-signing-value",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
      }, ADDED_AT_HOME);
      await expect(rowOf(ADDED_AT_HOME)).toBeVisible();
      await expect(section.getByText(SECRETS_WORDS.unavailable, { exact: true })).toHaveCount(0);
    });

    await test.step("a value typed in the window, then its replacement, is kept on the first mate's computer and shows on its own page", async () => {
      await focusOn(add);
      await pressKey(add, "Enter");
      const name = section.getByLabel(SECRETS_WORDS.name, { exact: true });
      await expect(name).toBeFocused();
      await name.fill(TYPED_HERE);
      await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TYPED_VALUE);
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }),
        "Enter",
      );
      await expect(rowOf(TYPED_HERE)).toBeVisible();
      // Search in the window finds the first mate's secrets by name.
      const search = section.getByLabel(SECRETS_WORDS.search, { exact: true });
      await search.fill(CALENDAR);
      await expect(rowOf(CALENDAR)).toBeVisible();
      await expect(rowOf(TYPED_HERE)).toHaveCount(0);
      await search.fill("");
      const typed = rowOf(TYPED_HERE);
      await pressKey(typed.locator(":scope > details > summary"), "Enter");
      await pressKey(
        typed.getByRole("button", { name: SECRETS_WORDS.replace, exact: true }),
        "Enter",
      );
      const value = section.getByLabel(SECRETS_WORDS.value, { exact: true });
      await value.fill(REPLACED_VALUE);
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }),
        "Enter",
      );
      await expect(value).toHaveCount(0);
      // The first mate's own page shows the window's secret at its replaced version.
      await runFromSearch(pro.app, pro.page, "settings.secrets");
      const homeSection = settingsSection(pro.page, "secrets");
      await expect(
        homeSection.locator("li[data-secret-row]", { hasText: TYPED_HERE }),
      ).toBeVisible();
      expect((await homeView()).entries.find((entry) => entry.label === TYPED_HERE)?.version).toBe(
        2,
      );
      await pro.page.keyboard.press("Escape");
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(0);
    });

    await test.step("Review request brings the waiting card forward in the window, and Cancel request cancels the use with one feed line", async () => {
      const asked = await request("window-cancelled-read");
      expect(asked.state).toBe("waiting");
      await expect(waiting).toContainText(CALENDAR);
      // The first mate's own window sits in Settings, so a review that moved it would show.
      await runFromSearch(pro.app, pro.page, "settings.secrets");
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(1);
      await pressKey(
        waiting.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
        "Enter",
      );
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await expect(shownCard(page, title)).toBeVisible();
      // The first mate's own window stays where it was: the review was the other window's.
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(1);
      await pro.page.keyboard.press("Escape");
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(0);

      await openSecrets(page);
      const cancel = waiting.getByRole("button", {
        name: m.settingsSecretsCancelRequest(),
        exact: true,
      });
      // A failed Cancel keeps its line through a later read that works.
      await pro.app.evaluate(() => {
        const secrets = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
        const action = secrets.action;
        secrets.action = async () => {
          secrets.action = action;
          throw new Error("action failed");
        };
      });
      await pressKey(cancel, "Enter");
      const failed = section.getByText(SECRETS_WORDS.unavailable, { exact: true });
      await expect(failed).toBeVisible();
      await pro.app.evaluate(async (_electron, label) => {
        await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
          label,
          value: "invented-support-inbox-value",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
      }, ADDED_WHILE_FAILING);
      await expect(rowOf(ADDED_WHILE_FAILING)).toBeVisible();
      await expect(failed).toBeVisible();
      await expect(waiting).toContainText(CALENDAR);
      await pressKey(cancel, "Enter");
      await expect(waiting).toHaveCount(0);
      await expect(failed).toHaveCount(0);
      expect((await homeView()).uses.find((use) => use.request === asked.request)?.state).toBe(
        "cancelled",
      );
      await expect(
        feedLine(pro.page, m.secretsWindowCancelled({ computer: AIR, secret: CALENDAR })),
      ).toHaveCount(1);
      expect(
        await pro.app.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe?.deliveries,
        ),
      ).toBe(0);
    });

    await test.step("End access on a temporary read ends it from the window with one feed line", async () => {
      const asked = await request("window-allowed-read");
      expect(asked.state).toBe("waiting");
      // Approving a use stays a decision on the card; here the first mate's window gives it.
      await expect(cardBody(pro.page, title).locator("body")).toBeVisible();
      await runFromSearch(pro.app, pro.page, "focus.card-actions");
      await pressKey(
        shownCard(pro.page, title).getByRole("button", { name: SECRETS_WORDS.short, exact: true }),
        "Enter",
      );
      await expect
        .poll(
          async () => (await homeView()).uses.find((use) => use.request === asked.request)?.state,
        )
        .toBe("completed");
      const end = rowOf(CALENDAR).getByRole("button", { name: SECRETS_WORDS.end, exact: true });
      await expect(end).toBeVisible();
      await pressKey(end, "Enter");
      await expect(end).toHaveCount(0);
      expect((await homeView()).reads).toEqual([]);
      await expect(
        feedLine(pro.page, m.secretsWindowEnded({ computer: AIR, secret: CALENDAR })),
      ).toHaveCount(1);
      // The Settings act's own Activity line would be a second one.
      await expect(
        feedLine(pro.page, ACTIONS["secret-end-read"].done({ label: CALENDAR })),
      ).toHaveCount(0);
      expect((await request("window-after-end")).state).toBe("waiting");
      // History is deleted only once no use waits.
      await pressKey(
        waiting.getByRole("button", { name: m.settingsSecretsCancelRequest(), exact: true }),
        "Enter",
      );
      await expect(waiting).toHaveCount(0);
    });

    await test.step("Export history saves on the window's own computer, and Delete history asks only there", async () => {
      const saved = join(scratchDir("secrets-window-export-"), "secrets-history.json");
      await air?.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as never;
      }, saved);
      await secretsArea(page, "history");
      const history = section.getByRole("region", { name: SECRETS_WORDS.historyRegion });
      // The history is the first mate's computer's to keep, and the line says so.
      await expect(history).toContainText(`kept on ${PRO}`);
      await pressKey(
        history.getByRole("button", { name: m.settingsSecretsExportHistory(), exact: true }),
        "Enter",
      );
      await expect(history.getByRole("status")).toHaveText(m.settingsSecretsHistoryExported());
      const exported = readFileSync(saved, "utf8");
      expect(exported).toContain("window-allowed-read");
      expect(exported).not.toContain(TOKEN);

      const remove = history.getByRole("button", {
        name: m.settingsSecretsDeleteHistory(),
        exact: true,
      });
      await focusOn(remove);
      await pressKey(remove, "Enter");
      await expect(history).toContainText(SECRET_QUESTION_WORDS.historyTitle);
      await expect(
        history.getByRole("button", { name: SECRET_QUESTION_WORDS.keepHistory, exact: true }),
      ).toBeFocused();
      // The question is this window's: the first mate's own window has none open.
      expect((await homeView()).question).toBeNull();
      await runFromSearch(pro.app, pro.page, "settings.secrets");
      await secretsArea(pro.page, "history");
      const homeHistory = settingsSection(pro.page, "secrets").getByRole("region", {
        name: SECRETS_WORDS.historyRegion,
      });
      await expect(homeHistory).toBeVisible();
      await expect(homeHistory).not.toContainText(SECRET_QUESTION_WORDS.historyTitle);
      await pro.page.keyboard.press("Escape");
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(0);
      const confirm = history.getByRole("button", {
        name: SECRET_QUESTION_WORDS.deleteHistory,
        exact: true,
      });
      await focusOn(confirm);
      await pressKey(confirm, "Enter");
      await expect(section).toContainText(SECRET_QUESTION_WORDS.historyDeleted);
      await expect(feedLine(pro.page, m.secretsWindowHistory({ computer: AIR }))).toHaveCount(1);
      expect(
        (await homeView()).history.some((item) => item.request === "window-allowed-read"),
      ).toBe(false);
    });

    await test.step("each control only the first mate's window has is off in the window, in the state it shows in, and refused when sent", async () => {
      const confirmationsBefore = await pro.app.evaluate(
        () => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations,
      );
      // A saved decision, from Always on the first mate's card.
      const always = await request("window-saved-decision", "calendar-window-always");
      expect(always.state).toBe("waiting");
      await expect(cardBody(pro.page, title).locator("body")).toBeVisible();
      await runFromSearch(pro.app, pro.page, "focus.card-actions");
      await pressKey(
        shownCard(pro.page, title).getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
        "Enter",
      );
      await expect.poll(async () => (await homeView()).rules.length).toBe(1);
      // A phone that approves uses, set up on the first mate's computer with its code.
      const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
        .publicKey.export({ format: "der", type: "spki" })
        .toString("base64");
      const { link } = await pro.page.evaluate(() =>
        window.infinitary.devices.invite({ kind: "mac" }),
      );
      const grant = await claimLink(link, { ...PAIRED_FROM_HERE, name: PHONE.label });
      const phone = await connectClient(grant, { system: { system: "ios", chip: "arm64" } });
      try {
        const switchOn = (target: Page) =>
          target.locator(`[data-device-row="${grant.deviceId}"]`).getByRole("switch", {
            name: `${PHONE.label} ${SECRET_DEVICE_WORDS.approves.toLowerCase()}`,
            exact: true,
          });
        await toDevices(pro.page);
        await selectDevice(pro.page, grant.deviceId);
        await focusOn(switchOn(pro.page));
        await pressKey(switchOn(pro.page), "Space");
        await expect
          .poll(
            async () =>
              (await phone.invoke("inf:secrets:approvals", [{ device: PHONE.device }]))?.asked,
          )
          .toBe(true);
        await phone.invoke("inf:secrets:enroll", [{ ...PHONE, key }]);
        const homeRow = pro.page.locator(`[data-device-row="${grant.deviceId}"]`);
        const compare = homeRow.getByRole("button", {
          name: SECRET_DEVICE_WORDS.compare,
          exact: true,
        });
        await focusOn(compare);
        await pressKey(compare, "Enter");
        const enrollment = shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(PHONE.label));
        await pressKey(
          enrollment.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
          "Enter",
        );
        await expect(enrollment).toHaveCount(0);
        await expect.poll(async () => (await homeView()).devices.length).toBe(1);
        await pro.page.keyboard.press("Escape");

        // The window: the phone's switch in Devices, and Remove and Stop approvals in Secrets.
        await page.keyboard.press("Escape");
        await toDevices(page);
        await selectDevice(page, grant.deviceId);
        await expect(switchOn(page)).toHaveAttribute("aria-checked", "true");
        await expect(switchOn(page)).toHaveAttribute("aria-disabled", "true");
        await expect(switchOn(page)).toHaveAttribute("aria-description", there);
        await page.keyboard.press("Escape");
        await openSecrets(page);
        await secretsArea(page, "decisions");
        const remove = section.getByRole("button", { name: SECRETS_WORDS.remove, exact: true });
        await expect(remove).toHaveAttribute("aria-disabled", "true");
        await expect(remove).toHaveAttribute("aria-description", there);
        await secretsArea(page, "phone");
        const stop = section
          .getByRole("region", { name: SECRETS_WORDS.devicesRegion })
          .getByRole("button", { name: SECRETS_WORDS.stopApprovals, exact: true });
        await expect(stop).toHaveAttribute("aria-disabled", "true");
        await expect(stop).toHaveAttribute("aria-description", there);
        await secretsArea(page, "copy");
        const recovery = section.getByRole("region", { name: SECRETS_RECOVERY_WORDS.region });
        for (const name of [
          SECRETS_RECOVERY_WORDS.saveButton,
          SECRETS_RECOVERY_WORDS.restoreButton,
        ]) {
          const button = recovery.getByRole("button", { name, exact: true });
          await expect(button).toHaveAttribute("aria-disabled", "true");
          await expect(button).toHaveAttribute("aria-description", there);
        }
      } finally {
        await phone.close();
      }

      // Locked storage: a store other than GNOME Keyring opens only on that computer's screen.
      await page.keyboard.press("Escape");
      await pro.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.custody.state = "locked";
      });
      await expect.poll(async () => (await homeView()).availability).toBe("locked");
      await openSettingsOn(page);
      const unlock = section.getByRole("button", {
        name: m.settingsSecretsUnlockAgain(),
        exact: true,
      });
      await expect(unlock).toHaveAttribute("aria-disabled", "true");
      const screenThere = SECRETS_KEYRING_WORDS.screenThere(PRO);
      await expect(unlock).toHaveAttribute("aria-description", screenThere);
      await pro.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.custody.state = "open";
      });
      expect(
        (
          await pro.app.evaluate(() =>
            (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.action({
              kind: "unlock",
            }),
          )
        ).availability,
      ).toBe("available");
      await expect(rowOf(CALENDAR)).toBeVisible();

      const entry = (await homeView()).entries.find((one) => one.label === CALENDAR);
      if (!entry) throw new Error("no row");
      expect(
        (
          await page.evaluate((input) => window.infinitary.secrets.action(input), {
            kind: "unlock",
          } as SecretAction)
        ).message,
      ).toBe(screenThere);
      const refused: SecretAction[] = [
        { kind: "copy", ref: entry.ref, version: entry.version, revision: entry.revision },
        { kind: "clear-copy" },
        { kind: "backup-recovery" },
        { kind: "restore-recovery" },
        { kind: "start-over" },
        { kind: "save-rules", rules: [] },
        { kind: "forget-device", device: PHONE.device },
        { kind: "ask-phone", paired: grant.deviceId },
        { kind: "cancel-phone", paired: grant.deviceId },
      ];
      for (const action of refused)
        expect(
          (await page.evaluate((input) => window.infinitary.secrets.action(input), action)).message,
          action.kind,
        ).toBe(there);
      const fixture = await pro.app.evaluate(() => {
        const { clipboard, confirmations } = (globalThis as SecretsJourneyGlobal).secretsJourney;
        return { clipboard, confirmations };
      });
      expect(fixture.clipboard).toEqual({ held: null, writes: 0, clears: 0 });
      // The refused requests asked for no confirmation beyond the first mate's own two above.
      expect(fixture.confirmations).toBe(confirmationsBefore + 2);
      const after = await homeView();
      expect(after.rules).toHaveLength(1);
      expect(after.devices).toHaveLength(1);
    });

    await test.step("a value typed in the window reaches no diagnostics or saved file of either app", async () => {
      const launched = air;
      if (!launched) throw new Error("no window");
      await launched.close();
      air = undefined;
      for (const dir of [
        launched.userDataDir,
        launched.diagnosticsDir,
        pro.userDataDir,
        pro.diagnosticsDir,
      ])
        for (const file of filesUnder(dir))
          for (const typed of [TYPED_VALUE, REPLACED_VALUE])
            expect(readFileSync(file).includes(typed), `${typed} in ${file}`).toBe(false);
    });
  } finally {
    await air?.close();
    await pro.close();
  }
});

// The approved plan for a first mate's computer with no screen (part 4, keyring-from-window;
// docs/secrets.md, "From a window on another computer"): where the first mate's store is GNOME
// Keyring, a window on another computer sets up its login keyring with the password typed twice,
// and unlocks it with the password, saying so when it is wrong; the password reaches no
// diagnostics or saved file of either app. Data: the first mate on `launchSecrets`' disposable
// custody with a stand-in for GNOME Keyring's password methods, and a second app joined as a
// window. Completion: the window's form, notice and rows, and the stand-in store's state.
test("a window on another computer sets up and unlocks a GNOME Keyring there with its password", async () => {
  test.setTimeout(180_000);
  const FIRST = "invented-keyring-first";
  const CHOSEN = "invented-keyring-chosen";
  const pro = await launchSecrets({
    keyringPassword: FIRST,
    env: { INFINITARY_DEVICE_NAME: PRO },
  });
  let air: LaunchedApp | undefined;
  try {
    const store = () =>
      pro.app.evaluate(() => {
        const { custody, keyring } = (globalThis as SecretsJourneyGlobal).secretsJourney;
        return { lacks: custody.lacks, state: custody.state, password: keyring?.password };
      });
    await pro.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.custody.lacks = "no-keyring";
    });
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    await openSettingsOn(page);
    const section = settingsSection(page, "secrets");
    const form = section.locator("form[data-secrets-keyring]");
    const password = form.getByLabel(SECRETS_KEYRING_WORDS.password, { exact: true });
    const again = form.getByLabel(SECRETS_KEYRING_WORDS.passwordAgain, { exact: true });

    await test.step("Set up keyring takes the password twice and refuses two that differ", async () => {
      await expect(form).toHaveAttribute("data-secrets-keyring", "create");
      await expect(form).toContainText(SECRETS_KEYRING_WORDS.how(PRO, true));
      const setUp = form.getByRole("button", {
        name: SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button,
        exact: true,
      });
      await password.fill(CHOSEN);
      await again.fill(`${CHOSEN}-typo`);
      await expect(setUp).toHaveAttribute("aria-disabled", "true");
      await expect(setUp).toHaveAttribute("aria-description", SECRETS_KEYRING_WORDS.differ);
      await expect(form.locator("[data-secrets-keyring-differ]")).toHaveText(
        SECRETS_KEYRING_WORDS.differ,
      );
      await again.fill(CHOSEN);
      await expect(setUp).not.toHaveAttribute("aria-disabled", "true");
      await pressKey(setUp, "Enter");
      await expect(form).toHaveCount(0);
      await expect(section.locator("[data-secret-add]")).toBeVisible();
      expect(await store()).toEqual({ lacks: undefined, state: "open", password: CHOSEN });
    });

    await test.step("Unlock says so when the password is wrong, and opens with the right one", async () => {
      await pro.app.evaluate(async () => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        await fixture.core.services.secrets.put({
          label: "Deploy token",
          value: "invented-deploy-token",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
        fixture.custody.state = "locked";
      });
      // The stand-in locks without a change notice, and the window may already have read Secrets
      // again on the save's own notice, before the lock; opening Settings reads the locked store.
      await page.keyboard.press("Escape");
      await openSettingsOn(page);
      await expect(form).toHaveAttribute("data-secrets-keyring", "unlock");
      await expect(form).toContainText(SECRETS_KEYRING_WORDS.how(PRO, false));
      await expect(again).toHaveCount(0);
      const unlock = form.getByRole("button", { name: SECRET_ASK_CARD_WORDS.unlock, exact: true });
      await password.fill("invented-not-the-password");
      await pressKey(unlock, "Enter");
      await expect(
        section.getByRole("status").filter({ hasText: SECRETS_KEYRING_WORDS.wrong(PRO) }),
      ).toBeVisible();
      // The field empties as it sends.
      await expect(password).toHaveValue("");
      expect((await store()).state).toBe("locked");
      await password.fill(CHOSEN);
      await pressKey(unlock, "Enter");
      await expect(form).toHaveCount(0);
      await expect(
        section.locator("li[data-secret-row]", { hasText: "Deploy token" }),
      ).toBeVisible();
      expect((await store()).state).toBe("open");
    });

    await test.step("the typed passwords reach no diagnostics or saved file of either app", async () => {
      const launched = air;
      if (!launched) throw new Error("no window");
      await launched.close();
      air = undefined;
      for (const dir of [
        launched.userDataDir,
        launched.diagnosticsDir,
        pro.userDataDir,
        pro.diagnosticsDir,
      ])
        for (const file of filesUnder(dir))
          for (const typed of [CHOSEN, "invented-not-the-password"])
            expect(readFileSync(file).includes(typed), `password in ${file}`).toBe(false);
    });
  } finally {
    await air?.close();
    await pro.close();
  }
});

// INF-7970's approved plan, part 1: Start over is the first mate's computer's own. Data: the
// first mate launched on custody a removed data folder left, so its Secrets need recovery, and
// a second app joined as a window. Completion: the window's notice and its Start over control.
test("a window on another computer shows Secrets needing recovery there, with Start over off", async () => {
  test.setTimeout(180_000);
  const custody = disposableCustody();
  const first = await ProtectedSecrets.open({
    dir: join(scratchDir("secrets-window-first-life-"), "secrets"),
    custody,
    environment: () => ({}),
    initialize: true,
  });
  await first.putSecret("left-behind", "Left behind", Buffer.from("invented-left-behind-value"));
  const pro = await launchSecrets({
    leftCustody: custody.slots,
    env: { INFINITARY_DEVICE_NAME: PRO },
  });
  let air: LaunchedApp | undefined;
  try {
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    await openSettingsOn(page);
    const section = settingsSection(page, "secrets");
    await expect(
      section.getByText(SECRETS_RECOVERY_WORDS.needed(PRO), { exact: true }),
    ).toBeVisible();
    const startOver = section.getByRole("button", {
      name: SECRETS_RECOVERY_WORDS.startOverButton,
      exact: true,
    });
    await expect(startOver).toHaveAttribute("aria-disabled", "true");
    await expect(startOver).toHaveAttribute(
      "aria-description",
      m.settingsSecretsOnlyThere({ mac: PRO }),
    );
    const availability = () =>
      pro.app.evaluate(
        async () =>
          (
            (await (
              globalThis as SecretsJourneyGlobal
            ).secretsJourney.core.services.secrets.view()) as SecretsView
          ).availability,
      );
    const before = await availability();
    expect(["lost", "tampered"]).toContain(before);
    await pressKey(startOver, "Enter");
    // Pressed anyway, nothing starts over on the first mate's computer.
    expect(await availability()).toBe(before);
  } finally {
    await air?.close();
    await pro.close();
  }
});

// INF-7970's approved plan, part 1: a first mate's computer without the change shows Secrets
// in the window with one line saying to update Infinitary there, and sends nothing. Data: the
// first mate's welcome leaves the change out (`INFINITARY_CONTRACT_CHANGES_WITHOUT`, a
// development stand-in for an older copy), and a second app joined as a window. Completion:
// the window's line, and the home's Secrets reads counted while the window asks.
test("a window whose first mate lacks the change shows Secrets with the line to update there, and asks nothing", async () => {
  test.setTimeout(180_000);
  const pro = await launchSecrets({
    env: {
      INFINITARY_DEVICE_NAME: PRO,
      INFINITARY_CONTRACT_CHANGES_WITHOUT: "secrets-from-a-view",
    },
  });
  let air: LaunchedApp | undefined;
  try {
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    await pro.app.evaluate(() => {
      const fixture = globalThis as SecretsJourneyGlobal & { secretsReads?: number };
      const secrets = fixture.secretsJourney.core.services.secrets;
      const view = secrets.view.bind(secrets);
      fixture.secretsReads = 0;
      secrets.view = async (...args: Parameters<typeof view>) => {
        fixture.secretsReads = (fixture.secretsReads ?? 0) + 1;
        return view(...args);
      };
    });
    await openSettingsOn(page);
    const section = settingsSection(page, "secrets");
    await expect(section.locator("[data-secrets-update-there]")).toHaveText(
      m.viewSecretsUpdateThere({ mac: PRO }),
    );
    await expect(section.locator("li[data-secret-row]")).toHaveCount(0);
    const asked = await page.evaluate(() =>
      window.infinitary.secrets.view().then(
        () => "answered",
        (error: Error) => error.message,
      ),
    );
    expect(asked).toContain(m.viewSecretsUpdateThere({ mac: PRO }));
    expect(
      await pro.app.evaluate(
        () => (globalThis as SecretsJourneyGlobal & { secretsReads?: number }).secretsReads,
      ),
    ).toBe(0);
  } finally {
    await air?.close();
    await pro.close();
  }
});

// INF-7970's approved plan, part 1: a window follows the first mate's Secrets, including a
// change made while its link was down. Data: the first mate on disposable custody, restarted
// on its own data folder and custody, and a second app joined as a window. Completion: the
// window's open list once the link is back, without reopening Settings.
test("a window on another computer reads Secrets again when its link returns", async () => {
  test.setTimeout(180_000);
  let pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: PRO } });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(async (_electron, label) => {
      await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
        label,
        value: "invented-calendar-value",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      });
    }, CALENDAR);
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    const control = page.locator("[data-remote-control]");
    // Joining starts the window over, which takes longer than one look.
    await expect(control).toHaveAttribute("data-remote-control", "in-reach", { timeout: 30_000 });
    await openSecrets(page);
    const section = settingsSection(page, "secrets");
    const rowOf = (label: string) => section.locator("li[data-secret-row]", { hasText: label });
    await expect(rowOf(CALENDAR)).toBeVisible();
    // Settings stays open over the top line, so the window's contact is read from its backend.
    const contact = async () => {
      const mac = await page.evaluate(() => window.infinitary.devices.thisMac());
      return mac.role === "view" ? mac.contact : mac.role;
    };

    // The first mate's computer stops; a secret is added to its storage while the window cannot hear.
    const slots = await pro.app.evaluate(() =>
      [...(globalThis as SecretsJourneyGlobal).secretsJourney.custody.slots].map(
        ([slot, bytes]) => [slot, bytes.toString("base64")] as const,
      ),
    );
    const homeDir = pro.userDataDir;
    await pro.close();
    await expect.poll(contact).not.toBe("in-reach");
    const custody = disposableCustody();
    for (const [slot, bytes] of slots) custody.slots.set(slot, Buffer.from(bytes, "base64"));
    const stored = await ProtectedSecrets.open({
      dir: join(homeDir, "secrets"),
      custody,
      environment: () => ({}),
      initialize: false,
    });
    await stored.putSecret("status-page", ADDED_WHILE_AWAY, Buffer.from("invented-status-value"));
    await expect(rowOf(ADDED_WHILE_AWAY)).toHaveCount(0);

    pro = await launchSecrets({
      userDataDir: homeDir,
      leftCustody: custody.slots,
      env: { INFINITARY_DEVICE_NAME: PRO },
    });
    await expect.poll(contact, { timeout: 30_000 }).toBe("in-reach");
    await expect(rowOf(ADDED_WHILE_AWAY)).toBeVisible();
    await expect(page.locator("[data-settings-column]")).toHaveCount(1);
  } finally {
    await air?.close();
    await pro.close();
  }
});

/** Opens Settings -> Secrets and waits for its first read to answer, with a list or a failure. */
async function openSecrets(page: Page): Promise<void> {
  await openSettingsOn(page);
  await expect(settingsSection(page, "secrets").locator("[data-secret-add]")).toBeVisible();
}

/** Opens Settings -> Secrets without waiting for what its read answers. */
async function openSettingsOn(page: Page): Promise<void> {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  const tab = page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true });
  await pressKey(tab, "Enter");
}

/** Opens Settings -> Devices. */
async function toDevices(page: Page): Promise<void> {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(
    page.getByRole("tablist").first().getByRole("tab", { name: "Devices", exact: true }),
    "Enter",
  );
  await expect(page.locator("[data-devices]")).toBeVisible();
}

/** Every file under a folder, at any depth. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
}
