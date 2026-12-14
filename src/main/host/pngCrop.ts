import { crc32, deflateSync, inflateSync } from "node:zlib";
import { PNG_BYTES_PER_PIXEL, unfilteredRows } from "../../core/pngRows";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type PngBox = { x: number; y: number; width: number; height: number };

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, tail]);
}

/**
 * The part of a PNG inside a box, as a PNG of its own: the box is cut to
 * the picture and its edges rounded outward to whole pixels. It reads the
 * 8-bit, non-interlaced pictures Chrome's picture stream sends and throws
 * on any other, and keeps every chunk that says how to read the colours.
 */
export function cropPng(png: Buffer, box: PngBox): Buffer {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let header: Buffer | undefined;
  const data: Buffer[] = [];
  const kept: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    // Chunks after the pixels carry nothing a cut picture needs.
    else if (data.length === 0) kept.push(png.subarray(at, at + 12 + length));
    at += 12 + length;
  }
  if (!header) throw new Error("a PNG with no header");
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const depth = header[8] ?? 0;
  const colour = header[9] ?? 0;
  const interlaced = header[12] !== 0;
  const pixel = PNG_BYTES_PER_PIXEL[colour];
  if (depth !== 8 || interlaced || pixel === undefined) {
    throw new Error(`a PNG this cannot cut: depth ${depth}, colour ${colour}`);
  }
  const left = Math.max(0, Math.floor(box.x));
  const top = Math.max(0, Math.floor(box.y));
  const right = Math.min(width, Math.ceil(box.x + box.width));
  const bottom = Math.min(height, Math.ceil(box.y + box.height));
  if (right <= left || bottom <= top) throw new Error("the box is outside the picture");

  const raw = inflateSync(Buffer.concat(data));
  const stride = width * pixel;
  const rows: Buffer[] = [];
  let row = 0;
  for (const line of unfilteredRows(raw, stride, pixel, bottom)) {
    if (row >= top) rows.push(Buffer.from([0]), line.subarray(left * pixel, right * pixel));
    row += 1;
  }

  const cutHeader = Buffer.from(header);
  cutHeader.writeUInt32BE(right - left, 0);
  cutHeader.writeUInt32BE(bottom - top, 4);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", cutHeader),
    ...kept,
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
