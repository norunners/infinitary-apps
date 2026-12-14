import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ConnectionGuardHandle, startConnectionGuard } from "@core/browser/connectionGuard";
import { decidePageRequest, headersOf } from "@core/browser/destinations";
import { TaskBrowsers } from "@core/browser/taskBrowsers";
import {
  FORM_RESEND,
  type HostAskKind,
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostBrowserRefusal,
  type HostDownloadOutcome,
  type HostPopup,
} from "@core/host";
import { createOrgTelemetry } from "@core/usageReport/createOrgTelemetry";
import { type BrowserRules, NO_BROWSER_RULES } from "@shared/browserRules";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import { customApiCaFixture } from "../../../../tests/helpers/customApiCaFixture";
import {
  closeCollectors,
  collector,
  managedSettings,
  records,
} from "../../../../tests/helpers/otlpCollector";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import {
  type ChromeEngine,
  ChromeUnavailable,
  chromeMajor,
  createChromeEngine,
} from "./chromeEngine";
import type { InstalledBrowserPolicy } from "./chromePolicy";
import { findChrome } from "./findChrome";

/**
 * Google Chrome as the task browser's second engine (docs/task-browser.md,
 * "Google Chrome as a second engine"; INF-4585's plan, piece 2), driven for
 * real: the Chrome installed on this computer, a local site, and the
 * browser's own connection guard. Each case is a promise the plan makes of
 * the engine. A computer without Chrome has nothing to drive, so the file
 * is a probe and its cases say so rather than pass.
 */

// Each case starts its own Chrome (docs/test-cohorts.md budget).
vi.setConfig({ testTimeout: 15_000 });

/**
 * The Chrome to drive: this computer's, where it can draw. Chrome opens
 * real windows, so a Linux computer with no display has nothing to drive
 * even when Chrome is installed.
 */
const chrome =
  process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
    ? undefined
    : findChrome(process.platform, process.env, homedir());
const site = { server: undefined as Server | undefined, port: 0 };
/** What the local site saw: each path it was asked for, and the headers it came with. */
const seen: { path: string; headers?: IncomingMessage["headers"] }[] = [];
/** Connections the guard made for a browser, each to a public address it checked. */
const guarded: string[] = [];
/** A name off this computer the guard resolves to a stand-in address, which it reaches on loopback. */
const PUBLIC_NAME = "shop.example.com";
const PUBLIC_ADDRESS = "93.184.215.14";
/** No page here pastes or copies: an empty clipboard that keeps nothing, so the Mac's own is never touched. */
const NO_CLIPBOARD = {
  readText: () => "",
  keep: () => undefined,
  clear: () => undefined,
  empty: () => true,
};

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Sign up</title><h1>Sign up</h1>
<label>Name <input id="name"></label>
<button id="go" onclick="document.getElementById('out').textContent = 'hi ' + document.getElementById('name').value">Go</button>
<p id="out"></p>`,
  "/facts": `<!doctype html><title>Facts</title><p id="facts"></p><script>
document.getElementById('facts').textContent = JSON.stringify({
  webdriver: navigator.webdriver,
  brands: (navigator.userAgentData?.brands ?? []).map((b) => b.brand),
  ua: navigator.userAgent,
  width: innerWidth,
  height: innerHeight,
});</script>`,
  "/picture": `<!doctype html><title>Picture</title><img src="/refused.png"><img src="/allowed.png">`,
  "/dialog": `<!doctype html><title>Dialog</title><button id="ask" onclick="document.getElementById('said').textContent = String(confirm('Pay now?'))">Ask</button><p id="said"></p>`,
  "/file": `<!doctype html><title>File</title><input type="file" id="f">`,
  "/opens": `<!doctype html><title>Opener</title><button id="open" onclick="window.open('/second')">Open</button><button id="other" onclick="window.open('/refused-window')">Other</button>`,
  "/second": `<!doctype html><title>Second</title><p>second page</p>`,
  "/new-tab": `<!doctype html><title>New tab</title><a id="to" href="/sent">Sent</a><button onclick="document.getElementById('to').dispatchEvent(new MouseEvent('click', { metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }))">New tab</button>`,
  "/audit": `<!doctype html><title>Audit</title><iframe src="/second"></iframe>`,
  "/audit-away": `<!doctype html><title>Away</title><script>location.href = "http://169.254.169.254/latest/"</script>`,
  "/opens-check": `<!doctype html><title>Shop</title><button onclick="window.open('/check', 'bank-check')">Pay</button>`,
  "/check": `<!doctype html><title>Check</title><button onclick="window.close()">Approve</button>`,
  "/download": `<!doctype html><title>Download</title><a id="get" href="/file.txt" download>Get</a>`,
  "/form": `<!doctype html><title>Form</title><form method="post" action="/sent"><button id="send">Send</button></form>`,
  "/form-popup": `<!doctype html><title>Form popup</title><form method="post" action="/sent" target="_blank"><input name="confirmation" value="draft"><button>Send</button></form>`,
  "/asks": `<!doctype html><title>Asks</title><button id="notify" onclick="Notification.requestPermission().then((a) => { document.getElementById('said').textContent = 'answer ' + a + ', now ' + Notification.permission })">Notify</button><p id="said"></p>`,
  "/rules-frames": `<!doctype html><title>Rules</title><img src="/blocked/logo.png"><iframe src="/blocked/frame"></iframe>`,
  "/cookie": `<!doctype html><title>Cookie</title><script>document.cookie = "club=member; path=/"</script>`,
  "/stored": `<!doctype html><title>Stored</title><script>localStorage.setItem("session", "sam")</script>`,
  "/long": `<!doctype html><title>Long</title><style>body{margin:0} .band{height:1000px;border-bottom:4px solid #000}</style><div class="band" style="background:#e5484d">top</div>${Array.from({ length: 11 }, (_, at) => `<div class="band">band ${at}</div>`).join("")}<div role="button" aria-label="Green" style="width:300px;height:120px;background:#30a46c"></div>`,
  "/ticking": `<!doctype html><title>Ticking</title><p id="tick"></p><script>let n = 0; (function tick() { document.getElementById("tick").textContent = String(n++); requestAnimationFrame(tick); })();</script>`,
  "/show": `<!doctype html><title>Show</title><p id="v"></p><script>document.getElementById("v").textContent = "stored " + localStorage.getItem("session")</script>`,
};

/**
 * A button that builds a file in the page and downloads it, as Google Cloud
 * console does with a new service account key. An inline handler reads
 * `URL` as `document.URL`, so it names `window.URL`.
 */
const builds = (label: string, name: string): string =>
  `<button style="display:block;width:400px;height:100px" onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['{&quot;type&quot;:&quot;service_account&quot;}'],{type:'application/json'}));a.download='${name}';a.click()">${label}</button>`;

/**
 * An address only another app opens: Dictionary claims it on a Mac, so
 * Chrome there asks whether to open Dictionary, in a question that stops
 * the page taking input until someone answers it in Chrome's own window
 * (outside request #743). Nobody answers it here, so no app opens.
 */
const APP = "dict://word";
/** An address of a scheme no app on any computer claims. */
const UNCLAIMED = "infinitary-unclaimed-probe://word";
/** A button whose presses the page counts, which only reach it while the page takes input. */
const PROBE = `<button id="probe" onclick="window.pressed=(window.pressed||0)+1;document.getElementById('presses').textContent='presses '+window.pressed">Probe</button><p id="presses">presses 0</p>`;
/** A page with every way it can move itself, or a frame of its own, to another app (INF-10590's lab). */
const APP_PAGES: Record<string, string> = {
  "/app": `<!doctype html><title>App</title>
<a href="${APP}">Link</a>
<button onclick="location.href='${APP}'">Assign</button>
<a href="/app-redirect">Redirect</a>
<button onclick="const f=document.createElement('iframe');f.src='${APP}';document.body.append(f)">Frame</button>
<button onclick="window.open('${APP}')">Window</button>
<a href="${APP}" target="_blank">Blank</a>
<form action="${APP}" method="get"><button>Form</button></form>
${PROBE}`,
  "/app-meta": `<!doctype html><title>Meta</title><meta http-equiv="refresh" content="0;url=${APP}">${PROBE}`,
  "/app-timed": `<!doctype html><title>Timed</title><script>setTimeout(() => { location.href = '${APP}' }, 300)</script>${PROBE}`,
  "/app-frame": `<!doctype html><title>Markup frame</title><iframe src="${APP}"></iframe>${PROBE}`,
  "/app-redirect-frame": `<!doctype html><title>Redirect frame</title><iframe src="/app-redirect"></iframe>${PROBE}`,
  "/unclaimed-frame": `<!doctype html><title>Unclaimed frame</title><iframe src="${UNCLAIMED}"></iframe>${PROBE}`,
  "/app-form": `<!doctype html><title>App form</title><form method="post" action="/app-sent"><button>Send</button></form>`,
};

function serve(request: IncomingMessage, response: ServerResponse): void {
  const path = (request.url ?? "/").replace(/^https?:\/\/[^/]+/, "");
  seen.push({ path, headers: request.headers });
  if (path === "/app-redirect") {
    response.writeHead(302, { location: APP });
    response.end();
    return;
  }
  if (path === "/audit-hop") {
    response.writeHead(302, { location: "/sent" });
    response.end();
    return;
  }
  if (path === "/sign-in-box") {
    response.writeHead(401, { "www-authenticate": 'Basic realm="club"' });
    response.end("no");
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
  // A form's answer whose own markup holds a frame to another app.
  if (path === "/app-sent") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><title>App sent</title><iframe src="${APP}"></iframe>`);
    return;
  }
  if (path === "/sent") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<title>Sent</title><p>sent</p>");
    return;
  }
  if (path.endsWith(".png")) {
    response.writeHead(200, { "content-type": "image/png" });
    response.end();
    return;
  }
  // Three sites: a page off this computer, a frame on localhost, and inside
  // it a frame on 127.0.0.1, which Chrome runs in a process of its own
  // under the middle frame's. Its own requests and its worker's reach a
  // loopback address: the core judges each.
  const nested: Record<string, string> = {
    "/nest-top": `<!doctype html><title>Nest</title><iframe src="http://localhost:${site.port}/nest-middle"></iframe>`,
    "/nest-middle": `<!doctype html><title>Middle</title><iframe src="http://127.0.0.1:${site.port}/nest-inner"></iframe>`,
    // The same three sites, each frame's button building a file of its own.
    "/build-top": `<!doctype html><title>Keys</title><style>body{margin:0}iframe{border:0;width:400px;height:200px}</style><iframe src="http://localhost:${site.port}/build-middle"></iframe>`,
    "/build-middle": `<!doctype html><title>Middle</title><style>body{margin:0}iframe{border:0;width:400px;height:100px}</style>${builds("Build middle", "middle.json")}<iframe src="http://127.0.0.1:${site.port}/build-inner"></iframe>`,
    "/build-inner": `<!doctype html><title>Inner</title><style>body{margin:0}</style>${builds("Build inner", "inner.json")}`,
    "/nest-inner": `<!doctype html><title>Inner</title><script>
fetch("http://127.0.0.1:${site.port}/refused-nested").catch(() => undefined);
new Worker(URL.createObjectURL(new Blob(['fetch("http://127.0.0.1:${site.port}/refused-worker").catch(() => undefined)'], { type: "text/javascript" })));
</script>`,
  };
  // A page that opens a websocket to the site it is on, and one to a port
  // no browser opened, which only the guard can refuse.
  if (path === "/sockets") {
    nested[path] = `<!doctype html><title>Sockets</title><script>
new WebSocket("ws://127.0.0.1:${site.port}/live");
new WebSocket("ws://127.0.0.1:${other.port}/elsewhere");
new WebSocket("ws://localhost:${other.port}/elsewhere");
</script>`;
  }
  const page = nested[path] ?? PAGES[path] ?? APP_PAGES[path];
  response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html" });
  response.end(page ?? "not here");
}

/** Other ports on this computer a case's browser opened, as a crewmate opening them registers them. */
const openedPorts = new Set<number>();

/** A server on another port of this computer, which no browser opened: each connection it was asked for. */
const other = { server: undefined as Server | undefined, port: 0, reached: 0 };

beforeAll(async () => {
  const unopened = createServer(() => undefined);
  unopened.on("connection", (socket) => {
    other.reached += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => unopened.listen(0, "127.0.0.1", resolve));
  other.server = unopened;
  other.port = (unopened.address() as { port: number }).port;
  const server = createServer(serve);
  // A live-reload socket asks to upgrade; the site notes it and hangs up.
  server.on("upgrade", (request: IncomingMessage, socket) => {
    seen.push({ path: `upgrade ${request.url}` });
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  site.server = server;
  site.port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => other.server?.close(() => resolve()) ?? resolve());
  await new Promise<void>((resolve) => site.server?.close(() => resolve()) ?? resolve());
});

type Recorded = {
  refused: HostBrowserRefusal[];
  dialogs: string[];
  choosers: number;
  popups: string[];
  navigated: string[];
  downloads: HostDownloadOutcome[];
  blocked: string[];
  /** How each page that went ended: closed itself, or gone with a reason. */
  ended: string[];
  /** Each ask the page put to the core. */
  asks: HostAskKind[];
};

const engines: ChromeEngine[] = [];
const guards: ConnectionGuardHandle[] = [];

afterEach(async () => {
  // Chrome lets go of its profile only when it exits, before the scratch folder goes.
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
  for (const guard of guards.splice(0)) guard.close();
});

function engine(
  dir = scratchDir("chrome-engine-"),
  kept?: { kept: true },
  claims?: (url: string) => boolean,
  ownBrowser?: (url: string | undefined) => void,
): ChromeEngine {
  const made = createChromeEngine({
    ...kept,
    ...(claims ? { claims } : {}),
    ...(ownBrowser ? { ownBrowser } : {}),
    executable: () => chrome,
    platform: process.platform,
    profileDir: join(dir, "profile"),
    downloadsDir: join(dir, "downloads"),
    // What Chrome leaves in its own temporary folder goes with the run's
    // Chromium folder (tests/helpers/browserChromiumTemp.ts).
    env: chromiumTempEnv,
    clipboard: NO_CLIPBOARD,
    log: () => undefined,
  });
  engines.push(made);
  return made;
}

/** A browser open as the core asks for one: its policy refuses `/refused` paths. */
async function opening(
  options: { popups?: boolean; downloads?: string; ask?: (kind: HostAskKind) => boolean } = {},
): Promise<{ open: HostBrowserOpen; recorded: Recorded }> {
  const recorded: Recorded = {
    refused: [],
    dialogs: [],
    choosers: 0,
    popups: [],
    navigated: [],
    downloads: [],
    blocked: [],
    ended: [],
    asks: [],
  };
  const guard = await startConnectionGuard({
    onRefused: () => undefined,
    lookup: async (host) => (host === PUBLIC_NAME ? [PUBLIC_ADDRESS] : []),
    // A plain http page off this computer is carried only for a listed name.
    listed: (host) => host === PUBLIC_NAME,
    // The browser opened the local site, on either of its names: only its
    // port on this computer is the browser's.
    local: (_host, port) => port === site.port || openedPorts.has(port),
    connect: (address, port) => {
      if (address !== PUBLIC_ADDRESS) return connect(port, address);
      // The stand-in public address is the local site.
      guarded.push(address);
      return connect(site.port, "127.0.0.1");
    },
  });
  guards.push(guard);
  const events = (sink: string[]) => ({
    onNavigated: (url: string) => sink.push(url),
    onLoadFailed: () => undefined,
    onDialog: (kind: string, message: string) => recorded.dialogs.push(`${kind}: ${message}`),
    onFileChooser: () => {
      recorded.choosers += 1;
    },
    onPicker: () => undefined,
    onPopup: (url: string): HostPopup | undefined => {
      recorded.popups.push(url);
      if (!options.popups || url.includes("refused")) return undefined;
      return {
        events: events([]),
        viewport: { width: 800, height: 600 },
        opened: (page) => secondPages.push(page),
      };
    },
    onPageError: () => undefined,
    onConsole: () => undefined,
    onNetwork: () => undefined,
    onGone: (reason: string) => recorded.ended.push(`gone: ${reason}`),
    onClosed: () => recorded.ended.push("closed itself"),
    onAsk: async ({ kind }: { kind: HostAskKind }) => {
      recorded.asks.push(kind);
      return options.ask?.(kind) ?? false;
    },
  });
  const open: HostBrowserOpen = {
    ...events(recorded.navigated),
    viewport: { width: 1280, height: 800 },
    proxy: {
      host: guard.host,
      port: guard.port,
      username: guard.username,
      password: guard.password,
    },
    allow: ({ url }) => {
      // As the core does, an address the browser cannot load itself is refused.
      if (
        !/^(https?|wss?|data|blob|about):/.test(url) ||
        new URL(url).pathname.startsWith("/refused")
      ) {
        recorded.blocked.push(url);
        return false;
      }
      return true;
    },
    onRefused: (refusal) => recorded.refused.push(refusal),
    onDownload: (offer) =>
      options.downloads
        ? {
            path: join(options.downloads, offer.name),
            done: (outcome) => recorded.downloads.push(outcome),
          }
        : undefined,
  };
  return { open, recorded };
}

const secondPages: HostBrowserPage[] = [];
const local = (path: string): string => `http://127.0.0.1:${site.port}${path}`;

async function until<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let round = 0; round < 100; round++) {
    const value = await read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the page never showed it");
}

/** The page's own words for one element, read from its accessibility tree. */
async function textOf(page: HostBrowserPage, words: string): Promise<string | undefined> {
  const nodes = await page.nodes();
  return nodes.find((node) => node.name.includes(words))?.name;
}

/** A JPEG's own width and height, from its start-of-frame segment. */
function jpegSize(data: Buffer): { width: number; height: number } | undefined {
  for (let at = 2; at + 9 < data.length; ) {
    if (data[at] !== 0xff) return undefined;
    const marker = data[at + 1] ?? 0;
    const length = data.readUInt16BE(at + 2);
    // SOF0 to SOF15, less DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  return undefined;
}

async function targetNamed(page: HostBrowserPage, name: string, role?: string): Promise<number> {
  const nodes = await page.nodes();
  const node = nodes.find((n) => n.name === name && (!role || n.role === role) && n.target);
  if (!node?.target) throw new Error(`no ${name} on the page`);
  return node.target;
}

async function press(page: HostBrowserPage, name: string, role = "button"): Promise<void> {
  const box = await page.box(await targetNamed(page, name, role));
  if (!box) throw new Error(`${name} has no box`);
  await page.click({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

describe.skipIf(!chrome)("Google Chrome as the task browser's second engine", () => {
  it("opens a page in this computer's Chrome that sites see as Google Chrome, not automation", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-capture-");
    const running = engine(dir);
    const page = await running.open(open);
    expect(page.engine).toMatchObject({ kind: "chrome" });
    expect(chromeMajor(`Chrome/${(page.engine as { version: string }).version}`)).toBeGreaterThan(
      0,
    );
    expect(await page.load(local("/facts"))).toEqual({ ok: true, status: 200 });
    const facts = JSON.parse(await until(() => textOf(page, "webdriver")));
    expect(facts.webdriver).toBe(false);
    expect(facts.brands).toContain("Google Chrome");
    expect(facts.ua).not.toMatch(/Electron|Headless|infinitary/i);
    // The page is sized, not Chrome's window, whose own bars take room of their own.
    expect({ width: facts.width, height: facts.height }).toEqual({ width: 1280, height: 800 });
    const reading = running.pages()[0];
    expect(await reading?.shown()).toBe(false);
    const picture = await page.capture({ fullPage: false });
    expect(picture).toMatchObject({ width: 1280, height: 800 });
    expect(await reading?.shown()).toBe(false);
    page.close();
    await running.stop();
    expect(existsSync(join(dir, "downloads"))).toBe(false);
  });

  // INF-9921's approved plan, approach stop-flashes: on Linux a picture
  // never brings Chrome's minimized window onto the screen, which it did
  // for every picture before; Mac and Windows never did.
  it("takes every picture of a long page without bringing its window onto the screen", async () => {
    const { open } = await opening();
    const running = engine();
    const page = await running.open(open);
    await page.load(local("/long"));
    const reading = running.pages()[0];
    if (!reading) throw new Error("no page");
    await reading.evaluate("window.scrollTo(0, 3000)");
    let pictured = false;
    let shown = 0;
    const watching = (async () => {
      while (!pictured) {
        if (await reading.shown()) shown += 1;
      }
    })();
    const view = await page.capture({ fullPage: false });
    const whole = await page.capture({ fullPage: true });
    // After the whole page, the page is back at its own size and scroll.
    const after = await reading.evaluate("JSON.stringify([innerWidth, innerHeight, scrollY])");
    const green = await page.capture({ fullPage: false, target: await targetNamed(page, "Green") });
    pictured = true;
    await watching;
    expect(shown).toBe(0);
    expect(view).toMatchObject({ width: 1280, height: 800 });
    // The page is taller than the whole-page cap of 8,000 rows.
    expect(whole).toMatchObject({ width: 1280, height: 8000 });
    expect(JSON.parse(String(after))).toEqual([1280, 800, 3000]);
    // Its first row is the page's red top, as Chrome itself reads the picture.
    const top = await reading.evaluate(
      `new Promise((done) => { const image = new Image(); image.onload = () => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); done(Array.from(context.getImageData(640, 0, 1, 1).data).join(",")); }; image.src = "data:image/png;base64,${Buffer.from(whole?.png ?? []).toString("base64")}"; })`,
    );
    expect(top).toBe("229,72,77,255");
    expect(green).toMatchObject({ width: 300, height: 120 });
    page.close();
  });

  // #390: a watched page made larger, as a maximized view makes it, kept
  // its pictures at the size the stream was first asked at, because Chrome
  // refuses a second stream while one runs; the view drew it small and a
  // press on it landed short of its place.
  it("streams a watched page's pictures at its new size once it is made larger", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    await page.load(local("/ticking"));
    const frames: { label: string; drawn: string }[] = [];
    const stop = page.watch((frame) => {
      const drawn = jpegSize(Buffer.from(frame.data, "base64"));
      frames.push({
        label: `${frame.width}x${frame.height}`,
        drawn: drawn ? `${drawn.width}x${drawn.height}` : "",
      });
    });
    await until(() => frames.some((frame) => frame.drawn === "1280x800") || undefined);
    await page.resize({ width: 1866, height: 681 });
    await until(() => frames.some((frame) => frame.drawn === "1866x681") || undefined);
    const last = frames.at(-1);
    stop();
    expect(last).toEqual({ label: "1866x681", drawn: "1866x681" });
    page.close();
  });

  it("types and clicks with real input, and asks the core about every request", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/"));
    await page.focus(await targetNamed(page, "Name", "textbox"));
    await page.insertText("Ada");
    await press(page, "Go");
    expect(await until(() => textOf(page, "hi Ada"))).toBe("hi Ada");
    seen.length = 0;
    await page.load(local("/picture"));
    await until(() => seen.some((hit) => hit.path === "/allowed.png") || undefined);
    expect(seen.map((hit) => hit.path)).not.toContain("/refused.png");
    expect(recorded.blocked).toContain(local("/refused.png"));
    expect(await page.load(local("/refused-page"))).toEqual({
      ok: false,
      code: "ERR_BLOCKED_BY_CLIENT",
    });
    page.close();
  });

  it("asks the core about the requests of a frame inside a frame from other sites, and of its worker", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    seen.length = 0;
    await page.load(`http://${PUBLIC_NAME}:${site.port}/nest-top`);
    await until(
      () =>
        (recorded.blocked.includes(local("/refused-nested")) &&
          recorded.blocked.includes(local("/refused-worker"))) ||
        undefined,
    );
    expect(seen.map((hit) => hit.path)).toContain("/nest-inner");
    expect(seen.map((hit) => hit.path)).not.toContain("/refused-nested");
    expect(seen.map((hit) => hit.path)).not.toContain("/refused-worker");
    page.close();
  });

  it("opens a websocket only to a port on this computer the browser opened, from a page here or off it", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    seen.length = 0;
    other.reached = 0;
    await page.load(local("/sockets"));
    await until(() => seen.some((hit) => hit.path === "upgrade /live") || undefined);
    await page.load(`http://${PUBLIC_NAME}:${site.port}/sockets`);
    await until(() => seen.filter((hit) => hit.path === "upgrade /live").length === 2 || undefined);
    expect(other.reached).toBe(0);
    page.close();
  });

  it("reaches a name off this computer only through the browser's guard, signed in as that browser", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    guarded.length = 0;
    expect(await page.load(`http://${PUBLIC_NAME}:${site.port}/facts`)).toEqual({
      ok: true,
      status: 200,
    });
    // A page on plain http is no secure context, so Chrome gives it no brands to show.
    expect(await until(() => textOf(page, "webdriver"))).toContain('"webdriver":false');
    expect(guarded).toContain(PUBLIC_ADDRESS);
    page.close();
  });

  it("never goes past a certificate that does not verify, and tells the core", async () => {
    const certificates = customApiCaFixture(scratchDir("chrome-ca-"));
    const untrusted = createSecureServer(
      { key: certificates.leafKey, cert: certificates.leaf },
      (_request, response) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end("<!doctype html><title>Untrusted</title><p>This page should not open</p>");
      },
    );
    await new Promise<void>((resolve) => untrusted.listen(0, "127.0.0.1", resolve));
    try {
      const port = (untrusted.address() as { port: number }).port;
      openedPorts.add(port);
      const at = `https://localhost:${port}/`;
      const { open, recorded } = await opening();
      const page = await engine().open(open);
      const outcome = await page.load(at);
      expect(outcome).toMatchObject({ ok: false, code: expect.stringMatching(/^ERR_CERT_/) });
      expect(recorded.refused).toContainEqual({
        kind: "certificate",
        url: at,
        code: expect.stringMatching(/^net::ERR_CERT_/),
      });
      // Nothing on the page offers to go on anyway.
      const words = (await page.nodes()).map((node) => node.name).join(" ");
      expect(words).not.toMatch(/proceed|should not open/i);
      page.close();
    } finally {
      openedPorts.clear();
      untrusted.close();
    }
  });

  it("refuses a site's sign-in box and tells the core", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/sign-in-box"));
    expect(recorded.refused).toContainEqual({ kind: "sign-in-box", url: local("/sign-in-box") });
    page.close();
  });

  it("dismisses a dialog and takes a page's request for a file", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/dialog"));
    await press(page, "Ask");
    expect(await until(() => textOf(page, "false"))).toBe("false");
    expect(recorded.dialogs).toEqual(["confirm: Pay now?"]);
    await page.load(local("/file"));
    const field = await targetNamed(page, "Choose File", "button").catch(async () => {
      const nodes = await page.nodes();
      const node = nodes.find((n) => n.role === "button" && n.target);
      if (!node?.target) throw new Error("no file field");
      return node.target;
    });
    const box = await page.box(field);
    if (!box) throw new Error("the file field has no box");
    await page.click({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await until(() => recorded.choosers > 0 || undefined);
    page.close();
  });

  it("asks the core before a site's permission, grants a yes in Chrome, and takes it back", async () => {
    let allow = true;
    const { open, recorded } = await opening({ ask: (kind) => allow && kind === "notifications" });
    const page = await engine().open(open);
    await page.load(local("/asks"));
    await press(page, "Notify");
    expect(await until(() => textOf(page, "answer"))).toBe("answer granted, now granted");
    expect(recorded.asks).toEqual(["notifications"]);
    await page.revokeAsks();
    allow = false;
    await page.load(local("/asks"));
    await press(page, "Notify");
    expect(await until(() => textOf(page, "answer"))).toBe("answer denied, now denied");
    expect(recorded.asks).toEqual(["notifications", "notifications"]);
    page.close();
  });

  it("opens a second page the core lets in, and never one it refuses", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/opens"));
    await press(page, "Open");
    const second = await until(() => secondPages[0]);
    await until(() => second.url().endsWith("/second") || undefined);
    await until(() => second.title() === "Second" || undefined);
    await press(page, "Other");
    await until(() => recorded.popups.find((url) => url.includes("refused-window")));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(secondPages).toHaveLength(1);
    page.close();
  });

  it("tells the core a second page closed itself", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/opens-check"));
    await press(page, "Pay");
    const second = await until(() => secondPages[0]);
    await until(() => second.title() === "Check" || undefined);
    await press(second, "Approve");
    await until(() => recorded.ended[0]);
    expect(recorded.ended).toEqual(["closed itself"]);
    expect(page.url()).toBe(local("/opens-check"));
    page.close();
  });

  it("opens a form's answer in a second page, sent once and never again on reload", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/form-popup"));
    const before = seen.filter((request) => request.path === "/sent").length;
    await press(page, "Send");
    const second = await until(() => secondPages[0]);
    await until(() => second.url().endsWith("/sent") || undefined);
    expect(recorded.popups).toEqual([local("/sent")]);
    expect(seen.filter((request) => request.path === "/sent").length).toBe(before + 1);
    await second.settle();
    expect(await second.reload()).toEqual({ ok: false, code: FORM_RESEND });
    expect(seen.filter((request) => request.path === "/sent").length).toBe(before + 1);
    page.close();
  });

  it("saves a download where the core says", async () => {
    const downloads = scratchDir("chrome-downloads-");
    const { open, recorded } = await opening({ downloads });
    const page = await engine().open(open);
    await page.load(local("/download"));
    await press(page, "Get", "link");
    const outcome = await until(() => recorded.downloads[0]);
    expect(outcome.state).toBe("completed");
    expect(readFileSync(join(downloads, "receipt.txt"), "utf8")).toBe("a receipt");
    page.close();
  });

  // INF-11627: a key Google Cloud console built in such a frame stayed in
  // Chrome's temporary folder, told to no task, in the kept profile.
  it.each([
    ["an empty context", undefined],
    ["the kept profile", { kept: true }],
  ] as const)(
    "saves a file a frame from another site builds, and one in a frame inside it, where the core says, in %s",
    async (_where, kept) => {
      const downloads = scratchDir("chrome-downloads-");
      const dir = scratchDir("chrome-engine-");
      const { open, recorded } = await opening({ downloads });
      const page = await engine(dir, kept).open(open);
      await page.load(`http://${PUBLIC_NAME}:${site.port}/build-top`);
      await until(() => textOf(page, "Build inner"));
      await press(page, "Build middle");
      await until(() => recorded.downloads[0]);
      await press(page, "Build inner");
      await until(() => recorded.downloads[1]);
      expect(recorded.downloads.map((outcome) => outcome.state)).toEqual([
        "completed",
        "completed",
      ]);
      for (const name of ["middle.json", "inner.json"]) {
        expect(readFileSync(join(downloads, name), "utf8")).toBe('{"type":"service_account"}');
      }
      const left = readdirSync(join(dir, "downloads"), { recursive: true, withFileTypes: true });
      expect(left.filter((entry) => entry.isFile()).map((entry) => entry.name)).toEqual([]);
      page.close();
    },
  );

  it("never reloads the answer to a form that was sent", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    await page.load(local("/form"));
    await press(page, "Send");
    await until(() => page.url().endsWith("/sent") || undefined);
    await page.settle();
    expect(await page.reload()).toEqual({ ok: false, code: FORM_RESEND });
    page.close();
  });

  it("gives each browser its own empty site data, gone when it closes", async () => {
    const chromeEngine = engine();
    const first = await opening();
    const one = await chromeEngine.open(first.open);
    await one.load(local("/cookie"));
    expect((await one.cookies.all()).map((cookie) => cookie.name)).toContain("club");
    const second = await opening();
    const two = await chromeEngine.open(second.open);
    expect(await two.cookies.all()).toEqual([]);
    one.close();
    two.close();
  });

  it("keeps a sign-in held only for the browser's session in the kept profile after its last browser closed", async () => {
    // The kept profile lasts while the app runs, as the built-in engine's
    // kept partition does: a later task allowed the site finds the cookie.
    const kept = engine(undefined, { kept: true });
    const { open } = await opening();
    const one = await kept.open(open);
    await one.load(local("/cookie"));
    expect((await one.cookies.all()).map((cookie) => cookie.name)).toContain("club");
    one.close();
    const two = await kept.open(open);
    expect((await two.cookies.all()).map((cookie) => cookie.name)).toContain("club");
    two.close();
  });

  it("signs the kept profile out of a site's page storage, with a page open there and with none", async () => {
    const kept = engine(undefined, { kept: true });
    const { open } = await opening();
    const origin = `http://127.0.0.1:${site.port}`;
    const one = await kept.open(open);
    await one.load(local("/stored"));
    await one.load(local("/show"));
    expect(await until(() => textOf(one, "stored"))).toBe("stored sam");
    // Remove while a task's page is open in the kept profile.
    await kept.forget?.(() => [], [origin]);
    await one.load(local("/show"));
    expect(await until(() => textOf(one, "stored"))).toBe("stored null");
    await one.load(local("/stored"));
    one.close();
    // Remove with no page open there.
    await kept.forget?.(() => [], [origin]);
    const two = await kept.open(open);
    await two.load(local("/show"));
    expect(await until(() => textOf(two, "stored"))).toBe("stored null");
    two.close();
  });
});

/**
 * What macOS does to a running Chrome of the app's when the person's own
 * is not running, as another start of the same Chrome on the same profile
 * does on every computer: it hands the running one a link to open, or with
 * none, a new window. The start exits once it has handed it on.
 */
async function startAgain(dir: string, url?: string): Promise<void> {
  const again = spawn(
    chrome ?? "",
    [`--user-data-dir=${join(dir, "profile")}`, ...(url ? [url] : [])],
    {
      env: chromiumTempEnv(),
      stdio: "ignore",
    },
  );
  await new Promise<void>((resolve) => again.once("exit", () => resolve()));
}

// Outside request #1044: a task browser's Chrome took the person's Dock
// clicks and links on a Mac, and the person's own Chrome never opened.
describe.skipIf(!chrome)("the person's own browser, never a task browser's Chrome", () => {
  it.each([
    ["an empty context", undefined],
    ["the kept profile", { kept: true }],
  ] as const)(
    "hands a link another app sent Chrome to the person's own browser, never a page of a task browser, in %s",
    async (_where, kept) => {
      secondPages.length = 0;
      const handed: (string | undefined)[] = [];
      const dir = scratchDir("chrome-engine-");
      const { open, recorded } = await opening({ popups: true });
      const running = engine(dir, kept, undefined, (url) => handed.push(url));
      const page = await running.open(open);
      await page.load(local("/"));
      await startAgain(dir, local("/outside"));
      await until(() => handed.length > 0 || undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(handed).toEqual([local("/outside")]);
      expect(recorded.popups).toEqual([]);
      expect(secondPages).toEqual([]);
      expect(running.pages().map((reading) => reading.url())).toEqual([local("/")]);
      page.close();
    },
  );

  it("opens the person's own browser for a Dock click on the kept profile's Chrome with no browser open", async () => {
    const handed: (string | undefined)[] = [];
    const dir = scratchDir("chrome-engine-");
    const { open } = await opening();
    const kept = engine(dir, { kept: true }, undefined, (url) => handed.push(url));
    const page = await kept.open(open);
    page.close();
    await until(() => kept.pages().length === 0 || undefined);
    await startAgain(dir);
    await until(() => handed.length > 0 || undefined);
    expect(handed).toEqual([undefined]);
    await until(() => kept.pages().length === 0 || undefined);
  });

  it("puts a task window brought out of the Dock back, and opens the person's own browser instead", async () => {
    const handed: (string | undefined)[] = [];
    const { open } = await opening();
    const running = engine(undefined, undefined, undefined, (url) => handed.push(url));
    const page = await running.open(open);
    await page.load(local("/"));
    const reading = running.pages()[0];
    await reading?.undock();
    await until(() => handed.length > 0 || undefined);
    expect(handed).toEqual([undefined]);
    expect(await until(async () => (await reading?.shown()) === false || undefined)).toBe(true);
    page.close();
  });

  it("opens a page's own second page and new tab as the browser's, handing the person's own browser nothing", async () => {
    secondPages.length = 0;
    const handed: (string | undefined)[] = [];
    const { open, recorded } = await opening({ popups: true });
    const page = await engine(undefined, undefined, undefined, (url) => handed.push(url)).open(
      open,
    );
    await page.load(local("/opens"));
    await press(page, "Open");
    await until(() => secondPages[0]);
    // A link a page opens in a new tab by a modifier key has no opener.
    await page.load(local("/new-tab"));
    await press(page, "New tab");
    const tab = await until(() => secondPages[1]);
    await until(() => tab.url().endsWith("/sent") || undefined);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(recorded.popups).toHaveLength(2);
    expect(handed).toEqual([]);
    page.close();
  });
});

/**
 * Every way INF-10590's lab found a page can move to another app, each in a
 * Chrome of its own: the press that makes the move (none for a page that
 * moves as it loads), the page it starts on, and what tells the core.
 */
const APP_MOVES: {
  name: string;
  start: string;
  press?: [string, string];
  told: "asked" | "popup";
}[] = [
  { name: "a link", start: "/app", press: ["Link", "link"], told: "asked" },
  { name: "a script's move", start: "/app", press: ["Assign", "button"], told: "asked" },
  { name: "a form sent there", start: "/app", press: ["Form", "button"], told: "asked" },
  { name: "a refresh tag", start: "/app-meta", told: "asked" },
  { name: "a timed move after loading", start: "/app-timed", told: "asked" },
  { name: "a frame a script adds", start: "/app", press: ["Frame", "button"], told: "asked" },
  {
    name: "the server's redirect of the page",
    start: "/app",
    press: ["Redirect", "link"],
    told: "asked",
  },
  { name: "the server's redirect of a frame", start: "/app-redirect-frame", told: "asked" },
  { name: "a frame written in the page", start: "/app-frame", told: "asked" },
  { name: "a new window", start: "/app", press: ["Window", "button"], told: "popup" },
  { name: "a link to a new tab", start: "/app", press: ["Blank", "link"], told: "popup" },
];

/** The page's count of presses on Probe, once a real click on it reached the page. */
async function probed(page: HostBrowserPage): Promise<string | undefined> {
  await press(page, "Probe");
  return until(() => textOf(page, "presses 1"));
}

describe.skipIf(!chrome)(
  'a page\'s move to another app in Google Chrome (docs/task-browser.md, "Where a page may go")',
  () => {
    for (const move of APP_MOVES) {
      it(`refuses ${move.name}, tells the core, and the page keeps taking input`, {
        timeout: 30_000,
      }, async () => {
        const { open, recorded } = await opening();
        const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(
          open,
        );
        await page.load(local(move.start));
        if (move.press) await press(page, ...move.press);
        if (move.told === "popup") await until(() => recorded.popups.includes(APP) || undefined);
        else
          await until(() => recorded.blocked.some((url) => url.startsWith("dict:")) || undefined);
        // A move Chrome itself started is closed by a blank page and back.
        if (move.start === "/app-frame") {
          await until(() => recorded.navigated.includes("about:blank") || undefined);
          await until(() => page.url() === local("/app-frame") || undefined);
          await page.settle();
        }
        expect(page.url()).toBe(local(move.start));
        expect(await probed(page)).toBe("presses 1");
        page.close();
      });
    }

    it("goes to a blank page and back once until new input reaches the page, never in a loop, and comes back taking input", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(open);
      await page.load(local("/app-frame"));
      await until(() => recorded.navigated.includes("about:blank") || undefined);
      // Back on the page, its frame asks again, which the return's policy refuses.
      await until(
        () => recorded.blocked.filter((url) => url.startsWith("dict:")).length >= 2 || undefined,
      );
      // Chrome 159 shows a new question for that ask well within this wait,
      // which a press after it would never pass (INF-11061).
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(recorded.navigated.filter((url) => url === "about:blank")).toHaveLength(1);
      expect(page.url()).toBe(local("/app-frame"));
      expect(await probed(page)).toBe("presses 1");
      page.close();
    });

    it("never goes to a blank page from a form's answer, which going back would send again", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(open);
      await page.load(local("/app-form"));
      const before = seen.filter((request) => request.path === "/app-sent").length;
      await press(page, "Send");
      await until(() => page.url().endsWith("/app-sent") || undefined);
      await until(() => recorded.blocked.some((url) => url.startsWith("dict:")) || undefined);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(recorded.navigated).not.toContain("about:blank");
      expect(seen.filter((request) => request.path === "/app-sent").length).toBe(before + 1);
      page.close();
    });

    it("keeps taking input when no app on the computer claims the address, going to a blank page and back only on Linux", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, () => false).open(open);
      await page.load(local("/unclaimed-frame"));
      await until(() => recorded.blocked.includes(UNCLAIMED) || undefined);
      // Chrome on macOS and Windows asks nothing about it; Chrome on Linux
      // asks all the same, and the blank page and back closes its question.
      if (process.platform === "linux") {
        await until(() => recorded.navigated.includes("about:blank") || undefined);
        await until(() => page.url() === local("/unclaimed-frame") || undefined);
        await page.settle();
      } else {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        expect(recorded.navigated).not.toContain("about:blank");
      }
      expect(page.url()).toBe(local("/unclaimed-frame"));
      expect(await probed(page)).toBe("presses 1");
      page.close();
    });
  },
);

/**
 * Intent: the approved plan's part "browser-native rules" and the captain's
 * answer "pages-only" (docs/task-browser.md, "An organization's rules"): in
 * Chrome, the organization's blocked path is refused as a page and as a
 * frame while a picture from it loads, and its header reaches every request
 * to the site it names, in a browser of its own and in the kept profile,
 * with the site's cookies still sent. The core's real decision and headers
 * (`decidePageRequest`, `headersOf`) answer the engine.
 */
describe.skipIf(!chrome)("the organization's rules in Chrome", () => {
  const HEADER = "X-GoogApps-Allowed-Domains";
  const ruled = async () => {
    const { open, recorded } = await opening();
    const origin = `http://127.0.0.1:${site.port}`;
    const rules: BrowserRules = {
      ...NO_BROWSER_RULES,
      blocked: [`127.0.0.1:${site.port}/blocked`],
      headers: [{ urls: [`127.0.0.1:${site.port}`], name: HEADER, value: "example.com" }],
    };
    const ruledOpen: HostBrowserOpen = {
      ...open,
      allow: (request) => {
        const decision = decidePageRequest(
          request,
          new Set([origin]),
          new Set(),
          undefined,
          undefined,
          rules,
        );
        if (!decision.allowed) recorded.blocked.push(request.url);
        return decision.allowed;
      },
      headers: (url) => headersOf(rules, url),
    };
    return { open: ruledOpen, recorded };
  };
  const asked = (path: string) => seen.filter((hit) => hit.path === path);

  it("refuses a blocked path as a page and as a frame, and loads a picture from it", async () => {
    const { open, recorded } = await ruled();
    const page = await engine().open(open);
    seen.length = 0;
    expect(await page.load(local("/blocked/page"))).toEqual({
      ok: false,
      code: "ERR_BLOCKED_BY_CLIENT",
    });
    await page.load(local("/rules-frames"));
    await until(() => recorded.blocked.includes(local("/blocked/frame")) || undefined);
    await until(() => asked("/blocked/logo.png").length > 0 || undefined);
    expect(asked("/blocked/page")).toEqual([]);
    expect(asked("/blocked/frame")).toEqual([]);
    page.close();
  });

  it.each([
    ["a browser of its own", undefined],
    ["the kept profile", { kept: true } as const],
  ])(
    "adds the header to the site's requests in %s, with its cookie, and to no other site",
    async (_, kept) => {
      const { open } = await ruled();
      const page = await engine(undefined, kept).open(open);
      await page.load(local("/cookie"));
      seen.length = 0;
      await page.load(local("/rules-frames"));
      await until(() => asked("/blocked/logo.png").length > 0 || undefined);
      const document = asked("/rules-frames")[0];
      expect(document?.headers?.[HEADER.toLowerCase()]).toBe("example.com");
      expect(document?.headers?.cookie).toContain("club=member");
      expect(asked("/blocked/logo.png")[0]?.headers?.[HEADER.toLowerCase()]).toBe("example.com");
      seen.length = 0;
      await page.load(`http://localhost:${site.port}/second`);
      expect(asked("/second")[0]?.headers?.[HEADER.toLowerCase()]).toBeUndefined();
      page.close();
    },
  );
});

describe("a computer whose Chrome cannot open the browser", () => {
  it("says Chrome is not installed when the computer has none", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-none-");
    const none = createChromeEngine({
      executable: () => undefined,
      platform: process.platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    await expect(none.open(open)).rejects.toMatchObject({ reason: "not-installed" });
  });

  /** A stand-in Chrome that answers its pipe as a Chrome of `product` would, or ends at once. */
  function standIn(dir: string, product: string | undefined): string {
    const path = join(dir, "chrome");
    const answer = product
      ? `const out = require("node:fs").createWriteStream(null, { fd: 4 });
require("node:fs").createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id } = JSON.parse(text);
    out.write(JSON.stringify({ id, result: { product: ${JSON.stringify(product)} } }) + "\\0");
  }
});`
      : "process.exit(3);";
    writeFileSync(path, `#!${process.execPath}\n${answer}\n`, { mode: 0o755 });
    return path;
  }

  it.each([
    ["too-old", "Chrome/120.0.6099.71"],
    ["would-not-start", undefined],
  ] as const)("says %s for a Chrome that answers as %s", async (reason, product) => {
    const { open } = await opening();
    const dir = scratchDir("chrome-stand-in-");
    const executable = standIn(dir, product);
    expect(existsSync(executable)).toBe(true);
    const declined = createChromeEngine({
      executable: () => executable,
      platform: process.platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    const error = await declined.open(open).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(ChromeUnavailable);
    expect(error).toMatchObject({ reason });
  });

  it("stops a Chrome that a failed open was the only use of", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-refuses-");
    const executable = join(dir, "chrome");
    const closed = join(dir, "closed");
    // Answers as a current Chrome, refuses to make a browser, and marks Browser.close.
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
const out = fs.createWriteStream(null, { fd: 4 });
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    if (method === "Browser.close") {
      fs.writeFileSync(${JSON.stringify(closed)}, "");
      process.exit(0);
    }
    const answer = method === "Target.createBrowserContext"
      ? { id, error: { code: -32000, message: "no browser here" } }
      : { id, result: method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" } : {} };
    out.write(JSON.stringify(answer) + "\\0");
  }
});
`,
      { mode: 0o755 },
    );
    const refusing = createChromeEngine({
      executable: () => executable,
      platform: process.platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    await expect(refusing.open(open)).rejects.toMatchObject({ reason: "would-not-start" });
    await until(() => existsSync(closed));
  });
});

/**
 * Under the managed key disableBuiltInBrowserEngine each browser is its own
 * Chrome in a fresh profile on disk, removed when it closes, and the
 * browser's own managed policy decides whether it may open at all
 * (docs/task-browser.md, "Installed browser engines"; INF-10824's goal and
 * the captain's profile-per-browser answer).
 */
describe.skipIf(!chrome)("one browser's own Chrome under the managed key", () => {
  /** A fresh-profile engine as the host makes one, with a stand-in for the browser's own policy. */
  function freshEngine(
    policy: InstalledBrowserPolicy = { debugging: true, extensions: [] },
    extensionsMs?: number,
    executable: string | undefined = chrome,
  ): { made: ChromeEngine; profileDir: string; downloadsDir: string; stopped: Promise<void> } {
    const dir = scratchDir("chrome-fresh-");
    const profileDir = join(dir, "profile");
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => {
      stop = resolve;
    });
    const made = createChromeEngine({
      kept: true,
      fresh: { stopped: () => stop() },
      policy: async () => policy,
      ...(extensionsMs === undefined ? {} : { extensionsMs }),
      executable: () => executable,
      platform: process.platform,
      profileDir,
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    engines.push(made);
    return { made, profileDir, downloadsDir: join(dir, "downloads"), stopped };
  }

  it("opens in a fresh profile of its own and removes it once the browser closes", async () => {
    const { open } = await opening();
    const { made, profileDir, stopped } = freshEngine();
    const page = await made.open({ ...open, installedOnly: true });
    expect(page.engine?.kind).toBe("chrome");
    await page.load(local("/"));
    expect(await textOf(page, "Sign up")).toBeDefined();
    expect(existsSync(join(profileDir, "Default"))).toBe(true);
    page.close();
    await stopped;
    expect(existsSync(profileDir)).toBe(false);
  });

  // It shows the file arrives under the key, never which of Chrome's download
  // paths carried it: the hosted DownloadRestrictions case proves that.
  it("saves a download where the core says under the managed key", async () => {
    const downloads = scratchDir("chrome-downloads-");
    const { open, recorded } = await opening({ downloads });
    const { made } = freshEngine();
    const page = await made.open({ ...open, installedOnly: true });
    await page.load(local("/download"));
    await press(page, "Get", "link");
    const outcome = await until(() => recorded.downloads[0]);
    expect(outcome.state).toBe("completed");
    expect(readFileSync(join(downloads, "receipt.txt"), "utf8")).toBe("a receipt");
    page.close();
  });

  it("refuses before Chrome starts when the browser's own policy turns remote debugging off", async () => {
    const { open } = await opening();
    const { made, profileDir } = freshEngine({ debugging: false, extensions: [] });
    await expect(made.open({ ...open, installedOnly: true })).rejects.toMatchObject({
      reason: "debugging-off",
    });
    expect(existsSync(profileDir)).toBe(false);
  });

  it("refuses naming a force-installed extension that never starts, and removes the profile", async () => {
    const missing = "abcdefghijklmnopabcdefghijklmnop";
    const { open } = await opening();
    const { made, profileDir, stopped } = freshEngine(
      { debugging: true, extensions: [missing] },
      1_000,
    );
    await expect(made.open({ ...open, installedOnly: true })).rejects.toMatchObject({
      reason: "extension-missing",
      extension: missing,
    });
    await stopped;
    expect(existsSync(profileDir)).toBe(false);
  });

  // INF-10824's review, F4: a Chrome that fails at its start never reaches
  // its stop, yet docs/task-browser.md says its folder goes once it exits.
  it("removes the profile and tells its owner when Chrome ends at its start", async () => {
    const dir = scratchDir("chrome-ends-at-start-");
    const ends = join(dir, "ends-at-start");
    writeFileSync(ends, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const { open } = await opening();
    const { made, profileDir, downloadsDir, stopped } = freshEngine(undefined, undefined, ends);
    await expect(made.open({ ...open, installedOnly: true })).rejects.toMatchObject({
      reason: "would-not-start",
    });
    await stopped;
    expect(existsSync(profileDir)).toBe(false);
    expect(existsSync(downloadsDir)).toBe(false);
  });

  // INF-10824's review, F3: the kept profile's Chrome outlives a missed
  // extension wait, so the next open waits again instead of refusing at once.
  it("waits again in the kept profile once an extension that missed its wait installs", async () => {
    const missing = "abcdefghijklmnopabcdefghijklmnop";
    const dir = scratchDir("chrome-kept-wait-");
    const profileDir = join(dir, "profile");
    const made = createChromeEngine({
      kept: true,
      policy: async () => ({ debugging: true, extensions: [missing] }),
      extensionsMs: 1_000,
      executable: () => chrome,
      platform: process.platform,
      profileDir,
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    engines.push(made);
    const { open } = await opening();
    await expect(made.open({ ...open, kept: true, installedOnly: true })).rejects.toMatchObject({
      reason: "extension-missing",
    });
    // Where an installed extension with no target of its own is found.
    mkdirSync(join(profileDir, "Default", "Extensions", missing), { recursive: true });
    const page = await made.open({ ...open, kept: true, installedOnly: true });
    expect(page.engine?.kind).toBe("chrome");
    page.close();
  });
});

// The audit stream (docs/audit-stream.md) through Chrome: the real task
// browsers on this engine send each top-level page, a redirect's hop, a
// page the browser refuses and a download with its file's hash to a real
// organization sender and a local collector, and never a frame.
describe.skipIf(!chrome)("the audit stream through Google Chrome", () => {
  beforeEach(() => {
    vi.stubEnv("HOME", scratchDir("chrome-audit-home-"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", "");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await closeCollectors();
  });

  it("sends each page the crewmate's browser opens or is refused and each download, with its hash", async () => {
    const org = await collector();
    const { telemetry } = createOrgTelemetry({
      dataDir: scratchDir("chrome-audit-data-"),
      version: "0.8.17",
      computer: "home",
      lastRunEndedUnexpectedly: false,
      policy: () => ({ sources: [], effective: {} }) as never,
      roleOf: () => "crewmate",
      workKindOf: () => null,
      taskKeyOf: () => "ACME-12",
      names: { name: "design-mac", account: "ada" },
      managedSettings: managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
      log: () => {},
    });
    await telemetry.start();
    const evidence = scratchDir("chrome-audit-evidence-");
    const chromeEngine = engine();
    const browsers = new TaskBrowsers({
      host: { open: (input) => chromeEngine.open(input) },
      evidenceDir: () => evidence,
      audit: (task, body) => telemetry.audit(task, body),
    });
    try {
      const browser = browsers.forTask("t1");
      await browser.navigate({ url: local("/audit") });
      await browser.navigate({ url: local("/audit-hop") });
      await browser.navigate({ url: local("/audit-away") });
      await until(() => seen.some((request) => request.path === "/audit-away") || undefined);
      await browser.navigate({ url: local("/file.txt") });
      const file = join(evidence, "downloads", "receipt.txt");
      await until(() => existsSync(file) || undefined);
      const sha256 = createHash("sha256").update("a receipt").digest("hex");
      const read = () =>
        records(org.arrived).filter((r) => String(r.name).startsWith("infinitary.browser."));
      await until(async () => {
        await telemetry.flush();
        return read().some((r) => r["file.hash.sha256"] === sha256) || undefined;
      });
      const pages = read()
        .filter((r) => r.name === "infinitary.browser.page")
        .map((r) => [r["url.full"], r["browser.outcome"]]);
      expect(pages).toEqual([
        [local("/audit"), "opened"],
        [local("/audit-hop"), "opened"],
        [local("/sent"), "opened"],
        [local("/audit-away"), "opened"],
        ["http://169.254.169.254/latest/", "refused"],
        [local("/file.txt"), "opened"],
      ]);
      expect(
        read()
          .filter((r) => r.name === "infinitary.browser.download")
          .map((r) => [r["download.phase"], r["file.name"], r["file.hash.sha256"]]),
      ).toEqual([
        ["start", "receipt.txt", undefined],
        ["end", "receipt.txt", sha256],
      ]);
      expect(readFileSync(file, "utf8")).toBe("a receipt");
    } finally {
      browsers.closeAll();
      telemetry.stop();
      await telemetry.spool.running()?.catch(() => undefined);
    }
  });
});
