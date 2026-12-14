/**
 * A task's title past its room (the captain's question why a card title
 * read cut off, when INF-3676 showed "...cards on a vi"; docs/task-record.md,
 * "A task's title"): an author's title is refused naming the room and its
 * length, and a title the host makes ends on its last whole word.
 */
import { describe, expect, it } from "vitest";
import {
  SHORT_TITLE_MAX,
  SHORT_TITLE_WORDS,
  savedShortTitle,
  savedTaskTitle,
  shortTaskTitle,
  shortTitleRefusal,
  TASK_TITLE_MAX,
  taskShortTitle,
  taskTitleRefusal,
} from "./taskTitle";

// The words INF-3676 was filed with; the record saved their first 64, "...on a vi".
const FILED = "Name the first mate's computer in its timeline and cards on a view";

describe("a task's title", () => {
  it("refuses an author's title past the room, naming the room and its length", () => {
    expect(FILED.length).toBeGreaterThan(TASK_TITLE_MAX);
    const refusal = taskTitleRefusal(FILED);
    expect(refusal).toContain(`${FILED.length} characters`);
    expect(refusal).toContain(`at most ${TASK_TITLE_MAX}`);
    expect(taskTitleRefusal(FILED.slice(0, TASK_TITLE_MAX))).toBeUndefined();
    expect(taskTitleRefusal("Name the first mate's computer in timelines")).toBeUndefined();
  });

  it("ends a host title on its last whole word, marked, and leaves one that fits as it is", () => {
    const short = shortTaskTitle(FILED);
    expect(short).toBe("Name the first mate's computer in its timeline and cards on a…");
    expect(short.length).toBeLessThanOrEqual(TASK_TITLE_MAX);
    // What it keeps is FILED up to a space: no word is cut.
    const kept = short.slice(0, -1);
    expect(FILED.startsWith(`${kept} `)).toBe(true);

    expect(shortTaskTitle("  Review:   Correct the meter  ")).toBe("Review: Correct the meter");
    // The record keeps a fitting title exactly as given.
    expect(savedTaskTitle("Correct  the meter")).toBe("Correct  the meter");
    expect(savedTaskTitle(`Review: ${FILED}`)).toBe(shortTaskTitle(`Review: ${FILED}`));
  });

  it("cuts inside only a first word longer than the room", () => {
    const path = "src/renderer/src/design/core/TaskFacts.tsx#RecordAttentionAndDeliveredRows";
    expect(path.length).toBeGreaterThan(TASK_TITLE_MAX);
    expect(shortTaskTitle(`${path} reads cut off`)).toBe(`${path.slice(0, TASK_TITLE_MAX - 1)}…`);
  });
});

/**
 * A task's short title (the captain's ask for crew labels showing "a short
 * max-3-word desc of the task"; INF-13224's approved plan, part
 * task-short-title; docs/task-record.md, "A task's short title").
 */
describe("a task's short title", () => {
  // Typed from the approved plan, never read from the code under test.
  const WORDS = 3;
  const ROOM = 24;

  it("holds the plan's room: three words and 24 characters", () => {
    expect(SHORT_TITLE_WORDS).toBe(WORDS);
    expect(SHORT_TITLE_MAX).toBe(ROOM);
  });

  it("refuses one past its room naming the room and its length", () => {
    expect(shortTitleRefusal("Crew label setting choice")).toBe(
      "The short title is 4 words and 25 characters, and a short title holds at most 3 words and 24 characters: say it shorter and call again.",
    );
    expect(shortTitleRefusal("Crew labels")).toBeUndefined();
    expect(shortTitleRefusal("  Crew   labels  ")).toBeUndefined();
    expect(savedShortTitle("  Crew   labels  ")).toBe("Crew labels");
    expect(savedShortTitle("   ")).toBeUndefined();
  });

  // Formal verification, bounded check: every word count up to 5 and every
  // length up to 30 characters, each phrase built from real words.
  it("lets a short title through exactly when it has at most 3 words and 24 characters, for every count up to 5 words and 30 characters", () => {
    const letters = "Internationalization".repeat(2);
    let cases = 0;
    for (let words = 1; words <= 5; words++)
      for (let length = 2 * words - 1; length <= 30; length++) {
        // `words` words joined by single spaces, the first taking what the others leave.
        const rest = Array.from({ length: words - 1 }, () => "a");
        const first = letters.slice(0, length - rest.length * 2);
        const phrase = [first, ...rest].join(" ");
        expect(phrase.length).toBe(length);
        const fits = words <= WORDS && length <= ROOM;
        expect(shortTitleRefusal(phrase) === undefined, `${words} words, ${length} chars`).toBe(
          fits,
        );
        cases++;
      }
    expect(cases).toBe(130);
  });

  it("reads the written one, else the title whole up to three words, else its first three words and an ellipsis", () => {
    expect(taskShortTitle({ title: "Correct the meter", shortTitle: "Meter" })).toBe("Meter");
    expect(taskShortTitle({ title: "Correct the meter", shortTitle: null })).toBe(
      "Correct the meter",
    );
    expect(taskShortTitle({ title: "Choose what crew labels show" })).toBe("Choose what crew…");
    // A title the host made itself, a review's.
    expect(taskShortTitle({ title: "Review: Choose what crew labels show" })).toBe(
      "Review: Choose what…",
    );
    // A third word ending in punctuation keeps the word and drops the mark.
    expect(taskShortTitle({ title: "Labels, keys, titles and more" })).toBe(
      "Labels, keys, titles…",
    );
    expect(taskShortTitle({ title: "Fix labels, then ship them" })).toBe("Fix labels, then…");
    expect(taskShortTitle({ title: "Fix the labels: all of them" })).toBe("Fix the labels…");
    // One word longer than the room stays whole: code never chooses words.
    const path = "src/renderer/src/character/crew/crewSignal.ts";
    expect(taskShortTitle({ title: path })).toBe(path);
  });

  // Formal verification, property test: 500 titles from a fixed seed, each
  // varying its word count (1 to 9), its words and the marks after them.
  it("never cuts a word: the label is the title's own first words, at most three, for 500 seeded titles", () => {
    const VOCABULARY = [
      "Fix",
      "the",
      "crew",
      "labels",
      "Review:",
      "meter's",
      "Ship",
      "INF-13224",
      "über",
      "设置",
      "alpha",
      "and",
    ];
    const MARKS = ["", "", ",", ":", ";", " -"];
    let seed = 13224;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const count = 1 + next(9);
      const words = Array.from(
        { length: count },
        () => `${VOCABULARY[next(VOCABULARY.length)]}${MARKS[next(MARKS.length)]}`,
      );
      const title = words.join(" ");
      const label = taskShortTitle({ title });
      const parts = title.split(" ");
      if (parts.length <= WORDS) {
        expect(label, title).toBe(title);
        continue;
      }
      expect(label.endsWith("…"), title).toBe(true);
      const kept = label.slice(0, -1).split(" ");
      expect(kept.length, title).toBeLessThanOrEqual(WORDS);
      // Every kept word is the title's word in its place, a trailing mark aside.
      kept.forEach((word, at) => {
        expect(parts[at]?.startsWith(word), title).toBe(true);
        expect(/^[,;:\-–—…]*$/u.test(parts[at]?.slice(word.length) ?? "x"), title).toBe(true);
      });
    }
  });
});
