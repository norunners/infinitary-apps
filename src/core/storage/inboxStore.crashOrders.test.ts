/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"), as a bounded check over every order of run ends: a task
 * lane is held exactly when its turn was running at two unexpected ends in
 * a row, with no stop in order and no turn of its own ending between them,
 * wherever the turn ran (this app, or a computer that runs work); an end
 * that finds the lane idle neither counts nor, unless it is the app's own
 * stop in order, starts the count again; another lane with no running turn
 * is never held.
 */
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "./inboxStore";

const ENDS = ["app-crash", "app-stop", "computer-crash", "computer-stop"] as const;
/** One run end with the lane's turn running or not, or a turn of the lane's own that ended. */
type Step = { end: (typeof ENDS)[number]; running: boolean } | { end: "answered" };
const STEPS: Step[] = [
  ...ENDS.flatMap((end) => [
    { end, running: true },
    { end, running: false },
  ]),
  { end: "answered" },
];
const BOUND = 4;

/** Every sequence of steps up to `BOUND` long. */
function* orders(prefix: Step[] = []): Generator<Step[]> {
  yield prefix;
  if (prefix.length === BOUND) return;
  for (const step of STEPS) yield* orders([...prefix, step]);
}

const named = (order: readonly Step[]) =>
  order
    .map((step) =>
      step.end === "answered" ? step.end : `${step.end}(${step.running ? "running" : "idle"})`,
    )
    .join(" > ") || "(none)";

/** The rule as the plan words it, worked out apart from the store. */
function heldAfter(order: readonly Step[]): boolean {
  let inARow = 0;
  for (const step of order) {
    if (step.end === "answered" || step.end === "app-stop") inARow = 0;
    else if (step.running) inARow = step.end.endsWith("crash") ? inARow + 1 : 0;
    if (inARow === 2) return true;
  }
  return false;
}

/** The store's verdict, driving it through the same order on one database. */
function storeHeldAfter(order: readonly Step[]): { held: boolean; idleHeld: boolean } {
  const db = freshDatabase();
  let inbox = new InboxStore(db);
  const id = inbox.enqueue("task-1", "Run the release checklist");
  inbox.enqueue("task-2", "Update the changelog");
  for (const step of order) {
    if (inbox.stuck("task-1")) break;
    if (step.end === "answered") {
      // A turn of the lane's own ended with the app up while this row waits.
      inbox.answered("task-1");
      continue;
    }
    if (step.running) inbox.markDelivered([id]);
    const unexpected = step.end.endsWith("crash");
    if (step.end.startsWith("app")) {
      inbox = new InboxStore(db);
      inbox.resetInFlight([], { unexpected });
    } else {
      // That computer's end cuts only the turn it ran.
      inbox.releaseCut(step.running ? [id] : [], { unexpected });
    }
  }
  const held = inbox.stuck("task-1")?.crashes !== undefined;
  const idleHeld = inbox.stuck("task-2") !== undefined;
  db.close();
  return { held, idleHeld };
}

describe("the crash breaker over every order of run ends", () => {
  it(`holds a lane exactly after two unexpected ends in a row under its turn, over every order up to ${BOUND} steps`, () => {
    const wrong: string[] = [];
    let cases = 0;
    for (const order of orders()) {
      cases += 1;
      const { held, idleHeld } = storeHeldAfter(order);
      if (held !== heldAfter(order) || idleHeld) wrong.push(named(order));
    }
    expect(cases).toBe(7381);
    expect(wrong).toEqual([]);
  });
});
