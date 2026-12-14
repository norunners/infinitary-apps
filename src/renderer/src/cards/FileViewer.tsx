import { CARD_FILE_PIECE_BYTES } from "@shared/cardFiles";
import {
  type FileView,
  type FileViewAnswer,
  type FileViewFromFrame,
  type FileViewRefusal,
  fileViewFromFrameSchema,
} from "@shared/fileViewer";
import type { FileViewCommand, FileViewToFrame } from "@shared/fileViewerBridge";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { FRAME_ALLOW, FRAME_SANDBOX } from "@shared/plugins/containment";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVE_PICTURE_EVENT } from "../design/cards/PictureViewer";
import {
  HEADING_STYLE,
  META_STYLE,
  NO_DRAG,
  tabRing,
  useViewerFade,
  VIEWER_ICON,
  ViewerShell,
} from "../design/cards/ViewerShell";
import { fixedKeys } from "../design/core/fixedKeys";
import { IconButton } from "../design/core/IconButton";
import { setDemoSounding, stopAnyCardSound } from "./playingSound";

/**
 * The app's own file viewer (the design skill's FileViewer;
 * docs/card-authoring.md, "Files for the captain"): View on a card file's row
 * opens the file over the whole window, as the picture viewer opens a
 * picture. The window draws every word and control - the file's name, its
 * page or time, zoom, Save to Downloads and Close - and the file itself draws
 * in a sandboxed frame of its own (docs/live-prototype-security.md, "The file
 * viewer's frame"), which the window drives by messages and whose own keys
 * come back here, so every key works wherever focus stands.
 *
 * A recording or a sound plays only on the captain's press, one pass, and
 * pauses when the window hides; while it plays with sound, a card's sound
 * clip stops and the ambient music steps aside. A file that does not open or
 * play says so in words and keeps Save.
 */

/** How far ← and → move a recording or a sound. */
const SEEK_SECONDS = 5;
/** The player row and the page row, at most this wide, as the picture viewer's demo player. */
const FOOT_WIDTH = 480;

const icon = VIEWER_ICON;

/** A recording's time as the player shows it: `0:04`, or `1:02:03` past an hour. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

function refusalWords(refused: FileViewRefusal): string {
  if (refused === "not-viewable") return m.uiFileViewerNotViewable();
  if (refused === "too-large") return m.uiFileViewerTooLarge();
  return m.uiFileViewerUnreadable();
}

type Pages = Extract<FileViewFromFrame, { type: "pages" }>;
type Media = Extract<FileViewFromFrame, { type: "media" }>;

export type FileViewerProps = {
  /** The file's name, as the viewer's heading shows it. */
  name: string;
  /**
   * Opens the view, once, when the viewer opens: a card's file through
   * `cards.viewFile`, a panel's kept file through `plugins.viewKeptFile`.
   */
  open: () => Promise<FileViewAnswer>;
  /** The row's own Save, which never writes over a file. */
  onSave: () => void;
  /** Whether the row's Save is running. */
  saving: boolean;
  /** What the row says of its file now: where it was saved, or why it was not. */
  saveLine?: string | undefined;
  onClose: () => void;
};

export function FileViewer({
  name,
  open: openView,
  onSave,
  saving,
  saveLine,
  onClose,
}: FileViewerProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<FileView | null>(null);
  const [refused, setRefused] = useState<FileViewRefusal | null>(null);
  const [failed, setFailed] = useState(false);
  const [pages, setPages] = useState<Pages | null>(null);
  const [media, setMedia] = useState<Media | null>(null);
  const [picture, setPicture] = useState<{ width: number; height: number } | null>(null);
  const { shown, leaving, open, close } = useViewerFade(dialogRef, onClose);

  // The view opens on the press and is forgotten when the viewer goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: one view per viewer: its owner keys it by the file
  useEffect(() => {
    let live = true;
    let opened: string | undefined;
    openView().then(
      (answer) => {
        if ("refused" in answer) {
          if (live) setRefused(answer.refused);
          return;
        }
        opened = answer.id;
        if (live) setView(answer);
        else void window.infinitary.cards.closeView(answer.id);
      },
      () => {
        if (live) setRefused("unreadable");
      },
    );
    return () => {
      live = false;
      if (opened) void window.infinitary.cards.closeView(opened);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus and fade once, when it opens
  useEffect(() => {
    dialogRef.current?.focus();
    open();
  }, []);

  const post = useCallback((message: FileViewToFrame, transfer: Transferable[] = []) => {
    // The frame's origin is opaque, so no origin names it; its window does.
    frameRef.current?.contentWindow?.postMessage(message, "*", transfer);
  }, []);
  const command = useCallback(
    (asked: FileViewCommand) => post({ type: "command", command: asked }),
    [post],
  );

  // A PDF's bytes reach its frame only as pieces handed over here, in order.
  const sendPdf = useCallback(
    async (opened: FileView) => {
      for (let offset = 0; offset < opened.bytes; offset += CARD_FILE_PIECE_BYTES) {
        const data = await window.infinitary.cards.viewPiece(opened.id, offset);
        const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
        post({ type: "piece", offset, bytes: opened.bytes, data: bytes.buffer }, [bytes.buffer]);
      }
    },
    [post],
  );

  const playing = media !== null && !media.paused && !media.ended;

  const pressPlay = useCallback(() => {
    if (failed || !media) return;
    command(playing ? "pause" : "play");
  }, [failed, media, playing, command]);

  const seek = useCallback(
    (to: number) => {
      if (!media) return;
      const at = Math.min(Math.max(to, 0), media.duration || to);
      setMedia({ ...media, time: at });
      post({ type: "seek", to: at });
    },
    [media, post],
  );

  // The keys, wherever focus stands: the window's own, and the frame's handed back.
  const onKey = useCallback(
    (key: string, shift: boolean, target: EventTarget | null): boolean => {
      const onControl =
        target instanceof HTMLElement &&
        target.closest("button, input") !== null &&
        dialogRef.current?.contains(target);
      if (key === "Escape") {
        close();
        return true;
      }
      if (view?.kind === "pdf" && pages) {
        const paging: Record<string, FileViewCommand> = {
          ArrowRight: "next",
          ArrowDown: "next",
          PageDown: "next",
          ArrowLeft: "previous",
          ArrowUp: "previous",
          PageUp: "previous",
          Home: "first",
          End: "last",
          "+": "zoom-in",
          "=": "zoom-in",
          "-": "zoom-out",
          "0": "fit",
        };
        const asked = paging[key];
        if (asked) {
          command(asked);
          return true;
        }
      }
      if ((view?.kind === "video" || view?.kind === "sound") && media && !failed) {
        // A focused control answers its own keys: a button its Space, the slider its arrows.
        if (key === " " && !onControl) {
          pressPlay();
          return true;
        }
        const slider = target instanceof HTMLInputElement;
        if ((key === "ArrowLeft" || key === "ArrowRight") && !slider) {
          seek(
            media.time + (key === "ArrowRight" ? SEEK_SECONDS : -SEEK_SECONDS) * (shift ? 2 : 1),
          );
          return true;
        }
      }
      return false;
    },
    [close, view, pages, media, failed, command, pressPlay, seek],
  );

  useEffect(() => {
    if (leaving) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const over =
        event.target instanceof HTMLElement ? event.target.closest('[role="dialog"]') : null;
      if (over && over !== dialogRef.current) return;
      if (event.key === "Tab") {
        if (tabRing(event, dialogRef.current)) event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!onKey(event.key, event.shiftKey, event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [leaving, onKey]);

  // What the frame says, from its own window alone and only in the bridge's shapes.
  useEffect(() => {
    if (!view) return;
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const parsed = fileViewFromFrameSchema.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "ready") {
        if (view.kind === "pdf") sendPdf(view).catch(() => setFailed(true));
      } else if (message.type === "pages") setPages(message);
      else if (message.type === "media") setMedia(message);
      else if (message.type === "picture") setPicture(message);
      else if (message.type === "failed") setFailed(true);
      else if (message.type === "key") onKey(message.key, message.shift, null);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [view, sendPdf, onKey]);

  // ⌘S, from the window's command (`viewer.save-picture`).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || leaving) return;
    dialog.addEventListener(SAVE_PICTURE_EVENT, onSave);
    return () => dialog.removeEventListener(SAVE_PICTURE_EVENT, onSave);
  }, [onSave, leaving]);

  // Its play stops a card's sound clip, and the ambient music steps aside while it sounds.
  const sounding = playing && media?.sound === true;
  useEffect(() => {
    if (playing) stopAnyCardSound();
  }, [playing]);
  useEffect(() => {
    if (!sounding) return;
    setDemoSounding(true);
    return () => setDemoSounding(false);
  }, [sounding]);

  // The window hidden pauses it, and only a press plays it again.
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) command("pause");
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [command]);

  const kind = view?.kind;
  const problem = refused
    ? refusalWords(refused)
    : failed
      ? kind === "video" || kind === "sound"
        ? m.uiPictureViewerUnplayable()
        : m.uiFileViewerUnreadable()
      : null;
  const meta =
    kind === "pdf" && pages ? (
      <>
        <span dir="ltr">{`${formatNumber(pages.page)} / ${formatNumber(pages.pages)}`}</span>
        {` · ${formatNumber(Math.round(pages.zoom * 100))}%`}
      </>
    ) : (kind === "video" || kind === "sound") && media ? (
      clock(media.duration)
    ) : kind === "picture" && picture ? (
      <span dir="ltr">{`${formatNumber(picture.width)} × ${formatNumber(picture.height)}`}</span>
    ) : (
      ""
    );

  return (
    <ViewerShell
      dialogRef={dialogRef}
      label={name}
      marker="data-file-viewer"
      shown={shown}
      leaving={leaving}
      heading={
        <span data-file-viewer-name="" style={{ ...HEADING_STYLE, fontFamily: "var(--font-mono)" }}>
          {name}
        </span>
      }
      meta={
        <span data-file-viewer-meta="" style={META_STYLE}>
          {meta}
        </span>
      }
      tools={
        <>
          {kind === "pdf" && pages && !failed && (
            <>
              <IconButton
                label={m.uiFileViewerZoomOut()}
                keys="-"
                aria-keyshortcuts="-"
                data-file-viewer-zoom="out"
                onClick={() => command("zoom-out")}
                style={NO_DRAG}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                  <path d="M5 12h14" />
                </svg>
              </IconButton>
              <IconButton
                label={m.uiFileViewerZoomIn()}
                keys="+"
                aria-keyshortcuts="+"
                data-file-viewer-zoom="in"
                onClick={() => command("zoom-in")}
                style={NO_DRAG}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </IconButton>
            </>
          )}
          <IconButton
            label={m.uiPictureViewerSaveToDownloads()}
            data-file-viewer-save={saving ? "saving" : ""}
            off={saving}
            onClick={onSave}
            style={NO_DRAG}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
              <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />
            </svg>
          </IconButton>
        </>
      }
      closeLabel={m.uiPictureViewerClose()}
      close={close}
    >
      <div
        data-file-viewer-body={kind ?? ""}
        style={{ position: "relative", flex: 1, minHeight: 0, display: "flex" }}
      >
        {view && (
          <iframe
            ref={frameRef}
            data-file-view-frame={view.kind}
            src={view.url}
            sandbox={FRAME_SANDBOX}
            allow={FRAME_ALLOW}
            title={name}
            // The window's chrome holds the keys; the frame takes focus only on the captain's click.
            tabIndex={-1}
            style={
              {
                flex: 1,
                minWidth: 0,
                border: 0,
                background: "transparent",
                colorScheme: "normal",
                // A sound draws nothing: its frame only plays it.
                visibility: kind === "sound" || problem ? "hidden" : "visible",
              } as React.CSSProperties
            }
          />
        )}
        {(kind === "sound" || problem) && (
          <div
            data-file-viewer-words=""
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "var(--space-3)",
              padding: "var(--space-6)",
              color: problem ? "var(--fg-2)" : "var(--fg-3)",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            {problem ? (
              <span data-file-viewer-problem="">{problem}</span>
            ) : (
              <svg width="48" height="48" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="M9 18V5l11-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="17" cy="16" r="3" />
              </svg>
            )}
          </div>
        )}
      </div>
      <div
        style={{
          flex: "none",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-3) var(--space-4) var(--space-4)",
        }}
      >
        {kind === "pdf" && pages && !failed && (
          <div
            data-file-viewer-pages=""
            style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}
          >
            <IconButton
              label={m.uiFileViewerPreviousPage()}
              {...fixedKeys("ArrowLeft")}
              disabled={pages.page === 1}
              onClick={() => command("previous")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </IconButton>
            <span
              data-file-viewer-page=""
              style={{ ...META_STYLE, minWidth: "8ch", textAlign: "center" }}
            >
              {m.uiFileViewerPage({
                page: formatNumber(pages.page),
                pages: formatNumber(pages.pages),
              })}
            </span>
            <IconButton
              label={m.uiFileViewerNextPage()}
              {...fixedKeys("ArrowRight")}
              disabled={pages.page === pages.pages}
              onClick={() => command("next")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </IconButton>
          </div>
        )}
        {(kind === "video" || kind === "sound") && (
          <div
            data-file-viewer-player={
              media ? (playing ? "playing" : media.ended ? "ended" : "paused") : ""
            }
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              width: "100%",
              maxWidth: FOOT_WIDTH,
            }}
          >
            <IconButton
              ref={playRef}
              label={
                media?.ended
                  ? m.uiPictureViewerReplay()
                  : playing
                    ? m.uiPictureViewerPause()
                    : m.uiPictureViewerPlay()
              }
              disabled={failed || !media}
              onClick={pressPlay}
              style={{ flex: "none", color: "var(--fg-1)" }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" {...icon} aria-hidden="true">
                {media?.ended ? (
                  <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />
                ) : playing ? (
                  <path d="M8 5v14M16 5v14" />
                ) : (
                  <path d="M7 5l12 7-12 7z" fill="currentColor" />
                )}
              </svg>
            </IconButton>
            <input
              type="range"
              data-file-viewer-seek=""
              aria-label={m.uiPictureViewerSeek()}
              aria-valuetext={m.uiPictureViewerSeekValue({
                time: clock(media?.time ?? 0),
                length: clock(media?.duration ?? 0),
              })}
              min={0}
              max={media?.duration || 0}
              step="any"
              value={Math.min(media?.time ?? 0, media?.duration || 0)}
              disabled={failed || !media}
              onChange={(event) => seek(Number(event.currentTarget.value))}
              onKeyDown={(event) => {
                if (!media) return;
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  seek(media.time + (event.key === "ArrowRight" ? SEEK_SECONDS : -SEEK_SECONDS));
                }
              }}
              style={{ flex: 1, minWidth: 0, accentColor: "var(--accent)" }}
            />
            <span data-file-viewer-time="" dir="ltr" style={{ ...META_STYLE, flex: "none" }}>
              {`${clock(media?.time ?? 0)} / ${clock(media?.duration ?? 0)}`}
            </span>
          </div>
        )}
        <span
          data-file-viewer-saved=""
          role="status"
          style={{ ...META_STYLE, minHeight: "1lh", whiteSpace: "normal", textAlign: "center" }}
        >
          {saveLine ?? ""}
        </span>
      </div>
    </ViewerShell>
  );
}
