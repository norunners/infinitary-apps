import type { DeviceView } from "@shared/devices";
import type { RequiredAction } from "@shared/requiredActions";
import type { TerminalStepResult } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { asAView } from "../askedFromAView";
import { TERMINAL_STEP } from "../connection/terminalStepCompatibility";
import { REQUIRED_ACTION_TERMINAL } from "../orchestrator/requiredActionCard";
import { seedTask } from "../tasks/seedTask";
import { TaskGraph } from "../tasks/taskGraph";
import { startTerminalSteps } from "./startTerminalSteps";

// INF-11667's race (docs/required-actions.md, "A step that runs in your
// terminal" and "A step's waits"): the first mate puts a wait on a step while
// the captain's Run in Terminal for it may still be out. The rule, from that
// finding and those pages: whatever order the run's end, the wait and its
// clearing come in, once all have happened the step is done with no card left
// up, because its command exited 0 while nothing held it, or its card is up
// again; while the wait holds after the run ended, the card stays down. Each
// wait's write keeps the run out on the step, so a restart during the run
// still offers it.
//
// This bounded check runs every case on the real task record, card stack and
// Run in Terminal: each of the three waits a filed step takes, every order of
// the three events, and each way a run ends. The app's sweep runs after each
// event, as its tick would.

fakeCrewTimersEachTest();

const BUILD_BOX = { id: "dev-1", name: "Build box", kind: "work", system: "macos" };

const REBUILD: RequiredAction = {
  id: "rebuild",
  target: "the build box",
  title: "Rebuild the build box's system",
  consequence: "Until then the build box keeps its old system.",
  instructions: ["Press Run in Terminal and then Return."],
  criterion: "darwin-rebuild exits with status 0.",
  prerequisites: [],
  completion: { kind: "terminal" },
  terminal: { command: "sudo darwin-rebuild switch --flake .#build-box", on: [BUILD_BOX.id] },
};

type Wait = "linked work" | "tag" | "outside event";
type Order = "end, put, clear" | "put, end, clear" | "put, clear, end";
type Outcome = "exit 0" | "exit 3" | "closed before Return" | "lost to a restart";
const WAITS: readonly Wait[] = ["linked work", "tag", "outside event"];
const ORDERS: readonly Order[] = ["end, put, clear", "put, end, clear", "put, clear, end"];
const OUTCOMES: readonly Outcome[] = [
  "exit 0",
  "exit 3",
  "closed before Return",
  "lost to a restart",
];
const RESULTS: Record<Exclude<Outcome, "lost to a restart">, TerminalStepResult> = {
  "exit 0": { status: "ran", exit: 0, output: "done" },
  "exit 3": { status: "ran", exit: 3, output: "error: flake input missing" },
  "closed before Return": { status: "not-run", reason: "closed" },
};

/** The rule above, worked out from the case alone: the run completes the step only if nothing held it then. */
function doneExpected(order: Order, outcome: Outcome): boolean {
  return outcome === "exit 0" && order !== "put, end, clear";
}

async function stepOnTheBuildBox() {
  const h = setup(fakeCrewmate());
  let finish: (result: TerminalStepResult) => void = () => {};
  const terminalSteps = () =>
    startTerminalSteps({
      homeName: () => "Studio",
      tasks: h.tasks,
      supervisor: h.supervisor,
      devices: { list: () => [BUILD_BOX as unknown as DeviceView] },
      workDevices: {
        // The build box's terminal: its result arrives when the case says how the run ended.
        ask: () => new Promise((resolve) => (finish = resolve)),
        version: () => ({ contract: "1.0.0", takesWork: true, changes: [TERMINAL_STEP] }),
      },
      standIns: {},
      tell: () => {},
    });
  terminalSteps();
  seedTask(h.tasks, { id: "nix-source", title: "Add a flake input", status: "completed" });
  h.tasks.delivery.declareRequiredActions(
    "nix-source",
    { cardId: "card-nix-1", offerId: "offer-1", actions: [REBUILD] },
    true,
  );
  const step = h.tasks.listOpen().find((row) => row.delivery?.captainAction);
  if (!step) throw new Error("the step filed no task");
  const card = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
  const record = () => {
    const row = h.tasks.get(step.id);
    if (!row) throw new Error("the step is gone");
    return row;
  };
  const sweep = () => h.supervisor.watch.sweepGates(Date.now());
  await sweep();
  const shown = card();
  if (!shown) throw new Error("the step's card did not go up");
  // The captain presses Run in Terminal in the window on the build box.
  asAView(() => h.supervisor.cardActions.act(shown.id, REQUIRED_ACTION_TERMINAL), {
    view: BUILD_BOX.id,
  });
  await tick();
  const end = async (outcome: Outcome) => {
    // A restart's result never arrives: the next start finds the run still out.
    if (outcome === "lost to a restart") terminalSteps();
    else finish(RESULTS[outcome]);
    await tick();
  };
  return { h, step, card, record, sweep, end };
}

type Step = Awaited<ReturnType<typeof stepOnTheBuildBox>>;

/** How the first mate puts each wait on the filed step, and what clears it. */
const PUT: Record<
  Wait,
  { put: (f: Step) => Promise<void> | void; clear: (f: Step) => Promise<void> | void }
> = {
  "linked work": {
    put: (f) => {
      seedTask(f.h.tasks, { id: "flake-fix", title: "Fix the flake's input", status: "queued" });
      f.h.tasks.graph.link("flake-fix", f.step.id, "blocks", "firstmate");
    },
    clear: (f) => f.h.tasks.close("flake-fix", { status: "done", reason: "merged", actor: "host" }),
  },
  tag: {
    put: (f) => {
      seedTask(f.h.tasks, { id: "flake-fix", title: "Fix the flake's input", status: "queued" });
      seedDelivery(f.h.tasks, "flake-fix", { mergedSha: "a".repeat(40) });
      f.h.tasks.close("flake-fix", { status: "done", reason: "merged", actor: "host" });
      f.h.tasks.graph.link("flake-fix", f.step.id, "blocks", "firstmate");
      f.h.tasks.updateFields(f.step.id, { sideEffect: true, moment: "tag" }, "firstmate");
    },
    // The tag watcher's look: a tag now holds exactly the merged work the step waits on.
    clear: (f) => {
      const row = f.record();
      const inputs = TaskGraph.tagInputs(
        row.shape?.side_effect_tag,
        f.h.tasks.graph.mergedWaits(row),
      );
      f.h.tasks.graph.holdTagged(new Map([[f.step.id, { inputs, tag: "v1.0.0" }]]));
    },
  },
  "outside event": {
    put: (f) => f.h.supervisor.holdRules.awaitEvent(f.record(), "the runtime library's release"),
    // The first mate's hold null, which lifts it back to the step's own card's wait as the event's rule does.
    clear: async (f) => {
      expect((await f.h.supervisor.holdRules.hold(f.step.id, null)).ok).toBe(true);
    },
  },
};

const CASES = WAITS.flatMap((wait) =>
  ORDERS.flatMap((order) => OUTCOMES.map((outcome) => ({ wait, order, outcome }))),
);

describe("a wait put on a step around its Run in Terminal (bounded check, INF-11667)", () => {
  it.each(CASES)(
    "$wait, in the order $order, with the run $outcome",
    async ({ wait, order, outcome }) => {
      const f = await stepOnTheBuildBox();
      const run = f.record().delivery?.captainAction?.opened;
      expect(run?.computer).toBe(BUILD_BOX.id);
      let ended = false;
      let holds = false;
      for (const event of order.split(", ")) {
        const open = f.record().status === "open";
        if (event === "end") {
          await f.end(outcome);
          ended = true;
        } else if (event === "put" && open) {
          await PUT[wait].put(f);
          holds = true;
          // A wait's write keeps the run on the step until the run ends.
          if (!ended) expect(f.record().delivery?.captainAction?.opened).toEqual(run);
        } else if (event === "clear" && open) {
          await PUT[wait].clear(f);
          holds = false;
        }
        await f.sweep();
        if (!ended) continue;
        expect(f.record().delivery?.captainAction?.opened).toBeUndefined();
        if (f.record().status !== "open") continue;
        if (holds) expect(f.card()).toBeUndefined();
        else expect(f.card()?.title).toBe(REBUILD.title);
      }
      const done = doneExpected(order, outcome);
      expect(f.record().status).toBe(done ? "done" : "open");
      expect(f.card()?.title).toBe(done ? undefined : REBUILD.title);
    },
  );
});
