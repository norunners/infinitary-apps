import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { startConnection } from "../../src/core/connection/connection";
import { claimLink } from "../../src/core/devices/dial";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { DevicePairing } from "../../src/core/devices/pairing";
import { CoreEventBus } from "../../src/core/events";
import { ForgeSignInStore } from "../../src/core/forge/signIns";
import { HomeRoute } from "../../src/core/helper/route";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { CODEX_PROVIDER_ID } from "../../src/shared/providers";
import { placedTaskFolders } from "../../src/shared/work";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { forwardSocket } from "../helpers/socketForward";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { endCommands } from "./commandRun";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { STUB_LOGIN, seedGitHubSignIn } from "./githubStub";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { appVersion, MACBOOK } from "./homeMoveFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { pressKey } from "./windowKeys";

// A reported move left the destination listed twice and its started work on the old tunnel; the
// captain's ruling (INF-13035) is that the destination is then one computer, running the first mate
// and its crewmates with one set of sign-ins (docs/devices.md, "The work already there"), and the
// computer it left runs work with the sign-ins it already had (docs/devices.md, "The computer it leaves").
// The socket forward stands in for SSH; pairing and the move use the real connections.
const CODEX_ACCOUNT = "acct-codex-service";
const OLD_HOME_CODEX = "acct-codex-old-home";
const CLOSED_GITHUB_API = "http://127.0.0.1:9";
test("existing work at the SSH destination of a home move", async () => {
  test.setTimeout(300_000);
  const oldDir = scratchDir("inf-move-from-");
  const newDir = scratchDir("inf-move-to-");
  const dataDir = join(newDir, "work");
  const oldPort = await claimedPort();
  const tunnel = await forwardSocket(oldPort);
  const newPort = await claimedPort();
  const name = "Mac mini";
  const paired = new DevicePairing({
    dir: join(oldDir, "devices"),
    port: oldPort,
    interfaces: () => ({}),
  });
  const conn = startConnection({
    devices: paired,
    port: oldPort,
    dispatch: async () => {
      throw new Error("No service during pairing");
    },
    events: new CoreEventBus(),
  });
  let old: LaunchedApp | undefined,
    newer: Promise<LaunchedApp> | undefined,
    runner: HelperRun | undefined,
    leftRunner: HelperRun | undefined;
  // The seeded GitHub sign-in is a stand-in key: the work service, which runs in this
  // process, and the new home read GitHub at a closed port, so no read leaves this computer.
  const githubApi = process.env.INFINITARY_GITHUB_API_URL;
  process.env.INFINITARY_GITHUB_API_URL = CLOSED_GITHUB_API;
  try {
    const { link } = paired.invite(
      { kind: "mac", at: `127.0.0.1:${oldPort}` },
      { via: "ssh", locality: "elsewhere", remoteLogin: "builder@mini.local" },
    );
    await conn.settled();
    const grant = await claimLink(
      link,
      { kind: "mac", name, user: BUILDER },
      { target: { socket: tunnel.socket } },
    );
    const owner = new JoinedHome(dataDir);
    owner.join(grant, Date.now());
    await conn.close();
    paired.dispose();
    const task = "4e05f6a2";
    const folders = placedTaskFolders(join(dataDir, "tasks"), task, join(dataDir, "worktrees"));
    mkdirSync(folders.work, { recursive: true });
    mkdirSync(folders.evidence, { recursive: true });
    const article = join(folders.evidence, "accessibility-review.txt");
    const review = "Every settings row has a keyboard focus indicator.\n";
    writeFileSync(article, review);
    // The computer's work service holds a Codex subscription, and the old home holds Codex too.
    const codex = {
      id: CODEX_ACCOUNT,
      providerId: CODEX_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Codex",
      enabled: true,
      createdAt: Date.now(),
    };
    seedAccountRoot(dataDir);
    seedAccountStore(dataDir, CODEX_PROVIDER_ID, CODEX_ACCOUNT);
    seedAccountRegistry(dataDir, [codex]);
    seedGitHubSignIn(dataDir);
    seedAccountRoot(oldDir);
    seedAccountStore(oldDir, CODEX_PROVIDER_ID, OLD_HOME_CODEX);
    seedAccountRegistry(oldDir, [{ ...codex, id: OLD_HOME_CODEX }]);
    // The old home is signed in to GitHub too, which its computer keeps once the first mate left (INF-13044).
    seedGitHubSignIn(oldDir);
    const db = openDatabase(oldDir);
    try {
      seedTask(new TaskService({ db }), {
        id: task,
        title: "Review keyboard focus in Settings",
        deviceId: grant.deviceId,
        worktreeDir: folders.work,
        sessionFile: "placed-focus-review.jsonl",
        status: "idle",
      });
    } finally {
      db.close();
    }
    old = await launchApp({
      userDataDir: oldDir,
      env: {
        ...MACBOOK,
        INFINITARY_SSH: "/usr/bin/false",
        INFINITARY_CONNECTION_LOOPBACK_PORT: String(oldPort),
        INFINITARY_GITHUB_API_URL: CLOSED_GITHUB_API,
      },
    });
    const route = new HomeRoute(dataDir);
    const generation = route.begin();
    route.publish(generation, {
      deviceId: grant.deviceId,
      homeKey: grant.homeKey,
      socket: tunnel.socket,
    });
    const startWorker = () => {
      const s = startHelper({
        dataDir,
        appVersion: appVersion(),
        say: () => {},
        log: () => {},
        retryMs: [100],
        homeFolder: join(newDir, "home"),
        homeMoveFree: () => 1024 ** 4,
        homeFirewall: async () => null,
        homeAddresses: () => [`127.0.0.1:${newPort}`],
        startHome: async () => {
          newer = launchSecrets({
            userDataDir: newDir,
            env: {
              INFINITARY_DEVICE_NAME: name,
              INFINITARY_CONNECTION_LOOPBACK_PORT: String(newPort),
              INFINITARY_GITHUB_API_URL: CLOSED_GITHUB_API,
            },
          });
          return true;
        },
      });
      if (!s.ok) throw Error(s.reason);
      return s.run;
    };
    runner = startWorker();
    await expect
      .poll(() => runner?.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    const before = await old.page.evaluate((id) => window.infinitary.tasks.detail(id), task);
    expect(before).toMatchObject({ status: "active" });
    await resizeWindow(old.app, old.page, { width: 1200, height: 800 });
    await openDevices(old.page);
    await selectDevice(old.page, grant.deviceId);
    await pressKey(abilitySwitch(old.page, grant.deviceId, "runs"), "Space");
    const ready = old.page.locator(`[data-home-move="${grant.deviceId}"]`);
    const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
    await expect(now).toBeEnabled({ timeout: 30000 });
    await expect(ready).toContainText(m.devicesMoveDestinationSsh({ computer: name }));
    // The destination holds Codex itself, so the Ready list asks for no sign-in again.
    await expect(ready).not.toContainText("Codex");
    await regionShot(ready, test.info().outputPath("ready.png"));
    const exit = new Promise<void>((r) => old?.app.process().once("exit", () => r()));
    await pressKey(now, "Enter");
    await exit;
    old = undefined;
    if (!newer) throw Error("Move did not start the new home");
    const home = await newer;
    await resizeWindow(home.app, home.page, { width: 1200, height: 800 });
    route.withdraw(generation);
    await tunnel.close();
    // The work service's own run ends once the first mate took its work over.
    let ended: string | undefined;
    void runner.ended.then((how) => {
      ended = how;
    });
    await expect.poll(() => ended, { timeout: FIRST_CONTACT_TIMEOUT_MS }).toBe("stopped");
    // One computer: the service's device is gone from the list, and its task runs here.
    expect(
      await home.page.evaluate(
        async (id) => (await window.infinitary.devices.list()).find((device) => device.id === id),
        grant.deviceId,
      ),
    ).toBeUndefined();
    const placed = await home.app.evaluate(
      async (_, id) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const record = services.tasks.get(id);
          return { deviceId: record?.deviceId ?? null, worktreeDir: record?.worktreeDir };
        }),
      task,
    );
    expect(placed).toEqual({ deviceId: null, worktreeDir: folders.work });
    const kept = readFileSync(
      join(newDir, "crewmates", task, "evidence", "accessibility-review.txt"),
    );
    expect(createHash("sha256").update(kept).digest("hex")).toBe(
      createHash("sha256").update(review).digest("hex"),
    );
    // The service's subscription is the first mate's own, under the same id.
    expect(
      (await home.page.evaluate(() => window.infinitary.accounts.list())).map(
        (account) => account.id,
      ),
    ).toContain(CODEX_ACCOUNT);
    // So is its GitHub sign-in, and the service keeps none of its own.
    const forge = new ForgeSignInStore(join(newDir, "forges")).read("github.com");
    expect(forge === "unreadable" ? forge : forge?.login).toBe(STUB_LOGIN);
    expect(new ForgeSignInStore(join(dataDir, "forges")).hosts()).toEqual([]);
    // The computer the first mate left keeps its sign-ins (INF-13035's part 3): its work run,
    // started as its background would start it, holds the old home's Codex account under the same
    // id and its GitHub sign-in, which the new home reads from it over the link.
    const leftDir = join(oldDir, "work");
    const leftGrant = new JoinedHome(leftDir).read()?.grant;
    if (!leftGrant) throw Error("The old home kept no grant for its own work");
    const left = startHelper({
      dataDir: leftDir,
      appVersion: appVersion(),
      say: () => {},
      log: () => {},
      retryMs: [100],
      homeFolder: join(oldDir, "home"),
    });
    if (!left.ok) throw Error(left.reason);
    leftRunner = left.run;
    await expect
      .poll(() => leftRunner?.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    const signInsThere = () =>
      home.app.evaluate(
        async (_, id) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
            const there = await services.deviceSignIns.signInsOf(id).catch(() => null);
            return {
              accounts: (there?.accounts ?? []).map((account) => account.id),
              forges: (there?.forges?.signIns ?? []).map((signIn) => signIn.host),
            };
          }),
        leftGrant.deviceId,
      );
    await expect
      .poll(signInsThere, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toEqual({ accounts: [OLD_HOME_CODEX], forges: ["github.com"] });
    // The old home's own folder keeps no sign-in store; they went to its work half, deleted nowhere.
    expect(existsSync(join(oldDir, "accounts"))).toBe(false);
    expect(existsSync(join(oldDir, "forges"))).toBe(false);
    await openDevices(home.page);
    const map = home.page.locator("[data-device-topology]");
    await expect(map.locator('[data-device-select="this-mac"]')).toBeVisible();
    await expect(map.locator(`[data-device-select="${grant.deviceId}"]`)).toHaveCount(0);
    await expect(map.getByText(MACBOOK.INFINITARY_DEVICE_NAME, { exact: true })).toBeVisible();
    await regionShot(map, test.info().outputPath("map.png"));
  } finally {
    await leftRunner?.stop();
    await runner?.stop();
    await (await newer)?.close().catch(() => {});
    await old?.close().catch(() => {});
    await tunnel.close().catch(() => {});
    await conn.close().catch(() => {});
    paired.dispose();
    endCommands();
    if (githubApi === undefined) delete process.env.INFINITARY_GITHUB_API_URL;
    else process.env.INFINITARY_GITHUB_API_URL = githubApi;
  }
});
