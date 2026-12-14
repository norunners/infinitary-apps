import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CARD_FILE_PIECE_BYTES, type CardFilePiece } from "@shared/cardFiles";
import { fileViewFileUrl, fileViewUrl } from "@shared/fileViewer";
import { describe, expect, it } from "vitest";
import { expectBytesEqual } from "../../../tests/helpers/expectBytes";
import { MOVING_BOX_MP4 } from "../../../tests/helpers/mp4Fixture";
import { FileViews } from "./fileViews";
import { bytesHash, scriptHash } from "./frameMounts";
import { answerFrameRequest } from "./frameProtocol";

/**
 * The task's ask (outside issue #623's viewer): a card's PDF, recording,
 * picture or sound draws in a frame of its own, whose policy admits only the
 * viewer's pinned scripts and that one file, a PDF's bytes reaching it only
 * through the bridge a piece at a time, each read through `inf:cards:file`
 * so a window on another computer views as it saves.
 */

const REPORT = readFileSync("tests/fixtures/pdf/boiler-service-report.pdf");
const WALKTHROUGH = readFileSync(MOVING_BOX_MP4);
const NOTE = Buffer.from("The engineer replaced the pressure relief valve on Tuesday.\n");

const PINS = {
  "viewer/view.mjs": bytesHash(Buffer.from("the viewer")),
  "viewer/chunks/pdf-a1.mjs": bytesHash(Buffer.from("pdf.js")),
  "boot.mjs": bytesHash(Buffer.from("a card's boot")),
};

/** A card's kept files, answered as `inf:cards:file` answers a piece, and every read it was asked. */
function cardFiles(files: Record<string, Buffer>, size?: Record<string, number>) {
  const reads: [string, number][] = [];
  const read = async (_card: string, file: string, offset: number): Promise<CardFilePiece> => {
    reads.push([file, offset]);
    const bytes = files[file];
    if (!bytes) throw new Error("That file is no longer kept.");
    return {
      name: file,
      bytes: size?.[file] ?? bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      offset,
      data: bytes.subarray(offset, offset + CARD_FILE_PIECE_BYTES).toString("base64"),
    };
  };
  return { read, reads, files };
}

const hosts = (views: FileViews) => ({
  mounts: undefined as never,
  fonts: {},
  pictures: (): never => {
    throw new Error("a file view reads no picture host");
  },
  views,
});

/** A recording longer than one piece: the real recording, again and again, past two pieces. */
function longRecording(): Buffer {
  const copies = Math.ceil((2 * CARD_FILE_PIECE_BYTES) / WALKTHROUGH.length);
  return Buffer.concat(Array(copies).fill(WALKTHROUGH));
}

function minted() {
  let next = 0;
  return () => (next++).toString(16).padStart(32, "0");
}

describe("opening a view", () => {
  it("opens only what the file's own first bytes say, whatever its name", async () => {
    const at = cardFiles({ "report.bin": REPORT, "report.pdf": NOTE });
    const views = new FileViews(at.read, () => PINS, minted());
    expect(await views.open("card", "report.bin")).toEqual({
      id: "0".repeat(32),
      url: fileViewUrl("0".repeat(32)),
      kind: "pdf",
      type: "application/pdf",
      name: "report.bin",
      bytes: REPORT.length,
    });
    expect(await views.open("card", "report.pdf")).toEqual({ refused: "not-viewable" });
    expect(await views.open("card", "gone.pdf")).toEqual({ refused: "unreadable" });
  });

  it("keeps a PDF past 256 MB to Save alone, and opens a recording of any card file's size", async () => {
    const at = cardFiles(
      { "big.pdf": REPORT, "long.mp4": WALKTHROUGH },
      { "big.pdf": 256 * 1024 * 1024 + 1, "long.mp4": 1024 * 1024 * 1024 },
    );
    const views = new FileViews(at.read, () => PINS, minted());
    expect(await views.open("card", "big.pdf")).toEqual({ refused: "too-large" });
    expect(await views.open("card", "long.mp4")).toMatchObject({
      kind: "video",
      type: "video/mp4",
    });
  });

  it("opens nothing in a build without the viewer's pinned scripts", async () => {
    const views = new FileViews(cardFiles({ "report.pdf": REPORT }).read, () => undefined);
    expect(await views.open("card", "report.pdf")).toEqual({ refused: "unreadable" });
  });
});

// Outside issue #623's plan, part 2: a file a panel's server kept opens in
// the same viewer, read only through the panel's own kept-file read.
describe("opening a view of a file a panel kept", () => {
  it("reads it through the panel's kept-file read alone, judged by its own bytes", async () => {
    const cards = cardFiles({});
    const kept = cardFiles({ "report-id": REPORT, "note-id": NOTE });
    const views = new FileViews(cards.read, () => PINS, minted(), kept.read);
    expect(await views.openKept("reports", "report-id")).toMatchObject({
      kind: "pdf",
      name: "report-id",
      bytes: REPORT.length,
    });
    expect(await views.openKept("reports", "note-id")).toEqual({ refused: "not-viewable" });
    expect(await views.openKept("reports", "gone-id")).toEqual({ refused: "unreadable" });
    expect(cards.reads).toEqual([]);
    expect(kept.reads.map(([file]) => file)).toEqual(["report-id", "note-id", "gone-id"]);
  });

  it("opens nothing where the window has no kept-file read", async () => {
    const views = new FileViews(cardFiles({ "report-id": REPORT }).read, () => PINS, minted());
    expect(await views.openKept("reports", "report-id")).toEqual({ refused: "unreadable" });
  });
});

describe("the viewer's document", () => {
  it("runs only the viewer's pinned scripts and reaches only its one file", async () => {
    const views = new FileViews(
      cardFiles({ "walkthrough.mp4": WALKTHROUGH }).read,
      () => PINS,
      minted(),
    );
    const view = await views.open("card", "walkthrough.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    const served = await answerFrameRequest(view.url, hosts(views));
    expect(served.status).toBe(200);
    const body = await served.text();
    const importMap = /<script type="importmap">(.*?)<\/script>/.exec(body)?.[1] ?? "";
    expect(JSON.parse(importMap)).toEqual({
      imports: {},
      integrity: {
        "app-frame://lib/viewer/view.mjs": PINS["viewer/view.mjs"],
        "app-frame://lib/viewer/chunks/pdf-a1.mjs": PINS["viewer/chunks/pdf-a1.mjs"],
      },
    });
    expect(served.headers.get("content-security-policy")).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; script-src '${scriptHash(importMap)}' app-frame://lib/viewer/; media-src app-frame://view-${view.id}/file`,
    );
    expect(body).toContain(
      `<script type="module" src="app-frame://lib/viewer/view.mjs" integrity="${PINS["viewer/view.mjs"]}"></script>`,
    );
  });
});

describe("a view's file", () => {
  it("serves a recording a byte range at a time, typed by its bytes and never sniffed", async () => {
    const views = new FileViews(cardFiles({ "w.mp4": WALKTHROUGH }).read, () => PINS, minted());
    const view = await views.open("card", "w.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    const answer = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
      method: "GET",
      range: "bytes=100-299",
    });
    expect(answer.status).toBe(206);
    expect(answer.headers.get("content-type")).toBe("video/mp4");
    expect(answer.headers.get("content-range")).toBe(`bytes 100-299/${WALKTHROUGH.length}`);
    expectBytesEqual(new Uint8Array(await answer.arrayBuffer()), WALKTHROUGH.subarray(100, 300));
  });

  it("answers a range at most to the end of the piece it starts in, asking each piece once", async () => {
    const long = longRecording();
    const at = cardFiles({ "long.mp4": long });
    const views = new FileViews(at.read, () => PINS, minted());
    const view = await views.open("card", "long.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    const from = CARD_FILE_PIECE_BYTES - 10;
    for (let round = 0; round < 2; round++) {
      const first = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
        method: "GET",
        range: `bytes=${from}-${from + 19}`,
      });
      expect(first.headers.get("content-range")).toBe(
        `bytes ${from}-${CARD_FILE_PIECE_BYTES - 1}/${long.length}`,
      );
      expectBytesEqual(
        new Uint8Array(await first.arrayBuffer()),
        long.subarray(from, CARD_FILE_PIECE_BYTES),
      );
      const next = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
        method: "GET",
        range: `bytes=${CARD_FILE_PIECE_BYTES}-${from + 19}`,
      });
      expectBytesEqual(
        new Uint8Array(await next.arrayBuffer()),
        long.subarray(CARD_FILE_PIECE_BYTES, from + 20),
      );
    }
    expect(at.reads).toEqual([
      ["long.mp4", 0],
      ["long.mp4", CARD_FILE_PIECE_BYTES],
    ]);
  });

  it("answers a player's open-ended first ask with its first piece alone", async () => {
    const long = longRecording();
    const at = cardFiles({ "long.mp4": long });
    const views = new FileViews(at.read, () => PINS, minted());
    const view = await views.open("card", "long.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    const answer = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
      method: "GET",
      range: "bytes=0-",
    });
    expect(answer.status).toBe(206);
    expect(answer.headers.get("content-range")).toBe(
      `bytes 0-${CARD_FILE_PIECE_BYTES - 1}/${long.length}`,
    );
    expectBytesEqual(
      new Uint8Array(await answer.arrayBuffer()),
      long.subarray(0, CARD_FILE_PIECE_BYTES),
    );
    expect(at.reads).toEqual([["long.mp4", 0]]);
  });

  it("keeps a recording's first piece while it plays through, so Replay reads it once", async () => {
    // Twelve pieces: past the eight a view keeps, so every other piece is let go.
    const copies = Math.ceil((12 * CARD_FILE_PIECE_BYTES) / WALKTHROUGH.length);
    const long = Buffer.concat(Array(copies).fill(WALKTHROUGH));
    const at = cardFiles({ "long.mp4": long });
    const views = new FileViews(at.read, () => PINS, minted());
    const view = await views.open("card", "long.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    for (let offset = 0; offset < long.length; offset += CARD_FILE_PIECE_BYTES) {
      await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
        method: "GET",
        range: `bytes=${offset}-`,
      });
    }
    await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
      method: "GET",
      range: "bytes=0-",
    });
    expect(at.reads.filter(([, offset]) => offset === 0)).toHaveLength(1);
  });

  it("answers a picture asked whole a piece at a time, never holding it whole", async () => {
    // An img asks with no range. A real JPEG, padded past two pieces as a
    // large picture's later bytes would run.
    const jpeg = readFileSync("tests/fixtures/viewable/moving-box.jpg");
    const large = Buffer.concat([jpeg, Buffer.alloc(2 * CARD_FILE_PIECE_BYTES + 5)]);
    const at = cardFiles({ "large.jpg": large });
    const views = new FileViews(at.read, () => PINS, minted());
    const view = await views.open("card", "large.jpg");
    if ("refused" in view) throw new Error("the picture opened no view");
    const answer = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
      method: "GET",
      range: null,
    });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-length")).toBe(String(large.length));
    expect(at.reads).toEqual([["large.jpg", 0]]);
    expectBytesEqual(new Uint8Array(await answer.arrayBuffer()), large);
    expect(at.reads).toEqual([
      ["large.jpg", 0],
      ["large.jpg", CARD_FILE_PIECE_BYTES],
      ["large.jpg", 2 * CARD_FILE_PIECE_BYTES],
    ]);
  });

  it("serves nothing else: no other path, query, method, closed view or changed file", async () => {
    const at = cardFiles({ "w.mp4": WALKTHROUGH, "report.pdf": REPORT });
    const views = new FileViews(at.read, () => PINS, minted());
    const video = await views.open("card", "w.mp4");
    const pdf = await views.open("card", "report.pdf");
    if ("refused" in video || "refused" in pdf) throw new Error("a file opened no view");
    const unopened = "f".repeat(32);
    for (const url of [
      `${fileViewUrl(video.id)}other`,
      `${fileViewFileUrl(video.id)}?part=1`,
      `${fileViewFileUrl(video.id)}/more`,
      // A trailing slash is another path, never the file: empty segments are not folded away.
      `${fileViewFileUrl(video.id)}/`,
      fileViewFileUrl(unopened),
      fileViewUrl(unopened),
      // A PDF has no address at all: its bytes reach its frame over the bridge alone.
      fileViewFileUrl(pdf.id),
      "app-frame://view-0123/file",
    ]) {
      expect((await answerFrameRequest(url, hosts(views))).status, url).toBe(404);
    }
    const post = await answerFrameRequest(fileViewFileUrl(video.id), hosts(views), undefined, {
      method: "POST",
    });
    expect(post.status).toBe(405);
    views.close(video.id);
    expect((await answerFrameRequest(fileViewUrl(video.id), hosts(views))).status).toBe(404);
  });

  it("refuses a piece of a kept copy that changed while its view was open", async () => {
    const long = longRecording();
    const at = cardFiles({ "long.mp4": long });
    const views = new FileViews(at.read, () => PINS, minted());
    const view = await views.open("card", "long.mp4");
    if ("refused" in view) throw new Error("the recording opened no view");
    // A later take of the same size: every byte moved, its size alone the same.
    at.files["long.mp4"] = Buffer.concat([long.subarray(100), long.subarray(0, 100)]);
    const later = await answerFrameRequest(fileViewFileUrl(view.id), hosts(views), undefined, {
      method: "GET",
      range: `bytes=${CARD_FILE_PIECE_BYTES}-${CARD_FILE_PIECE_BYTES + 99}`,
    });
    expect(later.status).toBe(404);
  });

  it("hands a PDF's bytes over only as whole pieces of an open PDF view", async () => {
    const long = Buffer.concat([REPORT, Buffer.alloc(CARD_FILE_PIECE_BYTES)]);
    const at = cardFiles({ "report.pdf": long, "w.mp4": WALKTHROUGH });
    const views = new FileViews(at.read, () => PINS, minted());
    const pdf = await views.open("card", "report.pdf");
    const video = await views.open("card", "w.mp4");
    if ("refused" in pdf || "refused" in video) throw new Error("a file opened no view");
    const second = Buffer.from(await views.pdfPiece(pdf.id, CARD_FILE_PIECE_BYTES), "base64");
    expectBytesEqual(new Uint8Array(second), long.subarray(CARD_FILE_PIECE_BYTES));
    await expect(views.pdfPiece(pdf.id, 10)).rejects.toThrow();
    await expect(views.pdfPiece(pdf.id, 2 * CARD_FILE_PIECE_BYTES)).rejects.toThrow();
    await expect(views.pdfPiece(video.id, 0)).rejects.toThrow();
    views.close(pdf.id);
    await expect(views.pdfPiece(pdf.id, 0)).rejects.toThrow();
  });

  it("keeps at most four views open, forgetting the oldest", async () => {
    const views = new FileViews(cardFiles({ "w.mp4": WALKTHROUGH }).read, () => PINS, minted());
    const opened: string[] = [];
    for (let index = 0; index < 5; index++) {
      const view = await views.open("card", "w.mp4");
      if ("refused" in view) throw new Error("the recording opened no view");
      opened.push(view.id);
    }
    const statuses = await Promise.all(
      opened.map(async (id) => (await answerFrameRequest(fileViewUrl(id), hosts(views))).status),
    );
    expect(statuses).toEqual([404, 200, 200, 200, 200]);
  });
});
