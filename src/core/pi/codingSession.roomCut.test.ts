/**
 * Issue #984: a first mate conversation on a ChatGPT model filled to about
 * 1,700 tokens short of its 500,000-token window, and from then on every
 * reply and every summary came back cut off, with no recovery and no error.
 * Pi's output clamp left each request about 16 tokens of room, the service
 * stopped there for length, and the app kept the cut words as the answer.
 * The approved fix (docs/firstmate-runaway-hardening.md, "Conversation
 * length"): a reply that stops for length on a request Pi's clamp trimmed
 * for room is the context limit, held while Pi summarizes and retries once,
 * dropped if that works, and otherwise a failed turn marked as the context
 * limit that carries none of the cut words; a crewmate's summary trimmed for
 * room that stopped for length is the context limit too. The rest of the
 * #984 plan: a reply that stops for length with its whole allowance fails
 * naming it instead of keeping its cut words (B); a summary that runs out of
 * time or is refused as too large ends the conversation as the context limit,
 * with nothing more sent to the service (D); and a summary is written with
 * the model's own output allowance (E). Real Pi sessions, as the first
 * mate's seat and a crewmate open them, on a loopback stand-in for the Codex
 * service.
 */
import { join } from "node:path";
import type { SummaryPoint } from "@shared/summaryPoint";
import { afterEach, expect, it } from "vitest";
import {
  type CodexAnswer,
  type CodexRequest,
  type CodexStandIn,
  codexStandInRuntime,
  startCodexStandIn,
} from "../../../tests/helpers/codexDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import { type ManualClock, manualClock } from "../../../tests/helpers/manualClock";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import {
  FIRSTMATE_MAX_OUTPUT_TOKENS,
  FIRSTMATE_REQUEST_TIMEOUT_MS,
  FIRSTMATE_TURN_TIMEOUT_MS,
} from "../orchestrator/seat";
import { TICK_PERIOD_MS } from "../orchestrator/ticker";
import { BoundsWatcher } from "../session/bounds";
import { summaryCompaction } from "../session/compaction";
import type { ModelSession, SessionEvent } from "../session/session";
import { customCatalog } from "./customApiModels";
import { ROOM_CUT_TEXT } from "./failedTurns";
import { catalogRefreshesSettled } from "./modelRuntime";
import { createPiSessionFactory, PAST_WINDOW_TEXT } from "./session";
import { SUMMARY_FAILED_TEXT } from "./summaryLimit";

const PROVIDER = "fm-codex-standin";
/** The reporter's model family: a 500,000-token window. */
const MODEL = "gpt-6.1-sol";
const CATALOG = customCatalog().find(
  (model) => model.provider === "openai-codex" && model.id === MODEL,
);
/** The words the service wrote before it stopped for length. */
const CUT_WORDS = "The crew reports three tasks waiting and one";
const SUMMARY =
  "## Goal\nKeep the crew moving.\n## Progress\n- [x] The crew read the status updates.";

let service: CodexStandIn | undefined;
let opened: ModelSession | undefined;
afterEach(async () => {
  opened?.dispose();
  await opened?.closed();
  await catalogRefreshesSettled();
  await service?.close();
  opened = undefined;
  service = undefined;
});

/** The service answering what it was sent: a reply allowed 16 tokens or fewer stops there for length. */
function honest(request: CodexRequest): CodexAnswer {
  if (request.maxOutputTokens !== undefined && request.maxOutputTokens <= 16)
    return { text: CUT_WORDS, stop: "length", output: 16 };
  return { text: request.summary ? SUMMARY : "Aye.", stop: "complete" };
}

async function open(
  answer: (request: CodexRequest) => CodexAnswer,
  who: "seat" | "crewmate",
  options: {
    summaryPoint?: SummaryPoint;
    summaryTimeoutMs?: number;
    /** The seat's watched bounds, on this clock; none when absent. */
    watched?: { clock: ManualClock; requestTimeoutMs: number; turnTimeoutMs: number };
  } = {},
): Promise<{ session: ModelSession; events: SessionEvent[] }> {
  service = await startCodexStandIn(answer);
  const root = scratchDir("infinitary-pi-room-cut-");
  const runtime = await codexStandInRuntime(service.url, join(root, "store"), PROVIDER, MODEL);
  const model = { provider: PROVIDER, id: MODEL };
  // The reporter's Settings choice: summarize at 500,000.
  const compaction = () => summaryCompaction(options.summaryPoint ?? 500_000);
  const pi = createPiSessionFactory({
    agentDir: join(root, "pi"),
    ...(options.summaryTimeoutMs ? { summaryTimeoutMs: options.summaryTimeoutMs } : {}),
  });
  const factory = options.watched ? new BoundsWatcher(options.watched.clock).factory(pi) : pi;
  const session = await factory.open(
    who === "seat"
      ? seatSpec({
          cwd: join(root, "home"),
          sessionsDir: join(root, "sessions"),
          binding: { backend: "pi", runtime },
          model,
          tools: await firstmateTools(),
          compaction,
          requestTimeoutMs: options.watched?.requestTimeoutMs ?? 0,
          turnTimeoutMs: options.watched?.turnTimeoutMs ?? 0,
        })
      : {
          ...codingSpec({
            binding: { backend: "pi", runtime },
            cwd: root,
            model,
            recordDir: join(root, "sessions"),
          }),
          compaction,
        },
  );
  opened = session;
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, events };
}

const ROW =
  "The crew verified the saved draft, re-ran the checks on the batch, and kept the task records current.\n";
/** About `tokens` of status rows, in the stand-in's count. */
const rows = (tokens: number) => ROW.repeat(Math.ceil((tokens * 4) / ROW.length));

/** Grow the conversation in operational updates until its last request was about `target` tokens. */
async function grow(session: ModelSession, target: number): Promise<void> {
  for (let turn = 0; (service?.requests.at(-1)?.inputTokens ?? 0) < target - 88_000; turn++)
    await session.prompt(`[fm-op] context (not the user)\n${rows(88_000)}\nturn ${turn}`);
  const fill = target - (service?.requests.at(-1)?.inputTokens ?? 0) - 30;
  if (fill > 1_000) await session.prompt(`[fm-op] context (not the user)\n${rows(fill)}\nfill`);
}

/** The reporter's operational update: 65,103 characters of crew status. */
const STATUS =
  "[fm-op] crew status: task waiting on review, branch pushed, checks green, card up.\n";
const UPDATE = STATUS.repeat(Math.ceil(65_103 / STATUS.length)).slice(0, 65_103);

/** What one prompt delivered and sent. */
async function promptOnce(
  opened: { session: ModelSession; events: SessionEvent[] },
  text: string,
): Promise<{ events: SessionEvent[]; requests: CodexRequest[] }> {
  const fromEvent = opened.events.length;
  const fromRequest = service?.requests.length ?? 0;
  await opened.session.prompt(text);
  return {
    events: opened.events.slice(fromEvent),
    requests: (service?.requests ?? []).slice(fromRequest),
  };
}

const failures = (events: readonly SessionEvent[]) =>
  events.filter((event) => event.type === "turn_failed");
const closings = (events: readonly SessionEvent[]) =>
  events.flatMap((event) => (event.type === "turn_closed" && event.text ? [event.text] : []));

it("ends a nearly full seat's turn as the context limit when its reply is cut for lack of room", async () => {
  // The service rejects every summary, short of the limit, so the summary the seat's size check
  // makes before a message fails without ending the conversation and the conversation stays
  // full; and it writes a long answer, which fills any allowance Pi's clamp trimmed below the
  // seat's whole one. (A summary failed at the limit ends the conversation at the next message
  // instead: codingSession.summaryFits.test.ts.)
  const seat = await open((request) => {
    const asked = request.maxOutputTokens ?? 0;
    if (request.summary) return { refused: { status: 400, message: "The summary was rejected." } };
    if (asked < FIRSTMATE_MAX_OUTPUT_TOKENS)
      return { text: CUT_WORDS, stop: "length", output: asked };
    return { text: "Aye.", stop: "complete" };
  }, "seat");
  // Filled in updates of 10,000 tokens, past where the size check summarizes, until a reply is
  // trimmed while the message still fits the window's measure.
  const trimmed = (sent: { requests: CodexRequest[] }) =>
    sent.requests.some(
      (request) => !request.summary && (request.maxOutputTokens ?? 0) < FIRSTMATE_MAX_OUTPUT_TOKENS,
    );
  let sent = await promptOnce(seat, rows(10_000));
  for (let turn = 0; turn < 60 && !trimmed(sent); turn++)
    sent = await promptOnce(seat, rows(10_000));
  const { events, requests } = sent;
  // The size check's summary failed and the message went anyway; Pi's clamp trimmed the reply,
  // which the service cut, and Pi's own summary after it was rejected too.
  expect(requests.map((request) => request.summary)).toEqual([true, false, true]);
  expect(requests[1]?.maxOutputTokens).toBeLessThan(FIRSTMATE_MAX_OUTPUT_TOKENS);
  expect(failures(events)).toEqual([
    expect.objectContaining({ type: "turn_failed", contextOverflow: true, error: ROOM_CUT_TEXT }),
  ]);
  expect(closings(events)).toEqual([]);
});

it("drops a crewmate's reply cut for lack of room when Pi's summary makes room and its retry answers", async () => {
  const REPORT = "Write the full deploy report.";
  const FULL = "The full deploy report: every check passed.";
  // A long answer: it fills any allowance smaller than the model's whole output.
  const crewmate = await open((request) => {
    if (request.summary) return { text: SUMMARY, stop: "complete" };
    const asked = request.maxOutputTokens ?? 0;
    if (request.raw.includes(REPORT) && asked < (CATALOG?.maxTokens ?? 0))
      return { text: CUT_WORDS, stop: "length", output: asked };
    return { text: request.raw.includes(REPORT) ? FULL : "Aye.", stop: "complete" };
  }, "crewmate");
  // Large enough that Pi's clamp trims the reply, small enough that a summary still has room.
  await grow(crewmate.session, 340_000);
  const { events, requests } = await promptOnce(crewmate, REPORT);
  const trimmed = requests[0]?.maxOutputTokens ?? 0;
  expect(trimmed).toBeLessThan(CATALOG?.maxTokens ?? 0);
  expect(requests.map((request) => [request.summary, request.maxOutputTokens])).toEqual([
    [false, trimmed],
    [true, expect.any(Number)],
    [false, CATALOG?.maxTokens],
  ]);
  expect(failures(events)).toEqual([]);
  expect(events).toContainEqual({ type: "context_compacted", turn: "goes-on" });
  expect(closings(events)).toEqual([FULL]);
});

it("ends a crewmate's turn as the context limit when its summary is cut for lack of room", async () => {
  const crewmate = await open(honest, "crewmate");
  await grow(crewmate.session, 479_700);
  const { events, requests } = await promptOnce(crewmate, UPDATE);
  // The summary before sending was cut; the update itself was never sent.
  expect(requests.map((request) => [request.summary, request.maxOutputTokens])).toEqual([
    [true, 16],
  ]);
  expect(failures(events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: PAST_WINDOW_TEXT,
    }),
  ]);
});

// B of the #984 plan: a reply cut at its whole allowance fails visibly, as the Claude seat's does.
it("fails a seat's turn naming the allowance when its reply stops for length with all of it", async () => {
  const seat = await open(
    (request) =>
      request.summary
        ? { text: SUMMARY, stop: "complete" }
        : { text: CUT_WORDS, stop: "length", output: request.maxOutputTokens ?? 0 },
    "seat",
  );
  const { events, requests } = await promptOnce(seat, "Write the full deploy report.");
  expect(requests.map((request) => request.maxOutputTokens)).toEqual([FIRSTMATE_MAX_OUTPUT_TOKENS]);
  expect(failures(events)).toEqual([
    {
      type: "turn_failed",
      taskId: expect.any(String),
      error: "Answer kept running past the 8192-token limit",
    },
  ]);
  expect(closings(events)).toEqual([]);
});

/** Operational updates of about 60,000 tokens until Pi has asked for a summary. */
async function growUntilSummary(session: ModelSession): Promise<void> {
  for (let turn = 0; turn < 8 && !service?.requests.some((request) => request.summary); turn++)
    await session.prompt(`[fm-op] context (not the user)\n${rows(60_000)}\nturn ${turn}`);
  expect(service?.requests.some((request) => request.summary)).toBe(true);
}

// E of the #984 plan: a summary is written with the model's own allowance, not the seat's per-reply cap.
it("sends a seat's summary with the model's own output allowance", async () => {
  const seat = await open(honest, "seat", { summaryPoint: 150_000 });
  await growUntilSummary(seat.session);
  const summaries = service?.requests.filter((request) => request.summary) ?? [];
  expect(summaries.map((request) => request.maxOutputTokens)).toEqual([CATALOG?.maxTokens]);
  expect(CATALOG?.maxTokens).toBeGreaterThan(FIRSTMATE_MAX_OUTPUT_TOKENS);
});

// D of the #984 plan, the timeout case from @SpeakableAuto's comment on the issue.
it.each([
  ["runs out of time", { silent: true } as const],
  [
    "is refused as too large",
    {
      refused: {
        status: 400,
        message: "Your input exceeds the context window of this model. Please adjust your input.",
      },
    },
  ],
])(
  "ends a seat's conversation as the context limit once its summary %s",
  async (_, summary) => {
    const seat = await open(
      (request) => (request.summary ? summary : { text: "Aye.", stop: "complete" }),
      "seat",
      { summaryPoint: 150_000, summaryTimeoutMs: 300 },
    );
    await growUntilSummary(seat.session);
    // Pi's retries of a summary that ran out of time are never sent.
    expect(service?.requests.filter((request) => request.summary)).toHaveLength(1);
    const { events, requests } = await promptOnce(seat, UPDATE);
    // Nothing more reaches the service: no summary tried again, and no reply sent past the point.
    expect(requests).toEqual([]);
    expect(failures(events)).toEqual([
      expect.objectContaining({
        type: "turn_failed",
        contextOverflow: true,
        error: SUMMARY_FAILED_TEXT,
      }),
    ]);
    expect(closings(events)).toEqual([]);
  },
  30_000,
);

it("ends a crewmate's turn as the context limit when its size-check summary runs out of time", async () => {
  const crewmate = await open(
    (request) => (request.summary ? { silent: true } : { text: "Aye.", stop: "complete" }),
    "crewmate",
    { summaryTimeoutMs: 300 },
  );
  await grow(crewmate.session, 479_700);
  const { events, requests } = await promptOnce(crewmate, UPDATE);
  // Only the summary went out, once with none of Pi's retries; the update itself was never sent.
  expect(requests.map((request) => request.summary)).toEqual([true]);
  expect(failures(events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: PAST_WINDOW_TEXT,
    }),
  ]);
}, 30_000);

/**
 * Send operational updates until one makes Pi summarize, then move the
 * watched clock a tick at a time while that summary stays silent, until the
 * prompt settles: the summary the watcher cut, as issue #370's was.
 */
async function cutSummary(session: ModelSession, clock: ManualClock): Promise<number> {
  for (let turn = 0; turn < 8; turn++) {
    const prompt = session.prompt(`[fm-op] context (not the user)\n${rows(60_000)}\nturn ${turn}`);
    let settled = false;
    void prompt.finally(() => {
      settled = true;
    });
    while (!settled && !service?.requests.some((request) => request.summary))
      await new Promise((resolve) => setTimeout(resolve, 5));
    let ticks = 0;
    while (!settled && ticks < 30) {
      clock.advance(TICK_PERIOD_MS);
      ticks += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await prompt;
    if (ticks > 0) return ticks;
  }
  throw new Error("Pi never summarized.");
}

// Issue #370: the first mate's request bound cutting its summary is that summary out of time (D).
it("ends a seat's conversation as the context limit once its request bound cuts the summary", async () => {
  const clock = manualClock();
  const seat = await open(
    (request) => (request.summary ? { silent: true } : { text: "Aye.", stop: "complete" }),
    "seat",
    {
      summaryPoint: 150_000,
      watched: {
        clock,
        requestTimeoutMs: FIRSTMATE_REQUEST_TIMEOUT_MS,
        turnTimeoutMs: FIRSTMATE_TURN_TIMEOUT_MS,
      },
    },
  );
  // The bound fires at the first tick past 300 seconds.
  expect(await cutSummary(seat.session, clock)).toBe(5);
  const { events, requests } = await promptOnce(seat, UPDATE);
  expect(requests).toEqual([]);
  expect(failures(events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: SUMMARY_FAILED_TEXT,
    }),
  ]);
});

// The captain's choice when the request bound cuts the summary the size check writes before a
// message that fits without it: cut only that summary, answer the message, and end the
// conversation at the next one, as a summary failed at the limit there does (D).
it("answers the message when its request bound cuts the summary written before it, then ends the conversation", async () => {
  const clock = manualClock();
  const seat = await open(
    (request) => (request.summary ? { silent: true } : { text: "Aye.", stop: "complete" }),
    "seat",
    {
      watched: {
        clock,
        requestTimeoutMs: FIRSTMATE_REQUEST_TIMEOUT_MS,
        turnTimeoutMs: FIRSTMATE_TURN_TIMEOUT_MS,
      },
    },
  );
  let cut: { events: SessionEvent[]; requests: CodexRequest[] } | undefined;
  for (let turn = 0; !cut && turn < 80; turn++) {
    const fromEvent = seat.events.length;
    const fromRequest = service?.requests.length ?? 0;
    const prompt = seat.session.prompt(
      `[fm-op] context (not the user)\n${rows(10_000)}\nturn ${turn}`,
    );
    let settled = false;
    void prompt.finally(() => {
      settled = true;
    });
    const sent = () => (service?.requests ?? []).slice(fromRequest);
    while (!settled && sent().length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    // Hold the clock still once the reply is sent: only the silent summary runs out of time.
    while (!settled && sent()[0]?.summary && sent().length === 1) {
      clock.advance(TICK_PERIOD_MS);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await prompt;
    if (sent()[0]?.summary) cut = { events: seat.events.slice(fromEvent), requests: sent() };
  }
  // Only the summary was cut: the message went out and its answer closed the turn.
  expect(cut?.requests.map((request) => request.summary)).toEqual([true, false]);
  expect(failures(cut?.events ?? [])).toEqual([]);
  expect(closings(cut?.events ?? [])).toEqual(["Aye."]);
  // The next message is the context limit at once: its conversation's summary cannot be written.
  const next = await promptOnce(seat, `[fm-op] context (not the user)\n${rows(10_000)}`);
  expect(next.requests).toEqual([]);
  expect(failures(next.events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: SUMMARY_FAILED_TEXT,
    }),
  ]);
});

it("keeps a seat's conversation when the whole-turn bound cuts its summary", async () => {
  const clock = manualClock();
  let summaries = 0;
  const seat = await open(
    (request) => {
      if (!request.summary) return { text: "Aye.", stop: "complete" };
      summaries += 1;
      return summaries === 1 ? { silent: true } : { text: SUMMARY, stop: "complete" };
    },
    "seat",
    // The turn bound falls due before the request bound.
    {
      summaryPoint: 150_000,
      watched: { clock, requestTimeoutMs: 300_000, turnTimeoutMs: 120_000 },
    },
  );
  expect(await cutSummary(seat.session, clock)).toBe(2);
  const { events, requests } = await promptOnce(seat, "REPLY-1: yes, go ahead.");
  // The reply goes out and Pi summarizes again: the conversation was never ended.
  expect(requests.filter((request) => !request.summary)).toHaveLength(1);
  expect(summaries).toBe(2);
  expect(failures(events)).toEqual([]);
  expect(closings(events)).toEqual(["Aye."]);
});
