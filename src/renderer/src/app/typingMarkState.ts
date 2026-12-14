import { hasNotTypingKeys } from "@shared/keyboard";
import { useSyncExternalStore } from "react";
import { useInstalledKeymap } from "../design/core/installedKeys";
import { isCardOverlayPage } from "../overlay/overlayPage";
import { useCommandKeys } from "./keyHints";
import { useKeyReminders } from "./keyReminderState";
import { typingTarget } from "./notTypingKeys";
import { useShellStore } from "./store";

let report: { frame: HTMLIFrameElement; typing: boolean } | undefined;
const changes = new EventTarget();
const publish = () => changes.dispatchEvent(new Event("change"));

/** The mount already checked source and document. The word cannot affect keyboard routing. */
export function reportFrameTyping(frame: HTMLIFrameElement, typing: boolean | undefined): void {
  if (typing === undefined) {
    if (report?.frame !== frame) return;
    report = undefined;
  } else {
    if (frame !== document.activeElement || !document.hasFocus()) return;
    report = { frame, typing };
  }
  publish();
}

export function shouldShowTypingMark(state: {
  enabled: boolean;
  hasKeys: boolean;
  windowFocused: boolean;
  blocked: boolean;
  typing: boolean | undefined;
}): boolean {
  return (
    state.enabled &&
    state.hasKeys &&
    state.windowFocused &&
    !state.blocked &&
    state.typing === false
  );
}

type Focus = "out" | "blocked" | "typing" | "unknown" | "shortcuts";

function inTypingControl(target: Node): boolean {
  for (
    let node: Node | null = target;
    node;
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
  ) {
    if (typingTarget(node)) return true;
  }
  return false;
}

function readFocus(): Focus {
  const active = document.activeElement;
  let target = active;
  while (target?.shadowRoot?.activeElement) target = target.shadowRoot.activeElement;
  if (!document.hasFocus()) return "out";
  if (document.querySelector("[data-picture-viewer], [data-file-viewer], [data-log-reader]"))
    return "blocked";
  const typing =
    active instanceof HTMLIFrameElement
      ? report?.frame === active
        ? report.typing
        : undefined
      : target === null
        ? undefined
        : inTypingControl(target);
  return typing === undefined ? "unknown" : typing ? "typing" : "shortcuts";
}

function focusChanged(): void {
  if (report && (!document.hasFocus() || report.frame !== document.activeElement))
    report = undefined;
  publish();
}

function followFocus(notify: () => void): () => void {
  changes.addEventListener("change", notify);
  const schedule = () => queueMicrotask(focusChanged);
  // The active element is final after focus dispatch, including a move into a frame.
  window.addEventListener("focus", schedule, true);
  window.addEventListener("blur", schedule, true);
  return () => {
    changes.removeEventListener("change", notify);
    window.removeEventListener("focus", schedule, true);
    window.removeEventListener("blur", schedule, true);
  };
}

const noServerMark = (): Focus => "out";

export function useTypingMark(surface: boolean): string | null | undefined {
  const { typingMark } = useKeyReminders();
  const { bindings } = useInstalledKeymap();
  const { keys } = useCommandKeys("focus.main-message");
  const blocked = useShellStore(
    (s) =>
      s.view !== "home" ||
      s.commandSearchOpen ||
      s.recordingKeys ||
      s.recording ||
      s.pickingDictationKey,
  );
  const focus = useSyncExternalStore(followFocus, readFocus, noServerMark);
  return shouldShowTypingMark({
    enabled: surface && !isCardOverlayPage() && typingMark === true,
    hasKeys: hasNotTypingKeys(bindings),
    windowFocused: focus !== "out",
    blocked: blocked || focus === "blocked",
    typing: focus === "unknown" ? undefined : focus === "typing",
  })
    ? (keys ?? null)
    : undefined;
}
