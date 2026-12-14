import { describe, expect, it } from "vitest";
import { CREWMATE_TRANSCRIPT_HELD, crewTranscriptArgsFor } from "./crewTranscriptHeld";

/**
 * Intent: the Crewmate tab re-reads its transcript each second and, by the
 * captain's choice, names the revision it holds so an unmoved transcript
 * crosses without lines; a view on an older home, which refuses a second
 * argument, must still read the tab.
 */
const HELD = ["task-1", "session.jsonl:4|s0:0|r0|i0|open"];

describe("a view names the held revision only to a home that lists it", () => {
  it("keeps the revision for a home with the change", () => {
    expect(crewTranscriptArgsFor("inf:tasks:crewmate", HELD, [CREWMATE_TRANSCRIPT_HELD])).toBe(
      HELD,
    );
  });

  it("reads with the task alone from an older home", () => {
    expect(crewTranscriptArgsFor("inf:tasks:crewmate", HELD, [])).toEqual(["task-1"]);
    expect(crewTranscriptArgsFor("inf:tasks:crewmate", HELD, null)).toEqual(["task-1"]);
  });

  it("leaves every other request as it is", () => {
    const steer = ["task-1", "words"];
    expect(crewTranscriptArgsFor("inf:task:steer", steer, [])).toBe(steer);
  });
});
