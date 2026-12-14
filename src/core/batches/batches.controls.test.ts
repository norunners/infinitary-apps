import { type BatchChange, mergeWait } from "@shared/batches";
import { englishOf } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";
import { BATCH_WORDS } from "./batches";

// Intent: the captain's ask for manual control of their batches - "stop current batch, start the
// waiting batch, hold the waiting batch (past the scheduled gap)" - from the Batches panel and the
// first mate alike, and their answer on Stop: "Close it: changes go back in line, paused". The
// approved plan's done-when list, with a 3-hour gap: Start now forms a batch at once and the gap
// counts from it; Pause holds past the gap and survives a restart; Resume forms at once when the
// gap has passed; Stop closes the pull request, its changes wait paused with their approvals, and
// the last day shows it stopped. The approved plan's part 2: Stop cancels the stopped batch's
// queued or running checks once its pull request reads closed, and a refused cancel is one
// Activity line that never undoes the stop. The project and its host are `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};

const HOUR = 60 * 60 * 1000;

/** A project with a 3-hour gap whose first batch, #31, formed and merged, and LEGEND in line behind it. */
async function gapRunning() {
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  home.approve(PARSER);
  await home.pass();
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  expect(home.place(PARSER)).toMatchObject({ state: "merged" });
  home.approve(LEGEND);
  await home.pass();
  expect(home.record().open).toBeUndefined();
  return home;
}

/** Two approved changes combined and opened as #31, its checks still running. */
async function checking() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  home.host.report([running("build")]);
  await home.pass();
  expect(home.open().hold).toBeUndefined();
  return home;
}

describe("Start now", () => {
  it("forms the waiting batch at once while the gap runs, and the gap counts from it", async () => {
    const home = await gapRunning();
    const before = home.record().formed as number;
    home.advance(HOUR);

    expect(await home.batches.control(REPO, { control: "start-now" })).toBeUndefined();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.members()).toEqual([LEGEND.taskId]);
    const formed = home.record().formed as number;
    expect(formed).toBeGreaterThan(before + HOUR);

    // The next batch waits 3 hours from the one Start now formed.
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    home.approve(EXPORT);
    home.advance(2 * HOUR);
    await home.pass();
    expect(home.record().open).toBeUndefined();
    home.advance(HOUR);
    await home.pass();
    expect(home.open()).toMatchObject({ number: 33 });
  });

  it("is refused while a batch is open, and when nothing waits in line", async () => {
    const home = await checking();
    home.approve(LEGEND);
    expect(await home.batches.control(REPO, { control: "start-now" })).toEqual(
      BATCH_WORDS.startOpen("meter", "#31"),
    );
    expect(home.members()).toEqual([PARSER.taskId, EXPORT.taskId]);

    const empty = setup();
    expect(await empty.batches.control(REPO, { control: "start-now" })).toEqual(
      BATCH_WORDS.startEmpty("meter"),
    );
    expect(empty.record().open).toBeUndefined();
  });

  it("clears a pause as it forms the batch", async () => {
    const home = await gapRunning();
    await home.batches.control(REPO, { control: "pause" });
    expect(await home.batches.control(REPO, { control: "start-now" })).toBeUndefined();
    expect(home.record().paused).toBeUndefined();
    expect(home.members()).toEqual([LEGEND.taskId]);
  });
});

describe("Pause and Resume", () => {
  it("holds the waiting batch past the gap and across a restart, then Resume forms it at once", async () => {
    const home = await gapRunning();
    expect(await home.batches.control(REPO, { control: "pause" })).toBeUndefined();
    const paused = home.record().paused?.at as number;
    expect(paused).toBeGreaterThan(0);
    expect(home.batches.status(REPO, LEGEND.taskId, LEGEND.head)).toEqual({
      kind: "waiting",
      words: "Waiting for the batch check; new batches are paused",
    });
    // The line's tasks are told their batch check changed.
    expect(home.heard.settled.at(-1)).toEqual([LEGEND.taskId]);

    home.advance(4 * HOUR);
    await home.pass();
    await home.restart();
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.record().paused).toEqual({ at: paused });
    // A second pause keeps the first one's time.
    await home.batches.control(REPO, { control: "pause" });
    expect(home.record().paused).toEqual({ at: paused });

    expect(await home.batches.control(REPO, { control: "resume" })).toBeUndefined();
    await home.pass();
    expect(home.record().paused).toBeUndefined();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.members()).toEqual([LEGEND.taskId]);
  });

  it("lets Resume wait for the gap when it has not passed", async () => {
    const home = await gapRunning();
    await home.batches.control(REPO, { control: "pause" });
    await home.batches.control(REPO, { control: "resume" });
    await home.pass();
    expect(home.record().open).toBeUndefined();
    home.advance(3 * HOUR);
    await home.pass();
    expect(home.open()).toMatchObject({ number: 32 });
  });

  it("keeps the paused line out of a batch every member left, and out of the batch that replaces a merge still running", async () => {
    const left = await checking();
    left.approve(LEGEND);
    await left.batches.control(REPO, { control: "pause" });
    // With a batch open, the change waiting in line still says new batches are paused.
    expect(left.batches.status(REPO, LEGEND.taskId, LEGEND.head)).toEqual({
      kind: "waiting",
      words: "Waiting for the batch check; new batches are paused",
    });
    for (const change of [PARSER, EXPORT]) {
      left.approvals.delete(change.taskId);
      await left.batches.withdraw(REPO, change.taskId);
    }
    await left.pass();
    expect(left.record().open).toBeUndefined();
    expect(left.host.pulls.get(31)?.state).toBe("closed");
    expect(left.record().line.map((change) => change.taskId)).toEqual([LEGEND.taskId]);

    const waited = setup();
    waited.host.noVersion = true;
    waited.approve(PARSER);
    waited.approve(EXPORT);
    await waited.pass();
    waited.host.report([passed("build")]);
    waited.host.ready("clean");
    waited.host.unconfirmNext = { task: "31/merge-1" };
    await waited.pass();
    await waited.pass();
    expect(mergeWait(waited.open())).toBeDefined();
    waited.approve(LEGEND);
    await waited.batches.control(REPO, { control: "pause" });
    const { head } = waited.open();
    expect(await waited.batches.answer(REPO, { action: "try-again", head })).toBeUndefined();
    expect(waited.open()).toMatchObject({ number: 32 });
    expect(waited.members()).toEqual([PARSER.taskId, EXPORT.taskId]);
    expect(waited.record().line.map((change) => change.taskId)).toEqual([LEGEND.taskId]);
    expect(waited.record().paused).toBeDefined();
  });

  it("is refused for a project that does not send its changes in batches", async () => {
    const home = setup();
    home.repos.configure(REPO, { delivery: "direct-pr" });
    expect(await home.batches.control(REPO, { control: "pause" })).toEqual(
      BATCH_WORDS.controlNotBatched("meter"),
    );
    expect(home.record().paused).toBeUndefined();
  });
});

describe("Stop", () => {
  it("closes the open batch's pull request, deletes its branch, and puts its changes back first in line, paused, with their approvals", async () => {
    const home = await checking();
    home.approve(LEGEND);
    await home.pass();
    const open = home.open();
    expect(home.host.branches.has(open.branch)).toBe(true);

    expect(await home.batches.control(REPO, { control: "stop", head: open.head })).toBeUndefined();
    expect(home.host.pulls.get(31)?.state).toBe("closed");
    expect(home.host.pulls.get(31)?.merged).toBe(false);
    expect(home.host.branches.has(open.branch)).toBe(false);
    expect(home.record().open).toBeUndefined();
    expect(home.record().line.map((change) => change.taskId)).toEqual([
      PARSER.taskId,
      EXPORT.taskId,
      LEGEND.taskId,
    ]);
    expect(home.record().line.map((change) => change.head)).toEqual([
      PARSER.head,
      EXPORT.head,
      LEGEND.head,
    ]);
    expect(home.approvals.get(PARSER.taskId)).toBe(PARSER.head);
    expect(home.record().paused).toBeDefined();
    expect(home.record().finished).toEqual([
      expect.objectContaining({ number: 31, outcome: "closed", stopped: true }),
    ]);
    expect(home.heard.settled.at(-1)).toEqual([PARSER.taskId, EXPORT.taskId, LEGEND.taskId]);

    // Nothing forms until the captain starts or resumes new batches.
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.host.merges).toEqual([]);
    expect(await home.batches.control(REPO, { control: "start-now" })).toBeUndefined();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.members()).toEqual([PARSER.taskId, EXPORT.taskId, LEGEND.taskId]);
  });

  it("cancels the stopped batch's running checks at its version once its pull request reads closed", async () => {
    const home = await checking();
    const head = home.open().head;
    expect(await home.batches.control(REPO, { control: "stop", head })).toBeUndefined();
    expect(home.host.cancels).toEqual([{ number: 31, head, state: "closed" }]);
    expect(home.heard.notes.filter((note) => note.m === "feedBatchChecksNotCancelled")).toEqual([]);
  });

  it("stands when the host refuses the cancel, with one Activity line saying so", async () => {
    const home = await checking();
    const head = home.open().head;
    home.host.cancelRefusal = "GitHub answered 403 to POST /repos/acme/meter/actions/runs/7/cancel";
    expect(await home.batches.control(REPO, { control: "stop", head })).toBeUndefined();
    expect(home.host.pulls.get(31)?.state).toBe("closed");
    expect(home.record().open).toBeUndefined();
    expect(home.record().line.map((change) => change.taskId)).toEqual([
      PARSER.taskId,
      EXPORT.taskId,
    ]);
    expect(home.record().paused).toBeDefined();
    expect(home.heard.notes.filter((note) => note.m === "feedBatchChecksNotCancelled")).toEqual([
      BATCH_WORDS.checksNotCancelled(
        "meter",
        "#31",
        "GitHub answered 403 to POST /repos/acme/meter/actions/runs/7/cancel",
      ),
    ]);
  });

  it("is refused for a held batch, which is answered by its repair or Try again", async () => {
    const home = await checking();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    const head = home.open().head;
    expect(home.open().hold).toBeDefined();
    expect(await home.batches.control(REPO, { control: "stop", head })).toEqual(
      BATCH_WORDS.stopHeld("#31"),
    );
    expect(home.host.pulls.get(31)?.state).toBe("open");
    expect(home.host.cancels).toEqual([]);
  });

  it("is refused once the batch is in the host's merge queue or its merge was sent", async () => {
    const queued = await checking();
    queued.host.mergeQueue = true;
    queued.host.report([passed("build")]);
    queued.host.ready("clean");
    await queued.pass();
    expect(
      await queued.batches.control(REPO, { control: "stop", head: queued.open().head }),
    ).toEqual(BATCH_WORDS.stopQueued("#31"));
    expect(queued.host.pulls.get(31)?.state).toBe("open");
    expect(queued.host.cancels).toEqual([]);

    const sent = await checking();
    sent.host.noVersion = true;
    sent.host.report([passed("build")]);
    sent.host.ready("clean");
    sent.host.unconfirmNext = { task: "31/merge-1" };
    await sent.pass();
    expect(await sent.batches.control(REPO, { control: "stop", head: sent.open().head })).toEqual(
      BATCH_WORDS.stopUnconfirmed("#31"),
    );
    expect(sent.host.pulls.get(31)?.state).toBe("open");
    expect(sent.host.cancels).toEqual([]);
  });

  it("is refused for a version that is no longer the open batch's", async () => {
    const home = await checking();
    expect(await home.batches.control(REPO, { control: "stop", head: PARSER.head })).toEqual(
      BATCH_WORDS.stopEnded,
    );
    expect(home.host.pulls.get(31)?.state).toBe("open");
    expect(home.host.cancels).toEqual([]);
  });

  it("follows a batch that merged as it was closed as merged, and keeps one whose close the host refused", async () => {
    const refused = await checking();
    const head = refused.open().head;
    refused.host.closeRefusal = "GitHub cannot close a pull request while it merges it.";
    await expect(refused.batches.controlOrThrow(REPO, { control: "stop", head })).rejects.toThrow(
      englishOf(BATCH_WORDS.stopStillOpen("#31")),
    );
    expect(refused.open().head).toBe(head);
    expect(refused.record().paused).toBeUndefined();
    expect(refused.host.cancels).toEqual([]);

    const landed = await checking();
    landed.host.duringClose = () => landed.host.land(31, "rebase");
    expect(
      await landed.batches.control(REPO, { control: "stop", head: landed.open().head }),
    ).toEqual(BATCH_WORDS.stopEnded);
    expect(landed.record().open).toBeUndefined();
    expect(landed.place(PARSER)).toMatchObject({ state: "merged", receipt: { number: 31 } });
    expect(landed.record().paused).toBeUndefined();
    expect(landed.host.cancels).toEqual([]);
  });

  it("pauses new batches and says the close is unconfirmed when the pull request cannot be read back", async () => {
    const home = await checking();
    home.approve(LEGEND);
    await home.pass();
    const head = home.open().head;
    home.host.duringClose = () => {
      home.host.pullUnreadable = true;
    };
    await expect(home.batches.controlOrThrow(REPO, { control: "stop", head })).rejects.toThrow(
      "The app asked to close #31 but could not read it back where the project lives",
    );
    expect(home.host.pulls.get(31)?.state).toBe("closed");
    expect(home.record().paused).toBeDefined();
    // A close the app could not read back cancels nothing: the batch may still be open.
    expect(home.host.cancels).toEqual([]);

    // Once the pull request reads again, its changes go back in line, and nothing forms.
    home.host.pullUnreadable = false;
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.record().line.map((change) => change.taskId)).toEqual([
      PARSER.taskId,
      EXPORT.taskId,
      LEGEND.taskId,
    ]);
    expect(home.record().paused).toBeDefined();
    await home.pass();
    expect(home.record().open).toBeUndefined();
  });
});
