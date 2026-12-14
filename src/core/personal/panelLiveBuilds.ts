import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { PersonalManifest } from "@shared/personal/contracts";
import type { PluginSource } from "@shared/personal/manifest";
import { lintPanelSources, type PanelLintFinding } from "../plugins/pluginLint";
import { errorText } from "./errorText";
import {
  changedExtensionIds,
  commitWorkspace,
  extensionSources,
  panelHolder,
  readStamp,
  stampOrigin,
  workingTree,
  writeCommittedTree,
} from "./liveWorkspace";
import type { PersonalExtensionsOptions } from "./personalExtensionsOptions";

/** What a live turn's commit did, for the task's timeline. */
export type LiveTurnCommit = {
  committed: boolean;
  sha?: string;
  /** The extensions the turn touched (uncommitted before the commit). */
  touched: string[];
  /** The lint over the touched extensions, findings only. */
  findings: PanelLintFinding[];
};

/** Where the last commit of an extension being built is copied: under the cache, one directory per tree. */
const COMMITTED_CACHE = ".committed";
/** The scratch index `workingTree` stages through, under the cache, one per call. */
const PLACE_INDEX = ".place-index";

/**
 * What the live build loop reads of the personal extension host: its
 * options, the live tasks and placed trees it shares, the loaded panels, and
 * the host's one git write queue and rescan.
 */
export type PanelLiveBuildsHost = {
  options: PersonalExtensionsOptions;
  log: (message: string) => void;
  /** The live tasks whose edits a reconcile stamps; the host adds and deletes them. */
  liveTasks: ReadonlySet<string>;
  /** The working trees placed on the rails, by extension; the host's own map. */
  placed: Map<string, { tree: string; taskId: string }>;
  loaded: ReadonlyMap<
    string,
    { source: PluginSource; builder: string | null; manifest: Pick<PersonalManifest, "origin"> }
  >;
  readonly enabled: boolean;
  serialWrite: <T>(write: () => Promise<T>) => Promise<T>;
  refresh: () => Promise<void>;
};

/**
 * The live build loop (docs/personal-panels.md, "Built apart"): which live
 * task holds each uncommitted panel, the stamps that name it, the turn's
 * commit, and the committed or placed copies the rails take while a panel
 * is built apart.
 */
export class PanelLiveBuilds {
  /** Tasks whose turn commit is called, not done: the supervisor marks the turn idle first. */
  private readonly committing: string[] = [];
  private placeIndexes = 0;
  /**
   * Who wrote what (`panelHolder`'s `wrote`): by top-level folder or file of
   * the workspace, each live task whose own write or edit tool wrote there,
   * with the order of its newest write. A task's turn commit forgets the
   * writes it had made before it read what changed; its session's end
   * forgets the rest.
   */
  private readonly writes = new Map<string, Map<string, number>>();
  private writeOrder = 0;

  constructor(private readonly host: PanelLiveBuildsHost) {}

  unplace(taskId: string): boolean {
    let any = false;
    for (const [id, placed] of this.host.placed) {
      if (placed.taskId !== taskId) continue;
      this.host.placed.delete(id);
      any = true;
    }
    return any;
  }

  touched(): Promise<string[]> {
    return changedExtensionIds(this.host.options.workspaceDir).catch(() => []);
  }

  /** A live task's own write or edit tool is writing `path`, relative to the workspace. */
  wrote(taskId: string, path: string): void {
    if (!this.host.liveTasks.has(taskId)) return;
    const head = path.split(/[\\/]/)[0];
    if (!head || head === "." || head === "..") return;
    const by = this.writes.get(head) ?? new Map<string, number>();
    this.writeOrder += 1;
    by.set(taskId, this.writeOrder);
    this.writes.set(head, by);
  }

  /** Forgets a task's writes up to `upTo` (every one when absent). */
  forget(taskId: string, upTo = Number.POSITIVE_INFINITY): void {
    for (const [head, by] of this.writes) {
      const order = by.get(taskId);
      if (order === undefined || order > upTo) continue;
      by.delete(taskId);
      if (by.size === 0) this.writes.delete(head);
    }
  }

  /** The tasks that wrote under one top-level folder or file, oldest write first. */
  private writersOf(head: string): string[] {
    const by = this.writes.get(head);
    if (!by) return [];
    return [...by].sort((a, b) => a[1] - b[1]).map(([taskId]) => taskId);
  }

  /** The live task a folder with uncommitted changes belongs to (`panelHolder`). */
  private async holder(id: string, ending: string | null): Promise<string | null> {
    const stamped = await readStamp(this.host.options.workspaceDir, id);
    return panelHolder(
      stamped,
      [...this.host.liveTasks],
      ending,
      (taskId) => this.underway(taskId),
      this.writersOf(id),
    );
  }

  /**
   * The top-level folders and files another live task wrote and `taskId`
   * did not: its turn commit leaves them out, a half-built folder with no
   * entry file yet included.
   */
  private othersWrote(taskId: string): string[] {
    const heads: string[] = [];
    for (const head of this.writes.keys()) {
      const holder = panelHolder(
        null,
        [...this.host.liveTasks],
        taskId,
        () => false,
        this.writersOf(head),
      );
      if (holder !== null && holder !== taskId) heads.push(head);
    }
    return heads;
  }

  /** A live task whose turn is running now, or whose turn's commit is. */
  private underway(taskId: string): boolean {
    if (this.committing.includes(taskId)) return true;
    const activity = this.host.options.tasks.get(taskId)?.activity;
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
  async buildingTaskInQueue(id: string): Promise<string | null> {
    if (!this.host.liveTasks.size) return null;
    const entry = this.host.loaded.get(id);
    const own = this.host.enabled
      ? entry?.source === "yours"
        ? (entry.builder ?? entry.manifest.origin?.taskId)
        : null
      : await readStamp(this.host.options.workspaceDir, id);
    if (own && this.host.liveTasks.has(own) && this.underway(own)) return own;
    const touched = await this.stamp();
    if (!touched.includes(id)) return null;
    const holder = await this.holder(id, null);
    if (holder && this.underway(holder)) return holder;
    return [...this.host.liveTasks].find((taskId) => this.underway(taskId)) ?? null;
  }

  /** Stamps each uncommitted panel with its holder, if it has one; answers the panels. */
  async stamp(): Promise<string[]> {
    const touched = await this.touched();
    for (const id of touched) {
      const holder = await this.holder(id, null);
      if (holder) await stampOrigin(this.host.options.workspaceDir, id, holder).catch(() => false);
    }
    return touched;
  }

  /**
   * The end of a live crewmate turn: stamp the task onto what it touched,
   * lint those extensions, commit the workspace with the report as the
   * message, and reload. A panel the task does not hold (`holder`) stays out
   * of the commit and out of `touched`, even one saved after the read, and
   * so does any other folder another live task's tools wrote and this one's
   * did not (`othersWrote`). A workspace that did not change commits nothing.
   * Two turns can end together - a captain's choice queued behind a turn
   * starts the next one while the last one's commit runs - so the commit
   * waits for any git write still going (`serialWrite`).
   */
  async commitTurn(taskId: string, message: string): Promise<LiveTurnCommit> {
    this.committing.push(taskId);
    const { touched, findings, commit } = await this.host
      .serialWrite(async () => {
        const read = this.writeOrder;
        const touched: string[] = [];
        for (const id of await this.touched()) {
          if ((await this.holder(id, taskId)) === taskId) touched.push(id);
        }
        for (const id of touched) {
          await stampOrigin(this.host.options.workspaceDir, id, taskId).catch(() => false);
        }
        const findings: PanelLintFinding[] = [];
        for (const id of touched) {
          findings.push(...(await this.lintFindings(id)));
        }
        const commit = await commitWorkspace(this.host.options.workspaceDir, message, {
          panels: touched,
          leaveOut: this.othersWrote(taskId),
        });
        // What it wrote before the read is in this commit, or left nothing to commit.
        this.forget(taskId, read);
        return { touched, findings, commit };
      })
      .finally(() => this.committing.splice(this.committing.indexOf(taskId), 1));
    // The last commit holds the working files now, placed or newer: the
    // rails take it from there.
    this.unplace(taskId);
    await this.host.refresh();
    return {
      committed: commit.committed,
      ...(commit.sha ? { sha: commit.sha } : {}),
      touched,
      findings,
    };
  }

  private async lintFindings(id: string): Promise<PanelLintFinding[]> {
    const sources = await extensionSources(this.host.options.workspaceDir, id);
    return sources.length > 0 ? lintPanelSources(sources) : [];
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
  async building(touched: readonly string[]): Promise<Map<string, string>> {
    const building = new Map<string, string>();
    const live = [...this.host.liveTasks];
    for (const id of touched) {
      const stamped = await readStamp(this.host.options.workspaceDir, id);
      if (live.length > 0) {
        building.set(id, stamped && live.includes(stamped) ? stamped : (live[0] as string));
        continue;
      }
      const task = stamped ? this.host.options.tasks.get(stamped) : undefined;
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
  async committedCopy(id: string, tree: string): Promise<string | null> {
    const dir = join(this.host.options.cacheRoot, COMMITTED_CACHE, id, tree);
    if (existsSync(dir)) return dir;
    const partial = `${dir}.${process.pid}-${Date.now()}.partial`;
    try {
      await writeCommittedTree(this.host.options.workspaceDir, tree, partial);
      await rename(partial, dir);
    } catch (error) {
      await rm(partial, { recursive: true, force: true });
      if (!existsSync(dir)) {
        this.host.log(`personal: could not copy ${id} from its last commit: ${errorText(error)}`);
        return null;
      }
    }
    return dir;
  }

  async placedAsIs(id: string): Promise<boolean> {
    const placed = this.host.placed.get(id);
    if (!placed) return false;
    return (
      (await workingTree(this.host.options.workspaceDir, id, this.placeIndex())) === placed.tree
    );
  }

  placeIndex(): string {
    this.placeIndexes += 1;
    return join(this.host.options.cacheRoot, `${PLACE_INDEX}-${process.pid}-${this.placeIndexes}`);
  }
}
