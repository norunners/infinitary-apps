import type { FileViewFromFrame } from "@shared/fileViewer";
import { FILE_VIEW_COMMANDS, FILE_VIEW_KEYS, type FileViewCommand } from "@shared/fileViewerBridge";

/**
 * The file viewer's frame (docs/live-prototype-security.md, "The file
 * viewer's frame"): it draws one file - a PDF's pages with PDF.js, a
 * recording, a sound or a picture - and nothing else. Every word, button and
 * key the captain reads or presses is the window's own chrome; this frame
 * only answers its commands and tells it what it shows.
 *
 * It listens to its parent alone, and its policy lets it reach nothing but
 * its own pinned modules and, for a recording, a sound or a picture, the one
 * address of its file. A PDF's bytes come over the bridge in pieces.
 */

type Config = {
  kind: "pdf" | "video" | "sound" | "picture";
  type: string;
  bytes: number;
  file: string | null;
};

const config = JSON.parse(
  document.getElementById("inf-view-config")?.textContent ?? "null",
) as Config;

function tell(message: FileViewFromFrame): void {
  window.parent.postMessage(message, "*");
}

const style = document.createElement("style");
style.textContent = `
html, body { margin: 0; height: 100%; background: transparent; }
body { overflow: auto; display: grid; place-items: center; }
canvas { display: block; background: #fff; box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35); }
video, img { display: block; max-width: 100vw; max-height: 100vh; object-fit: contain; }
video { width: 100vw; height: 100vh; }
`;
document.head.append(style);

const keys: ReadonlySet<string> = new Set(FILE_VIEW_KEYS);

// Keys pressed while this frame holds focus go to the window, which answers
// them as it does its own: the viewer behaves the same wherever focus is.
window.addEventListener("keydown", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (!keys.has(key)) return;
  event.preventDefault();
  tell({ type: "key", key: key as (typeof FILE_VIEW_KEYS)[number], shift: event.shiftKey });
});

const commands: ReadonlySet<string> = new Set(FILE_VIEW_COMMANDS);
let onCommand: (command: FileViewCommand) => void = () => {};
let onSeek: (to: number) => void = () => {};
let onPiece: (offset: number, data: ArrayBuffer) => void = () => {};

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = event.data as Record<string, unknown> | null;
  if (!message || typeof message !== "object") return;
  if (message.type === "command" && typeof message.command === "string") {
    if (commands.has(message.command)) onCommand(message.command as FileViewCommand);
  } else if (message.type === "seek" && typeof message.to === "number") {
    if (Number.isFinite(message.to)) onSeek(message.to);
  } else if (
    message.type === "piece" &&
    typeof message.offset === "number" &&
    message.data instanceof ArrayBuffer
  ) {
    onPiece(message.offset, message.data);
  }
});

function showMedia(): void {
  const media =
    config.kind === "video" ? document.createElement("video") : document.createElement("audio");
  // It plays only when the window's Play says so, one pass, never looping.
  media.dataset.viewMedia = "";
  media.preload = "metadata";
  media.loop = false;
  media.autoplay = false;
  if (media instanceof HTMLVideoElement) media.playsInline = true;
  let failed = false;
  const report = () => {
    if (failed) return;
    const decoded =
      (media as HTMLMediaElement & { webkitAudioDecodedByteCount?: number })
        .webkitAudioDecodedByteCount ?? 0;
    tell({
      type: "media",
      time: Number.isFinite(media.currentTime) ? media.currentTime : 0,
      duration: Number.isFinite(media.duration) ? media.duration : 0,
      paused: media.paused,
      ended: media.ended,
      sound: config.kind === "sound" || decoded > 0,
    });
  };
  for (const name of ["loadedmetadata", "timeupdate", "play", "pause", "ended", "seeked"])
    media.addEventListener(name, report);
  media.addEventListener("error", () => {
    failed = true;
    tell({ type: "failed" });
  });
  onCommand = (command) => {
    if (command === "play") {
      if (media.ended) media.currentTime = 0;
      media.play().catch(() => {});
    } else if (command === "pause") media.pause();
  };
  onSeek = (to) => {
    const length = Number.isFinite(media.duration) ? media.duration : to;
    media.currentTime = Math.min(Math.max(to, 0), length);
  };
  media.src = config.file ?? "";
  document.body.append(media);
}

function showPicture(): void {
  const picture = document.createElement("img");
  picture.alt = "";
  picture.draggable = false;
  picture.addEventListener("load", () => {
    if (picture.naturalWidth > 0 && picture.naturalHeight > 0)
      tell({ type: "picture", width: picture.naturalWidth, height: picture.naturalHeight });
    else tell({ type: "failed" });
  });
  picture.addEventListener("error", () => tell({ type: "failed" }));
  picture.src = config.file ?? "";
  document.body.append(picture);
}

/** The drawn sizes a step of zoom moves between, against the page's own size in points. */
const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
/**
 * A step moves at least this far from the drawn size: a fitted page often
 * sits just under a step, and a press that moved it by a hair would look
 * like nothing happened.
 */
const ZOOM_MOVE = 1.05;
/** Room kept round a fitted page, in CSS pixels. */
const GUTTER = 16;

async function showPdf(): Promise<void> {
  const whole = new Uint8Array(config.bytes);
  let received = 0;
  const arrived = new Promise<void>((resolve) => {
    onPiece = (offset, data) => {
      if (offset !== received || offset + data.byteLength > whole.length) return;
      whole.set(new Uint8Array(data), offset);
      received += data.byteLength;
      if (received === whole.length) resolve();
    };
  });
  // PDF.js's parser runs in this frame's own thread: its worker module is
  // imported, never started as a Worker, whose source the policy refuses.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.mjs"),
  ]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  tell({ type: "ready" });
  await arrived;
  const pdf = await pdfjs.getDocument({
    data: whole,
    // No code from a PDF runs: no eval, no XFA forms, no scripting, and no
    // annotation layer, so a link in it never navigates.
    isEvalSupported: false,
    enableXfa: false,
    disableFontFace: false,
    useSystemFonts: true,
  }).promise;
  const canvas = document.createElement("canvas");
  canvas.dataset.viewPage = "";
  document.body.append(canvas);
  let page = 1;
  let zoom = 1;
  let fitted = true;
  let drawing: { cancel: () => void } | null = null;
  const draw = async () => {
    const shown = await pdf.getPage(page);
    const own = shown.getViewport({ scale: 1 });
    if (fitted) {
      zoom = Math.max(
        0.1,
        Math.min(
          (window.innerWidth - GUTTER * 2) / own.width,
          (window.innerHeight - GUTTER * 2) / own.height,
        ),
      );
    }
    const viewport = shown.getViewport({ scale: zoom });
    const ratio = window.devicePixelRatio || 1;
    drawing?.cancel();
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    canvas.style.margin = `${GUTTER}px`;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    const task = shown.render({
      canvasContext: context,
      viewport,
      ...(ratio !== 1 ? { transform: [ratio, 0, 0, ratio, 0, 0] } : {}),
    });
    drawing = task;
    tell({ type: "pages", page, pages: pdf.numPages, zoom, fitted });
    await task.promise.catch((error: unknown) => {
      if ((error as { name?: string })?.name !== "RenderingCancelledException") throw error;
    });
  };
  const go = (next: number) => {
    const target = Math.min(Math.max(next, 1), pdf.numPages);
    if (target === page) return;
    page = target;
    document.scrollingElement?.scrollTo(0, 0);
    void draw().catch(() => tell({ type: "failed" }));
  };
  const zoomTo = (next: number, fit: boolean) => {
    fitted = fit;
    zoom = next;
    void draw().catch(() => tell({ type: "failed" }));
  };
  onCommand = (command) => {
    if (command === "next") go(page + 1);
    else if (command === "previous") go(page - 1);
    else if (command === "first") go(1);
    else if (command === "last") go(pdf.numPages);
    else if (command === "fit") zoomTo(zoom, true);
    else if (command === "zoom-in")
      zoomTo(
        ZOOMS.find((step) => step >= zoom * ZOOM_MOVE) ?? ZOOMS[ZOOMS.length - 1] ?? zoom,
        false,
      );
    else if (command === "zoom-out")
      zoomTo(
        [...ZOOMS].reverse().find((step) => step <= zoom / ZOOM_MOVE) ?? ZOOMS[0] ?? zoom,
        false,
      );
  };
  window.addEventListener("resize", () => {
    if (fitted) void draw().catch(() => tell({ type: "failed" }));
  });
  await draw();
}

if (config.kind === "pdf") {
  showPdf().catch(() => tell({ type: "failed" }));
} else {
  if (config.kind === "picture") showPicture();
  else showMedia();
  tell({ type: "ready" });
}
