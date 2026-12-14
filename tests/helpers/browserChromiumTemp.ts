import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The folder inside a run's private root (./runTempRoot.ts) where the
 * Chromium browsers a run starts keep their own temporary files, apart from
 * the root's top level that the run's leftover scan reads.
 *
 * Playwright starts Vitest's Chromium on Linux with --disable-dev-shm-usage,
 * so each Chromium process keeps its shared memory as a file in TMPDIR, made
 * from Chromium's template `.org.chromium.Chromium.XXXXXX` and unlinked right
 * after. A process that ends between the two, such as a renderer ended as its
 * page closes or a child ended as the browser shuts down, leaves that file
 * behind though no test made it.
 *
 * The installed Google Chrome that the Chrome engine's suite starts
 * (src/main/host/chrome/chromeEngine.integration.test.ts) also makes files
 * in TMPDIR on Linux from its own template, `.com.google.Chrome.XXXXXX`, each
 * deleted right after it is made, and a process that ends in between leaves
 * one. It also downloads its components into a TMPDIR folder made from
 * `com.google.Chrome.chrome_chrome_url_fetcher_.XXXXXX`, which stays when the
 * suite stops Chrome before the download ends. A Mac's Chrome keeps its
 * temporary files in the system's own folder whatever TMPDIR says.
 *
 * The run's global setup makes this folder and removes it once every browser
 * has closed, before the scan (./vitestGlobalSetup.ts).
 */
export const CHROMIUM_TEMP = "chromium-temp";

export function openChromiumTemp(root: string): void {
  mkdirSync(join(root, CHROMIUM_TEMP));
}

/** Only once every browser has closed: a running Chromium makes its shared memory here. */
export function closeChromiumTemp(root: string): void {
  rmSync(join(root, CHROMIUM_TEMP), { recursive: true, force: true });
}

/**
 * The environment a Chromium the run starts runs with: the runner's own, with
 * TMPDIR at its folder. Read it as the browser starts, once the global setup
 * pointed TMPDIR at the run's root and dropped the starting session's
 * variables. Chrome on Linux also makes its single-instance socket under
 * TMPDIR, and stops at its start when that socket's path reaches 108
 * characters, so the folder's path stays short.
 */
export function chromiumTempEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined) env[name] = value;
  env.TMPDIR = join(tmpdir(), CHROMIUM_TEMP);
  return env;
}

/**
 * Playwright launch options that start Chromium with `chromiumTempEnv`.
 * Vitest reads `env` as it opens the browser; a plain value would be fixed as
 * the config loads, before the global setup ran. The getter makes nothing,
 * because Vitest also copies the config, and so reads it, while loading it.
 */
export function chromiumLaunchOptions<T extends object>(
  options: T,
): T & { readonly env: Record<string, string> } {
  return {
    ...options,
    get env() {
      return chromiumTempEnv();
    },
  };
}
