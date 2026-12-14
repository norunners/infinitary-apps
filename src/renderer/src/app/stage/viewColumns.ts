import { CARD_SIZES } from "../../cards/cardGeometry";
import { THREAD_STAGE_MARGIN } from "../../cards/threadGeometry";
import {
  type CenterView,
  conversationShown,
  LIST_LEAST,
  type StackState,
  sideBySide,
  stackOf,
} from "../stack";

/**
 * The stage's views side by side on a wide window (INF-10197's approved
 * plan, part 3, and its question 3, "All three once the room beside the
 * card would otherwise sit empty"; docs/renderer.md, "Side-by-side views").
 * The arithmetic lives here, away from the DOM, so
 * `viewColumns.test.ts` can walk every stage width and every state.
 *
 * Columns count from a full-size card, never the shown one, so paging
 * between cards of different widths never changes how many columns stand.
 */

/** The list's column. */
export const LIST_COLUMN = 440;
/** The conversation's column. */
export const CONVERSATION_COLUMN = 560;
/** The air between two columns. */
export const COLUMN_GAP = 16;
/** The card's column: the widest card, which its thread ladder stays inside. */
export const CARD_COLUMN = CARD_SIZES.full;
/**
 * Room beside a full-size card from which one more column stands: the
 * widest of the two that can join it, since the conversation swaps in for
 * the list there.
 */
export const TWO_COLUMNS_FROM = Math.max(LIST_COLUMN, CONVERSATION_COLUMN) + COLUMN_GAP;
/** Room beside a full-size card from which both the list and the conversation stand. */
export const THREE_COLUMNS_FROM = LIST_COLUMN + CONVERSATION_COLUMN + 2 * COLUMN_GAP;

/** How many views stand side by side: 1 is one view, as on a narrow window. */
export type ColumnBand = 1 | 2 | 3;

/**
 * The band for a stage `stage` app pixels wide: the window less the docked
 * side panels' symmetric room (`ShellLayout.railsWidth`), so the display
 * setting and the app's Size change it.
 */
export function columnBand(stage: number): ColumnBand {
  const room = stage - THREAD_STAGE_MARGIN - CARD_COLUMN;
  if (room >= THREE_COLUMNS_FROM) return 3;
  if (room >= TWO_COLUMNS_FROM) return 2;
  return 1;
}

/** What decides the columns besides the band: the stack's length and whether the conversation is open. */
export type ColumnFacts = {
  band: ColumnBand;
  /** Entries on the stack; none shows the first mate alone. */
  count: number;
  /** The conversation is open, in front or behind a card a tile opened. */
  conversation: boolean;
};

/**
 * The views on screen in their row order, or null for one view: the list
 * beside the card from two columns, the conversation in its place once it
 * opens there, and all three from three, the conversation always (question
 * 3). The list stands only with the fewest entries it draws (`LIST_LEAST`);
 * an empty stack stands no columns.
 */
export function columnsOnScreen({ band, count, conversation }: ColumnFacts): CenterView[] | null {
  if (band === 1 || count === 0) return null;
  const list = count >= LIST_LEAST;
  if (band === 2) {
    if (conversation) return ["stack", "conversation"];
    return list ? ["list", "stack"] : ["stack"];
  }
  return list ? ["list", "stack", "conversation"] : ["stack", "conversation"];
}

/** Where each column on screen stands, in px from the stage's centre to its left edge, and how wide. */
export type ColumnPlace = { view: CenterView; left: number; width: number };

/**
 * The columns' places: the list 440, the card at `card` (its own width up to
 * `CARD_COLUMN`), the conversation 560, `COLUMN_GAP` apart, the group
 * centred on the stage; room left over stays as even margins.
 */
export function columnPlaces(views: readonly CenterView[], card: number): ColumnPlace[] {
  const widthOf = (view: CenterView) =>
    view === "list"
      ? LIST_COLUMN
      : view === "conversation"
        ? CONVERSATION_COLUMN
        : Math.min(card, CARD_COLUMN);
  const total =
    views.reduce((sum, view) => sum + widthOf(view), 0) +
    COLUMN_GAP * Math.max(0, views.length - 1);
  let left = -total / 2;
  return views.map((view) => {
    const place = { view, left, width: widthOf(view) };
    left += place.width + COLUMN_GAP;
    return place;
  });
}

/**
 * The views the row offers side by side, in its order: the list with
 * `LIST_LEAST` entries, the stack, and the conversation, which `views.left`
 * and `views.right` walk.
 */
export function columnRow(count: number): CenterView[] {
  return count >= LIST_LEAST ? ["list", "stack", "conversation"] : ["stack", "conversation"];
}

/** The column `dir` of `from` in the row, on screen or not; undefined past either end. */
export function columnBeside(count: number, from: CenterView, dir: 1 | -1): CenterView | undefined {
  const row = columnRow(count);
  const at = row.indexOf(from);
  return at < 0 ? undefined : row[at + dir];
}

/**
 * What showing `to` does to the columns (`focusColumn`): `open` the
 * conversation where it is not on screen, `close` it where the list it
 * stands in place of is asked for, else nothing. Null when `to` cannot
 * stand: the list with fewer than `LIST_LEAST` entries.
 */
export function columnChange(facts: ColumnFacts, to: CenterView): "open" | "close" | "none" | null {
  const on = columnsOnScreen(facts);
  if (!on) return null;
  if (on.includes(to)) return "none";
  if (to === "conversation") return "open";
  if (to === "list" && facts.count >= LIST_LEAST) return "close";
  return null;
}

/**
 * Where Esc in column `at` goes (docs/keyboard.md, "Side-by-side views"):
 * the column focus came from while it is still on screen, else the card's;
 * from the list, nowhere.
 * In the conversation it also closes it where it can close: in two columns,
 * where it stands in place of the list; in three it always stands.
 */
export function columnEscape(
  facts: ColumnFacts,
  at: CenterView,
  from: CenterView | null,
): { close: boolean; to: CenterView | null } {
  // The list is the row's start: Esc there closes nothing, as on the resting list.
  if (at === "list") return { close: false, to: null };
  const close = at === "conversation" && facts.band === 2;
  const after = columnsOnScreen({ ...facts, conversation: facts.conversation && !close }) ?? [];
  const back = from !== null && from !== at && after.includes(from) ? from : null;
  if (back) return { close, to: back };
  if (at === "stack") return { close, to: null };
  return { close, to: after.includes("stack") ? "stack" : null };
}

/**
 * Whether the conversation stays when fewer columns stand, from the column
 * the keyboard was last in, as the approved plan's preview decides every
 * change of width: one view keeps it, in front, only when it was last in it;
 * two columns close it only when the list was, so from three it stays
 * beside the card.
 */
export function keepsConversation(band: ColumnBand, last: CenterView | null): boolean {
  return band === 1 ? last === "conversation" : last !== "list";
}

/**
 * Whether the conversation is on screen: the view on the stage, or its own
 * column side by side. The strip of the last turn gives way to it
 * (docs/composer.md, "The conversation"), since it holds the same rounds whole.
 */
export function conversationOnScreen(
  s: Parameters<typeof stackOf>[0] & Partial<Pick<StackState, "conversation" | "viewBand">>,
): boolean {
  if (conversationShown(s)) return true;
  if (!sideBySide(s)) return false;
  const on = columnsOnScreen({
    band: s.viewBand ?? 1,
    count: stackOf(s).length,
    conversation: s.conversation != null,
  });
  return on?.includes("conversation") ?? false;
}
