import { Worker } from "node:worker_threads";
import { gitFailure } from "./git";
import {
  fetchTagCommits,
  heldCommitTimes,
  holds,
  type ProjectTag,
  projectTags,
} from "./projectTags";

/**
 * How long one expression may take over a project's tag names. An expression
 * is the person's or an agent's and runs on a thread of its own, so a slow
 * one never holds the host; past this the thread is stopped and the read
 * fails.
 */
const MATCH_MS = 1000;

// i18n-exempt: code the matching thread runs
const MATCHER = `const { parentPort, workerData } = require("node:worker_threads");
const pattern = new RegExp(workerData.expression);
parentPort.postMessage(workerData.names.filter((name) => pattern.test(name)));`;

/** The names of `tags` that `expression` matches, on a thread of its own with a time limit. */
function matching(tags: readonly ProjectTag[], expression: string): Promise<Set<string>> {
  const names = tags.map((tag) => tag.name);
  if (!expression || names.length === 0) return Promise.resolve(new Set(names));
  return new Promise((resolve, reject) => {
    const worker = new Worker(MATCHER, { eval: true, workerData: { names, expression } });
    const done = () => {
      clearTimeout(timer);
      void worker.terminate();
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error(`The tag expression "${expression}" timed out after ${MATCH_MS} ms.`));
    }, MATCH_MS);
    worker.once("message", (matched: unknown) => {
      done();
      resolve(new Set(Array.isArray(matched) ? matched.map(String) : []));
    });
    worker.once("error", (caught) => {
      done();
      reject(caught);
    });
  });
}

/**
 * What a task read says of the first tag holding its merge: the tag, null
 * when the project's tags were read and none holds it, or why they could
 * not be read.
 */
export type FirstTagAnswer = { tag: string | null } | { unread: string };

/**
 * The one reader of which tag first holds merged work (docs/task-record.md,
 * "A tag wait" and "First tag of merged work"), shared by the tag waits and
 * a task's by-key read so both give one answer. It lists the tags of the
 * project's origin, never the folder's own, which its fetches never bring
 * (`projectTags`), and fetches only the commits of matching tags the folder
 * lacks.
 */
export class TagReader {
  /**
   * Each folder's tag listing while it is being read, which every read
   * meanwhile shares: the waits of one look, the rules one tick looks at
   * and a task read at the same moment. It is dropped once read, so the
   * next read lists the tags again.
   */
  private readonly listings = new Map<string, Promise<ProjectTag[]>>();

  constructor(
    private readonly workspace: {
      oneFetchAtATime(repo: string, fetch: () => Promise<unknown>): Promise<void>;
    },
  ) {}

  /**
   * The earliest tag, by its commit's time, whose name matches `expression`
   * (any name when empty) and whose history holds every commit of
   * `commits`; undefined when none does. Throws when origin's tags or their
   * commits cannot be read, or the expression runs too long.
   */
  async firstHolding(
    folder: string,
    commits: readonly string[],
    expression: string,
  ): Promise<string | undefined> {
    const listed = await this.listing(folder);
    const names = await matching(listed, expression);
    const tags = listed.filter((tag) => names.has(tag.name));
    if (tags.length === 0) return undefined;
    const all = [...commits, ...tags.map((tag) => tag.commit)];
    let times = await heldCommitTimes(folder, all);
    const unfetched = tags.filter((tag) => !times.has(tag.commit));
    if (unfetched.length) {
      // Read again inside the folder's fetch turn: a read at the same time may have fetched them.
      await this.workspace.oneFetchAtATime(folder, async () => {
        const held = await heldCommitTimes(
          folder,
          unfetched.map((tag) => tag.commit),
        );
        const missing = unfetched.filter((tag) => !held.has(tag.commit)).map((tag) => tag.name);
        if (missing.length) await fetchTagCommits(folder, missing);
      });
      times = await heldCommitTimes(folder, all);
    }
    // A merge commit the folder still lacks is in no tag it holds.
    if (commits.some((commit) => !times.has(commit))) return undefined;
    const present = tags
      .filter((tag) => times.has(tag.commit))
      .sort(
        (a, b) =>
          (times.get(a.commit) ?? 0) - (times.get(b.commit) ?? 0) ||
          // Tags on one commit share a time; numeric name order puts alpha.9 before alpha.10.
          a.name.localeCompare(b.name, "en", { numeric: true }),
      );
    found: for (const tag of present) {
      for (const commit of commits) if (!(await holds(folder, commit, tag.commit))) continue found;
      return tag.name;
    }
    return undefined;
  }

  /**
   * A task read's first tag: `firstHolding` for one merge commit, with a
   * failed read answered as unread, never as no tag.
   */
  async firstTag(folder: string, commit: string, expression: string): Promise<FirstTagAnswer> {
    try {
      return { tag: (await this.firstHolding(folder, [commit], expression)) ?? null };
    } catch (caught) {
      return { unread: gitFailure(caught) };
    }
  }

  /** The folder's tags, listed once for the reads made at the same time. */
  private listing(folder: string): Promise<ProjectTag[]> {
    const reading = this.listings.get(folder);
    if (reading) return reading;
    const tags = projectTags(folder).finally(() => this.listings.delete(folder));
    this.listings.set(folder, tags);
    return tags;
  }
}
