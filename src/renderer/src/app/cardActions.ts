import { readerSheetAccount } from "@shared/allowanceReader";
import type { AttachedFile } from "@shared/attachments";
import { NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import type { CardNote } from "@shared/cardNotes";
import type {
  Card,
  CardActionSource,
  CardAnswer,
  CardMessage,
  CardPressInput,
  CardSubmission,
  TurnImage,
} from "@shared/cards";
import {
  anythingElseOf,
  CARD_ANSWERS_MAX_BYTES,
  CARD_ANSWERS_TOO_LONG,
  CARD_QUESTIONS_MAX_BYTES,
  CARD_REPLY_MAX_CHARS,
  cardAnswersBytes,
  cardQuestionsBytes,
  withAnythingElse,
} from "@shared/cards";
import {
  COMPOSER_NOTICE_WORDS,
  type ComposerNotice,
  composeTurnText,
  type PastedText,
  pasteRefusal,
} from "@shared/composer";
import { deviceArrival } from "@shared/deviceArrival";
import * as m from "@shared/i18n/messages.generated";
import { integrationSignIn, openedSection } from "@shared/integrations";
import {
  messagePicturesGo,
  picturesBytes,
  takeFilesWithinBudget,
  toTurnFile,
} from "@shared/pictureSets";
import type { FrameAnswers, FrameBox } from "@shared/plugins/bridge";
import { isPreparing } from "../attachments/intake";
import { forgetMarked, markedPictureCount, markedPictures } from "../cards/markedPictures";
import { clearSecretValues, readSecretValues } from "../cards/SecretAskFields";
import { readBringPicks } from "../cards/SecretBringPicks";
import type { ImageAttachment } from "../design";
import {
  changesOff,
  changesOffWords,
  doneThereWords,
  fileOtherMacWords,
  isView,
} from "../devices/viewWords";
import { isCardOverlayPage } from "../overlay/overlayPage";
import { openReaderSheet } from "../settings/AllowanceReaderSheet";
import { arrivalOf } from "../settings/accountArrival";
import { landingOf } from "../settings/settingsLanding";
import { askWrapped } from "../settings/wrappedAsk";
import { readCardsAgain } from "./cardsReadAgain";
import { picturesRefusal, takePictures, takesAnyFiles, takesPictureSets } from "./composer";
import { pressesSoFar } from "./presses";
import { messageProjectFilter } from "./projectFocus";
import { pickProjectFolder } from "./projectFolder";
import { savedCardAnswers } from "./savedCardAnswers";
import { withoutKey } from "./stack";
import { noteCardPress } from "./stageCleared";
import type { ShellGet, ShellSet } from "./store";

/** What the captain does on a card: its actions, its answers, its close, and its thread with the replies under it. */
export type CardSlice = {
  /** Set before invoking IPC: footer and embedded actions share one guard. */
  pendingCardActions: Record<string, { actionId: string }>;
  cardActionErrors: Record<string, string>;
  /**
   * The latest reading of each card body's own form (inline decisions,
   * contract 4.22): the count the footer shows and the answers, which are
   * the draft a revised body gets back by name. Unlike the reply draft, a
   * card's picks outlive a restart until it closes (./savedCardAnswers.ts,
   * INF-2710).
   */
  cardAnswers: Record<string, FrameAnswers>;
  /**
   * Cards as threads (phase 1): each card's messages, oldest first, read
   * once when the card comes up and kept live by the core's own push.
   * A card with no entry has not been read yet; an empty array is a card
   * with no thread.
   */
  threads: Record<string, CardMessage[]>;
  /** Initial history determines the destination layout before a body is born. */
  threadsLoaded: Record<string, true>;
  replyDrafts: Record<string, string>;
  replyNotes: Record<string, CardNote[]>;
  pointAtCard: string | null;
  /** `keys` when the words were picked in visual mode, so focus goes back to them after Queue. */
  annotationPick: { cardId: string; note: CardNote; box: FrameBox; keys?: boolean } | null;
  /** Selected words with Point at off: the host offers Copy and Annotate under them, and opens no editor yet. */
  annotationOffer: { cardId: string; note: CardNote; box: FrameBox } | null;
  /** Replies in flight, by card: the send control's own guard. */
  sendingReplies: Record<string, true>;
  /** A rejected reply, by card, shown under the row until the next keystroke. */
  replyErrors: Record<string, string>;
  replyNotices: Record<string, ComposerNotice>;
  replyPastes: Record<string, PastedText[]>;
  attachReplyPaste: (cardId: string, text: string, name?: string) => void;
  removeReplyPaste: (cardId: string, id: string) => void;
  replyFiles: Record<string, AttachedFile[]>;
  attachReplyFiles: (cardId: string, items: AttachedFile[]) => AttachedFile[];
  removeReplyFile: (cardId: string, id: string) => void;
  replyImages: Record<string, ImageAttachment[]>;
  /**
   * Cards whose thread the captain collapsed into the card (FI3-1130). The
   * messages stay on the record; only this window stops showing them beside
   * the card, and the reply row returns to the foot of the card with the
   * thread's latest line above it. Shell state only, and it goes with the
   * card, like a drag.
   */
  closedThreadIds: string[];
  /**
   * Cards whose thread the captain opened in this window, which a card with
   * masked fields opens beside it before any message (its Chat). Shell state
   * only, gone with the card.
   */
  openedThreadIds: string[];
  /**
   * The captain's choice for a request docked beside its browser's page
   * (docs/task-browser.md, "The request beside the page"): open beside the
   * page, or folded to its latest line. With none, the window's width
   * decides (`requestPlacement`). Shell state only, and it goes with the card.
   */
  requestColumns: Record<string, "open" | "folded">;
  /**
   * A card action. A footer click passes `collect`, the body frame's fresh
   * reading of its form: the answers ride the click (never a body's own
   * `inf.action`), falling back on the last reading when the frame cannot
   * give one.
   */
  actOnCard: (
    cardId: string,
    actionId: string,
    source?: CardActionSource,
    value?: unknown,
    collect?: (focusUnpicked?: boolean) => Promise<FrameAnswers | undefined>,
    mounted?: CardMount,
    input?: CardPressInput,
  ) => Promise<void>;
  /** A card body's frame read its form again (the bridge's `answers`). */
  setCardAnswers: (cardId: string, answers: FrameAnswers) => void;
  /** The close control; `mounted` is the card it was clicked on. */
  closeCard: (cardId: string, mounted?: CardMount) => void;
  /** A live note's own button, Done or Got it (INF-2794); `mounted` as on close, `input` what pressed it. */
  pressNote: (cardId: string, mounted?: CardMount, input?: CardPressInput) => Promise<void>;
  /** Read one card's thread from the core; idempotent, and safe to call on every show. */
  loadThread: (cardId: string) => void;
  /** Adopt a pushed thread (`inf:cards:thread`). */
  applyThread: (cardId: string, messages: CardMessage[]) => void;
  setReplyDraft: (cardId: string, text: string) => void;
  attachReplyImages: (cardId: string, items: ImageAttachment[]) => void;
  showReplyNotice: (cardId: string, notice: ComposerNotice) => void;
  dismissReplyNotice: (cardId: string) => void;
  removeReplyImage: (cardId: string, id: string) => void;
  /**
   * Send the captain's reply under a card; the core routes it to the author.
   * `answersAlone` lets the body's changed answers go with no words, as the
   * send key from a question sends them (docs/card-threads.md, "Current
   * settings on replies").
   */
  sendReply: (
    cardId: string,
    collect?: () => Promise<FrameAnswers | undefined>,
    answersAlone?: boolean,
  ) => Promise<void>;
  /** Collapse the thread beside a card into its foot; the messages stay on the record. */
  closeThread: (cardId: string) => void;
  openThread: (cardId: string) => void;
  setRequestColumn: (cardId: string, choice: "open" | "folded") => void;
  minimizeCard: (cardId: string) => Promise<void>;
};

/**
 * The lifecycle and offer of the card a gesture started on, read from the
 * mounted card at the click and never looked up again after an await
 * (docs/card-evidence.md).
 */
export type CardMount = Pick<Card, "lifecycleId" | "offerId">;

/** A fresh id for one gesture: its retransmission is recorded once. */
function gestureId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * What the shell says about a gesture beside it: its id, the card it had
 * mounted, and on a button's press what pressed it (./pressInput).
 */
function submissionFor(mounted: CardMount | undefined, input?: CardPressInput): CardSubmission {
  return {
    id: gestureId(),
    ...(mounted?.lifecycleId ? { lifecycleId: mounted.lifecycleId } : {}),
    ...(mounted?.offerId ? { offerId: mounted.offerId } : {}),
    ...(input ? { input } : {}),
  };
}

/**
 * The shell's one card-leave dispatcher (INF-1879): the corner's request
 * for a card, or a put aside for a core predating the corner contract,
 * which still has a destructive close. Put every card aside (INF-4002)
 * sends each card through it too.
 */
export function leaveCard(
  card: Card | undefined,
  cardId: string,
  mounted?: CardMount,
): Promise<unknown> {
  return card?.corner
    ? window.infinitary.cards.close(cardId, submissionFor(mounted))
    : window.infinitary.cards.minimize(cardId, true);
}

/** What waits in a card's field besides its words: its queued notes, pasted files, attached files and pictures. */
type FieldHeld = {
  notes: CardNote[];
  pastes: PastedText[];
  files: AttachedFile[];
  images: ImageAttachment[];
};

export function cardSlice(set: ShellSet, get: ShellGet): CardSlice {
  /**
   * Whether this window's home takes a press that carries the field (`choice-attachments.md`):
   * an older home reads the value strictly and refuses it, so against one nothing but the
   * words goes and the rest stays in the field, as before. A view reads it from its home's
   * welcome (docs/view.md, "What the cards there read").
   */
  const homeCarries = (): boolean => {
    const mac = get().thisMac;
    return !isView(mac) || mac.choiceAttachments === true;
  };
  const heldIn = (cardId: string): FieldHeld | undefined => {
    const s = get();
    const held = {
      notes: s.replyNotes[cardId] ?? [],
      pastes: s.replyPastes[cardId] ?? [],
      files: s.replyFiles[cardId] ?? [],
      images: s.replyImages[cardId] ?? [],
    };
    return held.notes.length + held.pastes.length + held.files.length + held.images.length > 0
      ? held
      : undefined;
  };
  /**
   * Whether what waits can go with a press now (`choice-attachments.md`): a file still
   * being read, or pictures/files past a message's budget, keep it and the press, and the field says why.
   */
  const heldCanGo = (cardId: string, held: FieldHeld): boolean => {
    const sets = takesPictureSets(get());
    const notice = isPreparing(cardId)
      ? ("files-preparing" as const)
      : !messagePicturesGo(
            markedPictureCount(cardId, held.notes) + held.images.length,
            picturesBytes(held.images),
            sets,
          )
        ? picturesRefusal(sets)
        : held.files.length > 0 && !takesAnyFiles(get())
          ? ("file-other-mac" as const)
          : undefined;
    if (notice) set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: notice } }));
    return notice === undefined;
  };
  /** The field empties as the press goes, and gets back exactly what it held on a refusal. */
  const takeHeld = (cardId: string) =>
    set((s) => ({
      replyNotes: withoutKey(s.replyNotes, cardId),
      replyPastes: withoutKey(s.replyPastes, cardId),
      replyFiles: withoutKey(s.replyFiles, cardId),
      replyImages: withoutKey(s.replyImages, cardId),
      replyNotices: withoutKey(s.replyNotices, cardId),
    }));
  const restoreHeld = (cardId: string, held: FieldHeld) =>
    set((s) => ({
      replyNotes: { ...s.replyNotes, [cardId]: held.notes },
      replyPastes: { ...s.replyPastes, [cardId]: held.pastes },
      replyFiles: { ...s.replyFiles, [cardId]: held.files },
      replyImages: { ...s.replyImages, [cardId]: held.images },
    }));
  /**
   * A marked picture weighs what it is drawn to, known only once drawn, and the home may have
   * changed while it drew: the send is checked again by the rule the home takes now, refused
   * in the shared words past it, and the field gets everything back as on any refusal.
   */
  const drawnFit = (images: readonly TurnImage[]): void => {
    const sets = takesPictureSets(get());
    if (!messagePicturesGo(images.length, picturesBytes(images), sets))
      throw new Error(COMPOSER_NOTICE_WORDS[picturesRefusal(sets)]);
  };
  /** The value's part beside the answers: marked pictures drawn now, before the queue clears. */
  const carriedOf = async (marked: Promise<TurnImage[]>, held: FieldHeld) => {
    const drawn = await marked;
    const images = [
      ...held.images.map((image) => ({
        mimeType: image.mimeType,
        data: image.data,
        ...(image.name ? { name: image.name } : {}),
      })),
      ...drawn,
    ];
    drawnFit(images);
    const mac = get().thisMac;
    if (held.files.length > 0 && isView(mac) && !mac.anyFiles) {
      throw new Error(fileOtherMacWords(mac));
    }
    const files = held.pastes.map(({ text, name }) => ({ text, ...(name ? { name } : {}) }));
    const attachedFiles = held.files.map(toTurnFile);
    return {
      ...(held.notes.length ? { notes: held.notes } : {}),
      ...(files.length ? { files } : {}),
      ...(attachedFiles.length ? { attachedFiles } : {}),
      ...(images.length ? { images } : {}),
    };
  };
  /**
   * Keep on an ask card: reads its masked fields now and sends them with the
   * button's one-time pass. Infinitary withdraws the card once everything is
   * kept; otherwise the card stays and shows why, with what was typed still
   * in its fields for another Keep.
   */
  const keepSecrets = (cardId: string, pass: string): Promise<void> =>
    secretsPress(cardId, pass, async () => {
      const answer = await window.infinitary.secrets.keep({
        pass,
        values: readSecretValues(cardId) ?? [],
      });
      if (answer.kept) clearSecretValues(cardId);
      return answer.words;
    });
  /**
   * Bring into Secrets on a bring card: sends the ids of the ticked rows
   * with the button's one-time pass, never a value (docs/secrets.md,
   * "Bringing secrets from another tool"). Infinitary withdraws the card once
   * the bring ends; otherwise the card stays and shows why.
   */
  const bringSecrets = (cardId: string, pass: string): Promise<void> =>
    secretsPress(cardId, pass, async () => {
      const answer = await window.infinitary.secrets.bring({
        pass,
        picked: readBringPicks(cardId) ?? [],
      });
      return answer.words;
    });
  /** A press on a Secrets card's own button: pending while it runs, and the host's words beside the buttons when it did not finish. */
  const secretsPress = async (
    cardId: string,
    pass: string,
    send: () => Promise<string | undefined>,
  ): Promise<void> => {
    const request = { actionId: pass };
    set((s) => ({
      pendingCardActions: { ...s.pendingCardActions, [cardId]: request },
      cardActionErrors: withoutKey(s.cardActionErrors, cardId),
    }));
    try {
      const words = await send();
      if (words) set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: words } }));
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: message } }));
    } finally {
      if (get().pendingCardActions[cardId] === request) {
        set((s) => ({ pendingCardActions: withoutKey(s.pendingCardActions, cardId) }));
      }
    }
  };
  return {
    pendingCardActions: {},
    cardActionErrors: {},
    cardAnswers: savedCardAnswers(),
    threads: {},
    threadsLoaded: {},
    replyDrafts: {},
    replyNotes: {},
    pointAtCard: null,
    annotationPick: null,
    annotationOffer: null,
    sendingReplies: {},
    replyErrors: {},
    replyNotices: {},
    replyPastes: {},
    replyFiles: {},
    replyImages: {},
    closedThreadIds: [],
    openedThreadIds: [],
    requestColumns: {},
    actOnCard: async (cardId, actionId, source = "chrome", value, collect, mounted, input) => {
      const offered = get().cards.find((card) => card.id === cardId);
      if (get().pendingCardActions[cardId] || !offered) return;
      const thisMac = get().thisMac;
      if (isView(thisMac) && changesOff(thisMac)) {
        // A body's own button while changes are off: refused, never sent later.
        if (source === "frame") throw new Error(changesOffWords(thisMac));
        return;
      }
      noteCardPress([cardId]);
      const pressedAt = pressesSoFar();
      const chosen = get()
        .cards.find((card) => card.id === cardId)
        ?.actions.find((action) => action.id === actionId);
      const there = isView(thisMac) && chosen ? doneThereWords(thisMac, chosen) : null;
      if (there) {
        // The task's browser page stays on the other computer, and a first
        // mate on an older version answers no Settings section from here,
        // Devices included (docs/view.md): nothing is sent, so the card stays
        // on both computers and says what to do.
        set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: there } }));
        return;
      }
      if (chosen?.effect?.kind === "open" && isCardOverlayPage()) {
        // The card overlay floats over another app: a choice that opens
        // Settings, a browser or a folder picker says where to make it,
        // never opening one where nobody sees it (docs/card-overlay.md).
        set((s) => ({
          cardActionErrors: { ...s.cardActionErrors, [cardId]: m.cardOverlayOpensWindow() },
        }));
        return;
      }
      if (chosen?.effect?.kind === "host" && chosen.effect.op === "secrets-keep") {
        // An ask to keep a secret: the values go from its masked fields with
        // the button's pass, in their own request, never as a card answer
        // (docs/secrets.md, "Asking to keep a secret").
        if (source !== "chrome") return;
        await keepSecrets(cardId, actionId);
        return;
      }
      if (chosen?.effect?.kind === "host" && chosen.effect.op === "secrets-bring") {
        // A bring: the ticked rows go with the button's pass in their own
        // request, never as a card answer (docs/secrets.md, "Bringing
        // secrets from another tool").
        if (source !== "chrome") return;
        await bringSecrets(cardId, actionId);
        return;
      }
      // A footer press carries what waits in the card's field (`choice-attachments.md`). A
      // request's open-browser click that docks the card answers nothing, so what it took comes
      // back below; one whose browser is gone answers the card, and it goes with that answer.
      let held = source === "chrome" && collect ? heldIn(cardId) : undefined;
      if (held && !heldCanGo(cardId, held)) return;
      const request = { actionId };
      const submission = submissionFor(mounted, input);
      set((s) => ({
        pendingCardActions: { ...s.pendingCardActions, [cardId]: request },
        cardActionErrors: withoutKey(s.cardActionErrors, cardId),
      }));
      if (held && !homeCarries()) held = undefined;
      const marked = held ? markedPictures(cardId, held.notes) : undefined;
      if (held) takeHeld(cardId);
      let sentHeld = false;
      try {
        // A Choose folder button (docs/fleet.md, "A folder that is not
        // there"): on the first mate's own computer the pick is added before
        // the choice is sent, so the card's author hears it once the project
        // is there. A cancel sends nothing and the card stays; a refusal
        // shows on the card. A view opens Settings -> Projects instead.
        const folderButton =
          source === "chrome" &&
          chosen?.effect?.kind === "open" &&
          chosen.effect.folder === true &&
          !isView(thisMac);
        let sent = value;
        let sentAnswers: CardAnswer[] | undefined;
        if (collect) {
          // The footer is the one send (contract 4.22): it carries every
          // named field, read fresh, and a closing choice only once every
          // question the body requires has an answer.
          const defaultAction = get()
            .cards.find((card) => card.id === cardId)
            ?.actions.find((action) => action.id === actionId)?.default;
          const fresh = await collect(defaultAction);
          const reading = fresh ?? get().cardAnswers[cardId];
          // What the record keeps beside the answers: whether they are the
          // mounted frame's fresh reading, and what its questions offered.
          submission.reading = fresh ? "fresh" : reading ? "fallback" : "none";
          if (fresh?.questions) {
            if (cardQuestionsBytes(fresh.questions) > CARD_QUESTIONS_MAX_BYTES) {
              submission.questionsGap = "too-large";
            } else submission.questions = fresh.questions;
          } else if (fresh?.questionsGap) submission.questionsGap = fresh.questionsGap;
          else if (reading) submission.questionsGap = "no-fresh-reading";
          const now = get().cards.find((card) => card.id === cardId)?.offerId;
          if (mounted?.offerId && now && now !== mounted.offerId) submission.remounted = true;
          const asked = reading && reading.of > 0 ? reading : undefined;
          if (asked && defaultAction && asked.answered < asked.of) {
            throw new Error("Answer every question the card asks first.");
          }
          // The words in the card's one field ride whichever button this is,
          // never holding one up (INF-680, INF-924).
          const answers = withAnythingElse(asked?.answers ?? [], get().replyDrafts[cardId] ?? "");
          // Its notes, files and pictures go in the same request.
          const carried = held && marked ? await carriedOf(marked, held) : undefined;
          if (asked || answers.length > 0 || carried) {
            if (cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
              throw new Error(CARD_ANSWERS_TOO_LONG);
            }
            sentAnswers = answers;
            sent = { answers: sentAnswers, ...carried };
          }
        }
        if (folderButton) {
          const pick = await pickProjectFolder();
          if (pick.kind === "cancelled") {
            if (held) restoreHeld(cardId, held);
            return;
          }
          if (pick.kind === "refused") throw new Error(pick.text);
        }
        const { effect, refusal } = await window.infinitary.cards.act(
          cardId,
          actionId,
          source,
          sent,
          submission,
        );
        if (refusal) throw new Error(refusal);
        if (held) {
          sentHeld = true;
          // A docked request answered nothing: the field keeps what it held for Return
          // control's reply. Otherwise the press left with its marked pictures.
          if (effect?.kind === "open" && effect.browser?.docked) restoreHeld(cardId, held);
          else forgetMarked(cardId, []);
        }
        // A request's open-browser click answers nothing: the card stays,
        // docked beside the page, and the core's own list takes it down if it
        // was answered after all (docs/task-browser.md, "The request beside
        // the page"). Using a saved sign-in is the card's answer.
        const chose = offered.actions.find((action) => action.id === actionId)?.effect;
        const opensBrowser =
          effect?.kind === "open" &&
          effect.target === "browser" &&
          effect.browser?.cardId === cardId &&
          !(chose?.kind === "open" && chose.savedSignIn);
        // The field's words went with the choice: they are not left to send
        // again. A click that answers nothing keeps them in the docked
        // field, where they go with Return control.
        if (!opensBrowser && anythingElseOf(sentAnswers) !== undefined) {
          set((s) => ({ replyDrafts: withoutKey(s.replyDrafts, cardId) }));
        }
        // Critique answers nothing either: the plan stays up for its choice
        // while its critique runs (docs/delivery-rigor.md, "Critiquing a plan").
        const critiques = offered.actions.some(
          (action) => action.id === actionId && action.critique === true,
        );
        // Acceptance closes only the chosen offer, never a newer offer the
        // core already reissued under the same card id.
        if (
          !opensBrowser &&
          !critiques &&
          get().pendingCardActions[cardId] === request &&
          get().cards.find((card) => card.id === cardId)?.offerId === offered.offerId
        ) {
          get().applyCards(
            get().cards.filter((card) => card.id !== cardId),
            "window",
          );
        }
        // The shell applies the effect the core returns and reads no action
        // id (cards/tasks/agents P1): open Settings, on the named section,
        // with the account whose sign-in the Subscriptions tab re-runs, the
        // host whose sign-in the Integrations tab starts (git integration PR
        // 1.2), here or on another computer (`forgeSignInOn`), or what the
        // Devices tab does on arrival. A request card's open-browser
        // action opens its task's browser view instead, with the captain in
        // control (docs/task-browser.md, "Asking for help").
        if (effect?.kind === "open" && effect.target === "browser") {
          const browser = effect.browser;
          // Any window shows the task's page, wherever the first mate lives (docs/view.md).
          if (browser) {
            get().openBrowserView(browser.taskId, {
              cardId: browser.cardId,
              session: browser.session,
              generation: browser.generation,
            });
            if (opensBrowser)
              set({
                browserPageFocus: {
                  taskId: browser.taskId,
                  session: browser.session,
                  generation: browser.generation,
                  presses: pressedAt,
                },
              });
          }
        } else if (effect?.kind === "open" && effect.target === "wrapped") {
          // Open Wrapped: Usage's Wrapped view in this window (docs/usage.md, "The December door").
          askWrapped();
          set({ view: "settings", settingsSection: "usage" });
        } else if (effect?.kind === "open" && !folderButton) {
          // A crewmate's reader opens its sheet filled in for review; nothing saves it but Save.
          const readerAccount =
            effect.target === "subscriptions" ? readerSheetAccount(effect.item) : undefined;
          if (readerAccount) openReaderSheet(readerAccount, effect.readerCommand);
          set({
            view: "settings",
            ...(effect.target !== "settings" ? { settingsSection: openedSection(effect) } : {}),
            ...(arrivalOf(effect) ? { accountArrival: arrivalOf(effect) } : {}),
            ...(effect.useSavedReset ? { pendingUseSavedReset: effect.useSavedReset } : {}),
            ...(effect.useSavedResets ? { pendingUseSavedResets: effect.useSavedResets } : {}),
            ...(effect.signIn ? { pendingForgeSignIn: integrationSignIn(effect.signIn) } : {}),
            ...(effect.target === "devices" ? deviceArrival(effect) : {}),
            ...(effect.target === "settings" && effect.privateSite
              ? { settingsSection: "integrations", pendingPrivateSite: effect.privateSite }
              : {}),
            ...(effect.target === "projects" && effect.forgeSignInOn
              ? { pendingDeviceForgeSignIn: effect.forgeSignInOn }
              : {}),
            // The exact place a host card names: its section, and what that
            // section shows on arrival, as a panel's point.openSettings names it.
            ...(effect.section ? { settingsSection: effect.section } : {}),
            ...(effect.item
              ? {
                  settingsItem: {
                    section: effect.section ?? openedSection(effect),
                    item: effect.item,
                  },
                }
              : {}),
            // A row the shared list names is landed on: in view, ringed and marked.
            ...landingOf(effect.section ?? openedSection(effect), effect.item),
          });
        }
      } catch (caught) {
        if (held && !sentHeld) restoreHeld(cardId, held);
        if (source === "frame") throw caught;
        if (get().pendingCardActions[cardId] === request) {
          const message = caught instanceof Error ? caught.message : String(caught);
          set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: message } }));
        }
      } finally {
        // A removal/reopen of the same id may have started a new request.
        if (get().pendingCardActions[cardId] === request) {
          set((s) => ({ pendingCardActions: withoutKey(s.pendingCardActions, cardId) }));
        }
      }
    },
    setCardAnswers: (cardId, answers) =>
      set((s) => ({ cardAnswers: { ...s.cardAnswers, [cardId]: answers } })),
    closeCard: (cardId, mounted) => {
      const thisMac = get().thisMac;
      if (isView(thisMac) && changesOff(thisMac)) {
        // The card stays, and says why nothing happened.
        set((s) => ({
          cardActionErrors: { ...s.cardActionErrors, [cardId]: changesOffWords(thisMac) },
        }));
        return;
      }
      noteCardPress([cardId]);
      const card = get().cards.find((entry) => entry.id === cardId);
      // An ended card's minus is Close, like its button: words in the field go
      // with it, through the same press, rather than be lost.
      const words = withAnythingElse([], get().replyDrafts[cardId] ?? "").length > 0;
      if (card?.ended && (words || heldIn(cardId))) {
        // Only a home that takes the field's notes, files and pictures gets them as a press.
        void (
          words || homeCarries()
            ? get().pressNote(cardId, mounted)
            : leaveCard(card, cardId, mounted)
        ).catch(() => {});
        return;
      }
      void leaveCard(card, cardId, mounted).catch(() => {});
    },
    pressNote: async (cardId, mounted, input) => {
      const thisMac = get().thisMac;
      if (isView(thisMac) && changesOff(thisMac)) {
        set((s) => ({
          cardActionErrors: { ...s.cardActionErrors, [cardId]: changesOffWords(thisMac) },
        }));
        return;
      }
      noteCardPress([cardId]);
      // What else waits in the field goes too, as the reply under the note, to a home that takes it.
      let held = heldIn(cardId);
      if (held && !heldCanGo(cardId, held)) return;
      const request = { actionId: NOTE_DONE_ACTION_ID };
      set((s) => ({
        pendingCardActions: { ...s.pendingCardActions, [cardId]: request },
        cardActionErrors: withoutKey(s.cardActionErrors, cardId),
      }));
      if (held && !homeCarries()) held = undefined;
      const marked = held ? markedPictures(cardId, held.notes) : undefined;
      if (held) takeHeld(cardId);
      try {
        // The words in the card's one field ride the note's own button as they
        // ride any choice (INF-924), and leave the field once the press went.
        const answers = withAnythingElse([], get().replyDrafts[cardId] ?? "");
        if (cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
          throw new Error(CARD_ANSWERS_TOO_LONG);
        }
        const carried = held && marked ? await carriedOf(marked, held) : undefined;
        const words = answers.length > 0 || carried ? { answers, ...carried } : undefined;
        await window.infinitary.cards.noteDone(cardId, submissionFor(mounted, input), words);
        if (held) forgetMarked(cardId, []);
        if (answers.length > 0) set((s) => ({ replyDrafts: withoutKey(s.replyDrafts, cardId) }));
      } catch (caught) {
        if (held) restoreHeld(cardId, held);
        const message = caught instanceof Error ? caught.message : String(caught);
        set((s) => ({ cardActionErrors: { ...s.cardActionErrors, [cardId]: message } }));
      } finally {
        if (get().pendingCardActions[cardId] === request)
          set((s) => ({ pendingCardActions: withoutKey(s.pendingCardActions, cardId) }));
      }
    },
    loadThread: (cardId) => {
      if (get().threads[cardId]) return;
      // Claim the slot before the round trip so a re-render mid-flight does
      // not fire a second read for the same card.
      set((s) => ({ threads: { ...s.threads, [cardId]: [] } }));
      void window.infinitary.cards
        .thread(cardId)
        .then((thread) => get().applyThread(thread.cardId, thread.messages))
        .catch(() => {
          // An unreadable thread still releases the current card body.
          set((s) => ({ threadsLoaded: { ...s.threadsLoaded, [cardId]: true } }));
        });
    },
    applyThread: (cardId, messages) =>
      // The thread paints at once; where its card sits is the core's, which
      // the cards push carries.
      set((s) => ({
        threads: { ...s.threads, [cardId]: messages },
        threadsLoaded: { ...s.threadsLoaded, [cardId]: true },
        // A message arriving on a thread the captain collapsed opens it again
        // (his FI3-1130 answers): the author answered, or his own reply went,
        // and either is read beside the card. A read that brings nothing new
        // keeps the collapse.
        closedThreadIds:
          messages.length > (s.threads[cardId]?.length ?? 0)
            ? s.closedThreadIds.filter((id) => id !== cardId)
            : s.closedThreadIds,
      })),
    setReplyDraft: (cardId, text) =>
      set((s) => ({
        replyDrafts: { ...s.replyDrafts, [cardId]: text },
        replyErrors: withoutKey(s.replyErrors, cardId),
      })),
    attachReplyPaste: (cardId, text, name) =>
      set((s) => {
        const held = s.replyPastes[cardId] ?? [];
        const refusal = pasteRefusal(text, held.length);
        return refusal
          ? { replyNotices: { ...s.replyNotices, [cardId]: refusal } }
          : {
              replyPastes: {
                ...s.replyPastes,
                [cardId]: [
                  ...held,
                  { id: Math.random().toString(36).slice(2), text, ...(name ? { name } : {}) },
                ],
              },
            };
      }),
    removeReplyPaste: (cardId, id) =>
      set((s) => ({
        replyPastes: {
          ...s.replyPastes,
          [cardId]: (s.replyPastes[cardId] ?? []).filter((p) => p.id !== id),
        },
      })),
    attachReplyFiles: (cardId, items) => {
      const { taken, leftOver } = takeFilesWithinBudget(get().replyFiles[cardId] ?? [], items);
      if (taken.length > 0) {
        set((s) => ({
          replyFiles: { ...s.replyFiles, [cardId]: [...(s.replyFiles[cardId] ?? []), ...taken] },
          replyErrors: withoutKey(s.replyErrors, cardId),
        }));
      }
      return leftOver;
    },
    removeReplyFile: (cardId, id) =>
      set((s) => {
        const held = (s.replyFiles[cardId] ?? []).filter((f) => f.id !== id);
        return {
          replyFiles:
            held.length > 0
              ? { ...s.replyFiles, [cardId]: held }
              : withoutKey(s.replyFiles, cardId),
        };
      }),
    attachReplyImages: (cardId, items) =>
      set((s) => {
        const held = s.replyImages[cardId] ?? [];
        // Each marked picture of the queued notes rides the reply as one of its pictures.
        const marked = markedPictureCount(cardId, s.replyNotes[cardId] ?? []);
        const sets = takesPictureSets(s);
        const { taken, refused } = takePictures(held, items, sets, marked);
        return {
          replyImages: { ...s.replyImages, [cardId]: [...held, ...taken] },
          replyErrors: withoutKey(s.replyErrors, cardId),
          ...(refused
            ? { replyNotices: { ...s.replyNotices, [cardId]: picturesRefusal(sets) } }
            : {}),
        };
      }),
    showReplyNotice: (cardId, notice) =>
      set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: notice } })),
    dismissReplyNotice: (cardId) =>
      set((s) => ({ replyNotices: withoutKey(s.replyNotices, cardId) })),
    removeReplyImage: (cardId, id) =>
      set((s) => {
        const held = (s.replyImages[cardId] ?? []).filter((item) => item.id !== id);
        return {
          replyImages:
            held.length > 0
              ? { ...s.replyImages, [cardId]: held }
              : withoutKey(s.replyImages, cardId),
        };
      }),
    sendReply: async (cardId, collect, answersAlone = false) => {
      const notes = get().replyNotes[cardId] ?? [];
      const draft = get().replyDrafts[cardId] ?? "";
      const text = composeTurnText(draft, []);
      const images = get().replyImages[cardId] ?? [];
      const pastes = get().replyPastes[cardId] ?? [];
      const attachedFiles = get().replyFiles[cardId] ?? [];
      const files = pastes.map(({ text, name }) => ({
        text,
        ...(name ? { name } : {}),
      }));
      const empty =
        !text &&
        images.length === 0 &&
        files.length === 0 &&
        attachedFiles.length === 0 &&
        notes.length === 0;
      if ((empty && !answersAlone) || get().sendingReplies[cardId]) return;
      if (isPreparing(cardId)) {
        set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: "files-preparing" as const } }));
        return;
      }
      if (changesOff(get().thisMac)) {
        // As for the input: the reply stays, and nothing is sent later.
        set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: "away" as const } }));
        return;
      }
      // The offer the reply was typed under, as the stage shows it now.
      const submission = submissionFor(get().cards.find((card) => card.id === cardId));
      // Past a reply's limit nothing leaves and the draft stays; the row
      // already says so under the field.
      if (text.length > CARD_REPLY_MAX_CHARS) return;
      // One picture per marked picture rides the reply beside the attached ones (docs/card-threads.md,
      // "Pointing at a place"): past a message's pictures nothing leaves, and the row says so.
      const sets = takesPictureSets(get());
      if (
        !messagePicturesGo(
          markedPictureCount(cardId, notes) + images.length,
          picturesBytes(images),
          sets,
        )
      ) {
        set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: picturesRefusal(sets) } }));
        return;
      }
      if (attachedFiles.length > 0 && !takesAnyFiles(get())) {
        set((s) => ({ replyNotices: { ...s.replyNotices, [cardId]: "file-other-mac" as const } }));
        return;
      }
      // Drawn now, from each picture as it was marked, before the queue is cleared.
      const marked = markedPictures(cardId, notes);
      set((s) => ({
        // Clear before collecting settings or crossing the core boundary.
        replyDrafts: withoutKey(s.replyDrafts, cardId),
        replyNotes: withoutKey(s.replyNotes, cardId),
        replyPastes: withoutKey(s.replyPastes, cardId),
        replyFiles: withoutKey(s.replyFiles, cardId),
        replyImages: withoutKey(s.replyImages, cardId),
        replyNotices: withoutKey(s.replyNotices, cardId),
        sendingReplies: { ...s.sendingReplies, [cardId]: true },
        replyErrors: withoutKey(s.replyErrors, cardId),
      }));
      try {
        const fresh = collect ? await collect() : undefined;
        const reading = fresh ?? get().cardAnswers[cardId];
        // The field's words are the reply itself, never an answer beside it.
        const answers = reading ? withAnythingElse(reading.answers, "") : undefined;
        if (answers && cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
          throw new Error(CARD_ANSWERS_TOO_LONG);
        }
        // Answers alone leave only once the captain picked one, a Recommended pick included.
        if (empty && (!answers?.length || !reading?.picked)) return;
        const drawn = await marked;
        drawnFit([...images, ...drawn]);
        // The window's project filter rides a reply too: the first mate hears
        // it under its own card, a crewmate's ignores it (docs/project-focus.md).
        const filter = messageProjectFilter();
        // Sending hands the turn to the author; the card stays where it is.
        const payload =
          images.length > 0 ||
          files.length > 0 ||
          attachedFiles.length > 0 ||
          answers?.length ||
          notes.length > 0 ||
          filter.focusedProjectId ||
          filter.allProjects
            ? {
                text: text || undefined,
                ...filter,
                ...(notes.length ? { notes } : {}),
                ...(files.length ? { files } : {}),
                ...(attachedFiles.length ? { attachedFiles: attachedFiles.map(toTurnFile) } : {}),
                ...(answers?.length ? { answers } : {}),
                images: [
                  ...images.map((image) => ({
                    mimeType: image.mimeType,
                    data: image.data,
                    ...(image.name ? { name: image.name } : {}),
                  })),
                  ...drawn,
                ],
              }
            : text;
        const thread = await window.infinitary.cards.reply(cardId, payload, submission);
        // The reply left with its marked pictures: this window keeps none of them.
        forgetMarked(cardId, []);
        // Paint it before anything else is awaited: the card stays on the
        // stage now, so a later line the core pushes (its author's answer)
        // must not be overwritten by this older reading.
        get().applyThread(thread.cardId, thread.messages);
        // A Firstmate-thread reply is also a first accepted captain turn.
        void get().loadFirstRun();
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        // The field stays held until this settles, so restore the exact draft
        // and chips on refusal. Nothing moves and nothing needs retyping.
        set((s) => ({
          replyDrafts: { ...s.replyDrafts, [cardId]: draft },
          replyNotes: { ...s.replyNotes, [cardId]: notes },
          replyPastes: { ...s.replyPastes, [cardId]: pastes },
          replyFiles: { ...s.replyFiles, [cardId]: attachedFiles },
          replyImages: { ...s.replyImages, [cardId]: images },
          replyErrors: { ...s.replyErrors, [cardId]: message },
          sendingReplies: withoutKey(s.sendingReplies, cardId),
        }));
      } finally {
        set((s) => ({
          sendingReplies: withoutKey(s.sendingReplies, cardId),
        }));
        // A core with no list leaves the stack as it is.
        if (typeof window.infinitary.cards.list === "function")
          void readCardsAgain(get).catch(() => {});
      }
    },
    closeThread: (cardId) =>
      set((s) =>
        s.closedThreadIds.includes(cardId)
          ? {}
          : { closedThreadIds: [...s.closedThreadIds, cardId] },
      ),
    openThread: (cardId) =>
      set((s) => ({
        closedThreadIds: s.closedThreadIds.filter((id) => id !== cardId),
        openedThreadIds: s.openedThreadIds.includes(cardId)
          ? s.openedThreadIds
          : [...s.openedThreadIds, cardId],
      })),
    setRequestColumn: (cardId, choice) =>
      set((s) =>
        s.requestColumns[cardId] === choice
          ? {}
          : { requestColumns: { ...s.requestColumns, [cardId]: choice } },
      ),
    minimizeCard: async (cardId) => {
      const mac = get().thisMac;
      try {
        if (changesOff(mac) && isView(mac)) throw new Error(changesOffWords(mac));
        noteCardPress([cardId]);
        await window.infinitary.cards.minimize(cardId, true);
      } catch (error) {
        set((s) => ({
          cardActionErrors: {
            ...s.cardActionErrors,
            [cardId]: error instanceof Error ? error.message : String(error),
          },
        }));
      }
    },
  };
}
