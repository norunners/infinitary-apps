import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { zstdDecompressSync } from "node:zlib";
import type { ServedSegment } from "@shared/servedFrame";
import { TASK_TITLE_MAX } from "@shared/taskTitle";
import { cutText } from "@shared/textCut";
import { CORRECTION_QUESTION } from "../../src/core/decisions/correctionQuestion";
import { ATTRIBUTING_TOOLS } from "../../src/core/orchestrator/askAttribution";
import {
  ANSWER_MISSING_ENDED_OPENING,
  ANSWER_MISSING_OPENING,
} from "../../src/core/orchestrator/captainWakes";
import { emoteMark } from "../../src/core/orchestrator/emoteMarks";
import { WELCOME_WAKE_WORDS } from "../../src/core/orchestrator/noticeWakes";
import { IN_TURN } from "../../src/core/orchestrator/openWork";
import { FINISHED_REPORT_WORDS } from "../../src/core/orchestrator/reportWakes";
import { messageBesideSourcesRefusal } from "../../src/core/orchestrator/turnSources";
import { FIRSTMATE_PERSONA, KIND_CLASSIFIER_OPENING } from "../../src/core/pi/piResources";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../../src/core/storage/sessionReader";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  writeAnthropicError,
  writeAnthropicText,
  writeAnthropicTextEnd,
  writeAnthropicTextStart,
  writeAnthropicToolUse,
} from "../helpers/anthropicDialect";
import type { ScriptedArgs, ScriptedCall } from "../helpers/scriptedCalls";
import {
  UNSAFE_DATA_READER_ALONE_MARKER,
  UNSAFE_DATA_READER_CHANGE_MARKER,
  UNSAFE_DATA_READER_MARKER,
  WRITE_ASK_ANSWER_MARKER,
} from "./apiWriteCases";
import {
  CLAUDE_CREW_PROMPT_MARKER,
  CLAUDE_ORG_REFUSAL_MESSAGE,
  crewScriptAnswer,
  MOCK_CLAUDE_HELD_PROGRESS,
} from "./crewScripts";
import { MOCK_MODEL_ID } from "./mockModels";
import {
  contextRepos,
  findCrewTaskId,
  holdsSegment,
  latestServedTurn,
  providerMessages,
  type ServedTurn,
  scriptedResponseInput,
} from "./providerRequest";
import { starterFor } from "./starters";

/**
 * A minimal OpenAI-completions-compatible server so e2e runs exercise the
 * real Pi pipeline (session -> provider request -> streamed deltas -> card)
 * without real credentials or network. The app points at it through its
 * app-scoped models.json - exactly how a real custom provider would connect
 * (`mockModels.ts`). It answers the first mate's own commands, a journey's
 * scenarios (`scenarios/`) and the built-in crew scripts (`crewScripts.ts`),
 * and reads each request through `providerRequest.ts`.
 */
export const MOCK_COMPLETION_TEXT =
  "Steady as she goes. The worktree is ready and this report streamed from the mock provider.";

/** Where the fetch probe card aims: the mock server itself, which counts every hit. */
export const CARD_FETCH_PROBE_PATH = "/card-fetch-probe";
export const SCRIPT_CARD_TITLES = {
  canvas: "Canvas probe",
  fetch: "Fetch probe",
  runaway: "Runaway probe",
  figure: "Figure probe",
} as const;

/**
 * The risk every mock crewmate declares on its completion decision
 * (FI3-1128; docs/card-authoring.md "The risk chart"): the real emit_card
 * refuses a merge card without one, so a scripted crewmate call that
 * merges and names none is given this one on the wire, as a crewmate is
 * told to give its own. A saved-story card takes its risk from that story instead.
 */
export const MOCK_RISK = {
  blast: { level: "medium", why: "The meter and its settings row" },
  behavior: { level: "low", why: "Corrects how the meter reads" },
  undo: { level: "low", why: "A revert restores the old meter" },
  evidence: { level: "medium", why: "The meter test" },
  sensitivity: { level: "low", why: "No sign-in, data or release code" },
  novelty: { level: "low", why: "Edits the existing reading" },
  deps: { level: "low", why: "Nothing added" },
} as const;

function withDeclaredRisk(call: ScriptedCall): ScriptedCall {
  if (call.name !== "emit_card") return call;
  // Named, not narrowed: the live tool set is a union too wide for the
  // compiler to narrow by name alone.
  const args = call.args as ScriptedArgs<"emit_card">;
  const merges = args.actions?.some((action) => action.effect?.kind === "merge");
  return merges && (!("presentation" in args) || args.presentation === undefined)
    ? ({
        ...call,
        args: {
          ...args,
          risk: ("risk" in args ? args.risk : undefined) ?? MOCK_RISK,
          required_actions: args.required_actions ?? [],
        },
      } as ScriptedCall)
    : call;
}

/**
 * Delivery rigor, phase 1 (the standard tier): a spawn whose title carries
 * this asks for the standard tier; the crewmate that reports under its five
 * headings is `scenarios/standardTier.ts`, its words `crewCards.ts`.
 */
export const STANDARD_TIER_PROMPT_MARKER = "ship at the standard tier";
/**
 * A spawn whose title carries either of these is filed under
 * THREAD_TREE_PARENT_KEY; the sibling that keeps working is held open by
 * `scenarios/threadSettle.ts`.
 */
export const THREAD_TREE_PROMPT_MARKER = "with a waiting tree";
export const THREAD_TREE_PARENT_KEY = "SCR-1";
export const THREAD_WORKING_SIBLING_MARKER = "keep the sibling working";

/** Scripted retrieval exercises plumbing, not live semantic accuracy. */
export const RETRIEVAL_TASK_ASK =
  "Explain why meterlab's release-info.json says this release has video demos, with a citation.";
export const RETRIEVAL_TASK_GOAL =
  "Explain from release-info.json why its release reports video demos, citing its fields; do not test playback.";

/**
 * The host-attached completion buttons and the freed body (contract v3.6,
 * captain lock 3). Briefed with this marker on a direct-pr repository, the
 * mock crewmate emits a completion card that declares ONE action - a merge
 * under a label of its own invention - and a body with the completion
 * outline and a figure rather than the five-heading report record. Both are
 * what the audit's
 * locks changed: the host writes the pair from the task's posture, and the
 * lint no longer asks a card for the record the report and the PR carry.
 */
export const STANDARD_TIER_HOST_BUTTONS_MARKER = "ship at the standard tier with host buttons";
/**
 * Review carefully (INF-562). A spawn whose title carries this asks for the
 * standard tier; the careful builder and its review are
 * `scenarios/reviewCarefully.ts`.
 */
export const REVIEW_CAREFULLY_MARKER = "ship at default care, then review carefully";
/** A spawn whose title carries this asks for the reviewed tier; the reviewer itself is `scenarios/reviewedTier.ts`. */
export const REVIEWED_TIER_PROMPT_MARKER = "ship at the reviewed tier";
/**
 * The captain's words on who merges (contract v3.9): a spawn whose title
 * carries this asks `autonomy_ask: true`; the autonomy-hold crewmate is
 * `scenarios/autonomy.ts`. Short on purpose: a task title is capped at 64
 * characters.
 */
export const AUTONOMY_ASK_MARKER = "merge it yourself";
/** A spawn whose work the first mate declares a fix, so kind-scoped runbook guidance is served. */
export const FIX_KIND_MARKER = "declared as a fix";
/** "merge the task <title>" -> settle_task merge-pr, so a held merge is observable. */
export const MERGE_PROMPT_MARKER = "merge the task ";
/** The follow-up `scenarios/fileFollowup.ts` files; the kind classifier sorts it as research. */
export const MOCK_FOLLOWUP_TITLE = "Flaky meter test";

/**
 * The model a commission whose title carries CLAUDE_CREW_PROMPT_MARKER
 * (`crewScripts.ts`) or CLAUDE_CREWMATE_MARKER is pinned to through
 * `override_model_id`: a Claude crewmate.
 */
export const CLAUDE_CREW_MODEL = `anthropic-claude/${starterFor("anthropic-claude", "low")}`;
/**
 * A commission whose title carries this is put on the Claude crew model
 * too, like CLAUDE_CREW_PROMPT_MARKER, without that marker's own script:
 * the rest of the title picks the crewmate's script, so one journey runs on
 * a Pi crewmate and a Claude crewmate alike (task-browser-booking.spec.ts).
 */
export const CLAUDE_CREWMATE_MARKER = "with a Claude crewmate";

/**
 * The Firstmate on the Claude seat (W1 S12). A captain turn carrying
 * FM_SEAT_HOLD_MARKER looks at the crew, then its next step is held open -
 * the model still working - until the spec calls `releaseHeldFirstmate`,
 * which answers it with another look at the crew. A steer the captain sent
 * meanwhile rides into the running turn at that step; a request carrying
 * FM_SEAT_STEER_WORD answers with the FM_SEAT_STEERED_TITLE card, naming
 * every captain message the turn holds.
 */
export const FM_SEAT_HOLD_MARKER = "keep looking at the crew";
export const FM_SEAT_STEER_WORD = "and check the anchor chain";
export const FM_SEAT_STEERED_TITLE = "Anchor chain checked";

/**
 * Anthropic's answer to a request on a subscription whose session allowance
 * is spent until `resetsAt`: a 429 with the plan-window headers the client
 * reads its rate-limit reading from.
 */
export function spentPlanRefusal(resetsAt: number) {
  const reset = String(Math.floor(resetsAt / 1000));
  return {
    status: 429,
    error: { type: "rate_limit_error", message: "rate limited" },
    headers: {
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-reset": reset,
      "anthropic-ratelimit-unified-5h-status": "rejected",
      "anthropic-ratelimit-unified-5h-reset": reset,
      "anthropic-ratelimit-unified-5h-utilization": "1.0",
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
    },
  };
}

/**
 * A Claude seat cut off (`cutClaudeSeat`): the typed refusal every
 * Firstmate request the Claude client makes meets, per class - the
 * vendor's 401, a 429 on a spent plan with its reset, or its 403
 * organisation refusal. A lost sign-in's 401 also meets every other
 * request the Claude client signs, the reply check included.
 */
type ClaudeSeatCut =
  | { class: "signed_out" }
  /**
   * `once`: only the next request meets the spent plan, the way one
   * account runs out while the account the seat moves to serves.
   */
  | { class: "no_headroom"; resetsAt: number; once?: boolean }
  | { class: "refused" };

/**
 * Orchestrator markers. "commission a crewmate: <title>" makes the mock
 * Firstmate call spawn_crewmate with that title (bound to a registered repo
 * when the title names one from the context block); "answer with a card"
 * makes it emit one note answer card. Anything else is chit-chat: plain
 * text that the app does not map to a feed line or a card. A behavior only
 * some journeys need is a scenario under `tests/e2e/scenarios/`.
 */
// e2e-typed-words: the captain's own words that start a scripted spawn; they only share a phrase with the product's
export const SPAWN_PROMPT_MARKER = "commission a crewmate:";
/** The error the mock answers a non-auth failure turn with (`FAIL_PROVIDER_PROMPT_MARKER`). */
export const MOCK_PROVIDER_FAILURE = "mock deterministic provider failure";
/** The goal the mock Firstmate gives the crewmate it spawns for "commission a crewmate: <title>". */
export const mockSpawnGoal = (title: string) =>
  `Complete the task "${title}" and report the outcome.`;
// e2e-typed-words: the captain's own words that ask the mock for an answer card; they only share a phrase with the product's
export const ANSWER_PROMPT_MARKER = "answer with a card";
export const TALL_ANSWER_PROMPT_MARKER = `a tall ${ANSWER_PROMPT_MARKER}`;
/**
 * The first-launch welcome wake (docs/first-launch.md): the host's wake
 * says the captain "has never seen a card", and the mock Firstmate answers
 * it with one standalone note - the app's first card.
 */
const MOCK_WELCOME_TITLE = "How I work";
// e2e-typed-words: the mock Firstmate's own welcome note, written as the wake asks; it only shares a phrase with the wake
const MOCK_WELCOME_TEXT =
  "<p>Ask for something and a card comes back: an answer, a decision, or word that a crewmate is on it. There is no chat to scroll.</p><p>Start by pointing me at a project.</p>";
/**
 * Talk-to-personalize Step 1 (Tier A): the mock Firstmate answers
 * "catalog change <json>" with ONE app_change call of those arguments and
 * no card, the way the contract says.
 */
export const APP_CATALOG_PROMPT_MARKER = "catalog change ";
/** Provider-failure markers: the mock rejects the request itself, so the
 * turn ends with Pi's stopReason "error" path (report REPRO A). */
export const FAIL_AUTH_PROMPT_MARKER = "fail this turn with a 401";
export const FAIL_PROVIDER_PROMPT_MARKER = "fail this turn with a provider error";
export const LAND_PROMPT_MARKER = "land the task ";
/** Steer marker: "steer the task <title>: <guidance>" -> steer_crewmate on that task. */
export const STEER_PROMPT_MARKER = "steer the task ";
export const DISCARD_PROMPT_MARKER = "discard the task ";
/**
 * "finish the task <title>" -> settle it. WI-11 retired the `finish` mode
 * and the `delivered` status, so the mock now lands the task (the successor
 * close for an idle crewmate whose work is accepted): a scratch task lives
 * in the app-managed default repo, so landing its unchanged branch is a
 * clean fast-forward that closes the record as done/landed.
 */
export const FINISH_PROMPT_MARKER = "finish the task ";
export const CANCEL_PROMPT_MARKER = "cancel the task ";
/**
 * The mock Firstmate's one sentence for each close of started work it makes
 * (INF-547): the tools refuse such a close without one, and a close that
 * leaves nothing of the task on the stack puts it up as the Firstmate's note.
 */
export const MOCK_CLOSING_SENTENCES = {
  "merge-pr": "The pull request is merged, as the captain asked.",
  land: "The branch is merged into the project, as the captain asked.",
  discard: "Not needed any more, as the captain asked.",
  released: "It went out in the verified external release.",
  cancel: "Stopped, as the captain asked.",
} as const;

/**
 * The Responses dialect Codex's client speaks (`POST .../codex/responses`,
 * server-sent events), for a Firstmate seat moved onto Codex. Its client
 * tries a WebSocket first; this server takes no upgrade, so the client falls
 * back to these events, as it does wherever a socket cannot open.
 */
function writeResponsesEvent(
  res: ServerResponse,
  data: { type: string } & Record<string, unknown>,
) {
  res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
}

function beginResponsesStream(res: ServerResponse, request: number): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  writeResponsesEvent(res, {
    type: "response.created",
    response: { id: `resp_mock_${request}`, status: "in_progress" },
  });
}

function finishResponsesStream(
  res: ServerResponse,
  request: number,
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
): void {
  writeResponsesEvent(res, {
    type: "response.completed",
    response: {
      id: `resp_mock_${request}`,
      status: "completed",
      usage: {
        input_tokens: usage.prompt_tokens,
        output_tokens: usage.completion_tokens,
        total_tokens: usage.total_tokens,
      },
    },
  });
  res.end();
}

/** Claude's client serves its own shell to a coding session as `Bash`, where Pi serves `bash`. */
const CLAUDE_SHELL = "Bash";

/**
 * The name a scripted call goes out under: the way the request serves the
 * tool. Claude's client serves an in-process tool under a prefix: the app's
 * tool server is named `infinitary`, so `emit_card` reaches the model as
 * `mcp__infinitary__emit_card` (docs/claude-client.md). The scripts name
 * tools as the app does; the Anthropic dialect adds the prefix where the
 * request declared it, so one marker drives a Pi turn and a Claude turn.
 */
function servedToolName(body: string, name: string): string {
  const prefixed = `${CLAUDE_SEAT_TOOL_PREFIX}${name}`;
  if (body.includes(`"name":"${prefixed}"`)) return prefixed;
  if (name === "bash" && body.includes(`"name":"${CLAUDE_SHELL}"`)) return CLAUDE_SHELL;
  return name;
}

/** Work whose title carries this is sorted as a chore by the mock classifier. */
export const CLASSIFY_CHORE_MARKER = "tidy the rivet gauge";
export const MOCK_ANSWER_TITLE = "Mock answer";
export const MOCK_ANSWER_TEXT = "Codex has 62% of the weekly window left and is on pace.";
export const MOCK_FM_CHAT_TEXT = "All quiet on deck.";

/**
 * Answer delivery (docs/task-capture.md): a captain message the mock answers
 * with hidden closing words only. The retry then shows one answer card
 * (default), nothing at all (`RETRY_SILENT_MARKER`) or tries to put work on
 * the record, which the retry refuses (`RETRY_ACTS_MARKER`).
 */
export const SILENT_ANSWER_MARKER = "say nothing the captain can see";
/** A captain message the mock acknowledges with a reaction, which covers it. */
export const REACT_PROMPT_MARKER = "give a thumbs up";
export const RETRY_SILENT_MARKER = "stay silent again";
export const RETRY_ACTS_MARKER = "try to start work in the retry";
const RETRY_ACTS_TASK_TITLE = "Work the retry tried to start";
export const RETRY_ANSWER_TITLE = "Here is the answer";
const RETRY_ANSWER_BODY = "<p>The retry showed this answer in a card.</p>";
/** Closing words with markup and a script, which must never become a card. */
const SILENT_CLOSING_WORDS = "<p>HIDDEN closing words</p><script>alert(1)</script>";
export const MOCK_FM_DONE_TEXT = "The crew has it under way.";

/** The mock's reaction: its closing words with a nod's emote mark, one answer and no tool call. */
export const MOCK_FM_NOD_TEXT = `${MOCK_FM_DONE_TEXT}\n${emoteMark("nod")}`;

/** The step goal a sequences reproduce step carries; the kind classifier sorts it (`scenarios/sequences.ts`). */
export const SEQ_REPRODUCE_GOAL =
  "as reported, in a clean setup; open your report with reproduced:";

/**
 * What became of a Firstmate turn a spec scripted ahead: `armed` until its
 * input is served, `answered` once its calls went out, `closed` once their
 * results came back. `unmatched` is the bounded diagnostic - the other
 * inputs the Firstmate was served while it waited, newest last - and
 * `results` what came back for its calls, one answer each in their order
 * (`scriptedAnswers`).
 */
type ScriptedTurnOutcome = {
  state: "armed" | "answered" | "closed";
  unmatched: string[];
  results: string[];
};

/** How many unmatched inputs a scripted turn keeps, and how much of each. */
const SCRIPTED_DIAGNOSTIC_LIMIT = 5;
const SCRIPTED_DIAGNOSTIC_CHARS = 240;

const clipped = (text: string) =>
  text.length > SCRIPTED_DIAGNOSTIC_CHARS ? `${text.slice(0, SCRIPTED_DIAGNOSTIC_CHARS)}...` : text;

function servedSummary(turn: ServedTurn | undefined): string {
  if (!turn) return "(an input the host did not frame)";
  const parts = turn.segments
    .filter((segment) => segment.kind !== "context")
    .map((segment) => `${segment.kind} ${segment.origin ?? "(no origin)"}: ${segment.body}`);
  return clipped(parts.join(" | ") || "(context only)");
}

/**
 * The reply check's opening line, read from its owner
 * (`src/core/decisions/correctionQuestion.ts`): the app asks it about every
 * captain message, beside the conversation, on the person's own model while
 * no decision model answers it.
 */
const REPLY_CHECK_OPENING = CORRECTION_QUESTION.instructions.split("\n")[0] ?? "";

export function isReplyCheck(body: string): boolean {
  return REPLY_CHECK_OPENING !== "" && body.includes(REPLY_CHECK_OPENING);
}

export type ScenarioRequest = {
  body: string;
  /**
   * True on the reply check, which the stand-in asks only of a scenario that
   * `answersReplyCheck`; every other scenario never sees one.
   */
  replyCheck?: boolean;
  isFirstmate: boolean;
  wantsStream: boolean;
  latestUserTail: string;
  hasToolResults: boolean;
  /** Whether it came on Anthropic's messages wire, the one Claude's client speaks. */
  anthropicMessages: boolean;
  /** The stand-in's own port, for a card that loads a page the stand-in serves. */
  port: number;
};
/**
 * A scenario's answer: tool calls, text, or a refusal the way the service
 * sends one, `held`, a turn the stand-in keeps open the way a crewmate goes
 * on working, or `threadHeld`, calls the stand-in keeps back until the spec
 * lets them go (`releaseThreadAnswer`). `afterMs` holds the answer back that
 * long, the way a real model takes its time over a turn's last line; with a
 * text's `lead`, that lead streams at once and only the rest waits.
 */
export type ScenarioAnswer = (
  | { calls: ScriptedCall[] }
  | { text: string; lead?: string }
  | {
      refusal: {
        status: number;
        error: { type: string; message: string };
        headers?: Record<string, string>;
      };
    }
  | { held: true }
  | { threadHeld: ScriptedCall[] }
  | { trickle: Trickle }
) & { afterMs?: number };

/**
 * Words written a piece at a time, one piece every `everyMs`, the way a
 * model streams a long answer: on Pi's chat completions wire. The other
 * wires get the pieces' words at once.
 */
export type Trickle = {
  pieces: readonly string[];
  everyMs: number;
  /** Called as each piece is written, so a spec can see the stream is still running. */
  onPiece?: () => void;
};
/**
 * A journey's own stand-in behavior, in its own file under
 * `tests/e2e/scenarios/` (`docs/testing.md`, "A journey's own scenarios").
 * The stand-in starts each named scenario once, so its state lives as long
 * as that stand-in, and asks the answerers in the order named; an
 * answerer returns undefined to pass the request on.
 */
export type Scenario = {
  (): (request: ScenarioRequest) => ScenarioAnswer | undefined;
  /**
   * True for a scenario that answers the reply check itself. The stand-in
   * asks only such scenarios that question, in the order named, and answers
   * "ordinary" when none does, so a journey's scripted turns never take it
   * for their own.
   */
  readonly answersReplyCheck?: true;
  /**
   * True for a scenario that answers the first mate's own wakes - the
   * answer-delivery retry and a crewmate's saved answer to its request -
   * before the stand-in's handling of them. Such a scenario is asked first
   * on every first mate request, with the request as it was served.
   */
  readonly answersFirst?: true;
};

export type MockProviderServer = {
  port: number;
  /** Every completion request received, the reply checks included. */
  requests: () => number;
  /** Observe decoded requests, history and reply checks included, without retaining authentication headers. */
  recordRequests: (record: (body: string) => void) => () => void;
  /** Reject every Firstmate inference, including any unexpected setup composition. */
  failFirstmate: (fail: boolean) => void;
  /**
   * Raw completion request bodies, oldest first (contract tests): the
   * conversation's requests, every one but the reply checks, which arrive
   * beside it in no fixed order (`isReplyCheck`).
   */
  requestBodies: () => string[];
  /**
   * Every completion request body, oldest first, the reply checks included:
   * what the launch diagnostics record (`recordRequests`).
   */
  allRequestBodies: () => string[];
  /** The headers of each completion request, in the same order as requestBodies. */
  requestHeaders: () => IncomingHttpHeaders[];
  /** Requests that reached CARD_FETCH_PROBE_PATH (a scripted card must never land one). */
  cardFetchProbeHits: () => number;
  /** Crewmate steps held open right now, a turn waiting on the model (CLAUDE_CREW_PROMPT_MARKER). */
  heldRequests: () => number;
  /** Answer every held crewmate step with a progress note (MOCK_CLAUDE_HELD_PROGRESS). */
  releaseHeldCrew: () => void;
  /** Refuse the refused-login crewmate's turns (CLAUDE_REFUSED_PROMPT_MARKER), or stop. */
  refuseClaude: (refusing: boolean) => void;
  /** Cut the Firstmate's Claude seat off with a class's typed refusal, or stop (null). */
  cutClaudeSeat: (cut: ClaudeSeatCut | null) => void;
  /** Firstmate steps held open right now (FM_SEAT_HOLD_MARKER). */
  heldFirstmate: () => number;
  /** Answer every held Firstmate step with another look at the crew. */
  releaseHeldFirstmate: () => void;
  /**
   * Crewmate steps held as `threadHeld`: the thread crewmate's after an
   * acknowledgement (THREAD_ACK_REPLY), or a journey scenario's.
   */
  heldThreadAnswers: () => number;
  /** Let the held steps go on, oldest first (every one, or `count`), their calls sent as scripted. */
  releaseThreadAnswer: (count?: number) => void;
  /**
   * Script the Firstmate's answer to one input the spec knows ahead: when a
   * Firstmate turn's newest served input holds exactly this segment - kind,
   * origin and body, as `captainCardChoice` renders it - the mock answers
   * with these calls, once, and closes the loop briefly. Nothing else
   * answers it, and no phrase in a body is read. The outcome is the spec's
   * checkpoint.
   */
  scriptFirstmateTurn: (
    input: ServedSegment,
    calls: ScriptedCall[],
  ) => { outcome: () => ScriptedTurnOutcome };
  close: () => Promise<void>;
};

export function settleNeedle(haystack: string, marker: string): string {
  const after = haystack.split(marker)[1] ?? "";
  return after.split(/["\\]/)[0]?.trim() ?? "";
}

export async function startMockProvider(
  options: { scenarios?: readonly Scenario[] } = {},
): Promise<MockProviderServer> {
  const scenarios = (options.scenarios ?? []).map((start) => start());
  const replyCheckScenarios = (options.scenarios ?? []).flatMap((start, index) => {
    const answer = scenarios[index];
    return start.answersReplyCheck && answer ? [answer] : [];
  });
  const firstScenarios = (options.scenarios ?? []).flatMap((start, index) => {
    const answer = scenarios[index];
    return start.answersFirst && answer ? [answer] : [];
  });
  let requestCount = 0;
  let failFirstmate = false;
  let cardFetchProbeHits = 0;
  const received: { body: string; headers: IncomingHttpHeaders; replyCheck: boolean }[] = [];
  const recorders = new Set<(body: string) => void>();
  /** Held crewmate steps, each with the request that opened it. */
  const held = new Map<ServerResponse, { body: string; request: number }>();
  /** The thread crewmate's work after its acknowledgement, waiting on the spec. */
  const heldThreadAnswers: (() => void)[] = [];
  let refusingClaude = true;
  let seatCut: ClaudeSeatCut | null = null;
  const heldFirstmate = new Map<ServerResponse, { body: string; request: number }>();
  /** The Firstmate turns a spec scripted ahead (`scriptFirstmateTurn`), oldest first. */
  const scripted: Array<{
    input: ServedSegment;
    calls: ScriptedCall[];
    outcome: ScriptedTurnOutcome;
  }> = [];
  const server: Server = createServer((req, res) => {
    if (req.method === "HEAD" && req.url === "/api/hello") {
      // Claude's client checks it can reach its API before a session starts.
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.url?.startsWith(CARD_FETCH_PROBE_PATH)) {
      // A scripted card that could reach the network would land here.
      cardFetchProbeHits += 1;
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" });
      res.end("reached");
      return;
    }
    // Claude's client, and Pi's OpenRouter catalog for Claude models, take
    // Anthropic's messages wire. The mock still decides from the raw body
    // (the markers are in the text); only the wire format changes
    // (`tests/helpers/anthropicDialect.ts`). A follow-up leg carries
    // `tool_use_id`.
    const anthropicMessages =
      req.method === "POST" &&
      Boolean(req.url?.includes("/messages")) &&
      !req.url?.includes("/chat/completions");
    // The Responses dialect: Codex's client at `/codex/responses`, and a key
    // provider served over Responses (Grok, `/v1/responses`) at its own path.
    const responsesDialect =
      req.method === "POST" && Boolean(req.url?.split("?")[0]?.endsWith("/responses"));
    if (
      req.method === "POST" &&
      (req.url?.includes("/chat/completions") || anthropicMessages || responsesDialect)
    ) {
      requestCount += 1;
      const requestNumber = requestCount;
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      req.on("end", () => {
        // Codex's client compresses its request body (zstd); read it plain.
        const raw = Buffer.concat(chunks);
        const rawBody = (
          req.headers["content-encoding"] === "zstd" ? zstdDecompressSync(raw) : raw
        ).toString("utf8");
        const replyCheck = isReplyCheck(rawBody);
        received.push({ body: rawBody, headers: req.headers, replyCheck });
        for (const record of recorders) record(rawBody);
        // Persona detection: requests carry their session's system prompt,
        // so the persona line identifies who is asking (the Firstmate or a
        // crewmate).
        const isFirstmate = rawBody.includes(FIRSTMATE_PERSONA);
        const claudeClient = req.headers["user-agent"]?.startsWith("claude-cli/") === true;
        const scriptedInput = scriptedResponseInput(rawBody, !isFirstmate);
        const body = scriptedInput.body;
        const wantsStream = body.includes('"stream":true') || body.includes('"stream": true');
        // The body carries the whole conversation history, so every check
        // scopes to what follows the LATEST user message: markers from old
        // turns must not re-trigger, and tool results count only when this
        // request is the follow-up leg of the current tool loop.
        const lastUserIndex = Math.max(
          body.lastIndexOf('"role":"user"'),
          body.lastIndexOf('"role": "user"'),
        );
        const latestUserTail = lastUserIndex >= 0 ? body.slice(lastUserIndex) : body;
        const usage = { prompt_tokens: 42, completion_tokens: 17, total_tokens: 59 };
        const hasToolResults =
          latestUserTail.includes('"tool_call_id"') ||
          latestUserTail.includes('"tool_use_id"') ||
          latestUserTail.includes('"function_call_output"');

        // The captain's message on a turn that carries their typed words,
        // the newest open_asks row in the in-turn state. A click is served
        // under the same label, with its card's choice after the label, and
        // names no message.
        const captainAsk = typedCaptainTurn(latestUserTail) ? newestOpenAsk(body) : undefined;
        const streamToolCalls = (scripted: ScriptedCall[], asWritten = false) => {
          // A crewmate's completion decision carries its risk, as the real
          // tool asks; the Firstmate's cards carry none. The mock first
          // mate's own answers name the captain's message they answer, as
          // the prompt asks beside any wake (INF-11307); a spec's scripted
          // calls go as written.
          const calls = isFirstmate
            ? asWritten || !captainAsk
              ? scripted
              : scripted.map((call) => namingAsk(call, captainAsk))
            : scripted.map(withDeclaredRisk);
          if (responsesDialect) {
            beginResponsesStream(res, requestNumber);
            calls.forEach((call, index) => {
              const item = {
                type: "function_call",
                id: `fc_${requestNumber}_${index + 1}`,
                call_id: `call_${requestNumber}_${index + 1}`,
                name: call.name,
              };
              const args = JSON.stringify(call.args);
              writeResponsesEvent(res, {
                type: "response.output_item.added",
                output_index: index,
                item: { ...item, arguments: "" },
              });
              writeResponsesEvent(res, {
                type: "response.function_call_arguments.delta",
                output_index: index,
                delta: args,
              });
              writeResponsesEvent(res, {
                type: "response.output_item.done",
                output_index: index,
                item: { ...item, arguments: args },
              });
            });
            finishResponsesStream(res, requestNumber, usage);
            return;
          }
          if (anthropicMessages) {
            beginAnthropicStream(res, usage.prompt_tokens, requestNumber);
            calls.forEach((call, index) => {
              writeAnthropicToolUse(res, index, {
                id: `toolu_${requestNumber}_${index + 1}`,
                name: servedToolName(body, call.name),
                args: call.args,
              });
            });
            finishAnthropicStream(res, "tool_use", usage.completion_tokens);
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          const chunk = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
          const base = {
            id: "chatcmpl-mock-tools",
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: MOCK_MODEL_ID,
          };
          chunk({
            ...base,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          });
          calls.forEach((call, index) => {
            chunk({
              ...base,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index,
                        id: `call_${requestNumber}_${index + 1}`,
                        type: "function",
                        function: { name: call.name, arguments: "" },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            });
            chunk({
              ...base,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [{ index, function: { arguments: JSON.stringify(call.args) } }],
                  },
                  finish_reason: null,
                },
              ],
            });
          });
          chunk({
            ...base,
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            usage,
          });
          res.write("data: [DONE]\n\n");
          res.end();
        };

        // `lead` streams at once and the rest of `text` after `restMs`, as a
        // model's answer streams its first words and takes its time over the
        // rest; the client reads the lead as the request runs.
        const streamText = (text: string, lead = "", restMs = 0) => {
          const rest = lead && text.startsWith(lead) ? text.slice(lead.length) : text;
          const first = rest === text ? "" : lead;
          const later = (write: () => void) => {
            if (restMs > 0) setTimeout(write, restMs);
            else write();
          };
          if (responsesDialect) {
            beginResponsesStream(res, requestNumber);
            const item = { type: "message", id: `msg_${requestNumber}`, role: "assistant" };
            writeResponsesEvent(res, {
              type: "response.output_item.added",
              output_index: 0,
              item: { ...item, content: [] },
            });
            const delta = (piece: string) =>
              writeResponsesEvent(res, {
                type: "response.output_text.delta",
                output_index: 0,
                delta: piece,
              });
            if (first) delta(first);
            later(() => {
              delta(rest);
              writeResponsesEvent(res, {
                type: "response.output_item.done",
                output_index: 0,
                item: { ...item, content: [{ type: "output_text", text }] },
              });
              finishResponsesStream(res, requestNumber, usage);
            });
            return;
          }
          if (anthropicMessages) {
            beginAnthropicStream(res, usage.prompt_tokens, requestNumber);
            if (!first) {
              later(() => {
                writeAnthropicText(res, 0, text);
                finishAnthropicStream(res, "end_turn", usage.completion_tokens);
              });
              return;
            }
            writeAnthropicTextStart(res, 0, first);
            later(() => {
              writeAnthropicTextEnd(res, 0, rest);
              finishAnthropicStream(res, "end_turn", usage.completion_tokens);
            });
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          const chunk = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
          const base = {
            id: "chatcmpl-mock",
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: MOCK_MODEL_ID,
          };
          chunk({
            ...base,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          });
          const pieces = (words: string) => {
            for (const piece of words.match(/[\s\S]{1,12}/g) ?? []) {
              chunk({
                ...base,
                choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
              });
            }
          };
          pieces(first);
          later(() => {
            pieces(rest);
            chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
            res.write("data: [DONE]\n\n");
            res.end();
          });
        };

        const streamTrickle = ({ pieces, everyMs, onPiece }: Trickle) => {
          if (responsesDialect || anthropicMessages) {
            streamText(pieces.join(""));
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          const chunk = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
          const base = {
            id: "chatcmpl-mock",
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: MOCK_MODEL_ID,
          };
          chunk({
            ...base,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          });
          let next = 0;
          const timer = setInterval(() => {
            const piece = pieces[next];
            next += 1;
            if (piece === undefined) {
              clearInterval(timer);
              chunk({
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                usage,
              });
              res.write("data: [DONE]\n\n");
              res.end();
              return;
            }
            chunk({
              ...base,
              choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
            });
            onPiece?.();
          }, everyMs);
          res.on("close", () => clearInterval(timer));
        };

        // A crewmate's step left waiting on the model: the response starts
        // and never ends, until the spec releases it (`releaseHeldCrew`),
        // the client closes it, or the server does.
        const holdOpen = () => {
          if (anthropicMessages) beginAnthropicStream(res, usage.prompt_tokens, requestNumber);
          else res.writeHead(200, { "Content-Type": "text/event-stream" });
          held.set(res, { body, request: requestNumber });
          res.on("close", () => held.delete(res));
        };

        const send = (answer: ScenarioAnswer) => {
          const now = () => {
            if ("calls" in answer) streamToolCalls(answer.calls);
            else if ("text" in answer) streamText(answer.text);
            else if ("held" in answer) holdOpen();
            else if ("trickle" in answer) streamTrickle(answer.trickle);
            else if ("threadHeld" in answer) {
              const calls = answer.threadHeld;
              heldThreadAnswers.push(() => streamToolCalls(calls));
            } else
              writeAnthropicError(
                res,
                answer.refusal.status,
                answer.refusal.error,
                answer.refusal.headers,
              );
          };
          if ("text" in answer && answer.lead) streamText(answer.text, answer.lead, answer.afterMs);
          else if ("afterMs" in answer && answer.afterMs) setTimeout(now, answer.afterMs);
          else now();
        };

        const scenarioRequest: ScenarioRequest = {
          body,
          replyCheck,
          isFirstmate,
          wantsStream,
          latestUserTail,
          hasToolResults,
          anthropicMessages,
          port: (server.address() as AddressInfo).port,
        };

        // A lost sign-in (`cutClaudeSeat`) refuses every request its login
        // signs, the way the vendor answers a dead login. The boxed Claude
        // client signs each request with the one dummy token, so the reply
        // check the app asks on the seat's own account meets the 401 too:
        // served after the seat's own 401, it reads as the provider accepting
        // the login again and ends the pause (docs/quota.md, "Clearing, only
        // when a fact changes").
        if (seatCut?.class === "signed_out" && anthropicMessages && (isFirstmate || claudeClient)) {
          writeAnthropicError(res, 401, {
            type: "authentication_error",
            message: "invalid x-api-key",
          });
          return;
        }

        // The reply check: the app asks it about every captain message,
        // beside the conversation, and it quotes the captain's words. Only a
        // scenario that answers it is asked; otherwise the stand-in answers
        // "ordinary", so no journey's scripted turn reads it as its own.
        if (replyCheck) {
          for (const scenario of replyCheckScenarios) {
            const answer = scenario(scenarioRequest);
            if (!answer) continue;
            send(answer);
            return;
          }
          streamText("ordinary");
          return;
        }

        if (isFirstmate && failFirstmate) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: { message: "mock deterministic inference failure", type: "mock_error" },
            }),
          );
          return;
        }

        // Provider failures: reject the HTTP request itself. Pi converts
        // these into an assistant message with stopReason "error" and
        // RESOLVES the turn - the exact silent-failure path under test.
        if (isFirstmate && !hasToolResults && latestUserTail.includes(FAIL_AUTH_PROMPT_MARKER)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                message: "Incorrect API key provided: mock-key.",
                type: "invalid_request_error",
                code: "invalid_api_key",
              },
            }),
          );
          return;
        }
        if (
          isFirstmate &&
          !hasToolResults &&
          latestUserTail.includes(FAIL_PROVIDER_PROMPT_MARKER)
        ) {
          // 400 with non-retryable text: fails fast, carries no auth signal.
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: { message: MOCK_PROVIDER_FAILURE, type: "mock_error" },
            }),
          );
          return;
        }

        // The Firstmate's Claude seat cut off by a spent plan or a refusal
        // (`cutClaudeSeat`): the class's typed refusal, the way the vendor
        // answers it. These stay the seat's alone, unlike a lost sign-in: a
        // served turn ends neither, and a spent plan cut `once` is the seat's
        // next request.
        if (isFirstmate && anthropicMessages && seatCut) {
          if (seatCut.class === "no_headroom") {
            const { status, error, headers } = spentPlanRefusal(seatCut.resetsAt);
            if (seatCut.once) seatCut = null;
            writeAnthropicError(res, status, error, headers);
          } else {
            writeAnthropicError(res, 403, {
              type: "permission_error",
              message: CLAUDE_ORG_REFUSAL_MESSAGE,
            });
          }
          return;
        }

        // Tool-result legs keep the last user input. An older held turn in the transcript must not take a new ask.
        const heldInput =
          isFirstmate && wantsStream && body.includes(FM_SEAT_HOLD_MARKER)
            ? (latestServedTurn(body)
                ?.segments.filter((part) => part.kind === "user")
                .map((part) => part.body)
                .join("\n") ??
              providerMessages(body).findLast((part) => part.role === "user")?.text)
            : undefined;
        if (heldInput?.includes(FM_SEAT_HOLD_MARKER) || heldInput?.includes(FM_SEAT_STEER_WORD)) {
          if (latestUserTail.includes(FM_SEAT_STEER_WORD)) {
            // The card answers both messages the turn holds, the look and the
            // steer, so it names each: naming only the newest leaves the look
            // to the answer check's retry and its missed-message notice.
            const held = inTurnOpenAsks(body);
            streamToolCalls([
              {
                name: "emit_card",
                args: {
                  title: FM_SEAT_STEERED_TITLE,
                  body: "<p>The anchor chain is sound, and the crew is idle.</p>",
                  ...(held.length > 0 ? { ask_id: held } : {}),
                },
              },
            ]);
            return;
          }
          if (hasToolResults && body.includes(FM_SEAT_STEER_WORD)) {
            streamText("Done.");
            return;
          }
          if (hasToolResults) {
            if (anthropicMessages) beginAnthropicStream(res, usage.prompt_tokens, requestNumber);
            else res.writeHead(200, { "Content-Type": "text/event-stream" });
            heldFirstmate.set(res, { body, request: requestNumber });
            res.on("close", () => heldFirstmate.delete(res));
            return;
          }
          streamToolCalls([{ name: "crew_status", args: {} }]);
          return;
        }

        // The mock kind classifier (routing S3): the real stateless call is
        // made on every spawn, so the mock answers it rather than letting it
        // fall through to the chat default. It abstains, which is exactly
        // what an unclassified spawn did before S3 - so every spec's routing
        // is unchanged while the real call path is still exercised.
        if (body.includes(KIND_CLASSIFIER_OPENING)) {
          // A sequences reproduce step is sorted as what it is, so it is an
          // answer task the way a real classifier makes it one.
          if (body.includes(RETRIEVAL_TASK_GOAL)) streamText("retrieval");
          else if (body.includes(SEQ_REPRODUCE_GOAL)) streamText("reproduce");
          else if (body.includes(CLASSIFY_CHORE_MARKER)) streamText("chore");
          // A crewmate's filed follow-up is sorted as research, so started
          // it runs as an answer the way a real classifier can make it one.
          else if (body.includes(MOCK_FOLLOWUP_TITLE)) streamText("research");
          else streamText("unclear");
          return;
        }

        // A scenario that answers the first mate's own wakes is asked first,
        // with the request as served: the saved-answer notices left in.
        if (isFirstmate && firstScenarios.length > 0) {
          const rawUser = Math.max(
            rawBody.lastIndexOf('"role":"user"'),
            rawBody.lastIndexOf('"role": "user"'),
          );
          const served = {
            ...scenarioRequest,
            body: rawBody,
            latestUserTail: rawUser >= 0 ? rawBody.slice(rawUser) : rawBody,
          };
          for (const scenario of firstScenarios) {
            const answer = scenario(served);
            if (!answer) continue;
            send(answer);
            return;
          }
        }

        // The mock Firstmate: spawn on the commission marker, settle on
        // land/discard/finish, one answer card on the answer marker, a
        // short close-out after tool results, plain chat text otherwise.
        if (isFirstmate && wantsStream) {
          // A call the host refused for naming no source beside a wake goes
          // again naming the captain's message the refusal lists, as a model
          // reading the refusal does (INF-11307).
          const named = hasToolResults ? refusedCallsNamed(body) : [];
          if (named.length > 0) {
            streamToolCalls(named, true);
            return;
          }
          // The answer-delivery retry (a captain message nothing took effect
          // after, such as plain chat the mock answers in closing words, or
          // one whose work ended with no card answering it, such as a
          // crewmate that failed):
          // the mock reacts, as a model with nothing more to show does, so
          // the message is covered quietly. Both openings are the one retry
          // (docs/task-capture.md, "How a message ends"); it never re-reads
          // the captain's quoted words as a new ask.
          if (
            latestUserTail.includes(ANSWER_MISSING_OPENING) ||
            latestUserTail.includes(ANSWER_MISSING_ENDED_OPENING)
          ) {
            if (latestUserTail.includes(RETRY_SILENT_MARKER) || hasToolResults) {
              streamText(MOCK_FM_DONE_TEXT);
            } else if (latestUserTail.includes(RETRY_ACTS_MARKER)) {
              // Tries to put work on the record; the retry refuses it, and the
              // turn then shows nothing, so the message ends in the notice.
              streamToolCalls([
                {
                  name: "create_task",
                  args: {
                    title: RETRY_ACTS_TASK_TITLE,
                    goal: "Do the work the captain asked for.",
                    user_words: RETRY_ACTS_MARKER,
                  },
                },
              ]);
            } else if (latestUserTail.includes(SILENT_ANSWER_MARKER)) {
              streamToolCalls([
                {
                  name: "emit_card",
                  args: { title: RETRY_ANSWER_TITLE, body: RETRY_ANSWER_BODY },
                },
              ]);
            } else {
              streamText(MOCK_FM_NOD_TEXT);
            }
            return;
          }
          // A captain message the mock acknowledges with a reaction: an action
          // that covers it, so it is never retried.
          if (
            !hasToolResults &&
            latestUserTail.includes("[user]") &&
            latestUserTail.includes(REACT_PROMPT_MARKER)
          ) {
            streamText(MOCK_FM_NOD_TEXT);
            return;
          }
          // A captain message the mock answers with closing words only: no
          // card, no reaction, no work - what answer delivery exists to catch.
          if (
            !hasToolResults &&
            latestUserTail.includes("[user]") &&
            latestUserTail.includes(SILENT_ANSWER_MARKER)
          ) {
            streamText(SILENT_CLOSING_WORDS);
            return;
          }
          // A turn a spec scripted ahead: recognized by the whole segment
          // it expects in the newest served input, and by nothing else.
          if (scripted.length > 0) {
            const turn = latestServedTurn(body);
            const fresh = turn !== undefined && turn.toolResults.length === 0;
            const script = turn && scripted.find((entry) => holdsSegment(turn, entry.input));
            if (script && fresh && script.outcome.state === "armed") {
              script.outcome.state = "answered";
              streamToolCalls(script.calls, true);
              return;
            }
            if (script && !fresh && script.outcome.state === "answered") {
              script.outcome.state = "closed";
              script.outcome.results = scriptedAnswers(script.calls, turn?.toolResults ?? []).map(
                clipped,
              );
              streamText(MOCK_FM_DONE_TEXT);
              return;
            }
            if (fresh || !turn) {
              for (const entry of scripted) {
                if (entry.outcome.state === "closed" && entry !== script) continue;
                const seen =
                  entry === script ? `served again: ${servedSummary(turn)}` : servedSummary(turn);
                entry.outcome.unmatched = [...entry.outcome.unmatched, seen].slice(
                  -SCRIPTED_DIAGNOSTIC_LIMIT,
                );
              }
            }
          }
        }
        // New response notifications quote prior assignments as context,
        // not as another scripted action. The raw request remains recorded.
        if (scriptedInput.onlyNotices) {
          streamText("Response notification handled.");
          return;
        }
        // A journey's own scenarios (`docs/testing.md`, "A journey's own
        // scenarios"): asked in the order the journey named them, after the
        // first mate's answer-missing retry and scripted turns and before
        // every shared answer below. The first to answer wins.
        for (const scenario of scenarios) {
          const answer = scenario(scenarioRequest);
          if (!answer) continue;
          send(answer);
          return;
        }
        if (isFirstmate && wantsStream) {
          const settleCall = (
            marker: string,
            mode: "land" | "discard",
          ): ScriptedCall | undefined => {
            if (hasToolResults || !latestUserTail.includes(marker)) return undefined;
            const needle = settleNeedle(latestUserTail, marker);
            const taskId =
              findCrewTaskId(latestUserTail, needle) ?? findCrewTaskId(body, needle) ?? "missing";
            return {
              name: "settle_task",
              args: { task_id: taskId, mode, closing_sentence: MOCK_CLOSING_SENTENCES[mode] },
            };
          };
          if (!hasToolResults && latestUserTail.includes(MERGE_PROMPT_MARKER)) {
            const needle = settleNeedle(latestUserTail, MERGE_PROMPT_MARKER);
            const taskId =
              findCrewTaskId(latestUserTail, needle) ?? findCrewTaskId(body, needle) ?? "missing";
            streamToolCalls([
              {
                name: "settle_task",
                args: {
                  task_id: taskId,
                  mode: "merge-pr",
                  closing_sentence: MOCK_CLOSING_SENTENCES["merge-pr"],
                },
              },
            ]);
            return;
          }
          const land = settleCall(LAND_PROMPT_MARKER, "land");
          if (land) {
            streamToolCalls([land]);
            return;
          }
          const discard = settleCall(DISCARD_PROMPT_MARKER, "discard");
          if (discard) {
            streamToolCalls([discard]);
            return;
          }
          // WI-11 retired `finish`: the successor close for an accepted idle
          // crewmate is a land.
          const finish = settleCall(FINISH_PROMPT_MARKER, "land");
          if (finish) {
            streamToolCalls([finish]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(CANCEL_PROMPT_MARKER)) {
            const needle = settleNeedle(latestUserTail, CANCEL_PROMPT_MARKER);
            const taskId =
              findCrewTaskId(latestUserTail, needle) ?? findCrewTaskId(body, needle) ?? "missing";
            streamToolCalls([
              {
                name: "interrupt_crewmate",
                args: {
                  task_id: taskId,
                  mode: "cancel",
                  closing_sentence: MOCK_CLOSING_SENTENCES.cancel,
                },
              },
            ]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(STEER_PROMPT_MARKER)) {
            const after = latestUserTail.split(STEER_PROMPT_MARKER)[1] ?? "";
            const needle = after.split(/[:"\\]/)[0]?.trim() ?? "";
            const message = after.includes(":")
              ? (after.split(":")[1] ?? "").split(/["\\]/)[0]?.trim() || "carry on"
              : "carry on";
            const taskId =
              findCrewTaskId(latestUserTail, needle) ?? findCrewTaskId(body, needle) ?? "missing";
            streamToolCalls([{ name: "steer_crewmate", args: { task_id: taskId, message } }]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(FINISHED_REPORT_WORDS)) {
            const taskId = latestUserTail.match(/reported on task ([\w-]+)/)?.[1] ?? "missing";
            streamToolCalls([
              { name: "settle_task", args: { task_id: taskId, mode: "done", why: "answered" } },
            ]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(SPAWN_PROMPT_MARKER)) {
            const titleMatches = [
              ...latestUserTail.matchAll(new RegExp(`${SPAWN_PROMPT_MARKER} ([^"\\\\]+)`, "g")),
            ];
            const title = titleMatches[0]?.[1]?.trim() ?? "Mock task";
            const repoMatches = contextRepos(body);
            const bound = repoMatches.find(([name]) => title.includes(name));
            // spawn v2: a structured intent, never an authored brief. The
            // user's verbatim words carry any crewmate-side marker through
            // the host-rendered template.
            streamToolCalls([
              {
                name: "spawn_crewmate",
                args: {
                  // The host refuses a title past its room, and a model says
                  // it shorter; the stand-in keeps the ask's start, which each
                  // journey finds its task by. The markers read the whole ask,
                  // carried whole in user_words.
                  title: cutText(title, TASK_TITLE_MAX).trim(),
                  goal: mockSpawnGoal(title),
                  user_words: `${SPAWN_PROMPT_MARKER} ${title}`,
                  ...(bound ? { repo_id: bound[1] } : {}),
                  // A task that only answers, in its project (FI3-1571 piece 4).
                  ...(title.includes(WRITE_ASK_ANSWER_MARKER) ||
                  title.includes(UNSAFE_DATA_READER_MARKER) ||
                  title.includes(UNSAFE_DATA_READER_ALONE_MARKER)
                    ? { constraints: [{ kind: "read-only" as const }] }
                    : {}),
                  ...(title.includes(THREAD_TREE_PROMPT_MARKER) ||
                  title.includes(THREAD_WORKING_SIBLING_MARKER)
                    ? { parent: THREAD_TREE_PARENT_KEY }
                    : {}),
                  // Rigor derives standard by default (captain ruling
                  // 2026-09-19); reviewed is only ever asked for, so the
                  // marker is the captain's words on care. Every other
                  // scripted spawn asks quick: the specs that ride it
                  // exercise settle and card machinery with plain card
                  // bodies, not the standard tier's evidence contract
                  // (rigor-standard.spec.ts covers that on its own repo).
                  // The captain's words on who merges this one (v3.9);
                  // omitted entirely when he said nothing.
                  // Both ride the work-shape group (contract v4.12).
                  shape: {
                    ...(title.includes(AUTONOMY_ASK_MARKER) ? { autonomy_ask: true } : {}),
                    ...(title.includes(FIX_KIND_MARKER) ? { kind: "fix" } : {}),
                    ...(title.includes(UNSAFE_DATA_READER_MARKER) ||
                    title.includes(UNSAFE_DATA_READER_CHANGE_MARKER) ||
                    title.includes(UNSAFE_DATA_READER_ALONE_MARKER)
                      ? { unsafe_data_reader: true }
                      : {}),
                    ...(title.includes(CLAUDE_CREW_PROMPT_MARKER) ||
                    title.includes(CLAUDE_CREWMATE_MARKER)
                      ? { override_model_id: CLAUDE_CREW_MODEL }
                      : {}),
                    rigor_ask: title.includes(REVIEWED_TIER_PROMPT_MARKER)
                      ? "reviewed"
                      : title.includes(STANDARD_TIER_PROMPT_MARKER) ||
                          title.includes(STANDARD_TIER_HOST_BUTTONS_MARKER) ||
                          title.includes(REVIEW_CAREFULLY_MARKER)
                        ? "standard"
                        : "quick",
                  },
                },
              },
            ]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(WELCOME_WAKE_WORDS)) {
            streamToolCalls([
              {
                name: "emit_card",
                args: { title: MOCK_WELCOME_TITLE, body: MOCK_WELCOME_TEXT },
              },
            ]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(ANSWER_PROMPT_MARKER)) {
            // An answer is the first mate's own note (INF-2714): the host
            // files it as its own question.
            streamToolCalls([
              {
                name: "emit_card",
                args: {
                  title: MOCK_ANSWER_TITLE,
                  body: latestUserTail.includes(TALL_ANSWER_PROMPT_MARKER)
                    ? MOCK_ANSWER_TEXT.repeat(100)
                    : MOCK_ANSWER_TEXT,
                },
              },
            ]);
            return;
          }
          if (!hasToolResults && latestUserTail.includes(APP_CATALOG_PROMPT_MARKER)) {
            const input =
              latestServedTurn(body)?.segments.findLast((part) =>
                part.body.includes(APP_CATALOG_PROMPT_MARKER),
              )?.body ?? "";
            const json = input
              .slice(
                input.lastIndexOf(APP_CATALOG_PROMPT_MARKER) + APP_CATALOG_PROMPT_MARKER.length,
              )
              .split("\n")[0];
            streamToolCalls([
              {
                name: "app_change",
                args: {
                  ...JSON.parse(json ?? "{}"),
                  on_words: true,
                  evidence: "captain requested catalog change",
                },
              },
            ]);
            return;
          }
          streamText(hasToolResults ? MOCK_FM_DONE_TEXT : MOCK_FM_CHAT_TEXT);
          return;
        }

        // The built-in crew scripts (`crewScripts.ts`): the panel crewmate,
        // the thread crewmate and the Claude crewmate, asked after the first
        // mate's own commands and before the default close-out.
        const crewAnswer = crewScriptAnswer({ ...scenarioRequest, refusingClaude });
        if (crewAnswer) {
          send(crewAnswer);
          return;
        }

        if (wantsStream || anthropicMessages) {
          // The default close-out. Anthropic catalog models (Pi 0.87 OpenRouter
          // Claude) take the messages wire; everything else stays completions.
          streamText(MOCK_COMPLETION_TEXT);
        } else {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              id: "chatcmpl-mock",
              object: "chat.completion",
              created: Math.floor(Date.now() / 1000),
              model: MOCK_MODEL_ID,
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: MOCK_COMPLETION_TEXT },
                  finish_reason: "stop",
                },
              ],
              usage,
            }),
          );
        }
      });
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock provider failed to bind");
  return {
    port: address.port,
    requests: () => requestCount,
    recordRequests: (record) => {
      for (const { body } of received) record(body);
      recorders.add(record);
      return () => {
        recorders.delete(record);
      };
    },
    failFirstmate: (fail) => {
      failFirstmate = fail;
    },
    requestBodies: () => received.filter((entry) => !entry.replyCheck).map(({ body }) => body),
    allRequestBodies: () => received.map(({ body }) => body),
    requestHeaders: () =>
      received.filter((entry) => !entry.replyCheck).map(({ headers }) => headers),
    cardFetchProbeHits: () => cardFetchProbeHits,
    heldRequests: () => held.size,
    heldThreadAnswers: () => heldThreadAnswers.length,
    releaseThreadAnswer: (count) => {
      for (const answer of heldThreadAnswers.splice(0, count ?? heldThreadAnswers.length)) answer();
    },
    releaseHeldCrew: () => {
      for (const [res, opened] of held) {
        held.delete(res);
        writeAnthropicToolUse(res, 0, {
          id: `toolu_${opened.request}_held`,
          name: servedToolName(opened.body, "note_progress"),
          args: { text: MOCK_CLAUDE_HELD_PROGRESS },
        });
        finishAnthropicStream(res, "tool_use", 17);
      }
    },
    refuseClaude: (refusing) => {
      refusingClaude = refusing;
    },
    cutClaudeSeat: (cut) => {
      seatCut = cut;
    },
    scriptFirstmateTurn: (input, calls) => {
      const outcome: ScriptedTurnOutcome = { state: "armed", unmatched: [], results: [] };
      scripted.push({ input, calls, outcome });
      return { outcome: () => structuredClone(outcome) };
    },
    heldFirstmate: () => heldFirstmate.size,
    releaseHeldFirstmate: () => {
      for (const [res, opened] of heldFirstmate) {
        heldFirstmate.delete(res);
        writeAnthropicToolUse(res, 0, {
          id: `toolu_${opened.request}_held`,
          name: servedToolName(opened.body, "crew_status"),
          args: {},
        });
        finishAnthropicStream(res, "tool_use", 17);
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        // `server.close` alone waits for every socket still open, and an
        // app that has just exited can leave a keep-alive connection the
        // kernel has not torn down yet - a teardown that then never
        // finishes and takes its `afterAll` hook's whole timeout with it.
        // Nothing is in flight here by definition, so drop the sockets.
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/**
 * The captain's message the served turn carries: the newest of
 * `inTurnOpenAsks`. None when no row is in turn.
 */
export function newestOpenAsk(served: string): string | undefined {
  return inTurnOpenAsks(served).at(-1);
}

/**
 * The captain's messages the served turn holds, oldest first: the open_asks
 * rows in the in-turn state, after playing every served context in order. A
 * complete context lists every open message; a context of changes lists
 * only the rows that changed, replacing earlier rows by ask_id, and the ids
 * it removed. Each row is a table line (`<ask_id>,"<sent>",<state>`) or,
 * when a row carries a nested field such as `running`, a list item
 * (`- ask_id: ...` then `sent:` and `state:`). The encoder quotes an id that
 * reads as a number (all digits, or digits around one e), wherever it
 * stands.
 */
export function inTurnOpenAsks(served: string): string[] {
  const rows = new Map<string, { sent: string; inTurn: boolean }>();
  for (const chunk of served.split("context (not the user)").slice(1)) {
    const text = chunk.replaceAll("\\n", "\n").replaceAll('\\"', '"');
    // A complete context lists every open message, or none by leaving the section out.
    if (/^delivery: "?complete/m.test(text) || /^removed_sections.*\bopen_asks\b/m.test(text))
      rows.clear();
    const at = text.search(/^open_asks[[:]/m);
    if (at < 0) continue;
    const rest = text.slice(at).split("\n").slice(1);
    let item: { sent: string; inTurn: boolean } | undefined;
    for (const line of rest) {
      if (!/^\s/.test(line)) break;
      const removed = line.match(/^\s*removed\[\d+\]: (.*)$/);
      if (removed)
        for (const id of removed[1]?.split(",") ?? []) rows.delete(id.trim().replaceAll('"', ""));
      const table = line.match(/^\s*"?([0-9a-f]{8})"?,"([^"]+)",(.*)$/);
      if (table?.[1] && table[2])
        rows.set(table[1], { sent: table[2], inTurn: table[3]?.includes(IN_TURN) ?? false });
      const listed = line.match(/^\s*- ask_id: "?([0-9a-f]{8})"?$/);
      if (listed?.[1]) {
        item = { sent: "", inTurn: false };
        rows.set(listed[1], item);
      } else if (item) {
        const sent = line.match(/^\s*sent: "([^"]+)"/)?.[1];
        if (sent) item.sent = sent;
        if (/^\s*state: /.test(line)) item.inTurn = line.includes(IN_TURN);
      }
    }
  }
  return [...rows]
    .filter(([, row]) => row.inTurn)
    .sort(([, a], [, b]) => (a.sent < b.sent ? -1 : a.sent > b.sent ? 1 : 0))
    .map(([id]) => id);
}

/** Whether the newest captain segment served is words they typed, not a card's choice. */
function typedCaptainTurn(served: string): boolean {
  const at = served.lastIndexOf("[user]");
  if (at < 0) return false;
  // The label, the choice's label on one line, then "Choice on" (captainWakes.ts).
  return !/^\[user\](?:\\n|\n)[^\n]*?(?:\\n|\n)Choice on /.test(served.slice(at, at + 2_000));
}

/** A first mate call naming the captain's message it answers, unless it names a source already. */
function namingAsk(call: ScriptedCall, askId: string): ScriptedCall {
  const args = call.args as Record<string, unknown>;
  if (!ATTRIBUTING_TOOLS.has(call.name) || "ask_id" in args || "origin" in args) return call;
  return { ...call, args: { ...args, ask_id: askId } } as ScriptedCall;
}

/**
 * The words that tell a refusal for leaving an action's source to the turn
 * (`messageBesideSourcesRefusal`): what follows the held sources, up to its
 * first comma.
 */
const SOURCE_REFUSAL = messageBesideSourcesRefusal(["0"], []).split(": ")[1]?.split(",")[0] ?? "";

/**
 * The captain's message a call goes again naming (`refusedCallsNamed`): the
 * newest its refusal for leaving its source to the turn lists. None for any
 * other answer, or for a call that named a message already.
 */
function retryNaming(answer: string, args: Record<string, unknown>): string | undefined {
  if (!answer.includes(SOURCE_REFUSAL) || "ask_id" in args) return undefined;
  return [...answer.matchAll(/the captain's message (\w+) \(ask_id\)/g)].at(-1)?.[1];
}

/**
 * What came back for a scripted turn's calls, one answer each in their
 * order. A call the host refused for leaving its source to the turn, beside
 * a report or notice the turn also holds, answers with its named retry's
 * result: the retries go out together after the first answers, in the order
 * of the refusals, so they come back after them in that order.
 */
function scriptedAnswers(calls: ScriptedCall[], results: string[]): string[] {
  const retries = results.slice(calls.length);
  const answers = results.slice(0, calls.length).map((answer, index) => {
    const args = (calls[index]?.args ?? {}) as Record<string, unknown>;
    return retryNaming(answer, args) ? (retries.shift() ?? answer) : answer;
  });
  return [...answers, ...retries];
}

/**
 * The first mate's last calls again, each the host refused for leaving its
 * source to the turn, naming the newest captain message its own refusal
 * lists. A scripted turn makes several calls at once, and each refused one
 * goes again, in order, as a model reading the refusals does.
 */
function refusedCallsNamed(body: string): ScriptedCall[] {
  let request: unknown;
  try {
    request = JSON.parse(body);
  } catch {
    return [];
  }
  /** The model's answers in order, each the calls it made at once. */
  const batches: { id: string; name: string; args: Record<string, unknown> }[][] = [];
  const results = new Map<string, string>();
  let resultSince = true;
  const parsed = (text: unknown) => {
    try {
      return typeof text === "string" ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const call = (id: unknown, name: string, args: Record<string, unknown>) => {
    if (resultSince) batches.push([]);
    resultSince = false;
    batches.at(-1)?.push({ id: String(id ?? ""), name, args });
  };
  const result = (id: string, content: unknown) => {
    resultSince = true;
    results.set(id, typeof content === "string" ? content : JSON.stringify(content ?? ""));
  };
  const visit = (item: unknown) => {
    if (!item || typeof item !== "object") return;
    const entry = item as Record<string, unknown>;
    // Chat completions, Anthropic messages and responses each say a call
    // and its result their own way.
    if (Array.isArray(entry.tool_calls))
      for (const one of entry.tool_calls as {
        id?: string;
        function?: { name?: string; arguments?: string };
      }[])
        if (one.function?.name) call(one.id, one.function.name, parsed(one.function.arguments));
    if (entry.role === "tool" && typeof entry.tool_call_id === "string")
      result(entry.tool_call_id, entry.content);
    if (entry.type === "tool_use" && typeof entry.name === "string")
      call(entry.id, entry.name, (entry.input ?? {}) as Record<string, unknown>);
    if (entry.type === "tool_result" && typeof entry.tool_use_id === "string")
      result(entry.tool_use_id, entry.content);
    if (entry.type === "function_call" && typeof entry.name === "string")
      call(entry.call_id, entry.name, parsed(entry.arguments));
    if (entry.type === "function_call_output" && typeof entry.call_id === "string")
      result(entry.call_id, entry.output);
    for (const value of Object.values(entry)) if (Array.isArray(value)) value.forEach(visit);
  };
  visit(request);
  return (batches.at(-1) ?? []).flatMap((made) => {
    const askId = retryNaming(results.get(made.id) ?? "", made.args);
    if (!askId) return [];
    const name = made.name.startsWith(CLAUDE_SEAT_TOOL_PREFIX)
      ? made.name.slice(CLAUDE_SEAT_TOOL_PREFIX.length)
      : made.name;
    return [{ name, args: { ...made.args, ask_id: askId } } as ScriptedCall];
  });
}
