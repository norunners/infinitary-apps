import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { importChosenFile, inspectPath } from "@core/attachments";
import type { BrowserViewer } from "@core/browser/browserViews";
import { setUpHere, setUpStandIns } from "@core/devices/setUpHere";
import {
  saveAllIntoDownloads,
  saveBytesIntoDownloads,
  saveIntoDownloads,
} from "@core/files/downloadsSave";
import type { HostCapabilities } from "@core/index";
import { isAllowedOpenExternalUrl } from "@core/openExternal";
import { hostPlatform } from "@core/platform";
import { recordStarPageOpened } from "@core/releaseNotes/starAsk";
import { writePrivateFile } from "@core/secrets/custody";
import { readStandIns } from "@core/standIns";
import { CHOSEN_FILES_MAX } from "@shared/attachments";
import { type CardFileSaved, taskFileKey } from "@shared/cardFiles";
import * as m from "@shared/i18n/messages.generated";
import {
  CORE_INVOKE_CHANNELS,
  PROGRAM_ONLY_CHANNELS,
  type PushChannel,
  type PushPayload,
} from "@shared/ipc";
import { isMoveCommand } from "@shared/keyboard";
import { STAR_PAGE_URL } from "@shared/releaseTracking";
import type { ResetAnswer } from "@shared/reset";
import type { RecognizerClient, RecognizerPlace } from "@shared/voiceRecognizer";
import {
  app,
  BrowserWindow,
  dialog,
  type OpenDialogOptions,
  shell as systemShell,
  type WebContents,
} from "electron";
import { copyInWindow, showBrowserMenu } from "../browserMenu";
import type { CardOverlayHost } from "../cardOverlayWindow";
import type { FileViews } from "../frames/fileViews";
import type { FrameMountRegistry } from "../frames/frameMounts";
import {
  focusedFrameName,
  offerWindowKey,
  pressMoveKey,
  recordWindowKeys,
  sendQuestionKey,
} from "../keyboard";
import type { KeyReminderStore } from "../keyReminders";
import type { WorkLocalYes } from "../localYesWork";
import { noticedCard, takeNotifiedCard } from "../notifiedCard";
import { presenceWatch } from "../presence";
import type { ResetAsk } from "../reset/inApp";
import type { RendererSourceOptions } from "../security/rendererSource";
import type { Shell } from "../shell";
import { micAccess, micSettingsUrl } from "../voice/micAccess";
import { controlWindow, windowState } from "../windowControls";
import { pushWindows } from "../windows";
import { markDownload } from "./downloadMark";
import { eventBatch } from "./eventBatch";
import { pictureFile } from "./pictureSave";
import { forwardInvoke, handleInvoke } from "./registry";
import { SavedCardFileStore } from "./savedCardFiles";

/**
 * The Electron transport adapter (daemon study D1). Core-surface channels
 * are forwarded wholesale to the shell - this Mac's core, or the Mac this
 * app controls (docs/view.md) - and this file names none of them; only the
 * shell's own surface is handled here: the browser it opens links in, the
 * folder picker, frames, microphone access, and what this app is.
 */

/** A Mac's Sharing settings, where Remote Login is turned on. */
const SHARING_SETTINGS_URL = "x-apple.systempreferences:com.apple.Sharing-Settings.extension";

const announcements = eventBatch((events) => send("inf:events", events));

export function broadcast<C extends PushChannel>(channel: C, payload: PushPayload<C>): void {
  if (channel === "inf:event") {
    announcements.add(payload as PushPayload<"inf:event">);
    return;
  }
  // Keep ordering with cards and board pushes too.
  announcements.flush();
  send(channel, payload);
}

function send<C extends PushChannel>(channel: C, payload: PushPayload<C>): void {
  for (const win of pushWindows()) win.webContents.send(channel, payload);
}

export type IpcOptions = {
  rendererSource: RendererSourceOptions;
  dataDir: string;
  shell: Shell;
  /** The key reminder's switch and the keys pressed (docs/keyboard.md, "The key reminder"). */
  keyReminders: KeyReminderStore;
  /** The card overlay's switch, key and panel (docs/card-overlay.md). */
  cardOverlay: CardOverlayHost;
  host: HostCapabilities;
  frameMounts: FrameMountRegistry;
  /** The file viewer's open views (`../frames/fileViews`). */
  fileViews: FileViews;
  /** Where this computer transcribes, asked once per run, and the voice helper that does it there. */
  voice: { place: () => Promise<RecognizerPlace>; helper: RecognizerClient };
  /** Reset Infinitary, once the person confirmed it in Settings (./reset/running.ts). */
  reset: (ask?: ResetAsk) => Promise<ResetAnswer>;
  /** The yes of the work this computer runs for another first mate (docs/managed-policy.md, "A yes on this computer"). */
  workLocalYes: WorkLocalYes;
};

export function registerIpc(options: IpcOptions): void {
  const {
    rendererSource,
    dataDir,
    shell,
    keyReminders,
    cardOverlay,
    host,
    frameMounts,
    fileViews,
    voice,
    reset,
    workLocalYes,
  } = options;

  // The protocol proper: one adapter over the dispatcher, with no
  // per-channel knowledge beyond the program-only skip below. A channel
  // added to the core surface is served here the day it is declared.
  // Each window is its own viewer of a task's browser (docs/task-browser.md,
  // "The view"): pictures of a page it watches go to it alone, and stop when
  // it loads another document or goes.
  const viewers = new WeakMap<WebContents, BrowserViewer>();
  const viewerOf = (sender: WebContents): BrowserViewer => {
    const known = viewers.get(sender);
    if (known) return known;
    let listeners: (() => void)[] = [];
    const gone = () => {
      const heard = listeners;
      listeners = [];
      for (const listener of heard) listener();
    };
    sender.once("destroyed", gone);
    sender.on("did-navigate", gone);
    const viewer: BrowserViewer = {
      show: (frame) => {
        if (!sender.isDestroyed()) sender.send("inf:browser:frame", frame);
      },
      onGone: (listener) => listeners.push(listener),
    };
    viewers.set(sender, viewer);
    return viewer;
  };
  for (const channel of CORE_INVOKE_CHANNELS) {
    // What only this program asks of the first mate, such as a held link, never reaches the page.
    if (PROGRAM_ONLY_CHANNELS.has(channel)) continue;
    forwardInvoke(channel, rendererSource, (name, args, sender) =>
      shell.dispatch(name, args as unknown[], viewerOf(sender)),
    );
  }

  handleInvoke("inf:local-yes:work-get", rendererSource, () => workLocalYes.get());
  handleInvoke("inf:local-yes:work-answer", rendererSource, (_event, ask, answer) =>
    workLocalYes.answer(ask, answer),
  );
  handleInvoke("inf:local-yes:work-end", rendererSource, (_event, device) =>
    workLocalYes.end(device),
  );

  // What this app is on its Mac, joining another with a pasted link, and
  // leaving it (docs/view.md).
  handleInvoke("inf:devices:this-mac", rendererSource, () => shell.thisMac());
  handleInvoke("inf:devices:local-tailscale:get", rendererSource, () => shell.tailscale.status());
  handleInvoke("inf:devices:local-tailscale:set", rendererSource, (_event, args) =>
    shell.tailscale.setEnabled(args.enabled),
  );
  handleInvoke("inf:devices:local-tailscale:logout", rendererSource, () =>
    shell.tailscale.logout(),
  );
  handleInvoke("inf:devices:join", rendererSource, (_event, link) => shell.join(link));
  handleInvoke("inf:devices:join-at", rendererSource, (_event, address, options) =>
    shell.joinAt(address, options),
  );
  handleInvoke("inf:devices:join-held", rendererSource, (_event, choice) => shell.joinHeld(choice));
  // The first mates this computer keeps, each with its link's reach (docs/view.md, "Several first mates").
  handleInvoke("inf:devices:first-mates", rendererSource, () => shell.readFirstMates());
  handleInvoke("inf:devices:show-first-mate", rendererSource, (_event, id) =>
    shell.showFirstMate(id),
  );
  handleInvoke("inf:devices:leave", rendererSource, async (_event, id) => {
    await shell.leave(id);
    return { ok: true as const };
  });
  handleInvoke("inf:devices:take-over", rendererSource, (_event, firstMate) =>
    shell.takeOver(firstMate),
  );
  // Try it under the Controlling row (docs/view.md, "Out of reach: another address").
  handleInvoke("inf:devices:reach-at", rendererSource, (_event, address) => shell.reachAt(address));
  // Set up from your first mate's computer, at the first launch (docs/view.md, "Joining").
  // A development or end-to-end run reads its own stand-ins; an installed app reads none.
  const setUpRead = setUpStandIns(readStandIns(host.app.packaged, process.env));
  handleInvoke("inf:devices:set-up-here", rendererSource, (_event, reads) =>
    setUpHere({ ...setUpRead, reads }),
  );
  handleInvoke("inf:devices:open-sharing", rendererSource, async () => {
    if (hostPlatform() === "darwin") await host.openExternal(SHARING_SETTINGS_URL);
    return { ok: true as const };
  });
  handleInvoke("inf:devices:control-from-here", rendererSource, async () => ({
    followed: await shell.controlFromHere(),
  }));
  handleInvoke("inf:devices:follow-added", rendererSource, async () => ({
    followed: await shell.followAdded(),
    ...shell.followsAdded(),
  }));
  // Try again on a Mac whose work could not be set up (docs/view.md, "A Mac that runs work").
  handleInvoke("inf:devices:set-up-work", rendererSource, async () => {
    await shell.checkWork();
    return { ok: true as const };
  });

  // Whether a window holds words not yet sent, until it closes (docs/view.md,
  // "Following the home's version").
  const followedUnsent = new WeakSet<WebContents>();
  handleInvoke("inf:update:unsent", rendererSource, (event, holds) => {
    const sender = event.sender;
    const id = sender.id;
    if (!followedUnsent.has(sender)) {
      followedUnsent.add(sender);
      sender.once("destroyed", () => shell.windowUnsent(id, false));
    }
    shell.windowUnsent(id, holds);
    return { ok: true as const };
  });
  // The size and movement keys chosen by name in command search run their
  // keys' own handlers (docs/keyboard.md).
  handleInvoke("inf:keyboard:run", rendererSource, (event, command) => {
    if (isMoveCommand(command)) pressMoveKey(event.sender, command);
    else shell.size[command]();
    return { ok: true as const };
  });
  // The window's installed keys, a person's change to them, and recording
  // one in Keyboard settings (docs/keyboard.md).
  handleInvoke("inf:keyboard:keymap", rendererSource, () => shell.keymap.current());
  handleInvoke("inf:keyboard:save", rendererSource, (_event, keymap) => shell.keymap.save(keymap));
  handleInvoke("inf:keyboard:reminders", rendererSource, () => keyReminders.current());
  handleInvoke("inf:keyboard:reminders:set", rendererSource, (_event, next) =>
    keyReminders.change(next),
  );
  handleInvoke("inf:overlay:settings", rendererSource, () => cardOverlay.controller.current());
  handleInvoke("inf:overlay:settings:set", rendererSource, (_event, next) => cardOverlay.set(next));
  // The rest are the overlay page's alone: any other page asking changes nothing.
  // A page loaded on a notification hears this only once the key is pressed, so it shows the newest one's card.
  handleInvoke("inf:overlay:start", rendererSource, async (event) => {
    const panel = cardOverlay.panelOf(event.sender);
    if (!panel) return { cardId: null, lent: null };
    await cardOverlay.controller.pressed(panel);
    // Lent at the key, so the box opens with the words the window holds as it is pressed, or those kept.
    return { cardId: noticedCard(), lent: await cardOverlay.drafts.lend() };
  });
  handleInvoke("inf:overlay:hand-back", rendererSource, (event, lent) => {
    if (cardOverlay.panelOf(event.sender)) cardOverlay.drafts.handBack(lent);
    return { ok: true as const };
  });
  // Kept words go to one window, once (`DraftRelay.takeKept`); the overlay's own page takes none.
  handleInvoke("inf:composer:take-kept", rendererSource, (event) =>
    cardOverlay.panelOf(event.sender) ? null : cardOverlay.drafts.takeKept(),
  );
  // Taken only from the window the overlay asked (`DraftRelay.lent`).
  handleInvoke("inf:composer:lent", rendererSource, (event, lent) => {
    cardOverlay.drafts.lent(event.sender, lent);
    return { ok: true as const };
  });
  handleInvoke("inf:overlay:ready", rendererSource, (event, { cards }) => {
    const panel = cardOverlay.panelOf(event.sender);
    if (panel) cardOverlay.controller.ready(panel, cards);
    return { ok: true as const };
  });
  handleInvoke("inf:overlay:hide", rendererSource, (event) => {
    const panel = cardOverlay.panelOf(event.sender);
    if (panel) cardOverlay.controller.hideAsked(panel);
    return { ok: true as const };
  });
  handleInvoke("inf:overlay:wide", rendererSource, (event, wide) => {
    cardOverlay.wide(event.sender, wide);
    return { ok: true as const };
  });
  handleInvoke("inf:overlay:pointer", rendererSource, (event, over) => {
    cardOverlay.pointer(event.sender, over);
    return { ok: true as const };
  });
  handleInvoke("inf:overlay:shape", rendererSource, (event, boxes) => {
    cardOverlay.shape(event.sender, boxes);
    return { ok: true as const };
  });
  // The panels' commands the page has now (docs/keyboard.md, "A panel's commands").
  handleInvoke("inf:keyboard:panels", rendererSource, (_event, panels) =>
    shell.keymap.setPanels(panels),
  );
  handleInvoke("inf:keyboard:offer", rendererSource, (event, press, frame) => {
    offerWindowKey(event.sender, press, frame);
    return { ok: true as const };
  });
  handleInvoke("inf:keyboard:send", rendererSource, (event, press, frame, asked) => ({
    sent: sendQuestionKey(event.sender, press, frame, asked),
  }));
  handleInvoke("inf:keyboard:letter-ran", rendererSource, () => {
    keyReminders.letterCommandRan();
    return { ok: true as const };
  });
  handleInvoke("inf:keyboard:record", rendererSource, (event, recording) => {
    recordWindowKeys(event.sender, recording);
    return { ok: true as const };
  });

  // A refusal or a failure leaves a quiet line (docs/ui-plugins.md, "A
  // frame's links"); refusal returns `{ ok: false, refused: true }` so the
  // window can surface it.
  handleInvoke("inf:app:open-external", rendererSource, async (_event, url) => {
    if (!isAllowedOpenExternalUrl(url)) {
      console.warn(`[infinitary] link ${url}: not opened, it is not an address the app opens`);
      return { ok: false as const, refused: true as const };
    }
    try {
      await host.openExternal(url);
    } catch (caught) {
      console.warn(`[infinitary] link ${url}: not opened, the system could not open it:`, caught);
      throw caught;
    }
    // The What's new note's star ask links here: once the person opened the
    // page, later notes leave the ask out (docs/release-notes.md "The star
    // ask"). Only this computer's own core keeps it; a window controlling
    // another computer records nothing there.
    if (url === STAR_PAGE_URL) {
      const settings = shell.core()?.services.settings;
      if (settings) recordStarPageOpened(settings, Date.now());
    }
    return { ok: true as const };
  });

  handleInvoke("inf:app:open-runbook-folder", rendererSource, async (_event, request) => {
    // The folder is on the first mate's computer, so only a window there opens it:
    // the first mate names it, to its own window or the one opened beside it.
    if (shell.thisMac().role === "view")
      throw new Error("Open this folder on the computer where your first mate lives.");
    const folder = await shell.dispatch("inf:runbooks:folder", [request]);
    const error = await systemShell.openPath(folder);
    if (error) throw new Error("The system could not open this folder. Try again.");
    return { ok: true as const };
  });

  handleInvoke("inf:app:open-kept-files", rendererSource, async () => {
    // The Kept working files folder is on the first mate's computer, so only a window there opens it.
    const services = shell.core()?.services;
    if (shell.thisMac().role === "view" || !services)
      throw new Error("Open this folder on the computer where your first mate lives.");
    const error = await systemShell.openPath(services.keptFiles.folder());
    if (error) throw new Error("The system could not open this folder. Try again.");
    return { ok: true as const };
  });

  // The notice over a window whose command stopped (docs/run.md, "When the command stops").
  handleInvoke("inf:app:start-here", rendererSource, () => shell.startHere());
  handleInvoke("inf:app:restart-command", rendererSource, () => shell.restartCommand());
  handleInvoke("inf:app:stop-command", rendererSource, () => shell.stopCommand());
  // Only this window's own Reset Infinitary row asks it. On a computer that
  // controls another's first mate, it resets that computer first, then this
  // one (docs/reset.md, "From a computer that controls the first mate").
  handleInvoke("inf:app:reset", rendererSource, () => {
    if (shell.resettable()) return reset();
    const here = shell.thisMac();
    if (shell.controlsAnother() && here.role === "view")
      return reset({ kind: "of-home", home: here.name });
    throw new Error("Infinitary is still starting.");
  });
  handleInvoke("inf:app:quit", rendererSource, () => {
    // After this answer, so the window is not torn down under its own request.
    setImmediate(() => app.quit());
    return { ok: true as const };
  });

  // The window's own buttons where the app draws them (./windowControls.ts),
  // for the window that asks.
  handleInvoke("inf:window:control", rendererSource, (event, control) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? controlWindow(win, control) : { maximized: false };
  });
  // A right click a task's page left to the browser: the asking window's own menu.
  handleInvoke("inf:window:browser-menu", rendererSource, (event) => showBrowserMenu(event.sender));
  // The card's Copy beside Annotate: the asking window's own copy command.
  handleInvoke("inf:window:copy", rendererSource, (event) => copyInWindow(event.sender));
  handleInvoke("inf:window:state", rendererSource, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? windowState(win) : { maximized: false };
  });
  // Whether someone is at this computer, for the ambient music (../presence.ts).
  handleInvoke("inf:window:presence", rendererSource, () => presenceWatch().presence());
  // How long this computer went untouched, for a card's seen report (../presence.ts).
  handleInvoke("inf:window:idle", rendererSource, () => presenceWatch().idle());
  // The window's fence: it comes back on the push queue, after the pending
  // announcements and every push sent to this window before it, which an
  // answer on the invoke queue can overtake (docs/architecture.md section 17).
  handleInvoke("inf:window:fence", rendererSource, (event, token) => {
    announcements.flush();
    if (!event.sender.isDestroyed()) event.sender.send("inf:window:fence", { token });
    return { ok: true as const };
  });

  // A card's file for the captain, saved into this computer's Downloads on
  // his click (docs/card-authoring.md, "Files for the captain"): read a piece
  // at a time from wherever its kept copy is, through the core this window
  // talks to, here or on the other Mac.
  const savedCardFiles = new SavedCardFileStore(join(dataDir, "saved-card-files"));
  handleInvoke("inf:cards:save-file", rendererSource, async (_event, cardId, fileId) => {
    const saved = await saveIntoDownloads({
      folder: app.getPath("downloads"),
      read: (offset) => shell.dispatch("inf:cards:file", [cardId, fileId, offset]),
      mark: markDownload,
    });
    await savedCardFiles.remember(cardId, [{ id: fileId, ...saved }]);
    return saved;
  });
  // The picture viewer's Save to Downloads: the picture or recording shown, as
  // its own file named for the card, into this computer's Downloads.
  handleInvoke("inf:cards:save-picture", rendererSource, async (_event, name, source) => {
    const file = await pictureFile(source, (channel, args) => shell.dispatch(channel, args));
    return saveBytesIntoDownloads({
      folder: app.getPath("downloads"),
      name: `${name.replace(/[\\/:]/g, "-")}.${file.extension}`,
      data: file.data,
      mark: markDownload,
    });
  });
  // The file viewer: each byte through `inf:cards:file`, as a Save reads it.
  handleInvoke("inf:cards:view-file", rendererSource, (_event, cardId, fileId) =>
    fileViews.open(cardId, fileId),
  );
  handleInvoke("inf:cards:view-piece", rendererSource, (_event, viewId, offset) =>
    fileViews.pdfPiece(viewId, offset),
  );
  handleInvoke("inf:cards:view-close", rendererSource, (_event, viewId) => {
    fileViews.close(viewId);
    return { ok: true as const };
  });
  // A file a panel's server kept, on the captain's press in that panel's page
  // (docs/personal-panels.md, "Files a panel shows"): viewed and saved as a
  // card's file is, each byte through `inf:plugins:kept-file`.
  handleInvoke("inf:plugins:view-kept-file", rendererSource, (_event, panelId, fileId) =>
    fileViews.openKept(panelId, fileId),
  );
  handleInvoke("inf:plugins:save-kept-file", rendererSource, (_event, panelId, fileId) =>
    saveIntoDownloads({
      folder: app.getPath("downloads"),
      read: (offset) => shell.dispatch("inf:plugins:kept-file", [panelId, fileId, offset]),
      mark: markDownload,
    }),
  );
  // Save all: every file of the card into one new folder in Downloads, named for the task.
  handleInvoke("inf:cards:save-files", rendererSource, async (_event, cardId, fileIds, name) => {
    const files: Parameters<SavedCardFileStore["remember"]>[1] = [];
    const batch = await saveAllIntoDownloads({
      folder: app.getPath("downloads"),
      name,
      mark: markDownload,
      onSaved: (id, file) => files.push({ id, ...file }),
      files: fileIds.map((fileId) => ({
        id: fileId,
        read: (offset: number) => shell.dispatch("inf:cards:file", [cardId, fileId, offset]),
      })),
    });
    await savedCardFiles.remember(
      cardId,
      files.map((file) => ({ ...file, folder: batch.savedAs })),
      {
        ...batch,
        ids: fileIds,
      },
    );
    return batch;
  });
  // Save all on a task's Files tab: every listed file of the task's cards into
  // one new folder in Downloads, named for the task. Each file it saved also
  // reads as saved on its own card, as a card's own Save all does.
  handleInvoke("inf:cards:save-task-files", rendererSource, async (_event, taskId, refs, name) => {
    const saved = new Map<string, CardFileSaved>();
    const batch = await saveAllIntoDownloads({
      folder: app.getPath("downloads"),
      name,
      mark: markDownload,
      onSaved: (key, file) => saved.set(key, file),
      files: refs.map((ref) => ({
        id: taskFileKey(ref),
        read: (offset: number) =>
          shell.dispatch("inf:cards:file", [ref.cardId, ref.fileId, offset]),
      })),
    });
    const byCard = new Map<string, Parameters<SavedCardFileStore["remember"]>[1]>();
    for (const ref of refs) {
      const file = saved.get(taskFileKey(ref));
      if (!file) continue;
      const files = byCard.get(ref.cardId) ?? [];
      files.push({ id: ref.fileId, ...file, folder: batch.savedAs });
      byCard.set(ref.cardId, files);
    }
    for (const [cardId, files] of byCard) await savedCardFiles.remember(cardId, files);
    await savedCardFiles.rememberTask(taskId, { ...batch, ids: refs.map(taskFileKey) });
    return batch;
  });
  handleInvoke("inf:cards:saved-task-files", rendererSource, (_event, taskId, refs) =>
    savedCardFiles.taskSnapshot(taskId, refs.map(taskFileKey)),
  );
  handleInvoke("inf:cards:open-task-folder", rendererSource, (_event, taskId) =>
    savedCardFiles.openTask(taskId, systemShell),
  );
  handleInvoke("inf:cards:saved-files", rendererSource, (_event, cardId, fileIds) =>
    savedCardFiles.snapshot(cardId, fileIds),
  );
  handleInvoke("inf:cards:open-saved-file", rendererSource, (_event, cardId, fileId) =>
    savedCardFiles.open(cardId, fileId, systemShell),
  );

  // Metadata only, chosen by the captain in the trusted window. No value or recovery key enters this export.
  handleInvoke("inf:secrets:export", rendererSource, async (event) => {
    const history = await shell.dispatch("inf:secrets:history", []);
    if (history === null) return { saved: false };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: m.secretsHistoryExportTitle(),
      defaultPath: "secrets-history.json",
      buttonLabel: m.dialogExport(),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const picked = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { saved: false };
    await writePrivateFile(picked.filePath, history);
    return { saved: true };
  });

  // Wrapped's Save picture: the save sheet on the asking window, opened in
  // Downloads with the suggested name; the window's PNG is checked before it
  // is written where the person chose.
  handleInvoke("inf:app:save-picture", rendererSource, async (event, name, png) => {
    const file = await pictureFile({ png }, () =>
      Promise.reject(new Error("Only a PNG saves here.")),
    );
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      defaultPath: join(app.getPath("downloads"), `${name.replace(/[\\/:]/g, "-")}.png`),
      filters: [{ name: "PNG", extensions: ["png"] }],
    };
    const picked = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    await writeFile(picked.filePath, file.data);
    await markDownload(picked.filePath);
    return { savedAs: basename(picked.filePath) };
  });

  // The system's folder picker (where new projects go, Settings -> Projects):
  // a sheet on the asking window that only answers the chosen path. Saving
  // the pick is the core's, through its own channel.
  handleInvoke("inf:app:choose-folder", rendererSource, async (event, startAt) => {
    const options: OpenDialogOptions = {
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: m.dialogChoose(),
      ...(startAt ? { defaultPath: startAt } : {}),
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const picked = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return picked.canceled ? null : (picked.filePaths[0] ?? null);
  });

  // The system's picker for one file, such as the connection file (Settings ->
  // Intelligence): it only answers the chosen path; the core reads the file.
  handleInvoke("inf:app:choose-file", rendererSource, async (event, startAt) => {
    const options: OpenDialogOptions = {
      properties: ["openFile"],
      buttonLabel: m.dialogChoose(),
      ...(startAt ? { defaultPath: startAt } : {}),
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const picked = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return picked.canceled ? null : (picked.filePaths[0] ?? null);
  });

  // A dropped File's place on disk (docs/composer.md, "Files"): the preload
  // read the path from the File itself; this only says what it is, without
  // following a link, and reads nothing.
  handleInvoke("inf:files:inspect", rendererSource, (_event, path) => inspectPath(path));

  // The system's file picker for the composer: any file, several at once.
  // Each pick is read here under the attachment rules (regular files only,
  // never through a link, bounded) and an unsupported format comes back as
  // its path alone. Cancelling answers null and changes nothing.
  handleInvoke("inf:files:choose", rendererSource, async (event) => {
    const options: OpenDialogOptions = {
      properties: ["openFile", "multiSelections"],
      buttonLabel: m.dialogAdd(),
    };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const picked = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const chosen = [];
    for (const path of picked.filePaths.slice(0, CHOSEN_FILES_MAX)) {
      chosen.push(await importChosenFile(path));
    }
    return chosen;
  });

  // The frame vehicle (docs/ui-plugins.md, phase 1): the shell serves a
  // template document over its own scheme; the registry is the shell's.
  // A page that goes leaves no mount behind: the card overlay's goes after
  // every summon, and the mounts it held would count against the window's cap.
  const mountsOf = new WeakMap<WebContents, Set<string>>();
  const heldBy = (sender: WebContents, mountId: string) => {
    let held = mountsOf.get(sender);
    if (!held) {
      const mine = new Set<string>();
      held = mine;
      mountsOf.set(sender, mine);
      sender.once("destroyed", () => {
        for (const id of mine) frameMounts.unmount(id);
      });
    }
    held.add(mountId);
  };
  handleInvoke("inf:frames:mount", rendererSource, async (event, request) => {
    const mount =
      request.kind === "panel" ? await frameMounts.mountPanel(request) : frameMounts.mount(request);
    if ("mountId" in mount) heldBy(event.sender, mount.mountId);
    return mount;
  });

  handleInvoke("inf:frames:unmount", rendererSource, (event, mountId) => {
    frameMounts.unmount(mountId);
    mountsOf.get(event.sender)?.delete(mountId);
    return { ok: true as const };
  });

  handleInvoke("inf:frames:alive", rendererSource, () => ({ ok: true as const }));

  handleInvoke("inf:frames:focused", rendererSource, (event) => focusedFrameName(event.sender));

  // Whether macOS lets this app use the microphone, for the line under the
  // input (docs/composer.md, "Voice"); reading it never asks. Voice stays
  // on the Mac that holds Firstmate (docs/view.md), whose first ask with
  // dictation on records the first hold to talk.
  handleInvoke("inf:voice:mic-access", rendererSource, () => {
    // The first mate records it, for its own window and the one opened beside it.
    if (shell.dictationEnabled())
      void shell.dispatch("inf:voice:primed", []).catch(() => {
        // Asked again with the next reading.
      });
    return { access: micAccess() };
  });
  handleInvoke("inf:cards:take-notified", rendererSource, () => ({
    cardId: takeNotifiedCard(),
  }));
  handleInvoke("inf:voice:open-mic-settings", rendererSource, async () => {
    await host.openExternal(micSettingsUrl());
    return { ok: true as const };
  });
  // Where this computer transcribes (docs/architecture.md section 8, "Where
  // speech runs"). Where the voice helper does, a recording reaches it from
  // the window through here, in memory only (D-13).
  handleInvoke("inf:voice:recognizer", rendererSource, async () => ({
    where: await voice.place(),
  }));
  handleInvoke("inf:voice:warm-up", rendererSource, async () => {
    await voice.helper.warmUp();
    return { ok: true as const };
  });
  handleInvoke("inf:voice:transcribe", rendererSource, async (_event, audio) => ({
    text: await voice.helper.transcribe(audio),
  }));
}
