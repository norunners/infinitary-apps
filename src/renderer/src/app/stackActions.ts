import { type Card, onStage } from "@shared/cards";
import { type CardIntent, cardEvidence, foldCards } from "@shared/intents";
import type { PanelCardEmit, StoreValue } from "@shared/personal/contracts";
import {
  DEFAULT_PANEL_CARD_HEIGHT,
  DEFAULT_PANEL_CARD_WIDTH,
  PANEL_OPEN_CARDS_MAX,
} from "@shared/plugins/panelCards";
import { dockedCardOf } from "../cards/browserRequest";
import {
  forgetReadingPlace,
  pastReadingPlaceId,
  recordReadingPlaceId,
  retainCardReadingPlaces,
} from "../cards/cardReadingPlace";
import { requestCharacterNotice } from "../character/emoteSignal";
import { changesOff } from "../devices/viewWords";
import { leaveCard } from "./cardActions";
import { readCardsAgain } from "./cardsReadAgain";
import { forgetConversationVisit } from "./conversationVisit";
import { pressesSoFar } from "./presses";
import { focusHoldsBack, heldProjectFocus } from "./projectFocus";
import {
  type BrowserViewFrom,
  type CenterView,
  type ConversationEntry,
  type ConversationView,
  centerView,
  conversationShown,
  departureIndex,
  type EntryFrom,
  heldEntryId,
  indexKeeping,
  isHeldEntry,
  isPanelCard,
  isTaskTab,
  LIST_LEAST,
  listRests,
  type NewPass,
  NO_NEW_PASS,
  newCardIndex,
  newPassAfter,
  newPassDrawn,
  type OpenRecord,
  type PanelCardEntry,
  pagedIndex,
  panelCardEntryId,
  patchPanelCard,
  type RecordView,
  reconcileStack,
  returnedConversation,
  type StackEntry,
  shownEntry,
  sideBySide,
  stackEntry,
  stackOf,
  withoutKey,
  withoutShown,
} from "./stack";
import { columnChange, conversationOnScreen } from "./stage/viewColumns";
import { noteCardPress } from "./stageCleared";
import type { ShellGet, ShellSet, ShellState } from "./store";
import { typingInShownCard } from "./typingInCard";

/**
 * How the stage last changed its view, stamped by the action that changed
 * it (docs/renderer.md, "The center views"): a slide by the views' row
 * order for the switch, its keys, the strip and Esc out of the
 * conversation; Depth for an entry a tile opened and its return. A view
 * changed by no stamped action, such as a card leaving, cuts.
 */
export type ViewMove = { seq: number; to: CenterView; motion: "slide" | "depth" };

export type BrowserPageFocus = {
  taskId: string;
  session: string;
  generation: number;
  presses: number;
};

/** The stack's state in the store and the actions that move it (./stack.ts is its pure model). */
export type StackSlice = {
  cards: Card[];
  /** Open shell-held records, newest opened first (one per task). */
  records: OpenRecord[];
  cardIndex: number;
  /** A task or record pointed at a card: focus the new visit once its body is ready. */
  cardFocusRequest: number;
  cardFocusTarget: string | null;
  /** The captain's presses counted when the pointing began: one begun since keeps focus where it is. */
  cardFocusPresses: number;
  /**
   * The browser a request card's open-browser click handed the captain
   * (docs/task-browser.md, "Asking for help"), with the presses counted when
   * the click began: its view puts the window's focus on the page once the
   * captain holds it, unless a press began since, which decides where focus goes.
   */
  browserPageFocus: BrowserPageFocus | null;
  /** Current-update news from the owner, with local marks only for legacy or shell-held entries. */
  unreadCardIds: string[];
  /** Cards the project focus holds back off the stack (docs/project-focus.md "The card stack"). */
  heldBackCardIds: string[];
  /** Held-back cards the captain pointed at: on the stack while the focus they were pointed under holds. */
  letThroughCardIds: string[];
  /** The focus `letThroughCardIds` were pointed under. */
  letThroughFocus: string | null;
  /** False until the first cards snapshot restores its unread cards without a notice pulse. */
  cardsSeeded: boolean;
  /**
   * The captain's drag on a card's edge, in px, by card: it holds while the
   * card is up and through its revisions, and goes with the card. Shell
   * state only - never a setting, never on the row.
   */
  cardDrags: Record<string, number>;
  /**
   * In the list view, whether an entry is open in front of the list
   * (docs/renderer.md, "The list view"): window memory, read only there.
   */
  listOpen: boolean;
  /** Shows the list again in front of the entry open over it, which stays its lit row. */
  showList: () => void;
  /**
   * The conversation while it is open (docs/composer.md "The conversation"),
   * a view of the stage of its own: window memory, never saved.
   */
  conversation: ConversationEntry | null;
  /** The stage's last stamped change of view (`ViewMove`). */
  viewMove: ViewMove;
  /**
   * How many views stand side by side now (`ColumnBand`): written by the
   * card layer alone, from the stage's width and the Appearance switch.
   */
  viewBand: 1 | 2 | 3;
  /**
   * How far the card's column stands right of the stage's centre side by
   * side, in px (0 in one view), written by the card layer alone: the main
   * message and its strip stand under the card's column, as the pager does.
   */
  cardColumnShift: number;
  /** The column last asked to take the keyboard (`focusColumn`), for the card layer to focus. */
  columnFocus: { view: CenterView; seq: number };
  /**
   * Side by side, puts the keyboard in one view's column (docs/keyboard.md,
   * "Side-by-side views"), first opening the conversation where it is not on
   * screen, or closing it where the list it stands in place of is asked for.
   * Returns whether a column took it; one view returns false.
   */
  focusColumn: (view: CenterView) => boolean;
  /**
   * Shows one of the stage's views as its segment of the switch does
   * (docs/renderer.md, "The center views"), sliding by their row order.
   */
  showView: (view: CenterView) => void;
  /**
   * Shows the conversation again over the entry one of its tiles opened,
   * at the view and place it kept; a past card it opened closes.
   */
  returnToConversation: () => void;
  /** Lights a row of the list without opening it or marking it seen. */
  lightListRow: (index: number) => void;
  /** Opens a row of the list: its entry comes forward in front of the list. */
  openListRow: (index: number) => void;
  /**
   * Opens or focuses one task's front stack entry, from the card `from`
   * names when it was the card's key or its Show Info (docs/task-card-tabs.md,
   * "From a card"), showing the record's `view`: Info, unless its Cards or
   * Activity tab was chosen (INF-2261).
   */
  openRecord: (taskId: string, from?: EntryFrom, view?: RecordView) => void;
  /**
   * Opens or focuses a closed card's front stack entry, read-only (FI3-579),
   * from the entry `from` names, which Hide returns to while it is up.
   */
  openPastCard: (cardId: string, from?: EntryFrom) => void;
  /**
   * Shows the conversation (docs/composer.md "The conversation"), at its
   * newest round, with `at: "older"` at the older round the strip shows,
   * or with `round` at that round's id, which it outlines for a moment.
   * Opening it tells the Firstmate nothing.
   */
  openConversation: (entry?: ConversationEntry) => void;
  /** Closes the conversation: the view it stood over shows again. */
  closeConversation: () => void;
  /**
   * Keeps which view the conversation shows, so a card opened from it
   * returns to that view; the round it opened at is spent.
   */
  setConversationView: (view: ConversationView) => void;
  /**
   * Opens a card the conversation lists in front of it: a live one is
   * shown on the stack, a closed one, or one the stack does not show, as a
   * past card. Its Esc, Hide or leaving brings the conversation back.
   */
  openCardFromConversation: (cardId: string) => void;
  /**
   * Opens or focuses one task's browser view at the front (docs/task-browser.md),
   * from a card's live attachment when `from` names it ("From a card").
   */
  openBrowserView: (taskId: string, from?: EntryFrom | BrowserViewFrom) => void;
  /** Closes one task's browser view wherever it sits; its browser keeps running. */
  closeBrowserView: (taskId: string) => void;
  /**
   * Opens or focuses one task's Crewmate tab at the front, in place of its
   * record or browser view (docs/task-card-tabs.md, "The Crewmate tab"),
   * from the card `from` names when it was the card's Show Crewmate.
   */
  openCrewmateView: (taskId: string, from?: EntryFrom) => void;
  /** Closes one task's Crewmate tab wherever it sits; its crewmate is never told. */
  closeCrewmateView: (taskId: string) => void;
  /**
   * Puts one of a panel's cards up, or revises the open one with its id
   * (docs/ui-plugins.md, "A panel's cards"), and answers its id. From the
   * captain's own click or key (`front`) it comes to the front; otherwise
   * it waits behind the entry he is reading, marked new. Throws, with the
   * reason, past the panel's bound of open cards.
   */
  emitPanelCard: (panel: string, card: PanelCardEmit, front: boolean) => string;
  /** Takes one of a panel's cards off the stack wherever it sits. */
  closePanelCard: (panel: string, id: string) => void;
  /** Keeps one of `panel`'s open cards' place on its entry; an id that is not open keeps nothing. */
  keepPanelCard: (panel: string, id: string, kept: StoreValue) => void;
  /** Aims the turn while one of `panel`'s open cards is shown; an id that is not open aims nothing. */
  aimPanelCard: (panel: string, id: string, taskId: string | null) => void;
  /** Takes every card of a panel off the stack: it was removed, or the panels went off. */
  closePanelCards: (panel: string) => void;
  /** Hide or Esc: closes the conversation, or the shown record, past card, browser view, Crewmate tab or panel card, if one is shown. */
  closeRecord: () => void;
  /** Closes one held view wherever it sits, as its own Hide does; the shown entry stays shown unless it was that view. */
  closeHeldEntry: (entryId: string) => void;
  /** Closes one task's record wherever it sits; the shown entry stays shown. */
  closeTaskRecord: (taskId: string) => void;
  /** Closes one past card wherever it sits; the shown entry stays shown. */
  closePastCard: (cardId: string) => void;
  /**
   * Brings a stacked card to the front; false when it is not on the stack.
   * It takes focus once it appears unless the captain began a press since
   * `since`, his presses counted when the pointing began (app/presses.ts):
   * by default, now.
   */
  focusCard: (cardId: string, since?: number) => boolean;
  /**
   * Applies a cards list: the owner's (the default), whose evidence settles
   * the window's seen intents, or the window's own drawn list again.
   */
  applyCards: (cards: Card[], from?: "owner" | "window") => void;
  /**
   * The updates this window reported seen and the owner has not shown seen
   * yet (INF-4541, the intent table's `seen`): drawn read at once, so "N new"
   * and the arrows' dots skip them before the owner's mark comes back.
   * Window memory only.
   */
  seenIntents: SeenIntent[];
  /** The owner's last cards list, which the seen intents are drawn over (the phone's synced cards). */
  ownedCards: Card[];
  /** The window reports this drawn update seen: it reads at once. Returns the intent to take back on a refusal. */
  seeUpdate: (card: {
    id: string;
    lifecycleId: string;
    currentUpdateId: string;
  }) => SeenIntent | undefined;
  /** The owner did not take a sighting: its card reads as the owner says again. */
  unseeUpdate: (intent: SeenIntent) => void;
  /** The captain dragged a card's edge; null returns it to the width the host decided. */
  dragCard: (cardId: string, width: number | null) => void;
  /** Holds back, or lets back, the cards the project focus names as it moves (docs/project-focus.md). */
  applyHold: () => void;
  /**
   * Cards this window just put aside all at once, drawn put aside until the
   * owner's snapshot says so, so the stage drops once rather than card by
   * card (INF-4002). Window memory only.
   */
  goingAsideCardIds: string[];
  /**
   * Put every card aside (INF-4002): every entry on the stack gets what its
   * own minus does - a card is put aside or, ended, closed, and a held view
   * hides - in one move. Cards the project focus holds back stay as they are.
   */
  putEveryCardAside: () => void;
  /** Brings back every card put aside that the project focus lets through (INF-4002). */
  bringBackEveryCard: () => void;
  /** The pager's arrows, going round past either end (INF-4541). */
  prevCard: () => void;
  nextCard: () => void;
  /** "N new": shows the first new card in the pager's order besides the shown one (INF-4541). */
  showNewCard: (visibleId?: string) => void;
  /** What "N new" remembers of the cards still new (`newCardIndex`). Window memory only. */
  newPass: NewPass;
  /** The shown entry's body drew at rest, so "N new" never comes back to it (`newCardIndex`). */
  noteNewDrawn: (entry: StackEntry) => void;
};

/** A seen intent of the shared intent table (`src/shared/intents.ts`). */
export type SeenIntent = Extract<CardIntent, { kind: "seen" }>;

/**
 * One arrow step `dir` from the shown entry, going round past either end
 * (INF-4541). The pager counts the stack alone: from the conversation it
 * steps to the stack, at the entry it held.
 */
function pageTo(s: ShellState, dir: 1 | -1): Partial<ShellState> {
  const count = stackOf(s).length;
  const at = Math.min(Math.max(0, s.cardIndex), count - 1);
  if (conversationShown(s)) {
    forgetConversationVisit();
    return {
      conversation: null,
      cardIndex: at,
      listOpen: true,
      unreadCardIds: withoutShown(s, at),
      viewMove: moveTo(s, "stack", "slide"),
    };
  }
  const cardIndex = pagedIndex(at, count, dir);
  return { cardIndex, unreadCardIds: withoutShown(s, cardIndex) };
}

/** Brings a card put aside back, then `then`: the shared owner accepts the restore before this window shows it. */
function restoreCard(get: ShellGet, set: ShellSet, cardId: string, then: () => void): void {
  void window.infinitary.cards
    .minimize(cardId, false)
    .then(() => readCardsAgain(get))
    .then(then)
    .catch((error: unknown) => {
      set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: String(error) } }));
    });
}

/** The stamp for a change of view the next draw plays (`ViewMove`). */
export function moveTo(
  s: Pick<ShellState, "viewMove">,
  to: CenterView,
  motion: ViewMove["motion"],
): ViewMove {
  return { seq: s.viewMove.seq + 1, to, motion };
}

/**
 * The conversation closed: the stage shows the view it stood over, whose
 * shown entry is seen unless the list rests (`listRests`).
 */
function withoutConversation(s: ShellState): Partial<ShellState> {
  const after = { ...s, conversation: null };
  return {
    conversation: null,
    unreadCardIds: listRests(after) ? s.unreadCardIds : withoutShown(after, s.cardIndex),
    viewMove: moveTo(s, centerView(after), "slide"),
  };
}

/** The cards the captain let through, while the focus they were pointed under still holds. */
function letThroughUnder(s: Pick<ShellState, "letThroughCardIds" | "letThroughFocus">): string[] {
  return s.letThroughFocus === heldProjectFocus() || s.letThroughCardIds.length === 0
    ? s.letThroughCardIds
    : [];
}

/** What the project focus holds back now: its other projects' cards, short of those let through. */
function holdOf(
  s: Pick<ShellState, "letThroughCardIds" | "letThroughFocus">,
): (card: Card) => boolean {
  const letThrough = letThroughUnder(s);
  return (card) => !letThrough.includes(card.id) && focusHoldsBack(card);
}

/** Puts `held` at the front of the stack, shown, in place of the records `replaces` names. */
function toFront(
  s: Pick<ShellState, "records" | "conversation" | "listOpen" | "viewMove">,
  held: OpenRecord,
  replaces: (record: OpenRecord) => boolean,
): Pick<ShellState, "records" | "cardIndex" | "listOpen" | "conversation" | "viewMove"> {
  const conversation = s.conversation;
  const covering = conversation != null && conversation.opened === undefined;
  const replacingOpener =
    conversation?.opened !== undefined &&
    s.records.some((record) => heldEntryId(record) === conversation.opened && replaces(record));
  return {
    records: [held, ...s.records.filter((record) => !replaces(record))],
    cardIndex: 0,
    // In the list view a view comes forward in front of the list.
    listOpen: true,
    // Closing the held entry (or its replacement tab) resumes the same reading visit.
    conversation:
      conversation && (covering || replacingOpener)
        ? {
            ...conversation,
            opened: heldEntryId(held),
            listOpen: covering ? s.listOpen : conversation.listOpen,
          }
        : conversation,
    viewMove: covering ? moveTo(s, "stack", "depth") : s.viewMove,
  };
}

/**
 * Takes shell-held entries (a task record, a past card, a browser view, a
 * panel's cards) off the stack: every one `match` names. The shown entry
 * stays shown unless it is one that left; then the first card comes up.
 * Holds nothing but view state.
 */
function closeHeld(s: ShellState, match: (held: OpenRecord) => boolean): Partial<ShellState> {
  const closing = s.records.filter(match);
  const first = closing[0];
  if (!first) return {};
  const closingIds = new Set(closing.map(heldEntryId));
  const entry = stackEntry(s);
  const records = s.records.filter((record) => !closing.includes(record));
  const shown = stackOf({ ...s, records });
  // A tab a card opened returns to that card while it is up.
  const opener =
    "from" in first && first.from ? shown.findIndex((card) => card.id === first.from?.cardId) : -1;
  const cardIndex =
    entry !== undefined && closingIds.has(entry.id)
      ? opener >= 0
        ? opener
        : departureIndex(shown, s.unreadCardIds, "hide")
      : indexKeeping(shown, entry);
  let cardDrags = s.cardDrags;
  for (const id of closingIds) cardDrags = withoutKey(cardDrags, id);
  // The list view's return rule: a shown view put away shows the list,
  // unless it returns to the card it came from; a lit row of the resting
  // list put away opens nothing.
  const shownClosing = entry !== undefined && closingIds.has(entry.id);
  const listOpen =
    shown.length < LIST_LEAST
      ? true
      : shownClosing
        ? (s.listOpen ?? false) && opener >= 0
        : s.listOpen;
  const unreadCardIds = s.unreadCardIds.filter((id) => !closingIds.has(id));
  // An entry covering the conversation gives back its reading visit.
  const returned =
    shownClosing && s.conversation?.opened === entry.id
      ? returnedConversation(s.conversation)
      : undefined;
  const after = {
    viewBand: s.viewBand,
    cardView: s.cardView,
    listOpen: returned && shown.length >= LIST_LEAST ? (returned.listOpen ?? listOpen) : listOpen,
    conversation: returned?.conversation ?? s.conversation,
  };
  return {
    records,
    cardIndex,
    cardDrags,
    ...after,
    ...(returned ? { viewMove: moveTo(s, "conversation", "depth") } : {}),
    // The resting list's lit row is not shown, nor the entry behind the
    // conversation, so it stays new.
    unreadCardIds:
      listRests(after) || conversationShown(after)
        ? unreadCardIds
        : withoutShown({ ...s, records, unreadCardIds }, cardIndex),
  };
}

/** A fresh id for a panel's card that names none: the first `card-<n>` none of its open ones has. */
function freshPanelCardId(open: readonly { panelCard: PanelCardEntry }[]): string {
  const taken = new Set(open.map((held) => held.panelCard.id));
  let n = open.length + 1;
  while (taken.has(`card-${n}`)) n += 1;
  return `card-${n}`;
}

/**
 * Brings the card a click on its notification asked for to the front, once
 * (docs/view.md, "Notifications"): taken from the shell, which clears it,
 * and read again first when this window does not hold it yet.
 */
export async function openNotifiedCard(get: ShellGet): Promise<void> {
  const { cardId } = await window.infinitary.cards.takeNotified();
  if (!cardId || get().focusCard(cardId)) return;
  await readCardsAgain(get);
  get().focusCard(cardId);
}

/**
 * The cards put aside that Put every card aside or bring them back would
 * bring back (INF-4002): on the stage but for being put aside, let through
 * by the project focus, and not being put aside by this window right now.
 */
export function cardsPutAside(
  s: Pick<ShellState, "cards"> &
    Partial<Pick<ShellState, "letThroughCardIds" | "letThroughFocus" | "goingAsideCardIds">>,
): Card[] {
  const holds = holdOf({
    letThroughCardIds: s.letThroughCardIds ?? [],
    letThroughFocus: s.letThroughFocus ?? null,
  });
  const going = s.goingAsideCardIds ?? [];
  return s.cards.filter(
    (card) => card.minimized && onStage(card) && !going.includes(card.id) && !holds(card),
  );
}

/** `cards` with the ones this window is putting aside drawn put aside, and the ids still waiting. */
function withGoingAside(
  cards: Card[],
  going: readonly string[],
): { cards: Card[]; going: string[] } {
  if (going.length === 0) return { cards, going: [] };
  // A card the owner already shows put aside, or let go, needs no holding.
  const still = going.filter((id) => cards.some((card) => card.id === id && !card.minimized));
  return {
    cards: cards.map((card) =>
      still.includes(card.id) ? { ...card, minimized: true as const } : card,
    ),
    going: still,
  };
}

export function stackSlice(set: ShellSet, get: ShellGet): StackSlice {
  return {
    cards: [],
    records: [],
    cardIndex: 0,
    cardFocusRequest: 0,
    cardFocusTarget: null,
    cardFocusPresses: 0,
    browserPageFocus: null,
    unreadCardIds: [],
    heldBackCardIds: [],
    letThroughCardIds: [],
    letThroughFocus: null,
    cardsSeeded: false,
    cardDrags: {},
    listOpen: false,
    conversation: null,
    viewMove: { seq: 0, to: "stack", motion: "slide" },
    viewBand: 1,
    cardColumnShift: 0,
    columnFocus: { view: "stack", seq: 0 },
    focusColumn: (view) => {
      const s = get();
      const facts = {
        band: s.viewBand,
        count: stackOf(s).length,
        conversation: s.conversation != null,
      };
      const change = columnChange(facts, view);
      if (change === null) return false;
      if (change === "open") {
        forgetConversationVisit();
        set({ conversation: {} });
      } else if (change === "close") get().closeConversation();
      if (view === "stack") {
        // The card takes the keyboard once it is drawn, as a card pointed at does.
        const entry = stackEntry(get());
        if (!entry) return false;
        set((now) => ({
          cardFocusRequest: now.cardFocusRequest + 1,
          cardFocusTarget: entry.id,
          cardFocusPresses: pressesSoFar(),
          columnFocus: { view, seq: now.columnFocus.seq + 1 },
        }));
        return true;
      }
      set((now) => ({ columnFocus: { view, seq: now.columnFocus.seq + 1 } }));
      return true;
    },
    showList: () => {
      // Showing the list leaves the conversation, and a card a tile opened
      // no longer goes back to it.
      if (get().conversation) forgetConversationVisit();
      set((s) => ({ listOpen: stackOf(s).length < LIST_LEAST, conversation: null }));
    },
    showView: (view) => {
      const s = get();
      // Side by side a segment puts the keyboard in its view's column.
      if (sideBySide(s) && get().focusColumn(view)) return;
      const from = centerView(s);
      if (view === from) return;
      if (view === "conversation") {
        if (s.conversation?.opened !== undefined) get().returnToConversation();
        else get().openConversation();
        return;
      }
      if (view === "list" && s.cardView === "list") {
        // From the switch the list slides in; Esc brings it back by Depth.
        set((now) => ({ viewMove: moveTo(now, "list", "slide") }));
        get().showList();
        return;
      }
      if (s.cardView !== view) {
        // The view the person picks is the one the window keeps
        // (`setCardView`), which closes the conversation.
        get().setCardView(view);
        return;
      }
      // The stack under the conversation, or the list it covered.
      get().closeConversation();
    },
    returnToConversation: () => {
      const s = get();
      const opened = s.conversation?.opened;
      if (!s.conversation || opened === undefined) return;
      const past = s.records.find((held) => "pastCardId" in held && heldEntryId(held) === opened);
      if (past && "pastCardId" in past) {
        // Its own Hide, which returns to the conversation (`closeHeld`).
        get().closePastCard(past.pastCardId);
        return;
      }
      const back = s.conversation;
      set((now) => ({
        ...returnedConversation(back),
        viewMove: moveTo(now, "conversation", "depth"),
      }));
    },
    lightListRow: (index) =>
      set((s) => {
        const count = stackOf(s).length;
        return count === 0 ? {} : { cardIndex: Math.min(Math.max(0, index), count - 1) };
      }),
    openListRow: (index) =>
      set((s) => {
        const count = stackOf(s).length;
        if (count === 0) return {};
        const cardIndex = Math.min(Math.max(0, index), count - 1);
        // The opened entry takes the keyboard once it is drawn, as a card
        // pointed at from anywhere does (`focusCard`).
        return {
          cardIndex,
          listOpen: true,
          unreadCardIds: withoutShown(s, cardIndex),
          cardFocusRequest: s.cardFocusRequest + 1,
          cardFocusTarget: stackOf(s)[cardIndex]?.id ?? null,
          cardFocusPresses: pressesSoFar(),
        };
      }),
    goingAsideCardIds: [],
    seenIntents: [],
    ownedCards: [],
    newPass: NO_NEW_PASS,
    noteNewDrawn: (entry) =>
      set((s) => {
        if (!s.unreadCardIds.includes(entry.id)) return s;
        const newPass = newPassDrawn(s.newPass, entry);
        return newPass === s.newPass ? s : { newPass };
      }),
    seeUpdate: (card) => {
      const shown = get().cards.find((entry) => entry.id === card.id);
      if (
        !shown ||
        shown.currentUpdateId !== card.currentUpdateId ||
        shown.currentUpdateSeen === true
      )
        return undefined;
      const intent: SeenIntent = {
        kind: "seen",
        card: card.id,
        lifecycle: card.lifecycleId,
        update: card.currentUpdateId,
      };
      set((s) => ({ seenIntents: [...s.seenIntents, intent] }));
      get().applyCards(get().cards, "window");
      return intent;
    },
    unseeUpdate: (intent) => {
      if (!get().seenIntents.includes(intent)) return;
      set((s) => ({ seenIntents: s.seenIntents.filter((entry) => entry !== intent) }));
      // The drawn list shows it read: the owner's last list says how it stands.
      get().applyCards(get().ownedCards);
    },
    openRecord: (taskId, from, view) =>
      set((s) =>
        toFront(
          s,
          { taskId, ...(from ? { from } : {}), ...(view && view !== "info" ? { view } : {}) },
          // A task is one entry: its record's tab replaces its other tabs, as
          // the card's tab strip does.
          (record) => isTaskTab(record, taskId),
        ),
      ),
    openPastCard: (cardId, from) =>
      set((s) =>
        toFront(
          s,
          { pastCardId: cardId, ...(from ? { from } : {}) },
          (record) => "pastCardId" in record && record.pastCardId === cardId,
        ),
      ),
    // One conversation: opening it again shows it at the round asked.
    openConversation: (entry = {}) => {
      forgetConversationVisit();
      set((s) => ({ conversation: entry, viewMove: moveTo(s, "conversation", "slide") }));
      // Side by side its column takes the keyboard, at the round asked.
      if (sideBySide(get())) get().focusColumn("conversation");
    },
    closeConversation: () => {
      if (!get().conversation) return;
      forgetConversationVisit();
      set(withoutConversation);
    },
    setConversationView: (view) =>
      set((s) => (s.conversation ? { conversation: { ...s.conversation, view } } : s)),
    openCardFromConversation: (cardId) => {
      const s = get();
      // Side by side the conversation stands in its own column, opened or
      // not, and a tile shows its card in the card's column.
      const beside = sideBySide(s) && conversationOnScreen(s);
      const from = s.conversation ?? (beside ? {} : null);
      if (!from || !(conversationShown(s) || beside)) return;
      // The list's own state stays with the conversation, given back on return.
      const opening = (opened: string): ConversationEntry => ({
        ...(from.view ? { view: from.view } : {}),
        opened,
        listOpen: s.listOpen,
      });
      const live = s.cards.find((card) => card.id === cardId);
      if (live?.minimized && !changesOff(s.thisMac)) {
        // A card put aside comes back first; the conversation stays in front until it can.
        restoreCard(get, set, cardId, () => get().openCardFromConversation(cardId));
        return;
      }
      if (live) {
        set((now) => ({
          conversation: opening(cardId),
          viewMove: moveTo(now, "stack", "depth"),
        }));
        if (get().focusCard(cardId)) return;
        set({ conversation: from, listOpen: s.listOpen });
      }
      set((now) => ({
        ...toFront(
          now,
          { pastCardId: cardId },
          (record) => "pastCardId" in record && record.pastCardId === cardId,
        ),
        conversation: opening(`past:${cardId}`),
        viewMove: moveTo(now, "stack", "depth"),
      }));
    },
    openBrowserView: (taskId, from) =>
      set((s) =>
        toFront(
          s,
          { browserTaskId: taskId, ...(from ? { from } : {}) },
          // One entry per task: the browser's tab replaces its other tabs.
          (record) => isTaskTab(record, taskId),
        ),
      ),
    closeBrowserView: (taskId) =>
      set((s) =>
        closeHeld(s, (record) => "browserTaskId" in record && record.browserTaskId === taskId),
      ),
    openCrewmateView: (taskId, from) =>
      set((s) =>
        toFront(
          s,
          { crewmateTaskId: taskId, ...(from ? { from } : {}) },
          // One entry per task: the Crewmate tab replaces its other tabs.
          (record) => isTaskTab(record, taskId),
        ),
      ),
    closeCrewmateView: (taskId) =>
      set((s) =>
        closeHeld(s, (record) => "crewmateTaskId" in record && record.crewmateTaskId === taskId),
      ),
    emitPanelCard: (panel, card, front) => {
      const before = get();
      const open = before.records.filter((held) => isPanelCard(held, panel));
      const id = card.id ?? freshPanelCardId(open);
      const revised = open.find((held) => held.panelCard.id === id);
      const revising = revised !== undefined;
      if (!revising && open.length >= PANEL_OPEN_CARDS_MAX) {
        throw new Error(
          `this panel already has ${PANEL_OPEN_CARDS_MAX} cards open; close one with cards.close first`,
        );
      }
      const entry: PanelCardEntry = {
        panel,
        id,
        view: card.view,
        title: card.title,
        width: card.width ?? DEFAULT_PANEL_CARD_WIDTH,
        height: card.height ?? DEFAULT_PANEL_CARD_HEIGHT,
        data: card.data ?? null,
        // A revision is heard by its view as one more time it was put up,
        // whether or not its data moved.
        revision: (revised?.panelCard.revision ?? 0) + 1,
        // A revision is the same card: its place and its aim stay until Hide.
        kept: revised?.panelCard.kept ?? null,
        aim: revised?.panelCard.aim ?? null,
      };
      set((s) => {
        const entryId = panelCardEntryId(panel, id);
        const at = s.records.findIndex((held) => isPanelCard(held, panel, id));
        const active = shownEntry(s);
        if (front) {
          return {
            ...toFront(s, { panelCard: entry }, (held) => isPanelCard(held, panel, id)),
            unreadCardIds: s.unreadCardIds.filter((unread) => unread !== entryId),
          };
        }
        if (at >= 0) {
          const records = s.records.map((held, index) =>
            index === at ? { panelCard: entry } : held,
          );
          return { records };
        }
        const records: OpenRecord[] = [{ panelCard: entry }, ...s.records];
        const shown = stackOf({ ...s, records });
        const cardIndex = active ? indexKeeping(shown, active) : 0;
        return {
          records,
          cardIndex,
          unreadCardIds:
            shown[cardIndex]?.id === entryId ? s.unreadCardIds : [...s.unreadCardIds, entryId],
        };
      });
      return id;
    },
    closePanelCard: (panel, id) => set((s) => closeHeld(s, (held) => isPanelCard(held, panel, id))),
    closePanelCards: (panel) => set((s) => closeHeld(s, (held) => isPanelCard(held, panel))),
    keepPanelCard: (panel, id, kept) => set((s) => patchPanelCard(s, panel, id, { kept })),
    aimPanelCard: (panel, id, aim) => set((s) => patchPanelCard(s, panel, id, { aim })),
    closeRecord: () => {
      if (conversationShown(get())) get().closeConversation();
      else get().closeHeldEntry(stackEntry(get())?.id ?? "");
    },
    closeHeldEntry: (entryId) => {
      const entry = stackOf(get()).find((held) => held.id === entryId);
      // A record and a past card each let go of their reading place as they close.
      if (entry?.recordTaskId) get().closeTaskRecord(entry.recordTaskId);
      else if (entry?.pastCardId) get().closePastCard(entry.pastCardId);
      else if (entry && isHeldEntry(entry)) {
        // A card docked beside the page with a reply waiting on its
        // crewmate goes aside with the view, as any replied-under card is
        // put aside, so it comes back when the answer lands
        // (docs/card-threads.md, "The waiting line").
        const docked = dockedCardOf(get().cards, entry)?.card;
        if (docked?.awaiting === "answer" && !changesOff(get().thisMac)) {
          void window.infinitary.cards
            .minimize(docked.id, true)
            .then(() => readCardsAgain(get))
            .catch(() => {});
        }
        set((s) => closeHeld(s, (held) => heldEntryId(held) === entry.id));
      }
    },
    closeTaskRecord: (taskId) => {
      forgetReadingPlace(recordReadingPlaceId(taskId));
      set((s) => closeHeld(s, (record) => "taskId" in record && record.taskId === taskId));
    },
    closePastCard: (cardId) => {
      forgetReadingPlace(pastReadingPlaceId(cardId));
      set((s) => closeHeld(s, (record) => "pastCardId" in record && record.pastCardId === cardId));
    },
    focusCard: (cardId, since = pressesSoFar()) => {
      const minimized = get().cards.find((card) => card.id === cardId)?.minimized;
      if (minimized) {
        if (changesOff(get().thisMac)) return false;
        restoreCard(get, set, cardId, () => get().focusCard(cardId, since));
        return true;
      }
      // Pointing at a card the focus holds back lets it through while that
      // focus holds (docs/project-focus.md "The card stack").
      const now = get();
      const heldBackCardIds = now.heldBackCardIds.filter((id) => id !== cardId);
      const index = stackOf({ ...now, heldBackCardIds }).findIndex((card) => card.id === cardId);
      if (index < 0) return false;
      const letThrough = letThroughUnder(now);
      // Pointed at from anywhere, it opens in front of the conversation too, which closes.
      if (conversationShown(now)) forgetConversationVisit();
      set((s) => ({
        cardIndex: index,
        // Pointed at from anywhere, it opens in front of the list.
        listOpen: true,
        ...(conversationShown(s) ? { conversation: null } : {}),
        cardFocusRequest: s.cardFocusRequest + 1,
        cardFocusTarget: cardId,
        cardFocusPresses: since,
        heldBackCardIds,
        ...(heldBackCardIds.length < s.heldBackCardIds.length
          ? { letThroughCardIds: [...letThrough, cardId], letThroughFocus: heldProjectFocus() }
          : {}),
        unreadCardIds: s.unreadCardIds.filter(
          (id) =>
            id !== cardId || s.cards.find((card) => card.id === id)?.currentUpdateId !== undefined,
        ),
      }));
      return true;
    },
    applyCards: (listed, from = "owner") => {
      retainCardReadingPlaces(new Set(listed.map((card) => card.id)));
      let noticed = 0;
      set((s) => {
        // Only the owner's own list settles a sighting; the window's drawn one already shows it read.
        const seenIntents =
          from === "owner"
            ? s.seenIntents.filter((intent) => cardEvidence(intent, listed) === "lacks")
            : s.seenIntents;
        const ownedCards = from === "owner" ? listed : s.ownedCards;
        const owned = foldCards(listed, seenIntents);
        const { cards, going } = withGoingAside(owned, s.goingAsideCardIds);
        const reconciled = reconcileStack(s, cards, holdOf(s), typingInShownCard());
        noticed = reconciled.noticed;
        const present = new Set(cards.map((card) => card.id));
        return {
          cards,
          ...reconciled.state,
          ...(going.length === s.goingAsideCardIds.length ? {} : { goingAsideCardIds: going }),
          ...(seenIntents.length === s.seenIntents.length ? {} : { seenIntents }),
          ownedCards,
          pendingCardActions: Object.fromEntries(
            Object.entries(s.pendingCardActions).filter(([id]) => present.has(id)),
          ),
          cardActionErrors: Object.fromEntries(
            Object.entries(s.cardActionErrors).filter(([id]) => present.has(id)),
          ),
          cardAnswers: Object.fromEntries(
            Object.entries(s.cardAnswers).filter(([id]) => present.has(id)),
          ),
          cardDrags: Object.fromEntries(
            Object.entries(s.cardDrags).filter(
              ([id]) => present.has(id) || s.records.some((r) => id === heldEntryId(r)),
            ),
          ),
          closedThreadIds: s.closedThreadIds.filter((id) => present.has(id)),
          openedThreadIds: s.openedThreadIds.filter((id) => present.has(id)),
          requestColumns: Object.fromEntries(
            Object.entries(s.requestColumns).filter(
              ([id]) => present.has(id) || s.records.some((r) => id === heldEntryId(r)),
            ),
          ),
        };
      });
      // A card landed behind the shown one: the character's notice pulse, a
      // side channel like the emotes - never shell state.
      if (noticed > 0) requestCharacterNotice();
    },
    dragCard: (cardId, width) =>
      set((s) =>
        width === null
          ? { cardDrags: withoutKey(s.cardDrags, cardId) }
          : { cardDrags: { ...s.cardDrags, [cardId]: width } },
      ),
    applyHold: () => {
      set((s) => {
        // Before the first cards snapshot there is no stack to hold.
        if (!s.cardsSeeded) return s;
        const letThrough = letThroughUnder(s);
        const held = { letThroughCardIds: letThrough, letThroughFocus: heldProjectFocus() };
        const { state } = reconcileStack(s, s.cards, holdOf(held));
        // The focus store speaks on every rest in the pill row: unchanged, nothing is written.
        if (state.heldBackCardIds === s.heldBackCardIds && letThrough === s.letThroughCardIds) {
          return s;
        }
        return { ...state, ...held };
      });
    },
    putEveryCardAside: () => {
      const s = get();
      if (changesOff(s.thisMac)) return;
      const cards = stackOf(s).filter((entry) => !isHeldEntry(entry));
      const ids = cards.map((card) => card.id);
      noteCardPress(ids);
      // Each held view hides as its own Hide does, its reading place let go.
      const heldIds = new Set(s.records.map(heldEntryId));
      for (const record of s.records) {
        if ("taskId" in record) forgetReadingPlace(recordReadingPlaceId(record.taskId));
        else if ("pastCardId" in record) forgetReadingPlace(pastReadingPlaceId(record.pastCardId));
      }
      let cardDrags = s.cardDrags;
      for (const id of heldIds) cardDrags = withoutKey(cardDrags, id);
      set({
        records: [],
        cardIndex: 0,
        listOpen: false,
        cardDrags,
        unreadCardIds: s.unreadCardIds.filter((id) => !heldIds.has(id)),
        goingAsideCardIds: [...new Set([...s.goingAsideCardIds, ...ids])],
      });
      // The stage drops once: every card leaves this window's stack now.
      get().applyCards(get().cards, "window");
      if (ids.length === 0) return;
      // Then each goes through its own minus's request, as one card's does.
      const requests = cards.map((card) => leaveCard(card, card.id, card));
      void Promise.allSettled(requests).then(() => {
        set((now) => ({
          goingAsideCardIds: now.goingAsideCardIds.filter((id) => !ids.includes(id)),
        }));
        // What the owner holds now, a refused request's card back included.
        return readCardsAgain(get).catch(() => {});
      });
    },
    bringBackEveryCard: () => {
      const s = get();
      if (changesOff(s.thisMac)) return;
      const back = cardsPutAside(s);
      if (back.length === 0) return;
      void Promise.allSettled(
        back.map((card) => window.infinitary.cards.minimize(card.id, false)),
      ).then(async () => {
        await readCardsAgain(get).catch(() => {});
        // Unminimizing cards one by one can push count=1 first and flip listOpen
        // to true; once every card is back in list view, rest on the list again.
        if (get().cardView === "list" && stackOf(get()).length >= LIST_LEAST) {
          set({ listOpen: false });
        }
      });
    },
    prevCard: () => set((s) => pageTo(s, -1)),
    nextCard: () => set((s) => pageTo(s, 1)),
    showNewCard: (visibleId) =>
      set((s) => {
        const shown = stackOf(s);
        const visible = shown.findIndex((entry) => entry.id === visibleId);
        const at = visible >= 0 ? visible : Math.min(Math.max(0, s.cardIndex), shown.length - 1);
        const cardIndex = newCardIndex(shown, at, s.unreadCardIds, s.newPass);
        const entry = shown[cardIndex];
        if (!entry) return {};
        const leaving = conversationShown(s);
        if (leaving) forgetConversationVisit();
        return {
          cardIndex,
          unreadCardIds: withoutShown(s, cardIndex),
          newPass: newPassAfter(shown, shown[at], entry, s.unreadCardIds, s.newPass),
          // The new card shows in front, so the conversation it stood behind closes.
          ...(leaving
            ? { conversation: null, listOpen: true, viewMove: moveTo(s, "stack", "slide") }
            : {}),
        };
      }),
  };
}
