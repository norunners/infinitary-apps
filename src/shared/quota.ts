import { z } from "zod";
import { quotaBudgetSchema } from "./budget";
import { panelSignInNameSchema } from "./panelSignIns";
import type {
  PanelQuotaProvider,
  PanelQuotaSnapshot,
  PanelQuotaWindow,
} from "./personal/contracts";

export {
  AUTO_ROUTABLE_BUCKETS,
  AUTO_ROUTABLE_SLOTS,
  type IntelligenceBucket,
  intelligenceBucketSchema,
  isAutoRoutableBucket,
  isAutoRoutableSlot,
  PREMIUM_BUCKET,
  PREMIUM_SLOT,
  SLOTS,
  type Slot,
  slotSchema,
} from "./modelSlots";

/**
 * When an allowance comes back, in the words every reader shows it: the
 * time on the same day ("resets 1:10pm"), else the day ("resets Fri"). The
 * one formatter, shared by the usage readings the core builds and the
 * waiting line a card thread derives (docs/card-threads.md).
 */
/** A moment's local time of day the way the allowance words write it: "6pm", "2:30pm". */
export function clockTime(at: number): string {
  const date = new Date(at);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const hour12 = hours % 12 || 12;
  const suffix = hours < 12 ? "am" : "pm";
  return minutes === 0
    ? `${hour12}${suffix}`
    : `${hour12}:${String(minutes).padStart(2, "0")}${suffix}`;
}

export function formatResetText(resetsAtMs: number, now: number): string | undefined {
  if (!Number.isFinite(resetsAtMs)) return undefined;
  const reset = new Date(resetsAtMs);
  const nowDate = new Date(now);
  if (reset.toDateString() === nowDate.toDateString()) return `resets ${clockTime(resetsAtMs)}`;
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
  return `resets ${days[reset.getDay()]}`;
}

/** A reading older than this is last-known rather than current, on every computer. */
export const READING_STALE_AFTER_MS = 30 * 60 * 1000;

/** What an Amazon Bedrock row says about its bill; the month's spend follows as every pay-per-use row's (`accountSpendSchema`). */
export const BEDROCK_BILLED = "Billed by use on your AWS account.";

/**
 * Quota views (decision D-7): percent remaining, pace, and resets with
 * visible staleness and no live-accuracy guarantee. Filled from Infinitary's
 * own provider fetches using managed keys.
 */

export const quotaWindowViewSchema = z.object({
  id: z.string(),
  label: z.string(),
  percentRemaining: z.number().optional(),
  /**
   * Pace vocabulary: "ahead" is usage ahead of the reset
   * clock (burning faster than linear - conserve), "behind" is usage behind
   * the clock (allowance on track to go unused).
   */
  pace: z.enum(["ahead", "on_pace", "behind", "unknown"]).optional(),
  resetText: z.string().optional(),
  /**
   * The trusted cycle evidence: the window's own reset
   * instant and cycle length, when the vendor supplied them. Everything
   * derived - pace, runway, spend priority - is recomputed from these at
   * read time rather than persisted, so a stored snapshot never carries a
   * stale projection.
   */
  resetsAtMs: z.number().optional(),
  startsAtMs: z.number().optional(),
  windowSeconds: z.number().optional(),
});
export type QuotaWindowView = z.infer<typeof quotaWindowViewSchema>;

/**
 * What the provider says about paying past the plan allowance (INF-4104
 * piece 1, docs/quota.md "Credits past the allowance"): Claude's extra
 * usage, ChatGPT's Codex credits, Copilot's paid premium requests. A fact
 * beside the windows, never a window: it never bounds or raises a plan
 * window, and Infinitary neither buys credits nor sets their limit.
 * - `available` the provider will answer past the allowance on credits,
 * - `spent` the credits ran out, or their spend limit was reached,
 * - `off` the account has credits switched off or has none,
 * - `unknown` the provider said something this build cannot place.
 * No `credits` at all is also unknown, never `off`.
 */
export const QUOTA_CREDIT_STATES = ["available", "spent", "off", "unknown"] as const;
export type QuotaCreditState = (typeof QUOTA_CREDIT_STATES)[number];

export const quotaCreditsViewSchema = z.object({
  state: z.enum(QUOTA_CREDIT_STATES),
  /** The share of a monthly spend limit used, 0–100, where the provider gives one (Claude). */
  usedPercent: z.number().optional(),
  /** The balance left, in the provider's own words (ChatGPT's "15.00"). */
  balance: z.string().optional(),
  /** The provider says the credits have no limit. */
  unlimited: z.boolean().optional(),
  /** The provider says this account is answering on credits right now. */
  inUse: z.boolean().optional(),
});
export type QuotaCreditsView = z.infer<typeof quotaCreditsViewSchema>;

/**
 * Saved resets (docs/quota.md "Saved resets"): one-time resets of a plan's
 * allowance the provider keeps on the account until they are used or
 * expire, read from ChatGPT's Codex usage reading
 * (`rate_limit_reset_credits`). A fact beside the windows, never a window:
 * Infinitary uses one only on the captain's Use a saved reset, through Codex
 * (docs/codex-client.md), and routing reads nothing from it.
 * - `available` how many the account holds,
 * - `applicable` how many would take effect right now; absent is unknown.
 * No `savedResets` at all is unknown too, never zero.
 */
export const quotaSavedResetsViewSchema = z.object({
  available: z.number().int().nonnegative(),
  applicable: z.number().int().nonnegative().optional(),
});
export type QuotaSavedResetsView = z.infer<typeof quotaSavedResetsViewSchema>;

/**
 * Where a person uses a saved reset, for each provider whose reading says
 * them: the provider's own usage page, the address its own client points to.
 */
export const SAVED_RESETS_PAGE: Readonly<Record<string, string>> = {
  codex: "https://chatgpt.com/settings/usage",
};

export function savedResetsNow(
  row: Pick<QuotaProviderView, "provider" | "savedResets"> | undefined,
): number | undefined {
  if (!row || !SAVED_RESETS_PAGE[row.provider]) return undefined;
  const applicable = row.savedResets?.applicable;
  return applicable !== undefined && applicable > 0 ? applicable : undefined;
}

/**
 * The quota providers whose accounts offer the Keep going on credits switch
 * (INF-4104 piece 2, docs/quota.md "Keep going on credits"): Claude's extra
 * usage and ChatGPT's Codex credits. Copilot waits until its refusal can be
 * read.
 */
export const CREDITS_SWITCH_PROVIDERS: readonly string[] = ["claude", "codex"];

/**
 * What a run-out card offers of an account's credits: the provider is one
 * with the switch and says its credits are available. Undefined offers none.
 */
export function creditsOfferOf(
  row: Pick<QuotaProviderView, "provider" | "credits"> | undefined,
): { usedPercent?: number; balance?: string } | undefined {
  if (!row || !CREDITS_SWITCH_PROVIDERS.includes(row.provider)) return undefined;
  if (row.credits?.state !== "available") return undefined;
  return {
    ...(row.credits.usedPercent !== undefined ? { usedPercent: row.credits.usedPercent } : {}),
    ...(row.credits.balance !== undefined ? { balance: row.credits.balance } : {}),
  };
}

/**
 * Whether an account answers on credits once its allowance is spent: its
 * Keep going on credits switch is on, and the provider has not said the
 * credits are off or spent. Unknown is never off. The one predicate routing,
 * the account pick, the first mate's pause and the quota gate read.
 */
export function answersOnCredits(
  row: Pick<QuotaProviderView, "provider" | "keepGoingOnCredits" | "credits"> | undefined,
): boolean {
  if (!row?.keepGoingOnCredits || !CREDITS_SWITCH_PROVIDERS.includes(row.provider)) return false;
  return row.credits?.state !== "off" && row.credits?.state !== "spent";
}

export const quotaProviderViewSchema = z.object({
  /** Quota provider id: codex, grok, claude, copilot. */
  provider: z.string(),
  label: z.string(),
  /**
   * The vault account these windows belong to (broker phase 2). Absent only
   * in legacy fixtures/snapshots, which render as a single unnamed account.
   */
  accountId: z.string().optional(),
  /**
   * The account's label as Settings shows it: the name the person gave it
   * ("Personal", "Work #2"), or for a Claude account the email its client
   * reports, which the vault renames it to on every read.
   */
  accountLabel: z.string().optional(),
  /**
   * What a panel, a card and the published views call the account, laid on
   * by the home (`stampPanelAccountLabels`): `accountLabel`, or for a Claude
   * account its place among the Claude accounts ("Account 2"), never its
   * sign-in email. Absent on a reading an older home took.
   */
  panelAccountLabel: z.string().optional(),
  plan: z.string().optional(),
  /** Provider-reported identity (an email or org), when the fetch knows it. */
  account: z.string().optional(),
  /**
   * What the sensor actually established, kept distinct so the surface can
   * say it (quota reliability, 2026-09-04):
   * - `ok` a real reading,
   * - `auth_required` the terminal re-auth state (CD-3): reached only from
   *   proof - a lapsed refresh token (`refresh_token_lapsed`) or a vendor
   *   rejection that SURVIVED a real renewal (`rejected_after_renewal`).
   *   The ONLY status that may say "sign in again", raise the re-auth card,
   *   or clear a recovered card. Transient failures never take this shape,
   * - `rate_limited` the vendor asked us to back off (`retryAfter` when given),
   * - `unavailable` we could not find out this time (network, timeout, a
   *   non-2xx, an unreadable store, a renewal that could not run). Transient
   *   by assumption; last-known-good survives it,
   * - `not_measured` Infinitary does not read a usage window for this sign-in.
   *   NOT a claim that the credential cannot expose one,
   * - `skipped` the account was not sensed on this pass.
   * `error` remains only so older persisted snapshots still parse.
   */
  status: z.enum([
    "ok",
    "auth_required",
    "rate_limited",
    "unavailable",
    "not_measured",
    "error",
    "skipped",
  ]),
  stale: z.boolean(),
  /**
   * When these windows were actually measured. Present whenever a row is
   * carried forward, so a stale card can state its age instead of borrowing
   * the new snapshot's fetch time.
   */
  measuredAt: z.number().optional(),
  /**
   * A sanitized machine reason for a non-ok status: a code from our own
   * vocabulary, never provider text, never a header, never a URL.
   */
  reason: z.string().optional(),
  /** RFC 9110 Retry-After, as the vendor sent it, when it sent one. */
  retryAfter: z.string().optional(),
  windows: z.array(quotaWindowViewSchema),
  /** Paying past the allowance, as the provider reports it (`quotaCreditsViewSchema`). */
  credits: quotaCreditsViewSchema.optional(),
  savedResets: quotaSavedResetsViewSchema.optional(),
  /**
   * The account's Keep going on credits switch is on, as the vault holds it
   * (`answersOnCredits`). Absent is off.
   */
  keepGoingOnCredits: z.boolean().optional(),
  /**
   * Disclosed uncertainty, in the user's words, for a row with no window.
   * The surface renders it instead of a silent blank, and it is never a
   * substitute for a real window. It says what Infinitary did or did not do -
   * never that a credential is incapable of exposing usage, which no test
   * here has established.
   */
  detail: z.string().optional(),
  /**
   * The row is a spending budget's reading, not a reader's or a vendor's
   * (docs/quota.md, "A spending budget"): the budget and what was counted
   * against it this period. Absent on every other row and from an older home.
   */
  budget: quotaBudgetSchema.optional(),
});
export type QuotaProviderView = z.infer<typeof quotaProviderViewSchema>;

/**
 * Why a Claude Keychain VALUE read failed. Machine vocabulary for `reason`;
 * the user-facing `detail` is KEYCHAIN_VALUE_FAILURE_DETAIL. Never rendered
 * as "Keychain" - that word is machinery; the person's word is "saved
 * passwords", and the credential inside is "your sign-in" (the vocabulary).
 *
 * Captain decision D-3 / Option B (2026-09-09): a declined or failed value
 * read is a visible, retryable meter failure, never a process-lifetime poison.
 */
export const KEYCHAIN_VALUE_FAILURES = [
  "keychain_locked",
  "keychain_access_denied",
  "keychain_prompt_timeout",
  "keychain_unavailable",
  "keychain_unreadable",
  "keychain_needs_grant",
  "keychain_no_interactive_session",
  "keychain_read_incomplete",
] as const;
/**
 * The status the host reports when a read through Apple's tool ran out of
 * time or failed: not an OSStatus, and not a refusal. The read is simply tried
 * again on the next refresh.
 */
export const KEYCHAIN_READ_INCOMPLETE_CODE = -1;
export type KeychainValueFailure = (typeof KEYCHAIN_VALUE_FAILURES)[number];

/**
 * "Always Allow" is the whole difference between asking once and asking every
 * time: it writes the app into the item's access list, and every later read is
 * silent. Say the words the macOS dialog uses, on every failure a grant fixes -
 * and only there: a locked store is not a missing grant, no "Always Allow"
 * appears for it, and Retry asks macOS to unlock it with the person's password.
 */
export const KEYCHAIN_VALUE_FAILURE_DETAIL: Record<KeychainValueFailure, string> = {
  keychain_locked:
    "macOS has locked your saved passwords. Retry, then enter your password to unlock them.",
  keychain_access_denied:
    "macOS didn't allow reading your sign-in. Retry, then choose Always Allow so it only asks once.",
  keychain_prompt_timeout:
    "The permission prompt timed out. Retry, then choose Always Allow so it only asks once.",
  keychain_unavailable: "This account's sign-in couldn't be read. Retry to try again.",
  keychain_unreadable: "This account's sign-in couldn't be read. Retry to try again.",
  keychain_needs_grant:
    "macOS needs your permission to read your sign-in. Retry, then choose Always Allow so it only asks once.",
  keychain_no_interactive_session:
    "Infinitary was started where macOS can't ask for your saved passwords. Relaunch it from the Dock, then Retry and allow the read.",
  keychain_read_incomplete:
    "Reading your sign-in didn't finish this time. Infinitary tries again on the next refresh.",
};

const ASKS_THERE =
  "Infinitary can't read this allowance there: macOS asks before it may read your sign-in, and nobody may be at that screen to answer.";
const UNREADABLE_THERE =
  "Your sign-in there couldn't be read. Infinitary tries again in a few minutes.";

/**
 * The same failures on a computer that runs work, drawn at the home in that
 * computer's group (docs/helper.md, "Its own sign-ins"). That computer never
 * lets macOS ask - nobody may be at its screen to answer - so there is no
 * Retry and no Always Allow to choose: each says why the allowance is not
 * read there, and the computer reads again on its own clock.
 */
export const KEYCHAIN_VALUE_FAILURE_THERE: Record<KeychainValueFailure, string> = {
  keychain_locked:
    "macOS has locked the saved passwords there. Infinitary reads this allowance again once they are unlocked.",
  keychain_access_denied:
    "macOS there didn't let Infinitary read your sign-in, so this allowance isn't read.",
  keychain_prompt_timeout: ASKS_THERE,
  keychain_unavailable: UNREADABLE_THERE,
  keychain_unreadable: UNREADABLE_THERE,
  keychain_needs_grant: ASKS_THERE,
  keychain_no_interactive_session: ASKS_THERE,
  keychain_read_incomplete: UNREADABLE_THERE,
};

export function isKeychainValueFailure(reason: string | undefined): reason is KeychainValueFailure {
  return reason !== undefined && (KEYCHAIN_VALUE_FAILURES as readonly string[]).includes(reason);
}

/**
 * One account's spend this calendar month, local time, from the home's own
 * usage ledger (docs/usage.md, "A pay-per-use account's month"). `cost` sums
 * the priced records and is null when none is priced; a record with no price
 * (`unpriced`) or with no token counts at all (`uncounted`) is never read as
 * free. An estimate, never the provider's bill.
 */
export const accountSpendSchema = z.object({
  accountId: z.string(),
  cost: z.number().nullable(),
  records: z.number().int().nonnegative(),
  unpriced: z.number().int().nonnegative(),
  uncounted: z.number().int().nonnegative(),
});
export type AccountSpend = z.infer<typeof accountSpendSchema>;

export const quotaSnapshotViewSchema = z.object({
  generatedAt: z.string(),
  fetchedAt: z.number(),
  providers: z.array(quotaProviderViewSchema),
  /**
   * Each account's spend this month, read by the home that books every
   * turn's usage, a computer's placed turns included; a computer's own
   * snapshot leaves it out. Absent from an older home.
   */
  spend: z.array(accountSpendSchema).optional(),
  /**
   * The name each Claude sign-in email the home knows goes by in the
   * published views' lines, laid on by the home with `panelAccountLabel`
   * (`panelSignInNames`, src/core/quota/panelAccountLabels.ts). It holds
   * those emails, so it never reaches a panel. Absent from an older home and
   * from a computer's own snapshot.
   */
  panelSignInNames: z.array(panelSignInNameSchema).optional(),
});
export type QuotaSnapshotView = z.infer<typeof quotaSnapshotViewSchema>;

/**
 * What a panel or a card granted `quota.snapshot` is handed: exactly
 * `PanelQuotaSnapshot`, built field by field. The account's internal id, the
 * identity the provider reports (an email or an organization), credits, saved
 * resets and the sensor's machine reasons stay on the reading Settings draws.
 * Naming what a panel keeps, rather than what it loses, keeps a field later
 * added to the reading away from panels until the panel contract names it.
 * The account is named by `panelAccountLabel` alone: `accountLabel` is a
 * Claude account's sign-in email, so a row the home never named reaches a
 * panel with no account name rather than that one.
 */
export function panelQuotaSnapshot(view: QuotaSnapshotView | null): PanelQuotaSnapshot {
  if (!view) return null;
  return { fetchedAt: view.fetchedAt, providers: view.providers.map(panelQuotaProvider) };
}

function panelQuotaProvider(row: QuotaProviderView): PanelQuotaProvider {
  return {
    provider: row.provider,
    label: row.label,
    ...(row.panelAccountLabel === undefined ? {} : { accountLabel: row.panelAccountLabel }),
    ...(row.plan === undefined ? {} : { plan: row.plan }),
    status: row.status,
    stale: row.stale,
    ...(row.measuredAt === undefined ? {} : { measuredAt: row.measuredAt }),
    ...(row.detail === undefined ? {} : { detail: row.detail }),
    windows: row.windows.map(panelQuotaWindow),
  };
}

function panelQuotaWindow(window: QuotaWindowView): PanelQuotaWindow {
  return {
    id: window.id,
    label: window.label,
    ...(window.percentRemaining === undefined ? {} : { percentRemaining: window.percentRemaining }),
    ...(window.pace === undefined ? {} : { pace: window.pace }),
    ...(window.resetText === undefined ? {} : { resetText: window.resetText }),
    ...(window.resetsAtMs === undefined ? {} : { resetsAtMs: window.resetsAtMs }),
    ...(window.windowSeconds === undefined ? {} : { windowSeconds: window.windowSeconds }),
  };
}

/**
 * Slot names still ride routing_decisions.bucket, difficulty, and quota-gate
 * refs. The catalog itself no longer stamps a per-model intelligence tier;
 * the user's slot record supplies that (src/shared/modelSlots.ts).
 */
export const catalogModelViewSchema = z.object({
  /** Quota provider id. */
  provider: z.string(),
  id: z.string(),
  label: z.string(),
  effectivePercentRemaining: z.number().optional(),
  paceStatus: z.enum(["ahead", "on_pace", "behind", "unknown"]).optional(),
  /**
   * The per-scope selection signal: positive means paid
   * allowance is on track to reach reset unused (spend here first), zero is
   * exact utilization, negative is overdrawn against the reset clock.
   * Absent means unmeasurable - never rendered or ranked as zero.
   */
  spendPriority: z.number().optional(),
  /**
   * Whether every window bounding this scope is projected, at its observed
   * burn, to last until its reset (INF-898): true lasts, false runs out
   * first (or is spent). Absent means the runway is unknown.
   */
  lastsThroughReset: z.boolean().optional(),
  /**
   * Every allowance serving this model is spent, and an account serving it
   * answers on credits (`answersOnCredits`): the model still routes, in the
   * last band, after every included allowance. Absent is not on credits.
   */
  onCredits: z.boolean().optional(),
});
export type CatalogModelView = z.infer<typeof catalogModelViewSchema>;

/**
 * Models in spend-priority order for routing (highest reclaimable allowance
 * first), with remaining-quota runway order as
 * the fallback among models whose signal is unmeasurable.
 */
export const modelsCatalogViewSchema = z.object({
  generatedAt: z.string(),
  models: z.array(catalogModelViewSchema),
});
export type ModelsCatalogView = z.infer<typeof modelsCatalogViewSchema>;

export const modelPinSchema = z.object({ provider: z.string(), id: z.string() });
export type ModelPin = z.infer<typeof modelPinSchema>;

/** A Pi provider/model pair, as Pi resolves it (not quota provider ids). */
export const piModelRefViewSchema = z.object({ provider: z.string(), id: z.string() });
export type PiModelRefView = z.infer<typeof piModelRefViewSchema>;

export const routingSettingsSchema = z.object({
  // Kept on the wire for older paired views; the home always reports true.
  dynamicRouting: z.boolean(),
  pins: z.array(modelPinSchema),
  dormantPins: z.array(modelPinSchema).optional(),
});
export type RoutingSettings = z.infer<typeof routingSettingsSchema>;

/**
 * Quota provider ids to provider ids: routing needs both worlds (slots and
 * runway come from quota fetches, availability and sessions from the account's
 * own backend). Claude is here too - a broker-managed subscription with its
 * own backend, even though Pi never serves it. Read it only through the
 * functions below.
 */
export const QUOTA_TO_PI_PROVIDER: Readonly<Record<string, string>> = {
  codex: "openai-codex",
  grok: "xai",
  claude: "anthropic-claude",
  kimi: "kimi-coding",
  copilot: "github-copilot",
  // Its own name in both worlds: "opencode" is Pi's id for OpenCode Zen.
  "opencode-go": "opencode-go",
  // Its own name in both worlds too: Kiro runs on its own client, not Pi.
  kiro: "kiro",
  antigravity: "google-antigravity",
};

/**
 * The provider id a served model carries for one the allowance catalog or a
 * pin names (`claude` is `anthropic-claude`, `codex` is `openai-codex`,
 * `grok` is `xai`, `copilot` is `github-copilot`); any other id, a served one included, is its own. A place
 * that forgets this drops every Claude, Codex and Grok model without a word
 * (FI3-1783), so the translation lives here alone.
 */
export function servedProviderOf(provider: string): string {
  return isAllowanceProvider(provider) ? (QUOTA_TO_PI_PROVIDER[provider] ?? provider) : provider;
}

export function isAllowanceProvider(provider: string): boolean {
  return Object.hasOwn(QUOTA_TO_PI_PROVIDER, provider);
}

/**
 * The allowance catalog's provider id for a served one (`anthropic-claude`
 * is `claude`); undefined for a provider whose allowance nobody reads
 * (OpenRouter).
 */
export function allowanceProviderOf(provider: string): string | undefined {
  return Object.keys(QUOTA_TO_PI_PROVIDER).find((id) => QUOTA_TO_PI_PROVIDER[id] === provider);
}

/**
 * The `provider/id` key a model is compared by, in served names whichever
 * name it arrives in: every comparison between an allowance catalog row or
 * a pin and a served model goes through this, on both sides.
 */
export function servedModelKey(model: { provider: string; id: string }): `${string}/${string}` {
  return `${servedProviderOf(model.provider)}/${model.id}`;
}

/**
 * Restore, as Settings → Intelligence and the first mate's model-pins restore
 * write it: the saved (dormant) pins go back after the current ones, each
 * once, and nothing stays saved.
 */
export function restoredPins(routing: RoutingSettings): RoutingSettings {
  const kept = new Set(routing.pins.map(servedModelKey));
  const back = [
    ...new Map((routing.dormantPins ?? []).map((pin) => [servedModelKey(pin), pin])).values(),
  ];
  return {
    ...routing,
    pins: [...routing.pins, ...back.filter((pin) => !kept.has(servedModelKey(pin)))],
    dormantPins: [],
  };
}

/**
 * Whether Infinitary reads an allowance for this provider id. Sensed providers
 * (Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, Kiro) get a pending "reading…" row until the first
 * sensor pass lands; everyone else (OpenRouter today) keeps the no-reader
 * sentence. Matches the sensor's own catalog (`QUOTA_PROVIDERS` in core).
 */
export function isSensedProvider(providerId: string): boolean {
  return allowanceProviderOf(providerId) !== undefined;
}
