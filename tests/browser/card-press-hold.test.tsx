import { useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { useCardPresentation } from "../../src/renderer/src/cards/cardPresentation";
import "../../src/renderer/src/design/styles.css";

/**
 * A press on a card's choice holds the card still from the press's first
 * listener (INF-9786). On a hosted Mac the answer card's Got it press hit
 * the button, then a document listener's state change (the key reminder's
 * hide) let React commit the card's pending body growth, the shell jumped
 * to its new height before the card's own press handler held it, and the
 * release and click landed beside the button, so no choice was saved
 * (tests/e2e/answer-task.spec.ts, the consent card's journey).
 *
 * The heights are that card's on a Mac: its shell went from 353 px to
 * 416 px as its body drew, moving Got it 32 px, more than half its height.
 */
const SHELL = 353;
const GROWTH = 416 - SHELL;
const FOOTER = 53;

function Card({ grown, onChoose }: { grown: boolean; onChoose: () => void }) {
  const shell = useRef<HTMLDivElement>(null);
  useCardPresentation(shell, "card-signed", "body-1", "safe", true);
  return (
    // The stage's envelope centres the card, as the stack's does.
    <div
      data-card-envelope=""
      style={{ height: 700, display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <div ref={shell} data-card-presentation="" style={{ width: 400 }}>
        <div data-stage-entry="shown" style={{ position: "relative" }}>
          <section data-response-card="" style={{ display: "flex", flexDirection: "column" }}>
            <div
              data-card-middle=""
              style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
            >
              <div data-card-body="" style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
                <div style={{ height: SHELL - FOOTER }} />
                {/* The body's late part: a new node, as a drawn body's arrival is. */}
                {grown && <div style={{ height: GROWTH }} />}
              </div>
            </div>
            <div
              data-card-actions=""
              style={{ height: FOOTER, display: "flex", alignItems: "center" }}
            >
              <button type="button" style={{ height: 34, width: 105 }} onClick={onChoose}>
                Got it
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

test("a choice pressed as the card's body grows still takes the click", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let chosen = 0;
  const draw = (grown: boolean) =>
    flushSync(() => root.render(<Card grown={grown} onChoose={() => (chosen += 1)} />));
  draw(false);
  const shell = host.querySelector<HTMLElement>("[data-card-presentation]")!;
  await expect.poll(() => shell.getBoundingClientRect().height).toBe(SHELL);

  // A document listener that commits pending work, as the key reminder's hide does.
  let grownAt: number | null = null;
  const grow = () => {
    document.removeEventListener("pointerdown", grow, true);
    draw(true);
  };
  document.addEventListener("pointerdown", grow, true);
  const heldThrough = () => {
    grownAt = shell.getBoundingClientRect().height;
  };
  // Read before the release's own settling, which the press adds after this.
  window.addEventListener("pointerup", heldThrough, { capture: true, once: true });
  try {
    await userEvent.click(host.querySelector("button")!);
    expect(chosen).toBe(1);
    expect(grownAt).toBe(SHELL);
    // Released, the card settles at once at its grown height.
    await expect.poll(() => shell.getBoundingClientRect().height).toBe(SHELL + GROWTH);
  } finally {
    document.removeEventListener("pointerdown", grow, true);
    root.unmount();
    host.remove();
  }
});
