import type { CredentialKind } from "@shared/accounts";
import { CUT_OFF_CLASSES, type CutOffClass } from "@shared/authFailure";
import type { AccountBudget } from "@shared/budget";
import type { CredentialStamp } from "../accounts/credentialHealth";
import type { ModelHold } from "./modelHolds";

/**
 * One account's row in the vault's `registry.json` (`AccountVault`, its one
 * writer): non-secret metadata only.
 */
export type AccountRecord = {
  id: string;
  providerId: string;
  kind: CredentialKind;
  label: string;
  enabled: boolean;
  createdAt: number;
  lastConnectedAt?: number;
  /** Round-robin cursor for selection among unknown-quota accounts. */
  lastSelectedAt?: number;
  /**
   * The login its store last named (`CredentialStamp.login`), for a backend
   * that can say: a different one later is a changed login (`onLoginChange`).
   */
  login?: string;
  /**
   * A typed cut-off standing on this account (`noteCutOff`). Absent on a row
   * written before it existed, which is simply no cut-off.
   */
  cutOff?: AccountCutOff;
  /** One model's spent allowances (`./modelHolds`); absent is none, as on an older row. */
  modelHolds?: Record<string, ModelHold>;
  /**
   * Keep going on credits (docs/quota.md): once the allowance is spent, the
   * account keeps serving on its provider's credits. Absent is off, as on a
   * row written before it existed.
   */
  keepGoingOnCredits?: boolean;
  /**
   * Use saved resets on their own (docs/quota.md "Saved resets on their
   * own"): with work waiting on the account's spent Codex allowance,
   * Infinitary may use one of its saved resets without a click. Absent is
   * off, as on a row written before it existed.
   */
  useSavedResets?: boolean;
  /**
   * Use on (`src/shared/accountUseOn.ts`): the projects this account may
   * serve, by id. Absent is All projects, as on a row written before it
   * existed.
   */
  useOn?: string[];
  /**
   * The captain tried a spent allowance anyway (`tryPastSpent`): the
   * account goes by its provider's answers, not its allowance reading,
   * until the provider refuses it again or the store names another login.
   * The client can answer on a login the store does not name, such as a
   * token its launcher passes, and only the provider sees that one.
   */
  goesByAnswers?: boolean;
  /**
   * The attempt to use one of the account's saved Codex resets that Codex
   * has not answered clearly yet (docs/codex-client.md): its key is sent
   * again on the next try, so a lost answer never uses a second reset.
   */
  savedResetAttempt?: { key: string; creditId?: string };
  /**
   * The provider's usage service asked Infinitary to wait until `until`
   * (epoch ms) before reading this account's allowance again, under the
   * login named then: Claude's answer 429 (docs/quota.md, "Claude's wait").
   * Kept on the row so an app restart does not ask inside the wait; a
   * changed login ends it. Absent is no wait, as on an older row.
   */
  quotaWait?: QuotaWait;
  /**
   * The allowance reader the person saved for this account in Settings
   * (docs/quota.md, "An allowance reader"): a command whose output says how
   * much of Claude Code access a hub sets is left. Only their Save writes
   * it. Absent is none, as on an older row.
   */
  allowanceReader?: string;
  /**
   * The spending budget the person set for an account billed by use
   * (docs/quota.md, "A spending budget"). Only their Save writes it; it is
   * read through `accountBudgetSchema`, so a hand-edited one that does not
   * parse is none. Absent is none, as on an older row.
   */
  budget?: AccountBudget;
};

/** A saved allowance wait (`AccountRecord.quotaWait`). */
export type QuotaWait = { until: number; login?: string };

/**
 * A cut-off recorded on an account (the cut-off contract, docs/quota.md
 * "Typed cut-offs"): the class a session observed, when, and the stamp -
 * the login and client it was seen under - so it clears only when a fact
 * changes, never on a timer:
 *
 * - `no_headroom` at `resetsAt`;
 * - `signed_out` when the store's credential is written again (a new
 *   sign-in; a dead login cannot renew itself), names another login, or the
 *   provider accepts that same login again (`noteAccepted`: a good allowance
 *   reading, a turn that succeeded, or the row's Sign in);
 * - `refused` when the store names another login, the client's version
 *   changes, or the captain says "Try Claude again" (`tryAgain`). A live
 *   credential renews itself routinely, so a rewrite alone is not a changed
 *   login for a refusal.
 *
 * A stamp part the note could not see is adopted from the next read that
 * does, never counted as a change.
 */
export type AccountCutOff = {
  class: CutOffClass;
  /** When it was observed, epoch ms. */
  since: number;
  /** When a spent allowance returns, epoch ms (`no_headroom` only). */
  resetsAt?: number;
  /** The refusal asked for usage credits (`refused` only, `CutOff.credits`). */
  credits?: true;
  /**
   * The lowest percent left the sensor read since a spent allowance was
   * observed (`noteCutOff`, then `noteReading`): a later reading that shows
   * more ends the hold early, as after a top-up or a reset the vendor gave
   * back before the one it named.
   */
  leftPercent?: number;
  stamp: CredentialStamp;
};

/** What the sensor showed when a spent allowance was held (`noteCutOff`). */
export type HoldSeen = { leftPercent?: number; creditsLeft?: number };

/**
 * How strict each cut-off's way back is: a refusal clears only on the
 * captain's word or a changed login or client, a lost sign-in also on a
 * rewritten store, a spent allowance at a time. A looser one never replaces
 * a stricter one that stands.
 */
export const CUT_OFF_RANK: Record<CutOffClass, number> = {
  no_headroom: 0,
  signed_out: 1,
  refused: 2,
};

/**
 * A row as read from disk, its cut-off kept only in a shape this build
 * knows. A row from before the field has none, which is no cut-off.
 */
export function withReadableCutOff(account: AccountRecord): AccountRecord {
  const { cutOff, ...rest } = account;
  if (cutOff === undefined) return account;
  const known =
    cutOff !== null &&
    typeof cutOff === "object" &&
    CUT_OFF_CLASSES.includes(cutOff.class) &&
    typeof cutOff.since === "number" &&
    (cutOff.resetsAt === undefined || typeof cutOff.resetsAt === "number") &&
    (cutOff.leftPercent === undefined || typeof cutOff.leftPercent === "number") &&
    (cutOff.credits === undefined || cutOff.credits === true) &&
    cutOff.stamp !== null &&
    typeof cutOff.stamp === "object";
  if (!known) return rest;
  const stamp: CredentialStamp = {};
  for (const part of ["login", "written", "client"] as const) {
    const value = cutOff.stamp[part];
    if (typeof value === "string") stamp[part] = value;
  }
  return { ...rest, cutOff: { ...cutOff, stamp } };
}
