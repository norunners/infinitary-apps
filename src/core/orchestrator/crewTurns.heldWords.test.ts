/**
 * A crewmate's retry after its provider failed the turn (issue #703: each
 * retry of a provider-failed turn appended the same handoff to the
 * conversation again, until it reached about 390 turns and 154 MB and the
 * app ran out of memory building one request). The expected behavior is the
 * approved fix's (docs/inbox.md, "The honest retry"): a retry does not add
 * the words its conversation already holds, it says the provider failed the
 * last turn in their place, rows that arrived since go as usual, and a
 * conversation that never heard the words gets them whole (ten failures with
 * a real Pi session: crewTurns.heldWords.realSession.test.ts). Each case drives
 * a real CrewSupervisor through the crew harness (tests/helpers/crewHarness.ts),
 * playing the session's reads as a real session reports them (`input_read`).
 */
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { PROVIDER_FAILED_RETRY_LINE } from "./wakes";

fakeCrewTimersEachTest();

const GOAL = "read every log part and report";
const GUIDANCE = "include the second log folder too";
/** An outage as Codex words it: no refusal, so the honest retry backs off forever. */
const OUTAGE = "Codex error: An error occurred while processing your request. Please try again.";

/** The session reads the prompt it was last handed, naming its order, as Pi does once its conversation holds it. */
function readPrompt(crewmate: FakeCrewmate): void {
  const text = crewmate.promptCalls.at(-1) ?? "";
  const order = crewmate.promptOrders.at(-1);
  crewmate.emit({
    type: "input_read",
    textSha256: createHash("sha256").update(text).digest("hex"),
    ...(order ? { order } : {}),
  });
}

/** The provider fails the running turn after the conversation took its input. */
async function failAtProvider(crewmate: FakeCrewmate, taskId: string): Promise<void> {
  crewmate.emit({ type: "turn_failed", taskId, error: OUTAGE });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
}

/** Longer than the honest retry's longest backoff, then the lane's sweep the minute ticker runs. */
async function waitOutRetry(supervisor: ReturnType<typeof setup>["supervisor"]): Promise<void> {
  await vi.advanceTimersByTimeAsync(16 * 60_000);
  await supervisor.watch.sweepInbox(Date.now());
  await tick();
}

const carrying = (prompts: readonly string[], words: string) =>
  prompts.filter((prompt) => prompt.includes(words));

it("sends whole the rows the conversation never read, beside the line for those it holds", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf(GOAL),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  // The guidance arrives while the turn runs, and no request takes it before the provider fails.
  crewmate.holdSteers();
  readPrompt(crewmate);
  await supervisor.steer.steerCrewmate(taskId, GUIDANCE);
  await failAtProvider(crewmate, taskId);
  await waitOutRetry(supervisor);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(2));
  const retry = crewmate.promptCalls[1] ?? "";
  expect(retry).toContain(PROVIDER_FAILED_RETRY_LINE);
  expect(retry).toContain(GUIDANCE);
  expect(retry).not.toContain(GOAL);

  // That retry's conversation now holds both: the next one carries neither.
  readPrompt(crewmate);
  await failAtProvider(crewmate, taskId);
  await waitOutRetry(supervisor);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(3));
  expect(crewmate.promptCalls[2]).toContain(PROVIDER_FAILED_RETRY_LINE);
  expect(carrying(crewmate.promptCalls, GOAL)).toHaveLength(1);
  expect(carrying(crewmate.promptCalls, GUIDANCE)).toHaveLength(1);
});

it("sends the words again whole when the conversation never read the failed prompt", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf(GOAL),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  await failAtProvider(crewmate, taskId);
  await waitOutRetry(supervisor);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(2));
  expect(crewmate.promptCalls[1]).toContain(GOAL);
  expect(crewmate.promptCalls[1]).not.toContain(PROVIDER_FAILED_RETRY_LINE);
});

it("gives a fresh conversation the words its full one held", async () => {
  const crewmate = fakeCrewmate();
  const fresh = fakeCrewmate({
    sessionId: "s2",
    resume: { backend: "pi", sessionFile: "/tmp/s2.jsonl" },
  });
  const { supervisor } = setup(crewmate, { crewmates: [fresh] });
  const { taskId } = await supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf(GOAL),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  readPrompt(crewmate);
  await failAtProvider(crewmate, taskId);
  await waitOutRetry(supervisor);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(2));
  expect(crewmate.promptCalls[1]).not.toContain(GOAL);
  // The retry meets the model's context limit: the crewmate goes on in a fresh conversation.
  readPrompt(crewmate);
  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  await vi.waitFor(() => expect(fresh.promptCalls).toHaveLength(1));
  expect(fresh.promptCalls[0]).toContain(GOAL);
  expect(fresh.promptCalls[0]).not.toContain(PROVIDER_FAILED_RETRY_LINE);
});

it("keeps the brief's words held when the guidance's own turn fails during the brief's backoff", async () => {
  const crewmate = fakeCrewmate();
  const { supervisor } = setup(crewmate);
  const { taskId } = await supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf(GOAL),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  readPrompt(crewmate);
  await failAtProvider(crewmate, taskId);
  // The brief now waits out its own backoff; the guidance is due at once and runs alone.
  await supervisor.steer.steerCrewmate(taskId, GUIDANCE);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(2));
  expect(crewmate.promptCalls[1]).toContain(GUIDANCE);
  expect(crewmate.promptCalls[1]).not.toContain(GOAL);
  readPrompt(crewmate);
  // The brief comes due while the guidance's turn runs: its words are held, so no steer carries them.
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await supervisor.watch.sweepInbox(Date.now());
  await tick();
  expect(crewmate.steers.filter((steer) => steer.text.includes(GOAL))).toEqual([]);
  await failAtProvider(crewmate, taskId);
  await waitOutRetry(supervisor);
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(3));
  expect(crewmate.promptCalls[2]).toContain(PROVIDER_FAILED_RETRY_LINE);
  expect(crewmate.promptCalls[2]).not.toContain(GOAL);
  expect(crewmate.promptCalls[2]).not.toContain(GUIDANCE);
});
