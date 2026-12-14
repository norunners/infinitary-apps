import type { CaptainAction } from "@shared/requiredActions";
import type { TerminalStepResult, TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import type { TypedWake } from "../orchestrator/wakes";
import { type TerminalStepComputer, TerminalSteps, type TerminalStepsHost } from "./terminalSteps";

// The #399 plan (docs/required-actions.md, "A step that runs in your
// terminal"): Run in Terminal opens only from a window in front of a
// computer the step names, a computer that runs work gets an order carrying
// the step's generation and a run id, exit 0 completes a terminal step, and
// any other outcome offers it again as It failed does.

const COMMAND = "sudo darwin-rebuild switch --flake .#my-mac";

function action(on: string[], completion: "terminal" | "manual" = "terminal"): CaptainAction {
  return {
    requirements: [
      {
        source: "source-1",
        offer: "offer-1",
        action: {
          id: "rebuild",
          target: "this Mac",
          title: "Rebuild this Mac's system",
          consequence: "Until then this Mac keeps its old system.",
          instructions: ["Press Run in Terminal."],
          criterion: "It exits with status 0.",
          prerequisites: [],
          completion:
            completion === "terminal"
              ? { kind: "terminal" }
              : { kind: "manual", label: "I ran it" },
          terminal: { command: COMMAND, on },
        },
      },
    ],
    generation: 2,
    state: "deferred",
    cardId: "card-rebuild",
    presentedGeneration: 2,
    activatedAt: 1,
  };
}

function setup(options: {
  on: string[];
  front: string[];
  /** "out": the run's result never arrives. */
  result?: TerminalStepResult | Error | "out";
  computers?: TerminalStepComputer[];
  completion?: "terminal" | "manual";
}) {
  const step = action(options.on, options.completion);
  const said: string[] = [];
  const offered: string[] = [];
  const told: TypedWake[] = [];
  const completed: unknown[] = [];
  const opened: { computer: string; run: TerminalStepRun }[] = [];
  const host: TerminalStepsHost = {
    task: (id) => (id === "task-1" ? { key: "INF-7", status: "open", action: step } : undefined),
    ready: () => true,
    complete: (id, generation, ran) => {
      completed.push({ id, generation, ran });
      return true;
    },
    // As the task record keeps it across a restart.
    opened: (_id, run) => {
      if (run) step.opened = run;
      else delete step.opened;
    },
    offerAgain: (id) => offered.push(id),
    say: (_card, text) => said.push(text),
    computers: () =>
      options.computers ?? [
        { id: "this-mac", name: "Studio", opens: true },
        { id: "dev-1", name: "Build box", opens: true },
      ],
    inFrontOf: (id) => options.front.includes(id),
    open: async (computer, run) => {
      opened.push({ computer, run });
      if (options.result instanceof Error) throw options.result;
      if (options.result === "out") return new Promise<TerminalStepResult>(() => {});
      return options.result ?? { status: "ran", exit: 0, output: "done" };
    },
    tell: (wake) => told.push(wake),
  };
  const steps = new TerminalSteps(host);
  const press = JSON.stringify({ task: "task-1", generation: 2, on: options.on });
  return { steps, host, step, press, said, offered, told, completed, opened };
}

describe("Run in Terminal", () => {
  it("names where to press it in a window in front of none of the step's computers", () => {
    const f = setup({ on: ["dev-1"], front: ["this-mac"] });
    expect(f.steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words:
        "Press Run in Terminal in Infinitary's window on Build box. Your terminal shows this command again and runs it only when you press Return.",
    });
  });

  it("refuses a press for another generation or another task as a changed step", () => {
    const f = setup({ on: ["this-mac"], front: ["this-mac"] });
    expect(
      f.steps.check(JSON.stringify({ task: "task-1", generation: 1, on: ["this-mac"] }), "task-1"),
    ).toEqual({
      refused: "changed",
    });
    expect(f.steps.check(f.press, "task-2")).toEqual({ refused: "changed" });
    expect(f.steps.check("not json", "task-1")).toEqual({ refused: "changed" });
  });

  it("asks a computer from before the change to update instead of sending it the order", () => {
    const f = setup({
      on: ["dev-1"],
      front: ["dev-1"],
      computers: [{ id: "dev-1", name: "Build box", opens: false }],
    });
    expect(f.steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words:
        "Build box runs an older Infinitary that cannot open this step. Update it, or copy the command and run it there.",
    });
  });

  it("sends a computer that runs work the step with its generation and a run id, and completes it on exit 0", async () => {
    const f = setup({
      on: ["dev-1"],
      front: ["dev-1"],
      result: { status: "ran", exit: 0, output: "switched" },
    });
    expect(f.steps.check(f.press, "task-1")).toBeUndefined();
    await f.steps.start(f.press);
    expect(f.opened).toHaveLength(1);
    expect(f.opened[0]?.computer).toBe("dev-1");
    expect(f.opened[0]?.run).toMatchObject({
      task: "task-1",
      generation: 2,
      command: COMMAND,
      title: "Rebuild this Mac's system",
    });
    expect(f.opened[0]?.run.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.said).toEqual([
      "Opened in your terminal on Build box. Nothing runs until you press Return there.",
      "It ran in your terminal on Build box and exited with status 0.\n\nswitched",
    ]);
    expect(f.completed).toEqual([
      { id: "task-1", generation: 2, ran: { runId: f.opened[0]?.run.runId, computer: "dev-1" } },
    ]);
    expect(f.offered).toEqual([]);
    expect(f.told).toEqual([]);
  });

  it("offers a step that exited 3 again and tells the first mate with its output", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "ran", exit: 3, output: "error: flake" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
    expect(f.told).toEqual([
      {
        facts: {
          kind: "terminal-step",
          task: { id: "task-1", key: "INF-7" },
          card: { id: "card-rebuild", title: "Rebuild this Mac's system" },
          computer: "Studio",
          exit: 3,
          output: "error: flake",
        },
      },
    ]);
  });

  it("offers a step again without waking anyone when the captain closed the terminal", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "not-run", reason: "closed" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.said.at(-1)).toBe("Nothing ran: the terminal closed before you pressed Return.");
    expect(f.offered).toEqual(["task-1"]);
    expect(f.told).toEqual([]);
  });

  it("leaves the step waiting when the result never comes back", async () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"], result: new Error("out of reach") });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.said.at(-1)).toBe(
      "The result did not come back from Build box, so the step still waits.",
    );
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
  });

  it("never completes a step the captain confirms by hand, even on exit 0", async () => {
    const f = setup({ on: ["this-mac"], front: ["this-mac"], completion: "manual" });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
  });

  it("refuses a second press while the step is open in a terminal", async () => {
    let finish: (result: TerminalStepResult) => void = () => {};
    const f = setup({ on: ["this-mac"], front: ["this-mac"] });
    const steps = new TerminalSteps({
      task: () => ({ key: "INF-7", status: "open", action: action(["this-mac"]) }),
      ready: () => true,
      complete: () => true,
      opened: () => {},
      offerAgain: () => {},
      say: () => {},
      computers: () => [{ id: "this-mac", name: "Studio", opens: true }],
      inFrontOf: () => true,
      open: () => new Promise((resolve) => (finish = resolve)),
      tell: () => {},
    });
    steps.check(f.press, "task-1");
    const running = steps.start(f.press);
    expect(steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words: "This step is already open in your terminal on Studio.",
    });
    finish({ status: "not-run", reason: "declined" });
    await running;
    expect(steps.check(f.press, "task-1")).toBeUndefined();
  });

  // Review finding F4: the press takes the step's card down, so a run whose
  // result can no longer arrive must bring the card back.
  it("offers a step again at the next start when the app stopped while its run was out", async () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"], result: "out" });
    f.steps.check(f.press, "task-1");
    void f.steps.start(f.press);
    await Promise.resolve();
    expect(f.step.opened).toEqual({ runId: f.opened[0]?.run.runId, computer: "dev-1" });
    expect(f.offered).toEqual([]);

    new TerminalSteps(f.host).lost("task-1");
    expect(f.said.at(-1)).toBe(
      "The result did not come back from Build box, so the step still waits.",
    );
    expect(f.offered).toEqual(["task-1"]);
    expect(f.step.opened).toBeUndefined();
    expect(f.completed).toEqual([]);
  });

  it("clears the run once its result is heard, so a later start offers nothing twice", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "ran", exit: 3, output: "" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.step.opened).toBeUndefined();
    new TerminalSteps(f.host).lost("task-1");
    expect(f.offered).toEqual(["task-1"]);
  });
});
