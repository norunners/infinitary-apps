import { createHash } from "node:crypto";
import { REFRESH_TOKEN_LAPSED } from "@shared/credentialHealth";
import type {
  ModelsCatalogView,
  QuotaProviderView,
  QuotaSnapshotView,
  QuotaWindowView,
} from "@shared/quota";
import type {
  ManagedAuth,
  QuotaAccountRef,
  QuotaAuth,
  QuotaCatalogModel,
  QuotaRenewal,
  SensedQuotaProviderId,
} from "./auth";
import { buildModelsCatalog } from "./catalog";
import { type QuotaHttp, QuotaTransportError } from "./http";
import { CREDENTIAL_UNAVAILABLE, type ProviderOutcome } from "./outcome";
import { fetchClaudeQuota } from "./providers/claude";
import { fetchCodexQuota } from "./providers/codex";
import { fetchCopilotQuota } from "./providers/copilot";
import { fetchGrokQuota } from "./providers/grok";
import { fetchKimiQuota } from "./providers/kimi";
import { fetchKiroQuota } from "./providers/kiro";
import { fetchOpenCodeGoQuota } from "./providers/opencodeGo";

/** Anthropic's usage service is asked at most this often per account. */
export const CLAUDE_ASK_INTERVAL_MS = 5 * 60 * 1000;
/** After a 429 the next ask waits this long, or the vendor's retry-after if longer. */
export const CLAUDE_RATE_LIMIT_BACKOFF_MS = 10 * 60 * 1000;
/** A retry-after longer than this waits this long, so a bad value cannot hold an account for days. */
export const CLAUDE_RATE_LIMIT_MAX_MS = 24 * 60 * 60 * 1000;
/**
 * A sign-in held after a renewal that ran and did not renew it
 * (`renewal_unchanged`, `renewal_failed`) or found it unreadable
 * (`renewal_unreadable`, such as a locked keychain) has its renewal tried again this
 * long after the last try: two client starts an hour per held account, the
 * interval the captain chose.
 */
export const CLAUDE_HOLD_RENEW_INTERVAL_MS = 30 * 60 * 1000;
/** Timer drift: a tick one interval after the last ask must not be skipped. */
export const ASK_SLACK_MS = 2_000;

/** One answer from the usage service, under the login it was asked with. */
type ClaudeAsk = { at: number; nextAskAt: number; view: QuotaProviderView; login?: string };

/**
 * A Claude sign-in the usage service rejected and renewal did not fix
 * (docs/quota.md, "A rejected sign-in is held"). Nothing is asked with it
 * again until the saved sign-in is no longer `credential`, the login is no
 * longer `login`, the account's accepted mark moves past `accepted`, or a
 * person rechecks; meanwhile only the renewal is tried again, at `renewAt`. Kept in memory only: saving it would mean saving a
 * fingerprint of the access token.
 */
type ClaudeHold = {
  /** SHA-256 of the rejected access token, never the token. */
  credential: string;
  login?: string;
  accepted: number;
  view: QuotaProviderView;
  /**
   * When the next tick may try the renewal again, never the request with the
   * rejected sign-in; absent, nothing but a release fact or a Recheck ends
   * the hold. A renewal that could not run (a live session or a busy store)
   * is due at once, one that ran and did not renew an interval later.
   */
  renewAt?: number;
};

/** When a hold whose last renewal ended this way may try it again (`ClaudeHold.renewAt`). */
function renewalDue(outcome: QuotaRenewal["outcome"], now: number): number | undefined {
  switch (outcome) {
    case "deferred_session":
    case "deferred_busy":
      return now;
    case "unchanged":
    case "failed":
    case "unreadable":
      return now + CLAUDE_HOLD_RENEW_INTERVAL_MS;
    default:
      return undefined;
  }
}

/** A wait the usage service asked for, saved on the account's row (`AccountRecord.quotaWait`). */
export type SavedQuotaWait = { until: number; login?: string };

export type QuotaFetchResult = {
  snapshot: QuotaSnapshotView;
  catalog: ModelsCatalogView;
};

export type QuotaFetcherOptions = {
  auth: QuotaAuth;
  http: QuotaHttp;
  models: () => QuotaCatalogModel[];
  /** The enabled accounts of each pay-per-use provider, as `buildModelsCatalog` reads them. */
  payPerUseAccounts?: (provider: string) => readonly string[] | undefined;
  /**
   * Account rows whose quota arrives on their own sessions rather than from
   * a sensor call (account-broker phase 7). They are merged into the same
   * snapshot so a row looks the same however it was measured.
   */
  pushed?: (now: number) => QuotaProviderView[];
  /**
   * What the account's own sessions said about a sensed row, laid over the
   * sensor's reading (a pushed refusal, `withRejectedReadings`).
   */
  overlay?: (view: QuotaProviderView, now: number) => QuotaProviderView;
  now?: () => number;
  /**
   * Endpoint overrides, for exercising the real sensor against a local stub.
   * Dev and e2e only: the stand-in reads (`standIns.ts`) refuse them in a
   * packaged app, the same gate the fixture seam already has.
   */
  endpoints?: {
    claudeUsageUrl?: string;
    grokUsageUrl?: string;
    grokKeyUrl?: string;
    kimiUsageUrl?: string;
    copilotUsageUrl?: string;
    openCodeGoUsageUrl?: string;
  };
  /**
   * The vendor just accepted this account's credential: a fresh allowance
   * reading came back ok. A cached answer is not a fresh acceptance, so a
   * throttled Claude row does not call this. `windows` is the sensor's own
   * reading, before any refusal is laid over it. `plan` is the plan the
   * reading names - the vendor's answer (Codex's `plan_type`) or else the
   * credential it was read with (Claude's `subscriptionType`) - when known.
   */
  onAccepted?: (accountId: string, windows: QuotaWindowView[], plan?: string) => void;
  /**
   * The login the account's store names now (`AccountVault.loginSync`): an
   * answer asked under another login is not this account's any more, so it
   * is never served from the ledger, and one that lands after the login
   * changed is dropped (docs/quota.md "A changed login").
   */
  loginOf?: (accountId: string) => string | undefined;
  /**
   * How many times the account's login was accepted this run
   * (`AccountVault.acceptedMark`): a turn served on it moves it, which ends a
   * held Claude rejection.
   */
  acceptedMark?: (accountId: string) => number;
  /**
   * Where a Claude account's 429 wait is kept across restarts: the
   * account's own registry row on this computer (`AccountVault.quotaWait`).
   */
  savedWait?: {
    read: (accountId: string) => SavedQuotaWait | undefined;
    write: (accountId: string, wait: SavedQuotaWait | undefined) => void;
  };
};

/**
 * How long a 429 asks the next unforced read to wait: the longer of ten
 * minutes and the answer's Retry-After, read as whole seconds or as an HTTP
 * date, and never more than a day. A missing or unreadable value is no
 * Retry-After.
 */
export function claudeRateLimitWaitMs(retryAfter: string | undefined, now: number): number {
  const text = retryAfter?.trim() ?? "";
  let asked = 0;
  if (/^\d+$/.test(text)) asked = Number(text) * 1000;
  else if (text) {
    const at = Date.parse(text);
    if (Number.isFinite(at)) asked = at - now;
  }
  return Math.min(CLAUDE_RATE_LIMIT_MAX_MS, Math.max(CLAUDE_RATE_LIMIT_BACKOFF_MS, asked));
}

function credentialDigest(auth: ManagedAuth): string {
  return createHash("sha256")
    .update(auth.apiKey ?? "")
    .digest("hex");
}

/**
 * The per-account quota sensor (broker phase 2): the provider fetchers are
 * unchanged - they take one ManagedAuth and return one outcome - but they run
 * once per enabled vault account instead of once per provider. Each account's
 * credential resolves from its own store; a failure on one account never
 * hides a sibling.
 */
export function createQuotaFetcher(
  options: QuotaFetcherOptions,
): (reason?: string) => Promise<QuotaFetchResult> {
  const now = options.now ?? (() => Date.now());
  // What Claude's usage service last answered, per account. Window focus,
  // resume and the interval share this one ledger, so extra refreshes between
  // asks serve the last answer instead of spending the vendor's rate limit.
  const claudeAsks = new Map<string, ClaudeAsk>();
  const claudeHolds = new Map<string, ClaudeHold>();
  return async (reason = "interval") => {
    const fetchedAt = now();
    const generatedAt = new Date(fetchedAt).toISOString();
    const allowPrompt = reason === "demand";
    const providers = await Promise.all(
      options.auth.accounts().map((account) =>
        fetchOneAccount(account, options, fetchedAt, allowPrompt, {
          asks: claudeAsks,
          holds: claudeHolds,
        })
          .catch(
            (): QuotaProviderView => ({
              provider: account.quotaId,
              label: account.providerLabel,
              accountId: account.accountId,
              accountLabel: account.accountLabel,
              status: "unavailable",
              reason: "sensor_error",
              stale: false,
              windows: [],
            }),
          )
          .then((view) => options.overlay?.(view, fetchedAt) ?? view),
      ),
    );
    const snapshot: QuotaSnapshotView = {
      generatedAt,
      fetchedAt,
      providers: [...providers, ...(options.pushed?.(fetchedAt) ?? [])],
    };
    const catalog = buildModelsCatalog(
      options.models(),
      snapshot.providers,
      generatedAt,
      undefined,
      options.payPerUseAccounts,
    );
    return { snapshot, catalog };
  };
}

/**
 * `fetchQuota`'s `auth.renew` is one caller of `AccountBackend.renew`
 * (the reactive 401 path). Non-Claude proactive renew at expiresAt-lead
 * rides the supervisor tick via `CredentialHealthService`; Claude sessions
 * renew themselves, and an idle rejection asks their client once, then again
 * every `CLAUDE_HOLD_RENEW_INTERVAL_MS` while the renewal leaves it held.
 *
 * Everything a renewal can honestly report stays distinct. A renewal that ran
 * and changed nothing, one that could not run, and one that stood down for a
 * live session are all "we could not find out this time" - never "sign in
 * again". Only a rejection that SURVIVES a real renewal is that.
 */
async function fetchOneAccount(
  account: QuotaAccountRef,
  options: QuotaFetcherOptions,
  now: number,
  allowPrompt: boolean,
  claude: { asks: Map<string, ClaudeAsk>; holds: Map<string, ClaudeHold> },
): Promise<QuotaProviderView> {
  const { auth } = options;
  const accountId = account.accountId;
  const throttled = account.quotaId === "claude";
  const base = {
    provider: account.quotaId,
    label: account.providerLabel,
    accountId,
    accountLabel: account.accountLabel,
    stale: false as const,
  };
  const view = (outcome: ProviderOutcome): QuotaProviderView => ({
    ...base,
    status: outcome.status,
    windows: outcome.windows,
    ...(outcome.windows.length > 0 ? { measuredAt: outcome.measuredAt ?? now } : {}),
    ...(outcome.credits ? { credits: outcome.credits } : {}),
    ...(outcome.savedResets ? { savedResets: outcome.savedResets } : {}),
    ...(outcome.plan ? { plan: outcome.plan } : {}),
    ...(outcome.account ? { account: outcome.account } : {}),
    ...(outcome.detail ? { detail: outcome.detail } : {}),
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    ...(outcome.retryAfter ? { retryAfter: outcome.retryAfter } : {}),
  });

  let managed: ManagedAuth | undefined;
  try {
    managed = await auth.resolve(accountId, { allowPrompt });
  } catch {
    managed = undefined;
  }
  if (!managed) return view(auth.unresolved?.(accountId) ?? CREDENTIAL_UNAVAILABLE);
  if (managed.account) base.accountLabel = managed.account;

  // Resolve the store before using a cached allowance or a hold: the current
  // login and saved sign-in come from that same local read, which sends
  // nothing to the vendor.
  const login = options.loginOf?.(accountId);
  const accepted = options.acceptedMark?.(accountId) ?? 0;

  const renew = async (): Promise<QuotaRenewal> => {
    if (!auth.renew) return { outcome: "unsupported" };
    try {
      return await auth.renew(accountId);
    } catch {
      return { outcome: "failed" };
    }
  };
  // A rejected Claude sign-in is not sent again until a release fact; any
  // other provider is asked again on its next refresh, as before.
  const held = (
    result: QuotaProviderView,
    rejected: ManagedAuth,
    renewAt?: number,
  ): QuotaProviderView => {
    if (throttled && result.status !== "skipped") {
      claude.holds.set(accountId, {
        credential: credentialDigest(rejected),
        ...(login !== undefined ? { login } : {}),
        accepted,
        view: result,
        renewAt,
      });
    }
    return result;
  };
  // From here the vendor is asked, so the answer is what the next refreshes serve.
  const answered = (outcome: ProviderOutcome, used: ManagedAuth): QuotaProviderView => {
    // The login changed while the vendor was asked: the answer is the old
    // login's, so it is neither kept nor shown as this account's.
    if (options.loginOf && options.loginOf(accountId) !== login)
      return { ...base, status: "skipped", windows: [] };
    const result = view(outcome);
    if (throttled) {
      const limited = outcome.status === "rate_limited";
      const wait = limited
        ? claudeRateLimitWaitMs(outcome.retryAfter, now)
        : CLAUDE_ASK_INTERVAL_MS;
      claude.asks.set(accountId, {
        at: now,
        nextAskAt: now + wait,
        view: result,
        ...(login !== undefined ? { login } : {}),
      });
      if (limited)
        options.savedWait?.write(accountId, {
          until: now + wait,
          ...(login !== undefined ? { login } : {}),
        });
      else if (outcome.status === "ok") options.savedWait?.write(accountId, undefined);
    }
    if (outcome.status === "ok")
      options.onAccepted?.(accountId, outcome.windows, outcome.plan ?? used.plan);
    return result;
  };
  // A renewal that did not change the store leaves the rejection standing.
  const unrenewed = (
    renewal: QuotaRenewal,
    rejection: ProviderOutcome,
    rejected: ManagedAuth,
  ): QuotaProviderView => {
    // No renewer for this account (Pi after getAuth already refreshed):
    // the vendor 401 stands.
    if (renewal.outcome === "unsupported") return held(answered(rejection, rejected), rejected);
    // A renewal that ran and could not change the store, or could not run,
    // is still "we could not find out this time", never "sign in again".
    return held(
      view({ status: "unavailable", windows: [], reason: `renewal_${renewal.outcome}` }),
      rejected,
      renewalDue(renewal.outcome, now),
    );
  };
  const retryRenewed = async (renewed: ManagedAuth): Promise<QuotaProviderView> => {
    const second = await attempt(account, options, renewed, now);
    if (second.status === "ok") {
      // The vendor rejected the credential, the account's own client renewed it,
      // and the retry landed. This marker is the ONLY positive trace a renewal
      // leaves: without it an `ok` row after a failure is indistinguishable from
      // plain network recovery, so nobody reading a snapshot could ever confirm
      // that recovery worked - only that it had not. A code, never a credential.
      return answered({ ...second, reason: "renewal_succeeded" }, renewed);
    }
    if (second.status !== "auth_required") return answered(second, renewed);
    // Rejected again, with a credential the account's own client just rewrote.
    // That is the one state that may ask for a sign-in.
    return held(answered({ ...second, reason: "rejected_after_renewal" }, renewed), renewed);
  };

  // Claude asked Infinitary to wait, and the wait is kept on the account's
  // row: only a person's Recheck asks inside it.
  const savedWait = (): QuotaProviderView | undefined => {
    if (allowPrompt) return undefined;
    const wait = options.savedWait?.read(accountId);
    if (!wait || wait.login !== login || now >= wait.until) return undefined;
    const last = claude.asks.get(accountId);
    if (last && last.login === login) return last.view;
    return view({
      status: "rate_limited",
      windows: [],
      reason: "rate_limited",
      retryAfter: String(Math.ceil((wait.until - now) / 1000)),
    });
  };

  if (throttled) {
    const standing = claude.holds.get(accountId);
    // A release fact: the saved sign-in, the login or the accepted mark moved.
    const hold =
      standing &&
      standing.credential === credentialDigest(managed) &&
      standing.login === login &&
      standing.accepted === accepted
        ? standing
        : undefined;
    if (!hold) claude.holds.delete(accountId);
    if (hold && allowPrompt) {
      // A person's Recheck: renew first, then ask once.
      claude.holds.delete(accountId);
      const renewal = await renew();
      if (renewal.outcome === "renewed") return retryRenewed(renewal.auth);
      const once = await attempt(account, options, managed, now);
      if (once.status !== "auth_required") return answered(once, managed);
      return unrenewed(renewal, once, managed);
    }
    if (hold) {
      if (hold.renewAt === undefined || now < hold.renewAt - ASK_SLACK_MS) return hold.view;
      // The renewal is due: try it again, never the request with the
      // rejected sign-in.
      const renewal = await renew();
      if (renewal.outcome === "renewed") {
        claude.holds.delete(accountId);
        return savedWait() ?? retryRenewed(renewal.auth);
      }
      hold.view = view({
        status: "unavailable",
        windows: [],
        reason: `renewal_${renewal.outcome}`,
      });
      hold.renewAt = renewalDue(renewal.outcome, now);
      return hold.view;
    }
    if (!allowPrompt) {
      // A person's Recheck always asks; everything else waits out the
      // interval or Claude's saved wait, unless the login changed since.
      const last = claude.asks.get(accountId);
      if (last && last.login === login && now < last.nextAskAt - ASK_SLACK_MS) return last.view;
      const waiting = savedWait();
      if (waiting) return waiting;
      // A wait that is over, or another login's, ends.
      if (options.savedWait?.read(accountId)) options.savedWait.write(accountId, undefined);
    }
  }

  const first = await attempt(account, options, managed, now);
  if (first.status !== "auth_required") return answered(first, managed);
  // A provider-refused Pi/Copilot sign-in is already proof. Claude saved
  // dates never produce this reason.
  if (first.reason === REFRESH_TOKEN_LAPSED) return answered(first, managed);
  const renewal = await renew();
  if (renewal.outcome !== "renewed") return unrenewed(renewal, first, managed);
  return retryRenewed(renewal.auth);
}

/** One bounded request, with a thrown transport turned into its own reason. */
async function attempt(
  account: QuotaAccountRef,
  options: QuotaFetcherOptions,
  managed: ManagedAuth,
  now: number,
): Promise<ProviderOutcome> {
  try {
    return await dispatch(account.quotaId as SensedQuotaProviderId, options, managed, now);
  } catch (caught) {
    if (caught instanceof QuotaTransportError) {
      return { status: "unavailable", windows: [], reason: caught.failure };
    }
    return { status: "unavailable", windows: [], reason: "sensor_error" };
  }
}

async function dispatch(
  quotaId: SensedQuotaProviderId,
  options: QuotaFetcherOptions,
  auth: ManagedAuth,
  now: number,
): Promise<ProviderOutcome> {
  const http = options.http;
  switch (quotaId) {
    case "codex":
      return fetchCodexQuota(http, auth, now);
    case "grok":
      return fetchGrokQuota(
        http,
        auth,
        now,
        options.endpoints?.grokUsageUrl,
        options.endpoints?.grokKeyUrl,
      );
    case "claude":
      return fetchClaudeQuota(http, auth, now, options.endpoints?.claudeUsageUrl);
    case "kimi":
      return fetchKimiQuota(http, auth, now, options.endpoints?.kimiUsageUrl);
    case "copilot":
      return fetchCopilotQuota(http, auth, now, options.endpoints?.copilotUsageUrl);
    case "opencode-go":
      return fetchOpenCodeGoQuota(http, auth, now, options.endpoints?.openCodeGoUsageUrl);
    case "kiro":
      return fetchKiroQuota(http, auth, now);
  }
}
