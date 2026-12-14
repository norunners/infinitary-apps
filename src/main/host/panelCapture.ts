import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostPlatformProfile } from "@core/platform";
import { COLOR_THEME_ATTRIBUTE, COLOR_THEME_SHEET } from "@shared/colorThemes";
import { app, BrowserWindow, screen, type WebContents } from "electron";
import { frontWindows } from "../windows";
import { pngSize } from "./pageProtocol";
import {
  buildCaptureHtml,
  CAPTURE_WINDOW_BACKGROUND,
  type CaptureFrame,
  type CaptureTheme,
} from "./panelCaptureDocument";
import { CaptureDeadline } from "./panelCaptureWait";

/**
 * Photographs one docked side panel in one token theme.
 *
 * The picture is taken of a hidden window whose document is a copy of the
 * panel plus the page's CSS, with `data-theme` set only there. The live
 * window's theme attribute is never written: that write used to flash the
 * whole UI into the light theme (and back) on every `capture_panel`, because
 * the token files key `--bg-0` off `body`. The capture window is never shown:
 * it draws for the picture as a hidden capturer (`drawnPicture`), or on Linux
 * offscreen (`DRAW_OFFSCREEN`). Every wait shares one bound
 * (`CaptureDeadline`), whose refusal names the step that never answered.
 */

/** A rail animates its width open; the box is read until two reads agree, bounded. */
const CAPTURE_STABLE_POLL_MS = 80;
const CAPTURE_STABLE_MAX_POLLS = 30;

const captureWindows = new Set<BrowserWindow>();

/**
 * Linux draws the hidden copy offscreen, into memory, with no window on the
 * desktop at all. Under a Wayland compositor a window that is never shown is
 * never given a frame, so the screenshot command on it never answers
 * (outside issue #1111); X11 takes the same path, so the Linux journeys,
 * which run on X11, check the one Linux path. Its scale is the display's
 * under the app's window, as a hidden window there draws at.
 */
const DRAW_OFFSCREEN = hostPlatformProfile().system === "linux";

/** Ready once the capture copy's own fonts are loaded. */
const FONTS_READY_SCRIPT =
  "document.fonts.ready.then(() => document.body.getBoundingClientRect().width)";

/**
 * Offscreen, a picture taken once the page's own fonts were ready could
 * still miss a framed panel's content (outside issue #1111, on Linux under
 * X11 and Wayland). The copy waits for each frame's fonts too and then two
 * animation frames, so a frame holding all of it is drawn before the
 * picture. A hidden window on another system may never run an animation
 * frame, so only the offscreen copy waits for one.
 */
// i18n-exempt: script source the capture copy runs, never read by a person.
const PAINTED_SCRIPT = `Promise.all([
  document.fonts.ready,
  ...[...document.querySelectorAll("iframe")].map((frame) => frame.contentDocument?.fonts.ready),
])
  .then(() => new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted))))
  .then(() => document.body.getBoundingClientRect().width)`;

type Box = { width: number; height: number; pending?: boolean };
/**
 * A framed panel's iframe, by the start of its address and its drawn size;
 * `auto` when the frame takes its document's height rather than filling the panel.
 */
type FramePlace = { prefix: string; width: number; height: number; auto?: boolean };
type Snapshot = {
  html: string;
  css: string;
  width: number;
  height: number;
  frames: FramePlace[];
  /** The window's color theme (docs/themes.md), or null for plain Dark or Light. */
  colorTheme: string | null;
  /** The window's color theme rule and the base it was laid on, or null for plain Dark or Light. */
  colorSheet: { rule: string; base: string | null } | null;
};

function appWindow(): BrowserWindow | null {
  for (const win of frontWindows()) {
    if (!win.isDestroyed() && !captureWindows.has(win)) return win;
  }
  return null;
}

function panelMeasureScript(panelId: string): string {
  const id = JSON.stringify(panelId);
  return `(() => {
    const el = document.querySelector('[data-side-panel="' + CSS.escape(${id}) + '"]');
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const pending = el.querySelector("[data-frame-mount-pending], iframe[data-frame-mount]:not([data-frame-drawn])") !== null;
    return { width: box.width, height: box.height, pending };
  })()`;
}

/**
 * Collects a document's CSS with its font files inlined, so the hidden capture
 * document needs no fetch. Shared by the window and each panel frame.
 */
const CSS_COLLECTOR = `
    const inlineFonts = async (css, base) => {
      const urls = new Set();
      for (const match of css.matchAll(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g)) {
        const url = match[2];
        if (!url || url.startsWith("data:")) continue;
        if (!/\\.(woff2?|ttf|otf)(\\?|$)/i.test(url)) continue;
        urls.add(url);
      }
      let out = css;
      for (const url of urls) {
        try {
          const absolute = new URL(url, base).href;
          const response = await fetch(absolute);
          if (!response.ok) continue;
          const bytes = new Uint8Array(await response.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          const data = "data:font/woff2;base64," + btoa(binary);
          out = out.split('url("' + url + '")').join('url("' + data + '")');
          out = out.split("url('" + url + "')").join('url("' + data + '")');
          out = out.split("url(" + url + ")").join('url("' + data + '")');
        } catch {
          // A font that will not inline falls back. The tokens still paint.
        }
      }
      return out;
    };
    const collectCss = async () => {
      if (window.__fmPanelCaptureCss) return window.__fmPanelCaptureCss;
      const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets || [])];
      const chunks = [];
      for (const sheet of sheets) {
        let text = "";
        try {
          text = [...sheet.cssRules].map((rule) => rule.cssText).join("\\n");
        } catch {
          if (sheet.href) chunks.push('@import url("' + sheet.href + '");');
          continue;
        }
        chunks.push(await inlineFonts(text, sheet.href || document.baseURI));
      }
      window.__fmPanelCaptureCss = chunks.join("\\n");
      return window.__fmPanelCaptureCss;
    };
`;

/**
 * Markup of the docked panel, plus the page CSS with font files inlined so
 * the hidden document does not need to fetch them. Cached on the live page:
 * a capture asks for dark and then light, and the CSS does not change
 * between the two.
 */
function panelSnapshotScript(panelId: string): string {
  const id = JSON.stringify(panelId);
  return `(() => {
    const panelId = ${id};
    const el = document.querySelector('[data-side-panel="' + CSS.escape(panelId) + '"]');
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const clone = el.cloneNode(true);
    // A framed panel draws in its own process: each of its frames is read
    // separately and set back in place of this marker.
    const frames = [];
    const live = [...el.querySelectorAll("iframe")];
    clone.querySelectorAll("iframe").forEach((node, i) => {
      const source = live[i];
      const src = source ? source.src : "";
      const at = src.indexOf("://");
      const end = at < 0 ? -1 : src.indexOf("/", at + 3);
      if (!source || end < 0) {
        node.remove();
        return;
      }
      const rect = source.getBoundingClientRect();
      const marker = document.createElement("div");
      marker.setAttribute("data-capture-frame", String(frames.length));
      frames.push({
        prefix: src.slice(0, end + 1),
        width: rect.width,
        height: rect.height,
        auto: source.style.height !== "100%",
      });
      node.replaceWith(marker);
    });
    clone.querySelectorAll("script, object, embed, link, meta").forEach((node) => node.remove());
    const html = clone.outerHTML;
${CSS_COLLECTOR}
    const colorTheme = document.body.getAttribute(${JSON.stringify(COLOR_THEME_ATTRIBUTE)});
    const sheet = document.getElementById(${JSON.stringify(COLOR_THEME_SHEET.id)});
    const colorSheet = sheet ? { rule: sheet.textContent || "", base: sheet.getAttribute(${JSON.stringify(COLOR_THEME_SHEET.base)}) } : null;
    return collectCss().then((css) => ({ html, css, width: box.width, height: box.height, frames, colorTheme, colorSheet }));
  })()`;
}

const FRAME_READ_SCRIPT = `(() => {
${CSS_COLLECTOR}
  const body = document.body ? document.body.cloneNode(true) : null;
  if (!body) return null;
  body.querySelectorAll("script, iframe, object, embed, link, meta").forEach((node) => node.remove());
  const height = document.body.getBoundingClientRect().height;
  return collectCss().then((css) => ({ css, bodyHtml: body.innerHTML, height }));
})()`;

/**
 * Each frame's document, and how much taller (or shorter) the panel is than
 * the window drew it. A frame out of sight - on a rail folded away for a
 * card - is throttled: its document lays out, but its height
 * report waits on an animation frame that never comes, so the iframe keeps
 * the height of whatever it drew last, or none for a version placed while
 * the rail was away. An auto-height frame is sized from its document here,
 * measured as the page measures itself (`resize` in frameScript.ts), so the
 * picture is the panel as it draws once the rail is back.
 */
async function readFrames(
  win: BrowserWindow,
  places: FramePlace[],
  deadline: CaptureDeadline,
): Promise<{ frames: CaptureFrame[]; grow: number }> {
  const subtree = win.webContents.mainFrame.framesInSubtree;
  const frames: CaptureFrame[] = [];
  let grow = 0;
  for (const place of places) {
    const frame = subtree.find((candidate) => candidate.url.startsWith(place.prefix));
    // A frame whose read fails is drawn empty; one that never answers ends the picture.
    const read = frame
      ? ((await deadline.step(
          "read",
          frame.executeJavaScript(FRAME_READ_SCRIPT, true).catch(() => null),
        )) as {
          css: string;
          bodyHtml: string;
          height: number;
        } | null)
      : null;
    const height = place.auto && read && read.height > 0 ? Math.ceil(read.height) : place.height;
    grow += height - place.height;
    frames.push({
      css: read?.css ?? "",
      bodyHtml: read?.bodyHtml ?? "",
      width: place.width,
      height,
    });
  }
  return { frames, grow };
}

async function stablePanelBox(
  win: BrowserWindow,
  panelId: string,
  deadline: CaptureDeadline,
): Promise<Box | null> {
  const measure = (): Promise<Box | null> =>
    deadline.step(
      "read",
      win.webContents.executeJavaScript(panelMeasureScript(panelId), true) as Promise<Box | null>,
    );
  let box = await measure();
  if (!box || box.width < 1 || box.height < 1) return null;
  // A framed panel still opening draws nothing yet; a capture waits for it, bounded.
  for (let poll = 0; poll < CAPTURE_STABLE_MAX_POLLS; poll += 1) {
    await new Promise((resolve) => setTimeout(resolve, CAPTURE_STABLE_POLL_MS));
    const next = await measure();
    if (!next || next.width < 1 || next.height < 1) return null;
    const same =
      !next.pending &&
      Math.round(next.width) === Math.round(box.width) &&
      Math.round(next.height) === Math.round(box.height);
    box = next;
    if (same) return box;
  }
  return box;
}

/**
 * The capture documents live in the app's own userData, never the shared
 * temp directory: each is removed once its picture is taken, and whatever a
 * killed process left there is cleared by the next process's first capture.
 */
let captureDir: Promise<string> | undefined;

function captureDocumentDir(): Promise<string> {
  captureDir ??= (async () => {
    const dir = join(app.getPath("userData"), "cache", "panel-capture");
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    return dir;
  })().catch((error: unknown) => {
    captureDir = undefined;
    throw error;
  });
  return captureDir;
}

/**
 * A picture of a frame the window draws after this call, never one from before.
 *
 * Electron's `capturePage` copies whichever frame the window drew last, and
 * asks for no new one. A window that has just loaded its document and laid
 * it out may not have drawn it yet: that copy is the bare window background,
 * a blank picture that reads as a broken panel. Chromium's own screenshot
 * command, which the task browser and Playwright use on hidden windows too,
 * makes the page draw a new frame and copies that frame once it is drawn. It
 * counts itself as a hidden capturer, so the window draws without appearing.
 */
async function drawnPicture(contents: WebContents, deadline: CaptureDeadline): Promise<Buffer> {
  contents.debugger.attach("1.3");
  try {
    const shot = (await deadline.step(
      "draw",
      contents.debugger.sendCommand("Page.captureScreenshot", { format: "png" }),
    )) as { data: string };
    return Buffer.from(shot.data, "base64");
  } finally {
    if (contents.debugger.isAttached()) contents.debugger.detach();
  }
}

async function renderSnapshot(
  anchor: BrowserWindow,
  snapshot: Snapshot,
  frames: CaptureFrame[],
  theme: CaptureTheme,
  deadline: CaptureDeadline,
): Promise<{ png: Buffer; width: number; height: number }> {
  const width = Math.max(1, Math.round(snapshot.width));
  const height = Math.max(1, Math.round(snapshot.height));
  const file = join(await captureDocumentDir(), `${randomUUID()}.html`);
  const shot = new BrowserWindow({
    show: false,
    x: anchor.getPosition()[0],
    y: anchor.getPosition()[1],
    width,
    height,
    useContentSize: true,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    backgroundColor: CAPTURE_WINDOW_BACKGROUND[theme],
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: false,
      ...(DRAW_OFFSCREEN
        ? {
            offscreen: {
              deviceScaleFactor: screen.getDisplayMatching(anchor.getBounds()).scaleFactor,
            },
          }
        : {}),
    },
  });
  captureWindows.add(shot);
  try {
    await writeFile(
      file,
      buildCaptureHtml({
        css: snapshot.css,
        panelHtml: snapshot.html,
        frames,
        theme,
        colorTheme: snapshot.colorTheme,
        colorSheet: snapshot.colorSheet,
        width,
        height,
      }),
      "utf8",
    );
    await deadline.step("load", shot.loadFile(file));
    await deadline.step(
      "fonts",
      shot.webContents.executeJavaScript(
        DRAW_OFFSCREEN ? PAINTED_SCRIPT : FONTS_READY_SCRIPT,
        true,
      ),
    );
    const png = await drawnPicture(shot.webContents, deadline);
    return { png, ...pngSize(png) };
  } finally {
    captureWindows.delete(shot);
    if (!shot.isDestroyed()) shot.destroy();
    await rm(file, { force: true }).catch(() => undefined);
  }
}

export async function captureDockedPanel(input: {
  panelId: string;
  theme: CaptureTheme;
}): Promise<{ png: Buffer; width: number; height: number } | null | "no-window"> {
  const win = appWindow();
  if (!win || win.isDestroyed()) return "no-window";
  const deadline = new CaptureDeadline();
  const box = await stablePanelBox(win, input.panelId, deadline);
  if (!box) return null;
  const snapshot = (await deadline.step(
    "read",
    win.webContents.executeJavaScript(panelSnapshotScript(input.panelId), true),
  )) as Snapshot | null;
  if (!snapshot || snapshot.width < 1 || snapshot.height < 1) return null;
  const { frames, grow } = await readFrames(win, snapshot.frames ?? [], deadline);
  return renderSnapshot(
    win,
    { ...snapshot, height: Math.max(1, snapshot.height + grow) },
    frames,
    input.theme,
    deadline,
  );
}
