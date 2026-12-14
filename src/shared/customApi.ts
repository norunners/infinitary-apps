import { z } from "zod";
import { allowanceReaderCommandSchema } from "./allowanceReader";
import { HERE } from "./deviceNames";
import { formatNumber } from "./i18n/format.ts";

export const CUSTOM_TOKEN_FAILURE = {
  message:
    "The token command failed. Renew your organization’s sign-in, or edit the command and save again.",
  row: "The token command failed. Renew your organization’s sign-in, or press Edit and save the command again.",
  status: "Token command failed",
} as const;

export const customNetworkModeSchema = z.enum(["public", "private", "local"]);
export type CustomNetworkMode = z.infer<typeof customNetworkModeSchema>;
/**
 * The words for the network an address points to, as the form shows them under it.
 * `who` names the computer that reads the address: this Mac, or that computer.
 */
export function customNetworkLabel(network: CustomNetworkMode, who: string = HERE.this): string {
  if (network === "local") return `On ${who}`;
  if (network === "private") return "Your organization's network";
  return "Public internet";
}
/**
 * One DNS answer for an address's name, and the kind of network it points to:
 * `reserved` is a range Infinitary never sends to without an exception.
 */
export const customApiAnswerSchema = z.object({
  address: z.string().max(64),
  kind: z.enum(["local", "private", "public", "reserved"]),
});
export type CustomApiAnswer = z.infer<typeof customApiAnswerSchema>;
/** Characters of a server's refusal reason the form may show, before the cut is marked. */
export const CUSTOM_API_REASON_MAX = 240;
/** Why a custom connection's step failed, as a closed category the form places at its field. */
export const customApiFailureCategorySchema = z.enum([
  "address",
  "destination",
  "credential",
  "header",
  "redirect",
  "key-rejected",
  "access-refused",
  "not-found",
  "rate-limit",
  "server",
  "certificate",
  "network",
  "timeout",
  "stalled",
  "cancelled",
  "closed",
  "oversized",
  "malformed",
  "certificate-policy",
  "incompatible",
  "limits",
  "context-limit",
]);
export type CustomApiFailureCategory = z.infer<typeof customApiFailureCategorySchema>;
export const customProtocolSchema = z.enum([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
]);
export const customCacheRetentionSchema = z.enum(["none", "short", "long"]);
/** What a model with no capability profile may ask for: Messages may cache short, the rest not at all. */
export function customUnprofiledRetentions(
  protocol: z.infer<typeof customProtocolSchema>,
): z.infer<typeof customCacheRetentionSchema>[] {
  return protocol === "anthropic-messages" ? ["none", "short"] : ["none"];
}
/**
 * Why a model line's Cache retention field turns options off, from the line's
 * protocol and its picked profile's retentions (absent with no profile).
 * Absent when every option is offered.
 */
export type CustomCacheReason =
  | { kind: "needs-caching-profile" }
  | { kind: "needs-long-profile" }
  | { kind: "profile-lacks"; off: ("short" | "long")[] };
export function customCacheReason(
  protocol: z.infer<typeof customProtocolSchema>,
  profileRetentions: readonly z.infer<typeof customCacheRetentionSchema>[] | undefined,
): CustomCacheReason | undefined {
  const offered = profileRetentions ?? customUnprofiledRetentions(protocol);
  const off = (["short", "long"] as const).filter((retention) => !offered.includes(retention));
  if (off.length === 0) return undefined;
  if (profileRetentions) return { kind: "profile-lacks", off };
  return off.includes("short") ? { kind: "needs-caching-profile" } : { kind: "needs-long-profile" };
}
/**
 * A model saved without a cache setting: Claude's Messages format caches by
 * Pi's own default (short); the OpenAI formats stay off until a profile unlocks it.
 */
export function customDefaultCacheRetention(
  protocol: z.infer<typeof customProtocolSchema>,
): z.infer<typeof customCacheRetentionSchema> {
  return protocol === "anthropic-messages" ? "short" : "none";
}
export const customCapabilityProfileSchema = z.object({
  id: z.string(),
  label: z.string(),
  protocol: customProtocolSchema,
  cacheRetentions: z.array(customCacheRetentionSchema),
  /**
   * The catalog entry's context window and output limit, only when it states
   * both and the output leaves room for input. An offer the person may take for
   * a line no server sized, never a size applied on its own.
   */
  sizes: z
    .object({ context: z.number().int().positive(), output: z.number().int().positive() })
    .optional(),
});
export type CustomCapabilityProfile = z.infer<typeof customCapabilityProfileSchema>;
/**
 * The profile a model line takes before anyone chooses one: the first on its
 * protocol, in catalog order, listing exactly the line's model ID - the rule
 * the name and price lookup follows. A profile's ID is `provider/model`, and
 * a provider's ID holds no slash.
 */
export function customExactProfile(
  profiles: readonly CustomCapabilityProfile[],
  protocol: z.infer<typeof customProtocolSchema>,
  modelId: string,
): string | undefined {
  const id = modelId.trim();
  if (!id) return undefined;
  return profiles.find(
    (profile) =>
      profile.protocol === protocol && profile.id.slice(profile.id.indexOf("/") + 1) === id,
  )?.id;
}
/** US dollars per million tokens, the catalog's unit; zero is a real price, never unknown. */
const customPriceSchema = z.number().finite().nonnegative().max(1_000_000);
/** A price left out takes the catalog match's, else stays unknown. */
export const customModelCostSchema = z.object({
  input: customPriceSchema.optional(),
  output: customPriceSchema.optional(),
  cacheRead: customPriceSchema.optional(),
  cacheWrite: customPriceSchema.optional(),
});
export type CustomModelCost = z.infer<typeof customModelCostSchema>;
/**
 * How much recent history a rolling session keeps and how much room its
 * summary reserves, in tokens. Either replaces Pi's own cap, and both stay
 * within the room the model's window leaves.
 */
export const customCompactionSchema = z.object({
  keepRecentTokens: z.number().int().positive().max(100_000_000).optional(),
  reserveTokens: z.number().int().positive().max(100_000_000).optional(),
});
export type CustomCompaction = z.infer<typeof customCompactionSchema>;
export const CUSTOM_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export const customReasoningWaySchema = z.enum([
  "effort",
  "chat-template",
  "top-level",
  "deepseek",
  "responses",
  "messages",
]);
export type CustomReasoningWay = z.infer<typeof customReasoningWaySchema>;

export function customReasoningSwitch(way: CustomReasoningWay): boolean {
  return way === "chat-template" || way === "top-level" || way === "deepseek";
}

/**
 * The reasoning levels a server's model list may name, in Pi's order. Off and
 * none are not levels a list offers: a list naming only them names none.
 */
export const CUSTOM_LISTED_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const customListedLevelSchema = z.enum(CUSTOM_LISTED_LEVELS);
export type CustomListedLevel = z.infer<typeof customListedLevelSchema>;
/**
 * Where a model's check ran out of time: the reasoning level whose own time
 * ran out, and which of the levels it checks that one was, counting from one.
 */
export const customCheckTimeoutSchema = z.object({
  level: customListedLevelSchema,
  reached: z.number().int().min(1).max(CUSTOM_LISTED_LEVELS.length),
  levels: z.number().int().min(1).max(CUSTOM_LISTED_LEVELS.length),
});
export type CustomCheckTimeout = z.infer<typeof customCheckTimeoutSchema>;
/**
 * Reasoning a connection file states for a model with no catalog profile:
 * the provider's own value for each level (null where it refuses one) and
 * the few compatibility settings that say how the server reads reasoning
 * and history. Checked like a profile's, at every level it offers.
 */
export const customStatedReasoningSchema = z.object({
  discovered: customReasoningWaySchema.optional(),
  thinkingLevelMap: z
    .partialRecord(z.enum(CUSTOM_THINKING_LEVELS), z.string().max(64).nullable())
    .optional(),
  compat: z.record(z.string().max(64), z.union([z.boolean(), z.string().max(64)])).optional(),
  /**
   * Levels the server's list named that its check refused, on a way Find
   * found from that list: each maps to null, and the line names them.
   */
  refused: z.array(customListedLevelSchema).max(CUSTOM_LISTED_LEVELS.length).optional(),
  /**
   * Find saw no way change the reply, so the listed levels were kept because
   * the server accepted each one on the protocol's level field, not because a
   * reply showed it reason more or less. The line says so.
   */
  unseen: z.literal(true).optional(),
});
export type CustomStatedReasoning = z.infer<typeof customStatedReasoningSchema>;
/**
 * The request keys the app's own request policy owns: a connection file may
 * not set them through `samplingParams`, since Pi merges those over the body
 * last and they would replace the conversation, the tools or the output limit.
 */
export const CUSTOM_RESERVED_REQUEST_KEYS = [
  "model",
  "stream",
  "stream_options",
  "messages",
  "input",
  "instructions",
  "prompt",
  "tools",
  "tool_choice",
  "max_tokens",
  "max_completion_tokens",
  "max_output_tokens",
  "store",
  "previous_response_id",
  "conversation",
  "background",
  "service_tier",
  "metadata",
  "prompt_cache_key",
  "prompt_cache_retention",
] as const;
/**
 * Request keys the request policy removes from every request but a saved
 * connection may still hold: a connection file's sampling fields could set
 * them before they were reserved, and refusing them here would stop that saved
 * connection from loading. A connection file's reader drops them as it drops
 * the reserved keys.
 */
export const CUSTOM_REMOVED_REQUEST_KEYS = ["prompt_cache_options"] as const;
const customRequestParamsSchema = z
  .record(z.string().min(1).max(64), z.json())
  .refine(
    (params) =>
      !Object.keys(params).some((key) =>
        (CUSTOM_RESERVED_REQUEST_KEYS as readonly string[]).includes(key),
      ),
  );
/**
 * Pi's own per-model request settings a connection file may keep: the output
 * limit's field name (`compat.maxTokensField`, Chat only) and the fields
 * merged into the request body (`samplingParams`, and
 * `samplingParamsByThinkingLevel` for the level the request sends), Chat and
 * Responses. The check and every real request send the same ones.
 */
export const customRequestFieldsSchema = z.object({
  maxTokensField: z.enum(["max_tokens", "max_completion_tokens"]).optional(),
  samplingParams: customRequestParamsSchema.optional(),
  samplingParamsByThinkingLevel: z
    .partialRecord(z.enum(CUSTOM_THINKING_LEVELS), customRequestParamsSchema)
    .optional(),
});
export type CustomRequestFields = z.infer<typeof customRequestFieldsSchema>;
export const customModelInputSchema = z.object({
  id: z.string().min(1).max(256),
  context: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  /** Absent on older connections and for Model's own: no reasoning setting is sent. */
  reasoningProfile: z.string().max(512).optional(),
  reasoningChoice: z.enum(["find", "own"]).optional(),
  cacheRetention: customCacheRetentionSchema.optional(),
  /**
   * What the person calls the model and what it costs, both winning over the
   * catalog match. Neither is part of a model's check, so editing them never
   * checks it again.
   */
  name: z.string().trim().min(1).max(128).optional(),
  cost: customModelCostSchema.optional(),
  /**
   * What a connection file says the model reads. Absent (a typed line), the
   * check tries a picture; without `image`, it sends none and the model stays text-only.
   */
  input: z
    .array(z.enum(["text", "image"]))
    .max(2)
    .optional(),
  /** A connection file's own reasoning for a model with no profile. */
  statedReasoning: customStatedReasoningSchema.optional(),
  /** A connection file's `compat.maxTokensField` and sampling parameters, as Pi sends them. */
  requestFields: customRequestFieldsSchema.optional(),
  /** Wins over the connection's, one value at a time. */
  compaction: customCompactionSchema.optional(),
});
/**
 * An extra header the organisation's server needs on every request. A secret
 * value is never returned by any view; an empty secret value on a draft of the
 * same address keeps the value already saved under that name.
 */
export const customHeaderInputSchema = z.object({
  name: z.string().max(128),
  value: z.string().max(8192),
  secret: z.boolean(),
});
export type CustomHeaderInput = z.infer<typeof customHeaderInputSchema>;
/** The most CA certificates one private connection trusts. */
export const CUSTOM_API_MAX_CERTIFICATES = 8;
export const CUSTOM_API_MAX_HEADERS = 20;
export const customApiInputSchema = z.object({
  label: z.string().trim().min(1).max(64),
  baseUrl: z.string().max(4096),
  mode: customNetworkModeSchema,
  protocol: customProtocolSchema,
  /** The only secret-bearing request; never returned by any view. */
  key: z.string().max(8192),
  noKey: z.boolean(),
  /** Settings-approved shell command; only its stdout token stays in memory. */
  tokenCommand: z
    .object({ command: z.string().min(1), refreshSeconds: z.number().int().positive() })
    .optional(),
  /**
   * An allowance reader (docs/custom-api.md, "An allowance reader"): a command
   * that asks the hub how much allowance is left, approved by the same Save
   * as the token command it needs. Changing it checks no model.
   */
  allowanceReader: allowanceReaderCommandSchema.optional(),
  /** Absent in connections saved before FI3-974. */
  headers: z.array(customHeaderInputSchema).max(CUSTOM_API_MAX_HEADERS).default([]),
  approvedDestination: z.string().max(4096),
  // Legacy field name retained for saved-data compatibility; approves HTTP in any mode.
  unencryptedLocalApproved: z.boolean(),
  certificates: z
    .object({ pem: z.string().max(65536), fingerprints: z.array(z.string()).max(8) })
    .optional(),
  allowStorageDefault: z.boolean(),
  storageApproved: z.boolean(),
  /** May be empty while a draft reads the server's model list; saving needs one. */
  models: z.array(customModelInputSchema).max(100),
  /** Same-address candidate only. A changed address creates a new connection. */
  replaceAccountId: z.string().optional(),
  /** Re-edit a private draft without returning its literal key to the UI. */
  sourceDraftId: z.string().optional(),
  /** Reuse the same connection's public CAs after fingerprint approval. */
  useExistingCertificates: z.boolean().optional(),
  /**
   * The canonical address the person made an exception for, after the form
   * told them what DNS answered: its name may then point to reserved or mixed
   * networks. Absent, the network check refuses those answers, as always.
   */
  addressException: z.string().max(4096).optional(),
  compaction: customCompactionSchema.optional(),
  /**
   * The provider's key in the connection file this connection was approved
   * from: its identity there, so the file's later edits reach it.
   */
  file: z.string().min(1).max(256).optional(),
  /**
   * The first mate's computer's connection this one was approved from on a
   * computer that runs work (its account id there), so that connection's
   * later edits reach it. A connection follows the file or the home, never both.
   */
  home: z.string().min(1).max(256).optional(),
});
export type CustomApiInput = z.infer<typeof customApiInputSchema>;
/**
 * What Save and Fetch from server send. There is no network choice: the core
 * reads it from the address's DNS answers, and a same-address edit keeps the
 * class the connection was saved with.
 */
export const customApiConnectInputSchema = customApiInputSchema.omit({ mode: true }).extend({
  /**
   * On a computer that runs work, Use or Approve again from one of the first
   * mate's computer's connections: each model line whose check counts there,
   * as that computer holds it, with what its check found. Never a key, a
   * secret or a fingerprint. Once the first of them passes its own check
   * here, each other one that this computer's model list names and whose
   * line here is the same counts as checked on the home (docs/custom-api.md,
   * "On other computers"). An older computer drops it and checks each model.
   */
  homeChecks: z
    .array(
      customModelInputSchema.extend({ readsPictures: z.boolean(), reasonsOnItsOwn: z.boolean() }),
    )
    .max(100)
    .optional(),
});
export type CustomApiConnectInput = z.infer<typeof customApiConnectInputSchema>;
/** One model from the server's own list; a limit it does not state stays absent. */
export const customListedModelSchema = z.object({
  id: z.string().min(1).max(256),
  context: z.number().int().positive().optional(),
  output: z.number().int().positive().optional(),
  /** The server says this model takes no chat turn; the form shows it unpickable. */
  notChat: z.literal(true).optional(),
  /**
   * The reasoning levels the server's list names for it, in Pi's order: a
   * suggestion Find tries and Save's check proves, never an offered level.
   */
  reasoningLevels: z
    .array(customListedLevelSchema)
    .min(1)
    .max(CUSTOM_LISTED_LEVELS.length)
    .optional(),
});
export type CustomListedModel = z.infer<typeof customListedModelSchema>;
type CustomModelLimits = Pick<z.infer<typeof customModelInputSchema>, "id" | "context" | "output">;

const tokens = (count: number) => formatNumber(count);
/** A model's limits in words. Zero or absent is unknown, never a measured limit. */
export function customLimitsText(context?: number, output?: number): string {
  if (context && output) return `${tokens(context)} context · ${tokens(output)} output tokens`;
  if (context) return `${tokens(context)} context tokens · output limit unknown`;
  if (output) return `${tokens(output)} output tokens · context limit unknown`;
  return "Limits unknown";
}

/** Fill only the limits a person left blank from the server's list; a typed number stands. */
export function withListedLimits<T extends CustomModelLimits>(
  models: readonly T[],
  listed: readonly CustomListedModel[],
): T[] {
  return models.map((model) => {
    const found = listed.find((entry) => entry.id === model.id);
    if (!found || (model.context && model.output)) return model;
    return {
      ...model,
      context: model.context || found.context || 0,
      output: model.output || found.output || 0,
    };
  });
}
export const customCertificateViewSchema = z.object({
  subject: z.string(),
  issuer: z.string(),
  fingerprint: z.string(),
  validFrom: z.string(),
  validTo: z.string(),
});
export type CustomCertificateView = z.infer<typeof customCertificateViewSchema>;
/** Why a chosen certificate file is refused whole; the form words each one. */
export const customCertificateRefusalSchema = z.enum([
  "unreadable",
  "private-key",
  "pkcs7",
  "server-only",
  "expired",
  "too-many",
  "duplicate",
  "too-large",
]);
export type CustomCertificateRefusal = z.infer<typeof customCertificateRefusalSchema>;
/** A certificate in a chosen file that is left out: never shown for approval, saved or trusted. */
export const customCertificateSkipSchema = z.object({
  subject: z.string(),
  reason: z.enum(["server", "expired", "duplicate"]),
});
export type CustomCertificateSkip = z.infer<typeof customCertificateSkipSchema>;
export const customApiReviewSchema = z.object({
  destination: z.string(),
  certificates: z.array(customCertificateViewSchema),
  suggestion: z.string().optional(),
  skipped: z.array(customCertificateSkipSchema).optional(),
  /** The reviewed CA certificates alone, as PEM: what Save sends in place of the file. */
  pem: z.string().optional(),
  /** The file was refused whole (category `certificate-policy`), for this reason. */
  certificateRefusal: customCertificateRefusalSchema.optional(),
});
export type CustomApiReview = z.infer<typeof customApiReviewSchema>;
export const customApiViewSchema = z.object({
  draftId: z.string().optional(),
  accountId: z.string().optional(),
  label: z.string(),
  baseUrl: z.string(),
  mode: customNetworkModeSchema,
  protocol: customProtocolSchema,
  keyPresent: z.boolean(),
  tokenCommand: z
    .object({ command: z.string(), refreshSeconds: z.number().int().positive() })
    .optional(),
  tokenCommandFailed: z.boolean().optional(),
  allowanceReader: z.string().optional(),
  noKey: z.boolean(),
  /** A secret header's value is never returned. */
  headers: z
    .array(z.object({ name: z.string(), secret: z.boolean(), value: z.string().optional() }))
    .default([]),
  enabled: z.boolean(),
  allowStorageDefault: z.boolean(),
  /** The person made an exception for this address's DNS answers. */
  addressException: z.boolean().optional(),
  compaction: customCompactionSchema.optional(),
  /**
   * A connection approved from the connection file: its key there, and
   * whether the file still says what was approved here. `changed` (its
   * address, protocol or headers) and `missing` hold it until approved again.
   */
  file: z.object({ name: z.string(), state: z.enum(["current", "changed", "missing"]) }).optional(),
  /**
   * A connection approved from the first mate's computer's own, on a computer
   * that runs work: its account id there, and whether what that computer
   * last sent still says what was approved here, as `file` says.
   */
  home: z.object({ name: z.string(), state: z.enum(["current", "changed", "missing"]) }).optional(),
  certificates: z.array(customCertificateViewSchema),
  models: z.array(
    customModelInputSchema.extend({
      checked: z.boolean(),
      readsPictures: z.boolean().optional(),
      /** Its check saw it reason with no reasoning level sent. */
      reasonsOnItsOwn: z.boolean().optional(),
      /** Its check that counts here is the first mate's computer's, taken on Use or Approve again. */
      checkedOnHome: z.boolean().optional(),
      /**
       * Neither the person nor the catalog prices its input or output, so its
       * turns go unpriced (docs/usage.md, "A pay-per-use account's month").
       */
      unpriced: z.boolean().optional(),
      state: z.enum([
        "untested",
        "checking",
        "checked",
        "unreachable",
        "key-rejected",
        "incompatible",
      ]),
      failure: z.string().optional(),
      /** Why the last check failed, for the form to place at the row or field at fault. */
      category: customApiFailureCategorySchema.optional(),
      /** The HTTP status the server answered the check with, when it answered with one. */
      status: z.number().int().optional(),
      /** A refusal's own reason: a short excerpt the transport cut and checked for echoed secrets. */
      reason: z
        .string()
        .max(CUSTOM_API_REASON_MAX + 1)
        .optional(),
      /** How long the server's Retry-After asked to wait after a rate-limit refusal. */
      retryAfterMs: z.number().int().nonnegative().optional(),
      /**
       * The server refused the settings the line's profile sends: its first
       * request was refused with a 4xx, and answered without reasoning or cache.
       */
      settingsRefused: z.literal(true).optional(),
      /** The check ran out of time at this reasoning level, after the ones before it passed. */
      timedOutAt: customCheckTimeoutSchema.optional(),
    }),
  ),
});
export type CustomApiView = z.infer<typeof customApiViewSchema>;
/**
 * What the first mate's computer's own check of a model line says, beside
 * that line in each definition it sends: whether it counts for the line as
 * it stands, and what it found.
 */
export const customHomeCheckSchema = z.object({
  counts: z.boolean(),
  readsPictures: z.boolean(),
  reasonsOnItsOwn: z.boolean(),
});
export type CustomHomeCheck = z.infer<typeof customHomeCheckSchema>;
export const customApiFailureSchema = z.object({
  category: customApiFailureCategorySchema,
  /** A base address to offer instead, when the one entered ends in an operation. */
  suggestion: z.string().optional(),
  /** `address`: the address, key or form was refused; `list`: the server's model list failed. */
  stage: z.enum(["address", "list"]),
});
export type CustomApiFailure = z.infer<typeof customApiFailureSchema>;
/**
 * A prepared draft, the server's own model list with its limits filled into
 * blank rows, or why the address or the list failed. A draft survives a list
 * failure, so it can still be saved paused.
 */
export const customApiConnectResultSchema = z.object({
  view: customApiViewSchema.optional(),
  listed: z.array(customListedModelSchema).optional(),
  failure: customApiFailureSchema.optional(),
});
export type CustomApiConnectResult = z.infer<typeof customApiConnectResultSchema>;
/** The live line under the address: where it sends, and the network its name points to now. */
export const customApiAddressSchema = z.object({
  destination: z.string().optional(),
  network: customNetworkModeSchema.optional(),
  suggestion: z.string().optional(),
  failure: customApiFailureCategorySchema.optional(),
  /** `destination`: what DNS answered for the name, each with the network it points to. */
  answers: z.array(customApiAnswerSchema).optional(),
  /** `destination`: the person may make an exception for this address. */
  exceptionOffered: z.boolean().optional(),
});
export type CustomApiAddress = z.infer<typeof customApiAddressSchema>;
export const CUSTOM_API_PROVIDER_PREFIX = "fm-custom-";
export function isCustomApiProvider(provider: string): boolean {
  return /^fm-custom-[a-f0-9]{16}$/.test(provider);
}

export const CUSTOM_READS_PICTURES = "Reads pictures";
