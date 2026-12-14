/**
 * Intent: INF-11399's approved plan part "note-place-words". A note the
 * captain points at on a card reaches its reader with its place in words: the
 * label or line holding the picked words, the question or heading above them,
 * and on a run card the row's task and card, read from the body the captain
 * answered, or a plain "place not found" when that body no longer holds it.
 * The run card case is the Dec 9 one: one word, "plan", picked in the third
 * "Start a plan now" of a row whose whole text says "plan" many times.
 */

import { cardBodyHtml, cardBodyMarkup } from "@shared/cardBodyMarkup";
import { type CardNote, pointedAtLines } from "@shared/cardNotes";
import { withNoteWhere } from "@shared/cardNoteWhere";
import { cardNavigationParts } from "@shared/cardParts";
import type { Card } from "@shared/cards";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { wordSaidBody } from "@shared/i18n/said";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";
import { runbookConsentBody } from "../plugins/consentWords";
import type { TaskRecord } from "../storage/taskRecordTypes";
import { type RunRow, runCard } from "./runCards";

/** The intake picks card's shape: one question per issue, each offering to start its plan. */
const ISSUES = [385, 399, 406];
const PICKS_BODY = [
  "<p>Three outside issues are ready for a plan. Pick what happens with each.</p>",
  ...ISSUES.map(
    (issue) =>
      `<fieldset><legend>What happens with #${issue}?</legend>` +
      `<label><input type="radio" name="i${issue}" value="plan"> Start a plan now</label>` +
      `<label><input type="radio" name="i${issue}" value="later"> Plan it later</label>` +
      `<label><input type="radio" name="i${issue}" value="close"> Close it with a reply</label>` +
      "</fieldset>",
  ),
].join("");

const PICKS_CARD = {
  id: "card-7c713e93-intake-round-picks",
  taskId: "7c713e93",
  author: "crewmate",
  priority: 30,
  title: "Plans for this round's intake issues",
  body: PICKS_BODY,
  actions: [
    { id: "send", label: "Send my picks", default: true },
    { id: "later", label: "Not now" },
  ],
  status: "ready",
  createdAt: 1,
} as Card;

const ROW: RunRow = {
  card: PICKS_CARD,
  task: { id: "7c713e93", key: "INF-11340" } as TaskRecord,
  run: { kind: "automation", ruleId: "r-intake", name: "Outside intake", run: 41 },
  at: 1,
};

function runCardBody(): Card {
  const made = runCard("r-intake", [ROW], []);
  if (!made) throw new Error("the run card did not fit");
  return made.card;
}

/**
 * A note as the frame makes it on the nth match of `words` in the part's drawn text: the part by
 * its `data-inf-target`, the characters counted over the drawn markup's text as a Range counts them.
 */
function noteOn(card: Card, partIndex: number, words: string, nth: number): CardNote {
  const part = cardNavigationParts(card.body)[partIndex];
  if (!part) throw new Error("no such part");
  const drawn = parseDocument(cardBodyMarkup(card.body).html);
  const find = (nodes: ReturnType<typeof parseDocument>["children"]): unknown => {
    for (const node of nodes) {
      if ("attribs" in node && node.attribs["data-inf-target"] === String(part.start)) return node;
      if ("children" in node) {
        const found = find(node.children);
        if (found) return found;
      }
    }
    return undefined;
  };
  const text = DomUtils.textContent(
    find(drawn.children) as Parameters<typeof DomUtils.textContent>[0],
  );
  let start = -1;
  for (let i = 0; i < nth; i++) start = text.indexOf(words, start + 1);
  if (start < 0) throw new Error("words not in the part");
  return {
    start: part.start,
    key: part.key,
    kind: "text",
    excerpt: words,
    span: { start, end: start + words.length },
    comment: "i think this should be mostly repo rules",
    line: card.body.slice(0, part.start).split("\n").length,
  };
}

describe("a note names its place in words (INF-11399 part note-place-words)", () => {
  it("names the label, the question and the run card row of one word picked in a row", () => {
    const card = runCardBody();
    const rowPart = cardNavigationParts(card.body).findIndex((part) =>
      part.key.includes("data-inf-run-row"),
    );
    // "plan" in #406's "Start a plan now": the row's text names "plan" earlier in its lead and in
    // each question, so the third "Start a plan now" is found by those words, then "plan" inside them.
    const third = noteOn(card, rowPart, "Start a plan now", 3);
    const picked: CardNote = {
      ...third,
      excerpt: "plan",
      span: {
        start: (third.span?.start ?? 0) + "Start a ".length,
        end: (third.span?.start ?? 0) + "Start a plan".length,
      },
    };
    const [placed] = withNoteWhere(card, [picked]);
    expect(placed?.where).toEqual({
      found: true,
      line: "Start a plan now",
      question: "What happens with #406?",
      row: {
        task: "INF-11340",
        title: "Plans for this round's intake issues",
        card: "card-7c713e93-intake-round-picks",
      },
    });
    const [, line] = pointedAtLines(placed ? [placed] : []);
    expect(line).toContain(
      `body line 1, in "Start a plan now", under question "What happens with #406?", in the row for INF-11340 "Plans for this round's intake issues" (card card-7c713e93-intake-round-picks), the captain wrote: "i think this should be mostly repo rules"`,
    );
    expect(line).toMatch(/\(characters \d+–\d+\)/);
  });

  it("names a whole question's legend, and the heading above a paragraph", () => {
    const card = {
      ...PICKS_CARD,
      body: `<h3>Issues ready for a plan</h3>${PICKS_BODY}`,
    } as Card;
    const parts = cardNavigationParts(card.body);
    const whole = (index: number): CardNote => {
      const part = parts[index];
      if (!part) throw new Error("no such part");
      const drawn = noteOn(card, index, "", 1);
      return { ...drawn, kind: "question", excerpt: "", span: undefined, start: part.start };
    };
    const question = whole(3);
    const fieldset = parseDocument(card.body);
    const words = DomUtils.textContent(
      fieldset.children[3] as Parameters<typeof DomUtils.textContent>[0],
    );
    const [placedQuestion] = withNoteWhere(card, [{ ...question, excerpt: words }]);
    expect(placedQuestion?.where).toEqual({ found: true, question: "What happens with #399?" });
    const paragraph = noteOn(card, 1, "ready for a plan", 1);
    const [placedParagraph] = withNoteWhere(card, [paragraph]);
    expect(placedParagraph?.where).toEqual({
      found: true,
      line: "Three outside issues are ready for a plan. Pick what happens with each.",
      heading: "Issues ready for a plan",
    });
  });

  it("finds a whole table row by its cells' words apart, or run together as an older view sends them", () => {
    // The row is written over lines, with a cell's words spaced twice and one cell empty.
    const card = {
      ...PICKS_CARD,
      body:
        "<h3>Last run</h3><table><tbody><tr><td>Unit tests</td><td>Passed</td></tr>" +
        "<tr>\n<td>Browser  tests</td>\n<td></td><td>Failed</td></tr></tbody></table>",
    } as Card;
    const index = cardNavigationParts(card.body).findIndex((part) => part.key.includes("Browser"));
    const row = (excerpt: string): CardNote => ({
      ...noteOn(card, index, "", 1),
      kind: "table row",
      excerpt,
      span: undefined,
    });
    const [apart] = withNoteWhere(card, [row("Browser tests · Failed")]);
    expect(apart?.where).toEqual({ found: true, heading: "Last run" });
    expect(pointedAtLines(apart ? [apart] : [])[1]).toContain(
      `- table row "Browser tests · Failed", body line 1, under heading "Last run"`,
    );
    const [together] = withNoteWhere(card, [row("\nBrowser  tests\nFailed")]);
    expect(together?.where).toEqual({ found: true, heading: "Last run" });
    const [other] = withNoteWhere(card, [row("Browser tests · Linux · Failed")]);
    expect(other?.where).toEqual({ found: false, why: "moved" });
  });

  it("says the place was not found when the part is gone or its characters moved", () => {
    const card = { ...PICKS_CARD } as Card;
    const note = noteOn(card, 3, "Start a plan now", 1);
    const gone = {
      ...card,
      body: PICKS_BODY.replace(/<fieldset><legend>What happens with #406\?.*$/, ""),
    };
    const moved = {
      ...card,
      body: PICKS_BODY.replace(
        "<legend>What happens with #406?</legend>",
        "<legend>What should happen with #406 now?</legend>",
      ),
    };
    const [wasGone] = withNoteWhere(gone, [note]);
    expect(wasGone?.where).toEqual({ found: false, why: "gone" });
    expect(pointedAtLines(wasGone ? [wasGone] : [])[1]).toContain(
      "place not found: its part is not in the card as the captain answered it",
    );
    // Same part start, so the note still names it, but the legend grew: the characters now hold other words.
    const [wasMoved] = withNoteWhere(moved, [
      { ...note, key: cardNavigationParts(moved.body)[3]?.key ?? "" },
    ]);
    expect(wasMoved?.where).toEqual({ found: false, why: "moved" });
    expect(pointedAtLines(wasMoved ? [wasMoved] : [])[1]).not.toContain("under question");
  });

  it("cuts a long line around the picked words and keeps each phrase within its bound", () => {
    const long = `${"Earlier words that only lead in. ".repeat(6)}The picked words sit here, ${"and more words follow them. ".repeat(6)}`;
    const card = { ...PICKS_CARD, body: `<p>${long}</p>` } as Card;
    const [placed] = withNoteWhere(card, [noteOn(card, 0, "picked words", 1)]);
    const line = placed?.where?.found ? placed.where.line : undefined;
    expect(line?.length).toBeLessThanOrEqual(120);
    expect(line).toContain("The picked words sit here");
    expect(line?.startsWith("…")).toBe(true);
    expect(line?.endsWith("…")).toBe(true);
  });

  it("reads words picked from an option's first letter in that option, not the one before it", () => {
    // The pick starts where the option before it ends, so its offset is also that option's end.
    const card = {
      ...PICKS_CARD,
      body: "<fieldset><legend>Which reply?</legend><label>Alpha</label><label>Beta</label></fieldset>",
    } as Card;
    const [placed] = withNoteWhere(card, [noteOn(card, 0, "Bet", 1)]);
    expect(placed?.where).toEqual({ found: true, line: "Beta", question: "Which reply?" });
  });

  it("replaces a place a view sent with the one the host reads", () => {
    const card = { ...PICKS_CARD } as Card;
    const note = noteOn(card, 1, "Start a plan now", 1);
    const [placed] = withNoteWhere(card, [
      { ...note, where: { found: true, question: "What happens with #999?" } },
    ]);
    expect(placed?.where).toEqual({
      found: true,
      question: "What happens with #385?",
    });
  });
  it("reads a plain-text body as the window draws it, in paragraphs", () => {
    // A legacy plain-text body: the window keys notes and draws parts over `cardBodyHtml`.
    const body = "Three outside issues are ready for a plan.\n\nPick what happens with each.";
    const card = { ...PICKS_CARD, body } as Card;
    const drawn = { ...card, body: cardBodyHtml(body) };
    const note = noteOn(drawn, 1, "happens", 1);
    const [placed] = withNoteWhere(card, [note]);
    expect(placed?.where).toEqual({ found: true, line: "Pick what happens with each." });
  });

  it("reads the app's own words as the window words them in the app's language", () => {
    // A runbook's add card: its closing line is the app's own words, drawn in the window's language.
    const body = runbookConsentBody({
      description: "Reviews open pull requests each Monday.",
      source: { author: "Ada", spec: "github:ada/weekly-review", folder: false },
      projects: false,
      panels: [],
    });
    const card = { ...PICKS_CARD, body } as Card;
    inLanguage("de", () => {
      const sentence = m.cardConsentGuidanceOnly();
      expect(sentence).not.toBe(inLanguage("en", () => m.cardConsentGuidanceOnly()));
      const shown = { ...card, body: wordSaidBody(body).body };
      const index = cardNavigationParts(shown.body).findIndex((part) =>
        part.key.includes("inf-grants-note"),
      );
      const word = sentence.split(" ").find((piece) => piece.length > 4) ?? sentence;
      // The window keeps the note's start in the saved body's places.
      const note = {
        ...noteOn(shown, index, word, 1),
        start: cardNavigationParts(body)[index]?.start ?? -1,
      };
      const [placed] = withNoteWhere(card, [note]);
      expect(placed?.where).toEqual({ found: true, line: sentence });
    });
  });

  it("drops a place a view sent when the host reads none", () => {
    const card = { ...PICKS_CARD } as Card;
    const note = noteOn(card, 0, "ready for a plan", 1);
    const whole = {
      ...note,
      excerpt: "Three outside issues are ready for a plan. Pick what happens with each.",
      span: undefined,
    };
    const [placed] = withNoteWhere(card, [
      { ...whole, where: { found: true, question: "What happens with #999?" } },
    ]);
    expect(placed?.where).toBeUndefined();
  });
});
