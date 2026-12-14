import type { Card } from "@shared/cards";
import type Database from "better-sqlite3";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { CardStore } from "../storage/cardStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CardService } from "./cardService";

/** Each statement the connection prepares, and the column names of every row the reads return. */
function watched(db: Database.Database) {
  const seen = { prepares: 0, columns: [] as string[][] };
  const prepare = db.prepare.bind(db);
  db.prepare = ((source: string) => {
    seen.prepares += 1;
    const statement = prepare(source);
    const get = statement.get.bind(statement);
    statement.get = ((...args: unknown[]) => {
      const row = get(...args);
      if (row && typeof row === "object") seen.columns.push(Object.keys(row));
      return row;
    }) as typeof statement.get;
    return statement;
  }) as typeof db.prepare;
  return seen;
}

function answerCard(taskId: string, note: boolean): Card {
  return {
    id: `card-${taskId}-answer`,
    taskId,
    author: "crewmate",
    title: "The launch window is ready",
    body: "<p>The launch window opens Tuesday; the review is in the details.</p>",
    meta: "crew",
    status: "ready",
    priority: 10,
    createdAt: Date.now(),
    actions: note ? [] : [{ id: "go", label: "Go ahead", default: true }],
    ...(note ? { answering: true } : {}),
  };
}

// INF-10903 measured the presentation refresh, which asks this of every
// started answer task each time it runs, preparing its read anew on every
// call and reading and parsing the newest card whole, body included, even
// when that card is a decision and not a saved answer note.
it("decides a started answer task's saved note from the card's state alone, and reads only a note whole", () => {
  const db = freshDatabase();
  const seen = watched(db);
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: "launch",
    title: "Explain the launch window",
    status: "idle",
    shape: { kind: "research", deliverable: "answer" },
  });
  const store = new CardStore(db);
  const service = new CardService({
    now: Date.now,
    tasks,
    cardStore: store,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    captainResponded: () => {},
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  try {
    store.upsert(answerCard("launch", false));
    expect(service.answerNoteForTask("launch")).toBeUndefined();
    seen.prepares = 0;
    seen.columns = [];
    expect(service.answerNoteForTask("launch")).toBeUndefined();
    expect(seen.prepares).toBe(0);
    expect(seen.columns.filter((columns) => columns.includes("body"))).toEqual([]);

    store.upsert(answerCard("launch", true));
    expect(service.answerNoteForTask("launch")).toEqual(store.get("card-launch-answer"));
    expect(service.answerNoteForTask("launch")?.body).toBe(
      "<p>The launch window opens Tuesday; the review is in the details.</p>",
    );
  } finally {
    service.dispose();
    db.close();
  }
});
