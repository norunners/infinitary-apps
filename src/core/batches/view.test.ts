import { type BatchRecord, type BatchTrial, FINISHED_BATCH_KEPT_MS } from "@shared/batches";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import { describe, expect, it } from "vitest";
import { LEFT_OUT_WORDS } from "./combine";
import { type BatchesViewSources, batchesView } from "./view";

// Intent: the captain's approved plan for the Batches panel: `batches.list` gives each project
// on batched pull requests its line, open batch, changes left out and the batches that ended
// in the last day, each task by its key, so the panel can show them in the focused project.

const NOW = 50_000_000;
const METER: RepoView = {
  id: "repo-meter",
  name: "meter",
  path: "/projects/meter",
  setupKind: "clone",
  kind: "project",
  origin: "https://github.com/acme/meter.git",
  host: { kind: "github", name: "github.com" },
  delivery: "queue-pr",
  autonomy: false,
  rigor: "standard",
  runsOn: AUTOMATIC_COMPUTER,
};
const TASKS: Record<string, { key: string; title: string }> = {
  "t-parser": { key: "MTR-12", title: "Read dates with a time zone" },
  "t-export": { key: "MTR-14", title: "Add a CSV export" },
  "t-legend": { key: "MTR-15", title: "Keep the legend inside the chart" },
  "t-repair": { key: "MTR-19", title: "Repair the held batch" },
};
const HEAD = "1111111111111111111111111111111111111111";

function sources(
  repos: RepoView[],
  next: Pick<BatchesViewSources, "approval" | "review"> = {
    approval: () => undefined,
    review: () => undefined,
  },
): BatchesViewSources {
  return {
    ...next,
    repos,
    projectOf: () => "project-acme",
    place: () => "GitHub",
    reading: () => ({
      head: HEAD,
      at: NOW - 60_000,
      passed: 3,
      failed: 1,
      running: 0,
      failedNames: ["lint"],
    }),
    task: (taskId) => TASKS[taskId],
    now: NOW,
  };
}

const RECORD: BatchRecord = {
  line: [
    {
      taskId: "t-legend",
      branch: "inf/legend",
      head: "3333333333333333333333333333333333333333",
      title: "fix(chart): keep the legend inside the chart",
      body: "",
      at: NOW - 120_000,
      after: "t-export",
    },
  ],
  open: {
    branch: "infinitary-batch/7c41",
    base: "0000000000000000000000000000000000000000",
    head: HEAD,
    since: NOW - 3_000_000,
    number: 31,
    url: "https://github.com/acme/meter/pull/31",
    members: [
      {
        taskId: "t-parser",
        branch: "inf/parser",
        head: "4444444444444444444444444444444444444444",
        title: "fix(parser): read dates with a time zone",
        body: "",
        at: 1_000,
        commit: "5555555555555555555555555555555555555555",
      },
    ],
    hold: { reason: "checks", head: HEAD, checks: ["lint"], at: NOW - 240_000 },
    holds: 1,
  },
  receipts: [],
  leftOut: [{ taskId: "t-export", head: "6666", reason: "it no longer combines", at: NOW }],
  finished: [
    {
      number: 29,
      formed: NOW - FINISHED_BATCH_KEPT_MS - 9_000_000,
      ended: NOW - FINISHED_BATCH_KEPT_MS - 1,
      outcome: "merged",
      members: [{ taskId: "t-parser", title: "an old batch" }],
      holds: 0,
    },
    {
      number: 30,
      url: "https://github.com/acme/meter/pull/30",
      formed: NOW - 9_000_000,
      ended: NOW - 6_000_000,
      outcome: "merged",
      members: [{ taskId: "t-export", title: "feat(export): add a CSV export" }],
      holds: 2,
    },
  ],
};

describe("batches.list", () => {
  it("gives a batched project its line, open batch, left-out changes and last day, each task by its key", () => {
    const [repo] = batchesView(sources([{ ...METER, batch: RECORD }])).repos;
    expect(repo).toMatchObject({
      repoId: "repo-meter",
      name: "meter",
      projectId: "project-acme",
      place: "GitHub",
      line: [{ taskId: "t-legend", key: "MTR-15", afterKey: "MTR-14", fix: false }],
      open: {
        number: 31,
        members: [{ taskId: "t-parser", key: "MTR-12" }],
        hold: { reason: "checks", checks: ["lint"], at: NOW - 240_000, detail: null },
        queued: false,
        stale: false,
        checks: { passed: 3, failed: 1, failedNames: ["lint"] },
      },
      leftOut: [{ taskId: "t-export", key: "MTR-14", reason: "it no longer combines" }],
    });
    // The batch that ended more than a day ago is left out.
    expect(repo?.finished).toEqual([
      {
        number: 30,
        url: "https://github.com/acme/meter/pull/30",
        formed: NOW - 9_000_000,
        ended: NOW - 6_000_000,
        outcome: "merged",
        holds: 2,
        members: [{ taskId: "t-export", key: "MTR-14", title: "feat(export): add a CSV export" }],
      },
    ]);
  });

  // Intent: INF-9159's captain ask to update the Batches panel: expose per-change waiting-line
  // practice state and held-snapshot practice status cleanly on `batches.list`.
  it("reports waiting-line practice results and held-snapshot status", () => {
    const [repo] = batchesView({
      ...sources([{ ...METER, batch: RECORD }]),
      practice: () => ({
        onto: HEAD,
        held: true,
        entries: [
          {
            taskId: "t-legend",
            head: RECORD.line[0]?.head ?? "",
            state: "rebuilding",
            ahead: "t-export",
          },
        ],
      }),
    }).repos;
    expect(repo?.practiceOnHeld).toBe(true);
    expect(repo?.line[0]).toMatchObject({
      taskId: "t-legend",
      practice: "rebuilding",
      practiceAheadKey: "MTR-14",
    });
  });

  // Intent: the captain's ask "why is that one not checked?" (INF-11415's answer): a waiting
  // change practice skipped for the change it is built on names that change by its key, with no
  // practice result of its own, so an older panel still counts it as not checked yet.
  it("names the change a waiting change waits for when practice skipped it for that change", () => {
    const [repo] = batchesView({
      ...sources([{ ...METER, batch: RECORD }]),
      practice: () => ({
        onto: HEAD,
        held: false,
        entries: [
          {
            taskId: "t-legend",
            head: RECORD.line[0]?.head ?? "",
            state: "waiting-base",
            ahead: "t-export",
          },
        ],
      }),
    }).repos;
    const [legend] = repo?.line ?? [];
    expect(legend).toMatchObject({ taskId: "t-legend", practiceWaitsKey: "MTR-14" });
    expect(legend).not.toHaveProperty("practice");
    expect(legend).not.toHaveProperty("practiceAheadKey");
  });

  // Intent: the captain's ask (INF-11973), "usually the waiting batch should show how many
  // fits": while the held batch ahead is stale, the line shows its count on the early run with
  // the batch's fix, or says each change waits for that batch when no early run stands.
  describe("while the open batch is stale", () => {
    const open = RECORD.open as NonNullable<BatchRecord["open"]>;
    const fix = {
      taskId: "t-repair",
      branch: "inf/repair",
      head: "7777777777777777777777777777777777777777",
      title: "fix(build): repair the held batch",
      body: "",
      at: 2_000,
      commit: "8888888888888888888888888888888888888888",
    };
    const trial: BatchTrial = {
      task: fix.taskId,
      version: fix.head,
      head: fix.commit,
      base: open.base,
      members: [...open.members, fix],
      at: NOW - 60_000,
    };
    const stale: BatchRecord = { ...RECORD, open: { ...open, stale: true } };
    const withRun: BatchRecord = {
      ...stale,
      repairSet: {
        held: [HEAD],
        members: open.members.map(({ taskId, head }) => ({ taskId, head })),
        sentBack: [],
        fixes: [{ taskId: fix.taskId, trial }],
      },
    };
    const legendHead = RECORD.line[0]?.head ?? "";

    it("marks a reading on the early run and a change that clashes there", () => {
      const [repo] = batchesView({
        ...sources([{ ...METER, batch: withRun }]),
        practice: () => ({
          onto: trial.head,
          held: false,
          trial: true,
          entries: [{ taskId: "t-legend", head: legendHead, state: "clashes" }],
        }),
      }).repos;
      expect(repo?.practiceOnTrial).toBe(true);
      expect(repo).not.toHaveProperty("practiceOnHeld");
      const [legend] = repo?.line ?? [];
      expect(legend).toMatchObject({ taskId: "t-legend", practiceClashes: true });
      expect(legend).not.toHaveProperty("practice");
      expect(legend).not.toHaveProperty("practiceWaitsBatch");
    });

    it("says each change waits for the batch ahead when no early run stands", () => {
      const [repo] = batchesView(sources([{ ...METER, batch: stale }])).repos;
      expect(repo?.line[0]).toMatchObject({ taskId: "t-legend", practiceWaitsBatch: true });
    });

    it("leaves a change not checked yet while an early run stands with no reading on it yet", () => {
      const [repo] = batchesView(sources([{ ...METER, batch: withRun }])).repos;
      expect(repo?.line[0]).not.toHaveProperty("practiceWaitsBatch");
      expect(repo?.line[0]).not.toHaveProperty("practice");
    });
  });

  // Intent: INF-6147's accepted plan, piece 1, with the captain's answer to its review (let the
  // first rebuild stand): a version told to rebuild while in line, whose batch merged first,
  // waits in no batch, so the panel lists it as left out with why and what it waits for.
  it("lists a version waiting for its rebuild on a batch that merged as left out, not in line", () => {
    const on = "4444444444444444444444444444444444444444";
    const record: BatchRecord = {
      ...RECORD,
      open: undefined,
      leftOut: [],
      rebuilds: [
        {
          taskId: "t-legend",
          head: RECORD.line[0]?.head as string,
          on,
          branch: "infinitary-batch/7c41",
          members: [{ taskId: "t-parser", head: HEAD }],
          at: NOW - 60_000,
          merged: true,
        },
      ],
    };
    const [repo] = batchesView(sources([{ ...METER, batch: record }])).repos;
    expect(repo?.line).toEqual([]);
    expect(repo?.leftOut).toEqual([
      {
        taskId: "t-legend",
        key: "MTR-15",
        title: "fix(chart): keep the legend inside the chart",
        reason: LEFT_OUT_WORDS.batchMerged(on),
        aheadKey: null,
        review: null,
        rejoins: false,
        alone: false,
      },
    ]);
  });

  // Intent: INF-7728's approved plan, the captain's ask that each left-out row say "what are we
  // doing about each of these rows": a left-out change carries the open review of its task,
  // whether its kept approval carries to a newer version whose checks run, and whether it
  // merges alone, read from the app's own records.
  it("gives each left-out change its open review, a kept approval carried to a newer version, and alone", () => {
    const rebuilt = "7777777777777777777777777777777777777777";
    const record: BatchRecord = {
      ...RECORD,
      open: undefined,
      leftOut: [
        { taskId: "t-export", head: "6666", reason: LEFT_OUT_WORDS.conflict, at: NOW },
        { taskId: "t-legend", head: "3333", reason: LEFT_OUT_WORDS.moved, at: NOW },
        {
          taskId: "t-parser",
          head: "4444",
          reason: LEFT_OUT_WORDS.outsideNoMergeCommit,
          at: NOW,
          alone: true,
        },
      ],
    };
    const approvals: Record<string, { head: string; waits: string | null }> = {
      // Its crewmate rebuilt it; the approval carries over and the new version's checks run.
      "t-legend": { head: rebuilt, waits: "checks" },
      // The approval still covers the version left out: nothing carries it anywhere.
      "t-parser": { head: "4444", waits: "checks" },
    };
    const [repo] = batchesView(
      sources([{ ...METER, batch: record }], {
        approval: (taskId) => approvals[taskId],
        review: (taskId) => (taskId === "t-export" ? "t-repair" : undefined),
      }),
    ).repos;
    expect(
      repo?.leftOut.map(({ taskId, review, rejoins, alone }) => ({
        taskId,
        review,
        rejoins,
        alone,
      })),
    ).toEqual([
      {
        taskId: "t-export",
        review: { taskId: "t-repair", key: "MTR-19", title: "Repair the held batch" },
        rejoins: false,
        alone: false,
      },
      { taskId: "t-legend", review: null, rejoins: true, alone: false },
      { taskId: "t-parser", review: null, rejoins: false, alone: true },
    ]);
    // A carried approval whose newest run stopped on something other than its checks does not rejoin.
    const [conflicted] = batchesView(
      sources([{ ...METER, batch: record }], {
        approval: (taskId) =>
          taskId === "t-legend" ? { head: rebuilt, waits: "conflict" } : undefined,
        review: () => undefined,
      }),
    ).repos;
    expect(conflicted?.leftOut.find((entry) => entry.taskId === "t-legend")?.rejoins).toBe(false);
  });

  // Intent: the captain's ask that a held batch's actual state be clear: `batches.list` names
  // the hold's repair, whether it waits for that repair's fix, and whether a rerun passed; and
  // INF-9564's approved part 2: the checks that declaration names, and whether a fix joins next.
  it("names a held batch's repair, or a batch of one's own change, with its fix and a passed rerun", () => {
    const open = RECORD.open as NonNullable<BatchRecord["open"]>;
    const one = (record: BatchRecord) =>
      batchesView(sources([{ ...METER, batch: record }])).repos[0]?.open;
    // A held batch of one: its own change's crewmate repairs it.
    expect(one(RECORD)).toMatchObject({
      repair: { taskId: "t-parser", key: "MTR-12", own: true, fixing: false, review: null },
      awaitsFix: false,
      passed: false,
      fixJoins: false,
    });
    expect(one(RECORD)).not.toHaveProperty("passedChecks");
    // A recorded repair that declared the fix, after it sent changes back.
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [{ taskId: "t-repair" }],
          awaits: "t-repair",
        },
        open: { ...open, repair: "t-repair" },
      }),
    ).toMatchObject({
      repair: {
        taskId: "t-repair",
        key: "MTR-19",
        title: "Repair the held batch",
        own: false,
        fixing: true,
      },
      awaitsFix: true,
    });
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [],
          passed: { head: HEAD, checks: ["lint"] },
        },
        open: { ...open, repair: "t-repair" },
      }),
    ).toMatchObject({ passed: true, passedChecks: ["lint"] });
    // A declaration at an earlier version names nothing at this one.
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [],
          passed: { head: "0".repeat(40), checks: ["lint"] },
        },
        open: { ...open, repair: "t-repair" },
      }),
    ).toMatchObject({ passed: false });
    // An approved fix waiting in line joins the held batch at the next pass.
    const fixInLine = {
      taskId: "t-repair",
      branch: "inf/repair",
      head: "7777777777777777777777777777777777777777",
      title: "test(chart): wait for the legend to draw",
      body: "",
      at: NOW - 60_000,
    };
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [{ taskId: "t-repair" }],
        },
        line: [fixInLine],
        open: { ...open, repair: "t-repair" },
      }),
    ).toMatchObject({ fixJoins: true });
    // The open review, or repair assessment, of the repair's task, which the board reads.
    const reviewed = batchesView(
      sources([{ ...METER, batch: { ...RECORD, open: { ...open, repair: "t-repair" } } }], {
        approval: () => undefined,
        review: (taskId) => (taskId === "t-repair" ? "t-review" : undefined),
      }),
    ).repos[0]?.open;
    expect(reviewed?.repair).toMatchObject({ taskId: "t-repair", review: { taskId: "t-review" } });
    // No hold, no repair.
    const { hold: _hold, ...checking } = open;
    expect(one({ ...RECORD, open: { ...checking, repair: "t-repair" } })?.repair).toBeNull();
  });

  // The plan's words for the early run (docs/forge.md, "A held batch"): the panel says the fix is checked before approval.
  it("names the declared fix a held batch's checks run with before approval, until that run fails", () => {
    const fix = {
      taskId: "t-repair",
      branch: "inf/repair",
      head: HEAD,
      title: "Repair",
      body: "",
      at: NOW,
      commit: HEAD,
    };
    const trial = {
      task: "t-repair",
      version: HEAD,
      head: HEAD,
      base: HEAD,
      members: [fix],
      at: NOW,
    };
    const one = (record: BatchRecord) =>
      batchesView(sources([{ ...METER, batch: record }])).repos[0]?.open?.checkingFix;
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [{ taskId: "t-repair", trial }],
        },
      }),
    ).toEqual({
      taskId: "t-repair",
      key: "MTR-19",
      title: "Repair",
    });
    expect(
      one({
        ...RECORD,
        repairSet: {
          held: [HEAD],
          members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
          sentBack: [],
          fixes: [{ taskId: "t-repair", trial: { ...trial, failed: ["lint"] } }],
        },
      }),
    ).toBeNull();
    expect(one(RECORD)).toBeNull();
  });

  // INF-10855's finding, the captain's ask to keep the run with a fix visible once it has a
  // failure: the view names the early run while it stands, with its push time and how it reads.
  it("names the early run with a held batch's fix while it stands, failed or passed, with its push time", () => {
    const fix = {
      taskId: "t-repair",
      branch: "inf/repair",
      head: HEAD,
      title: "Repair",
      body: "",
      at: NOW,
      commit: HEAD,
    };
    const trial = {
      task: "t-repair",
      version: HEAD,
      head: "5555555555555555555555555555555555555555",
      base: HEAD,
      members: [fix],
      at: NOW - 40 * 60_000,
      pushed: NOW - 31 * 60_000,
    };
    const run = (taken: BatchTrial) =>
      batchesView(
        sources([
          {
            ...METER,
            batch: {
              ...RECORD,
              repairSet: {
                held: [HEAD],
                members: [{ taskId: "t-parser", head: "4444444444444444444444444444444444444444" }],
                sentBack: [],
                fixes: [{ taskId: "t-repair", trial: taken }],
              },
            },
          },
        ]),
      ).repos[0]?.open;
    const named = { taskId: "t-repair", key: "MTR-19", title: "Repair" };
    expect(run(trial)?.fixRun).toEqual({ ...named, since: NOW - 31 * 60_000, outcome: "running" });
    const failed = run({ ...trial, failed: ["Browser tests (Linux)"] });
    expect(failed?.fixRun).toEqual({ ...named, since: NOW - 31 * 60_000, outcome: "failed" });
    expect(failed?.checkingFix).toBeNull();
    expect(run({ ...trial, passed: true })?.fixRun?.outcome).toBe("passed");
    // A run saved before its push time was kept counts from when it was taken.
    const { pushed: _pushed, ...unpushed } = trial;
    expect(run(unpushed)?.fixRun?.since).toBe(NOW - 40 * 60_000);
    expect(batchesView(sources([{ ...METER, batch: RECORD }])).repos[0]?.open?.fixRun).toBeNull();
  });

  it("lists a batched project with nothing yet, leaves out one delivered otherwise, and keeps one whose record still holds a batch", () => {
    const direct = { ...METER, id: "repo-site", name: "site", delivery: "direct-pr" as const };
    const ended = { ...direct, id: "repo-docs", name: "docs", batch: RECORD };
    const view = batchesView(sources([METER, direct, ended]));
    expect(view.repos.map((repo) => repo.name)).toEqual(["meter", "docs"]);
    expect(view.repos[0]).toMatchObject({ line: [], open: null, leftOut: [], finished: [] });
  });
});
