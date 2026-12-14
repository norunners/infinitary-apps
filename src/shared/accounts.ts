import { z } from "zod";
import { useOnSchema } from "./accountUseOn";
import { CUT_OFF_CLASSES } from "./authFailure";
import { accountBudgetSchema } from "./budget";
import { CLAUDE_ACCESS_SOURCES } from "./claudeAccess";

/**
 * Account views for the multi-account broker (the AccountVault). An account
 * is one signed-in subscription or key for one provider; each account owns
 * an isolated harness-native auth store under userData/accounts/. Views are
 * metadata only - no schema here can ever carry a credential.
 *
 * Product rule (captain, account-broker review): the user sees providers
 * and accounts, labeled by subscription - never the harness machinery.
 */

/** The longest label a rename takes; the rename field stops there. */
export const ACCOUNT_LABEL_MAX = 64;

export const credentialKindSchema = z.enum(["subscription_oauth", "api_key"]);
export type CredentialKind = z.infer<typeof credentialKindSchema>;

export const accountViewSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  kind: credentialKindSchema,
  /** User-facing name: Claude follows its current identity; other providers can be renamed. */
  label: z.string(),
  /** Disabled accounts keep their credentials but leave the selection pool. */
  enabled: z.boolean(),
  /** Whether the store currently holds a usable credential. */
  connected: z.boolean(),
  /**
   * Local proof this account needs a sign-in (a lapsed refresh token).
   * Distinct from a missing first-run login and from a retryable miss.
   */
  needsReauth: z.boolean().optional(),
  /** The provider-level account pin (the one that always wins selection). */
  pinned: z.boolean(),
  /**
   * Keep going on credits (docs/quota.md): once its allowance is spent, the
   * account keeps serving on the credits set up with its provider. Absent is off.
   */
  keepGoingOnCredits: z.boolean().optional(),
  /**
   * The allowance reader the person saved for this account (docs/quota.md,
   * "An allowance reader"), so Settings can show and edit it. Absent is
   * none, and on an older side.
   */
  allowanceReader: z.string().optional(),
  /**
   * The spending budget the person set for an account billed by use
   * (docs/quota.md, "A spending budget"). Absent is none, and on an older side.
   */
  budget: accountBudgetSchema.optional(),
  /**
   * Use saved resets on their own (docs/quota.md "Saved resets on their
   * own"): with work waiting on its spent Codex allowance, Infinitary may
   * use one of its saved resets without a click. Absent is off.
   */
  useSavedResets: z.boolean().optional(),
  /**
   * Use on (`src/shared/accountUseOn.ts`): the projects this account may
   * serve, by id. Absent is All projects.
   */
  useOn: useOnSchema.optional(),
  createdAt: z.number(),
  lastConnectedAt: z.number().optional(),
  /**
   * Who the provider says signed in - an email or org - where the provider
   * reports one at all: Claude's email, or the GitHub username a Copilot
   * account signed in as. Never a credential, and never the internal
   * account id.
   */
  identity: z.string().optional(),
  /** The plan the provider reports ("Max", "Pro"), when it reports one. */
  plan: z.string().optional(),
  /**
   * The organization a Claude subscription's own client last said its login
   * signs in under, which the card asking it to sign in once more names
   * (docs/claude-client.md). Absent while it has not said, and for other accounts.
   */
  organization: z.string().optional(),
  /**
   * Which login a Claude subscription on this computer uses: its own Claude
   * Code folder, signed in for Infinitary only, or the Terminal's login an
   * account connected before each kept its own folder still uses
   * (docs/claude-client.md). Absent for other accounts.
   */
  claudeLogin: z.enum(["own-folder", "terminal"]).optional(),
  /**
   * Which login an Antigravity account on this computer uses: its own folder
   * in the vault, signed in for Infinitary only, or the Terminal's Keychain
   * sign-in an account connected before each kept its own folder still uses
   * (docs/antigravity-client.md). Absent for other accounts.
   */
  antigravityLogin: z.enum(["own-folder", "terminal"]).optional(),
  /**
   * Retired (`account-use-on`): a Claude subscription's plan kind, which a
   * side built before Use on may still send. Nothing reads it, and nothing
   * sends it any more.
   */
  planSide: z.enum(["work", "personal"]).optional(),
  /**
   * Where a Claude account's access comes from when it is not a
   * subscription sign-in: a token command set up for Claude Code by an
   * organization, or in the person's own Claude Code settings
   * (`src/shared/claudeAccess.ts`). Absent for a subscription.
   */
  access: z.enum(CLAUDE_ACCESS_SOURCES).optional(),
  /**
   * Who set the address a Claude subscription's requests go to, when Claude
   * Code's settings name an address and no token command. Absent otherwise.
   */
  gateway: z.enum(CLAUDE_ACCESS_SOURCES).optional(),
  /**
   * The host an Amazon Bedrock account's requests are sent through, when its
   * sign-in saved an organization address. Absent when they go to AWS.
   */
  sentThrough: z.string().optional(),
  /**
   * Why this account cannot serve right now although its credential is
   * fine, in the backend's own sentence: a Claude account whose machine has
   * no Claude Code, or one too old (`src/shared/claudeClient.ts`). Rendered
   * verbatim; absent when the account can serve.
   */
  detail: z.string().optional(),
  /**
   * A typed cut-off standing on this account (docs/quota.md, "Typed
   * cut-offs"): its class, when it was seen, and a spent allowance's reset
   * (epoch ms). A computer that runs work tells its home this with its
   * sign-ins, so a task there waits as one on the home's own accounts does
   * (docs/helper.md, "Its own sign-ins"). Absent when none stands.
   * `credits` marks a refusal for want of usage credits (`CutOff.credits`).
   */
  cutOff: z
    .object({
      class: z.enum(CUT_OFF_CLASSES),
      since: z.number(),
      resetsAt: z.number().optional(),
      credits: z.literal(true).optional(),
    })
    .optional(),
  /**
   * The models of this account held on a spent usage-credits allowance
   * while it serves its others (docs/quota.md, "A hold on one model"):
   * each model id, when the hold began and when it resets (epoch ms). A
   * computer that runs work tells its home this with its sign-ins, so a
   * task there on that model waits as one on the home's own accounts does.
   * Absent when none stands.
   */
  modelHolds: z
    .array(z.object({ model: z.string(), since: z.number(), resetsAt: z.number() }))
    .optional(),
});
export type AccountView = z.infer<typeof accountViewSchema>;

/**
 * Whether a Claude subscription asks for the one sign-in that moves it off
 * the Terminal's login into a Claude Code folder of its own
 * (docs/claude-client.md, "Accounts connected before the update"): it is
 * on, it still runs on the Terminal's login, and it is not access set up
 * for Claude Code, which has no sign-in. The once-more card is raised by
 * it, on this computer and on a computer that runs work, and the account's
 * row keeps its own Sign in by it, so the row and the card never disagree.
 */
export function asksOwnFolderSignIn(
  account: Pick<AccountView, "enabled" | "claudeLogin" | "antigravityLogin" | "access">,
): boolean {
  return asksOwnFolderSignInOn({
    enabled: account.enabled,
    onTerminalLogin: account.claudeLogin === "terminal" || account.antigravityLogin === "terminal",
    onAccess: account.access !== undefined,
  });
}

/** `asksOwnFolderSignIn` over the three facts, as the account cards read them through the computer port. */
export function asksOwnFolderSignInOn(facts: {
  enabled: boolean;
  onTerminalLogin: boolean;
  onAccess: boolean;
}): boolean {
  return facts.enabled && facts.onTerminalLogin && !facts.onAccess;
}

/**
 * The cut-off an account row says stands at `now`: a spent allowance stands
 * only until its reset, as the vault holds it (`AccountVault.cutOff`).
 */
export function standingCutOff(
  account: Pick<AccountView, "cutOff">,
  now: number,
): AccountView["cutOff"] {
  const cutOff = account.cutOff;
  if (!cutOff) return undefined;
  if (cutOff.class === "no_headroom" && (cutOff.resetsAt ?? 0) <= now) return undefined;
  return cutOff;
}

/**
 * What signing out of an account did to the login its vendor's own client
 * keeps for the whole macOS user, for an account that stands on one
 * (Claude's, docs/helper.md "Its own sign-ins"):
 *
 * - `signed-out`: Firstmate made that login from a code the captain pasted,
 *   and it is signed out now;
 * - `kept`: the login there is not one Firstmate made - it was there before,
 *   or another took its place - so it stays;
 * - `not-signed-out`: Firstmate made it and could not sign it out.
 */
export const machineLoginOutcomeSchema = z.enum(["signed-out", "kept", "not-signed-out"]);
export type MachineLoginOutcome = z.infer<typeof machineLoginOutcomeSchema>;
