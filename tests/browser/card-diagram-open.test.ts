import { DRAWING_SOURCE_PREFIX, FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { DIAGRAM_WORDS_WAIT_MS } from "@shared/plugins/framePictureScript";
import { WEBKIT_HIGHLIGHT_DELAY_MS } from "@shared/plugins/framePressScript";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cardBodyMarkup, cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";

/**
 * INF-3107 (the captain's Approve and build: "tapped diagrams now open the
 * viewer"): which drawings in a card body open the picture viewer, through
 * the real bridge script, the real card stylesheet and a sandboxed frame as
 * the window draws it. The test plays the host the way FrameController
 * does: it answers `ready`, asks for pictures with the `keys` message, and
 * records every `image` message the frame posts.
 *
 * A diagram is the outermost drawing in a figure, or one drawn the width of
 * what holds it; a small mark beside words, a drawing inside a control or a
 * caption, and a press the figure's own script took open nothing. What
 * travels is the drawing as it stands, in the card's look, with no script
 * or handler.
 */

const FIGURE_CAPTION = "Three pieces in merge order";
const WIDE_LABEL = "The phone and the Mac read one viewer";

const BODY = `
  <p id="lead">The plan has three pieces. <svg id="mark" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="var(--ok)"/></svg> Ready.</p>
  <figure id="figure">
    <svg id="diagram" viewBox="0 0 750 120" width="100%" role="img" aria-label="Pieces" onclick="window.clicked = true">
      <script>window.ranInViewer = true;</script>
      <rect id="piece" x="25" y="30" width="200" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>
      <text id="label" x="125" y="66" text-anchor="middle" fill="var(--fg-1)" font-size="14">Frame</text>
      <rect x="390" y="30" width="220" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>
      <text id="command" x="400" y="66" fill="var(--fg-1)" font-size="14">git pull --ff-only</text>
      <svg id="inner" x="300" y="30" width="60" height="60" viewBox="0 0 60 60"><circle cx="30" cy="30" r="20" fill="var(--accent)"/></svg>
    </svg>
    <figcaption>${FIGURE_CAPTION} <svg id="caption-mark" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10"/></svg></figcaption>
  </figure>
  <svg id="wide" viewBox="0 0 750 90" width="100%" role="img" aria-label="${WIDE_LABEL}"><rect x="0" y="0" width="750" height="90" fill="var(--bg-2)"/></svg>
  <button type="button" id="control"><svg id="control-mark" viewBox="0 0 750 90" width="100%"><rect width="750" height="90"/></svg>Open</button>
  <figure id="moving"><svg id="kept" viewBox="0 0 750 90" width="100%"><rect width="750" height="90"/></svg></figure>`;

/** The figure that moves with its own script takes its own presses. */
const KEEPS_ITS_PRESS =
  "document.getElementById('kept').addEventListener('click', function (event) { event.preventDefault(); });";

type Card = { html: string; script?: string };
const DIAGRAMS: Card = { html: BODY, script: KEEPS_ITS_PRESS };

const REVIEW = "Review the login timeout fix";
const APPROVE = "Approve the release notes";
const SPLIT = "Split the settings panel";
const DOCS = "Docs updated in place";

/**
 * A list grouped by state and drawn as a card's diagram, as outside issue
 * #466's card drew one: each box holds a heading over its items, in SVG text
 * and, in the last box, as an HTML list in a text box.
 */
const GROUPED_LIST: Card = {
  html: `
  <figure>
    <svg id="list" viewBox="0 0 750 280" width="100%" role="img" aria-label="Tasks by state">
      <rect id="waiting-box" x="0" y="0" width="360" height="150" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>
      <text x="16" y="30" fill="var(--fg-3)" font-size="12">Waiting on you</text>
      <text id="review" x="16" y="68" fill="var(--fg-1)" font-size="14">${REVIEW}</text>
      <text id="approve" x="16" y="104" fill="var(--fg-1)" font-size="14">${APPROVE}</text>
      <rect x="390" y="0" width="360" height="150" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>
      <text x="406" y="30" fill="var(--fg-3)" font-size="12">Working</text>
      <text id="split" x="406" y="68" fill="var(--fg-1)" font-size="14">${SPLIT}</text>
      <text x="406" y="104" fill="var(--fg-1)" font-size="14">Repair the held batch</text>
      <rect x="0" y="170" width="750" height="110" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/>
      <foreignObject x="16" y="178" width="718" height="94">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-size:14px">
          <div>Done this week</div>
          <ul><li id="docs">${DOCS}</li><li>Release note added</li></ul>
        </div>
      </foreignObject>
    </svg>
    <figcaption>Tasks grouped by state</figcaption>
  </figure>`,
};

const FRAME = "diagram-card";

type Picture = { src: string; alt: string; width: number; height: number };
/** A message the frame posted, and when the page heard it (`Date.now()`). */
type Heard = { type: string; index?: number; pictures?: Picture[]; at: number };

/** The content policy's hash of an inline script, as the host allows a card's own script. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

function inFrame<T, A>(read: (argument: A) => T, argument: A): Promise<Awaited<T>> {
  return commands.evaluateInFrame(FRAME, read.toString(), argument) as Promise<Awaited<T>>;
}

const press = (id: string) =>
  inFrame((target: string) => {
    document
      .getElementById(target)
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return new Promise((done) => requestAnimationFrame(done));
  }, id);

async function mounted(annotations = false, card = DIAGRAMS): Promise<Heard[]> {
  const heard: Heard[] = [];
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.title = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:800px;height:700px;border:0";
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = { ...event.data, at: Date.now() } as Heard & { document?: unknown };
    heard.push(data);
    if (data.type === "ready") {
      const post = (message: object) =>
        frame.contentWindow?.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");
      post({ type: "keys", pictures: true, escape: false });
      post({ type: "initialize", document: data.document });
      if (annotations)
        post({ type: "annotation", document: data.document, mode: false, queued: [] });
    }
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp(card.script ? [await scriptHash(card.script)] : []),
    theme: "dark",
    style: cardStylesheet(),
    html: annotations ? cardBodyMarkup(card.html).html : card.html,
    ...(card.script ? { script: card.script } : {}),
  });
  document.body.replaceChildren(frame);
  await expect
    .poll(() =>
      inFrame(() => document.querySelector("figure > svg")?.hasAttribute("tabindex"), null),
    )
    .toBe(true);
  return heard;
}

const opened = (heard: Heard[]) => heard.filter((message) => message.type === "image");

function drawn(picture: Picture): Document {
  expect(picture.src.startsWith(DRAWING_SOURCE_PREFIX)).toBe(true);
  const markup = decodeURIComponent(picture.src.slice(DRAWING_SOURCE_PREFIX.length));
  return new DOMParser().parseFromString(markup, "image/svg+xml");
}

test("a press on a figure's diagram, or on one drawn full width, opens it as it stands", async () => {
  const heard = await mounted();

  // A press anywhere on the figure's drawing, an inner drawing included, opens the whole of it.
  await press("label");
  await press("inner");
  const [figure, inner] = opened(heard);
  expect(figure?.index).toBe(0);
  const diagram = figure?.pictures?.[0] as Picture;
  expect(inner?.pictures?.[0]?.src).toBe(diagram.src);
  expect(diagram.alt).toBe(FIGURE_CAPTION);
  // Its own size, one unit to a pixel.
  expect([diagram.width, diagram.height]).toEqual([750, 120]);
  const picture = drawn(diagram);
  const root = picture.documentElement;
  expect([root.getAttribute("width"), root.getAttribute("height")]).toEqual(["750", "120"]);
  expect(picture.querySelector("script")).toBeNull();
  expect(root.hasAttribute("onclick")).toBe(false);
  expect(root.hasAttribute("tabindex")).toBe(false);
  // The card's look goes on each element, its tokens resolved to the colors the card drew.
  const look = await inFrame(
    () => ({
      fill: getComputedStyle(document.getElementById("piece") as Element).fill,
      label: getComputedStyle(document.getElementById("label") as Element).fill,
    }),
    null,
  );
  expect(picture.getElementById("piece")?.getAttribute("style")).toContain(`fill:${look.fill};`);
  expect(picture.getElementById("label")?.getAttribute("style")).toContain(`fill:${look.label};`);
  expect(picture.getElementById("label")?.getAttribute("style")).toContain("font-family:");
  // The card's own typefaces for the families it uses, at the card's own address.
  expect(picture.querySelector("style")?.textContent).toMatch(
    /@font-face[^}]*app-frame:\/\/fonts\/[a-z0-9-]+\.woff2/,
  );

  await press("wide");
  const wide = opened(heard)[2]?.pictures?.[0];
  expect(wide?.alt).toBe(WIDE_LABEL);
  expect([wide?.width, wide?.height]).toEqual([750, 90]);
});

test("a mark beside words, a control's drawing, a caption's drawing and a press its script took open nothing", async () => {
  const heard = await mounted();
  for (const id of ["mark", "control-mark", "caption-mark", "kept"]) await press(id);
  expect(opened(heard)).toEqual([]);
  // Only diagrams take a keyboard stop of their own.
  const stops = await inFrame(
    () => [...document.querySelectorAll("svg[tabindex]")].map((drawing) => drawing.id),
    null,
  );
  expect(stops).toEqual(["diagram", "wide", "kept"]);
});

test("Enter on a diagram the keyboard reached opens it", async () => {
  const heard = await mounted();
  await inFrame(() => {
    const diagram = document.getElementById("wide") as HTMLElement & SVGElement;
    diagram.focus();
    diagram.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    return new Promise((done) => requestAnimationFrame(done));
  }, null);
  expect(opened(heard)[0]?.pictures?.[0]?.alt).toBe(WIDE_LABEL);
});

/** Intent: the explicit review repair keeps a focused picture's Enter after a text annotation. */
test("Enter on a focused drawing opens it after the text selection is gone", async () => {
  const heard = await mounted(true);
  await inFrame(() => {
    const paragraph = document.querySelector("p");
    const node = paragraph?.firstChild;
    if (!node) throw new Error("missing actual plan paragraph");
    const words = "three pieces",
      start = (node.textContent ?? "").indexOf(words);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + words.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    paragraph?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  }, null);
  await expect.poll(() => heard.filter((message) => message.type === "annotate").length).toBe(1);
  await inFrame(() => {
    window.getSelection()?.removeAllRanges();
    const diagram = document.getElementById("wide") as HTMLElement & SVGElement;
    diagram.focus();
    diagram.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    return new Promise((done) => requestAnimationFrame(done));
  }, null);
  expect(opened(heard)[0]?.pictures?.[0]?.alt).toBe(WIDE_LABEL);
  expect(heard.filter((message) => message.type === "annotate")).toHaveLength(1);
});

/**
 * Intent: INF-5609's welcome keeps its first mate when its picture opens. The
 * app's stage part hides the still and draws the live first mate beside the
 * drawing, which does not travel, so the picture shows the still instead.
 */
test("a still the stage drew over shows in the opened picture", async () => {
  const heard = await mounted();
  await inFrame(() => {
    const diagram = document.getElementById("diagram");
    const still = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const attributes: [string, string][] = [
      ["id", "still"],
      ["data-inf-stage-still", ""],
      ["cx", "500"],
      ["cy", "60"],
      ["r", "30"],
    ];
    for (const [name, value] of attributes) still.setAttribute(name, value);
    // As the stage part hides it once its live drawing is up.
    still.style.display = "none";
    diagram?.append(still);
    return true;
  }, null);
  await press("label");
  const picture = drawn(opened(heard)[0]?.pictures?.[0] as Picture);
  expect(picture.getElementById("still")?.getAttribute("style")).not.toContain("display:none");
});

/**
 * The frame's messages reach the page in the order it posts them, so one
 * posted after a gesture is heard only once every message that gesture made
 * has been.
 */
async function settled(heard: Heard[]): Promise<void> {
  const before = heard.filter((message) => message.type === "settled").length;
  await inFrame(() => {
    parent.postMessage({ type: "settled" }, "*");
  }, null);
  await expect
    .poll(() => heard.filter((message) => message.type === "settled").length)
    .toBe(before + 1);
}

/**
 * Waits in the frame as long as a click on a diagram's words waits for a
 * second click, then until every message the frame posted by then is heard: a
 * timer set later with the same wait runs after the bridge's own.
 */
async function pastTheWait(heard: Heard[]): Promise<void> {
  await inFrame(
    (wait: number) => new Promise((done) => setTimeout(done, wait)),
    DIAGRAM_WORDS_WAIT_MS,
  );
  await settled(heard);
}

/** The words selected in the frame, each run of white space read as one space. */
const selected = () => inFrame(() => String(getSelection()).replace(/\s+/g, " ").trim(), null);

const unselect = () => inFrame(() => getSelection()?.removeAllRanges(), null);

/** Selects words in the paragraph as a drag across them leaves them. */
const selectParagraphWords = (words: string) =>
  inFrame((words: string) => {
    const node = document.getElementById("lead")?.firstChild;
    if (!node) throw new Error("missing paragraph");
    const start = (node.textContent ?? "").indexOf(words);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + words.length);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    return String(getSelection());
  }, words);

/**
 * Intent: the captain's report that dragging to select words in a drawing
 * opened the larger view, and the approved answer that one click opens it,
 * which on its words waits for the double-click time (the captain's "Wait on
 * words" for outside issue #466). The browser's own mouse drags, because a
 * script's synthetic click never meets the release that ends a selection.
 */
test("a drag that selects words in a diagram keeps them and opens nothing; a click opens it", async () => {
  const COMMAND = "git pull --ff-only";
  const WORDS = "three pieces";
  for (const annotations of [false, true]) {
    const heard = await mounted(annotations);
    await commands.dragAcrossWordsInFrame(FRAME, "#command", COMMAND);
    await settled(heard);
    expect(await inFrame(() => String(getSelection()), null)).toBe(COMMAND);
    expect(opened(heard)).toEqual([]);

    // The next click's press clears the words, and with no second click it opens the diagram.
    await commands.clickWordsInFrame(FRAME, "#label", "Frame");
    await pastTheWait(heard);
    expect(opened(heard)).toHaveLength(1);

    // The browser queues its selection notice apart from the gesture: here the notice of words selected before the press reaches the document between its press and its click, and must not count as the press's own.
    await selectParagraphWords(WORDS);
    await inFrame(async () => {
      const label = document.getElementById("label");
      const delivered = new Promise((done) =>
        document.addEventListener("selectionchange", done, { once: true }),
      );
      const range = document.createRange();
      range.selectNodeContents(document.getElementById("lead") as Element);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      label?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      await delivered;
      label?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }, null);
    await settled(heard);
    expect(opened(heard)).toHaveLength(2);
    await inFrame(() => {
      const label = document.getElementById("label");
      label?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      const range = document.createRange();
      range.selectNodeContents(document.getElementById("command") as Element);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      label?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }, null);
    await settled(heard);
    expect(opened(heard)).toHaveLength(2);

    // The mouse's travel is the fallback for a drag that leaves the selection's ends as they were: words selected in the diagram, a press and a release 120 px apart.
    // A real press inside selected words starts a text drag-and-drop in Chromium, so a reselecting drag cannot be made with the mouse here.
    await inFrame(() => {
      const label = document.getElementById("label");
      const range = document.createRange();
      range.selectNodeContents(document.getElementById("command") as Element);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      label?.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerType: "mouse",
          clientX: 100,
          clientY: 60,
        }),
      );
      label?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 220, clientY: 60 }),
      );
    }, null);
    await settled(heard);
    expect(opened(heard)).toHaveLength(2);

    // A held touch may move within its press and its click is sent at the release, with earlier words still selected.
    await selectParagraphWords(WORDS);
    await inFrame(() => {
      const label = document.getElementById("label");
      label?.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerType: "touch",
          clientX: 100,
          clientY: 60,
        }),
      );
      label?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 112, clientY: 60 }),
      );
    }, null);
    await settled(heard);
    expect(opened(heard)).toHaveLength(3);

    // A held touch's release makes the bridge send its click before the browser clears words selected elsewhere.
    await inFrame(() => {
      const seen: { trusted: boolean; words: string }[] = [];
      const win = window as unknown as { clicks: typeof seen; ups: number };
      win.clicks = seen;
      win.ups = 0;
      addEventListener(
        "click",
        (event) => seen.push({ trusted: event.isTrusted, words: String(getSelection()) }),
        true,
      );
      addEventListener(
        "mouseup",
        (event) => {
          if (event.isTrusted) win.ups += 1;
        },
        true,
      );
    }, null);
    expect(await selectParagraphWords(WORDS)).toBe(WORDS);
    await commands.holdTouchInFrame(FRAME, "#label", WEBKIT_HIGHLIGHT_DELAY_MS + 180);
    // The browser's own mouseup follows the touch's end, with its click in the same turn.
    await expect
      .poll(() => inFrame(() => (window as unknown as { ups: number }).ups, null))
      .toBeGreaterThan(0);
    await settled(heard);
    expect(opened(heard)).toHaveLength(4);
    const clicks = await inFrame(() => (window as unknown as { clicks: unknown[] }).clicks, null);
    expect(clicks[0]).toEqual({ trusted: false, words: WORDS });
  }
});

/** Intent: the captain’s choice to repair a text drag that ends on the box past the last letter. */
test("a mouse drag ending on the box past the label keeps its words and leaves the viewer shut", async () => {
  const command = "git pull --ff-only";
  const heard = await mounted(true);
  await commands.dragAcrossWordsInFrame(FRAME, "#command", command, 12);
  await settled(heard);
  expect({
    words: await inFrame(() => String(getSelection()), null),
    opens: opened(heard).length,
  }).toEqual({ words: command, opens: 0 });
});

/**
 * Intent: the spec's "keeps them selected and opens nothing, even when it ends
 * on the box past the last letter" (PictureViewer.prompt.md) for a label under
 * a heading in its box, where outside issue #466's reproduction found the
 * heading selected instead.
 */
test("a drag released on the box past a label under a heading keeps exactly the label's words", async () => {
  for (const annotations of [false, true]) {
    const heard = await mounted(annotations, GROUPED_LIST);
    for (const [label, words] of [
      ["#review", REVIEW],
      ["#approve", APPROVE],
      ["#split", SPLIT],
    ] as const) {
      await unselect();
      await commands.dragAcrossWordsInFrame(FRAME, label, words, 12);
      await pastTheWait(heard);
      expect({ annotations, words: await selected(), opens: opened(heard).length }).toEqual({
        annotations,
        words,
        opens: 0,
      });
    }
  }
});

/**
 * Intent: the captain's choice "Wait on words" for outside issue #466: a
 * double- or triple-click on a diagram's words selects them and leaves the
 * viewer shut, in SVG text and in a text box's list.
 */
test("a double- or triple-click on a diagram's words selects them and leaves the viewer shut", async () => {
  for (const annotations of [false, true]) {
    const heard = await mounted(annotations, GROUPED_LIST);
    for (const [selector, word, clicks, words] of [
      ["#review", "Review", 2, "Review"],
      ["#review", "Review", 3, REVIEW],
      ["#docs", "Docs", 2, "Docs"],
      ["#docs", "Docs", 3, DOCS],
    ] as const) {
      await unselect();
      await commands.wordGesturesInFrame(FRAME, [{ selector, words: word, clicks }]);
      await pastTheWait(heard);
      expect({ annotations, clicks, words: await selected(), opens: opened(heard).length }).toEqual(
        { annotations, clicks, words, opens: 0 },
      );
    }
  }
});

/** Intent: the same choice: a drag that selects words just after a click on words is no click to open. */
test("a drag just after a click on a diagram's words keeps the drag's words and opens nothing", async () => {
  const heard = await mounted(false, GROUPED_LIST);
  await commands.wordGesturesInFrame(FRAME, [
    { selector: "#review", words: "Review", clicks: 1 },
    { selector: "#approve", words: APPROVE, drag: true },
  ]);
  await pastTheWait(heard);
  expect({ words: await selected(), opens: opened(heard).length }).toEqual({
    words: APPROVE,
    opens: 0,
  });
});

/**
 * Intent: the same choice: a click on a diagram's words opens it once the
 * double-click time has passed with no second click, and a click on one of its
 * shapes opens it at once.
 */
test("a click on a diagram's words opens it after the double-click time, and one on a shape at once", async () => {
  const heard = await mounted(false, GROUPED_LIST);
  await inFrame(() => {
    addEventListener(
      "click",
      (event) => {
        if (event.isTrusted) (window as unknown as { clickedAt: number }).clickedAt = Date.now();
      },
      true,
    );
  }, null);
  for (const [selector, word] of [
    ["#review", "Review"],
    ["#docs", "Docs"],
  ] as const) {
    const before = opened(heard).length;
    await commands.clickWordsInFrame(FRAME, selector, word);
    await pastTheWait(heard);
    const clickedAt = await inFrame(
      () => (window as unknown as { clickedAt: number }).clickedAt,
      null,
    );
    expect(opened(heard)).toHaveLength(before + 1);
    expect((opened(heard)[before]?.at ?? 0) - clickedAt).toBeGreaterThanOrEqual(
      DIAGRAM_WORDS_WAIT_MS,
    );
  }

  await commands.clickInFrame(FRAME, "#waiting-box", { x: 0.9, y: 0.9 });
  await settled(heard);
  expect(opened(heard)).toHaveLength(3);
});
