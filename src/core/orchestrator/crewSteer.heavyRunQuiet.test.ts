import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { renderWake, type TypedWake } from "./wakes";

fakeCrewTimersEachTest();

// INF-11418, the captain's "the stuck-run wake": a heavy run quiet for 10 minutes while
// others wait wakes its own crewmate once (docs/heavy-runs.md, "A quiet run").
describe("a quiet heavy run's wake", () => {
  it("reaches the run's crewmate once through its task's lane, however often the home sees it", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Run the lab's checks",
      intent: intentOf("Run the lab's checks on the Mac mini"),
    });
    await tick();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    const prompts = crewmate.promptCalls.length;
    const hold = "8d1f3a52-6c4e-4b7a-9f20-3e5d7c1b9a64";
    const wake: TypedWake = {
      once: `heavy-run-quiet:mac-mini:${hold}`,
      facts: {
        kind: "heavy-run-quiet",
        label: "Mac mini",
        hold,
        demand: { cpu: 2, memoryBytes: 2_576_980_378 },
        quietMs: 600_000,
        runningMs: 2_520_000,
        waiting: 3,
      },
    };

    h.supervisor.steer.heavyRunQuiet(taskId, wake);
    await tick();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    h.supervisor.steer.heavyRunQuiet(taskId, wake);
    await tick();

    expect(crewmate.promptCalls.slice(prompts)).toEqual([renderWake(wake)]);
    expect(
      h.tasks
        .timeline(taskId)
        .filter((event) => event.kind === "steered")
        .map((event) => event.text),
    ).toEqual([renderWake(wake)]);
  });
});
