import type { ClassifierContext } from "@earendil-works/pi-ai";
import { classify } from "@earendil-works/pi-ai/api/typesafe-system-one";
import { getBuiltinClassifierModel } from "@earendil-works/pi-ai/providers/all";
import { type DecisionOffering, decisionProviderName } from "@shared/decisions";
import type { FmUsage } from "@shared/events";
import { OPENCODE_GO_PROVIDER_ID } from "@shared/providers";
import {
  BODY_LIMIT_BYTES,
  type QuotaHttp,
  QuotaTransportError,
  readBoundedBody,
} from "../quota/http";
import type { ModelRuntime } from "./types";

/**
 * The providers whose Pi catalog may list decision models the app can ask:
 * each has a System One address Pi calls for it, and a dev/e2e stand-in.
 */
export const DECISION_PROVIDERS: readonly string[] = ["openrouter", OPENCODE_GO_PROVIDER_ID];

/** Go's decision models, which Pi 1.10.0 names without a maker, by id. */
// i18n-exempt: model makers
const OPENCODE_GO_MAKERS: Readonly<Record<string, string>> = {
  "jev-1.14": "TypeSafe",
  "gpt-6-luna-decision": "OpenAI",
  "gemini-decision-1": "Google",
};

/**
 * The maker a catalog row names. Pi's provider catalogs write it as the
 * name's `Maker: ` prefix ("LiquidAI: d1"). Pi 1.10.0's opencode-go catalog
 * names its decision models with no prefix and ids with no owner, so a Go row
 * takes its maker from `OPENCODE_GO_MAKERS`. Any other row without
 * one falls back to the id's owner segment ("liquid" of `~liquid/d1-latest`),
 * else the provider.
 */
function makerOf(provider: string, model: { id: string; name: string }): string {
  const prefixOf = (name: string) => /^([^:]+):\s+\S/u.exec(name)?.[1]?.trim();
  const prefix =
    prefixOf(model.name) ??
    (provider === OPENCODE_GO_PROVIDER_ID ? OPENCODE_GO_MAKERS[model.id] : undefined);
  if (prefix) return prefix;
  const slash = model.id.indexOf("/");
  const owner = slash > 0 ? model.id.slice(0, slash).replace(/^~/u, "") : "";
  return owner || decisionProviderName(provider);
}

/**
 * Every System One decision model `provider` lists in this runtime's Pi
 * catalog. Pi's catalog does not say which question types a model accepts,
 * so a model is offered as listed and asked one test question before it
 * answers (`decisionCheck.ts`).
 */
export function decisionModelsOf(runtime: ModelRuntime, provider: string): DecisionOffering[] {
  return runtime.getModelsOfType("classifier", provider).flatMap((model) =>
    model.api === "typesafe-system-one"
      ? [
          {
            id: model.id,
            name: model.name.replace(/^[^:]+:\s*/u, ""),
            vendor: makerOf(provider, model),
            inputPrice: model.cost.input,
          },
        ]
      : [],
  );
}

type ClassifierResult = Awaited<ReturnType<ModelRuntime["classify"]>>;

/** What the reply says about itself: the model that answered and what the call cost. */
function reportedBy(bytes: Uint8Array): {
  model?: string;
  cost?: number;
  input?: boolean;
  output?: boolean;
} {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return {};
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const { model, usage } = body as { model?: unknown; usage?: unknown };
  const cost = usage && typeof usage === "object" ? (usage as { cost?: unknown }).cost : undefined;
  const counts = usage && typeof usage === "object" ? (usage as Record<string, unknown>) : {};
  const present = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return {
    input: present(counts.input_tokens),
    output: present(counts.output_tokens),
    ...(typeof model === "string" && model.trim() ? { model: model.trim() } : {}),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { cost } : {}),
  };
}

/**
 * The call's burn for the ledger: Pi's token counts (System One reports no
 * cache categories, so they stay unknown), priced by the cost the reply
 * reported, else by Pi's catalog estimate. A zero estimate proves nothing
 * and is left out, as for any Pi message (`usageFromMessage`).
 */
function usageOf(
  result: ClassifierResult,
  reported: ReturnType<typeof reportedBy>,
): FmUsage | undefined {
  const reportedCost = reported.cost;
  const counts: FmUsage = result.usage
    ? {
        ...(reported.input ? { input: result.usage.input } : {}),
        ...(reported.output ? { output: result.usage.output } : {}),
      }
    : {};
  if (reportedCost !== undefined) return { ...counts, cost: reportedCost, costSource: "reported" };
  if (!result.usage) return undefined;
  if (!reported.input || !reported.output) return Object.keys(counts).length ? counts : undefined;
  const { cost } = result.usage;
  return cost.total > 0
    ? {
        ...counts,
        cost: cost.total,
        costParts: { input: cost.input, output: cost.output },
        costSource: "listed-prices",
      }
    : counts;
}

/**
 * One System One call on `provider`'s decision model `id` through this
 * account's runtime, which owns the credential. `baseUrl` is a dev/e2e
 * stand-in for the provider's decision address.
 */
export async function classifyWithProvider(
  runtime: ModelRuntime,
  provider: string,
  id: string,
  context: Parameters<ModelRuntime["classify"]>[1],
  signal: AbortSignal,
  timeoutMs: number,
  baseUrl?: string,
) {
  const model = runtime.getModelsOfType("classifier", provider).find((entry) => entry.id === id);
  if (!model || !decisionModelsOf(runtime, provider).some((entry) => entry.id === id))
    return undefined;
  const observer = classifierObserver(
    fetch,
    baseUrl ? new URL("systemone", `${baseUrl.replace(/\/+$/u, "")}/`).href : undefined,
  );
  const result = await runtime.classify(model, context, {
    signal,
    timeoutMs,
    maxRetries: 0,
    fetch: observer.fetch,
  });
  return observer.result(result);
}

/** One bounded metadata observer for both native System One paths, never an answer parser. */
function classifierObserver(fetcher: typeof fetch, target?: string) {
  let status: number | undefined;
  let failure: string | undefined;
  let reported: ReturnType<typeof reportedBy> = {};
  return {
    fetch: (async (input, init) => {
      try {
        const response = await fetcher(target ?? input, init);
        status = response.status;
        const body = await readBoundedBody(response, BODY_LIMIT_BYTES, init?.signal ?? undefined);
        if (response.ok) reported = reportedBy(body);
        return new Response(response.body ? body : null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (error) {
        failure = error instanceof QuotaTransportError ? error.failure : "network";
        throw error;
      }
    }) as typeof fetch,
    result(result: ClassifierResult) {
      const usage = usageOf(result, reported);
      return {
        result,
        status,
        oversized: failure === "oversized",
        failure,
        ...(reported.model ? { served: reported.model } : {}),
        ...(usage ? { usage } : {}),
      };
    },
  };
}

/** Retain the approved native rate as configuration; Pi owns multiplication. */
export const TYPESAFE_INPUT_PRICE_PER_MTOK = 0.042;
export async function classifyTypeSafe(input: {
  model: string;
  endpoint: string;
  key: string;
  context: ClassifierContext;
  signal: AbortSignal;
  timeoutMs: number;
  http: QuotaHttp;
}) {
  const observer = classifierObserver(
    (async (url, init) => {
      // The app-owned private key enters only this bounded request. Pi receives
      // no ambient credential or configuration source.
      const response = await input.http(String(url), {
        method: init?.method,
        headers: { Authorization: `Bearer ${input.key}`, "Content-Type": "application/json" },
        body: new TextEncoder().encode(String(init?.body ?? "")),
        signal: init?.signal ?? input.signal,
        responseType: "bytes",
      });
      return new Response(
        (response.bytes ? new Uint8Array(response.bytes) : undefined) ??
          JSON.stringify(response.json) ??
          "",
        { status: response.status, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch,
    input.endpoint,
  );
  const known = getBuiltinClassifierModel("typesafe", "jev-latest");
  const result = await classify(
    { ...known, id: input.model, cost: { ...known.cost, input: TYPESAFE_INPUT_PRICE_PER_MTOK } },
    input.context,
    {
      apiKey: "firstmate-decision-availability-only",
      env: {},
      maxRetries: 0,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
      fetch: observer.fetch,
    },
  );
  return observer.result(result);
}
