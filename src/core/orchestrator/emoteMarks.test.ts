import { EMOTE_WORDS_MAX, emoteWords, FIRSTMATE_EMOTES } from "@shared/emotes";
import { fmEventSchema } from "@shared/events";
import { describe, expect, it } from "vitest";
import {
  EmoteMarkReader,
  emoteMark,
  emoteMarks,
  withoutEmoteMarks,
  wordsSoFar,
} from "./emoteMarks";

describe("emote marks", () => {
  it("offers every reply emote the captain shipped, and each one crosses to the renderer", () => {
    // Captain's board verdict (2026-09-22): the host fires nod, tuck and tick
    // itself, and all five stay the Firstmate's to use.
    expect(FIRSTMATE_EMOTES).toEqual(
      expect.arrayContaining(["nod", "salute", "tick", "tuck", "aww"]),
    );
    expect(FIRSTMATE_EMOTES).not.toContain("shake");
    for (const emote of FIRSTMATE_EMOTES) {
      expect(emoteMarks(`Done. ${emoteMark(emote)}`)).toEqual([emote]);
      expect(fmEventSchema.safeParse({ type: "firstmate_emote", emote }).success, emote).toBe(true);
    }
    expect(emoteMarks("<emote>shake</emote>")).toEqual([]);
    expect(fmEventSchema.safeParse({ type: "firstmate_emote", emote: "shake" }).success).toBe(
      false,
    );
  });

  it("takes no words: the mark is motion only and the captain never reads it", () => {
    // INF-772's plan, the captain's "drop them": what happened is the
    // turn's closing sentence, never an emote's words. INF-10096: the mark
    // rides that sentence's answer, and the host strips it.
    expect(withoutEmoteMarks("Hello, captain. What shall we work on?\n<emote>greet</emote>")).toBe(
      "Hello, captain. What shall we work on?",
    );
    expect(withoutEmoteMarks("On it <emote>salute</emote> - sent to a crewmate.")).toBe(
      "On it - sent to a crewmate.",
    );
    expect(withoutEmoteMarks("First.\n\n<emote>nod</emote>\n\nSecond.")).toBe("First.\n\nSecond.");
    // An unknown name plays nothing and still never reaches the captain.
    expect(withoutEmoteMarks("Done.<emote>shake</emote>")).toBe("Done.");
    expect(withoutEmoteMarks("<emote>greet</emote>")).toBe("");
    // Words with no mark pass through as written, spacing included.
    expect(withoutEmoteMarks("a  b\n\n\nc ")).toBe("a  b\n\n\nc ");
  });

  it("plays each mark of a request once: as it completes in the stream, or at the close", () => {
    const reader = new EmoteMarkReader();
    expect(reader.streamed("Hello, captain. <emo")).toEqual([]);
    expect(reader.streamed("te>gre")).toEqual([]);
    expect(reader.streamed("et</emote> And")).toEqual(["greet"]);
    expect(reader.closed("Hello, captain. <emote>greet</emote> And")).toEqual([]);
    // A backend that sends its words only at the close plays them there.
    reader.restart();
    expect(reader.closed("Sent. <emote>salute</emote>")).toEqual(["salute"]);
    // The next request starts over and plays its own marks.
    reader.restart();
    expect(reader.streamed("<emote>salute</emote>")).toEqual(["salute"]);
  });

  // The task's ask: the reply line shows the words as they arrive, and a
  // person never reads a mark, whole or half-written.
  it("shows words still arriving without a mark, holding back one still being written", () => {
    expect(wordsSoFar("Hello, captain. <emo")).toBe("Hello, captain.");
    expect(wordsSoFar("Hello, captain. <emote>gre")).toBe("Hello, captain.");
    expect(wordsSoFar("Hello, captain. <emote>greet</emote> And")).toBe("Hello, captain. And");
    expect(wordsSoFar("<emote>salute</emote>")).toBe("");
    // A `<` that cannot open a mark is the model's own words.
    expect(wordsSoFar("Use a <b> tag")).toBe("Use a <b> tag");
    // Stopped inside the closing tag, the mark is still half-written (INF-10620's review).
    expect(wordsSoFar("Hello <emote>greet</")).toBe("Hello");
    expect(wordsSoFar("<emote>salute</emo")).toBe("");
  });

  // The rule this change's words promise: no half-written mark is ever shown.
  // Bounded check: every prefix of each reply shape below, with every emote
  // the first mate may write, alone, leading, inside, trailing and twice.
  it("shows no part of a mark at any point a reply may stop while streaming", () => {
    const shapes = (mark: string, other: string) => [
      mark,
      `${mark} On it.`,
      `Looking now. ${mark} It is green.`,
      `Done.\n${mark}`,
      `${mark} Two checks passed. ${other}`,
    ];
    let prefixes = 0;
    for (const emote of FIRSTMATE_EMOTES) {
      const other = emoteMark(FIRSTMATE_EMOTES.find((name) => name !== emote) ?? emote);
      for (const reply of shapes(emoteMark(emote), other)) {
        for (let end = 0; end <= reply.length; end++) {
          const shown = wordsSoFar(reply.slice(0, end));
          expect(shown, JSON.stringify(reply.slice(0, end))).not.toContain("<");
          expect(shown, JSON.stringify(reply.slice(0, end))).not.toContain(">");
          prefixes++;
        }
      }
    }
    expect(prefixes).toBeGreaterThan(1000);
  });

  it("holds the host's own emote words to the shared rule: clean within the limit, or none", () => {
    const parses = (text: string) =>
      fmEventSchema.safeParse({ type: "firstmate_emote", emote: "salute", text }).success;
    expect(parses("On it")).toBe(true);
    expect(parses("x".repeat(EMOTE_WORDS_MAX))).toBe(true);
    expect(parses("x".repeat(EMOTE_WORDS_MAX + 1))).toBe(false);
    // Words the host would have cleaned never cross as they are.
    for (const raw of ["", " On it", "On\nit", "On  it", "On\u0000it"]) {
      expect(parses(raw), JSON.stringify(raw)).toBe(false);
      const words = emoteWords(raw);
      if (words.kind === "words") expect(parses(words.text)).toBe(true);
    }
  });
});
