/**
 * INF-8661's disagreement 19, settled by INF-8738: a turn the stop or crash
 * of the computer running it cut reaches the home's crew as a cut turn,
 * which gives its messages their attempt back as the home's own quit does;
 * a turn whose end never arrived stays an ordinary failed turn.
 */

import { describe, expect, it } from "vitest";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import type { SessionEvent } from "../session/session";
import { PlacedSession, type PlacedSessionLink } from "./placedSession";

const QUIT = "The other computer quit before this turn finished, so its messages go again.";
const UNHEARD = "The other computer no longer runs this turn, and its end never arrived here.";

async function promptedThere() {
  const link: PlacedSessionLink = {
    task: "t-1",
    backend: "pi",
    recordDir: "/tmp/t-1",
    callbacks: undefined,
    order: async () => ({ turn: 1 }) as never,
    inReach: () => true,
    takesIdleLetGo: () => true,
    copy: async () => {},
    interrupted: () => QUIT,
    unheard: () => UNHEARD,
    released: () => {},
  };
  const placed = new PlacedSession(link, CLAUDE_CONTROL_PROFILE, {
    sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    backend: "pi",
    controlProfile: CLAUDE_CONTROL_PROFILE,
    streaming: false,
  });
  const events: SessionEvent[] = [];
  placed.subscribe((event) => events.push(event));
  const answered = placed.prompt("Run the suite.", undefined, "prompt:suite");
  await placed.take({ type: "turn_started", turn: 1, orderId: "prompt:suite" });
  return { placed, events, answered };
}

describe("a turn held on a computer that runs work, cut there", () => {
  it("reaches the crew as cut when that computer's stop or restart ended it", async () => {
    const { placed, events, answered } = await promptedThere();
    await placed.take({
      type: "turn_ended",
      turn: 1,
      outcome: "interrupted",
      orderId: "prompt:suite",
      undelivered: [],
    });
    await answered;
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([
      { type: "turn_failed", taskId: "t-1", error: QUIT, cut: true },
    ]);
  });

  it("says the cut was unexpected when that computer said its last run ended without its stop", async () => {
    // INF-9988 part 6: the home counts such ends toward holding the lane (`unexpected-end.md`).
    const { placed, events, answered } = await promptedThere();
    await placed.take({
      type: "turn_ended",
      turn: 1,
      outcome: "interrupted",
      unexpected: true,
      orderId: "prompt:suite",
      undelivered: [],
    });
    await answered;
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([
      { type: "turn_failed", taskId: "t-1", error: QUIT, cut: true, unexpected: true },
    ]);
  });

  it("stays a failed turn when its end never arrived", async () => {
    const { placed, events, answered } = await promptedThere();
    await placed.endedThere();
    await answered;
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([
      { type: "turn_failed", taskId: "t-1", error: UNHEARD },
    ]);
  });
});
