import type { FmUsage } from "@shared/events";
import { GROK_PROVIDER_ID } from "@shared/providers";
import {
  IMAGE_TIMEOUT_MS,
  type ImageFailure,
  type ImageRequest,
  type ImageSize,
} from "../pi/codexImage";
import type { ModelRuntime } from "../pi/types";
import { readBoundedBody, requestHeaders } from "../quota/http";
import type { SessionImage } from "../session/session";

/**
 * One picture through a Grok subscription (INF-12002's approved plan;
 * docs/image-generation.md): one request to xAI's images endpoint, with the
 * account's own sign-in as the Grok meter reads it. Pi has no xAI picture
 * call, so the request is the app's own.
 */

/** xAI's API, as Pi's own Grok provider names it. */
export const XAI_API_URL = "https://api.x.ai/v1";

/** xAI's picture model, at the lowest quality and its 1k resolution. */
export const GROK_IMAGE_MODEL = "grok-imagine-image-2.0";

/** xAI reports each request's cost in ticks: one US dollar is 10,000,000,000 ticks. */
const TICKS_PER_USD = 10_000_000_000;

/**
 * The largest answer read from xAI: one 1k picture as base64 JSON runs to a
 * few hundred kilobytes, so a reply past this is no picture answer.
 */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

/**
 * The aspect ratio xAI is asked for, from the size the tool takes: xAI
 * takes no pixel size, and `auto` lets the model pick (or, with reference
 * pictures, follow the first).
 */
const ASPECT_RATIOS: Record<ImageSize, string | undefined> = {
  auto: undefined,
  "1024x1024": "1:1",
  "1536x1024": "3:2",
  "1024x1536": "2:3",
};

export type GrokImageInput = {
  runtime: Pick<ModelRuntime, "getAuth" | "isUsingOAuth">;
  /** xAI's API, or a stand-in's. */
  url?: string;
  fetch?: typeof fetch;
};

export type GrokImageOutcome = {
  /** The picture as base64 JPEG, when one came back. */
  picture?: string;
  failure?: ImageFailure;
  /** What the request cost, as xAI reported it. */
  usage?: FmUsage;
};

/** The request's body: generations with no reference, edits with up to five. */
export function grokImageBody(
  request: Pick<ImageRequest, "prompt" | "references" | "size">,
): Record<string, unknown> {
  const aspect = ASPECT_RATIOS[request.size];
  return {
    model: GROK_IMAGE_MODEL,
    prompt: request.prompt,
    ...(request.references.length > 0
      ? {
          images: request.references.map((image: SessionImage) => ({
            url: `data:${image.mimeType};base64,${image.data}`,
            type: "image_url",
          })),
        }
      : {}),
    ...(aspect ? { aspect_ratio: aspect } : {}),
    quality: "low",
    resolution: "1k",
    response_format: "b64_json",
    n: 1,
  };
}

/** A request's cost and counts as xAI's `usage` reports them. */
export function grokUsage(usage: unknown): FmUsage | undefined {
  if (!usage || typeof usage !== "object") return undefined;
  const typed = usage as Record<string, unknown>;
  const ticks = typed.cost_in_usd_ticks;
  if (typeof ticks !== "number" || !Number.isFinite(ticks) || ticks < 0) return undefined;
  const count = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
  const input = count(typed.input_tokens);
  const output = count(typed.output_tokens);
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    cost: ticks / TICKS_PER_USD,
    costSource: "reported",
  };
}

/** An HTTP status, read as one of the fixed failures; xAI's own words never reach the crewmate. */
function failureOfStatus(status: number): ImageFailure {
  if (status === 403) return "plan";
  if (status === 402 || status === 429) return "limited";
  if (status === 400 || status === 422) return "unsupported";
  return "failed";
}

/** One picture: never throws; a failure says why in fixed words. */
export async function runGrokImage(
  input: GrokImageInput,
  request: Pick<ImageRequest, "prompt" | "references" | "size">,
  signal?: AbortSignal,
  timeoutMs = IMAGE_TIMEOUT_MS,
): Promise<GrokImageOutcome> {
  let headers: Record<string, string>;
  try {
    // A subscription sign-in only: an API key bills each picture in dollars.
    if (!input.runtime.isUsingOAuth(GROK_PROVIDER_ID)) return { failure: "failed" };
    const auth = (await input.runtime.getAuth(GROK_PROVIDER_ID))?.auth;
    if (typeof auth?.apiKey !== "string" || !auth.apiKey) return { failure: "failed" };
    headers = requestHeaders(
      {
        apiKey: auth.apiKey,
        headers: Object.fromEntries(
          Object.entries(auth.headers ?? {}).flatMap(([key, value]) =>
            typeof value === "string" ? [[key, value] as const] : [],
          ),
        ),
        usingOAuth: true,
      },
      { "Content-Type": "application/json" },
    );
  } catch {
    return { failure: "failed" };
  }
  if (signal?.aborted) return { failure: "stopped" };
  const timeout = AbortSignal.timeout(timeoutMs);
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const path = request.references.length > 0 ? "images/edits" : "images/generations";
  let response: Response;
  let body: unknown;
  try {
    response = await (input.fetch ?? fetch)(`${input.url ?? XAI_API_URL}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(grokImageBody(request)),
      signal: both,
    });
    const bytes = await readBoundedBody(response, MAX_REPLY_BYTES, both);
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      body = undefined;
    }
  } catch {
    if (signal?.aborted) return { failure: "stopped" };
    return { failure: timeout.aborted ? "timeout" : "failed" };
  }
  const typed = body && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
  const usage = grokUsage(typed?.usage);
  if (!response.ok)
    return { failure: failureOfStatus(response.status), ...(usage ? { usage } : {}) };
  const first = Array.isArray(typed?.data) ? (typed.data[0] as unknown) : undefined;
  const picture =
    first && typeof first === "object" ? (first as Record<string, unknown>).b64_json : undefined;
  return {
    ...(typeof picture === "string" && picture ? { picture } : { failure: "no-picture" }),
    ...(usage ? { usage } : {}),
  };
}
