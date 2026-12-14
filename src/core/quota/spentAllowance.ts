import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import type { QuotaSnapshotView, QuotaWindowView } from "@shared/quota";
import { boundsNothing, classifyProviderWindows } from "@shared/quotaSignals";
import type { HoldSeen } from "../pi/accountVault";

/**
 * What a provider's refusal of a spent allowance (xAI's 402, which names no
 * reset) is held against: the limiting window of the account's own latest
 * reading - the one with the least left - with its reset and how much it
 * showed. Absent when the reading names no reset still ahead, so there is
 * nothing to end a hold and none is recorded.
 */
export type SpentAllowance = {
  window: QuotaWindowView;
  resetsAt: number;
  leftPercent: number;
};

export function spentAllowanceOf(
  snapshot: QuotaSnapshotView | null | undefined,
  accountId: string,
  now: number,
): SpentAllowance | undefined {
  const view = snapshot?.providers.find((entry) => entry.accountId === accountId);
  if (!view || view.status !== "ok") return undefined;
  let limiting: QuotaWindowView | undefined;
  for (const window of view.windows) {
    if (window.percentRemaining === undefined) continue;
    if (!limiting || window.percentRemaining < (limiting.percentRemaining ?? 100)) {
      limiting = window;
    }
  }
  if (!limiting || limiting.resetsAtMs === undefined || limiting.resetsAtMs <= now) {
    return undefined;
  }
  return {
    window: limiting,
    resetsAt: limiting.resetsAtMs,
    leftPercent: limiting.percentRemaining ?? 0,
  };
}

/**
 * The least percent left among the windows that bound the plan's allowance,
 * model-scoped ones included. Overage and extra usage are left out: spent
 * credits read 0% while the plan has room, and a hold kept against that 0%
 * could never see a reading with more left (`AccountVault.noteReading`).
 */
export function lowestLeft(windows: readonly QuotaWindowView[]): number | undefined {
  const lefts = windows.flatMap((window) =>
    window.percentRemaining === undefined || boundsNothing(window.id)
      ? []
      : [window.percentRemaining],
  );
  return lefts.length > 0 ? Math.min(...lefts) : undefined;
}

/**
 * How much of the account's usage credits a reading shows left: Claude's
 * extra usage window, 0 while it is spent or switched off (no window).
 */
export function creditsLeft(windows: readonly QuotaWindowView[]): number {
  return windows.find((window) => window.id === "extra_usage")?.percentRemaining ?? 0;
}

/**
 * What a credits-only model's refusal is judged against: the least percent
 * left among the account-wide windows (a model's own weekly bounds only that
 * model, so its 0% says nothing of the plan's room), and the credits left.
 * Only Claude names a refused model, so the windows are read as Claude's.
 */
export type SensedRoom = { planLeft?: number; creditsLeft: number };

export function roomOf(windows: readonly QuotaWindowView[]): SensedRoom {
  const lefts = classifyProviderWindows("claude", [...windows]).bounding.flatMap((window) =>
    window.percentRemaining === undefined ? [] : [window.percentRemaining],
  );
  return {
    ...(lefts.length > 0 ? { planLeft: Math.min(...lefts) } : {}),
    creditsLeft: creditsLeft(windows),
  };
}

/**
 * The reading a provider's spent-allowance refusal is held against, for a
 * cut-off that names no reset. xAI's 402 and Antigravity's `refusal` report
 * that shape; Claude's refusal without a reset stays unheld, as it is.
 */
export function heldAgainst(
  cutOff: CutOff,
  providerId: string | undefined,
  snapshot: QuotaSnapshotView | null | undefined,
  accountId: string,
  now: number,
): SpentAllowance | undefined {
  if (cutOff.class !== "no_headroom" || cutOff.resetsAt !== undefined) return undefined;
  if (providerId !== "xai" && providerId !== ANTIGRAVITY_PROVIDER_ID) return undefined;
  return spentAllowanceOf(snapshot, accountId, now);
}

/**
 * What a spent-allowance hold is observed against, so a later reading can
 * end it before its reset (`AccountVault.noteReading`): xAI's 402 takes the
 * limiting window of the latest reading (`heldAgainst`), and a refusal that
 * names its own reset (Claude's) keeps the lowest percent left the sensor's
 * own latest reading showed, before any refusal is laid over it. Without
 * that, a reset the vendor gives back early - Claude's Fable reset, which
 * keeps the week's reset time - left the account held and its meter at 0%
 * until the old reset passed.
 */
export function spentAllowanceHold(
  cutOff: CutOff,
  spent: SpentAllowance | undefined,
  sensedLeft: number | undefined,
  sensedRoom?: SensedRoom,
): { cutOff: CutOff; seen?: HoldSeen } {
  if (cutOff.model) {
    // A refusal that names one model's credits holds that model only while
    // the sensor reads room in the plan's account-wide allowance; otherwise
    // the plan is spent too, and the account is held as any spent allowance.
    const planLeft = sensedRoom?.planLeft;
    if (planLeft !== undefined && planLeft > 0 && cutOff.resetsAt !== undefined) {
      return { cutOff, seen: { creditsLeft: sensedRoom?.creditsLeft ?? 0 } };
    }
    const { model: _model, ...account } = cutOff;
    return spentAllowanceHold(account, spent, sensedLeft);
  }
  if (spent)
    return {
      cutOff: { ...cutOff, resetsAt: spent.resetsAt },
      seen: { leftPercent: spent.leftPercent },
    };
  if (cutOff.class === "no_headroom" && cutOff.resetsAt !== undefined && sensedLeft !== undefined) {
    return { cutOff, seen: { leftPercent: sensedLeft } };
  }
  return { cutOff };
}

/** What recording a cut-off on this Mac reaches (the vault, the pushed readings, the quota clock). */
export type SpentAllowanceSeams = {
  providerOf(accountId: string): string | undefined;
  latest(): QuotaSnapshotView | undefined;
  /**
   * The lowest percent left in the sensor's own latest reading of the
   * account, before any refusal is laid over it; undefined before one.
   */
  sensedLeft(accountId: string): number | undefined;
  /** The account's room in the sensor's own latest reading (`roomOf`); undefined before one. */
  sensedRoom?(accountId: string): SensedRoom | undefined;
  /** `AccountVault.noteCutOff`. */
  hold(accountId: string, cutOff: CutOff, seen?: HoldSeen): void;
  /** Whether a spent allowance stands on the account after `hold`. */
  holding(accountId: string): boolean;
  /** Lay a refused reading for one window over the meter until its reset. */
  refuse(accountId: string, refused: { windowId: string; resetsAt: number; at: number }): void;
  /** The meter moves now rather than at the next reading. */
  refresh(): void;
};

/**
 * Record a typed cut-off a session observed. A spent allowance that names no
 * reset (xAI's 402 or Antigravity's `refusal`) is held until the reset of the
 * limiting window of the account's latest reading, and that window reads 0%
 * left until then, the way a Claude refusal is laid over its meter - otherwise
 * the hold alone would not keep this Mac's routing away. With no reset to hold
 * against the vault keeps it an ordinary failed turn. Either hold keeps what
 * the reading showed (`spentAllowanceHold`).
 */
export function recordCutOff(
  seams: SpentAllowanceSeams,
  accountId: string,
  cutOff: CutOff,
  now: number,
): void {
  const spent = heldAgainst(cutOff, seams.providerOf(accountId), seams.latest(), accountId, now);
  const held = spentAllowanceHold(
    cutOff,
    spent,
    seams.sensedLeft(accountId),
    seams.sensedRoom?.(accountId),
  );
  seams.hold(accountId, held.cutOff, held.seen);
  if (spent && seams.holding(accountId)) {
    seams.refuse(accountId, { windowId: spent.window.id, resetsAt: spent.resetsAt, at: now });
    seams.refresh();
  }
}

/**
 * Whether an allowance reader's reading holds an account after a 429 its
 * hub sent (docs/quota.md, "An allowance reader"): only a reading the
 * reader took at or after the refusal, that read, with a window that
 * bounds the whole account at 0% left (a model's own weekly bounds only
 * that model, as `roomOf` reads it) and its reset still ahead. The hold runs
 * to the latest such reset, since the account serves again only once each
 * spent window has. A reader that failed, timed out or printed no reading
 * never holds: unknown is never zero.
 */
export function readerHold(
  read: { at: number; check: { ok: true; windows: readonly QuotaWindowView[] } | { ok: false } },
  refusedAt: number,
  now: number,
): { resetsAt: number } | undefined {
  if (read.at < refusedAt || !read.check.ok) return undefined;
  let resetsAt: number | undefined;
  for (const window of classifyProviderWindows("claude", [...read.check.windows]).bounding) {
    if (window.percentRemaining !== 0) continue;
    if (window.resetsAtMs === undefined || window.resetsAtMs <= now) continue;
    resetsAt = Math.max(resetsAt ?? 0, window.resetsAtMs);
  }
  return resetsAt === undefined ? undefined : { resetsAt };
}
