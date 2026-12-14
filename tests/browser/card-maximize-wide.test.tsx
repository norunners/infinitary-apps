import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CARD_SIZES } from "../../src/renderer/src/cards/cardGeometry";
import { MAXIMIZE_LABEL, RESTORE_LABEL } from "../../src/renderer/src/design/cards/cardSizeWords";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, showCard, stageAtRest } from "./stack";
import { openWindow } from "./window";

// INF-10197's approved plan, question 4 (Widen): a maximized card in a wide
// window no longer reads in its top left corner. Prose keeps its 66ch measure
// and a drawing its own width, both centred; tables, code and pictures in the
// reading flow take more room, up to a limit, centred. The captain's answers
// on INF-10399's review: one in a folded section or a panel stays in its box,
// and a preview keeps the Full card's 1,040 px, centred. The captain's rule beside
// it all: nothing scales the card, so type keeps the size the display setting
// and the app's Size give it.

const READING = "Compare the two release plans";
const PREVIEW = "Preview of the release page";
const DRAWING = 750;
const PICTURE = 1_600;
const PICTURE_SRC = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PICTURE}" height="400"><rect width="100%" height="100%" fill="teal"/></svg>`,
)}`;
const TALL_SRC = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PICTURE}" height="${PICTURE}"><rect width="100%" height="100%" fill="olive"/></svg>`,
)}`;
const SMALL_SRC = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="100%" height="100%" fill="navy"/></svg>`,
)}`;
const READING_BODY =
  `<p>I recommend the second plan: it keeps billing and login in one release, so people sign in once and see one set of changes.</p>` +
  `<figure aria-label="Two plans"><svg viewBox="0 0 ${DRAWING} 120" width="100%"><rect x="0" y="20" width="340" height="80"/></svg></figure>` +
  `<table><tr><th>Plan</th><th>Ships</th></tr><tr><td>One</td><td>Tuesday</td></tr></table>` +
  `<pre>pnpm release --plan two</pre>` +
  `<img src="${PICTURE_SRC}" alt="The release calendar" width="${PICTURE}" height="400">` +
  `<div class="inf-row"><img data-in-row src="${PICTURE_SRC}" alt="The calendar beside its note" width="${PICTURE}" height="400"><p>Billing moves to Tuesday.</p></div>` +
  `<table data-fixed style="table-layout:fixed"><thead><tr><th>Before</th><th>After</th></tr></thead><tbody><tr>` +
  `<td><figure style="margin:0"><img data-in-cell src="${TALL_SRC}" alt="The calendar before" width="${PICTURE}" height="${PICTURE}"></figure></td>` +
  `<td><figure style="margin:0"><img src="${SMALL_SRC}" alt="The calendar after" width="800" height="200"></figure></td>` +
  `</tr></tbody></table>` +
  `<details open><summary>Evidence</summary><table data-folded><tr><th>Plan</th><th>Ships</th></tr><tr><td>Two</td><td>Tuesday</td></tr></table></details>` +
  `<div class="inf-panel"><pre data-paneled>${"pnpm release --plan two ".repeat(12)}</pre></div>` +
  `<details open><summary>Earlier plans</summary><section><table data-nested><tr><th>Plan</th><th>Ships</th></tr><tr><td>One</td><td>Monday</td></tr></table></section></details>` +
  `<section class="inf-panel"><pre data-sectioned>${"pnpm release --plan one ".repeat(12)}</pre></section>` +
  `<section><table data-in-section><tr><th>Plan</th><th>Ships</th></tr><tr><td>Three</td><td>Friday</td></tr></table></section>`;
// The first mate's revision after the captain saw the card: a new paragraph and a
// new table, each drawn with a change bar.
const REVISED_BODY = `${READING_BODY}<p data-new>Login ships with billing.</p><table data-new><tr><td>Login</td><td>Tuesday</td></tr></table>`;
const PREVIEW_BODY = `<style>.page { display: grid; grid-template-columns: 200px 1fr; }</style><div class="page"><nav>Releases</nav><p>Release page</p></div>`;

/** An element's box across the frame: its left edge, its width, and how far its centre is from the frame's. */
type Across = { left: number; width: number; offCentre: number };
type Read = {
  boxes: Record<string, Across>;
  marked: string | null;
  /** Each change bar's right edge less its new part's left edge: at most 0 when the bar sits beside it. */
  barOverlap: number[];
  size: string;
  zoom: string;
};

/** Reads the body's document; it runs in the frame from its source, so it calls nothing outside itself. */
function readBody(selectors: string[]): Read {
  const centre = document.documentElement.clientWidth / 2;
  const boxes: Record<string, Across> = {};
  for (const selector of selectors) {
    const at = (document.querySelector(selector) as Element).getBoundingClientRect();
    boxes[selector] = {
      left: at.left,
      width: at.width,
      offCentre: Math.abs(at.left + at.width / 2 - centre),
    };
  }
  return {
    boxes,
    marked: document.documentElement.getAttribute("data-inf-maximized"),
    barOverlap: [...document.querySelectorAll<HTMLElement>("[data-inf-bar]")].map((bar) => {
      const anchor = bar.style.getPropertyValue("position-anchor");
      const part = [...document.querySelectorAll("[data-inf-changed]")].find(
        (changed) => getComputedStyle(changed).getPropertyValue("anchor-name") === anchor,
      ) as Element;
      return bar.getBoundingClientRect().right - part.getBoundingClientRect().left;
    }),
    size: getComputedStyle(document.querySelector("p") as Element).fontSize,
    zoom: getComputedStyle(document.documentElement).zoom,
  };
}

const read = (title: string, ...selectors: string[]) => inCardBody(title, readBody, selectors);
const box = async (title: string, selector: string) =>
  (await read(title, selector)).boxes[selector] as Across;

async function press(label: string): Promise<void> {
  const button = page.getByRole("button", { name: label, exact: true }).query() as HTMLElement;
  button.focus();
  await userEvent.keyboard("{Enter}");
  await stageAtRest();
}

async function maximize(): Promise<void> {
  await press(MAXIMIZE_LABEL);
  await expect
    .poll(() => document.querySelector("[data-card-layer][data-card-maximized]") !== null)
    .toBe(true);
}

async function restore(): Promise<void> {
  await press(RESTORE_LABEL);
  await expect
    .poll(() => document.querySelector("[data-card-layer][data-card-maximized]") === null)
    .toBe(true);
}

test("a maximized card in a wide window centres its text and drawing and widens its table, code and picture", async () => {
  const bridge = fakeBridge(
    await seededHome({
      cards: [
        { title: READING, body: READING_BODY, revised: REVISED_BODY },
        { title: PREVIEW, body: PREVIEW_BODY },
      ],
    }),
  );
  // An ultrawide window at Size 100%.
  await page.viewport(3_440, 1_400);
  await openWindow(bridge);
  await showCard(READING);
  await bodyDrawn(READING);

  const stage = await read(READING, "p", "svg");
  // On the stage the body still starts at its left edge.
  expect(stage.marked).toBe(null);
  expect(stage.barOverlap).toHaveLength(2);
  expect(stage.boxes.svg?.left).toBe(stage.boxes.p?.left);

  await maximize();
  // The change bars' own style block does not make the revised card a preview.
  await expect.poll(async () => (await read(READING)).marked).toBe("reading");
  await expect.poll(async () => (await box(READING, "p")).offCentre).toBeLessThanOrEqual(1);
  const wide = await read(
    READING,
    "p",
    "svg",
    "table",
    "pre",
    "img",
    "[data-in-row]",
    "table[data-fixed]",
    "table[data-fixed] td",
    "table[data-fixed] td + td",
    "details",
    "table[data-folded]",
    "div.inf-panel",
    "pre[data-paneled]",
    "details:has(table[data-nested])",
    "table[data-nested]",
    "section.inf-panel",
    "pre[data-sectioned]",
    "table[data-in-section]",
  );
  const {
    p: text,
    svg: drawing,
    table,
    pre: code,
    img: picture,
  } = wide.boxes as Record<string, Across>;
  expect(text?.width).toBe(stage.boxes.p?.width);
  expect(drawing?.width).toBe(DRAWING);
  expect(drawing?.offCentre).toBeLessThanOrEqual(1);
  expect(table?.width).toBeGreaterThanOrEqual(CARD_SIZES.full);
  expect(table?.offCentre).toBeLessThanOrEqual(1);
  expect(code?.offCentre).toBeLessThanOrEqual(1);
  expect(picture?.width).toBe(PICTURE);
  expect(picture?.offCentre).toBeLessThanOrEqual(1);
  // A picture in a row stays in the row, inside the text's column.
  const inRow = wide.boxes["[data-in-row]"] as Across;
  expect(inRow.left).toBeGreaterThanOrEqual((text?.left ?? 0) - 1);
  expect(inRow.left + inRow.width).toBeLessThanOrEqual((text?.left ?? 0) + (text?.width ?? 0) + 1);
  // A Before and After table keeps its columns even across the whole room, and
  // its pictures stand as tall as a picture on its own.
  const fixed = wide.boxes["table[data-fixed]"] as Across;
  expect(fixed.width).toBeGreaterThan(CARD_SIZES.full);
  expect(fixed.offCentre).toBeLessThanOrEqual(1);
  expect(wide.boxes["table[data-fixed] td"]?.width).toBe(
    wide.boxes["table[data-fixed] td + td"]?.width,
  );
  const inCell = await inCardBody(
    READING,
    () => (document.querySelector("[data-in-cell]") as Element).getBoundingClientRect().height,
    [],
  );
  expect(inCell).toBe(720);
  // A table in a folded section and code in a panel stay inside their box.
  for (const [inner, outer] of [
    ["table[data-folded]", "details"],
    ["pre[data-paneled]", "div.inf-panel"],
    ["table[data-nested]", "details:has(table[data-nested])"],
    ["pre[data-sectioned]", "section.inf-panel"],
  ] as const) {
    const { left, width } = wide.boxes[inner] as Across;
    const box = wide.boxes[outer] as Across;
    expect(left).toBeGreaterThanOrEqual(box.left);
    expect(left + width).toBeLessThanOrEqual(box.left + box.width);
  }
  // A plain section in the body is reading flow: its table breaks out, centred.
  const inSection = wide.boxes["table[data-in-section]"] as Across;
  expect(inSection.width).toBeGreaterThanOrEqual(CARD_SIZES.full);
  expect(inSection.offCentre).toBeLessThanOrEqual(1);
  // Each change bar sits beside its new part, the table that breaks out of the column too.
  expect(wide.barOverlap).toHaveLength(2);
  for (const overlap of wide.barOverlap) expect(overlap).toBeLessThanOrEqual(0);
  expect(wide.size).toBe(stage.size);
  expect(wide.zoom).toBe(stage.zoom);

  await restore();
  await expect.poll(async () => (await read(READING)).marked).toBe(null);
  await expect.poll(async () => (await box(READING, "p")).left).toBe(stage.boxes.p?.left);

  // A preview keeps the layout its author wrote for a Full card, centred.
  await showCard(PREVIEW);
  await bodyDrawn(PREVIEW);
  await maximize();
  await expect.poll(async () => (await read(PREVIEW)).marked).toBe("preview");
  await expect.poll(async () => (await box(PREVIEW, "body")).width).toBe(1_040);
  expect((await box(PREVIEW, "body")).offCentre).toBeLessThanOrEqual(1);
});
