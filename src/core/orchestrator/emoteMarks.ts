import { type AgentEmote, FIRSTMATE_EMOTES } from "@shared/emotes";

/**
 * The first mate's emote as a mark in its own words (`<emote>greet</emote>`),
 * which the host plays and strips, in place of a tool call. A tool call
 * needs its result served back, so an answer that emoted cost the turn a
 * second model request only to read "Emote requested"; a mark rides the
 * answer it is written in, so a hello is one request whatever it says.
 * The mark's name is one of a closed list, so reading it is a typed fact,
 * never a reading of what the model meant.
 */
export const EMOTE_MARK_OPEN = "<emote>";
const EMOTE_MARK_CLOSE = "</emote>";

/** Any mark, a known name or not: an unknown one is stripped and plays nothing. */
const ANY_MARK = /<emote>\s*([A-Za-z_-]*)\s*<\/emote>/g;

const KNOWN: ReadonlySet<string> = new Set(FIRSTMATE_EMOTES);

export function emoteMark(emote: AgentEmote): string {
  return `${EMOTE_MARK_OPEN}${emote}${EMOTE_MARK_CLOSE}`;
}

/** The known emotes the text's marks name, in the order written. */
export function emoteMarks(text: string): AgentEmote[] {
  return [...text.matchAll(ANY_MARK)].flatMap((match) => {
    const name = match[1] ?? "";
    return KNOWN.has(name) ? [name as AgentEmote] : [];
  });
}

/**
 * The words with every mark taken out, and the blank space a mark leaves
 * folded: a mark alone on a line leaves no empty line, and one inside a
 * sentence leaves one space. Words that were only marks come back empty.
 */
export function withoutEmoteMarks(text: string): string {
  if (!text.includes(EMOTE_MARK_OPEN)) return text;
  return text
    .replace(ANY_MARK, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Words still streaming in, as a person may read them so far: every whole
 * mark taken out as `withoutEmoteMarks` does, and a mark still being
 * written at the end held back, so no half-written mark is ever shown. A
 * mark is still being written from its last opening with no closing after
 * it, closing tag half-written included, or from a final `<` that could
 * begin an opening.
 */
export function wordsSoFar(text: string): string {
  const opened = text.lastIndexOf(EMOTE_MARK_OPEN);
  if (opened >= 0 && !text.includes(EMOTE_MARK_CLOSE, opened))
    return withoutEmoteMarks(text.slice(0, opened)).trim();
  const last = text.lastIndexOf("<");
  const cut = last >= 0 && EMOTE_MARK_OPEN.startsWith(text.slice(last)) ? last : text.length;
  return withoutEmoteMarks(text.slice(0, cut)).trim();
}

/**
 * One model request's words as they stream in, and the marks in them
 * already played: each mark plays once, as soon as it is whole, and the
 * request's closing words play any the stream did not carry (a backend
 * that sends its words only at the end).
 */
export class EmoteMarkReader {
  private soFar = "";
  private played = 0;

  /** The request's words so far, marks and all. */
  get words(): string {
    return this.soFar;
  }

  /** A new model request: its words start empty. */
  restart(): void {
    this.soFar = "";
    this.played = 0;
  }

  /** Words streamed in; the emotes whose marks they completed. */
  streamed(delta: string): AgentEmote[] {
    this.soFar += delta;
    return this.unplayed(this.soFar);
  }

  /** The request's whole words; the emotes they name that have not played. */
  closed(text: string): AgentEmote[] {
    return this.unplayed(text);
  }

  private unplayed(text: string): AgentEmote[] {
    const marks = emoteMarks(text);
    const fresh = marks.slice(this.played);
    this.played = Math.max(this.played, marks.length);
    return fresh;
  }
}
