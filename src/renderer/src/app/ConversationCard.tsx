import type { SentFile, SentPictures } from "@shared/attachments";
import { type Card, cardPresentation, onStage } from "@shared/cards";
import type {
  ConversationPage,
  ConversationRound,
  ConversationCard as RoundCard,
} from "@shared/conversation";
import { newerRound, sentAsMessage } from "@shared/conversation";
import { formatDate, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { LastTurn } from "@shared/lastTurn";
import { CAPTAIN_COMMAND } from "@shared/through";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useCardFind } from "../cards/cardFind";
import { useCardReadingPlace } from "../cards/cardReadingPlace";
import { SentRows } from "../cards/SentRows";
import { ResponseCard } from "../design/cards/ResponseCard";
import { Badge, type BadgeTone } from "../design/core/Badge";
import { GroupedPills } from "../design/core/GroupedPills";
import { useWindowedRows } from "../design/core/windowedRows";
import { focusWithRing } from "../design/focus";
import {
  type ConversationLoaded,
  conversationReadingPlaceId,
  keepConversationVisit,
  keptConversationVisit,
} from "./conversationVisit";
import { MateMark } from "./LastTurn";
import { conversationHeading } from "./lastTurnWords";
import { conversationFocus, focusHoldsBack, useProjectFocus } from "./projectFocus";
import type { ConversationEntry, ConversationView } from "./stack";
import { useShellStore } from "./store";
import { replyText } from "./takeBack";
import "./conversation.css";

/**
 * The conversation (INF-6337's plan, the captain's Approve and build;
 * docs/composer.md "The conversation"): everything the captain did directly
 * - their messages and the first mate's replies, their presses of a card's
 * buttons and the lines they typed under cards - oldest at the top, the
 * newest at the foot, read a page at a time from the core
 * (`inf:conversation:thread`). Its Cards view lists the cards waiting on
 * them, then the cards they answered. Reading it tells the first mate
 * nothing. Under a project focus the core reads only that project's rounds
 * and those about no project, and Waiting on you holds back the cards the
 * stack holds back (docs/project-focus.md).
 */

/** How close to the oldest end a scroll comes before the next page is read. */
const EDGE_PX = 80;

type Loaded = ConversationLoaded;

/** Newer rounds in `page` replace the same ids; rounds read earlier stay. */
function merged(kept: readonly ConversationRound[], page: readonly ConversationRound[]) {
  const byId = new Map(kept.map((round) => [round.id, round]));
  for (const round of page) byId.set(round.id, round);
  return [...byId.values()].sort(newerRound);
}

/** The strip's two rounds, for a home that cannot answer the read. */
function fallbackRounds(turn: LastTurn | null): ConversationRound[] {
  if (!turn) return [];
  const round = (
    id: string,
    r: Pick<LastTurn, "you" | "reply" | "through" | "files" | "words">,
  ) => ({
    id,
    at: 0,
    kind: "message" as const,
    you: r.you,
    reply: r.reply ?? null,
    ...(r.through ? { through: r.through } : {}),
    ...(r.files && r.words !== undefined ? { files: r.files, words: r.words } : {}),
  });
  return [round("last:1", turn), ...(turn.previous ? [round("last:0", turn.previous)] : [])];
}

/** Where a reader is brought: the newest end, the strip's older message, a pressed round, or the Cards view's top (only a view press sets that). */
type Landing = "newest" | "older" | "top" | { round: string };

/** Where switching to a view brings the reader: Everything at its newest round, Cards at the cards waiting on the captain. */
const VIEW_START: Record<ConversationView, Landing> = { everything: "newest", cards: "top" };

function landingOf(entry: ConversationEntry): Landing {
  if (entry.round !== undefined) return { round: entry.round };
  return entry.at ?? "newest";
}

/**
 * Marks the round an open landed on, and only it; conversation.css outlines
 * it for a moment (INF-6337's plan: "outlined for a moment"). The mark is
 * set again, not kept, so landing on the same round twice outlines it twice.
 */
function landOn(node: HTMLElement): void {
  for (const was of node.parentElement?.querySelectorAll("[data-landed]") ?? [])
    was.removeAttribute("data-landed");
  // A style read between the two restarts the animation on a round marked before.
  void node.offsetWidth;
  node.setAttribute("data-landed", "");
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

function dayWords(at: number, now: number): string {
  if (sameDay(at, now)) return m.shellConversationToday();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(at, yesterday.getTime())) return m.shellConversationYesterday();
  return formatDate(at, { weekday: "long", month: "long", day: "numeric" });
}

const timeWords = (at: number) => formatTime(at, { hour: "numeric", minute: "2-digit" });

const CHIP: Record<RoundCard["presentation"], { tone: BadgeTone; label: () => string }> = {
  note: { tone: "neutral", label: () => m.uiCardKindNote() },
  decision: { tone: "accent", label: () => m.uiCardKindDecision() },
  attention: { tone: "danger", label: () => m.uiCardKindAttention() },
};

const openCard = (cardId: string) => useShellStore.getState().openCardFromConversation(cardId);

/**
 * ↓ and ↑ on a card tile go to the next or the previous tile, as they light
 * the list's rows (docs/keyboard.md, "The conversation"); Enter opens the
 * tile, a button. At either end they stay, as the conversation does not go round.
 */
function stepTiles(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.nativeEvent.isComposing) return;
  const from = event.currentTarget;
  const view = from.closest("[data-conversation]");
  if (!view) return;
  event.preventDefault();
  const tiles = [...view.querySelectorAll<HTMLElement>("[data-conversation-card]")];
  const to = tiles[tiles.indexOf(from) + (event.key === "ArrowDown" ? 1 : -1)];
  if (to) focusWithRing(to);
}

/** A card the captain acted on, drawn small: its kind's chip, its title and its task's key. */
function CardTile({
  card,
  onOpen,
}: {
  card: Pick<RoundCard, "id" | "title" | "presentation" | "taskKey">;
  onOpen: (cardId: string) => void;
}) {
  const chip = CHIP[card.presentation];
  return (
    <button
      type="button"
      className="conversation-tile"
      data-conversation-card={card.id}
      onClick={() => onOpen(card.id)}
      onKeyDown={stepTiles}
    >
      <Badge tone={chip.tone} dot style={{ flexShrink: 0 }}>
        {chip.label()}
      </Badge>
      <span className="conversation-tile-title">{card.title}</span>
      {card.taskKey && <span className="conversation-tile-key">{card.taskKey}</span>}
    </button>
  );
}

function You({
  words,
  through,
  takenBack = false,
  replaces,
  sent,
  files,
}: {
  words: string;
  through?: boolean;
  /** The captain took it back: struck, after a quiet Reverted mark. */
  takenBack?: boolean;
  /** The words of the message it replaced, folded under an Edited mark. */
  replaces?: string | undefined;
  /** What it sent beside the words, drawn under them. */
  sent?: SentPictures | undefined;
  files?: readonly SentFile[] | undefined;
}) {
  const rows = Boolean(sent || files?.length);
  return (
    <>
      <div className="conversation-you">
        {through && (
          <span className="conversation-through">
            {m.shellLastTurnFromCommand({ command: CAPTAIN_COMMAND })}
          </span>
        )}
        {takenBack && (
          <span className="conversation-through" data-conversation-reverted="">
            {m.shellLastTurnReverted()}
          </span>
        )}
        <div
          className="conversation-bubble"
          data-conversation-you=""
          data-taken-back={takenBack ? "" : undefined}
        >
          {words.trim() || (rows ? null : m.shellLastTurnPictureOnly())}
          <SentRows sent={sent} files={files} />
        </div>
      </div>
      {replaces !== undefined && (
        <details className="conversation-edited" data-conversation-edited="">
          <summary>{m.shellConversationEdited()}</summary>
          <div className="conversation-bubble" data-conversation-replaced="">
            {replaces.trim() || m.shellLastTurnPictureOnly()}
          </div>
        </details>
      )}
    </>
  );
}

function Mate({
  words,
  problem = false,
  working = false,
  who = "firstmate",
}: {
  words: string | null;
  problem?: boolean;
  working?: boolean;
  who?: "firstmate" | "crewmate";
}) {
  return (
    <div className="conversation-mate" data-conversation-mate={who}>
      {who === "firstmate" ? (
        <MateMark working={working} />
      ) : (
        <span className="conversation-crew">{m.shellConversationCrewmate()}</span>
      )}
      <div
        className="conversation-words"
        data-conversation-words=""
        data-state={words === null ? "working" : problem ? "problem" : "reply"}
      >
        {words ?? m.shellLastTurnWorking()}
      </div>
    </div>
  );
}

function RoundView({
  round,
  working,
  onOpen,
}: {
  round: ConversationRound;
  /** The first mate works on this message: its mark spins, and the working words stand in for a reply. */
  working: boolean;
  onOpen: (cardId: string) => void;
}) {
  if (round.kind === "message") {
    const reply = round.reply;
    return (
      <>
        <You
          words={round.words ?? round.you}
          through={round.through !== undefined}
          takenBack={round.takenBack === true}
          replaces={round.replaces}
          sent={round.sent}
          files={round.files}
        />
        {reply ? (
          <Mate
            words={replyText(reply, reply.words ?? reply.text)}
            problem={reply.problem === true}
            working={working}
          />
        ) : working ? (
          <Mate words={null} working />
        ) : null}
      </>
    );
  }
  if (round.kind === "choice") {
    return (
      <>
        <CardTile card={round.card} onOpen={onOpen} />
        <You
          words={m.shellConversationChose({ label: round.label })}
          sent={round.sent}
          files={round.files}
        />
      </>
    );
  }
  const answer = round.answer;
  const reply = round.reply;
  return (
    <>
      <CardTile card={round.card} onOpen={onOpen} />
      <You words={round.words ?? round.you} sent={round.sent} files={round.files} />
      {answer ? (
        <Mate words={answer.text} who={answer.who} />
      ) : reply ? (
        <Mate
          words={replyText(reply, reply.words ?? reply.text)}
          problem={reply.problem === true}
          working={working}
        />
      ) : working ? (
        <Mate words={null} working />
      ) : null}
    </>
  );
}

/** No rounds read yet, the same list each draw. */
const NO_ROUNDS: readonly ConversationRound[] = [];

/** A round's height before it is drawn: a message and its reply. */
const ROUND_ESTIMATE_PX = 96;

/** The rounds to draw, as `useWindowedRows` reads them off the card's body. */
type DrawnRounds = Pick<
  ReturnType<typeof useWindowedRows>,
  "start" | "end" | "before" | "after" | "rowRef"
>;

function Everything({
  shown,
  newestMessage,
  busy,
  onOpen,
  drawn,
  gap,
  listRef,
}: {
  /** The rounds oldest first: the newest sits at the foot, nearest the message box. */
  shown: readonly ConversationRound[];
  newestMessage: string | undefined;
  busy: boolean;
  onOpen: (cardId: string) => void;
  drawn: DrawnRounds;
  /** The list's gap between rounds, which a space standing for rounds takes beside it too. */
  gap: number;
  listRef: React.RefObject<HTMLOListElement | null>;
}) {
  const now = Date.now();
  // The rounds above and below the drawn ones stand as a space of their own
  // (docs/renderer.md, "Long lists"), never as the list's padding: a change
  // of padding between a round and the scroller turns scroll anchoring off.
  const space = (height: number, at: string) =>
    height > 0 && (
      <li
        key={at}
        aria-hidden="true"
        className="conversation-space"
        style={{ height: Math.max(0, height - gap) }}
      />
    );
  return (
    <ol ref={listRef} className="conversation-rounds" data-conversation-rounds={shown.length}>
      {space(drawn.before, "space-before")}
      {shown.slice(drawn.start, drawn.end).map((round, drawnIndex) => {
        const index = drawn.start + drawnIndex;
        const before = shown[index - 1];
        const newDay = round.at > 0 && (!before || !sameDay(before.at, round.at));
        // A time is drawn where the minute changes, not on every round in it.
        const newTime =
          round.at > 0 && (newDay || timeWords(before?.at ?? 0) !== timeWords(round.at));
        return (
          <li
            key={round.id}
            ref={drawn.rowRef(round.id)}
            className="conversation-round"
            data-conversation-round={round.id}
            data-kind={round.kind}
          >
            {newDay && (
              <div className="conversation-day">
                <span>{dayWords(round.at, now)}</span>
              </div>
            )}
            {newTime && <div className="conversation-time">{timeWords(round.at)}</div>}
            <RoundView round={round} working={busy && round.id === newestMessage} onOpen={onOpen} />
          </li>
        );
      })}
      {space(drawn.after, "space-after")}
    </ol>
  );
}

type Answered = { card: RoundCard; at: number; words: string };

/** The cards the captain answered, newest first, each once with its newest act. */
function answeredCards(rounds: readonly ConversationRound[], waiting: ReadonlySet<string>) {
  const seen = new Set<string>();
  const answered: Answered[] = [];
  for (const round of rounds) {
    if (round.kind === "message" || seen.has(round.card.id) || waiting.has(round.card.id)) continue;
    seen.add(round.card.id);
    answered.push({
      card: round.card,
      at: round.at,
      words:
        round.kind === "choice"
          ? m.shellConversationYouChose({ label: round.label })
          : m.shellConversationYouReplied({ words: round.words ?? round.you }),
    });
  }
  return answered;
}

function waitingTile(card: Card): Pick<RoundCard, "id" | "title" | "presentation"> {
  return { id: card.id, title: card.title, presentation: cardPresentation(card) };
}

function Cards({
  rounds,
  waiting,
  onOpen,
}: {
  rounds: readonly ConversationRound[];
  waiting: readonly Card[];
  onOpen: (cardId: string) => void;
}) {
  const now = Date.now();
  const answered = answeredCards(rounds, new Set(waiting.map((card) => card.id)));
  if (waiting.length === 0 && answered.length === 0)
    return <p className="conversation-empty">{m.shellConversationNoCards()}</p>;
  const when = (at: number) =>
    sameDay(at, now) ? timeWords(at) : `${dayWords(at, now)} ${timeWords(at)}`;
  return (
    <div className="conversation-cards" data-conversation-cards="">
      {waiting.length > 0 && (
        <section data-conversation-section="waiting">
          <h4 className="conversation-section">{m.shellConversationWaitingOnYou()}</h4>
          <ul>
            {waiting.map((card) => (
              <li key={card.id} className="conversation-card-row">
                <CardTile card={waitingTile(card)} onOpen={onOpen} />
                <span className="conversation-card-fact">{when(card.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {answered.length > 0 && (
        <section data-conversation-section="answered">
          <h4 className="conversation-section">{m.shellConversationAnswered()}</h4>
          <ul>
            {answered.map(({ card, at, words }) => (
              <li key={card.id} className="conversation-card-row">
                <CardTile card={card} onOpen={onOpen} />
                <span className="conversation-card-fact">
                  {words} · {when(at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ConversationCard({
  entry,
  width,
  onDrawn,
  shown = true,
  corner = true,
}: {
  entry: ConversationEntry;
  width: number | string;
  onDrawn?: () => void;
  /** Whether this copy is the one the captain reads, not an unseen one, such as a drawing on its way out. */
  shown?: boolean;
  /**
   * Whether its head draws the corner's buttons: in its own column where it
   * always stands (docs/renderer.md, "Side-by-side views") there is nothing
   * to hide it to.
   */
  corner?: boolean;
}) {
  // Coming back from a card opened from it, the visit so far stands: the
  // rounds read, and the place by `useCardReadingPlace`.
  const focus = conversationFocus(useProjectFocus());
  const [visit] = useState(keptConversationVisit);
  const turn = useShellStore((s) => s.lastTurn);
  const seq = useShellStore((s) => s.lastTurnSeq);
  const replySeq = useShellStore((s) => s.lastTurnReplySeq);
  const busy = useShellStore((s) => s.firstmateBusy);
  const cards = useShellStore((s) => s.cards);
  const [view, setView] = useState<ConversationView>(entry.view ?? "everything");
  // A visit read under another focus holds other rounds: read afresh.
  const [loaded, setLoaded] = useState<Loaded | null>(() =>
    visit && visit.loaded.focus === focus ? visit.loaded : null,
  );
  const [reading, setReading] = useState(false);
  const body = useRef<HTMLDivElement | null>(null);
  const place = useCardReadingPlace(conversationReadingPlaceId, shown);
  const bodyRef = useCallback(
    (element: HTMLDivElement | null) => {
      body.current = element;
      const release = place(element);
      return () => {
        body.current = null;
        release?.();
      };
    },
    [place],
  );
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  /** Where the reader stood from the foot before an older page was read in above. */
  const fromFoot = useRef<number | null>(null);
  const drawn = useRef(false);
  /** The round to bring into view once the rounds are drawn: set on each open and on each view press. */
  const landing = useRef<Landing | null>(visit ? null : landingOf(entry));
  const opened = useRef(entry);
  if (opened.current !== entry) {
    opened.current = entry;
    // Keeping the view or the card it opened is not a new open.
    if (entry.view === undefined && entry.opened === undefined) landing.current = landingOf(entry);
  }
  /** Whether the reader stands at the foot, where a new round keeps them. */
  const atFoot = useRef(visit?.atFoot ?? true);
  /** A pressed round not drawn yet when the open landed: brought into the drawn rounds, then landed on. */
  const landingOn = useRef<string | null>(null);

  const rounds = loaded?.rounds ?? NO_ROUNDS;
  const everything = view === "everything";
  const oldestFirst = useMemo(() => [...rounds].reverse(), [rounds]);
  const keys = useMemo(
    () => (everything ? oldestFirst.map((round) => round.id) : []),
    [everything, oldestFirst],
  );
  const list = useRef<HTMLOListElement | null>(null);
  const [gap, setGap] = useState(0);
  useLayoutEffect(() => {
    if (!list.current) return;
    const read = Number.parseFloat(getComputedStyle(list.current).rowGap);
    if (Number.isFinite(read) && read !== gap) setGap(read);
  });
  const follows = useCallback(
    () =>
      atFoot.current &&
      fromFoot.current === null &&
      landingOn.current === null &&
      (landing.current === null || landing.current === "newest"),
    [],
  );
  // Find in this card reads every round read so far, so all are drawn while its field is open.
  const finding = useCardFind((state) => state.open);
  // The heights measured on this visit, kept with it, so a place kept in
  // pixels lands on the same round when the conversation comes back.
  const [heights] = useState(
    () => (visit && visit.loaded.focus === focus && visit.heights) || new Map<string, number>(),
  );
  const windowed = useWindowedRows({
    scroller: body,
    list,
    keys,
    estimate: ROUND_ESTIMATE_PX,
    gap,
    follow: follows,
    all: finding,
    measured: heights,
  });
  const { sync: syncRows, reveal: revealRows } = windowed;

  useEffect(() => {
    if (shown && loaded) keepConversationVisit({ loaded, atFoot: atFoot.current, heights });
  }, [loaded, shown, heights]);

  useEffect(() => {
    if (entry.view) setView(entry.view);
  }, [entry]);

  // The newest page, read again whenever something the captain did or the
  // first mate said may have added a round; rounds read earlier stay. A new
  // focus starts the reading over, since the rounds read hold other projects.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each is a sign of a new round, read by id
  useEffect(() => {
    let live = true;
    if (loadedRef.current && loadedRef.current.focus !== focus) setLoaded(null);
    window.infinitary.conversation.thread(focus ? { projectId: focus } : undefined).then(
      (page: ConversationPage) => {
        if (!live) return;
        const kept = loadedRef.current;
        const keep = kept && !kept.fallback && kept.focus === focus;
        setLoaded({
          rounds: keep ? merged(kept.rounds, page.rounds) : page.rounds,
          more: keep && kept.rounds.length > page.rounds.length ? kept.more : page.more,
          fallback: false,
          focus,
        });
      },
      () => {
        if (!live) return;
        setLoaded({
          rounds: fallbackRounds(useShellStore.getState().lastTurn),
          more: false,
          fallback: true,
          focus,
        });
      },
    );
    return () => {
      live = false;
    };
  }, [seq, replySeq, busy, cards, focus]);

  // A home that cannot answer the read keeps the strip's rounds current.
  useEffect(() => {
    setLoaded((was) => (was?.fallback ? { ...was, rounds: fallbackRounds(turn) } : was));
  }, [turn]);

  const readEarlier = useCallback(() => {
    const now = loadedRef.current;
    const oldest = now?.rounds.at(-1);
    if (!now?.more || now.fallback || !oldest || reading) return;
    setReading(true);
    const element = body.current;
    const { focus: readFor } = now;
    window.infinitary.conversation
      .thread({
        before: { at: oldest.at, id: oldest.id },
        ...(readFor ? { projectId: readFor } : {}),
      })
      .then(
        (page) => {
          if (element) fromFoot.current = element.scrollHeight - element.scrollTop;
          setLoaded((was) =>
            was && was.focus === readFor
              ? {
                  rounds: merged(was.rounds, page.rounds),
                  more: page.more,
                  fallback: false,
                  focus: readFor,
                }
              : was,
          );
          setReading(false);
        },
        () => setReading(false),
      );
  }, [reading]);

  // After an older page is read in above, the reader stays where they were.
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || fromFoot.current === null) return;
    // The Cards view reads older cards in below, where the reader's place holds itself.
    if (view === "everything") element.scrollTop = element.scrollHeight - fromFoot.current;
    fromFoot.current = null;
    syncRows();
  });

  // A pressed round brought into the drawn rounds is landed on once drawn.
  useLayoutEffect(() => {
    const id = landingOn.current;
    const element = body.current;
    if (id === null || !element) return;
    const node = element.querySelector<HTMLElement>(
      `[data-conversation-round="${CSS.escape(id)}"]`,
    );
    if (!node) return;
    landingOn.current = null;
    node.scrollIntoView({ block: "center" });
    syncRows();
    landOn(node);
  });

  // Each open lands at the round the strip was pressed on; a new round at
  // the foot keeps a reader who stood at the foot there.
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || !loaded) return;
    if (!drawn.current) {
      drawn.current = true;
      onDrawn?.();
    }
    // A page too short to scroll reads the next one now, in either view.
    if (element.scrollHeight <= element.clientHeight && loaded.more) readEarlier();
    const land = landing.current;
    landing.current = null;
    if (view !== "everything") {
      if (land !== null) element.scrollTop = 0;
      return;
    }
    if (land !== null && land !== "newest" && land !== "top") {
      const id = land === "older" ? loaded.rounds.filter(sentAsMessage)[1]?.id : land.round;
      const node = id
        ? element.querySelector<HTMLElement>(`[data-conversation-round="${CSS.escape(id)}"]`)
        : null;
      if (node) {
        node.scrollIntoView({ block: "center" });
        syncRows();
        landOn(node);
      } else if (id && keys.includes(id)) {
        // Not drawn yet: scrolled to where it stands, it draws, and is landed on then.
        landingOn.current = id;
        revealRows(id);
      } else element.scrollTop = element.scrollHeight;
    } else if (land === "newest" || (atFoot.current && fromFoot.current === null)) {
      element.scrollTop = element.scrollHeight;
    }
  }, [loaded, view, onDrawn, readEarlier, keys, revealRows, syncRows]);

  // A stage that cannot draw an empty card waits on nothing: the card shows
  // as soon as the first read settles.
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (drawn.current) return;
      drawn.current = true;
      onDrawn?.();
    }, 500);
    return () => window.clearTimeout(id);
  }, [onDrawn]);

  // The card's body is the scroller; a scroll event does not bubble to the rounds.
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const onScroll = () => {
      atFoot.current = element.scrollHeight - element.scrollTop - element.clientHeight < EDGE_PX;
      const now = loadedRef.current;
      if (shown && now) keepConversationVisit({ loaded: now, atFoot: atFoot.current, heights });
      const atOldest =
        view === "everything"
          ? element.scrollTop < EDGE_PX
          : element.scrollHeight - element.scrollTop - element.clientHeight < EDGE_PX;
      if (atOldest) readEarlier();
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [view, readEarlier, shown, heights]);

  // Cards waiting on the captain: every live card the stack shows, those put
  // aside included, newest first. A card its author ended, or one still
  // waiting on its author's first close-out, waits on nothing of theirs.
  const waiting = cards
    .filter((card) => card.ended === undefined && onStage(card) && !focusHoldsBack(card))
    .sort((a, b) => b.createdAt - a.createdAt);

  return (
    <ResponseCard
      kindChip={false}
      headExtra={
        <span className="conversation-head">
          <h3 className="conversation-heading">{conversationHeading()}</h3>
          <GroupedPills<ConversationView>
            name={m.shellConversationShow()}
            htmlName="conversation-view"
            value={view}
            options={[
              { value: "everything", label: m.shellConversationEverything() },
              { value: "cards", label: m.shellConversationCards() },
            ]}
            onChange={(next) => {
              landing.current = VIEW_START[next];
              setView(next);
              useShellStore.getState().setConversationView(next);
            }}
          />
        </span>
      }
      width={width}
      minHeight={160}
      bodyRef={bodyRef}
      corner={corner}
    >
      <div className="conversation" data-conversation={view}>
        {loaded?.fallback && <p className="conversation-notice">{m.shellConversationPartial()}</p>}
        {reading && view === "everything" && (
          <p className="conversation-notice">{m.shellConversationReadingEarlier()}</p>
        )}
        {view === "everything" ? (
          loaded && rounds.length === 0 ? (
            <p className="conversation-empty">{m.shellConversationEmpty()}</p>
          ) : (
            <Everything
              shown={oldestFirst}
              newestMessage={rounds.find(sentAsMessage)?.id}
              busy={busy}
              onOpen={openCard}
              drawn={windowed}
              gap={gap}
              listRef={list}
            />
          )
        ) : (
          <Cards rounds={rounds} waiting={waiting} onOpen={openCard} />
        )}
        {reading && view === "cards" && (
          <p className="conversation-notice">{m.shellConversationReadingEarlier()}</p>
        )}
      </div>
    </ResponseCard>
  );
}
