import type { MachineLoginOutcome } from "@shared/accounts";
import type { ClaudeAccessSource } from "@shared/claudeAccess";
import { REFRESH_TOKEN_LAPSED } from "@shared/credentialHealth";
import type { BackendId, ProviderUnavailable } from "@shared/providers";
import type { AuthInteractionBridge } from "../pi/piAuth";
import type { CredentialHealth, RenewalOutcome, RenewReason } from "./credentialHealth";

/**
 * The account-backend seam (account-broker phase 7): the AccountVault owns
 * the store MATRIX - how many accounts exist, where each store lives, its
 * 0700 isolation, and its deletion - while a backend owns what happens
 * INSIDE one store: the harness's own login, its logout, credential health
 * and renewal, and reading back whether that store currently holds a usable
 * credential. `status()` is a projection of `health()`.
 *
 * Infinitary never reads, parses, or forwards a credential through this seam.
 * The only value that crosses back out is an AccountBinding: locations, and
 * never a secret.
 *
 * Phase 7 registers the second backend (Claude) behind the first (Pi). The
 * shape is deliberately backend-neutral, but the set is closed: a supported
 * subscription runs through Pi, and Claude and Antigravity are the two
 * exceptions (captain, 2026-09-24 and 2026-11-11).
 */

/**
 * The one value the vault produces for a spawn or attach. Locations only.
 * `pi-runtime` is in-process (one ModelRuntime per account's auth file);
 * `own-folder` is a Claude account's own Claude Code config folder in the
 * person's home folder, which its client runs in through CLAUDE_CONFIG_DIR;
 * `default-login` is a Claude account connected before accounts had folders
 * of their own, which runs in the terminal's login (`~/.claude`, the
 * variable unset) until its one sign-in moves it. `antigravity-login` is the
 * sign-in the installed Antigravity program keeps for this user, which only
 * the program reads; `antigravity-folder` is an Antigravity account's own
 * isolated `.gemini` folder in the vault, run with `--gemini-dir` and
 * `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
 */
export type AccountBinding =
  | { via: "pi-runtime"; authPath: string; modelsPath: string }
  | { via: "own-folder"; configDir: string }
  | { via: "default-login" }
  | { via: "antigravity-login" }
  | { via: "antigravity-folder"; geminiDir: string }
  | { via: "kiro-root"; rootDir: string };

export type AccountStatus = {
  connected: boolean;
  authType?: "oauth" | "api_key";
  /**
   * Harness-reported identity for the label suggestion and the account line,
   * when the backend has one. Claude reports an email address and a plan;
   * Pi reports a Copilot account's GitHub username, read when it signs in.
   */
  /** `organization`: which organization the login signs in under, when the backend can say (Claude). */
  identity?: { label?: string; plan?: string; organization?: string };
  /** Where a Claude account's access comes from, when not a subscription (CredentialHealth). */
  access?: ClaudeAccessSource;
  /** Who set the address a Claude subscription's requests go to (CredentialHealth). */
  gateway?: ClaudeAccessSource;
  /** The organization address's host a Bedrock account sends through (CredentialHealth). */
  sentThrough?: string;
  /** Which login a Claude subscription uses (CredentialHealth). */
  claudeLogin?: "own-folder" | "terminal";
  /** Which login an Antigravity account uses (CredentialHealth). */
  antigravityLogin?: "own-folder" | "terminal";
  /**
   * Why connectedness could not be confirmed by the client's own status
   * read. Present only when this is not a positive client determination.
   * `{ connected: false }` is a genuine sign-out - callers treat it as
   * "sign in again" - so a probe or store that could not be read must not
   * take that shape.
   */
  reason?: string;
  /** The backend's own sentence for `reason`, when it has one (see CredentialHealth). */
  detail?: string;
};

/**
 * One account, named the way a backend needs it: which provider it signs
 * into, the vault's stable id for it, and the isolated store directory the
 * vault created for it. Never a credential.
 */
export type AccountRef = {
  providerId: string;
  accountId: string;
  /** The account's isolated store directory (already created, 0700). */
  dir: string;
};

/** What signing an account out did to the login its vendor's client keeps for the whole macOS user. */
export type LogoutOutcome = { login: MachineLoginOutcome };

export type AccountLoginRequest = AccountRef & {
  type: "oauth" | "api_key";
  bridge: AuthInteractionBridge;
  /**
   * The GitHub Enterprise host a Copilot sign-in goes to, as the person
   * chose it; absent is github.com, or the host the account signed in to
   * before (INF-838). Other providers ignore it.
   */
  enterpriseHost?: string;
  /**
   * The account already exists and signs in again (`AccountVault.signIn`):
   * the login its store holds is the one the provider refused or that went
   * away, so the provider's own login runs rather than that login being
   * used once more. Antigravity, whose program keeps its own sign-in, asks
   * the program live first, as a first connect does (docs/antigravity-client.md,
   * "Signing in"). Absent on a first connect (`AccountVault.add`).
   */
  again?: boolean;
  /**
   * The person asked to sign in with another account of the provider's
   * (Antigravity's "Sign in with another Google account"): the provider's
   * own login runs at once, never a sign-in its client already holds.
   */
  another?: boolean;
  /**
   * Other stores of this provider: for sign-ins that replace a shared local
   * identity, and for a Claude sign-in that must not repeat another
   * account's login.
   */
  relatedAccounts?: readonly AccountRef[];
  /**
   * The login this account's store last named (`AccountRecord.login`), on a
   * Claude sign-in: an account moving from the terminal's login into its own
   * folder must come back as the same person.
   */
  formerLogin?: string;
  onRelatedRechecked?: (accountId: string) => Promise<void>;
};

export interface AccountBackend {
  readonly id: BackendId;
  /**
   * Auth methods this backend offers for a provider, for the connect UI.
   * The renderer speaks only of subscriptions and keys - never of harnesses.
   */
  authTypes(providerId: string): ("oauth" | "api_key")[];
  /**
   * Why `authTypes` is empty right now, when the backend can say and the
   * provider should still be listed (disabled, with the words): the client
   * the person has to install, in the one sentence a chip shows. A backend
   * with nothing to say is simply not listed.
   */
  unavailable?(providerId: string): ProviderUnavailable | undefined;
  /** Run the harness's own login INTO the account's store. */
  login(request: AccountLoginRequest): Promise<void>;
  /**
   * Best-effort upstream revocation; the vault's deletion is the guarantee.
   * A backend whose account stands on a login its vendor's client keeps for
   * the whole macOS user says what became of that login.
   */
  logout(account: AccountRef): Promise<LogoutOutcome | undefined>;
  /**
   * Richer than `connected: boolean`; `unknown` is a state, not a false.
   * `status()` is a projection of this so the vault's connected badge
   * keeps working.
   */
  health(account: AccountRef): Promise<CredentialHealth>;
  /**
   * Give Claude's delegated renewal a home and let Pi declare that resolve
   * is renewal; a backend with no renewal answers `unsupported` (spec §11.3).
   * Never a secret: a caller that needs the fresh credential re-resolves.
   */
  renew(account: AccountRef, reason: RenewReason): Promise<RenewalOutcome>;
  status(account: AccountRef): Promise<AccountStatus>;
  /** Locations for direct injection at spawn. Never a secret. */
  binding(account: AccountRef): AccountBinding;
  /**
   * Drop any cached handle on an account's store, so a removed account
   * leaves nothing behind that could still reach it.
   */
  forget?(accountId: string): void;
  /**
   * Resolves once any in-flight work against the account's store has
   * settled. An aborted login rejects while its runtime creation is still
   * running, and that work re-creates store files - so the vault sweeps the
   * store again after this resolves, and cleanup cannot be undone.
   */
  settled?(accountId: string): Promise<void>;
}

/** `status()` is this projection so existing connected-badge callers keep working. */
export function statusFromHealth(health: CredentialHealth): AccountStatus {
  const login = {
    ...(health.claudeLogin ? { claudeLogin: health.claudeLogin } : {}),
    ...(health.antigravityLogin ? { antigravityLogin: health.antigravityLogin } : {}),
  };
  if (health.state === "unsigned") return { connected: false, ...login };
  if (health.state === "needs_reauth") {
    return {
      connected: false,
      ...login,
      reason:
        health.reason === REFRESH_TOKEN_LAPSED || health.reason === undefined
          ? "unrenewable"
          : health.reason,
    };
  }
  return {
    connected: true,
    ...(health.authType ? { authType: health.authType } : {}),
    ...(health.identity ? { identity: health.identity } : {}),
    ...(health.access ? { access: health.access } : {}),
    ...(health.gateway ? { gateway: health.gateway } : {}),
    ...(health.sentThrough ? { sentThrough: health.sentThrough } : {}),
    ...login,
    ...(health.reason ? { reason: health.reason } : {}),
    ...(health.detail ? { detail: health.detail } : {}),
  };
}

/** Optional `AccountView` fields projected from a live `AccountStatus`. */
export function accountViewStatusFields(status: AccountStatus) {
  return {
    ...(status.identity?.label ? { identity: status.identity.label } : {}),
    ...(status.identity?.plan ? { plan: status.identity.plan } : {}),
    ...(status.identity?.organization ? { organization: status.identity.organization } : {}),
    ...(status.claudeLogin ? { claudeLogin: status.claudeLogin } : {}),
    ...(status.antigravityLogin ? { antigravityLogin: status.antigravityLogin } : {}),
    ...(status.access ? { access: status.access } : {}),
    ...(status.gateway ? { gateway: status.gateway } : {}),
    ...(status.sentThrough ? { sentThrough: status.sentThrough } : {}),
  };
}
