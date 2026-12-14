import { existsSync } from "node:fs";
import { TAG_LOOK_MINUTES } from "@shared/tagExpression";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { TagReader } from "../workspace/tagReader";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

export const TAG_LOOK_MS = TAG_LOOK_MINUTES * 60 * 1000;

/** The tag that first holds a wait's merged work, and its project. */
export type TagHolding = { repoId: string; project: string; tag: string };

/** What the tag waits reach of the supervisor beyond its options. */
export type TagWaitsHost = {
  now(): number;
  /** Start every queued task whose wait ended (`IdleLadder`'s ready sweep). */
  sweepGates(at: number): Promise<void>;
};

/**
 * The host's tag waits (docs/task-record.md, "A tag wait"; INF-7716's plan,
 * Part 1): a `tasks/task_tagged` rule or a tag-moment side-effect task waits
 * until one tag, optionally only one whose name matches a regular
 * expression, holds the merge commit of every merged part of the work it
 * names. The host answers that itself with git in the project's folder
 * (`TagReader`): it lists origin's tags, fetches the commits of tags the
 * folder lacks and tests ancestry. It keeps no memory of tags it has seen,
 * so every look works the answer out again and a tag that came while the
 * app was closed is found at the first look.
 */
export class TagWaits {
  private looking = false;
  /** The one reader of which tag first holds merged work, which a task's read shares. */
  readonly reader: TagReader;

  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks" | "repos" | "workspace">,
    private readonly host: TagWaitsHost,
  ) {
    this.reader = new TagReader(options.workspace);
  }

  /**
   * The tag that first holds every merged part of the named tasks, matching
   * `expression` when one is given. Undefined while a named task is open,
   * while some merged part is in no such tag yet, for work with nothing
   * merged, and for work merged in more than one project, since one tag
   * belongs to one project and can never hold it all.
   */
  async holding(
    named: readonly TaskRecord[],
    expression?: string,
  ): Promise<TagHolding | undefined> {
    if (named.length === 0 || named.some((task) => !TaskService.isClosed(task))) return undefined;
    const merged = named.flatMap((task) => this.options.tasks.graph.mergedWork(task));
    return this.holdingMerged(merged, expression);
  }

  private async holdingMerged(
    merged: readonly TaskRecord[],
    expression?: string,
  ): Promise<TagHolding | undefined> {
    const repoId = merged[0]?.repoId;
    const commits = new Set<string>();
    for (const task of merged) {
      const commit = task.delivery?.mergedSha;
      // A merge the record names no commit for can never be found in a tag.
      if (!repoId || task.repoId !== repoId || !commit) return undefined;
      commits.add(commit);
    }
    const repo = repoId ? this.options.repos.get(repoId) : undefined;
    if (!repoId || !repo || !existsSync(repo.path)) return undefined;
    const tag = await this.reader.firstHolding(repo.path, [...commits], expression?.trim() ?? "");
    return tag ? { repoId, project: repo.name, tag } : undefined;
  }

  /**
   * One look, every `TAG_LOOK_MS` on the host's tick, over the open
   * tag-moment side-effect tasks whose waits all finished: each one whose
   * merged work a matching tag now holds is marked so in the graph, which
   * then lets the ready sweep start it. Only those tasks' projects are read.
   */
  async look(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      const graph = this.options.tasks.graph;
      const waiting = this.options.tasks
        .listOpen()
        .filter(
          (record) =>
            TaskGraph.startsAtTag(record) &&
            graph.blockers(record.id).every((wait) => TaskService.blockerCleared(wait)),
        );
      const answers = await Promise.all(
        waiting.map(async (record) => {
          const merged = graph.mergedWaits(record);
          const expression = record.shape?.side_effect_tag;
          // Read before the git reads, so the graph can tell a changed wait from the one read.
          const inputs = TaskGraph.tagInputs(expression, merged);
          const holding = await this.holdingMerged(merged, expression).catch((caught) => {
            console.warn(
              `[crew] the tags for ${record.key || record.id} could not be read:`,
              caught,
            );
            return undefined;
          });
          return holding ? ([record.id, { inputs, tag: holding.tag }] as const) : undefined;
        }),
      );
      const tagged = new Map(answers.filter((answer) => answer !== undefined));
      graph.holdTagged(tagged);
      if (tagged.size > 0) await this.host.sweepGates(this.host.now());
    } finally {
      this.looking = false;
    }
  }
}
