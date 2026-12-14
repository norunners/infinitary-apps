import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "@shared/batches";
import { describe, expect, it } from "vitest";
import { passed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { batchPlaceAttempt } from "../orchestrator/batchPlaceAttempt";
import { batchStatus, carried, enqueue, standing } from "./line";

// Intent: part 2 of the approved plan for the Dec 11 stall, "say what an approved change in
// line waits behind". INF-11625's kept merge was refused on its checks, so it had no change in
// the line; INF-11628 (built on it) and INF-11632 (built on INF-11628) waited in line through
// batches #1229 and #1235 under "Waiting for the batch check". The line now names the task out
// of the line they wait behind, with that task's own merge wait, and drops it once that task's
// change is back in line, carried in the open batch, or its task closed.
// The versions are the incident's own approved versions.

const BASE_HEAD = "800210ea1e751e235d5896065f0b39c6d047f6a7";
const BUILT_HEAD = "14975c41a6e4870de75b532ecc5288e59bb484dc";
const STACKED_HEAD = "9d32fba526065ae89db7a4c0af2f768d93f68e73";

// Task ids unlike their keys, so words that name ids instead of keys fail.
const KEYS: Record<string, string> = {
  "task-11625": "INF-11625",
  "task-11628": "INF-11628",
  "task-11632": "INF-11632",
  "task-12302": "INF-12302",
};

const BASE: BatchChange = {
  taskId: "task-11625",
  branch: "inf/android-new-card-notice-drag",
  head: BASE_HEAD,
  title: "test(android): dismiss the new-card notice with a slow sideways drag",
  body: "-",
  at: 1_000,
};
const BUILT: BatchChange = {
  taskId: "task-11628",
  branch: "inf/android-sample-choice-after-keyboard",
  head: BUILT_HEAD,
  title: "test(android): press the sample's choice once the keyboard has stopped moving it",
  body: "-",
  at: 2_000,
  after: BASE.taskId,
};
const STACKED: BatchChange = {
  taskId: "task-11632",
  branch: "inf/android-join-screen-scroll",
  head: STACKED_HEAD,
  title: "fix(android): scroll the join screen to its Joining and problem lines when they show",
  body: "-",
  at: 3_000,
  after: BUILT.taskId,
};
const OTHER: BatchChange = {
  taskId: "task-12302",
  branch: "inf/settings-row-focus",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "fix(settings): keep a row's focus when its value changes",
  body: "-",
  at: 4_000,
};

const outOfLine = (): BatchRecord => [BUILT, STACKED, OTHER].reduce(enqueue, EMPTY_BATCH_RECORD);

function wordsOf(record: BatchRecord, change: BatchChange, closed?: (id: string) => boolean) {
  const place = standing(record, change.taskId, change.head, closed);
  if (!place) throw new Error(`no place for ${change.taskId}`);
  return batchStatus(place).words;
}

describe("a change in line names the task out of the line it waits behind", () => {
  it("names the built-on task while that task has no change in the line or the batch", () => {
    const record = outOfLine();
    // As inTurn holds them: neither goes, and the unrelated change goes alone.
    expect(carried(record).map((change) => change.taskId)).toEqual([OTHER.taskId]);
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({
      state: "waiting",
      place: "line",
      behind: { taskId: BASE.taskId },
    });
    expect(wordsOf(record, BUILT)).toBe("Waiting for task-11625, which is not in line");
  });

  it("walks a change built on a waiting change to the task out of the line", () => {
    const record = outOfLine();
    expect(standing(record, STACKED.taskId, STACKED.head)).toEqual({
      state: "waiting",
      place: "line",
      behind: { taskId: BASE.taskId, via: [BUILT.taskId] },
    });
    expect(wordsOf(record, STACKED)).toBe(
      "Waiting for task-11628, which waits for task-11625, which is not in line",
    );
    expect(wordsOf(record, OTHER)).toBe("Waiting for the batch check");
  });

  it("drops the name once the built-on task's change is back in line", () => {
    const record = enqueue(outOfLine(), { ...BASE, at: 5_000 });
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({ state: "waiting", place: "line" });
    expect(standing(record, STACKED.taskId, STACKED.head)).toEqual({
      state: "waiting",
      place: "line",
    });
    expect(wordsOf(record, BUILT)).toBe("Waiting for the batch check");
  });

  it("drops the name while the open batch carries the built-on task's change", () => {
    const member: BatchMember = { ...BASE, commit: "c".repeat(40) };
    const record: BatchRecord = {
      ...outOfLine(),
      open: {
        branch: "infinitary-batch/5e1c09aa",
        head: "d".repeat(40),
        base: "e".repeat(40),
        members: [member],
        since: 5_000,
        pushed: 5_000,
      },
    };
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({ state: "waiting", place: "line" });
  });

  it("drops the name once the built-on task closed, merged or not", () => {
    const closed = (taskId: string) => taskId === BASE.taskId;
    const record = outOfLine();
    expect(standing(record, BUILT.taskId, BUILT.head, closed)).toEqual({
      state: "waiting",
      place: "line",
    });
    expect(wordsOf(record, STACKED, closed)).toBe("Waiting for the batch check");
  });

  it("says the task by key, with its own merge wait, on the batch check and in the merge answer", async () => {
    const home = setup(undefined, {
      name: (taskId) => KEYS[taskId],
      mergeWait: (taskId) => (taskId === BASE.taskId ? "checks" : undefined),
    });
    await home.batches.control(REPO, { control: "pause" });
    home.approve(BUILT);
    home.approve(STACKED);
    await home.pass();
    expect(home.batches.status(REPO, BUILT.taskId, BUILT.head)?.words).toBe(
      "Waiting for INF-11625, which is not in line: its checks have not all passed",
    );
    expect(home.batches.status(REPO, STACKED.taskId, STACKED.head)?.words).toBe(
      "Waiting for INF-11628, which waits for INF-11625, which is not in line: its checks have not all passed",
    );
    expect(
      batchPlaceAttempt(home.forge, home.batches.standing(REPO, BUILT.taskId, BUILT.head), {
        head: BUILT.head,
      }),
    ).toMatchObject({
      ok: false,
      plain: "it waits for INF-11625, which is not in line: its checks have not all passed",
      stop: "queue",
    });
  });

  it("notes it on the change's task once for each batch that forms without it", async () => {
    const home = setup(undefined, {
      name: (taskId) => KEYS[taskId],
      mergeWait: (taskId) => (taskId === BASE.taskId ? "checks" : undefined),
    });
    const notes = () =>
      home.heard.taskNotes.filter((note) => note.taskId === BUILT.taskId).map((note) => note.text);
    const formedWithout =
      "A new batch formed without this change. Waiting for INF-11625, which is not in line: its checks have not all passed. No batch carries this change until that task's change is back in line or that task closes.";
    const third: BatchChange = {
      ...OTHER,
      taskId: "task-12316",
      branch: "inf/settings-row-label",
      head: "b".repeat(40),
      at: 4_500,
    };
    home.approve(BUILT);
    home.approve(OTHER);
    home.approve(third);
    await home.pass();
    expect(home.members()).toEqual([OTHER.taskId, third.taskId]);
    expect(notes()).toEqual([formedWithout]);
    // One change leaving combines the same batch again: no new batch formed, so no second note.
    const first = home.open();
    await home.batches.withdraw(REPO, third.taskId);
    await home.pass();
    expect(home.open()).toMatchObject({ number: first.number, branch: first.branch });
    expect(home.members()).toEqual([OTHER.taskId]);
    expect(notes()).toEqual([formedWithout]);
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.place(OTHER)).toMatchObject({ state: "merged" });
    home.approve({ ...third, head: "c".repeat(40), at: 6_000 });
    await home.pass();
    expect(home.members()).toEqual([third.taskId]);
    expect(notes()).toEqual([formedWithout, formedWithout]);
  });
});
