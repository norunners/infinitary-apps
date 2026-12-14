/**
 * Issue #984: a first mate conversation on a ChatGPT model filled to about
 * 1,700 tokens short of its 500,000-token window, and from then on every
 * reply and every summary came back cut off. Pi counts its own summary
 * request at 3.5 characters a token, so near a full window the summary had
 * no room left to be written. The approved fix (docs/firstmate-runaway-
 * hardening.md, "Conversation length"): the first mate's seat measures each
 * message before sending, as a crewmate's session does, and both summarize
 * before sending while a summary still fits - when the request Pi's
 * compactor would send, as Pi's clamp counts it, would leave the summary less
 * than 16,384 tokens above the clamp's 4,096-token margin. A summary that
 * fails there does not fail a message that fits, and Automatic's points stay
 * where a summary already fits. Issue #984's plan, row D, with the choice made
 * for this early summary: one that fails at the limit lets that message be
 * answered and ends the conversation at the next one. Real Pi sessions, as the first mate's seat
 * and a crewmate open them, on a loopback stand-in for the Codex service.
 */
import { join } from "node:path";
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
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import type { SummaryPoint } from "../../shared/summaryPoint";
import { FIRSTMATE_MAX_OUTPUT_TOKENS } from "../orchestrator/seat";
import { summaryCompaction } from "../session/compaction";
import type { ModelSession, SessionEvent } from "../session/session";
import { catalogRefreshesSettled } from "./modelRuntime";
import { createPiSessionFactory, PAST_WINDOW_TEXT } from "./session";
import { SUMMARY_FAILED_TEXT } from "./summaryLimit";

const PROVIDER = "fm-codex-standin";
/** The reporter's model family: a 500,000-token window, priced higher past 272,000. */
const LARGE = "gpt-6.1-sol";
/** A 272,000-token window, priced higher past 272,000. */
const SMALL = "gpt-5.6-sol";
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
    return { text: "The crew reports three", stop: "length", output: 16 };
  return { text: request.summary ? SUMMARY : "Aye.", stop: "complete" };
}

async function open(
  answer: (request: CodexRequest) => CodexAnswer,
  who: "seat" | "crewmate",
  point: SummaryPoint,
  model = LARGE,
): Promise<{ session: ModelSession; events: SessionEvent[] }> {
  service = await startCodexStandIn(answer);
  const root = scratchDir("infinitary-pi-summary-fits-");
  const runtime = await codexStandInRuntime(service.url, join(root, "store"), PROVIDER, model);
  const chosen = { provider: PROVIDER, id: model };
  const compaction = () => summaryCompaction(point);
  const session = await createPiSessionFactory({ agentDir: join(root, "pi") }).open(
    who === "seat"
      ? seatSpec({
          cwd: join(root, "home"),
          sessionsDir: join(root, "sessions"),
          binding: { backend: "pi", runtime },
          model: chosen,
          tools: await firstmateTools(),
          compaction,
          requestTimeoutMs: 0,
          turnTimeoutMs: 0,
        })
      : {
          ...codingSpec({
            binding: { backend: "pi", runtime },
            cwd: root,
            model: chosen,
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

/** The reporter's operational update: 65,103 characters of crew status. */
const STATUS =
  "[fm-op] crew status: task waiting on review, branch pushed, checks green, card up.\n";
const UPDATE = STATUS.repeat(Math.ceil(65_103 / STATUS.length)).slice(0, 65_103);

/** What one prompt sent, in order, and delivered. */
type Sent = { requests: CodexRequest[]; events: SessionEvent[] };

async function promptOnce(
  opened: { session: ModelSession; events: SessionEvent[] },
  text: string,
): Promise<Sent> {
  const fromEvent = opened.events.length;
  const fromRequest = service?.requests.length ?? 0;
  await opened.session.prompt(text);
  return {
    events: opened.events.slice(fromEvent),
    requests: (service?.requests ?? []).slice(fromRequest),
  };
}

/** Operational updates of `step` tokens each, `count` of them, as a long day of crew news fills a conversation. */
async function grow(
  opened: { session: ModelSession; events: SessionEvent[] },
  count: number,
  step: number,
): Promise<Sent[]> {
  const prompts: Sent[] = [];
  for (let turn = 0; turn < count; turn++)
    prompts.push(
      await promptOnce(opened, `[fm-op] context (not the user)\n${rows(step)}\nturn ${turn}`),
    );
  return prompts;
}

const failures = (events: readonly SessionEvent[]) =>
  events.filter((event) => event.type === "turn_failed");
const closings = (events: readonly SessionEvent[]) =>
  events.flatMap((event) => (event.type === "turn_closed" && event.text ? [event.text] : []));
/** Whether a prompt sent a summary before its first turn request: the size check's own summary. */
const summarizedFirst = (sent: Sent) => sent.requests[0]?.summary === true;

/** A day of operational updates, 10,000 tokens each, as the reporter's conversation filled. */
const STEP = 10_000;

for (const [point, who] of [
  [500_000, "seat"],
  ["model", "seat"],
  [500_000, "crewmate"],
] as const) {
  it(`a ${who} at ${point} summarizes before the reporter's update fills it, then answers in full`, async () => {
    const fm = await open(honest, who, point);
    // Grown toward the window: 46 updates reach past 470,000 tokens without a summary.
    const prompts = await grow(fm, 46, STEP);
    const update = await promptOnce(fm, UPDATE);
    const all = [...prompts, update];
    // The size check summarized before a message, and that summary had room to be written.
    const early = all.filter(summarizedFirst);
    expect(early.length).toBeGreaterThan(0);
    for (const sent of early) expect(sent.requests[0]?.maxOutputTokens).toBeGreaterThan(16);
    // No request was ever left Pi's one-token room, and nothing failed.
    const requests = all.flatMap((sent) => sent.requests);
    expect(requests.filter((request) => (request.maxOutputTokens ?? 0) <= 16)).toEqual([]);
    expect(all.flatMap((sent) => failures(sent.events))).toEqual([]);
    // The update itself went with the whole allowance and was answered.
    const turn = update.requests.filter((request) => !request.summary);
    if (who === "seat") expect(turn.at(-1)?.maxOutputTokens).toBe(FIRSTMATE_MAX_OUTPUT_TOKENS);
    expect(closings(update.events)).toEqual(["Aye."]);
  });
}

it("ends a seat's message larger than its model's window as the context limit, with no request sent", async () => {
  const fm = await open(honest, "seat", 500_000);
  const { events, requests } = await promptOnce(fm, rows(520_000));
  expect(requests).toEqual([]);
  expect(failures(events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: PAST_WINDOW_TEXT,
    }),
  ]);
});

it("sends a message that fits when the summary before it fails", async () => {
  // Every summary stops for length: Pi throws it away as incomplete.
  const fm = await open(
    (request) =>
      request.summary
        ? { text: "## Goal\nKeep", stop: "length", output: request.maxOutputTokens ?? 0 }
        : honest(request),
    "seat",
    500_000,
  );
  const prompts: Sent[] = [];
  // Until the first message the size check summarized before.
  while (!prompts.some(summarizedFirst) && prompts.length < 60)
    prompts.push(...(await grow(fm, 1, STEP)));
  const tried = prompts.at(-1);
  // Its summary failed, and the message still went with its whole allowance and was answered.
  expect(tried?.requests.map((request) => [request.summary, request.maxOutputTokens])).toEqual([
    [true, expect.any(Number)],
    [false, FIRSTMATE_MAX_OUTPUT_TOKENS],
  ]);
  expect(failures(tried?.events ?? [])).toEqual([]);
  expect(closings(tried?.events ?? [])).toEqual(["Aye."]);
});

it("ends the conversation at the next message, with nothing sent, once the summary before a fitting one failed at the limit", async () => {
  // Every summary stops for length on a request Pi's clamp trimmed for room: written at the limit.
  const fm = await open(
    (request) =>
      request.summary
        ? { text: "## Goal\nKeep", stop: "length", output: request.maxOutputTokens ?? 0 }
        : honest(request),
    "seat",
    500_000,
  );
  const prompts: Sent[] = [];
  while (!prompts.some(summarizedFirst) && prompts.length < 60)
    prompts.push(...(await grow(fm, 1, STEP)));
  // That message was answered, and Pi's retry of its summary was never sent.
  const tried = prompts.at(-1);
  expect(tried?.requests.map((request) => request.summary)).toEqual([true, false]);
  expect(closings(tried?.events ?? [])).toEqual(["Aye."]);
  // The next message is the context limit at once: its conversation's summary cannot be written.
  const next = await promptOnce(fm, `[fm-op] context (not the user)\n${rows(STEP)}`);
  expect(next.requests).toEqual([]);
  expect(failures(next.events)).toEqual([
    expect.objectContaining({
      type: "turn_failed",
      contextOverflow: true,
      error: SUMMARY_FAILED_TEXT,
    }),
  ]);
  expect(closings(next.events)).toEqual([]);
});

for (const model of [LARGE, SMALL]) {
  it(`Automatic on ${model} summarizes first once the conversation passes 255,616 tokens, as before`, async () => {
    // Both models price input higher past 272,000; Automatic's point is that step less Pi's 16,384 reserve.
    const point = 272_000 - 16_384;
    const fm = await open(honest, "seat", "automatic", model);
    const prompts = await grow(fm, 26, STEP);
    const first = prompts.findIndex((sent) => sent.requests.some((request) => request.summary));
    expect(first).toBeGreaterThan(0);
    // Nothing was summarized while every request stayed at or under the point.
    const before = prompts.slice(0, first).flatMap((sent) => sent.requests);
    expect(before.every((request) => request.inputTokens <= point)).toBe(true);
    // The first summary came at the message that passes it: the last request before it plus one update.
    const last = before.at(-1)?.inputTokens ?? 0;
    const growth = last - (prompts[first - 2]?.requests.at(-1)?.inputTokens ?? 0);
    expect(last + growth).toBeGreaterThan(point);
    expect(prompts.flatMap((sent) => failures(sent.events))).toEqual([]);
  });
}
