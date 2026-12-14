import { computerPresenceOf } from "@shared/devices";
import type { FeedLine } from "@shared/feed";
import { currentLanguage } from "@shared/i18n/current";
import { wordedLine } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import type { CorePushChannel } from "@shared/ipc";
import type { PanelFeedLine } from "@shared/personal/contracts";
import { panelQuotaSnapshot, type QuotaSnapshotView } from "@shared/quota";
import { type ComputerResourcesView, panelComputerResources } from "@shared/resources";
import {
  applyTaskBoardDelta,
  type ProjectView,
  type TaskBoard,
  type TaskBoardDelta,
  type TaskDetail,
  type TaskView,
} from "@shared/tasks";
import { presentBoard, presentProjects, presentTask } from "@shared/taskWaiting";
import { useShellStore } from "../../app/store";
import { type ReadApi, ReadExecutor } from "./executor";
import { onResync } from "./resync";
import { sharedSubscription } from "./sharedPush";

const boardPushes = sharedSubscription(
  (listener: (json: string) => void) => window.infinitary.tasks.onBoardJson(listener),
  (json): TaskBoard => JSON.parse(json),
);
const boardDeltaPushes = sharedSubscription(
  (listener: (delta: TaskBoardDelta) => void) => window.infinitary.tasks.onBoardDelta(listener),
  (delta) => delta,
);

export const resourcePushes = sharedSubscription(
  (listener: (view: ComputerResourcesView) => void) =>
    window.infinitary.devices.onResources(listener),
  (view) => view,
);

/**
 * The app's one read executor, over the frozen `window.infinitary` API.
 * Every push other than `inf:event` is mapped here, so a catalog entry
 * naming a push channel the API does not expose is a type error, which
 * is the point.
 */
const PUSHES: Record<Exclude<CorePushChannel, "inf:event">, ReadApi["onPush"]> = {
  "inf:voice:progress": (_channel, listener) => window.infinitary.voice.onProgress(listener),
  // Settings -> Devices subscribes directly while a move runs.
  "inf:home-move:progress": (_channel, listener) =>
    window.infinitary.devices.homeMove.onProgress(listener),
  // Settings -> Devices subscribes directly to where each copy stands.
  "inf:standby:views": (_channel, listener) => window.infinitary.devices.standby.onViews(listener),
  "inf:quota": (_channel, listener) => window.infinitary.quota.onSnapshot(listener),
  // Settings -> General subscribes directly to the administrator policy.
  "inf:policy": (_channel, listener) => window.infinitary.policy.onChange(listener),
  "inf:policy:worker": (_channel, listener) => window.infinitary.policy.onWorkerChange(listener),
  "inf:models:changed": (_channel, listener) =>
    window.infinitary.models.onChanged(() => listener({ ok: true })),
  "inf:cards": (_channel, listener) => window.infinitary.cards.onCards(listener),
  // One card's thread (cards-as-threads phase 1): no read names it - the
  // card layer subscribes directly, because a thread belongs to the card
  // on screen rather than to a panel.
  "inf:cards:thread": (_channel, listener) => window.infinitary.cards.onThread(listener),
  // Each open card's unsent draft (docs/card-authoring.md, "Unsent picks
  // follow you"): no read names it - the card drafts follower subscribes
  // directly; an older preload without it hears nothing.
  "inf:cards:draft": (_channel, listener) =>
    window.infinitary.cards.onDraft?.(listener) ?? (() => {}),
  // The payload rides along: `tasks.board` takes the pushed board as its
  // value (the preload validated it like any invoke response). Every task
  // change pushes it, so it crosses the bridge once as text and is parsed
  // once for every subscriber (./sharedPush.ts).
  "inf:tasks": (_channel, listener) => boardPushes(listener),
  "inf:tasks:delta": (_channel, listener) => boardDeltaPushes(listener),
  // The first mate sends it to each computer that controls it, whose main
  // process opens the page (docs/view.md): no window hears it.
  "inf:app:open-page": () => () => {},
  // A task's browser pictures go to the one view that watches it
  // (docs/task-browser.md, "The view"): no read names it; the browser view
  // subscribes directly.
  "inf:browser:frame": (_channel, listener) => window.infinitary.browser.onFrame(listener),
  // The app's own panels a phone draws (docs/view.md, "The app's own panels
  // on the phone"): a window draws them from its own build, so none hears it.
  "inf:plugins:app-panels": () => () => {},
  "inf:app:sign-in-page": () => () => {},
  "inf:app:sign-in-ended": () => () => {},
  // What a first mate a command started asks of this computer's window, and
  // Show in Dock as it keeps it: the window's main process answers and
  // applies them (docs/run.md, "The window opened beside it"); no page hears.
  "inf:own-window:ask": () => () => {},
  "inf:presence:dock": () => () => {},
  // The captain acted on a phone: the window's main process reads whether
  // this computer was touched just before (src/main/attendance.ts); no page hears.
  "inf:window:captain-on-phone": () => () => {},
  // A paired view started this computer's update: the update notice subscribes directly.
  "inf:update:asked": (_channel, listener) => window.infinitary.update.onAsked(listener),
  // The yes at this computer: its sheet subscribes directly.
  "inf:local-yes": (_channel, listener) => window.infinitary.localYes.onChange(listener),
  "inf:auth:prompt": (_channel, listener) => window.infinitary.auth.onPrompt(listener),
  "inf:auth:notice": (_channel, listener) => window.infinitary.auth.onNotice(listener),
  // Personal extensions (talk-to-personalize Step 2): no read names these
  // yet; the reconciler and a panel's bound store subscribe directly.
  "inf:plugins:personal": (_channel, listener) =>
    window.infinitary.plugins.personal.onSnapshot(listener),
  "inf:plugins:db": (_channel, listener) => window.infinitary.plugins.db.onChange(listener),
  // The captain's preferences ride along whole: `shell.preferences` takes
  // the pushed value as its own (talk-to-personalize Step 1).
  "inf:shell:preferences": (_channel, listener) =>
    window.infinitary.settings.onPreferences(listener),
  // The two switches (roadmap 1.4): no read names this; the Settings
  // section subscribes directly.
  "inf:settings:dictation": (_channel, listener) =>
    window.infinitary.settings.onDictation(listener),
  "inf:sharing": (_channel, listener) => window.infinitary.settings.onSharing(listener),
  // The release notes the app showed: no read names it; the shell store subscribes directly.
  "inf:release-notes": (_channel, listener) => window.infinitary.releaseNotes.onChange(listener),
  // The sign-ins where projects live (git integration PR 1.2): the Projects
  // section subscribes directly; `forge.changes` re-reads when one changes.
  "inf:forges": (_channel, listener) => window.infinitary.forges.onChange(listener),
  // Integrations (docs/integrations.md): no read names it; Settings ->
  // Integrations subscribes directly.
  "inf:integrations": (_channel, listener) => window.infinitary.integrations.onChange(listener),
  "inf:secrets:changed": (_channel, listener) =>
    window.infinitary.secrets.onChange(() => listener({})),
  // A computer's own sign-ins (docs/helper.md, "Its own sign-ins"): no read
  // names these; Settings -> Intelligence subscribes directly.
  "inf:devices:sign-ins": (_channel, listener) => window.infinitary.devices.onSignIns(listener),
  // Your devices (docs/devices.md): no read names it; Settings -> Devices subscribes directly.
  "inf:devices": (_channel, listener) => window.infinitary.devices.onDevices(listener),
  "inf:computers:resources": (_channel, listener) => resourcePushes(listener),
  "inf:computers:presence": (_channel, listener) =>
    window.infinitary.devices.onDevices((list) => listener(computerPresenceOf(list))),
  "inf:devices:addresses": (_channel, listener) => window.infinitary.devices.onAddresses(listener),
  "inf:devices:tailscale": (_channel, listener) => window.infinitary.devices.onTailscale(listener),
  "inf:devices:tailscale:devices": (_channel, listener) =>
    window.infinitary.devices.onTailscaleDevices(listener),
  "inf:devices:nearby": (_channel, listener) => window.infinitary.devices.onNearby(listener),
  "inf:devices:sign-in": (_channel, listener) => window.infinitary.devices.onSignIn(listener),
};

/**
 * The recorded feed as last presented, for the host's checked line pointing:
 * as the app's own Activity reads it and as a panel reads it, whose lines
 * name each Claude account without its sign-in email (`ReadGrant.panel`).
 */
let presentedFeed: readonly PanelFeedLine[] = [];
let presentedPanelFeed: readonly PanelFeedLine[] = [];
export function feedOnScreen(): readonly PanelFeedLine[] {
  return [...presentedFeed, ...presentedPanelFeed];
}

/**
 * The task board as the app last presented it to a reader, or undefined
 * before anything read it: what a panel's pointing is checked against
 * (`../panelPoint.ts`) - a task or a card it names must be one this board
 * lists, and a panel that points reads it, so it is here.
 */
let presentedBoard: TaskBoard | undefined;
export function boardOnScreen(): TaskBoard | undefined {
  return presentedBoard;
}

/** How many tasks a search found are remembered for pointing: the newest finds. */
const SEARCHED_KEPT = 500;
/**
 * Closed work the board no longer lists, as `tasks.search` last found it for
 * a reader: a panel that searches may point at what it found, as a Tasks
 * row of the `earlier` group is opened and rested on.
 */
const searched = new Map<string, TaskView>();
export function searchedTask(taskId: string): TaskView | undefined {
  return searched.get(taskId);
}
export function searchedTaskByKey(key: string): TaskView | undefined {
  return [...searched.values()].find((task) => task.key === key);
}
function rememberFound(tasks: readonly TaskView[]): void {
  for (const task of tasks) {
    searched.delete(task.id);
    searched.set(task.id, task);
  }
  for (const id of searched.keys()) {
    if (searched.size <= SEARCHED_KEPT) break;
    searched.delete(id);
  }
}

/**
 * The board without its closed rows, for a reader with no use for them yet
 * (`major-16.md`); a home from before that change refuses the
 * argument, and is asked for the whole board instead.
 */
export function readBoardWithoutClosed(): Promise<TaskBoard> {
  return window.infinitary.tasks
    .board({ closed: false })
    .catch(() => window.infinitary.tasks.board());
}

export function firstmateReadApi(): ReadApi {
  let board: TaskBoard | undefined;
  const rememberBoard = (next: TaskBoard) => {
    // A newer board, or as new a board with its closed rows where one without them is held.
    if (
      !board ||
      next.seq > board.seq ||
      (next.seq === board.seq &&
        (board.closedLeftOut !== undefined || next.closedLeftOut === undefined))
    )
      board = next;
    return board;
  };
  // The board a project read counts against: what the window's own
  // `tasks.board` reading last held, kept current by the pushes this window
  // hears anyway, so a project re-run after each push reads no board of its
  // own (#356: about 29 KiB a re-run over a slow link). A gap, or a resync
  // after the other Mac could not replay what this one missed, leaves none
  // held, and the next project read reads it.
  let following = false;
  const followBoard = () => {
    if (following) return;
    following = true;
    onResync(() => {
      board = undefined;
    });
    boardPushes((next) => rememberBoard(next));
    boardDeltaPushes((delta) => {
      if (!board) return;
      const next = applyTaskBoardDelta(board, delta);
      if (next) rememberBoard(next);
      else board = undefined;
    });
  };
  // Kept per language too: a board presented before a language change names its places in the old one.
  let projected: { raw: TaskBoard; cards: unknown; language: string; value: TaskBoard } | undefined;
  const projectBoard = (raw: TaskBoard) => {
    const { cards } = useShellStore.getState();
    const language = currentLanguage();
    if (projected?.raw === raw && projected.cards === cards && projected.language === language)
      return projected.value;
    const value = presentBoard(raw, cards);
    projected = { raw, cards, language, value };
    presentedBoard = value;
    return value;
  };
  return {
    read: async (name, args, grant, held) => {
      if (name === "tasks.board" && (args as { closed?: false }).closed === false) {
        // An older home refuses the lesser read: the whole board answers it.
        return window.infinitary.plugins
          .read(name, args as never, grant)
          .catch(() => window.infinitary.plugins.read(name, {}, grant));
      }
      const value = await window.infinitary.plugins.read(name, args as never, grant, held);
      if (name === "projects.list") {
        followBoard();
        if (!board) rememberBoard(await readBoardWithoutClosed());
      }
      return value;
    },
    present: (name, value, grant) => {
      const { cards } = useShellStore.getState();
      if (name === "tasks.board") {
        return projectBoard(rememberBoard(value as TaskBoard));
      }
      if (name === "feed.recent") {
        // Each line the app saved as a fact is worded now, in the window's
        // language (docs/i18n.md, "Saved facts"); a panel reads the words.
        const lines = (value as FeedLine[]).map(({ said, ...line }) =>
          said ? { ...line, text: wordedLine({ text: line.text, said }) } : line,
        );
        if (grant?.panel) presentedPanelFeed = lines;
        else presentedFeed = lines;
        return lines;
      }
      if (name === "tasks.detail") return presentTask(wordedActivity(value as TaskDetail), cards);
      if (name === "tasks.search") rememberFound(value as TaskView[]);
      if (name === "projects.list" && board) {
        return presentProjects(value as ProjectView[], projectBoard(board).tasks);
      }
      // Panels receive installed memory, the one figure and pressure. The
      // published reading keeps the raw counts; this projection is what
      // stops a panel from computing its own RAM used.
      if (name === "computers.resources")
        return panelComputerResources(value as ComputerResourcesView);
      if (name === "quota.snapshot") return panelQuotaSnapshot(value as QuotaSnapshotView | null);
      return value;
    },
    onPresentation: (listener) =>
      useShellStore.subscribe((next, previous) => {
        if (next.cards !== previous.cards) listener();
      }),
    onEvent: (listener) => window.infinitary.events.on(listener),
    onPush: (channel, listener) => PUSHES[channel](channel, listener),
    onResync,
  };
}

let executor: ReadExecutor | undefined;

export function appReadExecutor(): ReadExecutor {
  executor ??= new ReadExecutor(firstmateReadApi());
  return executor;
}
