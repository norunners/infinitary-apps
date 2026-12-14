import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CrewTranscript, transcriptTail } from "@shared/crewTranscript";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CoreServices } from "../coreServices";
import { createCoreDispatcher } from "../dispatcher";
import { CrewTranscripts } from "../tasks/crewTranscript";
import { TaskProtocol } from "../tasks/taskProtocol";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";

/**
 * Intent (INF-10325 part transcript-tails, #356): the home answers a moved
 * transcript with only the lines from the first one that moved to a reader
 * that applies them - its own window, or a paired view or phone whose hello
 * lists `crewmate-transcript-tails` - and a reader whose hello lacks it gets
 * the whole transcript.
 */
const SESSION = "5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b10";
const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const line = (seconds: number, text: string) =>
  `${JSON.stringify({
    type: "assistant",
    sessionId: SESSION,
    isSidechain: false,
    uuid: `a${seconds}`,
    timestamp: new Date(T0 + seconds * 1000).toISOString(),
    message: { id: `m${seconds}`, role: "assistant", content: [{ type: "text", text }] },
  })}\n`;

function home() {
  const root = scratchDir("infinitary-crew-tails-dispatch-");
  const dir = join(root, "t1", "sessions");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${SESSION}.jsonl`);
  writeFileSync(file, line(1, "I'll read the Settings code first."));
  const db = freshDatabase();
  seedProject(db, {
    id: "r1",
    name: "theme",
    path: "/work/theme",
    delivery: "direct-pr",
    addedAt: 1,
  });
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => T0 });
  tasks.create({ id: "t1", title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
  const taskProtocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => T0,
    coalesceMs: 0,
    transcript: new CrewTranscripts({ recordDirOf: (taskId) => join(root, taskId, "sessions") }),
  });
  const dispatch = createCoreDispatcher({
    services: { taskProtocol } as unknown as CoreServices,
    host: { app: { version: "1.0.0", platform: "darwin" } } as never,
    emit: () => {},
  });
  return {
    dispatch,
    grow: (seconds: number) => appendFileSync(file, line(seconds, `Step ${seconds} done.`)),
    done: () => {
      taskProtocol.dispose();
      db.close();
    },
  };
}

describe("the Crewmate tab's read by reader", () => {
  it.each([
    ["this computer's window", true, undefined],
    ["a view whose hello lists the change", true, ["crewmate-transcript-tails"]],
    ["a view whose hello lacks it", false, ["crewmate-transcript-held"]],
  ] as const)("answers %s a moved transcript as a tail: %s", async (_who, tail, changes) => {
    const { dispatch, grow, done } = home();
    const actor =
      changes === undefined
        ? undefined
        : { kind: "captain" as const, view: "mac-view", viewChanges: [...changes] };
    const held = (await dispatch("inf:tasks:crewmate", ["t1"], actor)) as CrewTranscript;
    grow(2);
    const answer = await dispatch("inf:tasks:crewmate", ["t1", held.revision], actor);
    const whole = (await dispatch("inf:tasks:crewmate", ["t1"], actor)) as CrewTranscript;
    expect(transcriptTail(answer)).toBe(tail);
    if (transcriptTail(answer)) expect(answer.lines).toEqual(whole.lines.slice(held.lines.length));
    else expect(answer).toEqual(whole);
    done();
  });
});
