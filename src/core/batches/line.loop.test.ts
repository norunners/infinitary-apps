import { type BatchChange, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import { describe, expect, it } from "vitest";
import { leftOutWhy } from "../../../resources/runbooks/batches/panel/words";
import { REPO, setup } from "../../../tests/helpers/batchesHarness";
import { batchPlaceAttempt } from "../orchestrator/batchPlaceAttempt";
import {
  batchStatus,
  carried,
  enqueue,
  type LineLoop,
  loopNoteWords,
  standing,
  withdraw,
} from "./line";
import { type BatchesViewSources, batchesView } from "./view";

// Intent: INF-12132's fix sketch, started by the captain's "Start the line fix now".
// A carried member holds a change only while the line has that task at the version the
// batch carried. A loop of such waits gets a left-out note naming the loop.
// The versions are the ones the lab rebuilt from the incident, not stand-ins.

const B1142_TOLD = "b652f9235489846dba61060101d05d4f41ff3eb3";
const B1163_HELD = "f32b1c77fd3b87d68c4a113f523ea93858ed92b8";
const PRACTICE = "1fa712ffd4b33e5a47d963e63761da7ee41e8884";
const GATE_HEAD = "c85a4344c5f3052eb99d24580ca6be917bfa718c";
const TERMINAL_HEAD = "483c1d494ae36fa47c2e9b839e86a27b1f98f7e2";
const SECRETS_HEAD = "3d71f5d7d27918379693d60370b778bc05b64eda";
const TOLD_TERMINAL = "a9b2ab71e676eebf7615646475a03ba08914292e";
const TOLD_GATE = "279a6960fc489381e9b67890fced9824775aa885";

const GATE: BatchChange = {
  taskId: "INF-10838",
  branch: "inf/one-action-gate-and-automatic-reviewer-for-every-7a22",
  head: GATE_HEAD,
  title: "feat(policy): one action gate and automatic reviewer for every model",
  body: "-",
  at: 1_000,
  after: "INF-10837",
  onBatch: {
    head: B1142_TOLD,
    members: [
      { taskId: "INF-11400", head: TOLD_TERMINAL },
      { taskId: "INF-11306", head: "1".repeat(40) },
    ],
  },
};
const TERMINAL: BatchChange = {
  taskId: "INF-11400",
  branch: "inf/app-change-a-step-that-opens-in-your-terminal-f338",
  head: TERMINAL_HEAD,
  title: "feat(required-actions): run a step's command in your terminal",
  body: "-",
  at: 2_000,
  onBatch: {
    head: PRACTICE,
    members: [
      { taskId: "INF-11679", head: SECRETS_HEAD },
      { taskId: "INF-READINESS", head: "2".repeat(40) },
    ],
  },
};
const SECRETS: BatchChange = {
  taskId: "INF-11679",
  branch: "inf/keep-native-decision-model-keys-in-secrets",
  head: SECRETS_HEAD,
  title: "feat(decisions): keep native decision models' keys in Secrets",
  body: "-",
  at: 1_500,
  onBatch: {
    head: B1163_HELD,
    members: [{ taskId: "INF-10838", head: TOLD_GATE }],
  },
};
const READINESS: BatchChange = {
  taskId: "INF-READINESS",
  branch: "inf/share-one-readiness-rule",
  head: "2".repeat(40),
  title: "refactor(tasks): share one readiness rule between the ready query and a step's card",
  body: "-",
  at: 2_500,
};

function wordsOf(record: BatchRecord, taskId: string, head: string): string {
  const place = standing(record, taskId, head, closed);
  if (!place) throw new Error(`no place for ${taskId}`);
  return batchStatus(place).words;
}

const closed = (taskId: string) => taskId === "INF-10837";
const incident = (): BatchRecord =>
  [SECRETS, GATE, TERMINAL, READINESS].reduce(enqueue, EMPTY_BATCH_RECORD);

describe("a carried member holds a change only at the version the batch carried", () => {
  // Lab case 1, as the fix leaves it: the three marks name older versions, so they do not
  // hold the versions in line, and the batch is not the unrelated change alone.
  it("carries the incident's three versions with the rest of the line", () => {
    const record = incident();
    expect(record.open).toBeUndefined();
    expect(record.line.map((change) => change.taskId)).toEqual([
      "INF-10838",
      "INF-11679",
      "INF-11400",
      "INF-READINESS",
    ]);
    // INF-11400's tell names INF-11679 and INF-READINESS at the versions in line, so it goes
    // behind both. INF-10838 and INF-11679 name each other only at older versions, so neither
    // holds the other: nothing else can go, and they go in line order.
    expect(carried(record, "none", closed).map((change) => change.taskId)).toEqual([
      "INF-READINESS",
      "INF-10838",
      "INF-11679",
      "INF-11400",
    ]);
    for (const change of [GATE, TERMINAL, SECRETS]) {
      expect(standing(record, change.taskId, change.head, closed)).toEqual({
        state: "waiting",
        place: "line",
      });
      expect(wordsOf(record, change.taskId, change.head)).toBe("Waiting for the batch check");
    }
  });

  // Lab case 2: one link leaving the line still leaves the others free to go.
  it("carries the other two once one link of the incident leaves the line", () => {
    const turn = carried(withdraw(incident(), "INF-11679"), "none", closed).map(
      (change) => change.taskId,
    );
    // INF-11679 has left. INF-11400 still waits on INF-READINESS at the version in line, so it
    // goes behind that one, and INF-10838 goes behind the newer INF-11400 its tell names.
    expect(turn).toEqual(["INF-READINESS", "INF-11400", "INF-10838"]);
  });

  // The tell names INF-11400 at a9b2ab7; the line holds 483c1d4. That older version does not
  // hold INF-10838, which still goes right behind the newer one, as on the default branch.
  it("goes behind a newer version of a carried change, never held by it", () => {
    const newer = { ...TERMINAL, onBatch: undefined };
    const record = [GATE, newer].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(record, "none", closed).map((change) => change.taskId)).toEqual([
      "INF-11400",
      "INF-10838",
    ]);
    expect(standing(record, GATE.taskId, GATE.head, closed)).toEqual({
      state: "waiting",
      place: "line",
    });
  });
});

describe("a loop of changes that wait on each other gets a note naming the loop", () => {
  const matched = (change: BatchChange, taskId: string, head: string): BatchChange => ({
    ...change,
    onBatch: { head: "f".repeat(40), members: [{ taskId, head }] },
  });

  // Task ids unlike their keys, so a note that names ids instead of keys fails.
  const KEYS: Record<string, string> = { "task-gate": "INF-10838", "task-terminal": "INF-11400" };
  const keyed = () => {
    const gate = { ...matched(GATE, "task-terminal", TERMINAL_HEAD), taskId: "task-gate" };
    const terminal = { ...matched(TERMINAL, "task-gate", GATE_HEAD), taskId: "task-terminal" };
    return { gate, terminal };
  };

  it("names the two-change loop in the words the sketch gives", () => {
    const gate = matched(GATE, "INF-11400", TERMINAL_HEAD);
    const terminal = matched({ ...TERMINAL, at: 2_000 }, "INF-10838", GATE_HEAD);
    const record = [gate, terminal].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(record, "none", closed)).toEqual([]);
    expect(wordsOf(record, gate.taskId, gate.head)).toBe(
      "Waits on INF-11400, which waits on this change",
    );
    expect(wordsOf(record, terminal.taskId, terminal.head)).toBe(
      "Waits on INF-10838, which waits on this change",
    );
  });

  it("names the incident's three tasks when each waits on the version now in line", () => {
    const gate = matched(GATE, "INF-11400", TERMINAL_HEAD);
    const secrets = matched(SECRETS, "INF-10838", GATE_HEAD);
    const terminal = matched(TERMINAL, "INF-11679", SECRETS_HEAD);
    const record = [secrets, gate, terminal, READINESS].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(record, "none", closed).map((change) => change.taskId)).toEqual([
      "INF-READINESS",
    ]);
    expect(wordsOf(record, "INF-10838", GATE_HEAD)).toBe(
      "Waits on INF-11400, which waits on INF-11679, which waits on this change",
    );
    expect(wordsOf(record, "INF-11400", TERMINAL_HEAD)).toBe(
      "Waits on INF-11679, which waits on INF-10838, which waits on this change",
    );
    expect(wordsOf(record, "INF-11679", SECRETS_HEAD)).toBe(
      "Waits on INF-10838, which waits on INF-11400, which waits on this change",
    );
  });

  it("lists the loop as left out in the Batches panel, by key, and not as waiting in line", () => {
    const { gate, terminal } = keyed();
    const record = [gate, terminal].reduce(enqueue, EMPTY_BATCH_RECORD);
    const repo: RepoView = {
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
    const sources: BatchesViewSources = {
      repos: [repo],
      projectOf: () => "project-acme",
      place: () => "GitHub",
      reading: () => undefined,
      task: (taskId) =>
        taskId === gate.taskId
          ? { key: KEYS[taskId] as string, title: gate.title }
          : taskId === terminal.taskId
            ? { key: KEYS[taskId] as string, title: terminal.title }
            : undefined,
      now: 50_000_000,
      approval: () => undefined,
      review: () => undefined,
    };
    const view = batchesView({ ...sources, repos: [{ ...repo, batch: record }] });
    expect(view.repos[0]?.line).toEqual([]);
    const leftOut = view.repos[0]?.leftOut ?? [];
    expect(leftOut.map((entry) => entry.reason)).toEqual([
      "Waits on INF-11400, which waits on this change",
      "Waits on INF-10838, which waits on this change",
    ]);
    expect(leftOut.map((entry) => leftOutWhy(entry))).toEqual([
      "Waits on INF-11400, which waits on this change.",
      "Waits on INF-10838, which waits on this change.",
    ]);
  });

  it("says the loop by key on the batch check while new batches are paused", async () => {
    const home = setup(undefined, { name: (taskId) => KEYS[taskId] });
    const { gate, terminal } = keyed();
    await home.batches.control(REPO, { control: "pause" });
    await home.approve(gate);
    await home.approve(terminal);
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.batches.status(REPO, gate.taskId, gate.head)?.words).toBe(
      "Waits on INF-11400, which waits on this change",
    );
  });

  it("says the loop by key in the change's merge answer", async () => {
    const home = setup(undefined, { name: (taskId) => KEYS[taskId] });
    const { gate, terminal } = keyed();
    await home.batches.control(REPO, { control: "pause" });
    await home.approve(gate);
    await home.approve(terminal);
    await home.pass();
    const answer = batchPlaceAttempt(
      home.forge,
      home.batches.standing(REPO, gate.taskId, gate.head),
      { head: gate.head },
    );
    expect(answer).toMatchObject({
      ok: false,
      plain: "it waits on INF-11400, which waits on this change",
      stop: "queue",
    });
  });

  // A change that reaches a loop through another waiting change names its own wait first.
  it("names the walk from the change into the loop it reaches", () => {
    const into = (change: BatchChange, taskId: string, on: BatchChange): BatchChange => ({
      ...matched(change, on.taskId, on.head),
      taskId,
    });
    const c = { ...READINESS, taskId: "C", head: "c".repeat(40) };
    const b = into({ ...READINESS, head: "b".repeat(40) }, "B", c);
    const loopC = into(c, "C", b);
    const a = into({ ...READINESS, head: "a".repeat(40) }, "A", b);
    const s = into({ ...READINESS, head: "5".repeat(40) }, "S", a);
    const record = [s, a, b, loopC].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(record)).toEqual([]);
    expect(wordsOf(record, "S", s.head)).toBe(
      "Waits on A, which waits on B, which waits on C, which waits on B",
    );
    expect(wordsOf(record, "A", a.head)).toBe("Waits on B, which waits on C, which waits on B");
    expect(wordsOf(record, "B", b.head)).toBe("Waits on C, which waits on this change");
  });
});

// Formal verification (bounded check): every line of up to 3 changes, in every approval
// order, where each change waits on any subset of the others - each one not at all, by a
// carried member at the version in line, or by a carried member at an older version - plus
// at most one `after` wait. A change goes unless one of its waits is on a change that is
// also still waiting. A stuck change's note opens on a change it waits on. When counting
// every carried member still in line as a wait, at any version, leaves nothing stuck, each
// such member goes ahead of the change that names it.
describe("line waits hold only at the carried version, and a loop is named", () => {
  const HEADS = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
  const OLD = "d".repeat(40);

  function change(index: number, at: number, waits: WaitChoice): BatchChange {
    const members = waits.members.map(({ on, matched }) => ({
      taskId: `t-${on}`,
      head: matched ? (HEADS[on] ?? OLD) : OLD,
    }));
    return {
      taskId: `t-${index}`,
      branch: `inf/t-${index}`,
      head: HEADS[index] ?? "e".repeat(40),
      title: `change ${index}`,
      body: "-",
      at,
      ...(waits.after === undefined ? {} : { after: `t-${waits.after}` }),
      ...(members.length ? { onBatch: { head: "f".repeat(40), members } } : {}),
    };
  }

  function edgesOf(changes: readonly BatchChange[]): Map<string, string[]> {
    const byId = new Map(changes.map((entry) => [entry.taskId, entry]));
    const edges = new Map<string, string[]>();
    for (const entry of changes) {
      const targets: string[] = [];
      for (const member of entry.onBatch?.members ?? []) {
        const held = byId.get(member.taskId);
        if (held && held.head === member.head && member.taskId !== entry.taskId)
          targets.push(member.taskId);
      }
      if (entry.after && byId.has(entry.after) && entry.after !== entry.taskId)
        targets.push(entry.after);
      edges.set(entry.taskId, targets);
    }
    return edges;
  }

  /** Each change's carried members and `after` still in line, at any version. */
  function namedOf(changes: readonly BatchChange[]): Map<string, string[]> {
    const ids = new Set(changes.map((entry) => entry.taskId));
    return new Map(
      changes.map((entry) => [
        entry.taskId,
        [
          ...(entry.onBatch?.members.map((member) => member.taskId) ?? []),
          ...(entry.after ? [entry.after] : []),
        ].filter((id) => id !== entry.taskId && ids.has(id)),
      ]),
    );
  }

  function stuckIn(edges: ReadonlyMap<string, readonly string[]>): Set<string> {
    const left = new Set(edges.keys());
    let moved = true;
    while (moved) {
      moved = false;
      for (const id of [...left]) {
        if (!(edges.get(id) ?? []).some((to) => left.has(to))) {
          left.delete(id);
          moved = true;
        }
      }
    }
    return left;
  }

  function oracleTaken(changes: readonly BatchChange[]): Set<string> {
    const edges = edgesOf(changes);
    const left = new Set(changes.map((entry) => entry.taskId));
    let moved = true;
    while (moved) {
      moved = false;
      for (const id of [...left]) {
        if (!(edges.get(id) ?? []).some((to) => left.has(to))) {
          left.delete(id);
          moved = true;
        }
      }
    }
    return new Set(changes.map((entry) => entry.taskId).filter((id) => !left.has(id)));
  }

  it("carries exactly the changes a version-matched wait graph can take, and names each stuck one", () => {
    let checked = 0;
    for (let count = 1; count <= 3; count++) {
      const waitChoices = choices(count);
      for (const order of permutations(count)) {
        for (const waits of waitChoices) {
          const changes = order.map((index, place) =>
            change(index, (place + 1) * 1_000, waits[index] ?? { members: [] }),
          );
          const record = changes.reduce(enqueue, EMPTY_BATCH_RECORD);
          const turn = carried(record).map((entry) => entry.taskId);
          const taken = new Set(turn);
          const expected = oracleTaken(changes);
          expect(taken).toEqual(expected);
          const named = namedOf(changes);
          if (stuckIn(named).size === 0)
            for (const [id, ahead] of named)
              for (const member of ahead)
                expect(turn.indexOf(member)).toBeLessThan(turn.indexOf(id));
          const edges = edgesOf(changes);
          for (const entry of changes) {
            const place = standing(record, entry.taskId, entry.head);
            if (expected.has(entry.taskId)) {
              expect(place?.state === "waiting" ? place.loop : undefined).toBeUndefined();
            } else {
              expect(place).toMatchObject({ state: "waiting", place: "line" });
              const loop = place?.state === "waiting" ? place.loop : undefined;
              expect(loop).toBeDefined();
              const words = loopNoteWords(loop as LineLoop);
              const waited = (edges.get(entry.taskId) ?? []).filter((id) => !expected.has(id));
              expect(waited.some((id) => words.startsWith(`Waits on ${id},`))).toBe(true);
            }
          }
          checked++;
        }
      }
    }
    // Each change has 3 choices per other change and 1 + (others) `after` choices:
    // 1 change: 1. 2 changes: 2 orders x 6^2. 3 changes: 6 orders x 27^3.
    expect(checked).toBe(1 + 2 * 6 ** 2 + 6 * 27 ** 3);
  });
});

type WaitChoice = { members: { on: number; matched: boolean }[]; after?: number };

function choices(count: number): WaitChoice[][] {
  const perIndex: WaitChoice[][] = [];
  for (let index = 0; index < count; index++) {
    const others = [...Array(count).keys()].filter((on) => on !== index);
    let memberSets: WaitChoice["members"][] = [[]];
    for (const on of others)
      memberSets = memberSets.flatMap((set) => [
        set,
        [...set, { on, matched: true }],
        [...set, { on, matched: false }],
      ]);
    perIndex.push(
      memberSets.flatMap((members) => [
        { members },
        ...others.map((after) => ({ members, after })),
      ]),
    );
  }
  const out: WaitChoice[][] = [];
  const fill = (soFar: WaitChoice[]) => {
    if (soFar.length === count) {
      out.push(soFar);
      return;
    }
    for (const choice of perIndex[soFar.length] ?? []) fill([...soFar, choice]);
  };
  fill([]);
  return out;
}

function permutations(count: number): number[][] {
  const out: number[][] = [];
  const fill = (soFar: number[]) => {
    if (soFar.length === count) {
      out.push(soFar);
      return;
    }
    for (let index = 0; index < count; index++) {
      if (!soFar.includes(index)) fill([...soFar, index]);
    }
  };
  fill([]);
  return out;
}
