import type { CardAction } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import type { CardService } from "./cardService";

/**
 * The rule behind quiet revisions (INF-11335), checked on the real card
 * service over every order of up to `STEPS` events - the first mate's
 * revisions, lines and unchanged writes, the captain's questions, sightings
 * and putting the card aside - after each event: a decision's update reads as
 * seen only when the captain saw it, or when every update after one they saw
 * left the decision's title, question, choices and subject as they were with
 * nobody but the app writing in the thread between; and a card put aside
 * stays aside only through such revisions, while its author writing it again
 * unchanged brings it back.
 */

const STEPS = 4;
const EVENTS = [
  "recheck",
  "choices",
  "question",
  "line",
  "ask",
  "see",
  "aside",
  "end",
  "raise",
] as const;
type Event = (typeof EVENTS)[number];

const title = "Review of the export fix: one finding left";
const question = (legend: string) =>
  `<fieldset><legend>${legend}</legend><label><input type="radio" name="finding" value="fix"> Fix it before merging</label><label><input type="radio" name="finding" value="later"> File it for later</label></fieldset>`;
const send = { id: "send", label: "Send choice", default: true };
const merge = { id: "merge-anyway", label: "Merge with the finding" };

/**
 * What the rule says the card reads as after each event, worked out from the
 * rule alone; `lines`, whether someone other than the app wrote in the thread
 * since the current update. The captain sees no card they put aside, and the
 * close-out after the author's line releases that line as an update of its
 * own (docs/card-evidence.md), which the line before it keeps from being
 * quiet. A write that changes nothing makes no update.
 */
type Expected = { read: boolean; aside: boolean; lines: boolean };

function expected(state: Expected, event: Event): Expected {
  switch (event) {
    case "recheck":
      return {
        read: state.read && !state.lines,
        aside: state.aside && !state.lines,
        lines: false,
      };
    case "choices":
    case "question":
    case "ask":
      return { read: false, aside: false, lines: false };
    case "line":
      return { ...state, aside: false, lines: true };
    case "see":
      return state.aside ? state : { ...state, read: true };
    case "aside":
      return { ...state, aside: true };
    case "end":
      return state.lines ? { read: false, aside: false, lines: false } : state;
    case "raise":
      return { ...state, aside: false };
  }
}

function run(events: readonly Event[]): void {
  // Each order gets its own in-memory database. Left open, the 6,561 of them
  // hold native memory the garbage collector does not count, enough to end a
  // CI runner's machine.
  const { make, db } = setup();
  const cards = make();
  try {
    check(cards, events);
  } finally {
    cards.dispose();
    db.close();
  }
}

function check(cards: CardService, events: readonly Event[]): void {
  let round = 0;
  let version = 0;
  let legend = "What should happen with the finding?";
  let actions: CardAction[] = [send];
  const body = () =>
    `<h2>Findings</h2><p>The export skips empty rows.</p><h2>Checked</h2><p>Reviewed at version ${version}.</p>${question(legend)}`;
  const again = (more: { reply?: string; answersMessage?: number } = {}) =>
    cards.addFirstmateCard({
      id: "review",
      title,
      body: body(),
      actions,
      ...more,
    });
  const write = (more: { reply?: string; answersMessage?: number } = {}) => {
    version = round;
    return again(more);
  };
  const id = write();
  const head = () => {
    const card = cards.snapshot().find((shown) => shown.id === id);
    if (!card?.lifecycleId || !card.currentUpdateId)
      throw new Error("the card has no released update");
    return {
      ...card,
      lifecycleId: card.lifecycleId,
      currentUpdateId: card.currentUpdateId,
    };
  };
  let state: Expected = { read: false, aside: false, lines: false };
  for (const [step, event] of events.entries()) {
    round += 1;
    if (event === "recheck") write();
    else if (event === "choices") {
      actions = actions.length === 1 ? [send, merge] : [send];
      write();
    } else if (event === "question") {
      legend = legend.endsWith("?") ? "What should happen with it" : `${legend}?`;
      write();
    } else if (event === "line") cards.addMessage(id, "firstmate", `Rechecking round ${round}.`);
    else if (event === "ask") {
      const asked = cards.addMessage(id, "captain", "Is the header row fixed too?");
      write({ reply: "The header row is fixed.", answersMessage: asked.id });
      cards.closeOut({ kind: "firstmate" }, "turn-end");
    } else if (event === "see") {
      const shown = head();
      cards.seenUpdate(id, shown.lifecycleId, shown.currentUpdateId);
    } else if (event === "aside") cards.setMinimized(id, true);
    else if (event === "raise") again();
    else cards.closeOut({ kind: "firstmate" }, "turn-end");
    state = expected(state, event);
    const card = head();
    const at = `${events.slice(0, step + 1).join(", ")}`;
    expect(card.currentUpdateSeen, at).toBe(state.read);
    expect(card.minimized === true, at).toBe(state.aside);
  }
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of orders(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

describe("quiet revisions over every order of events", () => {
  for (const first of EVENTS)
    for (const second of EVENTS)
      it(`holds the read and aside rule after each event of every order starting ${first}, ${second}`, () => {
        let cases = 0;
        for (const rest of orders(STEPS - 2)) {
          run([first, second, ...rest]);
          cases += 1;
        }
        expect(cases).toBe(EVENTS.length ** (STEPS - 2));
      });
});
