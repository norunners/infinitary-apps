export interface CardStackProps {
  /** 0-based index of the visible card. */
  index?: number;
  /** Total cards in the stack; ghost edges peek above when > 1. */
  count?: number;
  /** Unseen cards before the visible one: an accent dot on "Previous card". */
  unreadBefore?: number;
  /** Unseen cards after the visible one: an accent dot on "Next card". */
  unreadAfter?: number;
  onPrev?: () => void;
  onNext?: () => void;
  /** When the visible card is the only new one, "1 new" is a button whose press marks that card read. */
  onSeeShown?: () => void;
  /** The arrows' key hints (IconButton `keys` and `aria-keyshortcuts`): the window's keys that page the same way. */
  prevKeys?: { keys?: string; "aria-keyshortcuts"?: string };
  nextKeys?: { keys?: string; "aria-keyshortcuts"?: string };
  /** The view switch left of the pager: a segment per view offered (List, Stack, Conversation), the one on the stage lit. */
  viewSwitch?: {
    current: "list" | "stack" | "conversation";
    views: { view: "list" | "stack" | "conversation"; onPress: () => void; keys?: { keys?: string; "aria-keyshortcuts"?: string } }[];
    /** Side by side on a wide window: the views on screen, each lit; `current` is then the column that holds the keyboard, underlined. */
    onScreen?: ("list" | "stack" | "conversation")[];
  };
  /** The list rests in front, or the conversation is on the stage: the pager shows the count in place of the arrows. */
  listing?: boolean;
  width?: number | string;
  /** The currently visible card (a ResponseCard). One at a time, always. */
  children?: React.ReactNode;
  /** Optional style override for the peeking card edges (e.g. acrylic treatments). */
  peekStyle?: React.CSSProperties;
  style?: React.CSSProperties;
}
