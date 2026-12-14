import { type DrawnMark, keyStep, middleBox, movedBox, sizedBox } from "@shared/cardNoteMarks";
import type { NotePlace } from "@shared/cardNotes";
import { isDrawingSource } from "@shared/cardPictures";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { fixedKeys } from "../core/fixedKeys";
import { IconButton } from "../core/IconButton";
import type { RowMenuItem } from "../core/MenuPanel";
import { PointMenu } from "../core/PointMenu";
import { useRestLabel } from "../core/restLabel";
import { type ClientBox, type MarkTool, PictureMarks, placeClientBox } from "./PictureMarks";
import { pictureHintAround, pictureSize } from "./pictureViewerWords";
import {
  HEADING_STYLE,
  META_STYLE,
  NO_DRAG,
  reducedMotion,
  tabRing,
  useViewerFade,
  VIEWER_ICON,
  ViewerShell,
} from "./ViewerShell";

/**
 * Where a card's picture is read (card pictures, phase 3 of the locked
 * plan). Host chrome over the whole window, at the size the window allows -
 * never inside the card, whose body is a sandboxed frame exactly the card's
 * size, and never only between the docked rails - opened from the frame
 * bridge's `image` message and paging every picture of that card. Every
 * rule here is the design skill's `components/cards/PictureViewer.prompt.md`.
 *
 * The viewer owns its own leaving: `onClose` is called once it is gone -
 * after its fade, or at once under reduced motion - so the caller unmounts
 * it and returns focus to whatever opened it.
 */

export type ViewerPicture = {
  src: string;
  alt: string;
  /** The picture's natural size as the frame saw it; 0 while it had not decoded. */
  width: number;
  height: number;
  /** Where the part the picture is in starts in the card's body, when the frame named it. */
  part?: number | undefined;
  /** Which of that part's pictures it is, counted from 1; absent when the picture is the part. */
  of?: number | undefined;
  /** What the card calls the picture's place, such as its column's header, when it names one. */
  where?: string | undefined;
};

/**
 * Point at in the viewer (the design skill's PictureViewer, "Pointing at a
 * place"): what the card layer gives the viewer for the picture shown now, so
 * the captain can mark a place in it. The viewer draws the marks and makes a
 * place from the pointer or the keys; whose note it becomes is the giver's.
 */
export type ViewerMarking = {
  /** The marks on this picture, numbered in the order queued; the one being written is lit. */
  marks: readonly DrawnMark[];
  /** A note is being written on this picture: a press beside it keeps the viewer open. */
  writing?: boolean | undefined;
  /** Point at, where this picture takes a new mark; absent, its marks are only drawn. */
  point?: ViewerPointAt | undefined;
};

export type ViewerPointAt = {
  /** Point at is on: the pointer marks, and the arrows move a box. */
  on: boolean;
  /** Why Point at cannot be turned on now, in words; undefined when it can. */
  off?: string | undefined;
  toggle: () => void;
  tool: MarkTool;
  setTool: (tool: MarkTool) => void;
  /** The number the next mark takes. */
  next: number;
  /** A place was marked, and where it is drawn in the window. */
  mark: (place: NotePlace, at: ClientBox) => void;
  /** A queued mark to write again as soon as the picture is drawn: its note opens there. */
  again?: NotePlace | undefined;
  /** The Point at command's key, for the button's label. */
  keys?: React.ComponentProps<typeof IconButton>["keys"];
  keyProps?: Record<string, string | undefined> | undefined;
};

/**
 * A demo recording the viewer plays in place of its poster (the design
 * skill's PictureViewer, "A demo"; docs/card-authoring.md "Demo recordings").
 */
export type ViewerDemo = {
  /** The host's served copy of the recording (`isPlayableDemoSource`). */
  src: string;
  /**
   * What the recording is (`playableDemoKind`): an MP4 plays in a `<video>`
   * with Play, Pause, Replay and a seek slider; a GIF, the single-play
   * fallback, is drawn only once Play is pressed, with Play, Stop and Replay.
   */
  kind: "mp4" | "gif";
  /** The demo's figcaption, the viewer's caption; empty for none. */
  caption: string;
  /** The length the host wrote on the figure, until the player reads the real one. */
  durationMs: number;
  /** Opened from its Play button by the captain's press: it plays at once. */
  play: boolean;
  /** The host's mark that the recording keeps a sound track: playing it calls `onSound`. */
  sound?: boolean | undefined;
};

/**
 * The picture's menu's own actions (the design skill's PictureViewer, "The
 * picture's menu"): what the card layer does with the picture shown. The
 * viewer draws the menu and says what happened; absent, the menu offers only
 * the viewer's own items.
 */
export type ViewerMenu = {
  /** Puts the picture on the clipboard at its own pixels; rejects when it could not. */
  copy: (picture: ViewerPicture) => Promise<void>;
  /** Saves the file at `src` into Downloads named for `name`; answers the name it took there. */
  save: (src: string, name: string) => Promise<string>;
  /** The Save command's key, drawn at its item's end. */
  saveKeys?: { keys?: string | undefined; "aria-keyshortcuts"?: string | undefined } | undefined;
};

/** The event the Save command sends the open viewer (`viewer.save-picture`). */
export const SAVE_PICTURE_EVENT = "inf-save-picture";

/** How long what the menu did stays where the foot's hint is. */
const SAID_MS = 4000;

export type PictureViewerProps = {
  /** The card's title: the header names the card. */
  title: string;
  /** The pictures to page; a demo's is its poster alone. */
  pictures: readonly ViewerPicture[];
  /** Which picture opens first. */
  index: number;
  /** The picture shown changed, by its place in `pictures`; a caller that pages a growing list keeps its place. */
  onIndex?: ((index: number) => void) | undefined;
  /** A demo: the viewer plays its recording over its poster, `pictures[0]`. */
  demo?: ViewerDemo | undefined;
  /** A demo that keeps its sound started playing: one sound plays at a time. */
  onSound?: (() => void) | undefined;
  /** Whether a demo that keeps its sound is playing now: true while it plays, false once it stops. */
  onSounding?: ((on: boolean) => void) | undefined;
  /** Point at for a picture, or undefined where it takes no mark. A demo takes none. */
  marking?: ((picture: ViewerPicture) => ViewerMarking | undefined) | undefined;
  /** Copy and Save for the picture's menu. */
  menu?: ViewerMenu | undefined;
  onClose: () => void;
};

type Size = { width: number; height: number };

/** The picture's inset from the row's sides, where the arrows sit. */
const SIDE_GUTTER = 64;
const NAV_SIZE = 36;
const THUMB = { width: 64, height: 44 };
/** A demo's player row, at most this wide (the design skill's PictureViewer, "A demo"). */
const PLAYER_WIDTH = 480;
/** A pointer that moved further than this was a drag, not a click. */
const DRAG_SLOP = 2;
/** A GIF demo's length when its card names none: the longest a GIF demo plays. */
const GIF_LONGEST_MS = 10_000;
/** How often a playing GIF's time moves on. */
const GIF_TICK_MS = 250;

/** What a diagram is drawn on, as a picture is in the card: its colors were chosen for it. */
const DRAWING_GROUND: React.CSSProperties = {
  background: "var(--bg-1)",
  borderRadius: "var(--radius-s)",
};

const icon = VIEWER_ICON;

/** A demo's time as the player shows it: `0:04`. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** A header tool that is on: the accent on its dim fill, as Point at reads pressed in a card. */
const PRESSED_TOOL: React.CSSProperties = { ...NO_DRAG, background: "var(--accent-dim)" };

/** A picture offset that keeps its edges outside the viewport's, or centres an axis that fits. */
function clampOffset(offset: { x: number; y: number }, picture: Size, box: Size) {
  const axis = (value: number, size: number, room: number) =>
    size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, value));
  return {
    x: axis(offset.x, picture.width, box.width),
    y: axis(offset.y, picture.height, box.height),
  };
}

export function PictureViewer({
  title,
  pictures,
  index: first,
  onIndex,
  demo,
  onSound,
  onSounding,
  marking,
  menu,
  onClose,
}: PictureViewerProps) {
  const [index, setIndex] = useState(() => Math.min(Math.max(first, 0), pictures.length - 1));
  const [zoomed, setZoomed] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [row, setRow] = useState<Size | null>(null);
  // What each picture decoded to here: the truth, over the frame's report.
  const [decoded, setDecoded] = useState<Record<string, Size>>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  const { shown, leaving, open, close } = useViewerFade(dialogRef, onClose);
  const rowRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  // The box the arrow keys move with Point at on, until Enter writes its note.
  const [keyBox, setKeyBox] = useState<NotePlace | null>(null);
  const marksLayer = useRef<HTMLDivElement | null>(null);
  // A press that began while a note was being written closes that note, not the viewer.
  const pressedWriting = useRef(false);
  const captionId = useId();
  // The picture's menu: where it opened, and what it last did, in words, for a while.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const saidTimer = useRef<number | undefined>(undefined);
  // A demo's player: what its recording is doing now, as the element says.
  const videoRef = useRef<HTMLVideoElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(demo ? demo.durationMs / 1000 : 0);
  const [recorded, setRecorded] = useState<Size | null>(null);
  // A GIF demo's player: which press drew the animation (its URL, so each
  // play starts from its first frame), and the clocks that end and count it.
  const gif = demo?.kind === "gif";
  const [run, setRun] = useState(0);
  const gifPlaying = useRef(false);
  const gifEnd = useRef<number | undefined>(undefined);
  const gifTick = useRef<number | undefined>(undefined);
  const gifMs = demo && demo.durationMs > 0 ? demo.durationMs : GIF_LONGEST_MS;

  const picture = pictures[index] as ViewerPicture;
  const size: Size | null =
    (demo ? recorded : null) ??
    decoded[picture.src] ??
    (picture.width > 0 && picture.height > 0
      ? { width: picture.width, height: picture.height }
      : null);
  const box: Size | null = row
    ? { width: Math.max(0, row.width - 2 * SIDE_GUTTER), height: row.height }
    : null;
  // A diagram (INF-3107) is a drawing, sharp at any size: fitted, it fills
  // the room there is, larger than its own size where the window allows. A
  // picture is never drawn larger than its own pixels.
  const drawing = isDrawingSource(picture.src);
  const scale =
    size && box
      ? Math.min(
          drawing ? Number.POSITIVE_INFINITY : 1,
          box.width / size.width,
          box.height / size.height,
        )
      : 1;
  const fitsBox =
    size !== null && box !== null && size.width <= box.width && size.height <= box.height;
  const fitsAtOne = fitsBox && (!drawing || Math.abs(scale - 1) < 0.01);
  const zoomable = !demo && size !== null && box !== null && !fitsAtOne;
  const atOne = zoomed && zoomable;
  const marks = !demo && size ? marking?.(picture) : undefined;
  const point = marks?.point;
  const pointing = point?.on === true;
  // The key box leaves with Point at, and never follows to another picture.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the picture shown is the index
  useEffect(() => setKeyBox(null), [index, pointing]);
  // Point at on takes the keys to the viewer itself, off whichever control turned it on: Enter
  // then writes the note, where on that control it would press the control again.
  useEffect(() => {
    if (pointing) dialogRef.current?.focus();
  }, [pointing]);
  // Why Actual size does nothing, on rest, the pointer's or the keyboard's
  // focus, and in its description (docs/keyboard.md, "Facts shown on rest").
  // Esc stays the viewer's own, which closes it and the label with it.
  const ownSizeId = useId();
  const ownSize = useRestLabel(zoomable ? undefined : m.uiPictureViewerShownAtOwnSize());

  const clearGif = useCallback(() => {
    window.clearTimeout(gifEnd.current);
    window.clearInterval(gifTick.current);
  }, []);
  // Stop takes the animation away and leaves the poster; its end does the same, with Replay.
  const stopGif = useCallback(
    (atEnd: boolean) => {
      clearGif();
      gifPlaying.current = false;
      setPlaying(false);
      setEnded(atEnd);
      setTime(atEnd ? gifMs / 1000 : 0);
    },
    [clearGif, gifMs],
  );
  const startGif = useCallback(() => {
    clearGif();
    gifPlaying.current = true;
    setRun((previous) => previous + 1);
    setPlaying(true);
    setEnded(false);
    setTime(0);
  }, [clearGif]);
  // The animation is drawing from its first frame: it has ended once its length has played.
  const gifLoaded = useCallback(() => {
    const began = performance.now();
    gifTick.current = window.setInterval(
      () => setTime(Math.min(gifMs, performance.now() - began) / 1000),
      GIF_TICK_MS,
    );
    gifEnd.current = window.setTimeout(() => stopGif(true), gifMs);
  }, [gifMs, stopGif]);
  useEffect(() => clearGif, [clearGif]);

  // In on the frame after the first paint at opacity 0, so the fade runs;
  // under reduced motion the first paint is already the whole viewer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves in once, on opening
  useEffect(() => {
    // A demo's first stop is its play control, so Space plays or pauses it.
    (demo ? playRef.current : dialogRef.current)?.focus();
    // A GIF opened from its Play button plays at once, as a video's autoplay does.
    if (gif && demo?.play) startGif();
    open();
  }, []);

  useLayoutEffect(() => {
    const element = rowRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setRow((previous) =>
        previous && previous.width === rect.width && previous.height === rect.height
          ? previous
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A demo's sound playing now, from its play until its pause, end or close.
  const sounding = playing && demo?.sound === true;
  useEffect(() => {
    if (!sounding) return;
    onSounding?.(true);
    return () => onSounding?.(false);
  }, [sounding, onSounding]);

  // The window hidden pauses it, and only a press plays it again.
  useEffect(() => {
    if (!demo) return;
    const onHidden = () => {
      if (!document.hidden) return;
      videoRef.current?.pause();
      if (gifPlaying.current) stopGif(false);
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [demo, stopGif]);

  const pressPlay = useCallback(() => {
    if (gif) {
      if (failed) return;
      if (gifPlaying.current) stopGif(false);
      else startGif();
      return;
    }
    const video = videoRef.current;
    if (!video || failed) return;
    if (ended) video.currentTime = 0;
    if (video.paused || ended) video.play().catch(() => {});
    else video.pause();
  }, [ended, failed, gif, startGif, stopGif]);

  const seek = useCallback((to: number) => {
    const video = videoRef.current;
    if (!video) return;
    const at = Math.min(Math.max(to, 0), Number.isFinite(video.duration) ? video.duration : to);
    video.currentTime = at;
    setTime(at);
  }, []);

  const go = useCallback(
    (next: number) => {
      const target = Math.min(Math.max(next, 0), pictures.length - 1);
      if (target === index) return;
      // A picture the same size as this one keeps 1:1 and its place, so a
      // flip between a Before and its After shows only what changed.
      const coming = pictures[target] as ViewerPicture;
      const comingSize = decoded[coming.src] ?? { width: coming.width, height: coming.height };
      const sameSize =
        size !== null && comingSize.width === size.width && comingSize.height === size.height;
      setIndex(target);
      if (!(atOne && sameSize)) setZoomed(false);
      setKeyBox(null);
    },
    [index, pictures, decoded, size, atOne],
  );

  const toggle = useCallback(() => {
    if (!zoomable || !size || !box) return;
    if (!zoomed) {
      const centred = { x: (box.width - size.width) / 2, y: (box.height - size.height) / 2 };
      setOffset(clampOffset(centred, size, box));
    }
    setZoomed(!zoomed);
  }, [zoomable, zoomed, size, box]);

  const say = useCallback((words: string) => {
    window.clearTimeout(saidTimer.current);
    setSaid(words);
    saidTimer.current = window.setTimeout(() => setSaid(null), SAID_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(saidTimer.current), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: told only when the picture shown changes
  useEffect(() => onIndex?.(index), [index]);
  // What is shown changing takes the last words away with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the picture shown is the index
  useEffect(() => {
    window.clearTimeout(saidTimer.current);
    setSaid(null);
  }, [index]);

  const copy = useCallback(() => {
    if (!menu || demo) return;
    menu.copy(picture).then(
      () => say(m.uiPictureViewerCopied()),
      () => say(m.uiPictureViewerCopyFailed()),
    );
  }, [menu, demo, picture, say]);
  const save = useCallback(() => {
    if (!menu) return;
    const name = pictures.length > 1 ? `${title} ${index + 1}` : title;
    menu.save(demo ? demo.src : picture.src, name).then(
      (savedAs) => say(m.cardFileSaved({ savedAs })),
      () => say(m.uiPictureViewerSaveFailed()),
    );
  }, [menu, demo, picture.src, pictures.length, title, index, say]);
  // ⌘S, from the window's command (`viewer.save-picture`).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || leaving) return;
    dialog.addEventListener(SAVE_PICTURE_EVENT, save);
    return () => dialog.removeEventListener(SAVE_PICTURE_EVENT, save);
  }, [save, leaving]);
  // ⌘C copies the picture whenever no words are selected: with the caption
  // selected, the system copies those words as it always did.
  useEffect(() => {
    if (leaving || !menu || demo) return;
    const onCopy = (event: ClipboardEvent) => {
      if (menuAt || (window.getSelection()?.toString() ?? "") !== "") return;
      event.preventDefault();
      copy();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [leaving, menu, demo, menuAt, copy]);

  // The menu opens over the picture's middle from the keyboard, where no pointer says where.
  const openMenuByKey = useCallback(() => {
    const shown = rowRef.current?.querySelector(
      "[data-picture], [data-demo-video], [data-demo-gif]",
    );
    const rect = (shown ?? rowRef.current)?.getBoundingClientRect();
    if (rect) setMenuAt({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }, []);

  // The keys, while it is open. Captured at the window so they reach the
  // viewer wherever focus stands and never the stack's paging or the
  // shell's own Escape underneath.
  useEffect(() => {
    if (leaving) return;
    const onKey = (event: KeyboardEvent) => {
      // The picture's menu takes the keys while it is open: its Esc closes it alone.
      if (menuAt) return;
      // A dialog of its own over the viewer, the note popover, keeps its keys.
      const over =
        event.target instanceof HTMLElement ? event.target.closest('[role="dialog"]') : null;
      if (over && over !== dialogRef.current) return;
      const onControl =
        event.target instanceof HTMLElement &&
        event.target.closest("button") !== null &&
        dialogRef.current?.contains(event.target);
      // Shift+F10 or the menu key opens the picture's menu, on a demo too.
      if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        openMenuByKey();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // A demo's keys are its controls' own; only Esc and the Tab ring are the viewer's.
      if (demo && event.key !== "Escape" && event.key !== "Tab") return;
      let handled = true;
      // Point at on: the arrows move a box, Shift with them sizes it, Enter
      // writes its note and Esc turns Point at off, leaving the viewer open.
      if (point?.on && size) {
        const arrow = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }[event.key];
        if (arrow) {
          const step = keyStep(size);
          const from = keyBox ?? middleBox(size);
          const [dx, dy] = arrow as [number, number];
          if (point.tool !== "box") point.setTool("box");
          setKeyBox(
            !keyBox
              ? from
              : event.shiftKey
                ? sizedBox(from, dx * step, dy * step)
                : movedBox(from, dx * step, dy * step),
          );
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key === "Escape") {
          point.toggle();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key === "Enter" && !onControl && marksLayer.current) {
          const place = keyBox ?? middleBox(size);
          setKeyBox(null);
          point.mark(place, placeClientBox(place, marksLayer.current.getBoundingClientRect()));
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      switch (event.key) {
        case "Escape":
          close();
          break;
        case "ArrowLeft":
          go(index - 1);
          break;
        case "ArrowRight":
          go(index + 1);
          break;
        case "Home":
          go(0);
          break;
        case "End":
          go(pictures.length - 1);
          break;
        case "z":
        case "Z":
          toggle();
          break;
        case "Enter":
        case " ":
          // A focused control is pressed by the key itself.
          if (onControl) return;
          toggle();
          break;
        case "Tab":
          if (!tabRing(event, dialogRef.current)) return;
          break;
        default:
          handled = false;
      }
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    leaving,
    close,
    go,
    toggle,
    index,
    pictures.length,
    demo,
    point,
    size,
    keyBox,
    menuAt,
    openMenuByKey,
  ]);

  // A queued mark opened from its note is written again where it is drawn, once it is drawn.
  const again = point?.again;
  const wroteAgain = useRef<NotePlace | undefined>(undefined);
  const drawn = box !== null && size !== null;
  useEffect(() => {
    if (!again || !drawn || wroteAgain.current === again || !marksLayer.current) return;
    wroteAgain.current = again;
    point?.mark(again, placeClientBox(again, marksLayer.current.getBoundingClientRect()));
  }, [again, drawn, point]);

  // Keep the current thumbnail in view when a group outgrows the row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the current thumbnail moves with index
  useEffect(() => {
    const strip = thumbsRef.current;
    const current = strip?.querySelector<HTMLElement>("[aria-current='true']");
    if (!strip || !current) return;
    const left = current.offsetLeft - strip.offsetLeft;
    const right = left + current.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = right - strip.clientWidth;
    }
  }, [index]);

  const pan = (dx: number, dy: number) => {
    if (!size || !box) return;
    setOffset((previous) => clampOffset({ x: previous.x + dx, y: previous.y + dy }, size, box));
  };

  const fitted = size ? { width: size.width * scale, height: size.height * scale } : null;
  const dims = size ? <span dir="ltr">{pictureSize(size)}</span> : "";
  const around = pictureHintAround(atOne ? "one" : fitsAtOne ? "own" : "fitted");
  const hint = said ? (
    said
  ) : !size ? (
    ""
  ) : point?.on ? (
    point.tool === "line" ? (
      m.cardNoteMarkHintLine()
    ) : (
      m.cardNoteMarkHintBox()
    )
  ) : (
    <>
      {around.before}
      {dims}
      {around.after}
    </>
  );
  const count = demo ? (
    clock(length)
  ) : pictures.length > 1 ? (
    <>
      <span dir="ltr">{`${index + 1} / ${pictures.length}`}</span>
      {picture.where ? ` · ${picture.where}` : ""}
    </>
  ) : (
    dims
  );

  const pictureBox: React.CSSProperties =
    atOne && box
      ? { left: SIDE_GUTTER, top: 0, width: box.width, height: box.height }
      : fitted && box
        ? {
            left: SIDE_GUTTER + (box.width - fitted.width) / 2,
            top: (box.height - fitted.height) / 2,
            width: fitted.width,
            height: fitted.height,
          }
        : { left: SIDE_GUTTER, top: 0, right: SIDE_GUTTER, bottom: 0 };

  const noDrag = NO_DRAG;

  return (
    <ViewerShell
      dialogRef={dialogRef}
      label={demo ? m.uiPictureViewerDemoFrom({ title }) : m.uiPictureViewerPicturesFrom({ title })}
      marker="data-picture-viewer"
      shown={shown}
      leaving={leaving}
      heading={<span style={HEADING_STYLE}>{title}</span>}
      meta={
        <span data-picture-count="" style={META_STYLE}>
          {count}
        </span>
      }
      tools={
        point && (
          <>
            {point.on && (
              <>
                <IconButton
                  label={m.cardNoteToolBox()}
                  data-viewer-tool="box"
                  aria-pressed={point.tool === "box"}
                  tone={point.tool === "box" ? "accent" : "neutral"}
                  onClick={() => point.setTool("box")}
                  style={point.tool === "box" ? PRESSED_TOOL : noDrag}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                    <rect x="4.5" y="6.5" width="15" height="11" rx="1.5" />
                  </svg>
                </IconButton>
                <IconButton
                  label={m.cardNoteToolLine()}
                  data-viewer-tool="line"
                  aria-pressed={point.tool === "line"}
                  tone={point.tool === "line" ? "accent" : "neutral"}
                  onClick={() => point.setTool("line")}
                  style={point.tool === "line" ? PRESSED_TOOL : noDrag}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                    <path d="M4 16c2.5-7 5-7 7-2s4.5 5 9-6" />
                  </svg>
                </IconButton>
              </>
            )}
            <IconButton
              label={m.cardNotePointAt()}
              restWords={point.off}
              off={point.off !== undefined}
              keys={point.keys}
              {...point.keyProps}
              data-viewer-point-at=""
              aria-pressed={point.on}
              tone={point.on ? "accent" : "neutral"}
              onClick={() => {
                if (point.off === undefined) point.toggle();
              }}
              style={point.on ? PRESSED_TOOL : noDrag}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="m4 4 7.07 17 2.51-7.39L21 11.07 4 4z" />
              </svg>
            </IconButton>
          </>
        )
      }
      closeLabel={m.uiPictureViewerClose()}
      close={close}
    >
      {/* The backdrop's click is the pointer's twin of Esc, which the window
          listener above already gives the keyboard. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the backdrop, see above */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc is its key */}
      <div
        ref={rowRef}
        data-picture-row=""
        onPointerDownCapture={() => {
          pressedWriting.current = marks?.writing === true;
        }}
        onClick={(event) => {
          const writing = pressedWriting.current;
          pressedWriting.current = false;
          if (event.target === event.currentTarget && !writing) close();
        }}
        // A right-click on the picture, a diagram or a recording opens its menu; on the space around it, nothing.
        onContextMenu={(event) => {
          event.preventDefault();
          const target = event.target instanceof Element ? event.target : null;
          if (!target?.closest(PICTURE_PARTS)) return;
          setMenuAt({ x: event.clientX, y: event.clientY });
        }}
        style={{ position: "relative", flex: 1, minHeight: 0 }}
      >
        {box && demo && gif && (
          // A GIF rests on its poster, fitted as the picture would be; Play
          // lays the animation over it, from its first frame, and Stop or its
          // end takes the animation away again. It does not zoom.
          <div
            data-demo-gif=""
            role="img"
            aria-label={picture.alt}
            aria-describedby={captionId}
            style={{
              position: "absolute",
              ...pictureBox,
              overflow: "hidden",
              background: "var(--bg-1)",
              borderRadius: "var(--radius-s)",
              boxShadow: "var(--shadow-2)",
            }}
          >
            <img
              data-demo-poster=""
              src={picture.src}
              alt=""
              draggable={false}
              style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
            />
            {playing && (
              <img
                key={run}
                data-demo-animation=""
                src={`${demo.src}?play=${run}`}
                alt=""
                draggable={false}
                onLoad={(event) => {
                  const image = event.currentTarget;
                  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                    setRecorded({ width: image.naturalWidth, height: image.naturalHeight });
                  }
                  gifLoaded();
                }}
                onError={() => {
                  setFailed(true);
                  stopGif(false);
                }}
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "block",
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                }}
              />
            )}
          </div>
        )}
        {box && demo && !gif && (
          // The recording takes the picture's place, fitted the same way and
          // resting on the poster until it plays; it does not zoom.
          <video
            ref={videoRef}
            data-demo-video=""
            src={demo.src}
            poster={picture.src}
            // Opened from its Play button it plays one pass at once; from its
            // poster it rests on the poster. Nothing else ever starts it.
            autoPlay={demo.play}
            preload="metadata"
            // Its sound, when the host marked one, plays with its pictures;
            // nothing starts it but the captain's press.
            muted={!demo.sound}
            playsInline
            aria-describedby={captionId}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              if (Number.isFinite(video.duration)) setLength(video.duration);
              if (video.videoWidth > 0 && video.videoHeight > 0) {
                setRecorded({ width: video.videoWidth, height: video.videoHeight });
              }
            }}
            onPlay={() => {
              setPlaying(true);
              setEnded(false);
              if (demo.sound) onSound?.();
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              setEnded(true);
            }}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onError={() => setFailed(true)}
            style={{
              position: "absolute",
              ...pictureBox,
              display: "block",
              objectFit: "contain",
              background: "var(--bg-1)",
              borderRadius: "var(--radius-s)",
              boxShadow: "var(--shadow-2)",
            }}
          />
        )}
        {box && !demo && (
          <button
            type="button"
            data-picture=""
            aria-label={m.uiPictureViewerActualSize()}
            aria-pressed={atOne}
            aria-disabled={!zoomable}
            aria-describedby={zoomable ? captionId : `${ownSizeId} ${captionId}`}
            {...ownSize}
            onClick={(event) => {
              if (dragged.current) {
                dragged.current = false;
                return;
              }
              // A press that closed a note being written does only that.
              if (event.detail > 0 && pressedWriting.current) return;
              toggle();
            }}
            onPointerDown={(event) => {
              // A right-button press opens the menu; only the main button drags.
              if (!atOne || event.button !== 0) return;
              drag.current = { x: event.clientX, y: event.clientY, moved: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const from = drag.current;
              if (!from) return;
              const dx = event.clientX - from.x;
              const dy = event.clientY - from.y;
              if (Math.abs(dx) + Math.abs(dy) > DRAG_SLOP) from.moved = true;
              from.x = event.clientX;
              from.y = event.clientY;
              pan(dx, dy);
            }}
            onPointerUp={() => {
              dragged.current = drag.current?.moved ?? false;
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onWheel={(event) => {
              if (atOne) pan(-event.deltaX, -event.deltaY);
            }}
            style={{
              position: "absolute",
              ...pictureBox,
              padding: 0,
              border: "none",
              background: "transparent",
              overflow: "hidden",
              borderRadius: "var(--radius-s)",
              boxShadow: atOne ? "none" : "var(--shadow-2)",
              cursor: atOne
                ? fitsBox
                  ? "zoom-in"
                  : "grab"
                : zoomable
                  ? scale > 1
                    ? "zoom-out"
                    : "zoom-in"
                  : "default",
              touchAction: "none",
              display: fitted || atOne ? "block" : "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <img
              key={picture.src}
              data-picture-image=""
              src={picture.src}
              alt=""
              draggable={false}
              onLoad={(event) => {
                const image = event.currentTarget;
                const src = picture.src;
                if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                  setDecoded((previous) =>
                    previous[src]
                      ? previous
                      : {
                          ...previous,
                          [src]: { width: image.naturalWidth, height: image.naturalHeight },
                        },
                  );
                }
              }}
              style={
                atOne && size
                  ? {
                      // Out of flow: a button centres its content, which
                      // would add to the offset.
                      position: "absolute",
                      left: 0,
                      top: 0,
                      display: "block",
                      width: size.width,
                      height: size.height,
                      maxWidth: "none",
                      transform: `translate(${offset.x}px, ${offset.y}px)`,
                      ...(drawing ? DRAWING_GROUND : {}),
                    }
                  : fitted
                    ? {
                        display: "block",
                        width: "100%",
                        height: "100%",
                        ...(drawing ? DRAWING_GROUND : {}),
                      }
                    : { display: "block", maxWidth: "100%", maxHeight: "100%" }
              }
            />
          </button>
        )}
        {box && !demo && size && marks && (atOne || fitted) && (
          // The marks lie over the picture, in its own pixels; with Point at
          // on they take the pointer, so a press marks and never zooms.
          <PictureMarks
            size={size}
            marks={
              keyBox && point
                ? [...marks.marks, { number: point.next, place: keyBox, lit: true }]
                : marks.marks
            }
            on={pointing}
            tool={point?.tool ?? "box"}
            next={point?.next ?? 0}
            onMark={(place, at) => point?.mark(place, at)}
            onWheel={(event) => {
              if (atOne) pan(-event.deltaX, -event.deltaY);
            }}
            style={{ ...pictureBox, borderRadius: "var(--radius-s)" }}
            layerStyle={
              atOne
                ? {
                    left: 0,
                    top: 0,
                    width: size.width,
                    height: size.height,
                    transform: `translate(${offset.x}px, ${offset.y}px)`,
                  }
                : { inset: 0 }
            }
            layerRef={marksLayer}
          />
        )}
        {pictures.length > 1 && (
          <>
            <IconButton
              label={m.uiPictureViewerPrevious()}
              {...fixedKeys("ArrowLeft")}
              size={NAV_SIZE}
              disabled={index === 0}
              onClick={() => go(index - 1)}
              style={navStyle("left")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </IconButton>
            <IconButton
              label={m.uiPictureViewerNext()}
              {...fixedKeys("ArrowRight")}
              size={NAV_SIZE}
              disabled={index === pictures.length - 1}
              onClick={() => go(index + 1)}
              style={navStyle("right")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </IconButton>
          </>
        )}
      </div>

      <div
        style={{
          flex: "none",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-3) var(--space-6) var(--space-4)",
          minWidth: 0,
        }}
      >
        <p
          id={captionId}
          data-picture-caption=""
          style={{
            margin: 0,
            maxWidth: "70ch",
            textAlign: "center",
            fontSize: "var(--text-sm)",
            lineHeight: "var(--leading-body)",
            color: "var(--fg-2)",
          }}
        >
          {demo?.caption || picture.alt}
        </p>
        <span id={ownSizeId} hidden>
          {m.uiPictureViewerShownAtOwnSize()}
        </span>
        {demo ? (
          <div
            data-demo-player=""
            style={{
              display: "flex",
              alignItems: "center",
              // A GIF has no slider to fill the row: its button and time sit centred.
              justifyContent: gif ? "center" : undefined,
              gap: "var(--space-3)",
              width: "100%",
              maxWidth: PLAYER_WIDTH,
            }}
          >
            <IconButton
              ref={playRef}
              label={
                ended
                  ? m.uiPictureViewerReplay()
                  : playing
                    ? gif
                      ? m.uiPictureViewerStop()
                      : m.uiPictureViewerPause()
                    : m.uiPictureViewerPlay()
              }
              disabled={failed}
              onClick={pressPlay}
              style={{ flex: "none", color: "var(--fg-1)" }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                {ended ? (
                  <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />
                ) : playing && gif ? (
                  <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" />
                ) : playing ? (
                  <path d="M8 5v14M16 5v14" />
                ) : (
                  <path d="M7 5l12 7-12 7z" fill="currentColor" />
                )}
              </svg>
            </IconButton>
            {gif ? null : (
              <input
                type="range"
                data-demo-seek=""
                aria-label={m.uiPictureViewerSeek()}
                aria-valuetext={m.uiPictureViewerSeekValue({
                  time: clock(time),
                  length: clock(length),
                })}
                min={0}
                max={length || 0}
                step="any"
                value={Math.min(time, length || 0)}
                disabled={failed}
                onChange={(event) => seek(Number(event.currentTarget.value))}
                onKeyDown={(event) => {
                  // A second a press: a demo is short, and the slider's own step is a hair.
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    seek(time + (event.key === "ArrowRight" ? 1 : -1));
                  }
                }}
                style={{ flex: 1, minWidth: 0, accentColor: "var(--accent)" }}
              />
            )}
            <span
              data-demo-time=""
              style={{
                flex: "none",
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-xs)",
                color: "var(--fg-3)",
                whiteSpace: "nowrap",
              }}
            >
              {failed ? (
                m.uiPictureViewerUnplayable()
              ) : (
                <span dir="ltr">{`${clock(time)} / ${clock(length)}`}</span>
              )}
            </span>
          </div>
        ) : null}
        <span
          hidden={demo !== undefined && !said}
          data-picture-hint=""
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-xs)",
            color: "var(--fg-3)",
            minHeight: "1lh",
          }}
        >
          {hint}
        </span>
        {pictures.length > 1 && (
          <div
            ref={thumbsRef}
            data-picture-thumbs=""
            style={{
              display: "flex",
              gap: "var(--space-2)",
              maxWidth: "100%",
              overflowX: "auto",
              scrollbarWidth: "none",
              // Room for the focus ring, which the scroller would clip.
              padding: "var(--space-1)",
            }}
          >
            {pictures.map((thumb, at) => (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: a group may name one picture twice
                key={at}
                type="button"
                aria-label={
                  thumb.where
                    ? m.uiPictureViewerThumbWhere({
                        number: formatNumber(at + 1),
                        where: thumb.where,
                        alt: thumb.alt,
                      })
                    : m.uiPictureViewerThumb({ number: formatNumber(at + 1), alt: thumb.alt })
                }
                aria-current={at === index}
                onClick={() => go(at)}
                style={{
                  flex: "none",
                  width: THUMB.width,
                  height: THUMB.height,
                  padding: 0,
                  overflow: "hidden",
                  cursor: "pointer",
                  background: "var(--bg-1)",
                  border: `1px solid ${at === index ? "var(--accent)" : "var(--line-1)"}`,
                  borderRadius: "var(--radius-s)",
                  opacity: at === index ? 1 : 0.7,
                }}
              >
                <img
                  src={thumb.src}
                  alt=""
                  draggable={false}
                  style={{
                    display: "block",
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: "top",
                  }}
                />
              </button>
            ))}
          </div>
        )}
      </div>
      <PointMenu
        label={m.uiPictureViewerMenu()}
        items={menuItems()}
        at={menuAt}
        onClose={() => setMenuAt(null)}
        zIndex={VIEWER_MENU_LAYER}
      />
    </ViewerShell>
  );

  function menuItems(): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    if (menu && !demo)
      items.push({
        id: "copy",
        label: m.uiPictureViewerCopyPicture(),
        onSelect: copy,
        ...menuKeys(fixedKeys("Copy")), // i18n-exempt: key name
      });
    if (menu)
      items.push({
        id: "save",
        label: m.uiPictureViewerSaveToDownloads(),
        onSelect: save,
        ...menuKeys(menu.saveKeys),
      });
    if (demo) return items;
    if (items.length > 0) items.push({ separator: true });
    items.push({
      id: "actual-size",
      label: atOne ? m.uiPictureViewerFitToWindow() : m.uiPictureViewerActualSize(),
      onSelect: toggle,
      disabled: !zoomable,
      ...(zoomable ? {} : { detail: m.uiPictureViewerShownAtOwnSize() }),
      ...menuKeys(fixedKeys("Z")),
    });
    if (point)
      items.push({
        id: "point-at",
        label: m.cardNotePointAt(),
        onSelect: point.toggle,
        disabled: point.off !== undefined,
        ...(point.off === undefined ? {} : { detail: point.off }),
        ...menuKeys({
          keys: point.keys,
          "aria-keyshortcuts": point.keyProps?.["aria-keyshortcuts"],
        }),
      });
    return items;
  }
}

/** The menu over the viewer's own surface (`ViewerShell`'s layer). */
const VIEWER_MENU_LAYER = 31;

/** What a right-click opens the menu on: the picture, its marks, a recording. */
const PICTURE_PARTS = "[data-picture], [data-picture-marks], [data-demo-video], [data-demo-gif]";

function menuKeys(
  keys: { keys?: React.ReactNode; "aria-keyshortcuts"?: string | undefined } | undefined,
): { keys?: string; keyShortcuts?: string } {
  return typeof keys?.keys === "string"
    ? {
        keys: keys.keys,
        ...(keys["aria-keyshortcuts"] ? { keyShortcuts: keys["aria-keyshortcuts"] } : {}),
      }
    : {};
}

function navStyle(side: "left" | "right"): React.CSSProperties {
  return {
    position: "absolute",
    top: "50%",
    [side]: "var(--space-3)",
    transform: "translateY(-50%)",
    border: "1px solid var(--line-2)",
    color: "var(--fg-1)",
  };
}
