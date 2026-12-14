import type { Idle, Presence } from "@shared/channels/shell";

/**
 * Why nobody is at this computer: its screen turned off, it locked, its
 * screen saver started, or another person's session came to the front
 * (docs/ambient-music.md, "When nobody is at the computer").
 */
export type AwayReason = "screen-off" | "locked" | "screen-saver" | "other-session";

/**
 * The reasons a touch ends: the keyboard or mouse wakes the screens and
 * stops the screen saver, but unlocks nothing and brings no other session
 * to the front.
 */
const ENDED_BY_TOUCH: readonly AwayReason[] = ["screen-off", "screen-saver"];

/** How often the watch reads the idle time while a reason a touch ends holds. */
export const READ_TOUCH_EVERY_MS = 2_000;

/** Runs `run` every `ms` until the answer is called. */
export type Every = (run: () => void, ms: number) => () => void;

const everyInterval: Every = (run, ms) => {
  const timer = setInterval(run, ms);
  timer.unref?.();
  return () => clearInterval(timer);
};

/**
 * Each reason begins and ends on its own, and someone is back only once
 * every reason ended, so a screen that wakes to a lock screen stays away
 * until the unlock.
 *
 * A reason a touch ends also ends at the first touch after it began, since
 * its own stop event can fail to arrive: the screen saver's stop is not in
 * Apple's documents. While one holds, the watch reads the idle time every
 * `READ_TOUCH_EVERY_MS`, and a reading lower than the one before means the
 * computer was touched in between. Comparing two readings needs no clock of
 * the app's own, which would count a sleep the idle time may not.
 */
export class PresenceWatch {
  readonly #reasons = new Set<AwayReason>();
  readonly #listeners = new Set<(presence: Presence) => void>();
  #stopReading: (() => void) | null = null;
  /** The last idle reading since the newest reason a touch ends began; none until the first read after it. */
  #lastIdle: number | null = null;

  /** `idleSeconds` reads the system's time since the last touch in whole seconds; it never makes anyone away. */
  constructor(
    readonly watched: boolean,
    private readonly idleSeconds: () => number = () => 0,
    private readonly every: Every = everyInterval,
  ) {}

  presence(): Presence {
    return { away: this.#reasons.size > 0, watched: this.watched };
  }

  idle(): Idle {
    return { seconds: this.watched ? this.idleSeconds() : 0 };
  }

  set(reason: AwayReason, on: boolean): void {
    const was = this.#reasons.size > 0;
    // A touch counts only once it came after the newest such reason began.
    if (on && ENDED_BY_TOUCH.includes(reason) && !this.#reasons.has(reason)) this.#lastIdle = null;
    if (on) this.#reasons.add(reason);
    else this.#reasons.delete(reason);
    this.#followTouches();
    if (this.#reasons.size > 0 === was) return;
    const presence = this.presence();
    for (const listener of this.#listeners) listener(presence);
  }

  /**
   * Someone used this computer, so its screens are lit and no screen saver
   * runs, whatever stop events never came; a lock or another session holds.
   */
  touched(): void {
    for (const reason of ENDED_BY_TOUCH) this.set(reason, false);
  }

  listen(listener: (presence: Presence) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #followTouches(): void {
    const waits = this.watched && ENDED_BY_TOUCH.some((reason) => this.#reasons.has(reason));
    if (waits && !this.#stopReading) {
      this.#stopReading = this.every(() => this.#readTouch(), READ_TOUCH_EVERY_MS);
    } else if (!waits && this.#stopReading) {
      this.#stopReading();
      this.#stopReading = null;
      this.#lastIdle = null;
    }
  }

  #readTouch(): void {
    const idle = this.idleSeconds();
    const before = this.#lastIdle;
    this.#lastIdle = idle;
    if (before !== null && idle < before) this.touched();
  }
}

/**
 * `GUID_SESSION_DISPLAY_STATUS`, {2B84C20E-AD23-4ddf-93DB-05FFBD7EFCA5}, as
 * Windows lays a GUID out in memory: its first three parts little-endian.
 */
export const DISPLAY_STATUS_GUID = Buffer.from([
  0x0e, 0xc2, 0x84, 0x2b, 0x23, 0xad, 0xdf, 0x4d, 0x93, 0xdb, 0x05, 0xff, 0xbd, 0x7e, 0xfc, 0xa5,
]);

/** A `POWERBROADCAST_SETTING` up to its first four bytes of data: the GUID, its length, its data. */
export const POWER_SETTING_BYTES = 24;

/**
 * Whether a `POWERBROADCAST_SETTING` Windows sent with `PBT_POWERSETTINGCHANGE`
 * says the display turned off: its data is 0 off, 1 on, 2 dimmed, and dimmed
 * still shows the screen. Null for another setting.
 */
export function displayOff(setting: Buffer): boolean | null {
  if (setting.length < POWER_SETTING_BYTES) return null;
  if (!setting.subarray(0, 16).equals(DISPLAY_STATUS_GUID)) return null;
  if (setting.readUInt32LE(16) < 4) return null;
  return setting.readUInt32LE(20) === 0;
}
