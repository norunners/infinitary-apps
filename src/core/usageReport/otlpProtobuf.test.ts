import { USAGE_WORK_KINDS, type UsageWorkKind } from "@shared/usage";
import { describe, expect, it } from "vitest";
import { decodeOtlp } from "../../../tests/helpers/otlpProto";
import { type OrgComputer, orgErrorBodies, orgHeartbeatBodies } from "./orgTelemetryFormats";
import { otlpProtobuf } from "./otlpProtobuf";
import type { WordsMessage } from "./sessionWords";
import {
  callSpan,
  claudeCodeBodies,
  type OtlpSignal,
  type ReportedRow,
  type ReportedSpan,
  type ReportedWords,
  standardBodies,
  type UsageRole,
  wordsAttributes,
} from "./usageReportFormats";

/**
 * INF-10595's approved plan, part 1: a company collector over OTLP/gRPC or
 * OTLP/HTTP with protobuf gets the report's bodies as binary Export requests.
 * Rule: decoding an encoded body, with the official opentelemetry-proto files
 * through protobufjs, gives back the body, for every body either format
 * builds.
 */

/** mulberry32: a small seeded generator, so every run tries the same cases. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 10595;
const CASES = 400;

const PROVIDERS = ["openai-codex", "anthropic-claude", "custom-api", "google-gemini", null];
const MODELS = ["gpt-5.5", "claude-opus-5-5", "qwen3-coder:30b", "モデル-日本語", null];
/** Token counts from none to past 2^32, where a 32-bit slip would show. */
const TOKENS = [null, 0, 1, 12, 340, 40_000, 1_048_577, 2 ** 33 + 7];
const COSTS = [null, 0, 0.0000015, 0.0123, 0.41, 12.5, 1234.5678];
const ROLES: UsageRole[] = ["firstmate", "crewmate", "other"];
const TEXTS = [
  "",
  "Raised the timeout to five seconds.",
  "naïve café – “quotes” 🚢 — 船員",
  "line one\nline two\ttabbed",
  "x".repeat(9_000),
];

function caseOf(random: () => number) {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const hex = (bytes: number) =>
    Array.from({ length: bytes }, () =>
      Math.floor(random() * 256)
        .toString(16)
        .padStart(2, "0"),
    ).join("");
  const start = Date.parse("2026-12-07T18:00:00Z") + Math.floor(random() * 86_400_000);
  const rows: ReportedRow[] = Array.from({ length: Math.floor(random() * 6) }, (_, index) => {
    const parent =
      random() < 0.5 ? { traceId: hex(16), spanId: hex(8), since: start + index } : undefined;
    return {
      taskId: pick(["task-1", "task-2", "firstmate"]),
      accountId: pick(["acct-codex", "acct-claude", null]),
      provider: pick(PROVIDERS),
      model: pick(MODELS),
      modelSource: pick(["served", "requested", null] as const),
      input: pick(TOKENS),
      output: pick(TOKENS),
      cacheRead: pick(TOKENS),
      cacheWrite: pick(TOKENS),
      cost: pick(COSTS),
      at: start + 1_000 * (index + 1),
      role: pick(ROLES),
      workKind: random() < 0.3 ? null : pick<UsageWorkKind>(USAGE_WORK_KINDS),
      ...(parent ? { parent } : {}),
    };
  });
  const message = (role: WordsMessage["role"]): WordsMessage => ({
    role,
    at: start,
    ...(role === "assistant" ? { finishReason: pick(["stop", "tool_call"]) } : {}),
    parts: [
      { type: "text", content: pick(TEXTS) },
      ...(random() < 0.5
        ? [
            {
              type: "tool_call" as const,
              id: `call_${hex(4)}`,
              name: pick(["bash", "read", "write"]),
              arguments: { command: pick(TEXTS) },
            },
          ]
        : []),
    ],
  });
  const words: ReportedWords[] =
    random() < 0.5
      ? []
      : [
          {
            words: { claude: random() < 0.3, messages: [message("user"), message("assistant")] },
            role: pick(ROLES),
            workKind: pick<UsageWorkKind>(USAGE_WORK_KINDS),
            runs: new Map([[`call_${hex(4)}`, { failed: random() < 0.5, ms: 1_234 }]]),
          },
        ];
  const turn: ReportedSpan = {
    traceId: hex(16),
    spanId: hex(8),
    name: "invoke_agent crewmate",
    kind: "internal",
    start,
    end: start + 60_000,
    failed: random() < 0.3,
    attributes: {
      "gen_ai.operation.name": "invoke_agent",
      "infinitary.role": "crewmate",
      ...(words[0] ? wordsAttributes(words[0].words) : {}),
    },
  };
  const tool: ReportedSpan = {
    traceId: turn.traceId,
    spanId: hex(8),
    parentSpanId: turn.spanId,
    name: "execute_tool bash",
    kind: "internal",
    start: start + 5,
    end: start + 900,
    failed: random() < 0.5,
    attributes: { "gen_ai.tool.name": "bash", "gen_ai.tool.call.id": `call_${hex(4)}` },
  };
  const spans = [...rows.map(callSpan), ...(random() < 0.7 ? [turn, tool] : [])];
  const resource: Record<string, string> =
    random() < 0.5 ? {} : { department: pick(TEXTS), "service.name": "infinitary" };
  const person: Record<string, string> = random() < 0.5 ? {} : { "user.email": "dev@example.com" };
  return { rows, spans, words, resource, person, since: start, withClaude: random() < 0.5 };
}

describe("the report's bodies as OTLP protobuf", () => {
  it(`decode to the same body under the official protos (${CASES} seeded cases)`, () => {
    const random = generator(SEED);
    let bodiesChecked = 0;
    for (let at = 0; at < CASES; at += 1) {
      const sample = caseOf(random);
      const built = [
        claudeCodeBodies(
          sample.rows,
          sample.resource,
          sample.since,
          sample.person,
          sample.withClaude,
          sample.words,
        ),
        standardBodies(sample.rows, sample.spans, sample.resource, sample.since, sample.person),
      ];
      for (const bodies of built)
        for (const [signal, body] of Object.entries(bodies) as [OtlpSignal, unknown][]) {
          const expected = JSON.parse(JSON.stringify(body));
          expect(decodeOtlp(signal, otlpProtobuf(signal, body)), `case ${at}, ${signal}`).toEqual(
            expected,
          );
          bodiesChecked += 1;
        }
    }
    // Every signal of both formats was reached, not only empty batches.
    expect(bodiesChecked).toBeGreaterThan(CASES);
  });

  it("refuses a field the table does not name, rather than sending it unwritten", () => {
    expect(() =>
      otlpProtobuf("logs", {
        resourceLogs: [{ resource: { attributes: [], droppedAttributesCount: 0 } }],
      }),
    ).toThrow("Resource.droppedAttributesCount is not in the OTLP table");
  });

  /**
   * INF-10426's plan, part org-telemetry: a managed collector set to OTLP/gRPC
   * or OTLP/HTTP with protobuf gets the app's errors and heartbeat too, so
   * their bodies, the heartbeat's gauges among them, must encode.
   */
  it("encodes the errors and the heartbeat a managed collector gets, gauges included", () => {
    const computer: OrgComputer = { kind: "work", name: "build-mac-2", account: "ci" };
    const resource = { department: "platform", "service.name": "infinitary" };
    const person = { "user.email": "dev@example.com" };
    const bodies = [
      orgErrorBodies(
        [
          {
            source: "turn",
            kind: "signed_out",
            at: Date.parse("2026-12-07T18:04:05Z"),
            role: "crewmate",
            workKind: "implement",
            task: { id: "63de1122", key: "INF-10841" },
            harness: "claude",
            provider: "anthropic-claude",
            model: "claude-opus-5-5",
            message: "OAuth token has expired",
          },
          {
            source: "process",
            kind: "process_gone",
            at: Date.parse("2026-12-07T18:05:00Z"),
            process: { type: "GPU", reason: "crashed", exitCode: 139 },
          },
          { source: "report", kind: "report_dropped", droppedCount: 42 },
        ],
        { resource, person, computer, withMessage: true, message: (text) => text },
      ),
      orgHeartbeatBodies({
        at: Date.parse("2026-12-07T18:10:00Z"),
        resource,
        person,
        computer,
        version: "0.8.17",
        policyDigest: "sha256:4f1c",
        switchesOn: ["telemetry"],
        waiting: 3,
      }),
    ];
    const signals = bodies.flatMap((built) => Object.entries(built) as [OtlpSignal, unknown][]);
    expect(signals.map(([signal]) => signal)).toEqual(["logs", "metrics"]);
    for (const [signal, body] of signals)
      expect(decodeOtlp(signal, otlpProtobuf(signal, body)), signal).toEqual(
        JSON.parse(JSON.stringify(body)),
      );
  });
});
