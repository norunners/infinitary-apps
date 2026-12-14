import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECORDING_LIMIT_SECONDS } from "../voice/recordingPieces";
import { type Listening, voiceController } from "../voice/voiceController";
import { followDictationKey } from "./dictationKey";
import { useShellStore } from "./store";
import { resetShell, settle } from "./storeTestKit";

/**
 * A long talk through the real dictation key and store (INF-12338's answer,
 * the captain's "can the built-in transcription in infinitary support very
 * very long prompts?"): each finished piece's words land while listening
 * goes on, and the recording guard's stop keeps every word in tap and hold
 * modes (docs/composer.md, "Talking for a long time").
 */

const state = () => useShellStore.getState();

const READY = {
  view: "home" as const,
  dictation: { enabled: true, key: "AltRight" as const },
  voiceSupported: true,
  voiceModelReady: true,
  firstRun: null,
  firstRunSettled: true,
};

let handlers: Record<string, Array<(event: unknown) => void>>;
let listening: Listening | null;
let transcribed: { resolve: (text: string | null) => void };
let clock = 0;
let stopKey: () => void;

const fire = (type: "keydown" | "keyup", at: number) => {
  clock = at;
  for (const handler of handlers[type] ?? [])
    handler({ code: "AltRight", key: "Alt", repeat: false, preventDefault() {} });
};
/** A tap: down and up within a tenth of a second. */
const tap = async (at: number) => {
  fire("keydown", at);
  fire("keyup", at + 100);
  await settle();
};

beforeEach(() => {
  handlers = {};
  listening = null;
  vi.stubGlobal("window", {
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] ??= [];
      handlers[type].push(handler);
    },
    removeEventListener: () => {},
    infinitary: {
      voice: { micAccess: async () => ({ access: "granted" }) },
      keyboard: { onTaken: () => () => {} },
    },
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(voiceController, "start").mockImplementation(async (opened) => {
    listening = opened;
  });
  vi.spyOn(voiceController, "finish").mockImplementation(
    () =>
      new Promise<string | null>((resolve) => {
        transcribed = { resolve };
      }),
  );
  vi.spyOn(voiceController, "abandon").mockImplementation(() => {});
  useShellStore.setState({ ...READY, inputText: "Plan the release:", inputCaret: 17 });
  stopKey = followDictationKey();
});

afterEach(() => {
  stopKey();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetShell();
});

describe("a recording past two minutes", () => {
  it("puts each finished piece's words at the caret while it keeps listening", async () => {
    await tap(0);
    listening?.onPiece("first the notes,");
    listening?.onPiece("then the build.");

    expect(state()).toMatchObject({
      recording: true,
      inputText: "Plan the release: first the notes, then the build. ",
    });
    await tap(250_000);
    transcribed.resolve("Ship it Friday.");
    await settle();
    expect(state()).toMatchObject({
      recording: false,
      inputText: "Plan the release: first the notes, then the build. Ship it Friday. ",
    });
  });

  it("says a piece it could not transcribe could not be, and keeps listening", async () => {
    await tap(0);
    listening?.onPieceFailed();
    expect(state()).toMatchObject({
      recording: true,
      voiceNotice: { kind: "error" },
    });
  });

  it("drops a replaced recording's late pieces", async () => {
    await tap(0);
    const first = listening;
    await tap(1_000);
    await tap(2_000);
    first?.onPiece("stale words");
    expect(state().inputText).toBe("Plan the release:");
  });
});

describe("the recording guard", () => {
  it("tap mode: says it stopped, and the press meant as stop opens nothing and drops nothing", async () => {
    await tap(0);
    listening?.onLimit();
    expect(state()).toMatchObject({
      recording: false,
      transcribing: true,
      voiceNotice: { kind: "limit", minutes: RECORDING_LIMIT_SECONDS / 60 },
    });

    // Still talking, the person presses to stop before the last words come back.
    await tap(RECORDING_LIMIT_SECONDS * 1000 + 5_000);
    transcribed.resolve("and that is the plan.");
    await settle();
    expect(voiceController.start).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({
      recording: false,
      inputText: "Plan the release: and that is the plan. ",
    });

    // The press after that starts talking again.
    await tap(RECORDING_LIMIT_SECONDS * 1000 + 60_000);
    expect(state()).toMatchObject({ recording: true, voiceNotice: null });
  });

  it("hold mode: the release ends it, and the next hold talks again", async () => {
    fire("keydown", 0); // Right Option records the moment it goes down.
    await settle();
    listening?.onLimit();
    transcribed.resolve("and that is the plan.");
    await settle();
    fire("keyup", RECORDING_LIMIT_SECONDS * 1000 + 30_000);
    await settle();
    expect(voiceController.finish).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({
      recording: false,
      inputText: "Plan the release: and that is the plan. ",
    });

    fire("keydown", RECORDING_LIMIT_SECONDS * 1000 + 60_000);
    await settle();
    expect(state().recording).toBe(true);
  });
});
