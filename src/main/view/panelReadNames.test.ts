import { describe, expect, it } from "vitest";
import { PANEL_READ_NAMES, panelReadArgsFor } from "./panelReadNames";

/**
 * Intent: a panel or a card reading the feed or a task's record asks the home
 * to name each Claude account without its sign-in email; a view on an older
 * home, which refuses that argument, must still read them.
 */
const FEED = [{ panel: true }];
const RECORD = ["task-1", { panel: true }];

describe("a view asks for named lines only from a home that lists the change", () => {
  it("keeps the panel argument for a home with the change", () => {
    expect(panelReadArgsFor("inf:feed:recent", FEED, [PANEL_READ_NAMES])).toBe(FEED);
    expect(panelReadArgsFor("inf:tasks:detail", RECORD, [PANEL_READ_NAMES])).toBe(RECORD);
  });

  it("reads without it from an older home", () => {
    expect(panelReadArgsFor("inf:feed:recent", FEED, [])).toEqual([]);
    expect(panelReadArgsFor("inf:tasks:detail", RECORD, null)).toEqual(["task-1"]);
  });

  it("leaves every other request as it is", () => {
    const transcript = ["task-1", "session.jsonl:4|s0:0|r0|i0|open"];
    expect(panelReadArgsFor("inf:tasks:crewmate", transcript, [])).toBe(transcript);
  });
});
