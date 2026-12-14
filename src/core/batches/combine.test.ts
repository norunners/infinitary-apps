import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BatchChange } from "@shared/batches";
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
import {
  batchVersionIn,
  clashesWithBatch,
  combine,
  generatedOnTop,
  LEFT_OUT_WORDS,
  landedCommits,
  pushBatch,
} from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, the slowest
// test took 1.1 s on the Mac, five times that rounded up.
vi.setConfig({ testTimeout: 10_000 });

// Intent: the captain's approved plan for batches of their own, piece 1: the app combines
// the whole line at home, in approval order, onto the freshly fetched default branch, one
// commit per change with the authored squash subject; a change that does
// not combine is left out and the rest go on; each member's receipt names its own commit.

const EXPORT = {
  taskId: "task-export",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  files: { "src/export.ts": "export const csv = (rows: string[]) => rows.join(',');\n" },
  approvedAt: 2_000,
  author: "Grace Crew",
};

/** The time limit these tests give a call: a local fetch takes a small part of it. */
const SOON = 500;

/**
 * From its `after`-th connection on, the place the project lives takes a
 * connection and stays silent for ten times the limit these tests give a
 * call, then gives up. Git's own `ext` transport runs this script in place
 * of the network, so a real fetch or push from the project's folder at home
 * waits on it as it would on a silent host. Answers whether the host gave
 * up by itself: a call its own limit ended never lets it get that far.
 */
function goesSilent(at: Host, after: number): () => boolean {
  const root = dirname(at.bare);
  const calls = join(root, "calls");
  const gaveUp = join(root, "gave-up");
  const script = join(root, "host.sh");
  mkdirSync(calls);
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      `n=$(ls "${calls}" | wc -l)`,
      `: > "${calls}/$$"`,
      `if [ "$n" -ge ${after} ]; then sleep ${(SOON * 10) / 1000}; : > "${gaveUp}"; exit 1; fi`,
      `exec git "$1" "${at.bare}"`,
      "",
    ].join("\n"),
  );
  run(at.home, "config", "protocol.ext.allow", "always");
  run(at.home, "remote", "set-url", "origin", `ext::sh ${script.replaceAll(" ", "% ")} %s`);
  return () => existsSync(gaveUp);
}

describe("combining approved changes at home", () => {
  it("writes one commit per change, in approval order, onto the default branch", async () => {
    const at = host();
    const parser = { ...change(at, PARSER), squashSubject: "APP-42 Correct the parser" };
    const exported = change(at, EXPORT);
    const before = run(at.home, "status", "--porcelain=v2", "--branch");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser, exported],
      at: AT,
    });

    expect(result.leftOut).toEqual([]);
    expect(result.base).toBe(run(at.bare, "rev-parse", "main"));
    expect(result.members.map((member) => member.taskId)).toEqual(["task-parser", "task-export"]);
    const [first, second] = result.members.map((member) => member.commit) as [string, string];
    expect(result.head).toBe(second);
    expect(run(at.home, "rev-list", "--parents", "-n", "1", first)).toBe(`${first} ${result.base}`);
    expect(run(at.home, "rev-list", "--parents", "-n", "1", second)).toBe(`${second} ${first}`);
    expect(run(at.home, "log", "-1", "--format=%B", first)).toBe(
      `APP-42 Correct the parser\n\n${PARSER.body}`,
    );
    expect(run(at.home, "log", "-1", "--format=%s%n%an", second)).toBe(
      `${EXPORT.title}\nGrace Crew`,
    );
    expect(run(at.home, "diff", "--name-only", result.base, first)).toBe("src/parser.ts");
    expect(run(at.home, "diff", "--name-only", first, second)).toBe("src/export.ts");
    // The project's own folder is untouched: no file moved and no branch changed.
    expect(run(at.home, "status", "--porcelain=v2", "--branch")).toBe(before);
    expect(readFileSync(join(at.home, "src/parser.ts"), "utf8")).toContain("new Date(text)");
  });

  it("leaves a branch from the former project history out and combines the current work (project move)", async () => {
    const former = host();
    const current = host();
    run(
      current.work,
      "commit",
      "--amend",
      "-m",
      "chore: start the new home without the former history",
    );
    run(current.work, "push", "--force", "origin", "HEAD:main");
    const old = change(former, PARSER);
    run(former.work, "push", current.bare, `HEAD:refs/heads/${old.branch}`);
    const eligible = change(current, EXPORT);
    const result = await combine({
      repoDir: current.home,
      defaultBranch: "main",
      changes: [old, eligible],
      at: AT,
    });
    expect(result.leftOut).toEqual([{ change: old, reason: LEFT_OUT_WORDS.unrelated }]);
    expect(result.members).toEqual([{ ...eligible, commit: result.head }]);
    expect(run(current.home, "diff", "--name-only", result.base, result.head)).toBe(
      "src/export.ts",
    );
  });

  it("combines onto the default branch as it is now, not as the home last saw it", async () => {
    const at = host();
    const parser = change(at, PARSER);
    // Someone else's change merges where the project lives after the approval.
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const moved = run(at.work, "rev-parse", "HEAD");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.base).toBe(moved);
    expect(run(at.home, "ls-tree", "-r", "--name-only", result.head).split("\n")).toEqual([
      "README.md",
      "src/parser.ts",
      "src/report.ts",
    ]);
  });

  // Intent: INF-4517's plan, piece 2 (the captain's "Approve and build"): the left-out
  // reason says whether the change clashes with the default branch now or only with a
  // change ahead of it in the batch, and names that change.
  it("leaves out a change that does not combine with one ahead of it, names that change, and the rest go on", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const clash = change(at, {
      taskId: "task-strict",
      title: "fix(parser): refuse a date with no year",
      files: { "src/parser.ts": "export const parse = (text: string) => strict(text);\n" },
      approvedAt: 1_500,
    });
    const exported = change(at, EXPORT);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser, clash, exported],
      at: AT,
    });

    expect(result.members.map((member) => member.taskId)).toEqual(["task-parser", "task-export"]);
    expect(result.leftOut).toEqual([
      {
        change: clash,
        reason: LEFT_OUT_WORDS.ahead(PARSER.title),
        ahead: "task-parser",
        clash: true,
      },
    ]);
  });

  it("leaves out a change that no longer combines with the default branch itself as clashing with it, even with a change ahead", async () => {
    const at = host();
    const clash = change(at, {
      taskId: "task-strict",
      title: "fix(parser): refuse a date with no year",
      files: { "src/parser.ts": "export const parse = (text: string) => strict(text);\n" },
      approvedAt: 1_500,
    });
    // The default branch moves under it: another change to the parser merged meanwhile.
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "src/parser.ts", "export const parse = (text: string) => loose(text);\n");
    run(at.work, "commit", "-qam", "fix(parser): read loose dates");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const exported = change(at, EXPORT);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [exported, clash],
      at: AT,
    });

    expect(result.members.map((member) => member.taskId)).toEqual(["task-export"]);
    expect(result.leftOut).toEqual([
      { change: clash, reason: LEFT_OUT_WORDS.conflict, clash: true },
    ]);
  });

  it("leaves out a change whose pushed branch moved past the approved version", async () => {
    const at = host();
    const approved = change(at, PARSER);
    // The crewmate pushes again after the approval: what was approved is no longer what is pushed.
    change(at, { ...PARSER, files: { "src/parser.ts": "export const parse = Date.parse;\n" } });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [approved],
      at: AT,
    });

    expect(result.members).toEqual([]);
    expect(result.head).toBe(result.base);
    expect(result.leftOut).toEqual([{ change: approved, reason: LEFT_OUT_WORDS.moved }]);
  });

  it("leaves out a change that changes nothing on the default branch as it is now", async () => {
    const at = host();
    const parser = change(at, PARSER);
    run(at.work, "push", "origin", `${parser.head}:refs/heads/main`);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.leftOut).toEqual([{ change: parser, reason: LEFT_OUT_WORDS.nothing }]);
  });

  it("carries a change stacked on another only once that work is in, never unapproved work", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const stacked: BatchChange = {
      ...change(at, {
        taskId: "task-zones",
        title: "feat(parser): name the time zone in errors",
        files: { "src/zones.ts": "export const zone = 'UTC';\n" },
        from: parser.head,
        approvedAt: 3_000,
      }),
      base: parser.branch,
    };

    // Alone, it would bring the parser change in under its own commit.
    const alone = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [stacked],
      at: AT,
    });
    expect(alone.members).toEqual([]);
    expect(alone.leftOut).toEqual([
      { change: stacked, reason: LEFT_OUT_WORDS.stacked("fm/task-parser") },
    ]);

    // Behind the change it builds on, it adds only its own work.
    const together = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser, stacked],
      at: AT,
    });
    expect(together.leftOut).toEqual([]);
    const [first, second] = together.members.map((member) => member.commit) as [string, string];
    expect(run(at.home, "diff", "--name-only", first, second)).toBe("src/zones.ts");
  });
});

// Intent: INF-4517 piece 3, the captain's "a part starts \"When the part before it is approved
// to merge\"", and the independent review's findings on it: a part built on its base's approved
// version combines only on the version of its base the batch carries or merged, and waits in
// line, with no left-out note, while its base did not combine.
describe("a change built on another change's approved version", () => {
  /** The parser change approved at a first version, then at a second one built on it. */
  function approvedTwice(at: Host) {
    const first = change(at, PARSER);
    const panel: BatchChange = {
      ...change(at, {
        taskId: "task-panel",
        title: "feat(parser): show parsed dates in the panel",
        files: { "src/panel.ts": "export const panel = 'dates';\n" },
        from: first.head,
        approvedAt: 3_000,
      }),
      base: first.branch,
      after: first.taskId,
    };
    /** The parser change approved again at a second version, pushed over the first. */
    const again = () =>
      change(at, {
        ...PARSER,
        files: {
          "src/parser.ts": "export const parse = (text: string) => new Date(text + 'Z');\n",
        },
        from: first.head,
      });
    return { first, again, panel };
  }

  it("waits for its base, with no left-out note, while its base is neither in the batch nor merged", async () => {
    const at = host();
    const { panel } = approvedTwice(at);
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [panel],
      at: AT,
    });
    expect(result.members).toEqual([]);
    expect(result.leftOut).toEqual([]);
    expect(result.waiting).toEqual([panel]);
  });

  it("goes behind the version of its base the batch carries, and is left out when built on an earlier one", async () => {
    const at = host();
    const { first, again, panel } = approvedTwice(at);
    const onFirst = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [first, panel],
      at: AT,
    });
    expect(onFirst.leftOut).toEqual([]);
    const [base, own] = onFirst.members.map((member) => member.commit) as [string, string];
    expect(run(at.home, "diff", "--name-only", base, own)).toBe("src/panel.ts");

    const second = again();
    const onSecond = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [second, panel],
      at: AT,
    });
    expect(onSecond.members.map((member) => member.taskId)).toEqual([PARSER.taskId]);
    expect(onSecond.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.behindBase(second.head), behind: true },
    ]);
  });

  // INF-5269's plan, part 2: a chain three parts deep, each started at the approval of the
  // part under it, merges in order as one commit of each part's own difference, and the parts
  // above a part the batch leaves out do not go in without it.
  it("carries a chain of three in order, each as its own commit, and none above a part left out", async () => {
    const at = host();
    const { first, panel } = approvedTwice(at);
    const legend: BatchChange = {
      ...change(at, {
        taskId: "task-legend",
        title: "feat(parser): explain the dates in a legend",
        files: { "src/legend.ts": "export const legend = 'dates';\n" },
        from: panel.head,
        approvedAt: 4_000,
      }),
      base: panel.branch,
      after: panel.taskId,
    };
    const input = { repoDir: at.home, defaultBranch: "main", at: AT };
    const chain = await combine({ ...input, changes: [first, panel, legend] });
    expect(chain.leftOut).toEqual([]);
    expect(chain.members.map((member) => member.taskId)).toEqual([
      PARSER.taskId,
      panel.taskId,
      legend.taskId,
    ]);
    const [one, two, three] = chain.members.map((member) => member.commit) as [
      string,
      string,
      string,
    ];
    expect(run(at.home, "diff", "--name-only", chain.base, one)).toBe("src/parser.ts");
    expect(run(at.home, "diff", "--name-only", one, two)).toBe("src/panel.ts");
    expect(run(at.home, "diff", "--name-only", two, three)).toBe("src/legend.ts");

    // The bottom part's crewmate pushes past its approved version: the batch leaves it out.
    change(at, { ...PARSER, files: { "src/parser.ts": "export const parse = Date.parse;\n" } });
    const withoutBase = await combine({ ...input, changes: [first, panel, legend] });
    expect(withoutBase.members).toEqual([]);
    expect(withoutBase.leftOut).toEqual([{ change: first, reason: LEFT_OUT_WORDS.moved }]);
    expect(withoutBase.waiting).toEqual([panel, legend]);
  });

  it("goes as its own change once its base merged, checked against the version that merged", async () => {
    const at = host();
    const { first, again, panel } = approvedTwice(at);
    const mergedAt = (head: string) => (taskId: string) =>
      taskId === PARSER.taskId ? head : undefined;
    const input = { repoDir: at.home, defaultBranch: "main", changes: [panel], at: AT };
    run(at.work, "push", "origin", `${first.head}:refs/heads/main`);
    const own = await combine({ ...input, merged: mergedAt(first.head) });
    expect(own.leftOut).toEqual([]);
    expect(own.members.map((member) => member.taskId)).toEqual([panel.taskId]);
    expect(run(at.home, "diff", "--name-only", own.base, own.head)).toBe("src/panel.ts");

    const second = again();
    run(at.work, "push", "origin", `${second.head}:refs/heads/main`);

    const behind = await combine({ ...input, merged: mergedAt(second.head) });
    expect(behind.members).toEqual([]);
    expect(behind.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.behindBase(second.head), behind: true },
    ]);
  });

  // The captain's choice on the review's question: follow the later part's commits, and tell
  // its crewmate to rebuild without the earlier part's work when that part closed unmerged.
  it("leaves it out while it carries the work of a base that closed without merging, and carries it rebuilt without it", async () => {
    const at = host();
    const { first, panel } = approvedTwice(at);
    const closed = (change: BatchChange) =>
      change.taskId === panel.taskId ? [first.head] : undefined;
    const carrying = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [panel],
      at: AT,
      unmergedBase: closed,
    });
    expect(carrying.members).toEqual([]);
    expect(carrying.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.baseClosed(first.head) },
    ]);

    const rebuilt: BatchChange = {
      ...change(at, {
        taskId: panel.taskId,
        title: panel.title,
        files: { "src/panel.ts": "export const panel = 'dates';\n" },
        approvedAt: 4_000,
      }),
      base: first.branch,
      after: first.taskId,
    };
    const own = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rebuilt],
      at: AT,
      unmergedBase: closed,
    });
    expect(own.leftOut).toEqual([]);
    expect(run(at.home, "diff", "--name-only", own.base, own.head)).toBe("src/panel.ts");
  });

  // INF-5297's review: a kept repair brings the earlier part up to date with the default
  // branch, so its newer approved version does not hold the one the later part was built on.
  // A later part brought onto that newer version still carries the closed part's work.
  it("leaves it out while it carries the newer approved version of a base that closed without merging", async () => {
    const at = host();
    const { first } = approvedTwice(at);
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "src/report.ts", "export const rows = ['date', 'total', 'zone'];\n");
    run(at.work, "commit", "-am", "feat(report): add the zone column");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    // The repair: the parser's change again, on the newer default branch.
    const repaired = change(at, { ...PARSER, approvedAt: 2_500 });
    const replayed: BatchChange = {
      ...change(at, {
        taskId: "task-panel",
        title: "feat(parser): show parsed dates in the panel",
        files: { "src/panel.ts": "export const panel = 'dates';\n" },
        from: repaired.head,
        approvedAt: 4_000,
      }),
      base: first.branch,
      after: first.taskId,
    };
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [replayed],
      at: AT,
      unmergedBase: () => [first.head, repaired.head],
    });
    expect(result.members).toEqual([]);
    expect(result.leftOut).toEqual([
      { change: replayed, reason: LEFT_OUT_WORDS.baseClosed(repaired.head) },
    ]);
  });
});

// Intent: INF-6854, the follow-up filed from INF-6758 and built as INF-7706's approved piece A: a
// change built on another task's approved version reaches a batch after that task merged, even
// when the default branch holds that work as a rewritten commit later commits changed, and a
// rebuild the batch asked for never contradicts the base check.
describe("a change built on another change's version once that change merged", () => {
  function panelOn(at: Host, from: string) {
    return {
      ...change(at, {
        taskId: "task-panel",
        title: "feat(parser): show parsed dates in the panel",
        files: { "src/panel.ts": "export const panel = 'dates';\n" },
        from,
        approvedAt: 3_000,
      }),
      base: "fm/task-parser",
      after: PARSER.taskId,
    } satisfies BatchChange;
  }

  /**
   * The parser change merged as one rewritten commit, then a later commit changed the same line;
   * returns the rewritten commit, which the merge's receipt names.
   */
  function squashedThenChanged(at: Host, parser: BatchChange): string {
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    run(at.work, "checkout", parser.head, "--", "src/parser.ts");
    run(at.work, "commit", "-qm", "fix(parser): read dates with a time zone (#31)");
    const landed = run(at.work, "rev-parse", "HEAD");
    write(at.work, "src/parser.ts", "export const parse = (text: string) => zoned(text);\n");
    run(at.work, "commit", "-qam", "refactor(parser): read zones through one helper");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    return landed;
  }

  const mergedAt = (head: string) => (taskId: string) =>
    taskId === PARSER.taskId ? head : undefined;

  it("carries only its own difference from the version that merged when later commits changed that work", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const panel = panelOn(at, parser.head);
    squashedThenChanged(at, parser);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [panel],
      at: AT,
      merged: mergedAt(parser.head),
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual([panel.taskId]);
    expect(run(at.home, "diff", "--name-only", result.base, result.head)).toBe("src/panel.ts");
    expect(run(at.home, "show", `${result.head}:src/parser.ts`)).toBe(
      "export const parse = (text: string) => zoned(text);",
    );
  });

  it("goes as a change of its own once brought onto the default branch, and stays out while it carries an earlier version", async () => {
    const at = host();
    const first = change(at, PARSER);
    const panel = panelOn(at, first.head);
    const second = change(at, {
      ...PARSER,
      files: { "src/parser.ts": "export const parse = (text: string) => new Date(text + 'Z');\n" },
      from: first.head,
    });
    const before = run(at.home, "rev-parse", "origin/main");
    const landed = squashedThenChanged(at, second);
    const input = {
      repoDir: at.home,
      defaultBranch: "main",
      at: AT,
      merged: mergedAt(second.head),
      mergedBase: () => ({ versions: [first.head], landed }),
    };

    const behind = await combine({ ...input, changes: [panel] });
    expect(behind.members).toEqual([]);
    expect(behind.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.behindBase(second.head), behind: true },
    ]);
    // Holding no version of the parser change is not enough: a branch that never held the commit
    // that landed it was not brought up to date, and may carry a copy of that work of its own.
    const neverBased = panelOn(at, before);
    const stale = await combine({ ...input, changes: [neverBased] });
    expect(stale.leftOut).toEqual([
      { change: neverBased, reason: LEFT_OUT_WORDS.behindBase(second.head), behind: true },
    ]);

    // Its crewmate replays only its own commit onto the default branch, as a rebuild asks.
    const onMain = panelOn(at, "origin/main");
    const own = await combine({ ...input, changes: [onMain] });
    expect(own.leftOut).toEqual([]);
    expect(run(at.home, "diff", "--name-only", own.base, own.head)).toBe("src/panel.ts");

    // With no commit that landed the parser change to read, nothing proves the branch holds only
    // its own work, so it stays out in words that say so rather than as an earlier version.
    for (const unread of [undefined, "f".repeat(40)]) {
      const unproven = await combine({
        ...input,
        mergedBase: () => ({ versions: [first.head], landed: unread }),
        changes: [onMain],
      });
      expect(unproven.leftOut).toEqual([
        { change: onMain, reason: LEFT_OUT_WORDS.baseUnread(second.head), behind: true },
      ]);
    }
  });

  it("names the change ahead its own difference clashes with, not the default branch, once later commits changed the merged work", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const panel = panelOn(at, parser.head);
    squashedThenChanged(at, parser);
    const ahead = change(at, {
      taskId: "task-labels",
      title: "feat(panel): label the panel",
      files: { "src/panel.ts": "export const panel = 'labels';\n" },
      approvedAt: 2_000,
    });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [ahead, panel],
      at: AT,
      merged: mergedAt(parser.head),
    });

    expect(result.members.map((member) => member.taskId)).toEqual([ahead.taskId]);
    expect(result.leftOut).toEqual([
      {
        change: panel,
        reason: LEFT_OUT_WORDS.ahead(ahead.title),
        ahead: ahead.taskId,
        clash: true,
      },
    ]);
  });

  it("holds a version rebuilt on a batch that did not carry its base to that base", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const report = change(at, {
      taskId: "task-report",
      title: "feat(report): add a zone row",
      files: { "src/report.ts": "export const rows = ['date', 'total', 'zone'];\n" },
      approvedAt: 500,
    });
    // Rebuilt on a batch of the report change alone, without the parser change under it.
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [report],
      at: AT,
    });
    run(at.work, "fetch", "--quiet", at.home, `${batch.head}:refs/heads/batch`);
    const rebuilt: BatchChange = {
      ...panelOn(at, batch.head),
      onBatch: { head: batch.head, members: [{ taskId: report.taskId, head: report.head }] },
    };
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [report, parser, rebuilt],
      at: AT,
    });
    expect(result.members.map((member) => member.taskId)).toEqual([report.taskId, PARSER.taskId]);
    expect(result.leftOut).toEqual([
      { change: rebuilt, reason: LEFT_OUT_WORDS.behindBase(parser.head), behind: true },
    ]);
  });
});

describe("a change rebuilt on an open batch's version", () => {
  // Intent: INF-6147's accepted plan, piece 1, from the captain's ask that batches stop paying
  // again and again to bring a large change up to date that never gets in: a change that
  // clashes with the open batch is rebuilt on its version while it runs, then goes right
  // behind that batch's changes, or first in the next batch once they merge, as one commit of
  // its own difference, and never with work that is not approved.
  const ROWS = {
    taskId: "task-rows",
    title: "feat(report): add a zone row",
    files: { "src/report.ts": "export const rows = ['date', 'total', 'zone'];\n" },
    approvedAt: 1_000,
  };
  const COUNT = {
    taskId: "task-count",
    title: "feat(report): add a count row",
    files: { "src/report.ts": "export const rows = ['date', 'total', 'count'];\n" },
    approvedAt: 500,
  };
  const BATCH = "infinitary-batch/6a2b";

  /** The rows change combined and pushed as the open batch, with the count change left out. */
  async function openBatch(at: Host) {
    const rows = change(at, ROWS);
    const count = change(at, COUNT);
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rows, count],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: first.head, expected: null });
    // Its crewmate rebuilds the count change on the batch's version, keeping both rows.
    const rebuilt: BatchChange = {
      ...change(at, {
        ...COUNT,
        files: { "src/report.ts": "export const rows = ['date', 'total', 'zone', 'count'];\n" },
        from: `origin/${BATCH}`,
      }),
      onBatch: { head: first.head, members: [{ taskId: rows.taskId, head: rows.head }] },
    };
    return { rows, count, first, rebuilt };
  }

  /** The default branch moves where the project lives, so the next combine re-makes every commit. */
  function mainMoves(at: Host): void {
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
  }

  // The independent review's finding: a rebuilt version is known from git's history, so one
  // whose repair came back to the captain still goes behind the batch it was built on.
  it("reads which open batch version a change's branch builds on, fetching a branch this clone does not hold yet", async () => {
    const at = host();
    const { first, rebuilt, count } = await openBatch(at);
    const ask = (entry: BatchChange) =>
      batchVersionIn({
        repoDir: at.home,
        branch: entry.branch,
        head: entry.head,
        defaultBranch: "main",
        versions: ["0".repeat(40), first.head],
      });
    expect(await ask(rebuilt)).toBe(first.head);
    expect(await ask(count)).toBeUndefined();
    expect(await ask({ ...rebuilt, head: "1".repeat(40) })).toBeNull();
  });

  it("uses only unmerged rebuilt-on versions after a batch reaches the default branch (INF-10709)", async () => {
    const at = host();
    const { first, rebuilt } = await openBatch(at);
    const newer = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      onto: first.head,
      changes: [rebuilt],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: newer.head, expected: first.head });
    run(at.work, "push", "origin", `${first.head}:refs/heads/main`);
    mainMoves(at);
    const latest = change(at, { ...EXPORT, from: `origin/${BATCH}` });
    const ask = (versions: string[]) =>
      batchVersionIn({
        repoDir: at.home,
        defaultBranch: "main",
        branch: latest.branch,
        head: latest.head,
        versions,
      });

    const candidates: { versions: string[]; unmerged?: string }[] = [
      { versions: [first.head] },
      { versions: [] },
      { versions: [newer.head], unmerged: newer.head },
      { versions: [first.head, newer.head], unmerged: newer.head },
      { versions: [newer.head, first.head], unmerged: newer.head },
    ];
    for (const { versions, unmerged } of candidates) expect(await ask(versions)).toBe(unmerged);

    run(at.work, "checkout", "--quiet", "main");
    run(at.work, "merge", "--no-edit", `origin/${BATCH}`);
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    for (const { versions } of candidates) expect(await ask(versions)).toBeUndefined();
  });

  it("carries only the task's edit when a kept mark points to a merged batch (INF-10709)", async () => {
    const at = host();
    const { first, rows } = await openBatch(at);
    run(at.work, "push", "origin", `${first.head}:refs/heads/main`);
    mainMoves(at);
    const docs = change(at, {
      taskId: "task-docs",
      title: "docs: explain the meter",
      approvedAt: 1_000,
      files: { "README.md": "# Meter\n\nReports show totals and zones.\n" },
    });
    const parser = {
      ...change(at, { ...PARSER, approvedAt: 2_000 }),
      onBatch: { head: first.head, members: [{ taskId: rows.taskId, head: rows.head }] },
    };
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [docs, parser],
      mergedWith: (taskId) => (taskId === rows.taskId ? rows.head : undefined),
      at: AT,
    });
    expect(result.leftOut).toEqual([]);
    expect(run(at.home, "diff", "--name-only", `${result.head}^`, result.head)).toBe(
      "src/parser.ts",
    );
  });

  it("tells a change waiting in line that clashes with the open batch's version, and not one that combines", async () => {
    const at = host();
    const rows = change(at, ROWS);
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rows],
      at: AT,
    });
    const count = change(at, { ...COUNT, approvedAt: 3_000 });
    const exported = change(at, EXPORT);

    const ask = (entry: BatchChange) =>
      clashesWithBatch({
        repoDir: at.home,
        branch: entry.branch,
        head: entry.head,
        batch: batch.head,
      });

    expect(await ask(count)).toBe(true);
    expect(await ask(exported)).toBe(false);
    // A batch version this clone does not hold cannot be told here.
    expect(
      await clashesWithBatch({
        repoDir: at.home,
        branch: count.branch,
        head: count.head,
        batch: "0".repeat(40),
      }),
    ).toBeUndefined();
  });

  it("is left out of the batch for its clash, then joins right behind that batch's change as its own difference when the batch is combined again", async () => {
    const at = host();
    const { rows, count, first, rebuilt } = await openBatch(at);
    expect(first.leftOut).toEqual([
      {
        change: count,
        reason: LEFT_OUT_WORDS.ahead(ROWS.title),
        ahead: "task-rows",
        clash: true,
      },
    ]);
    mainMoves(at);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rows, rebuilt],
      at: AT + 60_000,
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual(["task-rows", "task-count"]);
    const [rowsCommit, countCommit] = result.members.map((member) => member.commit) as [
      string,
      string,
    ];
    // Its commit sits on the re-made rows commit and carries only its own row.
    expect(run(at.home, "rev-list", "--parents", "-n", "1", countCommit)).toBe(
      `${countCommit} ${rowsCommit}`,
    );
    expect(run(at.home, "diff", "--name-only", rowsCommit, countCommit)).toBe("src/report.ts");
    expect(run(at.home, "show", `${result.head}:src/report.ts`)).toBe(
      "export const rows = ['date', 'total', 'zone', 'count'];",
    );
    expect(run(at.home, "show", `${result.head}:README.md`)).toBe("# Meter");
    expect(run(at.home, "log", "-1", "--format=%s", countCommit)).toBe(COUNT.title);
  });

  it("goes as its own difference once the batch merged by a rebase, where merged the ordinary way it clashes", async () => {
    const at = host();
    const { rows, first, rebuilt } = await openBatch(at);
    // The batch merges by a rebase onto a default branch that moved: its commit is written again.
    mainMoves(at);
    run(at.work, "checkout", "--quiet", "-B", "rebased", `origin/${BATCH}`);
    run(at.work, "rebase", "--quiet", "main");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    expect(run(at.work, "rev-parse", "HEAD")).not.toBe(first.head);

    const ordinary = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [{ ...rebuilt, onBatch: undefined }],
      at: AT + 120_000,
    });
    expect(ordinary.members).toEqual([]);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rebuilt],
      at: AT + 120_000,
      mergedWith: (taskId) => (taskId === rows.taskId ? rows.head : undefined),
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual(["task-count"]);
    expect(run(at.home, "diff", "--name-only", result.base, result.head)).toBe("src/report.ts");
    expect(run(at.home, "show", `${result.head}:src/report.ts`)).toBe(
      "export const rows = ['date', 'total', 'zone', 'count'];",
    );
  });

  // Intent: INF-10199's fix 1, which the captain picked: a rebuilt change whose batch lost a
  // change it carried goes onto the batch's new version by itself when its own difference still
  // combines, without the work that left, and its crewmate rebuilds only on a real clash.
  it("goes alone as its own difference once a change it was built on left the batch, without that change's work", async () => {
    const at = host();
    const rows = change(at, ROWS);
    const exported = change(at, EXPORT);
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rows, exported],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: first.head, expected: null });
    const rebuilt: BatchChange = {
      ...change(at, {
        ...COUNT,
        files: { "src/count.ts": "export const count = (rows: string[]) => rows.length;\n" },
        from: `origin/${BATCH}`,
      }),
      onBatch: {
        head: first.head,
        members: [
          { taskId: rows.taskId, head: rows.head },
          { taskId: exported.taskId, head: exported.head },
        ],
      },
    };

    // The export change left the batch: the batch now carries the rows change alone.
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [rows, rebuilt],
      at: AT + 60_000,
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual(["task-rows", "task-count"]);
    const countCommit = result.members[1]?.commit as string;
    expect(run(at.home, "diff", "--name-only", `${countCommit}^`, countCommit)).toBe(
      "src/count.ts",
    );
    expect(run(at.home, "ls-tree", "-r", "--name-only", result.head)).not.toContain(
      "src/export.ts",
    );
    expect(run(at.home, "show", `${result.head}:src/report.ts`)).toBe(
      "export const rows = ['date', 'total', 'zone'];",
    );
  });

  // The careful review's finding on INF-10199's fix 1: carrying a change whose batch version lost
  // a change must not carry a later part onto a newer version of the part under it, which
  // docs/forge.md ("Following the part under it") holds to the version it was built on.
  it("holds a part rebuilt on a batch to the version of the part under it that batch carried, once that part moved", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: first.head, expected: null });
    const panel: BatchChange = {
      ...change(at, {
        taskId: "task-panel",
        title: "feat(parser): show parsed dates in the panel",
        files: { "src/panel.ts": "export const panel = 'dates';\n" },
        from: `origin/${BATCH}`,
        approvedAt: 3_000,
      }),
      after: PARSER.taskId,
      onBatch: { head: first.head, members: [{ taskId: parser.taskId, head: parser.head }] },
    };
    const newer = change(at, {
      ...PARSER,
      files: { "src/parser.ts": "export const parse = (text: string) => new Date(text.trim());\n" },
    });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [newer, panel],
      at: AT + 60_000,
    });

    expect(result.members.map((member) => member.taskId)).toEqual([PARSER.taskId]);
    expect(result.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.behindBase(newer.head), behind: true },
    ]);
  });

  // The careful review's finding on INF-10199's fix 1: the waiting-line probe reads a rebuilt
  // change's own difference from its batch version, as the combine carries it.
  it("reads a rebuilt change's own difference from its batch version against the open batch's new version", async () => {
    const carried = host();
    const rows = change(carried, ROWS);
    const exported = change(carried, EXPORT);
    const first = await combine({
      repoDir: carried.home,
      defaultBranch: "main",
      changes: [rows, exported],
      at: AT,
    });
    await pushBatch({ repoDir: carried.home, branch: BATCH, head: first.head, expected: null });
    const alone = change(carried, {
      ...COUNT,
      files: { "src/count.ts": "export const count = (rows: string[]) => rows.length;\n" },
      from: `origin/${BATCH}`,
    });
    const withoutExport = await combine({
      repoDir: carried.home,
      defaultBranch: "main",
      changes: [rows],
      at: AT + 60_000,
    });
    expect(
      await clashesWithBatch({
        repoDir: carried.home,
        branch: alone.branch,
        head: alone.head,
        batch: withoutExport.head,
        onBatch: first.head,
      }),
    ).toBe(false);

    const clashing = host();
    const { first: rowsBatch, rebuilt } = await openBatch(clashing);
    const withoutRows = await combine({
      repoDir: clashing.home,
      defaultBranch: "main",
      changes: [change(clashing, EXPORT)],
      at: AT + 60_000,
    });
    expect(
      await clashesWithBatch({
        repoDir: clashing.home,
        branch: rebuilt.branch,
        head: rebuilt.head,
        batch: withoutRows.head,
        onBatch: rowsBatch.head,
      }),
    ).toBe(true);
  });

  it("is left out, never carried with work that is not approved, once a change it was built on is neither ahead of it nor merged and its own difference clashes without it", async () => {
    const at = host();
    const { rebuilt } = await openBatch(at);
    const exported = change(at, EXPORT);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [exported, rebuilt],
      at: AT + 60_000,
    });

    expect(result.members.map((member) => member.taskId)).toEqual(["task-export"]);
    expect(result.leftOut).toEqual([
      {
        change: rebuilt,
        reason: LEFT_OUT_WORDS.batchChanged(rebuilt.onBatch?.head as string),
        clash: true,
      },
    ]);
    expect(run(at.home, "show", `${result.head}:src/report.ts`)).toBe(
      "export const rows = ['date', 'total'];",
    );
  });

  it("is left out when the change it was built on is ahead of it at another version", async () => {
    const at = host();
    const { rows, rebuilt } = await openBatch(at);
    const newer = change(at, {
      ...ROWS,
      files: { "src/report.ts": "export const rows = ['date', 'total', 'zone', 'tz'];\n" },
    });
    expect(newer.head).not.toBe(rows.head);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [newer, rebuilt],
      at: AT + 60_000,
    });

    expect(result.members.map((member) => member.taskId)).toEqual(["task-rows"]);
    expect(result.leftOut.map((entry) => entry.reason)).toEqual([
      LEFT_OUT_WORDS.batchChanged(rebuilt.onBatch?.head as string),
    ]);
  });
});

describe("pushing the batch branch the app owns", () => {
  it("pushes a new branch, then the next version over the one it pushed", async () => {
    const at = host();
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: first.head,
      expected: null,
    });
    expect(run(at.bare, "rev-parse", "infinitary-batch/7c41")).toBe(first.head);

    const second = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, EXPORT)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: second.head,
      expected: first.head,
    });
    expect(run(at.bare, "rev-parse", "infinitary-batch/7c41")).toBe(second.head);
  });

  it("refuses a branch someone else moved, and never overwrites it", async () => {
    const at = host();
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: first.head,
      expected: null,
    });
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "by-hand", "origin/infinitary-batch/7c41");
    write(at.work, "NOTES.md", "a note\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: a note by hand");
    run(at.work, "push", "origin", "HEAD:refs/heads/infinitary-batch/7c41");
    const byHand = run(at.work, "rev-parse", "HEAD");

    const second = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, EXPORT)],
      at: AT,
    });
    await expect(
      pushBatch({
        repoDir: at.home,
        branch: "infinitary-batch/7c41",
        head: second.head,
        expected: first.head,
      }),
    ).rejects.toThrow();
    expect(run(at.bare, "rev-parse", "infinitary-batch/7c41")).toBe(byHand);
  });
});

describe("each member's own commit on the default branch after its batch merged", () => {
  async function pushed(at: Host) {
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER), change(at, EXPORT)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: result.head,
      expected: null,
    });
    return result;
  }

  it("is the batch's own commit where the merge kept them, as a merge commit does", async () => {
    const at = host();
    const result = await pushed(at);
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    run(at.work, "merge", "--no-ff", "-m", "Merge the batch", "origin/infinitary-batch/7c41");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: run(at.work, "rev-parse", "HEAD"),
    });

    expect([...landed]).toEqual(result.members.map((member) => [member.taskId, member.commit]));
  });

  it("is the commit a rebase merge wrote for it, read in the batch's order by its title", async () => {
    const at = host();
    const result = await pushed(at);
    // The default branch moved, so the host's rebase merge writes new commits.
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/infinitary-batch/7c41");
    run(at.work, "rebase", "--quiet", "main");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const tip = run(at.work, "rev-parse", "HEAD");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: tip,
    });

    expect(landed.get("task-export")).toBe(tip);
    expect(landed.get("task-parser")).toBe(run(at.work, "rev-parse", "HEAD~1"));
    expect(landed.get("task-parser")).not.toBe(result.members[0]?.commit);
    expect(run(at.work, "log", "-1", "--format=%s", landed.get("task-parser") as string)).toBe(
      PARSER.title,
    );
  });

  // INF-5186 piece 5: Bitbucket's rebase merge (`rebase_merge`) writes the
  // batch's commits again on the default branch and then a merge commit over
  // them, so they sit under that commit's second parent.
  it("is the commit a rebase merge wrote for it under the merge commit it ended in", async () => {
    const at = host();
    const result = await pushed(at);
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/infinitary-batch/7c41");
    run(at.work, "rebase", "--quiet", "main");
    const rebased = run(at.work, "rev-parse", "HEAD");
    run(at.work, "checkout", "--quiet", "main");
    run(at.work, "merge", "--quiet", "--no-ff", "-m", "Merged in infinitary-batch/7c41", "rebased");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const mergeCommit = run(at.work, "rev-parse", "HEAD");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: mergeCommit,
    });

    expect(landed.get("task-export")).toBe(rebased);
    expect(landed.get("task-parser")).toBe(run(at.work, "rev-parse", `${rebased}~1`));
    expect(landed.get("task-parser")).not.toBe(result.members[0]?.commit);
  });

  // The captain's pick on INF-7343's plan, "Keep the batch's commit as written, for every
  // one-change batch": a batch of one goes in by a rebase merge whose merge commit carries
  // the change's own title, and the change's receipt still names its rebased commit.
  it("is the rebased commit, never the merge commit that carries the change's own title", async () => {
    const at = host();
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: result.head,
      expected: null,
    });
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/infinitary-batch/7c41");
    run(at.work, "rebase", "--quiet", "main");
    const rebased = run(at.work, "rev-parse", "HEAD");
    run(at.work, "checkout", "--quiet", "main");
    run(at.work, "merge", "--quiet", "--no-ff", "-m", PARSER.title, "rebased");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const mergeCommit = run(at.work, "rev-parse", "HEAD");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: mergeCommit,
    });

    expect(landed.get("task-parser")).toBe(rebased);
  });

  it("names no commit when the default branch does not hold the batch", async () => {
    const at = host();
    const result = await pushed(at);

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
    });

    expect([...landed.values()]).toEqual([undefined, undefined]);
  });
});

// Intent: the captain's pick in the daily velocity review, "Have each batch regenerate the
// phone's generated files itself, as its own commit, before its checks run": the project's
// own checks push one commit of generated files on the batch, and the app takes it as the
// batch's version only when it builds on the batch's version and changes nothing but files
// the project marks generated; every other commit is combined over, as before.
describe("a commit of generated files the project's own checks pushed on the batch", () => {
  const BATCH = "infinitary-batch/7c41";
  const GENERATED = "chore(phone): regenerate the phone's generated files in the batch";

  /** The project marks its phone files generated, and a batch of one is pushed. */
  async function batch(at: Host) {
    write(at.work, ".gitattributes", "ios/**/*.generated.* linguist-generated\n");
    write(at.work, "ios/App/Words.generated.swift", "let words = 1\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "chore: mark the phone files generated");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER), change(at, EXPORT)],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: result.head, expected: null });
    return result;
  }

  /** The checks' push: one commit on the batch's branch writing `files`, as their machine's name. */
  function checksPush(at: Host, files: Record<string, string>, from = `origin/${BATCH}`): string {
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "regenerated", from);
    for (const [path, text] of Object.entries(files)) write(at.work, path, text);
    run(at.work, "add", "-A");
    run(
      at.work,
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=github-actions[bot]@users.noreply.github.com",
      "commit",
      "-m",
      GENERATED,
      "-m",
      "Batch-regenerated: phone",
    );
    run(at.work, "push", "--force", "origin", `HEAD:refs/heads/${BATCH}`);
    return run(at.work, "rev-parse", "HEAD");
  }

  it("writes it again on the batch's version with the same files, author and words", async () => {
    const at = host();
    const result = await batch(at);
    const pushed = checksPush(at, { "ios/App/Words.generated.swift": "let words = 2\n" });

    const written = await generatedOnTop({
      repoDir: at.home,
      branch: BATCH,
      head: result.head,
      pushed,
      at: AT + 60_000,
    });

    expect(written).toBeDefined();
    expect(written).not.toBe(pushed);
    expect(run(at.home, "rev-parse", `${written}^`)).toBe(result.head);
    expect(run(at.home, "rev-parse", `${written}^{tree}`)).toBe(
      run(at.home, "rev-parse", `${pushed}^{tree}`),
    );
    expect(run(at.home, "log", "-1", "--format=%an%n%B", written as string)).toBe(
      `github-actions[bot]\n${GENERATED}\n\nBatch-regenerated: phone`,
    );
    // Nothing of the folder at home moved.
    expect(run(at.home, "status", "--porcelain")).toBe("");

    // The app's push of it over the checks' commit lands on the branch.
    await pushBatch({ repoDir: at.home, branch: BATCH, head: written as string, expected: pushed });
    expect(run(at.bare, "rev-parse", BATCH)).toBe(written);
  });

  it("answers nothing for a commit that changes a file the project does not mark generated", async () => {
    const at = host();
    const result = await batch(at);
    const pushed = checksPush(at, {
      "ios/App/Words.generated.swift": "let words = 2\n",
      "src/parser.ts": "export const parse = () => null;\n",
    });

    expect(
      await generatedOnTop({ repoDir: at.home, branch: BATCH, head: result.head, pushed, at: AT }),
    ).toBeUndefined();
  });

  it("answers nothing for a commit that marks a file generated in the same commit", async () => {
    const at = host();
    const result = await batch(at);
    const pushed = checksPush(at, {
      ".gitattributes": "* linguist-generated\n",
      "src/parser.ts": "export const parse = () => null;\n",
    });

    expect(
      await generatedOnTop({ repoDir: at.home, branch: BATCH, head: result.head, pushed, at: AT }),
    ).toBeUndefined();
  });

  it("answers nothing for generated files that do not build on the batch's own version", async () => {
    const at = host();
    const result = await batch(at);
    // Built on the change before the last, not on the batch's version.
    const pushed = checksPush(
      at,
      { "ios/App/Words.generated.swift": "let words = 2\n" },
      `origin/${BATCH}~1`,
    );

    expect(
      await generatedOnTop({ repoDir: at.home, branch: BATCH, head: result.head, pushed, at: AT }),
    ).toBeUndefined();
  });

  it("answers nothing when the branch is no longer at the version just read", async () => {
    const at = host();
    const result = await batch(at);
    const pushed = checksPush(at, { "ios/App/Words.generated.swift": "let words = 2\n" });
    checksPush(at, { "ios/App/Words.generated.swift": "let words = 3\n" });

    expect(
      await generatedOnTop({ repoDir: at.home, branch: BATCH, head: result.head, pushed, at: AT }),
    ).toBeUndefined();
  });

  it("names each member's own commit after a rebase merge that kept the generated commit on top", async () => {
    const at = host();
    const result = await batch(at);
    const pushed = checksPush(at, { "ios/App/Words.generated.swift": "let words = 2\n" });
    const written = (await generatedOnTop({
      repoDir: at.home,
      branch: BATCH,
      head: result.head,
      pushed,
      at: AT,
    })) as string;
    await pushBatch({ repoDir: at.home, branch: BATCH, head: written, expected: pushed });
    // The default branch moved, so the host's rebase merge writes new commits.
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, "README.md", "# Meter\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "docs: add a readme");
    run(at.work, "checkout", "--quiet", "-B", "rebased", `origin/${BATCH}`);
    run(at.work, "rebase", "--quiet", "main");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const tip = run(at.work, "rev-parse", "HEAD");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: tip,
      generated: written,
    });

    expect(landed.get("task-export")).toBe(run(at.work, "rev-parse", "HEAD~1"));
    expect(landed.get("task-parser")).toBe(run(at.work, "rev-parse", "HEAD~2"));
  });

  it("names a batch of one's squash commit, which folded the generated commit in", async () => {
    const at = host();
    write(at.work, ".gitattributes", "ios/**/*.generated.* linguist-generated\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "chore: mark the phone files generated");
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: result.head, expected: null });
    const pushed = checksPush(at, { "ios/App/Words.generated.swift": "let words = 2\n" });
    const written = (await generatedOnTop({
      repoDir: at.home,
      branch: BATCH,
      head: result.head,
      pushed,
      at: AT,
    })) as string;
    await pushBatch({ repoDir: at.home, branch: BATCH, head: written, expected: pushed });
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    run(at.work, "merge", "--squash", "--quiet", written);
    run(at.work, "commit", "--quiet", "-m", PARSER.title);
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    const tip = run(at.work, "rev-parse", "HEAD");

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      merged: tip,
      generated: written,
    });

    expect([...landed]).toEqual([["task-parser", tip]]);
  });
});

// Intent: the independent review's finding on this change, a bug being fixed: every writer
// of a project's batch waits behind its fetches and pushes, so a remote that stops
// answering has to end the call, and a change is never left out for a slow remote.
describe("a place the project lives that stops answering", () => {
  it("ends the combine at the time limit, and leaves out no change whose branch it could not read in time", async () => {
    const at = host();
    const approved = change(at, PARSER);
    // The default branch is read; the change's own branch never answers.
    const gaveUp = goesSilent(at, 1);

    await expect(
      combine({
        repoDir: at.home,
        defaultBranch: "main",
        changes: [approved],
        at: AT,
        timeoutMs: SOON,
      }),
    ).rejects.toMatchObject({ killed: true });
    expect(gaveUp()).toBe(false);
  });

  it("ends the combine too when the branch a stacked change builds on never answers", async () => {
    const at = host();
    const parser = change(at, PARSER);
    const stacked: BatchChange = {
      ...change(at, {
        taskId: "task-zones",
        title: "feat(parser): name the time zone in errors",
        files: { "src/zones.ts": "export const zone = 'UTC';\n" },
        from: parser.head,
        approvedAt: 3_000,
      }),
      base: parser.branch,
    };
    // The default branch and the change's own branch are read; the branch it builds on never answers.
    const gaveUp = goesSilent(at, 2);

    await expect(
      combine({
        repoDir: at.home,
        defaultBranch: "main",
        changes: [stacked],
        at: AT,
        timeoutMs: SOON,
      }),
    ).rejects.toMatchObject({ killed: true });
    expect(gaveUp()).toBe(false);
  });

  it("ends the push of the batch branch at the time limit", async () => {
    const at = host();
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    const gaveUp = goesSilent(at, 0);

    await expect(
      pushBatch({
        repoDir: at.home,
        branch: "infinitary-batch/7c41",
        head: result.head,
        expected: null,
        timeoutMs: SOON,
      }),
    ).rejects.toMatchObject({ killed: true });
    expect(gaveUp()).toBe(false);
    expect(run(at.bare, "branch", "--list", "infinitary-batch/*")).toBe("");
  });

  it("names no merged commit it could not read in time", async () => {
    const at = host();
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [change(at, PARSER)],
      at: AT,
    });
    await pushBatch({
      repoDir: at.home,
      branch: "infinitary-batch/7c41",
      head: result.head,
      expected: null,
    });
    // The batch merged keeping its commit, which an answering host would name.
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "push", "origin", "origin/infinitary-batch/7c41:refs/heads/main");
    const gaveUp = goesSilent(at, 0);

    const landed = await landedCommits({
      repoDir: at.home,
      defaultBranch: "main",
      members: result.members,
      timeoutMs: SOON,
    });

    expect([...landed.values()]).toEqual([undefined]);
    expect(gaveUp()).toBe(false);
  });
});
