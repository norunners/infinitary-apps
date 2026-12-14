/**
 * The rows of an 8-bit, non-interlaced PNG's pixels, shared by the readers
 * that look at pixels (`cropPng`, src/main/host/pngCrop.ts; `pngFacts`,
 * src/core/image/pictureFiles.ts).
 */

/** Bytes per pixel of each 8-bit colour type: grey, RGB, palette, grey with alpha, RGBA. */
export const PNG_BYTES_PER_PIXEL: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/**
 * Each of the first `count` rows of inflated pixel data, with its filter
 * undone, in order: `stride` bytes per row, `pixel` bytes per pixel. A
 * row is a new buffer; the next row reads it as the row above.
 */
export function* unfilteredRows(
  raw: Buffer,
  stride: number,
  pixel: number,
  count: number,
): Generator<Buffer> {
  let previous = Buffer.alloc(stride);
  for (let row = 0; row < count; row++) {
    const start = row * (stride + 1);
    const filter = raw[start];
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const left = i >= pixel ? (line[i - pixel] ?? 0) : 0;
      const up = previous[i] ?? 0;
      const upLeft = i >= pixel ? (previous[i - pixel] ?? 0) : 0;
      const value = line[i] ?? 0;
      if (filter === 1) line[i] = value + left;
      else if (filter === 2) line[i] = value + up;
      else if (filter === 3) line[i] = value + ((left + up) >> 1);
      else if (filter === 4) line[i] = value + paeth(left, up, upLeft);
    }
    yield line;
    previous = line;
  }
}
