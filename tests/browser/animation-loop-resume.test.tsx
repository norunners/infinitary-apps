import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { usePresence } from "../../src/renderer/src/ambient/presence";
import { useAnimationLoop } from "../../src/renderer/src/character/motion";

/**
 * A figure's loop tells its frame when it comes back after standing unseen,
 * so the crew catches up on that frame only (docs/renderer.md, "When the
 * figures can be seen"). A restart for a new reset key, as the crew's loop
 * takes on every crew change, is no gap: a slow frame then keeps its one
 * step and the cues it raises.
 */

type Seen = { paint: boolean; resumed: boolean };

function Loop({ resetKey, seen }: { resetKey: number; seen: Seen[] }) {
  useAnimationLoop((_now, paint, resumed) => seen.push({ paint, resumed }), resetKey);
  return null;
}

const frames = (count: number) =>
  new Promise<void>((resolve) => {
    const next = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => next(left - 1));
    next(count);
  });

test("a loop's frame is resumed only after it stood unseen, never after a new reset key", async () => {
  const seen: Seen[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Loop resetKey={1} seen={seen} />));
    await frames(5);
    expect(seen.length, "the loop runs while shown").toBeGreaterThan(0);

    // Section: a new reset key restarts the loop on a shown window.
    let from = seen.length;
    flushSync(() => root.render(<Loop resetKey={2} seen={seen} />));
    await frames(5);
    expect(seen.slice(from).filter((f) => f.paint).length).toBeGreaterThan(0);
    expect(
      seen.slice(from).filter((f) => f.resumed),
      "frames counted as resumed after a new reset key",
    ).toEqual([]);

    // Section: nobody present, then back: the first frame shown is resumed, and only it.
    usePresence.setState({ away: true });
    await frames(3);
    from = seen.length;
    usePresence.setState({ away: false });
    await frames(5);
    const painted = seen.slice(from).filter((f) => f.paint);
    expect(painted.map((f) => f.resumed).slice(0, 2), "the first frames shown again").toEqual([
      true,
      false,
    ]);
  } finally {
    root.unmount();
    host.remove();
    usePresence.setState({ away: false });
  }
});
