import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiskPause, DiskReceipt } from "@shared/diskResources";
import { DISK_ORDER, resourceOrders } from "@shared/resources";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { TaskEventStore } from "../storage/taskEventStore";
import { seedTask } from "../tasks/seedTask";
import { taskFeedLine } from "../tasks/taskFeed";
import { TaskService } from "../tasks/taskService";
import { attachComputerNotices } from "./computerNotices";
import { ComputerResources } from "./computerResources";
import { DiskPauses } from "./diskPauses";
import type { DiskComputerSample } from "./diskWarning";

const epoch = "bbbbe806-3888-479a-90fe-f43a03d5258a";
const pauses = ["installer", "archive", "export"].map(
  (taskId, index): DiskPause => ({
    id: `c381ae72-90ae-4e16-930a-13a8a09fae8${index}`,
    taskId,
    program: "node",
    at: 1764600000000,
    file: { path: `${taskId}.log`, root: "temp" },
  }),
);
function pauseAt(slot: number): DiskPause {
  const pause = pauses[slot];
  if (!pause) throw new Error(`No fixture pause at ${slot}`);
  return pause;
}
const nothingLeftBehind = async () => ({ stops: [], programs: [], runs: [], kept: [] });
const noMoveRead = {
  readMoveOptions: async () => ({ ok: false as const, text: "" }),
  eligibility: { moveWouldWaitFor: () => [] },
};

function home() {
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const inbox = new InboxStore(db);
  const events = new TaskEventStore(db);
  const add = ({ taskId }: DiskPause) =>
    seedTask(tasks, {
      id: taskId,
      title: `Build the ${taskId}`,
      status: "queued",
      startPolicy: "on-request",
    });
  return { db, tasks, inbox, events, add };
}

it("retains an unresolved pause beside a recorded one and delivers it once when its task appears", async () => {
  // Captain's acknowledgment repair: a matching home record, not receipt of the sample, permits acknowledgment.
  const known = pauseAt(0);
  const delayed = pauseAt(1);
  const { db, tasks, inbox, events, add } = home();
  const folder = mkdtempSync(join(tmpdir(), "pause-receipt-"));
  mkdirSync(join(folder, "disk"));
  writeFileSync(
    join(folder, "disk", "paused.json"),
    JSON.stringify({ records: [], pending: [known, delayed] }),
  );
  const journal = new DiskPauses(folder);
  let sequence = 0;
  const receipts: (DiskReceipt | undefined)[] = [];
  const resources = new ComputerResources({
    local: {
      read: async () => ({
        status: "unknown",
        reason: "unavailable",
        epoch,
        sequence: ++sequence,
      }),
      readDisk: async (...args) => {
        const [receipt] = resourceOrders[DISK_ORDER].request.parse(
          args.filter((arg) => arg !== undefined),
        );
        receipts.push(receipt);
        if (receipt?.epoch === epoch) journal.acknowledge(receipt.pauses ?? []);
        return {
          epoch,
          sequence: ++sequence,
          disk: { incomplete: false, volumes: [], paused: journal.observed() },
        };
      },
    },
    work: {
      ask: async () => undefined,
      inReach: () => false,
      version: () => undefined,
      onWorkDevice: () => () => {},
    },
  });
  let observe!: (sample: DiskComputerSample) => void;
  attachComputerNotices(
    {
      computerResources: resources,
      computerResourceFeed: { snapshot: () => ({ computers: [] }) },
      attachPressure: (_full, disk) => {
        observe = disk;
      },
    },
    {
      tasks,
      inbox,
      here: { list: nothingLeftBehind },
      moves: noMoveRead,
      work: { ask: async () => undefined, inReach: () => false, takesCurrentWork: () => false },
      notify: (wake) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled"),
      steer: () => undefined,
      broadcast: () => {},
    },
  );
  const poll = async (repeat = false) => {
    const sample = await new Promise<DiskComputerSample["sample"]>((resolve) =>
      resources.pollDisk(null, resolve),
    );
    if (!sample) throw new Error("Expected a parsed disk observation");
    const reading = { computerId: null, label: "Worker", sample };
    observe(reading);
    if (repeat) observe(reading);
    await Promise.resolve();
    return sample.disk.paused;
  };
  try {
    add(known);
    expect(await poll()).toEqual([known, delayed]);
    expect(await poll()).toEqual([delayed]);
    expect(receipts[1]?.pauses).toEqual([known.id]);
    expect(new DiskPauses(folder).observed()).toEqual([delayed]);
    expect(
      tasks
        .timeline(known.taskId)
        .filter((entry) => entry.data?.diskPause)
        .map((entry) => entry.data?.diskPause),
    ).toEqual([known]);

    const task = add(delayed);
    expect(await poll(true)).toEqual([delayed]);
    expect(await poll()).toEqual([]);
    expect(receipts[3]?.pauses).toEqual([delayed.id]);
    expect(new DiskPauses(folder).observed()).toEqual([]);
    const notes = tasks.timeline(task.id).filter((entry) => entry.data?.diskPause);
    expect(notes.map((entry) => entry.data?.diskPause)).toEqual([delayed]);
    const wakes = inbox
      .pending(FIRSTMATE_RECIPIENT)
      .flatMap(({ facts }) => (facts?.kind === "disk-floor-paused" ? [facts.pause] : []));
    expect(wakes).toEqual([known, delayed]);
    expect(
      events
        .listFeed(20)
        .filter((entry) => entry.taskId === task.id && entry.data?.diskPause)
        .map((entry) => taskFeedLine(task, entry)),
    ).toMatchObject([{ taskKey: task.key, event: "note" }]);
  } finally {
    resources.dispose();
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("acknowledges exactly the recorded subset across bounded mixed-sample orders", () => {
  // Captain's rule: neither order nor a repeated observation permits an unresolved acknowledgment.
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  for (let mask = 0; mask < 8; mask++) {
    const { db, tasks, inbox, add } = home();
    try {
      const known = pauses.filter((_, index) => mask & (1 << index));
      for (const pause of known) add(pause);
      const receiptIds: string[][] = [];
      let observe!: (sample: DiskComputerSample) => void;
      attachComputerNotices(
        {
          computerResources: {
            acknowledgeDisk: (_id, receipt) => receiptIds.push(receipt.pauses ?? []),
          },
          computerResourceFeed: { snapshot: () => ({ computers: [] }) },
          attachPressure: (_full, disk) => {
            observe = disk;
          },
        },
        {
          tasks,
          inbox,
          here: { list: nothingLeftBehind },
          moves: noMoveRead,
          work: { ask: async () => undefined, inReach: () => false, takesCurrentWork: () => false },
          notify: (wake) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled"),
          steer: () => undefined,
          broadcast: () => {},
        },
      );
      for (const [index, order] of orders.entries()) {
        const pending = order.map((slot) => pauseAt(slot));
        const sample = {
          epoch,
          sequence: index + 1,
          disk: { incomplete: false, volumes: [], paused: pending },
        };
        observe({ computerId: null, label: "Worker", sample });
        const expected = order.filter((slot) => mask & (1 << slot)).map((slot) => pauseAt(slot).id);
        expect(receiptIds.splice(0)).toEqual(expected.length ? [expected] : []);
      }
    } finally {
      db.close();
    }
  }
});
