import { parse } from "node:path";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import type { ModelSession, SessionFactory, SessionImage, SessionSpec } from "../session/session";
import type { ModelRuntime } from "./types";

/**
 * One short Pi session whose requests carry a Codex backend hosted tool
 * (`codexSearch.ts` for web search, `codexImage.ts` for pictures): each
 * request body is rewritten through Pi's `onPayload`, and since Pi 1.8.0
 * drops hosted-tool items from the assistant message (`createSlot`, pi-ai's
 * openai-responses-shared.js), what the tool made is read from the
 * provider's own stream events. It runs from the drive's root folder, so no
 * path of a working copy goes with it.
 */

export type JsonRecord = Record<string, unknown>;

export function record(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/** What one hosted-tool session's stream is read into, and each reply kept for its usage. */
export type HostedCapture = {
  read(event: unknown): void;
  readonly messages: AssistantMessage[];
  /** Each request's reply as it settles; awaited before the usage is read. */
  readonly replies: Promise<unknown>[];
};

/**
 * A runtime whose requests are the hosted-tool session's: each body is
 * `payload`'s, each stream event the provider sent is read by `capture`,
 * and each finished reply is kept for its usage.
 */
export function hostedToolRuntime(
  runtime: ModelRuntime,
  capture: HostedCapture,
  payload: (body: unknown) => unknown,
): ModelRuntime {
  const stream: ModelRuntime["streamSimple"] = (model, context, options) => {
    const source = runtime.streamSimple(model, context, {
      ...options,
      onPayload: async (body, served) => {
        const changed = await options?.onPayload?.(body, served);
        return payload(changed ?? body);
      },
      onProviderStreamEvent: async (data, served) => {
        await options?.onProviderStreamEvent?.(data, served);
        capture.read(data);
      },
    });
    capture.replies.push(
      source.result().then(
        (message) => capture.messages.push(message),
        () => {},
      ),
    );
    return source;
  };
  return new Proxy(runtime, {
    get(target, property) {
      if (property === "streamSimple") return stream;
      if (property === "completeSimple")
        return (...args: Parameters<typeof stream>) => stream(...args).result();
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Every reply's usage added up, or undefined when none carried any. */
export function summedUsage(messages: readonly AssistantMessage[]): Usage | undefined {
  const usages = messages.map((message) => message.usage).filter(Boolean);
  if (usages.length === 0) return undefined;
  const sum = (pick: (usage: Usage) => number | undefined) =>
    usages.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
  const optionalSum = (key: "cacheWrite1h" | "reasoning" | "imageOutput") =>
    usages.some((usage) => usage[key] !== undefined) ? { [key]: sum((usage) => usage[key]) } : {};
  return {
    input: sum((usage) => usage.input),
    output: sum((usage) => usage.output),
    cacheRead: sum((usage) => usage.cacheRead),
    cacheWrite: sum((usage) => usage.cacheWrite),
    // Pi's optional breakdowns stay absent unless a reply reports them, as its own combineUsage keeps them.
    ...optionalSum("cacheWrite1h"),
    ...optionalSum("reasoning"),
    ...optionalSum("imageOutput"),
    totalTokens: sum((usage) => usage.totalTokens),
    cost: {
      input: sum((usage) => usage.cost?.input),
      output: sum((usage) => usage.cost?.output),
      cacheRead: sum((usage) => usage.cost?.cacheRead),
      cacheWrite: sum((usage) => usage.cost?.cacheWrite),
      total: sum((usage) => usage.cost?.total),
    },
  };
}

export type HostedToolSession = {
  open: SessionFactory["open"];
  /** The account's own runtime, before any per-session policy wraps it. */
  runtime: ModelRuntime;
  accountId?: string;
  machine: string;
  owner: string;
  model: { provider: string; id: string };
  /** A folder on the drive the session runs from; it runs from that drive's root. */
  cwd: string;
};

/** The hosted-tool session: one turn, no tools of its own, its prompt the only input. */
export function hostedToolSpec(
  input: HostedToolSession,
  runtime: ModelRuntime,
  instruction: string,
): SessionSpec {
  return {
    machine: input.machine,
    owner: input.owner,
    cwd: parse(input.cwd).root || "/",
    binding: {
      backend: "pi",
      ...(input.accountId ? { accountId: input.accountId } : {}),
      runtime,
    },
    model: input.model,
    thinking: { level: "low" },
    instructions: { base: instruction },
    builtins: "none",
    tools: [],
    shape: { turns: "one" },
    bounds: { request: { maxModelTurns: 1, retries: 1 } },
  };
}

/**
 * How one hosted-tool run ended: stopped by the caller (before it began, or
 * once running), past its time, or with the words a failed turn or a throw
 * gave, read only to pick fixed words.
 */
export type HostedRunEnd =
  | { stopped: "before" | "during" | "timeout" }
  | { error: string }
  | Record<string, never>;

/** Opens the session, asks its one prompt and waits for every reply; never throws. */
export async function runHostedTool(
  spec: SessionSpec,
  open: SessionFactory["open"],
  capture: HostedCapture,
  prompt: { text: string; images?: SessionImage[] },
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<HostedRunEnd> {
  if (signal?.aborted) return { stopped: "before" };
  let session: ModelSession | undefined;
  let failed: string | undefined;
  let ended: "during" | "timeout" | undefined;
  const stop = (reason: "during" | "timeout") => {
    ended ??= reason;
    void session?.abort().catch(() => {});
  };
  const onAbort = () => stop("during");
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  try {
    session = await open(spec);
    if (ended) return { stopped: ended };
    session.subscribe((event) => {
      if (event.type === "turn_failed") failed ??= event.error;
    });
    await session.prompt(prompt.text, prompt.images);
    await Promise.all(capture.replies);
    if (ended) return { stopped: ended };
    return failed !== undefined ? { error: failed } : {};
  } catch (caught) {
    if (ended) return { stopped: ended };
    return { error: caught instanceof Error ? caught.message : String(caught) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    session?.dispose();
  }
}
