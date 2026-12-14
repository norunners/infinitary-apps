import { asksOwnFolderSignInOn } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { catalogEntry, isOneActiveProvider, keepsOneAccount } from "@shared/providers";
import {
  antigravityAgySignInCard,
  antigravityOwnFolderCard,
  antigravityOwnFolderCardId,
  claudeOwnFolderCard,
  claudeOwnFolderCardId,
  claudeSwitchCard,
  claudeSwitchCardId,
  claudeSwitchChoices,
} from "../orchestrator/hostCards";
import type { OfferAnswers } from "../orchestrator/offerAnswers";

/**
 * The host's two cards about Claude accounts (docs/claude-client.md):
 *
 * - An account connected before each Claude account kept its own Claude
 *   Code folder still runs on the Terminal's login; one card per account
 *   asks for the one sign-in that moves it into a folder of its own, and
 *   goes once it has moved. Access set up for Claude Code has no sign-in,
 *   so it is never asked.
 * - Work on a Claude account whose allowance ran out moves by itself to
 *   another account with room whose Use on allows its project
 *   (`ClaudeRunoutMoves`); work with nowhere to go by itself waits there
 *   until the reset, and when another Claude account its project may use
 *   has allowance, one card offers to move it, and the captain's click is
 *   the move. The card names that account and only the work it may take.
 *   It goes when the account serves again or nothing waits on it.
 *
 * Each is offered once per episode in this process: a card the captain put
 * away is not raised again until its condition ends and comes back. The one
 * exception is the sign-in card: the card is the only way to that sign-in,
 * so a sign-in that leaves the account on the Terminal's login raises it
 * again (`signInEnded`).
 *
 * One runs for each computer, the home and each computer that runs work, by
 * this one rule over that computer's own accounts (`startClaudeAccountCards`):
 * a computer's account is named by its key there (`accountKey`), its cards
 * say where it is, and work never moves to another computer's account.
 */
/**
 * A started task waiting on a spent account, with its project. `stopped`
 * says its lane holds a turn the account stopped or keeps from starting
 * (`CrewFacts.servesTurn`); without it the task is idle there, and the
 * switch card says it only moves along with the click.
 */
export type WaitingTask = { id: string; title: string; project: string | null; stopped?: boolean };

export type ClaudeAccountCardsOptions = {
  /** That computer's own Claude, Antigravity, or one-active accounts, each by its id on the home or its key there. */
  accounts: () => readonly { id: string; label: string; enabled: boolean; providerId?: string }[];
  /**
   * Where the computer is in a card's words ("on Mac mini"); absent for the
   * home, whose cards name no place.
   */
  where?: () => string | undefined;
  /** The organization the account's client last named (`AccountVault.organizationSync`). */
  organization: (accountId: string) => string | undefined;
  /** Whether the account still runs on the Terminal's login (`AccountBinding` `default-login`). */
  onTerminalLogin: (accountId: string) => boolean;
  /** Whether the account runs on access set up for Claude Code rather than a sign-in. */
  onAccess: (accountId: string) => boolean;
  /** Whether a spent allowance cut the account off (`AccountVault.cutOff` `no_headroom`). */
  spent: (accountId: string) => boolean;
  /**
   * That computer's started tasks still bound to the account that do not
   * move by themselves, each with its project.
   */
  waitingOn: (accountId: string) => WaitingTask[];
  /**
   * The account that would take `project`'s work if the captain moved it
   * (`AccountSelector.roomElsewhere`).
   */
  roomElsewhere: (
    fromAccountId: string,
    project: string | null,
    options?: { providerId?: string; includeSelf?: boolean },
  ) => string | undefined;
  /** The active account (pin) of a one-active provider, or undefined when none is active. */
  activeAccount?: (providerId: string) => string | undefined;
  /**
   * Key for a per-provider no-active switch card on this computer (default `providerId`;
   * on a computer that runs work, `accountKeyOn(computer, providerId)`).
   */
  providerCardKey?: (providerId: string) => string;
  /**
   * Waiting tasks still bound to a removed one-active account (or waiting unbound
   * while no account is active), so the switch card still offers an account with room.
   */
  removedWaiting?: () => readonly {
    from: string;
    providerId: string;
    reason?: "removed" | "none_active";
    tasks: WaitingTask[];
  }[];
  cards: {
    raiseHostCard: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => unknown;
    withdrawHostCard: (id: string, reason: string) => void;
  };
  /** Persistent offer-decline record at the home (`OfferAnswers`, INF-9313 part 2). */
  offerAnswers?: Pick<OfferAnswers, "isDeclined" | "clear">;
  /**
   * What that computer's start did when it moved its saved Antigravity setup
   * onto one account (`AntigravityMoved`), its removed accounts by key, with
   * the computer's id for a computer that runs work; absent, nothing moved.
   */
  antigravityMoved?: () =>
    | { label: string; removed: readonly string[]; at: number; computer: string | null }
    | undefined;
};

export class ClaudeAccountCards {
  /** Account id -> providerId (`ANTIGRAVITY_PROVIDER_ID` or Claude) for each raised own-folder card. */
  private readonly askedToMove = new Map<string, string>();
  /** Antigravity accounts whose own-folder card an earlier version may have left up, already taken down. */
  private readonly ownFolderCleared = new Set<string>();
  /** When the Antigravity move this card rule last said was made (`AntigravityMoved.at`). */
  private movedAt: number | undefined;
  /** Each offered account's offer as raised (`offerKey`), so a changed one is raised again. */
  private readonly offered = new Map<string, string>();
  /** One switch card per one-active provider while no account of that provider is active. */
  private readonly providerOffers = new Map<string, { cardKey: string; offer: string }>();

  constructor(private readonly options: ClaudeAccountCardsOptions) {}

  /** Raise or withdraw each card as the accounts stand now. */
  sync(): void {
    const accounts = this.options.accounts();
    const where = this.options.where?.();
    const label = (id: string) => accounts.find((account) => account.id === id)?.label ?? id;
    const removedGroups = this.options.removedWaiting?.() ?? [];
    const noneActiveProviders = new Set<string>();
    if (this.options.activeAccount !== undefined) {
      for (const account of accounts) {
        if (
          account.providerId &&
          isOneActiveProvider(account.providerId) &&
          this.options.activeAccount(account.providerId) === undefined
        ) {
          noneActiveProviders.add(account.providerId);
        }
      }
      for (const group of removedGroups) {
        if (
          isOneActiveProvider(group.providerId) &&
          this.options.activeAccount(group.providerId) === undefined
        ) {
          noneActiveProviders.add(group.providerId);
        }
      }
    }
    this.syncAntigravityMoved(where);
    for (const account of accounts) {
      const isAntigravity = account.providerId === ANTIGRAVITY_PROVIDER_ID;
      if (
        isAntigravity &&
        keepsOneAccount(ANTIGRAVITY_PROVIDER_ID) &&
        !this.ownFolderCleared.has(account.id)
      ) {
        this.ownFolderCleared.add(account.id);
        this.options.cards.withdrawHostCard(
          antigravityOwnFolderCardId(account.id),
          m.cardAntigravityAgySignInTitle(),
        );
      }
      const legacy = this.asksToMove(account);
      if (legacy && !this.askedToMove.has(account.id)) {
        this.askedToMove.set(account.id, account.providerId ?? "");
        if (isAntigravity) {
          this.options.cards.raiseHostCard(
            antigravityOwnFolderCard({
              accountId: account.id,
              label: account.label,
              ...(where !== undefined ? { where } : {}),
            }),
          );
        } else {
          const organization = this.options.organization(account.id);
          this.options.cards.raiseHostCard(
            claudeOwnFolderCard({
              accountId: account.id,
              label: account.label,
              ...(organization ? { organization } : {}),
              ...(where !== undefined ? { where } : {}),
            }),
          );
        }
      } else if (!legacy && this.askedToMove.delete(account.id)) {
        this.options.cards.withdrawHostCard(
          isAntigravity
            ? antigravityOwnFolderCardId(account.id)
            : claudeOwnFolderCardId(account.id),
          isAntigravity ? m.cardAntigravityOwnFolderMoved() : m.cardClaudeOwnFolderMoved(),
        );
      }
      if (account.providerId && noneActiveProviders.has(account.providerId)) {
        if (this.offered.delete(account.id))
          this.options.cards.withdrawHostCard(
            claudeSwitchCardId(account.id),
            m.cardClaudeSwitchNothingWaits(),
          );
        continue;
      }
      this.syncSwitch(account.id, account.enabled, label, where, account.providerId);
    }
    for (const providerId of noneActiveProviders) {
      this.syncNoActiveProviderSwitch(providerId, accounts, removedGroups, label, where);
    }
    for (const [providerId, raised] of [...this.providerOffers]) {
      if (noneActiveProviders.has(providerId)) continue;
      this.providerOffers.delete(providerId);
      this.options.cards.withdrawHostCard(
        claudeSwitchCardId(raised.cardKey),
        m.cardClaudeSwitchNothingWaits(),
      );
    }
    const activeRemovedIds = new Set<string>();
    for (const group of removedGroups) {
      if (!isOneActiveProvider(group.providerId) || group.tasks.length === 0) continue;
      if (noneActiveProviders.has(group.providerId)) continue;
      activeRemovedIds.add(group.from);
      this.syncRemovedSwitch(group.from, group.providerId, group.tasks, label, where);
    }
    // An account removed since takes its cards with it, unless waiting tasks
    // on a removed one-active account keep a switch offer up.
    for (const [id, providerId] of [...this.askedToMove.entries()]) {
      if (accounts.some((account) => account.id === id)) continue;
      this.askedToMove.delete(id);
      this.options.cards.withdrawHostCard(
        providerId === ANTIGRAVITY_PROVIDER_ID
          ? antigravityOwnFolderCardId(id)
          : claudeOwnFolderCardId(id),
        m.cardClaudeAccountRemoved(),
      );
    }
    for (const id of [...this.offered.keys()]) {
      if (accounts.some((account) => account.id === id) || activeRemovedIds.has(id)) continue;
      this.offered.delete(id);
      this.options.offerAnswers?.clear("claude-switch", id);
      this.options.cards.withdrawHostCard(claudeSwitchCardId(id), m.cardClaudeAccountRemoved());
    }
  }

  /** The computer left the home: every card it raised goes with it. */
  withdrawAll(): void {
    for (const [id, providerId] of this.askedToMove.entries())
      this.options.cards.withdrawHostCard(
        providerId === ANTIGRAVITY_PROVIDER_ID
          ? antigravityOwnFolderCardId(id)
          : claudeOwnFolderCardId(id),
        m.cardClaudeAccountRemoved(),
      );
    for (const id of this.offered.keys())
      this.options.cards.withdrawHostCard(claudeSwitchCardId(id), m.cardClaudeAccountRemoved());
    for (const raised of this.providerOffers.values())
      this.options.cards.withdrawHostCard(
        claudeSwitchCardId(raised.cardKey),
        m.cardClaudeAccountRemoved(),
      );
    this.askedToMove.clear();
    this.offered.clear();
    this.providerOffers.clear();
  }

  /**
   * A sign-in of the account ended, done or not. One that left it on the
   * Terminal's login - refused as another account, cancelled, timed out -
   * asks again: the card's click answered it, and nothing else offers that
   * sign-in. One that moved it takes its card down.
   */
  signInEnded(accountId: string): void {
    const account = this.options.accounts().find((entry) => entry.id === accountId);
    if (account && this.asksToMove(account)) this.askedToMove.delete(accountId);
    this.sync();
  }

  /**
   * One card for each start that moved the computer's saved Antigravity setup
   * onto one account (docs/antigravity-client.md, "One account on agy's own
   * sign-in"); an own-folder card an earlier version raised for an account
   * the move removed comes down with it.
   */
  private syncAntigravityMoved(where: string | undefined): void {
    const moved = this.options.antigravityMoved?.();
    if (!moved || moved.at === this.movedAt) return;
    this.movedAt = moved.at;
    for (const id of moved.removed)
      this.options.cards.withdrawHostCard(
        antigravityOwnFolderCardId(id),
        m.cardAntigravityAgySignInTitle(),
      );
    this.options.cards.raiseHostCard(
      antigravityAgySignInCard({
        label: moved.label,
        removedAny: moved.removed.length > 0,
        ...(moved.computer !== null && where !== undefined
          ? { there: { computer: moved.computer, where } }
          : {}),
      }),
    );
  }

  private asksToMove(account: { id: string; enabled: boolean }): boolean {
    return asksOwnFolderSignInOn({
      enabled: account.enabled,
      onTerminalLogin: this.options.onTerminalLogin(account.id),
      onAccess: this.options.onAccess(account.id),
    });
  }

  private syncSwitch(
    from: string,
    enabled: boolean,
    label: (id: string) => string,
    where: string | undefined,
    providerId?: string,
  ): void {
    const oneActive = providerId !== undefined && isOneActiveProvider(providerId);
    const isSpent = this.options.spent(from);
    // A Keep waiting no holds until that account's allowance answers again (INF-9313 part 2).
    if (!isSpent) this.options.offerAnswers?.clear("claude-switch", from);
    // For a one-active provider with an active account (no-active providers are
    // handled by syncNoActiveProviderSwitch), a spent or paused account with
    // waiting work offers another account; a signed-out active account keeps its Sign in card.
    const needsSwitch = oneActive ? isSpent || !enabled : enabled && isSpent;
    const waiting = needsSwitch ? this.options.waitingOn(from) : [];
    if (waiting.length === 0) {
      if (this.offered.delete(from))
        this.options.cards.withdrawHostCard(
          claudeSwitchCardId(from),
          m.cardClaudeSwitchNothingWaits(),
        );
      return;
    }
    const reason: "spent" | "paused" = !enabled ? "paused" : "spent";
    const offer = switchOffer(waiting, (project) =>
      this.options.roomElsewhere(from, project, oneActive ? { providerId } : undefined),
    );
    const raised = this.offered.get(from);
    if (!offer) {
      // The account it offered has no room for this work now: the offer is withdrawn.
      if (raised !== undefined && this.offered.delete(from))
        this.options.cards.withdrawHostCard(
          claudeSwitchCardId(from),
          m.cardClaudeSwitchNothingWaits(),
        );
      return;
    }
    const choices = claudeSwitchChoices(
      offer.to,
      offer.tasks.map((task) => task.id),
    );
    if (this.options.offerAnswers?.isDeclined("claude-switch", from, choices)) return;
    const key = offerKey(offer, reason);
    if (raised === key) return;
    this.offered.set(from, key);
    this.options.cards.raiseHostCard(
      claudeSwitchCard({
        from: { id: from, label: label(from) },
        to: { id: offer.to, label: label(offer.to) },
        tasks: offer.tasks,
        ...(where !== undefined ? { where } : {}),
        ...(oneActive && providerId
          ? { oneActive: { providerName: catalogEntry(providerId)?.name ?? providerId, reason } }
          : {}),
      }),
    );
  }

  /**
   * Raises at most one switch card per one-active provider while no account of
   * that provider is active, merging waiting tasks bound to existing accounts,
   * bound to removed accounts, and unbound waiting tasks.
   */
  private syncNoActiveProviderSwitch(
    providerId: string,
    accounts: readonly { id: string; label: string; enabled: boolean; providerId?: string }[],
    removedGroups: readonly {
      from: string;
      providerId: string;
      reason?: "removed" | "none_active";
      tasks: WaitingTask[];
    }[],
    label: (id: string) => string,
    where: string | undefined,
  ): void {
    const cardKey = this.options.providerCardKey?.(providerId) ?? providerId;
    const providerName = catalogEntry(providerId)?.name ?? providerId;
    const seen = new Set<string>();
    const waiting: WaitingTask[] = [];
    const boundByTask = new Map<string, string | undefined>();
    const pausedSources = new Set<string>();
    const removedSources = new Set<string>();
    let hasOtherSource = false;

    for (const account of accounts) {
      if (account.providerId !== providerId) continue;
      for (const task of this.options.waitingOn(account.id)) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        waiting.push(task);
        boundByTask.set(task.id, account.id);
        if (!account.enabled) pausedSources.add(account.id);
        else hasOtherSource = true;
      }
    }
    for (const group of removedGroups) {
      if (group.providerId !== providerId) continue;
      for (const task of group.tasks) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        waiting.push(task);
        if ((group.reason ?? "removed") === "removed") {
          boundByTask.set(task.id, group.from);
          removedSources.add(group.from);
        } else {
          boundByTask.set(task.id, undefined);
          hasOtherSource = true;
        }
      }
    }
    const withdraw = () => {
      const raised = this.providerOffers.get(providerId);
      if (raised && this.providerOffers.delete(providerId)) {
        this.options.cards.withdrawHostCard(
          claudeSwitchCardId(raised.cardKey),
          m.cardClaudeSwitchNothingWaits(),
        );
      }
    };
    if (waiting.length === 0) {
      withdraw();
      return;
    }
    const singlePaused =
      !hasOtherSource && removedSources.size === 0 && pausedSources.size === 1
        ? [...pausedSources][0]
        : undefined;
    const onlyRemoved = !hasOtherSource && pausedSources.size === 0 && removedSources.size > 0;
    const reason: "paused" | "removed" | "none_active" = singlePaused
      ? "paused"
      : onlyRemoved
        ? "removed"
        : "none_active";
    const fromId = singlePaused ?? [...removedSources][0] ?? cardKey;
    const fromLabel = singlePaused ? label(singlePaused) : providerName;
    const offer = switchOffer(waiting, (project) =>
      this.options.roomElsewhere(fromId, project, { providerId, includeSelf: true }),
    );
    if (!offer) {
      withdraw();
      return;
    }
    const selfOffer = offer.tasks.every((task) => boundByTask.get(task.id) === offer.to);
    const key = offerKey(offer, reason, selfOffer);
    if (this.providerOffers.get(providerId)?.offer === key) return;
    this.providerOffers.set(providerId, { cardKey, offer: key });
    this.options.cards.raiseHostCard(
      claudeSwitchCard({
        cardId: claudeSwitchCardId(cardKey),
        from: { id: fromId, label: fromLabel },
        to: { id: offer.to, label: label(offer.to) },
        tasks: offer.tasks,
        ...(where !== undefined ? { where } : {}),
        oneActive: { providerName, reason, selfOffer },
      }),
    );
  }

  private syncRemovedSwitch(
    from: string,
    providerId: string,
    waiting: readonly WaitingTask[],
    label: (id: string) => string,
    where: string | undefined,
  ): void {
    const offer = switchOffer(waiting, (project) =>
      this.options.roomElsewhere(from, project, { providerId, includeSelf: true }),
    );
    const raised = this.offered.get(from);
    if (!offer) {
      if (raised !== undefined && this.offered.delete(from))
        this.options.cards.withdrawHostCard(
          claudeSwitchCardId(from),
          m.cardClaudeSwitchNothingWaits(),
        );
      return;
    }
    const key = offerKey(offer, "removed");
    if (raised === key) return;
    this.offered.set(from, key);
    this.options.cards.raiseHostCard(
      claudeSwitchCard({
        from: { id: from, label: label(from) },
        to: { id: offer.to, label: label(offer.to) },
        tasks: offer.tasks,
        ...(where !== undefined ? { where } : {}),
        oneActive: {
          providerName: catalogEntry(providerId)?.name ?? providerId,
          reason: "removed",
        },
      }),
    );
  }
}

/**
 * The account the switch card offers, and the work it names: each waiting
 * task's project reads its own account with room (`roomElsewhere`), and the
 * card offers the one that takes the most of the work, naming only that.
 * Ties go to the first task's account. Undefined when no project's work
 * has room anywhere.
 */
export function switchOffer(
  waiting: readonly WaitingTask[],
  roomFor: (project: string | null) => string | undefined,
): SwitchOffer | undefined {
  const byAccount = new Map<string, WaitingTask[]>();
  const read = new Map<string | null, string | undefined>();
  for (const task of waiting) {
    if (!read.has(task.project)) read.set(task.project, roomFor(task.project));
    const to = read.get(task.project);
    if (to !== undefined) byAccount.set(to, [...(byAccount.get(to) ?? []), task]);
  }
  let best: SwitchOffer | undefined;
  for (const [to, tasks] of byAccount)
    if (!best || tasks.length > best.tasks.length) best = { to, tasks };
  return best;
}

/** What a switch card offers: the account, and the work its click moves. */
export type SwitchOffer = { to: string; tasks: WaitingTask[] };

/**
 * An offer as raised: a card whose account, work or reason changed since is
 * raised again, so its click never moves work it does not name and its words
 * always match why the work waits.
 */
export function offerKey(
  offer: SwitchOffer,
  reason: "spent" | "paused" | "removed" | "none_active",
  selfOffer = false,
): string {
  return `${reason}:${selfOffer ? "self" : "move"}:${offer.to}:${offer.tasks.map((task) => `${task.id}${task.stopped ? "!" : ""}`).join(",")}`;
}
