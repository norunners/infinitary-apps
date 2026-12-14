import { z } from "zod";
import { CHOSEN_FILES_MAX, chosenFileSchema, droppedPathSchema } from "../attachments";
import {
  cardOverlaySchema,
  cardOverlaySetSchema,
  overlayBoxSchema,
  savedCardOverlaySchema,
} from "../cardOverlay";
import { crewWordSchema, firstRunViewSchema } from "../firstRun";
import { MAIN_COMMAND_IDS, type MainCommandId } from "../keyboard";
import { offeredKeySchema } from "../keyboardOffer";
import { keymapSnapshotSchema, panelCommandsSchema, savedKeymapSchema } from "../keymap";
import { keyReminderChangeSchema, keyRemindersSchema } from "../keyReminders";
import { OPEN_EXTERNAL_HREF_MAX } from "../linkify";
import { keptDraftSchema, lentDraftSchema } from "../overlayDraft";
import { resetAnswerSchema } from "../reset";
import { browserMenuPickSchema } from "../taskBrowser";
import {
  micAccessSchema,
  recognizerPlaceSchema,
  voiceClipSchema,
  voiceStatusSchema,
} from "../voice";
import { type ChannelDeclaration, okSchema } from "./common";
import { runbookFolderRequestSchema } from "./ownWindow";

/** `front` brings the window ahead of other apps, as when a sign-in in the browser finishes (INF-838). */
const windowControlSchema = z.enum(["minimize", "maximize", "close", "front"]);
export type WindowControl = z.infer<typeof windowControlSchema>;

/** Whether the window fills the screen, so its middle button reads Restore. */
export const windowStateSchema = z.strictObject({ maximized: z.boolean() });
export type WindowState = z.infer<typeof windowStateSchema>;

/**
 * Whether someone is at this computer (docs/ambient-music.md, "When nobody is
 * at the computer"): `away` while its screen is off or locked, its screen
 * saver runs or another person's session is in front; `watched` when this
 * computer can tell at all, which a Linux desktop cannot.
 */
export const presenceSchema = z.strictObject({ away: z.boolean(), watched: z.boolean() });
export type Presence = z.infer<typeof presenceSchema>;

/**
 * Seconds since this computer's keyboard or mouse was last touched, from the
 * system; 0 where presence is not watched, which reads as just touched.
 */
export const idleSchema = z.strictObject({ seconds: z.number().nonnegative() });
export type Idle = z.infer<typeof idleSchema>;

/** The window's fence, asked and pushed back with the same token (`inf:window:fence`). */
export const windowFenceSchema = z.strictObject({ token: z.number().int().nonnegative() });

/** Answer of `inf:app:open-external`: `{ ok: true }` when opened, `{ ok: false, refused: true }` when the gate refuses the address. */
export const openExternalResultSchema = z.union([
  okSchema,
  z.strictObject({ ok: z.literal(false), refused: z.literal(true) }),
]);
export type OpenExternalResult = z.infer<typeof openExternalResultSchema>;

/** The window's own shell: first launch, keys, window controls, files, voice and watching a task's browser. */
export const shellChannels = {
  // The first launch (docs/first-launch.md): whether the stage carries the
  // gate, and the two once-only moments the input's hint follows.
  "inf:app:first-run": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: firstRunViewSchema,
  },
  // A crewmate state word was shown in full (docs/first-launch.md "The
  // crewmate's state words"): written once, never overwritten.
  "inf:app:first-run:crew-word": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([crewWordSchema]),
    response: firstRunViewSchema,
  },
  // Card-body links and similar: https anywhere, http loopback only.
  // Does not widen the window-open github allowlist.
  "inf:app:open-external": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.string().min(1).max(OPEN_EXTERNAL_HREF_MAX)]),
    response: openExternalResultSchema,
  },
  // Local folders only, chosen by identity rather than an arbitrary renderer path.
  "inf:app:open-runbook-folder": {
    effect: "change",
    surface: "host",
    request: z.tuple([runbookFolderRequestSchema]),
    response: okSchema,
  },
  // The Kept working files folder (docs/task-retention.md), shown only by a
  // window on the first mate's own computer, where the folder is.
  "inf:app:open-kept-files": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // The notice over the window opened beside Infinitary started by a command
  // that stopped (docs/run.md, "When the command stops"): Start it here
  // starts the app again as this computer's own first mate, and answers
  // false where nothing offers it; Quit ends this window's program.
  "inf:app:start-here": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.boolean(),
  },
  // Restart it, on that notice over a command that runs and does not answer
  // (docs/run.md, "A command that runs and does not answer"): the command
  // this window started is ended by force and started again; false where
  // nothing offers it.
  "inf:app:restart-command": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.boolean(),
  },
  // Stop, in Settings → General beside Infinitary started by a command
  // (docs/run.md, "Quit and Stop"): its first mate and crew stop cleanly
  // until the person starts Infinitary again; false where none runs beside.
  "inf:app:stop-command": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.boolean(),
  },
  "inf:app:quit": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // Reset Infinitary, in Settings → General (docs/reset.md): after the
  // system's own confirmation, this computer's Infinitary undoes what it set
  // up, quits and wipes its folder at the next start.
  "inf:app:reset": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: resetAnswerSchema,
  },
  // A window command the main process runs (the size keys), chosen by name
  // in command search (docs/keyboard.md): the same handler its key runs.
  "inf:keyboard:run": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.enum(MAIN_COMMAND_IDS as [MainCommandId, ...MainCommandId[]])]),
    response: okSchema,
  },
  // The keys the window has installed, and what of them a person changed
  // (docs/keyboard.md). They are this Mac's own, so no paired device asks.
  "inf:keyboard:keymap": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: keymapSnapshotSchema,
  },
  // Saves the keys a person changed and installs them, whole, or refuses
  // with the reason and installs nothing.
  "inf:keyboard:save": {
    effect: "change",
    surface: "host",
    request: z.tuple([savedKeymapSchema]),
    response: keymapSnapshotSchema,
  },
  // The key reminder's switch and the keys pressed, this computer's own
  // (docs/keyboard.md, "The key reminder").
  "inf:keyboard:reminders": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: keyRemindersSchema,
  },
  "inf:keyboard:reminders:set": {
    effect: "change",
    surface: "host",
    request: z.tuple([keyReminderChangeSchema]),
    response: keyRemindersSchema,
  },
  // The card overlay's switch and key, this computer's own (docs/card-overlay.md).
  "inf:overlay:settings": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: cardOverlaySchema,
  },
  // A key another program holds, or one that may not summon, is refused whole.
  "inf:overlay:settings:set": {
    effect: "change",
    surface: "host",
    request: z.tuple([savedCardOverlaySchema]),
    response: cardOverlaySetSchema,
  },
  // The overlay's page starts: the card the newest notification was about, never taken from the
  // click, and this opening's message - the window's unsent one, words kept from an earlier overlay,
  // or an empty one (docs/card-overlay.md, "The message box").
  "inf:overlay:start": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: z.object({
      cardId: z.string().min(1).max(256).nullable(),
      lent: lentDraftSchema.nullable().optional(),
    }),
  },
  // The overlay's page goes: its message box hands its message back to the window that lent it, or,
  // when none did, to be kept for the next opening or an empty window box.
  "inf:overlay:hand-back": {
    effect: "change",
    surface: "host",
    request: z.tuple([lentDraftSchema]),
    response: okSchema,
  },
  // A window whose box is empty takes the words the overlay handed back with no window to take them.
  "inf:composer:take-kept": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: keptDraftSchema,
  },
  // The window answers the overlay's ask for its unsent message (`inf:composer:lend-ask`).
  "inf:composer:lent": {
    effect: "change",
    surface: "host",
    request: z.tuple([lentDraftSchema]),
    response: okSchema,
  },
  // The overlay's page drew its card, or found none waiting: the panel shows.
  "inf:overlay:ready": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.strictObject({ cards: z.boolean() })]),
    response: okSchema,
  },
  // The overlay's page let go (an answer, Escape, the hide corner, its words settled): the panel goes.
  "inf:overlay:hide": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // A card made large in the overlay: the panel takes the display's whole width while it is, and its own width after.
  "inf:overlay:wide": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.boolean()]),
    response: okSchema,
  },
  // Whether the pointer is over the card: elsewhere the panel's clicks go through to the app behind it.
  "inf:overlay:pointer": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.boolean()]),
    response: okSchema,
  },
  // On Windows, the boxes the overlay's page draws, in its own pixels: the panel takes clicks only there (docs/card-overlay.md, "On Windows").
  "inf:overlay:shape": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.array(overlayBoxSchema)]),
    response: okSchema,
  },
  // The panels' commands the window has now (docs/keyboard.md, "A panel's
  // commands"): installed with the catalog's, each suggested key given only
  // where nothing else uses it. Answers the installed keys.
  "inf:keyboard:panels": {
    effect: "change",
    surface: "host",
    request: z.tuple([panelCommandsSchema]),
    response: keymapSnapshotSchema,
  },
  // An unused document key, resolved only against a native press in that same focused frame.
  "inf:keyboard:offer": {
    effect: "change",
    surface: "host",
    request: z.tuple([offeredKeySchema, z.uuid().optional()]),
    response: okSchema,
  },
  // A card body's send key, offered back whether its question asked to send
  // (docs/keyboard.md, "Moving between a card's questions"): it sends only for
  // the native press the main process saw in that same focused frame, once.
  "inf:keyboard:send": {
    effect: "change",
    surface: "host",
    request: z.tuple([offeredKeySchema, z.uuid(), z.boolean()]),
    response: z.object({ sent: z.boolean() }),
  },
  // The trusted window accepted a command dispatched from a single-letter shortcut.
  "inf:keyboard:letter-ran": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // While recording, keys go only to Keyboard settings, never to a command.
  "inf:keyboard:record": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.boolean()]),
    response: okSchema,
  },
  // The window's own buttons where the app draws them (design skill readme,
  // "Linux desktop conventions"): minimize, maximize or restore - one button
  // that toggles - and close. Answers the asking window's state after it.
  "inf:window:control": {
    effect: "change",
    surface: "host",
    request: z.tuple([windowControlSchema]),
    response: windowStateSchema,
  },
  // A right click a task's page left to the browser (docs/task-browser.md,
  // "Copy"): the asking window's own menu of Copy, Paste and Select all. Only
  // the person's pick in it acts; Paste pastes into the window, which hears
  // it as its own paste. Answers the pick, or null when the menu closed with none.
  "inf:window:browser-menu": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: browserMenuPickSchema.nullable(),
  },
  // The card's Copy beside Annotate (docs/card-threads.md, "Pointing at a
  // card"): the asking window's own copy command, the one its copy key runs,
  // in the frame holding focus.
  "inf:window:copy": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  "inf:window:state": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: windowStateSchema,
  },
  // Whether someone is at this computer, as its main process hears it
  // (src/main/presence.ts); the window pauses its ambient music while nobody is.
  "inf:window:presence": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: presenceSchema,
  },
  // How long this computer went untouched, which a card's seen report reads
  // (`reportWhileHere`, src/renderer/src/cards/useSeenReport.ts); the music never reads it.
  "inf:window:idle": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: idleSchema,
  },
  // Chromium can hand the window an answer before a push sent ahead of it,
  // since the two arrive on separate queues. The fence comes back as the
  // `inf:window:fence` push, behind every push this window was sent before
  // it, so an answer applied after it is applied in push order.
  "inf:window:fence": {
    effect: "read",
    surface: "host",
    request: z.tuple([windowFenceSchema.shape.token]),
    response: okSchema,
  },
  // The system's folder picker, opened at a starting folder when given:
  // the chosen folder's path, or null when the person cancels. Choosing
  // writes nothing; the caller saves the pick through its own channel.
  "inf:app:choose-folder": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.string().min(1).max(4096).optional()]),
    response: z.string().nullable(),
  },
  // The system's file picker for one file, such as the connection file, opened
  // at a starting file when given: its path, or null when the person cancels.
  // Choosing reads and writes nothing; the caller saves the pick through its own channel.
  "inf:app:choose-file": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.string().min(1).max(4096).optional()]),
    response: z.string().nullable(),
  },
  // Wrapped's Save picture (docs/usage.md, "Wrapped"): the system's save sheet
  // on the asking window, opened in Downloads with the suggested name, then the
  // PNG the window drew written where the person chose. Answers the saved
  // file's name, or null when the person cancels.
  "inf:app:save-picture": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.string().min(1).max(256), z.string().min(1)]),
    response: z.strictObject({ savedAs: z.string() }).nullable(),
  },
  // A File the captain dropped on an input: where it lives on disk, read by
  // the shell's own `webUtils.getPathForFile` in the preload (never a path
  // the page names), and whether it is a regular file; non-picture files over
  // 25 MB up to 1 GB are stream-hashed in chunks without copying.
  "inf:files:inspect": {
    effect: "read",
    surface: "host",
    request: z.tuple([z.string().max(4096)]),
    response: droppedPathSchema,
  },
  // The system's file picker (any file, several at once): each choice comes
  // back read as far as its class allows - pictures, text, and other files up
  // to 25 MB with their bytes, and non-picture files over 25 MB up to 1 GB as
  // stream-hashed references. null when the person cancels, which changes nothing.
  "inf:files:choose": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.array(chosenFileSchema).max(CHOSEN_FILES_MAX).nullable(),
  },
  "inf:voice:status": {
    effect: "read",
    surface: "core",
    reach: "home",
    request: z.tuple([]),
    response: voiceStatusSchema,
  },
  "inf:voice:ensure-model": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([]),
    response: okSchema,
  },
  // Whether macOS lets this app use the microphone, for the line under the
  // input (docs/composer.md, "Voice"), and its System Settings pane. This
  // Mac's microphone, so the shell answers. The first ask with dictation on
  // records the first hold to talk (`firstUse`).
  "inf:voice:mic-access": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.object({ access: micAccessSchema }),
  },
  // The card a click on its notification asked this window to open, once:
  // taking it clears it (src/main/notifiedCard.ts). This computer's
  // notification, so the shell answers.
  "inf:cards:take-notified": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: z.object({ cardId: z.string().min(1).max(256).nullable() }),
  },
  "inf:voice:open-mic-settings": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // Where this Mac transcribes (docs/architecture.md section 8): in the voice
  // helper, a process of its own, or in a worker in the window. On this
  // Mac's own model and microphone, so the shell answers.
  "inf:voice:recognizer": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: z.object({ where: recognizerPlaceSchema }),
  },
  // The voice helper's model, loaded and primed while the captain talks.
  "inf:voice:warm-up": {
    effect: "change",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // One recording as 16 kHz mono PCM, held in memory only (D-13), and its words.
  "inf:voice:transcribe": {
    effect: "change",
    surface: "host",
    request: z.tuple([voiceClipSchema]),
    response: z.object({ text: z.string() }),
  },
} as const satisfies Record<string, ChannelDeclaration>;
