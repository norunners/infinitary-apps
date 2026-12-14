import { execFileSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as netConnect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ConnectionGuardHandle, startConnectionGuard } from "@core/browser/connectionGuard";
import type { HostBrowserOpen, HostBrowserPage, HostDownloadOutcome } from "@core/host";
import { systemPolicyIo } from "@core/policy/readPolicy";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ChromeEngine, createChromeEngine } from "./chromeEngine";
import { readInstalledBrowserPolicy } from "./chromePolicy";
import { findChrome } from "./findChrome";

/**
 * Google Chrome's own managed policy in the crew's browser under
 * disableBuiltInBrowserEngine (INF-10824's goal; docs/task-browser.md,
 * "Under the organization's policy"), with a real policy file in
 * /etc/opt/chrome/policies/managed: a forced extension starts before the
 * first page, URLBlocklist refuses a page, DownloadRestrictions saves
 * nothing, and RemoteDebuggingAllowed false refuses the open before Chrome
 * starts. Writing that folder needs root and changes the computer for
 * every Chrome on it, so the file acts only on a throwaway GitHub-hosted
 * Linux runner that asks for it (installed-browser-policy.yml), never a
 * self-hosted one, and is skipped everywhere else.
 */

const POLICY_FOLDER = "/etc/opt/chrome/policies/managed";
const asked =
  process.platform === "linux" &&
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
  process.env.INFINITARY_INSTALLED_BROWSER_POLICY === "1";
const chrome =
  asked && process.env.DISPLAY ? findChrome("linux", process.env, homedir()) : undefined;

// Each case starts its own Chrome; the forced extension's install comes first.
vi.setConfig({ testTimeout: 90_000 });

const NO_CLIPBOARD = {
  readText: () => "",
  keep: () => undefined,
  clear: () => undefined,
  empty: () => true,
};

const site = { server: undefined as Server | undefined, port: 0 };
/** The extension the policy forces: its packed file and its id, made by the installed Chrome. */
const extension = { id: "", crx: Buffer.alloc(0) };
/** Each path the local site was asked for, which a failed case names. */
const seen: string[] = [];
/** Each connection the guard refused, which a failed case names. */
const refusals: string[] = [];

function serve(request: IncomingMessage, response: ServerResponse): void {
  const path = request.url ?? "/";
  seen.push(path.split("?")[0] ?? path);
  if (path.startsWith("/update")) {
    response.writeHead(200, { "content-type": "text/xml" });
    response.end(
      `<?xml version="1.0" encoding="UTF-8"?><gupdate xmlns="http://www.google.com/update2/response" protocol="2.0"><app appid="${extension.id}"><updatecheck codebase="http://127.0.0.1:${site.port}/extension.crx" version="1.0"/></app></gupdate>`,
    );
    return;
  }
  if (path === "/extension.crx") {
    response.writeHead(200, { "content-type": "application/x-chrome-extension" });
    response.end(extension.crx);
    return;
  }
  if (path === "/file.txt") {
    response.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="receipt.txt"',
    });
    response.end("a receipt");
    return;
  }
  const pages: Record<string, string> = {
    "/": "<!doctype html><title>Allowed</title><h1>Allowed</h1>",
    "/blocked": "<!doctype html><title>Blocked</title><h1>Blocked</h1>",
    "/download": `<!doctype html><title>Download</title><a id="get" href="/file.txt" download>Get</a><script>document.getElementById("get").click()</script>`,
  };
  const page = pages[path];
  response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" });
  response.end(page ?? "not here");
}

/** Chrome's id for an extension: the first 128 bits of its key's SHA-256, each hex digit as a to p. */
function extensionId(pem: string): string {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return [...createHash("sha256").update(der).digest("hex").slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    .join("");
}

/** Root writes the computer's Chrome policy, as an administrator does. */
function writeChromePolicy(policy: Record<string, unknown>): void {
  const file = join(scratchDir("chrome-policy-"), "policy.json");
  writeFileSync(file, JSON.stringify(policy));
  execFileSync("sudo", ["mkdir", "-p", POLICY_FOLDER]);
  execFileSync("sudo", ["cp", file, join(POLICY_FOLDER, "infinitary-check.json")]);
}

function clearChromePolicy(): void {
  execFileSync("sudo", ["rm", "-f", join(POLICY_FOLDER, "infinitary-check.json")]);
}

beforeAll(async () => {
  if (!chrome) return;
  const server = createServer(serve);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  site.server = server;
  site.port = (server.address() as { port: number }).port;
  // The installed Chrome packs the extension and makes its key.
  const dir = scratchDir("chrome-extension-");
  const source = join(dir, "forced");
  mkdirSync(source);
  writeFileSync(
    join(source, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Forced by policy",
      version: "1.0",
      background: { service_worker: "worker.js" },
    }),
  );
  writeFileSync(join(source, "worker.js"), "self.addEventListener('install', () => undefined);");
  execFileSync(chrome, [`--pack-extension=${source}`, "--no-message-box"], {
    timeout: 60_000,
    env: chromeTemp(),
  });
  extension.crx = readFileSync(`${source}.crx`);
  extension.id = extensionId(readFileSync(`${source}.pem`, "utf8"));
});

/** Chrome's own temporary files, kept out of the system's temporary folder the run checks. */
const chromeTemp = (): NodeJS.ProcessEnv => ({
  ...process.env,
  TMPDIR: scratchDir("chrome-temp-"),
});

const engines: ChromeEngine[] = [];
const guards: ConnectionGuardHandle[] = [];

afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
  for (const guard of guards.splice(0)) guard.close();
  if (chrome) clearChromePolicy();
});

afterAll(async () => {
  await new Promise<void>((resolve) => site.server?.close(() => resolve()) ?? resolve());
});

/** One browser's own Chrome under the managed key, reading the computer's real Chrome policy. */
function freshEngine(): { made: ChromeEngine; profileDir: string } {
  const dir = scratchDir("chrome-managed-");
  const profileDir = join(dir, "profile");
  const temp = chromeTemp();
  const made = createChromeEngine({
    kept: true,
    fresh: { stopped: () => undefined },
    policy: () => readInstalledBrowserPolicy("chrome", "linux", systemPolicyIo()),
    executable: () => chrome,
    platform: "linux",
    profileDir,
    downloadsDir: join(dir, "downloads"),
    env: () => temp,
    clipboard: NO_CLIPBOARD,
    log: () => undefined,
  });
  engines.push(made);
  return { made, profileDir };
}

/** A browser open as the core asks for one, behind a real guard that carries only the local site. */
async function opening(downloads?: string): Promise<{
  open: HostBrowserOpen;
  finished: HostDownloadOutcome[];
  guard: ConnectionGuardHandle;
}> {
  const finished: HostDownloadOutcome[] = [];
  const guard = await startConnectionGuard({
    onRefused: (refusal) => refusals.push(JSON.stringify(refusal)),
    lookup: async () => [],
    listed: () => false,
    local: (_host, port) => port === site.port,
  });
  guards.push(guard);
  const ignore = () => undefined;
  const open: HostBrowserOpen = {
    onNavigated: ignore,
    onLoadFailed: ignore,
    onDialog: ignore,
    onFileChooser: ignore,
    onPicker: ignore,
    onPopup: () => undefined,
    onPageError: ignore,
    onConsole: ignore,
    onNetwork: ignore,
    onGone: ignore,
    onClosed: ignore,
    onAsk: async () => false,
    viewport: { width: 1280, height: 800 },
    proxy: {
      host: guard.host,
      port: guard.port,
      username: guard.username,
      password: guard.password,
    },
    allow: () => true,
    onRefused: ignore,
    onDownload: (offer) =>
      downloads
        ? { path: join(downloads, offer.name), done: (outcome) => finished.push(outcome) }
        : undefined,
    installedOnly: true,
  };
  return { open, finished, guard };
}

/** What the guard answers a caller that sends no sign-in. */
function unsignedConnect(guard: ConnectionGuardHandle): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: guard.host, port: guard.port });
    let text = "";
    socket.on("connect", () =>
      socket.write(
        `CONNECT 127.0.0.1:${site.port} HTTP/1.1\r\nHost: 127.0.0.1:${site.port}\r\n\r\n`,
      ),
    );
    socket.on("data", (data) => {
      text += data.toString();
    });
    socket.on("close", () => resolve(text));
    socket.on("error", reject);
  });
}

/**
 * Open as the core does under the policy key: its guard carries the
 * starting browser without the sign-in until the open settles, at most the
 * 30 s extension wait (`UNSIGNED_INSTALL_MS`, src/core/browser/taskBrowsers.ts).
 */
async function openAsCore(
  made: ChromeEngine,
  open: HostBrowserOpen,
  guard: ConnectionGuardHandle,
): Promise<HostBrowserPage> {
  const close = guard.admitUnsigned?.(30_000);
  try {
    return await made.open(open);
  } finally {
    close?.();
  }
}

const local = (path: string): string => `http://127.0.0.1:${site.port}${path}`;

describe.skipIf(!chrome)("Google Chrome's own managed policy in the crew's browser", () => {
  it("starts the extension the policy forces before the first page, and the blocklist refuses a page", async () => {
    writeChromePolicy({
      ExtensionInstallForcelist: [`${extension.id};${local("/update")}`],
      URLBlocklist: [`127.0.0.1:${site.port}/blocked`],
    });
    const { open, guard } = await opening();
    const { made, profileDir } = freshEngine();
    const page = await openAsCore(made, open, guard).catch((error: unknown) => {
      throw new Error(
        `${String(error)}; the site was asked for ${JSON.stringify(seen)}; the guard refused ${JSON.stringify(refusals)}`,
      );
    });
    // The open waited for it: the extension is installed in the browser's own profile.
    expect(existsSync(join(profileDir, "Default", "Extensions", extension.id))).toBe(true);
    // Once the browser opened, the guard asks every caller for its sign-in again.
    expect(await unsignedConnect(guard)).toMatch(/^HTTP\/1\.1 407 /);
    expect(await page.load(local("/"))).toMatchObject({ ok: true });
    expect(await page.load(local("/blocked"))).toEqual({
      ok: false,
      code: "ERR_BLOCKED_BY_ADMINISTRATOR",
    });
    page.close();
  });

  it("saves nothing when the policy blocks every download", async () => {
    writeChromePolicy({ DownloadRestrictions: 3 });
    const downloads = scratchDir("chrome-downloads-");
    const { open, finished } = await opening(downloads);
    const { made } = freshEngine();
    const page = await made.open(open);
    await page.load(local("/download"));
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(finished.filter((outcome) => outcome.state === "completed")).toEqual([]);
    expect(existsSync(join(downloads, "receipt.txt"))).toBe(false);
    page.close();
  });

  it("refuses before Chrome starts when the policy turns remote debugging off", async () => {
    writeChromePolicy({ RemoteDebuggingAllowed: false });
    const { open } = await opening();
    const { made, profileDir } = freshEngine();
    const started = Date.now();
    await expect(made.open(open)).rejects.toMatchObject({ reason: "debugging-off" });
    // Well inside Chrome's own start wait: nothing was started to wait for.
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(existsSync(profileDir)).toBe(false);
  });

  it("refuses naming an extension the policy forces that cannot install", async () => {
    const missing = "abcdefghijklmnopabcdefghijklmnop";
    writeChromePolicy({ ExtensionInstallForcelist: [`${missing};${local("/nothing-here")}`] });
    const { open, guard } = await opening();
    const { made, profileDir } = freshEngine();
    await expect(openAsCore(made, open, guard)).rejects.toMatchObject({
      reason: "extension-missing",
      extension: missing,
    });
    await vi.waitFor(() => expect(existsSync(profileDir)).toBe(false), { timeout: 10_000 });
  });
});
