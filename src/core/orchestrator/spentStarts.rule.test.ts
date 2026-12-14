/**
 * The rule the captain's Run on choice makes (docs/routing.md, "A start a
 * spent allowance stops"; the plan behind it: the captain's answer holds for
 * later starts "until the reset", as a typed fact that ends there):
 *
 *   A task starts on the captain's held model only when that computer and
 *   level's spent allowance stopped it, after the captain chose that model on
 *   the card there and before the allowance resets; model selection is
 *   offered that model for a computer and level (`SpentStarts.held`) exactly
 *   then; and the card is gone once the allowance resets or the app restarts.
 *
 * And the rules INF-10769 adds, so a card never asks about work already
 * running or an allowance already back:
 *
 *   A level's card is gone once every task it stopped has started by any
 *   path; and a reading that shows that level's allowance back before its
 *   reset ends the captain's held model there as the reset does, and takes
 *   the card down.
 *
 * A bounded check: every order of up to four events - two stops at one level,
 * a stop at another, Run on or Wait at either, a stopped task starting by
 * another path, a reading with room at the stopped level, the clock up to
 * just before or past the reset, a restart - runs on the real `SpentStarts` with a
 * reset three hours away and one forty days away, past setTimeout's longest
 * delay. The expected answer is the rule's own bookkeeping below, never the
 * code's. Every reading here names a reset; a reading with none, where the
 * choice covers only the listed tasks, rests on spentStarts.test.ts.
 */
import type { Slot } from "@shared/modelSlots";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewCore } from "./crewCore";
import { SpentStart, SpentStarts, spentStartCardId } from "./spentStarts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const HAIKU = "anthropic-claude/claude-haiku-5-5";
const KEYS = { hard: "high", normal: "medium" } as const satisfies Record<string, Slot>;
type Key = keyof typeof KEYS;

const EVENTS = [
  { kind: "stop", task: "t1", key: "hard" },
  { kind: "stop", task: "t2", key: "hard" },
  { kind: "stop", task: "t3", key: "normal" },
  { kind: "run", key: "hard" },
  { kind: "run", key: "normal" },
  { kind: "wait", key: "hard" },
  { kind: "start", task: "t1" },
  { kind: "room", key: "hard" },
  { kind: "almost-reset" },
  { kind: "past-reset" },
  { kind: "restart" },
] as const;
type Event = (typeof EVENTS)[number];

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  const shorter = sequences(length - 1);
  return [
    ...shorter,
    ...shorter.filter((s) => s.length === length - 1).flatMap((s) => EVENTS.map((e) => [...s, e])),
  ];
}

/** The app around `SpentStarts`: open tasks, the host card stack, and the starts it asks for. */
function world(resetsAt: number) {
  const cards = new Map<string, { id: string; author: "host" }>();
  const starts: { taskId: string; model: string; at: number }[] = [];
  const models = new Map<string, string>();
  const statuses = new Map<string, "open" | "active">();
  const back = new Set<Slot>();
  const core = {
    now: () => Date.now(),
    disposed: () => false,
    hooks: () => ({ notifyOp: () => undefined }),
    tasks: { has: () => false },
    starts: {
      startQueuedNow: async (taskId: string) => {
        starts.push({ taskId, model: models.get(taskId) ?? "", at: Date.now() });
      },
    },
    placement: {
      routesOnLadder: async (_deviceId: string, shape: { intelligence?: Slot }) =>
        shape.intelligence !== undefined && back.has(shape.intelligence),
    },
    options: {
      tasks: {
        onChange: () => () => undefined,
        get: (id: string) => ({ id, key: id, title: id, status: statuses.get(id) ?? "open" }),
        updateFields: (id: string, fields: { model: string }) => models.set(id, fields.model),
      },
    },
    cards: {
      values: () => cards.values(),
      hostCards: {
        raiseHostCard: (card: { id: string }) =>
          cards.set(card.id, { id: card.id, author: "host" }),
        withdrawHostCard: (id: string) => cards.delete(id),
      },
    },
  } as unknown as CrewCore;
  const stop = (key: Key) =>
    new SpentStart({
      deviceId: "local",
      who: "This computer",
      where: "This computer",
      bucket: KEYS[key],
      spent: {
        providers: ["anthropic-claude"],
        resetsAt,
        room: [{ model: HAIKU, label: "Claude Haiku 5.5" }],
        withRoom: [HAIKU],
      },
    });
  return { core, cards, starts, stop, statuses, back };
}

async function run(events: readonly Event[], resetIn: number): Promise<void> {
  const resetsAt = Date.now() + resetIn;
  const { core, cards, starts, stop, statuses, back } = world(resetsAt);
  let spent = new SpentStarts(core);
  // The rule's bookkeeping, per level, since the last restart.
  const stopped = { hard: new Set<string>(), normal: new Set<string>() };
  const chose: Partial<Record<Key, number>> = {};
  const cardOf = (key: Key) => spentStartCardId("local", KEYS[key]);
  for (const event of events) {
    const before = starts.length;
    const now = Date.now();
    if (event.kind === "stop") {
      if (now < resetsAt) stopped[event.key].add(event.task);
      statuses.set(event.task, "open");
      spent.failed(event.task, stop(event.key));
    } else if (event.kind === "start") {
      statuses.set(event.task, "active");
      spent.started(event.task);
    } else if (event.kind === "room") {
      // The reading's allowance is back before the reset; past it the reset already ended it.
      stopped[event.key].clear();
      delete chose[event.key];
      back.add(KEYS[event.key]);
      await spent.allowanceRead("local");
      back.delete(KEYS[event.key]);
    } else if (event.kind === "run" || event.kind === "wait") {
      // A click needs the card in front of the captain; the click takes it down.
      if (cards.has(cardOf(event.key))) {
        cards.delete(cardOf(event.key));
        if (event.kind === "run" && now < resetsAt) chose[event.key] = now;
        spent.answer("local", KEYS[event.key], event.kind === "run" ? HAIKU : "");
      }
    } else if (event.kind === "almost-reset") {
      if (resetsAt - 60_000 > now) vi.advanceTimersByTime(resetsAt - 60_000 - now);
    } else if (event.kind === "past-reset") {
      if (resetsAt + 60_000 > now) vi.advanceTimersByTime(resetsAt + 60_000 - now);
    } else {
      spent = new SpentStarts(core);
      spent.withdrawLeftovers();
      stopped.hard.clear();
      stopped.normal.clear();
      delete chose.hard;
      delete chose.normal;
    }
    vi.advanceTimersByTime(0);
    const at = Date.now();
    for (const start of starts.slice(before)) {
      const key = (Object.keys(KEYS) as Key[]).find((k) => stopped[k].has(start.taskId));
      const chosen = key === undefined ? undefined : chose[key];
      expect(start.model, `${start.taskId} started on the held model`).toBe(HAIKU);
      expect(chosen, `${start.taskId} started with no Run on there`).toBeDefined();
      expect(start.at, `${start.taskId} started at or past the reset`).toBeLessThan(resetsAt);
    }
    for (const key of Object.keys(KEYS) as Key[]) {
      const holds = chose[key] !== undefined && at < resetsAt;
      expect(spent.held("local", KEYS[key]), `${key} held model`).toBe(holds ? HAIKU : undefined);
      if (at >= resetsAt || stopped[key].size === 0)
        expect(cards.has(cardOf(key)), `${key} card up past its reset, restart or room`).toBe(
          false,
        );
      if ([...stopped[key]].every((taskId) => statuses.get(taskId) === "active"))
        expect(cards.has(cardOf(key)), `${key} card up with all its work started`).toBe(false);
    }
  }
}

describe("the captain's held model ends at the reset", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.parse("2026-12-04T17:00:00Z"));
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  const orders = sequences(4);

  it.each([
    ["three hours", 3 * HOUR],
    ["forty days, past setTimeout's longest delay", 40 * DAY],
  ])("holds over every order of up to four events with a reset %s away", async (_, resetIn) => {
    const start = Date.now();
    for (const events of orders) {
      vi.clearAllTimers();
      vi.setSystemTime(start);
      try {
        await run(events, resetIn);
      } catch (error) {
        throw new Error(`${events.map((e) => Object.values(e).join(" ")).join(", ")}: ${error}`);
      }
    }
    expect(orders).toHaveLength(1 + 11 + 121 + 1331 + 14641);
  });
});
