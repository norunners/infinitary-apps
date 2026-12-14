import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  VIEWABLE_HEAD_BYTES,
  viewableKindOf,
  viewableType,
  withinViewLimit,
} from "./viewableFiles";

const head = (path: string) =>
  new Uint8Array(readFileSync(`tests/fixtures/${path}`).subarray(0, VIEWABLE_HEAD_BYTES));

/**
 * The task's ask (outside issue #623's viewer): a card file's row shows View
 * only when the file's own bytes say it is a PDF, a video (MP4, MOV, M4V or
 * WebM), a picture (PNG, JPEG, WebP or GIF) or a sound (MP3, M4A or WAV); a
 * PDF up to 256 MB, every other kind up to a card file's 1 GB.
 */
describe("what a card file's own bytes say", () => {
  it("names each kind the viewer shows from real files made by real writers", () => {
    expect(viewableType(head("pdf/boiler-service-report.pdf"))).toEqual({
      kind: "pdf",
      type: "application/pdf",
    });
    expect(viewableType(head("demo/moving-box.mp4"))).toEqual({ kind: "video", type: "video/mp4" });
    expect(viewableType(head("viewable/moving-box.mov"))).toEqual({
      kind: "video",
      type: "video/quicktime",
    });
    expect(viewableType(head("viewable/moving-box.webm"))).toEqual({
      kind: "video",
      type: "video/webm",
    });
    expect(viewableType(head("before-after-pictures/ebb865979007a6c5.png"))).toEqual({
      kind: "picture",
      type: "image/png",
    });
    expect(viewableType(head("viewable/moving-box.jpg"))).toEqual({
      kind: "picture",
      type: "image/jpeg",
    });
    expect(viewableType(head("viewable/moving-box.webp"))).toEqual({
      kind: "picture",
      type: "image/webp",
    });
    expect(viewableType(head("demo/moving-box.gif"))).toEqual({
      kind: "picture",
      type: "image/gif",
    });
    expect(viewableType(head("sound/tone.m4a"))).toEqual({ kind: "sound", type: "audio/mp4" });
    expect(viewableType(head("sound/tone.mp3"))).toEqual({ kind: "sound", type: "audio/mpeg" });
    expect(viewableType(head("sound/tone.wav"))).toEqual({ kind: "sound", type: "audio/wav" });
  });

  it("finds a PDF whose header sits after a few bytes of preamble, as readers allow", () => {
    const pdf = readFileSync("tests/fixtures/pdf/boiler-service-report.pdf");
    const prefixed = Buffer.concat([Buffer.from("\r\n\r\n"), pdf]).subarray(0, VIEWABLE_HEAD_BYTES);
    expect(viewableType(new Uint8Array(prefixed))?.kind).toBe("pdf");
  });

  it("shows nothing for a page, a drawing, a text, a table or an archive, whatever its name", () => {
    for (const bytes of [
      "<!doctype html><html><body><script>alert(1)</script></body></html>",
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "The engineer replaced the pressure relief valve on Tuesday.\n",
      "date,pressure\n2026-11-30,1.2\n",
      "PK\u0003\u0004\u0014\u0000\u0006\u0000\b\u0000",
    ]) {
      expect(viewableType(new TextEncoder().encode(bytes)), bytes).toBeUndefined();
    }
    expect(viewableType(new Uint8Array())).toBeUndefined();
  });
});

describe("the viewer's limits", () => {
  const MB = 1024 * 1024;

  it("draws a PDF up to 256 MB and every other kind up to a card file's 1 GB", () => {
    expect(withinViewLimit("pdf", 256 * MB)).toBe(true);
    expect(withinViewLimit("pdf", 256 * MB + 1)).toBe(false);
    for (const kind of ["video", "picture", "sound"] as const)
      expect(withinViewLimit(kind, 1024 * MB), kind).toBe(true);
    expect(withinViewLimit("video", 0)).toBe(false);
  });
});

describe("the row's View", () => {
  it("follows the kind the host recorded from the bytes, never the name", () => {
    expect(viewableKindOf({ name: "report.pdf", bytes: 32_000, kind: "other" })).toBeUndefined();
    expect(viewableKindOf({ name: "report.bin", bytes: 32_000, kind: "pdf" })).toBe("pdf");
    expect(
      viewableKindOf({ name: "big.pdf", bytes: 300 * 1024 * 1024, kind: "pdf" }),
    ).toBeUndefined();
  });

  it("offers View by name for a file kept before kinds were recorded, which its bytes still judge", () => {
    expect(viewableKindOf({ name: "Walkthrough.MOV", bytes: 3_000 })).toBe("video");
    expect(viewableKindOf({ name: "visit-note.txt", bytes: 60 })).toBeUndefined();
    expect(viewableKindOf({ name: "pdf", bytes: 60 })).toBeUndefined();
  });
});
