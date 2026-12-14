import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Badge } from "../core/Badge";
import { IconButton } from "../core/IconButton";
import { useRestLabel } from "../core/restLabel";
import { motionEase, motionToken } from "../motion";

const csIcoS = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** The stack's design width; the stage narrows it on a narrow window. */
export const CARD_STACK_WIDTH = 800;

/** How far each peek stands above and inside the one in front of it, px. */
export const CARD_PEEK_STEP = 7;

/** The unread dot on an arrow that leads to an unseen card (design skill CardStack). */
const unreadDot: React.CSSProperties = {
  position: "absolute",
  top: 6,
  right: 6,
  width: 6,
  height: 6,
  borderRadius: "var(--radius-pill)",
  background: "var(--accent)",
  boxShadow: "0 0 0 2px var(--bg-0)",
  pointerEvents: "none",
};

type CommandKeyHint = { keys?: string | undefined; "aria-keyshortcuts"?: string | undefined };

/** The stage's three views, in the switch's order (docs/renderer.md, "The center views"). */
export type CardStageView = "list" | "stack" | "conversation";

/**
 * The switch between the stage's views beside the pager (design skill
 * CardStack, "The view switch"): a segment per view it offers, in their row
 * order, the view on the stage lit. A press on a segment shows its view.
 * Side by side (docs/renderer.md, "Side-by-side views") every view on screen
 * is lit, the one whose column holds the keyboard underlined, and a press on
 * a lit segment puts the keyboard in its column.
 */
export type CardViewSwitch = {
  /** The view on the stage; side by side, the column that holds the keyboard. */
  current: CardStageView;
  views: readonly { view: CardStageView; onPress: () => void; keys?: CommandKeyHint }[];
  /** Side by side: the views on screen, each lit. */
  onScreen?: readonly CardStageView[];
};

/** The switch's icon side, px: each icon is drawn on a grid of this many units. */
const SWITCH_ICON = 16;

// 1 px lines on half-unit coordinates of a SWITCH_ICON-unit grid, so at one
// device pixel per px each line fills whole pixels instead of blurring
// across two (INF-10906's plan). Scaling a 24-unit drawing down cannot.
const SWITCH_ICONS: Record<CardStageView, React.ReactNode> = {
  list: (
    <>
      <path d="M6.5 3.5h7M6.5 7.5h7M6.5 11.5h7" />
      <path strokeLinecap="square" d="M2.5 3.5h1M2.5 7.5h1M2.5 11.5h1" />
    </>
  ),
  stack: (
    <>
      <rect x="2.5" y="5.5" width="11" height="8" rx="2" />
      <path d="M4.5 2.5h7" />
    </>
  ),
  conversation: (
    <path d="M2.5 5.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H9.5L8 13.5l-1.5-2h-2a2 2 0 0 1-2-2Z" />
  ),
};

const switchLabel = (view: CardStageView) =>
  view === "list"
    ? m.uiCardListShow()
    : view === "stack"
      ? m.uiCardListStack()
      : m.shellConversationHeading();

/** The mark under the segment whose column holds the keyboard, side by side: 12 by 1 px, 2 px above the button's foot, in the segment's own color. */
const FOCUSED_LINE: React.CSSProperties = {
  position: "absolute",
  insetInlineStart: "calc(50% - 6px)",
  // From the padding box, inside the button's 1 px border.
  bottom: 1,
  width: 12,
  height: 1,
  background: "currentColor",
  pointerEvents: "none",
};

/**
 * The view switch's segments: one button each, the lit one pressed. At rest
 * only the lit views show, in the quiet tone with no outline; the pointer
 * over the switch or the keyboard in it brings in the others, the hairline
 * track and the lit views' fill. The hidden ones keep their room, so nothing
 * moves as they come in.
 */
function ViewSegments({ viewSwitch }: { viewSwitch: CardViewSwitch }) {
  const [pointer, setPointer] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const open = pointer || keyboard;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons, not a form's fieldset
    <span
      role="group"
      aria-label={m.uiCardViews()}
      onPointerEnter={() => setPointer(true)}
      onPointerLeave={() => setPointer(false)}
      // Only the keyboard's focus opens it: a press leaves its button
      // focused, and the switch closes once the pointer leaves.
      onFocus={(event) => setKeyboard(event.target.matches(":focus-visible"))}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setKeyboard(false);
      }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 1,
        border: "1px solid",
        borderColor: open ? "var(--line-1)" : "transparent",
        borderRadius: "var(--radius-pill)",
        transition: "border-color var(--dur-fast) var(--ease-out)",
      }}
    >
      {viewSwitch.views.map(({ view, onPress, keys }) => {
        const columns = viewSwitch.onScreen;
        const lit = columns ? columns.includes(view) : view === viewSwitch.current;
        const focused = columns !== undefined && view === viewSwitch.current;
        return (
          <span
            key={view}
            data-card-view={view}
            data-lit={lit ? "" : undefined}
            data-focused={focused ? "" : undefined}
            style={{
              display: "inline-flex",
              opacity: lit || open ? 1 : 0,
              transition: "opacity var(--dur-fast) var(--ease-out)",
            }}
          >
            <IconButton
              label={switchLabel(view)}
              size={SWITCH_ICON + 8}
              tone="quiet"
              aria-pressed={lit}
              aria-current={focused ? "true" : undefined}
              onClick={lit && !columns ? undefined : onPress}
              style={{
                position: "relative",
                // A button's own inline padding would leave the icon 10 px of
                // its 16 inside a 24 px button and shrink it to fit.
                padding: 0,
                ...(lit && open ? { color: "var(--fg-1)", background: "var(--bg-3)" } : {}),
              }}
              {...(lit && !columns ? {} : keys)}
            >
              <svg
                width={SWITCH_ICON}
                height={SWITCH_ICON}
                viewBox={`0 0 ${SWITCH_ICON} ${SWITCH_ICON}`}
                {...csIcoS}
                strokeWidth={1}
                aria-hidden="true"
              >
                {SWITCH_ICONS[view]}
              </svg>
              {focused && <span aria-hidden="true" style={FOCUSED_LINE} />}
            </IconButton>
          </span>
        );
      })}
    </span>
  );
}

export type CardStackProps = {
  index?: number;
  count?: number;
  /** The number names a destination whose drawing has not replaced the held one yet. */
  pendingPage?: boolean;
  /** Unseen cards before the shown one: a dot on "Previous card". */
  unreadBefore?: number;
  /** Unseen cards after the shown one: a dot on "Next card". */
  unreadAfter?: number;
  /** The shown update is still unseen until the owner confirms its drawn reading. */
  unreadCurrent?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  /** A press on "N new": shows the next new card besides the shown one (INF-4541). */
  onNew?: () => void;
  /**
   * A press on "1 new" when the shown card is the only new one: sends that
   * card's sighting at once, the press itself being someone there (INF-13019).
   */
  onSeeShown?: (() => void) | undefined;
  /** A new card besides the shown one that "N new" has not yet shown (`newCardIndex`). */
  newLeft?: boolean;
  /**
   * How the destination was selected, for the page number's slide: 1 or -1 an
   * arrow's way, so going round from the last card to the first still slides
   * forward; 0 a jump, which changes the number at once. Unset reads the way
   * from the numbers.
   */
  turn?: 1 | -1 | 0 | undefined;
  /** The arrows' key hints: the keys that page the same way from anywhere in the window. */
  prevKeys?: CommandKeyHint;
  nextKeys?: CommandKeyHint;
  newKeys?: CommandKeyHint;
  width?: number | string;
  children?: React.ReactNode;
  style?: React.CSSProperties;
  /** Stage-only maximum envelope; the pager never follows measured shell height. */
  envelopeHeight?: string;
  /** The switch between the stage's views, hung left of the pager. */
  viewSwitch?: CardViewSwitch | undefined;
  /**
   * The list rests on the stage, or the conversation is on it: the count of
   * cards stands where the arrows and number are.
   */
  listing?: boolean;
};

export function CardStack({
  index = 0,
  count = 1,
  pendingPage = false,
  unreadBefore = 0,
  unreadAfter = 0,
  unreadCurrent = false,
  onPrev,
  onNext,
  onNew,
  onSeeShown,
  newLeft = true,
  turn,
  prevKeys,
  nextKeys,
  newKeys,
  width = CARD_STACK_WIDTH,
  children,
  style,
  envelopeHeight,
  viewSwitch,
  listing = false,
}: CardStackProps) {
  const unread = unreadBefore + unreadAfter + Number(unreadCurrent);
  // Once "N new" has shown each new card besides the shown one it goes away,
  // as on the phone, rather than going round (INF-7399); the arrows' dots
  // still mark the cards that stay new.
  const badge = unread > 0 && (newLeft || unreadBefore + unreadAfter === 0);
  return (
    <div
      data-card-envelope={envelopeHeight ? "" : undefined}
      style={{ position: "relative", width, height: envelopeHeight, ...style }}
    >
      <div
        data-card-slot=""
        style={{
          position: envelopeHeight ? "absolute" : "relative",
          width: "100%",
          top: envelopeHeight ? "50%" : undefined,
          transform: envelopeHeight ? "translateY(-50%)" : undefined,
        }}
      >
        <div style={{ position: "relative" }}>{children}</div>
      </div>
      {(count > 1 || viewSwitch) && (
        <div
          data-card-pager-lane=""
          data-card-pager={count > 1 ? "" : undefined}
          data-pager-position={count > 1 ? index + 1 : undefined}
          data-pager-count={count > 1 ? count : undefined}
          style={{
            display: "flex",
            justifyContent: "center",
            marginTop: 10,
            position: envelopeHeight ? "absolute" : undefined,
            top: envelopeHeight ? "100%" : undefined,
            width: "100%",
          }}
        >
          <div
            style={{
              position: "relative",
              display: "flex",
              alignItems: "center",
              gap: 6,
              minHeight: 28,
            }}
          >
            {viewSwitch && (
              // Outside the centred group's flow, as the badge is on its
              // other side, so nothing moves as the switch changes.
              <span
                data-card-view-switch={viewSwitch.current}
                style={{
                  position: "absolute",
                  right: "100%",
                  marginInlineEnd: "var(--space-2)",
                  display: "inline-flex",
                }}
              >
                <ViewSegments viewSwitch={viewSwitch} />
              </span>
            )}
            {count > 1 && (
              // The count and the arrows share one cell, the one not in use
              // hidden, so the switch and the badge stay put as the view changes.
              <div style={{ display: "grid", justifyItems: "center", alignItems: "center" }}>
                <span
                  data-card-list-count={listing ? "" : undefined}
                  aria-hidden={listing ? undefined : true}
                  style={{
                    gridArea: "1 / 1",
                    visibility: listing ? "visible" : "hidden",
                    fontFamily: "var(--font-mono)",
                    fontSize: "var(--text-xs)",
                    color: "var(--fg-3)",
                    lineHeight: "28px",
                    whiteSpace: "nowrap",
                  }}
                >
                  {m.uiCardListCount({ count })}
                </span>
                <div
                  style={{
                    gridArea: "1 / 1",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    visibility: listing ? "hidden" : "visible",
                  }}
                >
                  <PagerArrows
                    index={index}
                    pendingPage={pendingPage}
                    count={count}
                    turn={turn}
                    unreadBefore={unreadBefore}
                    unreadAfter={unreadAfter}
                    onPrev={onPrev}
                    onNext={onNext}
                    prevKeys={prevKeys}
                    nextKeys={nextKeys}
                  />
                </div>
              </div>
            )}
            {badge && (
              // Outside the centred arrow group's flow, so the arrows never
              // move under the pointer as the badge comes and goes.
              <span
                role="status"
                style={{
                  position: "absolute",
                  left: "100%",
                  marginInlineStart: "var(--space-2)",
                  whiteSpace: "nowrap",
                }}
              >
                {/* A new card besides the shown one: a press shows it. The shown
                    card alone, its sighting not yet confirmed, is marked read by
                    a press; the resting list's count is only counted. */}
                {unreadBefore + unreadAfter > 0 && !listing ? (
                  <NewBadgeButton
                    count={unread}
                    onPress={onNew}
                    keys={newKeys}
                    description={m.uiCardStackShowNew()}
                  />
                ) : onSeeShown && !listing ? (
                  <NewBadgeButton
                    count={unread}
                    onPress={onSeeShown}
                    keys={undefined}
                    description={m.uiCardStackMarkShownRead()}
                  />
                ) : (
                  <Badge tone="accent" mono>
                    {m.uiCardStackNew({ count: unread })}
                  </Badge>
                )}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The arrows and the page number between them. */
function PagerArrows({
  index,
  pendingPage,
  count,
  turn,
  unreadBefore,
  unreadAfter,
  onPrev,
  onNext,
  prevKeys,
  nextKeys,
}: Pick<CardStackProps, "onPrev" | "onNext" | "prevKeys" | "nextKeys" | "turn"> & {
  index: number;
  pendingPage: boolean;
  count: number;
  unreadBefore: number;
  unreadAfter: number;
}) {
  return (
    <>
      <span style={{ position: "relative", display: "inline-flex" }}>
        <IconButton label={m.uiCardStackPrevious()} size={28} onClick={onPrev} {...prevKeys}>
          <svg width="14" height="14" viewBox="0 0 24 24" {...csIcoS} aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </IconButton>
        {unreadBefore > 0 && <span data-unread-dot="before" style={unreadDot} />}
      </span>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        <span data-pager-number="" style={{ opacity: pendingPage ? 0.4 : undefined }}>
          <PagerNumber value={index + 1} count={count} turn={turn} />
        </span>{" "}
        / {count}
      </span>
      <span style={{ position: "relative", display: "inline-flex" }}>
        <IconButton label={m.uiCardStackNext()} size={28} onClick={onNext} {...nextKeys}>
          <svg width="14" height="14" viewBox="0 0 24 24" {...csIcoS} aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </IconButton>
        {unreadAfter > 0 && <span data-unread-dot="after" style={unreadDot} />}
      </span>
    </>
  );
}

/** "N new" as a button: the badge's own look, with the pager arrows' hover and focus. */
function NewBadgeButton({
  count,
  onPress,
  keys,
  description,
}: {
  count: number;
  onPress: (() => void) | undefined;
  keys: CommandKeyHint | undefined;
  /** What a press does, read on rest and by a screen reader. */
  description: string;
}) {
  const [hover, setHover] = useState(false);
  const restLabel = useRestLabel(description, { keys: keys?.keys });
  return (
    <button
      {...restLabel}
      type="button"
      data-card-new=""
      aria-keyshortcuts={keys?.["aria-keyshortcuts"]}
      aria-description={description}
      onClick={onPress}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "inline-flex",
        padding: 0,
        border: "none",
        background: "transparent",
        borderRadius: "var(--radius-s)",
        cursor: "pointer",
      }}
    >
      <Badge
        tone="accent"
        mono
        style={{
          boxShadow: hover ? "inset 0 0 0 1px var(--accent)" : undefined,
          transition: "box-shadow var(--dur-fast) var(--ease-out)",
        }}
      >
        {m.uiCardStackNew({ count })}
      </Badge>
    </button>
  );
}

/** Decorative depth belongs inside the entry drawing, so it shares that
 * drawing's readiness, opacity and departure instead of outliving it.
 * Each peek reaches one step into the front card's top edge, and the card
 * is drawn over it: the peeks paint at `zIndex: -1`, so the entry that
 * holds them must isolate its painting (`StageEntry`), or they would fall
 * behind the stage itself.
 */
export function CardPeeks({ count, style }: { count: number; style?: React.CSSProperties }) {
  const peekBase: React.CSSProperties = {
    position: "absolute",
    background: "var(--acrylic-bg)",
    backdropFilter: "var(--acrylic-blur)",
    WebkitBackdropFilter: "var(--acrylic-blur)",
    border: "1px solid var(--acrylic-border)",
    borderBottom: "none",
    borderRadius: "var(--radius-l) var(--radius-l) 0 0",
    height: 14,
    zIndex: -1,
  };
  return (
    <>
      {count > 2 && (
        <div
          data-card-peek=""
          style={{
            ...peekBase,
            left: 2 * CARD_PEEK_STEP,
            right: 2 * CARD_PEEK_STEP,
            top: -2 * CARD_PEEK_STEP,
            ...style,
          }}
        />
      )}
      {count > 1 && (
        <div
          data-card-peek=""
          style={{
            ...peekBase,
            left: CARD_PEEK_STEP,
            right: CARD_PEEK_STEP,
            top: -CARD_PEEK_STEP,
            ...style,
          }}
        />
      )}
    </>
  );
}

/** How far the page number slides as it changes, px. */
const PAGER_NUMBER_TRAVEL = 12;

/**
 * The selected position slides at the arrow press, even if the previous
 * drawing has to stay while the destination gets ready. It uses `--dur-page`, so
 * 20 → 1 by the next arrow slides as a step forward; a jump ("N new") and a
 * change of count (a close, an arrival) change it at once.
 */
function PagerNumber({
  value,
  count,
  turn,
}: {
  value: number;
  count: number;
  turn: 1 | -1 | 0 | undefined;
}) {
  const [leaving, setLeaving] = useState<{ value: number; dir: 1 | -1 } | null>(null);
  const [last, setLast] = useState({ value, count });
  if (last.value !== value || last.count !== count) {
    setLast({ value, count });
    if (last.value !== value) {
      const dir = turn ?? (value > last.value ? 1 : -1);
      setLeaving(last.count === count && dir !== 0 ? { value: last.value, dir } : null);
    }
  }
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!leaving || !el) return;
    const duration = motionToken(el, "--dur-page");
    const [out, into] = Array.from(el.children) as HTMLElement[];
    if (duration <= 0 || !out || !into) {
      setLeaving(null);
      return;
    }
    const easing = motionEase(el);
    const travel = PAGER_NUMBER_TRAVEL * leaving.dir;
    const gone = out.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: `translateY(${-travel}px)` },
      ],
      { duration, easing, fill: "forwards" },
    );
    const come = into.animate(
      [
        { opacity: 0, transform: `translateY(${travel}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration, easing },
    );
    gone.onfinish = () => setLeaving(null);
    return () => {
      gone.cancel();
      come.cancel();
    };
  }, [leaving]);
  if (!leaving) return <>{value}</>;
  return (
    <span ref={box} style={{ display: "inline-grid", overflow: "hidden", verticalAlign: "bottom" }}>
      <span aria-hidden="true" style={{ gridArea: "1 / 1" }}>
        {leaving.value}
      </span>
      <span style={{ gridArea: "1 / 1" }}>{value}</span>
    </span>
  );
}
