/**
 * A crewmate's conversation is measured against its model's context window
 * before each prompt is sent (issue #703: a crewmate's conversation grew to
 * 154 MB and each turn built a request of about 145 million characters,
 * which ran the app out of memory). The expected behavior is the approved
 * fix's (docs/inbox.md, "The honest retry"): a prompt that fits is sent as
 * before; one that cannot fit even after Pi's own compactor shortens the
 * conversation ends the turn as the context-limit failure with no request
 * sent; and a conversation that alone already passes the window is not
 * compacted either, since that summary request would carry all of it. Real
 * Pi coding sessions, as a crewmate opens them, against a loopback provider
 * that keeps every request it receives.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  answerText,
  type StubApi,
  startStubApi,
  writeAnthropicError,
} from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ModelSession, SessionBounds, SessionEvent } from "../session/session";
import { catalogRefreshesSettled, createModelRuntime } from "./modelRuntime";
import { createPiSessionFactory } from "./session";
import type { ModelRuntime } from "./types";

const PROVIDER = "fm-window";
/** A model with a small window, and one with room enough to grow a conversation past it. */
const SMALL = { provider: PROVIDER, id: "small", window: 40_000 };
const LARGE = { provider: PROVIDER, id: "large", window: 1_000_000 };
/** Room for more than Pi keeps unfolded (20,000 tokens) beside a prompt, so shortening can make room. */
const MEDIUM = { provider: PROVIDER, id: "medium", window: 48_000 };

let api: StubApi | undefined;
const sessions: ModelSession[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.dispose();
    await session.closed();
  }
  await catalogRefreshesSettled();
  await api?.close();
  api = undefined;
});

async function world(): Promise<{ runtime: ModelRuntime; root: string; stub: StubApi }> {
  // Every request counts, a summary request as much as a turn's.
  const stub = await startStubApi(() => true);
  api = stub;
  const root = scratchDir("infinitary-pi-window-");
  const store = join(root, "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [PROVIDER]: {
          name: "Window stub",
          baseUrl: stub.url,
          api: "anthropic-messages",
          apiKey: "stub-key",
          models: [SMALL, LARGE, MEDIUM].map((model) => ({
            id: model.id,
            name: model.id,
            input: ["text"],
            maxTokens: 8_000,
            contextWindow: model.window,
          })),
        },
      },
    }),
  );
  const runtime = await createModelRuntime({
    authPath: join(store, "auth.json"),
    modelsPath,
    catalogBaseUrl: stub.url,
  });
  mkdirSync(join(root, "work"));
  return { runtime, root, stub };
}

async function open(
  w: { runtime: ModelRuntime; root: string },
  model: { provider: string; id: string },
  sessionFile?: string,
  bounds?: SessionBounds,
): Promise<{ session: ModelSession; events: SessionEvent[] }> {
  const session = await createPiSessionFactory({ agentDir: join(w.root, "pi") }).open({
    ...codingSpec({
      binding: { backend: "pi", runtime: w.runtime },
      cwd: join(w.root, "work"),
      model: { provider: model.provider, id: model.id },
      recordDir: join(w.root, "record"),
      ...(sessionFile ? { resume: { backend: "pi" as const, sessionFile } } : {}),
    }),
    ...(bounds ? { bounds } : {}),
  });
  sessions.push(session);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, events };
}

/** About `tokens` of Pi's estimate (four characters a token) in readable words, marked to find in a request. */
function words(marker: string, tokens: number): string {
  const line = `${marker}: the crew read the deploy log and kept every line it found. `;
  return line.repeat(Math.ceil((tokens * 4) / line.length));
}

const failures = (events: readonly SessionEvent[]) =>
  events.filter((event) => event.type === "turn_failed");

it("sends a prompt that fits its model's window, as before", async () => {
  const w = await world();
  const { session, events } = await open(w, SMALL);
  await session.prompt("Summarize the deploy log.");
  expect(w.stub.requests).toHaveLength(1);
  expect(failures(events)).toEqual([]);
});

it("never sends a prompt that cannot fit its model's window, even after shortening", async () => {
  const w = await world();
  const { session, events } = await open(w, SMALL);
  const handoff = words("HANDOFF", SMALL.window);
  await session.prompt(handoff);
  expect(w.stub.requests.filter((request) => request.raw.includes("HANDOFF"))).toEqual([]);
  expect(failures(events)).toEqual([
    expect.objectContaining({ type: "turn_failed", taskId: "task-1", contextOverflow: true }),
  ]);
});

it("ends the turn with no request at all when the conversation alone is past the window", async () => {
  const w = await world();
  const first = await open(w, LARGE);
  // Grown on a model with room, as a conversation that kept every retry's words did.
  for (let turn = 0; turn < 3; turn++) await first.session.prompt(words(`TURN${turn}`, 16_000));
  expect(failures(first.events)).toEqual([]);
  const record = first.session.recordPath();
  expect(record).toBeTruthy();
  first.session.dispose();
  await first.session.closed();
  const sent = w.stub.requests.length;

  const { session, events } = await open(w, SMALL, record);
  await session.prompt("Carry on with the deploy log.");
  expect(w.stub.requests).toHaveLength(sent);
  expect(failures(events)).toEqual([
    expect.objectContaining({ type: "turn_failed", contextOverflow: true }),
  ]);
});

/** Pi's summary request wraps the old conversation in these tags. */
const isSummary = (raw: string) => raw.includes("<conversation>");

/** A conversation with older turns to fold, and a next prompt that only fits once they are folded. */
async function nearlyFull(
  w: { runtime: ModelRuntime; root: string; stub: StubApi },
  bounds?: SessionBounds,
) {
  const grown = await open(w, LARGE);
  for (let turn = 0; turn < 4; turn++) await grown.session.prompt(words(`TURN${turn}`, 8_000));
  expect(failures(grown.events)).toEqual([]);
  const record = grown.session.recordPath();
  expect(record).toBeTruthy();
  grown.session.dispose();
  await grown.session.closed();
  return open(w, MEDIUM, record, bounds);
}

it("shortens a conversation that is too long for the next prompt, then sends it", async () => {
  const w = await world();
  const { session, events } = await nearlyFull(w);
  w.stub.answer((request, res) =>
    answerText(request, res, isSummary(request.raw) ? "The crew read three log parts." : "Aye."),
  );
  await session.prompt(words("NEXT", 3_000));
  expect(w.stub.requests.filter((request) => isSummary(request.raw))).toHaveLength(1);
  const sent = w.stub.requests.filter((request) => request.raw.includes("NEXT:"));
  expect(sent).toHaveLength(1);
  expect(sent[0]?.raw).not.toContain("TURN0:");
  expect(failures(events)).toEqual([]);
});

it("ends the turn with the provider's own failure, not the context limit, when the shortening request fails", async () => {
  const w = await world();
  const { session, events } = await nearlyFull(w);
  w.stub.answer((request, res) => {
    // A refusal the provider client sends straight back: an overloaded answer would be retried
    // with backoff first, past the unit time limit, and end the same way.
    if (isSummary(request.raw))
      writeAnthropicError(res, 404, {
        type: "not_found_error",
        message: "model: medium is not available on this plan",
      });
    else answerText(request, res, "Aye.");
  });
  await session.prompt(words("NEXT", 3_000));
  expect(w.stub.requests.filter((request) => request.raw.includes("NEXT:"))).toEqual([]);
  const failed = failures(events);
  expect(failed).toHaveLength(1);
  expect(failed[0]).not.toHaveProperty("contextOverflow");
  expect(failed[0]).toEqual(
    expect.objectContaining({ error: expect.stringContaining("not available on this plan") }),
  );
});

it("ends the turn as the context limit when the provider refuses the shortening request as too long", async () => {
  const w = await world();
  const { session, events } = await nearlyFull(w);
  w.stub.answer((request, res) => {
    if (isSummary(request.raw))
      writeAnthropicError(res, 400, {
        type: "invalid_request_error",
        message: "prompt is too long: 52000 tokens > 48000 maximum",
      });
    else answerText(request, res, "Aye.");
  });
  await session.prompt(words("NEXT", 3_000));
  expect(w.stub.requests.filter((request) => request.raw.includes("NEXT:"))).toEqual([]);
  expect(failures(events)).toEqual([
    expect.objectContaining({ type: "turn_failed", contextOverflow: true }),
  ]);
});

it("ends the turn as the context limit when the provider's connection closes on the shortening request as too big", async () => {
  const w = await world();
  // Pi retries a closed connection itself, with seconds of backoff, before it throws the words
  // the catch reads; with no retries left the first close is the one it throws.
  const { session, events } = await nearlyFull(w, { request: { retries: 0 } });
  // Pi's Codex client's words for a WebSocket close 1009 (docs/inbox.md, "The honest retry"),
  // carried here by the loopback provider's error body.
  w.stub.answer((request, res) => {
    if (isSummary(request.raw))
      writeAnthropicError(res, 400, {
        type: "invalid_request_error",
        message: "WebSocket closed 1009 message too big",
      });
    else answerText(request, res, "Aye.");
  });
  await session.prompt(words("NEXT", 3_000));
  expect(w.stub.requests.filter((request) => request.raw.includes("NEXT:"))).toEqual([]);
  expect(failures(events)).toEqual([
    expect.objectContaining({ type: "turn_failed", contextOverflow: true }),
  ]);
});
