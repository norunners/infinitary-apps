import type { Presence } from "@shared/channels/shell";
import { describe, expect, it } from "vitest";
import {
  DISPLAY_STATUS_GUID,
  displayOff,
  PresenceWatch,
  READ_TOUCH_EVERY_MS,
} from "./presenceWatch";

// INF-5528's answer: the music resumes once someone is back, which on a
// computer that asks for a password is the unlock, not the screen waking.
describe("PresenceWatch", () => {
  it("stays away while any reason lasts and tells only when that changes", () => {
    const watch = new PresenceWatch(true);
    const heard: Presence[] = [];
    watch.listen((presence) => heard.push(presence));
    watch.set("screen-off", true);
    watch.set("locked", true);
    watch.set("screen-off", false);
    expect(watch.presence()).toEqual({ away: true, watched: true });
    watch.set("locked", false);
    expect(heard).toEqual([
      { away: true, watched: true },
      { away: false, watched: true },
    ]);
  });

  // INF-7038's approved plan, Part 1, item 5: the music pause never reads the idle time.
  it("reads a long idle time for the seen report and never as away", () => {
    const watch = new PresenceWatch(true, () => 3_600);
    expect(watch.presence()).toEqual({ away: false, watched: true });
    expect(watch.idle()).toEqual({ seconds: 3_600 });
  });

  it("reads no idle time on a computer it does not watch", () => {
    expect(new PresenceWatch(false, () => 3_600).idle()).toEqual({ seconds: 0 });
  });
});

/**
 * A watched computer whose idle time the test sets and whose readings run
 * only when the test calls `read`, as the watch's timer would.
 */
function touchable() {
  const clock = { idle: 0 };
  let read: (() => void) | null = null;
  const watch = new PresenceWatch(
    true,
    () => clock.idle,
    (run, ms) => {
      expect(ms).toBe(READ_TOUCH_EVERY_MS);
      read = run;
      return () => {
        read = null;
      };
    },
  );
  /** One timer reading with the computer untouched for `idle` seconds. */
  const readAt = (idle: number) => {
    clock.idle = idle;
    read?.();
  };
  return { watch, readAt, reading: () => read !== null };
}

// INF-13038: a screen saver's stop or a screen's wake that never arrived kept
// the computer away for good, so no card counted as seen and the music and
// the figures stayed paused while the person was there.
describe("PresenceWatch's touches", () => {
  it("ends a screen saver whose stop never came at the first touch after it began", () => {
    const { watch, readAt } = touchable();
    watch.set("screen-saver", true);
    readAt(600);
    readAt(602);
    expect(watch.presence().away).toBe(true);
    readAt(0);
    expect(watch.presence().away).toBe(false);
  });

  it("ends a screen-off the same way, and every reason a touch ends at once", () => {
    const { watch, readAt } = touchable();
    const heard: Presence[] = [];
    watch.listen((presence) => heard.push(presence));
    watch.set("screen-saver", true);
    readAt(900);
    watch.set("screen-off", true);
    readAt(1_200);
    readAt(1);
    expect(watch.presence().away).toBe(false);
    expect(heard).toEqual([
      { away: true, watched: true },
      { away: false, watched: true },
    ]);
  });

  it("leaves a lock and another session in place: a touch unlocks nothing", () => {
    const { watch, readAt } = touchable();
    watch.set("screen-off", true);
    watch.set("locked", true);
    watch.set("other-session", true);
    readAt(300);
    readAt(0);
    expect(watch.presence().away).toBe(true);
    watch.set("locked", false);
    expect(watch.presence().away).toBe(true);
    watch.set("other-session", false);
    expect(watch.presence().away).toBe(false);
  });

  it("counts no touch from before the reason began, nor a reading that only grew", () => {
    const { watch, readAt } = touchable();
    // The key that slept the screens, still counted in the first reading.
    watch.set("screen-off", true);
    readAt(0);
    readAt(2);
    // A night asleep: the idle time grows by however much, or stays.
    readAt(2);
    readAt(28_800);
    expect(watch.presence().away).toBe(true);
  });

  it("measures a touch from the newest such reason, not the one before it", () => {
    const { watch, readAt } = touchable();
    watch.set("screen-saver", true);
    readAt(900);
    // Touched just before the screens slept: that touch came before screen-off began.
    watch.set("screen-off", true);
    readAt(1);
    readAt(3);
    expect(watch.presence().away).toBe(true);
    readAt(0);
    expect(watch.presence().away).toBe(false);
  });

  it("ends both at once when the caller says someone used the computer", () => {
    const { watch } = touchable();
    watch.set("screen-saver", true);
    watch.set("screen-off", true);
    watch.touched();
    expect(watch.presence().away).toBe(false);
  });

  it("reads the idle time only while a reason a touch ends holds", () => {
    const { watch, readAt, reading } = touchable();
    watch.set("locked", true);
    expect(reading()).toBe(false);
    watch.set("screen-saver", true);
    expect(reading()).toBe(true);
    readAt(60);
    readAt(0);
    expect(reading()).toBe(false);
    expect(watch.presence().away).toBe(true);
  });

  it("never reads on a computer it does not watch", () => {
    let started = false;
    const watch = new PresenceWatch(
      false,
      () => 0,
      () => {
        started = true;
        return () => {};
      },
    );
    watch.set("screen-off", true);
    expect(started).toBe(false);
  });
});

/** A `POWERBROADCAST_SETTING` as Windows lays it out: GUID, DWORD length, DWORD data. */
function setting(guid: Buffer, data: number): Buffer {
  const bytes = Buffer.alloc(24);
  guid.copy(bytes, 0);
  bytes.writeUInt32LE(4, 16);
  bytes.writeUInt32LE(data, 20);
  return bytes;
}

// GUID_SESSION_DISPLAY_STATUS's data: 0 off, 1 on, 2 dimmed (Microsoft's
// power setting GUIDs); a dimmed screen still shows, so nobody left.
describe("displayOff", () => {
  it("reads the display's state and ignores any other setting", () => {
    expect(displayOff(setting(DISPLAY_STATUS_GUID, 0))).toBe(true);
    expect(displayOff(setting(DISPLAY_STATUS_GUID, 1))).toBe(false);
    expect(displayOff(setting(DISPLAY_STATUS_GUID, 2))).toBe(false);
    expect(displayOff(setting(Buffer.alloc(16), 0))).toBeNull();
  });
});
