import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CrewTranscript,
  type CrewTranscriptRead,
  transcriptAfter,
  transcriptHeld,
  transcriptTail,
} from "@shared/crewTranscript";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import { seedProject } from "../workspace/seedProject";
import { CrewTranscripts, inputNote } from "./crewTranscript";
import { TAILS_KEPT } from "./crewTranscriptTails";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";

/**
 * Intent (INF-10325 part transcript-tails, the outside request #356): a
 * working crewmate's new line costs a view about its own bytes, so a read
 * naming a revision the home keeps is answered with the lines from the
 * first one that moved. The rule it must keep, from the plan: the held
 * transcript with the new lines applied equals the whole transcript.
 *
 * The cut (`CREW_TRANSCRIPT_LINES_MAX`, 10,000 lines) moves which lines a
 * transcript carries; a session that long would make each case slow, so a
 * case may lower it to reach the cut moving with a few dozen lines.
 */
const cut = vi.hoisted(() => ({ max: undefined as number | undefined }));
vi.mock("@shared/crewTranscript", async (importOriginal) => {
  const real = await importOriginal<typeof import("@shared/crewTranscript")>();
  return {
    ...real,
    get CREW_TRANSCRIPT_LINES_MAX() {
      return cut.max ?? real.CREW_TRANSCRIPT_LINES_MAX;
    },
  };
});

type Line = Record<string, unknown>;

const WORKTREE = "/work/theme-toggle";
const SEEDS = Number(process.env.TAILS_SEEDS ?? 120);
const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

/** A small deterministic PRNG, so a failure names its seed. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The lines a Claude client writes: one per content block, a result inside a user line. */
const claude = {
  prompt: (session: string, seconds: number, text: string): Line => ({
    type: "user",
    sessionId: session,
    uuid: `u${seconds}`,
    timestamp: iso(seconds),
    message: { role: "user", content: text },
  }),
  block: (session: string, seconds: number, message: string, block: Line): Line => ({
    type: "assistant",
    sessionId: session,
    isSidechain: false,
    uuid: `a${seconds}`,
    timestamp: iso(seconds),
    message: { id: message, role: "assistant", content: [block] },
  }),
  result: (
    session: string,
    seconds: number,
    toolUseId: string,
    content: string,
    isError: boolean,
  ): Line => ({
    type: "user",
    sessionId: session,
    uuid: `r${seconds}`,
    timestamp: iso(seconds),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content, is_error: isError }],
    },
  }),
};

const SAID = [
  "I'll read the Settings code first.",
  "The toggle belongs under Appearance.",
  "Tests pass; checking the keyboard path next.",
];
const CALLS: { name: string; input: (n: number) => Line }[] = [
  { name: "Read", input: (n) => ({ file_path: `${WORKTREE}/src/settings/Part${n}.tsx` }) },
  { name: "Bash", input: (n) => ({ command: `pnpm test part${n}`, description: "Run the tests" }) },
  {
    name: "Edit",
    input: (n) => ({
      file_path: `${WORKTREE}/src/settings/Part${n}.tsx`,
      old_string: `const theme${n} = "light";`,
      new_string: `const theme${n} = readTheme();`,
    }),
  },
];

const typed = (words: string): TypedWake => ({ facts: { kind: "crewmate-tab-line", words } });

/**
 * One crewmate's task with real record and sessions: each step does what a
 * working crewmate or the captain does, and the home answers reads through
 * the real `TaskProtocol` and session reader.
 */
function crewmate(random: () => number) {
  const root = scratchDir("infinitary-crew-tails-");
  const dir = join(root, "t1", "sessions");
  mkdirSync(dir, { recursive: true });
  const db = freshDatabase();
  seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
  let clock = T0;
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => clock });
  tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => clock,
    coalesceMs: 0,
    transcript: new CrewTranscripts({ recordDirOf: (taskId) => join(root, taskId, "sessions") }),
  });
  let seconds = 1;
  let session = "5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b10";
  let sessions = 0;
  const file = () => join(dir, `${session}.jsonl`);
  const write = (line: Line) => appendFileSync(file(), `${JSON.stringify(line)}\n`);
  const pending: string[] = [];
  const steers: { inbox: number; prompt: string }[] = [];
  let inbox = 0;
  writeFileSync(
    file(),
    `${JSON.stringify(claude.prompt(session, seconds, "Goal: add a Theme toggle."))}\n`,
  );

  const step = () => {
    seconds += 1;
    clock = T0 + seconds * 1000;
    const roll = random();
    if (roll < 0.3) {
      write(
        claude.block(session, seconds, `m${seconds}`, {
          type: "text",
          text: SAID[seconds % SAID.length],
        }),
      );
    } else if (roll < 0.5) {
      const call = CALLS[Math.floor(random() * CALLS.length)] as (typeof CALLS)[number];
      const id = `call${seconds}`;
      write(
        claude.block(session, seconds, `m${seconds}`, {
          type: "tool_use",
          id,
          name: call.name,
          input: call.input(seconds),
        }),
      );
      pending.push(id);
    } else if (roll < 0.7 && pending.length > 0) {
      // A call answers, perhaps not the newest: its line, earlier in the transcript, moves.
      const id = pending.splice(Math.floor(random() * pending.length), 1)[0] as string;
      write(claude.result(session, seconds, id, `line one of ${id}\nline two`, random() < 0.2));
    } else if (roll < 0.8) {
      // The captain types a line in the tab: it waits at the end until the session reads it.
      inbox += 1;
      const prompt = renderWake(typed(`Keep step ${seconds} reachable with Tab`));
      tasks.turns.recordSteer("t1", {
        text: prompt,
        actor: "captain",
        outcome: "mid-turn",
        via: "crewmate-tab",
        decision: null,
        cardId: null,
        inboxId: inbox,
        words: replyWordsSpan(typed(`Keep step ${seconds} reachable with Tab`)),
      });
      steers.push({ inbox, prompt });
    } else if (roll < 0.9 && steers.length > 0) {
      // The session reads the oldest waiting line: it leaves the end for its place.
      const { inbox: row, prompt } = steers.shift() as { inbox: number; prompt: string };
      write(claude.prompt(session, seconds, prompt));
      tasks.turns.notePromptRows("t1", [row], inputNote(prompt, `id:u${seconds}`));
    } else if (roll < 0.95 && sessions < 2) {
      // A new session takes over, as after a restart.
      sessions += 1;
      session = `5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b1${sessions}`;
      pending.length = 0;
      writeFileSync(
        file(),
        `${JSON.stringify(claude.prompt(session, seconds, "Continue the task."))}\n`,
      );
    } else {
      write(
        claude.block(session, seconds, `m${seconds}`, {
          type: "text",
          text: `Done with step ${seconds}.`,
        }),
      );
    }
  };
  const read = (held?: string, takesTails = true): CrewTranscriptRead =>
    protocol.crewmateRead("t1", held, takesTails);
  const done = () => {
    protocol.dispose();
    db.close();
  };
  return { step, read, done };
}

/** A reader's copy, so applying an answer can never reach what the home built. */
const copy = (transcript: CrewTranscript): CrewTranscript => structuredClone(transcript);

describe("the Crewmate tab's tails (crewmate-transcript-tails)", () => {
  it("the held transcript with the new lines applied equals the whole transcript, for 120 seeded crewmates", () => {
    let tails = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed);
      cut.max = seed % 4 === 0 ? 5 + Math.floor(random() * 20) : undefined;
      const task = crewmate(random);
      const seen: CrewTranscript[] = [copy(task.read() as CrewTranscript)];
      for (let step = 0; step < 40; step += 1) {
        task.step();
        // A reader holds the newest it saw, or one a few behind, past what the home keeps too.
        const back = random() < 0.6 ? 0 : Math.floor(random() * (TAILS_KEPT + 3));
        const held = seen[Math.max(0, seen.length - 1 - back)] as CrewTranscript;
        const answer = task.read(held.revision);
        const whole = task.read();
        if (transcriptTail(answer)) tails += 1;
        const applied = transcriptAfter(copy(held), structuredClone(answer));
        expect(applied, `seed ${seed} step ${step}`).toEqual(whole);
        if (!transcriptHeld(answer)) seen.push(copy(whole as CrewTranscript));
      }
      task.done();
    }
    cut.max = undefined;
    // The rule is only checked on tails the home sent.
    expect(tails).toBeGreaterThan(SEEDS * 20);
  });

  it("answers a new line at the end of a 1,000-line transcript with that line alone", () => {
    const task = crewmate(rng(7));
    let held = task.read() as CrewTranscript;
    while (held.lines.length < 1_000) {
      for (let step = 0; step < 100; step += 1) task.step();
      held = task.read() as CrewTranscript;
    }
    // A new sentence from the crewmate, which moves no earlier line.
    let answer: CrewTranscriptRead;
    let whole: CrewTranscript;
    for (;;) {
      task.step();
      answer = task.read(held.revision);
      whole = task.read() as CrewTranscript;
      if (transcriptTail(answer) && answer.from === held.lines.length) break;
      held = whole;
    }
    expect(answer.lines).toEqual(whole.lines.slice(held.lines.length));
    // Beside the line itself the answer carries only the two revisions and a few numbers.
    const beside = JSON.stringify(answer).length - JSON.stringify(answer.lines).length;
    expect(beside).toBeLessThan(answer.base.length + answer.revision.length + 100);
    expect(JSON.stringify(answer).length).toBeLessThan(JSON.stringify(whole).length / 50);
    task.done();
  });

  // The review of this change: the window or a view re-reads on each of the crewmate's calls,
  // so it can keep several transcripts while the phone waits a second to read again.
  it("still answers a reader a few transcripts behind a faster one with a tail", () => {
    const task = crewmate(rng(11));
    const lagging = task.read() as CrewTranscript;
    for (let read = 0; read < 8; read += 1) {
      task.step();
      task.read((task.read() as CrewTranscript).revision);
    }
    const answer = task.read(lagging.revision);
    expect(transcriptTail(answer)).toBe(true);
    expect(transcriptAfter(copy(lagging), structuredClone(answer))).toEqual(task.read());
    task.done();
  });

  it("sends the whole transcript to a reader that does not take tails", () => {
    const task = crewmate(rng(3));
    const held = task.read() as CrewTranscript;
    task.step();
    task.step();
    const answer = task.read(held.revision, false);
    expect(transcriptTail(answer) || transcriptHeld(answer)).toBe(false);
    expect(answer).toEqual(task.read());
    task.done();
  });
});
