import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";

/**
 * A request too long for one frame, sent as several (docs/connection.md,
 * "A request longer than a frame"): a view whose home lists
 * `message-picture-sets` sends each long string of the request first, in a
 * `stage` frame of its own naming the request's id, then the request marked
 * `staged` with a `{ "$staged": key }` in each one's place, and the home puts
 * them back before it reads the request.
 * A message's whole set of pictures, its attached files, and its four pasted
 * files then go behind one Send, each frame within `CONNECTION_MAX_FRAME_BYTES`.
 */

/** A request longer than this goes as several frames, so its own frame keeps room to spare. */
export const STAGE_ABOVE_BYTES = CONNECTION_MAX_FRAME_BYTES / 2;

/** A string at least this long goes in a frame of its own: a picture's data or a pasted file's text. */
export const STAGED_TEXT_MIN_BYTES = 1024 * 1024;

/**
 * What one connection's home keeps of strings sent ahead of a request and not yet read back
 * into it, in UTF-8 bytes and in count: twice a frame, more than one request's longest strings.
 */
export const STAGED_MAX_BYTES = 2 * CONNECTION_MAX_FRAME_BYTES;
export const STAGED_MAX = 64;

/** Whether `staged` stays within what the home holds for one request (`STAGED_MAX` and `STAGED_MAX_BYTES`). */
export function stagedFitsLimits(staged: readonly StageFrame[]): boolean {
  if (staged.length > STAGED_MAX) return false;
  let bytes = 0;
  for (const frame of staged) {
    bytes += Buffer.byteLength(frame.text, "utf8");
    if (bytes > STAGED_MAX_BYTES) return false;
  }
  return true;
}

/**
 * Packs one `invoke` request into the JSON frames to write on the wire, staging strings of at
 * least `STAGED_TEXT_MIN_BYTES` when the request exceeds `STAGE_ABOVE_BYTES` and `canStage` holds,
 * naming `held`, the digest of an answer the view holds to the same read (`held-answers`), when given.
 * Returns `null` when staged counts/bytes exceed `STAGED_MAX` / `STAGED_MAX_BYTES` or any frame
 * exceeds `CONNECTION_MAX_FRAME_BYTES`, so the caller refuses before writing anything.
 */
export function packInvokeFrames(
  id: number | string,
  wireChannel: string,
  args: unknown,
  canStage: boolean,
  held?: string,
): { frames: string[]; staged: StageFrame[]; compact: unknown; wasStaged: boolean } | null {
  const asked = { t: "invoke", id, channel: wireChannel, ...(held ? { held } : {}) };
  let text = JSON.stringify({ ...asked, args });
  let ahead: StageFrame[] = [];
  let compact: unknown = args;
  let wasStaged = false;
  if (Buffer.byteLength(text, "utf8") > STAGE_ABOVE_BYTES && canStage) {
    const split = stagedArgs(id, args);
    ahead = split.staged;
    compact = split.args;
    wasStaged = true;
    text = JSON.stringify({ ...asked, args: split.args, staged: true });
  }
  const frames = [...ahead.map((frame) => JSON.stringify(frame)), text];
  if (
    !stagedFitsLimits(ahead) ||
    frames.some((frame) => Buffer.byteLength(frame, "utf8") > CONNECTION_MAX_FRAME_BYTES)
  )
    return null;
  return { frames, staged: ahead, compact, wasStaged };
}

/**
 * The requests a view may send in parts: those that carry a message's pictures and pasted
 * files, and a window's answer that carries a panel's picture. Any other request is read as it came, whatever its arguments hold.
 */
export const STAGED_CHANNELS: ReadonlySet<string> = new Set([
  "inf:converse",
  "inf:cards:reply",
  "inf:cards:act",
  "inf:cards:note-done",
  "inf:task:steer",
  // A panel's picture the window took for its first mate (`window-panel-capture.md`).
  "inf:own-window:answer",
]);

/** The `stage` frame a view sends ahead of its request, naming that request's id. */
export type StageFrame = { t: "stage"; id: number | string; key: string; text: string };

type Placeholder = { $staged: string };

function placeholderKey(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  const key = (value as Partial<Placeholder>).$staged;
  return keys.length === 1 && typeof key === "string" ? key : undefined;
}

/**
 * The arguments of request `id` with each long string taken out, and the strings taken in
 * order, each under its own key.
 */
export function stagedArgs(
  id: number | string,
  args: unknown,
): { args: unknown; staged: StageFrame[] } {
  const staged: StageFrame[] = [];
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (Buffer.byteLength(value, "utf8") < STAGED_TEXT_MIN_BYTES) return value;
      const key = String(staged.length);
      staged.push({ t: "stage", id, key, text: value });
      return { $staged: key } satisfies Placeholder;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item)]));
    return value;
  };
  return { args: walk(args), staged };
}

/** The words a request is refused with when a string sent ahead of it never reached the home. */
// i18n-exempt: a connection refusal, as every other refusal the home answers is English
export const STAGED_MISSING =
  "Part of this request did not reach the first mate, so nothing was sent. Send it again.";

/**
 * One view connection's strings sent ahead of one request, until that request is answered.
 * A view sends a request's strings and the request together, so strings for another request
 * replace these, and the request takes them whatever its outcome.
 */
export class StagedTexts {
  private request: number | string | undefined;
  private held = new Map<string, string>();
  private bytes = 0;

  /** Keeps a string sent ahead; one past what a connection keeps is dropped, and its request refused. */
  hold(frame: StageFrame): void {
    if (frame.id !== this.request) {
      this.request = frame.id;
      this.held = new Map();
      this.bytes = 0;
    }
    const bytes = Buffer.byteLength(frame.text, "utf8");
    if (this.held.has(frame.key)) return;
    if (this.held.size >= STAGED_MAX || this.bytes + bytes > STAGED_MAX_BYTES) return;
    this.held.set(frame.key, frame.text);
    this.bytes += bytes;
  }

  /**
   * The strings sent ahead of request `id`, gone from here once taken; undefined when none
   * were. Strings sent ahead of another request stay for it.
   */
  take(id: number | string): Map<string, string> | undefined {
    if (id !== this.request) return undefined;
    const held = this.held;
    this.request = undefined;
    this.held = new Map();
    this.bytes = 0;
    return held;
  }
}

/**
 * The arguments request `asked` on `channel` is read with: those of a request marked as sent
 * in parts with the strings sent ahead of it (`ahead`) back in place, and any other's as they
 * came. Throws `STAGED_MISSING` when a marked request carries no message or a string never arrived.
 */
export function readStaged(
  asked: { args: unknown; staged?: true },
  channel: string,
  ahead: Map<string, string> | undefined,
): unknown {
  if (!asked.staged) return asked.args;
  if (!ahead || !STAGED_CHANNELS.has(channel)) throw new Error(STAGED_MISSING);
  return restoreStaged(asked.args, ahead);
}

/** A request's arguments with each string sent ahead back in its place, each read once. */
function restoreStaged(args: unknown, held: Map<string, string>): unknown {
  const walk = (value: unknown): unknown => {
    const key = placeholderKey(value);
    if (key !== undefined) {
      const text = held.get(key);
      if (text === undefined) throw new Error(STAGED_MISSING);
      held.delete(key);
      return text;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item)]));
    return value;
  };
  return walk(args);
}

/** Each view connection's strings sent ahead, kept by its connection so they go with it. */
const byConnection = new WeakMap<object, StagedTexts>();

/** Keeps a string `connection` sent ahead; only a view sends a message in parts, so another's is dropped. */
export function holdStaged(connection: object, isView: boolean, frame: StageFrame): void {
  if (!isView) return;
  const staged = byConnection.get(connection) ?? new StagedTexts();
  byConnection.set(connection, staged);
  staged.hold(frame);
}

/**
 * Request `asked` read on its channel in this home's spelling (`spelled`) with the strings
 * `connection` sent ahead of it back in place, or the refusal it is answered with: a string
 * sent ahead never arrived, or the home answers no request on that channel (`answers`).
 */
export function readRequest<
  A extends { id: number | string; channel: string; args: unknown; staged?: true },
  C extends string,
>(
  connection: object,
  asked: A,
  spelled: (channel: string) => C,
  answers: ReadonlySet<string>,
): { frame: Omit<A, "channel"> & { channel: C }; refused?: string } {
  const channel = spelled(asked.channel);
  const ahead = byConnection.get(connection)?.take(asked.id);
  let args: unknown;
  try {
    args = readStaged(asked, channel, ahead);
  } catch (error) {
    return { frame: { ...asked, channel }, refused: (error as Error).message };
  }
  const frame = { ...asked, channel, args };
  // i18n-exempt: a connection refusal, as every other refusal the home answers is English
  if (!answers.has(channel))
    return { frame, refused: `${channel} is not a request this home answers.` };
  return { frame };
}
