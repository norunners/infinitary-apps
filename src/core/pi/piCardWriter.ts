import type { AssistantMessage } from "@earendil-works/pi-ai";
import { reasoningSchema } from "@shared/reasoning";
import type { WritingModel } from "../session/session";
import { isUnprofiledCustomModel } from "./customApiModels";
import { record } from "./hostedToolSession";
import type { ModelRuntime } from "./types";

export type WireEffort = { provider: string; model: string; level?: WritingModel["modelEffort"] };

function level(value: unknown): WritingModel["modelEffort"] {
  const parsed = reasoningSchema.shape.level.safeParse(value === "none" ? "off" : value);
  return parsed.success ? parsed.data : undefined;
}

/** Keep only a named effort the adapter actually sent; Pi's requested thinking level alone is not that fact. */
export function wireEffort(payload: unknown): WritingModel["modelEffort"] {
  const body = record(payload);
  const google = record(record(body?.config)?.thinkingConfig);
  const gemini = google?.thinkingLevel;
  const bedrock = record(body?.additionalModelRequestFields);
  if (
    google?.thinkingBudget === 0 ||
    record(body?.thinking)?.type === "disabled" ||
    body?.enable_thinking === false ||
    record(body?.chat_template_kwargs)?.enable_thinking === false
  )
    return "off";
  return level(
    body?.reasoning_effort ??
      record(body?.reasoning)?.effort ??
      record(body?.output_config)?.effort ??
      record(bedrock?.output_config)?.effort ??
      (typeof gemini === "string" ? gemini.toLowerCase() : undefined),
  );
}

// A guarded connection builds its own final payload. Keep its fact on that reply only,
// outside the transcript: changing the SDK's providerThinkingLevel would also change replay.
const customRequests = new WeakMap<AssistantMessage, WireEffort>();
export function rememberCustomEffort(reply: AssistantMessage, request: WireEffort): void {
  customRequests.set(reply, request);
}

export function piCardWriter(
  reply: AssistantMessage,
  runtime: Pick<ModelRuntime, "getModel">,
  request: WireEffort | undefined,
  local: boolean,
): WritingModel | undefined {
  const id = reply.responseModel || reply.model;
  if (!id) return undefined;
  const def = runtime.getModel(reply.provider, id);
  const effectiveLevel = (): WritingModel["modelEffort"] => {
    if (reply.providerThinkingLevel !== undefined) return level(reply.providerThinkingLevel);
    const sent = customRequests.get(reply) ?? request;
    if (sent?.provider === reply.provider && sent.model === id && sent.level) return sent.level;
    if (!def) return undefined;
    // Native Ollama preserves its model's own setting; a generic local endpoint has no capability reading.
    if (local) return def.api === "ollama-chat" ? (def.reasoning ? "default" : "off") : undefined;
    if (isUnprofiledCustomModel(def)) return "default";
    return def.reasoning ? undefined : "off";
  };
  const effort = effectiveLevel();
  return { model: def?.name ?? id, ...(effort ? { modelEffort: effort } : {}) };
}
