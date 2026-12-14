import {
  CUT_OFF_CLASSES,
  type CutOff,
  type CutOffClass,
  isAuthFailureMessage,
} from "./authFailure";
import { CLAUDE_ACCESS_REFUSED_LINE, type ClaudeAccessSource } from "./claudeAccess";
import { HERE } from "./deviceNames";
import { formatTime } from "./i18n/format";
import { englishOf, type SaidPart, saidPart } from "./i18n/said.ts";

/**
 * What a failure means for the person, in the vocabulary's words (roadmap
 * 1.5; the design skill's `copy/Vocabulary.prompt.md`, row "error,
 * exception, stack, 401, 403, ENOENT"). A feed line never passes a raw error
 * through: it says what happened and what to do, and the raw text stays one
 * click deeper - on the task's timeline in the record, and in Observe.
 *
 * Each rule keys on a KNOWN error shape; anything else is the plain
 * fallback, never a guess from loose words in free text. Auth reuses the
 * one classifier (`isAuthFailureMessage`), so a feed line and the sign-in
 * card can never disagree about whether a failure was a sign-in.
 *
 * A failure from a backend that reports it typed (`TypedFailure`, docs/quota.md
 * "Typed cut-offs") is never classified from its words: its cut-off class
 * picks the line, and without one the rules that would read a class out of
 * the words (sign-in, allowance, slow down) are skipped.
 */

/** A host the git and forge rules below could not reach, by address or by its answer. */
const HOST_UNREACHED_LINE = "could not reach the project's host - try again";

/**
 * How a forge phrases a host's REST answer (`GitHub answered 409 to PUT
 * /repos/...`, `GitLab answered 422 to PUT /projects/...`, or a self-hosted
 * server by its own address): the start of every rule below that reads one.
 */
const FORGE_PLACE = String.raw`(?:GitHub|GitLab|[a-z0-9-]+(?:\.[a-z0-9-]+)+)`;
const ANSWERED = `^${FORGE_PLACE} answered`;

/** A host's REST answer with one of these statuses, as the forge phrases it. */
function answered(statuses: string): RegExp {
  return new RegExp(`${ANSWERED} (?:${statuses}) to [A-Z]+ /`);
}

/**
 * The merge endpoint's refusal of a change that conflicts with newer work
 * (GitHub's 405, or 409 beside the words, from either of its merge calls or
 * as the outcome of a merge it ran in the background; GitLab's "Branch
 * cannot be merged"), as it reads on a settle's `problem`. A head mismatch
 * alone is no conflict.
 */
export function isMergeConflict(error: string | undefined): boolean {
  return (
    error !== undefined &&
    (/^GitHub (?:answered 40[59] to PUT \S+\/merge(?:-async)?|did not merge \S+): .*(?:merge conflicts|not mergeable)/i.test(
      error,
    ) ||
      new RegExp(`${ANSWERED} 4(?:06|22) to PUT \\S+/merge: Branch cannot be merged`).test(error))
  );
}

/** True when the provider error is the grok thinking-runaway class. */
export function isRunawayProviderError(error: string): boolean {
  return (
    /max_time_limit/i.test(error) ||
    /internal error during token generation/i.test(error) ||
    /timed out after/i.test(error)
  );
}

/**
 * A request too big for the provider's connection to take: WebSocket close
 * code 1009 (RFC 6455's "message too big"), as Pi's Codex client words it
 * ("WebSocket closed 1009 message too big"). The request is the whole
 * conversation, so waiting never makes it fit: it takes the context-limit
 * path (a fresh conversation), never the outage retry, which would send the
 * same oversized request again.
 */
export function isMessageTooBig(error: string): boolean {
  return /\bWebSocket closed 1009\b/i.test(error);
}

type Rule = {
  test: (error: string) => boolean;
  /**
   * A catalog message where the line is the app's own words in every
   * language, kept as a fact so a saved line is worded where it is shown
   * (docs/i18n.md, "Saved facts").
   */
  line: string | SaidPart;
  /** The rule reads a cut-off class out of words; a typed failure never uses it. */
  readsClass?: true;
};

/**
 * A typed failure: its cut-off class and, for a lost sign-in on Claude
 * access set up for Claude Code, where that access comes from, which is
 * renewed there and never by a sign-in here. `refused` is the model
 * refusing the conversation, with the provider's category when it named one.
 */
export type TypedFailure = {
  cutOff?: CutOff;
  access?: ClaudeAccessSource;
  refused?: { category?: string };
  /** A Claude Code policy left the client in neither permission bypass nor auto mode (docs/claude-client.md, "A policy that turns bypass off"). */
  bypassWithheld?: true;
};

const PROVIDER_REFUSED_LINE = "the provider refused the crewmate's request";
const SIGN_IN_LINE = "the provider did not accept your sign-in - sign in again";
const ALLOWANCE_LINE = "your plan's allowance ran out - it comes back when it resets";

/**
 * Git and GitHub failures, checked FIRST so a project's host never reads as
 * the AI provider: git's and gh's own words for a sign-in the host refused,
 * a project it cannot find, and a host it cannot reach, plus the four
 * refusals the local put-in writes itself (`WorkspaceService.landTaskWork`).
 * Keyed on the exact texts those programs print, never on loose words.
 */
const GIT_RULES: readonly Rule[] = [
  // The app's own sign-in where projects live (git integration PR 1.2):
  // the forge seam's words for no sign-in, and a host's REST answers as the
  // REST forges phrase them (`GitHub answered <status> to <request>`).
  {
    test: (error) => /^Not signed in to [^()]+ \([a-z0-9.-]+\)/.test(error),
    line: `the app is not signed in where the project lives - sign in under Settings, Projects, or keep the project on ${HERE.this}`,
  },
  {
    test: (error) => answered("401").test(error),
    line: `the project's host did not accept the sign-in on ${HERE.this} - sign in again under Settings, Projects`,
  },
  {
    test: (error) => answered("403").test(error),
    line: "the project's host did not allow it - ask the project's owner for access",
  },
  {
    test: (error) => answered("404").test(error),
    line: "the project could not be found where it lives",
  },
  {
    // The merge endpoint's refusal of a change that conflicts with newer
    // work: retrying cannot help, bringing the change up to date does.
    test: isMergeConflict,
    line: "it conflicts with newer work in the project - its crewmate needs to bring it up to date",
  },
  {
    test: (error) =>
      new RegExp(`^could not reach ${FORGE_PLACE}: `).test(error) ||
      answered("50[234]").test(error),
    line: HOST_UNREACHED_LINE,
  },
  {
    test: (error) =>
      /could not read (?:Username|Password) for '|Authentication failed for '|Permission denied \(publickey\)|gh auth login|HTTP 401: Bad credentials/.test(
        error,
      ),
    line: `the project's host did not accept the sign-in on ${HERE.this}`,
  },
  {
    test: (error) => /remote: Repository not found|Could not resolve to a Repository/.test(error),
    line: "the project could not be found where it lives",
  },
  {
    test: (error) =>
      /Could not resolve host: |Failed to connect to \S+ port \d+|error connecting to api\.github\.com/.test(
        error,
      ),
    line: HOST_UNREACHED_LINE,
  },
  {
    test: (error) => /^The repository has uncommitted changes/m.test(error),
    line: "your project has edits that are not committed yet - commit or set them aside first",
  },
  {
    test: (error) => /^The repository is on a detached HEAD/m.test(error),
    line: "your project is not on a named branch - switch to one first",
  },
  {
    test: (error) => /hit a conflict; resolve it manually/.test(error),
    line: "could not bring it up to date - the work and your project changed the same place",
  },
  {
    test: (error) =>
      /^\S+ is checked out at .+; switch that folder to another branch first\./m.test(error),
    line: saidPart("settleBranchOpenElsewhere"),
  },
];

/** The model's context limit, as the first mate's own failure reads it. */
const CONVERSATION_FULL_LINE = "the conversation grew too long for the model - try again";

/**
 * The same limit for a crewmate's turn, which never goes again into that
 * conversation: whatever wakes it next opens a new one
 * (`CrewTurns.deliverPendingToTask`).
 */
const CREW_CONVERSATION_FULL_LINE =
  "the conversation grew too long for the model - it goes on in a new conversation";

const RULES: readonly Rule[] = [
  ...GIT_RULES,
  {
    test: (error) => isAuthFailureMessage(error) || error.includes("No signed-in model"),
    line: SIGN_IN_LINE,
    readsClass: true,
  },
  { test: isRunawayProviderError, line: "the model ran out of time on its answer - try again" },
  {
    // Checked before the rate limit: a 429 that says the allowance is spent
    // is the allowance, not a request to slow down.
    test: (error) =>
      /\b(?:insufficient_quota|quota exceeded|exceeded your current quota|usage limit|out of credits)\b/i.test(
        error,
      ),
    line: ALLOWANCE_LINE,
    readsClass: true,
  },
  {
    test: (error) =>
      /^\s*429\b|\(429\)|\b(?:status(?:\s+code)?|code)["']?\s*[:=]?\s*["']?429\b|\brate[_ -]?limit|\btoo many requests\b/i.test(
        error,
      ),
    line: "the provider asked to slow down - try again shortly",
    readsClass: true,
  },
  {
    test: (error) =>
      /\b(?:context[_ ]length|context window|maximum context|prompt is too long|context_length_exceeded)\b/i.test(
        error,
      ) || isMessageTooBig(error),
    line: CONVERSATION_FULL_LINE,
  },
  {
    test: (error) =>
      /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)\b|\bconnection error\b|\bfetch failed\b|\bsocket hang up\b|\bnetwork error\b/i.test(
        error,
      ),
    line: "could not reach the provider - try again",
  },
  {
    test: (error) =>
      /^\s*5\d\d\b|\(5\d\d\)|\b(?:status(?:\s+code)?|code|upstream)["']?\s*[:=]?\s*["']?5\d\d\b|\boverloaded\b|\binternal server error\b|\bservice unavailable\b|\bbad gateway\b/i.test(
        error,
      ),
    line: "the provider had a problem on its side - try again",
  },
  {
    test: (error) => /\bENOENT\b|\bcommand not found\b/i.test(error),
    line: `something it needed is missing on ${HERE.this}`,
  },
  {
    test: (error) => /\b(?:AbortError|aborted)\b/i.test(error),
    line: "it was stopped before it finished",
  },
];

/**
 * The fold a provider outage's feed lines share (`data.feedOnce`): one
 * line per outage, named by when it began, which each new failure and the
 * crewmate answering again update (docs/inbox.md, "The honest retry").
 */
export function providerOutageFold(since: number): string {
  return `provider-outage:${since}`;
}

/** A moment's time of day as a feed line writes it: "4:55 PM". */
function feedClock(at: number): string {
  return formatTime(at, { hour: "numeric", minute: "2-digit" });
}

/** A provider line without its "try again", which the app does on its own. */
function withoutTryAgain(line: string): string {
  return line.replace(/ - (?:try again(?: shortly)?|it goes on in a new conversation)$/, "");
}

/**
 * The feed line of a failure the honest retry takes (`data.retry`): what
 * happened, that the app tries again itself - never asking the person to -
 * and how many tries failed since when; or, once the same refusal stopped
 * the retry, that the task is stuck at its provider and its first mate is
 * choosing what to do (docs/inbox.md, "Stuck at its provider").
 */
export function retriedProblemLine(
  problem: string,
  retry: { failures: number; since: number; stuck?: boolean },
): string {
  const what = withoutTryAgain(problem);
  const tries = `${retry.failures} ${retry.failures === 1 ? "try" : "tries"}`;
  return retry.stuck
    ? `Stuck at its provider: ${what}, ${tries} in a row since ${feedClock(retry.since)} - the app stopped retrying, and your first mate is choosing what to do`
    : `Problem: ${what} - the app tries again on its own (${tries} failed since ${feedClock(retry.since)})`;
}

/** The feed line when the crewmate answers again after an outage. */
export function answeringAgainLine(failures: number): string {
  return `Answering again after ${failures} failed ${failures === 1 ? "try" : "tries"} at its provider`;
}

/** The fallback when no known shape matches: plain, and still true. */
export const PLAIN_PROBLEM_FALLBACK = "something went wrong - try again";

/** Each cut-off class's line. A refusal has no sentence of its own yet. */
const CUT_OFF_LINES: Record<CutOffClass, string> = {
  signed_out: SIGN_IN_LINE,
  no_headroom: ALLOWANCE_LINE,
  refused: PLAIN_PROBLEM_FALLBACK,
};

const WORD_RULES = RULES.filter((rule) => !rule.readsClass);

/** The plain line for a raw error, or the fallback; a typed failure by its class. */
export function plainProblem(error: string | undefined, typed?: TypedFailure): string {
  const line = plainProblemSaid(error, typed);
  return typeof line === "string" ? line : englishOf(line);
}

/**
 * The plain line as `plainProblem` finds it, a catalog line still a fact,
 * for a saved fact to fill a blank with (`settleFeedSaid`).
 */
export function plainProblemSaid(
  error: string | undefined,
  typed?: TypedFailure,
): string | SaidPart {
  if (typed?.bypassWithheld) return saidPart("feedClaudeBypassWithheld");
  if (typed?.cutOff?.class === "signed_out" && typed.access)
    return CLAUDE_ACCESS_REFUSED_LINE[typed.access];
  // A model held for usage credits is not the plan running out (docs/quota.md, "A hold on one model").
  if (typed?.cutOff?.class === "no_headroom" && typed.cutOff.model)
    return saidPart("feedModelCreditsRanOut");
  if (typed?.cutOff) return CUT_OFF_LINES[typed.cutOff.class];
  const raw = error?.trim() ?? "";
  if (!raw) return PLAIN_PROBLEM_FALLBACK;
  const rules = typed ? WORD_RULES : RULES;
  return rules.find((rule) => rule.test(raw))?.line ?? PLAIN_PROBLEM_FALLBACK;
}

/**
 * An HTTP 4xx a waiting retry cannot pass, as a status: every client error
 * but the ones with a way back of their own - 401, 403 and 407 (a sign-in),
 * 408 (a timeout, which waiting can pass), 413 (a request too large, the
 * context limit's) and 429 (slow down).
 */
const REFUSED_STATUS = String.raw`4(?!0[1378]|13|29)\d\d`;

/**
 * A provider's words for a request it refused, its HTTP 4xx where the
 * client reports one: Pi's ("400 Bad Request", "404 The model ...",
 * "status code 400", "(404)"), the Claude client's ("API Error: 404 {...}")
 * and a body's own code ('"code":404').
 */
const PROVIDER_REFUSAL = new RegExp(
  String.raw`\bBad Request\b|^\s*${REFUSED_STATUS}\b|\bAPI Error:\s*${REFUSED_STATUS}\b|\(${REFUSED_STATUS}\)|\b(?:status(?:\s+code)?|code)["']?\s*[:=]?\s*["']?${REFUSED_STATUS}\b`,
  "i",
);

/**
 * A provider's words that the model is not available to the signed-in
 * account, for a client that drops the HTTP status and throws only the
 * body's message (Pi's Codex client: "The '<model>' model is not supported
 * when using Codex with a ChatGPT account.", issue #703): the model not
 * supported, not found or nonexistent, or no access to it. Waiting never
 * changes which models an account may use, so it is a refusal.
 */
const MODEL_REFUSAL =
  /\bmodels?\b[^\n]{0,120}?\b(?:is not supported|not found|does not exist)\b|\bmodel_not_found\b|\b(?:no|not have|n't have) access to (?:the |this )?model\b/i;

/**
 * The plain line for a crewmate's failed turn at its provider: `plainProblem`'s,
 * except that a request the provider refused (a 4xx no other rule names, or
 * its words that the model is not available to the account)
 * reads as the provider refusing the crewmate's request, which the app retries
 * on its own (INF-3714), and so does a model's typed refusal of the
 * conversation; and the model's context limit says the crewmate goes on in
 * a new conversation, since its full one is never prompted again. Only a
 * crewmate's turn reads it: the first mate's own failure, which keeps its
 * full conversation after a second overflow, and a forge's answer keep
 * `plainProblem`'s words.
 */
export function crewProblem(error: string | undefined, typed?: TypedFailure): string {
  if (typed?.refused && !typed.cutOff && !typed.bypassWithheld) return PROVIDER_REFUSED_LINE;
  const line = plainProblem(error, typed);
  if (line === CONVERSATION_FULL_LINE) return CREW_CONVERSATION_FULL_LINE;
  const raw = error ?? "";
  return line === PLAIN_PROBLEM_FALLBACK &&
    !typed?.cutOff &&
    (PROVIDER_REFUSAL.test(raw) || MODEL_REFUSAL.test(raw))
    ? PROVIDER_REFUSED_LINE
    : line;
}

/**
 * Whether a crewmate's provider failure is a refusal, the one failure the
 * stuck count reads (INF-3714: "stop the retry after three identical
 * refusals"); an outage, such as an overloaded provider, keeps the honest
 * retry however often it repeats.
 */
export function isProviderRefusal(error: string | undefined): boolean {
  return crewProblem(error) === PROVIDER_REFUSED_LINE;
}

/**
 * A refusal's words as the stuck count compares them: the provider's
 * per-response request id (Anthropic's `"request_id": "req_..."`) left out,
 * so the same refusal twice reads as the same words.
 */
export function refusalWords(error: string): string {
  return error
    .replace(/"request_id"\s*:\s*"[^"]*"/g, '"request_id":""')
    .replace(/\breq_[A-Za-z0-9]+/g, "req_");
}

/**
 * A model's typed refusal of the conversation (the API's `stop_reason`
 * `refusal`) as the stuck count compares it: by the fact and the provider's
 * category, never by its words, which name a fresh message each time.
 */
export function modelRefusalWords(refused: { category?: string }): string {
  return `stop_reason:refusal:${refused.category ?? ""}`;
}

/**
 * The words a crewmate's failed turn counts toward its lane being stuck
 * (docs/inbox.md, "Stuck at its provider"), or none for a failure that keeps
 * the honest retry: a policy that leaves the client in neither permission
 * bypass nor auto mode, which stops every turn alike until someone changes
 * it and so is stuck at once
 * (docs/claude-client.md, "A policy that turns bypass off"); a model's typed
 * refusal; or a request the provider refused, by its 4xx or its words that
 * the model is not available to the account.
 */
export function turnRefusalWords(
  error: string,
  typed: {
    refused?: { category?: string } | undefined;
    bypassWithheld?: true | undefined;
  },
): string | undefined {
  if (typed.bypassWithheld) return "permission_mode:bypass_withheld";
  if (typed.refused) return modelRefusalWords(typed.refused);
  return isProviderRefusal(error) ? refusalWords(error) : undefined;
}

/**
 * The typed failure a timeline event recorded (`TaskService.turns.recordTurnFailure`),
 * or undefined for a failure recorded as prose.
 */
export function typedFailureOf(
  data: Record<string, unknown> | null | undefined,
): TypedFailure | undefined {
  if (data?.failureSignals !== "typed") return undefined;
  if (data.bypassWithheld === true) return { bypassWithheld: true };
  const refused = refusedOf(data.refused);
  const cutOff = data.cutOff;
  if (
    cutOff &&
    typeof cutOff === "object" &&
    CUT_OFF_CLASSES.includes((cutOff as { class?: unknown }).class as CutOffClass)
  ) {
    const {
      class: cls,
      resetsAt,
      model,
    } = cutOff as {
      class: CutOffClass;
      resetsAt?: unknown;
      model?: unknown;
    };
    const access = data.access;
    return {
      cutOff: {
        class: cls,
        ...(typeof resetsAt === "number" ? { resetsAt } : {}),
        ...(typeof model === "string" && model ? { model } : {}),
      },
      ...(access === "organization" || access === "claude-settings" ? { access } : {}),
      ...(refused ? { refused } : {}),
    };
  }
  return refused ? { refused } : {};
}

function refusedOf(value: unknown): { category?: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const category = (value as { category?: unknown }).category;
  return typeof category === "string" && category ? { category } : {};
}
