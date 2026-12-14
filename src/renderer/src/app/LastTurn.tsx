import type { ConversationCard, StripRound } from "@shared/conversation";
import * as m from "@shared/i18n/messages.generated";
import { KEYBOARD_COMMANDS } from "@shared/keyboard";
import type { LastRound } from "@shared/lastTurn";
import { CAPTAIN_COMMAND } from "@shared/through";
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { prefersReducedMotion } from "../character/reducedMotion";
import { IconButton, useRestLabel } from "../design";
import { useOverflowTitle } from "../design/core/overflowTitle";
import { useWholeWords } from "../design/core/wholeWords";
import { useCommandKeys } from "./keyHints";
import {
  fadeKey,
  getFade,
  markReplyAnnounced,
  replyAnnounced,
  replyAnnouncementKey,
  subscribeFade,
  syncFade,
} from "./lastTurnFade";
import { conversationFocus, useProjectFocus } from "./projectFocus";
import { LAST_TURN_GAP, lastTurnLane } from "./promptGeometry";
import { type ConversationEntry, conversationShown, stackOf } from "./stack";
import { conversationOnScreen } from "./stage/viewColumns";
import { useShellStore } from "./store";
import { shownStrip, stripRoundHeight } from "./strip";
import { replyText, revertControlFor, revertibleFor } from "./takeBack";
import "./lastTurn.css";

/**
 * The last turn above the input (FI3-1089's plan, redrawn as INF-1770's
 * Chat layout, the captain's Approve and build; behavior documented in
 * docs/composer.md "The last turn"): the captain's last two rounds. A
 * message round is the captain's words in a soft grey bubble on the right
 * and, under them, the reply as plain type beside the first mate's mark on
 * the left. A card round (./strip, INF-6337's plan) is one 22 px row: the
 * card's glyph and title, then the filled bubble (Chose “…” for a press of
 * the card's button, INF-9586's plan, or the typed words), with no reply
 * line. The older round sits above at half strength; while a
 * card is up only the newest shows.
 *
 * While the Firstmate works, the newest round's mark turns ember and spins
 * (INF-2483's plan, the captain's Approve and build: "turn the mark to
 * orange and spin it"); a message with no reply yet shows the spinning mark
 * and "Working…" in its reply's place. Working never hides a reply. Becoming the older round starts 15
 * seconds of visible reading time (./lastTurnFade), after which only that
 * round dissolves, even during work; the newest stays until the next round. Each
 * reply line, and a card round's name, is a button that opens the
 * conversation at that round (./ConversationCard, docs/composer.md "The
 * conversation"), as a press on the round anywhere does unless it selected
 * words, so no press on the strip opens a card; the captain's words
 * are plain text. While the conversation is the shown entry, or stands in its own column, the strip is
 * not drawn: the conversation holds the same rounds whole. A line too long for its row ends on its last whole word
 * and an ellipsis, never part way through a word (../design/core/wholeWords);
 * resting on a cut line shows its whole text and pauses the count.
 *
 * Its words and busy signal are shell state (./store `lastTurn`,
 * `firstmateBusy`); this component owns only the moves a class change
 * cannot sequence: the rounds gliding up as a new one enters, the oldest
 * leaving, and the working words leaving before the reply rises in.
 */

/**
 * The working words beside the spinning mark: the captain's own word. This
 * and `PICTURE_ONLY_WORDS` are worded as the module loads (English, before
 * any language is set) for a spec; the rounds word them when shown.
 */
export const WORKING_WORDS = m.shellLastTurnWorking();
export { PICTURE_ONLY_WORDS } from "./lastTurnWords";

/** The lane whose width bounds each line, which the lines' own words never size. */
const LANE = "[data-last-turn]";
/** A leaving round or set of words is gone after --dur-fast. */
const LEAVE_MS = 160;
/** One whole turn of the working mark: INF-2483's chosen steady turn at 2.0 s. */
export const MARK_TURN_MS = 2000;
/** The hexagon looks the same every sixth of a turn, so it comes to rest on one. */
const MARK_REST_DEG = 60;

/**
 * The Firstmate's line: working, its words so far while the turn that read
 * the message writes them (`firstmate_writing`), or the reply line.
 */
type Mate =
  | { kind: "working" }
  | { kind: "writing"; text: string }
  | { kind: "reply"; text: string; problem: boolean };

function mateOf(
  busy: boolean,
  round: LastRound,
  writing: { askId: string; text: string } | null,
): Mate | null {
  if (round.reply)
    return { kind: "reply", text: replyText(round.reply), problem: round.reply.problem === true };
  if (!busy) return null;
  return writing && round.askId !== undefined && writing.askId === round.askId
    ? { kind: "writing", text: writing.text }
    : { kind: "working" };
}

/**
 * Lucide's `undo-2`: the revert control's glyph, the captain's pick over a
 * button that says its words ("use a \"revert\" icon or something like that").
 */
const REVERT_GLYPH = (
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
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
  </svg>
);

/**
 * The revert control beside the newest message while it may be taken back
 * (docs/composer.md "The last turn"): an icon with no words of its own, its
 * label and any key drawn on rest or focus. Its press is its own, never the
 * round's, so it opens no conversation.
 */
function RevertControl({ onRevert }: { onRevert: () => void }) {
  const keys = useCommandKeys("message.take-back");
  return (
    <IconButton
      label={m.shellLastTurnRevert()}
      keys={keys.keys}
      aria-keyshortcuts={keys["aria-keyshortcuts"]}
      size={20}
      className="revert"
      // lastTurn.css shows it on rest or focus and sets its color.
      style={{ opacity: undefined, color: undefined, transition: undefined }}
      data-last-turn-revert=""
      onClick={(event) => {
        event.stopPropagation();
        onRevert();
      }}
    >
      {REVERT_GLYPH}
    </IconButton>
  );
}

/**
 * What a change of line swaps on: the words so far keep one key as they
 * grow, so each piece that arrives draws in place rather than replaying the
 * leave and rise.
 */
function mateKey(mate: Mate | null): string {
  if (mate === null) return "";
  if (mate.kind === "reply") return `reply:${mate.problem}:${mate.text}`;
  return mate.kind;
}

/**
 * The first mate's mark, the app's hexagon, beside each reply line. While
 * the Firstmate works it turns ember (lastTurn.css) and spins one steady
 * turn every MARK_TURN_MS; when work ends it eases on to the next resting
 * sixth of a turn over --dur-med as it fades back to cyan. Under reduced
 * motion it turns ember and stands still.
 */
export function MateMark({ working }: { working: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const spin = useRef<Animation | null>(null);
  useEffect(() => {
    const mark = ref.current;
    if (!mark || typeof mark.animate !== "function") return;
    if (working) {
      spin.current?.cancel();
      if (prefersReducedMotion()) return;
      spin.current = mark.animate([{ rotate: "0deg" }, { rotate: "360deg" }], {
        duration: MARK_TURN_MS,
        iterations: Number.POSITIVE_INFINITY,
      });
      return;
    }
    const turning = spin.current;
    spin.current = null;
    if (!turning) return;
    const at = (((Number(turning.currentTime) || 0) % MARK_TURN_MS) / MARK_TURN_MS) * 360;
    turning.cancel();
    if (prefersReducedMotion()) return;
    const style = getComputedStyle(mark);
    mark.animate(
      [{ rotate: `${at}deg` }, { rotate: `${Math.ceil(at / MARK_REST_DEG) * MARK_REST_DEG}deg` }],
      {
        duration: Number.parseFloat(style.getPropertyValue("--dur-med")) || 0,
        easing: style.getPropertyValue("--ease-out").trim() || "ease-out",
      },
    );
  }, [working]);
  useEffect(() => () => spin.current?.cancel(), []);
  return (
    <svg
      ref={ref}
      className="mark"
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth="1.2"
      aria-hidden="true"
      data-last-turn-mark=""
      data-working={working ? "" : undefined}
    >
      <polygon className="o" points="8,1.2 13.9,4.6 13.9,11.4 8,14.8 2.1,11.4 2.1,4.6" />
      <polygon className="i" points="12,8 10,11.46 6,11.46 4,8 6,4.54 10,4.54" />
      <circle className="d" cx="8" cy="8" r="1.3" stroke="none" />
    </svg>
  );
}

/**
 * One ref for a line's words: the rest label's measure of whether they are
 * cut, and the cut that ends them on a whole word.
 */
function useCuttingRef(
  title: (node: HTMLElement | null) => void,
  cut: (node: HTMLElement | null) => void,
): (node: HTMLElement | null) => void {
  return useCallback(
    (node: HTMLElement | null) => {
      title(node);
      cut(node);
    },
    [title, cut],
  );
}

const REPLY_COMMAND_WORDS = KEYBOARD_COMMANDS["firstmate.reply"].label;

/**
 * A round's one button on the strip, the reply line or a card round's name,
 * opens the conversation at its round. On the newest round it names Open
 * the conversation's key in the app's label on rest, after its words when
 * they are cut short, else after the command's own words (docs/keyboard.md,
 * "Key hints"). With no `opens` it is no button, and only cut words show.
 */
function useOpensConversation(
  opens: ConversationEntry | undefined,
  { older, cut, quiet = false }: { older: boolean; cut: string | undefined; quiet?: boolean },
) {
  const openConversation = useShellStore((s) => s.openConversation);
  const keys = useCommandKeys(opens && !older ? "firstmate.reply" : null);
  const rest = useRestLabel(
    quiet ? undefined : (cut ?? (opens && keys.keys ? REPLY_COMMAND_WORDS : undefined)),
    { keys: keys.keys },
  );
  const button = opens
    ? {
        type: "button" as const,
        "aria-keyshortcuts": keys["aria-keyshortcuts"],
        "data-key-command": keys["data-key-command"],
        onClick: (event: MouseEvent) => {
          // The round's own press opens it too: one open per press.
          event.stopPropagation();
          openConversation(opens);
        },
      }
    : undefined;
  return { rest, button };
}

/** The Firstmate's line, swapping its words with a leave and a rise. */
function MateLine({
  target,
  busy,
  announce,
  older,
  opens,
}: {
  target: Mate | null;
  /** The Firstmate works: the mark spins beside the working words or the reply. */
  busy: boolean;
  announce: boolean;
  older: boolean;
  /** Where the reply's press opens the conversation; null where the reply is plain words. */
  opens: ConversationEntry | null | undefined;
}) {
  const [shown, setShown] = useState<Mate | null>(target);
  const [leaving, setLeaving] = useState(false);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const targetRef = useRef(target);
  targetRef.current = target;
  const key = mateKey(target);

  useEffect(() => {
    const next = targetRef.current;
    if (mateKey(shownRef.current) === key) {
      setLeaving(false);
      return;
    }
    // The first words take the working words' place at once, and the reply
    // line takes theirs at once: the words are already on screen, and a
    // leave would hold the first of them back.
    if (
      shownRef.current === null ||
      shownRef.current.kind === "writing" ||
      next?.kind === "writing" ||
      prefersReducedMotion()
    ) {
      setShown(next);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const id = window.setTimeout(() => {
      setShown(next);
      setLeaving(false);
    }, LEAVE_MS);
    return () => window.clearTimeout(id);
  }, [key]);

  const reply = shown?.kind === "reply" ? shown : null;
  // The words so far grow without a new key, so they are read from the target.
  const writing =
    shown?.kind === "writing" ? (target?.kind === "writing" ? target.text : shown.text) : null;
  const mateWords = reply ? reply.text : (writing ?? m.shellLastTurnWorking());
  // A reply that follows its own words so far keeps their place, with no
  // second rise: it stays one reply.
  const wrote = useRef(false);
  if (shown?.kind === "writing") wrote.current = true;
  else if (shown?.kind !== "reply") wrote.current = false;
  const saidKey =
    shown?.kind === "writing" || (reply && wrote.current)
      ? "writing"
      : reply
        ? `reply:${reply.text}`
        : "working";
  const mateFit = useOverflowTitle(shown ? mateWords : undefined);
  const mateCut = useWholeWords(shown ? mateWords : undefined, LANE);
  const mateRef = useCuttingRef(mateFit.ref, mateCut);
  // A reply is a button that opens it whole; the working words, and a reply that opens nothing, are not.
  const Bubble = reply && opens !== null ? "button" : "span";
  const replyButton = useOpensConversation(reply ? (opens ?? undefined) : undefined, {
    older,
    cut: mateFit.title,
    quiet: !reply,
  });
  return (
    <>
      <div className="row mate">
        {shown && (
          <>
            <MateMark working={busy} />
            <span className="line">
              <Bubble
                {...(replyButton.button
                  ? { ...replyButton.rest, ...replyButton.button }
                  : { title: mateFit.title })}
                data-last-turn-bubble="firstmate"
                data-state={
                  shown.kind === "reply" ? (reply?.problem ? "problem" : "reply") : shown.kind
                }
                data-working={busy && shown.kind !== "working" ? "" : undefined}
              >
                <span
                  // Newer words enter as new text, so the rise replays for each.
                  key={saidKey}
                  className="said"
                  data-leaving={leaving ? "" : undefined}
                >
                  <span className="words" data-last-turn-words="" ref={mateRef}>
                    {mateWords}
                  </span>
                </span>
              </Bubble>
            </span>
          </>
        )}
      </div>
      {/* The newest reply is read out once as it arrives, never the working words. */}
      {!older && (
        <div className="status" role="status" aria-live="polite" aria-atomic="true">
          {announce && reply && !leaving ? reply.text : ""}
        </div>
      )}
    </>
  );
}

/** The card a round acted on, as the strip names it. */
type RoundCard = Pick<ConversationCard, "id" | "title">;

/**
 * The card's name before the captain's act on it (INF-6337's plan): a small
 * card glyph and the title. On a card round it is the round's one Tab stop
 * and opens the conversation at that round, as a reply line does
 * (INF-6623's plan: no press on the strip opens a card; the conversation's
 * tile does). Where a message names the card, its reply line is that stop and
 * the name is plain text.
 */
function CardName({
  card,
  leaving,
  older,
  opens,
}: {
  card: RoundCard;
  leaving: boolean;
  older: boolean;
  /** Where the name's press opens the conversation; absent, the name is plain text. */
  opens?: ConversationEntry;
}) {
  const fit = useOverflowTitle(leaving ? undefined : card.title);
  const cut = useWholeWords(card.title, LANE);
  const ref = useCuttingRef(fit.ref, cut);
  const { rest, button } = useOpensConversation(opens, {
    older,
    cut: fit.title,
    quiet: leaving,
  });
  const glyph = (
    <svg className="glyph" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="1.5" y="2" width="9" height="8" rx="1.5" stroke="currentColor" />
      <path d="M3.75 5h4.5M3.75 7.25h2.75" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
  const words = (
    <span className="words" data-last-turn-words="" ref={ref}>
      {card.title}
    </span>
  );
  if (!button)
    return (
      <span {...rest} className="card-name" data-last-turn-card={card.id}>
        {glyph}
        {words}
      </span>
    );
  return (
    <button {...rest} {...button} className="card-name" data-last-turn-card={card.id}>
      {glyph}
      {words}
    </button>
  );
}

export function LastTurnRound({
  round,
  busy,
  older = false,
  leaving = false,
  fading = false,
  announce = true,
  card,
  act,
  opens = {},
  onRevert,
}: {
  round: LastRound;
  /** The Firstmate works on the newest round. */
  busy: boolean;
  /** The round before the newest: drawn at half strength, never read out. */
  older?: boolean;
  /** The round a newer message pushes out: visible as it leaves, out of the a11y tree. */
  leaving?: boolean;
  /** The reading time has ended: the older round dissolves in place. */
  fading?: boolean;
  /** A remount of a reply already read out says nothing. */
  announce?: boolean;
  /** The card the round acted on: its name stands before the captain's words. */
  card?: RoundCard;
  /**
   * A card round that is not also a message (INF-6337's plan): a press of
   * one of the card's buttons, drawn as Chose “…” in the filled bubble
   * (INF-9586's plan), or a line typed under a crewmate's card. Either is
   * one row, with no reply line; while it is the newest and the Firstmate
   * works, the row starts with the spinning mark and no words (the captain's
   * choice in INF-6365's review).
   */
  act?: "choice" | "reply";
  /**
   * Where a press on the round opens the conversation; null where it opens
   * nothing, as in the card overlay's message box (docs/card-overlay.md).
   */
  opens?: ConversationEntry | null;
  /** The newest message may still be taken back: the revert control stands beside it. */
  onRevert?: () => void;
}) {
  const writing = useShellStore((s) => s.firstmateWriting);
  const said = (round.words ?? round.you).trim();
  const file = round.files?.[0];
  const base =
    said || (file ? (file.pasted ? m.sentFilePasted() : file.name) : m.shellLastTurnPictureOnly());
  const you = act === "choice" ? m.shellConversationChose({ label: base }) : base;
  const youFit = useOverflowTitle(leaving ? undefined : you);
  const youCut = useWholeWords(you, LANE);
  const youRef = useCuttingRef(youFit.ref, youCut);
  return (
    <div
      data-last-turn-pair=""
      onClick={(event) => {
        if (leaving || fading || opens === null) return;
        // A press that ends a drag across words keeps the selection.
        const selection = event.currentTarget.ownerDocument.getSelection();
        if (selection && !selection.isCollapsed) return;
        useShellStore.getState().openConversation(opens);
      }}
      data-older={older ? "" : undefined}
      data-leaving={leaving ? "" : undefined}
      data-fading={fading ? "" : undefined}
      data-card-round={act}
      data-taken-back={round.takenBack ? "" : undefined}
      inert={leaving || fading}
      aria-hidden={leaving || undefined}
    >
      <div className="row you">
        {act && busy && !older ? (
          <span className="card-working" data-last-turn-card-working="">
            <MateMark working />
          </span>
        ) : null}
        {round.through ? (
          <span className="through" data-last-turn-through="">
            {m.shellLastTurnFromCommand({ command: CAPTAIN_COMMAND })}
          </span>
        ) : null}
        {card ? (
          <CardName
            card={card}
            leaving={leaving}
            older={older}
            {...(act && opens ? { opens } : {})}
          />
        ) : null}
        {onRevert && !act && !older && !leaving ? <RevertControl onRevert={onRevert} /> : null}
        {round.takenBack ? (
          <span className="reverted" data-last-turn-reverted="">
            {m.shellLastTurnReverted()}
          </span>
        ) : null}
        <span
          data-last-turn-bubble="you"
          data-choice={act === "choice" ? "" : undefined}
          title={youFit.title}
        >
          <span className="words" data-last-turn-words="" ref={youRef}>
            {you}
          </span>
        </span>
      </div>
      {act ? null : (
        <MateLine
          target={mateOf(busy && !older, round, writing)}
          busy={busy && !older}
          announce={announce && !older}
          older={older}
          opens={opens}
        />
      )}
    </div>
  );
}

function windowAwake(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

function messageCovered(): boolean {
  return document.documentElement.hasAttribute("data-card-maximized");
}

/**
 * Whether the stage is up: a card or another stack entry, or the
 * conversation, a view of the stage of its own. Then only the newest round shows.
 */
export function useCardUp(): boolean {
  return useShellStore((s) => stackOf(s).length > 0 || conversationShown(s));
}

/** Whether the conversation is on the stage or in its own column: it holds the strip's rounds whole. */
function useConversationShown(): boolean {
  return useShellStore(conversationOnScreen);
}

type Shown = { strip: StripRound; older: boolean };
/** A round leaving, drawn where it stood. */
type Outgoing = Shown & { top: number };

/** The rounds to draw, oldest first, the last of them the newest. */
function shownOf(strip: readonly StripRound[]): Shown[] {
  return strip.map((round, index) => ({ strip: round, older: index < strip.length - 1 }));
}

/** Where a press on a round opens the conversation: at its id, or the older message on a home that gives none. */
function opensAt(strip: StripRound, older: boolean): ConversationEntry {
  if (strip.id !== undefined) return { round: strip.id };
  return older ? { at: "older" } : {};
}

function StripRoundView({
  shown,
  busy,
  leaving = false,
  fading = false,
  announce = false,
  onRevert,
}: {
  shown: Shown;
  busy: boolean;
  leaving?: boolean;
  fading?: boolean;
  announce?: boolean;
  onRevert?: () => void;
}) {
  const { strip, older } = shown;
  const common = {
    older,
    leaving,
    fading,
    announce,
    opens: opensAt(strip, older),
    ...(strip.card ? { card: strip.card } : {}),
  };
  if (strip.kind === "message")
    return (
      <LastTurnRound
        round={strip.round}
        busy={busy}
        {...common}
        {...(onRevert ? { onRevert } : {})}
      />
    );
  return (
    <LastTurnRound
      round={
        strip.kind === "choice"
          ? { you: strip.label, reply: null }
          : { you: strip.you, reply: null, ...(strip.files ? { files: strip.files } : {}) }
      }
      busy={busy}
      act={strip.kind}
      {...common}
    />
  );
}

export function LastTurn() {
  const turn = useShellStore((s) => s.lastTurn);
  const seq = useShellStore((s) => s.lastTurnSeq);
  const replySeq = useShellStore((s) => s.lastTurnReplySeq);
  const page = useShellStore((s) => s.stripPage);
  const cards = useShellStore((s) => s.cards);
  const threads = useShellStore((s) => s.threads);
  const busy = useShellStore((s) => s.firstmateBusy);
  const view = useShellStore((s) => s.view);
  const takeBackLast = useShellStore((s) => s.takeBackLast);
  const thisMac = useShellStore((s) => s.thisMac);
  const focus = conversationFocus(useProjectFocus());
  const cardUp = useCardUp();
  // The revert control stands until the minute ends, then a render takes it away.
  const [, setTick] = useState(0);
  useEffect(() => {
    const wait = revertibleFor(turn, Date.now());
    if (wait === null) return;
    const id = window.setTimeout(() => setTick((tick) => tick + 1), wait);
    return () => window.clearTimeout(id);
  }, [turn]);
  const revertAsk = revertControlFor(turn, Date.now(), thisMac);
  const conversationShown = useConversationShown();
  const fade = useSyncExternalStore(subscribeFade, getFade, getFade);
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const [hovering, setHovering] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [focused, setFocused] = useState(false);
  const [awake, setAwake] = useState(windowAwake);
  const [covered, setCovered] = useState(messageCovered);
  const shownRef = useRef<{ rounds: Shown[]; newest: string | undefined } | null>(null);
  /** Where each round stood after the last render, and the render before it. */
  const tops = useRef(new Map<string, number>());
  const earlierTops = useRef(new Map<string, number>());
  const rootRef = useRef<HTMLDivElement>(null);
  /** The reply this mount read out, so a later render does not clear the live region. */
  const spoken = useRef<string | null>(null);
  // Behind a card the strip shows only the newest round, so the clock reads the whole strip.
  const fullStrip = useMemo(
    () => shownStrip({ lastTurn: turn, lastTurnSeq: seq, stripPage: page }, false),
    [turn, seq, page],
  );
  const strip = useMemo(() => (cardUp ? fullStrip.slice(-1) : fullStrip), [fullStrip, cardUp]);
  const key = fadeKey(fullStrip);
  const newestKey = fullStrip.at(-1)?.key;
  // Only a message's reply is read out, and only while that message is the newest round.
  const announcement =
    fullStrip.at(-1)?.kind === "message" ? replyAnnouncementKey(turn, replySeq) : null;
  const readable =
    view === "home" && !cardUp && !hovering && !selecting && !focused && awake && !covered;

  // The page of the conversation the strip draws its rounds from, read
  // again whenever a message, a reply, a card or a card's thread may have
  // added a round, and when the project focus changes which rounds it
  // holds (docs/composer.md "The last turn").
  // biome-ignore lint/correctness/useExhaustiveDependencies: each is a sign of a new round
  useEffect(() => {
    void useShellStore.getState().loadStripPage();
  }, [seq, replySeq, cards, threads, focus]);

  // The clock lives outside this component, so Settings unmounting it only pauses.
  useEffect(() => {
    syncFade(key, readable);
    return () => syncFade(key, false);
  }, [key, readable]);

  if (announcement && spoken.current !== announcement && !replyAnnounced(announcement))
    spoken.current = announcement;

  useEffect(() => {
    if (fade.phase === "hidden") {
      setHovering(false);
      setSelecting(false);
    }
  }, [fade.phase]);

  useEffect(() => {
    if (!announcement) return;
    // After this mount sticks. A strict-mode remount cancels the mark, so the
    // reply is still read out; a later return from Settings is not.
    const id = window.setTimeout(() => markReplyAnnounced(announcement), 0);
    return () => window.clearTimeout(id);
  }, [announcement]);

  useEffect(() => {
    const refreshAwake = () => setAwake(windowAwake());
    const refreshCovered = () => setCovered(messageCovered());
    refreshAwake();
    refreshCovered();
    const onSelection = () => {
      const root = rootRef.current;
      const sel = document.getSelection();
      const node = sel?.anchorNode ?? null;
      setSelecting(Boolean(root && node && !sel?.isCollapsed && root.contains(node)));
    };
    document.addEventListener("visibilitychange", refreshAwake);
    window.addEventListener("focus", refreshAwake);
    window.addEventListener("blur", refreshAwake);
    document.addEventListener("selectionchange", onSelection);
    const observer = new MutationObserver(refreshCovered);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-card-maximized"],
    });
    return () => {
      document.removeEventListener("visibilitychange", refreshAwake);
      window.removeEventListener("focus", refreshAwake);
      window.removeEventListener("blur", refreshAwake);
      document.removeEventListener("selectionchange", onSelection);
      observer.disconnect();
    };
  }, []);

  const hidden = key !== null && fade.key === key && fade.phase === "hidden";
  const fading = key !== null && fade.key === key && fade.phase === "fading";
  const rounds = shownOf(strip);
  const lane = lastTurnLane(rounds.map((shown) => stripRoundHeight(shown.strip)));

  // A new round pushes the oldest out: it leaves over --dur-fast from where
  // it stood while the rest glide up. Only a new newest round pushes; a card
  // going up or down shows or hides the older round in place.
  useEffect(() => {
    const now = shownOf(strip);
    const before = shownRef.current;
    shownRef.current = { rounds: now, newest: newestKey };
    if (!before || before.newest === newestKey || prefersReducedMotion()) return;
    const gone = before.rounds.find(
      (round) => !now.some((kept) => kept.strip.key === round.strip.key),
    );
    if (!gone) return;
    setOutgoing({ ...gone, older: true, top: earlierTops.current.get(gone.strip.key) ?? 0 });
    const id = window.setTimeout(() => setOutgoing(null), LEAVE_MS + 60);
    return () => window.clearTimeout(id);
  }, [strip, newestKey]);

  // The glide: a round that stays starts from where it stood and eases to
  // its new place over --dur-med. Reduced motion lands it at once.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const nodes = root.querySelectorAll<HTMLElement>(":scope > [data-round]:not([data-outgoing])");
    const next = new Map<string, number>();
    for (const node of nodes) {
      const at = node.dataset.round ?? "";
      const top = node.offsetTop;
      next.set(at, top);
      const was = tops.current.get(at);
      if (was === undefined || was === top || prefersReducedMotion()) continue;
      const style = getComputedStyle(node);
      node.animate([{ translate: `0 ${was - top}px` }, { translate: "0 0" }], {
        duration: Number.parseFloat(style.getPropertyValue("--dur-med")) || 0,
        easing: style.getPropertyValue("--ease-out").trim() || "ease-out",
      });
    }
    earlierTops.current = tops.current;
    tops.current = next;
  });

  if (rounds.length === 0 || conversationShown) return null;
  return (
    <div
      data-last-turn=""
      data-last-turn-rounds={rounds.length}
      data-last-turn-fade={hidden ? "hidden" : fading ? "fading" : "shown"}
      // The rounds' own heights and the gaps between them; the slot hangs from the input's top edge.
      style={{ height: lane - LAST_TURN_GAP }}
      ref={rootRef}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
    >
      {outgoing && !rounds.some((round) => round.strip.key === outgoing.strip.key) && (
        <div data-round={outgoing.strip.key} data-outgoing="" style={{ top: outgoing.top }}>
          <StripRoundView shown={outgoing} busy={false} leaving />
        </div>
      )}
      {rounds.map((shown) =>
        shown.older && hidden ? null : (
          <div key={shown.strip.key} data-round={shown.strip.key} className="slot">
            <StripRoundView
              shown={shown}
              busy={busy && shown.strip.key === newestKey}
              fading={shown.older && fading}
              announce={!shown.older && spoken.current === announcement}
              {...(revertAsk &&
              shown.strip.kind === "message" &&
              shown.strip.round.askId === revertAsk
                ? { onRevert: () => void takeBackLast() }
                : {})}
            />
          </div>
        ),
      )}
    </div>
  );
}
