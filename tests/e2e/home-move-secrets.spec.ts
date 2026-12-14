import { generateKeyPairSync, type KeyObject, randomUUID, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { readHomeNumber } from "../../src/core/devices/homeNumber";
import { joinHome } from "../../src/core/helper/join";
import { HOME_MOVE_WORDS } from "../../src/core/homeMove/words";
import { decisionMessage, type FreshAuthentication } from "../../src/core/secrets/approvals";
import { readSealedSecrets, readStandbyLocks } from "../../src/core/standby/sealedSecrets";
import * as m from "../../src/shared/i18n/messages.generated";
import { secretName } from "../../src/shared/secretNames";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  secretsNamed,
} from "../../src/shared/secrets";
import { claimedPort } from "../helpers/claimedPort";
import { disposableCustody } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import { endCommands } from "./commandRun";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { cardBody } from "./frames";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { MACBOOK } from "./homeMoveFixtures";
import type { LaunchedApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

const apps: LaunchedApp[] = [];
const runs: HelperRun[] = [];
test.afterEach(async () => {
  for (const run of runs.splice(0)) await run.stop();
  for (const app of apps.splice(0).reverse()) await app.close().catch(() => {});
  endCommands();
});

/**
 * Secrets go along with the move (INF-7294's approved plan, part 1, from the
 * captain's "can we truly not move secrets? that's a huge pain if the user
 * needs to manually move them"; docs/devices.md, "Secrets in a move"). The
 * old home is the built app with stand-in Secrets custody and confirmation,
 * keeping one secret; Mac mini is the work mode in this process with a
 * stand-in lock custody and confirmation of its own, keeping no copy. The
 * captain reads the Ready list, presses Move now and refuses the
 * confirmation here once, then presses it again and confirms. The new home
 * starts on Mac mini's folder with the lock Mac mini made, and runs an
 * approved use with the secret's value. Part 2 of the same plan: a phone
 * the old home enrolled, and the old home's own approval key, cross with
 * them (docs/devices.md, "Approving devices in a move").
 *
 * Promised result: the Ready list says the Secrets and approving devices go
 * once the captain confirms here; a refusal starts no move and leaves Mac
 * mini no lock; after the yes the record carries the values sealed to Mac
 * mini's lock alone, Mac mini asked nobody, the new home sends the value on
 * Allow once with no restore by hand, and a signed Allow from the phone or
 * the old computer passes there while one from a key never enrolled does not.
 * Data: an invented calendar credential; a broker whose transport records
 * what it would send instead of reaching the network.
 * Completion signal: the Ready list's secrets line, Mac mini's lock custody,
 * the new home's sealed file, and the use's completed state there.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */
test("Secrets go along: one confirmation on the old home at Move now, and the new home runs an approved use with no restore by hand", async () => {
  test.setTimeout(300_000);
  const TOKEN = "ya29.invented-moved-calendar";
  const SECRET = { ref: "planning-calendar", label: "Planning calendar", environment: "Personal" };
  const proDir = scratchDir("infinitary-home-move-secrets-pro-");
  const approvalKey = () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    return { privateKey: pair.privateKey, key };
  };
  const phone = { device: randomUUID(), label: "Pocket phone", ...approvalKey() };
  const own = { device: randomUUID(), ...approvalKey() };
  const pro = await launchSecrets({
    userDataDir: proDir,
    approver: Buffer.from(
      JSON.stringify({
        device: own.device,
        privateKey: own.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
        publicKey: own.key,
      }),
    ),
    env: { ...MACBOOK, INFINITARY_CONNECTION_LOOPBACK_PORT: String(await claimedPort()) },
  });
  apps.push(pro);
  await pro.app.evaluate(
    async (_electron, { secret, value }) => {
      await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
        ...secret,
        value,
        expectedVersion: 0,
        expectedRevision: null,
      });
    },
    { secret: SECRET, value: TOKEN },
  );
  // A sign-in kept as Google's is, in a hidden entry (docs/secrets.md, "App services").
  const signIn = await pro.app.evaluate(async () => {
    const settings = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
    return settings.keepHidden({
      label: "Google sign-in",
      value: Buffer.from("1//invented-google-refresh-token"),
    });
  });
  if (!signIn) throw new Error("Secrets kept no sign-in.");
  /**
   * A calendar broker that adds a meeting: not a read, so its card offers
   * Always allow. Both homes register the same one, so a decision saved
   * here would match its uses there.
   */
  const addingBroker = (app: LaunchedApp["app"]) =>
    app.evaluate(async (_electron, ref) => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      fixture.core.services.secrets.registerBroker(
        fixture.httpBroker({
          id: "calendar-add",
          label: "Planning calendar",
          resolve: () => ({
            url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            method: "POST",
            body: JSON.stringify({ summary: "Planning" }),
            credentials: {
              access: {
                ref,
                delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
              },
            },
            operation: "Add a planning meeting",
            read: false,
            result: "The new meeting's id to the trusted owner only",
          }),
          send: async (_url, options) => {
            const probe = fixture.readProbe;
            if (probe) {
              probe.deliveries += 1;
              probe.credentialMatched &&=
                new Headers(options?.headers).get("authorization") ===
                "Bearer ya29.invented-moved-calendar";
            }
            return new Response(JSON.stringify({ id: "meeting-1" }));
          },
        }),
      );
    }, SECRET.ref);
  const brokered = (app: LaunchedApp["app"], id: string, broker: string) =>
    app.evaluate(
      async (_electron, { id, broker }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
          { id, reason: "Plan the week", broker, input: { calendar: "primary" } },
          "",
        ),
      { id, broker },
    );
  const useState = (app: LaunchedApp["app"], request: string) =>
    app.evaluate(async (_electron, request) => {
      const view = await (
        globalThis as SecretsJourneyGlobal
      ).secretsJourney.core.services.secrets.view();
      return view.uses.find((one) => one.request === request)?.state;
    }, request);
  // A decision saved here, Always allow on adding a meeting, which never crosses.
  await addingBroker(pro.app);
  const savedHere = await brokered(pro.app, "add-before-move", "calendar-add");
  expect(savedHere.state).toBe("waiting");
  const addTitle = SECRET_APPROVAL_CARD_WORDS.title(
    secretsNamed([secretName([SECRET], SECRET.ref)]),
    null,
  );
  const adding = shownCard(pro.page, addTitle);
  await expect(adding).toBeVisible();
  await runFromSearch(pro.app, pro.page, "focus.card-actions");
  await pressKey(adding.getByRole("button", { name: SECRETS_WORDS.always, exact: true }), "Enter");
  await expect.poll(() => useState(pro.app, savedHere.request)).toBe("completed");
  // The use runs before its Always allow is saved, so its completion does not mean the rule is kept yet.
  await expect
    .poll(() =>
      pro.app.evaluate(
        async () =>
          (await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view())
            .rules.length,
      ),
    )
    .toBe(1);

  // A phone approves Secrets uses here, enrolled through the code card.
  await pro.app.evaluate(async (_electron, { device, label, key }) => {
    const settings = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
    await settings.enroll({ device, label, key });
  }, phone);
  const enrollment = shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(phone.label));
  await expect(enrollment).toBeVisible();
  await runFromSearch(pro.app, pro.page, "focus.card-actions");
  await pressKey(
    enrollment.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
    "Enter",
  );
  await expect(enrollment).toHaveCount(0);

  const miniRoot = scratchDir("infinitary-home-move-secrets-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const lock = disposableCustody();
  let miniConfirmations = 0;
  const authentication: FreshAuthentication = {
    available: async () => true,
    confirm: async () => {
      miniConfirmations += 1;
      return true;
    },
  };
  let mini: Promise<LaunchedApp> | null = null;
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    // The app the harness starts reports its own version, which the work mode must share.
    appVersion: await pro.app.evaluate(({ app }) => app.getVersion()),
    homeAddresses: () => [`127.0.0.1:${miniPort}`],
    homeFolder: join(miniRoot, "home"),
    standbyLock: { custody: lock, authentication },
    // The first mate starts there with Secrets custody of its own and the lock Mac mini made.
    startHome: async () => {
      if (!lock.slots.has("root")) return false;
      mini = launchSecrets({
        userDataDir: dirname(dataDir),
        standbyLock: lock.slots,
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void mini.then((app) => apps.push(app));
      return true;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const deviceId = joined.grant.deviceId;
  const ready = pro.page.locator(`[data-home-move="${deviceId}"]`);
  const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  const confirmations = () =>
    pro.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
  await test.step("the Ready list says the Secrets go along once the captain confirms here", async () => {
    await openDevices(pro.page);
    const row = await selectDevice(pro.page, deviceId);
    await pressKey(abilitySwitch(pro.page, deviceId, "runs"), "Space");
    await expect(ready.locator('[data-gap="secrets"]')).toHaveText(
      HOME_MOVE_WORDS.secretsMove("Mac mini", false, "here"),
      { timeout: 30_000 },
    );
    await expect(now).toBeEnabled();
    await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(ready, test.info().outputPath("home-move-secrets-ready.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(pro.app, pro.page, {
        region: ready,
        anchors: [row],
        name: "secrets-cross-in-a-move",
      });
  });

  await test.step("a refusal here starts no move, and Mac mini keeps no lock for it", async () => {
    await pro.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
    });
    const before = await confirmations();
    await pressKey(now, "Enter");
    await expect(ready.locator('[role="alert"]')).toHaveText(HOME_MOVE_WORDS.secretsRefused, {
      timeout: 30_000,
    });
    expect(await confirmations()).toBe(before + 1);
    await regionShot(ready, test.info().outputPath("home-move-secrets-refused.png"));
    expect(lock.slots.size).toBe(0);
    // Nothing crossed: Mac mini holds no record.
    expect(existsSync(join(miniRoot, "firstmate.db"))).toBe(false);
    await expect(now).toBeEnabled();
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("Move now with one yes here: the values cross sealed to Mac mini's lock alone, and nobody there is asked", async () => {
    await pro.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
    });
    const before = await confirmations();
    await pressKey(now, "Enter");
    await expect(ready.locator("[data-home-move-panel]")).toBeVisible();
    await expect.poll(confirmations).toBe(before + 1);
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    expect(miniConfirmations).toBe(0);
    expect(lock.slots.has("root")).toBe(true);
    expect(readSealedSecrets(miniRoot)?.keys.map((each) => each.device)).toEqual([deviceId]);
    // The move's lock is never one a copy is sealed to.
    expect(readStandbyLocks(miniRoot).locks).toEqual([]);
  });

  await test.step("the new home runs an approved use with the value, with no restore by hand", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const { app, page } = await mini;
    await app.evaluate(async (_electron, ref) => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      fixture.readProbe = { deliveries: 0, credentialMatched: true };
      fixture.core.services.secrets.registerBroker(
        fixture.httpBroker({
          id: "calendar-after-move",
          label: "Planning calendar",
          resolve: () => ({
            url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            method: "GET",
            credentials: {
              access: {
                ref,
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
              new Headers(options?.headers).get("authorization") ===
              "Bearer ya29.invented-moved-calendar";
            return new Response(JSON.stringify({ items: [] }));
          },
        }),
      );
    }, SECRET.ref);
    await expect
      .poll(
        () =>
          app.evaluate(async () => {
            const view = await (
              globalThis as SecretsJourneyGlobal
            ).secretsJourney.core.services.secrets.view();
            return view.entries.map((entry) => entry.ref).sort();
          }),
        { timeout: 60_000 },
      )
      // The sign-in's key crossed with the rest, under the reference the integration's record names.
      .toEqual([SECRET.ref, signIn].sort());
    const receipt = await app.evaluate(async () =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
        {
          id: "after-move",
          reason: "Read the next planning meeting",
          broker: "calendar-after-move",
          input: { calendar: "primary" },
        },
        "",
      ),
    );
    expect(receipt.state).toBe("waiting");
    const section = settingsSection(page, "secrets");
    await runFromSearch(app, page, "settings.secrets");
    await pressKey(
      section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
      "Enter",
    );
    const title = SECRET_APPROVAL_CARD_WORDS.title(
      secretsNamed([secretName([SECRET], SECRET.ref)]),
      null,
    );
    const card = shownCard(page, title);
    await expect(cardBody(page, title).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(card.getByRole("button", { name: SECRETS_WORDS.once, exact: true }), "Enter");
    await expect
      .poll(() =>
        app.evaluate(async (_electron, request) => {
          const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
          const view = await fixture.core.services.secrets.view();
          return view.uses.find((use) => use.request === request)?.state;
        }, receipt.request),
      )
      .toBe("completed");
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe),
    ).toEqual({ deliveries: 1, credentialMatched: true });
  });

  await test.step("the phone and the old computer approve there, and a key never enrolled does not", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const { app, page } = await mini;
    expect(
      await app.evaluate(async () =>
        (
          await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view()
        ).devices.map(({ device, label, generation }) => ({ device, label, generation })),
      ),
    ).toEqual([
      { device: phone.device, label: phone.label, generation: 1 },
      { device: own.device, label: MACBOOK.INFINITARY_DEVICE_NAME, generation: 1 },
    ]);
    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "phone");
    const approving = settingsSection(page, "secrets").locator(
      'details[data-secrets-area="phone"]',
    );
    await expect(approving).toContainText(phone.label);
    await expect(approving).toContainText(MACBOOK.INFINITARY_DEVICE_NAME);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(approving, test.info().outputPath("home-move-approving-devices.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(app, page, { region: approving, name: "approvals-carry-in-a-move" });
    /** A device's signed Allow on one waiting use, as a phone sends it. */
    const allow = async (request: string, device: string, privateKey: KeyObject) => {
      const approvals = await app.evaluate(
        async (_electron, device) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.approvals(
            device,
          ),
        phone.device,
      );
      const waiting = approvals.waiting.find((one) => one.request === request);
      if (!waiting?.nonce || !approvals.home) throw new Error("No challenge for the phone.");
      const fields = { ...waiting, nonce: waiting.nonce, home: approvals.home, device };
      const signature = sign("sha256", Buffer.from(decisionMessage({ ...fields, generation: 1 })), {
        key: privateKey,
        dsaEncoding: "der",
      }).toString("base64");
      const decision = { kind: "allow" as const, request, device, generation: 1 };
      return app.evaluate(
        async (_electron, input) =>
          (
            await (
              globalThis as SecretsJourneyGlobal
            ).secretsJourney.core.services.secrets.decideRemotely(input)
          ).state,
        { ...decision, nonce: fields.nonce, signature },
      );
    };
    const completed = (request: string) =>
      expect.poll(() => useState(app, request)).toBe("completed");
    // The decision saved on the old home stayed there: the same use waits here.
    await addingBroker(app);
    const added = await brokered(app, "phone-after-move", "calendar-add");
    expect(added.state).toBe("waiting");
    const byPhone = added.request;
    expect(await allow(byPhone, phone.device, approvalKey().privateKey)).toBe("waiting");
    expect(await allow(byPhone, randomUUID(), phone.privateKey)).toBe("waiting");
    expect(["executing", "completed"]).toContain(
      await allow(byPhone, phone.device, phone.privateKey),
    );
    await completed(byPhone);
    const byOldMac = (await brokered(app, "old-mac-after-move", "calendar-after-move")).request;
    expect(["executing", "completed"]).toContain(await allow(byOldMac, own.device, own.privateKey));
    await completed(byOldMac);
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe),
    ).toEqual({ deliveries: 3, credentialMatched: true });
  });
});
