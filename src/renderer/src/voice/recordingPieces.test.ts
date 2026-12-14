import { describe, expect, it } from "vitest";
import {
  PAUSE_CUT_FROM_SECONDS,
  PIECE_SECONDS,
  RECORDING_LIMIT_SECONDS,
  RecordingPieces,
} from "./recordingPieces";

// INF-12338's answer: a recording keeps listening past two minutes in
// pieces, each ending in a pause where it can, and only a much longer guard
// ends it (docs/composer.md, "Talking for a long time").

/** The capture worklet's frame: 1024 mono samples at the microphone's 48 kHz. */
const RATE = 48_000;
const FRAME = 1024;
/** Speech-loud: a 220 Hz tone at a quarter of full scale, as the e2e stand-in speech is loud. */
const speech = (index: number) =>
  Float32Array.from(
    { length: FRAME },
    (_, i) => Math.sin((2 * Math.PI * 220 * (index * FRAME + i)) / RATE) * 0.25,
  );
/** A pause after the browser's noise suppression: a faint hiss. */
const pause = () => Float32Array.from({ length: FRAME }, (_, i) => (i % 2 ? 0.002 : -0.002));

/** Feeds frames until a verdict other than "listen"; returns the seconds it took, or null. */
function secondsUntilVerdict(
  pieces: RecordingPieces,
  frameAt: (seconds: number, index: number) => Float32Array,
  maxSeconds: number,
): { seconds: number; verdict: string } | null {
  for (let index = 0; index * FRAME < maxSeconds * RATE; index++) {
    const verdict = pieces.frame(frameAt((index * FRAME) / RATE, index));
    if (verdict !== "listen") return { seconds: ((index + 1) * FRAME) / RATE, verdict };
  }
  return null;
}

describe("a recording's pieces", () => {
  it("ends a piece with no pause at two minutes, and starts the next one counting from zero", () => {
    const pieces = new RecordingPieces(RATE);
    pieces.begin(0);
    const first = secondsUntilVerdict(pieces, (_, i) => speech(i), 200);
    expect(first?.verdict).toBe("piece");
    expect(first?.seconds).toBeGreaterThanOrEqual(120);
    expect(first?.seconds).toBeLessThan(120 + FRAME / RATE);
    const second = secondsUntilVerdict(pieces, (_, i) => speech(i), 200);
    expect(second?.seconds).toBeGreaterThanOrEqual(120);
    expect(second?.seconds).toBeLessThan(120 + FRAME / RATE);
  });

  it("counts the pre-roll toward the first piece", () => {
    const pieces = new RecordingPieces(RATE);
    pieces.begin(Math.round(RATE * 0.3));
    const first = secondsUntilVerdict(pieces, (_, i) => speech(i), 200);
    expect(first?.seconds).toBeGreaterThanOrEqual(119.7);
    expect(first?.seconds).toBeLessThan(119.7 + FRAME / RATE);
  });

  it("ends a piece at the first pause past 100 seconds, not mid-word at two minutes", () => {
    const pieces = new RecordingPieces(RATE);
    pieces.begin(0);
    // Talks with a 0.3 s breath every ten seconds, starting at 5 s.
    const breathing = (seconds: number, index: number) =>
      seconds % 10 >= 5 && seconds % 10 < 5.3 ? pause() : speech(index);
    const first = secondsUntilVerdict(pieces, breathing, 200);
    expect(first?.verdict).toBe("piece");
    // The breath at 105 s, once 150 ms of it has passed; the one at 95 s is too early.
    expect(first?.seconds).toBeGreaterThan(105.15);
    expect(first?.seconds).toBeLessThan(105.3);
  });

  it("reaches the guard after twenty minutes of talk, and then only listens", () => {
    expect([PIECE_SECONDS, PAUSE_CUT_FROM_SECONDS, RECORDING_LIMIT_SECONDS]).toEqual([
      120, 100, 1200,
    ]);
    const pieces = new RecordingPieces(RATE);
    pieces.begin(0);
    const verdicts: string[] = [];
    let limitAt = 0;
    for (let index = 0; index * FRAME < 1300 * RATE; index++) {
      const verdict = pieces.frame(speech(index));
      if (verdict === "listen") continue;
      verdicts.push(verdict);
      if (verdict === "limit") limitAt = ((index + 1) * FRAME) / RATE;
    }
    expect(verdicts).toEqual([...Array(9).fill("piece"), "limit"]);
    expect(limitAt).toBeGreaterThanOrEqual(1200);
    expect(limitAt).toBeLessThan(1200 + FRAME / RATE);
  });
});
