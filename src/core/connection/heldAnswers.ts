import { createHash } from "node:crypto";
import { contractChange } from "./contractChanges";

/**
 * Held answers (`held-answers.md`; docs/connection.md, "A read the view already holds"):
 * a view's link keeps each read's newest answer and names its digest when it asks
 * that read again, and the home answers `held` with no value when the answer it
 * would send that view has the same digest, so an unchanged read crosses in a few
 * bytes over a slow link.
 */
export const HELD_ANSWERS = contractChange("held-answers");

/**
 * The digest of an answer's value as it rides in a result frame: the unpadded
 * base64url SHA-256 of `JSON.stringify(value)`. Both sides digest that same
 * text, which a JSON parse and write gives back unchanged, so the view's digest
 * of what it heard is the home's of what it sent.
 */
export function answerDigest(valueText: string): string {
  return createHash("sha256").update(valueText).digest("base64url");
}

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

/**
 * The result frame's text the home sends for request `id`, and the length in
 * bytes of the whole answer, which the home's reload weights read whatever
 * crosses. It is the bare `held` frame only when the request named `held`, the
 * answer has a value, and that value's digest is `held`; otherwise it is the
 * whole answer.
 */
export function resultText(
  id: string | number,
  outcome: Outcome,
  held: string | undefined,
): { text: string; wholeBytes: number } {
  if (held === undefined || !outcome.ok) {
    const text = JSON.stringify({ t: "result", id, ...outcome });
    return { text, wholeBytes: Buffer.byteLength(text) };
  }
  const valueText = JSON.stringify(outcome.value) as string | undefined;
  // The whole frame is built around the value's text, so a changed answer is written once.
  const wholeText =
    valueText === undefined
      ? JSON.stringify({ t: "result", id, ok: true })
      : `{"t":"result","id":${JSON.stringify(id)},"ok":true,"value":${valueText}}`;
  const wholeBytes = Buffer.byteLength(wholeText);
  if (valueText === undefined || answerDigest(valueText) !== held)
    return { text: wholeText, wholeBytes };
  return { text: JSON.stringify({ t: "result", id, ok: true, held: true }), wholeBytes };
}

/**
 * An answer shorter than this is never kept: its digest and the held frame
 * together would cross in about as many bytes as the answer itself.
 */
export const HELD_MIN_BYTES = 256;

/** What a link keeps at most: 128 answers and 8 MiB of their text, the newest used kept. */
export const HELD_LIMITS = { count: 128, bytes: 8 * 1024 * 1024 } as const;

type Kept = { digest: string; text: string; bytes: number };

/**
 * One read as the link asks it: the digest to name, if it holds an answer,
 * and what to hand back once the home answers.
 */
export type HeldRead = {
  digest: string | undefined;
  /** The value to resolve the read with: the held one on `held`, else the answer, kept. */
  answered(frame: { held?: true; value?: unknown }): unknown;
};

/**
 * The newest answer to each read a link asked, by channel and arguments, with
 * its digest: at most `limits.count` answers and `limits.bytes` of their text,
 * the least recently asked dropped first. A held answer is handed back parsed
 * from its kept text, so each read gets a value of its own, as a whole answer does.
 */
export class HeldAnswers {
  private readonly kept = new Map<string, Kept>();
  private bytes = 0;

  constructor(private readonly limits: { count: number; bytes: number } = HELD_LIMITS) {}

  /** The text of each answer it keeps now. */
  texts(): string[] {
    return [...this.kept.values()].map((entry) => entry.text);
  }

  read(channel: string, args: unknown): HeldRead {
    const key = `${channel}\n${JSON.stringify(args) ?? ""}`;
    const held = this.kept.get(key);
    if (held) {
      this.kept.delete(key);
      this.kept.set(key, held);
    }
    return {
      digest: held?.digest,
      answered: (frame) => {
        // The entry named, even if a later answer replaced or dropped it before this one came.
        if (frame.held && held) return JSON.parse(held.text);
        this.keep(key, frame.value);
        return frame.value;
      },
    };
  }

  private keep(key: string, value: unknown): void {
    const text = JSON.stringify(value) as string | undefined;
    this.drop(key);
    if (text === undefined) return;
    const bytes = Buffer.byteLength(text);
    if (bytes < HELD_MIN_BYTES || bytes > this.limits.bytes) return;
    this.kept.set(key, { digest: answerDigest(text), text, bytes });
    this.bytes += bytes;
    for (const [oldest, entry] of this.kept) {
      if (this.kept.size <= this.limits.count && this.bytes <= this.limits.bytes) break;
      this.kept.delete(oldest);
      this.bytes -= entry.bytes;
    }
  }

  private drop(key: string): void {
    const held = this.kept.get(key);
    if (!held) return;
    this.kept.delete(key);
    this.bytes -= held.bytes;
  }
}
