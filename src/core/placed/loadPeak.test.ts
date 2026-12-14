import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type LoadJournalEntry, LoadLine, type LoadPeak, PEAK_WAIT_MS } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-10486 part run-peak-line, the captain's pick "callers can size later runs from what
// they used" (#740: a busy Linux work computer booked about 65 GiB for runs that used about
// 16.6 GiB). The line keeps each running run's highest summed resident memory, writes it in
// the run's exited and release journal entries, and answers it to the run's wrapper when its
// program ends (docs/heavy-runs.md, "Asking and running" and "The journal").
// Fixture: recorded Mac ps rows: a crewmate's shell (4210) runs the outer wrapper (4301),
// which started the run's group leader (4302); the 14-processor reading with 9.5 idle, so a
// 4-processor, 2 GiB run starts at its first claim.

const gib = 1024 ** 3;
const kib = 1024;
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const demand = { cpu: 4, memoryBytes: 2 * gib };
const CALLER = 4301;
const GROUP = 4302;
const wrapper = (): ProcessReading[] =>
  processesFromPs(`  ${CALLER}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026\n`) ?? [];
/** The group: its leader and its program, together `rssKib` of resident memory. */
const group = (rssKib: number): ProcessReading[] =>
  processesFromPs(`  ${GROUP}  ${CALLER}  ${GROUP} 0:00.03  3100 Tue Nov  3 21:25:10 2026
  4310  ${GROUP}  ${GROUP} 0:41.20  ${rssKib - 3100} Tue Nov  3 21:25:11 2026
`) ?? [];

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

async function started() {
  const dir = scratchDir("load-peak-");
  let rows = [...wrapper(), ...group(3100 + 2800)];
  let live = true;
  const signals: string[] = [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => 0,
    wallClock: () => 0,
    processes: async () => rows,
    groupExists: (pid) => pid === GROUP && live,
    stopGroup: (_group, signal) => signals.push(signal),
  });
  lines.push(line);
  line.observe(reading, rows);
  const run = await line.forTask("INF-10498").claim({ pid: GROUP, demand });
  if (run.state !== "running" || !run.id) throw new Error("the run starts at its first claim");
  const journal = (): LoadJournalEntry[] =>
    readFileSync(join(dir, "journal.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((text) => JSON.parse(text) as LoadJournalEntry);
  return {
    line,
    signals,
    id: run.id,
    journal,
    release: () => journal().find((entry) => entry.event === "release" && entry.hold === run.id),
    /** A fresh reading: the group, at this size, only while it lives. */
    read: (rssKib: number) => {
      rows = live ? [...wrapper(), ...group(rssKib)] : wrapper();
      line.observe(reading, rows);
    },
    /** A reading the sampler took before the group ended, landing after it. */
    late: (rssKib: number) => line.observe(reading, [...wrapper(), ...group(rssKib)]),
    end: () => {
      live = false;
      rows = wrapper();
    },
    leaveHelper: (rssKib: number) => {
      rows = [
        ...wrapper(),
        ...(processesFromPs(
          `19260     1  ${GROUP} 0:00.04  ${rssKib} Tue Nov  3 21:31:44 2026\n`,
        ) ?? []),
      ];
      line.observe(reading, rows);
    },
  };
}

describe("a run's measured peak", () => {
  // Rule: when a declared run's program has ended and its group with it, the peak its wrapper
  // reads is the peak its release entry writes, and both are the highest summed resident memory
  // of the readings that listed its group while it held its place, with their count.
  // Bounded check: every order of two fresh readings (1.5 GiB and 3 GiB), the group's end, a
  // reading taken before that end but landing after it (2.5 GiB), and the wrapper's request,
  // with the end before the request and the late reading: 40 orders, each on a fresh line.
  type Event = "r1" | "r2" | "end" | "late" | "ask";
  const sizes = { r1: 1536 * 1024, r2: 3 * 1024 * 1024, late: 2560 * 1024 };
  const orders: Event[][] = [];
  const permute = (rest: Event[], order: Event[]) => {
    if (!rest.length) {
      const at = (event: Event) => order.indexOf(event);
      if (at("end") < at("ask") && at("end") < at("late")) orders.push(order);
      return;
    }
    for (const event of rest)
      permute(
        rest.filter((other) => other !== event),
        [...order, event],
      );
  };
  permute(["r1", "r2", "end", "late", "ask"], []);

  it("covers 40 orders", () => {
    expect(orders).toHaveLength(40);
  });

  for (const order of orders)
    it(order.join(" "), async () => {
      const f = await started();
      // What the rule says the run measured, worked out from the order alone.
      let held = true;
      let ended = false;
      let peakKib: number | undefined;
      let readings = 0;
      const measure = (rssKib: number) => {
        peakKib = Math.max(peakKib ?? 0, rssKib);
        readings += 1;
      };
      let answer: LoadPeak | undefined;
      for (const event of order) {
        if (event === "end") {
          ended = true;
          f.end();
        } else if (event === "late") {
          if (held) measure(sizes.late);
          f.late(sizes.late);
        } else if (event === "ask") {
          held = false;
          answer = await f.line.forTask("INF-10498").peak(CALLER);
        } else {
          if (held && !ended) measure(sizes[event]);
          else held = false;
          f.read(sizes[event]);
        }
      }
      const expected =
        peakKib === undefined ? { readings: 0 } : { peakBytes: peakKib * kib, readings };
      expect(answer).toEqual({ id: f.id, demand, ...expected, ended: true });
      const release = f.release();
      expect(release).toMatchObject(expected);
      expect(release?.peakBytes).toBe(answer?.peakBytes);
      expect(f.journal().filter((entry) => entry.event === "release")).toHaveLength(1);
    });

  it("says a run that ended before any reading was not measured", async () => {
    const f = await started();
    f.end();
    const answer = await f.line.forTask("INF-10498").peak(CALLER);
    expect(answer).toEqual({ id: f.id, demand, readings: 0, ended: true });
    expect(f.release()).toMatchObject({ readings: 0 });
    expect(f.release()).not.toHaveProperty("peakBytes");
  });

  it("writes the peak so far when the program exits and waits for a group the program left running", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const f = await started();
    f.read(3 * 1024 * 1024);
    f.leaveHelper(7980);
    expect(f.journal().find((entry) => entry.event === "exited")).toMatchObject({
      residentBytes: 7980 * kib,
      peakBytes: 3 * gib,
      readings: 2,
    });
    const asked = f.line.forTask("INF-10498").peak(CALLER);
    await vi.advanceTimersByTimeAsync(PEAK_WAIT_MS + 200);
    expect(await asked).toEqual({
      id: f.id,
      demand,
      peakBytes: 3 * gib,
      readings: 2,
      ended: false,
    });
    expect(f.release()).toBeUndefined();
  });

  // Review finding peak-loses-cancel-reason: the wrapper's request can see a cancelled run's
  // group end before the cancel's own poll does; the release still names the cancel.
  it("keeps the cancel as the release reason when the peak request sees the group end first", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const f = await started();
    f.read(2 * 1024 * 1024);
    const cancelled = f.line.forTask("INF-10498").cancel(f.id);
    await vi.waitFor(() => expect(f.signals).toEqual(["SIGTERM"]));
    f.end();
    const answer = await f.line.forTask("INF-10498").peak(CALLER);
    expect(answer).toEqual({ id: f.id, demand, peakBytes: 2 * gib, readings: 1, ended: true });
    await vi.advanceTimersByTimeAsync(200);
    expect(await cancelled).toEqual({ id: f.id, state: "running", signal: "TERM" });
    expect(f.release()).toMatchObject({ why: "its task cancelled it", peakBytes: 2 * gib });
    expect(f.journal().filter((entry) => entry.event === "release")).toHaveLength(1);
  });

  it("answers another task as if the run did not exist", async () => {
    const f = await started();
    f.read(2 * 1024 * 1024);
    f.end();
    await expect(f.line.forTask("INF-24").peak(CALLER)).rejects.toThrow(
      "This task has no run started by that process in this computer's line.",
    );
    expect(f.release()).toBeUndefined();
  });
});
