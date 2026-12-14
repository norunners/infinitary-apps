import { chmodSync } from "node:fs";
import { join } from "node:path";
import {
  type BatchChange,
  type BatchRebuild,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  AT,
  change,
  type Host,
  host,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import type { Forge } from "../forge/forge";
import { type CombineInput, combine, LEFT_OUT_WORDS, PRACTICE_REF_PREFIX } from "./combine";
import { combined, toldRebuild } from "./line";
import { BatchPractice } from "./practice";
import { BatchRebuilds } from "./rebuild";
import { BATCH_WORDS } from "./words";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as combine.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// Intent: INF-7484's approved plan, from the captain's ask to use the time approved changes
// wait for a batch to resolve their clashes: a practice combine of the waiting line finds a
// clash among waiting changes, among changes rebuilt on one batch, or with the default
// branch, and tells each clashing change's crewmate once to rebuild now; a change that also
// clashes with an earlier one still being rebuilt waits for that rebuild first.

const SHARED = "src/report.ts";

/** An approved change that writes the shared report file its own way. */
const report = (at: Host, taskId: string, rows: string, approvedAt: number, from?: string) =>
  change(at, {
    taskId,
    title: `feat(report): ${taskId}`,
    files: { [SHARED]: `export const rows = [${rows}];\n` },
    approvedAt,
    ...(from ? { from } : {}),
  });

/** A crewmate's rebuild: its own work again on `on`, fetched from `ref`, with the clash resolved. */
function rebuild(at: Host, old: BatchChange, ref: string, on: string, rows: string): BatchChange {
  run(at.work, "fetch", "--quiet", "origin", ref);
  run(at.work, "checkout", "--quiet", "-B", old.branch, on);
  write(at.work, SHARED, `export const rows = [${rows}];\n`);
  run(at.work, "commit", "-qam", `wip: ${old.taskId} rebuilt`);
  run(at.work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${old.branch}`);
  return { ...old, head: run(at.work, "rev-parse", "HEAD"), at: old.at + 10_000 };
}

type Told = { taskId: string; reason: string; told: BatchRebuild; carries: string[] };

function practiceAt(
  at: Host,
  start: Partial<BatchRecord> = {},
  combined: CombineInput[] = [],
  /** The approved version each task's work merged at, where it merged. */
  merged?: (taskId: string) => string | undefined,
  approved?: (taskId: string, head: string) => boolean,
) {
  let record: BatchRecord = { ...EMPTY_BATCH_RECORD, ...start };
  const told: Told[] = [];
  const notes: { taskId: string; text: string }[] = [];
  const toldOpen: string[] = [];
  const forge = { defaultBranch: async () => "main" } as unknown as Forge;
  const repo = { id: "repo-meter", path: at.home, origin: null } as unknown as RepoView;
  const practice = new BatchPractice({
    options: {
      combine: (input) => {
        combined.push(input);
        return combine(input);
      },
      forgeFor: () => forge,
      // A task closes once its work merged.
      live: (taskId) => merged?.(taskId) === undefined,
      ...(merged ? { merged } : {}),
      now: () => AT,
      rebuild: ({ change: c, reason, told: t, carries }) =>
        told.push({ taskId: c.taskId, reason, told: t, carries: carries.map((x) => x.title) }),
      taskNote: (taskId, text) => notes.push({ taskId, text }),
    },
    ...(approved ? { approved: (taskId, head) => approved(taskId, head) } : {}),
    record: () => record,
    save: (_id, next) => {
      record = next;
      return next;
    },
    stillAt: () => true,
    tellOpen: (_id, c) => toldOpen.push(c.taskId),
  });
  return {
    told,
    notes,
    toldOpen,
    run: () => practice.run(repo),
    snapshot: () => practice.snapshot(repo.id, record),
    record: () => record,
    set: (next: Partial<BatchRecord>) => {
      record = { ...record, ...next };
    },
    /** The refs where the project lives that a practice published. */
    published: () =>
      run(at.bare, "for-each-ref", "--format=%(refname)", PRACTICE_REF_PREFIX)
        .split("\n")
        .filter(Boolean),
    /** The project's branches where it lives. */
    branches: () =>
      run(at.bare, "for-each-ref", "--format=%(refname:short)", "refs/heads/")
        .split("\n")
        .filter(Boolean),
  };
}

describe("a practice combine of the changes waiting in line", () => {
  // Independent default-branch clashes need both instructions in one pass, not another combine per tell.
  it("tells both independent clashes in one practice and reuses that reading", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const reportChange = report(at, "task-fees", "'date', 'total', 'fee'", 2000);
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "src/parser.ts", "export const parse = Date.parse;\n");
    write(at.work, SHARED, "export const rows = ['date', 'net'];\n");
    run(at.work, "commit", "-qam", "feat(report): show net by timestamp");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const reads: CombineInput[] = [];
    const home = practiceAt(at, { line: [parser, reportChange] }, reads);
    await home.run();
    expect(home.told.map((entry) => entry.taskId)).toEqual([parser.taskId, reportChange.taskId]);
    await home.run();
    expect(reads).toHaveLength(1);
  });

  it("tells the later of two waiting changes that clash to rebuild on the practice version just ahead, once, and carries its rebuilt version right behind", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const home = practiceAt(at, { line: [first, second] });

    await home.run();

    expect(home.told).toHaveLength(1);
    const [{ told, reason, carries }] = home.told as [Told];
    const reasonWords = LEFT_OUT_WORDS.aheadInLine(first.title);
    expect(reason).toBe(reasonWords);
    expect(told).toMatchObject({
      taskId: "task-second",
      head: second.head,
      members: [{ taskId: "task-first", head: first.head }],
      practice: true,
    });
    expect(carries).toEqual([first.title]);
    // The practice version carries the first change on the default branch, published only
    // now, under a ref that is no branch, so no check run starts on it.
    expect(home.published()).toEqual([told.branch]);
    expect(told.branch.startsWith(PRACTICE_REF_PREFIX)).toBe(true);
    expect(home.branches()).toEqual(["fm/task-first", "fm/task-second", "main"]);
    expect(run(at.bare, "rev-parse", told.branch)).toBe(told.on);
    expect(run(at.home, "rev-parse", `${told.on}^`)).toBe(run(at.bare, "rev-parse", "main"));
    expect(run(at.home, "diff", "--name-only", `${told.on}^`, told.on)).toBe(SHARED);
    expect(home.notes).toEqual([
      { taskId: "task-second", text: BATCH_WORDS.rebuildWaiting(reasonWords, told.on) },
    ]);

    // Nothing changed: the next pass tells nothing again.
    await home.run();
    expect(home.told).toHaveLength(1);

    // The rebuilt version, carried right behind the first change, combines as its own
    // difference from the practice version in the batch that forms next.
    const rebuilt = rebuild(at, second, told.branch, told.on, "'date', 'total', 'tax', 'fee'");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [first, { ...rebuilt, onBatch: { head: told.on, members: told.members } }],
      at: AT,
    });
    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual(["task-first", "task-second"]);
    expect(run(at.home, "show", `${result.head}:${SHARED}`)).toBe(
      "export const rows = ['date', 'total', 'tax', 'fee'];",
    );

    // Once no told rebuild names the practice branch, the next pass deletes it.
    home.set({ rebuilds: [] });
    await home.run();
    expect(home.published()).toEqual([]);
    expect(home.record().practiced).toBeUndefined();
  });

  // Intent: INF-10199's fix 1, which the captain picked: a change the practice version carried
  // that moved no longer wakes the rebuilt version while its own difference still combines.
  it("tells a version rebuilt on a practice version nothing when a change it carries moved and its own difference still combines", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const legend = change(at, {
      taskId: "task-legend",
      title: "feat(chart): draw a legend",
      files: { "src/legend.ts": "export const legend = true;\n" },
      approvedAt: 1_500,
    });
    const third = report(at, "task-third", "'date', 'total', 'fee'", 2_000);
    const home = practiceAt(at, { line: [first, legend, third] });

    await home.run();
    const [{ told }] = home.told as [Told];
    expect(told).toMatchObject({
      taskId: "task-third",
      members: [
        { taskId: "task-first", head: first.head },
        { taskId: "task-legend", head: legend.head },
      ],
    });
    const rebuilt = rebuild(at, third, told.branch, told.on, "'date', 'total', 'tax', 'fee'");
    // The legend's crewmate pushes again, adding a file and keeping its first one as it was.
    const moved = change(at, {
      taskId: "task-legend",
      title: legend.title,
      files: {
        "src/legend.ts": "export const legend = true;\n",
        "src/key.ts": "export const key = 1;\n",
      },
      approvedAt: 1_500,
    });
    home.set({
      line: [first, moved, { ...rebuilt, onBatch: { head: told.on, members: told.members } }],
    });

    await home.run();

    expect(home.told).toHaveLength(1);
  });

  it("tells the second of two changes rebuilt on one open batch that clash with each other to rebuild on the first", async () => {
    const at = host();
    const member = change(at, {
      taskId: "task-member",
      title: "feat(parser): read week numbers",
      files: { "src/parser.ts": "export const parse = (text: string) => new Date(text, 'w');\n" },
      approvedAt: 500,
    });
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [member],
      at: AT,
    });
    const open = combined(EMPTY_BATCH_RECORD, batch, { branch: "infinitary-batch/31", at: AT });
    run(at.home, "push", "--quiet", "origin", `${batch.head}:refs/heads/infinitary-batch/31`);
    const onOpen = { head: batch.head, members: [{ taskId: member.taskId, head: member.head }] };
    const first = { ...report(at, "task-first", "'tax'", 1_000, batch.head), onBatch: onOpen };
    const second = { ...report(at, "task-second", "'fee'", 2_000, batch.head), onBatch: onOpen };
    const home = practiceAt(at, { ...open, line: [first, second] });

    await home.run();

    expect(home.toldOpen).toEqual([]);
    expect(home.told).toHaveLength(1);
    const [{ told, reason, carries }] = home.told as [Told];
    expect(reason).toBe(LEFT_OUT_WORDS.aheadInLine(first.title));
    expect(told).toMatchObject({
      taskId: "task-second",
      members: [
        { taskId: "task-member", head: member.head },
        { taskId: "task-first", head: first.head },
      ],
    });
    expect(carries).toEqual([member.title, first.title]);
    // The practice version is the first change's own difference on the open batch's version.
    expect(run(at.home, "rev-parse", `${told.on}^`)).toBe(batch.head);
  });

  it("tells a waiting change that no longer combines with the default branch once to bring it up to date, even as the default branch moves again", async () => {
    const at = host();
    const waiting = report(at, "task-waiting", "'date', 'total', 'tax'", 1_000);
    const home = practiceAt(at, { line: [waiting] });
    await home.run();
    expect(home.told).toEqual([]);

    // A batch merged a change to the same line.
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, SHARED, "export const rows = ['date', 'net'];\n");
    run(at.work, "commit", "-qam", "feat(report): show the net");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const main = run(at.bare, "rev-parse", "main");
    await home.run();

    expect(home.told).toHaveLength(1);
    const [{ told, reason }] = home.told as [Told];
    expect(reason).toBe(LEFT_OUT_WORDS.conflict);
    expect(told).toMatchObject({ on: main, branch: "main", members: [], practice: true });
    expect(home.published()).toEqual([]);
    expect(home.notes).toEqual([
      { taskId: "task-waiting", text: BATCH_WORDS.rebuildMain(LEFT_OUT_WORDS.conflict, main) },
    ]);

    write(at.work, "src/parser.ts", "export const parse = (text: string) => new Date(+text);\n");
    run(at.work, "commit", "-qam", "fix(parser): read epoch dates");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    await home.run();
    expect(home.told).toHaveLength(1);
  });

  it("tells a waiting change that clashes with the default branch alone to bring it up to date, publishing no version of the changes ahead", async () => {
    const at = host();
    const first = change(at, {
      taskId: "task-first",
      title: "feat(parser): read week numbers",
      files: { "src/parser.ts": "export const parse = (text: string) => new Date(text, 'w');\n" },
      approvedAt: 1_000,
    });
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, SHARED, "export const rows = ['date', 'net'];\n");
    run(at.work, "commit", "-qam", "feat(report): show the net");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const main = run(at.bare, "rev-parse", "main");
    const home = practiceAt(at, { line: [first, second] });

    await home.run();

    expect(home.told).toHaveLength(1);
    const [{ told, reason, carries }] = home.told as [Told];
    expect(reason).toBe(LEFT_OUT_WORDS.conflict);
    expect(told).toMatchObject({ taskId: "task-second", on: main, branch: "main", members: [] });
    expect(carries).toEqual([]);
    expect(home.published()).toEqual([]);
  });

  // INF-7706's approved plan, piece A (INF-6854): once the part a change was built on merged,
  // practice tells that change as a change of its own; before then it keeps its own place.
  it("tells a part built on another part that merged to bring it up to date, and not before", async () => {
    const at = host();
    const base = report(at, "task-base", "'date', 'total', 'tax'", 1_000);
    const part: BatchChange = {
      ...report(at, "task-part", "'date', 'total', 'tax', 'fee'", 2_000, base.head),
      after: base.taskId,
      base: base.branch,
    };
    // The base merged as one rewritten commit, then a later change wrote the same line.
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    run(at.work, "checkout", base.head, "--", SHARED);
    run(at.work, "commit", "-qm", "feat(report): task-base (#31)");
    write(at.work, SHARED, "export const rows = ['date', 'net'];\n");
    run(at.work, "commit", "-qam", "feat(report): show the net");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const main = run(at.bare, "rev-parse", "main");

    const unmerged = practiceAt(at, { line: [part] });
    await unmerged.run();
    expect(unmerged.told).toEqual([]);

    const home = practiceAt(at, { line: [part] }, [], (taskId) =>
      taskId === base.taskId ? base.head : undefined,
    );
    await home.run();
    expect(home.told).toHaveLength(1);
    const [{ told, reason }] = home.told as [Told];
    expect(reason).toBe(LEFT_OUT_WORDS.conflict);
    expect(told).toMatchObject({ taskId: "task-part", on: main, branch: "main", members: [] });
  });

  it("practices with the project's merge setting, as the next batch combines", async () => {
    const at = host();
    const waiting = report(at, "task-waiting", "'tax'", 1_000);
    const combined: CombineInput[] = [];
    const ways = { squash: true, rebase: false, merge: false };
    await practiceAt(at, { line: [waiting], ways }, combined).run();
    expect(combined.map((input) => input.mergeCommits)).toEqual([false]);
  });

  it("tells a chain of three clashing changes one at a time, each once the one ahead of it was rebuilt", async () => {
    const at = host();
    const first = report(at, "task-first", "'tax'", 1_000);
    const second = report(at, "task-second", "'fee'", 2_000);
    const third = report(at, "task-third", "'tip'", 3_000);
    const home = practiceAt(at, { line: [first, second, third] });

    await home.run();
    // The third clashes with the second as well, so it waits for the second's rebuild.
    expect(home.told.map((entry) => entry.taskId)).toEqual(["task-second"]);
    const [{ told }] = home.told as [Told];

    const rebuilt = {
      ...rebuild(at, second, told.branch, told.on, "'tax', 'fee'"),
      onBatch: { head: told.on, members: told.members },
    };
    home.set({ line: [first, rebuilt, third] });
    await home.run();

    expect(home.told.map((entry) => entry.taskId)).toEqual(["task-second", "task-third"]);
    const last = (home.told[1] as Told).told;
    expect(last.members).toEqual([
      { taskId: "task-first", head: first.head },
      { taskId: "task-second", head: rebuilt.head },
    ]);
    expect(run(at.home, "show", `${last.on}:${SHARED}`)).toBe(
      "export const rows = ['tax', 'fee'];",
    );
    // The second's rebuilt version is not told again.
    await home.run();
    expect(home.told).toHaveLength(2);
  });

  it("reads a version rebuilt on a practice version, after a retell on the open batch it was built over, as built on the practice version", async () => {
    const at = host();
    const member = change(at, {
      taskId: "task-member",
      title: "feat(parser): read week numbers",
      files: { "src/parser.ts": "export const parse = (text: string) => new Date(text, 'w');\n" },
      approvedAt: 500,
    });
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [member],
      at: AT,
    });
    const open = combined(EMPTY_BATCH_RECORD, batch, { branch: "infinitary-batch/31", at: AT });
    run(at.home, "push", "--quiet", "origin", `${batch.head}:refs/heads/infinitary-batch/31`);
    const onOpen = { head: batch.head, members: [{ taskId: member.taskId, head: member.head }] };
    const first = { ...report(at, "task-first", "'tax'", 1_000, batch.head), onBatch: onOpen };
    const second = { ...report(at, "task-second", "'fee'", 2_000, batch.head), onBatch: onOpen };
    const home = practiceAt(at, { ...open, line: [first, second] });
    await home.run();
    const [{ told }] = home.told as [Told];

    // The first change leaves the line, and the second is told again on the open batch, while
    // its crewmate already pushed a version built on the practice version.
    home.set({ line: [second] });
    home.set(toldRebuild(home.record(), second, AT + 1).record);
    // Approved again, the pushed version waits in line with its place still to be read.
    const { onBatch: _onBatch, ...rebuilt } = rebuild(
      at,
      second,
      told.branch,
      told.on,
      "'tax', 'fee'",
    );
    home.set({ line: [rebuilt] });
    const rebuilds = new BatchRebuilds({
      options: { now: () => AT, settle: () => {}, taskNote: () => {} },
      record: () => home.record(),
      save: (_id, next) => {
        home.set(next);
        return next;
      },
      stillAt: () => true,
    });
    const repo = {
      id: "repo-meter",
      path: at.home,
      origin: null,
      workingBranch: "main",
    } as unknown as RepoView;
    const marked = await rebuilds.markRebuilt(repo, home.record());

    expect(marked.line[0]?.onBatch).toEqual({
      head: told.on,
      members: [
        { taskId: member.taskId, head: member.head },
        { taskId: first.taskId, head: first.head },
      ],
    });
  });

  it("tells nothing when the project's host refuses the practice version, and forgets a ref it never kept", async () => {
    const at = host();
    const hook = join(at.bare, "hooks", "pre-receive");
    write(
      at.bare,
      "hooks/pre-receive",
      '#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/infinitary/*) echo "refs/infinitary is not accepted" >&2; exit 1;; esac; done\n',
    );
    chmodSync(hook, 0o755);
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const home = practiceAt(at, { line: [first, second] });

    await home.run();
    expect(home.told).toEqual([]);
    expect(home.notes).toEqual([]);
    expect(home.published()).toEqual([]);
    expect(home.record().practiced).toHaveLength(1);

    await home.run();
    expect(home.record().practiced).toBeUndefined();
  });

  // Intent: INF-9159 submitted held_rehearsal=pinned choice: rehearse waiting changes (including
  // a stacked child on an unmerged parent) against a verified held snapshot using an immutable
  // practice ref without touching the held branch or duplicating wakes on unrelated admissions or restart.
  it("rehearses waiting changes and stacked children against a verified held snapshot without touching the held branch or duplicating wakes", async () => {
    const at = host();
    const button = change(at, {
      taskId: "task-button",
      title: "feat(export): rename Export button",
      files: { "src/button.ts": "export const label = 'Export';\n" },
      approvedAt: 500,
    });
    const heldBatch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [button],
      at: AT,
    });
    const openHeld = combined(EMPTY_BATCH_RECORD, heldBatch, {
      branch: "infinitary-batch/521",
      at: AT,
    });
    run(at.home, "push", "--quiet", "origin", `${heldBatch.head}:refs/heads/infinitary-batch/521`);
    const csv = report(at, "task-csv", "'PDF', 'CSV'", 1_000);
    const json: BatchChange = {
      ...report(at, "task-json", "'PDF', 'JSON'", 2_000, button.head),
      after: button.taskId,
      base: button.branch,
    };
    const title = change(at, {
      taskId: "task-title",
      title: "fix(report): fix report title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 3_000,
    });

    const heldOpen = openHeld.open;
    if (!heldOpen) throw new Error("expected open held batch");
    const home = practiceAt(
      at,
      {
        ...openHeld,
        open: {
          ...heldOpen,
          hold: { at: AT + 100, head: heldBatch.head, reason: "checks", checks: ["unit-tests"] },
          holds: 1,
        },
        held: [heldBatch.head],
        line: [csv, json, title],
      },
      [],
      undefined,
      () => true,
    );

    await home.run();

    // Never calls tellOpen (held branch stays untouched); wakes json once via immutable practice ref.
    expect(home.toldOpen).toEqual([]);
    expect(home.told).toHaveLength(1);
    const [{ told, carries }] = home.told as [Told];
    expect(told.taskId).toBe("task-json");
    expect(told.practice).toBe(true);
    expect(told.branch.startsWith(PRACTICE_REF_PREFIX)).toBe(true);
    expect(carries).toEqual([button.title, csv.title]);
    expect(run(at.bare, "rev-parse", "refs/heads/infinitary-batch/521")).toBe(heldBatch.head);
    expect(home.snapshot()).toEqual({
      onto: heldBatch.head,
      held: true,
      entries: [
        { taskId: "task-csv", head: csv.head, state: "fits" },
        { taskId: "task-json", head: json.head, state: "rebuilding", ahead: "task-csv" },
        { taskId: "task-title", head: title.head, state: "fits" },
      ],
    });

    // Adding an unrelated change behind json does not duplicate the pending repair wake.
    const extra = change(at, {
      taskId: "task-extra",
      title: "fix(footer): align footer",
      files: { "src/footer.ts": "export const footer = true;\n" },
      approvedAt: 4_000,
    });
    home.set({ line: [csv, json, title, extra] });
    await home.run();
    expect(home.told).toHaveLength(1);

    // Simulating a restart (fresh BatchPractice with the saved record) rechecks without duplicate wakes.
    const restarted = practiceAt(at, home.record(), [], undefined, () => true);
    await restarted.run();
    expect(restarted.told).toEqual([]);
    expect(restarted.snapshot()?.entries.find((e) => e.taskId === "task-json")?.state).toBe(
      "rebuilding",
    );
  });

  // Intent: INF-9159 revalidation and invalidation: unapproved held members block provisional
  // practice, and a changed held batch invalidates a late repair built on the obsolete snapshot.
  it("blocks held-snapshot practice when a held member loses approval and invalidates obsolete snapshots", async () => {
    const at = host();
    const m1 = change(at, {
      taskId: "task-m1",
      title: "feat: member one",
      files: { "src/m1.ts": "export const m1 = 1;\n" },
      approvedAt: 100,
    });
    const m2 = report(at, "task-m2", "'m2'", 200);
    const heldBatch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [m1, m2],
      at: AT,
    });
    const openHeld = combined(EMPTY_BATCH_RECORD, heldBatch, {
      branch: "infinitary-batch/522",
      at: AT,
    });
    const clashing = report(at, "task-wait", "'wait'", 300);

    const heldOpen = openHeld.open;
    if (!heldOpen) throw new Error("expected open held batch");
    // Unapproved held member -> provisional practice must not run or wake.
    const unapproved = practiceAt(
      at,
      {
        ...openHeld,
        open: {
          ...heldOpen,
          hold: { at: AT + 100, head: heldBatch.head, reason: "checks", checks: ["unit-tests"] },
          holds: 1,
        },
        line: [clashing],
      },
      [],
      undefined,
      (taskId) => taskId !== m2.taskId,
    );
    await unapproved.run();
    expect(unapproved.told).toEqual([]);
    expect(unapproved.snapshot()).toBeUndefined();

    // Approved held members -> provisional practice wakes once via immutable practice ref (not tellOpen).
    const approved = practiceAt(
      at,
      {
        ...openHeld,
        open: {
          ...heldOpen,
          hold: { at: AT + 100, head: heldBatch.head, reason: "checks", checks: ["unit-tests"] },
          holds: 1,
        },
        line: [clashing],
      },
      [],
      undefined,
      () => true,
    );
    await approved.run();
    expect(approved.toldOpen).toEqual([]);
    expect(approved.told).toHaveLength(1);
    const obsoleteTarget = approved.told[0]?.told;
    if (!obsoleteTarget) throw new Error("expected obsolete rebuild target");
    expect(obsoleteTarget.branch.startsWith(PRACTICE_REF_PREFIX)).toBe(true);

    // Held batch sends back m2 (snapshot changes to only m1); a late repair built on the old
    // snapshot carrying m1+m2 is invalidated and retold against the new snapshot.
    const rebuiltLate = {
      ...rebuild(at, clashing, obsoleteTarget.branch, obsoleteTarget.on, "'m2', 'wait'"),
      onBatch: { head: obsoleteTarget.on, members: obsoleteTarget.members },
    };
    const nextBatch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [m1],
      at: AT + 500,
    });
    const currentOpen = approved.record().open;
    if (!currentOpen) throw new Error("expected open batch");
    approved.set({
      open: {
        ...currentOpen,
        head: nextBatch.head,
        members: nextBatch.members,
        hold: { at: AT + 500, head: nextBatch.head, reason: "checks", checks: ["unit-tests"] },
      },
      line: [rebuiltLate],
    });
    await approved.run();
    expect(approved.told).toHaveLength(2);
    expect(approved.told[1]?.reason).toBe(LEFT_OUT_WORDS.batchChanged(obsoleteTarget.on));
    expect(approved.told[1]?.told.members).toEqual([{ taskId: m1.taskId, head: m1.head }]);
  });

  // Intent: BatchPractice.stackDisposition mirrors practice.run's held guard so an unapproved held
  // member answers "wait" without scheduling a probe that would trigger a needless baseMovedWake.
  it("answers wait from BatchPractice.stackDisposition when a held batch member is not approved", () => {
    const repo = { id: "repo-meter", path: "/tmp/repo", origin: null } as unknown as RepoView;
    const parent: BatchChange = {
      taskId: "t-parent",
      branch: "inf/parent",
      head: "1".repeat(40),
      title: "feat: parent",
      body: "",
      at: 100,
    };
    const child: BatchChange = {
      taskId: "t-child",
      branch: "inf/child",
      head: "2".repeat(40),
      title: "feat: child",
      body: "",
      at: 200,
      after: parent.taskId,
      base: parent.branch,
      admission: {
        approval: "a-child",
        base: "0".repeat(40),
        parent: {
          child: "2".repeat(40),
          task: parent.taskId,
          branch: parent.branch,
          permission: "a-parent",
          head: "0".repeat(40),
          base: "9".repeat(40),
        },
      },
    };
    const heldHead = "a".repeat(40);
    const record: BatchRecord = {
      ...EMPTY_BATCH_RECORD,
      open: {
        branch: "infinitary-batch/1",
        base: "9".repeat(40),
        head: heldHead,
        since: 100,
        members: [{ ...parent, commit: heldHead }],
        hold: { at: 200, head: heldHead, reason: "checks", checks: ["unit"] },
        holds: 1,
      },
      line: [child],
    };
    let scheduled = 0;
    const practice = new BatchPractice({
      options: {
        stackReplay: () => ({
          original: { head: "0".repeat(40), base: "9".repeat(40) },
          steps: [{ head: parent.head, base: "9".repeat(40) }],
        }),
      } as never,
      approved: (taskId: string) => taskId !== parent.taskId,
      record: () => record,
      save: (_id, next) => next,
      stillAt: () => true,
      tellOpen: () => {},
    });
    const disposition = practice.stackDisposition(
      repo,
      child.taskId,
      child.head,
      parent.taskId,
      parent.head,
      async () => {
        scheduled++;
      },
    );
    expect(disposition).toBe("wait");
    expect(scheduled).toBe(0);
  });

  // Intent: INF-9159 simultaneous clicks scenario: when two merge clicks arrive while practice
  // is between combine and stands(), the stale run tells nothing and the next run tells once.
  it("drops a stale practice run when simultaneous clicks arrive mid-combine and wakes once on recheck", async () => {
    const at = host();
    const first = report(at, "task-first", "'PDF', 'CSV'", 1_000);
    const second = report(at, "task-second", "'PDF', 'JSON'", 2_000);
    const third = change(at, {
      taskId: "task-third",
      title: "fix(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 3_000,
    });
    // Start from a clashing pair so a stale run without stands() would tell the outdated second.head.
    let record: BatchRecord = { ...EMPTY_BATCH_RECORD, line: [first, second] };
    let secondV2Head = "";
    const told: Told[] = [];
    const forge = { defaultBranch: async () => "main" } as unknown as Forge;
    const repo = { id: "repo-meter", path: at.home, origin: null } as unknown as RepoView;
    let injected = false;
    const practice = new BatchPractice({
      options: {
        combine: async (input) => {
          const out = await combine(input);
          if (!injected) {
            injected = true;
            // Two merge clicks arrive while the first practice combine was running:
            // task-second pushes and approves a newer version and task-third joins the line.
            const secondV2 = report(at, "task-second", "'PDF', 'JSON', 'XML'", 2_500);
            secondV2Head = secondV2.head;
            record = { ...record, line: [first, secondV2, third] };
          }
          return out;
        },
        forgeFor: () => forge,
        live: () => true,
        now: () => AT,
        rebuild: ({ change: c, reason, told: t, carries }) =>
          told.push({ taskId: c.taskId, reason, told: t, carries: carries.map((x) => x.title) }),
        taskNote: () => {},
      },
      approved: () => true,
      record: () => record,
      save: (_id, next) => {
        record = next;
        return next;
      },
      stillAt: () => true,
      tellOpen: () => {},
    });

    // First run sees inputs moved before stands(): tells nothing (never the stale second.head)
    // and does not cache stale state.
    await practice.run(repo);
    expect(told).toEqual([]);
    expect(practice.snapshot(repo.id, record)).toBeUndefined();

    // Next pass runs against the updated line: tells task-second at secondV2Head once, with no duplicate wake.
    await practice.run(repo);
    expect(told.map((entry) => [entry.taskId, entry.told.head])).toEqual([
      ["task-second", secondV2Head],
    ]);
    await practice.run(repo);
    expect(told).toHaveLength(1);
  });
});
