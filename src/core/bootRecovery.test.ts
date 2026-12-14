import type { FmEvent } from "@shared/events";
import { describe, expect, it } from "vitest";
import { interruptedJobNote, recoverAtBoot } from "./bootRecovery";
import { PANELS_SAFE_MODE_NOTE } from "./personal/panelLines";
import { openInMemoryDatabase } from "./storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore, SUPERVISION_RECIPIENT } from "./storage/inboxStore";

/**
 * Boot recovery (src/core/bootRecovery.ts), held at the unit layer when the
 * app wiring was split into its owners (INF-2625's plan): the one line a
 * stranded job that wakes nobody gets (WI-13), owned here word for word, and
 * the order boot says and sweeps what the last launch left.
 */

const titles: Record<string, string> = { "task-1": "Fix the login page" };
const titleOf = (taskId: string) => titles[taskId];

describe("interruptedJobNote", () => {
  it("says the first mate's job was stopped when the app quit, as a line with no task", () => {
    expect(
      interruptedJobNote(
        { ownerId: "firstmate", command: "pnpm test", interrupted: "quit" },
        titleOf,
      ),
    ).toEqual({
      type: "firstmate_note",
      text: 'Your first mate\'s background job "pnpm test" was stopped when the app quit.',
    });
  });

  it("names a crewmate's task by its title and puts the line on that task", () => {
    expect(
      interruptedJobNote(
        { ownerId: "task-1", command: "pnpm build", interrupted: "crash" },
        titleOf,
      ),
    ).toEqual({
      type: "firstmate_note",
      text: '"Fix the login page"\'s background job "pnpm build" was running when the app quit unexpectedly. It may have kept running, even to the end.',
      taskId: "task-1",
    });
  });

  it("names a task with no title by its id, and only the command's first 80 characters", () => {
    const command = `node ${"x".repeat(200)}`;
    const note = interruptedJobNote({ ownerId: "task-9", command, interrupted: "quit" }, titleOf);
    expect(note.text).toBe(
      `"task-9"'s background job "${command.slice(0, 80)}" was stopped when the app quit.`,
    );
    expect(note.taskId).toBe("task-9");
  });
});

/** A boot with the crew's sweeps recorded in the order they ran. */
function boot(options: { enteredSafeMode: boolean }) {
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db, { now: () => 5_000 });
  const happened: string[] = [];
  const events: FmEvent[] = [];
  return {
    inbox,
    happened,
    events,
    run: () =>
      recoverAtBoot({
        enteredSafeMode: options.enteredSafeMode,
        jobs: { recover: () => void happened.push("job ends") },
        supervisor: {
          reconcileCutOffs: () => void happened.push("cut-offs"),
          watch: {
            announceCarryOn: () => void happened.push("carry-on"),
            sweepInbox: async (now) => void happened.push(`inbox sweep at ${now}`),
            reconcileIdle: (now) => void happened.push(`idle sweep at ${now}`),
          },
          turns: { tellCrashHolds: () => void happened.push("crash holds") },
        },
        inbox,
        now: () => 5_000,
        broadcastEvent: (event) => {
          events.push(event);
          happened.push(`line: ${event.type === "firstmate_note" ? event.text : event.type}`);
        },
      }),
  };
}

describe("recoverAtBoot", () => {
  it("says safe mode, tells the job ends the last run left, then hears cut-offs before the sweeps", () => {
    const { happened, run } = boot({ enteredSafeMode: true });
    run();
    // A crewmate's job end must be on its lane before the inbox sweep delivers it.
    expect(happened).toEqual([
      `line: ${PANELS_SAFE_MODE_NOTE}`,
      "job ends",
      "cut-offs",
      "carry-on",
      "crash holds",
      "inbox sweep at 5000",
      "idle sweep at 5000",
    ]);
  });

  it("says nothing of safe mode on a launch that did not enter it", () => {
    const { events, happened, run } = boot({ enteredSafeMode: false });
    run();
    expect(events).toEqual([]);
    expect(happened).toEqual([
      "job ends",
      "cut-offs",
      "carry-on",
      "crash holds",
      "inbox sweep at 5000",
      "idle sweep at 5000",
    ]);
  });

  it("hands wakes parked on the retired supervision lane to the first mate", () => {
    const { inbox, run } = boot({ enteredSafeMode: false });
    const first = inbox.enqueue(SUPERVISION_RECIPIENT, "a crewmate reported");
    const second = inbox.enqueue(SUPERVISION_RECIPIENT, "a check finished");
    const own = inbox.enqueue(FIRSTMATE_RECIPIENT, "the captain asked");
    run();
    expect(inbox.allFor(SUPERVISION_RECIPIENT)).toEqual([]);
    expect(
      inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .map((row) => row.id)
        .sort((a, b) => a - b),
    ).toEqual([first, second, own].sort((a, b) => a - b));
  });
});
