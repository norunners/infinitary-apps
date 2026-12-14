/**
 * The text cursor blinks for `CARET_BLINK_MS` after the last key, press or
 * move of focus on this page, then holds steady (docs/renderer.md, "The
 * text cursor"): each blink repaints the window, and Chromium's graphics
 * process keeps drawing at the display's rate for half a second after each
 * repaint, so a cursor left blinking in a window nobody types in costs as
 * much as a running figure. The page carries `data-caret-steady` while the
 * cursor holds (../design/styles.css). Call once per page.
 */
export const CARET_BLINK_MS = 10_000;

export function followCaretBlink(): void {
  const root = document.documentElement;
  let lastAt = performance.now();
  let timer = 0;
  // One timer for the whole stretch: a key re-arms nothing, so typing costs
  // a timestamp, and the timer looks again when the stretch would have ended.
  const settle = () => {
    const left = lastAt + CARET_BLINK_MS - performance.now();
    if (left > 0) {
      timer = window.setTimeout(settle, left);
      return;
    }
    timer = 0;
    root.setAttribute("data-caret-steady", "");
  };
  const wake = () => {
    lastAt = performance.now();
    if (root.hasAttribute("data-caret-steady")) root.removeAttribute("data-caret-steady");
    if (timer === 0) timer = window.setTimeout(settle, CARET_BLINK_MS);
  };
  // Capturing on the window hears each before any handler can stop it, and
  // hears focus come to any field and to the window itself.
  for (const type of ["keydown", "pointerdown", "focus", "input"] as const)
    window.addEventListener(type, wake, { capture: true, passive: true });
  wake();
}
