import { symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { Core } from "../../src/core";
import type { CustodySlot } from "../../src/core/secrets/custody";
import type { httpSecretBroker } from "../../src/core/secrets/httpBroker";
import { SECRETS_AREAS, SECRETS_WORDS } from "../../src/shared/secrets";
import type { DisposableCustody, StandInKeyring } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchOptions, launchApp } from "./launch";
import { settingsSection } from "./settings";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The Secrets quiet rows' owner: all journeys open a row under the list the
 * same way, by its summary and the keyboard, and get that summary back.
 */
export async function secretsArea(page: Page, area: (typeof SECRETS_AREAS)[number]["value"]) {
  const label = SECRETS_AREAS.find((option) => option.value === area)?.label;
  if (!label) throw new Error("Unknown Secrets row.");
  const section = settingsSection(page, "secrets");
  const footer = section.getByRole("button", { name: SECRETS_WORDS.management, exact: true });
  const back = section.locator("[data-secrets-management-back]");
  // The protected view arrives over IPC after the Settings panel mounts.
  // Wait for either destination instead of treating loading as already open.
  await expect(footer.or(back)).toBeVisible();
  if (await footer.isVisible()) await pressKey(footer, "Enter");
  const row = section.locator(`details[data-secrets-area="${area}"]`);
  const summary = row.locator(":scope > summary");
  await expect(summary).toContainText(label);
  if ((await row.getAttribute("open")) === null) {
    await focusOn(summary);
    await pressKey(summary, "Enter");
  }
  await expect(row).toHaveAttribute("open", "");
  return summary;
}

/** Test-owned host resources only; the app, controller, IPC, native chrome and sealed files are real. */
export type SecretsJourney = {
  custody: DisposableCustody;
  core: Core;
  /**
   * Runs `work` with the core on an event-loop turn of its own and gives back
   * what it returns. Playwright's `evaluate` can arrive inside a query the
   * app is still reading, where any read or write of the saved data throws
   * (docs/e2e-contracts.md, "A probe in the main process").
   */
  onTurn: <T>(work: (core: Core) => T) => Promise<Awaited<T>>;
  confirmation: boolean;
  /**
   * Whether the system can confirm the person at all (`FreshAuthentication.available`):
   * false stands in for a Linux AppImage install, which has no polkit action.
   */
  canConfirm: boolean;
  confirmations: number;
  /**
   * Copy value's stand-in clipboard writer (docs/secrets.md, "Copying a
   * value"): what it holds now, never the person's clipboard. `writes` counts
   * every write and `clears` every clear the controller asked for.
   */
  clipboard: { held: string | null; writes: number; clears: number; refuseWrite?: boolean };
  recovery: { archive: string; key: string; cancel: boolean };
  httpBroker: typeof httpSecretBroker;
  readProbe?: { deliveries: number; credentialMatched: boolean };
  /** A test may hold the actual view response, without replacing its contents. */
  finishViewRead?: () => void;
  /** Release the original Forget reply after its change notification has reached Settings. */
  finishForgetReply?: () => void;
  /** GNOME Keyring's password methods' stand-in, where the launch named a keyring password. */
  keyring?: StandInKeyring;
};
export type SecretsJourneyGlobal = typeof globalThis & { secretsJourney: SecretsJourney };

/**
 * INF-1109: inject disposable custody, private fixture file choices and a declared human-confirmation stand-in
 * through the app's host seam. No production setting, native store, credential
 * or extra IPC is involved. The ordinary hermetic launcher still owns HOME,
 * userData, provider isolation, the hidden window and cleanup.
 * `leftCustody` fills the stand-in custody before the app starts, as the items
 * an earlier data folder left in the computer's Keychain or Secret Service.
 */
export async function launchSecrets({
  leftCustody,
  standbyLock,
  approver,
  keyringPassword,
  ...options
}: Omit<LaunchOptions, "entry" | "packaged"> & {
  leftCustody?: ReadonlyMap<CustodySlot, Buffer>;
  /**
   * This computer's own lock for the secrets kept with a copy, every item as
   * its custody holds it (docs/devices.md, "Secrets on a computer that keeps
   * a copy" and "The post-quantum half"): the X25519 lock a work mode here
   * made when the captain confirmed, and the ML-KEM half beside it where it
   * made one, without which a hybrid entry never opens.
   */
  standbyLock?: ReadonlyMap<CustodySlot, Buffer>;
  /**
   * This computer's own approval key, as its custody holds it (`ApproverKey`,
   * docs/secrets.md, "Remote decisions"): the key it approves with as a
   * window of another computer.
   */
  approver?: Buffer;
  /**
   * The stand-in custody's store answers as GNOME Keyring, whose password
   * methods open it with this password (docs/secrets.md, "From a window on
   * another computer").
   */
  keyringPassword?: string;
} = {}) {
  const entry = await secretsEntry({
    leftCustody,
    ...(standbyLock ? { standbyLock } : {}),
    ...(approver ? { approver } : {}),
    ...(keyringPassword ? { keyringPassword } : {}),
  });
  return launchApp({ ...options, entry, withMockProvider: options.withMockProvider ?? true });
}

/**
 * The main entry `launchSecrets` starts, built once per call. With `run`, it
 * starts the app the way `<app> run` does, with no window (docs/run.md), so a
 * spec that spawns a run as a command gives it the same disposable Secrets.
 * The start is awaited at the top level, as `src/main/index.ts` awaits it:
 * Electron is ready once the entry module finishes, and a Linux run starts
 * its own display before that.
 */
export async function secretsEntry(
  options: {
    run?: boolean;
    leftCustody?: ReadonlyMap<CustodySlot, Buffer>;
    standbyLock?: ReadonlyMap<CustodySlot, Buffer>;
    approver?: Buffer;
    keyringPassword?: string;
  } = {},
): Promise<string> {
  const left = [...(options.leftCustody ?? [])].map(([slot, bytes]) => [
    slot,
    bytes.toString("base64"),
  ]);
  const lock = [...(options.standbyLock ?? [])].map(([slot, bytes]) => [
    slot,
    bytes.toString("base64"),
  ]);
  const dir = scratchDir("infinitary-secrets-entry-");
  const root = process.cwd();
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const entry = join(dir, "entry.mjs");
  const appEntry = resolve(root, "out/main/app.js");
  symlinkSync(resolve(root, "node_modules"), join(dir, "node_modules"));
  await build({
    stdin: {
      contents: `
        import { app } from 'electron';
        import { startApp } from ${JSON.stringify(appEntry)};
        import { installMainProcessErrorHandlers } from './src/main/processErrors';
        import { disposableCustody, standInKeyring } from './tests/helpers/disposableCustody';
        import { httpSecretBroker } from './src/core/secrets/httpBroker';
        import { readSecretRecoveryFiles, saveSecretRecoveryFiles } from './src/main/host/secretRecoveryFiles';
        installMainProcessErrorHandlers();
        app.setAppPath(${JSON.stringify(root)});
        const fixture = { custody: disposableCustody(), confirmation: true, canConfirm: true, confirmations: 0, core: null, httpBroker: httpSecretBroker,
          onTurn: work => new Promise((resolve, reject) => setImmediate(() => {
            try { resolve(work(fixture.core)); } catch (error) { reject(error); }
          })),
          clipboard: { held: null, writes: 0, clears: 0 },
          recovery: { archive: ${JSON.stringify(join(dir, "fixture-archive"))}, key: ${JSON.stringify(join(dir, "fixture-key"))}, cancel: false }
        };
        for (const [slot, bytes] of ${JSON.stringify(left)}) fixture.custody.slots.set(slot, Buffer.from(bytes, 'base64'));
        const lock = ${JSON.stringify(lock)};
        const standbyLock = lock.length > 0 ? disposableCustody() : undefined;
        for (const [slot, bytes] of lock) standbyLock.slots.set(slot, Buffer.from(bytes, 'base64'));
        const approverKey = ${JSON.stringify(options.approver?.toString("base64") ?? null)};
        const approver = approverKey ? disposableCustody() : undefined;
        if (approver) approver.slots.set('root', Buffer.from(approverKey, 'base64'));
        const keyringPassword = ${JSON.stringify(options.keyringPassword ?? null)};
        if (keyringPassword) fixture.keyring = standInKeyring(fixture.custody, keyringPassword);
        globalThis.secretsJourney = fixture;
        await startApp(${JSON.stringify(resolve(root, "out/main"))}, ${options.run ? "{ args: [] }" : "null"}, {
          secrets: {
            custody: fixture.custody,
            recovery: {
              chooseSave: async () => fixture.recovery.cancel ? undefined : files => saveSecretRecoveryFiles(fixture.recovery, files),
              chooseRestore: async () => fixture.recovery.cancel ? undefined : readSecretRecoveryFiles(fixture.recovery)
            },
            authentication: {
              available: async () => fixture.canConfirm,
              confirm: async () => { fixture.confirmations += 1; return fixture.confirmation; }
            },
            clipboard: {
              concealed: true,
              write: async value => {
                fixture.clipboard.writes += 1;
                if (fixture.clipboard.refuseWrite) return false;
                fixture.clipboard.held = value.toString('utf8');
                return true;
              },
              clear: async () => { fixture.clipboard.clears += 1; fixture.clipboard.held = null; }
            },
            ...(standbyLock ? { standbyLock } : {}),
            ...(approver ? { approver } : {}),
            ...(fixture.keyring ? { keyringPassword: fixture.keyring } : {})
          },
          started: core => { fixture.core = core; }
        });
      `,
      loader: "ts",
      resolveDir: root,
    },
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node24",
    tsconfig: resolve(root, "tsconfig.node.json"),
    outfile: entry,
    // Only fixture capabilities are bundled here. Main, its defines, virtual
    // modules and assets come unchanged from electron.vite.config.ts's build.
    external: [appEntry],
  });
  return entry;
}
