import { afterEach, describe, expect, it, vi } from "vitest";
import { type Launchctl, watchJobStart } from "./serviceLifecycle";

afterEach(() => {
  vi.useRealTimers();
});

const JOB = "gui/501/com.example.run";

/** A launchd that shows the job started from its `startsAt`th read on, counting each read's time. */
function launchd(startsAt: number) {
  const readAt: number[] = [];
  const launchctl: Launchctl = async (args) => {
    if (args[0] !== "print") return { ok: true, output: "", code: 0 };
    readAt.push(Date.now());
    const runs = readAt.length >= startsAt ? 1 : 0;
    return { ok: true, output: `${JOB} = {\n\truns = ${runs}\n}`, code: 0 };
  };
  return { launchctl, readAt };
}

// The approved plan's window-first part: launchd's start is read again at a short backoff, so a
// job that starts at load is seen started within milliseconds.
describe("watching a job launchd loaded start", () => {
  it("reads again after 10, 20 and 40 ms, doubling up to 250 ms", async () => {
    vi.useFakeTimers({ now: 0 });
    const { launchctl, readAt } = launchd(4);
    const watched = watchJobStart(launchctl, JOB, 0);
    await vi.runAllTimersAsync();
    expect((await watched).start).toBe("started");
    expect(readAt).toEqual([0, 10, 30, 70]);
  });

  it("still waits three seconds for a job that never starts, reading at most every 250 ms", async () => {
    vi.useFakeTimers({ now: 0 });
    const { launchctl, readAt } = launchd(Number.POSITIVE_INFINITY);
    const watched = watchJobStart(launchctl, JOB, 0);
    await vi.runAllTimersAsync();
    expect((await watched).start).toBe("never-started");
    expect(readAt.at(-1)).toBe(3_000);
    const pauses = readAt.slice(1).map((at, n) => at - (readAt[n] ?? 0));
    expect(pauses.slice(0, 6)).toEqual([10, 20, 40, 80, 160, 250]);
    expect(Math.max(...pauses)).toBe(250);
  });
});
