/**
 * A started task's switch to another model asked while its crewmate's turn
 * runs (docs/task-record.md, "Switching a started task to another model"):
 * saved on the record, shown, ended by Keep, replaced by a new ask, and run
 * once at the turn's end or, after a quit, before the interrupted turn goes
 * on. Each case drives the supervisor's public doors and reads the record.
 */

import type { ModelSession } from "@core/session/session";
import { parseOfferingKey } from "@shared/modelSlots";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { Router } from "../routing/router";
import { TaskService } from "../tasks/taskService";
import { CONTEXT_CONTINUE_TEXT } from "./crewRenewals";
import type { CrewSupervisor } from "./crewSupervisor";

fakeCrewTimersEachTest();

const GROK = { provider: "xai", id: "grok-5" };
const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };
const LOW = { provider: "openai-codex", id: "gpt-6.1-mini" };
const NAMES: Record<string, string> = {
  "xai/grok-5": "Grok 5",
  "openai-codex/gpt-6.1-sol": "GPT-6.1 Sol",
  "openai-codex/gpt-6.1-mini": "GPT-6.1 Mini",
};
const key = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

/**
 * What the router picks for a switch: the model a shape names, Low work's
 * pick for `level_ask: "low"`, Premium's for a premium ask, else the model the task started on.
 */
function movePick(shape: WorkShape) {
  if (shape.override_model_id) {
    const { provider, id } = parseOfferingKey(shape.override_model_id);
    return { provider, id };
  }
  if (shape.level_ask === "low") return LOW;
  if (shape.premium_ask) return CODEX;
  return GROK;
}

/**
 * A task whose crewmate runs a turn that has not ended, on Grok 5. Every
 * crewmate the host opens answers on the model its spec asked for, and is
 * kept in `opened`, the first one the task started with.
 */
async function busyTask() {
  const opened: FakeCrewmate[] = [];
  let sessions = 0;
  const open = vi.fn(async (spec: { model?: { provider: string; id: string } }) => {
    sessions += 1;
    const crewmate = fakeCrewmate({
      model: spec.model ?? GROK,
      sessionId: `s-${sessions}`,
      resume: { backend: "pi", sessionFile: `/tmp/s-${sessions}.jsonl` },
    });
    opened.push(crewmate);
    return crewmate as ModelSession;
  });
  const h = setup(fakeCrewmate(), {
    routedModel: GROK,
    movePick,
    modelName: (model) => NAMES[key(model)] ?? model.id,
    open,
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the header",
    intent: intentOf("fix the header"),
  });
  await vi.waitFor(() => expect(opened[0]?.promptCalls).toHaveLength(1));
  return { ...h, taskId, opened, open };
}

type Busy = Awaited<ReturnType<typeof busyTask>>;

/** The model notes a switch left on the task's timeline, in order. */
function lines(h: Busy): string[] {
  return h.tasks
    .timeline(h.taskId)
    .filter((event) => event.kind === "note" && /switch|moved it/.test(event.text))
    .map((event) => event.text);
}

describe("a switch to another model asked mid-turn", () => {
  // The task's goal: "Save it on the record beside WorkShape.computer_move,
  // so it survives a quit and runs at the next turn's end."
  it("waits on the record, shows, and runs once the turn ends, with a line when asked and when switched", async () => {
    const h = await busyTask();
    const asked = await h.supervisor.moves.requestMove(h.taskId, {
      by: "captain",
      model: key(CODEX),
    });
    expect(asked).toEqual({
      ok: true,
      text: `${h.tasks.get(h.taskId)?.key} "Fix the header" moves to GPT-6.1 Sol on Codex once its crewmate's turn ends.`,
    });
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      by: "captain",
      model: key(CODEX),
      to: key(CODEX),
      running: key(GROK),
    });
    expect(h.supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).toEqual({
      modelSwitch: { to: "GPT-6.1 Sol", running: "Grok 5", state: "waiting" },
      modelSwitchable: true,
    });
    // Never cut short: nothing stopped the turn, and nothing opened yet.
    expect(h.opened[0]?.aborts).toEqual([]);
    expect(h.open).toHaveBeenCalledTimes(1);

    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX)));
    await tick();
    expect(h.opened.map((crewmate) => key(crewmate.modelRef() as never))).toEqual([
      key(GROK),
      key(CODEX),
    ]);
    const shape = h.tasks.get(h.taskId)?.shape;
    expect(shape?.model_switch).toBeUndefined();
    expect(shape?.override_model_id).toBe(key(CODEX));
    expect(lines(h)).toEqual([
      "you asked to switch it to GPT-6.1 Sol when its turn ends",
      "you switched it from Grok 5 to GPT-6.1 Sol on Codex",
    ]);
    // The asked line belongs to the Activity tab only, never the feed; each
    // line is saved as a fact, worded where it is shown.
    const notes = h.tasks.timeline(h.taskId).filter((e) => /switch/.test(e.text));
    expect(notes.map((event) => event.data)).toEqual([
      expect.objectContaining({
        news: false,
        said: expect.objectContaining({ m: "crewmateModelSwitchAskedCaptain" }),
      }),
      expect.objectContaining({
        news: true,
        said: expect.objectContaining({ m: "crewmateModelSwitchedProviderCaptain" }),
      }),
    ]);
  });

  it("ends with Keep, and the turn's end then keeps the model it runs on", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    expect(h.supervisor.moves.keepModel(h.taskId, "captain")).toEqual({
      ok: true,
      text: `${h.tasks.get(h.taskId)?.key} "Fix the header" keeps Grok 5; its switch to another model ended.`,
    });
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
    expect(h.supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).toEqual({
      modelSwitchable: true,
    });
    h.opened[0]?.finishPrompt();
    await tick();
    await tick();
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.tasks.get(h.taskId)?.model).toBe(key(GROK));
    expect(lines(h)).toEqual([
      "you asked to switch it to GPT-6.1 Sol when its turn ends",
      "you kept Grok 5; the switch to GPT-6.1 Sol ended",
    ]);
  });

  it("ends when asked for the model it already runs on, as Keep does", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "firstmate", model: key(CODEX) });
    const kept = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      model: key(GROK),
    });
    expect(kept.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
    expect(lines(h).at(-1)).toBe("your first mate kept Grok 5; the switch to GPT-6.1 Sol ended");
  });

  // The task's goal: "Let a move take a level as well as a model ... a later
  // repair or reopen routes the same way"; "A new ask replaces a waiting one."
  it("is replaced by a new ask, and a level's switch keeps the level on the task's shape", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    const level = await h.supervisor.moves.requestMove(h.taskId, { by: "captain", level: "low" });
    expect(level.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      level: "low",
      to: key(LOW),
    });
    expect(h.tasks.get(h.taskId)?.shape?.model_switch?.model).toBeUndefined();
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(LOW)));
    const shape = h.tasks.get(h.taskId)?.shape;
    expect(shape?.level_ask).toBe("low");
    expect(shape?.override_model_id).toBeUndefined();
    expect(shape?.model_switch).toBeUndefined();
  });

  it("keeps Premium as a premium ask in place of a level, which a named model then clears", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", level: "premium" });
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.shape?.premium_ask).toBe(true));
    expect(h.tasks.get(h.taskId)?.shape?.level_ask).toBeUndefined();
    await vi.waitFor(() => expect(h.opened[1]?.isStreaming()).toBe(false));
    await h.supervisor.steer.steerCrewmate(h.taskId, "next turn");
    await vi.waitFor(() => expect(h.opened[1]?.isStreaming()).toBe(true));
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(LOW) });
    h.opened[1]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(LOW)));
    expect(h.tasks.get(h.taskId)?.shape).toMatchObject({ override_model_id: key(LOW) });
    expect(h.tasks.get(h.taskId)?.shape?.premium_ask).toBeUndefined();
  });

  // The captain's choice on this change's review: "The new model carries on
  // the work; your merge approval stays".
  it("Switch now ends the turn, switches, and carries the work on, keeping a merge approval", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    const revoke = vi.spyOn(h.supervisor.settling.approvals, "revokeMergeAuthorization");
    expect((await h.supervisor.moves.switchModel(h.taskId, "now")).ok).toBe(true);
    expect(h.opened[0]?.aborts).toHaveLength(1);
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.opened[1]?.promptCalls).toHaveLength(1));
    expect(key(h.opened[1]?.modelRef() as never)).toBe(key(CODEX));
    expect(h.opened[1]?.promptCalls[0]).toContain(CONTEXT_CONTINUE_TEXT);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("Switch now with no turn running and nothing waiting on its lane, after a quit, switches at once and carries the work on", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    await h.supervisor.disposeAll();
    h.inbox.ack(h.inbox.allFor(h.taskId).map((row) => row.id));
    const after = restart(h);
    expect((await after.moves.switchModel(h.taskId, "now")).ok).toBe(true);
    await vi.waitFor(() => expect(h.opened[1]?.promptCalls).toHaveLength(1));
    expect(key(h.opened[1]?.modelRef() as never)).toBe(key(CODEX));
    expect(h.opened[1]?.promptCalls[0]).toContain(CONTEXT_CONTINUE_TEXT);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
    await after.disposeAll();
  });

  // docs/usage.md, "The cost limit": a hold "holds their lanes so nothing new is delivered".
  it("Switch now on a held lane switches but starts no turn", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    await h.supervisor.disposeAll();
    h.inbox.ack(h.inbox.allFor(h.taskId).map((row) => row.id));
    const after = restart(h);
    vi.spyOn(after.facts, "laneHeld").mockImplementation((id) => id === h.taskId);
    expect((await after.moves.switchModel(h.taskId, "now")).ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX)));
    await tick();
    expect(h.opened[1]?.promptCalls).toHaveLength(0);
    await after.disposeAll();
  });

  // The task's goal: "...or on restart before the interrupted turn resumes."
  it("survives a quit and runs before the interrupted turn goes on", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    await h.supervisor.disposeAll();
    h.inbox.resetInFlight();
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({ model: key(CODEX) });
    const after = restart(h);
    await after.steer.steerCrewmate(h.taskId, "carry on");
    await vi.waitFor(() => expect(h.opened.at(-1)?.promptCalls.length).toBeGreaterThan(0));
    // The first crewmate the new launch opened is on the new model.
    expect(h.opened.slice(1).map((crewmate) => key(crewmate.modelRef() as never))).toEqual([
      key(CODEX),
    ]);
    expect(h.opened.at(-1)?.promptCalls.join("\n")).toContain("carry on");
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
    await after.disposeAll();
  });

  // Review finding keep-choice-during-switch: a captain's choice that lands
  // on the running model ends a waiting switch as Keep does, and Keep leaves
  // a switch under way alone.
  it("leaves a switch under way alone when the captain then picks the running model", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    // The switch holds where it picks an account: under way, the record still on Grok 5.
    const moves = h.supervisor.moves as unknown as Record<
      "accountWhere",
      (...args: never[]) => unknown
    >;
    const pick = moves.accountWhere.bind(moves);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = false;
    vi.spyOn(moves, "accountWhere").mockImplementation(async (...args) => {
      reached = true;
      await held;
      return pick(...args);
    });
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(reached).toBe(true));
    expect(h.tasks.get(h.taskId)?.model).toBe(key(GROK));

    const pin = await h.supervisor.moves.requestMove(h.taskId, {
      by: "captain",
      model: key(GROK),
    });
    expect(pin.ok).toBe(false);
    release();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX)));
    expect(h.tasks.get(h.taskId)?.shape?.override_model_id).toBe(key(CODEX));
    expect(lines(h).filter((line) => line.endsWith("ended"))).toEqual([]);
  });

  it("reads Switching model while it runs", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    let seen: unknown;
    const moves = h.supervisor.moves;
    const run = moves.runWaitingSwitch.bind(moves);
    vi.spyOn(moves, "runWaitingSwitch").mockImplementation((id, deliver) => {
      const started = run(id, deliver);
      seen = moves.modelSwitchFacts(h.tasks.get(h.taskId) as never);
      return started;
    });
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX)));
    expect(seen).toEqual({
      modelSwitch: { to: "GPT-6.1 Sol", running: "Grok 5", state: "switching" },
      modelSwitchable: true,
    });
  });
});

// The task's goal: "Decide and document how a waiting model move and a
// waiting computer move combine" (docs/task-record.md): a computer move never
// goes while a switch waits or runs, and a switch is refused while the task
// crosses to another computer.
describe("a switch beside a move to another computer", () => {
  const move = (phase: "waiting" | "moving") => ({
    from: RUNS_ON_THIS_MAC,
    to: "mini-device",
    by: "captain" as const,
    at: 1,
    phase,
  });

  it("holds a waiting computer move while the switch waits and runs, and goes first at the turn's end", async () => {
    const h = await busyTask();
    await h.supervisor.moves.requestMove(h.taskId, { by: "captain", model: key(CODEX) });
    h.tasks.placement.setComputerMove(h.taskId, move("waiting"));
    const waitingFor = () =>
      h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as never).computerMove?.waitingFor;
    expect(waitingFor()).toContain("its switch to another model ends");
    const moves = h.supervisor.moves;
    const run = moves.runWaitingSwitch.bind(moves);
    let whileRunning: string[] | undefined;
    vi.spyOn(moves, "runWaitingSwitch").mockImplementation((id, deliver) => {
      const started = run(id, deliver);
      h.tasks.placement.setModelSwitch(h.taskId, null);
      whileRunning = waitingFor();
      return started;
    });
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(key(CODEX)));
    expect(whileRunning).toContain("its switch to another model ends");
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("waiting");
    expect(waitingFor()).not.toContain("its switch to another model ends");
  });

  it("is refused while the task crosses to another computer", async () => {
    const h = await busyTask();
    h.tasks.placement.setComputerMove(h.taskId, move("moving"));
    const asked = await h.supervisor.moves.requestMove(h.taskId, {
      by: "captain",
      model: key(CODEX),
    });
    expect(asked).toEqual({
      ok: false,
      text: `${h.tasks.get(h.taskId)?.key} "Fix the header" is already moving.`,
    });
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
  });
});

/** The next launch over what this one left, opening crewmates as `busyTask` does. */
function restart(h: Busy): CrewSupervisor {
  return reboot(h, h.open as never, {
    // The launch opens the record again, which marks the turn the quit cut
    // interrupted, as the app's does.
    tasks: new TaskService({ db: h.db, repos: h.repos, strict: true }),
    ...(h.router ? { router: h.router as unknown as Router } : {}),
    modelName: (model) => NAMES[key(model)] ?? model.id,
  });
}

/*
 * Formal verification, bounded check. The rule: a model switch asked while
 * a crewmate's turn runs runs once at a turn's end, or never after Keep,
 * and never cuts a turn short, across a quit; only Switch now stops a turn,
 * only while a switch waits, and the new model then carries the work on.
 *
 * Every sequence of up to BOUND events over ask, keep, end (the turn ends
 * and the next one starts), quit (the app quits and starts again, and the
 * interrupted turn goes on) and now (the record's Switch now, which stops
 * the turn only while a switch waits, and whose switch then carries the work
 * on) runs on the real supervisor. After each event the record's model must
 * be the one the rule says, the number of switches must match, and no turn
 * may have been stopped but by Switch now. After Switch now's switch, the new
 * model takes a turn before anyone writes to it: what waits on its lane, or
 * the carry-on words.
 */
const BOUND = 4;
const EVENTS = ["ask", "keep", "end", "quit", "now"] as const;
type Event = (typeof EVENTS)[number];

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1))
    for (const event of EVENTS) yield [...shorter, event];
}

describe(`the rule across every order of up to ${BOUND} events (bounded check)`, () => {
  for (let length = 1; length <= BOUND; length += 1)
    for (const order of sequences(length)) it(order.join(" "), () => play(order));
});

/** One order on a fresh task, checked against the rule after every event. */
async function play(order: Event[]): Promise<void> {
  const h = await busyTask();
  let supervisor = h.supervisor;
  // The rule's own reading: the model it runs on, the one a switch waits
  // for, how many switches ran and how many turns Switch now stopped.
  let running = key(GROK);
  let waiting: string | undefined;
  let switches = 0;
  let stops = 0;
  const other = () => (running === key(GROK) ? key(CODEX) : key(GROK));
  const turnEnds = () => {
    if (waiting === undefined) return;
    running = waiting;
    waiting = undefined;
    switches += 1;
  };
  const live = () => h.opened.at(-1) as FakeCrewmate;
  const where = (step: number) => `${order.join(" ")} (after event ${step + 1})`;
  for (const [step, event] of order.entries()) {
    if (event === "ask") {
      const target = waiting ? (waiting === key(GROK) ? key(CODEX) : key(GROK)) : other();
      await supervisor.moves.requestMove(h.taskId, { by: "captain", model: target });
      // Asking for the model it runs on ends a waiting switch, as Keep does.
      waiting = target === running ? undefined : target;
    } else if (event === "keep") {
      supervisor.moves.keepModel(h.taskId, "captain");
      waiting = undefined;
    } else if (event === "end" || event === "now") {
      const crewmate = live();
      if (event === "now") {
        // Switch now asks the turn to end only for a waiting switch; the backend ends it.
        const answer = await supervisor.moves.switchModel(h.taskId, "now");
        expect(answer.ok, where(step)).toBe(waiting !== undefined);
        if (waiting !== undefined) stops += 1;
      }
      const carries = event === "now" && waiting !== undefined;
      crewmate.finishPrompt();
      await settled(h, supervisor);
      turnEnds();
      if (carries)
        await vi.waitFor(() =>
          expect(h.opened.at(-1)?.promptCalls.length, where(step)).toBeGreaterThan(0),
        );
      await nextTurn(h, () => supervisor.steer.steerCrewmate(h.taskId, "next turn"));
    } else {
      await supervisor.disposeAll();
      h.inbox.resetInFlight();
      supervisor = restart(h);
      await nextTurn(h, () => supervisor.steer.steerCrewmate(h.taskId, "carry on"));
      turnEnds();
    }
    await tick();
    const record = h.tasks.get(h.taskId);
    expect(record?.model, where(step)).toBe(running);
    expect(record?.shape?.model_switch?.model, where(step)).toBe(waiting);
    const moved = h.opened.filter(
      (crewmate, i) =>
        i > 0 && key(crewmate.modelRef() as never) !== key(h.opened[i - 1]?.modelRef() as never),
    ).length;
    expect(moved, where(step)).toBe(switches);
    const stopped = h.opened.reduce((sum, crewmate) => sum + crewmate.aborts.length, 0);
    expect(stopped, where(step)).toBe(stops);
  }
  await supervisor.disposeAll();
}

/**
 * Starts the task's next turn and waits until its live crewmate runs one. A
 * switch delivers its own turn, so the message may land in that turn as a
 * steer rather than start another prompt.
 */
async function nextTurn(h: Busy, start: () => Promise<unknown>): Promise<void> {
  await start();
  await vi.waitFor(() => {
    const crewmate = h.opened.at(-1);
    expect(crewmate?.disposed).toBe(false);
    expect(crewmate?.isStreaming()).toBe(true);
  });
}

/** Waits until no switch runs and the task's turn has ended. */
async function settled(h: Busy, supervisor: CrewSupervisor): Promise<void> {
  await vi.waitFor(() => {
    expect(supervisor.moves.isMoving(h.taskId)).toBe(false);
    expect(supervisor.moves.modelSwitchFacts(h.tasks.get(h.taskId) as never)).not.toMatchObject({
      modelSwitch: { state: "switching" },
    });
  });
  await tick();
}
