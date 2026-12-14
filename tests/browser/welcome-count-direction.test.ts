import { inLanguage } from "@shared/i18n/current";
import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { WELCOME_CHAPTERS, welcomeBody } from "@shared/welcome";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";

/**
 * The welcome card's step count reads first step, then total, from left to
 * right in every language (INF-11075). A right-to-left frame lays the two
 * numbers and the slash of "1 / 5" out right to left unless the count is
 * isolated, so an Arabic reader saw "5 / 1". The test draws the welcome body
 * in its own language, with its own script, in a sandboxed frame as the app
 * mounts it, and reads where each character of the count is drawn.
 */

const FRAME = "welcome-count";

/** The content policy's hash of an inline script, as the host allows a card's own script. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

function inFrame<T, A>(read: (argument: A) => T, argument: A): Promise<Awaited<T>> {
  return commands.evaluateInFrame(FRAME, read.toString(), argument) as Promise<Awaited<T>>;
}

async function mounted(language: string): Promise<void> {
  const body = inLanguage(language, welcomeBody);
  const scripts = [...body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(
    (match) => match[1] ?? "",
  );
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.title = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:600px;height:600px;border:0";
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { type: string; document?: unknown };
    if (data.type === "ready")
      frame.contentWindow?.postMessage(
        { fm: FRAME_BRIDGE_VERSION, type: "initialize", document: data.document },
        "*",
      );
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp(await Promise.all(scripts.map(scriptHash))),
    theme: "dark",
    style: cardStylesheet(),
    html: body,
    language,
  });
  document.body.replaceChildren(frame);
  await expect
    .poll(() =>
      inFrame(
        () => document.querySelector("[data-welcome-steps]")?.hasAttribute("hidden") === false,
        null,
      ),
    )
    .toBe(true);
}

type Row = { direction: string; count: string; seen: string; between: boolean };

/**
 * The count as a reader sees it: its characters in the order they are drawn
 * from left to right, and whether it still sits between the dots and the
 * Back and Next buttons in the row's own direction.
 */
const readRow = () =>
  inFrame((): Row => {
    const count = document.querySelector("[data-count]") as HTMLElement;
    const text = count.firstChild as Text;
    const drawn = [...text.data].map((character, at) => {
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const box = range.getBoundingClientRect();
      return { character, x: box.left + box.width / 2 };
    });
    const box = (selector: string) =>
      (document.querySelector(selector) as HTMLElement).getBoundingClientRect();
    const [dots, own, back] = [
      box("[data-dots]"),
      count.getBoundingClientRect(),
      box("[data-step='back']"),
    ];
    const direction = getComputedStyle(
      document.querySelector("[data-welcome-steps]") as HTMLElement,
    ).direction;
    return {
      direction,
      count: text.data,
      seen: drawn
        .sort((a, b) => a.x - b.x)
        .map((each) => each.character)
        .join(""),
      between:
        direction === "rtl"
          ? dots.left >= own.right && own.left >= back.right
          : dots.right <= own.left && own.right <= back.left,
    };
  }, null);

const next = () =>
  inFrame(() => {
    (document.querySelector("[data-step='next']") as HTMLButtonElement).click();
    return document.querySelector("figure")?.getAttribute("data-chapter");
  }, null);

test.each([
  ["ar", "rtl"],
  ["en", "ltr"],
])(
  "in %s the step count reads first step, then total, from left to right",
  async (language, direction) => {
    await mounted(language);
    expect(await readRow()).toEqual({
      direction,
      count: `1 / ${WELCOME_CHAPTERS}`,
      seen: `1 / ${WELCOME_CHAPTERS}`,
      between: true,
    });
    // The script writes each later step's count into the same element.
    expect(await next()).toBe("2");
    expect(await readRow()).toEqual({
      direction,
      count: `2 / ${WELCOME_CHAPTERS}`,
      seen: `2 / ${WELCOME_CHAPTERS}`,
      between: true,
    });
  },
);
