/**
 * What the app's own file viewer shows (docs/card-authoring.md, "Files for
 * the captain"; the design skill's FileViewer): a card's file whose own
 * bytes say it is a PDF, a video, a picture or a sound. The file's name is
 * never the judge: a `.pdf` whose bytes are text is not a PDF, and a PDF
 * named `.bin` is one.
 */
export const VIEWABLE_KINDS = ["pdf", "video", "picture", "sound"] as const;
export type ViewableKind = (typeof VIEWABLE_KINDS)[number];

/**
 * What the host records of a card file's bytes when it keeps it: one of the
 * viewable kinds, or `other` for every file the viewer does not show. A file
 * kept before files recorded it carries none (`viewableKindOf`).
 */
export const CARD_FILE_KINDS = [...VIEWABLE_KINDS, "other"] as const;
export type CardFileKind = (typeof CARD_FILE_KINDS)[number];

/** What the bytes say: the kind and the type the viewer's frame is served it as. */
export type ViewableType = { kind: ViewableKind; type: string };

/**
 * How much of a file's start the judgement reads: a PDF's header may sit
 * anywhere in its first 1,024 bytes, which readers allow for, and every
 * other kind says itself in its first 64.
 */
export const VIEWABLE_HEAD_BYTES = 1024;

/**
 * The largest PDF the viewer draws: PDF.js holds the whole document in the
 * viewer's own process, so a larger one keeps Save alone. Every other kind
 * is read a range at a time, up to a card file's own limit of 1 GB, which
 * the host checks when it keeps the file.
 */
export const PDF_VIEW_MAX_BYTES = 256 * 1024 * 1024;

const ascii = (bytes: Uint8Array, from: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(from, from + length));

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  prefix.every((byte, index) => bytes[at + index] === byte);

/**
 * ISO base media brands (the `ftyp` box's major brand) by what they hold.
 * An MP4 that holds only sound under a video brand plays as a video with no
 * picture, which the viewer shows as a player all the same.
 */
const SOUND_BRANDS = new Set(["M4A ", "M4B ", "M4P "]);
const QUICKTIME_BRANDS = new Set(["qt  "]);
const VIDEO_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "dash",
  "M4V ",
  "M4VH",
  "M4VP",
  "MSNV",
  "XAVC",
]);

/** An `ftyp` file: MP4, M4V, MOV or M4A, by its major brand. */
function isoMedia(head: Uint8Array): ViewableType | undefined {
  if (head.length < 12 || ascii(head, 4, 4) !== "ftyp") return undefined;
  const brand = ascii(head, 8, 4);
  if (SOUND_BRANDS.has(brand)) return { kind: "sound", type: "audio/mp4" };
  if (QUICKTIME_BRANDS.has(brand)) return { kind: "video", type: "video/quicktime" };
  if (VIDEO_BRANDS.has(brand)) return { kind: "video", type: "video/mp4" };
  return undefined;
}

/** A QuickTime movie written before `ftyp` existed opens with one of these atoms. */
const OLD_QUICKTIME_ATOMS = new Set(["moov", "mdat", "wide"]);

/** Matroska's EBML header, whose document type names WebM. */
function webm(head: Uint8Array): ViewableType | undefined {
  if (!startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return undefined;
  // The DocType element (0x42 0x82) holds "webm" within the header's first bytes.
  const header = ascii(head, 4, Math.min(60, head.length - 4));
  return header.includes("B\u0082\u0084webm") ? { kind: "video", type: "video/webm" } : undefined;
}

/** An MPEG audio Layer III frame's sync word, or the ID3 tag before one. */
function mp3(head: Uint8Array): boolean {
  if (ascii(head, 0, 3) === "ID3") return true;
  const [first = 0, second = 0] = head;
  // 11 sync bits, then any version but the reserved one, then layer III (01).
  return (
    first === 0xff &&
    (second & 0xe0) === 0xe0 &&
    (second & 0x18) !== 0x08 &&
    (second & 0x06) === 0x02
  );
}

/**
 * What a file's first bytes say it is, of the kinds the viewer shows; none
 * for anything else. `head` is the file's first `VIEWABLE_HEAD_BYTES` bytes,
 * or the whole file when it is shorter.
 */
export function viewableType(head: Uint8Array): ViewableType | undefined {
  if (ascii(head, 0, Math.min(head.length, VIEWABLE_HEAD_BYTES)).includes("%PDF-"))
    return { kind: "pdf", type: "application/pdf" };
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { kind: "picture", type: "image/png" };
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: "picture", type: "image/jpeg" };
  const six = ascii(head, 0, 6);
  if (six === "GIF87a" || six === "GIF89a") return { kind: "picture", type: "image/gif" };
  if (ascii(head, 0, 4) === "RIFF") {
    const form = ascii(head, 8, 4);
    if (form === "WEBP") return { kind: "picture", type: "image/webp" };
    if (form === "WAVE") return { kind: "sound", type: "audio/wav" };
    return undefined;
  }
  const iso = isoMedia(head);
  if (iso) return iso;
  if (head.length >= 8 && OLD_QUICKTIME_ATOMS.has(ascii(head, 4, 4)))
    return { kind: "video", type: "video/quicktime" };
  const matroska = webm(head);
  if (matroska) return matroska;
  if (mp3(head)) return { kind: "sound", type: "audio/mpeg" };
  return undefined;
}

/** Whether a file of this kind and size is one the viewer draws, or one that keeps Save alone. */
export function withinViewLimit(kind: ViewableKind, bytes: number): boolean {
  return bytes > 0 && (kind !== "pdf" || bytes <= PDF_VIEW_MAX_BYTES);
}

/**
 * The kind a file kept before files recorded what their bytes say is
 * likely to be, by its name alone: such a row offers View, and the bytes
 * still decide when it is pressed.
 */
const KIND_BY_EXTENSION: Readonly<Record<string, ViewableKind>> = {
  pdf: "pdf",
  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
  png: "picture",
  jpg: "picture",
  jpeg: "picture",
  webp: "picture",
  gif: "picture",
  mp3: "sound",
  m4a: "sound",
  wav: "sound",
};

/**
 * The kind a card file's row offers View for: the kind its bytes said when
 * the host kept it, or for a file kept before that, the kind its name
 * suggests; none past the viewer's limit.
 */
export function viewableKindOf(file: {
  name: string;
  bytes: number;
  kind?: CardFileKind | undefined;
}): ViewableKind | undefined {
  const dot = file.name.lastIndexOf(".");
  const kind =
    file.kind ?? (dot > 0 ? KIND_BY_EXTENSION[file.name.slice(dot + 1).toLowerCase()] : undefined);
  return kind && kind !== "other" && withinViewLimit(kind, file.bytes) ? kind : undefined;
}
