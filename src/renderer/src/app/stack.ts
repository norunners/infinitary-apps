import { type Card, onStage } from "@shared/cards";
import type { PanelCardHeight, PanelCardWidth, StoreValue } from "@shared/personal/contracts";
import type { CardView } from "@shared/preferences";
import { arrivedInBrowser } from "../cards/browserRequest";

/**
 * The window's card stack as a pure model (docs/renderer.md): the entries it
 * holds, which of them are shown, and how a new snapshot of the cards is
 * reconciled with the reader's place. No store lives here; the store's stack
 * slice (./stackActions.ts) is its one writer.
 */

/**
 * One of a panel's cards on the stack (docs/ui-plugins.md, "A panel's
 * cards"): which panel put it up, its id within that panel, the card view
 * that draws it, and what it was last put up with. Window memory only:
 * never saved, so Hide or a relaunch lets it go.
 */
export type PanelCardEntry = {
  panel: string;
  id: string;
  view: string;
  title: string;
  width: PanelCardWidth;
  /** `fill` takes the stage's height, its view filling it and scrolling itself. */
  height: PanelCardHeight;
  data: StoreValue;
  /** How many times it was put up: 1, and one more at each revision (`card.revision`). */
  revision: number;
  /**
   * The place its card view last kept (`card.keep`), handed back to each
   * page the card is born into; a revision keeps it, and Hide lets it go.
   */
  kept: StoreValue;
  /**
   * The task its view aims the captain's next message at while it is the
   * shown entry (`point.aim`), as a shown record does; null for none.
   */
  aim: string | null;
};

/**
 * The conversation the window holds (docs/composer.md "The conversation"),
 * a view of the stage beside the list and the stack, never an entry of the
 * stack: which round it opens at - the newest, the round the strip was
 * pressed on (`round`, its id), or the older message of the two the strip
 * shows on a home whose rounds carry no id (`at`) - which of its views it
 * shows, and the entry covering it (`opened`), whose Esc or leaving brings
 * the conversation back. `listOpen` is the list's own state when that entry
 * opened, given back with the conversation.
 */
export type ConversationView = "everything" | "cards";
export type ConversationEntry = {
  at?: "older";
  round?: string;
  view?: ConversationView;
  opened?: string;
  listOpen?: boolean;
};

/**
 * The stage's three views in their one fixed order (docs/renderer.md, "The
 * center views"): the list, the stack, the conversation. `views.left` and
 * `views.right` walk it, and a move between two of them slides by it.
 */
export const CENTER_VIEWS = ["list", "stack", "conversation"] as const;
export type CenterView = (typeof CENTER_VIEWS)[number];

/**
 * Shell-held views at the front of the stack; never persisted or emitted as
 * cards. A task's record, a closed card read again as a past card
 * (FI3-579), a task's own browser (docs/task-browser.md, "The view"), a
 * task's Crewmate tab (docs/task-card-tabs.md), or a panel's card - the
 * task board is the Tasks panel's (docs/task-board.md): one entry per task,
 * whichever of its tabs it shows, one per saved card, and any number of each
 * panel's cards, one per card id. The conversation is no entry of the stack:
 * it is a view of its own (`ConversationEntry`).
 */
/**
 * The views of a task's record entry: Info, Timeline, Cards, Files and Activity share
 * its one frame (INF-2261; the Files tab, docs/task-card-tabs.md).
 */
export type RecordView = "info" | "timeline" | "cards" | "files" | "activity";
export type OpenRecord =
  | { taskId: string; from?: EntryFrom; view?: RecordView }
  | { pastCardId: string; from?: EntryFrom }
  | { browserTaskId: string; from?: EntryFrom | BrowserViewFrom; arrived?: string }
  | { crewmateTaskId: string; from?: EntryFrom }
  | { panelCard: PanelCardEntry };
/**
 * The card one of a task's tabs was opened from (docs/task-card-tabs.md,
 * "From a card"): the key in the card's head, Show Info, Show Crewmate or
 * Show Browser on it, or its live attachment. Hide or Esc on that tab
 * returns to the card while it is still shown, and the task's next tab
 * keeps it.
 */
export type EntryFrom = { cardId: string };
/**
 * The card whose live attachment opened a browser view, and the browser it
 * names (docs/task-browser.md, "From a card"): the view says so when that
 * browser is no longer the task's, and Hide returns to the card.
 */
export type BrowserViewFrom = EntryFrom & { session: string; generation: number };
/**
 * A local presentation entry reuses card sizing, paging and reconciliation.
 * The conversation is drawn on the stage as one too (`conversationStageEntry`),
 * though the stack never holds it.
 */
export type StackEntry = Card & {
  recordTaskId?: string;
  /** Which of the record's views it shows: Info, Timeline, Cards, Files or Activity (INF-2261); absent is Info. */
  recordView?: RecordView;
  pastCardId?: string;
  conversation?: ConversationEntry;
  browserTaskId?: string;
  browserFrom?: EntryFrom | BrowserViewFrom;
  /**
   * The newest card its task raised while the browser view was shown, which
   * docks beside its page (docs/task-browser.md, "A card beside the page").
   */
  browserArrived?: string;
  crewmateTaskId?: string;
  panelCard?: PanelCardEntry;
};

export const CONVERSATION_ENTRY_ID = "conversation";
export const panelCardEntryId = (panel: string, id: string) => `panel-card:${panel}/${id}`;

type HeldEntry = Pick<StackEntry, "id"> &
  Partial<
    Pick<
      StackEntry,
      | "width"
      | "recordTaskId"
      | "recordView"
      | "pastCardId"
      | "conversation"
      | "browserTaskId"
      | "browserFrom"
      | "browserArrived"
      | "crewmateTaskId"
      | "panelCard"
    >
  >;

/** A shell-held record's stack entry: the one place each kind of record is told apart. */
function heldEntry(held: OpenRecord): HeldEntry {
  if ("taskId" in held)
    return {
      id: `record:${held.taskId}`,
      recordTaskId: held.taskId,
      ...(held.view ? { recordView: held.view } : {}),
    };
  if ("pastCardId" in held) return { id: `past:${held.pastCardId}`, pastCardId: held.pastCardId };
  if ("browserTaskId" in held)
    // The page is 1280 wide: the view takes the stage's full width.
    return {
      id: `browser:${held.browserTaskId}`,
      browserTaskId: held.browserTaskId,
      ...(held.from ? { browserFrom: held.from } : {}),
      ...(held.arrived ? { browserArrived: held.arrived } : {}),
      width: "full",
    };
  if ("crewmateTaskId" in held)
    // A transcript reads best wide, as the browser view does.
    return {
      id: `crewmate:${held.crewmateTaskId}`,
      crewmateTaskId: held.crewmateTaskId,
      width: "full",
    };
  // As wide as its panel asked: the stack's own widths. Wide, the default, is
  // the stack's own default too - up to 800 px, giving way to the docks
  // before it folds them, as the task board and a record do.
  return {
    id: panelCardEntryId(held.panelCard.panel, held.panelCard.id),
    panelCard: held.panelCard,
    ...(held.panelCard.width === "wide" ? {} : { width: held.panelCard.width }),
  };
}

export const heldEntryId = (held: OpenRecord): string => heldEntry(held).id;

/** A stage entry's empty card fields: a held view draws its own, never a card's. */
const NO_CARD = {
  title: "",
  meta: "",
  body: "",
  actions: [],
  status: "ready",
  createdAt: 0,
  author: "host",
  priority: 0,
} as const satisfies Omit<Card, "id">;

/** The conversation as the stage draws it while it is the shown view. */
export function conversationStageEntry(entry: ConversationEntry): StackEntry {
  return { ...NO_CARD, actions: [], id: CONVERSATION_ENTRY_ID, conversation: entry };
}

/**
 * Whether the stage's views stand side by side now (docs/renderer.md,
 * "Side-by-side views"): the stage then shows the stack in its own column,
 * and the list and the conversation stand in theirs, never over it.
 */
export const sideBySide = (s: Partial<Pick<StackState, "viewBand">>): boolean =>
  (s.viewBand ?? 1) > 1;

/**
 * Whether the conversation is the view on the stage: open, no entry a tile
 * opened stands in front of it, and the views do not stand side by side,
 * where it has a column of its own.
 */
export function conversationShown(
  s: Partial<Pick<StackState, "conversation" | "viewBand">>,
): boolean {
  return s.conversation != null && s.conversation.opened === undefined && !sideBySide(s);
}

/**
 * Whether words are found in a stage entry: a card, a past card, or a task's
 * record or Crewmate tab, or the conversation (docs/keyboard.md, "Finding in
 * the shown card"). A panel's card and a task's browser are not.
 */
export function cardFindable(entry: {
  panelCard?: unknown;
  browserTaskId?: string | undefined;
}): boolean {
  return !entry.panelCard && !entry.browserTaskId;
}

/** Whether a stage entry is a view the shell holds, not a card: the conversation among them. */
export const isHeldEntry = (entry: StackEntry | undefined): boolean =>
  entry?.recordTaskId !== undefined ||
  entry?.pastCardId !== undefined ||
  entry?.conversation !== undefined ||
  entry?.browserTaskId !== undefined ||
  entry?.crewmateTaskId !== undefined ||
  entry?.panelCard !== undefined;

export const isTaskTab = (held: OpenRecord, taskId: string): boolean =>
  ("taskId" in held && held.taskId === taskId) ||
  ("browserTaskId" in held && held.browserTaskId === taskId) ||
  ("crewmateTaskId" in held && held.crewmateTaskId === taskId);

/**
 * The card the open tab of `taskId` came from, for the tab that replaces it
 * (`goToTab`): one entry per task keeps one origin, so Hide on any of its
 * tabs returns to that card.
 */
export function taskEntryFrom(
  s: Pick<StackState, "records">,
  taskId: string,
): EntryFrom | undefined {
  const held = s.records.find((record) => isTaskTab(record, taskId));
  return held && "from" in held && held.from ? { cardId: held.from.cardId } : undefined;
}

export function patchPanelCard(
  s: Pick<StackState, "records">,
  panel: string,
  id: string,
  patch: Partial<Pick<PanelCardEntry, "kept" | "aim">>,
): Partial<Pick<StackState, "records">> {
  const at = s.records.findIndex((held) => isPanelCard(held, panel, id));
  if (at < 0) return {};
  return {
    records: s.records.map((held, index) =>
      index === at && "panelCard" in held ? { panelCard: { ...held.panelCard, ...patch } } : held,
    ),
  };
}

export function isPanelCard(
  held: OpenRecord,
  panel: string,
  id?: string,
): held is { panelCard: PanelCardEntry } {
  return (
    "panelCard" in held &&
    held.panelCard.panel === panel &&
    (id === undefined || held.panelCard.id === id)
  );
}
export function visibleStack(
  cards: Card[],
  aside: readonly string[] = [],
  records: OpenRecord[] = [],
): StackEntry[] {
  return [
    ...records.map((held): StackEntry => ({ ...NO_CARD, actions: [], ...heldEntry(held) })),
    ...visibleCards(cards, aside),
  ];
}

/**
 * Cards worth showing: on the stage (not awaiting their author's first
 * close-out - the core says which, docs/card-threads.md), not minimized, and
 * not held back by this window's project filter (`heldBackCardIds`).
 */
export function visibleCards(cards: Card[], aside: readonly string[] = []): Card[] {
  return cards.filter((card) => onStage(card) && !card.minimized && !aside.includes(card.id));
}

export function stackOf(
  s: Pick<StackState, "cards" | "heldBackCardIds" | "records">,
): StackEntry[] {
  return visibleStack(s.cards, s.heldBackCardIds, s.records);
}

/**
 * The entry the stage shows: the conversation while it is the shown view,
 * else the stack's own (`stackEntry`).
 */
export function shownEntry(
  s: Pick<StackState, "cards" | "cardIndex" | "heldBackCardIds" | "records"> &
    Partial<Pick<StackState, "conversation" | "viewBand">>,
): StackEntry | undefined {
  if (s.conversation && conversationShown(s)) return conversationStageEntry(s.conversation);
  return stackEntry(s);
}

/** The stack's shown entry, the pager's, whatever view is on the stage. */
export function stackEntry(
  s: Pick<StackState, "cards" | "cardIndex" | "heldBackCardIds" | "records">,
): StackEntry | undefined {
  return shownCard(s.cards, s.cardIndex, s.heldBackCardIds, s.records);
}

/**
 * The view on the stage (docs/renderer.md, "The center views"): the
 * conversation while it is shown, the list while it rests, else the stack,
 * which an entry open in front of the list is too.
 */
export function centerView(
  s: Pick<StackState, "cards" | "heldBackCardIds" | "records"> &
    Partial<Pick<StackState, "conversation" | "cardView" | "listOpen" | "viewBand">>,
): CenterView {
  if (conversationShown(s)) return "conversation";
  return listRests(s) && stackOf(s).length > 0 ? "list" : "stack";
}

/**
 * The views the row offers now, in its order: the list only with the
 * fewest entries it draws (`LIST_LEAST`), the stack and the conversation
 * always.
 */
export function offeredViews(
  s: Pick<StackState, "cards" | "heldBackCardIds" | "records">,
): CenterView[] {
  return CENTER_VIEWS.filter((view) => view !== "list" || stackOf(s).length >= LIST_LEAST);
}

/** The view beside `from` in the row, `dir` of it; undefined past either end. */
export function viewBeside(
  offered: readonly CenterView[],
  from: CenterView,
  dir: 1 | -1,
): CenterView | undefined {
  const at = offered.indexOf(from);
  return at < 0 ? undefined : offered[at + dir];
}

export function shownCard(
  cards: Card[],
  cardIndex: number,
  aside: readonly string[] = [],
  records: OpenRecord[] = [],
): StackEntry | undefined {
  const shown = visibleStack(cards, aside, records);
  if (shown.length === 0) return undefined;
  return shown[Math.min(Math.max(0, cardIndex), shown.length - 1)];
}

/** How many unseen cards sit before and after the shown entry, for the pager. */
export function unreadAround(
  shown: StackEntry[],
  index: number,
  unread: readonly string[],
): { before: number; after: number } {
  let before = 0;
  let after = 0;
  shown.forEach((card, i) => {
    if (!unread.includes(card.id)) return;
    if (i < index) before += 1;
    else if (i > index) after += 1;
  });
  return { before, after };
}

/**
 * Where an arrow goes from `index` on a pager of `count` entries: one step
 * `dir`, going round past either end (INF-4541), so the last entry's next is
 * the first and the first entry's previous is the last.
 */
export function pagedIndex(index: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return 0;
  return (((index + dir) % count) + count) % count;
}

/**
 * What a press on "N new" marks an entry with: its update, so an update that
 * arrives later is new to "N new" again, as on the phone (INF-7399).
 */
export function newKey(entry: Pick<StackEntry, "id" | "currentUpdateId" | "offerId">): string {
  return `${entry.id}\u001f${entry.currentUpdateId ?? entry.offerId ?? ""}`;
}

/**
 * What "N new" remembers in this window, each entry by `newKey`: the ones its
 * presses left or showed (`passed`), the ones whose body drew at rest while
 * shown (`drawn`), and the ones it came back to after its pass (`returned`).
 */
export type NewPass = { passed: string[]; drawn: string[]; returned: string[] };

export const NO_NEW_PASS: NewPass = { passed: [], drawn: [], returned: [] };

/**
 * The entry a press on "N new" shows (INF-4541, the phone's rule): the first
 * new entry in the pager's order besides the shown one, most important
 * first, or -1 when none is left. It passes over the entries earlier presses
 * left or showed, whether or not those sightings reached the owner, and never
 * goes round to them again (INF-7399): a card whose seen mark did not land
 * stays new, so going round would show the same cards without end. Once it
 * has shown each, it comes back once to one it passed before its body drew,
 * since nobody read that one.
 */
export function newCardIndex(
  shown: readonly StackEntry[],
  index: number,
  unread: readonly string[],
  pass: NewPass = NO_NEW_PASS,
): number {
  const isNew = (entry: StackEntry, i: number) => i !== index && unread.includes(entry.id);
  const unshown = shown.findIndex(
    (entry, i) => isNew(entry, i) && !pass.passed.includes(newKey(entry)),
  );
  if (unshown >= 0) return unshown;
  return shown.findIndex((entry, i) => {
    const key = newKey(entry);
    return isNew(entry, i) && !pass.drawn.includes(key) && !pass.returned.includes(key);
  });
}

/**
 * What "N new" remembers after a press from `from` brought up `to`: each list
 * kept to the entries still new, then the one it left and the one it showed
 * passed, and `to` returned to when an earlier press had already passed it.
 */
export function newPassAfter(
  shown: readonly StackEntry[],
  from: StackEntry | undefined,
  to: StackEntry,
  unread: readonly string[],
  pass: NewPass,
): NewPass {
  const still = new Set(shown.filter((entry) => unread.includes(entry.id)).map(newKey));
  const keep = (keys: string[]) => keys.filter((key) => still.has(key));
  const passed = keep(pass.passed);
  const returned = keep(pass.returned);
  if (passed.includes(newKey(to))) returned.push(newKey(to));
  const left = from === undefined ? [] : [newKey(from)];
  return {
    passed: [...new Set([...passed, ...left, newKey(to)])],
    drawn: keep(pass.drawn),
    returned,
  };
}

/** `pass` with `entry`'s body noted as drawn at rest while shown. */
export function newPassDrawn(pass: NewPass, entry: StackEntry): NewPass {
  const key = newKey(entry);
  return pass.drawn.includes(key) ? pass : { ...pass, drawn: [...pass.drawn, key] };
}

/** The part of the shell state the stack's reconciliation reads and writes. */
export type StackState = {
  cards: Card[];
  records: OpenRecord[];
  cardIndex: number;
  unreadCardIds: string[];
  /** Cards the project focus holds back off the stack (docs/project-focus.md). */
  heldBackCardIds: string[];
  cardsSeeded: boolean;
  /**
   * In the list view, whether an entry is open in front of the list
   * (docs/renderer.md, "The list view"); false shows the list, with the
   * shown entry as its lit row. The stack view never reads it.
   */
  listOpen?: boolean;
  /** Which view the stage takes (the appearance's `cardView`); absent is the stack. */
  cardView?: CardView;
  /**
   * The conversation while it is open (docs/composer.md "The conversation"):
   * window memory, never saved, so a restart opens none.
   */
  conversation?: ConversationEntry | null;
  /**
   * How many of the stage's views stand side by side as the window lays
   * them out now (`ColumnBand`, `stage/viewColumns.ts`): 1 is one view.
   * Window memory, written by the card layer from the stage's width.
   */
  viewBand?: 1 | 2 | 3;
};

/** The fewest entries the list draws: with one waiting, both views show that one, open. */
export const LIST_LEAST = 2;

/**
 * Whether the list rests on the stage: in the list view with no entry open
 * in front of it, and the conversation not shown over it. Its lit row is not
 * shown, so lighting one marks nothing seen.
 */
export const listRests = (
  s: Pick<StackState, "cardView" | "listOpen"> &
    Partial<Pick<StackState, "conversation" | "viewBand">>,
): boolean =>
  s.cardView === "list" && !(s.listOpen ?? false) && !conversationShown(s) && !sideBySide(s);

/** First card, skipping held entries; only those left falls back to the first. */
function firstCardIndex(shown: StackEntry[]): number {
  return Math.max(
    0,
    shown.findIndex((entry) => !isHeldEntry(entry)),
  );
}

/**
 * The ids to try, in order, when `left` leaves a stack shown in `ids` order:
 * the cards after it, nearest first, then those before it, nearest first -
 * the next arrow's card, and at the last card the one before it (INF-3155).
 */
export function neighboursOf(ids: readonly string[], left: string | undefined): string[] {
  const at = left === undefined ? -1 : ids.indexOf(left);
  if (at < 0) return [];
  return [...ids.slice(at + 1), ...ids.slice(0, at).reverse()];
}

/**
 * Where the stack goes when the shown card leaves it (the captain's FI3-711
 * answer, first unread anywhere, and INF-3155, stay in place): the first
 * unread card in stack order, else the card nearest after where the shown
 * card was (`neighbours`, from `neighboursOf`), else the nearest before it,
 * else the first card; a task record or past card only when no card is
 * left. A reply never moves a card (INF-770). The one rule for the stack
 * and for the successor the stage prepares (`dismissalSuccessor`); a card
 * the conversation opened brings the conversation back as it leaves
 * (`ConversationEntry.opened`), over the stack this rule left. Hide instead uses
 * the first live card regardless of unread state, then the first held entry.
 */
export function departureIndex(
  shown: StackEntry[],
  unread: readonly string[],
  action: "depart" | "hide" = "depart",
  neighbours: readonly string[] = [],
): number {
  if (action === "hide") return firstCardIndex(shown);
  const card = (entry: StackEntry) => !isHeldEntry(entry);
  const firstUnread = shown.findIndex((entry) => card(entry) && unread.includes(entry.id));
  if (firstUnread >= 0) return firstUnread;
  for (const id of neighbours) {
    const at = shown.findIndex((entry) => card(entry) && entry.id === id);
    if (at >= 0) return at;
  }
  const first = shown.findIndex(card);
  return first >= 0 ? first : firstCardIndex(shown);
}

/**
 * The entry a close or Hide of the shown card would bring up, by `departureIndex`
 * over the stack without it: what the stage prepares while the captain
 * reads. Never the shown entry itself; undefined when nothing would remain.
 */
export function dismissalSuccessor(
  shown: StackEntry[],
  index: number,
  unread: readonly string[],
  conversation: ConversationEntry | null = null,
): StackEntry | undefined {
  const leaving = shown[index];
  // A card or past card a tile opened gives the stage back to the conversation.
  if (conversation && leaving && conversation.opened === leaving.id)
    return conversationStageEntry(conversation);
  const rest = shown.filter((entry) => entry !== leaving);
  if (leaving && isHeldEntry(leaving)) return rest[departureIndex(rest, unread, "hide")];
  const order = shown.map((entry) => entry.id);
  return rest[departureIndex(rest, unread, "depart", neighboursOf(order, leaving?.id))];
}

/** Keep the reader on their entry; else the first card (hiding a record keeps this rule). */
export function indexKeeping(shown: StackEntry[], active: Card | undefined): number {
  const activeCardIndex = shown.findIndex((card) => card.id === active?.id);
  return activeCardIndex >= 0 ? activeCardIndex : firstCardIndex(shown);
}

/** Legacy and shell-held entries keep local selection marks; shared marks await the owner. */
export function withoutShown(
  state: Pick<StackState, "cards" | "records" | "heldBackCardIds" | "unreadCardIds">,
  cardIndex: number,
): string[] {
  const card = shownCard(state.cards, cardIndex, state.heldBackCardIds, state.records);
  if (!card || card.currentUpdateId !== undefined || !state.unreadCardIds.includes(card.id))
    return state.unreadCardIds;
  return state.unreadCardIds.filter((id) => id !== card.id);
}

const HOLDS_NOTHING = (_card: Card): boolean => false;

function sameIds(prev: string[], next: string[]): string[] {
  return prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next;
}

/**
 * The conversation resumes its reading visit and restores the list as it
 * stood before the covering entry opened.
 */
export function returnedConversation(
  entry: ConversationEntry,
): Pick<StackState, "conversation"> & Partial<Pick<StackState, "listOpen">> {
  return {
    conversation: { ...(entry.view ? { view: entry.view } : {}), opened: undefined },
    ...(entry.listOpen !== undefined ? { listOpen: entry.listOpen } : {}),
  };
}

/**
 * The list view's return rule (docs/renderer.md, "The list view"): the list
 * rests on the stage, and an entry open in front of it stays open until it
 * leaves the stack, when the list shows again with the entry the stack would
 * bring up (`departureIndex`) as its lit row. A lit row leaving the resting
 * list opens nothing, and cards arriving or leaving elsewhere move nothing:
 * an open entry stays open, and the list stays at rest. A lone entry shows
 * open, as the stack shows it, and stays open when a second one arrives
 * (`LIST_LEAST`). An entry a conversation tile opened gives the list back
 * as it stood when the tile was pressed (`returned`, `returnedConversation`).
 */
export function listOpenAfter(
  prev: Pick<StackState, "listOpen" | "cardsSeeded">,
  stays: boolean,
  count: number,
  returned?: boolean,
): boolean {
  if (count < LIST_LEAST) return true;
  if (!prev.cardsSeeded) return false;
  if (returned !== undefined) return returned;
  if (stays) return prev.listOpen ?? false;
  return false;
}

/** The lines of the list view: the stack's entries in its order, then the cards put aside. */
export type ListLines = { entries: StackEntry[]; aside: Card[] };

/**
 * What the list view draws (docs/renderer.md, "The list view"): every entry
 * of the stack, in the stack's own order and nothing else, so the list and
 * the pager agree; then, folded at its foot, the cards put aside that the
 * project focus lets through, newest first.
 */
export function listLines(
  s: Pick<StackState, "cards" | "heldBackCardIds" | "records">,
  putAside: readonly Card[],
): ListLines {
  return {
    entries: stackOf(s),
    aside: [...putAside].sort((a, b) => b.createdAt - a.createdAt),
  };
}

/** Keep local selection and project holds while applying the owner's current-update seen marks.
 * Legacy snapshots without that projection retain their window-local unread behavior.
 * `typing` says a person is typing in the shown entry, which then keeps the stage.
 */
export function reconcileStack(
  prev: StackState,
  cards: Card[],
  holdsBack: (card: Card) => boolean = HOLDS_NOTHING,
  typing = false,
): {
  state: Pick<
    StackState,
    "cardIndex" | "unreadCardIds" | "heldBackCardIds" | "cardsSeeded" | "listOpen"
  > &
    Partial<Pick<StackState, "records" | "conversation">>;
  noticed: number;
  lostCard: boolean;
} {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const active = stackEntry(prev);
  const prevShownIds = stackOf(prev).map((card) => card.id);
  const heldBack = sameIds(
    prev.heldBackCardIds,
    visibleCards(cards)
      .filter(holdsBack)
      .map((card) => card.id),
  );
  const shown = visibleStack(cards, heldBack, prev.records);
  const prevById = new Map(prev.cards.map((card) => [card.id, card]));
  // A card whose author answered its reply is news even if it stayed
  // shown while its author worked.
  const answered = (card: Card) => {
    const before = prevById.get(card.id);
    return before !== undefined && before.awaiting !== undefined && card.awaiting === undefined;
  };
  // Neither on the stack nor held back before: new to this window.
  const isNew = (card: Card) =>
    (!prevShownIds.includes(card.id) && !prev.heldBackCardIds.includes(card.id)) || answered(card);
  const arrived = prev.cardsSeeded ? shown.filter(isNew).map((card) => card.id) : [];
  // An arrival the focus holds back is news for when it comes back, with no notice now.
  const arrivedBack = prev.cardsSeeded
    ? heldBack.filter((id) => {
        const card = byId.get(id);
        return card !== undefined && isNew(card);
      })
    : [];
  const initialUnread = prev.cardsSeeded
    ? []
    : cards.filter((card) => card.seen === false).map((card) => card.id);
  const legacyUnseen = [
    ...[...prev.unreadCardIds, ...initialUnread].filter(
      (id) => shown.some((card) => card.id === id) || heldBack.includes(id),
    ),
    ...[...arrived, ...arrivedBack].filter((id) => !prev.unreadCardIds.includes(id)),
  ];
  const shared = new Map(
    cards.filter((card) => card.currentUpdateId !== undefined).map((card) => [card.id, card]),
  );
  const unseen = [
    ...new Set([
      ...legacyUnseen.filter((id) => !shared.has(id)),
      ...cards
        .filter((card) => card.currentUpdateId !== undefined && card.currentUpdateSeen !== true)
        .map((card) => card.id),
    ]),
  ];
  // The shown card left: the first unread card comes up, else the card
  // after it, else the one before it (`departureIndex`). Records remain
  // available through paging.
  const stays = shown.findIndex((card) => card.id === active?.id);
  let cardIndex =
    stays >= 0
      ? stays
      : prev.cardsSeeded
        ? departureIndex(shown, unseen, "depart", neighboursOf(prevShownIds, active?.id))
        : firstCardIndex(shown);
  // An entry a conversation tile opened gives the stage back to the
  // conversation as it leaves (`ConversationEntry.opened`).
  const conversation = prev.conversation ?? null;
  const returned =
    conversation?.opened !== undefined && stays < 0 && active?.id === conversation.opened
      ? returnedConversation(conversation)
      : undefined;
  // A card the task raises while its browser view is shown arrives in the
  // view's column, beside the page, and the view keeps the stage
  // (docs/task-browser.md, "A card beside the page").
  const browserTask = active && stays >= 0 ? active.browserTaskId : undefined;
  const docking = browserTask ? arrivedInBrowser(cards, browserTask, arrived) : undefined;
  const records = docking
    ? prev.records.map((held) =>
        "browserTaskId" in held && held.browserTaskId === browserTask
          ? { ...held, arrived: docking.id }
          : held,
      )
    : undefined;
  // A declared continuity card may take the stage only when it arrives,
  // never on an unrelated push or a revision while the reader paged away,
  // and never from a shown entry a person is typing in: it waits as new.
  const forward = shown.findIndex(
    (card) =>
      !isHeldEntry(card) &&
      card.holdsPlace &&
      card.id !== docking?.id &&
      arrived.includes(card.id) &&
      !prevShownIds.includes(card.id),
  );
  // It takes the stage from the conversation too, which then closes; typing
  // in the conversation's message box is not typing in the stage entry.
  const forwards = forward >= 0 && !(typing && stays >= 0 && !conversationShown(prev));
  if (forwards) cardIndex = forward;
  const activeCard = shown[cardIndex];
  const activeId = activeCard?.id;
  const listOpen = listOpenAfter(
    prev,
    stays >= 0,
    shown.length,
    returned ? (returned.listOpen ?? prev.listOpen ?? false) : undefined,
  );
  // Side by side the conversation keeps its own column.
  const nextConversation =
    forwards && !sideBySide(prev) ? null : (returned?.conversation ?? conversation);
  // Neither a lit row of the resting list nor the stack's entry behind the
  // conversation is shown: it stays new (`listRests`).
  const resting =
    listRests({ cardView: prev.cardView, listOpen, viewBand: prev.viewBand }) ||
    conversationShown({ conversation: nextConversation, viewBand: prev.viewBand });
  // A docked arrival is in view: news only once the owner says it was not seen.
  const unread = unseen.filter(
    (id) =>
      shared.has(id) ||
      ((resting || id !== activeId) && (cardIndex !== stays || id !== docking?.id)),
  );

  // Nor is a card waiting on its author's first close-out: still open, only off the stage.
  const waiting = cards.filter((card) => !onStage(card) || card.minimized).map((card) => card.id);
  const kept = new Set([...shown.map((card) => card.id), ...heldBack, ...waiting]);
  return {
    state: {
      cardIndex,
      unreadCardIds: unread,
      heldBackCardIds: heldBack,
      cardsSeeded: true,
      listOpen,
      ...(records ? { records } : {}),
      ...(nextConversation !== conversation ? { conversation: nextConversation } : {}),
    },
    noticed: prev.cardsSeeded
      ? shown.filter(
          (card) =>
            card.id !== activeId &&
            !(cardIndex === stays && card.id === docking?.id) &&
            unread.includes(card.id) &&
            (card.currentUpdateId !== undefined
              ? prevById.get(card.id)?.currentUpdateId !== card.currentUpdateId
              : arrived.includes(card.id)),
        ).length
      : 0,
    // Whether the shown entry really departed: a project hold is not a loss, and
    // a question can close behind its retained record.
    lostCard: active !== undefined && !kept.has(active.id) && !conversationShown(prev),
  };
}

export function withoutKey<T>(values: Record<string, T>, key: string): Record<string, T> {
  const next = { ...values };
  delete next[key];
  return next;
}
