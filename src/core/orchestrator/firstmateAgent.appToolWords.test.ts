import { describe, expect, it } from "vitest";
import { fakeClockEachTest, setup, tick } from "../../../tests/helpers/firstmateHarness";
import { withAppToolWords } from "../axi/appToolWords";

// Intent: INF-9584's approved plan, part 6 (`switch`): the first mate keeps
// its tools. A wake reaching it from a call chain that began in a crewmate's
// command words, such as a crewmate's command answer, still names its tools.

fakeClockEachTest();

describe("the first mate's words", () => {
  it("name its tools in a wake sent from a crewmate's command words", async () => {
    const { agent, session } = setup();
    withAppToolWords("commands", () =>
      agent.notifyOp(
        {
          facts: {
            kind: "checks-settled",
            outcome: "first-failure",
            change: "PR #23",
            checks: [{ name: "unit", state: "failure" }],
          },
        },
        "agent",
      ),
    );
    await tick();
    const woke = session.prompts.join("\n");
    expect(woke).toContain("The first failed check on PR #23");
    expect(woke).toContain("check_change");
    expect(woke).not.toContain("infinitary-change-axi");
  });
});
