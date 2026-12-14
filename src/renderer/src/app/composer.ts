import type { AttachedFile } from "@shared/attachments";
import { CONVERSE_TEXT_MAX_CHARS } from "@shared/cards";
import {
  type ComposerNotice,
  composeTurnText,
  type PastedText,
  pasteRefusal,
} from "@shared/composer";
import { CONNECTION_MAX_FRAME_BYTES, FRAME_REFUSAL } from "@shared/connection";
import * as m from "@shared/i18n/messages.generated";
import {
  messagePicturesGo,
  picturesBytes,
  takeFilesWithinBudget,
  takeWithinBudget,
  toTurnFile,
} from "@shared/pictureSets";
import { isPreparing, MAIN_FILES_KEY, whenPrepared } from "../attachments/intake";
import type { ImageAttachment } from "../design";
import { changesOff, isView, messagesWhileReading } from "../devices/viewWords";
import { voiceController } from "../voice/voiceController";
import { insertVoiceTranscript } from "../voice/voiceInput";
import { messageProjectFilter } from "./projectFocus";
import { isHeldEntry, shownEntry } from "./stack";
import type { ShellGet, ShellSet, ShellState } from "./store";
import { markedTakenBack, revertible } from "./takeBack";

/**
 * The voice notice when a recording cannot be turned into words, worded as
 * the module loads (English, before any language is set) for a spec; the
 * notice itself is worded when it goes up.
 */
export const TRANSCRIBE_FAILED = m.shellTranscribeFailed();

/** The main message: what the captain is writing to the Firstmate, and its send (docs/composer.md). */
export type ComposerSlice = {
  inputText: string;
  attachments: ImageAttachment[];
  /** Long pastes held as chips until the turn leaves (docs/composer.md); compose state only. */
  pastes: PastedText[];
  /** Non-text or >5 MB files held as chips until send (docs/composer.md, "Files"). */
  attachedFiles: AttachedFile[];
  /**
   * Where the caret last was in the composer, so a transcript lands there
   * (docs/composer.md, "Voice"). null until the field reports one: the end.
   */
  inputCaret: number | null;
  /**
   * The words the last `beginDraft` put at the head of the message box: the
   * next one replaces them while the box still starts with them, so a
   * second starter's words never sit in front of the first's.
   */
  draftLead: string | null;
  /**
   * Why the composer kept a draft or refused a paste, shown under the input
   * until closed or the next turn leaves. Nothing typed or pasted is ever
   * dropped without it.
   */
  composerNotice: ComposerNotice | null;
  /**
   * The recall slot: the last turn sent, in memory only. A send that fails
   * while a newer draft is in the composer stays here rather than overwrite
   * that draft.
   */
  lastSent: {
    text: string;
    pastes: PastedText[];
    attachedFiles?: AttachedFile[];
    attachments: ImageAttachment[];
    /** The message's id once the core accepted it; absent for a send it refused. */
    askId?: string;
  } | null;
  /**
   * The message the draft replaces (docs/composer.md "Recall and a failed
   * send"): set when Up brings back the newest message inside the take-back
   * minute, kept while the draft is edited even past the minute, and dropped
   * by Esc, a send or an emptied box. Its send takes that message back.
   */
  replacing: string | null;
  /** Monotonic counter of keystrokes, read by the character's drawing frame; the listening rings stand still, so it draws nothing today. */
  kick: number;
  /** Monotonic counter; each sent turn plays the character's intake. */
  submitted: number;
  /**
   * A send pressed while the first read of the gate was out
   * (`firstRunUnread`): the words stay in the box, and the send goes once the
   * read settles with the input open, or is dropped when the gate is up.
   */
  sendWaiting: boolean;
  /**
   * Incremented when a card closes, voice text arrives, a turn is sent, or
   * the captain goes to the main message, so HomePrompt can focus the input.
   */
  focusRequest: number;
  /**
   * Where the caret goes with focus request `request` (a transcript, a
   * recalled or restored turn, an inlined paste); every other request, a
   * card closing say, keeps the selection where it was.
   */
  focusCaret: { request: number; at: number } | null;
  /**
   * A focus request that is only a way back (`focusMainMessage`'s
   * `yields`): it gives way to a control that took focus in the same
   * render, such as a control reached by a command from search.
   */
  focusYields: number | null;
  /**
   * Go to the main message (docs/keyboard.md): from Settings back home, and
   * the input takes focus with its words, pictures and caret as they were.
   * Nothing moves while `mainMessageRefusal` says why not. A way back that
   * `yields` gives way to a control that takes focus in the same render.
   */
  focusMainMessage: (options?: { yields?: boolean }) => void;
  setInputText: (text: string) => void;
  keystroke: () => void;
  submit: () => void;
  /** Takes pictures that fit a message (`takePictures`); the rest are refused out loud. */
  attachImages: (items: ImageAttachment[]) => void;
  removeAttachment: (id: string) => void;
  clearAttachments: () => void;
  /** Holds a long paste as a chip (`shouldChip`). */
  attachPastedText: (text: string, name?: string) => void;
  removePaste: (id: string) => void;
  /** Takes non-text / >5 MB files that fit `MESSAGE_FILES_MAX_BYTES`; returns any that did not fit. */
  attachFiles: (items: AttachedFile[]) => AttachedFile[];
  removeAttachedFile: (id: string) => void;
  setInputCaret: (caret: number) => void;
  /** Up in an empty composer: the last turn sent comes back, words and chips. */
  recallLastSent: () => void;
  /** Esc on a replacing draft: the mark goes and the words stay. Answers whether there was one. */
  dropReplacing: () => boolean;
  /**
   * Takes back the newest message while it may be (`revertible`): the core
   * withdraws, stops or undoes it, and the round draws taken back.
   */
  takeBackLast: () => Promise<void>;
  /**
   * Puts words at the head of the Firstmate input and focuses it right after
   * them, for the captain to finish; what was already typed stays after them,
   * and words the last draft put there give way to these (`draftLead`).
   */
  beginDraft: (text: string) => void;
  showComposerNotice: (notice: ComposerNotice) => void;
  dismissComposerNotice: () => void;
};

/**
 * Whether the main input takes nothing - no typing, files, focus or
 * hold-to-talk (docs/first-launch.md): while the first-launch gate is up.
 * Before the first read of the gate settles the input takes all of them,
 * so letters typed at launch land in it; only a send waits (`mainSendWaits`).
 */
export function mainInputHeld(s: Pick<ShellState, "firstRun">): boolean {
  return s.firstRun?.gateOpen === true;
}

/**
 * Whether the window's first read of the gate is out: asked and not yet
 * settled, when nobody knows yet whether a fresh profile's gate is up and a
 * message sent then would skip its welcome.
 */
export function firstRunUnread(s: Pick<ShellState, "firstRunAsked" | "firstRunSettled">): boolean {
  return s.firstRunAsked && !s.firstRunSettled;
}

/** Whether a message sent now would wait: while the input is held or the first read is out. */
export function mainSendWaits(
  s: Pick<ShellState, "firstRun" | "firstRunAsked" | "firstRunSettled">,
): boolean {
  return firstRunUnread(s) || mainInputHeld(s);
}

/**
 * Why focus cannot go to the main message now, in the words a person reads
 * (docs/keyboard.md), or null: a recording, the dictation key's pick and a
 * held main input (`mainInputHeld`) hold the keys.
 */
export function mainMessageRefusal(
  s: Pick<ShellState, "recording" | "pickingDictationKey" | "firstRun">,
): string | null {
  if (s.pickingDictationKey) return m.shellMainMessagePickingKey();
  if (s.recording) return m.shellMainMessageRecording();
  if (mainInputHeld(s)) return m.shellMainMessageConnectFirst();
  return null;
}

/**
 * The main message is recording: a recording runs and no other field took
 * it (`voiceField`, docs/composer.md "Voice"), so its words land here.
 */
export function recordingIntoMain(s: Pick<ShellState, "recording" | "voiceField">): boolean {
  return s.recording && s.voiceField === null;
}

/**
 * Whether this window's messages take a whole set of pictures: always where
 * the first mate lives, and from a view once its home lists the change.
 */
export function takesPictureSets(s: Pick<ShellState, "thisMac">): boolean {
  return !isView(s.thisMac) || s.thisMac.pictureSets === true;
}

/**
 * Whether this window's messages take non-text or >5 MB files as chips:
 * always where the first mate lives, and from a view once its home lists
 * `message-any-files` (`docs/composer.md`, "Files").
 */
export function takesAnyFiles(s: Pick<ShellState, "thisMac">): boolean {
  return !isView(s.thisMac) || s.thisMac.anyFiles === true;
}

/**
 * Whether a message's words, pasted files and pictures fit one frame of the connection, as a
 * view sends them to a home that takes no message in parts. The request's own envelope is left
 * out, so a message within a few hundred bytes of the limit is refused by the link instead,
 * with the same notice (`FRAME_REFUSAL`).
 */
function fitsOneFrame(
  text: string,
  pastes: readonly { text: string; name?: string }[],
  images: readonly { data: string }[] | undefined,
): boolean {
  const files = pastes.map((paste) => ({ text: paste.text, name: paste.name }));
  const message = JSON.stringify({ text, files, images });
  // UTF-8 takes at most three bytes per UTF-16 unit, so a short message is never measured.
  if (message.length * 3 <= CONNECTION_MAX_FRAME_BYTES) return true;
  return new TextEncoder().encode(message).length <= CONNECTION_MAX_FRAME_BYTES;
}

/** The refusal a picture that does not fit gets: the budget with sets, else the count. */
export function picturesRefusal(sets: boolean): "pictures-budget" | "pictures-max" {
  return sets ? "pictures-budget" : "pictures-max";
}

/** Both input rows take only the pictures that still fit and explain any refusal. */
export function takePictures(
  held: ImageAttachment[],
  items: ImageAttachment[],
  sets: boolean,
  reserved = 0,
) {
  // `reserved` are the pictures the message already carries besides the attached ones: a reply's marked pictures.
  return takeWithinBudget(held, items, sets, reserved);
}

/**
 * Ends the recording and transcribes it. `use` gets the words only while
 * dictation is on and this recording is still the current one; a failure
 * says so under the input, and the transcript is never left pending.
 */
export function transcribeRecording(
  set: ShellSet,
  get: ShellGet,
  held: boolean,
  use: (text: string | null, current: () => boolean) => unknown,
): void {
  const generation = get().voiceGeneration;
  const current = () => generation === get().voiceGeneration;
  set({ recording: false, transcribing: true });
  void voiceController
    .finish(held)
    .then((text) => (get().dictation?.enabled && current() ? use(text, current) : undefined))
    .catch(() => {
      if (!get().dictation?.enabled || !current()) return;
      set({
        voiceNotice: { kind: "error", message: m.shellTranscribeFailed() },
      });
    })
    .finally(() => {
      if (current()) set({ transcribing: false });
    });
}

export function composerSlice(set: ShellSet, get: ShellGet): ComposerSlice {
  return {
    inputText: "",
    attachments: [],
    pastes: [],
    attachedFiles: [],
    inputCaret: null,
    draftLead: null,
    composerNotice: null,
    lastSent: null,
    replacing: null,
    kick: 0,
    submitted: 0,
    sendWaiting: false,
    focusRequest: 0,
    focusCaret: null,
    focusYields: null,
    focusMainMessage: (options) =>
      set((s) =>
        mainMessageRefusal(s) !== null
          ? {}
          : {
              view: "home",
              focusRequest: s.focusRequest + 1,
              focusYields: options?.yields ? s.focusRequest + 1 : null,
            },
      ),
    setInputText: (inputText) =>
      set((s) => ({
        inputText,
        // An emptied box replaces nothing: the next words are a new message.
        ...(s.replacing &&
        !inputText &&
        s.attachments.length === 0 &&
        s.pastes.length === 0 &&
        s.attachedFiles.length === 0
          ? { replacing: null }
          : {}),
      })),
    attachImages: (items: ImageAttachment[]) =>
      set((s) => {
        // The core refuses a turn over the cap whole, words included, so a
        // picture past it is refused here, where the captain can see it.
        const sets = takesPictureSets(s);
        const { taken, refused } = takePictures(s.attachments, items, sets);
        return {
          attachments: [...s.attachments, ...taken],
          ...(refused ? { composerNotice: picturesRefusal(sets) } : {}),
        };
      }),
    removeAttachment: (id: string) =>
      set((s) => ({ attachments: s.attachments.filter((a) => a.id !== id) })),
    clearAttachments: () => set({ attachments: [] }),
    attachPastedText: (text, name) =>
      set((s) => {
        const refusal = pasteRefusal(text, s.pastes.length);
        return refusal
          ? { composerNotice: refusal }
          : {
              pastes: [
                ...s.pastes,
                { id: Math.random().toString(36).slice(2), text, ...(name ? { name } : {}) },
              ],
            };
      }),
    removePaste: (id) => set((s) => ({ pastes: s.pastes.filter((p) => p.id !== id) })),
    attachFiles: (items) => {
      const { taken, leftOver } = takeFilesWithinBudget(get().attachedFiles, items);
      if (taken.length > 0) {
        set((s) => ({ attachedFiles: [...s.attachedFiles, ...taken] }));
      }
      return leftOver;
    },
    removeAttachedFile: (id) =>
      set((s) => ({ attachedFiles: s.attachedFiles.filter((f) => f.id !== id) })),
    setInputCaret: (inputCaret) => {
      if (get().inputCaret !== inputCaret) set({ inputCaret });
    },
    recallLastSent: () =>
      set((s) => {
        const empty =
          !s.inputText &&
          s.pastes.length === 0 &&
          s.attachedFiles.length === 0 &&
          s.attachments.length === 0 &&
          !recordingIntoMain(s);
        if (!empty || !s.lastSent) return {};
        const { text, pastes, attachedFiles, attachments, askId } = s.lastSent;
        // Only the newest message inside the minute is replaced; a send the
        // core refused has no id, and its recall is a new message.
        const newest = revertible(s.lastTurn, Date.now());
        const replacing = askId && newest?.askId === askId && !changesOff(s.thisMac) ? askId : null;
        return {
          replacing,
          inputText: text,
          pastes,
          attachedFiles: attachedFiles ?? [],
          attachments,
          inputCaret: text.length,
          focusRequest: s.focusRequest + 1,
          focusCaret: { request: s.focusRequest + 1, at: text.length },
        };
      }),
    dropReplacing: () => {
      if (!get().replacing) return false;
      set({ replacing: null });
      return true;
    },
    takeBackLast: async () => {
      const s = get();
      const newest = revertible(s.lastTurn, Date.now());
      if (!newest || changesOff(s.thisMac)) return;
      const result = await window.infinitary.conversation.takeBack(newest.askId).catch(() => null);
      // A refusal for a message already taken back still draws it so.
      if (!result || (result.outcome === "refused" && result.reason !== "taken-back")) return;
      set((now) => ({
        lastTurn: markedTakenBack(now.lastTurn, newest.askId),
        ...(now.replacing === newest.askId ? { replacing: null } : {}),
      }));
    },
    beginDraft: (text) =>
      set((s) => {
        const typed =
          s.draftLead && s.inputText.startsWith(s.draftLead)
            ? s.inputText.slice(s.draftLead.length)
            : s.inputText;
        const inputText = typed.startsWith(text) ? typed : `${text}${typed}`;
        return {
          inputText,
          draftLead: text,
          inputCaret: text.length,
          focusRequest: s.focusRequest + 1,
          focusCaret: { request: s.focusRequest + 1, at: text.length },
        };
      }),
    showComposerNotice: (composerNotice) => set({ composerNotice }),
    dismissComposerNotice: () => set({ composerNotice: null }),
    keystroke: () => set((s) => ({ kick: s.kick + 1 })),
    submit: () => {
      // Attachments are read at send time, not submit time: a paste that
      // lands while a recording transcribes still rides the turn.
      // `draft` is what goes back in the composer if the turn cannot leave.
      const sendTurn = (draft: string): Promise<void> | undefined => {
        const pastes = get().pastes;
        const attachedFiles = get().attachedFiles;
        const text = composeTurnText(draft, []);
        const attachments = get().attachments;
        const imgs = attachments.length
          ? attachments.map((a) => ({
              mimeType: a.mimeType,
              data: a.data,
              ...(a.name ? { name: a.name } : {}),
            }))
          : undefined;
        if (!text && !imgs && !pastes.length && !attachedFiles.length) return undefined;
        if (firstRunUnread(get())) {
          set({ inputText: draft, sendWaiting: true });
          return undefined;
        }
        if (isPreparing(MAIN_FILES_KEY)) {
          set({ inputText: draft, composerNotice: "files-preparing" });
          return undefined;
        }
        // The home a view sends to may have changed since the pictures or files were taken.
        const sets = takesPictureSets(get());
        if (!messagePicturesGo(attachments.length, picturesBytes(attachments), sets)) {
          set({ inputText: draft, composerNotice: picturesRefusal(sets) });
          return undefined;
        }
        if (attachedFiles.length > 0 && !takesAnyFiles(get())) {
          set({ inputText: draft, composerNotice: "file-other-mac" });
          return undefined;
        }
        // A home that does not take a whole set takes a message in one frame, and the link
        // refuses one past it whole (docs/connection.md, "A request longer than a frame").
        if (isView(get().thisMac) && !sets && !fitsOneFrame(text, pastes, imgs)) {
          set({ inputText: draft, composerNotice: "too-large-for-home" });
          return undefined;
        }
        if (text.length > CONVERSE_TEXT_MAX_CHARS) {
          // The core would refuse it; refuse before clearing, so it stays.
          set({ inputText: draft, composerNotice: "too-long" });
          return undefined;
        }
        // Two versions apart, the first mate there still hears plain words,
        // and nothing else (`messages-while-reading`, docs/view.md "Read only").
        const wordsOnly = messagesWhileReading(get().thisMac);
        if (wordsOnly && (imgs || pastes.length || attachedFiles.length)) {
          set({ inputText: draft, composerNotice: "words-only" });
          return undefined;
        }
        if (changesOff(get().thisMac) && !(wordsOnly && text)) {
          // The Mac this one controls is out of reach: nothing leaves, nothing
          // is queued for later, and the words stay (docs/view.md).
          set({ inputText: draft, composerNotice: "away" });
          return undefined;
        }
        // Only the shown entry rides the turn as a hint.
        const entry = shownEntry(get());
        const held = isHeldEntry(entry);
        const visibleCardId = held ? undefined : entry?.id;
        // A task's browser view points the turn at its task, as its record
        // does, and a panel's card - the task board among them - at the task
        // its view aims at (docs/task-board.md, its selected tile).
        const taskId =
          entry?.recordTaskId ??
          entry?.browserTaskId ??
          entry?.crewmateTaskId ??
          entry?.panelCard?.aim ??
          undefined;
        const pastCardId = entry?.pastCardId;
        // The window's project filter (docs/project-focus.md, "The first mate").
        const filter = messageProjectFilter();
        // A plain-words send to a first mate two versions apart replaces nothing.
        const replaces = wordsOnly ? undefined : (get().replacing ?? undefined);
        const sent = { text: draft, pastes, attachedFiles, attachments };
        const roundsBefore = get().lastTurnSeq;
        set((s) => ({
          inputText: "",
          attachments: [],
          pastes: [],
          attachedFiles: [],
          inputCaret: null,
          composerNotice: null,
          lastSent: sent,
          replacing: null,
          submitted: s.submitted + 1,
          focusRequest: s.focusRequest + 1,
        }));
        get().markFirstTurn();
        // Keep send(text) for the empty-stack case; object form carries the
        // optional on-screen card id or task id (and any pasted images/files).
        const turn =
          !wordsOnly &&
          (imgs ||
            pastes.length ||
            attachedFiles.length ||
            visibleCardId ||
            taskId ||
            pastCardId ||
            filter.focusedProjectId ||
            filter.allProjects ||
            replaces)
            ? {
                text: text || undefined,
                ...(pastes.length
                  ? { files: pastes.map(({ text, name }) => ({ text, ...(name ? { name } : {}) })) }
                  : {}),
                ...(attachedFiles.length ? { attachedFiles: attachedFiles.map(toTurnFile) } : {}),
                images: imgs,
                visibleCardId,
                taskId,
                pastCardId,
                ...filter,
                ...(replaces ? { replaces } : {}),
              }
            : text;
        return window.infinitary.conversation.send(turn).then(
          async () => {
            // The core answers once the message is saved, and its receipt
            // (`user_turn`) brought the message's id for Up. The last turn is
            // read again for a receipt not seen yet, and for a replacement,
            // whose older round only the core's answer marks taken back.
            if (replaces || get().lastTurnSeq === roundsBefore) await get().loadLastTurn();
            const askId = get().lastTurn?.askId;
            if (get().lastSent === sent && askId) set({ lastSent: { ...sent, askId } });
          },
          (caught: unknown) => {
            // A turn the core never took. An empty composer gets it back; a
            // newer draft is never overwritten, and the turn waits in the
            // recall slot instead.
            const composerNotice =
              caught instanceof Error && caught.message.includes(FRAME_REFUSAL)
                ? "too-large-for-home"
                : "not-sent";
            const now = get();
            if (
              !now.inputText.trim() &&
              now.attachments.length === 0 &&
              now.pastes.length === 0 &&
              now.attachedFiles.length === 0 &&
              !recordingIntoMain(now)
            ) {
              set((s) => ({
                inputText: draft,
                pastes,
                attachedFiles,
                attachments,
                inputCaret: draft.length,
                composerNotice,
                focusRequest: s.focusRequest + 1,
                focusCaret: { request: s.focusRequest + 1, at: draft.length },
              }));
            } else {
              set({ composerNotice });
            }
          },
        );
      };
      if (recordingIntoMain(get())) {
        transcribeRecording(set, get, false, async (text, current) => {
          // A voice send still waits for every file to be ready.
          await whenPrepared(MAIN_FILES_KEY);
          if (!current()) return;
          const { inputText, inputCaret } = get();
          return sendTurn(insertVoiceTranscript(inputText, inputCaret, text || "").text);
        });
        return;
      }
      void sendTurn(get().inputText);
    },
  };
}
