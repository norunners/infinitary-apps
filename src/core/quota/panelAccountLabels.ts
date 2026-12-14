import * as m from "@shared/i18n/messages.generated";
import type { PanelSignInName } from "@shared/panelSignIns";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type QuotaProviderView, type QuotaSnapshotView, servedProviderOf } from "@shared/quota";

/**
 * What a panel, a card and the published views call each account
 * (`QuotaProviderView.panelAccountLabel`; docs/personal-panels.md, "The
 * app's own data: the reads a panel declares"). The vault renames a Claude account to the email its
 * client reports on every read (`AccountVault.noteCredentialRead`), so a
 * Claude row is named by its place among the vault's Claude accounts, in the
 * order Settings lists them, paused ones counted: the second stays
 * "Account 2" while the first is paused. Every other row keeps its
 * `accountLabel`, the name the person gave or kept. A Claude row whose
 * account the vault no longer lists gets no name rather than its email.
 */
export function stampPanelAccountLabels(
  snapshot: QuotaSnapshotView,
  claudeAccountIds: readonly string[],
): QuotaSnapshotView {
  return {
    ...snapshot,
    providers: snapshot.providers.map((row) => stampRow(row, claudeAccountIds)),
  };
}

function stampRow(row: QuotaProviderView, claudeAccountIds: readonly string[]): QuotaProviderView {
  const { panelAccountLabel: _was, ...rest } = row;
  if (servedProviderOf(row.provider) !== CLAUDE_PROVIDER_ID) {
    return row.accountLabel === undefined ? rest : { ...rest, panelAccountLabel: row.accountLabel };
  }
  const place = row.accountId === undefined ? -1 : claudeAccountIds.indexOf(row.accountId);
  if (place < 0) return rest;
  return { ...rest, panelAccountLabel: placeName(place) };
}

function placeName(place: number): string {
  return m.accountsPanelPlace({ number: String(place + 1) });
}

/** A Claude account as a vault lists it: its label, and the email its client last reported. */
type ClaudeSignIn = { label: string; identity?: string | undefined };

/**
 * The name each Claude sign-in email goes by in the published views' lines
 * (`QuotaSnapshotView.panelSignInNames`): the vault's label and the email its
 * client reports both name an account, and a line says either. This computer's
 * accounts take the names their quota rows take, by place; the accounts of
 * computers that run work, then the sign-ins `earlier` named that neither
 * lists now (a removed account, a computer that has not said its sign-ins
 * since the home started), take the places after them, so an old line about
 * an account no longer listed still names it, and no name stands for two
 * accounts. A sign-in is a string holding "@": the vault's own words for a
 * Claude account it has no email for ("Personal", "Account #2") are no one's.
 */
export function panelSignInNames(
  here: readonly ClaudeSignIn[],
  there: readonly ClaudeSignIn[],
  earlier: readonly PanelSignInName[] = [],
): PanelSignInName[] {
  const named = new Map<string, PanelSignInName>();
  const nameOf = (signIn: string) => named.get(signIn.toLowerCase())?.name;
  const name = (signIns: readonly string[], as: string) => {
    for (const signIn of signIns)
      if (nameOf(signIn) === undefined) named.set(signIn.toLowerCase(), { signIn, name: as });
  };
  here.forEach((account, place) => {
    name(signInsOf(account), placeName(place));
  });
  const earlierAccounts = new Map<string, string[]>();
  for (const entry of earlier)
    earlierAccounts.set(entry.name, [...(earlierAccounts.get(entry.name) ?? []), entry.signIn]);
  let next = here.length;
  for (const signIns of [...there.map(signInsOf), ...earlierAccounts.values()]) {
    if (signIns.every((signIn) => nameOf(signIn) !== undefined)) continue;
    const known = signIns.map(nameOf).find((found) => found !== undefined);
    name(signIns, known ?? placeName(next++));
  }
  return [...named.values()];
}

function signInsOf(account: ClaudeSignIn): string[] {
  return [account.label, account.identity ?? ""].filter((text) => text.includes("@"));
}
