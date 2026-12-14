import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HOME_ARRIVE_ORDER,
  HOME_ARRIVE_PHASES,
  HOME_ARRIVE_STEPS_ORDER,
  HOME_MOVE_MANIFEST_LINES,
  type HomeArriveStep,
  type HomeMoveOrderChannel,
  type HomeMoveProgress,
  moveShare,
} from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import { destination, finished, move, oldHome } from "../../../tests/helpers/homeMoveHarness";
import { DeviceOutOfReachError } from "../connection/connection";
import { HOME_ARRIVING_DIR, type IncomingHomeMove } from "./arriving";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite backups and files crossing between two folders: five times
// the slowest test's measured run (1.7 s), rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

// INF-13037's approved plan, part move-start-steps: while the destination
// starts the first mate, the start's row counts "files checked, the record
// put in place, project i of n cloned, then the first mate starting", and
// "a computer that does not answer the order leaves the segment showing
// time so far".
describe("the start on the destination, counted", () => {
  it("answers where its arrive stands, its steps in order with the list's files and the projects as totals, and null before and after", async () => {
    const old = oldHome();
    const to = destination();
    const seen: (HomeArriveStep | null)[] = [];
    let atStart: unknown;
    let listed = 0;
    let moveId = "";
    const incoming: IncomingHomeMove = to.incomingAt(async () => {
      atStart = await incoming.answer(HOME_ARRIVE_STEPS_ORDER, [{ move: moveId }]);
      to.started.push(to.homeData);
      return true;
    });
    const asked = (channel: string, args: unknown) =>
      incoming
        .answer(channel as HomeMoveOrderChannel, args)
        .then((answer) => JSON.parse(JSON.stringify(answer ?? null)));
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        if (channel !== HOME_ARRIVE_ORDER) return asked(channel, sent);
        moveId = sent[0].move;
        const lines = join(
          to.homeData,
          "work",
          HOME_ARRIVING_DIR,
          moveId,
          "files",
          HOME_MOVE_MANIFEST_LINES,
        );
        // The list's first line names the projects; each later line is one file.
        listed = readFileSync(lines, "utf8").split("\n").filter(Boolean).length - 1;
        const ask = () => asked(HOME_ARRIVE_STEPS_ORDER, [{ move: moveId }]);
        seen.push(await ask());
        // Every turn the arrive gives back is given back at once, so an ask
        // between two of its files is answered between them.
        let clock = performance.now();
        const turns = vi.spyOn(performance, "now").mockImplementation(() => (clock += 1_000));
        let arriving = true;
        const watching = (async () => {
          while (arriving) {
            seen.push(await ask());
            await new Promise((resolve) => setImmediate(resolve));
          }
        })();
        try {
          return await asked(channel, sent);
        } finally {
          arriving = false;
          await watching;
          turns.mockRestore();
          seen.push(await ask());
        }
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(seen[0]).toBeNull();
    expect(seen.at(-1)).toBeNull();
    expect(atStart).toEqual({ phase: "starting" });
    const answers = seen.filter((answer): answer is HomeArriveStep => answer !== null);
    const order = answers
      .map((answer) => answer.phase)
      .filter((phase, at, all) => phase !== all[at - 1] && phase !== "starting");
    expect(order).toEqual(["check", "place", "clone"]);
    for (const phase of ["check", "place"] as const) {
      const counts = answers.filter((answer) => answer.phase === phase);
      expect(counts.length).toBeGreaterThan(1);
      for (const [at, count] of counts.entries()) {
        expect(count.total).toBe(listed);
        expect(count.done).toBeLessThanOrEqual(listed);
        expect(count.done).toBeGreaterThanOrEqual(counts[at - 1]?.done ?? 0);
      }
    }
    // The old home keeps one project.
    for (const answer of answers.filter((each) => each.phase === "clone"))
      expect(answer).toEqual({ phase: "clone", done: 1, total: 1 });
  });

  it("counts the start by what the destination says while it starts the first mate, short of the whole until it runs there", async () => {
    const old = oldHome();
    const seen: HomeMoveProgress[] = [];
    const to = destination(async () => {
      // The first mate starts there only once the start's row said so.
      await vi.waitFor(() =>
        expect(seen.some((each) => each.move?.steps.at(-1)?.phase === "starting")).toBe(true),
      );
      to.started.push(to.homeData);
      return true;
    });
    const { outgoing, progress, orders } = move(old, to, {
      speaksArriveSteps: (id) => id === "mini",
      arriveStepsAskMs: 5,
      emit: (step) => seen.push(step),
    });
    await outgoing.start("mini");
    expect(await finished(seen)).toMatchObject({ stage: "moved" });
    expect(progress).toEqual([]);
    expect(orders).toContain(HOME_ARRIVE_STEPS_ORDER);
    const starts = seen
      .filter((each) => each.stage === "arriving")
      .map((each) => each.move?.steps.at(-1));
    const starting = starts.find((start) => start?.phase === "starting");
    // Three of the arrive's four steps done: three quarters of the start.
    expect(starting).toMatchObject({ state: "now", fill: 0.75 });
    let at = -1;
    for (const start of starts) {
      const phase = start?.phase ? HOME_ARRIVE_PHASES.indexOf(start.phase) : -1;
      expect(phase).toBeGreaterThanOrEqual(at);
      at = phase;
    }
    for (const each of seen.slice(0, -1)) expect(moveShare(each.move?.steps ?? [])).toBeLessThan(1);
    expect(moveShare(seen.at(-1)?.move?.steps ?? [])).toBe(1);
  });

  it("never asks a destination without the change, and a read it cannot answer changes nothing the move does", async () => {
    // A destination without home-move-arrive-steps: never asked, its start counting nothing.
    // Its start takes ten asks' time, so an ask it should never get would come in it.
    const olderTo = destination(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      olderTo.started.push(olderTo.homeData);
      return true;
    });
    const older = move(oldHome(), olderTo, { speaksArriveSteps: () => false, arriveStepsAskMs: 5 });
    await older.outgoing.start("mini");
    expect(await finished(older.progress)).toMatchObject({ stage: "moved" });
    expect(older.orders).not.toContain(HOME_ARRIVE_STEPS_ORDER);
    expect(older.progress.some((each) => each.move?.steps.at(-1)?.phase)).toBe(false);

    // One with it whose every read goes out of reach or is refused, while its start takes a while.
    let reads = 0;
    const to = destination(async () => {
      await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(4));
      to.started.push(to.homeData);
      return true;
    });
    const { outgoing, progress, handOvers } = move(oldHome(), to, {
      speaksArriveSteps: () => true,
      arriveStepsAskMs: 5,
      ask: async (_id, channel, args) => {
        if (channel === HOME_ARRIVE_STEPS_ORDER) {
          reads += 1;
          throw reads % 2 ? new DeviceOutOfReachError() : new Error("No such order here.");
        }
        const answer = await to.incoming.answer(
          channel as HomeMoveOrderChannel,
          JSON.parse(JSON.stringify(args)),
        );
        return JSON.parse(JSON.stringify(answer));
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(to.started).toHaveLength(1);
    expect(handOvers).toEqual([expect.objectContaining({ homeNumber: 2 })]);
    expect(progress.map((each) => each.text)).not.toContain(HOME_MOVE_WORDS.waitingFor("Mac mini"));
    const start = progress.at(-2)?.move?.steps.at(-1);
    expect(start).toMatchObject({ state: "now", fill: 0 });
    expect(start).not.toHaveProperty("phase");
  });
});
