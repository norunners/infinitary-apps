import type { AccountView } from "@shared/accounts";
import * as m from "@shared/i18n/messages.generated";
import { isOneActiveProvider } from "@shared/providers";
import type { RowView } from "./accountRows";

/**
 * Where an account sits in its provider's one-at-a-time group (design skill
 * `components/core/OneAtATime.prompt.md`): a provider that runs one account
 * at a time and lists two or more accounts in one computer's group draws
 * them joined by a rail, one stop each, the one in use lit. Settings ->
 * Intelligence and the phone's page read the same seats.
 */
export type OneActiveSeat = {
  place: "first" | "middle" | "last";
  inUse: boolean;
  /** The group's account in use, by its label; absent while none is. */
  active?: string;
};

/**
 * How the group's rail crosses a line or panel under a grouped row: on
 * through it to the next row's stop, or, under the last row, not at all
 * while the line still starts where the name does.
 */
export function railUnder(seat: OneActiveSeat | undefined): "through" | "end" | undefined {
  if (!seat) return undefined;
  return seat.place === "last" ? "end" : "through";
}

type Seated = Pick<AccountView, "id" | "providerId" | "label" | "pinned" | "enabled">;

/**
 * Each grouped account's seat, by account id, for one computer's accounts
 * in their listed order; an account of a spread provider, or a lone
 * account, has none. A paused account is never in use, though the pin a
 * computer that cannot read pauses yet still holds may say so.
 */
export function oneActiveSeats(accounts: readonly Seated[]): Map<string, OneActiveSeat> {
  const byProvider = new Map<string, Seated[]>();
  for (const account of accounts) {
    if (!isOneActiveProvider(account.providerId)) continue;
    byProvider.set(account.providerId, [...(byProvider.get(account.providerId) ?? []), account]);
  }
  const seats = new Map<string, OneActiveSeat>();
  for (const group of byProvider.values()) {
    if (group.length < 2) continue;
    const active = group.find((account) => account.pinned && account.enabled);
    group.forEach((account, index) => {
      seats.set(account.id, {
        place: index === 0 ? "first" : index === group.length - 1 ? "last" : "middle",
        inUse: account === active,
        ...(active ? { active: active.label } : {}),
      });
    });
  }
  return seats;
}

/** The words under the group's name on its first row. */
export function oneActiveCaption(seat: OneActiveSeat): string {
  return seat.active === undefined
    ? m.settingsSubscriptionsOneAtATimeNoneActive()
    : m.settingsSubscriptionsOneAtATime();
}

/**
 * Whether a grouped row says "not active" where its verdict goes: its own
 * paused or sign-in line comes first, since it says what to do.
 */
export function saysNotActive(
  seat: OneActiveSeat | undefined,
  view: Pick<RowView, "kind" | "signIn">,
): boolean {
  return (
    seat !== undefined &&
    !seat.inUse &&
    !view.signIn &&
    view.kind !== "paused" &&
    view.kind !== "auth" &&
    view.kind !== "disconnected"
  );
}
