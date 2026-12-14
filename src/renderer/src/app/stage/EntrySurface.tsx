import { cardPresentation } from "@shared/cards";
import type { Theme } from "@shared/preferences";
import { type CSSProperties, lazy, Suspense, useCallback, useRef, useState } from "react";
import { dockedCardOf } from "../../cards/browserRequest";
import { CardThread, ReplyRow, ThreadCue } from "../../cards/CardThread";
import { shownCardSize } from "../../cards/cardGeometry";
import { PastCardColumn, PastCardUnreadable, PastThreadColumn } from "../../cards/PastCard";
import type { CollectAnswers } from "../../cards/PrototypeBody";
import { RevisionNavigation } from "../../cards/RevisionNavigation";
import type { StageRole } from "../../cards/SurfaceReveal";
import { CARD_MAX_HEIGHT, cardFloor } from "../../design/cards/ResponseCard";
import { useCardKind } from "../../plugins/host";
import { ConversationCard } from "../ConversationCard";
import { scrollShownCard } from "../cardStage";
import { mainMessageRefusal } from "../composer";
import type { StackEntry } from "../stack";
import { useShellStore } from "../store";
import { BrowserRequestColumn, BrowserRequestLine } from "./BrowserRequestColumn";
import type { EntryView } from "./entryView";
import { StackedCard, type StackedCardProps } from "./StackedCard";

// A task's record, its crewmate, its browser and a panel's card load the
// first time one is shown, never with the window, whose first frame draws
// only the home view (docs/renderer.md, "What the first frame loads").
const RecordCard = lazy(() =>
  import("../../cards/RecordCard").then((module) => ({ default: module.RecordCard })),
);
const PanelCardView = lazy(() =>
  import("../../cards/PanelCardView").then((module) => ({ default: module.PanelCardView })),
);
const CrewmateView = lazy(() =>
  import("../../cards/CrewmateView").then((module) => ({ default: module.CrewmateView })),
);
const TaskBrowserView = lazy(() =>
  import("../../cards/TaskBrowserView").then((module) => ({ default: module.TaskBrowserView })),
);

/** The one surface a live card and its thread share (`CardSurface`). */
const PAIR_SURFACE: CSSProperties = {
  boxSizing: "border-box",
  background: "var(--acrylic-bg)",
  backdropFilter: "var(--acrylic-blur)",
  WebkitBackdropFilter: "var(--acrylic-blur)",
  border: "1px solid var(--acrylic-border)",
  borderRadius: "var(--radius-l)",
  boxShadow: "var(--acrylic-shadow)",
  overflow: "hidden",
};

/**
 * ONE container for a live card, its thread and its reply row (the
 * captain's tweak 1): one surface, one border, one radius, one shadow, and
 * a single hairline between the columns - the thread column's own left
 * border. The card, its body and its reply field keep their place in this
 * tree whether the thread is beside the card or not, so opening, closing or
 * moving the thread never rebuilds the body or the field (FI3-596): only
 * the grid's columns change. The floor is the card's own (ResponseCard's
 * 340 px), held here so the reply row under a lone card counts within it.
 */
function CardSurface({
  beside,
  thread,
  children,
}: {
  beside: boolean;
  thread: number;
  children: React.ReactNode;
}) {
  return (
    <div
      data-card-surface=""
      data-card-pair={beside ? "" : undefined}
      style={{
        ...PAIR_SURFACE,
        display: "grid",
        gridTemplateColumns: beside ? `minmax(0, 1fr) ${thread}px` : "minmax(0, 1fr)",
        gridTemplateRows: "minmax(0, 1fr) auto",
        maxHeight: CARD_MAX_HEIGHT,
        minHeight: cardFloor(340),
      }}
    >
      {children}
    </div>
  );
}

/**
 * A past card's starter puts its words at the head of the main message box,
 * unsent, as a live card's does; a held box takes none.
 */
function draftFromPastCard(text: string): void {
  const shell = useShellStore.getState();
  if (mainMessageRefusal(shell) === null) shell.beginDraft(text);
}

/**
 * One stack entry's surface - a live card with its thread, a task record,
 * or a past card - for whichever role it has on the stage. Only the shown
 * entry is `active`: a prepared successor draws its body alone, and a
 * leaving drawing keeps its look, but neither can act.
 */
export function EntrySurface({
  entry,
  view,
  role,
  active,
  theme,
  slot,
  drawKey,
  onDrawn,
  onHeld,
  onBorn,
  onInteraction,
  onClose,
  onAction,
  onPicture,
  onThread,
  working,
}: {
  entry: StackEntry;
  view: EntryView;
  role: StageRole;
  active: boolean;
  theme: Theme;
  /** The mount this surface belongs to on the stage (`stageSlots.ts`). */
  slot: string;
  /** The document this entry is drawing now, at its width. */
  drawKey: string;
  onDrawn: (slot: string, key: string) => void;
  /** A prepared page drew held, or was refused or stopped (`HtmlCardBody` `onHeld`). */
  onHeld: (slot: string, key: string, failed: boolean) => void;
  onBorn: (slot: string) => void;
  onInteraction: (() => void) | undefined;
  onClose: () => void;
  onAction: StackedCardProps["onAction"];
  onPicture: StackedCardProps["onPicture"];
  /** The thread collapses (false) or opens (true); `byKey` when a key pressed it. Shown entry only. */
  onThread?: ((open: boolean, byKey: boolean) => void) | undefined;
  working: boolean;
}) {
  const kind = useCardKind(
    entry.recordTaskId
      ? "task-record"
      : !entry.pastCardId &&
          !entry.conversation &&
          !entry.browserTaskId &&
          !entry.crewmateTaskId &&
          !entry.panelCard
        ? cardPresentation(entry)
        : "",
  );
  const id = entry.id;
  const key = useRef(drawKey);
  key.current = drawKey;
  const drew = useCallback(() => onDrawn(slot, key.current), [onDrawn, slot]);
  const drewHeld = useCallback(
    (failed: boolean) => onHeld(slot, key.current, failed),
    [onHeld, slot],
  );
  const born = useCallback(() => onBorn(slot), [onBorn, slot]);
  // The card's one collect handle: its footer and its reply row read the
  // body's form through it, wherever the reply row sits.
  const collectRef = useRef<CollectAnswers | null>(null);
  const beside = view.home === "beside";
  // Where the card's choices go while its thread is open: under the field at
  // the thread's foot, so a choice plainly carries the field's words.
  const [choicesSlot, setChoicesSlot] = useState<HTMLDivElement | null>(null);
  // The card docked beside a browser view's page: the request it was opened
  // from, a card the task raised while it showed, or the card whose own
  // browser button opened it.
  const docked = {
    card: useShellStore((s) => dockedCardOf(s.cards, entry)?.card),
    request: useShellStore((s) => dockedCardOf(s.cards, entry)?.request ?? false),
  };

  if (entry.pastCardId) {
    const past = view.past?.state === "ready" ? view.past.card : undefined;
    if (!past) {
      return (
        <PastCardUnreadable
          width="100%"
          loading={view.past?.state !== "unreadable"}
          onDrawn={drew}
        />
      );
    }
    return beside ? (
      // The same pair as a live thread: one container, one surface, one
      // hairline between the columns.
      <div
        data-card-pair=""
        style={{
          ...PAIR_SURFACE,
          display: "flex",
          alignItems: "stretch",
          maxHeight: CARD_MAX_HEIGHT,
          minHeight: cardFloor(0),
        }}
      >
        <PastCardColumn
          past={past}
          theme={theme}
          width={view.card}
          size={shownCardSize(view.card)}
          maximized={view.maximized === true}
          surface={false}
          onDrawn={drew}
          onInteraction={onInteraction}
          onPicture={onPicture}
          onDraft={draftFromPastCard}
        />
        <PastThreadColumn past={past} width={view.thread} />
      </div>
    ) : (
      <PastCardColumn
        past={past}
        theme={theme}
        width="100%"
        size={shownCardSize(view.card)}
        maximized={view.maximized === true}
        onDrawn={drew}
        onInteraction={onInteraction}
        onPicture={onPicture}
        onDraft={draftFromPastCard}
      />
    );
  }
  if (entry.conversation) {
    return (
      <ConversationCard entry={entry.conversation} width="100%" onDrawn={drew} shown={active} />
    );
  }
  if (entry.recordTaskId) {
    return (
      <Suspense fallback={null}>
        <RecordCard
          taskId={entry.recordTaskId}
          view={entry.recordView ?? "info"}
          theme={theme}
          onDrawn={drew}
          onPicture={onPicture}
        />
      </Suspense>
    );
  }
  if (entry.panelCard) {
    return (
      <Suspense fallback={null}>
        <PanelCardView card={entry.panelCard} theme={theme} onClose={onClose} onDrawn={drew} />
      </Suspense>
    );
  }
  if (entry.crewmateTaskId) {
    return (
      <Suspense fallback={null}>
        <CrewmateView taskId={entry.crewmateTaskId} onDrawn={drew} />
      </Suspense>
    );
  }
  if (entry.browserTaskId) {
    return (
      <Suspense fallback={null}>
        <TaskBrowserView
          taskId={entry.browserTaskId}
          from={entry.browserFrom}
          onDrawn={drew}
          crew={
            view.crewColumn
              ? {
                  open: !view.collapsed,
                  width: view.thread,
                  onToggle: (open, byKey) => onThread?.(open, byKey),
                }
              : undefined
          }
          request={
            docked.card
              ? {
                  cardId: docked.card.id,
                  ...(docked.request && docked.card.attachment?.kind === "browser"
                    ? {
                        handoff: {
                          session: docked.card.attachment.session,
                          generation: docked.card.attachment.generation,
                        },
                      }
                    : {}),
                  // The stage's placement: open beside the page at the thread
                  // column's width, or folded to its latest line under it.
                  open: view.request?.open ?? true,
                  width: view.thread,
                  onOpen: () => onThread?.(true, false),
                  column: (
                    <BrowserRequestColumn
                      card={docked.card}
                      theme={theme}
                      working={working}
                      back={!docked.request}
                      onAction={onAction}
                      onPicture={onPicture}
                      onFold={(byKey) => onThread?.(false, byKey)}
                    />
                  ),
                  line: (
                    <BrowserRequestLine
                      card={docked.card}
                      working={working}
                      onOpen={(byKey) => onThread?.(true, byKey)}
                    />
                  ),
                }
              : undefined
          }
        />
      </Suspense>
    );
  }
  const prepared = role === "warm";
  // The last rung: the card's body becomes the thread behind a segmented
  // control. It needs a stage under 720px: never in the window, whose minimum
  // is 960px, and always in the card overlay's narrow panel.
  const inPlace = view.home === "in-place";
  // The card's one field (INF-924): above its choices, under one hairline,
  // while no thread is open beside it, and the foot of the thread column
  // once one is. The same draft either way; the focus follows the field.
  const replyable = view.replyable && !prepared;
  const collect: CollectAnswers = (focusUnpicked) =>
    collectRef.current?.(focusUnpicked) ??
    Promise.resolve(useShellStore.getState().cardAnswers[id]);
  return (
    <RevisionNavigation
      cardId={id}
      offerId={entry.offerId}
      active={active}
      onOpen={() => onThread?.(true, true)}
    >
      <CardSurface beside={beside} thread={view.thread}>
        <StackedCard
          card={entry}
          chrome={kind.chrome}
          theme={theme}
          bare={prepared}
          active={active}
          reply={
            replyable && !beside && view.chatFirst ? (
              // No field under masked ones: the collapsed thread's latest
              // line alone, and Chat opens the thread beside the card.
              view.collapsed && !inPlace ? (
                <ThreadCue
                  cardId={id}
                  card={entry}
                  working={working}
                  onOpen={(byKey) => onThread?.(true, byKey)}
                />
              ) : undefined
            ) : replyable && !beside ? (
              <ReplyRow
                cardId={id}
                onScrollCard={scrollShownCard}
                lead={
                  view.collapsed && !inPlace ? (
                    <ThreadCue
                      cardId={id}
                      card={entry}
                      working={working}
                      onOpen={(byKey) => onThread?.(true, byKey)}
                    />
                  ) : undefined
                }
                collect={collect}
              />
            ) : undefined
          }
          {...(replyable && !beside && view.chatFirst
            ? { chatOpens: () => onThread?.(true, false) }
            : {})}
          collectRef={collectRef}
          collect={collect}
          size={shownCardSize(view.card)}
          maximized={view.maximized === true}
          onAction={onAction}
          onPicture={onPicture}
          onDrawn={drew}
          onHeld={drewHeld}
          onBorn={born}
          onInteraction={onInteraction}
          inPlaceThread={inPlace}
          // Wherever its field is drawn: under it, or at the thread's foot.
          pointAt={replyable && (beside || !view.chatFirst)}
          threadWorking={working}
          // A card with masked fields keeps its choices under them, the
          // fields its Save sends.
          choicesIn={replyable && beside && !view.chatFirst ? choicesSlot : null}
          style={{ gridColumn: 1, gridRow: beside ? "1 / span 2" : 1 }}
        />
        {beside && !prepared && (
          <CardThread
            cardId={id}
            card={entry}
            working={working}
            onCollapse={(byKey) => onThread?.(false, byKey)}
            style={{ gridColumn: 2, gridRow: 1 }}
          />
        )}
        {replyable && beside && (
          <div
            data-card-reply-slot=""
            style={{
              gridColumn: 2,
              gridRow: 2,
              minWidth: 0,
              borderInlineStart: "1px solid var(--line-2)",
            }}
          >
            <ReplyRow
              cardId={id}
              inThread
              // Masked fields keep the card's choices: Chat alone under the field.
              chat={view.chatFirst}
              collect={collect}
              onScrollCard={scrollShownCard}
            />
            <div data-card-choices-slot="" ref={setChoicesSlot} />
          </div>
        )}
      </CardSurface>
    </RevisionNavigation>
  );
}
