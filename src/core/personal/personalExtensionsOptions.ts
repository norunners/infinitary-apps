import type { SqlAnswer } from "@shared/personal/contracts";
import type { NamingRule } from "@shared/runbooks";
import type { SqlRequest } from "@shared/sql";
import type { CoreEventSink } from "../events";
import type { HostPanelCapture } from "../host";
import type { PanelAskLine, PanelCaller, PanelIntegrationsReach } from "../integrations";
import type { PanelRuntimes } from "../panels/panelRuntimes";
import type { TaskRecord } from "../storage/taskRecords";
import type { InstalledRoot } from "./framedPanels";
import type { PanelKeptFiles } from "./panelKeptFiles";
import type { PanelMountsHolder } from "./panelMounts";
import type { PanelFailingReadsOptions } from "./panelReadCounting";
import type { PersonalStore } from "./personalStore";

/** What `PersonalExtensions` is built from (./personalExtensions.ts). */
export type PersonalTasksSource = {
  get: (id: string) => TaskRecord | undefined;
  onChange: (listener: () => void) => () => void;
};

export type PersonalExtensionsOptions = {
  workspaceDir: string;
  /** The active naming runbook's rule, which names every commit the host makes; absent or null, none is on. */
  namingRule?: () => NamingRule | null;
  /** Where the app-owned workspace skills are copied from (Step 3). */
  skillsSourceDir?: string;
  cacheRoot: string;
  store: PersonalStore;
  tasks: PersonalTasksSource;
  emit: CoreEventSink;
  log?: (message: string) => void;
  /** Off in tests that drive `refresh()` by hand. */
  watch?: boolean;
  /**
   * Scan of extension sources on a clock while the workspace cannot be
   * watched, so a save still hot-reloads there. 0 disables it. Off when
   * `watch` is false.
   */
  pollMs?: number;
  /**
   * The host-owned switch (Step 5). False starts the service inert: no
   * seed, no scan, no compile, no server module, and an empty snapshot.
   */
  enabled?: boolean;
  debounceMs?: number;
  /** The host's screenshot of a docked panel (Step 4, `capture_panel`); absent = captures refused. */
  capture?: HostPanelCapture;
  /** Where a task's captures are written: `crewmates/<taskId>/captures`. */
  captureDirFor?: (taskId: string) => string;
  /**
   * What the window did with each panel, as it last said; `place_panel`
   * waits on it and `capture_panel` explains a missing panel with it.
   * Absent, both say the window has not answered.
   */
  mounts?: PanelMountsHolder;
  /** How long `place` waits for the window's answer; `PLACE_WAIT_MS` unless a test shortens it. */
  placeWaitMs?: number;
  /** The `sql` read's engine, for `ServerContext.sql`; absent, a server's query fails. */
  sql?: (request: SqlRequest) => Promise<SqlAnswer>;
  /** The second root: the plugins the captain added (Phase A item 2); absent, none. */
  installed?: InstalledRoot;
  /**
   * The one owner of every panel's background work (INF-2205 piece B): a
   * `server.ts` runs there, in a process of its own, and nowhere else.
   * Absent, no background module runs and a panel with one says so.
   */
  runtimes?: PanelRuntimes;
  /**
   * The captain pressed Update panel on a panel whose background work the
   * app refused (INF-2470): tell the first mate, which starts the update.
   * Absent, the press is refused.
   */
  askUpdate?: (ask: PanelUpdateAsk) => void;
  /**
   * One panel's reach into the captain's integrations (docs/integrations.md,
   * "Panels"): the service's `forPanel`, over what its manifest names.
   * Absent, a panel's calls are refused and its list is empty.
   */
  integrations?: (panel: PanelCaller) => PanelIntegrationsReach;
  /**
   * Each panel's integration asks waiting on the captain or turned down,
   * by panel key (`source:id`), and the captain's Ask again on one.
   */
  panelAsks?: {
    of: (panel: string) => PanelAskLine[];
    askAgain: (panel: string, integration: string, action: string) => boolean;
    subscribe: (listener: () => void) => () => void;
  };
  /**
   * The files the captain's own panels keep for their pages to show
   * (docs/personal-panels.md, "Files a panel shows"); absent, a keep is refused.
   */
  keptFiles?: PanelKeptFiles;
  /** The reads of the captain's own panels that keep failing; absent, nothing is counted. */
  failingReads?: PanelFailingReadsOptions;
};

/** A panel whose `server.ts` the app refused, as the first mate hears the captain asked to update it. */
export type PanelUpdateAsk = {
  id: string;
  title: string;
  /** The panel API its manifest names. */
  api: number;
  /** The panel APIs this version serves. */
  serves: number[];
};
