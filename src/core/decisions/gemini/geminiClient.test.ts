import { DECISION_MODEL_CATALOG, type DecisionQuestion } from "@shared/decisions";
import { describe, expect, it } from "vitest";
import { type QuotaHttp, QuotaTransportError } from "../../quota/http";
import { GeminiDecisionModel } from "./geminiClient";

const ROW = DECISION_MODEL_CATALOG[1];

const QUESTION: DecisionQuestion = {
  type: "choice",
  instructions: "Which kind of work is this?",
  criteria: { fix: "correcting something wrong", chore: "small mechanical work" },
  abstain: "unclear",
  version: "kc1",
};

const STATE = {
  facts: { title: "Fix the flaky auth test", basis: null, note: "" },
  adapterText: "",
};
const KEY = "AIza-test-key-0000";

type Call = { url: string; init: Parameters<QuotaHttp>[1] };

function modelWith(
  answer: { status: number; json?: unknown } | (() => never),
  options: { key?: string | undefined } = {},
) {
  const calls: Call[] = [];
  const http: QuotaHttp = async (url, init) => {
    calls.push({ url, init });
    if (typeof answer === "function") return answer();
    return { status: answer.status, json: answer.json };
  };
  const model = new GeminiDecisionModel({
    row: ROW,
    key: () => ("key" in options ? options.key : KEY),
    http,
  });
  return { model, calls };
}

function ask(
  model: GeminiDecisionModel,
  questions: Record<string, DecisionQuestion> = { kind: QUESTION },
  signal: AbortSignal = new AbortController().signal,
) {
  return model.decide({ purpose: "kind", taskId: "task-1" }, STATE, questions, signal);
}

const good = (choice: string, confidence: number, tokens = 120) => ({
  status: 200,
  json: {
    answers: {
      kind: { type: "choice", choice, probabilities: { [choice]: confidence }, confidence },
    },
    usage: { total_input_tokens: tokens, total_output_tokens: 0 },
  },
});

describe("GeminiDecisionModel", () => {
  it("is the catalog's gemini row", () => {
    expect(ROW.id).toBe("gemini");
  });

  it("sends the key in x-goog-api-key and one choice question without the abstention", async () => {
    const { model, calls } = modelWith(good("fix", 0.9));
    await ask(model);
    const [call] = calls;
    expect(calls).toHaveLength(1);
    expect(call?.url).toBe("https://generativelanguage.googleapis.com/v1beta/decisions");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.headers).toEqual({
      "x-goog-api-key": KEY,
      "Content-Type": "application/json",
    });
    expect(call?.url).not.toContain(KEY);
    const body = JSON.parse(new TextDecoder().decode(call?.init.body));
    expect(body).toEqual({
      model: "gemini-decision-1",
      input: JSON.stringify({ title: "Fix the flaky auth test" }),
      questions: {
        kind: {
          type: "choice",
          instructions: "Which kind of work is this?",
          criteria: { fix: "correcting something wrong", chore: "small mechanical work" },
        },
      },
    });
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it("answers with the option, keeps confidence in the detail, and prices the input", async () => {
    const { model } = modelWith(good("fix", 0.9, 2_000_000));
    const run = await ask(model);
    expect(run.answers.kind).toMatchObject({
      value: "fix",
      outcome: "answered",
      source: "gemini/gemini-decision-1",
      detail: "p=0.90",
    });
    expect(run.usage).toEqual([
      {
        model: { provider: "google", id: "gemini-decision-1" },
        usage: {
          input: 2_000_000,
          // 2,000,000 tokens at $0.10 per million
          cost: 0.2,
          costSource: "listed-prices",
        },
      },
    ]);
  });

  it("answers the abstention below the floor and at the floor answers the option", async () => {
    const below = await ask(modelWith(good("fix", 0.59)).model);
    expect(below.answers.kind).toMatchObject({ value: "unclear", outcome: "abstained" });
    const at = await ask(modelWith(good("fix", 0.6)).model);
    expect(at.answers.kind).toMatchObject({ value: "fix", outcome: "answered" });
  });

  it("makes no request without a key", async () => {
    const { model, calls } = modelWith(good("fix", 0.9), { key: undefined });
    const run = await ask(model);
    expect(calls).toHaveLength(0);
    expect(run.answers.kind).toMatchObject({ outcome: "failed", reason: "no-key" });
  });

  it("makes no request for a question that is not a choice, has bad ids or too many options", async () => {
    const { model, calls: seen } = modelWith(good("fix", 0.9));
    const score = { ...QUESTION, type: "score" } as unknown as DecisionQuestion;
    expect((await ask(model, { kind: score })).answers.kind).toMatchObject({
      reason: "unsupported-question",
    });
    expect((await ask(model, { "bad id": QUESTION })).answers["bad id"]).toMatchObject({
      reason: "invalid-question",
    });
    const longId = "x".repeat(65);
    expect((await ask(model, { [longId]: QUESTION })).answers[longId]).toMatchObject({
      reason: "invalid-question",
    });
    const wide = {
      ...QUESTION,
      criteria: Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`o${i}`, ""])),
    };
    expect((await ask(model, { kind: wide })).answers.kind).toMatchObject({
      reason: "too-many-options",
    });
    const longOption = { ...QUESTION, criteria: { ["o".repeat(129)]: "x", b: "y" } };
    expect((await ask(model, { kind: longOption })).answers.kind).toMatchObject({
      reason: "invalid-question",
    });
    expect(await ask(model, {})).toMatchObject({ answers: {} });
    expect(seen).toHaveLength(0);
  });

  it.each([
    [401, "key-rejected"],
    [402, "http-402"],
    [403, "http-403"],
    [429, "rate-limited"],
    [400, "rejected"],
    [500, "http-500"],
    [503, "http-503"],
  ])("maps HTTP %i to %s", async (status, reason) => {
    const run = await ask(modelWith({ status, json: {} }).model);
    expect(run.answers.kind).toMatchObject({ outcome: "failed", reason });
  });

  it("reads Google's invalid-key detail on a 400 as a rejected key", async () => {
    const run = await ask(
      modelWith({
        status: 400,
        json: { error: { code: 400, details: [{ reason: "API_KEY_INVALID" }] } },
      }).model,
    );
    expect(run.answers.kind).toMatchObject({ reason: "key-rejected" });
  });

  it("treats a body it does not recognise as schema, never an answer", async () => {
    for (const json of [
      undefined,
      {},
      { answers: {} },
      { answers: { kind: { type: "noul", noul: 0.9, confidence: 0.9 } } },
      { answers: { kind: { type: "choice", choice: "nope", confidence: 0.9 } } },
      { answers: { kind: { type: "choice", choice: "unclear", confidence: 0.9 } } },
      { answers: { kind: { type: "choice", choice: "fix" } } },
      { answers: { kind: { type: "choice", choice: "fix", confidence: 1.1 } } },
      { answers: { kind: { type: "choice", choice: "fix", confidence: -0.1 } } },
      { answers: { kind: { type: "choice", choice: "fix", confidence: Number.NaN } } },
    ]) {
      const run = await ask(modelWith({ status: 200, json }).model);
      expect(run.answers.kind).toMatchObject({ outcome: "failed", reason: "schema" });
    }
  });

  it("fails only the question whose answer is unreadable", async () => {
    const { model } = modelWith({
      status: 200,
      json: {
        answers: {
          a: { type: "choice", choice: "fix", confidence: 0.9 },
          b: { type: "choice", choice: "other", confidence: 0.9 },
        },
      },
    });
    const run = await ask(model, { a: QUESTION, b: QUESTION });
    expect(run.answers.a).toMatchObject({ outcome: "answered", value: "fix" });
    expect(run.answers.b).toMatchObject({ outcome: "failed", reason: "schema" });
  });

  it("records no usage when the reply reports none", async () => {
    const run = await ask(
      modelWith({
        status: 200,
        json: { answers: { kind: { type: "choice", choice: "fix", confidence: 0.9 } } },
      }).model,
    );
    expect(run.usage).toEqual([]);
    expect(run.answers.kind).toMatchObject({ outcome: "answered" });
  });

  it.each(["timeout", "oversized", "network"] as const)(
    "names a %s transport failure in its own words",
    async (failure) => {
      const { model } = modelWith(() => {
        throw new QuotaTransportError(failure);
      });
      const run = await ask(model);
      expect(run.answers.kind).toMatchObject({ outcome: "failed", reason: failure });
    },
  );

  it("records a caller cancel as aborted and a spent deadline as timeout", async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    const { model, calls } = modelWith(good("fix", 0.9));
    expect((await ask(model, { kind: QUESTION }, cancelled.signal)).answers.kind).toMatchObject({
      reason: "aborted",
    });
    expect(calls).toHaveLength(0);

    const late = new GeminiDecisionModel({
      row: ROW,
      key: () => KEY,
      http: (_url, init) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(new QuotaTransportError("timeout"))),
        ),
    });
    const controller = new AbortController();
    const pending = ask(late, { kind: QUESTION }, controller.signal);
    controller.abort(new DOMException("deadline", "TimeoutError"));
    expect((await pending).answers.kind).toMatchObject({ reason: "timeout" });
  });

  it("never lets the key reach a failure reason or a detail", async () => {
    const run = await ask(modelWith({ status: 401, json: { error: { message: KEY } } }).model);
    expect(JSON.stringify(run)).not.toContain(KEY);
  });
});
