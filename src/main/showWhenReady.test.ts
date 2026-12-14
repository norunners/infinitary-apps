import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { showWhenReady } from "./showWhenReady";

/** A main window as Electron makes it, hidden, with its own and its page's events. */
function madeWindow() {
  const own = new EventEmitter();
  const page = new EventEmitter();
  const seen = { visible: false, shows: 0 };
  const win = {
    once: (event: "ready-to-show", listener: () => void) => own.once(event, listener),
    webContents: {
      once: (event: "did-finish-load", listener: () => void) => page.once(event, listener),
    },
    isVisible: () => seen.visible,
    show: () => {
      seen.visible = true;
      seen.shows += 1;
    },
  };
  return {
    win,
    seen,
    painted: () => own.emit("ready-to-show"),
    loaded: () => page.emit("did-finish-load"),
  };
}

describe("when a new main window shows", () => {
  // Outside issue #1168: under Wayland a hidden window gets no frame, so `ready-to-show` never came
  // and the window never showed, at the first start or after a launch with the window closed.
  it("shows under Wayland once its page loaded, though its first frame never comes", () => {
    const made = madeWindow();
    showWhenReady(made.win, "wayland");
    made.loaded();
    expect(made.seen).toEqual({ visible: true, shows: 1 });
    // Its first frame comes once it shows; it is shown once.
    made.painted();
    expect(made.seen).toEqual({ visible: true, shows: 1 });
  });

  // Where the first frame comes to a hidden window (X11, a Mac, Windows), the window waits for it,
  // so it never opens blank.
  it("waits for its first frame elsewhere", () => {
    for (const chromiumPlatform of ["x11", ""]) {
      const made = madeWindow();
      showWhenReady(made.win, chromiumPlatform);
      made.loaded();
      expect(made.seen, chromiumPlatform).toEqual({ visible: false, shows: 0 });
      made.painted();
      expect(made.seen, chromiumPlatform).toEqual({ visible: true, shows: 1 });
    }
  });
});
