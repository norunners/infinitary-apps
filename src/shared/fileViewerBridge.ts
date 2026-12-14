/**
 * The message bridge between the window and the file viewer's frame
 * (`./fileViewer`), without a parser: the frame's own modules import this,
 * and it keeps the frame's bundle to what the frame runs. The window checks
 * every message the frame sends with `fileViewFromFrameSchema`.
 */

/**
 * What the window asks of the frame. A PDF's bytes go as `piece`s, in
 * order, each at most one card file piece; the frame draws once it holds
 * `bytes` of them. Every other message is a command the window's chrome or
 * keys gave.
 */
export const FILE_VIEW_COMMANDS = [
  "next",
  "previous",
  "first",
  "last",
  "zoom-in",
  "zoom-out",
  "fit",
  "play",
  "pause",
] as const;
export type FileViewCommand = (typeof FILE_VIEW_COMMANDS)[number];

export type FileViewToFrame =
  | { type: "piece"; offset: number; bytes: number; data: ArrayBuffer }
  | { type: "command"; command: FileViewCommand }
  | { type: "seek"; to: number };

/**
 * The keys the frame hands back to the window when it holds focus, so the
 * viewer answers the same keys wherever focus is: Esc, paging, zoom,
 * play and seek. Save is the window's own command alone, never a key the
 * frame hands on, so the frame's script cannot save on its own.
 */
export const FILE_VIEW_KEYS = [
  "Escape",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "+",
  "=",
  "-",
  "0",
  " ",
] as const;
