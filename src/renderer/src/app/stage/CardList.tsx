import { CARD_LEAVE } from "@shared/cardLeave";
import { type Card, cardPresentation, firstmateOwnCard } from "@shared/cards";
import { formatDate, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useCardTask } from "../../cards/cardTask";
import { HEAD_PROJECTS_SHOWN } from "../../cards/TaskKey";
import { taskKeyIndex } from "../../cards/taskLinks";
import { CARD_MAX_HEIGHT, cardKindChip } from "../../design/cards/ResponseCard";
import { Badge, type BadgeTone } from "../../design/core/Badge";
import { IconButton } from "../../design/core/IconButton";
import { useRestLabel } from "../../design/core/restLabel";
import { StatusDot } from "../../design/core/StatusDot";
import { TaskPriorityMark } from "../../design/core/TaskPriorityMark";
import { TaskKeyText } from "../../design/panel/TaskKey";
import type { CommandKeys } from "../keyHints";
import { isHeldEntry, pagedIndex, type StackEntry } from "../stack";
import "./cardList.css";

/**
 * The card list (design skill CardStack, "The list view"): a 48 px head with
 * the title and put-every-card-aside button, the entries the stack holds
 * (one 44 px row each in the pager's order), and the cards put aside folded
 * at its foot. The head's minus is a Tab stop before the listbox; F6 lands on
 * the listbox's lit row (`cardIndex`), so the window's card commands act on
 * it, and opening a row shows that entry in front of the list.
 */
export type CardListProps = {
  entries: readonly StackEntry[];
  aside: readonly Card[];
  lit: number;
  unreadIds: readonly string[];
  workingIds?: readonly string[];
  width: number;
  /** The list itself is in front, no entry open over it: it takes the keyboard and the pointer. */
  resting: boolean;
  /**
   * The list stands in a column of its own beside the card (docs/renderer.md,
   * "Side-by-side views"): always in reach, it takes the keyboard only when
   * the column is asked to, and the column, not the list, is the window's part.
   */
  column?: boolean;
  minimizeAllKeys?: CommandKeys;
  onLight: (index: number) => void;
  onOpen: (index: number) => void;
  onPutAside: (entry: StackEntry) => void;
  onPutAllAside: () => void;
  onDone: (card: Card) => void;
  onBringBack: (card: Card) => void;
};

const HEAD_HEIGHT = 48;
const ROW_HEIGHT = 44;
/** Two 28 px buttons and their gap: the time and the quick actions share it, so nothing moves. */
const QUICK_WIDTH = 28 * 2 + 4;
/** Open, the cards put aside scroll past this many rows, so the waiting rows above keep room. */
const ASIDE_ROWS_SHOWN = 4;

/** The note's own acknowledgement, when it is the only thing the card asks. */
const doneOf = (card: Card) => (card.actions.length === 0 ? card.noteDone : undefined);

/** When a card arrived: the time today, the date before. */
function arrived(at: number, now = Date.now()): string {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return at >= day.getTime()
    ? formatTime(at, { hour: "numeric", minute: "2-digit" })
    : formatDate(at, { month: "short", day: "numeric" });
}

/** A held view's row: its own heading as the title, and the task it shows, if any. */
function heldHeading(entry: StackEntry): Omit<RowFacts, "chip" | "projects"> {
  const task = (id: string | undefined) => (id ? taskKeyIndex.byId(id) : undefined);
  const of = (heading: string, id: string | undefined) => ({
    key: task(id)?.key ?? "",
    title: heading,
    task: task(id)?.title ?? "",
    about: task(id),
  });
  if (entry.recordTaskId) return of(m.uiCardTaskRecord(), entry.recordTaskId);
  if (entry.browserTaskId) return of(m.cardBrowserWord(), entry.browserTaskId);
  if (entry.crewmateTaskId) return of(m.taskTabCrewmate(), entry.crewmateTaskId);
  if (entry.panelCard) return of(entry.panelCard.title, undefined);
  return of(entry.title || m.cardPastMeta(), undefined);
}

const minusIcon = <path d="M5 12h14" />;
const checkIcon = <path d="m5 12.5 4.5 4.5L19 7.5" />;
const icon = (path: React.ReactNode) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {path}
  </svg>
);

export type RowMark = "working" | "unread" | "none";

/** Which dot a row's left cell draws (INF-9455): working wins over unread. */
export function rowMark(working: boolean, unread: boolean): RowMark {
  if (working) return "working";
  if (unread) return "unread";
  return "none";
}

function WorkingDot({ id }: { id: string }) {
  const label = m.uiCardListWorking();
  const rest = useRestLabel(label, { fact: true });
  return (
    <span
      id={id}
      data-list-row-dot="working"
      {...rest}
      style={{
        ...DOT_CELL,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 6,
        height: 6,
      }}
    >
      <StatusDot tone="busy" label={label} nativeTitle={false} />
    </span>
  );
}

export function CardList({
  entries,
  aside,
  lit,
  unreadIds,
  workingIds = [],
  width,
  resting,
  column = false,
  minimizeAllKeys,
  onLight,
  onOpen,
  onPutAside,
  onPutAllAside,
  onDone,
  onBringBack,
}: CardListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [asideOpen, setAsideOpen] = useState(false);
  const rowId = useId();
  const optionId = (index: number) => `${rowId}-${index}`;
  const litIndex = Math.max(0, Math.min(lit, entries.length - 1));

  // The list takes the keyboard as it comes forward, unless something
  // outside the stage holds it (the message box, a panel).
  const wasResting = useRef(false);
  useLayoutEffect(() => {
    const came = resting && !column && !wasResting.current;
    wasResting.current = resting;
    if (!came) return;
    const focused = document.activeElement;
    const free =
      focused === null ||
      focused === document.body ||
      focused.closest("[data-card-layer]") !== null ||
      focused.closest("[inert]") !== null;
    if (free) listRef.current?.focus({ preventScroll: true });
  }, [resting, column]);

  useLayoutEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-list-index="${litIndex}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [litIndex]);

  // ↓ and ↑ go round past either end, as the pager's arrows do (INF-4541),
  // so neither they nor a key given Move down or Move up, which presses
  // them, dead-ends on the first or last row.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    const last = entries.length - 1;
    const to =
      event.key === "ArrowDown"
        ? pagedIndex(litIndex, entries.length, 1)
        : event.key === "ArrowUp"
          ? pagedIndex(litIndex, entries.length, -1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (to !== null) {
      event.preventDefault();
      if (to !== litIndex) onLight(to);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(litIndex);
    }
  };

  return (
    <div
      data-card-list=""
      data-card-list-resting={resting ? "" : undefined}
      inert={!resting && !column}
      aria-hidden={resting || column ? undefined : true}
      // The stage's depth wrapper moves the list (`CardLayer`); this only
      // keeps the keyboard and readers off it while an entry is open.
      style={{ width, maxWidth: "100%" }}
    >
      <div
        data-card-list-surface=""
        style={{
          display: "grid",
          gridTemplateColumns: LIST_COLUMNS,
          // The head, the waiting rows, and the fold: only the rows give way.
          gridTemplateRows: "auto minmax(0, 1fr) auto",
          columnGap: "var(--space-3)",
          boxSizing: "border-box",
          // The whole surface, its fold included, keeps within the room the
          // stage gives a card, so on a short window it never reaches over
          // the pager under it.
          maxHeight: `min(60vh, 528px, ${CARD_MAX_HEIGHT})`,
          background: "var(--acrylic-bg)",
          border: "1px solid var(--acrylic-border)",
          borderRadius: "var(--radius-l)",
          boxShadow: "var(--acrylic-shadow)",
          overflow: "hidden",
        }}
      >
        <div style={SPAN_ALL}>
          <CardListHead minimizeAllKeys={minimizeAllKeys} onPutAllAside={onPutAllAside} />
        </div>
        <div
          ref={listRef}
          role="listbox"
          tabIndex={0}
          aria-label={m.uiCardListLabel()}
          aria-activedescendant={entries.length > 0 ? optionId(litIndex) : undefined}
          onKeyDown={onKeyDown}
          // The resting list is the window's card part: F6 lands on it, at its lit row.
          data-window-region={resting && !column ? "card" : undefined}
          data-column-start={column ? "" : undefined}
          data-card-list-rows=""
          style={{
            ...ROWS_OF_COLUMNS,
            minHeight: 0,
            overflowY: "auto",
            outline: "none",
            padding: "var(--space-1) 0",
          }}
        >
          {entries.map((entry, index) => (
            <ListRow
              key={entry.id}
              id={optionId(index)}
              entry={entry}
              index={index}
              lit={index === litIndex}
              fresh={unreadIds.includes(entry.id)}
              working={workingIds.includes(entry.id)}
              onPress={() => onOpen(index)}
              onPutAside={() => onPutAside(entry)}
              onDone={onDone}
            />
          ))}
        </div>
        {aside.length > 0 && (
          <div
            data-card-list-aside=""
            style={{ ...ROWS_OF_COLUMNS, borderTop: "1px solid var(--line-1)" }}
          >
            <button
              type="button"
              aria-expanded={asideOpen}
              onClick={() => setAsideOpen((open) => !open)}
              style={{
                all: "unset",
                ...SPAN_ALL,
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-2)",
                width: "100%",
                height: 36,
                padding: "0 var(--space-4)",
                cursor: "pointer",
                fontSize: "var(--text-xs)",
                color: "var(--fg-3)",
              }}
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                aria-hidden="true"
                style={{
                  transform: asideOpen ? "rotate(90deg)" : "none",
                  transition: "transform var(--dur-fast) var(--ease-out)",
                }}
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
              {m.uiCardListAside({ count: aside.length })}
            </button>
            {asideOpen && (
              <div
                data-card-list-aside-rows=""
                style={{
                  ...ROWS_OF_COLUMNS,
                  maxHeight: ASIDE_ROWS_SHOWN * ROW_HEIGHT,
                  overflowY: "auto",
                }}
              >
                {aside.map((card) => (
                  <AsideRow
                    key={card.id}
                    card={card}
                    working={workingIds.includes(card.id)}
                    onPress={() => onBringBack(card)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type RowFacts = {
  chip: { label: string; tone: BadgeTone };
  key: string;
  /** A first mate card's projects' keys, read before its key (#311). */
  projects?: readonly string[];
  title: string;
  task: string;
  /** The task it shows, for its priority mark; none for a card about no task. */
  about?: { priority: number; status: string } | undefined;
};

/**
 * What a card's row says: its kind, its task's key or the first mate after
 * the projects it is about, its title and its task's.
 */
function useCardRow(card: Card): RowFacts {
  const task = useCardTask(card);
  const firstmate = firstmateOwnCard(card);
  return {
    chip: cardKindChip(card.ended ? "ended" : cardPresentation(card)),
    key: firstmate ? m.crewmateFirstmate() : (task?.key ?? ""),
    ...(firstmate && card.projects
      ? { projects: card.projects.map((project) => project.key) }
      : {}),
    title: card.title,
    task: task?.title ?? "",
    about: firstmate ? undefined : (task ?? undefined),
  };
}

/**
 * A row's key as text (a row is one control): a task's key in its split
 * look, or a first mate card's projects in the project part's look, as its
 * head reads them (`CardProjectParts`), then First mate.
 */
function RowKey({ facts }: { facts: Pick<RowFacts, "key" | "projects"> }) {
  if (!facts.projects) return <TaskKeyText>{facts.key}</TaskKeyText>;
  const shown = facts.projects.slice(0, HEAD_PROJECTS_SHOWN);
  const strong = { color: "var(--fg-1)", fontWeight: 500 } as const;
  return (
    <span data-card-list-projects="">
      {shown.map((key, index) => (
        <span key={key}>
          {index > 0 && " · "}
          <span data-project-key-part={key} style={strong}>
            {key}
          </span>
        </span>
      ))}
      {projectsLead(facts.projects).slice(projectsLead(shown).length)}
      {` · ${facts.key}`}
    </span>
  );
}

/**
 * The slot at the head of a row's key cell holding the priority mark of the
 * task it is about (design skill TaskPriorityMark). Every row draws the slot
 * and `cardList.css` gives it room only while some row holds a mark, so keys
 * and titles stay in line down the list.
 */
function RowPriority({ facts }: { facts: Pick<RowFacts, "about"> }) {
  return (
    <span data-list-row-mark="">{facts.about && <TaskPriorityMark task={facts.about} />}</span>
  );
}

/** The key column's least width: `INF-9854` and First mate fit it, so a usual list's titles stay put. */
const KEY_WIDTH = 72;

/** The words a first mate card's row puts before First mate, as its head does (#311). */
function projectsLead(projects: readonly string[]): string {
  const shown = projects.slice(0, HEAD_PROJECTS_SHOWN);
  const more = projects.length - shown.length;
  return [...shown, ...(more > 0 ? [m.cardHeadMoreProjects({ count: String(more) })] : [])].join(
    " · ",
  );
}

/** The kind chip's column fits the widest chip, so every row's key and title line up. */
const CHIP_WIDTH = 104;

/**
 * The surface's columns, which every row takes as a subgrid: the key column
 * is as wide as the widest key of the rows drawn, measured in whatever font
 * and script draws it, so a first mate row's projects and First mate stay
 * whole and every title starts in line. A folded card put aside draws no row,
 * so it widens nothing. With the 12 px gap after it, the first track is a
 * row's 16 px start; the last, after its gap, is its 12 px end. A subgrid
 * row takes no padding of its own: Chromium adds it to the fixed edge
 * tracks' items, which then overlap their neighbours.
 */
const LIST_COLUMNS = [
  "calc(var(--space-4) - var(--space-3))",
  "6px",
  `${CHIP_WIDTH}px`,
  `minmax(calc(${KEY_WIDTH}px + var(--card-list-mark, 0px)), max-content)`,
  "minmax(0, 1fr)",
  `${QUICK_WIDTH}px`,
  "0px",
].join(" ");

const SPAN_ALL: React.CSSProperties = { gridColumn: "1 / -1" };

/** A box of rows that takes the surface's columns and passes them on to its rows. */
const ROWS_OF_COLUMNS: React.CSSProperties = {
  ...SPAN_ALL,
  display: "grid",
  gridTemplateColumns: "subgrid",
  alignContent: "start",
};

/** A row's dot sits after the start track. */
const DOT_CELL: React.CSSProperties = { gridColumnStart: 2 };

const rowGrid: React.CSSProperties = {
  ...ROWS_OF_COLUMNS,
  // A row's one track fills its height, so its cells center in the row, not at its top.
  alignContent: "stretch",
  alignItems: "center",
  height: ROW_HEIGHT,
  cursor: "pointer",
  transition: "background-color var(--dur-fast) var(--ease-out)",
};

const ellipsis: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export function CardListHead({
  minimizeAllKeys,
  onPutAllAside,
}: {
  minimizeAllKeys?: CommandKeys;
  onPutAllAside: () => void;
}) {
  return (
    <div
      data-card-list-head=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "var(--space-3)",
        height: HEAD_HEIGHT,
        paddingInlineStart: 20,
        paddingInlineEnd: 12,
        borderBottom: "1px solid var(--line-1)",
      }}
    >
      <span
        data-card-list-title=""
        style={{
          ...ellipsis,
          minWidth: 0,
          fontSize: "var(--text-md)",
          fontWeight: 500,
          color: "var(--fg-1)",
          letterSpacing: "var(--tracking-display)",
        }}
      >
        {m.uiCardListTitle()}
      </span>
      <IconButton
        data-card-list-put-all-aside=""
        label={m.uiCardPutEveryCardAside()}
        restWords={m.uiCardPutEveryCardAsideRest()}
        tone="neutral"
        keys={minimizeAllKeys?.keys}
        aria-keyshortcuts={minimizeAllKeys?.["aria-keyshortcuts"]}
        data-key-command={minimizeAllKeys?.["data-key-command"]}
        onClick={onPutAllAside}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {minusIcon}
        </svg>
      </IconButton>
    </div>
  );
}

function ListRow({
  id,
  entry,
  index,
  lit,
  fresh,
  working,
  onPress,
  onPutAside,
  onDone,
}: {
  id: string;
  entry: StackEntry;
  index: number;
  lit: boolean;
  fresh: boolean;
  working: boolean;
  onPress: () => void;
  onPutAside: () => void;
  onDone: (card: Card) => void;
}) {
  const held = isHeldEntry(entry);
  const card = useCardRow(entry);
  const heading = held ? heldHeading(entry) : null;
  const done = held ? undefined : doneOf(entry);
  const facts = heading ?? card;
  const newCard = fresh && !held;
  const mark = rowMark(working, newCard);
  const workingId = `${id}-working`;
  // The row's minus is the entry's own corner: a held view's Hide, a card's
  // corner words as its head draws them (an ended card's minus closes it).
  const leave = held
    ? CARD_LEAVE.record.label
    : (entry.corner?.label ?? CARD_LEAVE[cardPresentation(entry)].label);
  return (
    // The listbox holds the keyboard (`aria-activedescendant`); the pointer
    // presses a row, and its quick actions are the pointer's alone - the
    // window's commands do the same from the keyboard on the lit row.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the listbox above takes the keys.
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={lit}
      aria-describedby={mark === "working" ? workingId : undefined}
      data-list-index={index}
      data-list-row-id={entry.id}
      data-list-row-new={newCard ? "" : undefined}
      data-list-row-working={working ? "" : undefined}
      data-list-row-lit={lit ? "" : undefined}
      onClick={onPress}
      style={rowGrid}
    >
      {mark === "working" ? (
        <WorkingDot id={workingId} />
      ) : (
        <span
          aria-hidden="true"
          data-list-row-dot={mark === "unread" ? "unread" : undefined}
          style={{
            ...DOT_CELL,
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: mark === "unread" ? "var(--accent)" : "transparent",
          }}
        />
      )}
      <span style={{ display: "inline-flex" }}>
        {!held && (
          <Badge tone={card.chip.tone} dot>
            {card.chip.label}
          </Badge>
        )}
      </span>
      <span
        data-list-row-key=""
        style={{
          ...ellipsis,
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        <RowPriority facts={facts} />
        <RowKey facts={facts} />
      </span>
      <span style={{ ...ellipsis, fontSize: "var(--text-sm)" }}>
        <span
          data-list-row-title=""
          style={{
            color: newCard ? "var(--fg-1)" : "var(--fg-2)",
            fontWeight: newCard ? 500 : 400,
          }}
        >
          {facts.title}
        </span>
        {facts.task && (
          <span style={{ color: "var(--fg-3)" }}>
            {"  "}
            {facts.task}
          </span>
        )}
      </span>
      <span
        style={{
          position: "relative",
          height: 28,
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
        }}
      >
        {!held && (
          <span
            data-list-row-time=""
            style={{
              // The faded time lies over the quick actions: presses go through it.
              pointerEvents: "none",
              position: "absolute",
              insetInlineEnd: "var(--space-1)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {arrived(entry.createdAt)}
          </span>
        )}
        <span
          data-list-row-quick=""
          // The quick actions stay in the page under the time, so the
          // window's Done reaches a note's check on the lit row.
          style={{
            display: "inline-flex",
            gap: 4,
          }}
        >
          {done && (
            <IconButton
              label={done.label}
              size={28}
              tabIndex={-1}
              data-answer-done-control=""
              onClick={(event) => {
                event.stopPropagation();
                onDone(entry);
              }}
            >
              {icon(checkIcon)}
            </IconButton>
          )}
          <IconButton
            label={leave}
            size={28}
            tabIndex={-1}
            data-list-put-aside=""
            onClick={(event) => {
              event.stopPropagation();
              onPutAside();
            }}
          >
            {icon(minusIcon)}
          </IconButton>
        </span>
      </span>
    </div>
  );
}

function AsideRow({
  card,
  working,
  onPress,
}: {
  card: Card;
  working: boolean;
  onPress: () => void;
}) {
  const row = useCardRow(card);
  const workingId = useId();
  return (
    <button
      type="button"
      data-list-aside-row={card.id}
      data-list-row-working={working ? "" : undefined}
      aria-describedby={working ? workingId : undefined}
      onClick={onPress}
      style={{
        all: "unset",
        boxSizing: "border-box",
        width: "100%",
        ...rowGrid,
        opacity: 0.72,
      }}
    >
      {working ? <WorkingDot id={workingId} /> : <span style={DOT_CELL} />}
      <span style={{ display: "inline-flex" }}>
        <Badge tone={row.chip.tone} dot>
          {row.chip.label}
        </Badge>
      </span>
      <span
        data-list-row-key=""
        style={{
          ...ellipsis,
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        <RowPriority facts={row} />
        <RowKey facts={row} />
      </span>
      <span style={{ ...ellipsis, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {row.title}
        {row.task && <span style={{ color: "var(--fg-3)" }}>{`  ${row.task}`}</span>}
      </span>
      <span
        style={{
          textAlign: "end",
          paddingInlineEnd: "var(--space-1)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        {arrived(card.createdAt)}
      </span>
    </button>
  );
}
