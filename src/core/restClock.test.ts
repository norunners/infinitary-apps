import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RestClock } from "./restClock";

describe("RestClock", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs looks of different periods on one interval, the longer ones on the shorter one's steps", () => {
    const clock = new RestClock(5_000);
    const ran: string[] = [];
    const stops = [
      clock.every(5_000, () => ran.push("5")),
      clock.every(10_000, () => ran.push("10")),
      clock.every(15_000, () => ran.push("15")),
    ];
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(30_000);
    expect(ran).toEqual(["5", "5", "10", "5", "15", "5", "10", "5", "5", "10", "15"]);
    for (const stop of stops) stop();
  });

  it("runs a look at most its period after it joins", () => {
    const clock = new RestClock(5_000);
    const stopFirst = clock.every(5_000, () => {});
    vi.advanceTimersByTime(5_000);
    let runs = 0;
    const stop = clock.every(10_000, () => (runs += 1));
    vi.advanceTimersByTime(9_999);
    expect(runs).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(2);
    stop();
    stopFirst();
  });

  it("holds no timer once its last look stops, and starts one again for the next", () => {
    const clock = new RestClock(5_000);
    const stopA = clock.every(5_000, () => {});
    const stopB = clock.every(10_000, () => {});
    stopA();
    expect(vi.getTimerCount()).toBe(1);
    stopB();
    expect(vi.getTimerCount()).toBe(0);
    let runs = 0;
    const stop = clock.every(5_000, () => (runs += 1));
    vi.advanceTimersByTime(5_000);
    expect(runs).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs every look of a step though one throws, then raises what was thrown", () => {
    const clock = new RestClock(5_000);
    let after = 0;
    const stopThrowing = clock.every(5_000, () => {
      throw new Error("look failed");
    });
    const stop = clock.every(5_000, () => (after += 1));
    expect(() => vi.advanceTimersByTime(5_000)).toThrow("look failed");
    expect(after).toBe(1);
    stopThrowing();
    stop();
  });

  it("does not run a look another one stopped earlier in the same step", () => {
    const clock = new RestClock(5_000);
    let second = 0;
    let stopSecond = () => {};
    const stopFirst = clock.every(5_000, () => stopSecond());
    stopSecond = clock.every(5_000, () => (second += 1));
    vi.advanceTimersByTime(5_000);
    expect(second).toBe(0);
    stopFirst();
  });

  it("refuses a period that is not a whole number of steps", () => {
    const clock = new RestClock(5_000);
    expect(() => clock.every(1_000, () => {})).toThrow("every whole 5000 ms");
    expect(() => clock.every(7_500, () => {})).toThrow("not 7500 ms");
    expect(vi.getTimerCount()).toBe(0);
  });
});
