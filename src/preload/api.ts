import { KEEP_BOTH } from "@shared/firstMateRoles";
import {
  type CoreInvokeChannel,
  type InvokeChannel,
  type InvokeRequest,
  type InvokeResponse,
  invokeContract,
  type PushChannel,
  type PushPayload,
  pushContract,
} from "@shared/ipc";
import { readKeepingUnknown } from "@shared/openLists";
import {
  type ReadArgs,
  type ReadEntry,
  type ReadGrant,
  type ReadName,
  type ReadResult,
  readCatalog,
} from "@shared/reads";
import type { FirstmateApi } from "@shared/windowApi";
import type { z } from "zod";
import { createPushHub } from "./pushHub";
import { readableRequest } from "./readableRequest";

function optionalTail<T>(value: T | undefined): [T] | [] {
  return value === undefined ? [] : [value];
}

/**
 * What the window API needs from Electron: `ipcRenderer`'s invoke, on and
 * off. The preload hands it Electron's own; the browser tests hand it the
 * shared fake bridge (tests/browser/bridge.ts), so both build the very same
 * API, validating every answer and push against the contract.
 */
export type BridgeIpc = {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, handler: (event: unknown, raw: unknown) => void): void;
  off(channel: string, handler: (event: unknown, raw: unknown) => void): void;
};

/** A dropped file's path on disk, which only Electron's `webUtils` can read. */
export type BridgeFiles = { pathForFile(file: File): string };

/**
 * An answer read against its schema. When this app views a newer home, a
 * member of an open list it does not know is kept as that list's stand-in
 * (`VIEW_OPEN_LISTS`); anything else that breaks the schema still throws.
 */
function readAnswer(schema: z.ZodType, raw: unknown): unknown {
  const parsed = readKeepingUnknown(schema, raw);
  if (!parsed.success) throw parsed.error;
  return parsed.data;
}

/**
 * The board as JSON, serialized once per push however many subscribers ask
 * for it (every subscriber of one push gets the same validated object from
 * the hub). contextBridge copies an object into the page value by value;
 * a string crosses as one value - on a board of a few hundred rows that is
 * most of what a push costs the renderer's main thread.
 */
const boardJson = new WeakMap<object, string>();
function serializedBoard(board: PushPayload<"inf:tasks">): string {
  let json = boardJson.get(board);
  if (json === undefined) {
    json = JSON.stringify(board);
    boardJson.set(board, json);
  }
  return json;
}

/**
 * The one window API (docs/architecture.md section 4) over an IPC. The
 * preload freezes it and exposes it as `window.infinitary`.
 */
export function createApi(ipc: BridgeIpc, files: BridgeFiles): FirstmateApi {
  async function invoke<C extends InvokeChannel>(
    channel: C,
    ...args: InvokeRequest<C>
  ): Promise<InvokeResponse<C>> {
    const raw = await ipc.invoke(channel, ...args);
    return readAnswer(invokeContract[channel].response, raw) as InvokeResponse<C>;
  }

  /**
   * A read is a catalog entry over a core channel (src/shared/reads.ts): the
   * entry names the channel and shapes the args, so the frozen API grows by
   * one method rather than one per read. The response is validated against
   * the channel's own schema exactly as a direct invoke would be.
   */
  async function invokeRead(
    name: ReadName,
    args: unknown,
    grant: ReadGrant = {},
    held?: string,
  ): Promise<unknown> {
    const entry: ReadEntry<CoreInvokeChannel, z.ZodType> = readCatalog[name];
    const request = entry.toRequest(entry.args.parse(args) as never, grant, held) as unknown[];
    const raw = await ipc.invoke(entry.channel, ...request);
    return readAnswer(invokeContract[entry.channel].response, raw);
  }

  /** One listener and one validation per push, per channel (./pushHub.ts). */
  const pushes = createPushHub(
    {
      on: (channel, handler) => ipc.on(channel, handler),
      off: (channel, handler) => ipc.off(channel, handler),
    },
    (channel, raw) => {
      const parsed = readKeepingUnknown(pushContract[channel as PushChannel].payload, raw);
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
    },
  );

  function subscribe<C extends PushChannel>(
    channel: C,
    listener: (payload: PushPayload<C>) => void,
  ): () => void {
    return pushes.subscribe(channel, (value) => listener(value as PushPayload<C>));
  }

  /** The tokens of this window's fences (`app.fence`), one per ask. */
  let fences = 0;

  return {
    files: {
      // The path comes from Electron's own `webUtils.getPathForFile` on the
      // File itself (the old `File.path` is gone); a generated File - pasted
      // from the clipboard - has none, and answers so rather than inventing one.
      dropped: async (file) => {
        let path = "";
        try {
          path = files.pathForFile(file);
        } catch {
          path = "";
        }
        return path ? invoke("inf:files:inspect", path) : { kind: "no-path" as const };
      },
      choose: () => invoke("inf:files:choose"),
    },
    app: {
      healthcheck: () => invoke("inf:app:healthcheck"),
      firstRun: () => invoke("inf:app:first-run"),
      noteCrewWord: (word) => invoke("inf:app:first-run:crew-word", word),
      openExternal: (url) => invoke("inf:app:open-external", url),
      chooseFolder: (startAt) =>
        startAt === undefined
          ? invoke("inf:app:choose-folder")
          : invoke("inf:app:choose-folder", startAt),
      chooseFile: (startAt) =>
        startAt === undefined
          ? invoke("inf:app:choose-file")
          : invoke("inf:app:choose-file", startAt),
      savePicture: (name, png) => invoke("inf:app:save-picture", name, png),
      startHere: () => invoke("inf:app:start-here"),
      restartCommand: () => invoke("inf:app:restart-command"),
      stopCommand: () => invoke("inf:app:stop-command"),
      quit: () => invoke("inf:app:quit"),
      resetScope: () => invoke("inf:app:reset-scope"),
      reset: () => invoke("inf:app:reset"),
      controlWindow: (control) => invoke("inf:window:control", control),
      windowState: () => invoke("inf:window:state"),
      browserMenu: () => invoke("inf:window:browser-menu"),
      copy: () => invoke("inf:window:copy"),
      onWindowState: (listener) => subscribe("inf:window:state", listener),
      presence: () => invoke("inf:window:presence"),
      onPresence: (listener) => subscribe("inf:window:presence", listener),
      idle: () => invoke("inf:window:idle"),
      // Main pushes the fence's token back behind every push it sent this
      // window before, so it resolves once they have all arrived. A fence that
      // cannot be asked holds nothing: what waits on it goes on as before.
      fence: () =>
        new Promise<void>((resolve) => {
          const token = ++fences;
          const off = subscribe("inf:window:fence", (payload) => {
            if (payload.token !== token) return;
            off();
            resolve();
          });
          invoke("inf:window:fence", token).catch(() => {
            off();
            resolve();
          });
        }),
    },
    conversation: {
      send: (text) => invoke("inf:converse", text),
      lastTurn: () => invoke("inf:conversation:last-turn"),
      thread: (request) => invoke("inf:conversation:thread", request),
      takeBack: (askId) => invoke("inf:conversation:take-back", { askId }),
      sentPicture: (owner, number) => invoke("inf:pictures:sent", owner, number),
    },
    task: {
      abort: (taskId) => invoke("inf:task:abort", taskId),
      delete: (taskId) => invoke("inf:task:delete", taskId),
      run: (taskId, op, review, from) =>
        from
          ? invoke("inf:task:run", taskId, op, review, from)
          : review
            ? invoke("inf:task:run", taskId, op, review)
            : invoke("inf:task:run", taskId, op),
      closeDone: (taskId) => invoke("inf:task:close-done", taskId),
      pin: (taskId, pinned, from) =>
        from
          ? invoke("inf:task:pin", taskId, pinned, from)
          : invoke("inf:task:pin", taskId, pinned),
      tags: (taskId, tagIds) => invoke("inf:task:tags", taskId, tagIds),
      moveOptions: (taskId) => invoke("inf:task:move-options", taskId),
      move: (taskId, to, options) =>
        options
          ? invoke("inf:task:move", taskId, to, options)
          : invoke("inf:task:move", taskId, to),
      steer: (taskId, text, more) =>
        readableRequest("inf:task:steer", () =>
          more
            ? invoke("inf:task:steer", taskId, text, more)
            : invoke("inf:task:steer", taskId, text),
        ),
      interrupt: (taskId) => invoke("inf:task:interrupt", taskId),
      switchModel: (taskId, to) => invoke("inf:task:switch-model", taskId, to),
      switchOptions: (taskId) => invoke("inf:task:switch-options", taskId),
    },
    automation: {
      list: () => invoke("inf:automation:list"),
      preview: (spec, options) =>
        options
          ? invoke("inf:automation:preview", spec, options)
          : invoke("inf:automation:preview", spec),
      save: (rule) =>
        readableRequest("inf:automation:save", () => invoke("inf:automation:save", rule)),
      setState: (id, change) =>
        readableRequest("inf:automation:state", () => invoke("inf:automation:state", id, change)),
      apply: (id, commit) =>
        readableRequest("inf:automation:apply", () => invoke("inf:automation:apply", id, commit)),
      saveNotes: (id, text) =>
        readableRequest("inf:automation:notes-save", () =>
          invoke("inf:automation:notes-save", id, text),
        ),
      pauseAll: () => invoke("inf:automation:pause-all"),
      delete: (id) => invoke("inf:automation:delete", id),
      kept: () => invoke("inf:automation:kept"),
      checkKept: (id) => invoke("inf:automation:kept-check", id),
      removeKept: (id) => invoke("inf:automation:kept-remove", id),
      forgetKept: (id) => invoke("inf:automation:kept-forget", id),
    },
    repos: {
      setup: (spec, accounts) =>
        readableRequest("inf:repos:setup", () =>
          accounts?.length
            ? invoke("inf:repos:setup", spec, accounts)
            : invoke("inf:repos:setup", spec),
        ),
      offerFolder: (path) => invoke("inf:repos:offer-folder", path),
      removal: (repoId) => invoke("inf:repos:removal", repoId),
      remove: (repoId) =>
        readableRequest("inf:repos:remove", () => invoke("inf:repos:remove", repoId)),
      move: (repoIds, target) =>
        readableRequest("inf:repos:move", () => invoke("inf:repos:move", repoIds, target)),
      list: () => invoke("inf:repos:list"),
      configure: (repoId, changes) =>
        readableRequest("inf:repos:configure", () =>
          invoke("inf:repos:configure", repoId, changes),
        ),
      applyFileSettings: (repoId, commit) =>
        readableRequest("inf:repos:apply-file-settings", () =>
          invoke("inf:repos:apply-file-settings", repoId, commit),
        ),
      batchAnswer: (repoId, answer) =>
        readableRequest("inf:repos:batch-answer", () =>
          invoke("inf:repos:batch-answer", repoId, answer),
        ),
      folder: () => invoke("inf:repos:folder"),
      setFolder: (path) =>
        readableRequest("inf:repos:folder:set", () => invoke("inf:repos:folder:set", path)),
    },
    keyboard: {
      onCommand: (listener) => subscribe("inf:keyboard:command", listener),
      onMove: (listener) => subscribe("inf:keyboard:move", listener),
      onTaken: (listener) => subscribe("inf:keyboard:taken", () => listener()),
      run: (command) => invoke("inf:keyboard:run", command),
      keymap: () => invoke("inf:keyboard:keymap"),
      onKeymap: (listener) => subscribe("inf:keyboard:keymap", listener),
      save: (keymap) =>
        readableRequest("inf:keyboard:save", () => invoke("inf:keyboard:save", keymap)),
      setPanels: (panels) =>
        invoke(
          "inf:keyboard:panels",
          panels.map(({ words, ...command }) => ({
            ...command,
            keys: [...command.keys],
            ...(words ? { words: [...words] } : {}),
          })),
        ),
      offer: (press, frame) => invoke("inf:keyboard:offer", press, frame),
      send: (press, frame, asked) => invoke("inf:keyboard:send", press, frame, asked),
      letterCommandRan: () => invoke("inf:keyboard:letter-ran"),
      record: (recording) => invoke("inf:keyboard:record", recording),
      onRecorded: (listener) => subscribe("inf:keyboard:recorded", listener),
      reminders: () => invoke("inf:keyboard:reminders"),
      onReminders: (listener) => subscribe("inf:keyboard:reminders", listener),
      setReminders: (on) => invoke("inf:keyboard:reminders:set", on),
      onNext: (listener) => subscribe("inf:keyboard:next", ({ next }) => listener(next)),
    },
    cardOverlay: {
      settings: () => invoke("inf:overlay:settings"),
      onSettings: (listener) => subscribe("inf:overlay:settings", listener),
      set: (next) => invoke("inf:overlay:settings:set", next),
      start: () => invoke("inf:overlay:start"),
      ready: (cards) => invoke("inf:overlay:ready", { cards }),
      hide: () => invoke("inf:overlay:hide"),
      pointer: (over) => invoke("inf:overlay:pointer", over),
      shape: (boxes) => invoke("inf:overlay:shape", boxes),
      wide: (wide) => invoke("inf:overlay:wide", wide),
      onLeave: (listener) => subscribe("inf:overlay:leave", () => listener()),
      handBack: (lent) => invoke("inf:overlay:hand-back", lent),
      onLendAsk: (listener) => subscribe("inf:composer:lend-ask", ({ ask }) => listener(ask)),
      lend: (lent) => invoke("inf:composer:lent", lent),
      onHandBack: (listener) => subscribe("inf:composer:hand-back", listener),
      onKept: (listener) => subscribe("inf:composer:kept", () => listener()),
      takeKept: () => invoke("inf:composer:take-kept"),
    },
    devices: {
      shown: () => invoke("inf:devices:shown"),
      list: () => invoke("inf:devices:list"),
      invite: (request) =>
        readableRequest("inf:devices:invite", () => invoke("inf:devices:invite", request)),
      stop: (linkId) => invoke("inf:devices:stop", linkId),
      add: (address, options) =>
        readableRequest("inf:devices:add", () => invoke("inf:devices:add", address, options)),
      update: (deviceId, options) =>
        readableRequest("inf:devices:update", () =>
          invoke("inf:devices:update", deviceId, options),
        ),
      remove: (deviceId, when) =>
        readableRequest("inf:devices:remove", () => invoke("inf:devices:remove", deviceId, when)),
      ownName: () => invoke("inf:devices:own-name"),
      rename: (target, name) =>
        readableRequest("inf:devices:rename", () => invoke("inf:devices:rename", target, name)),
      setAbility: (deviceId, ability, on) =>
        invoke("inf:devices:set-ability", deviceId, ability, on),
      keep: (deviceId) => invoke("inf:devices:keep", deviceId),
      updateLater: (deviceId) => invoke("inf:devices:update-later", deviceId),
      restart: (deviceId) => invoke("inf:devices:restart", deviceId),
      carryOn: (from, to) => invoke("inf:devices:carry-on", from, to),
      homeMove: {
        ready: (deviceId, leave, address) =>
          address
            ? invoke("inf:home-move:ready", deviceId, leave ?? KEEP_BOTH, address)
            : leave
              ? invoke("inf:home-move:ready", deviceId, leave)
              : invoke("inf:home-move:ready", deviceId),
        start: (deviceId, leave, address) =>
          address
            ? invoke("inf:home-move:start", deviceId, leave ?? KEEP_BOTH, address)
            : leave
              ? invoke("inf:home-move:start", deviceId, leave)
              : invoke("inf:home-move:start", deviceId),
        now: () => invoke("inf:home-move:now"),
        cancel: () => invoke("inf:home-move:cancel"),
        startHere: () => invoke("inf:home-move:start-here"),
        lookForSpace: (deviceId, line) => invoke("inf:home-move:look-for-space", deviceId, line),
        onProgress: (listener) => subscribe("inf:home-move:progress", listener),
      },
      standby: {
        list: () => invoke("inf:standby:list"),
        savedAddresses: (deviceId) => invoke("inf:standby:saved-addresses", deviceId),
        name: (deviceId, on) => invoke("inf:standby:name", deviceId, on),
        keepSecrets: (deviceId) => invoke("inf:standby:keep-secrets", deviceId),
        ready: (deviceId) => invoke("inf:standby:ready", deviceId),
        keepHome: (choice) => invoke("inf:standby:keep-home", choice),
        onViews: (listener) => subscribe("inf:standby:views", listener),
      },
      tryAgain: (deviceId) =>
        readableRequest("inf:devices:try-again", () => invoke("inf:devices:try-again", deviceId)),
      changeAddress: (deviceId, address) =>
        readableRequest("inf:devices:change-address", () =>
          invoke("inf:devices:change-address", deviceId, address),
        ),
      onDevices: (listener) => subscribe("inf:devices", listener),
      onResources: (listener) => subscribe("inf:computers:resources", listener),
      nearby: (watching) => invoke("inf:devices:nearby", watching),
      onNearby: (listener) => subscribe("inf:devices:nearby", listener),
      addresses: () => invoke("inf:devices:addresses"),
      onAddresses: (listener) => subscribe("inf:devices:addresses", listener),
      tailscale: () => invoke("inf:devices:tailscale:get"),
      tailscaleDevices: () => invoke("inf:devices:tailscale:devices"),
      setTailscale: (enabled: boolean, target?: string) =>
        invoke("inf:devices:tailscale:set", target ? { enabled, deviceId: target } : { enabled }),
      logoutTailscale: (target?: string) =>
        target
          ? invoke("inf:devices:tailscale:logout", { deviceId: target })
          : invoke("inf:devices:tailscale:logout"),
      onTailscale: (listener) => subscribe("inf:devices:tailscale", listener),
      onTailscaleDevices: (listener) => subscribe("inf:devices:tailscale:devices", listener),
      localTailscale: () => invoke("inf:devices:local-tailscale:get"),
      setLocalTailscale: (enabled) => invoke("inf:devices:local-tailscale:set", { enabled }),
      logoutLocalTailscale: () => invoke("inf:devices:local-tailscale:logout"),
      onLocalTailscale: (listener) => subscribe("inf:devices:local-tailscale", listener),
      setAddress: (address) =>
        readableRequest("inf:devices:address:set", () =>
          invoke("inf:devices:address:set", address),
        ),
      removeAddedAddress: (address) =>
        readableRequest("inf:devices:added-address:remove", () =>
          invoke("inf:devices:added-address:remove", address),
        ),
      reachAt: (address) =>
        readableRequest("inf:devices:reach-at", () => invoke("inf:devices:reach-at", address)),
      runsOn: (repoId, deviceId) =>
        readableRequest("inf:devices:runs-on", () =>
          invoke("inf:devices:runs-on", repoId, deviceId),
        ),
      thisMac: () => invoke("inf:devices:this-mac"),
      onThisMac: (listener) => subscribe("inf:devices:this-mac", listener),
      join: (link) => invoke("inf:devices:join", link),
      joinAt: (address, options) => invoke("inf:devices:join-at", address, options),
      homeAt: (address, options) => invoke("inf:devices:home-at", address, options),
      cancelHomeAt: (address) => invoke("inf:devices:home-at-cancel", address),
      joinHeld: (choice) => invoke("inf:devices:join-held", choice),
      leave: (id) =>
        id === undefined ? invoke("inf:devices:leave") : invoke("inf:devices:leave", id),
      firstMates: () => invoke("inf:devices:first-mates"),
      onFirstMates: (listener) => subscribe("inf:devices:first-mates", listener),
      showFirstMate: (id) => invoke("inf:devices:show-first-mate", id),
      takeOver: (firstMate) => invoke("inf:devices:take-over", firstMate),
      setUpWork: () => invoke("inf:devices:set-up-work"),
      setUpHere: (reads) => invoke("inf:devices:set-up-here", reads),
      openSharing: () => invoke("inf:devices:open-sharing"),
      followAdded: () => invoke("inf:devices:follow-added"),
      controlFromHere: () => invoke("inf:devices:control-from-here"),
      fixWork: (deviceId) => invoke("inf:devices:fix-work", deviceId),
      updateApp: (deviceId) => invoke("inf:devices:update-app", deviceId),
      signIns: () => invoke("inf:devices:sign-ins"),
      onSignIns: (listener) => subscribe("inf:devices:sign-ins", listener),
      onSignIn: (listener) => subscribe("inf:devices:sign-in", listener),
    },
    cards: {
      list: () => invoke("inf:cards:list"),
      act: (cardId, actionId, source, value, submission) =>
        readableRequest("inf:cards:act", () =>
          invoke("inf:cards:act", cardId, actionId, source, value, submission),
        ),
      minimize: (cardId, minimized) => invoke("inf:cards:minimize", cardId, minimized),
      close: (cardId, submission) => invoke("inf:cards:close", cardId, submission),
      noteDone: (cardId, submission, value) =>
        value
          ? invoke("inf:cards:note-done", cardId, submission, value)
          : invoke("inf:cards:note-done", cardId, submission),
      onCards: (listener) => subscribe("inf:cards", listener),
      seen: (cardId, offerId) => invoke("inf:cards:seen", cardId, offerId),
      seenUpdate: (cardId, lifecycleId, updateId) =>
        invoke("inf:cards:seen-update", cardId, lifecycleId, updateId),
      thread: (cardId) => invoke("inf:cards:thread", cardId),
      drafts: () => invoke("inf:cards:drafts"),
      draft: (cardId, change) => invoke("inf:cards:draft", cardId, change),
      past: (cardId) => invoke("inf:cards:past", cardId),
      showPast: (cardId) => invoke("inf:cards:show-past", cardId),
      openPage: (cardId) => invoke("inf:cards:open-page", cardId),
      data: (name) => invoke("inf:cards:data", name),
      log: (fileName) => invoke("inf:cards:log", fileName),
      picture: (name) => invoke("inf:cards:picture", name),
      saveFile: (cardId, fileId) =>
        readableRequest("inf:cards:save-file", () => invoke("inf:cards:save-file", cardId, fileId)),
      savePicture: (name, source) => invoke("inf:cards:save-picture", name, source),
      viewFile: (cardId, fileId) => invoke("inf:cards:view-file", cardId, fileId),
      viewPiece: (viewId, offset) => invoke("inf:cards:view-piece", viewId, offset),
      closeView: (viewId) => invoke("inf:cards:view-close", viewId),
      savedFiles: (cardId, fileIds) => invoke("inf:cards:saved-files", cardId, fileIds),
      openSavedFile: (cardId, fileId) => invoke("inf:cards:open-saved-file", cardId, fileId),
      saveTaskFiles: (taskId, files, name) =>
        readableRequest("inf:cards:save-task-files", () =>
          invoke("inf:cards:save-task-files", taskId, files, name),
        ),
      savedTaskFiles: (taskId, files) => invoke("inf:cards:saved-task-files", taskId, files),
      openTaskFolder: (taskId) => invoke("inf:cards:open-task-folder", taskId),
      saveFiles: (cardId, fileIds, name) =>
        readableRequest("inf:cards:save-files", () =>
          invoke("inf:cards:save-files", cardId, fileIds, name),
        ),
      reply: (cardId, payload, submission) =>
        readableRequest("inf:cards:reply", () =>
          invoke("inf:cards:reply", cardId, payload, submission),
        ),
      onThread: (listener) => subscribe("inf:cards:thread", listener),
      onDraft: (listener) => subscribe("inf:cards:draft", listener),
      takeNotified: () => invoke("inf:cards:take-notified"),
      onNotified: (listener) => subscribe("inf:cards:notified", () => listener()),
    },
    events: {
      on: (listener) => {
        // Keep the single-event carrier for a core/connection that sends it;
        // this desktop's transport sends a pass's events together.
        const single = subscribe("inf:event", listener);
        const batch = subscribe("inf:events", (events) => {
          for (const event of events) {
            try {
              listener(event);
            } catch (error) {
              queueMicrotask(() => {
                throw error;
              });
            }
          }
        });
        return () => {
          single();
          batch();
        };
      },
    },
    feed: {
      recent: () => invoke("inf:feed:recent"),
    },
    crew: {
      counts: () => invoke("inf:crew:counts"),
    },
    tasks: {
      board: (read) => (read ? invoke("inf:tasks:board", read) : invoke("inf:tasks:board")),
      detail: (taskId) => invoke("inf:tasks:detail", taskId),
      opened: (taskId) => invoke("inf:tasks:opened", taskId),
      crewmateResult: (taskId, ref) => invoke("inf:tasks:crewmate:result", taskId, ref),
      crewmatePicture: (taskId, ref) => invoke("inf:tasks:crewmate:picture", taskId, ref),
      onBoard: (listener) => subscribe("inf:tasks", listener),
      onBoardJson: (listener) =>
        subscribe("inf:tasks", (board) => listener(serializedBoard(board))),
      onBoardDelta: (listener) => subscribe("inf:tasks:delta", listener),
    },
    browser: {
      watch: (taskId) => invoke("inf:browser:watch", taskId),
      unwatch: (taskId) => invoke("inf:browser:unwatch", taskId),
      onFrame: (listener) => subscribe("inf:browser:frame", listener),
      stop: (taskId) => invoke("inf:browser:stop", taskId),
      reopen: (taskId) => invoke("inf:browser:reopen", taskId),
      places: (taskId) => invoke("inf:browser:places", taskId),
      take: (taskId, handle) => invoke("inf:browser:take", taskId, handle),
      ask: (taskId, handle, id, answer) => invoke("inf:browser:ask", taskId, handle, id, answer),
      return: (taskId, handle, options) =>
        options
          ? invoke("inf:browser:return", taskId, handle, options)
          : invoke("inf:browser:return", taskId, handle),
      signIns: () => invoke("inf:browser:sign-ins"),
      allowAutomaticSignIn: (site, id, automatic, deviceId) =>
        deviceId
          ? invoke("inf:browser:sign-ins:automatic", site, id, automatic, deviceId)
          : invoke("inf:browser:sign-ins:automatic", site, id, automatic),
      removeSignIn: (site, deviceId) =>
        deviceId
          ? invoke("inf:browser:sign-ins:remove", site, deviceId)
          : invoke("inf:browser:sign-ins:remove", site),
      removeAllSignIns: (deviceId) =>
        deviceId
          ? invoke("inf:browser:sign-ins:remove-all", deviceId)
          : invoke("inf:browser:sign-ins:remove-all"),
      privateSites: () => invoke("inf:browser:private-sites"),
      addPrivateSite: (site) => invoke("inf:browser:private-sites:add", site),
      removePrivateSite: (site) => invoke("inf:browser:private-sites:remove", site),
      input: (taskId, input) =>
        readableRequest("inf:browser:input", () => invoke("inf:browser:input", taskId, input)),
      size: (taskId, size) => invoke("inf:browser:size", taskId, size),
    },
    projects: {
      list: () => invoke("inf:projects:list"),
      rename: (projectId, name) =>
        readableRequest("inf:projects:rename", () =>
          invoke("inf:projects:rename", projectId, name),
        ),
      tags: (change) =>
        readableRequest("inf:projects:tags", () => invoke("inf:projects:tags", change)),
      tagChecks: (read) =>
        read ? invoke("inf:projects:tag-checks", read) : invoke("inf:projects:tag-checks"),
      tagCheck: (change) => invoke("inf:projects:tag-check", change),
      suggestTags: (request) => invoke("inf:projects:suggest-tags", request),
    },
    quota: {
      snapshot: () => invoke("inf:quota:snapshot"),
      refresh: () => readableRequest("inf:quota:refresh", () => invoke("inf:quota:refresh")),
      opened: () => invoke("inf:quota:opened"),
      models: () => invoke("inf:quota:models"),
      onSnapshot: (listener) => subscribe("inf:quota", listener),
    },
    settings: {
      getRouting: () => invoke("inf:settings:routing:get"),
      setRouting: (settings) =>
        readableRequest("inf:settings:routing:set", () =>
          invoke("inf:settings:routing:set", settings),
        ),
      getFirstmateModel: () => invoke("inf:settings:firstmate-model:get"),
      setFirstmateModel: (model) =>
        readableRequest("inf:settings:firstmate-model:set", () =>
          invoke("inf:settings:firstmate-model:set", model),
        ),
      getFirstmateAccount: () => invoke("inf:settings:firstmate-account:get"),
      setFirstmateAccount: (accountId) =>
        readableRequest("inf:settings:firstmate-account:set", () =>
          invoke("inf:settings:firstmate-account:set", accountId),
        ),
      getLocalOrchestrator: () => invoke("inf:settings:local-orchestrator:get"),
      setLocalOrchestrator: (setting) => invoke("inf:settings:local-orchestrator:set", setting),
      onDictation: (listener) => subscribe("inf:settings:dictation", listener),
      getDictation: () => invoke("inf:settings:dictation:get"),
      setDictation: (setting) =>
        readableRequest("inf:settings:dictation:set", () =>
          invoke("inf:settings:dictation:set", setting),
        ),
      getRunbooks: () => invoke("inf:settings:runbooks:get"),
      openRunbooksFolder: () => invoke("inf:app:open-runbook-folder", { kind: "personal" }),
      viewRunbook: (id) => invoke("inf:app:open-runbook-folder", { kind: "builtin", id }),
      setRunbook: (id, enabled) =>
        readableRequest("inf:settings:runbooks:set", () =>
          invoke("inf:settings:runbooks:set", id, enabled),
        ),
      getPersonalResources: () => invoke("inf:settings:personal-resources:get"),
      setPersonalResources: (enabled) =>
        readableRequest("inf:settings:personal-resources:set", () =>
          invoke("inf:settings:personal-resources:set", enabled),
        ),
      getCrewActions: () => invoke("inf:settings:crew-actions:get"),
      setCrewActions: (pick) => invoke("inf:settings:crew-actions:set", pick),
      getHooks: () => invoke("inf:settings:hooks:get"),
      changeHooks: (change) => invoke("inf:settings:hooks:change", change),
      readHookFile: (id, sha256) => invoke("inf:settings:hooks:file", id, sha256),
      getSummaryPoint: () => invoke("inf:settings:summary-point:get"),
      setSummaryPoint: (point) => invoke("inf:settings:summary-point:set", point),
      getImageGeneration: () => invoke("inf:settings:image-generation:get"),
      setImageGeneration: (row, allowed) =>
        invoke("inf:settings:image-generation:set", row, allowed),
      getWebSearch: () => invoke("inf:settings:web-search:get"),
      setWebSearch: (row, allowed) => invoke("inf:settings:web-search:set", row, allowed),
      addWebSearchService: (service, key) => invoke("inf:settings:web-search:add", service, key),
      removeWebSearchService: (service) => invoke("inf:settings:web-search:remove", service),
      getCostLimit: () => invoke("inf:settings:cost-limit:get"),
      setCostLimit: (limit) =>
        readableRequest("inf:settings:cost-limit:set", () =>
          invoke("inf:settings:cost-limit:set", limit),
        ),
      getUsageConnection: () => invoke("inf:settings:usage-connection:get"),
      saveUsageConnection: (input) => invoke("inf:settings:usage-connection:save", input),
      removeUsageConnection: () => invoke("inf:settings:usage-connection:remove"),
      getNotifications: () => invoke("inf:settings:notifications:get"),
      setNotifications: (enabled) =>
        readableRequest("inf:settings:notifications:set", () =>
          invoke("inf:settings:notifications:set", enabled),
        ),
      getAppearance: () => invoke("inf:settings:appearance:get"),
      setAppearance: (appearance) =>
        readableRequest("inf:settings:appearance:set", () =>
          invoke("inf:settings:appearance:set", appearance),
        ),
      removeOwn: (removal) =>
        readableRequest("inf:settings:own-list:remove", () =>
          invoke("inf:settings:own-list:remove", removal),
        ),
      getLayout: () => invoke("inf:settings:layout:get"),
      setLayout: (layout, move) => invoke("inf:settings:layout:set", layout, move),
      setPanels: (enabled) =>
        readableRequest("inf:settings:panels:set", () =>
          invoke("inf:settings:panels:set", enabled),
        ),
      getPreferences: () => invoke("inf:shell:preferences"),
      onPreferences: (listener) => subscribe("inf:shell:preferences", listener),
      getSharing: () => invoke("inf:settings:sharing:get"),
      setSharing: (channel, enabled) =>
        readableRequest("inf:settings:sharing:set", () =>
          invoke("inf:settings:sharing:set", channel, enabled),
        ),
      markSharingViewed: (channel) =>
        readableRequest("inf:settings:sharing:viewed", () =>
          invoke("inf:settings:sharing:viewed", channel),
        ),
      sharingPreview: () => invoke("inf:settings:sharing:preview"),
      answerSharingAsk: (answer) =>
        readableRequest("inf:settings:sharing:ask", () =>
          invoke("inf:settings:sharing:ask", answer),
        ),
      onSharing: (listener) => subscribe("inf:sharing", listener),
    },
    models: {
      onChanged: (listener) => subscribe("inf:models:changed", listener),
      available: () => invoke("inf:models:available"),
      check: (accountId) =>
        readableRequest("inf:models:check", () => invoke("inf:models:check", accountId)),
      slots: () => readableRequest("inf:models:slots", () => invoke("inf:models:slots")),
      setSlotMembership: (key, slot, on) =>
        readableRequest("inf:models:slots:set", () =>
          invoke("inf:models:slots:set", key, slot, on),
        ),
      setSpeed: (key, speed) =>
        readableRequest("inf:models:speed:set", () => invoke("inf:models:speed:set", key, speed)),
      setReasoning: (key, slot, level) =>
        readableRequest("inf:models:reasoning:set", () =>
          invoke("inf:models:reasoning:set", key, slot, level),
        ),
      resetSlots: (providerId) =>
        readableRequest("inf:models:slots:reset", () =>
          providerId === undefined
            ? invoke("inf:models:slots:reset")
            : invoke("inf:models:slots:reset", providerId),
        ),
      // Decision models hang off the frozen `settings` namespace rather than
      // a new top-level key (S7b): the window.infinitary key set is pinned.
      decisions: () => invoke("inf:settings:decisions"),
      setDecisions: (decisions) =>
        readableRequest("inf:settings:decisions:set", () =>
          invoke("inf:settings:decisions:set", decisions),
        ),
      setDecisionKey: (id, key) =>
        readableRequest("inf:decisions:key:set", () => invoke("inf:decisions:key:set", id, key)),
      removeDecisionKey: (id) =>
        readableRequest("inf:decisions:key:remove", () => invoke("inf:decisions:key:remove", id)),
      setDecisionUse: (request) =>
        readableRequest("inf:decisions:use:set", () => invoke("inf:decisions:use:set", request)),
    },
    update: {
      status: () => invoke("inf:update:status"),
      check: () => invoke("inf:update:check"),
      setChannel: (channel) =>
        readableRequest("inf:update:channel", () => invoke("inf:update:channel", channel)),
      openReleasePage: () => invoke("inf:update:open-release"),
      install: (options) => invoke("inf:update:install", options),
      later: () => invoke("inf:update:later"),
      passwordFreeOff: () => invoke("inf:update:password-free-off"),
      onAsked: (listener) => subscribe("inf:update:asked", listener),
      unsent: (holds) => invoke("inf:update:unsent", holds),
      home: {
        status: () => invoke("inf:home-update:status"),
        // Bare when not Update now, as every major's home reads it (`READ_ONLY_ASKS`).
        install: (options) =>
          options ? invoke("inf:home-update:install", options) : invoke("inf:home-update:install"),
        later: () => invoke("inf:home-update:later"),
      },
    },
    releaseNotes: {
      list: () => invoke("inf:release-notes:list"),
      show: (version) => invoke("inf:release-notes:show", version),
      onChange: (listener) => subscribe("inf:release-notes", listener),
    },
    policy: {
      get: () => invoke("inf:policy:get"),
      onChange: (listener) => subscribe("inf:policy", listener),
      onWorkerChange: (listener) => subscribe("inf:policy:worker", listener),
    },
    localYes: {
      get: () => invoke("inf:local-yes:get"),
      answer: (ask, answer) => invoke("inf:local-yes:answer", ask, answer),
      end: (device) => invoke("inf:local-yes:end", device),
      onChange: (listener) => subscribe("inf:local-yes", listener),
      work: {
        get: () => invoke("inf:local-yes:work-get"),
        answer: (ask, answer) => invoke("inf:local-yes:work-answer", ask, answer),
        end: (device) => invoke("inf:local-yes:work-end", device),
        onChange: (listener) => subscribe("inf:local-yes:work", listener),
      },
    },
    claudePolicy: {
      get: () => invoke("inf:claude-policy:get"),
    },
    presence: {
      get: () => invoke("inf:presence:get"),
      set: (settings) =>
        readableRequest("inf:presence:set", () => invoke("inf:presence:set", settings)),
    },
    retention: {
      purge: () => readableRequest("inf:retention:purge", () => invoke("inf:retention:purge")),
      scope: () => invoke("inf:retention:scope"),
      deleteOutside: () =>
        readableRequest("inf:retention:delete-outside", () =>
          invoke("inf:retention:delete-outside"),
        ),
      keptFiles: () => invoke("inf:retention:kept-files:get"),
      keptFilesComputers: () => invoke("inf:retention:kept-files:computers"),
      setKeptFiles: (length) =>
        readableRequest("inf:retention:kept-files:set", () =>
          invoke("inf:retention:kept-files:set", length),
        ),
      removeKeptFiles: () =>
        readableRequest("inf:retention:kept-files:remove", () =>
          invoke("inf:retention:kept-files:remove"),
        ),
      openKeptFiles: () =>
        readableRequest("inf:app:open-kept-files", () => invoke("inf:app:open-kept-files")),
    },
    knowledge: {
      enabled: () => invoke("inf:knowledge:enabled"),
    },
    voice: {
      status: () => invoke("inf:voice:status"),
      ensureModel: () => invoke("inf:voice:ensure-model"),
      micAccess: () => invoke("inf:voice:mic-access"),
      openMicSettings: () => invoke("inf:voice:open-mic-settings"),
      recognizer: () => invoke("inf:voice:recognizer"),
      warmUp: () => invoke("inf:voice:warm-up"),
      // The window's clips are never backed by shared memory, which IPC cannot carry.
      transcribe: (audio) => invoke("inf:voice:transcribe", audio as Float32Array<ArrayBuffer>),
      onProgress: (listener) => subscribe("inf:voice:progress", listener),
    },
    auth: {
      providers: () => invoke("inf:auth:providers"),
      replyPrompt: (promptId, value, signInId) =>
        signInId
          ? invoke("inf:auth:prompt-reply", promptId, value, signInId)
          : invoke("inf:auth:prompt-reply", promptId, value),
      cancel: (signInId) =>
        signInId ? invoke("inf:auth:cancel", signInId) : invoke("inf:auth:cancel"),
      onPrompt: (listener) => subscribe("inf:auth:prompt", listener),
      onNotice: (listener) => subscribe("inf:auth:notice", listener),
    },
    accounts: {
      custom: {
        profiles: (deviceId) =>
          deviceId
            ? invoke("inf:accounts:custom:profiles", deviceId)
            : invoke("inf:accounts:custom:profiles"),
        review: (baseUrl, mode, pem, deviceId) =>
          readableRequest("inf:accounts:custom:review", () =>
            deviceId
              ? invoke("inf:accounts:custom:review", baseUrl, mode, pem ?? null, deviceId)
              : pem !== undefined
                ? invoke("inf:accounts:custom:review", baseUrl, mode, pem)
                : invoke("inf:accounts:custom:review", baseUrl, mode),
          ),
        address: (baseUrl, deviceId) =>
          deviceId
            ? invoke("inf:accounts:custom:address", baseUrl, deviceId)
            : invoke("inf:accounts:custom:address", baseUrl),
        connect: (input, deviceId) =>
          readableRequest("inf:accounts:custom:connect", () =>
            deviceId
              ? invoke("inf:accounts:custom:connect", input, deviceId)
              : invoke("inf:accounts:custom:connect", input),
          ),
        prepare: (input) =>
          readableRequest("inf:accounts:custom:prepare", () =>
            invoke("inf:accounts:custom:prepare", input),
          ),
        check: (draftId, modelId, deviceId) =>
          readableRequest("inf:accounts:custom:check", () =>
            deviceId
              ? invoke("inf:accounts:custom:check", draftId, modelId, deviceId)
              : invoke("inf:accounts:custom:check", draftId, modelId),
          ),
        discover: (draftId, deviceId) =>
          readableRequest("inf:accounts:custom:discover", () =>
            deviceId
              ? invoke("inf:accounts:custom:discover", draftId, deviceId)
              : invoke("inf:accounts:custom:discover", draftId),
          ),
        cancel: (draftId, deviceId) =>
          deviceId
            ? invoke("inf:accounts:custom:cancel", draftId, deviceId)
            : invoke("inf:accounts:custom:cancel", draftId),
        save: (draftId, paused, deviceId) =>
          readableRequest("inf:accounts:custom:save", () =>
            deviceId
              ? invoke("inf:accounts:custom:save", draftId, paused, deviceId)
              : invoke("inf:accounts:custom:save", draftId, paused),
          ),
        recheck: (accountId, deviceId) =>
          readableRequest("inf:accounts:custom:recheck", () =>
            deviceId
              ? invoke("inf:accounts:custom:recheck", accountId, deviceId)
              : invoke("inf:accounts:custom:recheck", accountId),
          ),
        list: () => invoke("inf:accounts:custom:list"),
        file: () => invoke("inf:accounts:custom:file"),
        setFile: (path) => invoke("inf:accounts:custom:file:set", path),
      },
      list: () => readableRequest("inf:accounts:list", () => invoke("inf:accounts:list")),
      add: ((
        providerId: string,
        type: "oauth" | "api_key",
        options?: { enterpriseHost?: string; deviceId?: string },
      ) =>
        readableRequest("inf:accounts:add", () =>
          options
            ? invoke("inf:accounts:add", providerId, type, options)
            : invoke("inf:accounts:add", providerId, type),
        )) as FirstmateApi["accounts"]["add"],
      signIn: ((accountId: string, options?: { another?: true; deviceId?: string }) =>
        readableRequest("inf:accounts:sign-in", () =>
          options
            ? invoke("inf:accounts:sign-in", accountId, options)
            : invoke("inf:accounts:sign-in", accountId),
        )) as FirstmateApi["accounts"]["signIn"],
      remove: (accountId, deviceId) =>
        readableRequest("inf:accounts:remove", () =>
          deviceId
            ? invoke("inf:accounts:remove", accountId, deviceId)
            : invoke("inf:accounts:remove", accountId),
        ),
      rename: (accountId, label, deviceId) =>
        readableRequest("inf:accounts:rename", () =>
          deviceId
            ? invoke("inf:accounts:rename", accountId, label, deviceId)
            : invoke("inf:accounts:rename", accountId, label),
        ),
      setEnabled: (accountId, enabled, deviceId) =>
        readableRequest("inf:accounts:set-enabled", () =>
          deviceId
            ? invoke("inf:accounts:set-enabled", accountId, enabled, deviceId)
            : invoke("inf:accounts:set-enabled", accountId, enabled),
        ),
      pin: (providerId, accountId, deviceId) =>
        readableRequest("inf:accounts:pin", () =>
          deviceId
            ? invoke("inf:accounts:pin", providerId, accountId, deviceId)
            : invoke("inf:accounts:pin", providerId, accountId),
        ),
      keepGoing: (accountId, on, deviceId) =>
        readableRequest("inf:accounts:keep-going", () =>
          deviceId
            ? invoke("inf:accounts:keep-going", accountId, on, deviceId)
            : invoke("inf:accounts:keep-going", accountId, on),
        ),
      setAllowanceReader: (accountId, command, deviceId) =>
        readableRequest("inf:accounts:allowance-reader", () =>
          deviceId
            ? invoke("inf:accounts:allowance-reader", accountId, command, deviceId)
            : invoke("inf:accounts:allowance-reader", accountId, command),
        ),
      setBudget: (accountId, budget) =>
        readableRequest("inf:accounts:budget", () =>
          invoke("inf:accounts:budget", accountId, budget),
        ),
      checkAllowanceReader: (command, deviceId) =>
        readableRequest("inf:accounts:allowance-reader-check", () =>
          deviceId
            ? invoke("inf:accounts:allowance-reader-check", command, deviceId)
            : invoke("inf:accounts:allowance-reader-check", command),
        ),
      setUseOn: (accountId, projects, deviceId) =>
        readableRequest("inf:accounts:use-on", () =>
          deviceId
            ? invoke("inf:accounts:use-on", accountId, projects, deviceId)
            : invoke("inf:accounts:use-on", accountId, projects),
        ),
      setUseSavedResets: (accountId, on, options) =>
        readableRequest("inf:accounts:use-saved-resets", () =>
          options
            ? invoke("inf:accounts:use-saved-resets", accountId, on, options)
            : invoke("inf:accounts:use-saved-resets", accountId, on),
        ),
      redeemSavedReset: (accountId, options) =>
        readableRequest("inf:accounts:use-saved-reset", () =>
          options
            ? invoke("inf:accounts:use-saved-reset", accountId, options)
            : invoke("inf:accounts:use-saved-reset", accountId),
        ),
    },
    forges: {
      projects: (host) =>
        // A view of an older home lists through its older request (`src/main/view/projectsListed.ts`).
        readableRequest("inf:forges:projects-listed", () =>
          invoke("inf:forges:projects-listed", host),
        ),
      list: () => invoke("inf:forges:list"),
      signIn: ((host: string, deviceId?: string) =>
        deviceId
          ? invoke("inf:forges:sign-in", host, deviceId)
          : invoke("inf:forges:sign-in", host)) as FirstmateApi["forges"]["signIn"],
      signInWithBrowser: ((
        input: InvokeRequest<"inf:forges:sign-in-browser">[0],
        deviceId?: string,
      ) =>
        deviceId
          ? invoke("inf:forges:sign-in-browser", input, deviceId)
          : invoke(
              "inf:forges:sign-in-browser",
              input,
            )) as FirstmateApi["forges"]["signInWithBrowser"],
      signInWithKey: (input, deviceId) =>
        deviceId
          ? invoke("inf:forges:sign-in-key", input, deviceId)
          : invoke("inf:forges:sign-in-key", input),
      signInWithCli: (address, deviceId) =>
        deviceId
          ? invoke("inf:forges:sign-in-cli", address, deviceId)
          : invoke("inf:forges:sign-in-cli", address),
      cancel: (deviceId) => invoke("inf:forges:cancel", ...optionalTail(deviceId)),
      setCommitIdentity: (host, identity, revision, deviceId) =>
        deviceId
          ? invoke("inf:forges:commit-identity", host, identity, revision, deviceId)
          : invoke("inf:forges:commit-identity", host, identity, revision),
      signOut: (host, deviceId) =>
        deviceId
          ? invoke("inf:forges:sign-out", host, deviceId)
          : invoke("inf:forges:sign-out", host),
      changes: () => invoke("inf:forges:changes"),
      onChange: (listener) => subscribe("inf:forges", listener),
    },
    secrets: {
      shown: () => invoke("inf:secrets:shown"),
      view: () => invoke("inf:secrets:view"),
      entry: (input) => invoke("inf:secrets:entry", input),
      action: (input) => invoke("inf:secrets:action", input),
      rehearse: (input) => invoke("inf:secrets:rehearse", input),
      keep: (input) => invoke("inf:secrets:keep", input),
      bring: (input) => invoke("inf:secrets:bring", input),
      exportHistory: () => invoke("inf:secrets:export"),
      onChange: (listener) => subscribe("inf:secrets:changed", listener),
    },
    integrations: {
      list: () => invoke("inf:integrations:list"),
      addMcp: (server, how) =>
        readableRequest("inf:integrations:add", () =>
          how
            ? invoke("inf:integrations:add", server, how)
            : invoke("inf:integrations:add", server),
        ),
      signInAgain: (id) =>
        readableRequest("inf:integrations:sign-in-again", () =>
          invoke("inf:integrations:sign-in-again", id),
        ),
      openSignInPage: (only) =>
        only
          ? invoke("inf:integrations:sign-in-page", only)
          : invoke("inf:integrations:sign-in-page"),
      signIn: (kind, consent) =>
        readableRequest("inf:integrations:sign-in", () =>
          invoke("inf:integrations:sign-in", kind, consent),
        ),
      cancelSignIn: (only) =>
        only
          ? invoke("inf:integrations:sign-in-cancel", only)
          : invoke("inf:integrations:sign-in-cancel"),
      signInReturn: (id, address) => invoke("inf:integrations:sign-in-return", { id, address }),
      linkInbox: () => invoke("inf:integrations:inbox-link"),
      configure: (id, patch) =>
        readableRequest("inf:integrations:configure", () =>
          invoke("inf:integrations:configure", id, patch),
        ),
      rule: (id, action, allowed, expected) =>
        expected === undefined
          ? invoke("inf:integrations:rule", id, action, allowed)
          : invoke("inf:integrations:rule", id, action, allowed, expected),
      places: () => invoke("inf:integrations:places"),
      forgetPlace: (id, action, scope) =>
        invoke("inf:integrations:forget-place", id, action, scope),
      remove: (id) => invoke("inf:integrations:remove", id),
      check: (id) => invoke("inf:integrations:check", id),
      secret: (id, slot, value) => invoke("inf:integrations:secret", id, slot, value),
      keepClient: (kind, file) => invoke("inf:integrations:client", kind, file),
      onChange: (listener) => subscribe("inf:integrations", listener),
    },
    observe: {
      enabled: () => invoke("inf:observe:enabled"),
      sessions: () => invoke("inf:observe:sessions"),
      detail: (sessionId) => invoke("inf:observe:detail", sessionId),
    },
    plugins: {
      mountFrame: (request) => invoke("inf:frames:mount", request),
      unmountFrame: (mountId) => invoke("inf:frames:unmount", mountId),
      mainAlive: () => invoke("inf:frames:alive"),
      focusedFrame: () => invoke("inf:frames:focused"),
      read: <N extends ReadName>(name: N, args: ReadArgs<N>, grant?: ReadGrant, held?: string) =>
        invokeRead(name, args, grant, held) as Promise<ReadResult<N>>,
      fetch: (call) => invoke("inf:plugins:fetch", call),
      personal: {
        list: () => invoke("inf:plugins:personal:list"),
        onSnapshot: (listener) => subscribe("inf:plugins:personal", listener),
        reportMounts: (mounts) => invoke("inf:plugins:personal:mounts", mounts),
        retry: (extensionId, options) => invoke("inf:plugins:retry", extensionId, options),
        update: (extensionId) => invoke("inf:plugins:update", extensionId),
        askFirstmate: (extensionId) => invoke("inf:plugins:ask-firstmate", extensionId),
        offPanels: () => invoke("inf:plugins:off-panels"),
        remove: (extensionId, source) =>
          source
            ? invoke("inf:plugins:remove", extensionId, source)
            : invoke("inf:plugins:remove", extensionId),
        askAgain: (extensionId, integration, action) =>
          invoke("inf:plugins:ask-again", extensionId, integration, action),
      },
      integrations: (extensionId, request, options) =>
        invoke("inf:plugins:integrations", extensionId, request, options),
      changeSetting: (extensionId, action, value) =>
        invoke("inf:plugins:settings:change", extensionId, action, value),
      viewKeptFile: (extensionId, fileId) =>
        invoke("inf:plugins:view-kept-file", extensionId, fileId),
      saveKeptFile: (extensionId, fileId) =>
        invoke("inf:plugins:save-kept-file", extensionId, fileId),
      invoke: (extensionId, action, input, options) =>
        invoke("inf:plugins:invoke", extensionId, action, input, options),
      db: {
        request: (request) => invoke("inf:plugins:db", request),
        onChange: (listener) => subscribe("inf:plugins:db", listener),
      },
    },
  };
}
