import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { pageToolAnswers, parseAnswerPage, READ_MORE_TOOL_NAME } from "./answerPages";
import { type BoundTool, boundTool } from "./tools";

// INF-8950 finding 1: on Antigravity the first mate read only the two ends of
// a long tool answer. Each client states what it takes whole, and a longer
// first mate answer arrives in pages that give back the whole answer.

/** Mulberry32: a fixed seed gives the same cases on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A client that takes 9,000 bytes of a tool answer whole, as the program once did. */
const WHOLE_UP_TO = 9_000;

// The shapes a first mate's answers take: task rows as JSON, the captain's
// words in the app's languages, emoji and pictographs (two UTF-16 units and
// four bytes each), long lines with no break, and empty lines.
const WORDS = [
  "Move INF-8826 to another account",
  "Démarrer une tâche maintenant",
  "タスクを今すぐ開始",
  "现在开始一个任务",
  "지금 작업 시작",
  "Jetzt eine Aufgabe starten",
  "Iniciar una tarea ahora",
  "🚢 merged",
  "𝔉𝔞𝔟𝔩𝔢",
  "",
  "waiting for checks",
];

function answerOf(next: () => number): string {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const shape = Math.floor(next() * 3);
  if (shape === 0) {
    const rows = Array.from({ length: 1 + Math.floor(next() * 120) }, (_, index) => ({
      key: `INF-${8000 + index}`,
      title: pick(WORDS),
      status: pick(["open", "active", "done", "dropped"]),
      goal: Array.from({ length: Math.floor(next() * 12) }, () => pick(WORDS)).join(" "),
    }));
    return `${rows.length} of ${rows.length} matching tasks:\n${JSON.stringify(rows, null, 2)}`;
  }
  if (shape === 1) {
    return Array.from({ length: Math.floor(next() * 4_000) }, () => pick(WORDS)).join(" ");
  }
  return Array.from({ length: Math.floor(next() * 900) }, () => pick(WORDS)).join("\n");
}

function echoTool(answers: { text: string }) {
  let runs = 0;
  const tool = boundTool({
    name: "crew_status",
    label: "Crew status",
    description: "Answers what it holds.",
    parameters: Type.Object({}),
    run: () => {
      runs += 1;
      return { text: answers.text };
    },
  });
  return { tool, runs: () => runs };
}

function readMoreOf(tools: readonly BoundTool[]): BoundTool {
  const tool = tools.find((each) => each.name === READ_MORE_TOOL_NAME);
  if (!tool) throw new Error("read_more is not served");
  return tool;
}

/** Every page from the first, following nextOffset, as the first mate reads them. */
async function readAll(tools: readonly BoundTool[]): Promise<string[]> {
  const [tool] = tools;
  if (!tool) throw new Error("no tool is served");
  const first = (await tool.run({})).text;
  const pages = [first];
  let page = parseAnswerPage(first);
  while (page?.nextOffset) {
    const text = (await readMoreOf(tools).run({ answer: page.answer, offset: page.nextOffset }))
      .text;
    pages.push(text);
    page = parseAnswerPage(text);
  }
  return pages;
}

describe("first mate answers paged inside the client's whole answer", () => {
  it("gives back the whole answer, page by page, each page within the client's size", async () => {
    const next = random(8950);
    const answers = { text: "" };
    for (let index = 0; index < 400; index += 1) {
      answers.text = answerOf(next);
      const whole = 400 + Math.floor(next() * 12_000);
      const tools = pageToolAnswers([echoTool(answers).tool], whole);
      const pages = await readAll(tools);
      const fitsWhole = answers.text.length <= whole && Buffer.byteLength(answers.text) <= whole;
      if (fitsWhole) {
        expect(pages).toEqual([answers.text]);
        continue;
      }
      for (const page of pages) {
        expect(page.length).toBeLessThanOrEqual(whole);
        expect(Buffer.byteLength(page)).toBeLessThanOrEqual(whole);
      }
      const parsed = pages.map((page) => parseAnswerPage(page));
      expect(parsed.every((page) => page?.length === answers.text.length)).toBe(true);
      expect(parsed.map((page) => page?.text).join("")).toBe(answers.text);
      expect(pages[0]).toMatch(/^This answer does not fit one read\. Read the rest with read_more/);
      // The first page lists exactly the offsets the chain reaches, or none
      // when the list would crowd out the page.
      const listed = parsed[0]?.pageOffsets ?? [];
      if (listed.length > 0) expect(listed).toEqual(parsed.slice(1).map((page) => page?.offset));
      else expect(pages[0]).toMatch(/nextOffset continues\./);
    }
  });

  it("pages an answer past a client's 9,000-byte whole limit", async () => {
    const answers = { text: `${"x".repeat(9_280)}\n${"y".repeat(1_429)}` };
    const tools = pageToolAnswers([echoTool(answers).tool], WHOLE_UP_TO);
    const first = parseAnswerPage((await tools[0].run({})).text);
    expect(first).toMatchObject({ offset: 1, length: 10_710 });
    expect(first?.nextOffset).toBeGreaterThan(1);
  });

  // The captain's pick on the review (INF-9087): the first page lists every
  // page, so one round of read_more calls reads the rest, since Antigravity
  // counts each round against the turn's 40 model requests.
  it("lists every later page on the first, so one round of calls reads a 200,000-character answer", async () => {
    const answers = { text: `${"row of the model list, with its words\n".repeat(5_300)}` };
    const tools = pageToolAnswers([echoTool(answers).tool], WHOLE_UP_TO);
    const first = parseAnswerPage((await tools[0].run({})).text);
    if (!first) throw new Error("the first page has no page line");
    expect(first.pageOffsets.length).toBeGreaterThan(20);
    const rest = await Promise.all(
      first.pageOffsets.map((offset) => readMoreOf(tools).run({ answer: first.answer, offset })),
    );
    const pages = [first, ...rest.map((page) => parseAnswerPage(page.text))];
    expect(pages.map((page) => page?.text).join("")).toBe(answers.text);
  });

  it("reads further pages from the kept answer without running the tool again", async () => {
    const answers = { text: "a line of crew status\n".repeat(500) };
    const echo = echoTool(answers);
    const tools = pageToolAnswers([echo.tool], 1_000);
    const pages = await readAll(tools);
    expect(pages.length).toBeGreaterThan(5);
    expect(echo.runs()).toBe(1);
  });

  it("leaves every answer whole on a client that takes any answer whole", async () => {
    const answers = { text: "z".repeat(300_000) };
    const tools = pageToolAnswers([echoTool(answers).tool], undefined);
    expect(tools.map((tool) => tool.name)).toEqual(["crew_status", READ_MORE_TOOL_NAME]);
    expect((await tools[0].run({})).text).toBe(answers.text);
  });

  it("names an answer it no longer keeps instead of reading another", async () => {
    const tools = pageToolAnswers([echoTool({ text: "" }).tool], 1_000);
    expect((await readMoreOf(tools).run({ answer: "0a1b2c3d", offset: 1 })).text).toBe(
      "No kept answer 0a1b2c3d: only this conversation's newest long answers are kept. Call its tool again.",
    );
  });
});
