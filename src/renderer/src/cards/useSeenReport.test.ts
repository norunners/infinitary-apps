import { readsSeenUpdate } from "@shared/contractFeatures";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportDrawnUpdate, reportWhileHere, sendUntilTaken, type Touches } from "./useSeenReport";

// INF-2022: an updated desktop against an older home must send no unsupported request.
const drawn = {
  id: "card-findings",
  offerId: "findings-offer",
  lifecycleId: "findings-life",
  currentUpdateId: "released-answer",
};

describe("drawn update request compatibility", () => {
  it("uses only the legacy two-argument sighting when the home did not advertise shared marks", async () => {
    const seen = vi.fn(async () => ({ ok: true as const }));
    const seenUpdate = vi.fn(async () => {
      throw new Error("Unsupported request");
    });
    await reportDrawnUpdate(drawn, readsSeenUpdate(undefined, undefined), { seen, seenUpdate });
    await reportDrawnUpdate(drawn, readsSeenUpdate("12.0.0", ["another-change"]), {
      seen,
      seenUpdate,
    });
    expect(seen.mock.calls).toEqual([
      [drawn.id, drawn.offerId],
      [drawn.id, drawn.offerId],
    ]);
    expect(seenUpdate).not.toHaveBeenCalled();
  });

  it("uses the exact released identifier only when supported, never falling back for an unidentified update", async () => {
    const seen = vi.fn(async () => ({ ok: true as const }));
    const seenUpdate = vi.fn(async () => ({ ok: true as const }));
    // An older home names the change; a home on major 13 or later folds the name in.
    await reportDrawnUpdate(drawn, readsSeenUpdate("12.0.0", ["card-current-update-seen"]), {
      seen,
      seenUpdate,
    });
    await reportDrawnUpdate(drawn, readsSeenUpdate(PROTOCOL_VERSION, []), { seen, seenUpdate });
    expect(seenUpdate.mock.calls).toEqual([
      [drawn.id, drawn.lifecycleId, drawn.currentUpdateId],
      [drawn.id, drawn.lifecycleId, drawn.currentUpdateId],
    ]);
    await reportDrawnUpdate(
      { ...drawn, currentUpdateId: undefined },
      readsSeenUpdate(PROTOCOL_VERSION, undefined),
      { seen, seenUpdate },
    );
    expect(seenUpdate).toHaveBeenCalledTimes(2);
    expect(seen).not.toHaveBeenCalled();
  });
});

/**
 * A computer whose keyboard and mouse a test touches: the system's idle
 * reading counts whole seconds since the last touch, as Electron's
 * `powerMonitor.getSystemIdleTime` does, and a touch in the window is heard
 * at once.
 */
function computer(lastTouch: number) {
  const listeners = new Set<() => void>();
  let systemTouch = lastTouch;
  let windowTouch = Number.NEGATIVE_INFINITY;
  const touches: Touches = {
    now: () => Date.now(),
    idleSeconds: async () => Math.floor((Date.now() - systemTouch) / 1000),
    lastWindowTouch: () => windowTouch,
    onWindowTouch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    touches,
    /** A key or the mouse somewhere on the computer, which only the system's reading sees. */
    touchElsewhere: () => {
      systemTouch = Date.now();
    },
    /** A key in this window, which the page hears itself. */
    touchWindow: () => {
      systemTouch = Date.now();
      windowTouch = Date.now();
      for (const listener of listeners) listener();
    },
  };
}

const here = { away: false, watched: true };

// INF-7038's approved plan, Part 1: a window marks a card seen only while someone is there.
describe("a drawn update is reported only while someone is at the computer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-11-26T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("drawn while the screen is locked, it is reported only after the unlock", async () => {
    // Touched just before and during the lock, so only the lock holds the report.
    const pc = computer(Date.now() - 3_000);
    const report = vi.fn();
    reportWhileHere({ away: true, watched: true }, Date.now(), report, pc.touches);
    pc.touchWindow();
    await vi.advanceTimersByTimeAsync(60_000);
    pc.touchElsewhere();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(report).not.toHaveBeenCalled();
    // Unlocking is typing the password; the window draws the card anew once the lock ends.
    pc.touchElsewhere();
    reportWhileHere(here, Date.now(), report, pc.touches);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("drawn 30 seconds after the last touch, it waits for the next touch", async () => {
    const pc = computer(Date.now() - 30_000);
    const report = vi.fn();
    reportWhileHere(here, Date.now(), report, pc.touches);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(report).not.toHaveBeenCalled();
    pc.touchElsewhere();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("the same card is reported at once when the window itself is touched", async () => {
    const pc = computer(Date.now() - 30_000);
    const report = vi.fn();
    reportWhileHere(here, Date.now(), report, pc.touches);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(report).not.toHaveBeenCalled();
    pc.touchWindow();
    expect(report).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("drawn 3 seconds after a touch, it is reported at once", async () => {
    const pc = computer(Date.now() - 3_000);
    const report = vi.fn();
    reportWhileHere(here, Date.now(), report, pc.touches);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("a computer that cannot tell reports at once, as before", () => {
    const pc = computer(Date.now() - 600_000);
    const report = vi.fn();
    reportWhileHere({ away: false, watched: false }, Date.now(), report, pc.touches);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("a stopped wait never reports", async () => {
    const pc = computer(Date.now() - 30_000);
    const report = vi.fn();
    const stop = reportWhileHere(here, Date.now(), report, pc.touches);
    stop();
    pc.touchWindow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(report).not.toHaveBeenCalled();
  });
});

// INF-13019, piece 2: a sighting the owner did not take was never sent again.
describe("a sighting the owner did not take goes again", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is sent again after each wait until one is taken", async () => {
    const attempt = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("the link dropped"))
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValue(undefined);
    sendUntilTaken(attempt);
    await vi.advanceTimersByTimeAsync(0);
    expect(attempt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(attempt).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(attempt).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempt).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it("keeps the last wait between tries for as long as it runs", async () => {
    const attempt = vi.fn(() => Promise.reject(new Error("refused")));
    sendUntilTaken(attempt);
    const waits = 2_000 + 5_000 + 15_000 + 30_000;
    await vi.advanceTimersByTimeAsync(waits + 2 * 30_000);
    expect(attempt).toHaveBeenCalledTimes(1 + 4 + 2);
  });

  it("sends nothing more once stopped, as when the update leaves the front", async () => {
    const attempt = vi.fn(() => Promise.reject(new Error("refused")));
    const stop = sendUntilTaken(attempt);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});
