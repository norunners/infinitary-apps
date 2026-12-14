import {
  type DecisionAnswer,
  type DecisionCaller,
  type DecisionModelCatalogRow,
  type DecisionQuestion,
  type DecisionState,
  decisionModelRow,
} from "@shared/decisions";
import type { FmUsage } from "@shared/events";
import {
  createQuotaHttp,
  isRateLimited,
  isSuccess,
  type QuotaHttp,
  QuotaTransportError,
} from "../../quota/http";
import {
  type DecisionModel,
  type DecisionRun,
  endedBy,
  nativeChoiceAnswer,
  nativeServing,
} from "../decisionModel";

/**
 * Google's Gemini Decision 1, natively. The Decisions API takes one text
 * `input` and a map of typed questions, and answers each choice with its
 * option, a probability per option and a confidence. It is not a Pi provider:
 * Pi 1.8.0 has no Google decisions call, so the request and the reply are
 * read here, with the rules `JevDecisionModel` keeps: one bounded request, an unrecognised body is `schema` and never an
 * answer, certainty stays inside, and the abstention is withheld from the model.
 *
 * The key is the user's own, placed in `x-goog-api-key` and nowhere else.
 */

/** Google's list price for the model, dollars per million input tokens; output is always zero. */
const GEMINI_INPUT_PRICE_PER_MTOK = (
  decisionModelRow("gemini") as Extract<DecisionModelCatalogRow, { id: "gemini" }>
).inputPrice;

const MAX_OPTIONS = 255;
const QUESTION_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MAX_OPTION_CHARS = 128;

export type GeminiDecisionModelOptions = {
  row: DecisionModelCatalogRow;
  /** Reads the user's own key. Undefined means no key, which means no request. */
  key: () => string | undefined;
  /** Dev/e2e endpoint override; a packaged build never reaches this. */
  endpoint?: string;
  http?: QuotaHttp;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasonOf(json: unknown): string | undefined {
  if (!isRecord(json) || !isRecord(json.error) || !Array.isArray(json.error.details))
    return undefined;
  for (const detail of json.error.details)
    if (isRecord(detail) && typeof detail.reason === "string") return detail.reason;
  return undefined;
}

function usageOf(json: unknown): FmUsage | undefined {
  if (!isRecord(json) || !isRecord(json.usage)) return undefined;
  const tokens = json.usage.total_input_tokens;
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) return undefined;
  return {
    input: tokens,
    cost: (tokens * GEMINI_INPUT_PRICE_PER_MTOK) / 1_000_000,
    costSource: "listed-prices",
  };
}

export class GeminiDecisionModel implements DecisionModel {
  readonly native = true;
  private readonly http: QuotaHttp;

  constructor(private readonly options: GeminiDecisionModelOptions) {
    this.http = options.http ?? createQuotaHttp();
  }

  get id(): string {
    return this.options.row.id;
  }

  async decide(
    _caller: DecisionCaller,
    state: DecisionState,
    questions: Record<string, DecisionQuestion>,
    signal: AbortSignal,
  ): Promise<DecisionRun> {
    const { row } = this.options;
    const source = `${row.id}/${row.model}`;
    const { served, versions, fail } = nativeServing(questions, source);

    const key = this.options.key();
    if (!key) return fail("no-key");
    if (signal.aborted) return fail("aborted");
    if (Object.values(questions).some((question) => question.type !== "choice"))
      return fail("unsupported-question");
    if (Object.values(served).some((q) => Object.keys(q.criteria).length > MAX_OPTIONS))
      return fail("too-many-options");
    const ids = Object.keys(questions);
    if (
      ids.length === 0 ||
      ids.some((id) => !QUESTION_ID.test(id)) ||
      Object.values(served).some((q) =>
        Object.keys(q.criteria).some(
          (option) => option.length < 1 || option.length > MAX_OPTION_CHARS,
        ),
      )
    )
      return fail("invalid-question");

    const facts = Object.fromEntries(
      Object.entries(state.facts).filter(([, value]) => value !== null && value !== ""),
    );
    const bound = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    let response: Awaited<ReturnType<QuotaHttp>>;
    try {
      response = await this.http(this.options.endpoint ?? row.endpoint, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: new TextEncoder().encode(
          JSON.stringify({ model: row.model, input: JSON.stringify(facts), questions: served }),
        ),
        signal: bound,
      });
    } catch (error) {
      if (bound.aborted) return fail(endedBy(signal));
      return fail(error instanceof QuotaTransportError ? error.failure : "network");
    }
    if (bound.aborted) return fail(endedBy(signal));

    const { status, json } = response;
    // Only an authentication failure condemns the key: a 403 (project not yet
    // verified, billing needed) and a 402 are passing states of the account.
    if (status === 401 || reasonOf(json) === "API_KEY_INVALID") return fail("key-rejected");
    if (isRateLimited(status)) return fail("rate-limited");
    if (status === 400) return fail("rejected");
    if (!isSuccess(status)) return fail(`http-${status}`);

    const usage = usageOf(json);
    const burned = usage ? [{ model: { provider: "google", id: row.model }, usage }] : [];
    const replied = isRecord(json) && isRecord(json.answers) ? json.answers : undefined;
    if (!replied) return { ...fail("schema"), usage: burned };

    const answers: Record<string, DecisionAnswer> = {};
    for (const [id, question] of Object.entries(questions)) {
      const answer = replied[id];
      answers[id] = nativeChoiceAnswer({
        question,
        served: served[id],
        version: versions[id] ?? question.version,
        source,
        abstainBelow: row.abstainBelow,
        choice: isRecord(answer) && answer.type === "choice" ? answer.choice : undefined,
        confidence: isRecord(answer) ? answer.confidence : undefined,
      });
    }
    return { answers, usage: burned };
  }
}
