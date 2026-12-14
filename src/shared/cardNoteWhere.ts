import { ElementType, parseDocument } from "htmlparser2";
import { cardBodyHtml, cardBodyMarkup } from "./cardBodyMarkup";
import { ELEMENT_TYPES, HEADING_TAGS } from "./cardHeadings";
import type { CardNote, NoteWhere } from "./cardNotes";
import { notePartIn } from "./cardNoteTargets";
import { cardNavigationParts } from "./cardParts";
import { wordSaidBody } from "./i18n/said";

/** The most characters one phrase of a note's place carries (docs/card-threads.md). */
export const NOTE_WHERE_PHRASE_MAX = 120;

/** The excerpt the frame keeps of a pick (`frameAnnotationScript.ts`, `excerpt: text.slice(0,240)`). */
const EXCERPT_MAX = 240;

/** The elements a person reads as one line or label around picked words. */
const LINE_TAGS = new Set([
  "label",
  "legend",
  "summary",
  "li",
  "dt",
  "dd",
  "td",
  "th",
  "p",
  "caption",
  "figcaption",
  "button",
  "option",
  "pre",
  "blockquote",
  ...HEADING_TAGS,
]);

const QUESTION_ROLES = new Set(["group", "radiogroup"]);

type Node = {
  type: string;
  data?: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  parent?: Node | null;
};

/** The card a note was made on: its saved body, and who wrote it (only the host draws run rows). */
export type NoteWhereBody = { body: string; author?: string };

/**
 * Where a card note sits, in words, read from the body the captain answered as the card's frame
 * draws it: `cardBodyMarkup` over `cardBodyHtml`, its app runs worded in English or in the app's
 * language, whose part text the frame counts a note's characters in, text node by text node in
 * document order. Undefined for a page note, which names its own place,
 * and for a note whose part names nothing beyond its own words.
 */
export function noteWhere(card: NoteWhereBody, note: CardNote): NoteWhere | undefined {
  if (note.page) return undefined;
  // The window draws a plain-text body as paragraphs and words the app's own runs in its language;
  // a view that words nothing draws them in English, so either reading may hold the excerpt.
  const shown = cardBodyHtml(card.body);
  const worded = wordSaidBody(shown);
  const readings = [{ body: shown, at: (offset: number) => offset }];
  if (worded.body !== shown) readings.push(worded);
  let reading: { body: string; start: number; part: Node; texts: Node[] } | undefined;
  let gone = true;
  for (const { body, at } of readings) {
    const start = notePartIn(cardNavigationParts(body), note, at);
    if (start === undefined) continue;
    const document = parseDocument(cardBodyMarkup(body).html, { decodeEntities: true });
    const part = findTarget(document.children as Node[], String(start));
    if (!part) continue;
    gone = false;
    const texts = textNodes(part);
    if (!landsOnExcerpt(texts.map((node) => node.data ?? "").join(""), part, note)) continue;
    reading = { body, start, part, texts };
    break;
  }
  if (!reading) return { found: false, why: gone ? "gone" : "moved" };
  const { body, start, part, texts } = reading;
  // The text node the picked words start in. A start at a node's very end opens the next node's
  // words, so the place is read there, though the frame's own boundary rule paints from the end.
  let at: { node: Node; offset: number } | undefined;
  if (note.span) {
    let remaining = note.span.start;
    for (const node of texts) {
      const length = (node.data ?? "").length;
      if (remaining < length || (remaining === length && node === texts.at(-1))) {
        at = { node, offset: remaining };
        break;
      }
      remaining -= length;
    }
    if (!at) return { found: false, why: "moved" };
  }
  const holder = at ? nearestLine(at.node, part) : undefined;
  const line = holder ? lineWords(holder, at as { node: Node; offset: number }) : undefined;
  const from = at?.node ?? part;
  const question = questionAbove(from, part);
  const heading = question ? undefined : headingAbove(from, part, body, start);
  const row = card.author === "host" ? runRow(from) : undefined;
  const words = {
    ...(line && line !== collapse(note.excerpt) ? { line } : {}),
    ...(question ? { question } : {}),
    ...(heading ? { heading } : {}),
    ...(row ? { row } : {}),
  };
  // A place with nothing to name beyond the part's own words adds nothing to the line.
  return Object.keys(words).length ? { found: true, ...words } : undefined;
}

/** Each note with its place stamped from the body shown, a stamp it arrived with replaced. */
export function withNoteWhere(card: NoteWhereBody, notes: readonly CardNote[]): CardNote[] {
  return notes.map(({ where: _sent, ...note }) => {
    const where = noteWhere(card, note);
    return where ? { ...note, where } : note;
  });
}

function findTarget(nodes: readonly Node[], start: string): Node | undefined {
  for (const node of nodes) {
    if (!ELEMENT_TYPES.has(node.type)) continue;
    if (node.attribs?.["data-inf-target"] === start) return node;
    const found = findTarget(node.children ?? [], start);
    if (found) return found;
  }
  return undefined;
}

/** The text nodes a Range counts, in document order; a template's content is no part of its element's tree. */
function textNodes(node: Node): Node[] {
  if (node.type === ElementType.Text) return [node];
  if (!ELEMENT_TYPES.has(node.type) || node.name?.toLowerCase() === "template") return [];
  return (node.children ?? []).flatMap(textNodes);
}

/**
 * A whole table row's words as the frame reads them (`annotationWords`, `frameAnnotationScript.ts`):
 * each cell's words apart, its spaces collapsed, joined by a middle dot.
 */
function rowWords(row: Node): string {
  return (row.children ?? [])
    .filter((cell) => tag(cell) === "td" || tag(cell) === "th")
    .map((cell) =>
      collapse(
        textNodes(cell)
          .map((node) => node.data ?? "")
          .join(""),
      ),
    )
    .filter(Boolean)
    .join(" · ");
}

function landsOnExcerpt(drawn: string, part: Node, note: CardNote): boolean {
  // A view a version behind sends a whole row's words run together, so either reading names the row.
  if (!note.span)
    return (
      !drawn ||
      drawn.slice(0, EXCERPT_MAX) === note.excerpt ||
      (tag(part) === "tr" && rowWords(part).slice(0, EXCERPT_MAX) === note.excerpt)
    );
  const { start, end, endPart } = note.span;
  if (start > drawn.length) return false;
  // A range ending in a later part reads on past this one, so this part's tail opens the excerpt.
  if (endPart !== undefined)
    return note.excerpt.startsWith(drawn.slice(start).slice(0, EXCERPT_MAX));
  return end <= drawn.length && drawn.slice(start, end).slice(0, EXCERPT_MAX) === note.excerpt;
}

function tag(node: Node | null | undefined): string {
  return node && ELEMENT_TYPES.has(node.type) ? (node.name?.toLowerCase() ?? "") : "";
}

function nearestLine(node: Node, part: Node): Node | undefined {
  for (let el = node.parent; el; el = el.parent) {
    if (LINE_TAGS.has(tag(el))) return el;
    if (el === part) return undefined;
  }
  return undefined;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function bounded(text: string): string | undefined {
  const words = collapse(text);
  if (!words) return undefined;
  return words.length <= NOTE_WHERE_PHRASE_MAX
    ? words
    : `${words.slice(0, NOTE_WHERE_PHRASE_MAX - 1).trimEnd()}…`;
}

/** The line's words, cut around the picked words when the line is longer than a phrase. */
function lineWords(line: Node, at: { node: Node; offset: number }): string | undefined {
  let before = "";
  let after = "";
  let past = false;
  for (const node of textNodes(line)) {
    const text = node.data ?? "";
    if (node === at.node) {
      before += text.slice(0, at.offset);
      after += text.slice(at.offset);
      past = true;
    } else if (past) after += text;
    else before += text;
  }
  const head = before.replace(/\s+/g, " ").trimStart();
  const words = `${head}${after.replace(/\s+/g, " ")}`.trimEnd();
  if (!words) return undefined;
  const max = NOTE_WHERE_PHRASE_MAX;
  if (words.length <= max) return words;
  // Some words before the pick, so the reader sees what leads into it; the rest after.
  const from = Math.max(0, Math.min(head.length - 40, words.length - (max - 2)));
  const cut = words.slice(from, from + max - 2).trim();
  return `${from > 0 ? "…" : ""}${cut}${from + max - 2 < words.length ? "…" : ""}`;
}

function isQuestion(el: Node): boolean {
  const name = tag(el);
  if (name === "fieldset") return true;
  const role = el.attribs?.role?.trim().toLowerCase();
  return role !== undefined && QUESTION_ROLES.has(role);
}

/** The question the words sit in: its legend, or the name its group carries. */
function questionAbove(node: Node, part: Node): string | undefined {
  for (let el: Node | null | undefined = node === part ? part : node.parent; el; el = el.parent) {
    if (ELEMENT_TYPES.has(el.type) && isQuestion(el)) {
      const legend = (el.children ?? []).find((child) => tag(child) === "legend");
      const named = legend
        ? textNodes(legend)
            .map((text) => text.data ?? "")
            .join("")
        : (el.attribs?.["aria-label"] ?? "");
      const words = bounded(named);
      if (words) return words;
    }
    if (el === part) break;
  }
  return undefined;
}

/**
 * The heading over the words: the last one before them inside their part, else the heading the
 * part sits under in the body (`NavigationPart.area`).
 */
function headingAbove(node: Node, part: Node, body: string, start: number): string | undefined {
  let last: Node | undefined;
  const walk = (el: Node): boolean => {
    if (el === node) return true;
    if (HEADING_TAGS.has(tag(el))) last = el;
    if (!ELEMENT_TYPES.has(el.type) || tag(el) === "template") return false;
    return (el.children ?? []).some(walk);
  };
  if (node !== part) walk(part);
  if (last)
    return bounded(
      textNodes(last)
        .map((text) => text.data ?? "")
        .join(""),
    );
  const area = cardNavigationParts(body).find((candidate) => candidate.start === start)?.area;
  return area && area.start !== start ? bounded(area.label) : undefined;
}

/** On the app's run card, the row the words sit in: the task and card its head names. */
function runRow(node: Node): NonNullable<Extract<NoteWhere, { found: true }>["row"]> | undefined {
  for (let el: Node | null | undefined = node; el; el = el.parent) {
    const card = el.attribs?.["data-inf-run-row"];
    if (card === undefined) continue;
    const head = (el.children ?? []).find((child) => classes(child).has("inf-ask-head"));
    const text = (name: string) => {
      const span = (head?.children ?? []).find((child) => classes(child).has(name));
      return span
        ? bounded(
            textNodes(span)
              .map((t) => t.data ?? "")
              .join(""),
          )
        : undefined;
    };
    const title = text("inf-ask-name");
    const task = text("inf-mono");
    if (!card || !title || !task) return undefined;
    return { card: card.slice(0, NOTE_WHERE_PHRASE_MAX), task, title };
  }
  return undefined;
}

function classes(node: Node): Set<string> {
  return new Set((node.attribs?.class ?? "").split(/\s+/).filter(Boolean));
}
