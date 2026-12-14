import { currentDirection, setCurrentLanguage } from "@shared/i18n/current";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { CardSound } from "../../src/renderer/src/cards/CardSound";
import { FileViewer } from "../../src/renderer/src/cards/FileViewer";
import { PictureViewer } from "../../src/renderer/src/design/cards/PictureViewer";
import { pictureHint } from "../../src/renderer/src/design/cards/pictureViewerWords";
import { ComposerCount } from "../../src/renderer/src/design/core/ComposerField";

/**
 * The window's own counts read first number, then total, from left to right
 * in every language, as the welcome card's step count does (docs/i18n.md,
 * "Right to left"). A right-to-left line lays the two numbers and the slash
 * of "2 / 6" out right to left unless the count is isolated, so an Arabic
 * reader saw "6 / 2"; a picture's size, width then height, read "30 × 40" the
 * same way. Each counter's real component draws here in Arabic, right to
 * left, and in English, and the test reads where each character of its count
 * is drawn.
 */

const LANGUAGES = ["ar", "en"] as const;

/** Silence as a WAV: a sound and a recording the test page plays with no codec of its own. */
function silence(seconds: number): string {
  const rate = 8000;
  const samples = rate * seconds;
  const bytes = new Uint8Array(44 + samples).fill(128);
  const view = new DataView(bytes.buffer);
  const text = (at: number, word: string) => {
    for (let i = 0; i < word.length; i++) view.setUint8(at + i, word.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

function picture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 30;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#4a7";
    context.fillRect(0, 0, 40, 30);
  }
  return canvas.toDataURL("image/png");
}

/** A viewer frame that says what the file viewer's own frame says once it has drawn the file. */
function frameSaying(message: object): string {
  // It says it again until the viewer, which listens once its view is open, has heard it.
  const script = `setInterval(() => parent.postMessage(${JSON.stringify(message)}, "*"), 50);`;
  return `data:text/html,${encodeURIComponent(`<script>${script}</script>`)}`;
}

let mounted: { root: Root; holder: HTMLElement } | undefined;

// The file viewer closes its view through the window's bridge when it goes,
// which is after each test's own end.
beforeAll(() => {
  Object.defineProperty(window, "infinitary", {
    configurable: true,
    value: { cards: { closeView: async () => ({ ok: true }) } },
  });
});
afterAll(() => {
  delete (window as { infinitary?: unknown }).infinitary;
});

afterEach(async () => {
  if (mounted) {
    const { root, holder } = mounted;
    await act(async () => root.unmount());
    holder.remove();
    mounted = undefined;
  }
  setCurrentLanguage("en");
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

async function draw(language: string, element: ReactNode): Promise<void> {
  setCurrentLanguage(language);
  document.documentElement.lang = language;
  document.documentElement.dir = currentDirection();
  const holder = document.createElement("div");
  document.body.append(holder);
  const root = createRoot(holder);
  mounted = { root, holder };
  await act(async () => root.render(element));
}

/**
 * A count as a reader sees it: its text, and its characters in the order
 * they are drawn from left to right.
 */
function read(selector: string): { text: string; seen: string } | null {
  const element = document.querySelector(selector);
  if (!element) return null;
  const drawn: { character: string; x: number }[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data;
    for (let at = 0; at < data.length; at++) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = range.getBoundingClientRect();
      drawn.push({ character: data[at] ?? "", x: box.left + box.width / 2 });
    }
  }
  return {
    text: element.textContent ?? "",
    seen: drawn
      .sort((a, b) => a.x - b.x)
      .map((each) => each.character)
      .join(""),
  };
}

/** The count a reader sees, once the element shows `text`: the count's characters drawn in order. */
async function seenIn(selector: string, text: string): Promise<string> {
  await expect.poll(() => read(selector)?.text, { timeout: 10_000 }).toBe(text);
  return read(selector)?.seen ?? "";
}

test.each(LANGUAGES)("in %s the message box's length count reads in order", async (language) => {
  await draw(language, <ComposerCount length={16_241} max={20_000} />);
  expect(await seenIn("[data-composer-count]", "16,241 / 20,000")).toBe("16,241 / 20,000");
});

test.each(LANGUAGES)("in %s a card sound's clock reads time, then length", async (language) => {
  await draw(
    language,
    <CardSound
      sound={{ src: silence(3), caption: "Narration", durationMs: 3000, cardId: "c", press: 1 }}
    />,
  );
  // The strip plays on the press that drew it; pausing holds its clock still.
  const audio = document.querySelector<HTMLAudioElement>("audio[data-card-sound-audio]");
  await expect.poll(() => (audio?.readyState ?? 0) >= HTMLMediaElement.HAVE_METADATA).toBe(true);
  audio?.pause();
  if (audio) audio.currentTime = 1;
  expect(await seenIn("[data-sound-time]", "0:01 / 0:03")).toBe("0:01 / 0:03");
});

test.each(LANGUAGES)(
  "in %s the picture viewer's count reads the picture, then how many, before the column it is in",
  async (language) => {
    const src = picture();
    await draw(
      language,
      <PictureViewer
        title="The meter row, before and after"
        pictures={[
          { src, alt: "The meter row before", width: 40, height: 30, where: "Before" },
          { src, alt: "The meter row after", width: 40, height: 30, where: "After" },
          { src, alt: "The history list", width: 40, height: 30, where: "New" },
        ]}
        index={1}
        onClose={() => {}}
      />,
    );
    const seen = await seenIn("[data-picture-count]", "2 / 3 · After");
    expect(seen).toContain("2 / 3");
    // The column's name stays on the line's own reading side of the count.
    expect(seen.indexOf("After") < seen.indexOf("2 / 3")).toBe(language === "ar");
  },
);

test.each(LANGUAGES)(
  "in %s a lone picture's size reads width, then height, in the header and the hint",
  async (language) => {
    await draw(
      language,
      <PictureViewer
        title="The meter row"
        pictures={[{ src: picture(), alt: "The meter row", width: 40, height: 30 }]}
        index={0}
        onClose={() => {}}
      />,
    );
    expect(await seenIn("[data-picture-count]", "40 × 30")).toBe("40 × 30");
    // The picture fits the viewer at its own size, so the hint says so.
    const hint = await seenIn("[data-picture-hint]", pictureHint({ width: 40, height: 30 }, "own"));
    expect(hint).toContain("40 × 30");
    // The size starts the sentence, which starts on the line's own reading side.
    expect(hint.endsWith("40 × 30")).toBe(language === "ar");
    expect(hint.startsWith("40 × 30")).toBe(language === "en");
  },
);

test.each(LANGUAGES)("in %s a demo's clock reads time, then length", async (language) => {
  const src = picture();
  await draw(
    language,
    <PictureViewer
      title="Dragging the box moves it"
      pictures={[{ src, alt: "The box at its start", width: 40, height: 30 }]}
      index={0}
      demo={{ src: silence(3), kind: "mp4", caption: "", durationMs: 3000, play: false }}
      onClose={() => {}}
    />,
  );
  const video = document.querySelector<HTMLVideoElement>("video[data-demo-video]");
  await expect.poll(() => (video?.readyState ?? 0) >= HTMLMediaElement.HAVE_METADATA).toBe(true);
  if (video) video.currentTime = 1;
  expect(await seenIn("[data-demo-time]", "0:01 / 0:03")).toBe("0:01 / 0:03");
});

test.each(LANGUAGES)(
  "in %s the file viewer's page count and media clock read in order",
  async (language) => {
    const view = (kind: "pdf" | "video", message: object) => async () => ({
      id: "0".repeat(32),
      url: frameSaying(message),
      kind,
      type: kind === "pdf" ? "application/pdf" : "video/mp4",
      name: kind === "pdf" ? "boiler-service-report.pdf" : "boiler-walkthrough.mp4",
      bytes: 1000,
    });
    const viewer = (kind: "pdf" | "video", message: object) => (
      <FileViewer
        key={kind}
        name={kind === "pdf" ? "boiler-service-report.pdf" : "boiler-walkthrough.mp4"}
        open={view(kind, message)}
        onSave={() => {}}
        saving={false}
        onClose={() => {}}
      />
    );
    await draw(
      language,
      viewer("pdf", { type: "pages", page: 1, pages: 3, zoom: 0.75, fitted: true }),
    );
    const pages = await seenIn("[data-file-viewer-meta]", "1 / 3 · 75%");
    expect(pages).toContain("1 / 3");
    expect(pages.indexOf("75%") < pages.indexOf("1 / 3")).toBe(language === "ar");
    const { root } = mounted ?? {};
    await act(async () =>
      root?.render(
        viewer("video", {
          type: "media",
          time: 1,
          duration: 3,
          paused: true,
          ended: false,
          sound: false,
        }),
      ),
    );
    expect(await seenIn("[data-file-viewer-time]", "0:01 / 0:03")).toBe("0:01 / 0:03");
  },
);

test.each(LANGUAGES)(
  "in %s the file viewer's picture size reads width, then height",
  async (language) => {
    await draw(
      language,
      <FileViewer
        name="walkthrough-start.png"
        open={async () => ({
          id: "0".repeat(32),
          url: frameSaying({ type: "picture", width: 1920, height: 1080 }),
          kind: "picture",
          type: "image/png",
          name: "walkthrough-start.png",
          bytes: 1000,
        })}
        onSave={() => {}}
        saving={false}
        onClose={() => {}}
      />,
    );
    expect(await seenIn("[data-file-viewer-meta]", "1,920 × 1,080")).toBe("1,920 × 1,080");
  },
);
