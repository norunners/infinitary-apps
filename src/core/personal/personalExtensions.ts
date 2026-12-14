import { createHash } from "node:crypto";
import { existsSync, type FSWatcher, realpathSync, watch } from "node:fs";
import { readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { isPanelChange } from "@shared/panelChanges";
import type {
  PanelReadName,
  PersonalManifest,
  PersonalPresence,
  SqlAnswer,
  SqlParam,
} from "@shared/personal/contracts";
import {
  DEFAULT_PERSONAL_ORDER,
  DEFAULT_PERSONAL_PLACEMENT,
  manifestCapabilities,
  PANEL_READ_NAMES,
  type PanelIntegrationsRequest,
  type PanelIntegrationsResponse,
  PERSONAL_REFUSED_MAX,
  PERSONAL_STORE_MAX_BYTES,
  type PersonalError,
  type PersonalExtensionView,
  type PersonalInvokeOptions,
  type PersonalInvokeResult,
  type PersonalSnapshot,
  type PersonalStoreRequest,
  type PersonalStoreResponse,
  PLUGIN_HOST_SUPPORT,
  type PluginSource,
  personalIdSchema,
  personalManifestSchema,
  presenceSatisfied,
} from "@shared/personal/manifest";
import {
  type OffPanel,
  type RemovablePanelSource,
  sameOffPanel,
} from "@shared/personal/panelRemoval";
import { type PluginCapabilities, unservableGrants } from "@shared/plugins/manifest";
import { panelCardsProblem, withoutPanelCards } from "@shared/plugins/panelCards";
import { isPublishedView, sqlQuerySchema, sqlRefusal } from "@shared/sql";
import { zodRefusal } from "@shared/zodRefusal";
import type { PanelCaller } from "../integrations";
import {
  NO_PANEL_INTEGRATIONS,
  type PanelRuntime,
  PanelStoppedError,
  stoppedLine,
} from "../panels/panelRuntimes";
import type { PanelStop } from "../panels/panelStops";
import { lintPanelSources, type PanelLintFinding } from "../plugins/pluginLint";
import { APP_GIT_IDENTITY, git, isGitRepo } from "../workspace/git";
import { composedName } from "../workspace/naming";
import {
  type CompiledModule,
  compilePersonalModule,
  PERSONAL_ENTRY_FILES,
  PersonalCompileError,
} from "./compiler";
import { draftSlice, draftSliceOwner, runtimeOf } from "./draftSlices";
import { errorText } from "./errorText";
import {
  checkFramed,
  type InstalledPluginEntry,
  type RunbookPanelEntry,
  runbookRefusal,
} from "./framedPanels";
import {
  changedExtensionIds,
  committedTrees,
  commitWorkspace,
  extensionSources,
  isPanelFolder,
  panelHolder,
  readStamp,
  stampOrigin,
  workingTree,
  writeCommittedTree,
} from "./liveWorkspace";
import { findOffPanel, hasOwnPanelFolder, listOffPanels } from "./offPanelInventory";
import {
  PanelBuildTools,
  type PanelCaptureImage,
  type PanelCaptureResult,
  type PanelPlaceResult,
  PLACE_WAIT_MS,
  type PlacedPanel,
} from "./panelBuildTools";
import { PanelEvents, type PanelListening } from "./panelEvents";
import { PanelReadCounting } from "./panelReadCounting";
import type { PersonalExtensionsOptions } from "./personalExtensionsOptions";
import { retiredViewsLine } from "./retiredViews";
import { seedPersonalWorkspace } from "./workspace";

/**
 * The personal extension host, core side (talk-to-personalize Step 2,
 * docs/ui-plugins.md "Personal extensions"). One service owns the whole
 * life of `userData/fleet/personal/`:
 *
 * - at start it seeds the workspace (./workspace.ts), scans it, compiles
 *   what it finds, loads every `server.ts`, and watches for changes;
 * - a change (a crewmate saving a file, the captain editing one) rescans
 *   after a short debounce: unchanged sources are a cache hit, an edited
 *   panel is a fresh URL the renderer re-imports (the hot reload), an
 *   edited server module is disposed and loaded again, a removed
 *   directory is unmounted, a refused import is recorded against the
 *   extension with the offending path named and its panel stays absent.
 *   The watcher is `fs.watch` plus a short poll of extension source
 *   mtimes, because a recursive watch can drop an event under load and a
 *   missed save would leave the old panel drawing. A rescan that did not
 *   change the snapshot is silent - the renderer already has it;
 * - the renderer mounts from ONE snapshot (`inf:plugins:personal`): every
 *   extension with its title, placement, the compiled panel URL and
 *   version, what its server exports (after clamping), whether its
 *   presence rule is satisfied right now, whether a task on it is active
 *   (the running dot), and any error. Visibility is data (D5): the core
 *   evaluates `presence` against the store and pushes the verdict, so the
 *   rule has one home and one test.
 *
 * The store (`PersonalStore`) is shared with the dispatcher's
 * `inf:plugins:db` handler through `storeRequest`; a write from any side
 * re-evaluates presence and pushes one `inf:plugins:db` notice.
 *
 * The host-owned switch (Step 5) is the one thing above all of that:
 * `setEnabled(false)` disposes every server module, forgets every compiled
 * panel and pushes ONE empty snapshot, which is what unmounts every panel
 * in the renderer - and while it is off the service seeds nothing, compiles
 * nothing and stops its runtime watcher. General only reads metadata, so
 * no code a panel contains runs. `setEnabled(true)` seeds and scans again,
 * which is the only way back. The switch lives in the core's preferences
 * (`panels` in src/shared/preferences.ts) because turning the panels off
 * has to stop the server modules too, not just hide the rails.
 *
 * One plugin vehicle (Phase A items 2 and 5, captain's A1a and A3a): the
 * same service scans a SECOND root, `userData/plugins/<id>`, the plugins
 * the captain added (./../plugins/pluginInstaller.ts), and pushes them in
 * the same snapshot, stamped `source: "installed"`. The shape and the door
 * are one; the privilege is the source's. An installed plugin's
 * `server.ts` is never loaded (the tree is refused if it has one), and it is served
 * exactly the capabilities the captain CONSENTED to, read from the record
 * - a tree on disk that asks for anything else mounts nothing. The switch
 * takes both roots back in the same tick, so safe mode does too.
 *
 * The live build loop (Step 4, on the `personal` workspace kind) rides the same
 * service, because it is the one thing that already watches the workspace:
 * while a live task is on (`beginLiveTask`) every reconcile stamps the task
 * onto the manifest of each extension with uncommitted changes
 * (`origin.taskId`, which is what lights the running dot the moment a
 * file lands), and the supervisor asks it to commit the workspace when
 * the crewmate's turn ends (`commitTurn`), to lint and to capture on the
 * crewmate's behalf (`lint`, `capture`); Step 1's `remove` refuses while a
 * live task is building the extension. The git plumbing is ./liveWorkspace.ts.
 *
 * A build runs apart from the rails (docs/personal-panels.md, "Built
 * apart"): while a crewmate is building an extension, the snapshot's
 * `extensions` carry it as its last commit holds it - compiled from a copy
 * of that commit, so the panel on the rail is the same version, its server
 * the same module, and nothing on the rail moves as files are saved - and
 * `drafts` carry the working files, compiled and run with their own store
 * slice (a copy of the panel's, taken as the build starts) and their own
 * server, for the window to draw out of sight and the crewmate's capture to
 * photograph. A new extension is on no rail until its first commit. The
 * report's commit ends the build: the working files are the last commit
 * again, the rails take the new version in one push, and the draft, its
 * server and its store go.
 */
/** The panel APIs a `server.ts` may be written for; an older one is refused before it runs. */
export const SERVED_PANEL_APIS: readonly number[] = [2];

/**
 * What `remove` did: removed, or not, with the task whose live turn is
 * building the panel when that is why (`building`).
 */
export type PersonalRemoval = {
  removed: boolean;
  committed: boolean;
  building?: string;
  keptSharedState?: boolean;
};

/** What a live turn's commit did, for the task's timeline. */
export type LiveTurnCommit = {
  committed: boolean;
  sha?: string;
  /** The extensions the turn touched (uncommitted before the commit). */
  touched: string[];
  /** The lint over the touched extensions, findings only. */
  findings: PanelLintFinding[];
};

export type { PanelCaptureImage, PanelCaptureResult, PanelPlaceResult, PlacedPanel };
export { PLACE_WAIT_MS };

type Loaded = {
  id: string;
  source: PluginSource;
  /** An added plugin's name, or the runbook's a panel comes with; null for the captain's own. */
  by: string | null;
  /** The runbook it comes with (docs/runbooks.md, "Panels"); null for every other panel. */
  runbook: string | null;
  /** What it is served: its manifest's for the captain's own, the consent for an added one. */
  granted: PluginCapabilities;
  /** An added plugin's compiled panel version, for the frame realm. */
  frameVersion: string | null;
  /** Its card views (`cards/<view>.tsx`), compiled with its panel. */
  views: string[];
  manifest: PersonalManifest;
  panel: CompiledModule | null;
  server: PanelRuntime | null;
  serverHash: string | null;
  /** The host stopped its background work, and the stop still holds (INF-2205 piece B). */
  stopped: PanelStop | null;
  /** The panel API its refused `server.ts` is written for (INF-2470); null when nothing is refused. */
  paused: number | null;
  error: PersonalError | null;
  /** The store slice its presence reads and its server writes: its id, or its draft's. */
  slice: string;
  /**
   * The task building it while the rails keep its last commit ("Built
   * apart"), which is what its running dot reads; null when nothing is.
   */
  builder: string | null;
};

const DEBOUNCE_MS = 150;
const POLL_MS = 500;
/** Where the last commit of an extension being built is copied: under the cache, one directory per tree. */
const COMMITTED_CACHE = ".committed";
/** The scratch index `workingTree` stages through, under the cache, one per call. */
const PLACE_INDEX = ".place-index";
/** Why a `server.ts` written for the store that answered at once does not run. */
export function olderServerApiLine(id: string): string {
  return (
    `${id}/server.ts is written for the earlier panel API, where context.db answered at once; ` +
    `await every context.db call and set "api": 2 in manifest.json ` +
    `(the personal-panel skill, "Updating a panel written for an earlier panel API")`
  );
}

/** A panel's key to the integrations, so a draft shares its panel's asks; a runbook panel's is its data's owner. */
function panelKey(entry: Pick<Loaded, "source" | "id" | "runbook" | "slice">): string {
  return `${entry.source}:${entry.runbook ? entry.slice : entry.id}`;
}

export class PersonalExtensions {
  private readonly loaded = new Map<string, Loaded>();
  /** The working files of the extensions crewmates are building, run apart ("Built apart"). */
  private readonly drafts = new Map<string, Loaded>();
  /** Each refused `server.ts` already logged, by id and the hash of its text: one line per code version. */
  private readonly refusalsLogged = new Set<string>();
  private refusedRunbookPanels: NonNullable<PersonalSnapshot["refused"]> = [];
  /**
   * The panels whose Update panel the captain pressed, until their background
   * work is no longer refused, each with the task that took the update up
   * (null until a build starts). An update whose build closes with the panel
   * still refused never landed: the press is free again (INF-3307 audit).
   */
  private readonly updateAsked = new Map<string, string | null>();
  private watcher: FSWatcher | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private lastFingerprint = "";
  /** Bumped on every enable/disable so an in-flight reconcile cannot push over the switch. */
  private generation = 0;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  /** The workspace's git writes, one at a time (`serialWrite`). */
  private writes: Promise<unknown> = Promise.resolve();
  private lastSnapshot: PersonalSnapshot = { extensions: [] };
  private readonly unsubscribe: (() => void)[] = [];
  /** The looks at the events panels name (docs/integrations.md, "Panels"); null without integrations. */
  private events: PanelEvents | null = null;
  private disposed = false;
  private readonly log: (message: string) => void;
  /** The live tasks whose edits a reconcile stamps (Step 4, `holder`); usually one. */
  private readonly liveTasks = new Set<string>();
  /** Tasks whose turn commit is called, not done: the supervisor marks the turn idle first. */
  private readonly committing: string[] = [];
  /**
   * The working trees a crewmate put on the rails with `place_panel`
   * ("Placed on the rail"), by extension: the rails take each from here
   * instead of its last commit until the report's commit, the task's end,
   * or its removal.
   */
  private readonly placed = new Map<string, { tree: string; taskId: string }>();
  private placeIndexes = 0;
  /** The host-owned switch (Step 5); off means nothing personal runs at all. */
  private enabled: boolean;

  private readonly buildTools: PanelBuildTools;
  /** Whose reads count toward "Reads that keep failing" (docs/personal-panels.md), and what they tell. */
  private readonly reads: PanelReadCounting;

  private constructor(private readonly options: PersonalExtensionsOptions) {
    this.log = options.log ?? (() => {});
    this.enabled = options.enabled !== false;
    this.buildTools = new PanelBuildTools({
      options,
      enabled: () => this.enabled,
      refresh: () => this.refresh(),
      touched: () => this.touched(),
      snapshot: () => this.lastSnapshot,
      verdictOf: (id) => this.drafts.get(id) ?? this.loaded.get(id),
      isLoaded: (id) => this.loaded.has(id),
      railVersionOf: (id) => {
        const entry = this.loaded.get(id);
        return entry ? (entry.panel?.hash ?? entry.frameVersion ?? null) : undefined;
      },
      titleOf: (id) => this.loaded.get(id)?.manifest.title,
      placeIndex: () => this.placeIndex(),
      hold: (id, tree, taskId) => {
        this.placed.set(id, { tree, taskId });
      },
    });
    this.reads = new PanelReadCounting(options.failingReads, {
      loaded: () => this.loaded.values(),
      get: (id) => this.loaded.get(id),
      keyOf: panelKey,
      isLive: (slice) => runtimeOf(slice) === "live",
    });
  }

  static async start(options: PersonalExtensionsOptions): Promise<PersonalExtensions> {
    const service = new PersonalExtensions(options);
    // A `storage` grant can only lower a slice's cap (Phase A item 1).
    options.store.setSliceCap(
      (slice) => service.ownerOf(slice)?.granted.storage?.kv.maxBytes ?? PERSONAL_STORE_MAX_BYTES,
    );
    if (service.enabled) await service.activate();
    if (options.integrations) {
      service.events = new PanelEvents({
        panels: () => service.listening(),
        now: Date.now,
        log: (message) => service.log(`personal: ${message}`),
      });
      if (options.watch !== false) service.events.start();
    }
    service.unsubscribe.push(
      options.store.subscribe((slice, key) => {
        const draftOf = draftSliceOwner(slice);
        // A runbook panel's data is apart from its shown id, which its window hears.
        const extensionId = service.ownerOf(slice)?.id ?? (slice.includes(":") ? null : slice);
        if (draftOf) options.emit("inf:plugins:db", { extensionId: draftOf, key, draft: true });
        else if (extensionId) options.emit("inf:plugins:db", { extensionId, key });
        service.pushIfChanged();
      }),
      options.tasks.onChange(() => service.pushIfChanged()),
      options.panelAsks?.subscribe(() => service.pushIfChanged()) ?? (() => {}),
      ...service.reads.watch(() => service.pushIfChanged()),
      options.runtimes?.onStop((runtime, stop) => service.stoppedRuntime(runtime, stop)) ??
        (() => {}),
    );
    return service;
  }

  private async activate(): Promise<void> {
    try {
      // The heal's commit queues behind the seed as a write of its own, so
      // the start never waits for git to commit it; a later write, such as
      // a turn's commit, still waits for it (`serialWrite`).
      await this.serialWrite(() =>
        seedPersonalWorkspace({
          dir: this.options.workspaceDir,
          ...(this.options.skillsSourceDir !== undefined
            ? { skillsSourceDir: this.options.skillsSourceDir }
            : {}),
          ...(this.options.namingRule ? { namingRule: this.options.namingRule } : {}),
          log: this.log,
          commitLater: (commit) => void this.serialWrite(commit),
        }),
      );
    } catch (error) {
      // A workspace the app cannot write is a boot without personal panels,
      // never a boot without an app.
      this.log(
        `personal workspace: could not seed ${this.options.workspaceDir}: ${errorText(error)}`,
      );
    }
    // A draft's store outlives nothing: one left by a build the app quit
    // or crashed in starts over from its panel's when the build goes on.
    for (const slice of this.options.store.slices()) {
      if (draftSliceOwner(slice) !== null) this.options.store.clearExtension(slice);
    }
    await this.options.keptFiles?.clearWhere((slice) => draftSliceOwner(slice) !== null);
    await this.refresh();
    if (this.options.watch !== false) this.startWatching();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * The host-owned switch. Off in ONE tick: every server module disposed,
   * every compiled panel forgotten, the watcher stopped, and one empty
   * snapshot pushed, which is what the renderer unmounts from. On: seed and
   * scan again, which pushes whatever is there. Setting it to what it
   * already is changes nothing and pushes nothing.
   */
  async setEnabled(enabled: boolean): Promise<void> {
    if (this.enabled === enabled || this.disposed) return;
    this.generation += 1;
    this.enabled = enabled;
    if (!enabled) {
      this.stopWatching();
      this.refreshAgain = false;
      this.unloadAll();
      this.push();
      if (this.refreshing) await this.refreshing;
      if (!this.enabled && !this.disposed) this.unloadAll();
      return;
    }
    await this.activate();
  }

  async offPanels(): Promise<OffPanel[]> {
    if (this.enabled || this.disposed) return [];
    const panels = await listOffPanels(this.options.workspaceDir, this.options.installed);
    return this.enabled || this.disposed ? [] : panels;
  }

  async offPanel(id: string, source: RemovablePanelSource): Promise<OffPanel | null> {
    if (this.enabled || this.disposed) return null;
    const panel = await findOffPanel(this.options.workspaceDir, this.options.installed, id, source);
    return this.enabled || this.disposed ? null : panel;
  }

  hasOwnFolder(id: string): Promise<boolean> {
    return hasOwnPanelFolder(this.options.workspaceDir, id);
  }

  snapshot(): PersonalSnapshot {
    return this.lastSnapshot;
  }

  private ownerOf(slice: string): Loaded | undefined {
    const byId = this.loaded.get(slice);
    if (byId?.slice === slice) return byId;
    for (const entry of this.loaded.values()) if (entry.slice === slice) return entry;
    return undefined;
  }

  errors(): { id: string; error: PersonalError }[] {
    return [...this.loaded.values()]
      .filter((entry): entry is Loaded & { error: PersonalError } => entry.error !== null)
      .map((entry) => ({ id: entry.id, error: entry.error }));
  }

  /** The workspace directory, for the brief and the tools. */
  get workspaceDir(): string {
    return this.options.workspaceDir;
  }

  /**
   * A live task is building: from now until `endLiveTask`, a reconcile
   * stamps it onto the extensions with uncommitted changes it holds
   * (`holder`; every one while it is the only live task), so the running
   * dot follows the crewmate's first save. Runs one pass at once,
   * for files the crewmate wrote before the task was announced.
   */
  beginLiveTask(taskId: string): void {
    this.liveTasks.add(taskId);
    void this.refresh();
  }

  /**
   * The task's session is over. Its draft stops running, and an extension it
   * left uncommitted stays apart from the rails unless the task finished
   * ("Built apart"): one more pass says so.
   */
  endLiveTask(taskId: string): void {
    const unplaced = this.unplace(taskId);
    if (!this.liveTasks.delete(taskId) && !unplaced) return;
    void this.refresh();
  }

  private unplace(taskId: string): boolean {
    let any = false;
    for (const [id, placed] of this.placed) {
      if (placed.taskId !== taskId) continue;
      this.placed.delete(id);
      any = true;
    }
    return any;
  }

  touched(): Promise<string[]> {
    return changedExtensionIds(this.options.workspaceDir).catch(() => []);
  }

  /** The live task a panel with uncommitted changes belongs to (`panelHolder`). */
  private async holder(id: string, ending: string | null): Promise<string | null> {
    const stamped = await readStamp(this.options.workspaceDir, id);
    return panelHolder(stamped, [...this.liveTasks], ending, (taskId) => this.underway(taskId));
  }

  /** A live task whose turn is running now, or whose turn's commit is. */
  private underway(taskId: string): boolean {
    if (this.committing.includes(taskId)) return true;
    const activity = this.options.tasks.get(taskId)?.activity;
    return activity === "running" || activity === "starting";
  }

  /**
   * The task building a panel right now, which refuses its removal
   * (outside issue #318): the panel's own task (its builder, else the task
   * its manifest names) while that task is live and its turn underway,
   * saved yet or not, since the crewmate would write into a deleted folder;
   * or, for a panel with uncommitted changes, the live task whose underway
   * turn's commit would take them - the one holding them (`panelHolder`),
   * else any. A task idle between turns, waiting on the captain, or done,
   * dropped or not started builds nothing, since every turn ends in a
   * commit. Stamps first, as a reconcile does, so a save that landed since
   * the last pass already names its task.
   */
  private async buildingTaskInQueue(id: string): Promise<string | null> {
    if (!this.liveTasks.size) return null;
    const entry = this.loaded.get(id);
    const own = this.enabled
      ? entry?.source === "yours"
        ? (entry.builder ?? entry.manifest.origin?.taskId)
        : null
      : await readStamp(this.options.workspaceDir, id);
    if (own && this.liveTasks.has(own) && this.underway(own)) return own;
    const touched = await this.stamp();
    if (!touched.includes(id)) return null;
    const holder = await this.holder(id, null);
    if (holder && this.underway(holder)) return holder;
    return [...this.liveTasks].find((taskId) => this.underway(taskId)) ?? null;
  }

  /** Stamps each uncommitted panel with its holder, if it has one; answers the panels. */
  private async stamp(): Promise<string[]> {
    const touched = await this.touched();
    for (const id of touched) {
      const holder = await this.holder(id, null);
      if (holder) await stampOrigin(this.options.workspaceDir, id, holder).catch(() => false);
    }
    return touched;
  }

  /**
   * The end of a live crewmate turn: stamp the task onto what it touched,
   * lint those extensions, commit the workspace with the report as the
   * message, and reload. A panel the task does not hold (`holder`) stays out
   * of the commit and out of `touched`, even one saved after the read. A
   * workspace that did not change commits nothing.
   * Two turns can end together - a captain's choice queued behind a turn
   * starts the next one while the last one's commit runs - so the commit
   * waits for any git write still going (`serialWrite`).
   */
  async commitTurn(taskId: string, message: string): Promise<LiveTurnCommit> {
    this.committing.push(taskId);
    const { touched, findings, commit } = await this.serialWrite(async () => {
      const touched: string[] = [];
      for (const id of await this.touched()) {
        if ((await this.holder(id, taskId)) === taskId) touched.push(id);
      }
      for (const id of touched) {
        await stampOrigin(this.options.workspaceDir, id, taskId).catch(() => false);
      }
      const findings: PanelLintFinding[] = [];
      for (const id of touched) {
        findings.push(...(await this.lintFindings(id)));
      }
      const commit = await commitWorkspace(this.options.workspaceDir, message, {
        panels: touched,
        namingRule: this.options.namingRule?.() ?? null,
      });
      return { touched, findings, commit };
    }).finally(() => this.committing.splice(this.committing.indexOf(taskId), 1));
    // The last commit holds the working files now, placed or newer: the
    // rails take it from there.
    this.unplace(taskId);
    await this.refresh();
    return {
      committed: commit.committed,
      ...(commit.sha ? { sha: commit.sha } : {}),
      touched,
      findings,
    };
  }

  lint(id?: string): Promise<string> {
    return this.buildTools.lint(id);
  }

  capture(id: string, taskId: string): Promise<PanelCaptureResult> {
    return this.buildTools.capture(id, taskId);
  }

  place(taskId: string, id?: string): Promise<PanelPlaceResult> {
    return this.buildTools.place(taskId, id);
  }

  private async lintFindings(id: string): Promise<PanelLintFinding[]> {
    const sources = await extensionSources(this.options.workspaceDir, id);
    return sources.length > 0 ? lintPanelSources(sources) : [];
  }

  async invoke(
    extensionId: string,
    action: string,
    input: unknown,
    options: PersonalInvokeOptions = {},
  ): Promise<PersonalInvokeResult> {
    const entry = (options.draft ? this.drafts : this.loaded).get(extensionId);
    if (!entry) {
      return {
        ok: false,
        error: options.draft
          ? `"${extensionId}" is not being built right now`
          : `"${extensionId}" is not in the personal workspace`,
      };
    }
    if (entry.stopped) return { ok: false, error: stoppedLine(entry.stopped) };
    if (!entry.server) {
      return {
        ok: false,
        error:
          entry.error?.stage === "server"
            ? entry.error.message
            : `"${extensionId}" has no server.ts`,
      };
    }
    try {
      return { ok: true, result: await entry.server.invoke(action, input) };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  /**
   * A panel drawing's call on its integrations (docs/integrations.md,
   * "Panels"): the same reach its background code has, over what its own
   * manifest names, answered as every caller is answered.
   */
  async integrationsRequest(
    extensionId: string,
    request: PanelIntegrationsRequest,
    options: PersonalInvokeOptions = {},
  ): Promise<PanelIntegrationsResponse> {
    const entry = (options.draft ? this.drafts : this.loaded).get(extensionId);
    if (!entry) {
      return request.op === "list"
        ? []
        : { text: `Not run: "${extensionId}" is not on a rail right now.`, refused: "refused" };
    }
    return this.answerIntegrations(entry, request);
  }

  /**
   * The title of panel `extensionId` while its grant names setting `action`,
   * read again at each change (docs/ui-plugins.md, "Changing settings"), or
   * null for a panel not on a rail now or not granted it.
   */
  changeGrant(extensionId: string, action: string): string | null {
    const entry = this.enabled && !this.disposed ? this.loaded.get(extensionId) : undefined;
    if (!entry || !(entry.granted.actions ?? []).includes(action)) return null;
    return entry.manifest.title ?? entry.id;
  }

  /** The captain's Ask again on a panel's turned-down or waiting integration call. */
  askAgain(extensionId: string, integration: string, action: string): boolean {
    const entry = this.loaded.get(extensionId) ?? this.drafts.get(extensionId);
    if (!entry || !this.options.panelAsks) return false;
    return this.options.panelAsks.askAgain(panelKey(entry), integration, action);
  }

  /** Look at the events panels name now, as the app does on each tick (tests drive it by hand). */
  lookAtEvents(): Promise<void> {
    return this.events?.tick() ?? Promise.resolve();
  }

  private listening(): PanelListening[] {
    const reach = this.options.integrations;
    if (!reach || !this.enabled || this.disposed) return [];
    const store = this.options.store;
    return [...this.loaded.values(), ...this.drafts.values()].flatMap((entry) => {
      const uses = entry.granted.integrations ?? [];
      if (!uses.some((use) => (use.events ?? []).length > 0)) return [];
      return [
        {
          slice: entry.slice,
          uses,
          reach: reach(this.panelCaller(entry)),
          write: (key, value) => store.set(entry.slice, key, value),
          hand: (integration, event, items) => entry.server?.event(integration, event, items),
        },
      ];
    });
  }

  private panelCaller(entry: Loaded): PanelCaller {
    return {
      key: panelKey(entry),
      title: entry.manifest.title ?? entry.id,
      uses: entry.granted.integrations ?? [],
      ...this.reads.callerReads(entry),
    };
  }

  /** The captain's Ask the first mate on a panel's failing reads; false when it told no one. */
  askFirstmate(extensionId: string): boolean {
    return this.reads.ask(this.loaded.get(extensionId));
  }

  private async answerIntegrations(
    entry: Loaded,
    request: PanelIntegrationsRequest,
  ): Promise<PanelIntegrationsResponse> {
    const reach = this.options.integrations;
    if (!reach || (entry.granted.integrations ?? []).length === 0) {
      return request.op === "list" ? [] : { text: NO_PANEL_INTEGRATIONS, refused: "refused" };
    }
    const panel = reach(this.panelCaller(entry));
    if (request.op === "list") return panel.list();
    if (request.op === "show") return panel.show(request.name);
    return panel.call(request.name, request.action, request.input ?? {});
  }

  /**
   * The captain's Retry on a stopped panel (INF-2205 piece B): the stop
   * goes, and the panel's background work starts again from its current
   * code. Only a stopped panel of his own is retried.
   */
  /**
   * The captain's Update panel on a panel whose background work the app
   * refused (INF-2470): the first mate is told, once, and starts the update.
   * False, telling no one, when the panel is not refused, is being built,
   * or was asked already.
   */
  askUpdate(extensionId: string): boolean {
    const entry = this.loaded.get(extensionId);
    const ask = this.options.askUpdate;
    if (!ask || entry?.source !== "yours" || entry.paused === null) return false;
    if (this.asked(extensionId) || entry.builder || this.drafts.has(extensionId)) {
      return false;
    }
    this.updateAsked.set(extensionId, null);
    ask({
      id: extensionId,
      title: entry.manifest.title ?? extensionId,
      api: entry.paused,
      serves: [...SERVED_PANEL_APIS],
    });
    this.push();
    return true;
  }

  async retry(extensionId: string, options: PersonalInvokeOptions = {}): Promise<boolean> {
    const entry = (options.draft ? this.drafts : this.loaded).get(extensionId);
    if (entry?.source !== "yours" || !entry.stopped || !this.options.runtimes) return false;
    this.options.runtimes.clear({
      source: "yours",
      id: extensionId,
      runtime: options.draft ? "draft" : "live",
    });
    entry.stopped = null;
    await this.refresh();
    return true;
  }

  /**
   * Where a panel's compiled graph is, for the shell to serve to its frame
   * (one plugin vehicle, Phase A item 4; INF-2205 piece C) - or null unless
   * the panel is loaded from that source, drawable and at exactly this
   * version: one the captain added, or one of his own on its rail or, with
   * `draft`, as a crewmate is building it. So a frame can only ever be
   * handed the code that stands now - never a removed panel's, never a
   * stale version, never one source's code under another's name - and
   * nothing while the switch is off.
   */
  framePanelDir(
    source: PluginSource,
    id: string,
    version: string,
    options: PersonalInvokeOptions = {},
  ): string | null {
    if (!this.enabled) return null;
    if (source === "installed") {
      const entry = this.loaded.get(id);
      const installed = this.options.installed;
      if (options.draft || !installed || entry?.source !== "installed") return null;
      if (entry.frameVersion === null || entry.frameVersion !== version) return null;
      return join(installed.cacheRoot, id, version);
    }
    const entry = (options.draft ? this.drafts : this.loaded).get(id);
    if (entry?.source !== "yours" || entry.panel?.hash !== version) return null;
    return entry.panel.outputDir;
  }

  storeRequest(request: PersonalStoreRequest): PersonalStoreResponse {
    const { store } = this.options;
    // A draft's own slice ("Built apart"), and only while it is built: a
    // draft that outlived its build reads nothing and writes nowhere.
    const slice = request.draft
      ? draftSlice(request.extensionId)
      : (this.loaded.get(request.extensionId)?.slice ?? request.extensionId);
    if (request.draft && !this.drafts.has(request.extensionId)) {
      if (request.op === "get") return {};
      if (request.op === "list") return { entries: [] };
      throw new Error(`"${request.extensionId}" is not being built right now`);
    }
    switch (request.op) {
      case "get": {
        const value = store.get(slice, request.key);
        return value === undefined ? {} : { value };
      }
      case "set":
        store.set(slice, request.key, request.value);
        return {};
      case "delete":
        store.delete(slice, request.key);
        return {};
      case "list":
        return { entries: store.list(slice, request.prefix) };
    }
  }

  /**
   * Rescans and reconciles runtime entries, or just invalidates the recovery
   * list while off. A change mid-reconcile queues one more pass.
   */
  refresh(): Promise<void> {
    if (!this.enabled) {
      if (!this.disposed) this.options.emit("inf:plugins:personal", this.lastSnapshot);
      return Promise.resolve();
    }
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      try {
        do {
          this.refreshAgain = false;
          await this.reconcile();
        } while (this.refreshAgain && !this.disposed && this.enabled);
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /**
   * Runs one git write on the workspace - the seed's heal, a live task's
   * reconcile stamps, a turn's commit, a removal - once every write before
   * it has finished, failed or not.
   * Two at once race for git's index lock, and the loser fails on
   * `index.lock: File exists` or `cannot lock ref 'HEAD'`, which leaves a
   * turn's work uncommitted. The core is one process, so this queue is the
   * whole lock; a read never waits for it, because reads take no lock
   * (`changedPaths`).
   */
  private serialWrite<T>(write: () => Promise<T>): Promise<T> {
    const run = this.writes.then(write, write);
    this.writes = run.catch(() => {});
    return run;
  }

  /**
   * "Get rid of it" (talk-to-personalize Step 1, plan section 5.3 step 6):
   * the extension's directory leaves the workspace in one commit under the
   * app's identity - git keeps the history, so the removal is as reversible
   * as any other change a crewmate made - its store slice is cleared, its
   * server disposed, and the snapshot no longer carries it, which is what
   * unregisters the panel from the rail. While off, the same workspace
   * discovery used by the inventory takes the place of the loaded entries.
   */
  async remove(id: string, confirmed?: OffPanel): Promise<PersonalRemoval> {
    const result = await this.serialWrite(async (): Promise<PersonalRemoval> => {
      if (!(await this.canRemoveOwn(id))) return { removed: false, committed: false };
      const building = await this.buildingTaskInQueue(id);
      if (building) return { removed: false, committed: false, building };
      if (!(await this.canRemoveOwn(id))) return { removed: false, committed: false };
      let keptSharedState: boolean | undefined;
      if (confirmed) {
        const current = await this.offPanel(id, "yours");
        if (!current || !sameOffPanel(current, confirmed))
          return { removed: false, committed: false };
        keptSharedState = current.sharedData === true;
      }
      this.stopRemovedOwn(id);
      const committed = await this.deleteOwnFolder(id, join(this.options.workspaceDir, id));
      keptSharedState ??= this.options.installed?.list().some((panel) => panel.id === id);
      if (!keptSharedState) this.options.store.clearExtension(id);
      await this.options.keptFiles?.clear(id);
      return { removed: true, committed, ...(keptSharedState ? { keptSharedState } : {}) };
    });
    if (result.removed) await this.refresh();
    return result;
  }

  private async canRemoveOwn(id: string): Promise<boolean> {
    if (this.disposed || !personalIdSchema.safeParse(id).success) return false;
    if (this.enabled) return this.loaded.get(id)?.source === "yours";
    const found = await this.hasOwnFolder(id);
    return !this.disposed && (this.enabled ? this.loaded.get(id)?.source === "yours" : found);
  }

  private stopRemovedOwn(id: string): void {
    this.loaded.get(id)?.server?.dispose();
    for (const runtime of ["live", "draft"] as const) {
      this.options.runtimes?.clear({ source: "yours", id, runtime });
    }
    this.loaded.delete(id);
    this.reads.drop(id);
    this.placed.delete(id);
    this.dropDraft(id);
  }

  private async deleteOwnFolder(id: string, dir: string): Promise<boolean> {
    if (!(await isGitRepo(this.options.workspaceDir))) {
      await rm(dir, { recursive: true, force: true });
      return false;
    }
    try {
      // Tracked files leave the index and the tree together; what was
      // never committed goes with the directory below. Forced: an edit no
      // turn committed goes with its panel, where git would keep the file.
      await git(this.options.workspaceDir, ["rm", "-r", "-q", "-f", "--ignore-unmatch", "--", id]);
      await rm(dir, { recursive: true, force: true });
      await git(this.options.workspaceDir, [
        ...APP_GIT_IDENTITY,
        "commit",
        "-q",
        "-m",
        composedName(`remove ${id} on the captain's word`, this.options.namingRule?.() ?? null),
        "--only",
        "--",
        id,
      ]);
      return true;
    } catch (error) {
      // Nothing staged (an untracked extension), or a repo state the commit
      // cannot pass: the directory is gone either way.
      await rm(dir, { recursive: true, force: true });
      this.log(`personal: removed ${id} without a commit: ${errorText(error)}`);
      return false;
    }
  }

  /** A piece of a file one of the captain's own panels kept (`inf:plugins:kept-file`), from its own alone. */
  async keptFilePiece(id: string, fileId: string, offset: number) {
    const entry = this.loaded.get(id);
    if (!this.enabled || !this.options.keptFiles || entry?.source !== "yours")
      throw new Error("That file is not one this panel kept.");
    return this.options.keptFiles.piece(entry.slice, fileId, offset);
  }

  /** The D-13 purge: every store slice and every compiled module; the workspace itself stays. */
  async purge(): Promise<void> {
    this.unloadAll();
    this.options.store.clear();
    await this.options.keptFiles?.purge();
    await rm(this.options.cacheRoot, { recursive: true, force: true });
    if (this.options.installed) {
      await rm(this.options.installed.cacheRoot, { recursive: true, force: true });
    }
    await this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.stopWatching();
    this.events?.dispose();
    for (const off of this.unsubscribe) off();
    for (const entry of [...this.loaded.values(), ...this.drafts.values()]) entry.server?.dispose();
    this.loaded.clear();
    this.drafts.clear();
  }

  private unloadAll(): void {
    for (const [id, entry] of this.loaded) {
      entry.server?.dispose();
      this.reads.drop(id);
    }
    this.loaded.clear();
    this.placed.clear();
    this.refusedRunbookPanels = [];
    for (const id of [...this.drafts.keys()]) this.dropDraft(id);
  }

  private dropDraft(id: string): void {
    const draft = this.drafts.get(id);
    if (!draft) return;
    draft.server?.dispose();
    this.drafts.delete(id);
    this.options.store.clearExtension(draftSlice(id));
    void this.options.keptFiles?.clear(draftSlice(id));
  }

  private stopWatching(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
  }

  private startWatching(): void {
    let dir = this.options.workspaceDir;
    try {
      dir = realpathSync(dir);
    } catch {
      // The path we have is still watchable if realpath cannot resolve it.
    }
    try {
      this.watcher = watch(dir, { recursive: true }, (_event, name) => {
        if (typeof name === "string" && name.split(/[\\/]/)[0] === ".git") return;
        this.scheduleRefresh();
      });
      this.watcher.on("error", (error) => {
        this.log(`personal workspace: watcher stopped: ${errorText(error)}`);
        this.pollWithoutWatch();
      });
    } catch (error) {
      this.log(
        `personal workspace: cannot watch ${this.options.workspaceDir}: ${errorText(error)}`,
      );
      this.pollWithoutWatch();
    }
  }

  // A workspace at rest costs nothing while its watch holds: the clock runs only without one.
  private pollWithoutWatch(): void {
    this.watcher?.close();
    this.watcher = null;
    const pollMs = this.options.pollMs ?? POLL_MS;
    if (this.poll || pollMs <= 0 || this.disposed) return;
    this.poll = setInterval(() => void this.pollWorkspace(), pollMs);
    this.poll.unref?.();
  }

  private scheduleRefresh(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.refresh();
    }, this.options.debounceMs ?? DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  private async pollWorkspace(): Promise<void> {
    if (!this.enabled || this.disposed) return;
    const fingerprint = await this.workspaceFingerprint();
    if (fingerprint === this.lastFingerprint) return;
    void this.refresh();
  }

  /** mtime+size of every non-hidden file under each loaded extension. */
  private async workspaceFingerprint(): Promise<string> {
    const ids = await this.discover();
    const parts: string[] = [];
    for (const id of ids) {
      await walkSourceStats(join(this.options.workspaceDir, id), id, parts);
    }
    return parts.join("\n");
  }

  private async reconcile(): Promise<void> {
    // A live task's edits carry its id (Step 4): stamp before loading, so
    // the manifest the load reads already names the task.
    const generation = this.generation;
    if (!this.enabled) return;
    // A live task's stamps go in the write queue: a stamp landing while a
    // turn's `git add` reads the manifest would commit whatever half of it
    // was on disk. With none live there is nothing to stamp, and the start's
    // first pass never waits behind the seed's heal commit.
    const touched =
      this.liveTasks.size === 0 ? await this.touched() : await this.serialWrite(() => this.stamp());
    if (!this.enabled || generation !== this.generation) return;
    const ids = await this.discover();
    // Built apart: what a crewmate is building, the rails take from its
    // last commit, or not at all until it has one. While a crewmate's
    // session is live they take every panel from there, so a save landing
    // mid-scan can never reach them.
    const building = await this.building(touched);
    const apart = this.liveTasks.size > 0 || building.size > 0 || this.placed.size > 0;
    const trees = apart ? await committedTrees(this.options.workspaceDir) : new Map();
    // Placed on the rail: the tree a crewmate put there stands in for the
    // last commit until the report's commit holds it.
    for (const [id, placed] of this.placed) trees.set(id, placed.tree);
    const live = new Map<string, string>();
    if (this.liveTasks.size === 0) {
      for (const id of ids) {
        if (!building.has(id) && !this.placed.has(id)) {
          live.set(id, join(this.options.workspaceDir, id));
        }
      }
    }
    for (const [id, tree] of trees) {
      if (live.has(id)) continue;
      if (this.liveTasks.size === 0 && !building.has(id) && !this.placed.has(id)) continue;
      const dir = await this.committedCopy(id, tree);
      if (dir && (await isPanelFolder(id, dir))) live.set(id, dir);
    }
    // A draft runs while a crewmate's session does: its capture is the
    // draft's one reader. One whose files are on the rails as they are now
    // (placed) needs none: the capture photographs the rail.
    const drafted: string[] = [];
    if (this.liveTasks.size > 0) {
      for (const id of ids) {
        if (building.has(id) && !(await this.placedAsIs(id))) drafted.push(id);
      }
    }
    if (!this.enabled || generation !== this.generation) return;
    for (const [id, entry] of this.loaded) {
      if (entry.source === "yours" && !live.has(id)) {
        entry.server?.dispose();
        this.loaded.delete(id);
        this.reads.drop(id);
      }
    }
    for (const id of [...this.drafts.keys()]) {
      if (!drafted.includes(id)) this.dropDraft(id);
    }
    for (const id of [...live.keys()].sort()) {
      // The switch can be thrown mid-scan (Step 5): whatever this pass had
      // loaded is dropped by `setEnabled`, so it must not push over it.
      if (this.disposed || !this.enabled || generation !== this.generation) return;
      await this.load(id, live.get(id) as string, building.get(id) ?? null, generation);
    }
    for (const id of drafted) {
      if (this.disposed || !this.enabled || generation !== this.generation) return;
      await this.loadDraft(id, building.get(id) as string, generation);
    }
    // The second root (Phase A item 2): the plugins the captain added, by
    // the record. An id his own workspace also holds is his own panel's.
    const yours = new Set([...ids, ...live.keys()]);
    const installed = (this.options.installed?.list() ?? []).filter(
      (entry) => !yours.has(entry.id),
    );
    // The third root (docs/runbooks.md, "Panels"): an id a panel above
    // already holds stays that panel's, and the runbook's is left out.
    const taken = new Set([...yours, ...installed.map((plugin) => plugin.id)]);
    const fromRunbooks: RunbookPanelEntry[] = [];
    const refused: NonNullable<PersonalSnapshot["refused"]> = [];
    // Left off, with the reason in the panel log once and in the window's
    // list of refused panels (docs/runbooks.md, "Panels").
    const refuse = (panel: RunbookPanelEntry, kind: string, why: string) => {
      if (refused.length < PERSONAL_REFUSED_MAX) refused.push(runbookRefusal(panel, why));
      this.logOnce(
        `${kind}:${panel.runbook.id}:${panel.id}`,
        // i18n-exempt: a log line, not shown to a person
        `personal: ${panel.runbook.name}'s panel ${panel.id} is not shown: ${why}`,
      );
    };
    for (const panel of this.options.installed?.runbooks?.() ?? []) {
      if (!personalIdSchema.safeParse(panel.id).success) {
        // i18n-exempt: why a panel is missing, served to the agent in its surfaces section
        refuse(panel, "id", "its folder's name cannot name a panel");
        continue;
      }
      if (taken.has(panel.id)) {
        // i18n-exempt: why a panel is missing, served to the agent in its surfaces section
        refuse(panel, "taken", "another panel has that id");
        continue;
      }
      taken.add(panel.id);
      fromRunbooks.push(panel);
    }
    for (const [id, entry] of this.loaded) {
      if (
        entry.source === "installed" &&
        !installed.some((plugin) => plugin.id === id) &&
        !fromRunbooks.some((panel) => panel.id === id)
      ) {
        this.loaded.delete(id);
      }
    }
    for (const plugin of installed) {
      if (this.disposed || !this.enabled || generation !== this.generation) return;
      await this.loadInstalled(plugin, generation);
    }
    for (const panel of fromRunbooks) {
      if (this.disposed || !this.enabled || generation !== this.generation) return;
      await this.loadFramed(
        {
          id: panel.id,
          slice: panel.slice,
          dir: panel.dir,
          by: panel.runbook.name,
          runbook: panel.runbook.id,
        },
        panel.grants,
        generation,
      );
    }
    if (!this.enabled || generation !== this.generation) return;
    this.refusedRunbookPanels = refused;
    this.lastFingerprint = await this.workspaceFingerprint();
    this.pushIfChanged();
  }

  private async discover(): Promise<string[]> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(this.options.workspaceDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const ids: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (await isPanelFolder(entry.name, join(this.options.workspaceDir, entry.name))) {
        ids.push(entry.name);
      }
    }
    return ids.sort();
  }

  /**
   * The extensions a crewmate is building now, each with the task that is
   * ("Built apart"). While a live task is on, every extension with
   * uncommitted changes - its saves are stamped as they land, and a
   * directory it deleted has no manifest left to stamp. Otherwise one whose
   * uncommitted manifest names a task that has not finished: the app
   * restarted mid-build, or the build stopped before its report. The
   * report's commit leaves nothing uncommitted, which is the end of it.
   */
  private async building(touched: readonly string[]): Promise<Map<string, string>> {
    const building = new Map<string, string>();
    const live = [...this.liveTasks];
    for (const id of touched) {
      const stamped = await readStamp(this.options.workspaceDir, id);
      if (live.length > 0) {
        building.set(id, stamped && live.includes(stamped) ? stamped : (live[0] as string));
        continue;
      }
      const task = stamped ? this.options.tasks.get(stamped) : undefined;
      if (stamped && task && task.status !== "done") building.set(id, stamped);
    }
    return building;
  }

  /**
   * The extension as its last commit holds it, copied once per tree under
   * the cache; null when it cannot be copied. The copy compiles to the same
   * version as the same files in place, so a build starting changes nothing
   * on the rail.
   */
  private async committedCopy(id: string, tree: string): Promise<string | null> {
    const dir = join(this.options.cacheRoot, COMMITTED_CACHE, id, tree);
    if (existsSync(dir)) return dir;
    const partial = `${dir}.${process.pid}-${Date.now()}.partial`;
    try {
      await writeCommittedTree(this.options.workspaceDir, tree, partial);
      await rename(partial, dir);
    } catch (error) {
      await rm(partial, { recursive: true, force: true });
      if (!existsSync(dir)) {
        this.log(`personal: could not copy ${id} from its last commit: ${errorText(error)}`);
        return null;
      }
    }
    return dir;
  }

  private async placedAsIs(id: string): Promise<boolean> {
    const placed = this.placed.get(id);
    if (!placed) return false;
    return (await workingTree(this.options.workspaceDir, id, this.placeIndex())) === placed.tree;
  }

  private placeIndex(): string {
    this.placeIndexes += 1;
    return join(this.options.cacheRoot, `${PLACE_INDEX}-${process.pid}-${this.placeIndexes}`);
  }

  /** The panel on the rails: the working files, or the last commit of one being built. */
  private async load(
    id: string,
    dir: string,
    builder: string | null,
    generation: number,
  ): Promise<void> {
    const next = await this.compileYours(id, dir, id, () => this.loaded.get(id), generation);
    if (!next) return;
    next.builder = builder;
    if (next.paused === null) this.updateAsked.delete(id);
    else if (builder && this.updateAsked.has(id)) this.updateAsked.set(id, builder);
    this.loaded.set(id, next);
  }

  /** The captain's Update panel press still stands: asked, and no build of it has closed since. */
  private asked(id: string): boolean {
    if (!this.updateAsked.has(id)) return false;
    const by = this.updateAsked.get(id);
    if (!by) return true;
    const status = this.options.tasks.get(by)?.status;
    return status !== "done" && status !== "dropped";
  }

  private async logRefusal(id: string, dir: string): Promise<void> {
    let text: string;
    try {
      text = await readFile(join(dir, PERSONAL_ENTRY_FILES.server), "utf8");
    } catch {
      return;
    }
    const key = `${id}:${createHash("sha256").update(text).digest("hex")}`;
    this.logOnce(key, `personal: ${olderServerApiLine(id)}`);
  }

  private logOnce(key: string, line: string): void {
    if (this.refusalsLogged.has(key)) return;
    this.refusalsLogged.add(key);
    this.log(line);
  }

  /**
   * The working files of one being built, run apart: its own store slice,
   * a copy of the panel's taken as the build starts, so what the build
   * writes never reaches the rails, and its own server on that slice.
   */
  private async loadDraft(id: string, builder: string, generation: number): Promise<void> {
    if (!this.drafts.has(id)) this.options.store.copySlice(id, draftSlice(id));
    const next = await this.compileYours(
      id,
      join(this.options.workspaceDir, id),
      draftSlice(id),
      () => this.drafts.get(id),
      generation,
    );
    if (!next) return;
    next.builder = builder;
    this.drafts.set(id, next);
  }

  /**
   * Reads, compiles and loads one extension of the captain's from `dir`,
   * reusing the server `current` runs while its code is unchanged. Null
   * when the switch moved under it (Step 5), with nothing left running.
   */
  private async compileYours(
    id: string,
    dir: string,
    slice: string,
    current: () => Loaded | undefined,
    generation: number,
  ): Promise<Loaded | null> {
    const previous = current();
    const next: Loaded = {
      id,
      source: "yours",
      by: null,
      runbook: null,
      granted: {},
      frameVersion: null,
      views: [],
      manifest: {},
      panel: null,
      server: previous?.server ?? null,
      serverHash: previous?.serverHash ?? null,
      stopped: null,
      paused: null,
      error: null,
      slice,
      builder: null,
    };
    const manifest = await this.readManifest(id, dir);
    if ("error" in manifest) {
      next.error = manifest.error;
    } else {
      next.manifest = manifest.manifest;
      next.granted = manifest.granted;
    }
    // Written against views this version no longer publishes, or asking for
    // a capability the host does not serve: it mounts nothing rather than a
    // panel whose grant was silently dropped.
    const retired = "error" in manifest && manifest.retired === true;

    if (!retired && (await isFile(join(dir, PERSONAL_ENTRY_FILES.panel)))) {
      try {
        next.panel = await compilePersonalModule({
          extensionId: id,
          extensionDir: dir,
          kind: "panel",
          cacheRoot: this.options.cacheRoot,
        });
      } catch (error) {
        next.error ??= compileError("panel", id, "panel.tsx", error);
        this.log(`personal: ${next.error.message}`);
      }
    }
    next.views = next.panel?.views ?? [];
    // A card, button or command naming something the folder does not have:
    // the panel still draws, without them, and the reason is named.
    const unnamed = panelCardsProblem(next.manifest, next.views, id);
    if (unnamed) {
      next.error ??= { stage: "manifest", message: `${id}/manifest.json: ${unnamed}` };
      next.manifest = withoutPanelCards(next.manifest);
    }

    const hasServer = !retired && (await isFile(join(dir, PERSONAL_ENTRY_FILES.server)));
    // Background work answers its store asynchronously (panel API 2): a
    // module written for the store that answered at once is refused before
    // it runs, never run with answers it would misread.
    const api = "error" in manifest ? null : (manifest.manifest.api ?? 1);
    const olderApi = hasServer && api !== null && !SERVED_PANEL_APIS.includes(api);
    if (hasServer && olderApi) {
      next.server?.dispose();
      next.server = null;
      next.serverHash = null;
      next.paused = api;
      next.error ??= { stage: "server", message: olderServerApiLine(id) };
      await this.logRefusal(id, dir);
    } else if (hasServer) {
      try {
        const compiled = await compilePersonalModule({
          extensionId: id,
          extensionDir: dir,
          kind: "server",
          cacheRoot: this.options.cacheRoot,
        });
        if (compiled.hash !== next.serverHash || !next.server) {
          next.server?.dispose();
          next.server = null;
          next.serverHash = compiled.hash;
          this.reads.restart(id, slice, next.panel?.hash ?? null);
          next.server = await this.startServer(id, slice, compiled.hash, compiled.entryPath);
        }
      } catch (error) {
        next.server?.dispose();
        next.server = null;
        if (error instanceof PanelStoppedError) {
          next.stopped = error.stop;
        } else {
          next.serverHash = null;
          next.error ??= compileError("server", id, "server.ts", error);
          this.log(`personal: ${next.error.message}`);
        }
      }
    } else if (next.server) {
      next.server.dispose();
      next.server = null;
      next.serverHash = null;
    }
    if (!this.enabled || this.disposed || generation !== this.generation) {
      if (next.server && next.server !== current()?.server) next.server.dispose();
      return null;
    }
    return next;
  }

  /**
   * One plugin the captain added (Phase A item 2). Nothing of it runs here:
   * the tree is checked the way the installer checked it - a manifest, a
   * panel whose imports the compiler admits, no server code - and must ask
   * for exactly what he agreed to, or it mounts nothing with the reason
   * named. Its panel is compiled for the frame realm (`frame`), never handed
   * to the window in-process, and it has no server.
   */
  private async loadInstalled(plugin: InstalledPluginEntry, generation: number): Promise<void> {
    const installed = this.options.installed;
    if (!installed) return;
    await this.loadFramed(
      { id: plugin.id, dir: join(installed.dir, plugin.id), by: plugin.name, runbook: null },
      plugin.capabilities,
      generation,
    );
  }

  /**
   * One panel served as an added one is: an added plugin, or a panel of a
   * runbook that is on (docs/runbooks.md, "Panels"). `own` serves what its
   * manifest asks, as a runbook of the captain's own does; `unasked` mounts
   * nothing.
   */
  private async loadFramed(
    panel: { id: string; slice?: string; dir: string; by: string; runbook: string | null },
    grants: PluginCapabilities | "own" | "unasked",
    generation: number,
  ): Promise<void> {
    const installed = this.options.installed;
    if (!installed) return;
    const next: Loaded = {
      id: panel.id,
      source: "installed",
      by: panel.by.slice(0, 40),
      runbook: panel.runbook,
      granted: {},
      frameVersion: null,
      views: [],
      manifest: {},
      panel: null,
      server: null,
      serverHash: null,
      stopped: null,
      paused: null,
      error: null,
      slice: panel.slice ?? panel.id,
      builder: null,
    };
    Object.assign(next, await checkFramed(panel, grants, installed.cacheRoot));
    if (!this.enabled || this.disposed || generation !== this.generation) return;
    this.loaded.set(panel.id, next);
  }

  /**
   * One panel's `server.ts`, started by the one owner of background work
   * (INF-2205 piece B) in a process of its own, as this version of the
   * captain's panel on the rail or as its draft. Its store asks reach its
   * slice here, through the store's one writer.
   */
  private startServer(
    id: string,
    slice: string,
    version: string,
    entryPath: string,
  ): Promise<PanelRuntime> {
    const runtimes = this.options.runtimes;
    if (!runtimes)
      return Promise.reject(new Error("this app cannot run a panel's background work"));
    const { store, keptFiles: kept } = this.options;
    return runtimes.start({ source: "yours", id, runtime: runtimeOf(slice), version }, entryPath, {
      store: {
        get: (key) => store.get(slice, key),
        set: (key, value) => store.set(slice, key, value),
        delete: (key) => store.delete(slice, key),
        list: (prefix) => store.list(slice, prefix),
      },
      sql: (text, params) => this.querySql(slice, text, params),
      log: (message) => this.log(`personal ${id}: ${message}`),
      ran: this.reads.ran(id, slice),
      ...(kept ? { files: { keep: (path, name) => kept.keep(slice, path, name) } } : {}),
      // Read at each call, so a manifest that names another action reaches it
      // without its background code restarting.
      integrations: {
        list: async () => this.slicedIntegrations(slice, { op: "list" }),
        show: async (name) => this.slicedIntegrations(slice, { op: "show", name }),
        call: async (name, action, input) =>
          this.slicedIntegrations(slice, { op: "call", name, action, input }),
      },
    });
  }

  /** A background call on its integrations, by the slice its process writes. */
  private slicedIntegrations(slice: string, request: PanelIntegrationsRequest): Promise<unknown> {
    const draftOf = draftSliceOwner(slice);
    const entry = draftOf ? this.drafts.get(draftOf) : this.loaded.get(slice);
    if (!entry)
      return Promise.resolve(
        request.op === "list" ? [] : { text: NO_PANEL_INTEGRATIONS, refused: "refused" },
      );
    return this.answerIntegrations(entry, request);
  }

  /** A running server the host just stopped: its panel says so and its actions are refused. */
  private stoppedRuntime(runtime: PanelRuntime, stop: PanelStop): void {
    for (const entry of [...this.loaded.values(), ...this.drafts.values()]) {
      if (entry.server !== runtime) continue;
      entry.server = null;
      entry.stopped = stop;
      this.log(`personal: ${entry.id}: ${stoppedLine(stop)}`);
    }
    this.pushIfChanged();
  }

  /**
   * `ServerContext.sql`: the same query a panel runs, over the views the
   * extension's manifest names NOW (a manifest edit reaches a loaded server
   * without a reload), answered once.
   */
  private async querySql(slice: string, text: string, params?: SqlParam[]): Promise<SqlAnswer> {
    const queryInput = { sql: text, ...(params ? { params } : {}) };
    const parsed = sqlQuerySchema.safeParse(queryInput);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const tooLarge = issue?.code === "too_big" || /at most/.test(issue?.message ?? "");
      return sqlRefusal(
        tooLarge ? "sql_too_large" : "sql_invalid",
        zodRefusal(parsed.error, { input: queryInput }),
      );
    }
    if (!this.options.sql) throw new Error("this app has no query process");
    const draftOf = draftSliceOwner(slice);
    const entry = draftOf ? this.drafts.get(draftOf) : this.loaded.get(slice);
    const views = (entry?.granted.sql ?? []).filter(isPublishedView);
    return this.options.sql({ ...parsed.data, views });
  }

  private async readManifest(
    id: string,
    dir: string,
  ): Promise<
    | { manifest: PersonalManifest; granted: PluginCapabilities }
    | { error: PersonalError; retired?: true }
  > {
    const path = join(dir, "manifest.json");
    if (!(await isFile(path))) return { manifest: {}, granted: {} };
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      return {
        error: {
          stage: "manifest",
          message: `${id}/manifest.json is not JSON: ${errorText(error)}`,
        },
      };
    }
    const parsed = personalManifestSchema.safeParse(raw);
    if (parsed.success) {
      const unpublished = (parsed.data.sql ?? []).filter((name) => !isPublishedView(name));
      if (unpublished.length > 0) {
        return {
          retired: true,
          error: { stage: "manifest", message: retiredViewsLine(id, unpublished) },
        };
      }
      let granted: PluginCapabilities;
      try {
        granted = manifestCapabilities(parsed.data);
      } catch (error) {
        return {
          retired: true,
          error: { stage: "manifest", message: `${id}/manifest.json: ${errorText(error)}` },
        };
      }
      const refused = unservableGrants(granted, PLUGIN_HOST_SUPPORT);
      if (refused.length > 0) {
        return {
          retired: true,
          error: {
            stage: "manifest",
            message: `${id}/manifest.json asks for ${refused.join(", ")}, which this version of the app does not serve to a panel`,
          },
        };
      }
      return { manifest: parsed.data, granted };
    }
    return {
      error: {
        stage: "manifest",
        message: `${id}/manifest.json: ${zodRefusal(parsed.error, { input: raw, root: `${id}/manifest.json` })}`,
      },
    };
  }

  private view(entry: Loaded): PersonalExtensionView {
    const presence: PersonalPresence = entry.manifest.presence ?? { always: true };
    // Only the captain's own panels are built by a live task (Step 4); one
    // built apart is its builder's, whatever its last commit names.
    const taskId =
      entry.source === "yours" ? (entry.builder ?? entry.manifest.origin?.taskId) : undefined;
    const task = taskId ? this.options.tasks.get(taskId) : undefined;
    const drawable = entry.panel !== null || entry.frameVersion !== null;
    return {
      id: entry.id,
      source: entry.source,
      by: entry.by,
      ...(entry.source === "yours" &&
      this.options.installed?.list().some((panel) => panel.id === entry.id)
        ? { sharedData: true }
        : {}),
      ...(entry.runbook ? { runbook: entry.runbook } : {}),
      title: entry.manifest.title ?? entry.id,
      placement: entry.manifest.placement ?? { ...DEFAULT_PERSONAL_PLACEMENT },
      order: entry.manifest.order ?? DEFAULT_PERSONAL_ORDER,
      size: entry.manifest.size ?? "content",
      newestLast: entry.manifest.newestLast === true,
      present:
        drawable && presenceSatisfied(presence, (key) => this.options.store.get(entry.slice, key)),
      ownPresence: "code" in presence,
      moves: entry.granted.moves === true,
      actions: (entry.granted.actions ?? []).filter(isPanelChange),
      running: task?.status === "active",
      reads: (entry.granted.reads ?? []).filter(isPanelRead),
      sql: [...(entry.granted.sql ?? [])],
      // Every panel draws in the frame realm (INF-2205 piece C): nothing is
      // handed to the window to import, whatever its source.
      panel: null,
      frame: entry.panel
        ? { version: entry.panel.hash }
        : entry.frameVersion
          ? { version: entry.frameVersion }
          : null,
      cardViews: drawable ? [...entry.views] : [],
      cards: { ...(entry.manifest.cards ?? {}) },
      header: [...(entry.manifest.header ?? [])],
      commands: [...(entry.manifest.commands ?? [])],
      server: entry.server
        ? {
            actions: [...entry.server.actions],
            background: entry.server.background.map((task) => ({
              id: task.id,
              everyMs: task.everyMs,
            })),
          }
        : null,
      error: entry.error,
      ...(entry.paused !== null
        ? {
            paused: {
              api: entry.paused,
              serves: [...SERVED_PANEL_APIS],
              asked: this.asked(entry.id),
            },
          }
        : {}),
      ...this.askLines(entry),
      ...this.reads.lines(entry),
      ...(entry.stopped
        ? {
            stopped: {
              reason: entry.stopped.reason,
              at: entry.stopped.at,
              version: entry.stopped.version,
            },
          }
        : {}),
    };
  }

  private askLines(entry: Loaded): Pick<PersonalExtensionView, "integrationAsks"> {
    const lines = this.options.panelAsks?.of(panelKey(entry)) ?? [];
    return lines.length > 0 ? { integrationAsks: lines } : {};
  }

  private build(): PersonalSnapshot {
    const extensions = [...this.loaded.values()].map((entry) => this.view(entry));
    return {
      extensions,
      ...(this.drafts.size > 0
        ? { drafts: [...this.drafts.values()].map((entry) => this.view(entry)) }
        : {}),
      ...(this.refusedRunbookPanels.length > 0 ? { refused: this.refusedRunbookPanels } : {}),
    };
  }

  private push(): void {
    this.reads.sweep();
    this.lastSnapshot = this.build();
    this.options.emit("inf:plugins:personal", this.lastSnapshot);
  }

  /** Presence and running are derived from data that moves without a file changing. */
  private pushIfChanged(): void {
    if (!this.enabled || this.disposed) return;
    this.reads.sweep();
    const next = this.build();
    if (JSON.stringify(next) === JSON.stringify(this.lastSnapshot)) return;
    this.lastSnapshot = next;
    this.options.emit("inf:plugins:personal", next);
  }
}

async function walkSourceStats(dir: string, rel: string, parts: string[]): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const path = join(dir, entry.name);
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walkSourceStats(path, child, parts);
    else if (entry.isFile()) {
      try {
        const info = await stat(path);
        parts.push(`${child}:${info.mtimeMs}:${info.size}`);
      } catch {
        // The file left between readdir and stat; skip it.
      }
    }
  }
}

function isPanelRead(name: string): name is PanelReadName {
  return (PANEL_READ_NAMES as readonly string[]).includes(name);
}

function compileError(
  stage: "panel" | "server",
  id: string,
  entry: string,
  error: unknown,
): PersonalError {
  if (error instanceof PersonalCompileError) return { stage, message: error.message };
  return { stage, message: `${id}/${entry}: ${errorText(error)}` };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
