/**
 * The bug this guards: a Pi crewmate whose provider answered "overloaded"
 * twice in a row kept the first retry open for the rest of its turn, so crew
 * status named "inside retry" for a retry that had ended, in place of the
 * model request the turn waited on. Pi starts each attempt with its own
 * `auto_retry_start` but ends the run once, naming only its last attempt.
 * A real CrewSupervisor (tests/helpers/crewHarness.ts) runs a real Pi coding
 * session, with the crewmate's own retry bound, against a loopback provider.
 *
 * The provider is not a custom API one (`isCustomApiProvider`), whose sessions
 * turn Pi's retry off.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  startStubApi,
  writeAnthropicEvent,
  writeAnthropicToolUse,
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
import type { ModelSession, SessionEvent } from "../session/session";

fakeCrewTimersEachTest();

const MODEL = { provider: "fm-stub", id: "stub-1" };
const MINUTE = 60_000;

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

/** Anthropic's overload as it arrives mid-stream: a 200 stream whose first event is an error. */
function overloaded(n: number, res: ServerResponse): void {
  beginAnthropicStream(res, 42, n);
  writeAnthropicEvent(res, "error", {
    type: "error",
    error: { type: "overloaded_error", message: "Overloaded" },
  });
  res.end();
}

it("names the open model request, not an ended retry, after two overloaded answers in a row", async () => {
  const stub = await startStubApi();
  api = stub;
  stub.answer((request, res) => {
    if (request.n <= 2) return overloaded(request.n, res);
    beginAnthropicStream(res, 42, request.n);
    if (request.n === 3) {
      writeAnthropicToolUse(res, 0, { id: "toolu_ls", name: "ls", args: {} });
      finishAnthropicStream(res, "tool_use", 5);
    }
    // The fourth request's reply has begun and its words never come.
  });
  const root = scratchDir("infinitary-pi-retries-");
  const store = join(root, "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [MODEL.provider]: {
          name: "Retries stub",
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
  const seen: SessionEvent[] = [];
  const { supervisor } = setup(fakeCrewmate(), {
    open: async (spec) => {
      mkdirSync(spec.cwd, { recursive: true });
      const session = await factory.open({
        ...spec,
        binding: { backend: "pi", runtime },
        model: MODEL,
      });
      session.subscribe((event) => seen.push(event));
      opened.push(session);
      return session;
    },
  });
  // Pi's retry backoff sleeps on the fake clock, which moves only while the
  // session's newest step is a retry's start; the provider answers in real time.
  const backingOff = () =>
    seen.findLast(
      (event) =>
        event.type === "request_started" ||
        (event.type === "tool_start" && event.toolName === "retry"),
    )?.type === "tool_start";
  const { taskId } = await supervisor.intake.commission({
    title: "List the files",
    intent: intentOf("list the files in the working copy"),
  });
  await vi.waitFor(
    async () => {
      if (backingOff()) await vi.advanceTimersByTimeAsync(1_000);
      expect(stub.requests).toHaveLength(4);
    },
    { timeout: 4_000, interval: 20 },
  );
  await tick();
  // Both overloaded answers started a retry of their own.
  expect(
    seen.filter((event) => event.type === "tool_start" && event.toolName === "retry"),
  ).toHaveLength(2);

  // The model's reply stays away past the twenty-minute check.
  vi.setSystemTime(Date.now() + 21 * MINUTE);
  supervisor.watch.checkQuietTasks(Date.now());
  await tick();
  expect(supervisor.facts.crewStatus(taskId)[0]?.waiting).toBe("model request open 21m");
});
