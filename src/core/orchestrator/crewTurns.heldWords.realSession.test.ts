/**
 * Issue #703: a crewmate whose provider failed every turn, which the honest
 * retry repeats, appended the same handoff to its saved conversation on each
 * retry. The expected behavior is the approved fix's (docs/inbox.md, "The
 * honest retry"): however often the provider fails the turn, the conversation
 * keeps one copy of the words and no request carries two. A real
 * CrewSupervisor (tests/helpers/crewHarness.ts) runs a real Pi coding session
 * against a loopback provider that keeps every request.
 *
 * The failure is an outage, Anthropic's own 529 Overloaded, since the honest
 * retry repeats an outage forever while it stops a refusal after three
 * identical answers (docs/inbox.md, "Stuck at its provider"). The provider is
 * a custom API one (`isCustomApiProvider`), whose sessions turn Pi's own retry
 * off, so each failure ends its turn at once instead of waiting out Pi's
 * backoff.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  answerText,
  type StubApi,
  startStubApi,
  writeAnthropicError,
} from "../../../tests/helpers/anthropicDialect";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { catalogRefreshesSettled, createModelRuntime } from "../pi/modelRuntime";
import { createPiSessionFactory } from "../pi/session";
import type { ModelSession } from "../session/session";
import { PROVIDER_FAILED_RETRY_LINE } from "./wakes";

fakeCrewTimersEachTest();

const MODEL = { provider: "fm-custom-0123456789abcdef", id: "stub-1" };
const GOAL = "read every deploy log part and report what failed";
/** Ten failures in a row, then the provider answers. */
const FAILURES = 10;

let api: StubApi | undefined;
const opened: ModelSession[] = [];
afterEach(async () => {
  for (const session of opened.splice(0)) {
    session.dispose();
    await session.closed();
  }
  await catalogRefreshesSettled();
  await api?.close();
  api = undefined;
});

const count = (text: string, words: string) => text.split(words).length - 1;

it("keeps one copy of a crewmate's words in its saved conversation through ten provider failures", async () => {
  const stub = await startStubApi();
  api = stub;
  let turns = 0;
  stub.answer((request, res) => {
    turns += 1;
    if (turns <= FAILURES)
      writeAnthropicError(res, 529, { type: "overloaded_error", message: "Overloaded" });
    else answerText(request, res, "Read them all; the third part failed.");
  });
  const root = scratchDir("infinitary-held-words-");
  const store = join(root, "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [MODEL.provider]: {
          name: "Held words stub",
          baseUrl: stub.url,
          api: "anthropic-messages",
          apiKey: "stub-key",
          models: [{ id: MODEL.id, name: "Stub", input: ["text"], maxTokens: 8_000 }],
        },
      },
    }),
  );
  const runtime = await createModelRuntime({
    authPath: join(store, "auth.json"),
    modelsPath,
    catalogBaseUrl: stub.url,
  });
  const factory = createPiSessionFactory({ agentDir: join(root, "pi") });
  const { supervisor, inbox } = setup(fakeCrewmate(), {
    open: async (spec) => {
      mkdirSync(spec.cwd, { recursive: true });
      const session = await factory.open({
        ...spec,
        binding: { backend: "pi", runtime },
        model: MODEL,
      });
      opened.push(session);
      return session;
    },
  });
  const { taskId } = await supervisor.intake.commission({
    title: "Read the deploy logs",
    intent: intentOf(GOAL),
  });
  for (let failure = 1; failure <= FAILURES; failure++) {
    await vi.waitFor(() => expect(inbox.outage(taskId).failures).toBe(failure), {
      timeout: 20_000,
    });
    // Past the honest retry's longest backoff, then the lane's sweep the minute ticker runs.
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    await supervisor.watch.sweepInbox(Date.now());
    await tick();
  }
  await vi.waitFor(() => expect(inbox.outage(taskId).failures).toBe(0), { timeout: 20_000 });
  await vi.waitFor(() => expect(inbox.allFor(taskId)).toEqual([]));

  const turnRequests = stub.requests;
  expect(turnRequests.length).toBeGreaterThan(FAILURES);
  // No request carries the words twice. The one the provider answered carries them once, and
  // one short line for each failed turn in their place.
  for (const request of turnRequests)
    expect(count(request.raw, `Goal: ${GOAL}`)).toBeLessThanOrEqual(1);
  const answered = turnRequests.at(-1)?.raw ?? "";
  expect(count(answered, `Goal: ${GOAL}`)).toBe(1);
  expect(count(answered, PROVIDER_FAILED_RETRY_LINE)).toBe(FAILURES);
  // The saved conversation holds one copy of them.
  const record = opened.at(-1)?.recordPath();
  expect(record).toBeTruthy();
  expect(count(readFileSync(record as string, "utf8"), `Goal: ${GOAL}`)).toBe(1);
  // Eleven real Pi turns over loopback: well under a second each here, but past the 5 s
  // default on a loaded runner. Each wait above is bounded by its own timeout.
}, 60_000);
