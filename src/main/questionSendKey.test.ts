import { EventEmitter } from "node:events";
import { COMMAND_IDS, isWindowCommand, type KeyPress } from "@shared/keyboard";
import type { KeySystem } from "@shared/platform";
import type { BrowserWindow, Input, WebContents } from "electron";
import { describe, expect, it } from "vitest";
import { followWindowCommands, sendQuestionKey, type WindowCommandHandlers } from "./keyboard";

/**
 * The send key from a card's question (INF-11167's approved plan, the reply
 * option: "Only a real press counts: the body's bridge offers an unused
 * ⌘Enter back after its handlers, and the main process honours it once
 * against its own witness of that key in that focused frame, so a card's
 * script cannot use it"; docs/keyboard.md, "Moving between a card's
 * questions").
 */

type Frame = { name: string; isDestroyed: () => boolean; parent?: unknown };

/** A window whose card frames are fixed objects, as Electron keeps one per frame. */
function windowWithFrames(system: KeySystem) {
  const mainFrame: Frame = { name: "", isDestroyed: () => false };
  const frames: { A: Frame; B: Frame } = {
    A: { name: "a3a1c7e2-6f0e-4b8e-9d3c-1f7c2b9e4a10", isDestroyed: () => false },
    B: { name: "b6d2e8f1-2c4a-4e7b-8a1d-5e9f3c7b2d40", isDestroyed: () => false },
  };
  const contents = Object.assign(new EventEmitter(), {
    mainFrame,
    focusedFrame: mainFrame,
    isDestroyed: () => false,
    send: () => {},
    sendInputEvent: () => {},
  });
  const events = new EventEmitter();
  const win = Object.assign(events, {
    webContents: contents,
    isDestroyed: () => false,
  }) as unknown as BrowserWindow;
  const handlers = Object.fromEntries(
    COMMAND_IDS.filter(isWindowCommand).map((id) => [id, () => {}]),
  ) as unknown as WindowCommandHandlers;
  followWindowCommands(win, handlers, undefined, undefined, { system, run: () => {} });
  const native = (input: Partial<Input>) =>
    contents.emit(
      "before-input-event",
      { preventDefault: () => {} },
      {
        type: "keyDown",
        key: "",
        code: "",
        meta: false,
        control: false,
        alt: false,
        shift: false,
        isComposing: false,
        isAutoRepeat: false,
        ...input,
      },
    );
  return {
    contents: contents as unknown as WebContents,
    frames,
    focus: (frame: Frame) => {
      contents.focusedFrame = frame;
    },
    focusPage: () => {
      contents.focusedFrame = mainFrame;
    },
    native,
    navigate: (frame: Frame) =>
      contents.emit("did-start-navigation", { isMainFrame: false, frame }),
    blur: () => events.emit("blur"),
  };
}

const SEND_INPUT = { mac: { meta: true }, ctrl: { control: true } } as const;
/** The send key as the frame's bridge reads it back from the keydown it heard. */
const sendPress = (system: KeySystem): KeyPress => ({
  key: "Enter",
  code: "Enter",
  meta: system === "mac",
  ctrl: system === "ctrl",
  alt: false,
  shift: false,
  composing: false,
  repeat: false,
});

describe("the send key from a card's question", () => {
  it("sends once for the person's own press in the frame that holds focus", () => {
    const w = windowWithFrames("mac");
    w.focus(w.frames.A);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac });
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, true)).toBe(true);
    // The same press offered again, as a card's script would, sends nothing.
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, true)).toBe(false);
  });

  it("sends nothing for an offer no press stands behind", () => {
    const w = windowWithFrames("mac");
    w.focus(w.frames.A);
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, true)).toBe(false);
  });

  it("takes a press back when its question did not ask, so a later offer cannot spend it", () => {
    const w = windowWithFrames("mac");
    w.focus(w.frames.A);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac });
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, false)).toBe(false);
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, true)).toBe(false);
  });

  it("uses Ctrl+Enter on Linux and Windows, where ⌘ is the desktop's own key", () => {
    const w = windowWithFrames("ctrl");
    w.focus(w.frames.A);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac });
    expect(
      sendQuestionKey(
        w.contents,
        { ...sendPress("ctrl"), meta: true, ctrl: false },
        w.frames.A.name,
        true,
      ),
    ).toBe(false);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.ctrl });
    expect(sendQuestionKey(w.contents, sendPress("ctrl"), w.frames.A.name, true)).toBe(true);
  });

  it("sends nothing for a held key's repeat, an input method's Enter or the window's own page", () => {
    const w = windowWithFrames("mac");
    w.focus(w.frames.A);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac, isAutoRepeat: true });
    expect(
      sendQuestionKey(w.contents, { ...sendPress("mac"), repeat: true }, w.frames.A.name, true),
    ).toBe(false);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac, isComposing: true });
    expect(
      sendQuestionKey(w.contents, { ...sendPress("mac"), composing: true }, w.frames.A.name, true),
    ).toBe(false);
    w.focusPage();
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac });
    expect(sendQuestionKey(w.contents, sendPress("mac"), "", true)).toBe(false);
  });

  it("sends nothing once focus left the frame before the offer landed", () => {
    const w = windowWithFrames("mac");
    w.focus(w.frames.A);
    w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac });
    w.focus(w.frames.B);
    expect(sendQuestionKey(w.contents, sendPress("mac"), w.frames.A.name, true)).toBe(false);
  });

  /**
   * Bounded check, every order of up to five events over two card frames:
   * a native send key or another key pressed in either frame, an offer from
   * either frame asking to send or not (a bridge's or a script's alike), a
   * held key's repeat, a click moving focus to a frame, a frame's navigation
   * and the window's blur. The rule,
   * worked out here without the code under test: an offer sends only when it
   * asks, its frame holds focus, and an earlier send key pressed natively in
   * that frame since the last blur or navigation is not yet spent; each
   * press sends at most once. And a press offered at once from its question
   * always sends.
   */
  it("sends only for an unspent native press in the focused frame, in every order of five events", () => {
    type Event =
      | { kind: "press"; frame: "A" | "B" }
      | { kind: "other"; frame: "A" | "B" }
      | { kind: "repeat" }
      | { kind: "focus"; frame: "B" }
      | { kind: "offer"; frame: "A" | "B"; asks: boolean }
      | { kind: "navigate"; frame: "A" }
      | { kind: "blur" };
    const alphabet: Event[] = [
      { kind: "press", frame: "A" },
      { kind: "press", frame: "B" },
      { kind: "other", frame: "A" },
      { kind: "repeat" },
      { kind: "focus", frame: "B" },
      { kind: "offer", frame: "A", asks: true },
      { kind: "offer", frame: "A", asks: false },
      { kind: "offer", frame: "B", asks: true },
      { kind: "navigate", frame: "A" },
      { kind: "blur" },
    ];
    const LENGTH = 5;
    let orders = 0;
    let sent = 0;
    const visit = (prefix: Event[]) => {
      if (prefix.length > 0) {
        orders += 1;
        sent += check(prefix);
      }
      if (prefix.length === LENGTH) return;
      for (const event of alphabet) visit([...prefix, event]);
    };
    const check = (order: Event[]): number => {
      const w = windowWithFrames("mac");
      // Presses not yet spent, by frame; focus as the last press left it.
      const unspent = { A: 0, B: 0 };
      let focus: "A" | "B" | null = null;
      let sends = 0;
      for (const [at, event] of order.entries()) {
        if (event.kind === "press" || event.kind === "other") {
          w.focus(w.frames[event.frame]);
          focus = event.frame;
          w.native(
            event.kind === "press"
              ? { key: "Enter", code: "Enter", ...SEND_INPUT.mac }
              : { key: "a", code: "KeyA" },
          );
          if (event.kind === "press") unspent[event.frame] += 1;
        } else if (event.kind === "repeat") {
          w.native({ key: "Enter", code: "Enter", ...SEND_INPUT.mac, isAutoRepeat: true });
        } else if (event.kind === "focus") {
          w.focus(w.frames[event.frame]);
          focus = event.frame;
        } else if (event.kind === "navigate") {
          w.navigate(w.frames[event.frame]);
          unspent[event.frame] = 0;
        } else if (event.kind === "blur") {
          w.blur();
          unspent.A = 0;
          unspent.B = 0;
        } else {
          const answer = sendQuestionKey(
            w.contents,
            sendPress("mac"),
            w.frames[event.frame].name,
            event.asks,
          );
          const allowed = event.asks && focus === event.frame && unspent[event.frame] > 0;
          if (answer && !allowed)
            throw new Error(
              `sent without an unspent press: ${JSON.stringify(order.slice(0, at + 1))}`,
            );
          const previous = order[at - 1];
          if (event.asks && previous?.kind === "press" && previous.frame === event.frame && !answer)
            throw new Error(`a press offered at once did not send: ${JSON.stringify(order)}`);
          if (answer) {
            unspent[event.frame] -= 1;
            sends += 1;
          }
        }
      }
      return sends;
    };
    visit([]);
    expect(orders).toBe(
      Array.from({ length: LENGTH }, (_, n) => alphabet.length ** (n + 1)).reduce((a, b) => a + b),
    );
    expect(sent).toBeGreaterThan(0);
  });
});
