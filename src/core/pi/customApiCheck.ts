import { createHash } from "node:crypto";
import type { AssistantMessage, Message, Tool, ToolCall } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
  CUSTOM_LISTED_LEVELS,
  type CustomListedLevel,
  type CustomListedModel,
  type CustomReasoningWay,
  type CustomRequestFields,
  type CustomStatedReasoning,
  customReasoningSwitch,
} from "@shared/customApi";
import {
  approvedCustomApiCertificates,
  reviewCustomApiCertificates,
} from "./customApiCertificates";
import {
  type CustomCapabilities,
  customPiModel,
  customStatedCapabilities,
  STATED_PROFILE,
} from "./customApiModels";
import { CustomApiError, normalizeCustomApiBase } from "./customApiPolicy";
import {
  assertCustomModelLimits,
  type CustomApiProtocol,
  type CustomModelLimits,
  type CustomResponsesPolicy,
  customApiProfile,
  generateCustomApi,
} from "./customApiProtocol";
import {
  type CustomApiTransport,
  type CustomApiTransportOptions,
  createCustomApiTransport,
} from "./customApiTransport";
import { piReasoningCapabilities } from "./reasoning";

const CHECK_TOKEN = "FIRSTMATE_CUSTOM_API_OK";
/** Each reasoning level's two requests, with their retry, and the picture request each get this long. */
export const CUSTOM_CHECK_STEP_MS = 60_000;
const DISCOVERY_PROBE_MS = 8_000;
const DISCOVERY_TOTAL_MS = 32_000;
const CHAT_WAYS = ["effort", "chat-template", "top-level", "deepseek"] as const;
const CHAT_FORMATS = {
  effort: "openai",
  "chat-template": "qwen-chat-template",
  "top-level": "qwen",
  deepseek: "deepseek",
} as const;

function waysFor(protocol: CustomApiProtocol): readonly CustomReasoningWay[] {
  if (protocol === "openai-completions") return CHAT_WAYS;
  return protocol === "openai-responses" ? ["responses"] : ["messages"];
}

/**
 * The way's reasoning as Find keeps it. A level field (effort, Responses,
 * Messages) sends each level the server's list named by its own name and no
 * other; without a list, or on a switch that only turns reasoning on or off,
 * it offers Low, Medium and High. Off stays "none" either way: it is how a
 * probe asks a model that reasons unasked to stop.
 */
function statedWay(
  way: CustomReasoningWay,
  listed?: readonly CustomListedLevel[],
): CustomStatedReasoning {
  const named = (level: CustomListedLevel, fixed: string | null) =>
    listed && !customReasoningSwitch(way) ? (listed.includes(level) ? level : null) : fixed;
  return {
    discovered: way,
    thinkingLevelMap: {
      off: "none",
      minimal: named("minimal", null),
      low: named("low", "low"),
      medium: named("medium", "medium"),
      high: named("high", "high"),
      xhigh: named("xhigh", null),
      max: named("max", null),
    },
    compat:
      way === "messages"
        ? { forceAdaptiveThinking: true }
        : way === "responses"
          ? {}
          : { thinkingFormat: CHAT_FORMATS[way], supportsReasoningEffort: way === "effort" },
  };
}

const CHECK_OUTPUT_TOKENS = 128;
/**
 * The room a check reply that spent its 128 tokens only reasoning is asked
 * again with. A local Qwen3 4B that thinks unasked made its tool call after
 * 214 to 497 tokens of reasoning; the connection's output limit still caps it.
 */
const CHECK_REASONING_TOKENS = 2_048;
/** A tiny, offline grayscale PNG of two digits. The expected answer never enters text. */
const CHECK_PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAEgAAAA4CAAAAAB7pOFaAAAAQUlEQVR4nO3MMQoAIAwEQf//aUWwkBRGQWycrZLiptRLFRCoH6Psj4FAJ1AMBFpBsQwAgWZoewACgUCPodNAX0MNfTy05vgsiX4AAAAASUVORK5CYII=";

/**
 * The longest a model's check may run: one step for each reasoning level it
 * may test, at least one, and one for the picture request. For Find when
 * checking, the levels are the listed ones or Low, Medium and High, whichever
 * are more, and its first reply and probes come out of the same total.
 */
export function customCheckBoundMs(levels: number): number {
  return (Math.max(1, levels) + 1) * CUSTOM_CHECK_STEP_MS;
}

export type CustomConnectionCandidate = CustomApiTransportOptions & {
  protocol: CustomApiProtocol;
  model: string;
  limits: CustomModelLimits;
  /** Opaque account-owner revision, not a key hash or a credential reference. */
  credentialRevision: string;
  storage: CustomResponsesPolicy;
  capabilities?: CustomCapabilities;
  /** What the connection file keeps of Pi's `maxTokensField` and sampling parameters. */
  requestFields?: CustomRequestFields;
  findReasoning?: boolean;
  /**
   * The levels the server's list names for this model, which Find tries on a
   * level field instead of Low, Medium and High. Never part of the fingerprint:
   * the reasoning Find keeps from them is.
   */
  listedLevels?: readonly CustomListedLevel[];
  cacheRetention?: "none" | "short" | "long";
  /** A connection file says the model reads no pictures: the check sends none. */
  textOnly?: boolean;
};
export type CustomModelProof = {
  profile: ReturnType<typeof customApiProfile>;
  fingerprint: string;
  checkedAt: number;
  /** Absent on older saved checks; bound to this proof's fingerprint. */
  readsPictures?: boolean;
  /**
   * A reply to a request that sent no reasoning level carried reasoning: the
   * model reasons at its server's own default. Absent on older saved checks.
   */
  reasonsOnItsOwn?: boolean;
  /**
   * No check was sent from this computer: the first mate's computer's check
   * of the same line stands in, bound to this computer's own fingerprint
   * (`customHomeProof`). Absent on a check made here.
   */
  checkedOn?: "home";
};

/**
 * The owner may persist this non-secret fingerprint. Any address, mode, key
 * revision, header, address exception, model, limit, protocol, profile, certificate or policy
 * change makes an old proof unusable. Identity/label and role placement are
 * separate. A secret header's value is bound through the opaque revision,
 * never hashed here; a connection without headers keeps its earlier fingerprint.
 */
export function customModelFingerprint(candidate: CustomConnectionCandidate): string {
  assertCustomModelLimits(candidate.limits);
  approvedCustomApiCertificates(candidate.certificates, candidate.mode);
  if (!candidate.credentialRevision.trim()) throw new CustomApiError("credential");
  return createHash("sha256")
    .update(
      JSON.stringify({
        address: normalizeCustomApiBase(candidate.baseUrl, candidate.mode).baseUrl,
        mode: candidate.mode,
        credentialKind: candidate.credential.kind,
        credentialRevision: candidate.credentialRevision,
        protocol: candidate.protocol,
        profile: customApiProfile(candidate.protocol),
        model: candidate.model,
        context: candidate.limits.context,
        output: candidate.limits.output,
        certificates: candidate.certificates
          ? reviewCustomApiCertificates(candidate.certificates.pem).map(
              (certificate) => certificate.fingerprint,
            )
          : [],
        storage: candidate.storage,
        capabilities: candidate.capabilities,
        cacheRetention: candidate.cacheRetention ?? "none",
        // A connection without an exception keeps its earlier fingerprint.
        ...(candidate.exception ? { exception: true } : {}),
        // A typed model line keeps its earlier fingerprint too.
        ...(candidate.textOnly ? { textOnly: true } : {}),
        // A model without them keeps its earlier fingerprint too.
        ...(candidate.requestFields ? { requestFields: candidate.requestFields } : {}),
        ...(candidate.headers?.length
          ? {
              headers: candidate.headers.map((header) => ({
                name: header.name.toLowerCase(),
                secret: header.secret,
                ...(header.secret ? {} : { value: header.value }),
              })),
            }
          : {}),
      }),
    )
    .digest("hex");
}

export function customModelProofMatches(
  candidate: CustomConnectionCandidate,
  proof: CustomModelProof | undefined,
): boolean {
  try {
    return (
      proof?.profile === customApiProfile(candidate.protocol) &&
      proof.fingerprint === customModelFingerprint(candidate)
    );
  } catch {
    return false;
  }
}

/**
 * A proof for a model this computer did not check itself, on Use or Approve
 * again from the first mate's computer's connection: that computer's check
 * of the same line, with what it found, bound to this computer's own
 * fingerprint, so any later change here makes it stop counting as a check
 * made here would. The caller decides when the home's check may stand in.
 */
export function customHomeProof(
  candidate: CustomConnectionCandidate,
  found: { readsPictures: boolean; reasonsOnItsOwn: boolean },
): CustomModelProof {
  return {
    profile: customApiProfile(candidate.protocol),
    fingerprint: customModelFingerprint(candidate),
    checkedAt: Date.now(),
    // A line that sends no picture never reads one, whatever the home found.
    readsPictures: !candidate.textOnly && found.readsPictures,
    reasonsOnItsOwn: found.reasonsOnItsOwn,
    checkedOn: "home",
  };
}

/**
 * Discovery compares the first unprofiled reply with one request per way.
 * The retained path checks two text requests per offered level and an optional picture,
 * with fixed synthetic input and one in-memory echo action. A request is
 * asked once more only with room to reason, when its reply ran out having only
 * reasoned, or, for a profile whose first request the server refused, with no
 * reasoning or cache field, to tell whether it refused the profile's settings.
 * The caller discloses possible charges before invoking this.
 * No real prompts, project data, work tools or executable action enter the
 * check. Cancellation cannot return a late activation proof.
 */
export async function checkCustomApiModel(
  candidate: CustomConnectionCandidate,
  signal?: AbortSignal,
  makeTransport: (
    options: CustomApiTransportOptions,
  ) => CustomApiTransport = createCustomApiTransport,
): Promise<CustomModelProof & { discoveredReasoning?: CustomStatedReasoning }> {
  // Capture a candidate revision once; UI edits while the check runs cannot
  // silently change the second request or the proof it returns.
  const captured: CustomConnectionCandidate = {
    ...candidate,
    credential: { ...candidate.credential },
    ...(candidate.headers ? { headers: candidate.headers.map((header) => ({ ...header })) } : {}),
    limits: { ...candidate.limits },
    storage: { ...candidate.storage },
    ...(candidate.capabilities ? { capabilities: structuredClone(candidate.capabilities) } : {}),
    ...(candidate.requestFields ? { requestFields: structuredClone(candidate.requestFields) } : {}),
    ...(candidate.listedLevels ? { listedLevels: [...candidate.listedLevels] } : {}),
    ...(candidate.certificates
      ? {
          certificates: {
            pem: candidate.certificates.pem,
            fingerprints: [...candidate.certificates.fingerprints],
          },
        }
      : {}),
  };
  customModelFingerprint(captured);
  const transport = makeTransport({ ...captured, generation: "check" });
  // Plain timers, cleared when the check ends: a step's bound must not keep
  // the process waiting after the check answered.
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const deadline = (ms: number, within?: AbortSignal) => {
    const controller = new AbortController();
    timers.add(setTimeout(() => controller.abort(), ms));
    return AbortSignal.any(
      [controller.signal, within ?? signal].filter((part): part is AbortSignal => !!part),
    );
  };
  const generation = (capabilities: CustomCapabilities | undefined) => ({
    protocol: captured.protocol,
    model: captured.model,
    limits: captured.limits,
    storage: captured.storage,
    capabilities,
    requestFields: captured.requestFields,
    cacheRetention: captured.cacheRetention,
    sessionId: customModelFingerprint({ ...captured, capabilities }),
    maxOutput: Math.min(CHECK_OUTPUT_TOKENS, captured.limits.output),
  });
  const finding = Boolean(captured.findReasoning && !captured.capabilities);
  const offered = (capabilities: CustomCapabilities | undefined) =>
    piReasoningCapabilities(customPiModel(generation(capabilities)))?.levels ?? [];
  let whole: AbortSignal | undefined;
  try {
    const wholeMs = customCheckBoundMs(
      finding
        ? Math.max(3, captured.listedLevels?.length ?? 0)
        : offered(captured.capabilities).length,
    );
    whole = deadline(wholeMs);
    const tools: Tool[] = [
      {
        name: "firstmate_echo",
        description: "Echo the synthetic connection-check text. Does not read or write anything.",
        parameters: {
          type: "object",
          properties: { text: { type: "string", enum: [CHECK_TOKEN] } },
          required: ["text"],
          additionalProperties: false,
        } as Tool["parameters"],
      },
    ];
    const context = normalizeContext({
      systemPrompt: `This is a synthetic API connection check. Call firstmate_echo once with text ${CHECK_TOKEN}. After its result, reply with only ${CHECK_TOKEN}. Do not call any other action.`,
      tools,
      messages: [{ role: "user", content: "Run the connection check.", timestamp: 0 }],
    });
    const roomToReason = Math.min(CHECK_REASONING_TOKENS, captured.limits.output);
    let sent = 0;
    const send = async (input: Parameters<typeof generateCustomApi>[1], abort: AbortSignal) => {
      sent += 1;
      let reasoningSent = true;
      try {
        const reply = await generateCustomApi(transport, input, abort, undefined, (sent) => {
          reasoningSent = sent.reasoning;
        });
        return { reply, reasoningSent };
      } catch (error) {
        // Pi reads a bound's abort as a cancel; only the caller's is one.
        if (signal?.aborted) throw new CustomApiError("cancelled");
        if (abort.aborted) throw new CustomApiError("timeout");
        throw error;
      }
    };
    /**
     * The check proper, every step of it inside `within`. Each level's two
     * requests, with their retry, get their own step, and so does the picture
     * request. With `listed`, it checks each listed level instead of the
     * offered ones, and a level the server refuses goes into `refused` rather
     * than failing the check, unless every one is refused.
     */
    const run = async (
      capabilities: CustomCapabilities | undefined,
      firstReply: Awaited<ReturnType<typeof send>> | undefined,
      within: AbortSignal,
      listed?: { levels: readonly CustomListedLevel[]; refused: CustomListedLevel[] },
    ): Promise<CustomModelProof> => {
      const base = generation(capabilities);
      const levels = listed?.levels ?? offered(capabilities);
      let reasonsOnItsOwn = false;
      const observe = ({ reply, reasoningSent }: Awaited<ReturnType<typeof send>>) => {
        if (!reasoningSent && reasoned(reply)) reasonsOnItsOwn = true;
        return reply;
      };
      const ask = async (
        input: Parameters<typeof generateCustomApi>[1],
        step: AbortSignal,
        initial?: typeof firstReply,
      ) => {
        const reply = observe(initial ?? (await send(input, step)));
        return onlyReasonedOutOfRoom(reply) && base.maxOutput < roomToReason
          ? observe(await send({ ...input, maxOutput: roomToReason }, step))
          : reply;
      };
      // The model's own first reply at the first level that passed, which the
      // picture request replays: a server that requires signed thinking before
      // a tool call accepts only a turn it signed. The picture request itself
      // names no level, so it stays the check's look at whether the model
      // reasons when nothing asks it to.
      let replayed: { reply: AssistantMessage; call: ToolCall } | undefined;
      const checkLevel = async (reasoning: CustomListedLevel | undefined, step: AbortSignal) => {
        const first = await ask({ ...base, reasoning, context }, step, firstReply);
        firstReply = undefined;
        const calls = first.content.filter((part): part is ToolCall => part.type === "toolCall");
        const call = calls[0];
        if (
          calls.length !== 1 ||
          !call ||
          call.name !== "firstmate_echo" ||
          Object.keys(call.arguments).length !== 1 ||
          call.arguments.text !== CHECK_TOKEN
        )
          throw new CustomApiError("incompatible");
        const second = await ask(
          {
            ...base,
            reasoning,
            context: {
              ...context,
              messages: [
                ...context.messages,
                first,
                {
                  role: "toolResult",
                  toolCallId: call.id,
                  toolName: call.name,
                  content: [{ type: "text", text: CHECK_TOKEN }],
                  isError: false,
                  timestamp: Date.now(),
                },
              ],
            },
          },
          step,
        );
        if (
          second.content.some((part) => part.type === "toolCall") ||
          textOf(second).trim() !== CHECK_TOKEN
        )
          throw new CustomApiError("incompatible");
        if (step.aborted) throw new CustomApiError(signal?.aborted ? "cancelled" : "timeout");
        replayed ??= { reply: first, call };
      };
      const steps = levels.length ? levels : [undefined];
      for (const [index, reasoning] of steps.entries()) {
        const step = deadline(CUSTOM_CHECK_STEP_MS, within);
        try {
          await checkLevel(reasoning, step);
        } catch (error) {
          if (
            reasoning &&
            !signal?.aborted &&
            error instanceof CustomApiError &&
            error.category === "timeout"
          )
            throw new CustomApiError(
              "timeout",
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              { level: reasoning, reached: index + 1, levels: steps.length },
            );
          if (!listed || !reasoning || step.aborted || !refusesLevel(error)) throw error;
          listed.refused.push(reasoning);
        }
      }
      if (listed && listed.refused.length === levels.length)
        throw new CustomApiError("incompatible");
      let readsPictures = false;
      if (!captured.textOnly && replayed)
        try {
          const messages: Message[] = [
            { role: "user", content: "Read the tool's picture.", timestamp: 0 },
            replayed.reply,
            {
              role: "toolResult",
              toolCallId: replayed.call.id,
              toolName: replayed.call.name,
              isError: false,
              timestamp: 0,
              content: [
                { type: "text", text: "Picture to read:" },
                { type: "image", mimeType: "image/png", data: CHECK_PICTURE },
              ],
            },
          ];
          const picture = await ask(
            {
              ...base,
              readsPictures: true,
              context: normalizeContext({
                systemPrompt:
                  "This is a synthetic API connection check. Read the two digits in the picture returned by firstmate_echo. Reply with only those digits, or unknown if you cannot read it.",
                tools,
                messages,
              }),
            },
            deadline(CUSTOM_CHECK_STEP_MS, within),
          );
          readsPictures =
            !picture.content.some((part) => part.type === "toolCall") &&
            textOf(picture).trim() === "47";
        } catch {
          // An optional picture refusal leaves text proof intact; caller cancel never does.
        }
      if (signal?.aborted) throw new CustomApiError("cancelled");
      return {
        profile: customApiProfile(captured.protocol),
        fingerprint: base.sessionId,
        checkedAt: Date.now(),
        readsPictures,
        reasonsOnItsOwn,
      };
    };
    if (!finding)
      try {
        return await run(captured.capabilities, undefined, whole);
      } catch (error) {
        if (sent !== 1 || !refusedProfile(captured, error) || whole.aborted) throw error;
        // Asked once more with no reasoning or cache field, a plain request
        // the server answers says the refusal was of the profile's settings.
        try {
          await send(
            {
              ...generation(undefined),
              cacheRetention: "none",
              reasoning: undefined,
              context,
            },
            deadline(CUSTOM_CHECK_STEP_MS, whole),
          );
        } catch {
          throw error;
        }
        throw new CustomApiError(
          "server",
          error.status,
          undefined,
          undefined,
          error.reason,
          undefined,
          true,
        );
      }
    // Finding runs inside the whole bound less one step, kept for the
    // fallback's second request: its first reply, probes and the found way's
    // or listed levels' checks, each level with its own step cut short by
    // what this shared total has left, so later levels can run out of it.
    const findingBound = deadline(Math.max(0, wholeMs - CUSTOM_CHECK_STEP_MS), whole);
    const baseline = await send(
      { ...generation(undefined), context },
      deadline(CUSTOM_CHECK_STEP_MS, findingBound),
    );
    const baselineReasoned = reasoned(baseline.reply);
    if (!baselineReasoned && baseline.reply.stopReason === "length")
      return await run(undefined, baseline, whole);
    const discovery = deadline(DISCOVERY_TOTAL_MS, findingBound);
    /**
     * Checks a way's levels and keeps it: the listed ones it was given each
     * get their own step, inside what finding's shared total has left after
     * the first reply and probing. A refused level maps to null and is named,
     * and the proof is bound to the levels kept.
     */
    const keep = async (
      way: CustomReasoningWay,
      listed: readonly CustomListedLevel[] | undefined,
      unseen: boolean,
    ) => {
      const stated: CustomStatedReasoning = {
        ...statedWay(way, listed),
        ...(unseen ? { unseen: true as const } : {}),
      };
      const capabilities = customStatedCapabilities(captured.protocol, stated);
      const refused: CustomListedLevel[] = [];
      const proof = await run(
        capabilities,
        undefined,
        findingBound,
        listed ? { levels: listed, refused } : undefined,
      );
      if (!refused.length) return { ...proof, discoveredReasoning: stated };
      const kept: CustomStatedReasoning = {
        ...stated,
        thinkingLevelMap: {
          ...stated.thinkingLevelMap,
          ...Object.fromEntries(refused.map((level) => [level, null])),
        },
        refused,
      };
      const keptCapabilities = customStatedCapabilities(captured.protocol, kept);
      return {
        ...proof,
        fingerprint: customModelFingerprint({ ...captured, capabilities: keptCapabilities }),
        discoveredReasoning: kept,
      };
    };
    // A probe that saw the level way change the reply already checked its listed levels.
    let listedChecked = false;
    for (const way of waysFor(captured.protocol)) {
      if (discovery.aborted) break;
      const listed = customReasoningSwitch(way) ? undefined : captured.listedLevels;
      const capabilities = customStatedCapabilities(captured.protocol, statedWay(way, listed));
      try {
        const { reply, reasoningSent } = await send(
          {
            ...generation(capabilities),
            reasoning: baselineReasoned
              ? undefined
              : !listed || listed.includes("high")
                ? "high"
                : listed.at(-1),
            context,
          },
          deadline(DISCOVERY_PROBE_MS, discovery),
        );
        if (!reasoningSent || reasoned(reply) === baselineReasoned) continue;
        if (baselineReasoned && reply.stopReason === "length") continue;
        if (listed) listedChecked = true;
        return await keep(way, listed, false);
      } catch {
        // A refused probe or failed level check does not rule out other ways or the fallback.
      }
    }
    // No way showed a change, as on a server that hides reasoning or a model
    // that always reasons. The levels its list names still count, each one the
    // server accepts on the protocol's level field, marked as unseen.
    const levelWay = waysFor(captured.protocol)[0];
    if (captured.listedLevels && levelWay && !listedChecked && !signal?.aborted)
      try {
        return await keep(levelWay, captured.listedLevels, true);
      } catch {
        // No listed level accepted, or the check failed: the model keeps its own.
      }
    return await run(undefined, baseline, whole);
  } catch (error) {
    if (signal?.aborted) throw new CustomApiError("cancelled");
    if (error instanceof CustomApiError) throw error;
    throw new CustomApiError(whole?.aborted ? "timeout" : "malformed");
  } finally {
    for (const timer of timers) clearTimeout(timer);
    transport.close();
  }
}

// The limit fields OpenAI-compatible servers commonly publish in their model
// list (OpenRouter, Together, Groq, Mistral, Fireworks, DeepInfra, vLLM and
// others), on the entry itself or under its provider/metadata object. An input
// limit stands in for the context window, which can only make admission
// stricter. A bare `max_tokens` is ambiguous (some servers mean the window), so
// it is read as the output limit only on an object that also states
// `max_input_tokens`, the shape Anthropic's model list publishes.
const LISTED_CONTEXT = [
  "context_length",
  "context_window",
  "max_context_length",
  "max_model_len",
  "max_input_tokens",
] as const;
const LISTED_OUTPUT = ["max_completion_tokens", "max_output_tokens"] as const;

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// OpenCode's list states sizes in a nested `limit` object instead. Its
// `context` is the window and `input` the prompt's own cap, which stands in for
// the window only when no window is stated, as a flat input limit does above.
const NESTED_CONTEXT = ["context", "input"] as const;
const NESTED_OUTPUT = ["output"] as const;

/** The first limit one object states flat, from `fields` in their order. */
function flatLimit(source: unknown, fields: readonly string[]) {
  const record = objectOf(source);
  if (!record) return undefined;
  for (const field of fields) {
    const value: unknown = record[field];
    if (positiveInteger(value)) return value;
  }
  if (fields === LISTED_OUTPUT && positiveInteger(record.max_input_tokens)) {
    const value: unknown = record.max_tokens;
    if (positiveInteger(value)) return value;
  }
  return undefined;
}

// LiteLLM states sizes under `model_info`, on a list entry or in its model info.
function listedLimit(entry: Record<string, unknown>, fields: readonly string[]) {
  for (const source of [entry, entry.top_provider, entry.metadata, entry.model_info]) {
    const value = flatLimit(source, fields);
    if (value !== undefined) return value;
  }
  const nested = entry.limit;
  if (!nested || typeof nested !== "object") return undefined;
  for (const field of fields === LISTED_OUTPUT ? NESTED_OUTPUT : NESTED_CONTEXT) {
    const value: unknown = (nested as Record<string, unknown>)[field];
    if (positiveInteger(value)) return value;
  }
  return undefined;
}

/**
 * A model the server itself says takes no chat turn: typed as a decision or
 * embedding model, or stating it does not call tools (OpenCode's list). Every
 * first mate and crew turn calls tools, so such a model could never pass the
 * check; any other shape, or none, leaves the entry pickable.
 */
function listedNotChat(entry: Record<string, unknown>): boolean {
  if (entry.type === "decision" || entry.type === "embedding") return true;
  const capabilities = entry.capabilities;
  if (!capabilities || typeof capabilities !== "object") return false;
  const tools = (capabilities as Record<string, unknown>).tools;
  return Boolean(
    tools && typeof tools === "object" && (tools as Record<string, unknown>).supported === false,
  );
}

/**
 * Optional, bounded discovery of model IDs and the context/output limits the
 * server states for them. Manual models and saved metadata stay caller-owned.
 */
export async function listCustomApiModels(
  transport: CustomApiTransport,
  signal?: AbortSignal,
): Promise<CustomListedModel[]> {
  try {
    const response = await transport.request("models", undefined, signal);
    const payload: unknown = await response.json();
    // `{ data: [...] }` is the common shape; some servers answer the bare list.
    const data = Array.isArray(payload)
      ? payload
      : payload && typeof payload === "object"
        ? (payload as { data?: unknown }).data
        : undefined;
    if (!Array.isArray(data)) throw new CustomApiError("malformed");
    if (data.length > 1000) throw new CustomApiError("oversized");
    const models = new Map<string, CustomListedModel>();
    for (const entry of data) {
      const id = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined;
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Refuse control characters in untrusted model identifiers.
      const controls = typeof id === "string" && /[\u0000-\u001f\u007f]/.test(id);
      if (typeof id !== "string" || !id.trim() || id.length > 256 || controls) {
        throw new CustomApiError("malformed");
      }
      if (models.has(id)) continue;
      const { context, output } = usableLimits(
        listedLimit(entry as Record<string, unknown>, LISTED_CONTEXT),
        listedLimit(entry as Record<string, unknown>, LISTED_OUTPUT),
      );
      const reasoningLevels = listedReasoningLevels(entry as Record<string, unknown>);
      models.set(id, {
        id,
        ...(context !== undefined ? { context } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(listedNotChat(entry as Record<string, unknown>) ? { notChat: true as const } : {}),
        ...(reasoningLevels ? { reasoningLevels } : {}),
      });
    }
    if (models.size && [...models.values()].every((model) => !model.context && !model.output))
      await readModelInfoSizes(transport, models, signal);
    // Deliberately discard endpoints, executable settings, headers, prices and
    // other capabilities. Only IDs, stated limits, the not-a-chat-model mark and
    // the named reasoning levels are kept, and a listing cannot check or
    // activate a model: listed levels are only what Find tries.
    transport.assertSafeOutput([...models.keys()]);
    return [...models.values()];
  } catch (error) {
    throw error instanceof CustomApiError ? error : new CustomApiError("malformed");
  }
}

/** An output limit that leaves no room for input is not a usable limit. */
function usableLimits(context: number | undefined, output: number | undefined) {
  return {
    context,
    output: context !== undefined && output !== undefined && output >= context ? undefined : output,
  };
}

/**
 * LiteLLM's model list carries no sizes; its model info (`{base}/model/info`)
 * states them per deployment as `data[].model_name` with `model_info`. Asked
 * once, only when the list stated no size for any model, and only the sizes of
 * listed names are read: `litellm_params` and every other field stay unread.
 * The answer is optional, so any failure leaves the list as it was.
 */
async function readModelInfoSizes(
  transport: CustomApiTransport,
  models: Map<string, CustomListedModel>,
  signal?: AbortSignal,
): Promise<void> {
  let data: unknown;
  try {
    const response = await transport.request("model/info", undefined, signal);
    data = objectOf(await response.json())?.data;
  } catch {
    return;
  }
  if (!Array.isArray(data)) return;
  for (const deployment of data) {
    const name = objectOf(deployment)?.model_name;
    const model = typeof name === "string" ? models.get(name) : undefined;
    // Several deployments may share a name; the first that states a size wins.
    if (!model || model.context || model.output) continue;
    const info = objectOf(deployment)?.model_info;
    const { context, output } = usableLimits(
      flatLimit(info, LISTED_CONTEXT),
      flatLimit(info, LISTED_OUTPUT),
    );
    if (context !== undefined) model.context = context;
    if (output !== undefined) model.output = output;
  }
}

/**
 * A line with a catalog profile whose request the server refused with a 4xx
 * that is no key, access, address or rate-limit answer.
 */
function refusedProfile(
  candidate: CustomConnectionCandidate,
  error: unknown,
): error is CustomApiError {
  const profile = candidate.capabilities?.profile;
  return (
    profile !== undefined &&
    profile !== STATED_PROFILE &&
    !profile.startsWith("discovered:") &&
    error instanceof CustomApiError &&
    error.category === "server" &&
    (error.status ?? 0) >= 400 &&
    (error.status ?? 0) < 500
  );
}

/**
 * A listed level the server turned down: a 4xx refusal of the request, or a
 * reply that did not do what the check asked at that level. A timeout, rate
 * limit, network or server failure says nothing about the level.
 */
function refusesLevel(error: unknown): boolean {
  if (!(error instanceof CustomApiError)) return false;
  if (error.category === "incompatible") return true;
  return error.category === "server" && (error.status ?? 0) >= 400 && (error.status ?? 0) < 500;
}

/**
 * The reasoning levels one entry of a server's model list names, from the five
 * shapes lists publish them in: OpenRouter's `reasoning.supported_efforts`,
 * OpenCode and models.dev's `capabilities.reasoning.effort`, the Anthropic
 * Models API's `capabilities.effort.<level>.supported`, GitHub Copilot's
 * `capabilities.supports.reasoning_effort` and a flat `reasoning_levels`. Only
 * Pi's levels count, in Pi's order; none, off and unknown names say nothing.
 */
function listedReasoningLevels(entry: Record<string, unknown>): CustomListedLevel[] | undefined {
  const named = new Set<unknown>();
  const add = (value: unknown) => {
    if (Array.isArray(value)) for (const level of value) named.add(level);
  };
  add(objectOf(entry.reasoning)?.supported_efforts);
  const capabilities = objectOf(entry.capabilities);
  add(objectOf(capabilities?.reasoning)?.effort);
  for (const [level, value] of Object.entries(objectOf(capabilities?.effort) ?? {}))
    if (objectOf(value)?.supported === true) named.add(level);
  add(objectOf(capabilities?.supports)?.reasoning_effort);
  add(entry.reasoning_levels);
  const levels = CUSTOM_LISTED_LEVELS.filter((level) => named.has(level));
  return levels.length ? levels : undefined;
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The reply reasoned: as thinking the server sent, or as reasoning tokens it
 * counted without sending them.
 */
function reasoned(message: AssistantMessage): boolean {
  return (
    message.content.some((part) => part.type === "thinking") || (message.usage.reasoning ?? 0) > 0
  );
}

/** The reply stopped at its allowance having reasoned and nothing else: no words, no call. */
function onlyReasonedOutOfRoom(message: AssistantMessage): boolean {
  return (
    message.stopReason === "length" &&
    reasoned(message) &&
    !message.content.some((part) => part.type === "toolCall") &&
    !textOf(message).trim()
  );
}

function textOf(message: AssistantMessage): string {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}
