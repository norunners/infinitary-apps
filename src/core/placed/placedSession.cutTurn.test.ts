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

function linkThere(sent: { channel: string; args: unknown }[] = [], firstSteer = false) {
  const link: PlacedSessionLink = {
    task: "t-1",
    backend: "pi",
    recordDir: "/tmp/t-1",
    callbacks: undefined,
    order: async (channel: string, args: unknown) => {
      sent.push({ channel, args });
      return (channel === "inf:session:steer" ? { delivered: true } : { turn: 1 }) as never;
    },
    inReach: () => true,
    takesIdleLetGo: () => true,
    takesFirstSteer: () => firstSteer,
    copy: async () => {},
    interrupted: () => QUIT,
    unheard: () => UNHEARD,
    released: () => {},
  };
  return link;
}

function sessionThere(link: PlacedSessionLink) {
  return new PlacedSession(link, CLAUDE_CONTROL_PROFILE, {
    sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    backend: "pi",
    controlProfile: CLAUDE_CONTROL_PROFILE,
    streaming: false,
  });
}

async function promptedThere() {
  const placed = sessionThere(linkThere());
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

// INF-11366's approved plan, part 3, gap 3: a Claude continuation a quit or
// crash there ends returns as cut, never as a model failure (`continuation-cut.md`).
describe("a continuation carried on by a computer that runs work, cut there", () => {
  it("reaches the crew as cut, with no error, when that computer's stop or restart ended it", async () => {
    const placed = sessionThere(linkThere());
    const events: SessionEvent[] = [];
    placed.subscribe((event) => events.push(event));
    await placed.take({ type: "continuation_started" });
    await placed.take({
      type: "continuation_ended",
      interrupted: true,
      unexpected: true,
      error: "Work stopped before the turn finished.",
    });
    expect(events.filter((event) => event.type === "continuation_ended")).toEqual([
      { type: "continuation_ended", cut: true, unexpected: true },
    ]);
  });

  it("reaches the crew as cut when a stop there ends a turn the crewmate started by itself", async () => {
    const placed = sessionThere(linkThere());
    const events: SessionEvent[] = [];
    placed.subscribe((event) => events.push(event));
    // A numbered turn no prompt of the home's asked for: the crewmate carried on there.
    await placed.take({ type: "turn_started", turn: 1, orderId: "rows:7:wake" });
    await placed.take({
      type: "turn_ended",
      turn: 1,
      outcome: "interrupted",
      unexpected: true,
      orderId: "rows:7:wake",
      undelivered: [],
    });
    expect(
      events.filter((event) => event.type === "continuation_ended" || event.type === "turn_failed"),
    ).toEqual([{ type: "continuation_ended", cut: true, unexpected: true }]);
  });

  it("keeps a continuation's own failure when nothing cut it", async () => {
    const placed = sessionThere(linkThere());
    const events: SessionEvent[] = [];
    placed.subscribe((event) => events.push(event));
    await placed.take({ type: "continuation_started" });
    await placed.take({ type: "continuation_ended", error: "429 rate limited" });
    expect(events.filter((event) => event.type === "continuation_ended")).toEqual([
      { type: "continuation_ended", error: "429 rate limited" },
    ]);
  });
});

// INF-11366's approved plan, part 3, gap 1: the fold's recovery line goes
// ahead of queued steers there (`steer-first.md`).
describe("a steer first, asked of a computer that runs work", () => {
  it("asks for first place only of a computer that lists steer-first", async () => {
    const sent: { channel: string; args: unknown }[] = [];
    await sessionThere(linkThere(sent, true)).steerFirst("Recover the fold.");
    await sessionThere(linkThere(sent, false)).steerFirst("Recover the fold.");
    const firsts = sent
      .filter((order) => order.channel === "inf:session:steer")
      .map((order) => (order.args as [{ first?: true; text: string }])[0]);
    expect(firsts.map((args) => [args.text, args.first])).toEqual([
      ["Recover the fold.", true],
      ["Recover the fold.", undefined],
    ]);
  });
});
