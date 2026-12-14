import { constants } from "node:fs";
import { mkdir, open, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { inflateSync } from "node:zlib";
import { readPicture } from "../pictureFormat";
import { PNG_BYTES_PER_PIXEL, unfilteredRows } from "../pngRows";
import type { SessionImage } from "../session/session";

/**
 * The files `generate_image` reads and writes on the crewmate's own computer
 * (docs/image-generation.md): a reference picture is read, and the made
 * picture written, only inside the crewmate's working copy or task folder,
 * and the picture never replaces a file.
 */

/** The most reference pictures one call sends. */
export const MAX_REFERENCES = 5;
/** The reference pictures' whole size: OpenAI takes at most 50 MB of input in one request. */
export const MAX_REFERENCE_MB = 50;

/** Whether pictures of this many bytes, alone or together, pass `MAX_REFERENCE_MB`. */
export function overReferenceBound(bytes: number): boolean {
  return bytes > MAX_REFERENCE_MB * 1024 * 1024;
}

/** Why a path was refused, in fixed words the crewmate reads. */
// i18n-exempt: served to a crewmate model
export const PATH_WORDS = {
  outside: "is outside your working copy and task folder",
  exists: "already exists; name a new file",
  notPictureName: "must end in .png or .jpg",
  missing: "could not be read",
  notPicture: "is not a PNG, JPEG or WebP picture",
  tooLarge: `is larger than ${MAX_REFERENCE_MB} MB`,
} as const;
export type PathProblem = keyof typeof PATH_WORDS;

/** Whether `inner` is `outer` or inside it. */
function within(outer: string, inner: string): boolean {
  const rel = relative(outer, inner);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

/**
 * Where a path really leads: the real path of its nearest part that exists,
 * with the parts that do not exist yet after it, so a link never leads out.
 */
async function realPlace(path: string): Promise<string> {
  let existing = path;
  for (;;) {
    try {
      return resolve(await realpath(existing), relative(existing, path));
    } catch {
      const up = dirname(existing);
      if (up === existing) return path;
      existing = up;
    }
  }
}

async function realRoots(roots: readonly string[]): Promise<string[]> {
  return Promise.all(roots.map((root) => realpath(root).catch(() => resolve(root))));
}

/** A path the crewmate named, resolved from its working copy, or why it is refused. */
export async function placeOf(
  named: string,
  cwd: string,
  roots: readonly string[],
): Promise<{ path: string } | { problem: PathProblem }> {
  const path = resolve(cwd, named);
  const real = await realPlace(path);
  if (!(await realRoots(roots)).some((root) => within(root, real))) return { problem: "outside" };
  return { path: real };
}

/** The formats a made picture is saved as, by its path's ending; each service is asked for that format. */
export type PictureFormat = "png" | "jpg";

/** Where the made picture goes and its format, checked before anything is sent. */
export async function pictureTarget(
  named: string,
  cwd: string,
  roots: readonly string[],
): Promise<{ path: string; format: PictureFormat } | { problem: PathProblem }> {
  const ending = /\.(png|jpe?g)$/i.exec(named.trim())?.[1]?.toLowerCase();
  if (!ending) return { problem: "notPictureName" };
  const place = await placeOf(named.trim(), cwd, roots);
  if ("problem" in place) return place;
  const there = await stat(place.path).then(
    () => true,
    () => false,
  );
  return there ? { problem: "exists" } : { ...place, format: ending === "png" ? "png" : "jpg" };
}

/** The type a reference picture is sent as, by the format its own bytes are. */
const MIME_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;

/** One reference picture, read from inside the working copy or task folder. */
export async function readReference(
  named: string,
  cwd: string,
  roots: readonly string[],
): Promise<{ image: SessionImage; bytes: number } | { problem: PathProblem }> {
  const place = await placeOf(named.trim(), cwd, roots);
  if ("problem" in place) return place;
  let bytes: Buffer;
  try {
    const real = await realpath(place.path);
    if (!(await realRoots(roots)).some((root) => within(root, real))) return { problem: "outside" };
    if (overReferenceBound((await stat(real)).size)) return { problem: "tooLarge" };
    bytes = await readFile(real);
  } catch {
    return { problem: "missing" };
  }
  const picture = readPicture(bytes);
  if (!picture) return { problem: "notPicture" };
  return {
    image: { mimeType: MIME_TYPES[picture.format.extension], data: bytes.toString("base64") },
    bytes: bytes.length,
  };
}

/** Writes the picture as a new file; false when a file appeared there meanwhile. */
export async function writeNewFile(path: string, bytes: Uint8Array): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    // O_EXCL: the write fails rather than replace a file made since the check.
    handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
  } catch {
    return false;
  }
  try {
    await handle.writeFile(bytes);
  } finally {
    await handle.close();
  }
  return true;
}

/** A PNG's size, and whether any pixel is less than fully opaque. */
export type PngFacts = { width: number; height: number; transparent: boolean };

/**
 * A PNG's size, read by `readPicture`, and, for the 8-bit non-interlaced
 * pictures the image model returns, every pixel's alpha. A picture with no
 * alpha channel and no transparency chunk is opaque; any other layout it
 * cannot decode reads as transparent only when it carries alpha at all.
 */
export function pngFacts(bytes: Uint8Array): PngFacts | undefined {
  const png = Buffer.from(bytes);
  const read = readPicture(png);
  if (read?.format.extension !== "png") return undefined;
  const { width, height } = read.size;
  const depth = png[24] ?? 0;
  const color = png[25] ?? 0;
  const interlace = png[28] ?? 0;
  const parts: Buffer[] = [];
  let tRNS = false;
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    if (type === "IDAT") parts.push(png.subarray(at + 8, at + 8 + length));
    if (type === "tRNS") tRNS = true;
    if (type === "IEND") break;
    at += 12 + length;
  }
  const hasAlpha = color === 4 || color === 6;
  if (!hasAlpha) return { width, height, transparent: tRNS };
  if (depth !== 8 || interlace !== 0) return { width, height, transparent: true };
  const channels = PNG_BYTES_PER_PIXEL[color] ?? 4;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(parts));
  } catch {
    return undefined;
  }
  for (const line of unfilteredRows(raw, width * channels, channels, height))
    for (let x = channels - 1; x < line.length; x += channels)
      if ((line[x] ?? 255) < 255) return { width, height, transparent: true };
  return { width, height, transparent: false };
}
