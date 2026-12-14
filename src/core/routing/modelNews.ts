/**
 * The feed's notes on a provider's models changing (docs/model-lists.md):
 * one for a model a read brought in, and one for a listed or kept model a
 * later successful read no longer serves. `provider` is the provider's
 * name as the captain reads it, `slots` the levels the model is used at.
 */
import type { ComputerSignIns } from "@shared/signIns";
import type { Computer } from "../computers/computers";
import type { ServedModels } from "../models/servedModels";
import type { AccountVault } from "../pi/accountVault";
import { accountKey } from "../placed/accountKeys";
import type { ModelSlots, ServedSnapshot } from "./modelSlots";

export function modelAddedLead(provider: string): string {
  return `${provider} added `;
}

/** A model a read brought in: placed in the levels the starter map names, otherwise off. */
export function modelAddedNote(provider: string, id: string, slots: readonly string[]): string {
  return slots.length > 0
    ? `${modelAddedLead(provider)}${id} to ${slots.join(" and ")}.`
    : `${modelAddedLead(provider)}${id} - it stays off until you place it in a slot.`;
}

export function modelGoneLead(provider: string): string {
  return `${provider} no longer serves `;
}

/** A listed or kept model a later successful read no longer serves, by its label or its id. */
export function modelGoneNote(provider: string, model: string, slots: readonly string[]): string {
  return slots.length > 0
    ? `${modelGoneLead(provider)}${model} - it was in ${slots.join(" and ")}.`
    : `${modelGoneLead(provider)}${model}.`;
}

/**
 * Whether an account's list says which models it serves now, so a model it
 * no longer lists has left (docs/model-lists.md): its own successful read,
 * or the catalog of a provider whose accounts have no list of their own to
 * read. One rule for every computer's accounts: the home reads it of its
 * own, and a computer that runs work says it of each of its lists (`read`).
 */
export function listRead(
  served: Pick<ServedModels, "reads" | "read">,
  providerId: string,
  accountId: string,
): boolean {
  return !served.reads(providerId) || served.read(accountId) !== undefined;
}

/**
 * The lists a departure reads of one computer that runs work, from what it
 * last said of its sign-ins: each enabled account's own models, keyed apart
 * from the home's accounts (`accountKey`), and only a list it says it read.
 */
export function reportedSnapshots(deviceId: string, said: ComputerSignIns): ServedSnapshot[] {
  return (said.served ?? []).flatMap((row) => {
    const account = said.accounts.find((entry) => entry.id === row.accountId);
    if (!account?.enabled || row.read !== true) return [];
    const ids = row.models
      .filter((model) => model.provider === account.providerId)
      .map((model) => model.id);
    return [{ accountId: accountKey(deviceId, account.id), providerId: account.providerId, ids }];
  });
}

/**
 * What each computer that runs work last said of its sign-ins, read through
 * the computer port (`ComputerSignInsSide.said`); one that has said nothing
 * since the home started is left out, so none of its lists says a model left.
 */
export async function reportsOf(
  computers: readonly Pick<Computer, "id" | "signIns">[],
): Promise<{ deviceId: string; said: ComputerSignIns }[]> {
  const read = await Promise.all(
    computers.map(async (computer) => {
      const said = await computer.signIns.said().catch(() => null);
      return computer.id !== null && said ? [{ deviceId: computer.id, said: said.signIns }] : [];
    }),
  );
  return read.flat();
}

export type ModelNewsSources = {
  vault: Pick<AccountVault, "availableModelsByAccount">;
  served: Pick<ServedModels, "reads" | "read">;
  /** What each computer that runs work last said of its sign-ins (`reportsOf`), read for departures alike. */
  computers?: readonly { deviceId: string; said: ComputerSignIns }[];
  slots: Pick<ModelSlots, "departures" | "reconcile" | "labelOf">;
  /** The provider's name as the captain reads it. */
  providerName: (providerId: string) => string;
  /** One note on the feed. */
  note: (text: string) => void;
};

/**
 * Seeds never-seen offerings from the starter map and reports live-catalog
 * newcomers - once each, as an ordinary feed line, because a model arriving
 * into a subscription is fleet news the captain should see without a card.
 * A first-time seed for a provider announces nothing. A later arrival is
 * placed when the map names it, otherwise off until the user slots it.
 *
 * It runs on the same beats the availability snapshot moves on: app start,
 * the daily liveness sweep, every quota refresh (which is also when a 4h
 * pi.dev catalog overlay has had a chance to land), after an account is
 * added, and when a computer that runs work reports its sign-ins
 * (`computerReported`).
 */
export function reconcileModelNews(sources: ModelNewsSources): void {
  const { vault, served, slots, providerName, note } = sources;
  // Departures first, from read lists only (`listRead`), the home's own
  // accounts and every computer's that runs work alike.
  const snapshots = [
    ...vault.availableModelsByAccount().flatMap((row) => {
      if (!listRead(served, row.providerId, row.accountId)) return [];
      const ids = row.models
        .filter((model) => model.provider === row.providerId)
        .map((model) => model.id);
      return [{ accountId: row.accountId, providerId: row.providerId, ids }];
    }),
    ...(sources.computers ?? []).flatMap(({ deviceId, said }) => reportedSnapshots(deviceId, said)),
  ];
  for (const notice of slots.departures(snapshots)) {
    const name = providerName(notice.providerId);
    const label = slots.labelOf({ provider: notice.providerId, id: notice.id }) ?? notice.id;
    note(modelGoneNote(name, label, notice.slots));
  }
  for (const notice of slots.reconcile()) {
    const name = providerName(notice.providerId);
    note(modelAddedNote(name, notice.id, notice.slots ?? []));
  }
}
