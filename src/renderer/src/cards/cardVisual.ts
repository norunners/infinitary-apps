import { boundCommand, type KeyPress, keysOf, type MoveKey } from "@shared/keyboard";
import { useEffect } from "react";
import { create } from "zustand";
import { installedBindings, installedKeymap } from "../design/core/installedKeys";
import { focusWithRing } from "../design/focus";
import { controllerOf } from "../plugins/frames/frameFocus";
import { offersPointAt } from "./annotationBridge";
import { bringIntoView, shownStageEntry } from "./cardFind";
import { readingScrollTop } from "./cardKeys";
import { CARD_BUTTONS, onCardButtons } from "./footerLift";

/**
 * Moving a cursor and picking words in the shown card's body by keys, Vim's
 * normal and visual modes (docs/keyboard.md, "Selecting words by keys").
 * The body's bridge draws the solid cursor block or the visual selection
 * (`FRAME_VISUAL_SCRIPT`); focus stays on the card or its body while the
 * cursor is on, and only selecting words or typing in a field puts focus in
 * the frame.
 */

export type CardVisualMode = "off" | "cursor" | "visual";

export type CardVisualState = {
  /** The body the mode is on in, or null while it is off. */
  frame: HTMLIFrameElement | null;
  /** Which state is active: off, cursor (normal mode), or visual (selecting words). */
  mode: CardVisualMode;
  /** Vim's word, line and part keys move too: `cards.select-words` has a key used when not typing. */
  vim: boolean;
  /** Saved preset is Vim or tmux (changed keys included): cursor is the default at rest. */
  defaultCursor: boolean;
  /** Enter opens the note popover: the body is a card's that offers Point at. */
  annotate: boolean;
  /** Reachable options in the question the cursor rests on (1..9), or 0 when not on an option. */
  options: number;
  /** Whether the cursor rests on a text field or picked Something else row that `i` enters. */
  onField: boolean;
};

export const useCardVisual = create<CardVisualState>(() => ({
  frame: null,
  mode: "off",
  vim: false,
  defaultCursor: false,
  annotate: false,
  options: 0,
  onField: false,
}));

/** Whether the saved keymap's preset is Vim or tmux (changed keys included). */
export function isVimCursorDefault(): boolean {
  const preset = installedKeymap().saved.preset;
  return preset === "vim" || preset === "tmux";
}

/** The words picked are read from a body: the one holding focus in the shown entry, else its card's. */
export function shownBodyFrame(): HTMLIFrameElement | null {
  const entry = shownStageEntry();
  if (!entry) return null;
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement && entry.contains(active) && controllerOf(active))
    return active;
  // A frame kept mounted but unseen, such as the record's page under its Files
  // tab, sits in an inert part and is no body on screen.
  const body = Array.from(
    entry.querySelectorAll<HTMLIFrameElement>("[data-card-body] iframe"),
  ).find((frame) => !frame.closest("[inert]"));
  return body && controllerOf(body) ? body : null;
}

/** The scroller boxes holding the frame cut off what is out of sight: the top of what shows, in the frame. */
function sightIn(frame: HTMLIFrameElement): { top: number; page: number } {
  const rect = frame.getBoundingClientRect();
  const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let at = frame.parentElement; at && at !== document.body; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if (overflow !== "auto" && overflow !== "scroll" && overflow !== "hidden") continue;
    const box = at.getBoundingClientRect();
    top = Math.max(top, box.top + at.clientTop);
    bottom = Math.min(bottom, box.top + at.clientTop + at.clientHeight);
  }
  return {
    top: Math.max(0, (top - rect.top) / (scale || 1)),
    page: Math.max(1, (bottom - top) / (scale || 1)),
  };
}

function defaultCardButton(entry: HTMLElement): HTMLElement | null {
  return (
    entry.querySelector<HTMLElement>(`${CARD_BUTTONS} button[data-card-action-default]:enabled`) ??
    entry.querySelector<HTMLElement>(`${CARD_BUTTONS} button:enabled`)
  );
}

type FocusGrant = "frame" | "buttons" | "card";

/** How long a single window cursor request may wait for its bridge answer before expiring. */
const PENDING_CURSOR_MS = 250;

/** Whether focus is on the card's footer action buttons after stepping past the last question. */
let buttonsFromCursor: HTMLIFrameElement | null = null;
/** The frame holding a text field entered from the cursor via `i`, `Enter`, `Space`, or a digit on Something else, until focus leaves it. */
let typingFromCursor: HTMLIFrameElement | null = null;
/** Single slot for the window's latest cursor request: replaced on each send, consumed once, never a count. */
let pendingRequest: {
  frame: HTMLIFrameElement;
  allowFocus: ReadonlySet<FocusGrant>;
  allowMode: boolean;
  allowTyping: boolean;
  timer: ReturnType<typeof setTimeout>;
} | null = null;

function clearPendingRequest(): void {
  if (!pendingRequest) return;
  globalThis.clearTimeout(pendingRequest.timer);
  pendingRequest = null;
}

function requestCursor(
  frame: HTMLIFrameElement,
  allowFocus: readonly FocusGrant[] = [],
  allowMode = true,
  allowTyping = false,
): void {
  clearPendingRequest();
  const timer = globalThis.setTimeout(() => {
    pendingRequest = null;
  }, PENDING_CURSOR_MS);
  pendingRequest = { frame, allowFocus: new Set(allowFocus), allowMode, allowTyping, timer };
}

function vimModeEnabled(): boolean {
  return (
    isVimCursorDefault() ||
    keysOf(installedBindings(), "cards.select-words").some((key) => key.when === "not-typing")
  );
}

function attachVisualHandlers(
  frame: HTMLIFrameElement,
  vim: boolean,
  defaultCursor: boolean,
  annotate: boolean,
): void {
  const controller = controllerOf(frame);
  if (!controller) return;
  controller.update({
    onVisualExit: () => {
      if (pendingRequest?.frame === frame) clearPendingRequest();
      if (useCardVisual.getState().frame === frame) {
        useCardVisual.setState({ frame: null, mode: "off", options: 0, onField: false });
      }
    },
    onVisualMoved: (box) => {
      const entry = shownStageEntry();
      if (!frame.isConnected || !entry?.contains(frame)) return;
      const active = document.activeElement;
      const bodyEl = entry.querySelector("[data-card-body]");
      const onCardOrBody = active === entry || active === bodyEl;
      const onFrame = active === frame;
      const onButtons = onCardButtons(entry, active);
      // Never pull focus or activate cursor/visual mode when focus rests outside this card.
      if (!onCardOrBody && !onFrame && !onButtons) return;

      const answered = pendingRequest?.frame === frame ? pendingRequest : null;
      if (answered) clearPendingRequest();
      const current = useCardVisual.getState();
      const sameActiveMode =
        box.focus === undefined &&
        current.frame === frame &&
        (box.mode === undefined || box.mode === current.mode);
      const frameInVisual = onFrame && current.frame === frame;
      const frameInTyping = onFrame && typingFromCursor === frame;

      if (box.focus === "buttons") {
        if (
          !((answered?.allowFocus.has("buttons") && (onCardOrBody || onFrame)) || frameInTyping)
        ) {
          return;
        }
        typingFromCursor = null;
        clearPendingRequest();
        useCardVisual.setState({ frame: null, mode: "off", options: 0, onField: false });
        buttonsFromCursor = frame;
        const button = defaultCardButton(entry);
        if (button) focusWithRing(button);
        return;
      }
      if (box.focus === "frame") {
        if (!(answered?.allowFocus.has("frame") && (onCardOrBody || onFrame))) return;
        if (answered.allowTyping && box.mode !== "visual") typingFromCursor = frame;
        if (document.activeElement !== frame) frame.focus({ preventScroll: true });
      } else if (box.focus === "card") {
        if (
          !(
            (answered?.allowFocus.has("card") && (onButtons || onFrame || onCardOrBody)) ||
            frameInVisual ||
            frameInTyping
          )
        ) {
          return;
        }
        buttonsFromCursor = null;
        typingFromCursor = null;
        if (!onCardOrBody) focusWithRing(entry, { preventScroll: true });
      }
      if (box.mode === "cursor" || box.mode === "visual") {
        if (answered?.allowMode || sameActiveMode || frameInVisual || frameInTyping) {
          useCardVisual.setState({
            frame,
            mode: box.mode,
            vim,
            defaultCursor,
            annotate,
            options: box.options ?? 0,
            onField: box.field === true,
          });
        }
      }
      if (
        !box.carry &&
        (box.height > 0 || box.top > 0) &&
        (answered !== null || sameActiveMode || frameInVisual || frameInTyping)
      ) {
        const rect = frame.getBoundingClientRect();
        const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
        const top = rect.top + box.top * scale;
        bringIntoView(frame, top, top + box.height * scale);
      }
    },
  });
  // A body drawn again, as a theme change can draw it, starts with no mode and no words selected.
  frame.addEventListener(
    "load",
    () => {
      if (pendingRequest?.frame === frame) clearPendingRequest();
      if (typingFromCursor === frame) typingFromCursor = null;
      if (useCardVisual.getState().frame === frame) {
        useCardVisual.setState({ frame: null, mode: "off", options: 0, onField: false });
      }
    },
    { once: true },
  );
}

/**
 * `cards.cursor`: shows the cursor in the shown card's body, keeping focus
 * on the card or its body. Optionally performs `initialMove` on the same
 * start (the first move key from rest under Vim/tmux).
 */
export function startCardCursor(initialMove?: string): void {
  const frame = shownBodyFrame();
  const controller = frame ? controllerOf(frame) : null;
  const entry = shownStageEntry();
  if (!frame || !controller || !entry) return;
  buttonsFromCursor = null;
  typingFromCursor = null;
  const cardId = entry.getAttribute("data-stage-entry-id") ?? "";
  const vim = vimModeEnabled();
  const defaultCursor = isVimCursorDefault();
  const annotate = !!frame.closest("[data-card-body]") && offersPointAt(cardId);
  attachVisualHandlers(frame, vim, defaultCursor, annotate);
  const bodyEl = entry.querySelector<HTMLElement>("[data-card-body]");
  if (document.activeElement !== entry && document.activeElement !== bodyEl) {
    focusWithRing(entry, { preventScroll: true });
  }
  useCardVisual.setState({
    frame,
    mode: "cursor",
    vim,
    defaultCursor,
    annotate,
    options: 0,
    onField: false,
  });
  requestCursor(frame);
  controller.visual({
    mode: "cursor",
    vim,
    ...sightIn(frame),
    ...(initialMove ? { initialMove } : {}),
  });
}

/**
 * Places the cursor at the end of the words just annotated (after Queue) and
 * returns focus to the card so `v` or a move key goes on at once.
 */
export function startCardCursorAtWordsEnd(frame: HTMLIFrameElement | null): boolean {
  const entry = shownStageEntry();
  const controller = frame ? controllerOf(frame) : null;
  if (!frame || !controller || !entry?.contains(frame)) return false;
  buttonsFromCursor = null;
  typingFromCursor = null;
  const cardId = entry.getAttribute("data-stage-entry-id") ?? "";
  const vim = vimModeEnabled();
  const defaultCursor = isVimCursorDefault();
  const annotate = !!frame.closest("[data-card-body]") && offersPointAt(cardId);
  attachVisualHandlers(frame, vim, defaultCursor, annotate);
  const bodyEl = entry.querySelector<HTMLElement>("[data-card-body]");
  if (document.activeElement !== entry && document.activeElement !== bodyEl) {
    focusWithRing(entry, { preventScroll: true });
  }
  useCardVisual.setState({
    frame,
    mode: "cursor",
    vim,
    defaultCursor,
    annotate,
    options: 0,
    onField: false,
  });
  requestCursor(frame);
  controller.visual({
    mode: "cursor",
    vim,
    atWordsEnd: true,
    ...sightIn(frame),
  });
  return true;
}

/**
 * `cards.select-words`: starts visual selection in the shown body (from the
 * cursor when it is on, or from a find match, dragged words, click or view
 * top at rest), or leaves visual back to the cursor when already selecting.
 */
export function selectCardWords(): void {
  const state = useCardVisual.getState();
  if (state.frame && state.mode === "visual") {
    if (state.frame.isConnected) {
      requestCursor(state.frame, ["card"], true);
      controllerOf(state.frame)?.visual({ leaveToCursor: true });
    } else {
      clearPendingRequest();
      useCardVisual.setState({ frame: null, mode: "off", options: 0, onField: false });
    }
    return;
  }
  const frame = shownBodyFrame();
  const controller = frame ? controllerOf(frame) : null;
  if (!frame || !controller) return;
  buttonsFromCursor = null;
  typingFromCursor = null;
  const cardId = shownStageEntry()?.getAttribute("data-stage-entry-id") ?? "";
  const vim = vimModeEnabled();
  const defaultCursor = isVimCursorDefault();
  const annotate = !!frame.closest("[data-card-body]") && offersPointAt(cardId);
  attachVisualHandlers(frame, vim, defaultCursor, annotate);
  useCardVisual.setState({
    frame,
    mode: "visual",
    vim,
    defaultCursor,
    annotate,
    options: 0,
    onField: false,
  });
  if (document.activeElement !== frame) frame.focus({ preventScroll: true });
  requestCursor(frame, ["frame"], true);
  controller.visual({ mode: "visual", vim, ...sightIn(frame) });
}

/** Ends cursor or visual mode with its selection cleared. */
export function endCardVisual(): void {
  const { frame } = useCardVisual.getState();
  buttonsFromCursor = null;
  typingFromCursor = null;
  clearPendingRequest();
  if (!frame) return;
  useCardVisual.setState({ frame: null, mode: "off", options: 0, onField: false });
  if (frame.isConnected) controllerOf(frame)?.visual(null);
}

/**
 * Steps between questions in cursor mode (used by `{` and `}` when the
 * cursor is on, or from the card's footer buttons when the cursor stepped
 * there past the last question to return to the last/first question).
 * At rest, `cards.next-question` / `cards.previous-question` keep focusing
 * the question's own input via `askQuestionStep`.
 */
export function stepCardCursorQuestion(step: 1 | -1): boolean {
  const entry = shownStageEntry();
  const frame = shownBodyFrame();
  const controller = frame ? controllerOf(frame) : null;
  if (!entry || !frame || !controller) return false;
  const state = useCardVisual.getState();
  const active = document.activeElement;
  const onButtons = onCardButtons(entry, active);
  const inCursor = state.frame === frame && state.mode === "cursor";
  if (!inCursor && !(onButtons && buttonsFromCursor === frame)) {
    return false;
  }
  const defaultCursor = isVimCursorDefault();
  const cardId = entry.getAttribute("data-stage-entry-id") ?? "";
  const vim = vimModeEnabled();
  const annotate = !!frame.closest("[data-card-body]") && offersPointAt(cardId);
  attachVisualHandlers(frame, vim, defaultCursor, annotate);
  requestCursor(frame, onButtons ? ["card"] : ["buttons"], true);
  controller.cursorQuestion({ step, fromButtons: !!onButtons, ...sightIn(frame) });
  return true;
}

const VIM_MOVE_MAP: Record<string, { move: string; command?: string }> = {
  h: { move: "left", command: "move.left" },
  j: { move: "down", command: "move.down" },
  k: { move: "up", command: "move.up" },
  l: { move: "right", command: "move.right" },
  w: { move: "word" },
  b: { move: "back" },
  e: { move: "end" },
  "0": { move: "line-start" },
  $: { move: "line-end" },
  G: { move: "last", command: "move.last" },
};

function scrollBodyAndCarry(
  entry: HTMLElement,
  frame: HTMLIFrameElement,
  key: string,
  shift: boolean,
  carry: boolean,
): boolean {
  const body = entry.querySelector<HTMLElement>("[data-card-body]");
  if (!body) return false;
  const top = readingScrollTop(key, shift, {
    top: body.scrollTop,
    height: body.clientHeight,
    scrollHeight: body.scrollHeight,
  });
  if (top === null) return false;
  body.scrollTo({ top });
  if (carry) {
    requestCursor(frame);
    controllerOf(frame)?.cursorScroll(sightIn(frame));
  }
  return true;
}

function resolveCursorStartMove(
  press: { key: string; code: string; shift: boolean; repeat: boolean },
  vim: boolean,
): string | null {
  const { key } = press;
  if (
    !press.shift &&
    (key === "ArrowLeft" || key === "ArrowRight" || key === "Home" || key === "End")
  ) {
    return key === "ArrowLeft"
      ? "left"
      : key === "ArrowRight"
        ? "right"
        : key === "Home"
          ? "first"
          : "last";
  }
  const spec = vim && Object.hasOwn(VIM_MOVE_MAP, key) ? VIM_MOVE_MAP[key] : undefined;
  if (!spec) return null;
  if (spec.command) {
    const bound = boundCommand(
      {
        key,
        code: press.code,
        meta: false,
        ctrl: false,
        alt: false,
        shift: press.shift,
        composing: false,
        repeat: press.repeat,
      },
      { notTyping: true },
      installedBindings(),
    );
    if (bound !== undefined && bound !== spec.command) return null;
  }
  return spec.move;
}

const FRAME_MOVE_KEYS: Partial<Record<MoveKey, string>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "first",
  End: "last",
};

/**
 * Under Vim/tmux default, a remapped movement key (`h j k l G`) pressed after
 * clicking in the card body starts the card cursor where the click left it.
 */
export function handleFrameCursorMove(key: MoveKey, frameName: string): boolean {
  if (!isVimCursorDefault()) return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLIFrameElement) || active.name !== frameName) return false;
  if (active !== shownBodyFrame()) return false;
  if (useCardVisual.getState().mode !== "off") return false;
  const move = FRAME_MOVE_KEYS[key];
  if (!move) return false;
  startCardCursor(move);
  return true;
}

/**
 * Under Vim/tmux default, a cursor-starting move key offered from a focused
 * card body frame (after a click in the body) starts the card cursor where
 * the click left it instead of scrolling or doing nothing.
 */
export function handleFrameCursorKey(frame: HTMLIFrameElement | null, press: KeyPress): boolean {
  if (!frame || !isVimCursorDefault()) return false;
  if (press.composing || press.meta || press.ctrl || press.alt) return false;
  if (frame !== shownBodyFrame()) return false;
  if (useCardVisual.getState().mode !== "off") return false;
  const moveName = resolveCursorStartMove(press, vimModeEnabled());
  if (!moveName) return false;
  startCardCursor(moveName);
  return true;
}

/**
 * Handles a keydown on the shown card or its `[data-card-body]` box for
 * cursor mode and `vim-default` rest. Returns true when the key was taken
 * (caller prevents default so not-typing keys do not offer it to main).
 */
export function handleCardCursorKey(
  entry: HTMLElement,
  event: {
    key: string;
    code: string;
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    repeat: boolean;
    isComposing?: boolean;
  },
): boolean {
  if (event.isComposing) return false;
  const frame = shownBodyFrame();
  const controller = frame ? controllerOf(frame) : null;
  if (!frame || !controller) return false;

  const state = useCardVisual.getState();
  const inCursor = state.frame === frame && state.mode === "cursor";
  const defaultCursor = isVimCursorDefault();
  const vim = vimModeEnabled();
  const bare = !event.metaKey && !event.ctrlKey && !event.altKey;
  const key = event.key;

  // Escape hides/leaves the cursor before Find, body blur, or maximized restore.
  if (key === "Escape" && bare) {
    if (!inCursor) return false;
    if (!event.repeat) endCardVisual();
    return true;
  }

  // Shift+Arrow from cursor starts visual selection under every preset.
  if (inCursor && bare && event.shiftKey && /^Arrow(Left|Right|Up|Down)$/.test(key)) {
    requestCursor(frame, ["frame"], true);
    controller.cursorKey({ key, shift: true, repeat: event.repeat, ...sightIn(frame) });
    return true;
  }

  // Space: on an option in cursor mode, picks/toggles; otherwise scrolls and carries cursor.
  if (key === " " && bare) {
    if (inCursor && !event.shiftKey && state.options > 0) {
      requestCursor(frame, ["frame"], true, true);
      controller.cursorKey({ key: " ", repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
    if (inCursor || defaultCursor) {
      return scrollBodyAndCarry(entry, frame, " ", event.shiftKey, inCursor);
    }
    return false;
  }

  // Up/Down arrows and Page keys: under vim-default, scroll as built and carry cursor;
  // outside vim-default, move the cursor while cursor mode is active.
  if (bare && !event.shiftKey && (key === "ArrowDown" || key === "ArrowUp")) {
    if (defaultCursor) return scrollBodyAndCarry(entry, frame, key, false, inCursor);
    if (inCursor) {
      requestCursor(frame);
      controller.cursorKey({ key, repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
    return false;
  }
  if (bare && !event.shiftKey && (key === "PageDown" || key === "PageUp")) {
    if (defaultCursor) return scrollBodyAndCarry(entry, frame, key, false, inCursor);
    if (inCursor) {
      requestCursor(frame);
      controller.cursorKey({ key, repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
    return false;
  }

  // Answering and interactive keys while cursor is visible.
  if (inCursor && bare && !event.shiftKey) {
    if (key.length === 1 && key >= "1" && key <= "9") {
      requestCursor(frame, ["frame"], true, true);
      controller.cursorKey({ key, repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
    if (key === "Enter") {
      requestCursor(frame, ["frame", "buttons"], true, true);
      controller.cursorKey({ key: "Enter", repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
    if (key === "i" && state.onField) {
      requestCursor(frame, ["frame"], false, true);
      controller.cursorKey({ key: "i", repeat: event.repeat, ...sightIn(frame) });
      return true;
    }
  }

  // Move keys: Left/Right/Home/End, plus Vim moves (h/j/k/l, w/b/e, 0/$, G).
  if (bare && (inCursor || defaultCursor)) {
    const moveName = resolveCursorStartMove(
      { key, code: event.code, shift: event.shiftKey, repeat: event.repeat },
      vim,
    );
    if (moveName) {
      if (inCursor) {
        requestCursor(frame);
        controller.cursorKey({ key, repeat: event.repeat, ...sightIn(frame) });
      } else {
        startCardCursor(moveName);
      }
      return true;
    }
  }

  return false;
}

/**
 * The window's side: the mode ends once its body is no longer the shown
 * entry's (another card, tab or page), or when focus leaves the card and its
 * body while in cursor mode (command search, find field, reply, main message).
 */
export function useCardVisualStage(entryKey: string | undefined): void {
  useEffect(() => {
    if (entryKey === undefined) return;
    const { frame } = useCardVisual.getState();
    if (frame && !(frame.isConnected && shownStageEntry()?.contains(frame))) endCardVisual();
  }, [entryKey]);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const entry = shownStageEntry();
      if (buttonsFromCursor && (!entry || !onCardButtons(entry, target))) {
        buttonsFromCursor = null;
      }
      if (typingFromCursor && target !== typingFromCursor) {
        typingFromCursor = null;
      }
      if (pendingRequest && (!entry || !(target instanceof Node) || !entry.contains(target))) {
        clearPendingRequest();
      }
      const { frame, mode } = useCardVisual.getState();
      if (!frame || mode !== "cursor") return;
      if (!entry || !(target instanceof Node)) {
        endCardVisual();
        return;
      }
      const bodyEl = entry.querySelector("[data-card-body]");
      if (target !== entry && target !== bodyEl && target !== frame) {
        endCardVisual();
      }
    };
    window.addEventListener("focusin", onFocusIn, true);
    return () => window.removeEventListener("focusin", onFocusIn, true);
  }, []);
}
