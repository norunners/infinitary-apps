import { boundCamera, type Camera, type CameraFrame, roomCenter, zoomCamera } from "./sceneCamera";

type CameraInput = {
  stage: (target: EventTarget | null) => target is Element;
  frame: () => CameraFrame | null;
  current: (frame: CameraFrame) => Camera;
  change: (camera: Camera | null) => void;
  invalidate: () => void;
};

export function followSceneCamera(input: CameraInput): () => void {
  const scope = new AbortController();
  const { signal } = scope;
  let press: { id: number; x: number; y: number; moved: boolean } | null = null;
  let dragged = false;
  const root = document.documentElement;
  const update = (action: (frame: CameraFrame, current: Camera) => Camera) => {
    const frame = input.frame();
    if (!frame) return false;
    const current = input.current(frame);
    const next = action(frame, current);
    if (next.x === current.x && next.y === current.y && next.scale === current.scale) return false;
    input.change(next);
    return true;
  };
  const pan = (x: number, y: number) =>
    update((frame, camera) => boundCamera(frame, { ...camera, x: camera.x + x, y: camera.y + y }));
  const zoom = (factor: number, at?: { x: number; y: number }) =>
    update((frame, camera) =>
      zoomCamera(frame, camera, camera.scale * factor, at ?? roomCenter(frame.room)),
    );
  const reset = () => input.change(null);
  const end = () => {
    press = null;
    delete root.dataset.crewDragging;
  };
  window.addEventListener(
    "wheel",
    (e) => {
      if (!input.stage(e.target)) return;
      const pixels =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? window.innerHeight
            : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoom(Math.exp(-e.deltaY * pixels * (e.ctrlKey ? 0.01 : 0.002)), {
          x: e.clientX,
          y: e.clientY,
        });
      } else {
        const side = e.shiftKey && e.deltaX === 0;
        if (pan(-pixels * (side ? e.deltaY : e.deltaX), side ? 0 : -pixels * e.deltaY))
          e.preventDefault();
      }
    },
    { signal, passive: false, capture: true },
  );
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      dragged = false;
      if (input.stage(e.target))
        press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    },
    { signal, capture: true },
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!press || press.id !== e.pointerId) return;
      if (e.buttons !== 1) {
        end();
        return;
      }
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (!press.moved && Math.hypot(dx, dy) < 4) return;
      press = { id: press.id, x: e.clientX, y: e.clientY, moved: true };
      dragged = true;
      root.dataset.crewDragging = "";
      pan(dx, dy);
    },
    { signal, capture: true },
  );
  window.addEventListener("pointerup", end, { signal, capture: true });
  window.addEventListener("pointercancel", end, { signal, capture: true });
  window.addEventListener("blur", end, { signal });
  window.addEventListener(
    "click",
    (e) => {
      if (!dragged || e.detail === 0) return;
      dragged = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { signal, capture: true },
  );
  window.addEventListener(
    "dblclick",
    (e) => {
      if (input.stage(e.target)) reset();
    },
    { signal, capture: true },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (!root.hasAttribute("data-crew-browsing") || e.ctrlKey || e.altKey || e.metaKey) return;
      switch (e.key) {
        case "ArrowLeft":
          pan(44, 0);
          break;
        case "ArrowRight":
          pan(-44, 0);
          break;
        case "ArrowUp":
          pan(0, 44);
          break;
        case "ArrowDown":
          pan(0, -44);
          break;
        case "+":
        case "=":
          zoom(1.25);
          break;
        case "-":
          zoom(0.8);
          break;
        case "0":
          reset();
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { signal, capture: true },
  );
  // Outside the window the system draws the pointer, so the closed hand goes
  // with it; a press still held when it comes back marks it again on its next
  // move, and one let go outside ends on that move.
  document.addEventListener("pointerleave", () => delete root.dataset.crewDragging, { signal });
  const invalidate = () => input.invalidate();
  window.addEventListener("resize", invalidate, { signal });
  return () => {
    end();
    scope.abort();
  };
}

export function followSceneBrowsing(input: {
  interactive: () => boolean;
  wrap: () => HTMLElement | null;
  reveal: (target: HTMLElement) => void;
}): () => void {
  const stopBrowsing = () => delete document.documentElement.dataset.crewBrowsing;
  const browse = () => {
    if (!input.interactive()) return;
    document.documentElement.dataset.crewBrowsing = "";
    input.wrap()?.focus({ preventScroll: true });
  };
  const onBrowseFocus = (e: FocusEvent) => {
    if (!document.documentElement.hasAttribute("data-crew-browsing")) return;
    const target = e.target;
    if (!(target instanceof HTMLElement) || !input.wrap()?.contains(target)) stopBrowsing();
    else if (target !== input.wrap()) input.reveal(target);
  };
  const browseKey = (e: KeyboardEvent) => {
    if (!document.documentElement.hasAttribute("data-crew-browsing")) return;
    if (e.key === "Escape") {
      stopBrowsing();
      return;
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const targets = [
        ...(input
          .wrap()
          ?.querySelectorAll<HTMLElement>("[data-crew-model-name], [data-crew-mark]") ?? []),
      ].filter((target) => target.tabIndex >= 0 && target.getClientRects().length > 0);
      const index = targets.indexOf(document.activeElement as HTMLElement);
      const next =
        index < 0
          ? e.shiftKey
            ? targets.length - 1
            : 0
          : (index + (e.shiftKey ? -1 : 1) + targets.length) % targets.length;
      targets[next]?.focus({ preventScroll: true });
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("inf:browse-crew", browse);
  window.addEventListener("focusin", onBrowseFocus);
  window.addEventListener("keydown", browseKey, true);
  window.addEventListener("blur", stopBrowsing);
  return () => {
    stopBrowsing();
    window.removeEventListener("inf:browse-crew", browse);
    window.removeEventListener("focusin", onBrowseFocus);
    window.removeEventListener("keydown", browseKey, true);
    window.removeEventListener("blur", stopBrowsing);
  };
}
