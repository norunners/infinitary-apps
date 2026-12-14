/**
 * The home sends the idle form of the detach order only to a computer that
 * lists it (`idle-let-go.md`; the approved plan of INF-7775, part A): an
 * older computer reads that order as a plain detach, which can cut the
 * client's background work, so it is never asked and keeps its client.
 */
import type { WorkOrderChannel } from "@shared/work";
import { describe, expect, it } from "vitest";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { PlacedSession, type PlacedSessionLink } from "./placedSession";

function session(takesIdleLetGo: boolean, letGo = true) {
  const orders: { channel: WorkOrderChannel; args: unknown }[] = [];
  const link: PlacedSessionLink = {
    task: "t-1",
    backend: "claude",
    recordDir: "/tmp/t-1",
    callbacks: undefined,
    order: async (channel, args) => {
      orders.push({ channel, args });
      return { ok: true, letGo } as never;
    },
    inReach: () => true,
    takesIdleLetGo: () => takesIdleLetGo,
    takesFirstSteer: () => false,
    copy: async () => {},
    interrupted: () => "",
    unheard: () => "",
    released: () => {},
  };
  const placed = new PlacedSession(link, CLAUDE_CONTROL_PROFILE, {
    sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    backend: "claude",
    controlProfile: CLAUDE_CONTROL_PROFILE,
    streaming: false,
  });
  return { placed, orders };
}

describe("a waiting client held on a computer that runs work", () => {
  it("is asked to go in the idle form, and answers what the computer decided", async () => {
    const kept = session(true, false);
    expect(await kept.placed.letGoIdle()).toBe(false);
    expect(kept.orders).toEqual([
      {
        channel: "inf:session:detach",
        args: [{ orderId: expect.stringMatching(/^detach:/), task: "t-1", idle: true }],
      },
    ]);
    expect(await session(true, true).placed.letGoIdle()).toBe(true);
  });

  it("is never asked on a computer without the idle form", async () => {
    const older = session(false);
    expect(await older.placed.letGoIdle()).toBe(false);
    expect(older.orders).toEqual([]);
  });
});
