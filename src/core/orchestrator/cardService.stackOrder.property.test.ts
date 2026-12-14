import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";

// The captain's ask (INF-11095): "within each card priority group we order by
// task priority (important first)", as the approved plan writes its rules for
// the stack the core sends:
// 1. A card is never ahead of a card with a higher card priority.
// 2. Inside one card priority group, a card is never ahead of a card about a
//    more urgent task.
// 3. Cards with the same card priority and task rank go oldest first.
// Each case builds a stack on the real card service and task record - crew
// notes and questions on tasks, the app's own cards with no task, a card on a
// task the record does not know, a reviewer's finding card and first mate
// decisions naming tasks - then changes task priorities one at a time, and
// checks the rules on the snapshot and on the last push after every change.
// Each card's expected task rank is worked out from the case's own tasks,
// never read from the code. The fourth rule, that a reorder never changes the
// shown card, is the window's (`stackReorder.bounded.test.ts`).

const CASES = 60;
const CHANGES = 6;
const SEED = 0x11095;

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const NORMAL = 2;
const question = (title: string) => ({
  title,
  body: `<p>${title}</p>`,
  actions: [
    { id: "yes", label: "Yes", default: true },
    { id: "no", label: "No" },
  ],
});
const note = (title: string) => ({ title, body: `<p>${title}</p>`, actions: [] });

type Expected = (card: Card) => number;

/** Every pair in the order holds the three rules; the message names the pair that breaks one. */
function brokenRule(order: readonly Card[], rank: Expected): string | undefined {
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      const a = order[i] as Card;
      const b = order[j] as Card;
      if (b.priority > a.priority) return `1: ${a.title} is ahead of higher ${b.title}`;
      if (b.priority < a.priority) continue;
      if (rank(b) < rank(a)) return `2: ${a.title} is ahead of more urgent ${b.title}`;
      if (rank(b) === rank(a) && b.createdAt < a.createdAt)
        return `3: ${a.title} is ahead of older ${b.title}`;
    }
  return undefined;
}

describe("the stack's order by card priority, task rank and age (INF-11095)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it(`holds its three rules on ${CASES} seeded stacks through ${CHANGES} priority changes each`, () => {
    const next = random(SEED);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    for (let run = 0; run < CASES; run++) {
      let clock = 1_000;
      const { tasks, make, pushes } = setup(undefined, () => (clock += 1));
      const priorities = new Map<string, number>();
      const taskCount = 1 + Math.floor(next() * 4);
      for (let t = 0; t < taskCount; t++) {
        const id = `t${t}`;
        seedTask(tasks, { id, title: `Task ${t}`, status: "running" });
        // A task left at its default is normal.
        const priority = next() < 0.2 ? NORMAL : pick([0, 1, 2, 3]);
        if (priority !== NORMAL) tasks.updateFields(id, { priority }, "firstmate");
        priorities.set(id, priority);
      }
      const taskIds = [...priorities.keys()];
      const cards = make();
      /** Each card's expected rank, from the case's tasks as they stand now. */
      const rankOf = new Map<string, () => number>();
      const cardCount = 2 + Math.floor(next() * 6);
      for (let c = 0; c < cardCount; c++) {
        const title = `Card ${c}`;
        const kind = pick(["note", "question", "host", "unknown", "review", "firstmate"] as const);
        if (kind === "note" || kind === "question") {
          const taskId = pick(taskIds);
          const id = cards.emitCrewmateCard(
            taskId,
            kind === "note" ? note(title) : question(title),
            "m",
          );
          rankOf.set(id, () => priorities.get(taskId) ?? NORMAL);
        } else if (kind === "host") {
          const id = `card-host-${c}`;
          cards.hostCards.raiseHostCard({
            id,
            title,
            meta: "host",
            body: `<p>${title}</p>`,
            actions: next() < 0.5 ? [] : [{ id: "ok", label: "OK", variant: "primary" }],
          });
          rankOf.set(id, () => NORMAL);
        } else if (kind === "unknown") {
          const id = `card-gone-${c}`;
          cards.put({
            id,
            taskId: `gone-${c}`,
            author: "crewmate",
            meta: "crewmate",
            title,
            body: `<p>${title}</p>`,
            priority: pick([15, 30]),
            status: "ready",
            actions: [],
            createdAt: clock++,
          });
          rankOf.set(id, () => NORMAL);
        } else if (kind === "review") {
          const builder = pick(taskIds);
          const review = `review-${c}`;
          seedTask(tasks, {
            id: review,
            title: `Review ${c}`,
            status: "running",
            parentId: builder,
            shape: { kind: "review", kind_source: "host:review", basis: "builder" },
          });
          tasks.updateFields(review, { priority: pick([0, 1, 2, 3]) }, "firstmate");
          const id = cards.emitCrewmateCard(review, { ...question(title), asking: true }, "m");
          rankOf.set(id, () => priorities.get(builder) ?? NORMAL);
        } else {
          const id = cards.addFirstmateCard(question(title));
          const named = taskIds.filter(() => next() < 0.4);
          tasks.capture.fileDecision({ id: `d${c}`, title, cardId: id, related: named });
          rankOf.set(id, () =>
            named.length === 0
              ? NORMAL
              : Math.min(...named.map((taskId) => priorities.get(taskId) ?? NORMAL)),
          );
        }
      }
      const expected: Expected = (card) => {
        const rank = rankOf.get(card.id);
        if (!rank) throw new Error(`case ${run}: no expected rank for ${card.title}`);
        return rank();
      };
      const check = (when: string) => {
        const order = cards.snapshot();
        expect(order).toHaveLength(cardCount);
        expect(brokenRule(order, expected), `case ${run}, ${when}`).toBeUndefined();
        expect(
          pushes.at(-1)?.map((card) => card.id),
          `case ${run}, ${when}: the last push`,
        ).toEqual(order.map((card) => card.id));
      };
      vi.runAllTimers();
      check("as built");
      for (let change = 0; change < CHANGES; change++) {
        const taskId = pick(taskIds);
        const priority = pick([0, 1, 2, 3]);
        tasks.updateFields(taskId, { priority }, "firstmate");
        priorities.set(taskId, priority);
        vi.runAllTimers();
        check(`after ${taskId} became P${priority}`);
      }
      cards.dispose();
    }
  });
});
