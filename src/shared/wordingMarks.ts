import { ElementType, parseDocument } from "htmlparser2";
import { escapeHtml } from "./cardBodyMarkup";
import { ELEMENT_TYPES } from "./cardHeadings";
import { hasHook } from "./codeNames";
import * as m from "./i18n/messages.generated.ts";

/**
 * Two wordings of one passage, marked word by word: what the newer wording
 * removes from the older one and what it adds. Every reader draws them in
 * the old and new wording figure any card may carry, the Keep card's
 * included (docs/card-authoring.md, "Old and new wording").
 */

/** One run of a side's wording; `changed` is a removal on the older side and an addition on the newer. */
export type WordingPart = { text: string; changed: boolean };

export type MarkedWordings = {
  /** False when the wordings are shown as they are: too long to compare, or sharing almost nothing. */
  marked: boolean;
  before: WordingPart[];
  after: WordingPart[];
};

/**
 * Past this many pieces on either side the comparison is not drawn: the
 * table it builds grows with the product of both sides, and a passage this
 * long reads better whole.
 */
export const WORDING_MARKS_MAX_PIECES = 600;

/**
 * Below this share of the longer side's words in common, two wordings are a
 * new passage rather than an edit, and marks would strike nearly everything.
 */
export const WORDING_MARKS_MIN_SHARED = 0.25;

type Piece = { text: string; word: boolean };

// The locale only names the word rules; Intl's word breaks are the same for every
// Latin-script language and use the dictionary for Chinese, Japanese and Thai.
const SEGMENTER = new Intl.Segmenter("en", { granularity: "word" });
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Words, single punctuation marks and runs of space, which together spell the text exactly. */
function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  for (const segment of SEGMENTER.segment(text)) {
    if (segment.isWordLike || /^\s+$/u.test(segment.segment)) {
      out.push({ text: segment.segment, word: Boolean(segment.isWordLike) });
      continue;
    }
    // Intl may keep a run such as "--" or "?!" as one segment: each mark stands on its own.
    // A mark is a grapheme, never a code point, so a skin tone or a flag's second letter
    // is never marked apart from the emoji it belongs to.
    for (const { segment: mark } of GRAPHEMES.segment(segment.segment))
      out.push({ text: mark, word: false });
  }
  return out;
}

/** `both` is a run of space that only separates changes: marked on both sides. */
type Op = { kind: "same" | "removed" | "added" | "both"; text: string };

/** The longest common run of pieces, as one walk through both sides. */
function compare(a: Piece[], b: Piece[]): Op[] {
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i * width + j] =
        a[i]?.text === b[j]?.text
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left && right && left.text === right.text) {
      ops.push({ kind: "same", text: left.text });
      i += 1;
      j += 1;
    } else if (
      left &&
      (!right || (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0))
    ) {
      ops.push({ kind: "removed", text: left.text });
      i += 1;
    } else if (right) {
      ops.push({ kind: "added", text: right.text });
      j += 1;
    }
  }
  return ops;
}

/**
 * A space that only separates two changes joins them, on both sides, so a
 * reworded phrase reads as one struck run and one added run rather than
 * word, space, word. Doing it on both sides keeps the unmarked words equal.
 */
function joinSpaces(ops: Op[]): Op[] {
  return ops.map((op, index): Op => {
    if (op.kind !== "same" || op.text.trim() !== "") return op;
    const prev = ops[index - 1];
    const next = ops[index + 1];
    if (!prev || !next || prev.kind === "same" || next.kind === "same") return op;
    return { kind: "both", text: op.text };
  });
}

function sides(ops: Op[]): { before: WordingPart[]; after: WordingPart[] } {
  const before: WordingPart[] = [];
  const after: WordingPart[] = [];
  const push = (parts: WordingPart[], text: string, changed: boolean) => {
    const last = parts.at(-1);
    if (last && last.changed === changed) last.text += text;
    else parts.push({ text, changed });
  };
  for (const op of ops) {
    if (op.kind === "same") {
      push(before, op.text, false);
      push(after, op.text, false);
    } else {
      if (op.kind !== "added") push(before, op.text, true);
      if (op.kind !== "removed") push(after, op.text, true);
    }
  }
  return { before, after };
}

const unmarked = (before: string, after: string): MarkedWordings => ({
  marked: false,
  before: before ? [{ text: before, changed: false }] : [],
  after: after ? [{ text: after, changed: false }] : [],
});

/**
 * Mark what `after` removes from `before` and what it adds. Removing the marks
 * from each side gives back that side's exact wording, and the unmarked runs
 * read the same, in order, on both sides (tested in wordingMarks.test.ts).
 */
export function markWordings(before: string, after: string): MarkedWordings {
  const a = pieces(before);
  const b = pieces(after);
  if (a.length > WORDING_MARKS_MAX_PIECES || b.length > WORDING_MARKS_MAX_PIECES)
    return unmarked(before, after);
  const ops = compare(a, b);
  const words = Math.max(a.filter((p) => p.word).length, b.filter((p) => p.word).length);
  const sharedWords = ops.filter(
    (op) => op.kind === "same" && /[\p{L}\p{N}]/u.test(op.text),
  ).length;
  if (words === 0 || sharedWords < words * WORDING_MARKS_MIN_SHARED) return unmarked(before, after);
  return { marked: true, ...sides(joinSpaces(ops)) };
}

/**
 * A mark starts and ends on a word or a mark of punctuation: the spaces at a
 * changed run's edges are drawn outside it, so a tint never trails off the
 * end of a line. The parts themselves keep those spaces as changed.
 */
function sideHtml(parts: WordingPart[], tag: "del" | "ins"): string {
  return parts
    .map((part) => {
      if (!part.changed) return escapeHtml(part.text);
      const [, lead = "", core = "", tail = ""] = /^(\s*)([\s\S]*?)(\s*)$/u.exec(part.text) ?? [];
      return core
        ? `${escapeHtml(lead)}<${tag}>${escapeHtml(core)}</${tag}>${escapeHtml(tail)}`
        : escapeHtml(part.text);
    })
    .join("");
}

type Node = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  startIndex?: number | null;
  endIndex?: number | null;
};

const tagOf = (node: Node) => node.name?.toLowerCase() ?? "";

function figuresIn(node: Node, into: Node[] = []): Node[] {
  for (const child of node.children ?? []) {
    if (!ELEMENT_TYPES.has(child.type)) continue;
    if (tagOf(child) === "figure" && hasHook(child.attribs, "wording")) into.push(child);
    else figuresIn(child, into);
  }
  return into;
}

/** A quote of plain text: its words as written, or undefined when it holds markup. */
function plainWords(quote: Node): string | undefined {
  const children = quote.children ?? [];
  if (children.some((child) => child.type !== ElementType.Text)) return undefined;
  return children.map((child) => child.data ?? "").join("");
}

type Side = { quote: Node; words: string };

/**
 * Whether the element ends in its own close tag. htmlparser2 ends an
 * unclosed element at its parent's close tag, so an unclosed quote's span
 * would swallow the figure's `</figure>` and a splice over it would drop it.
 */
function closedAsWritten(html: string, node: Node): boolean {
  const end = (node.endIndex ?? -1) + 1;
  const tail = html.slice(Math.max(node.startIndex ?? 0, end - 64), end);
  return new RegExp(`</${tagOf(node)}\\s*>$`, "i").test(tail);
}

/** The figure's two quotes, when it is one the app can draw. */
function sidesOf(figure: Node): { before: Side; after: Side } | undefined {
  const quotes = (figure.children ?? []).filter((child) => tagOf(child) === "blockquote");
  const one = (key: "before" | "after"): Side | undefined => {
    const found = quotes.filter((quote) => hasHook(quote.attribs, key));
    const quote = found[0];
    if (found.length !== 1 || !quote) return undefined;
    const words = plainWords(quote);
    return words === undefined ? undefined : { quote, words: words.trim() };
  };
  const before = one("before");
  const after = one("after");
  return before && after ? { before, after } : undefined;
}

/**
 * The old and new wording figure drawn (docs/card-authoring.md, "Old and new
 * wording"): the author writes a `figure[data-inf-wording]` holding the
 * wording in force in `blockquote[data-inf-before]` and the proposed wording
 * in `blockquote[data-inf-after]`, plain text, and every reader draws it
 * from `cardBodyMarkup`. Each quote keeps its own opening tag and gains its
 * label and marks inside a side the frame stylesheet sets beside the other.
 * A figure the app cannot draw - a quote missing, doubled, unclosed or
 * holding markup, or the figure itself unclosed - stays as written, its two quotes reading whole; so does a drawn
 * one, whose quotes no longer sit directly in the figure.
 */
export function withWordings(html: string): string {
  if (!html.includes("wording")) return html;
  const root = parseDocument(html, {
    decodeEntities: true,
    withStartIndices: true,
    withEndIndices: true,
  }) as unknown as Node;
  const edits: { at: number; end: number; put: string }[] = [];
  for (const figure of figuresIn(root)) {
    const sides = sidesOf(figure);
    if (!sides) continue;
    if (
      ![figure, sides.before.quote, sides.after.quote].every((node) => closedAsWritten(html, node))
    )
      continue;
    const marks = markWordings(sides.before.words, sides.after.words);
    const drawn = (key: "before" | "after", side: Side, label: string, parts: WordingPart[]) => {
      const start = side.quote.startIndex ?? 0;
      const end = (side.quote.endIndex ?? 0) + 1;
      const first = side.quote.children?.[0]?.startIndex;
      const open = html.slice(start, first ?? html.lastIndexOf("</", end));
      const marked = sideHtml(parts, key === "before" ? "del" : "ins");
      edits.push({
        at: start,
        end,
        put: `<div data-inf-wording-side="${key}"><p class="inf-quote-k">${escapeHtml(label)}</p>${open}${marked}</blockquote></div>`,
      });
    };
    drawn("before", sides.before, m.cardWordingBefore(), marks.before);
    drawn("after", sides.after, m.cardWordingAfter(), marks.after);
  }
  edits.sort((a, b) => b.at - a.at);
  let out = html;
  for (const edit of edits) out = `${out.slice(0, edit.at)}${edit.put}${out.slice(edit.end)}`;
  return out;
}
