import { HOME_ARRIVE_PHASES, type HomeArriveStep, moveShare } from "@shared/homeMove";
import { describe, expect, it } from "vitest";
import { type MeasuredMove, MoveSteps } from "./steps";

// INF-13037's approved plan, part move-panel ("Formal verification: across
// one move's progress, the whole-move share never goes down and reaches 100%
// only once the first mate runs there"). The captain asked for "a proper
// progress bar"; a bar that steps back or reads full early is not one.
// Checked across generated moves: each case is one move's calls to its
// steps in the order the move makes them, with calls said again out of turn.
// Part move-start-steps adds the destination's answers on where its arrive
// stands, which the start counts by: in order, said again, out of order, and
// starting over as an arrive asked again does.

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 13037;
const CASES = 2000;
const GB = 1024 ** 3;

type Call = { name: string; run: (steps: MoveSteps) => void };

/** One answer of the destination's arrive: any of its steps, with a count of up to a million files or 20 projects, or none. */
function arriveAnswer(next: () => number): HomeArriveStep {
  const phase = HOME_ARRIVE_PHASES[Math.floor(next() * HOME_ARRIVE_PHASES.length)] ?? "check";
  if (phase === "starting" || next() < 0.1) return { phase };
  const total = Math.floor(next() * (phase === "clone" ? 20 : 1_000_000));
  return { phase, done: Math.floor(next() * (total + 2)), total };
}

/** The destination's answers while the old home waits for its arrive: mostly in order, some said again or out of order. */
function arriveCalls(next: () => number): Call[] {
  const calls: Call[] = [];
  for (let count = Math.floor(next() * 8); count > 0; count -= 1) {
    const answer = arriveAnswer(next);
    calls.push({
      name: `arrive ${answer.phase} ${answer.done}/${answer.total}`,
      run: (s) => s.arriving(answer),
    });
  }
  return calls;
}

/** What the Ready list measured: a record from megabytes to 300 GB, projects from none to 20 GB, or nothing when the walk failed. */
function measured(next: () => number): MeasuredMove {
  const projects = Math.floor(next() * 6);
  if (next() < 0.1) return { projects };
  return {
    projects,
    projectBytes: Math.floor(next() * next() * 20 * GB),
    recordBytes: Math.floor(next() * next() * 300 * GB) + 1,
    recordFiles: Math.floor(next() * 400_000) + 1,
  };
}

/**
 * One move's calls in the order `OutgoingHomeMove` makes them: tasks moved
 * of asked, where a task can turn up late; each project; the walk's growing
 * count; the copy's growing bytes, said again stale after a wait; the last
 * copy's list and bytes; the start with its waits; then moved, or a failure
 * or cancel anywhere. Some calls from an earlier step are said again late.
 */
function oneMove(next: () => number, move: MeasuredMove): { calls: Call[]; moves: boolean } {
  const calls: Call[] = [];
  const int = (below: number) => Math.floor(next() * below);
  const wait = () => {
    if (next() < 0.3) {
      calls.push({ name: "wait", run: (s) => s.waiting(true) });
      calls.push({ name: "back", run: (s) => s.waiting(false) });
    }
  };
  let asked = int(4);
  for (let moved = 0; moved <= asked; moved += 1 + int(2)) {
    if (next() < 0.2) asked += 1;
    const [m, a] = [Math.min(moved, asked), asked];
    calls.push({ name: `tasks ${m}/${a}`, run: (s) => s.tasks(m, a) });
  }
  for (let index = 1; index <= move.projects; index += 1) {
    calls.push({ name: `project ${index}`, run: (s) => s.projects(index, move.projects) });
    wait();
  }
  const files = move.recordFiles ?? 1 + int(5000);
  let found = 0;
  calls.push({ name: "list 0", run: (s) => s.listed(0, false) });
  while (found < files * (0.5 + next())) {
    found += 1 + int(files / 3);
    const f = found;
    calls.push({ name: `list ${f}`, run: (s) => s.listed(f, false) });
  }
  const total = move.recordBytes ?? 1 + int(GB);
  let bytes = 0;
  while (bytes < total) {
    const before = bytes;
    bytes = Math.min(total, bytes + 1 + int(total / 4));
    const b = bytes;
    calls.push({ name: `copy ${b}`, run: (s) => s.copied(b, total, false) });
    if (next() < 0.2) {
      calls.push({ name: "wait", run: (s) => s.waiting(true) });
      // The wait says the step again with the count it had before orders on their way answered.
      calls.push({ name: `copy stale ${before}`, run: (s) => s.copied(before, total, false) });
      calls.push({ name: "back", run: (s) => s.waiting(false) });
    }
  }
  const lastFiles = 1 + int(found + 1);
  for (let listed = 0; listed <= lastFiles; listed += 1 + int(lastFiles / 2 + 1)) {
    const l = listed;
    calls.push({ name: `last list ${l}`, run: (s) => s.listed(l, true) });
  }
  const lastBytes = 1 + int(100 * 1024 ** 2);
  for (let crossed = 0; crossed <= lastBytes; crossed += 1 + int(lastBytes / 2 + 1)) {
    const c = crossed;
    calls.push({ name: `last copy ${c}`, run: (s) => s.copied(c, lastBytes, true) });
  }
  // An answer before the start, as from an arrive asked by an earlier launch, says nothing.
  if (next() < 0.1) calls.push(...arriveCalls(next));
  calls.push({ name: "start", run: (s) => s.begin("start") });
  wait();
  calls.push(...arriveCalls(next));
  wait();
  calls.push(...arriveCalls(next));
  // Calls an earlier step makes once more after the move went past it.
  for (let late = int(3); late > 0; late -= 1) {
    const earlier = calls[int(calls.length)] as Call;
    calls.push({ name: `late ${earlier.name}`, run: earlier.run });
  }
  // A failure or cancel can come at any call; a cancel calls nothing.
  if (next() < 0.25) {
    const cut = int(calls.length);
    calls.length = cut;
    if (next() < 0.5) calls.push({ name: "failed", run: (s) => s.failed() });
    return { calls, moves: false };
  }
  return { calls, moves: true };
}

describe("a first mate move's whole share", () => {
  it(`never goes down and reaches the whole only once the first mate runs there, across ${CASES} generated moves (seed ${SEED})`, () => {
    const next = seededRandom(SEED);
    let clock = 0;
    for (let index = 0; index < CASES; index += 1) {
      const move = measured(next);
      const resumed = next() < 0.1;
      const steps = new MoveSteps(() => (clock += Math.floor(next() * 30_000)), move, { resumed });
      const { calls, moves } = resumed
        ? { calls: arriveCalls(next), moves: next() < 0.8 }
        : oneMove(next, move);
      if (moves) calls.push({ name: "moved", run: (s) => s.moved() });
      let share = moveShare(steps.snapshot().steps);
      expect(share, `case ${index} at its start`).toBeLessThan(1);
      for (const [at, call] of calls.entries()) {
        call.run(steps);
        const now = moveShare(steps.snapshot().steps);
        const where = `case ${index}, call ${at} (${call.name})`;
        expect(now, where).toBeGreaterThanOrEqual(share);
        if (call.name === "moved") expect(now, where).toBe(1);
        else expect(now, where).toBeLessThan(1);
        share = now;
      }
    }
  });

  // Every sequence of these calls up to BOUND long, then moved or not: the
  // calls the move makes, with a total that grows, a count said again
  // stale, a wait, the last copy, the start and a failure among them.
  const BOUND = 5;
  const ALPHABET: Call[] = [
    { name: "tasks 1/2", run: (s) => s.tasks(1, 2) },
    { name: "tasks 1/3", run: (s) => s.tasks(1, 3) },
    { name: "tasks 3/3", run: (s) => s.tasks(3, 3) },
    { name: "project 1/2", run: (s) => s.projects(1, 2) },
    { name: "list 400", run: (s) => s.listed(400, false) },
    { name: "copy 4 GB", run: (s) => s.copied(4 * GB, 10 * GB, false) },
    { name: "copy 2 GB", run: (s) => s.copied(2 * GB, 10 * GB, false) },
    { name: "wait", run: (s) => s.waiting(true) },
    { name: "back", run: (s) => s.waiting(false) },
    { name: "last list 300", run: (s) => s.listed(300, true) },
    { name: "last copy", run: (s) => s.copied(GB / 2, GB, true) },
    { name: "start", run: (s) => s.begin("start") },
    { name: "failed", run: (s) => s.failed() },
  ];
  const MEASURED: MeasuredMove = {
    projects: 2,
    projectBytes: 3 * GB,
    recordBytes: 10 * GB,
    recordFiles: 1000,
  };

  // Every sequence of the start's own calls up to START_BOUND long: the
  // destination's answers in every order, with the start, a wait and a
  // failure among them.
  const START_BOUND = 6;
  const START_ALPHABET: Call[] = [
    { name: "start", run: (s) => s.begin("start") },
    {
      name: "arrive check 900/1000",
      run: (s) => s.arriving({ phase: "check", done: 900, total: 1000 }),
    },
    {
      name: "arrive place 1000/1000",
      run: (s) => s.arriving({ phase: "place", done: 1000, total: 1000 }),
    },
    { name: "arrive clone 2/2", run: (s) => s.arriving({ phase: "clone", done: 2, total: 2 }) },
    { name: "arrive starting", run: (s) => s.arriving({ phase: "starting" }) },
    {
      name: "arrive check 1/1000",
      run: (s) => s.arriving({ phase: "check", done: 1, total: 1000 }),
    },
    { name: "wait", run: (s) => s.waiting(true) },
    { name: "failed", run: (s) => s.failed() },
  ];

  /** Walks every sequence of `alphabet` up to `bound` long, each with and without moved after it, from `start`. */
  function walkEvery(alphabet: Call[], bound: number, start: () => MoveSteps): number {
    let sequences = 0;
    const check = (sequence: Call[], moves: boolean) => {
      const steps = start();
      let share = moveShare(steps.snapshot().steps);
      const calls = moves
        ? [...sequence, { name: "moved", run: (s: MoveSteps) => s.moved() }]
        : sequence;
      for (const [at, call] of calls.entries()) {
        call.run(steps);
        const now = moveShare(steps.snapshot().steps);
        if (now < share || (call.name === "moved" ? now !== 1 : now >= 1))
          throw new Error(
            `${calls.map((each) => each.name).join(", ")}: the share read ${share} then ${now} at call ${at}`,
          );
        share = now;
      }
      sequences += 1;
    };
    const walk = (sequence: Call[]) => {
      check(sequence, false);
      check(sequence, true);
      if (sequence.length === bound) return;
      for (const call of alphabet) walk([...sequence, call]);
    };
    walk([]);
    return sequences;
  }

  it(`never goes down and reaches the whole only once moved, for every sequence of the start's ${START_ALPHABET.length} calls up to ${START_BOUND} long, after the last copy`, () => {
    const sequences = walkEvery(START_ALPHABET, START_BOUND, () => {
      let clock = 0;
      const steps = new MoveSteps(() => (clock += 1_000), MEASURED);
      steps.copied(GB, GB, true);
      return steps;
    });
    expect(sequences).toBe(
      2 * ((START_ALPHABET.length ** (START_BOUND + 1) - 1) / (START_ALPHABET.length - 1)),
    );
  });

  it(`never goes down and reaches the whole only once moved, for every sequence of ${ALPHABET.length} calls up to ${BOUND} long`, () => {
    const sequences = walkEvery(ALPHABET, BOUND, () => {
      let clock = 0;
      return new MoveSteps(() => (clock += 1_000), MEASURED);
    });
    // Every sequence of 0 to 5 calls, each with and without moved after it.
    expect(sequences).toBe(2 * ((ALPHABET.length ** (BOUND + 1) - 1) / (ALPHABET.length - 1)));
  });
});
