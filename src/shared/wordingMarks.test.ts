import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";
import { cardBodyMarkup, escapeHtml } from "./cardBodyMarkup";
import { markWordings, type WordingPart, withWordings } from "./wordingMarks";

// Intent: INF-11387's approved plan, part 2 (outside request #406): the Keep
// card shows the current and proposed wording of a direction with what the
// new wording removes and adds marked word by word, punctuation apart from
// words, and both unmarked when they are too long or share almost nothing.

const text = (parts: WordingPart[]) => parts.map((part) => part.text).join("");
const unchanged = (parts: WordingPart[]) =>
  parts
    .filter((part) => !part.changed)
    .map((part) => part.text)
    .join("");

describe("markWordings", () => {
  it("marks an added clause and leaves the shared words plain", () => {
    expect(
      markWordings(
        "For the next 3 reviews, ask me before adding scope.",
        "For the next 3 reviews, ask me before adding scope, including extra tests.",
      ),
    ).toEqual({
      marked: true,
      before: [{ text: "For the next 3 reviews, ask me before adding scope.", changed: false }],
      after: [
        { text: "For the next 3 reviews, ask me before adding scope", changed: false },
        { text: ", including extra tests", changed: true },
        { text: ".", changed: false },
      ],
    });
  });

  it("marks a replaced word on each side and joins a reworded phrase into one run", () => {
    expect(
      markWordings(
        "Ask me before merging anything in website.",
        "Ask me before merging anything in the docs project.",
      ),
    ).toEqual({
      marked: true,
      before: [
        { text: "Ask me before merging anything in ", changed: false },
        { text: "website", changed: true },
        { text: ".", changed: false },
      ],
      after: [
        { text: "Ask me before merging anything in ", changed: false },
        { text: "the docs project", changed: true },
        { text: ".", changed: false },
      ],
    });
  });

  it("keeps punctuation apart from the word it follows", () => {
    expect(markWordings("Use Claude for every task.", "Use Claude for every task!")).toEqual({
      marked: true,
      before: [
        { text: "Use Claude for every task", changed: false },
        { text: ".", changed: true },
      ],
      after: [
        { text: "Use Claude for every task", changed: false },
        { text: "!", changed: true },
      ],
    });
  });

  // Review of INF-11387's part 2: a changed skin tone or flag marks the whole
  // emoji, never one code point of it.
  it("marks a changed emoji whole", () => {
    expect(markWordings("Ship it 👍🏽 today.", "Ship it 👍🏿 today.")).toEqual({
      marked: true,
      before: [
        { text: "Ship it ", changed: false },
        { text: "👍🏽", changed: true },
        { text: " today.", changed: false },
      ],
      after: [
        { text: "Ship it ", changed: false },
        { text: "👍🏿", changed: true },
        { text: " today.", changed: false },
      ],
    });
    expect(markWordings("Ship from 🇺🇸 first.", "Ship from 🇺🇦 first.").after).toEqual([
      { text: "Ship from ", changed: false },
      { text: "🇺🇦", changed: true },
      { text: " first.", changed: false },
    ]);
  });

  it("shows two wordings that share almost nothing as they are", () => {
    expect(
      markWordings(
        "Ask me before merging anything in website.",
        "Use Claude for every task in the docs project.",
      ),
    ).toEqual({
      marked: false,
      before: [{ text: "Ask me before merging anything in website.", changed: false }],
      after: [{ text: "Use Claude for every task in the docs project.", changed: false }],
    });
  });

  it("shows a wording past the size bound as it is", () => {
    // 301 words and 300 spaces: 601 pieces, one past the bound of 600.
    const long = Array.from({ length: 301 }, (_, i) => `word${i}`).join(" ");
    const result = markWordings(long, `${long} more`);
    expect(result.marked).toBe(false);
    expect(result.after).toEqual([{ text: `${long} more`, changed: false }]);
  });
});

// Intent: INF-11387's approved plan, part any-card-wording (outside request
// #406): any card shows wording already in force beside the proposed wording
// in <figure data-inf-wording>, plain-text quotes the author writes, and every
// reader draws them labelled and marked through cardBodyMarkup.
describe("withWordings", () => {
  it("labels both quotes and marks what changed, keeping each quote's own tag and escaping", () => {
    expect(
      withWordings(
        "<p>Reword it?</p><figure data-inf-wording>" +
          "<blockquote data-inf-before>\n  Merge &lt;only&gt; on green.\n</blockquote>" +
          '<blockquote data-inf-after data-inf-target="40">Merge &lt;only&gt; on green &amp; reviewed.</blockquote>' +
          "</figure>",
      ),
    ).toBe(
      "<p>Reword it?</p><figure data-inf-wording>" +
        '<div data-inf-wording-side="before"><p class="inf-quote-k">Current wording</p>' +
        "<blockquote data-inf-before>Merge &lt;only&gt; on green.</blockquote></div>" +
        '<div data-inf-wording-side="after"><p class="inf-quote-k">Proposed wording</p>' +
        '<blockquote data-inf-after data-inf-target="40">Merge &lt;only&gt; on green <ins>&amp; reviewed</ins>.</blockquote></div>' +
        "</figure>",
    );
  });

  it("leaves a figure it cannot draw as written", () => {
    const written = [
      "<figure data-inf-wording><blockquote data-inf-before>Run the <strong>full</strong> suite.</blockquote><blockquote data-inf-after>Run the reached tests.</blockquote></figure>",
      "<figure data-inf-wording><blockquote data-inf-before>Run the full suite.</blockquote></figure>",
      "<figure data-inf-wording><blockquote data-inf-before>One.</blockquote><blockquote data-inf-before>Two.</blockquote><blockquote data-inf-after>Three.</blockquote></figure>",
      "<figure><blockquote data-inf-before>Run the full suite.</blockquote><blockquote data-inf-after>Run the reached tests.</blockquote></figure>",
      "<figure data-inf-wording><blockquote data-inf-before>Run the full suite.</blockquote><blockquote data-inf-after>Run the reached tests.</figure><p>Keep it?</p>",
      "<figure data-inf-wording><blockquote data-inf-before>Run the full suite.</blockquote><blockquote data-inf-after>Run the reached tests.</blockquote>",
    ];
    for (const body of written) expect(withWordings(body)).toBe(body);
  });

  it("is drawn by cardBodyMarkup, the function every reader builds a body with", () => {
    const { html } = cardBodyMarkup(
      "<p>Reword it?</p><figure data-inf-wording><blockquote data-inf-before>Ask before merging.</blockquote><blockquote data-inf-after>Ask before merging docs.</blockquote></figure>",
    );
    const drawn = parseDocument(html, { decodeEntities: true });
    expect(
      DomUtils.findAll((e) => e.attribs["data-inf-wording-side"] !== undefined, drawn.children).map(
        (side) => DomUtils.textContent(side),
      ),
    ).toEqual(["Current wordingAsk before merging.", "Proposed wordingAsk before merging docs."]);
    expect(
      DomUtils.findAll((e) => e.name === "ins", drawn.children).map((e) => DomUtils.textContent(e)),
    ).toEqual(["docs"]);
  });
});

/** mulberry32, as tests/helpers/seededRandom.ts, which this side's project cannot import. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Directions in the shapes people keep: merges, models, reviews, conditions, other scripts. */
const DIRECTIONS = [
  "In Harbor, for the next 3 reviews, ask me before adding scope.",
  "From now on, ask me before merging anything in website.",
  "Use Claude for every task in the docs project.",
  "A fix for a broken main merges on its own once all checks pass; product changes stay ask-first.",
  "Never push to main -- open a pull request (even for a one-line fix)!",
  "Spend up to 100M input tokens per round on evaluations without asking.",
  "Write release notes in plain words: no jargon, no emoji, no exclamation points.",
  "Review my changes with Opus 5.5, and tell me why when it can't take the review.",
  "在 Harbor 项目中，合并前先问我。",
  "レビューの前に、必ずテストを実行してください。",
  "Pour le projet site, demande-moi avant de fusionner « quoi que ce soit ».",
  "",
] as const;
const WORDS = ["always", "never", "Harbor", "tests", "the", "review", "merge", "3", "5.5", "docs"];
const MARKS = [".", ",", ";", ":", "!", "?", "--", "(", ")", "'", '"', "…", "、", "。"];
const SPACES = [" ", "  ", "\n", "\t"];

/** One rewording: replace, insert or delete a word, a mark or a space, as a correction would. */
function reword(next: () => number, from: string): string {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const tokens = from.split(/(\s+|[.,;:!?()'"…、。-])/u).filter((token) => token !== "");
  const at = Math.floor(next() * (tokens.length + 1));
  const kind = Math.floor(next() * 5);
  const piece = kind < 2 ? pick(WORDS) : kind < 4 ? pick(MARKS) : pick(SPACES);
  if (next() < 0.4 && tokens.length > 0) tokens.splice(Math.min(at, tokens.length - 1), 1);
  else if (next() < 0.5 && tokens.length > 0) tokens[Math.min(at, tokens.length - 1)] = piece;
  else tokens.splice(at, 0, piece, pick(SPACES));
  return tokens.join("");
}

describe("markWordings over generated rewordings", () => {
  // Formal verification, property test: when the card marks two wordings,
  // removing the marks from each side gives back that side's exact wording,
  // and the unmarked words read the same, in order, on both sides; when it
  // shows them unmarked, each side is its exact wording.
  it("gives back each exact wording and the same unmarked words on both sides", () => {
    const next = seededRandom(406);
    let marked = 0;
    for (let run = 0; run < 2_000; run += 1) {
      const current = DIRECTIONS[Math.floor(next() * DIRECTIONS.length)] ?? "";
      let proposed: string = current;
      const edits = 1 + Math.floor(next() * 6);
      for (let edit = 0; edit < edits; edit += 1) proposed = reword(next, proposed);
      const result = markWordings(current, proposed);
      const where = { run, current, proposed };
      expect({ ...where, before: text(result.before) }).toEqual({ ...where, before: current });
      expect({ ...where, after: text(result.after) }).toEqual({ ...where, after: proposed });
      if (!result.marked) {
        expect(result.before.every((part) => !part.changed)).toBe(true);
        expect(result.after.every((part) => !part.changed)).toBe(true);
        continue;
      }
      marked += 1;
      expect({ ...where, same: unchanged(result.after) }).toEqual({
        ...where,
        same: unchanged(result.before),
      });
    }
    // The generator reaches the marked case most of the time, not only the fallback.
    expect(marked).toBeGreaterThan(1_500);
  });
});

/** Card markup around the figures, as authors write it: prose, lists, entities, a question. */
const AROUND = [
  "<p>I propose rewording this direction.</p>",
  "<p>People will notice it &amp; the crew asks first.</p>",
  "<ul><li>Keeps the scope</li><li>Adds tests</li></ul>",
  '<fieldset><legend>Use it?</legend><label><input type="radio" name="use" value="yes"> Yes</label></fieldset>',
  "<details><summary>Why</summary><p>The review asked for it.</p></details>",
  "\n",
] as const;
/** Figures the app leaves as written: markup in a quote, a quote missing, doubled or unclosed. */
const UNDRAWN = [
  "<figure data-inf-wording><blockquote data-inf-before>Run the <strong>full</strong> suite.</blockquote><blockquote data-inf-after>Run the reached tests.</blockquote></figure>",
  "<figure data-inf-wording><blockquote data-inf-after>Only the new wording.</blockquote></figure>",
  "<figure data-inf-wording><blockquote data-inf-before>One.</blockquote><blockquote data-inf-before>Two.</blockquote><blockquote data-inf-after>Three.</blockquote></figure>",
  "<figure data-inf-wording><blockquote data-inf-before>Run the full suite.</blockquote><blockquote data-inf-after>Run the reached tests.</figure>",
] as const;

/** A quote's wording as an author writes it: escaped, sometimes with entities and edge lines. */
function written(next: () => number, words: string): string {
  const escaped = escapeHtml(words).replaceAll("&#39;", next() < 0.5 ? "&#39;" : "'");
  return next() < 0.3 ? `\n  ${escaped}\n` : escaped;
}

describe("withWordings over generated card bodies", () => {
  // Formal verification, property test: drawing a body leaves everything but
  // its drawable wording figures exactly as written, and each drawn quote,
  // read without its label and marks, gives back the author's wording with
  // its edge spaces dropped, under the label of its side.
  it("changes only the figures it draws and gives back each quote's wording", () => {
    const next = seededRandom(11387);
    let drawnFigures = 0;
    for (let run = 0; run < 1_000; run += 1) {
      const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
      const segments: { html: string; wordings?: [string, string] }[] = [];
      const count = 1 + Math.floor(next() * 5);
      for (let at = 0; at < count; at += 1) {
        const kind = next();
        if (kind < 0.45) segments.push({ html: pick(AROUND) });
        else if (kind < 0.6) segments.push({ html: pick(UNDRAWN) });
        else {
          const current = pick(DIRECTIONS);
          let proposed: string = current;
          const edits = Math.floor(next() * 4);
          for (let edit = 0; edit < edits; edit += 1) proposed = reword(next, proposed);
          segments.push({
            html: `<figure data-inf-wording><blockquote data-inf-before>${written(next, current)}</blockquote><blockquote data-inf-after>${written(next, proposed)}</blockquote></figure>`,
            wordings: [current.trim(), proposed.trim()],
          });
        }
      }
      const body = segments.map((segment) => segment.html).join("");
      const drawn = withWordings(body);
      let at = 0;
      for (const segment of segments) {
        const where = { run, body, at };
        if (!segment.wordings) {
          expect({ ...where, read: drawn.slice(at, at + segment.html.length) }).toEqual({
            ...where,
            read: segment.html,
          });
          at += segment.html.length;
          continue;
        }
        const end = drawn.indexOf("</figure>", at) + "</figure>".length;
        const figure = parseDocument(drawn.slice(at, end), { decodeEntities: true });
        const sides = DomUtils.findAll(
          (e) => e.attribs["data-inf-wording-side"] !== undefined,
          figure.children,
        ).map((side) => ({
          key: side.attribs["data-inf-wording-side"],
          label: DomUtils.textContent(DomUtils.findAll((e) => e.name === "p", side.children)),
          words: DomUtils.textContent(
            DomUtils.findAll((e) => e.name === "blockquote", side.children),
          ),
        }));
        expect({ ...where, sides }).toEqual({
          ...where,
          sides: [
            { key: "before", label: "Current wording", words: segment.wordings[0] },
            { key: "after", label: "Proposed wording", words: segment.wordings[1] },
          ],
        });
        drawnFigures += 1;
        at = end;
      }
      expect({ run, rest: drawn.slice(at) }).toEqual({ run, rest: "" });
    }
    // The generator reaches drawn figures often, not only the markup around them.
    expect(drawnFigures).toBeGreaterThan(800);
  });
});
