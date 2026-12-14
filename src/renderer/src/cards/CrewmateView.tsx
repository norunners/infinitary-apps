import type { AttachedFile } from "@shared/attachments";
import { placeKey, sendNotesLabel } from "@shared/cardNotes";
import { CARD_REPLY_MAX_CHARS, onStage as cardOnStage } from "@shared/cards";
import { limitBand, type PastedText } from "@shared/composer";
import {
  type CrewLive,
  type CrewTranscript,
  elapsedWords,
  CREWMATE_WORDS as WORDS,
} from "@shared/crewTranscript";
import * as m from "@shared/i18n/messages.generated";
import { isSafeCardHref } from "@shared/linkify";
import { messagePicturesGo, picturesBytes, toTurnFile } from "@shared/pictureSets";
import { browserDriverOf } from "@shared/taskBrowser";
import { taskFactsOf } from "@shared/taskFacts";
import type { TaskDetail } from "@shared/tasks";
import type React from "react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ComposerNoticeView } from "../app/ComposerNotice";
import { picturesRefusal, takesAnyFiles, takesPictureSets } from "../app/composer";
import { useDictationField } from "../app/dictationField";
import { useCommandKeys } from "../app/keyHints";
import { useShellStore } from "../app/store";
import { useModelNames } from "../app/useModelNames";
import { VoiceNotice } from "../app/VoiceNotice";
import { crewmateDestination } from "../attachments/destinations";
import { isPreparing } from "../attachments/intake";
import { useFileIntake } from "../attachments/useFileIntake";
import { IconButton, type ImageAttachment, KeyCap, StatusDot } from "../design";
import { CARD_MAX_HEIGHT, cardFloor } from "../design/cards/ResponseCard";
import { ComposerCount, ComposerField } from "../design/core/ComposerField";
import { thisDesktop } from "../design/core/desktop";
import {
  AddFilesButton,
  FilesStatus,
  PendingFileChips,
  useFileDrop,
} from "../design/core/FileControls";
import { AttachedFileChip, DictationMark, PastedTextChip } from "../design/voice/VoiceInput";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import "./crewmate.css";
import { AnnotationPopover, NO_NOTES, QueuedNotes } from "./AnnotationControls";
import { collapseIcon, openIcon } from "./CardThread";
import { CrewmateLines, forgetCrewReads } from "./CrewmateLines";
import { type CrewState, crewStateOf, liveWords, runningCalls } from "./crewmateState";
import { forgetMarked, markedPictureCount, markedPictures, pageQueue } from "./markedPictures";
import { RecordPaneChrome } from "./RecordPaneChrome";
import { ReplyPictureChips } from "./ReplyPictureChips";
import { recordPillToneOf } from "./recordFooter";
import { TaskTabStrip } from "./TaskTabStrip";
import { taskTabFactsOf } from "./taskTabs";
import { useCrewmateFilesHome } from "./useAnnotationHome";

/**
 * A task's Crewmate tab on the stage (docs/task-card-tabs.md, "The Crewmate
 * tab"; the design skill's components/cards/TaskCrewmate): the crewmate's
 * own session read as a CLI agent's transcript in Claude Code's shape, a
 * status line, and a boxed prompt whose line is the captain's steer on the
 * crewmate's lane. A shell-held stack entry like the record and the browser
 * view, which it replaces in place; it takes the stage's full width.
 *
 * It reads three things and stores none: the task's record, its crewmate's
 * transcript (`tasks.crewmate`) and what the crewmate is writing now
 * (`tasks.crewmate.live`). A closed task reads as it ran, with no prompt.
 */

const SURFACE: React.CSSProperties = {
  width: "100%",
  maxHeight: CARD_MAX_HEIGHT,
  minHeight: cardFloor(420),
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  overflowX: "hidden",
  overflowY: "auto",
  background: "var(--acrylic-bg)",
  backdropFilter: "var(--acrylic-blur)",
  WebkitBackdropFilter: "var(--acrylic-blur)",
  border: "1px solid var(--acrylic-border)",
  borderRadius: "var(--radius-l)",
  boxShadow: "var(--acrylic-shadow)",
};

/**
 * How close to its end the transcript must be read for it to keep following
 * new lines; a card's thread follows with the same slack.
 */
export const FOLLOW_SLACK_PX = 24;
/** The prompt grows to this many lines, then scrolls inside. */
const PROMPT_LINE_CAP = 6;
/** Shared empty lists, so the box's store selectors stay referentially stable. */
const NO_PASTES: PastedText[] = [];
const NO_FILES: AttachedFile[] = [];
const NO_IMAGES: ImageAttachment[] = [];

/** One task's read, kept current by the app's read executor; null until it answers. */
function useTaskRead<T>(
  name: "tasks.detail" | "tasks.crewmate" | "tasks.crewmate.live",
  taskId: string,
): { value: T | null; failed: boolean } {
  const [read, setRead] = useState<{ taskId: string; value: T | null; failed: boolean }>({
    taskId,
    value: null,
    failed: false,
  });
  useEffect(() => {
    setRead({ taskId, value: null, failed: false });
    return appReadExecutor().subscribe(
      name,
      { id: taskId },
      {
        onValue: (value) => setRead({ taskId, value: value as T, failed: false }),
        onError: () => setRead((now) => ({ ...now, failed: true })),
      },
    );
  }, [name, taskId]);
  return read.taskId === taskId ? read : { value: null, failed: false };
}

/**
 * How tall the foot under the transcript may grow, in px: the card's cap
 * less the pinned top row. The middle can scroll its title, tabs and even
 * the transcript's one-line floor out of sight. The prompt grows into that room and then
 * scrolls inside, so the card never cuts it off. Read again whenever the
 * card or its transcript changes size: the window, the cap or the chrome.
 */
function useFootRoom(
  surface: React.RefObject<HTMLElement | null>,
  log: React.RefObject<HTMLElement | null>,
): number | undefined {
  const [room, setRoom] = useState<number>();
  useLayoutEffect(() => {
    const card = surface.current;
    const transcript = log.current;
    if (!card || !transcript) return;
    const read = () => {
      const cap = Number.parseFloat(getComputedStyle(card).maxHeight);
      const style = getComputedStyle(transcript);
      const floor =
        Number.parseFloat(style.minHeight) +
        Number.parseFloat(style.paddingTop) +
        Number.parseFloat(style.paddingBottom);
      const borders = card.offsetHeight - card.clientHeight;
      const pinned = card.querySelector("[data-record-middle]") ?? transcript;
      const chrome =
        pinned.getBoundingClientRect().top -
        card.getBoundingClientRect().top -
        card.clientTop +
        card.scrollTop;
      // The middle may scroll even its one-line floor out of sight.
      const next = Math.floor(cap - borders - chrome - (pinned === transcript ? floor : 0));
      setRoom(Number.isFinite(next) ? next : undefined);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(card);
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [surface, log]);
  return room;
}

/** The running turn's age, ticking each second while it runs. */
function useElapsed(since: number | null | undefined): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since == null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return since == null ? null : elapsedWords(now - since);
}

function StatusLine({
  state,
  since,
  stopping,
  onStop,
}: {
  state: CrewState;
  since: number | null | undefined;
  stopping: boolean;
  onStop: () => void;
}) {
  const elapsed = useElapsed(state === "working" ? since : null);
  const words =
    state === "working"
      ? WORDS.working
      : state === "paused"
        ? WORDS.paused
        : state === "waiting"
          ? WORDS.waiting
          : state === "idle"
            ? WORDS.idle
            : null;
  if (!words) return null;
  const tone =
    state === "working"
      ? "busy"
      : state === "paused"
        ? "captain"
        : state === "waiting"
          ? "warn"
          : "idle";
  return (
    <div className="fm-crew-status" data-crew-status={state} aria-live="polite">
      <span className="state">
        <StatusDot tone={tone} label={words} />
        {words}
      </span>
      {state === "working" && (
        <>
          {elapsed && <span data-crew-elapsed="">{elapsed}</span>}
          <span>
            <KeyCap>{thisDesktop().mac ? "⌃C" : "Ctrl+C"}</KeyCap> {WORDS.interruptHint}
          </span>
          <button
            type="button"
            className="stop"
            data-crew-stop=""
            disabled={stopping}
            onClick={onStop}
          >
            {stopping ? WORDS.stopping : WORDS.stop}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * The tab's message box. It reads the draft and what waits beside it from
 * the shell store under the task's key, never from the transcript, so it
 * is drawn apart from the transcript: a streamed word redraws the lines,
 * never the box a letter is being typed into (docs/renderer.md, "Long
 * lists").
 */
const Composer = memo(function Composer({
  taskId,
  working,
  foot,
  footRoom,
  onInterrupt,
  compact = false,
}: {
  taskId: string;
  working: boolean;
  /** The foot it sits in, with the status line, and the most that foot may take (`useFootRoom`). */
  foot: React.RefObject<HTMLDivElement | null>;
  footRoom: number | undefined;
  onInterrupt: () => void;
  compact?: boolean;
}) {
  // The notes on the task's running page wait here when no card is beside it, and leave with
  // the line (docs/task-browser.md, "Pointing at a page").
  const pageNotes = pageQueue(taskId);
  // One draft, one send and one refusal per task under that key, whichever of its boxes is on
  // screen: the Crewmate tab's or the browser dock's, and a file read after one closed still
  // lands in the draft.
  const draft = useShellStore((s) => s.replyDrafts[pageNotes] ?? "");
  const sending = useShellStore((s) => Boolean(s.sendingReplies[pageNotes]));
  const refusal = useShellStore((s) => s.replyErrors[pageNotes]);
  const setRefusal = (why: string) =>
    useShellStore.setState((s) => ({ replyErrors: { ...s.replyErrors, [pageNotes]: why } }));
  const [focus, setFocus] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const text = draft.trim();
  const notes = useShellStore((s) => s.replyNotes[pageNotes] ?? NO_NOTES);
  const writing = useShellStore((s) =>
    s.annotationPick?.cardId === pageNotes ? s.annotationPick.note : undefined,
  );
  // Pictures and files given to the box wait beside those notes, under the same key, so a
  // marked picture and a chosen one count against one message's pictures (docs/composer.md, "Files").
  const pastes = useShellStore((s) => s.replyPastes[pageNotes] ?? NO_PASTES);
  const attachedFiles = useShellStore((s) => s.replyFiles[pageNotes] ?? NO_FILES);
  const images = useShellStore((s) => s.replyImages[pageNotes] ?? NO_IMAGES);
  const notice = useShellStore((s) => s.replyNotices[pageNotes]);
  const change = (value: string) => useShellStore.getState().setReplyDraft(pageNotes, value);
  const takesFiles = useCrewmateFilesHome();
  const destination = useMemo(
    () =>
      takesFiles
        ? crewmateDestination(pageNotes, () => field.current, {
            read: () => useShellStore.getState().replyDrafts[pageNotes] ?? "",
            write: (value) => useShellStore.getState().setReplyDraft(pageNotes, value),
          })
        : undefined,
    [pageNotes, takesFiles],
  );
  const files = useFileIntake(destination);
  const drop = useFileDrop(files);
  const preparing = (files?.pending.length ?? 0) > 0;
  const canSend =
    !sending &&
    !preparing &&
    (text.length > 0 ||
      notes.length > 0 ||
      images.length > 0 ||
      pastes.length > 0 ||
      attachedFiles.length > 0) &&
    text.length <= CARD_REPLY_MAX_CHARS;
  // The dictation key writes into the box while it has focus (docs/composer.md, "Voice").
  const dictation = useDictationField(field, () => draft, change);
  const send = async () => {
    // Read now: a note queued by the key that sends is already in the queue.
    const held = useShellStore.getState();
    const queued = held.replyNotes[pageNotes] ?? NO_NOTES;
    const chosen = held.replyImages[pageNotes] ?? NO_IMAGES;
    const pasted = held.replyPastes[pageNotes] ?? NO_PASTES;
    const keptFiles = held.replyFiles[pageNotes] ?? NO_FILES;
    if (
      held.sendingReplies[pageNotes] ||
      (!text &&
        queued.length === 0 &&
        chosen.length === 0 &&
        pasted.length === 0 &&
        keptFiles.length === 0) ||
      text.length > CARD_REPLY_MAX_CHARS
    )
      return;
    // A file still being read, or more pictures/files than the home takes in one message, keep the
    // line here.
    const sets = takesPictureSets(held);
    const holdNotice = isPreparing(pageNotes)
      ? ("files-preparing" as const)
      : !messagePicturesGo(
            markedPictureCount(pageNotes, queued) + chosen.length,
            picturesBytes(chosen),
            sets,
          )
        ? picturesRefusal(sets)
        : keptFiles.length > 0 && !takesAnyFiles(held)
          ? ("file-other-mac" as const)
          : undefined;
    if (holdNotice) {
      held.showReplyNotice(pageNotes, holdNotice);
      return;
    }
    useShellStore.setState((s) => ({
      sendingReplies: { ...s.sendingReplies, [pageNotes]: true },
      replyErrors: Object.fromEntries(
        Object.entries(s.replyErrors).filter(([key]) => key !== pageNotes),
      ),
    }));
    try {
      // Each marked picture of the page rides the line as one picture, drawn as it was marked,
      // after the pictures given to the box.
      const marked = queued.length ? await markedPictures(pageNotes, queued) : [];
      const pictures = [
        ...chosen.map((image) => ({
          mimeType: image.mimeType,
          data: image.data,
          ...(image.name ? { name: image.name } : {}),
        })),
        ...marked,
      ];
      const more =
        queued.length || pictures.length || pasted.length || keptFiles.length
          ? {
              ...(queued.length ? { notes: queued } : {}),
              ...(pictures.length ? { images: pictures } : {}),
              ...(pasted.length
                ? { files: pasted.map(({ text, name }) => ({ text, ...(name ? { name } : {}) })) }
                : {}),
              ...(keptFiles.length ? { attachedFiles: keptFiles.map(toTurnFile) } : {}),
            }
          : undefined;
      // A mark is weighed once drawn: past what the home takes now the line and all it carries
      // stay, and the box says why.
      const drawnSets = takesPictureSets(useShellStore.getState());
      if (!messagePicturesGo(pictures.length, picturesBytes(pictures), drawnSets)) {
        useShellStore.getState().showReplyNotice(pageNotes, picturesRefusal(drawnSets));
        return;
      }
      const result = await window.infinitary.task.steer(taskId, text, more);
      if (result.ok) {
        change("");
        // What left with the line leaves the box; anything given while it was leaving stays.
        useShellStore.setState((s) => ({
          replyImages: {
            ...s.replyImages,
            [pageNotes]: (s.replyImages[pageNotes] ?? []).filter((one) => !chosen.includes(one)),
          },
          replyPastes: {
            ...s.replyPastes,
            [pageNotes]: (s.replyPastes[pageNotes] ?? []).filter((one) => !pasted.includes(one)),
          },
          replyFiles: {
            ...s.replyFiles,
            [pageNotes]: (s.replyFiles[pageNotes] ?? []).filter((one) => !keptFiles.includes(one)),
          },
          replyNotices: Object.fromEntries(
            Object.entries(s.replyNotices).filter(([key]) => key !== pageNotes),
          ),
        }));
        if (queued.length) {
          useShellStore.setState((s) => ({
            replyNotes: {
              ...s.replyNotes,
              [pageNotes]: (s.replyNotes[pageNotes] ?? []).filter((note) => !queued.includes(note)),
            },
          }));
          // The line left with its marked pictures: this window keeps none of them.
          forgetMarked(pageNotes, []);
        }
      } else setRefusal(result.text);
    } catch (caught) {
      // The home's own reason, such as an update it needs, says more than a general failure.
      setRefusal((caught instanceof Error && caught.message) || m.cardCrewmateSendFailed());
    } finally {
      useShellStore.setState((s) => {
        const { [pageNotes]: _sent, ...rest } = s.sendingReplies;
        return { sendingReplies: rest };
      });
    }
  };
  return (
    <>
      <div className="fm-crew-notes" data-crew-notes={notes.length}>
        <QueuedNotes cardId={pageNotes} />
      </div>
      {writing && (
        <AnnotationPopover
          key={placeKey(writing.place)}
          cardId={pageNotes}
          send={() => void send()}
        />
      )}
      {/* The whole box takes a drop: the pictures and files waiting in it, and its line. */}
      <div
        className="fm-crew-box"
        data-file-drop={drop.over ? "over" : undefined}
        {...drop.handlers}
      >
        {(pastes.length > 0 || attachedFiles.length > 0 || images.length > 0 || preparing) && (
          <div className="fm-crew-held" data-crew-files="">
            {pastes.map((paste) => (
              <PastedTextChip
                key={paste.id}
                paste={paste}
                // A file leaving with the line stays until it has left.
                onRemove={() => {
                  if (!sending) useShellStore.getState().removeReplyPaste(pageNotes, paste.id);
                }}
              />
            ))}
            {attachedFiles.map((file) => (
              <AttachedFileChip
                key={file.id}
                file={file}
                onRemove={() => {
                  if (!sending) useShellStore.getState().removeReplyFile(pageNotes, file.id);
                }}
              />
            ))}
            <ReplyPictureChips
              inRow
              images={images}
              sending={sending}
              onRemove={(id) => useShellStore.getState().removeReplyImage(pageNotes, id)}
            />
            {files && <PendingFileChips intake={files} />}
          </div>
        )}
        <div className="fm-crew-compose" data-crew-composer="" data-focus={focus ? "" : undefined}>
          <span className="prompt" aria-hidden="true">
            {/* i18n-exempt: a symbol */}
            &gt;
          </span>
          <ComposerField
            fieldRef={field}
            aria-label={WORDS.field}
            messageField="reply"
            placeholder={
              compact ? WORDS.field : working ? WORDS.placeholderWorking : WORDS.placeholderIdle
            }
            value={draft}
            // Held, not disabled, while the line sends: a disabled field drops the focus.
            readOnly={sending}
            recording={dictation.recording}
            lineCap={PROMPT_LINE_CAP}
            frame={foot}
            frameMaxHeight={footRoom}
            canSend={canSend}
            onSend={() => void send()}
            onChange={(event) => change(event.target.value)}
            {...(destination
              ? {
                  onPasteText: (pasted: string) =>
                    useShellStore.getState().attachReplyPaste(pageNotes, pasted),
                  onAttach: (items: ImageAttachment[]) =>
                    useShellStore.getState().attachReplyImages(pageNotes, items),
                  onPictureTooBig: () =>
                    useShellStore.getState().showReplyNotice(pageNotes, "picture-too-big"),
                }
              : {})}
            onKeyDown={(event) => {
              if (dictation.keyDown(event)) return;
              // ⌃C stops the running turn, as it does in a CLI agent. Where
              // Ctrl+C also copies (Linux), it copies words picked in the field.
              const field = event.currentTarget;
              if (
                event.key.toLowerCase() === "c" &&
                event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                (thisDesktop().mac || field.selectionStart === field.selectionEnd)
              ) {
                event.preventDefault();
                event.stopPropagation();
                if (working) onInterrupt();
                return;
              }
              // Escape still hides the card; every other key but the dictation
              // key is the field's own, so none reaches the window's listeners.
              if (event.key !== "Escape") event.stopPropagation();
            }}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: "var(--text-sm)",
              lineHeight: "var(--leading-body)",
              opacity: dictation.recording ? 0.55 : 1,
              transition: "opacity var(--dur-med) var(--ease-out)",
            }}
          />
          {files && (
            <span className="add">
              <AddFilesButton intake={files} size={24} label={m.cardCrewmateAddFiles()} />
            </span>
          )}
          <span className="to" data-crew-sends="">
            {notes.length > 0 ? sendNotesLabel(notes.length) : WORDS.sendsTo} ·{" "}
            <KeyCap>{thisDesktop().mac ? "↩" : "Enter"}</KeyCap>
          </span>
        </div>
      </div>
      <DictationMark
        recording={dictation.recording}
        transcribing={dictation.transcribing}
        onAbandon={() => {
          useShellStore.getState().abandonRecording();
          field.current?.focus();
        }}
        onAccept={() => useShellStore.getState().acceptRecording()}
      />
      {limitBand(text.length, CARD_REPLY_MAX_CHARS) !== "none" && (
        // Nothing cuts a long draft: past the limit it says so and does not send.
        <p className="fm-crew-limit" data-crew-limit="" role="status">
          <span>
            {limitBand(text.length, CARD_REPLY_MAX_CHARS) === "over"
              ? m.composerTooLongShorten()
              : null}
          </span>
          <ComposerCount length={text.length} max={CARD_REPLY_MAX_CHARS} />
        </p>
      )}
      <FilesStatus intake={files} />
      {notice && (
        <ComposerNoticeView
          width="100%"
          notice={notice}
          onDismiss={() => useShellStore.getState().dismissReplyNotice(pageNotes)}
        />
      )}
      <VoiceNotice width="100%" field={dictation.field} />
      {refusal && (
        <p role="alert" className="fm-crew-refusal" data-crew-refusal="">
          {refusal}
        </p>
      )}
    </>
  );
});

type BrowserDock = { folded: boolean; onToggle: (open: boolean, byKey: boolean) => void };

export function CrewmateView({
  taskId,
  onDrawn,
  dock,
}: {
  taskId: string;
  onDrawn?: () => void;
  dock?: BrowserDock;
}) {
  const { value: detail, failed: unreadable } = useTaskRead<TaskDetail>("tasks.detail", taskId);
  const { value: transcript, failed: transcriptFailed } = useTaskRead<CrewTranscript>(
    "tasks.crewmate",
    taskId,
  );
  const { value: live } = useTaskRead<CrewLive>("tasks.crewmate.live", taskId);
  const modelName = useModelNames();
  const facts = useMemo(
    () => (detail ? taskFactsOf(detail, modelName) : null),
    [detail, modelName],
  );
  const state: CrewState = detail ? crewStateOf(detail, live) : "idle";
  const working = state === "working";
  const lines = transcript?.lines ?? [];
  const running = useMemo(() => runningCalls(lines, working), [lines, working]);
  const words = working || dock ? liveWords(transcript, live) : "";
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const stageCards = useShellStore((s) => s.cards);
  const onStage = useMemo(
    () => new Set(stageCards.filter(cardOnStage).map((card) => card.id)),
    [stageCards],
  );
  const [stopping, setStopping] = useState(false);
  const surface = useRef<HTMLElement | null>(null);
  const foot = useRef<HTMLDivElement | null>(null);

  // The results and pictures read for its folds go with the tab: a task left idle keeps none.
  useEffect(() => () => forgetCrewReads(taskId), [taskId]);
  // Drawn when shown, never prepared: the stage may bring it in at once.
  useEffect(() => {
    onDrawn?.();
  }, [onDrawn]);
  // A new turn, or its end, settles a stop in flight.
  useEffect(() => {
    if (!working) setStopping(false);
  }, [working]);

  // The transcript follows its end while the captain reads at the end.
  const log = useRef<HTMLDivElement | null>(null);
  const footRoom = useFootRoom(surface, log);
  const atEnd = useRef(true);
  const readsAtEnd = useCallback(() => atEnd.current, []);
  const onScroll = useCallback(() => {
    const node = log.current;
    if (!node) return;
    atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight <= FOLLOW_SLACK_PX;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines and new words are the triggers.
  useLayoutEffect(() => {
    const node = log.current;
    if (node && atEnd.current) node.scrollTop = node.scrollHeight;
  }, [transcript?.revision, words]);
  // It gives up its room from the top: shortened while the captain reads at
  // the end, as the prompt grows, it keeps its newest line in sight.
  useEffect(() => {
    const node = log.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const interrupt = useCallback(() => {
    setStopping(true);
    void window.infinitary.task
      .interrupt(taskId)
      .then((result) => {
        if (!result.ok) setStopping(false);
      })
      .catch(() => setStopping(false));
  }, [taskId]);
  const showCard = useCallback((cardId: string, open: boolean) => {
    if (open) useShellStore.getState().focusCard(cardId);
    else void window.infinitary.cards.showPast(cardId).catch(() => {});
  }, []);
  const openChange = useCallback((url: string) => {
    if (isSafeCardHref(url)) void window.infinitary.app.openExternal(url).catch(() => {});
  }, []);
  const toggle = useCallback(
    (id: string) =>
      setOpened((now) => {
        const next = new Set(now);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );

  const foldKeys = useCommandKeys("cards.thread");
  if (dock?.folded) {
    const latest = lines.findLast((line) => line.kind === "said" || line.kind === "report");
    const preview = words || (latest?.kind === "said" ? latest.text : latest?.summary) || "";
    return (
      <div data-browser-crew-folded="" className="fm-crew-browser-cue">
        <button
          type="button"
          data-thread-cue=""
          aria-keyshortcuts={foldKeys["aria-keyshortcuts"]}
          onClick={(event) => dock.onToggle(true, event.detail === 0)}
        >
          <span data-thread-cue-who="">{m.cardCrewmateSurface()}</span>
          <span data-thread-cue-said="" title={preview || undefined}>
            {preview}
          </span>
          {openIcon}
        </button>
      </div>
    );
  }
  const transcriptView = (
    <div
      ref={log}
      className="fm-crew-log"
      style={dock ? undefined : { order: 1 }}
      role="log"
      aria-label={m.cardCrewmateLog()}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the transcript scrolls by keys.
      tabIndex={0}
      data-crew-log=""
      onScroll={onScroll}
    >
      {detail && transcript && lines.length > 0 ? (
        <CrewmateLines
          taskId={taskId}
          detail={detail}
          facts={facts}
          lines={lines}
          earlier={transcript.earlier}
          running={running}
          live={words}
          opened={opened}
          onStage={onStage}
          onToggle={toggle}
          onShowCard={showCard}
          onOpenChange={openChange}
          log={log}
          atEnd={readsAtEnd}
        />
      ) : (
        (transcript || transcriptFailed) && (
          <div className="fm-crew-empty" data-crew-empty="">
            {transcriptFailed ? WORDS.unreadable : WORDS.empty}
          </div>
        )
      )}
    </div>
  );
  const composer = (
    <div ref={foot} className="fm-crew-foot">
      <StatusLine state={state} since={live?.since} stopping={stopping} onStop={interrupt} />
      {state === "closed" ? (
        <div className="fm-crew-closed" data-crew-closed="">
          {WORDS.closed}
        </div>
      ) : (
        detail && (
          <Composer
            taskId={taskId}
            working={working}
            foot={foot}
            footRoom={footRoom}
            onInterrupt={interrupt}
            compact={dock !== undefined}
          />
        )
      )}
    </div>
  );
  if (dock) {
    return (
      <section
        data-browser-crew=""
        className="fm-crew-browser"
        aria-label={m.cardCrewmateSurface()}
      >
        <div className="fm-crew-browser-head">
          {m.cardCrewmateSurface()}
          <IconButton
            label={m.cardThreadCollapse()}
            {...foldKeys}
            size={28}
            data-thread-collapse=""
            onClick={(event) => dock.onToggle(false, event.detail === 0)}
          >
            {collapseIcon}
          </IconButton>
        </div>
        {transcriptView}
        {composer}
      </section>
    );
  }
  return (
    <section
      ref={surface}
      data-task-crewmate={taskId}
      data-crew-state={state}
      aria-label={m.cardCrewmateSurface()}
      style={SURFACE}
    >
      <RecordPaneChrome
        reading={facts?.status ?? null}
        pillTone={detail ? recordPillToneOf(detail) : "neutral"}
        taskKey={detail ? detail.key : unreadable ? m.cardRecordUnreadable() : null}
        title={facts?.title ?? ""}
        tabs={
          detail && (
            <TaskTabStrip
              taskId={taskId}
              shown="crewmate"
              browser={detail.browser}
              facts={taskTabFactsOf(detail)}
              captain={browserDriverOf(detail, detail.browser) === "captain"}
            />
          )
        }
        middle={transcriptView}
      />
      {composer}
    </section>
  );
}
