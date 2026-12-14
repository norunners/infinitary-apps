import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  samples: new Float32Array(1600).fill(0.2), // 0.1 s, below the hold threshold
  transcribe: vi.fn(async (_samples: Float32Array) => "hello captain"),
  preparing: null as Promise<{ samples: Float32Array; silent: boolean }> | null,
  stop: vi.fn(),
  recorder: null as null | {
    onPiece: ((clip: Promise<{ samples: Float32Array; silent: boolean }>) => void) | null;
  },
}));
vi.mock("./micRecorder", () => ({
  MicRecorder: class {
    onLimitReached: (() => void) | null = null;
    onPiece: ((clip: Promise<{ samples: Float32Array; silent: boolean }>) => void) | null = null;
    async start() {
      fixture.recorder = this;
      return { fftSize: 2, getByteTimeDomainData: () => {} };
    }
    beginCapture() {}
    endCapture() {
      return fixture.preparing ?? Promise.resolve({ samples: fixture.samples, silent: false });
    }
    stop() {
      fixture.stop();
    }
  },
}));
vi.mock("./whisperClient", () => ({
  warmUpWhisper: vi.fn(async () => {}),
  transcribeAudio: fixture.transcribe,
}));
vi.mock("./voiceInput", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./voiceInput")>()),
  isAudioSilent: () => false,
  isLikelyHallucination: () => false,
}));
vi.mock("./liveVoiceLevel", () => ({
  setLiveVoiceLevel: vi.fn(),
  clearLiveVoiceLevel: vi.fn(),
}));

import { voiceController } from "./voiceController";

const listening = () => ({ onPiece: vi.fn(), onPieceFailed: vi.fn(), onLimit: vi.fn() });

describe("voice capture duration", () => {
  beforeEach(() => {
    fixture.transcribe.mockClear();
    fixture.stop.mockClear();
    fixture.preparing = null;
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  it("transcribes a short tap-to-toggle session rather than dropping it as a short hold", async () => {
    await voiceController.start(listening());
    expect(await voiceController.finish()).toBe("hello captain");
    expect(fixture.transcribe).toHaveBeenCalledWith(fixture.samples);
  });

  it("drops an in-flight transcript when abandoned", async () => {
    let resolve!: (text: string) => void;
    fixture.transcribe.mockImplementationOnce(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    await voiceController.start(listening());
    const result = voiceController.finish();
    await Promise.resolve();
    voiceController.abandon();
    resolve("discard me");
    expect(await result).toBeNull();
  });

  it("releases the microphone before PCM preparation resolves and discards an abandoned clip", async () => {
    let resolve!: (clip: { samples: Float32Array; silent: boolean }) => void;
    fixture.preparing = new Promise((done) => {
      resolve = done;
    });
    await voiceController.start(listening());
    const result = voiceController.finish();
    expect(fixture.stop).toHaveBeenCalledOnce();
    voiceController.abandon();
    resolve({ samples: fixture.samples, silent: false });
    expect(await result).toBeNull();
    expect(fixture.transcribe).not.toHaveBeenCalled();
  });

  it("still drops a short hold", async () => {
    await voiceController.start(listening());
    expect(await voiceController.finish(true)).toBeNull();
    expect(fixture.transcribe).not.toHaveBeenCalled();
  });
});

// INF-12338's answer: a recording past two minutes hands its pieces out as it goes.
describe("a recording in pieces", () => {
  beforeEach(() => {
    fixture.transcribe.mockReset();
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  const clipOf = (seconds: number) => ({
    samples: new Float32Array(16000 * seconds).fill(0.2),
    silent: false,
  });

  it("gives each piece's words in order while listening, and the last piece's after them", async () => {
    const said: string[] = [];
    const opened = listening();
    opened.onPiece.mockImplementation((text: string) => said.push(text));
    let firstDone!: (text: string) => void;
    fixture.transcribe
      .mockImplementationOnce(() => new Promise<string>((done) => (firstDone = done)))
      .mockResolvedValueOnce("second piece")
      .mockResolvedValueOnce("last piece");
    await voiceController.start(opened);
    fixture.recorder?.onPiece?.(Promise.resolve(clipOf(120)));
    fixture.recorder?.onPiece?.(Promise.resolve(clipOf(120)));
    const result = voiceController.finish();
    await new Promise((settled) => setTimeout(settled, 0));
    // The first piece is still coming back: nothing after it may land first.
    expect(said).toEqual([]);
    firstDone("first piece");
    expect(await result).toBe("last piece");
    expect(said).toEqual(["first piece", "second piece"]);
  });

  it("drops a piece still coming back when the recording is abandoned", async () => {
    const opened = listening();
    let done!: (text: string) => void;
    fixture.transcribe.mockImplementationOnce(() => new Promise<string>((ok) => (done = ok)));
    await voiceController.start(opened);
    fixture.recorder?.onPiece?.(Promise.resolve(clipOf(120)));
    await new Promise((settled) => setTimeout(settled, 0));
    voiceController.abandon();
    done("discard me");
    await new Promise((settled) => setTimeout(settled, 0));
    expect(opened.onPiece).not.toHaveBeenCalled();
  });

  it("says a piece failed and goes on to the next", async () => {
    const opened = listening();
    fixture.transcribe
      .mockRejectedValueOnce(new Error("whisper failed"))
      .mockResolvedValueOnce("second piece")
      .mockResolvedValueOnce("last piece");
    await voiceController.start(opened);
    fixture.recorder?.onPiece?.(Promise.resolve(clipOf(120)));
    fixture.recorder?.onPiece?.(Promise.resolve(clipOf(120)));
    expect(await voiceController.finish()).toBe("last piece");
    expect(opened.onPieceFailed).toHaveBeenCalledOnce();
    expect(opened.onPiece).toHaveBeenCalledExactlyOnceWith("second piece");
  });
});

// Formal verification, bounded check. The rule, from INF-12338's answer ("each
// new piece's words follow at the caret"): a recording's words land in the
// order they were spoken - every piece's before any later piece's, and the
// last piece's after all of them - whatever order the transcriptions are
// ready to come back in. Every order of resolving the transcriptions in
// flight, for recordings of up to 4 pieces before the last, runs on the real
// controller.
describe("the order a long recording's words land in", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  const flush = () => new Promise((settled) => setTimeout(settled, 0));

  /** Runs one recording of `pieces` pieces, resolving in-flight transcriptions as `choices` picks. */
  async function run(
    pieces: number,
    choices: number[],
  ): Promise<{ words: string[]; branching: number[] }> {
    const pending: Array<{ text: string; resolve: (text: string) => void }> = [];
    fixture.transcribe.mockReset();
    fixture.transcribe.mockImplementation(
      (samples: Float32Array) =>
        new Promise<string>((resolve) => pending.push({ text: `${samples.length}`, resolve })),
    );
    const words: string[] = [];
    const opened = listening();
    opened.onPiece.mockImplementation((text: string) => words.push(text));
    await voiceController.start(opened);
    for (let piece = 1; piece <= pieces; piece++) {
      fixture.recorder?.onPiece?.(
        Promise.resolve({ samples: new Float32Array(piece * 16000), silent: false }),
      );
    }
    let finished = false;
    const result = voiceController.finish().then((text) => {
      finished = true;
      if (text) words.push(text);
    });
    const branching: number[] = [];
    for (let step = 0; ; step++) {
      await flush();
      if (finished) break;
      if (pending.length === 0) throw new Error("A transcription never started");
      branching.push(pending.length);
      const [next] = pending.splice(choices[step] ?? 0, 1);
      next?.resolve(next.text);
    }
    await result;
    return { words, branching };
  }

  it("lands every piece in spoken order, the last piece after them all, for every order up to 4 pieces", async () => {
    let orders = 0;
    for (let pieces = 0; pieces <= 4; pieces++) {
      const spoken = [
        ...Array.from({ length: pieces }, (_, i) => `${(i + 1) * 16000}`),
        `${fixture.samples.length}`,
      ];
      // Depth-first over every choice of which in-flight transcription comes back next.
      const stack: number[][] = [[]];
      while (stack.length > 0) {
        const choices = stack.pop() ?? [];
        const { words, branching } = await run(pieces, choices);
        orders++;
        expect(words).toEqual(spoken);
        for (let step = choices.length; step < branching.length; step++) {
          for (let other = 1; other < (branching[step] ?? 1); other++) {
            stack.push([...choices, ...Array(step - choices.length).fill(0), other]);
          }
        }
      }
    }
    expect(orders).toBeGreaterThanOrEqual(5);
  });
});
