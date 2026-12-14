import { describe, expect, it } from "vitest";
import { LaunchMarks, StartTimings } from "./startTimings";

// INF-9443 / INF-9464: write each core start step's duration to run.log
// via `[start] <step>: <ms> ms` and `[start] total: <ms> ms`.

describe("StartTimings", () => {
  it("logs each step duration and total elapsed time in milliseconds", () => {
    const ticks = [100, 114.6, 150.2, 225.4];
    let index = 0;
    const lines: string[] = [];
    const timings = new StartTimings(
      (line) => lines.push(line),
      () => ticks[index++] ?? 225.4,
    );

    expect(Math.round(timings.mark("saved-data check"))).toBe(15);
    expect(Math.round(timings.mark("database open"))).toBe(36);
    expect(Math.round(timings.finish())).toBe(125);

    expect(lines).toEqual([
      "[start] saved-data check: 15 ms",
      "[start] database open: 36 ms",
      "[start] total: 125 ms",
    ]);
  });

  it("clamps backwards clock readings to 0 ms", () => {
    const ticks = [500, 490, 480];
    let index = 0;
    const lines: string[] = [];
    const timings = new StartTimings(
      (line) => lines.push(line),
      () => ticks[index++] ?? 480,
    );

    expect(timings.mark("shell path")).toBe(0);
    expect(timings.finish()).toBe(0);
    expect(lines).toEqual(["[start] shell path: 0 ms", "[start] total: 0 ms"]);
  });
});

// The approved plan's window-first part: the window's process records when its launch reached
// each moment, from the process's start, beside the core's start steps.
describe("LaunchMarks", () => {
  it("logs each moment once, in milliseconds from the process's start", () => {
    const ticks = [412.4, 530.6, 811.2, 1290.5];
    let index = 0;
    const lines: string[] = [];
    const marks = new LaunchMarks(
      (line) => lines.push(line),
      () => ticks[index++] ?? 9_999,
    );

    marks.mark("appReady");
    marks.mark("windowCreated");
    marks.mark("firstFrame");
    marks.mark("firstMateConnected");
    // A first mate that welcomes the window again is not the launch.
    marks.mark("firstMateConnected");

    expect(lines).toEqual([
      "[launch] app ready: 412 ms",
      "[launch] window created: 531 ms",
      "[launch] first frame: 811 ms",
      "[launch] first mate connected: 1291 ms",
    ]);
  });
});
