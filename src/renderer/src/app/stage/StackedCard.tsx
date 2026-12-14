import { NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import { queuedNotesWords } from "@shared/cardNotes";
import {
  CARD_FILES_FIRST,
  type Card,
  type CardAction,
  type CardActionSource,
  type CardPressInput,
  type CardWidth,
  cardMetaWords,
  cardModelWords,
  cardTakesReplies,
  firstmateOwnCard,
  MERGE_CLOSES_MARK,
  splitMergeClosesLine,
} from "@shared/cards";
import { carriedWithChoiceWords } from "@shared/choiceCarried";
import * as m from "@shared/i18n/messages.generated";
import { wordedCardText } from "@shared/i18n/said";
import { CARD_CHOICE_COMMANDS } from "@shared/keyboard";
import type { FrameAnswers } from "@shared/plugins/bridge";
import type { Theme } from "@shared/preferences";
import { secretBringRows } from "@shared/secretBring";
import { secretKeepFields } from "@shared/secrets";
import { isWelcomeFirstmateStarter, isWelcomeFolderStarter, wordedTitle } from "@shared/welcome";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { PointAtButton } from "../../cards/AnnotationControls";
import { AskedLine } from "../../cards/AskedLine";
import { afterMergeParts } from "../../cards/afterMergeStrip";
import { pressQueuedNote } from "../../cards/annotationBridge";
import { answersLine } from "../../cards/answersLine";
import { bridgeActionIds } from "../../cards/bridgeActions";
import { CardAttachment } from "../../cards/CardAttachment";
import { CardFiles } from "../../cards/CardFiles";
import { CardRefusedLink } from "../../cards/CardRefusedLink";
import { CardSound } from "../../cards/CardSound";
import { ChatButton, LiveMessageList, ThreadSegments } from "../../cards/CardThread";
import { useCardReadingPlace } from "../../cards/cardReadingPlace";
import { useCardTask } from "../../cards/cardTask";
import { choiceOrder, footerGroups, footerVariant } from "../../cards/footerGroups";
import { CARD_BUTTONS, useFooterLift } from "../../cards/footerLift";
import {
  CardFactsFrame,
  type CollectAnswers,
  HtmlCardBody,
  type StepQuestions,
} from "../../cards/PrototypeBody";
import { playCardSound, stopCardSound, useCardSound } from "../../cards/playingSound";
import { QuestionStepper } from "../../cards/QuestionStepper";
import { QUESTION_EVENT } from "../../cards/questionEvent";
import { noteAsking, sendFromQuestion } from "../../cards/questionSend";
import { revisedLine } from "../../cards/revisedLine";
import { SecretAskFields } from "../../cards/SecretAskFields";
import { SecretBringPicks } from "../../cards/SecretBringPicks";
import { useBodyEntrance } from "../../cards/SurfaceReveal";
import { CardProjectParts, CardTaskKey, KeyedText } from "../../cards/TaskKey";
import { useChoiceAttachmentsHome } from "../../cards/useAnnotationHome";
import { Button, ResponseCard } from "../../design";
import { RiskChart, riskBodyInset, riskChartBox } from "../../design/cards/RiskChart";
import { RISK_CHART_GAP } from "../../design/cards/riskRadar";
import { focusWithRing } from "../../design/focus";
import { useConnectionNoticeCovers } from "../../devices/RemoteControl";
import { changesOff, changesOffWords, doneThereWords, isView } from "../../devices/viewWords";
import type { CardKindContribution } from "../../plugins/contributions";
import { startFirstmateMove } from "../../settings/firstmateMove";
import { settingsPlaceWords } from "../../settings/placeWords";
import type { CardMount } from "../cardActions";
import { mainMessageRefusal } from "../composer";
import { useCommandKeys } from "../keyHints";
import { pressInputOf } from "../pressInput";
import {
  folderAddedWords,
  pickProjectFolder,
  sayFolderAdded,
  useFolderPickStore,
} from "../projectFolder";
import { withoutKey } from "../stack";
import { useShellStore } from "../store";
import { factStripOf } from "./entryView";

/**
 * The footer's queue group (inline decisions, contract 4.22): how many of
 * the questions the body asks have an answer, and how many of those answers
 * differ from what the card proposed. Picks wait here until a footer button
 * sends them; nothing in the body sends on its own. Words written under a
 * question's Something else row are its answer, so they count as a pick.
 */
function pickedCount(answers: FrameAnswers | undefined): number {
  return (
    // A skip's Default is the card's proposal, never a pick (INF-4425).
    answers?.answers.filter(
      (answer) => !answer.skipped && (answer.values.length > 0 || answer.written !== undefined),
    ).length ?? 0
  );
}

function footerAnswers(answers: FrameAnswers): string {
  return answersLine({
    answered: pickedCount(answers),
    of: answers.of,
    changed: answers.changed,
    // The required questions still without an answer, and the questions
    // left to their Default (INF-4425).
    unanswered: answers.of - answers.answered,
    defaults: answers.defaults ?? 0,
  });
}

export type StackedCardProps = {
  /** Where its body's form is read (`HtmlCardBody`'s `collectRef`). */
  collectRef: React.MutableRefObject<CollectAnswers | null>;
  /** Its one collect handle, which its footer and its reply row share (`EntrySurface`). */
  collect: CollectAnswers;
  card: Card;
  chrome: CardKindContribution["chrome"];
  theme: Theme;
  /** The size the card is shown at, told to its body's document. */
  size: CardWidth;
  /** The card is maximized, told to its body's document with its size. */
  maximized?: boolean;
  /** Prepared before it is shown: only its body, drawn at its final width. */
  bare?: boolean;
  /**
   * The captain can act on it: shown and on screen. A prepared or leaving
   * card raises nothing, and the readings its body posts wait until it is
   * shown before they become its saved draft.
   */
  active?: boolean;
  /**
   * The card's one field, drawn above its choices with Chat at the right
   * edge of their row (INF-924); none while its thread is open beside it.
   */
  reply?: React.ReactNode;
  /**
   * A card with masked fields draws no field under them: Chat, at the same
   * place, opens its thread beside it instead (`EntryView.chatFirst`).
   */
  chatOpens?: () => void;
  /** The in-place rung: the body becomes the thread behind a segmented control. */
  inPlaceThread?: boolean;
  /**
   * Whether its head draws Point at: wherever the card's field is drawn, under
   * it or at its thread's foot (the captain's ask, INF-9039).
   */
  pointAt?: boolean;
  /** Whether its head draws the size and leave buttons (ResponseCard's `corner`). */
  corner?: boolean;
  threadWorking?: boolean;
  /**
   * While its thread is open beside it, the place under the thread's field
   * where its choices go instead of the card's own foot (the captain's
   * INF-1919 note); its fact strip stays at the card's foot.
   */
  choicesIn?: HTMLElement | null;
  /** Settles with the request's outcome: a body's own `inf.action` rejects with its refusal. */
  onAction: (
    actionId: string,
    source?: CardActionSource,
    value?: unknown,
    collect?: CollectAnswers,
    mounted?: CardMount,
    input?: CardPressInput,
  ) => Promise<void>;
  onPicture?: React.ComponentProps<typeof HtmlCardBody>["onPicture"];
  onDrawn?: () => void;
  /** Its prepared body drew held, or its page was refused or stopped (`HtmlCardBody`). */
  onHeld?: (failed: boolean) => void;
  onBorn?: () => void;
  onInteraction?: () => void;
  style?: CSSProperties;
};

/** A persisted card in its derived chrome, body in the sandboxed frame. */
export function StackedCard({
  card,
  chrome,
  theme,
  size,
  maximized = false,
  bare = false,
  active = true,
  reply,
  chatOpens,
  inPlaceThread = false,
  pointAt = false,
  corner = true,
  threadWorking = false,
  choicesIn = null,
  onAction,
  onPicture,
  collectRef,
  collect,
  onDrawn,
  onHeld,
  onBorn,
  onInteraction,
  style,
}: StackedCardProps) {
  const pending = useShellStore((s) => s.pendingCardActions[card.id]);
  const [refusedState, setRefusedState] = useState<{ cardId: string; href: string } | null>(null);
  const refusedLink = refusedState?.cardId === card.id ? refusedState.href : null;
  const noteRefusedLink = (href: string) => setRefusedState({ cardId: card.id, href });
  const clearRefusedLink = () => setRefusedState(null);
  // Infinitary's own ask to keep a secret draws its masked fields here (docs/secrets.md).
  const secretAsk = useMemo(() => secretKeepFields(card), [card]);
  // Its bring card draws one tick box per secret the source named (docs/secrets.md).
  const secretBring = useMemo(() => secretBringRows(card), [card]);
  const error = useShellStore((s) => s.cardActionErrors[card.id]);
  // What the welcome's folder starter added, named under its title (docs/first-launch.md).
  const folderSaid = useFolderPickStore((s) => s.said[card.id]);
  // On a Mac controlling another, its buttons are off while that Mac is
  // out of reach (docs/view.md): still Tab stops, whose note says until when.
  const offWords = useShellStore((s) =>
    changesOff(s.thisMac) && isView(s.thisMac) ? changesOffWords(s.thisMac) : null,
  );
  // A button done only on that Mac - one that opens one of its Settings
  // sections, or hands the captain a task's browser - says so on rest,
  // before the click; the click sends nothing (`actOnCard`).
  const thisMac = useShellStore((s) => s.thisMac);
  const thereWords = (action: CardAction) =>
    isView(thisMac) ? doneThereWords(thisMac, action) : null;
  const noticeCovers = useConnectionNoticeCovers(offWords);
  const choiceKeys = [
    useCommandKeys(CARD_CHOICE_COMMANDS[0]),
    useCommandKeys(CARD_CHOICE_COMMANDS[1]),
    useCommandKeys(CARD_CHOICE_COMMANDS[2]),
    useCommandKeys(CARD_CHOICE_COMMANDS[3]),
  ];
  // ⌘1 is the default wherever it sits; the rest count leftward from the
  // right edge (docs/keyboard.md).
  const choiceIndex = useMemo(
    () => new Map(choiceOrder(card.actions).map((action, at) => [action.id, at])),
    [card.actions],
  );
  const messages = useShellStore((s) => s.threads[card.id]) ?? [];
  const answers = useShellStore((s) => s.cardAnswers[card.id]);
  // A file, picture or queued note in the field goes with whichever button is pressed
  // (`choice-attachments.md`); against a home without that change it goes only as a reply,
  // and the choices wait until it has.
  const carries = useChoiceAttachmentsHome();
  const noteCount = useShellStore((s) => s.replyNotes[card.id]?.length ?? 0);
  const notesFirst = noteCount > 0;
  // Counted wherever the field is drawn, the thread beside the card included: a press takes them all.
  const pictureCount = useShellStore((s) => s.replyImages[card.id]?.length ?? 0);
  const fileCount = useShellStore(
    (s) => (s.replyPastes[card.id]?.length ?? 0) + (s.replyFiles[card.id]?.length ?? 0),
  );
  const pendingReplyWords = notesFirst ? m.shellCardNotesFirst() : CARD_FILES_FIRST;
  const filesFirst =
    !carries && (notesFirst || (reply !== undefined && (pictureCount > 0 || fileCount > 0)));
  const setCardAnswers = useShellStore((s) => s.setCardAnswers);
  const [showing, setShowing] = useState<"card" | "thread">("card");
  const bodyEntrance = useBodyEntrance();
  const admitted = useRef(active);
  admitted.current = active;
  // The latest reading a not-yet-shown body posted: its saved draft once shown.
  const heldAnswers = useRef<FrameAnswers | null>(null);
  useEffect(() => {
    const reading = heldAnswers.current;
    if (!active || !reading) return;
    heldAnswers.current = null;
    setCardAnswers(card.id, reading);
  }, [active, card.id, setCardAnswers]);
  // A clip the captain pressed plays in this card's strip until the card leaves the front.
  const sound = useCardSound((s) => (s.sound?.cardId === card.id ? s.sound : null));
  useEffect(() => {
    if (!active) stopCardSound(card.id);
    return () => stopCardSound(card.id);
  }, [active, card.id]);
  // Initial thread history decides the width the body is born at.
  const threadLoaded = useShellStore((s) => s.threadsLoaded[card.id] === true);
  const bodyPending = cardTakesReplies(card) && !threadLoaded;
  const showThread = inPlaceThread && showing === "thread";
  const forgetStepReading = useCallback(() => {
    heldAnswers.current = null;
    if (!admitted.current) return;
    const reading = useShellStore.getState().cardAnswers[card.id];
    if (reading?.steps !== undefined) setCardAnswers(card.id, { ...reading, steps: undefined });
  }, [card.id, setCardAnswers]);
  useLayoutEffect(() => {
    if (bodyPending || showThread) forgetStepReading();
  }, [bodyPending, showThread, forgetStepReading]);
  // A line that arrives after the thread's first read - the captain's own
  // reply, or its author's answer - turns an in-place thread into view, as
  // it opens a collapsed one beside the card (`applyThread`): left on the
  // body, the overlay's reply showed nowhere (the captain, INF-7222).
  const readCount = useRef<number | null>(null);
  useEffect(() => {
    if (!threadLoaded) return;
    const before = readCount.current;
    readCount.current = messages.length;
    if (inPlaceThread && before !== null && messages.length > before) setShowing("thread");
  }, [threadLoaded, messages.length, inPlaceThread]);
  useLayoutEffect(() => {
    if (!bodyPending && showThread) {
      bodyEntrance.onDrawn();
      onDrawn?.();
    }
  }, [bodyPending, showThread, bodyEntrance.onDrawn, onDrawn]);
  // A settle card's fact strip stands above its buttons, in view however
  // long the body is, and the body shows the rest (`factStripOf`); so
  // does the strip on the note of a task that merges on its own. The stage's
  // draw key names the same body (`drawnBody`).
  const split = useMemo(() => factStripOf(card), [card]);
  const body = split?.body ?? card.body;
  // The strip's merge line stands at the start of the buttons row, beside
  // the buttons it describes; the strip's frame draws the rest, the card's
  // full width above them.
  const foot = useMemo(
    () => (split && card.actions.length > 0 ? splitMergeClosesLine(split.facts) : undefined),
    [split, card.actions.length],
  );
  const strip = foot ? foot.strip : split?.facts;
  // A card the app wrote itself is titled in the window's language (docs/i18n.md).
  const shownTitle = wordedTitle(card.title, card.body);
  // A merge card's risk chart is chrome at its top right (docs/card-authoring.md
  // "The risk chart"); the body keeps clear of the box it holds.
  const asideRef = useRef<HTMLDivElement>(null);
  const risk = card.risk;
  const marks = split
    ? card.changes?.marks?.map((mark) => (mark > split.at ? mark - split.facts.length : mark))
    : card.changes?.marks;
  const asking = answers !== undefined && answers.of > 0;
  // A closing choice waits until every question the body requires has an
  // answer (the captain's Q2 A); a non-closing one sends what there is.
  const unanswered = asking && answers.answered < answers.of;
  const closeRef = useRef<HTMLButtonElement>(null);
  const steps = bodyPending || showThread ? 0 : (answers?.steps ?? 0);
  const stepping = steps > 0;
  const questionRef = useRef<StepQuestions | null>(null);
  const bodyElement = useRef<HTMLDivElement | null>(null);
  const placeRef = useCardReadingPlace(card.id, active);
  const bodyRef = useCallback(
    (body: HTMLDivElement | null) => {
      bodyElement.current = body;
      return placeRef(body);
    },
    [placeRef],
  );
  // Past the last question a key goes on to the card's buttons: its
  // default, else its first that can be pressed. It presses nothing.
  const toButtons = useCallback(() => {
    const within = choicesIn ?? bodyElement.current?.closest("[data-response-card]");
    const button =
      within?.querySelector<HTMLElement>(
        `${CARD_BUTTONS} button[data-card-action-default]:enabled`,
      ) ?? within?.querySelector<HTMLElement>(`${CARD_BUTTONS} button:enabled`);
    if (button) focusWithRing(button);
  }, [choicesIn]);
  const stepQuestions = useCallback(
    async (ask: Parameters<StepQuestions>[0]) => {
      if (!admitted.current) return;
      if ((await questionRef.current?.(ask)) === "end" && ask.keyboard) toButtons();
    },
    [toButtons],
  );
  // The window's commands ask through the shown body (`shellCommands.ts`).
  useEffect(() => {
    const body = bodyElement.current;
    if (!body || !stepping) return;
    const heard = (event: Event) => {
      const detail = (event as CustomEvent<{ step: 1 | -1; unpicked: boolean }>).detail;
      // From the card's own buttons the steps start again: next at the first
      // question, previous at the last.
      const fromButtons =
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest(CARD_BUTTONS) !== null &&
        (choicesIn?.contains(document.activeElement) ||
          body.closest("[data-response-card]")?.contains(document.activeElement));
      void stepQuestions({
        step: detail.step,
        unpicked: detail.unpicked,
        wrap: false,
        restart: Boolean(fromButtons),
        keyboard: true,
      });
    };
    body.addEventListener(QUESTION_EVENT, heard);
    return () => body.removeEventListener(QUESTION_EVENT, heard);
  });
  // The task the card is about leads its head as the card's door to the
  // task's record (INF-358); a card about no task draws no key. A first mate
  // card is its own (INF-2714): its head says first mate, after the projects
  // of the tasks it acts on or names (#311). Every task key in the card's
  // words is a link on every card, its own task's included.
  const firstmate = firstmateOwnCard(card);
  const meta = cardMetaWords(card.meta);
  const found = useCardTask(card);
  const task = firstmate ? null : found;
  const groups = footerGroups(card.actions);
  // Beside the card's own field, never under an open thread's (`useFooterLift`).
  const lift = useFooterLift(bodyElement, reply !== undefined && !choicesIn && !bare);
  // Every live note's one button sits where a decision's default does, on ⌘1
  // (INF-2794); a core from before it still sends only an answer's Done.
  const noteDone = !bare && card.actions.length === 0 ? card.noteDone : undefined;
  const pressNote = useShellStore((s) => s.pressNote);
  // What a press would carry, named once beside the buttons.
  const carriedLine =
    carries && (card.actions.length > 0 || noteDone)
      ? carriedWithChoiceWords({ pictures: pictureCount, files: fileCount, notes: noteCount })
      : null;
  // The line at the left, before the choices: the hold's or what goes with them.
  const footLine = filesFirst || carriedLine !== null;
  // Chat ends the choices wherever the card's field is drawn: under the card's
  // own field, or in the thread's slot under its field (INF-924, INF-9039).
  const chat =
    chatOpens !== undefined ? (
      <ChatButton key="chat" cardId={card.id} onOpen={chatOpens} />
    ) : reply !== undefined || choicesIn ? (
      <ChatButton key="chat" cardId={card.id} collect={collect} />
    ) : null;
  // Under the thread's narrow field the buttons wrap as one row, and the
  // default and Chat never part: they share the last line at its trailing edge.
  const withChat = (lastGroup: boolean, buttons: React.ReactNode[]): React.ReactNode[] => {
    if (!chat || !lastGroup) return buttons;
    const last = buttons.at(-1);
    if (!choicesIn || last === undefined) return [...buttons, chat];
    return [
      ...buttons.slice(0, -1),
      <span
        key="default-and-chat"
        data-card-default-and-chat=""
        style={{ display: "flex", gap: "var(--space-2)", maxWidth: "100%" }}
      >
        {last}
        {chat}
      </span>,
    ];
  };
  // The footer's queue group: the stepper, or the answers' count.
  const queueNode =
    asking &&
    (stepping ? (
      <span
        data-card-footer-queue=""
        style={{
          alignSelf: "center",
          marginInlineEnd: footLine ? undefined : "auto",
          // The count's words stay level with the choices' text.
          marginBlock: "calc(-1 * var(--space-1))",
        }}
      >
        <QuestionStepper
          words={footerAnswers(answers)}
          questions={steps}
          onStep={(step, unpicked) =>
            void stepQuestions({ step, unpicked, wrap: true, restart: false, keyboard: false })
          }
        />
      </span>
    ) : (
      <span
        data-card-answers=""
        data-card-footer-queue=""
        aria-live="polite"
        style={{
          alignSelf: "center",
          // The note that a file goes first follows it, at the left.
          marginInlineEnd: footLine ? undefined : "auto",
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
          whiteSpace: "nowrap",
        }}
      >
        {footerAnswers(answers)}
      </span>
    ));
  const drawGroup = (
    group: { key: string; actions: readonly CardAction[] },
    index: number,
    all: readonly unknown[],
  ) => (
    // Each group stays on one row: a narrow card moves the choices
    // down together, never the default alone (design skill
    // ResponseCard footer rule). Under an open thread's field the
    // column is too narrow for that, so the groups give their buttons
    // to the slot's one wrapping row (`withChat`), and no label breaks.
    <div
      key={group.key}
      data-card-footer-group={group.key}
      style={{
        display: choicesIn ? "contents" : "flex",
        gap: "var(--space-2)",
        flexWrap: choicesIn ? "wrap" : "nowrap",
        justifyContent: "flex-end",
        minWidth: 0,
        maxWidth: "100%",
      }}
    >
      {withChat(index === all.length - 1, [
        ...group.actions.map((action) => {
          const at = choiceIndex.get(action.id);
          const choiceKey = at === undefined ? undefined : choiceKeys[at];
          const answering =
            action.effect?.kind === "host" &&
            action.effect.op === "confirm-required-action" &&
            card.awaiting === "answer";
          const actionOff = answering ? m.shellCardMateAnswering() : offWords;
          return (
            <Button
              key={action.id}
              // Where Go to the card's buttons lands (docs/keyboard.md).
              data-card-action-default={action.default ? "" : undefined}
              // `cards.decline` presses the decision's way to say no (INF-3108).
              data-card-declines={action.declines ? "" : undefined}
              data-card-choice={at !== undefined && at < choiceKeys.length ? at : undefined}
              aria-keyshortcuts={choiceKey?.keys ? choiceKey["aria-keyshortcuts"] : undefined}
              data-key-command={choiceKey?.["data-key-command"]}
              // The key sits inside the button at the size its label gives it.
              keys={choiceKey?.keys}
              variant={footerVariant(action)}
              style={{
                minWidth: choicesIn ? undefined : 0,
                maxWidth: "100%",
                flexShrink: 1,
                whiteSpace: "normal",
                overflowWrap: choicesIn ? "break-word" : "anywhere",
                ...(unanswered && action.default
                  ? {
                      background: "var(--bg-2)",
                      color: "var(--fg-3)",
                      borderColor: "var(--line-1)",
                    }
                  : {}),
              }}
              pending={pending?.actionId === action.id}
              disabled={Boolean(pending)}
              off={actionOff !== null || filesFirst}
              note={
                noticeCovers
                  ? undefined
                  : (actionOff ??
                    (filesFirst ? pendingReplyWords : thereWords(action)) ??
                    // Where in Settings it opens, named before the press.
                    settingsPlaceWords(action))
              }
              // The notice shows the reason in place of the label; a
              // screen reader on the button still hears it.
              aria-description={actionOff ?? undefined}
              aria-disabled={unanswered && action.default ? true : undefined}
              // The offer this footer belongs to rides the click, read now.
              onClick={(event) => {
                if (unanswered && action.default) {
                  void collect(true);
                  return;
                }
                // A press that closed an open note's editor only queued it (INF-3786).
                if (pressQueuedNote()) return;
                // What pressed it rides the click, read now (./pressInput).
                const input = pressInputOf(event.nativeEvent, event.currentTarget);
                void onAction(action.id, "chrome", undefined, collect, card, input);
              }}
            >
              {wordedCardText(action.label, card.body)}
            </Button>
          );
        }),
        ...(noteDone
          ? [
              <Button
                key="note-done"
                variant="primary"
                data-card-action-default=""
                data-card-choice={0}
                // `cards.done` presses it, whichever word it carries.
                data-answer-done-control=""
                data-note-done={noteDone.closesTask ? "done" : "got-it"}
                aria-keyshortcuts={
                  choiceKeys[0]?.keys ? choiceKeys[0]["aria-keyshortcuts"] : undefined
                }
                keys={choiceKeys[0]?.keys}
                data-key-command={choiceKeys[0]?.["data-key-command"]}
                pending={pending?.actionId === NOTE_DONE_ACTION_ID}
                disabled={Boolean(pending)}
                // The button stays pressable so a press that queues an open note lands
                // (INF-3786); against an older home a file, picture or queued note goes as a
                // reply first, and the press is held.
                off={offWords !== null}
                note={
                  noticeCovers
                    ? undefined
                    : (offWords ?? (filesFirst ? pendingReplyWords : noteDone.restWords))
                }
                aria-description={offWords ?? undefined}
                onClick={(event) => {
                  if (pressQueuedNote()) return;
                  if (
                    !carries &&
                    (useShellStore.getState().replyNotes[card.id]?.length || filesFirst)
                  )
                    return;
                  void pressNote(
                    card.id,
                    card,
                    pressInputOf(event.nativeEvent, event.currentTarget),
                  );
                }}
              >
                {noteDone.label}
              </Button>,
            ]
          : []),
      ])}
    </div>
  );
  const lifted = lift ? (
    <span
      data-card-lifted=""
      style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexShrink: 0 }}
    >
      {queueNode}
      {groups
        .filter((group) => group.key === "quiet")
        // Chat stays with the choices, which follow on the buttons' row.
        .map((group) => drawGroup(group, 0, groups))}
    </span>
  ) : undefined;
  const footer =
    card.actions.length > 0 || chat || noteDone || notesFirst ? (
      <>
        {foot?.words && (
          <span
            {...{ [MERGE_CLOSES_MARK]: "" }}
            style={{
              alignSelf: "center",
              marginInlineEnd: "auto",
              // Level with the strip's words, which stand one step inside their frame.
              paddingInlineStart: "var(--space-1)",
              fontSize: "var(--text-sm)",
              color: "var(--fg-2)",
            }}
          >
            {foot.words}
          </span>
        )}
        {notesFirst && (
          <span className="inf-annotation-count" data-card-note-count="" aria-live="polite">
            {queuedNotesWords(noteCount)}
          </span>
        )}
        {!lift && queueNode}
        {filesFirst && (card.actions.length > 0 || noteDone) && (
          <span
            data-card-files-first=""
            role="status"
            style={{
              alignSelf: "center",
              marginInlineEnd: "auto",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
            }}
          >
            {pendingReplyWords}
          </span>
        )}
        {carriedLine !== null && (
          <span
            data-card-carried=""
            role="status"
            style={{
              alignSelf: "center",
              marginInlineEnd: "auto",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
            }}
          >
            {carriedLine}
          </span>
        )}
        {(groups.length > 0 ? groups : [{ key: "choices", actions: [] }])
          .filter((group) => !(lift && group.key === "quiet"))
          .map(drawGroup)}
      </>
    ) : undefined;
  return (
    <>
      {choicesIn &&
        footer &&
        createPortal(
          <div
            data-card-actions=""
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              gap: "var(--space-2)",
              padding: "0 12px 14px",
            }}
          >
            {footer}
          </div>,
          choicesIn,
        )}
      <ResponseCard
        kind={card.ended ? "ended" : chrome}
        bodyRef={bodyRef}
        title={shownTitle}
        titleWords={<KeyedText text={shownTitle} />}
        taskKey={
          bare ? undefined : task ? (
            <CardTaskKey task={task} cardId={card.id} />
          ) : firstmate && card.projects ? (
            <CardProjectParts projects={card.projects} cardId={card.id} />
          ) : undefined
        }
        meta={firstmate && card.model ? { author: meta } : meta}
        reviewFinding={Boolean(card.reviewTaskId)}
        quick={card.quick}
        place={card.place}
        model={cardModelWords(card)}
        revised={card.changes ? revisedLine(card.changes) : undefined}
        asked={
          card.asked ? (
            <AskedLine
              asked={card.asked}
              onOpenCard={
                bare
                  ? undefined
                  : (sourceCardId) => {
                      const shell = useShellStore.getState();
                      if (shell.focusCard(sourceCardId)) return;
                      shell.openPastCard(sourceCardId, { cardId: card.id });
                    }
              }
            />
          ) : undefined
        }
        unsafeData={card.unsafeData}
        width="100%"
        // One column of the pair's single container (`CardSurface`), which
        // holds the surface and the floor.
        surface={false}
        bare={bare}
        minHeight={0}
        headExtra={
          inPlaceThread ? (
            <ThreadSegments showing={showing} count={messages.length} onShow={setShowing} />
          ) : undefined
        }
        closeRef={closeRef}
        corner={corner}
        pointAt={
          pointAt && !bare ? (
            <PointAtButton
              cardId={card.id}
              // The in-place thread hides the body Point at picks from: it shows the card first.
              onPoint={inPlaceThread ? () => setShowing("card") : undefined}
            />
          ) : undefined
        }
        actions={choicesIn ? undefined : footer}
        comment={reply}
        commentEnd={lifted}
        aside={
          risk && !showThread
            ? { node: <RiskChart risk={risk} />, width: riskChartBox().width, ref: asideRef }
            : undefined
        }
        attachment={
          !bare &&
          (error ||
            refusedLink !== null ||
            (card.answerDone && !card.noteDone) ||
            card.attachment ||
            card.files?.length ||
            sound ||
            secretAsk ||
            secretBring) ? (
            <>
              {error && <ActionError text={error} />}
              {refusedLink !== null && (
                <CardRefusedLink href={refusedLink} onDismiss={clearRefusedLink} />
              )}
              {sound && <CardSound key={sound.press} sound={sound} />}
              {card.answerDone && !card.noteDone && <AnswerDone done={card.answerDone} />}
              {secretAsk && (
                <SecretAskFields
                  cardId={card.id}
                  fields={secretAsk.fields}
                  disabled={Boolean(pending) || offWords !== null}
                  onKeep={() => void onAction(secretAsk.pass, "chrome", undefined, undefined, card)}
                />
              )}
              {secretBring && (
                <SecretBringPicks
                  key={secretBring.pass}
                  cardId={card.id}
                  rows={secretBring.rows}
                  disabled={Boolean(pending) || offWords !== null}
                  onBring={() =>
                    void onAction(secretBring.pass, "chrome", undefined, undefined, card)
                  }
                />
              )}
              {card.files?.length ? (
                <CardFiles
                  cardId={card.id}
                  files={card.files}
                  // Save all's new Downloads folder is named for the task, or the card when no task is read yet.
                  folderName={found?.title ?? card.title}
                />
              ) : null}
              {card.attachment && <CardAttachment cardId={card.id} attachment={card.attachment} />}
            </>
          ) : undefined
        }
        facts={
          strip && !bare ? (
            <CardFactsFrame
              facts={strip}
              theme={theme}
              title={card.title}
              width={size}
              onRefusedLink={noteRefusedLink}
              onOpenedLink={clearRefusedLink}
            />
          ) : undefined
        }
        style={style}
      >
        {bare && error && <ActionError text={error} />}
        {folderSaid && (
          <p
            role="status"
            data-card-status=""
            style={{ color: "var(--fg-2)", fontSize: "var(--text-sm)" }}
          >
            {folderSaid}
          </p>
        )}
        {bodyPending ? (
          <div aria-busy="true" style={{ minHeight: "var(--space-7)" }} />
        ) : showThread ? (
          <LiveMessageList card={card} messages={messages} working={threadWorking} />
        ) : (
          <HtmlCardBody
            cardId={cardTakesReplies(card) ? card.id : undefined}
            {...afterMergeParts(card)}
            body={body}
            reveal={bodyEntrance.reveal}
            onDrawn={() => {
              bodyEntrance.onDrawn();
              onDrawn?.();
            }}
            onInteraction={onInteraction}
            admit={() => admitted.current}
            // A prepared body's page is held until the card is shown.
            active={active}
            {...(onHeld ? { onHeld } : {})}
            {...(onBorn ? { onBorn } : {})}
            theme={theme}
            title={card.title}
            // An effect-bearing action is the host chrome's own button and is
            // never declared to the body's frame (`bridgeActionIds`): a card
            // script must not be able to merge its own PR at mount.
            declaredActionIds={bridgeActionIds(card.actions)}
            // Live only while the card is open: one its author ended stays
            // drawn as it last was and stops updating.
            {...(card.ended ? {} : { reads: card.reads, sql: card.sql })}
            width={size}
            maximized={maximized}
            marks={marks}
            revisionStart={(start) =>
              split && start > split.at ? start - split.facts.length : start
            }
            {...(risk
              ? { inset: { from: asideRef, until: riskBodyInset(), gap: RISK_CHART_GAP } }
              : {})}
            onAction={(actionId, value) => onAction(actionId, "frame", value, undefined, card)}
            onRefusedLink={noteRefusedLink}
            onOpenedLink={clearRefusedLink}
            onPicture={onPicture}
            onSound={(clip) => playCardSound(card.id, clip)}
            // A starter's words go to the main message box without sending;
            // the welcome's folder and kunchenguid/firstmate starters open
            // the system's folder picker instead on the first mate's own computer.
            onDraft={(text) => {
              const shell = useShellStore.getState();
              if (mainMessageRefusal(shell) !== null) return;
              if (isWelcomeFolderStarter(card.body, text) && !isView(shell.thisMac))
                void addPickedFolder(card.id);
              else if (isWelcomeFirstmateStarter(card.body, text) && !isView(shell.thisMac))
                void draftPickedFirstmateFolder(card.id);
              else shell.beginDraft(text);
            }}
            // The send key from a question sends Chat's reply, where Chat is drawn
            // (docs/keyboard.md, "Moving between a card's questions"). Read when
            // the key lands, so a prepared card sends once it is shown.
            {...(chat && cardTakesReplies(card)
              ? { onQuestionSend: () => sendFromQuestion(card.id, collect, bodyElement.current) }
              : {})}
            onAsking={(asking: boolean) => noteAsking(card.id, asking)}
            form={{
              fill: () => useShellStore.getState().cardAnswers[card.id]?.answers,
              onDocumentChange: forgetStepReading,
              onAnswers: (reading) => {
                if (admitted.current) setCardAnswers(card.id, reading);
                else heldAnswers.current = reading;
              },
            }}
            collectRef={collectRef}
            questionRef={questionRef}
            onQuestionEnd={toButtons}
          />
        )}
      </ResponseCard>
    </>
  );
}

/**
 * A saved welcome card's folder starter (docs/first-launch.md, "The stage
 * greeting"): the pick is added as a project and named under the card's
 * title, with focus in the message box; a refusal takes the card's error
 * line, and a cancel changes nothing.
 */
async function addPickedFolder(cardId: string): Promise<void> {
  useShellStore.setState((s) => ({ cardActionErrors: withoutKey(s.cardActionErrors, cardId) }));
  const pick = await pickProjectFolder();
  if (pick.kind === "cancelled") return;
  if (pick.kind === "refused") {
    sayFolderAdded(cardId, null);
    useShellStore.setState((s) => ({
      cardActionErrors: { ...s.cardActionErrors, [cardId]: pick.text },
    }));
    return;
  }
  sayFolderAdded(cardId, folderAddedWords(pick.result));
  useShellStore.getState().focusMainMessage();
}

/**
 * A saved welcome card's kunchenguid/firstmate starter (docs/first-launch.md,
 * "The stage greeting"): picks the folder and drafts the migration ask in the
 * message box without sending; a refusal takes the card's error line, and a
 * cancel changes nothing.
 */
async function draftPickedFirstmateFolder(cardId: string): Promise<void> {
  useShellStore.setState((s) => ({ cardActionErrors: withoutKey(s.cardActionErrors, cardId) }));
  const outcome = await startFirstmateMove({ goHome: false });
  if (outcome.kind === "refused") {
    useShellStore.setState((s) => ({
      cardActionErrors: { ...s.cardActionErrors, [cardId]: outcome.text },
    }));
  }
}

/**
 * Why the card's press was refused, in the strip above the action row: it
 * stays in view however far the body is scrolled, where the top of the body
 * may not be (#1135).
 */
function ActionError({ text }: { text: string }) {
  return (
    <p
      role="alert"
      data-card-action-error=""
      style={{ margin: 0, color: "var(--danger)", fontSize: "var(--text-sm)" }}
    >
      <KeyedText text={text} />
    </p>
  );
}

function AnswerDone({ done }: { done: NonNullable<Card["answerDone"]> }) {
  const doneKeys = useCommandKeys("cards.done");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <div
      data-answer-done=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: "var(--space-3)",
      }}
    >
      {error && <span role="alert">{error}</span>}
      <Button
        variant="primary"
        pending={busy}
        data-answer-done-control=""
        {...doneKeys}
        note={done.restWords}
        onClick={() => {
          setBusy(true);
          void window.infinitary.task
            .run(done.taskId, "answer-done")
            .then((result) => {
              if (!result.ok) setError(result.text);
            })
            .catch((error) => setError(String(error)))
            .finally(() => setBusy(false));
        }}
      >
        {done.label}
      </Button>
    </div>
  );
}
