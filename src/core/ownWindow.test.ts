import { OWN_WINDOW_WORDS, type OwnWindowAsked } from "@shared/ownWindow";
import { describe, expect, it, vi } from "vitest";
import type { BrowserViewer } from "./browser/browserViews";
import { OwnWindow, PANEL_CAPTURE_ANSWER_MS } from "./ownWindow";

// INF-3660's plan, the rule the captain approved: a first mate a command started keeps the
// settings, and only this computer's window touches the desktop (docs/run.md, "The window
// opened beside it").
describe("this computer's window, as a first mate a command started asks it", () => {
  function connection(changes?: readonly string[]) {
    const gone: (() => void)[] = [];
    const viewer: BrowserViewer = {
      show: () => {},
      onGone: (listener) => gone.push(listener),
      ...(changes ? { changes } : {}),
    };
    return {
      viewer,
      drop: () => {
        for (const listener of gone.splice(0)) listener();
      },
    };
  }

  function firstMate() {
    const sent: OwnWindowAsked[] = [];
    return { sent, own: new OwnWindow((asked) => sent.push(asked)) };
  }

  it("says plainly that no window is open to ask", async () => {
    const { own, sent } = firstMate();
    expect(own.open()).toBe(false);
    await expect(own.ask({ kind: "start-at-login" })).rejects.toThrow(OWN_WINDOW_WORDS.noWindow);
    expect(sent).toEqual([]);
  });

  it("asks the window that said it is open, and hears its answer", async () => {
    const { own, sent } = firstMate();
    own.here(connection().viewer);
    expect(own.open()).toBe(true);
    const asked = own.ask({ kind: "start-at-login", set: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.ask).toEqual({ kind: "start-at-login", set: true });
    // An answer to nothing asked, or of another kind, changes nothing.
    own.answer("nobody", { kind: "start-at-login", enabled: false });
    own.answer(sent[0]?.id ?? "", { kind: "choose-files", paths: [] });
    own.answer(sent[0]?.id ?? "", { kind: "start-at-login", enabled: true });
    await expect(asked).resolves.toEqual({ kind: "start-at-login", enabled: true });
  });

  it("passes on what the window could not do, in the window's words", async () => {
    const { own, sent } = firstMate();
    own.here(connection().viewer);
    const asked = own.ask({ kind: "choose-files", multiple: false });
    own.answer(sent[0]?.id ?? "", { kind: "failed", message: "The picker could not open." });
    await expect(asked).rejects.toThrow("The picker could not open.");
  });

  it("forgets a window whose connection dropped, and ends what it was asked", async () => {
    const { own } = firstMate();
    const window = connection();
    own.here(window.viewer);
    const asked = own.ask({ kind: "choose-files", multiple: true });
    window.drop();
    await expect(asked).rejects.toThrow(OWN_WINDOW_WORDS.windowLeft);
    expect(own.open()).toBe(false);
    // The window opened again is asked on its new connection; the old one's drop is old news.
    const again = connection();
    own.here(again.viewer);
    window.drop();
    expect(own.open()).toBe(true);
  });

  // Outside issue #654: beside a command the first mate's program draws no
  // panel, so a crewmate's capture_panel is the window's to take.
  describe("a panel's picture", () => {
    const panel = { panelId: "tokyo-clock", theme: "dark" } as const;

    it("finds no window when none is open, and asks nobody", async () => {
      const { own, sent } = firstMate();
      await expect(own.capturePanel(panel)).resolves.toBe("no-window");
      expect(sent).toEqual([]);
    });

    it("refuses in plain words a window from before the ask, which would never answer it", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["message-picture-sets"]).viewer);
      await expect(own.capturePanel(panel)).rejects.toThrow(
        "Infinitary's window on this computer is older than its first mate and cannot photograph a panel; quit Infinitary and open it again",
      );
      expect(sent).toEqual([]);
    });

    it("asks the window for the picture and reads its PNG back", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-panel-capture"]).viewer);
      const png = Buffer.from("89504e470d0a1a0a", "hex");
      const asked = own.capturePanel(panel);
      expect(sent[0]?.ask).toEqual({
        kind: "capture-panel",
        panelId: "tokyo-clock",
        theme: "dark",
      });
      own.answer(sent[0]?.id ?? "", {
        kind: "capture-panel",
        picture: { png: png.toString("base64"), width: 300, height: 120 },
      });
      await expect(asked).resolves.toEqual({ png, width: 300, height: 120 });
    });

    it("stops waiting for a window that never answers, and says so", async () => {
      // Outside issue #1111: a capture waited more than 20 minutes with no
      // answer. The window bounds its own picture; a window that answers
      // nothing at all, such as one from before that bound, is bounded here.
      vi.useFakeTimers();
      try {
        const { own, sent } = firstMate();
        own.here(connection(["window-panel-capture"]).viewer);
        const asked = own.capturePanel(panel);
        let settled = false;
        asked.then(
          () => (settled = true),
          () => (settled = true),
        );
        const ended = expect(asked).rejects.toThrow(
          "Infinitary's window on this computer gave no answer within 30 seconds",
        );
        await vi.advanceTimersByTimeAsync(PANEL_CAPTURE_ANSWER_MS - 1);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await ended;
        // Its answer arriving after that changes nothing.
        own.answer(sent[0]?.id ?? "", { kind: "capture-panel", picture: "no-panel" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("hears from the window that it draws no such panel, or has no window of its own", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-panel-capture"]).viewer);
      const none = own.capturePanel(panel);
      own.answer(sent[0]?.id ?? "", { kind: "capture-panel", picture: "no-panel" });
      await expect(none).resolves.toBeNull();
      const closed = own.capturePanel(panel);
      own.answer(sent[1]?.id ?? "", { kind: "capture-panel", picture: "no-window" });
      await expect(closed).resolves.toBe("no-window");
    });
  });
});
