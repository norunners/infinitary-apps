import { z } from "zod";
import { APP_FRAME_SCHEME } from "./csp";
import { FILE_VIEW_KEYS } from "./fileViewerBridge";
import { VIEWABLE_KINDS } from "./viewableFiles";

/**
 * The app's own file viewer (docs/live-prototype-security.md, "The file
 * viewer's frame"; the design skill's FileViewer): a card's PDF, video,
 * picture or sound drawn in a sandboxed frame of its own, at a host of its
 * own under the frame scheme, `app-frame://view-<id>/`, which the window's
 * own process mints when the captain presses View and forgets on Close.
 *
 * The frame runs only the viewer's pinned scripts from the frame lib
 * (`app-frame://lib/viewer/`) and reaches one file: a recording, a sound or
 * a picture at its view's own `file` address, a byte range at a time; a
 * PDF only as the pieces the window hands it over the message bridge below.
 * Every word the captain reads is the window's own chrome around the frame;
 * the frame draws the file and nothing else.
 */

/** The host prefix of one open view: the rest is 32 hex the main process mints. */
export const FILE_VIEW_HOST_PREFIX = "view-";

/** A view's id: 32 lowercase hex, minted once per press of View. */
export const FILE_VIEW_ID = /^[0-9a-f]{32}$/;

/** Where the viewer's own modules sit in the frame lib. */
export const FILE_VIEWER_LIB_DIR = "viewer";

/** The module the viewer document boots from, under `FILE_VIEWER_LIB_DIR`. */
export const FILE_VIEWER_ENTRY = `${FILE_VIEWER_LIB_DIR}/view.mjs`;

/** The one path under a view's host that answers its file's bytes. */
export const FILE_VIEW_FILE_PATH = "file";

export function fileViewHost(id: string): string {
  return `${FILE_VIEW_HOST_PREFIX}${id}`;
}

/** The viewer document of one view. */
export function fileViewUrl(id: string): string {
  return `${APP_FRAME_SCHEME}://${fileViewHost(id)}/`;
}

/** The address one view's recording, sound or picture is read from, and the only one its policy admits. */
export function fileViewFileUrl(id: string): string {
  return `${APP_FRAME_SCHEME}://${fileViewHost(id)}/${FILE_VIEW_FILE_PATH}`;
}

/** A view's id from a host of the frame scheme, or none for any other host. */
export function fileViewIdOfHost(host: string): string | undefined {
  if (!host.startsWith(FILE_VIEW_HOST_PREFIX)) return undefined;
  const id = host.slice(FILE_VIEW_HOST_PREFIX.length);
  return FILE_VIEW_ID.test(id) ? id : undefined;
}

/** One open view, as the window's process answers View (`inf:cards:view-file`). */
export const fileViewSchema = z.strictObject({
  id: z.string().regex(FILE_VIEW_ID),
  url: z.string(),
  kind: z.enum(VIEWABLE_KINDS),
  /** The type the bytes say, which the frame is served the file as. */
  type: z.string().min(1).max(64),
  name: z.string().min(1).max(255),
  bytes: z.number().int().positive(),
});
export type FileView = z.infer<typeof fileViewSchema>;

/**
 * Why a press of View opened nothing, and the row keeps Save alone: the
 * file's own bytes are not a kind the viewer shows, it is past the viewer's
 * limit, or it could not be read.
 */
export const FILE_VIEW_REFUSALS = ["not-viewable", "too-large", "unreadable"] as const;
export type FileViewRefusal = (typeof FILE_VIEW_REFUSALS)[number];

/** View's answer: the open view, or why it opened none. */
export const fileViewAnswerSchema = z.union([
  fileViewSchema,
  z.strictObject({ refused: z.enum(FILE_VIEW_REFUSALS) }),
]);
export type FileViewAnswer = z.infer<typeof fileViewAnswerSchema>;

const finite = z.number().finite();

/** What the frame tells the window: each message is checked before the window reads it. */
export const fileViewFromFrameSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready") }),
  z.strictObject({
    type: z.literal("pages"),
    page: z.number().int().positive(),
    pages: z.number().int().positive(),
    /** The drawn size against the page's own, 1 for its size in points. */
    zoom: finite.positive(),
    fitted: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("media"),
    time: finite.nonnegative(),
    duration: finite.nonnegative(),
    paused: z.boolean(),
    ended: z.boolean(),
    /** Whether it has played sound: the ambient music steps aside while it plays. */
    sound: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("picture"),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.strictObject({ type: z.literal("failed") }),
  z.strictObject({
    type: z.literal("key"),
    key: z.enum(FILE_VIEW_KEYS),
    shift: z.boolean(),
  }),
]);
export type FileViewFromFrame = z.infer<typeof fileViewFromFrameSchema>;
