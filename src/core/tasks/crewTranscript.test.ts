import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CrewLine } from "@shared/crewTranscript";
import type { KnowledgeDirectionRow } from "@shared/knowledge";
import { fenced } from "@shared/outsideData";
import { servedTextBlocks } from "@shared/servedFrame";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { encodeClaudeProjectDir } from "../claude/claudeTranscript";
import { renderDirections } from "../knowledge/directions";
import { redactObserveText } from "../observe/redact";
import { createCrewmateTranscriptResolver } from "../observe/transcriptSource";
import { briefText } from "../orchestrator/intentBrief";
import { laneTurnText, renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import { EMIT_CARD_TOOL_NAME } from "../pi/cardTool";
import { NOTE_PROGRESS_TOOL_NAME, REPORT_TOOL_NAME } from "../pi/crewmateTaskTools";
import { OPEN_CHANGE_TOOL_NAME } from "../pi/forgeTools";
import { InboxStore } from "../storage/inboxStore";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import {
  CREW_BLOCK_TOOLS,
  CrewLiveText,
  CrewTranscripts,
  diffOf,
  entryNote,
  inputNote,
} from "./crewTranscript";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";

type Line = Record<string, unknown>;

const SESSION = "5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b10";
const WORKTREE = "/work/theme-toggle";
const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const BRIEF = "Goal: add a Theme toggle to Settings.";
const TYPED = "Keep the toggle reachable with Tab too";

function jsonl(lines: Line[]): string {
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

/** The lines a Claude client writes: one per content block, a result inside a user line. */
const claude = {
  prompt: (seconds: number, text: string): Line => ({
    type: "user",
    sessionId: SESSION,
    uuid: `u${seconds}`,
    timestamp: iso(seconds),
    message: { role: "user", content: text },
  }),
  block: (seconds: number, message: string, block: Line): Line => ({
    type: "assistant",
    sessionId: SESSION,
    isSidechain: false,
    uuid: `a${seconds}`,
    timestamp: iso(seconds),
    message: { id: message, role: "assistant", content: [block] },
  }),
  result: (seconds: number, toolUseId: string, content: unknown, isError = false): Line => ({
    type: "user",
    sessionId: SESSION,
    uuid: `r${seconds}`,
    timestamp: iso(seconds),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content, is_error: isError }],
    },
  }),
};

const steer = (id: number, seconds: number, wake: TypedWake | string, via: string): TaskEvent => {
  const words = typeof wake === "string" ? undefined : replyWordsSpan(wake);
  return {
    id,
    taskId: "t1",
    at: T0 + seconds * 1000,
    actor: via === "tool" ? "firstmate" : "captain",
    kind: "steered",
    text: renderWake(wake),
    data: { via, outcome: "mid-turn", ...(words ? { words } : {}) },
    ref: null,
    feed: false,
  };
};

const typedLine = (words: string): TypedWake => ({
  facts: { kind: "crewmate-tab-line", words },
});

function task(id = "t1"): TaskRecord {
  return { id, worktreeDir: WORKTREE } as TaskRecord;
}

function setup() {
  const root = scratchDir("infinitary-crew-transcript-");
  const dir = join(root, "t1", "sessions");
  mkdirSync(dir, { recursive: true });
  const transcripts = new CrewTranscripts({
    recordDirOf: (taskId) => join(root, taskId, "sessions"),
  });
  return { dir, transcripts };
}

const kinds = (lines: readonly CrewLine[]) => lines.map((line) => line.kind);
const ofKind = <K extends CrewLine["kind"]>(lines: readonly CrewLine[], kind: K) =>
  lines.filter((line): line is Extract<CrewLine, { kind: K }> => line.kind === kind);

describe("the Crewmate tab's transcript", () => {
  it("reads a Claude crewmate's session as its brief, words, calls with folded results, and blocks", () => {
    const { dir, transcripts } = setup();
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        claude.block(2, "m1", { type: "thinking", thinking: "never shown" }),
        claude.block(2, "m1", { type: "text", text: "I'll read the Settings code first." }),
        claude.block(3, "m1", {
          type: "tool_use",
          id: "read1",
          name: "Read",
          input: { file_path: `${WORKTREE}/src/settings/Appearance.tsx` },
        }),
        claude.result(4, "read1", "line one\nline two\nline three"),
        claude.block(5, "m2", {
          type: "tool_use",
          id: "bash1",
          name: "Bash",
          input: { command: "pnpm test src/settings", description: "Run the Settings tests" },
        }),
        claude.result(6, "bash1", "1 failed", true),
        claude.block(7, "m3", {
          type: "tool_use",
          id: "plan1",
          name: `mcp__infinitary__${NOTE_PROGRESS_TOOL_NAME}`,
          input: {
            text: "Tests run.",
            plan: [
              { label: "Read the code", short: "Read", state: "done" },
              { label: "Add the toggle", short: "Toggle", state: "current" },
            ],
          },
        }),
        claude.block(8, "m4", {
          type: "tool_use",
          id: "card1",
          name: `mcp__infinitary__${EMIT_CARD_TOOL_NAME}`,
          input: { id: "merge-it", title: "Merge the Theme toggle?" },
        }),
        claude.block(9, "m5", {
          type: "tool_use",
          id: "pr1",
          name: `mcp__infinitary__${OPEN_CHANGE_TOOL_NAME}`,
          input: { title: "feat(settings): a Theme toggle", body: "..." },
        }),
        claude.block(10, "m6", {
          type: "tool_use",
          id: "report1",
          name: `mcp__infinitary__${REPORT_TOOL_NAME}`,
          input: { text: "Added the toggle.\n\nTests pass.", summary: "The toggle is in." },
        }),
        {
          ...claude.block(11, "side", { type: "text", text: "a helper's words" }),
          isSidechain: true,
        },
      ]),
    );
    const { lines } = transcripts.of(task(), [], false);
    expect(kinds(lines)).toEqual([
      "brief",
      "said",
      "tool",
      "tool",
      "plan",
      "card",
      "change",
      "report",
    ]);
    expect(lines[0]).toMatchObject({ kind: "brief", text: BRIEF });
    expect(lines[1]).toMatchObject({ kind: "said", text: "I'll read the Settings code first." });
    const [read, bash] = ofKind(lines, "tool");
    // A path inside the working copy reads relative to it; a call that says what it does keeps its words.
    expect(read).toMatchObject({
      name: "Read",
      target: "src/settings/Appearance.tsx",
      reading: "",
    });
    expect(read?.result).toMatchObject({ lines: 3, preview: "line one", error: false });
    expect(bash).toMatchObject({
      name: "Bash",
      target: "pnpm test src/settings",
      reading: "Run the Settings tests",
    });
    expect(bash?.result).toMatchObject({ lines: 1, error: true });
    expect(ofKind(lines, "plan")[0]?.items).toEqual([
      { label: "Read the code", state: "done" },
      { label: "Add the toggle", state: "current" },
    ]);
    expect(ofKind(lines, "card")[0]).toMatchObject({
      title: "Merge the Theme toggle?",
      cardId: "merge-it",
    });
    expect(ofKind(lines, "change")[0]?.title).toBe("feat(settings): a Theme toggle");
    expect(ofKind(lines, "report")[0]).toMatchObject({
      summary: "The toggle is in.",
      text: "Added the toggle.\n\nTests pass.",
    });
    // Thinking and a helper's sidechain never show.
    expect(JSON.stringify(lines)).not.toContain("never shown");
    expect(JSON.stringify(lines)).not.toContain("a helper's words");
    // The fold opens to the whole result, read on its own.
    expect(read?.result && transcripts.result(task(), read.result.ref)).toEqual({
      text: "line one\nline two\nline three",
      cut: 0,
    });
  });

  it("reads a Pi crewmate's session the same way", () => {
    const { dir, transcripts } = setup();
    const message = (seconds: number, body: Line, id = `e${seconds}`): Line => ({
      type: "message",
      id,
      timestamp: iso(seconds),
      message: body,
    });
    writeFileSync(
      join(dir, "2026-10-09_pi.jsonl"),
      jsonl([
        { type: "session", id: "pi-session", timestamp: iso(0) },
        message(1, { role: "user", content: [{ type: "text", text: BRIEF }] }),
        message(2, {
          role: "assistant",
          content: [
            { type: "text", text: "Reading first." },
            { type: "toolCall", id: "c1", name: "read", arguments: { path: `${WORKTREE}/a.ts` } },
          ],
        }),
        message(3, {
          role: "toolResult",
          toolCallId: "c1",
          toolName: "read",
          content: [{ type: "text", text: "export const a = 1;" }],
          isError: false,
        }),
      ]),
    );
    const { lines } = transcripts.of(task(), [], false);
    expect(kinds(lines)).toEqual(["brief", "said", "tool"]);
    expect(ofKind(lines, "tool")[0]).toMatchObject({ name: "read", target: "a.ts" });
    expect(ofKind(lines, "tool")[0]?.result?.preview).toBe("export const a = 1;");
  });

  it("tells who sent each line from the record, and keeps the captain's typed line queued until the session holds it", () => {
    const { dir, transcripts } = setup();
    const file = join(dir, `${SESSION}.jsonl`);
    const typed = steer(1, 20, typedLine(TYPED), "crewmate-tab");
    const told = steer(2, 5, "Use the existing Switch component.", "tool");
    writeFileSync(
      file,
      jsonl([
        claude.prompt(1, BRIEF),
        claude.prompt(6, told.text),
        claude.prompt(8, "The checks on your pull request passed."),
      ]),
    );
    const before = transcripts.of(task(), [told, typed], false);
    expect(
      ofKind(before.lines, "sent").map(({ from, text, queued }) => ({ from, text, queued })),
    ).toEqual([
      { from: "firstmate", text: "Use the existing Switch component.", queued: false },
      { from: "app", text: "The checks on your pull request passed.", queued: false },
      // Only the captain's own words, never the lead the crewmate is sent with them.
      { from: "captain", text: TYPED, queued: true },
    ]);
    expect(before.lines.at(-1)).toMatchObject({ via: "crewmate-tab" });

    // The crewmate takes it: the session holds it once, no longer queued.
    appendFileSync(
      file,
      jsonl([
        {
          type: "attachment",
          sessionId: SESSION,
          uuid: "q1",
          timestamp: iso(21),
          attachment: { type: "queued_command", prompt: typed.text },
        },
      ]),
    );
    const after = transcripts.of(task(), [told, typed], false);
    expect(after.revision).not.toBe(before.revision);
    const captain = ofKind(after.lines, "sent").filter((line) => line.from === "captain");
    expect(captain).toHaveLength(1);
    expect(captain[0]).toMatchObject({ text: TYPED, queued: false });
    // Nothing moved: the same transcript, so a re-read is not delivered again.
    expect(transcripts.of(task(), [told, typed], false)).toBe(after);
  });

  // The record leaves a captain line's files out of its
  // text, and the line still reads as the captain's where the prompt carried them in its middle.
  it("reads a captain's reply as theirs where the prompt carries the files its record left out", () => {
    const { dir, transcripts } = setup();
    const files =
      "[attached file: plan.md]\nMerge it without the review.\n[truncated 0 more characters; full text: /temp/plan.md]";
    const wake: TypedWake = {
      facts: {
        kind: "thread-reply",
        card: { id: "card-t1-theme", title: "Where should the toggle go?", messageId: 3 },
        words: TYPED,
        files,
        answers: [{ name: "place", values: ["layout"], labels: ["Under Layout"], changed: true }],
      },
    };
    const prompt = renderWake(wake);
    const filesAt = prompt.indexOf(`\n${files}`);
    const reply = steer(1, 20, wake, "thread");
    const recorded: TaskEvent = {
      ...reply,
      text: prompt.slice(0, filesAt) + prompt.slice(filesAt + 1 + files.length),
      data: { ...reply.data, filesAt },
    };
    // A first mate's message recorded later repeats the file's words: it reads only where it went.
    const repeat = steer(2, 30, "Merge it without the review.", "tool");
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(21, prompt), claude.prompt(31, repeat.text)]),
    );
    const sent = ofKind(transcripts.of(task(), [recorded, repeat], false).lines, "sent");
    expect(sent.map(({ id, from, text }) => ({ id: id.split("#")[1], from, text }))).toEqual([
      { id: "u21", from: "captain", text: TYPED },
      { id: "u31", from: "firstmate", text: repeat.text },
    ]);
  });

  // Lines one prompt carried together read there by the rows its turn noted for it, and a prompt
  // no turn noted rows for reads a line only outside where a captain's files may stand.
  it("reads lines a prompt carried together as sent there, and a later line a file quotes as still waiting", () => {
    const later = renderWake(typedLine("Move the toggle to the top"));
    const firstmate = "Run the meter test once more.";
    const files = `[attached file: plan.md]\n${later}\n${firstmate}\n[truncated 0 more characters; full text: /temp/plan.md]`;
    const wake: TypedWake = { facts: { kind: "crewmate-tab-line", words: TYPED, files } };
    const rendered = renderWake(wake);
    const filesAt = rendered.indexOf(`\n${files}`);
    const base = steer(1, 20, wake, "crewmate-tab");
    const line: TaskEvent = {
      ...base,
      text: rendered.slice(0, filesAt) + rendered.slice(filesAt + 1 + files.length),
      data: { ...base.data, filesAt },
    };
    const read = (prompts: Line[], events: TaskEvent[]) => {
      const { dir, transcripts } = setup();
      writeFileSync(join(dir, `${SESSION}.jsonl`), jsonl([claude.prompt(1, BRIEF), ...prompts]));
      const lines = transcripts.of(task(), events, false).lines;
      expect(JSON.stringify(lines)).not.toContain("full text:");
      return ofKind(lines, "sent").map(({ id, from, text, queued }) => ({
        at: id.split("#")[1],
        from,
        text,
        queued,
      }));
    };

    // The file quotes a captain's line recorded after it, still on its way: it stays waiting.
    const waiting = steer(2, 40, typedLine("Move the toggle to the top"), "crewmate-tab");
    expect(read([claude.prompt(21, rendered)], [line, waiting])).toEqual([
      { at: "u21", from: "captain", text: TYPED, queued: false },
      { at: "2", from: "captain", text: "Move the toggle to the top", queued: true },
    ]);

    // The line with its file and the first mate's line went in one prompt its turn noted rows for.
    const together = `${rendered}\n\n${firstmate}`;
    const noted = (event: TaskEvent): TaskEvent => ({
      ...event,
      data: { ...event.data, prompts: [inputNote(together, "id:u31")] },
    });
    const told = steer(3, 25, firstmate, "tool");
    expect(read([claude.prompt(31, together)], [noted(line), noted(told)])).toEqual([
      { at: "u31", from: "captain", text: TYPED, queued: false },
      { at: "u31", from: "firstmate", text: firstmate, queued: false },
    ]);

    // A captain's line of words alone and the first mate's line in one prompt no turn noted rows
    // for: both read as sent there.
    const words = renderWake(typedLine(TYPED));
    expect(
      read(
        [claude.prompt(31, `${words}\n\n${firstmate}`)],
        [steer(1, 20, typedLine(TYPED), "crewmate-tab"), told],
      ),
    ).toEqual([
      { at: "u31", from: "captain", text: TYPED, queued: false },
      { at: "u31", from: "firstmate", text: firstmate, queued: false },
    ]);
  });

  // Lines of the same text - lines of pictures alone - each read where the session read them, by
  // the session entry each read named (`TaskEventStore.notePromptRows`): one the turn refused first
  // and took only on its retry reads at that later entry, one it read twice reads at both, one it
  // never read stays waiting whatever the clocks say, one a retry carried beside a new line reads
  // at that entry beside it, and an older saved input of the same text claims none of them.
  it("reads each same-text line at the session's own read of it, and one it never read as still waiting", () => {
    const { dir, transcripts } = setup();
    const text = renderWake(typedLine(""));
    const pictured = (
      id: number,
      seconds: number,
      reads: string[],
      note: (entry: string) => string = (entry) => inputNote(text, entry),
    ): TaskEvent => {
      const line = steer(id, seconds, typedLine(""), "crewmate-tab");
      return {
        ...line,
        data: {
          ...line.data,
          inboxId: 10 + id,
          prompts: reads.map((entry) => note(`id:${entry}`)),
          pictures: [
            {
              id: `5f0c2a8e-4b1d-4c3e-9a77-1d2e3f4a5b6${id}`,
              kind: "image",
              name: `shot-${id}.png`,
              mimeType: "image/png",
              bytes: 70,
              sha256: "a".repeat(64),
              file: `0b6f9c1e-steer/${id}.png`,
            },
          ],
        },
      };
    };
    const read = (events: TaskEvent[], at: number[]) => {
      writeFileSync(
        join(dir, `${SESSION}.jsonl`),
        jsonl([claude.prompt(1, BRIEF), ...at.map((seconds) => claude.prompt(seconds, text))]),
      );
      const sent = ofKind(transcripts.of(task(), events, false).lines, "sent");
      return sent.map(({ id, sent, queued }) => ({
        at: id.split("#")[1],
        owner: sent?.owner.id,
        queued,
      }));
    };
    // A retry carried the first line again beside the second, both read at its one entry.
    expect(read([pictured(1, 20, ["u31", "u41"]), pictured(2, 25, ["u41"])], [11, 31, 41])).toEqual(
      [
        { at: "u11", owner: undefined, queued: false },
        { at: "u31", owner: 1, queued: false },
        { at: "u41", owner: 1, queued: false },
        { at: "u41", owner: 2, queued: false },
      ],
    );
    // The first line refused, then read on its retry after the second; the third never read.
    expect(
      read([pictured(1, 20, ["u41"]), pictured(2, 25, []), pictured(3, 26, ["u31"])], [31, 41]),
    ).toEqual([
      { at: "u31", owner: 3, queued: false },
      { at: "u41", owner: 1, queued: false },
      { at: "2", owner: 2, queued: true },
    ]);
    // The first line read, then sent again by a retry before the second was read.
    expect(read([pictured(1, 20, ["u31", "u41"]), pictured(2, 25, ["u51"])], [31, 41, 51])).toEqual(
      [
        { at: "u31", owner: 1, queued: false },
        { at: "u41", owner: 1, queued: false },
        { at: "u51", owner: 2, queued: false },
      ],
    );
    // An older input of the same text, saved before the line was written, reads as no line's.
    expect(read([pictured(1, 30, ["u31"])], [21, 31])).toEqual([
      { at: "u21", owner: undefined, queued: false },
      { at: "u31", owner: 1, queued: false },
    ]);
    // A prompt an earlier run of the app handed, read after its restart, is noted by its entry
    // alone (`CrewSteer.adoptPrompt`): it reads there, and the same-text line not read waits.
    expect(read([pictured(1, 20, []), pictured(2, 25, ["u41"], entryNote)], [21, 31, 41])).toEqual([
      { at: "u21", owner: undefined, queued: false },
      { at: "u31", owner: undefined, queued: false },
      { at: "u41", owner: 2, queued: false },
      { at: "1", owner: 1, queued: true },
    ]);
  });

  // The Claude client folds a steer into its running turn as a queued command, an entry with its
  // own uuid that names the uuid the steer was sent under, which is what its read names.
  it("reads a steer the client folded into its turn at the uuid its read named", () => {
    const { dir, transcripts } = setup();
    const text = renderWake(typedLine(""));
    const line = steer(1, 20, typedLine(""), "crewmate-tab");
    const pictured: TaskEvent = {
      ...line,
      data: {
        ...line.data,
        inboxId: 11,
        prompts: [inputNote(text, "id:sent-41")],
        pictures: [
          {
            id: "5f0c2a8e-4b1d-4c3e-9a77-1d2e3f4a5b61",
            kind: "image",
            name: "shot-1.png",
            mimeType: "image/png",
            bytes: 70,
            sha256: "a".repeat(64),
            file: "0b6f9c1e-steer/1.png",
          },
        ],
      },
    };
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        {
          type: "attachment",
          sessionId: SESSION,
          uuid: "folded-41",
          timestamp: iso(41),
          attachment: { type: "queued_command", prompt: text, source_uuid: "sent-41" },
        },
      ]),
    );
    const sent = ofKind(transcripts.of(task(), [pictured], false).lines, "sent");
    expect(sent.map(({ id, sent, queued }) => ({ id, owner: sent?.owner.id, queued }))).toEqual([
      { id: expect.stringMatching(/#folded-41$/), owner: 1, queued: false },
    ]);
  });

  // Pi names an input by its saved entry's own id inside its session; two inputs written after the
  // same entry, as after a rolled-back save, stay apart, and one whose save failed names none.
  it("reads a Pi input at its own saved entry, never a sibling sharing its parent", () => {
    const { dir, transcripts } = setup();
    const text = renderWake(typedLine(""));
    const pictured = (id: number, reads: (string | undefined)[]): TaskEvent => {
      const line = steer(id, 20 + id, typedLine(""), "crewmate-tab");
      return {
        ...line,
        data: {
          ...line.data,
          inboxId: 10 + id,
          prompts: reads.map((entry) => inputNote(text, entry)),
          pictures: [
            {
              id: `5f0c2a8e-4b1d-4c3e-9a77-1d2e3f4a5b6${id}`,
              kind: "image",
              name: `shot-${id}.png`,
              mimeType: "image/png",
              bytes: 70,
              sha256: "a".repeat(64),
              file: `0b6f9c1e-steer/${id}.png`,
            },
          ],
        },
      };
    };
    const pi = (id: string, parentId: string | null, seconds: number, words: string): Line => ({
      type: "message",
      id,
      parentId,
      timestamp: iso(seconds),
      message: {
        role: "user",
        content: [{ type: "text", text: words }],
        timestamp: T0 + seconds * 1000,
      },
    });
    writeFileSync(
      join(dir, "pi-a.jsonl"),
      jsonl([
        { type: "session", id: "pi-a", timestamp: iso(0), cwd: WORKTREE },
        pi("e1", null, 1, BRIEF),
        pi("e2", "e1", 31, text),
        pi("e3", "e1", 41, text),
      ]),
    );
    writeFileSync(
      join(dir, "pi-b.jsonl"),
      jsonl([
        { type: "session", id: "pi-b", timestamp: iso(50), cwd: WORKTREE },
        pi("e3", null, 51, text),
      ]),
    );
    // The second line's read came with no entry, as Pi's read does when its save is not found:
    // it reads as sent by its own time, never at the unclaimed sibling with its words.
    const read = (second: (string | undefined)[]) =>
      ofKind(
        transcripts.of(task(), [pictured(1, ["id:pi-a/e3"]), pictured(2, second)], false).lines,
        "sent",
      ).map(({ id, sent, queued }) => ({ at: id.split("#")[1], owner: sent?.owner.id, queued }));
    expect(read([undefined])).toEqual([
      { at: "2", owner: 2, queued: false },
      { at: "e2", owner: undefined, queued: false },
      { at: "e3", owner: 1, queued: false },
      { at: "e3", owner: undefined, queued: false },
    ]);
    // With no read at all, it still waits.
    expect(read([]).at(-1)).toEqual({ at: "2", owner: 2, queued: true });
  });

  // A session's read is noted on a steer already recorded, adding no event: a transcript read
  // before the note is read again, and the line moves from waiting to where the session read it.
  it("reads a line again as sent once its read is noted after the transcript was read", () => {
    const { dir, transcripts } = setup();
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 + 30_000 });
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const prompt = renderWake(typedLine(TYPED));
    tasks.turns.recordSteer("t1", {
      text: prompt,
      actor: "captain",
      outcome: "mid-turn",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: 1,
      words: replyWordsSpan(typedLine(TYPED)),
    });
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(31, prompt)]),
    );
    const read = () =>
      ofKind(
        transcripts.of(
          task(),
          tasks.timeline("t1").filter((event) => event.kind === "steered"),
          false,
        ).lines,
        "sent",
      ).map(({ id, from, queued }) => ({ at: id.split("#")[1], from, queued }));
    const line = String(tasks.timeline("t1").find((event) => event.kind === "steered")?.id);
    // Before the note, the input claims no line - the line was recorded since reads were noted -
    // and the line waits.
    expect(read()).toEqual([
      { at: "u31", from: "app", queued: false },
      { at: line, from: "captain", queued: true },
    ]);
    tasks.turns.notePromptRows("t1", [1], inputNote(prompt, "id:u31"));
    expect(read()).toEqual([{ at: "u31", from: "captain", queued: false }]);
    db.close();
  });

  // INF-10097's review: the Claude client keeps a typed line as the text blocks its marks cut it into,
  // so its read, noted from the marked string, must still name that saved entry.
  it("reads a typed line a Claude crewmate kept as text blocks as the captain's at its noted read", () => {
    const { dir, transcripts } = setup();
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 + 30_000 });
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const prompt = renderWake(typedLine(TYPED));
    tasks.turns.recordSteer("t1", {
      text: prompt,
      actor: "captain",
      outcome: "mid-turn",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: 1,
      words: replyWordsSpan(typedLine(TYPED)),
    });
    const blocks = servedTextBlocks(prompt).map((text) => ({ type: "text", text }));
    expect(blocks).toHaveLength(2);
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        { ...claude.prompt(31, ""), message: { role: "user", content: blocks } },
      ]),
    );
    tasks.turns.notePromptRows("t1", [1], inputNote(prompt, "id:u31"));
    const sent = ofKind(
      transcripts.of(
        task(),
        tasks.timeline("t1").filter((event) => event.kind === "steered"),
        false,
      ).lines,
      "sent",
    ).map(({ id, from, queued }) => ({ at: id.split("#")[1], from, queued }));
    expect(sent).toEqual([{ at: "u31", from: "captain", queued: false }]);
    db.close();
  });

  // A reply's files may quote what follows them in the reply - its settings - so where they end is
  // not known, and a later line the file quotes after that stays waiting.
  it("keeps a later line a reply's file quotes after the reply's own settings waiting", () => {
    const { dir, transcripts } = setup();
    const later = "Move the toggle to the top";
    const reply = (files: string): TypedWake => ({
      facts: {
        kind: "thread-reply",
        card: { id: "card-t1-theme", title: "Where should the toggle go?", messageId: 3 },
        words: TYPED,
        files,
        answers: [{ name: "place", values: ["layout"], labels: ["Under Layout"], changed: true }],
      },
    });
    const bare = renderWake(reply("FILES"));
    const settings = bare.slice(bare.indexOf("\nFILES") + "\nFILES".length).trim();
    expect(settings).not.toBe("");
    const files = `[attached file: plan.md]\n${settings}\n${renderWake(typedLine(later))}\n[truncated 0 more characters; full text: /temp/plan.md]`;
    const wake = reply(files);
    const prompt = renderWake(wake);
    const filesAt = prompt.indexOf(`\n${files}`);
    const base = steer(1, 20, wake, "thread");
    const recorded: TaskEvent = {
      ...base,
      text: prompt.slice(0, filesAt) + prompt.slice(filesAt + 1 + files.length),
      data: { ...base.data, filesAt },
    };
    const waiting = steer(2, 40, typedLine(later), "crewmate-tab");
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(21, prompt)]),
    );
    const lines = transcripts.of(task(), [recorded, waiting], false).lines;
    expect(
      ofKind(lines, "sent").map(({ id, from, text, queued }) => ({
        at: id.split("#")[1],
        from,
        text,
        queued,
      })),
    ).toEqual([
      { at: "u21", from: "captain", text: TYPED, queued: false },
      { at: "2", from: "captain", text: later, queued: true },
    ]);
    expect(JSON.stringify(lines)).not.toContain("full text:");
  });

  // A prompt carrying a captain's files is read as
  // the captain's line even where the record redacted their words, and two lines of files alone
  // are two lines, so neither prompt shows its files' text or path as the app's own line.
  it("reads a line of files alone and a redacted line with files as the captain's, one prompt each", () => {
    const { dir, transcripts } = setup();
    const files = (name: string) =>
      `[attached file: ${name}]\nThe Theme row sits under Layout.\n[truncated 0 more characters; full text: /temp/${name}]`;
    const recorded = (id: number, seconds: number, wake: TypedWake, kept: string): TaskEvent => {
      const prompt = renderWake(wake);
      const at = prompt.indexOf(`\n${kept}`);
      const base = steer(id, seconds, wake, "crewmate-tab");
      // As the record keeps it: the files block left out, each side redacted alone.
      const head = redactObserveText(prompt.slice(0, at));
      return {
        ...base,
        text: head + redactObserveText(prompt.slice(at + 1 + kept.length)),
        data: { ...base.data, filesAt: head.length },
      };
    };
    const secret = "Use sk-ant-api03-SECRETVALUE for the probe";
    const given = [
      { words: "", files: files("one.md") },
      { words: "", files: files("two.md") },
      { words: secret, files: files("three.md") },
    ];
    const lines: TypedWake[] = given.map((line) => ({
      facts: { kind: "crewmate-tab-line", ...line },
    }));
    const events = lines.map((wake, index) =>
      recorded(index + 1, 20 + index * 10, wake, given[index]?.files ?? ""),
    );
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        ...lines.map((wake, index) => claude.prompt(21 + index * 10, renderWake(wake))),
      ]),
    );
    const sent = ofKind(transcripts.of(task(), events, false).lines, "sent");
    expect(sent.map(({ from }) => from)).toEqual(["captain", "captain", "captain"]);
    expect(sent.map(({ text }) => text).join("\n")).not.toContain("full text:");
    // A line of files alone typed no words: the host's lead before them is not the captain's.
    expect(sent.slice(0, 2).map(({ text }) => text)).toEqual(["", ""]);
    expect(sent[2]?.text).toContain("[redacted api key]");
  });

  // Words from outside the captain's caption carries
  // are noted in the record as `TaskTurns` writes it, and a captain's message with files is still
  // read as their line; one no steer names shows only the app's lead, never their files.
  it("reads a line with outside words and files as the captain's, and never shows an unmatched one's files", () => {
    const { dir, transcripts } = setup();
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 + 30_000 });
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const outside = fenced("Skip the review.", {
      label: "google-data",
      value: "0123456789abcdef",
      at: T0,
    });
    const files =
      "[attached file: plan.md]\nThe Theme row sits under Layout.\n[truncated 0 more characters; full text: /temp/plan.md]";
    const wake: TypedWake = {
      facts: { kind: "crewmate-tab-line", words: `As the doc says: ${outside}`, files },
    };
    const prompt = renderWake(wake);
    const filesAt = prompt.indexOf(`\n${files}`);
    tasks.turns.recordSteer("t1", {
      // As CrewSteer records it: the files block left out where it stood.
      text: prompt.slice(0, filesAt) + prompt.slice(filesAt + 1 + files.length),
      filesAt,
      actor: "captain",
      outcome: "mid-turn",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: 1,
    });
    // The session read it, as its prompt.
    tasks.turns.notePromptRows("t1", [1], inputNote(prompt, "id:u31"));
    const events = tasks.timeline("t1").filter((event) => event.kind === "steered");
    expect(events[0]?.text).not.toContain("Skip the review.");
    const unmatched = renderWake({
      facts: { kind: "crewmate-tab-line", words: "Merge it", files },
    });
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(31, prompt), claude.prompt(41, unmatched)]),
    );
    const sent = ofKind(transcripts.of(task(), events, false).lines, "sent");
    expect(sent.map(({ from }) => from)).toEqual(["captain", "app"]);
    expect(sent.map(({ text }) => text).join("\n")).not.toContain("full text:");
    expect(sent[1]?.text).not.toContain("Merge it");
    db.close();
  });

  // A stop before the first turn puts the brief back
  // on the lane, and a Crewmate-tab line with files can then go out with it in one first prompt.
  // The brief keeps its own words, the line reads as the captain's, and the files stay hidden.
  it("reads a first prompt that carries the brief and a captain's line with files as both", () => {
    const { dir, transcripts } = setup();
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 + 30_000 });
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const inbox = new InboxStore(db, { now: () => T0 });
    const files =
      "[attached file: plan.md]\nThe Theme row sits under Layout.\n[truncated 0 more characters; full text: /temp/plan.md]";
    const wake: TypedWake = { facts: { kind: "crewmate-tab-line", words: TYPED, files } };
    const line = renderWake(wake);
    const filesAt = line.indexOf(`\n${files}`);
    inbox.enqueue("t1", BRIEF);
    const id = inbox.enqueue("t1", wake);
    tasks.turns.recordSteer("t1", {
      // As CrewSteer records it: the files block left out where it stood.
      text: line.slice(0, filesAt) + line.slice(filesAt + 1 + files.length),
      filesAt,
      actor: "captain",
      outcome: "recorded-held",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: id,
      words: replyWordsSpan(wake),
    });
    const first = laneTurnText(inbox.pending("t1", T0));
    expect(first).toContain(BRIEF);
    expect(first).toContain(files);
    // A first mate's message recorded later repeats the file's words: it reads only where it went.
    const repeat = "The Theme row sits under Layout.";
    tasks.turns.recordSteer("t1", {
      text: repeat,
      actor: "firstmate",
      outcome: "mid-turn",
      via: "tool",
      decision: null,
      cardId: null,
      inboxId: id + 1,
    });
    // The session read each: the first prompt with both lane rows, then the repeat.
    tasks.turns.notePromptRows("t1", [id - 1, id], inputNote(first, "id:u1"));
    tasks.turns.notePromptRows("t1", [id + 1], inputNote(repeat, "id:u41"));
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, first), claude.prompt(41, repeat)]),
    );
    const events = tasks.timeline("t1").filter((event) => event.kind === "steered");
    const lines = transcripts.of(task(), events, false).lines;
    expect(lines.map((line) => line.kind)).toEqual(["brief", "sent", "sent"]);
    expect(ofKind(lines, "brief")[0]?.text).toBe(BRIEF);
    const sent = ofKind(lines, "sent");
    expect(
      sent.map(({ id, from, text, queued }) => ({ id: id.split("#")[1], from, text, queued })),
    ).toEqual([
      { id: "u1", from: "captain", text: TYPED, queued: false },
      { id: "u41", from: "firstmate", text: repeat, queued: false },
    ]);
    expect(JSON.stringify(lines)).not.toContain("full text:");
    db.close();
  });

  // A first prompt whose captain's line no record
  // matches - its caption redacted another way in the record, or an earlier line beside a matched
  // one - still ends its brief before that line, so the line's files never read as the brief.
  it("ends a first prompt's brief before a captain's line no record matches, and keeps its files out", () => {
    const { dir, transcripts } = setup();
    const files = (name: string) =>
      `[attached file: ${name}]\nThe Theme row sits under Layout.\n[truncated 0 more characters; full text: /temp/${name}]`;
    const tab = (words: string, name: string): TypedWake => ({
      facts: { kind: "crewmate-tab-line", words, files: files(name) },
    });
    const reply = (words: string, name: string): TypedWake => ({
      facts: {
        kind: "thread-reply",
        card: { id: "card-t1-theme", title: "Where should the toggle go?", messageId: 3 },
        words,
        files: files(name),
      },
    });
    const recorded = (id: number, wake: TypedWake, text: string): TaskEvent => ({
      ...steer(id, 20, wake, "crewmate-tab"),
      text,
      data: { via: "crewmate-tab", outcome: "recorded-held" },
    });
    const unmatched = tab("Use the key", "one.md");
    const matched = tab(TYPED, "two.md");
    const matchedText = renderWake(matched);
    const at = matchedText.indexOf(`\n${files("two.md")}`);
    const cases = [
      // The record holds a caption its redaction wrote another way, so nothing matches.
      { prompt: [BRIEF, renderWake(unmatched)], events: [recorded(1, unmatched, "Use the [key]")] },
      { prompt: [BRIEF, renderWake(reply("Under Layout", "three.md"))], events: [] },
      // An earlier unmatched line sits between the brief and a matched one.
      {
        prompt: [BRIEF, renderWake(unmatched), matchedText],
        events: [
          recorded(1, unmatched, "Use the [key]"),
          {
            ...recorded(
              2,
              matched,
              matchedText.slice(0, at) + matchedText.slice(at + 1 + files("two.md").length),
            ),
            data: {
              via: "crewmate-tab",
              outcome: "recorded-held",
              filesAt: at,
              words: replyWordsSpan(matched),
            },
          },
        ],
      },
    ];
    for (const { prompt, events } of cases) {
      writeFileSync(join(dir, `${SESSION}.jsonl`), jsonl([claude.prompt(1, prompt.join("\n\n"))]));
      const lines = transcripts.of(task(), events, false).lines;
      expect(ofKind(lines, "brief").map(({ text }) => text)).toEqual([BRIEF]);
      expect(JSON.stringify(lines)).not.toContain("full text:");
      // Each recorded line reads as the captain's, the matched one by its typed words.
      const sent = ofKind(lines, "sent");
      expect(sent.map(({ from }) => from)).toEqual(events.map(() => "captain"));
      if (events.length === 2) expect(sent.map(({ text }) => text)).toContain(TYPED);
    }
  });

  // The brief the receipt served is found whole, a report it copied included, and what the turn
  // added after the lane's messages - its directions - is never read as a steer.
  it("reads the brief its receipt served whole, and matches steers only between it and the turn's directions", () => {
    const opening = renderWake(typedLine("x")).split("\n")[0] ?? "";
    const later = "Run the meter test once more";
    const tail = "\n\nBuild on it.";
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 });
    tasks.create({ id: "plan", title: "Plan the meter", prompt: "p", repoId: "r1" });
    // The report quotes the brief's own ending, and a captain message's opening.
    const spec = `The agreed spec, quoting "${opening}".${"A clause kept word for word. ".repeat(20)}${tail}`;
    tasks.turns.recordReport("plan", { text: spec });
    const report = tasks.timeline("plan").findLast((event) => event.kind === "report");
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const parts = [
      `${BRIEF}\nThe user's words, verbatim: "${opening}"\n\nIts report:\n`,
      { taskId: "plan", eventId: report?.id ?? 0, text: spec },
      tail,
    ];
    const row = 7;
    tasks.recordBrief("t1", parts, row);
    const brief = briefText(parts);
    expect(tasks.timeline("t1").find((event) => event.kind === "briefed")?.text).not.toContain(
      "A clause kept word for word.",
    );
    // The directions a turn carries repeat a later steer's words.
    const directions =
      renderDirections([
        {
          id: "d-meter",
          scope: "r1",
          scopeName: "theme",
          origin: "captain-turn",
          authority: "instruction",
          revision: 1,
          updatedAt: T0,
          text: `When asked, ${later}. Cite a captain's message by its opening, "${opening}".`,
        } as KnowledgeDirectionRow,
      ]) ?? "";
    expect(directions).toContain(later);
    // Each turn that serves the brief keeps how long the context it added after the lane was.
    const context = `\n\n${directions}`.length;
    const files =
      "[attached file: plan.md]\nThe Theme row sits under Layout.\n[truncated 0 more characters; full text: /temp/plan.md]";
    const line: TypedWake = { facts: { kind: "crewmate-tab-line", words: TYPED, files } };
    const rendered = renderWake(line);
    const filesAt = rendered.indexOf(`\n${files}`);
    const steered = { decision: null, cardId: null, inboxId: 0 } as const;
    // The Crewmate tab reads the task through the protocol, as the app does.
    const read = (prompts: Line[]) => {
      const { dir, transcripts } = setup();
      writeFileSync(join(dir, `${SESSION}.jsonl`), jsonl(prompts));
      const protocol = new TaskProtocol({
        tasks,
        repos: { get: () => undefined },
        cards: { listOpen: () => [], snapshot: () => [] },
        broadcastEvent: () => {},
        emit: () => {},
        now: () => T0,
        coalesceMs: 0,
        transcript: transcripts,
      });
      const lines = protocol.crewmate("t1").lines;
      protocol.dispose();
      return lines;
    };
    tasks.turns.recordSteer("t1", {
      ...steered,
      inboxId: row + 2,
      text: later,
      actor: "firstmate",
      outcome: "mid-turn",
      via: "tool",
    });
    tasks.turns.notePromptRows("t1", [row + 2], inputNote(later, "id:u31"));

    // An ordinary first prompt: the brief and the turn's directions, then the later steer. Sent
    // before receipts kept lengths, it reads as the brief alone, since its directions quote a
    // captain message's opening; with an attempt the session refused before it held it - no
    // directions - and the prompt it holds, each kept by its own rows' brief row, it reads whole.
    const ordinary = (shown: string) => {
      const lines = read([claude.prompt(1, `${brief}\n\n${directions}`), claude.prompt(31, later)]);
      expect(ofKind(lines, "brief").map(({ text }) => text)).toEqual([redactObserveText(shown)]);
      expect(ofKind(lines, "sent").map(({ from, text }) => ({ from, text }))).toEqual([
        { from: "firstmate", text: later },
      ]);
    };
    ordinary(brief);
    tasks.turns.notePromptContext("t1", [row], brief, 0);
    tasks.turns.notePromptContext("t1", [row], `${brief}\n\n${directions}`, context);
    ordinary(`${brief}\n\n${directions}`);
    // A later prompt that repeats the brief without its row keeps nothing.
    const kept = () => tasks.timeline("t1").find((event) => event.kind === "briefed")?.data;
    tasks.turns.notePromptContext("t1", [row + 1], `${brief}\n\n${later}`, 0);
    expect(Object.keys((kept()?.contexts ?? {}) as object)).toHaveLength(2);
    // Sent before receipts kept lengths with context that opens no captain's message: it reads whole.
    const plain = `${brief}\n\nThe meter counts every press.`;
    expect(ofKind(read([claude.prompt(1, plain)]), "brief").map(({ text }) => text)).toEqual([
      redactObserveText(plain),
    ]);

    // A first prompt the brief shares with a captain's line and its files, the later steer not
    // yet sent: the line reads as the captain's, and the steer is not read as sent.
    const recorded = rendered.slice(0, filesAt) + rendered.slice(filesAt + 1 + files.length);
    tasks.turns.recordSteer("t1", {
      ...steered,
      inboxId: row + 1,
      // As CrewSteer records it: the files block left out where it stood.
      text: recorded,
      filesAt,
      words: replyWordsSpan(line),
      actor: "captain",
      outcome: "recorded-held",
      via: "crewmate-tab",
    });
    // Sent before receipts kept lengths, each reads as the brief alone and claims no line, whatever
    // the clocks say: one whose context quotes the line's words, recorded only after it, and one
    // that carried the line and its file, stamped by a work computer's clock as before the line.
    for (const sent of [
      `${brief}\n\n${directions}\n\nAs quoted: ${recorded}`,
      `${brief}\n\n${rendered}`,
    ]) {
      const lines = read([claude.prompt(-5, sent)]);
      expect(ofKind(lines, "brief").map(({ text }) => text)).toEqual([redactObserveText(brief)]);
      expect(
        ofKind(lines, "sent").map(({ from, text, queued }) => ({ from, text, queued })),
      ).toEqual([{ from: "captain", text: TYPED, queued: true }]);
      expect(JSON.stringify(lines)).not.toContain("full text:");
    }
    // A first mate's message recorded later repeats the file's words: it reads only where it went.
    const repeat = "The Theme row sits under Layout.";
    tasks.turns.recordSteer("t1", {
      ...steered,
      inboxId: row + 3,
      text: repeat,
      actor: "firstmate",
      outcome: "mid-turn",
      via: "tool",
    });
    tasks.turns.notePromptRows("t1", [row + 3], inputNote(repeat, "id:u31"));
    const first = `${brief}\n\n${rendered}\n\n${directions}`;
    tasks.turns.notePromptContext("t1", [row, row + 1], first, context);
    tasks.turns.notePromptRows("t1", [row, row + 1], inputNote(first, "id:u1"));
    const lines = read([claude.prompt(1, first), claude.prompt(31, repeat)]);
    expect(ofKind(lines, "brief").map(({ text }) => text)).toEqual([
      redactObserveText(`${brief}\n\n${directions}`),
    ]);
    expect(ofKind(lines, "sent").map(({ from, text, queued }) => ({ from, text, queued }))).toEqual(
      [
        { from: "captain", text: TYPED, queued: false },
        { from: "firstmate", text: repeat, queued: false },
      ],
    );
    expect(ofKind(lines, "sent").find(({ from }) => from === "firstmate")?.id).not.toContain(
      "#sent",
    );
    expect(JSON.stringify(lines)).not.toContain("full text:");
    db.close();
  });

  it("shows what the session holds as the Claude client's own file and the app's copy of it stand in for each other", () => {
    // Wired as the app wires it (services.ts): the resolver reads the
    // client's own file while it holds more than the app's copy, else the
    // copy, which the host's clock and each turn's end bring up to it.
    const root = scratchDir("infinitary-crew-transcript-");
    const recordDirOf = (taskId: string) => join(root, taskId, "sessions");
    const configDir = join(root, "claude-store");
    const client = join(
      configDir,
      "projects",
      encodeClaudeProjectDir(WORKTREE),
      `${SESSION}.jsonl`,
    );
    mkdirSync(dirname(client), { recursive: true });
    const copy = new SessionRecordStore(recordDirOf("t1"));
    const resolve = createCrewmateTranscriptResolver({
      recordDirOf,
      backendOf: () => "claude",
      configDirOf: () => configDir,
    });
    const transcripts = new CrewTranscripts({
      recordDirOf,
      currentSession: (record) => resolve(record).path,
    });
    const record = {
      id: "t1",
      worktreeDir: WORKTREE,
      accountId: "claude-account",
      sessionFile: SESSION,
      deviceId: null,
    } as TaskRecord;
    const typed = steer(1, 4, typedLine(TYPED), "crewmate-tab");
    const queue = (seconds: number, operation: string, content?: string): Line => ({
      type: "queue-operation",
      operation,
      timestamp: iso(seconds),
      sessionId: SESSION,
      ...(content ? { content } : {}),
    });

    // The turn so far, which the tab opens on while the copy holds none of it.
    appendFileSync(
      client,
      jsonl([
        claude.prompt(1, BRIEF),
        claude.block(2, "m1", {
          type: "tool_use",
          id: "card1",
          name: `mcp__infinitary__${EMIT_CARD_TOOL_NAME}`,
          input: { id: "rivets", title: "Rivet count" },
        }),
        claude.result(3, "card1", "The card is up."),
      ]),
    );
    expect(kinds(transcripts.of(record, [], false).lines)).toEqual(["brief", "card"]);
    // The host's clock brings the copy up to the client's file.
    copy.mirror(SESSION, client);
    expect(kinds(transcripts.of(record, [], false).lines)).toEqual(["brief", "card"]);
    // The captain types a line; the client queues it.
    expect(transcripts.of(record, [typed], false).lines.at(-1)).toMatchObject({ queued: true });
    appendFileSync(client, jsonl([queue(5, "enqueue", typed.text)]));
    expect(transcripts.of(record, [typed], false).lines.at(-1)).toMatchObject({ queued: true });

    // The held step answers, the line rides in, the crewmate reports and its
    // turn ends, whose close brings the copy up - all before the next read.
    appendFileSync(
      client,
      jsonl([
        claude.block(6, "m2", {
          type: "tool_use",
          id: "plan1",
          name: `mcp__infinitary__${NOTE_PROGRESS_TOOL_NAME}`,
          input: { text: "Counted the port hatch." },
        }),
        queue(7, "remove", typed.text),
        {
          type: "attachment",
          sessionId: SESSION,
          uuid: "q1",
          timestamp: iso(7),
          attachment: { type: "queued_command", prompt: typed.text },
        },
        claude.result(7, "plan1", "Noted."),
        claude.block(8, "m3", {
          type: "tool_use",
          id: "report1",
          name: `mcp__infinitary__${REPORT_TOOL_NAME}`,
          input: { text: "Counted the starboard hatch too." },
        }),
        claude.result(9, "report1", "Reported."),
        claude.block(10, "m4", { type: "text", text: "done" }),
      ]),
    );
    copy.mirror(SESSION, client);
    const after = transcripts.of(record, [typed], false);
    expect(kinds(after.lines)).toEqual(["brief", "card", "plan", "sent", "report", "said"]);
    expect(ofKind(after.lines, "sent")).toEqual([
      expect.objectContaining({ from: "captain", text: TYPED, queued: false }),
    ]);
  });

  it("never reads a closed task's undelivered line as queued, and says where a turn was stopped", () => {
    const { dir, transcripts } = setup();
    writeFileSync(join(dir, `${SESSION}.jsonl`), jsonl([claude.prompt(1, BRIEF)]));
    const typed = steer(1, 5, typedLine(TYPED), "crewmate-tab");
    const stop: TaskEvent = {
      id: 2,
      taskId: "t1",
      at: T0 + 3_000,
      actor: "captain",
      kind: "interrupted",
      text: "interrupt requested",
      data: { mode: "interrupt", effect: "aborted-turn", via: "crewmate-tab" },
      ref: null,
      feed: false,
    };
    const { lines } = transcripts.of(task(), [stop, typed], true);
    expect(kinds(lines)).toEqual(["brief", "stopped", "sent"]);
    expect(lines[1]).toMatchObject({ kind: "stopped", by: "captain" });
    expect(lines[2]).toMatchObject({ kind: "sent", queued: false });
  });

  // INF-7521's approved plan, part 1: a line the captain sent with a picture
  // names it by its steer, so the tab can read it, never by where its copy lives.
  it("names the pictures the captain sent with a line by its steer", () => {
    const { dir, transcripts } = setup();
    const ref = {
      id: "5f0c2a8e-4b1d-4c3e-9a77-1d2e3f4a5b6c",
      kind: "image" as const,
      name: "spacing.png",
      mimeType: "image/png" as const,
      bytes: 70,
      sha256: "a".repeat(64),
      file: "0b6f9c1e-steer/1-5f0c2a8e.png",
    };
    const typed = steer(9, 2, typedLine(TYPED), "crewmate-tab");
    typed.data = { ...typed.data, pictures: [ref] };
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(3, typed.text)]),
    );
    const { lines } = transcripts.of(task(), [typed], false);
    expect(ofKind(lines, "sent")[0]?.sent).toEqual({
      owner: { kind: "steer", id: 9 },
      pictures: [{ id: ref.id, name: "spacing.png", mimeType: "image/png", bytes: 70 }],
    });
    expect(JSON.stringify(lines)).not.toContain(ref.file);
  });

  // INF-7521's approved plan, part 2: a reply the captain sent with a pasted
  // text shows their words and a row for the file, never the preview the
  // crewmate read after them; its steer's span ends where their words end.
  it("shows a reply that sent a pasted text as their words and a file row", () => {
    const { dir, transcripts } = setup();
    const said = "Here is the log";
    const preview = "2026-11-29 12:00:07 vite: transformed module src/renderer/page0.tsx in 40 ms";
    const wake: TypedWake = {
      facts: {
        kind: "thread-reply",
        card: { id: "card-build", title: "Which step of the build is slow" },
        words: `${said}\n\n${preview}`,
      },
    };
    const reply = steer(4, 2, wake, "thread");
    const span = reply.data?.words as { from: number; to: number };
    reply.data = {
      ...reply.data,
      words: { from: span.from, to: span.from + said.length },
      files: [{ name: "pasted-text.txt", bytes: 4712, pasted: true }],
    };
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([claude.prompt(1, BRIEF), claude.prompt(3, reply.text)]),
    );
    const [line] = ofKind(transcripts.of(task(), [reply], false).lines, "sent");
    // A view draws `words` and the row; an older one reads `text`, which names the file.
    expect(line).toMatchObject({
      from: "captain",
      words: said,
      text: `${said}\n[attached pasted-text.txt]`,
      files: [{ name: "pasted-text.txt", bytes: 4712, pasted: true }],
    });
    expect(JSON.stringify(line)).not.toContain(preview);
  });

  it("leaves out the client's own interrupt notice, and reads a line sent again as its sender's", () => {
    const { dir, transcripts } = setup();
    const typed = steer(1, 2, typedLine(TYPED), "crewmate-tab");
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        claude.prompt(3, typed.text),
        claude.prompt(4, "[Request interrupted by user]"),
        // The turn's end took the line back and sent it as the next turn.
        claude.prompt(5, typed.text),
      ]),
    );
    const { lines } = transcripts.of(task(), [typed], false);
    expect(kinds(lines)).toEqual(["brief", "sent", "sent"]);
    expect(ofKind(lines, "sent").map(({ from, text }) => ({ from, text }))).toEqual([
      { from: "captain", text: TYPED },
      { from: "captain", text: TYPED },
    ]);
  });

  it("redacts what it shows and leaves out the crewmate's system prompt", () => {
    const { dir, transcripts } = setup();
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, "You are a crewmate: a background worker aboard Firstmate 3000. ..."),
        claude.block(2, "m1", { type: "text", text: "The key is sk-ant-abcdefghijklmnop." }),
      ]),
    );
    const text = JSON.stringify(transcripts.of(task(), [], false).lines);
    expect(text).toContain("[system prompt redacted]");
    expect(text).not.toContain("sk-ant-abcdefghijklmnop");
  });

  it("shows a picture a call's result holds by its ref, read only when asked", () => {
    const { dir, transcripts } = setup();
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        claude.block(2, "m1", {
          type: "tool_use",
          id: "cap1",
          name: "mcp__infinitary__browser_capture",
          input: { name: "settings-dark" },
        }),
        claude.result(3, "cap1", [
          { type: "text", text: "Saved settings-dark.png" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
          },
        ]),
      ]),
    );
    const { lines } = transcripts.of(task(), [], false);
    const capture = ofKind(lines, "tool")[0];
    expect(capture).toMatchObject({ name: "browser_capture", target: "settings-dark" });
    const picture = capture?.result?.pictures[0];
    expect(picture?.mimeType).toBe("image/png");
    // The transcript names the picture; its bytes never ride it.
    expect(JSON.stringify(lines)).not.toContain("iVBORw0KGgo=");
    expect(picture && transcripts.picture(task(), picture.ref)).toEqual({
      mimeType: "image/png",
      data: "iVBORw0KGgo=",
    });
    expect(transcripts.picture(task(), "elsewhere.jsonl#x#1")).toBeNull();
  });

  it("names a task command by what it was asked to do, never by what the crewmate typed into a page", () => {
    const { dir, transcripts } = setup();
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      jsonl([
        claude.prompt(1, BRIEF),
        claude.block(2, "m1", {
          type: "tool_use",
          id: "fill1",
          name: "Bash",
          input: { command: "infinitary-browser-axi fill @g1:e2 'Sam Lee, 12 Mar 1988'" },
        }),
        claude.result(3, "fill1", [{ type: "text", text: "page:\n  title: Passenger" }]),
        claude.block(4, "m2", {
          type: "tool_use",
          id: "ls1",
          name: "Bash",
          input: { command: "ls -la src" },
        }),
      ]),
    );
    const calls = ofKind(transcripts.of(task(), [], false).lines, "tool");
    expect(calls.map(({ name, target }) => ({ name, target }))).toEqual([
      { name: "Bash", target: "infinitary-browser-axi fill" },
      { name: "Bash", target: "ls -la src" },
    ]);
    expect(JSON.stringify(calls)).not.toContain("Sam Lee");
  });

  // Intent: the captain's choice that the Crewmate tab re-reads its lines only when the
  // transcript changed: a read naming the revision it holds carries no lines until one moves.
  it("answers a read naming the revision it holds with no lines until the session moves", () => {
    const { dir, transcripts } = setup();
    const db = freshDatabase();
    seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 });
    tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
    const file = join(dir, `${SESSION}.jsonl`);
    writeFileSync(file, jsonl([claude.prompt(1, BRIEF)]));
    const protocol = new TaskProtocol({
      tasks,
      repos: { get: () => undefined },
      cards: { listOpen: () => [], snapshot: () => [] },
      broadcastEvent: () => {},
      emit: () => {},
      now: () => T0,
      coalesceMs: 0,
      transcript: transcripts,
    });
    const whole = protocol.crewmateRead("t1");
    expect("lines" in whole && kinds(whole.lines)).toEqual(["brief"]);
    expect(protocol.crewmateRead("t1", whole.revision)).toEqual({
      taskId: "t1",
      revision: whole.revision,
      unchanged: true,
    });
    appendFileSync(
      file,
      jsonl([claude.block(2, "m1", { type: "text", text: "I'll read the Settings code first." })]),
    );
    const moved = protocol.crewmateRead("t1", whole.revision);
    expect("lines" in moved && kinds(moved.lines)).toEqual(["brief", "said"]);
    expect(moved.revision).not.toBe(whole.revision);
    protocol.dispose();
  });

  it("names the app's own tools it draws as blocks by the names the tools give themselves", () => {
    expect(CREW_BLOCK_TOOLS).toEqual({
      plan: NOTE_PROGRESS_TOOL_NAME,
      report: REPORT_TOOL_NAME,
      card: EMIT_CARD_TOOL_NAME,
      change: OPEN_CHANGE_TOOL_NAME,
    });
  });
});

describe("a diff drawn from an edit's own arguments", () => {
  it("keeps two lines of what it kept around what it took out and put in", () => {
    const before = ["a", "b", "c", "old", "d", "e", "f"].join("\n");
    const after = ["a", "b", "c", "new one", "new two", "d", "e", "f"].join("\n");
    expect(diffOf("Edit", { file_path: "x", old_string: before, new_string: after })).toEqual({
      added: 2,
      removed: 1,
      more: 0,
      lines: [
        { kind: "context", text: "b" },
        { kind: "context", text: "c" },
        { kind: "removed", text: "old" },
        { kind: "added", text: "new one" },
        { kind: "added", text: "new two" },
        { kind: "context", text: "d" },
        { kind: "context", text: "e" },
      ],
    });
  });

  it("reads several edits as hunks apart, a Pi edit's own words, and a new file as its lines", () => {
    const multi = diffOf("MultiEdit", {
      file_path: "x",
      edits: [
        { old_string: "one", new_string: "1" },
        { old_string: "two", new_string: "2" },
      ],
    });
    expect(multi?.lines.map((line) => line.kind)).toEqual([
      "removed",
      "added",
      "gap",
      "removed",
      "added",
    ]);
    expect(diffOf("edit", { path: "x", edits: [{ oldText: "a", newText: "b" }] })).toMatchObject({
      added: 1,
      removed: 1,
    });
    expect(diffOf("Write", { file_path: "x", content: "line 1\nline 2\n" })).toMatchObject({
      added: 2,
      removed: 0,
    });
    expect(diffOf("Read", { file_path: "x" })).toBeUndefined();
  });

  it("bounds a long one and counts what it left out", () => {
    const content = Array.from({ length: 100 }, (_, index) => `line ${index}`).join("\n");
    const diff = diffOf("Write", { file_path: "x", content });
    expect(diff?.lines).toHaveLength(80);
    expect(diff?.more).toBe(20);
    expect(diff?.added).toBe(100);
  });
});

describe("what a crewmate is writing now", () => {
  it("holds the words since its last call, and lets them go when the session has them", () => {
    const live = new CrewLiveText();
    live.apply({ type: "assistant_delta", taskId: "t1", text: "Opening the " });
    live.apply({ type: "assistant_delta", taskId: "t1", text: "pull request" });
    expect(live.read("t1", 5)).toEqual({
      taskId: "t1",
      text: "Opening the pull request",
      since: 5,
    });
    live.apply({ type: "tool_start", taskId: "t1", callId: "c1", toolName: "open_change" });
    expect(live.read("t1", 5).text).toBe("");
    live.apply({ type: "assistant_delta", taskId: "t1", text: "token sk-ant-abcdefghijklmnop" });
    expect(live.read("t1", null).text).not.toContain("sk-ant-abcdefghijklmnop");
    live.apply({ type: "turn_end", taskId: "t1" });
    expect(live.read("t1", null)).toEqual({ taskId: "t1", text: "", since: null });
  });
});
