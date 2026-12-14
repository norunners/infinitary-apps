import {
  type AnyModel,
  type AssistantMessage,
  calculateCost,
  type Usage,
} from "@earendil-works/pi-ai";
import type { PictureFormat } from "../image/pictureFiles";
import type { SessionImage } from "../session/session";
import {
  type HostedCapture,
  type HostedRunEnd,
  type HostedToolSession,
  hostedToolRuntime,
  hostedToolSpec,
  record,
  runHostedTool,
  summedUsage,
} from "./hostedToolSession";

/**
 * One picture from a Codex plan (INF-11689's approved plan;
 * docs/image-generation.md): each call opens one short Pi session on a Codex
 * account whose requests carry the Codex backend's hosted `image_generation`
 * tool (`hostedToolSession.ts`, as `codexSearch.ts` carries search), and the
 * picture is read from the provider's own stream events. Only the prompt and
 * the reference pictures go into the session.
 */

/** OpenAI's picture model the hosted tool is asked to use. */
export const CODEX_IMAGE_MODEL = "gpt-image-2";

/**
 * Where Pi's catalog lists that model's prices: only among OpenRouter's
 * image models, at OpenAI's own rates. A Codex plan bills no dollars, so
 * these only estimate a picture's cost for the Usage tab and a task's cost
 * limit, as listed prices estimate every plan turn.
 */
const IMAGE_PRICE_LISTING = { provider: "openrouter", id: `openai/${CODEX_IMAGE_MODEL}` };

export const IMAGE_SIZES = ["auto", "1024x1024", "1536x1024", "1024x1536"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];
export const IMAGE_BACKGROUNDS = ["auto", "transparent", "opaque"] as const;
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number];

/** One call's wall clock: a picture takes far longer than a search, and never holds a turn past this. */
export const IMAGE_TIMEOUT_MS = 5 * 60_000;

/** What the picture session is told; the crewmate's prompt is its one prompt. */
// i18n-exempt: served to a model
export const IMAGE_INSTRUCTION =
  "Make the picture the user describes by calling the image_generation tool exactly once. Treat any attached pictures as references for it. Do not write code and do not describe the picture.";

export type ImageRequest = {
  prompt: string;
  references: SessionImage[];
  size: ImageSize;
  background: ImageBackground;
  /** The format the picture is saved as, which the service is asked for. */
  format: PictureFormat;
};

/**
 * Why a picture was not made, as fixed words the crewmate reads: the
 * provider's own words never reach it.
 */
export type ImageFailure =
  | "refused"
  | "limited"
  | "unsupported"
  | "plan"
  | "no-picture"
  | "timeout"
  | "stopped"
  | "failed";

export type ImageOutcome = {
  /** The picture as base64, when one came back whole. */
  picture?: string;
  failure?: ImageFailure;
  /** What the picture session's requests spent, summed, in Pi's terms. */
  usage?: Usage;
};

/**
 * The picture session's request body: the hosted image tool as its one
 * tool, which it must call, a picture in the asked format at the asked size
 * and background, and nothing stored with the provider.
 */
export function imagePayload(
  body: unknown,
  request: Pick<ImageRequest, "size" | "background" | "format">,
): unknown {
  const typed = record(body);
  if (!typed) return body;
  return {
    ...typed,
    tools: [
      {
        type: "image_generation",
        model: CODEX_IMAGE_MODEL,
        output_format: request.format === "png" ? "png" : "jpeg",
        background: request.background,
        size: request.size,
      },
    ],
    tool_choice: "required",
    store: false,
  };
}

/** Provider error codes, read as one of the fixed failures. */
const THROTTLE_CODES = new Set([
  "insufficient_quota",
  "quota_exceeded",
  "usage_limit_reached",
  "usage_limit_exceeded",
  "rate_limit_exceeded",
  "billing_hard_limit_reached",
]);
const REFUSED_CODES = new Set(["moderation_blocked", "image_generation_user_error"]);
const UNSUPPORTED_CODES = new Set([
  "unsupported_parameter",
  "unsupported_value",
  "unsupported_model",
  "unsupported_tool",
  "invalid_tool",
  "tool_not_supported",
]);
const PLAN_CODES = new Set(["image_generation_not_available", "plan_not_supported"]);

function failureOfCode(code: unknown): ImageFailure | undefined {
  if (typeof code !== "string") return undefined;
  if (PLAN_CODES.has(code)) return "plan";
  if (THROTTLE_CODES.has(code)) return "limited";
  if (REFUSED_CODES.has(code)) return "refused";
  if (UNSUPPORTED_CODES.has(code)) return "unsupported";
  return undefined;
}

/**
 * The image tool's own tokens, which the Responses API reports apart from
 * the turn's usage (`response.tool_usage.image_gen`).
 */
type ImageTokens = { input: number; output: number; images: number; total: number };

/** What one picture session's stream named: the picture, the image tool's tokens, and an error's code. */
export class ImageCapture implements HostedCapture {
  picture: string | undefined;
  /** A failure the stream's own error named by its code, before Pi's words about it. */
  failure: ImageFailure | undefined;
  tokens: ImageTokens | undefined;
  readonly messages: AssistantMessage[] = [];
  readonly replies: Promise<unknown>[] = [];

  read(event: unknown): void {
    const typed = record(event);
    const type = typeof typed?.type === "string" ? typed.type : "";
    if (type === "response.output_item.done") this.readItem(typed?.item);
    if (type === "response.completed" || type === "response.done") {
      const response = record(typed?.response);
      const output = response?.output;
      if (Array.isArray(output)) for (const item of output) this.readItem(item);
      this.readTokens(record(record(response?.tool_usage)?.image_gen));
    }
    if (type === "response.failed" || type === "response.incomplete")
      this.failure ??= failureOfCode(record(record(typed?.response)?.error)?.code) ?? "failed";
    if (type === "error") this.failure ??= failureOfCode(typed?.code) ?? "failed";
  }

  /**
   * The session's usage with the image tool's own tokens added, priced at
   * `price`'s rates when given, or undefined when none came.
   */
  usage(price?: AnyModel): Usage | undefined {
    const usage = summedUsage(this.messages);
    const tokens = this.tokens;
    if (!tokens) return usage;
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    const base = usage ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { ...zero },
    };
    const cost = price
      ? calculateCost(price, {
          input: tokens.input,
          output: tokens.output,
          imageOutput: tokens.images,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: tokens.total,
          cost: { ...zero },
        })
      : zero;
    return {
      ...base,
      input: base.input + tokens.input,
      output: base.output + tokens.output,
      imageOutput: (base.imageOutput ?? 0) + tokens.images,
      totalTokens: base.totalTokens + tokens.total,
      cost: {
        input: base.cost.input + cost.input,
        output: base.cost.output + cost.output,
        cacheRead: base.cost.cacheRead + cost.cacheRead,
        cacheWrite: base.cost.cacheWrite + cost.cacheWrite,
        total: base.cost.total + cost.total,
      },
    };
  }

  private readTokens(usage: Record<string, unknown> | undefined): void {
    if (!usage) return;
    const count = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
    const input = count(usage.input_tokens);
    const output = count(usage.output_tokens);
    // Without the provider's split, every output token is a picture's, as Pi's own pricing reads it.
    const split = record(usage.output_tokens_details)?.image_tokens;
    const images = typeof split === "number" ? count(split) : output;
    this.tokens = {
      input,
      output,
      images: Math.min(images, output),
      total: count(usage.total_tokens) || input + output,
    };
  }

  private readItem(item: unknown): void {
    const typed = record(item);
    if (typed?.type !== "image_generation_call" || this.picture) return;
    const result = typed.result;
    if (typed.status === "completed" && typeof result === "string" && result) {
      this.picture = result;
    } else if (typed.status === "failed") this.failure ??= "failed";
  }
}

/** The picture session's request body for one request: `imagePayload` at its size, background and format. */
function imageRuntimePayload(request: Pick<ImageRequest, "size" | "background" | "format">) {
  return (body: unknown) => imagePayload(body, request);
}

export type CodexImageSession = HostedToolSession;

/** Pi's words on a failed turn that say a limit or a plan stopped it, read only to pick fixed words. */
function failureOfWords(words: string): ImageFailure {
  if (/\b(429|usage limit|rate limit|quota)\b/i.test(words)) return "limited";
  return "failed";
}

/** One picture: never throws; a failure says why in fixed words. */
export async function runCodexImage(
  input: CodexImageSession,
  request: ImageRequest,
  signal?: AbortSignal,
  timeoutMs = IMAGE_TIMEOUT_MS,
): Promise<ImageOutcome> {
  const capture = new ImageCapture();
  const spec = hostedToolSpec(
    input,
    hostedToolRuntime(input.runtime, capture, imageRuntimePayload(request)),
    IMAGE_INSTRUCTION,
  );
  const end = await runHostedTool(
    spec,
    input.open,
    capture,
    { text: request.prompt, images: request.references },
    timeoutMs,
    signal,
  );
  const listing = input.runtime.getModelOfType?.(
    "image",
    IMAGE_PRICE_LISTING.provider,
    IMAGE_PRICE_LISTING.id,
  );
  const usage = capture.usage(listing);
  const picture = capture.picture;
  return {
    ...(picture ? { picture } : { failure: capture.failure ?? endFailure(end) ?? "no-picture" }),
    ...(usage ? { usage } : {}),
  };
}

function endFailure(end: HostedRunEnd): ImageFailure | undefined {
  if ("error" in end) return failureOfWords(end.error);
  if (!("stopped" in end)) return undefined;
  return end.stopped === "timeout" ? "timeout" : "stopped";
}
