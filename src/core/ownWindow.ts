import { randomUUID } from "node:crypto";
import {
  OWN_WINDOW_WORDS,
  type OwnWindowAnswer,
  type OwnWindowAsk,
  type OwnWindowAsked,
} from "@shared/ownWindow";
import type { BrowserViewer } from "./browser/browserViews";
import { contractChange, listsChange } from "./connection/contractChanges";
import type { HostPanelShot } from "./host";

/** The window photographs a panel for its first mate (`window-panel-capture.md`). */
const WINDOW_PANEL_CAPTURE = contractChange("window-panel-capture");

/**
 * How long the first mate waits for the window's answer to one panel
 * picture: a physical limit. The window bounds each picture itself at 20 s
 * and says which step never answered (`CAPTURE_WAIT_MS`,
 * src/main/host/panelCaptureWait.ts), so this ends only a window that never
 * answers at all, such as one built before that bound.
 */
export const PANEL_CAPTURE_ANSWER_MS = 30_000;

type Kind = OwnWindowAsk["kind"];
type AnswerOf<K extends Kind> = Extract<OwnWindowAnswer, { kind: K }>;
type Waiting = {
  kind: Kind;
  resolve: (answer: OwnWindowAnswer) => void;
  reject: (error: Error) => void;
};

/**
 * This computer's window, as a first mate a command started reaches it
 * (docs/run.md, "The window opened beside it"). That first mate has no
 * desktop: what only a program in the person's own session can do, it asks
 * of the window opened beside it, over the window's own connection, and
 * the window answers from its own program. With no window open there is
 * nobody to ask, which each caller says in its own plain words.
 */
export class OwnWindow {
  private window: BrowserViewer | null = null;
  private readonly waiting = new Map<string, Waiting>();

  constructor(private readonly send: (asked: OwnWindowAsked) => void) {}

  /** The window says it is open, on the connection that asked; it is forgotten when that connection drops. */
  here(window: BrowserViewer): void {
    if (this.window === window) return;
    this.window = window;
    window.onGone(() => {
      if (this.window !== window) return;
      this.window = null;
      for (const [id, ask] of this.waiting) {
        this.waiting.delete(id);
        ask.reject(new Error(OWN_WINDOW_WORDS.windowLeft));
      }
    });
  }

  open(): boolean {
    return this.window !== null;
  }

  /** Whether the open window answers the `capture-panel` ask: a window from before it never answers it. */
  takesPanelCaptures(): boolean {
    return listsChange(this.window?.changes, WINDOW_PANEL_CAPTURE);
  }

  /**
   * Asks the window one thing; rejects in plain words when none is open, it
   * leaves, it could not, or it gives no answer within `within` (milliseconds,
   * with the words that say so).
   */
  async ask<K extends Kind>(
    ask: Extract<OwnWindowAsk, { kind: K }>,
    within?: { ms: number; words: string },
  ): Promise<AnswerOf<K>> {
    if (!this.window) throw new Error(OWN_WINDOW_WORDS.noWindow);
    const id = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answered = new Promise<OwnWindowAnswer>((resolve, reject) => {
      this.waiting.set(id, { kind: ask.kind, resolve, reject });
      if (within)
        timer = setTimeout(() => {
          this.waiting.delete(id);
          reject(new Error(within.words));
        }, within.ms);
    });
    this.send({ id, ask });
    const answer = await answered.finally(() => clearTimeout(timer));
    if (answer.kind === "failed") throw new Error(answer.message);
    return answer as AnswerOf<K>;
  }

  /**
   * One panel's picture as the window draws it (`HostPanelCapture`):
   * `no-window` when none is open to ask. A window from before this ask
   * would never answer it, so it is refused in plain words instead.
   */
  async capturePanel(input: {
    panelId: string;
    theme: "dark" | "light";
  }): Promise<HostPanelShot | null | "no-window"> {
    if (!this.window) return "no-window";
    if (!this.takesPanelCaptures())
      throw new Error(
        "Infinitary's window on this computer is older than its first mate and cannot photograph a panel; quit Infinitary and open it again",
      );
    const { picture } = await this.ask(
      { kind: "capture-panel", ...input },
      {
        ms: PANEL_CAPTURE_ANSWER_MS,
        // i18n-exempt: served to the crewmate's capture_panel result.
        words: `Infinitary's window on this computer gave no answer within ${PANEL_CAPTURE_ANSWER_MS / 1000} seconds`,
      },
    );
    if (picture === "no-window") return "no-window";
    if (picture === "no-panel") return null;
    return {
      png: Buffer.from(picture.png, "base64"),
      width: picture.width,
      height: picture.height,
    };
  }

  /** The window's answer to one ask; an answer to none, or of another kind, changes nothing. */
  answer(id: string, answer: OwnWindowAnswer): void {
    const ask = this.waiting.get(id);
    if (!ask || (answer.kind !== "failed" && answer.kind !== ask.kind)) return;
    this.waiting.delete(id);
    ask.resolve(answer);
  }
}
