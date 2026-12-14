import { said } from "@shared/i18n/said";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { LocalYesRefusal } from "../policy/localYes";
import { laneTurnText } from "./wakes";

fakeCrewTimersEachTest();

/**
 * A running task whose computer stops taking its words for want of its
 * person's yes - the yes ran out after 8 hours, the person ended it, or the
 * policy began asking mid-task (INF-10846's approved plan; docs/managed-policy.md,
 * "A yes on this computer"): the task waits, open, and its timeline reads
 * "Waiting for a yes on <computer>"; its words go again at the lane's next
 * sweep and carry on once the person says yes.
 */
it("holds a turn its computer refused for want of a yes, and gives its words again once allowed", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor, tasks, inbox } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({ title: "Meter", intent: intentOf("go") });
  await tick();
  crewmate.finishPrompt();
  await tick();

  const prompt = crewmate.prompt;
  let yes = false;
  crewmate.prompt = (text, images, order) => {
    if (yes) return prompt(text, images, order);
    crewmate.promptCalls.push(text);
    return Promise.reject(
      new LocalYesRefusal({ kind: "local-yes", state: "waiting", computer: "Mac mini" }),
    );
  };
  await supervisor.steer.steerFromCrewmateTab(taskId, "Keep the old meter too.");
  await tick();

  expect(tasks.get(taskId)).toMatchObject({ status: "active" });
  const waiting = tasks
    .timeline(taskId)
    .filter((event) => event.text === "Waiting for a yes on Mac mini.");
  expect(waiting).toHaveLength(1);
  expect(waiting[0]?.data).toMatchObject({
    said: said("localYesWaitingOn", { computer: "Mac mini" }),
  });
  const tried = crewmate.promptCalls.length;
  expect(crewmate.promptCalls.at(-1)).toContain("Keep the old meter too.");
  // The lane holds the words until its next sweep: nothing asks again at once.
  expect(supervisor.facts.laneHold(taskId)).toEqual({ kind: "local-yes", computer: "Mac mini" });
  expect(
    inbox.allFor(taskId).some((row) => laneTurnText([row]).includes("Keep the old meter too.")),
  ).toBe(true);

  // Still waiting at the next sweep: tried once more, said once.
  vi.setSystemTime(Date.now() + 60_000);
  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(crewmate.promptCalls).toHaveLength(tried + 1);
  expect(
    tasks.timeline(taskId).filter((event) => event.text === "Waiting for a yes on Mac mini."),
  ).toHaveLength(1);

  // The person there allows: the next sweep hands the same words over and the task carries on.
  yes = true;
  vi.setSystemTime(Date.now() + 60_000);
  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(crewmate.promptCalls).toHaveLength(tried + 2);
  expect(crewmate.promptCalls.at(-1)).toContain("Keep the old meter too.");
  expect(supervisor.facts.laneHold(taskId)).toBeUndefined();
  crewmate.finishPrompt();
  await tick();
  expect(tasks.get(taskId)).toMatchObject({ status: "active" });
});

/**
 * After Not now at its computer, a running task waits in the backlog until
 * the captain starts it, so the person there is not asked again at each
 * sweep (the captain's choice on the review of INF-10846: "Hold that task
 * after Not now until you start or move it"). The Start gives the same
 * words again.
 */
it("moves a running task to the backlog after Not now, and gives its words again at the captain's Start", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor, tasks } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({ title: "Meter", intent: intentOf("go") });
  await tick();
  crewmate.finishPrompt();
  await tick();

  const prompt = crewmate.prompt;
  let yes = false;
  crewmate.prompt = (text, images, order) => {
    if (yes) return prompt(text, images, order);
    crewmate.promptCalls.push(text);
    return Promise.reject(
      new LocalYesRefusal({ kind: "local-yes", state: "refused", computer: "Mac mini" }),
    );
  };
  await supervisor.steer.steerFromCrewmateTab(taskId, "Keep the old meter too.");
  await tick();

  expect(tasks.get(taskId)).toMatchObject({ status: "active" });
  expect(tasks.get(taskId)?.backlogSince).toEqual(expect.any(Number));
  const held = tasks
    .timeline(taskId)
    .filter(
      (event) =>
        event.text ===
        "Not now, said the person at Mac mini. This task waits in the backlog until you start it.",
    );
  expect(held).toHaveLength(1);
  expect(held[0]?.data).toMatchObject({
    backlog: "entered",
    said: said("localYesHeldOn", { computer: "Mac mini" }),
  });
  const tried = crewmate.promptCalls.length;

  // Sweeps pass and nothing asks the person there again.
  for (let sweep = 0; sweep < 3; sweep += 1) {
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await supervisor.watch.sweepTaskLane(taskId, Date.now());
    await tick();
  }
  expect(crewmate.promptCalls).toHaveLength(tried);

  // The person there now allows, and the captain's Start hands the same words over.
  yes = true;
  await supervisor.starts.startQueuedNow(taskId);
  await tick();
  expect(tasks.get(taskId)?.backlogSince).toBeNull();
  expect(crewmate.promptCalls).toHaveLength(tried + 1);
  expect(crewmate.promptCalls.at(-1)).toContain("Keep the old meter too.");
  expect(supervisor.facts.laneHold(taskId)).toBeUndefined();
});

/**
 * A Start within the 10 minutes a Not now stands at that computer
 * (`LOCAL_NOT_NOW_MS`) meets that same Not now, which asks nothing there: the
 * task stays out of the backlog and tries again at each sweep until the Not
 * now ends and the person there is asked. A Not now said to that ask holds
 * it in the backlog again (docs/managed-policy.md, "A yes on this computer").
 */
it("keeps a task started inside a standing Not now trying until its person is asked", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor, tasks } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({ title: "Meter", intent: intentOf("go") });
  await tick();
  crewmate.finishPrompt();
  await tick();

  // The computer's gate, as `LocalYes.gate` answers: refused while the Not now stands, then it asks.
  const prompt = crewmate.prompt;
  const notNowEnds = Date.now() + 10 * 60_000;
  let answer: "first not now" | "waiting" | "not now again" | "allowed" = "first not now";
  let asked = 0;
  crewmate.prompt = (text, images, order) => {
    if (answer === "allowed") return prompt(text, images, order);
    crewmate.promptCalls.push(text);
    const standing =
      answer === "not now again" || (answer === "first not now" && Date.now() < notNowEnds);
    const state = standing ? "refused" : "waiting";
    if (state === "waiting") asked += 1;
    return Promise.reject(new LocalYesRefusal({ kind: "local-yes", state, computer: "Mac mini" }));
  };
  await supervisor.steer.steerFromCrewmateTab(taskId, "Keep the old meter too.");
  await tick();
  expect(tasks.get(taskId)?.backlogSince).toEqual(expect.any(Number));

  // The captain starts it at once: the Not now still stands, so it waits out of the backlog.
  const tried = crewmate.promptCalls.length;
  await supervisor.starts.startQueuedNow(taskId);
  await tick();
  expect(crewmate.promptCalls).toHaveLength(tried + 1);
  expect(tasks.get(taskId)?.backlogSince).toBeNull();
  expect(tasks.timeline(taskId).at(-1)?.text).toBe("Waiting for a yes on Mac mini.");
  vi.setSystemTime(Date.now() + 60_000);
  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(crewmate.promptCalls).toHaveLength(tried + 2);
  expect(tasks.get(taskId)?.backlogSince).toBeNull();
  expect(asked).toBe(0);

  // The Not now ends: the next sweep asks the person there once.
  answer = "waiting";
  vi.setSystemTime(notNowEnds + 60_000);
  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(asked).toBe(1);

  // They say Not now to that ask: the task waits in the backlog again.
  answer = "not now again";
  vi.setSystemTime(Date.now() + 60_000);
  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(tasks.get(taskId)?.backlogSince).toEqual(expect.any(Number));
  expect(tasks.timeline(taskId).at(-1)?.text).toBe(
    "Not now, said the person at Mac mini. This task waits in the backlog until you start it.",
  );
});
