import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CARD_FILE_PIECE_BYTES } from "@shared/cardFiles";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOVING_BOX_MP4 } from "../../../tests/helpers/mp4Fixture";
import { HANDOVER_FILE_BYTES } from "../tasks/handoverFiles";
import { PanelKeptFiles } from "./panelKeptFiles";

/**
 * Outside issue #623's plan, part 2: a panel's `server.ts` keeps a file with
 * `context.files.keep(path, { name })` for its pages to show in the app's
 * viewer. The host refuses a link, a folder, the app's own sign-ins or keys,
 * a file over 1 GB and a kind the viewer does not show, judged by the file's
 * own bytes; it copies the file into that panel's kept files, named by its
 * sha256; and the copies go when the panel is removed and with the purge.
 */

// Lets a test swap a file at the moment its path is resolved, a moment no
// test can otherwise time against the real file system.
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, realpath: vi.fn(real.realpath) };
});

const REPORT = readFileSync("tests/fixtures/pdf/boiler-service-report.pdf");
const RECORDING = readFileSync(MOVING_BOX_MP4);
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let root: string;
let files: string;
let userData: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "panel-kept-files-"));
  files = join(root, "files");
  userData = join(root, "userData");
  mkdirSync(files);
  mkdirSync(join(userData, "auth"), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function kept(options: { maxBytes?: number } = {}) {
  return new PanelKeptFiles({
    root: join(userData, "panel-files"),
    protectedPlaces: [join(userData, "auth")],
    ...options,
  });
}

function file(name: string, data: Buffer): string {
  const path = join(files, name);
  writeFileSync(path, data);
  return path;
}

/** The copies and the index a panel's folder holds. */
function folder(slice: string): string[] {
  try {
    return readdirSync(join(userData, "panel-files", slice)).sort();
  } catch {
    return [];
  }
}

async function readBack(store: PanelKeptFiles, slice: string, id: string): Promise<Buffer> {
  const pieces: Buffer[] = [];
  for (let offset = 0; ; ) {
    const piece = await store.piece(slice, id, offset);
    pieces.push(Buffer.from(piece.data, "base64"));
    offset += CARD_FILE_PIECE_BYTES;
    if (offset >= piece.bytes) break;
  }
  return Buffer.concat(pieces);
}

describe("keeping a file for a panel's pages to show", () => {
  it("copies a PDF and a recording by their sha256 and answers what shows each", async () => {
    const store = kept();
    const report = await store.keep("reports", file("boiler.pdf", REPORT), "Boiler service.pdf");
    expect(report).toEqual({
      id: sha256(REPORT).slice(0, 32),
      name: "Boiler service.pdf",
      size: REPORT.length,
      kind: "pdf",
    });
    const walk = await store.keep("reports", file("walk.bin", RECORDING));
    expect(walk).toEqual({
      id: sha256(RECORDING).slice(0, 32),
      name: "walk.bin",
      size: RECORDING.length,
      kind: "video",
    });
    expect(folder("reports")).toEqual(
      [`${sha256(REPORT)}.file`, `${sha256(RECORDING)}.file`, "kept.json"].sort(),
    );
    expect(await readBack(store, "reports", report.id)).toEqual(REPORT);
    const piece = await store.piece("reports", walk.id, 0);
    expect(piece).toMatchObject({ name: "walk.bin", bytes: RECORDING.length, offset: 0 });
    expect(piece.sha256).toBe(sha256(RECORDING));
  });

  it("refuses a link, a folder, the app's own keys, an empty file and a missing one", async () => {
    const store = kept();
    const real = file("boiler.pdf", REPORT);
    const link = join(files, "link.pdf");
    symlinkSync(real, link);
    const key = join(userData, "auth", "report.pdf");
    writeFileSync(key, REPORT);
    const linkedKey = join(files, "key-link-folder");
    symlinkSync(join(userData, "auth"), linkedKey);
    await expect(store.keep("reports", link)).rejects.toThrow("is a link");
    await expect(store.keep("reports", files)).rejects.toThrow("is a folder");
    await expect(store.keep("reports", key)).rejects.toThrow("sign-ins or keys");
    await expect(store.keep("reports", join(linkedKey, "report.pdf"))).rejects.toThrow(
      "sign-ins or keys",
    );
    await expect(store.keep("reports", file("empty.pdf", Buffer.alloc(0)))).rejects.toThrow(
      "is empty",
    );
    await expect(store.keep("reports", join(files, "gone.pdf"))).rejects.toThrow("no file");
    await expect(store.keep("reports", "boiler.pdf")).rejects.toThrow("absolute path");
    expect(folder("reports")).toEqual([]);
  });

  it("refuses a file swapped for another after it was looked at", async () => {
    const store = kept();
    const named = file("boiler.pdf", REPORT);
    const other = file("other.mp4", RECORDING);
    const original = vi.mocked(realpath).getMockImplementation() as typeof realpath;
    // The first time the path is resolved, after its look, another file takes its name.
    let swapped = false;
    vi.mocked(realpath).mockImplementation(((path: string, ...rest: never[]) => {
      if (path === named && !swapped) {
        swapped = true;
        renameSync(other, named);
      }
      return original(path, ...rest);
    }) as typeof realpath);
    try {
      await expect(store.keep("reports", named)).rejects.toThrow("changed while it was looked at");
    } finally {
      vi.mocked(realpath).mockImplementation(original);
    }
    expect(swapped).toBe(true);
    expect(folder("reports")).toEqual([]);
  });

  it("judges the kind by the file's own bytes, never its name, and keeps a PDF the viewer can show", async () => {
    const store = kept();
    const note = file("note.pdf", Buffer.from("The engineer replaced the relief valve.\n"));
    await expect(store.keep("reports", note)).rejects.toThrow("not a kind the app's viewer shows");
    // Sparse: the PDF's own first bytes, then nothing, past the viewer's 256 MB.
    const big = file("big.pdf", REPORT.subarray(0, 1024));
    truncateSync(big, 256 * 1024 * 1024 + 1);
    await expect(store.keep("reports", big)).rejects.toThrow("larger than 256 MB");
    const huge = file("huge.mp4", RECORDING.subarray(0, 1024));
    truncateSync(huge, HANDOVER_FILE_BYTES + 1);
    await expect(store.keep("reports", huge)).rejects.toThrow("larger than 1 GB");
    expect(folder("reports")).toEqual([]);
  });

  it("refuses a name with a slash or none at all", async () => {
    const store = kept();
    const report = file("boiler.pdf", REPORT);
    for (const name of ["", "  ", "../boiler.pdf", "a/b.pdf", "x".repeat(256)])
      await expect(store.keep("reports", report, name), JSON.stringify(name)).rejects.toThrow(
        "is not a file name",
      );
    expect(folder("reports")).toEqual([]);
  });

  it("keeps the same bytes once, under the newest name", async () => {
    const store = kept();
    const first = await store.keep("reports", file("a.pdf", REPORT), "First.pdf");
    await store.keep("reports", file("walk.mp4", RECORDING));
    const again = await store.keep("reports", file("b.pdf", REPORT), "Second.pdf");
    expect(again.id).toBe(first.id);
    expect((await store.list("reports")).map(({ name }) => name)).toEqual([
      "walk.mp4",
      "Second.pdf",
    ]);
    expect(folder("reports").filter((name) => name.endsWith(".file"))).toHaveLength(2);
  });

  it("reads a piece only of a file that panel kept", async () => {
    const store = kept();
    const report = await store.keep("reports", file("boiler.pdf", REPORT));
    await expect(store.piece("other", report.id, 0)).rejects.toThrow("not one this panel kept");
    await expect(store.piece("reports", "f".repeat(32), 0)).rejects.toThrow(
      "not one this panel kept",
    );
    await expect(store.piece("reports", "../kept.json", 0)).rejects.toThrow(
      "not one this panel kept",
    );
    await expect(store.piece("reports", report.id, REPORT.length)).rejects.toThrow("not a piece");
  });

  it("lets its copies go when the panel is removed, and every panel's with the purge", async () => {
    const store = kept();
    await store.keep("reports", file("boiler.pdf", REPORT));
    await store.keep("clips", file("walk.mp4", RECORDING));
    await store.clear("reports");
    expect(folder("reports")).toEqual([]);
    expect(folder("clips")).not.toEqual([]);
    await store.keep("reports#draft", file("boiler.pdf", REPORT));
    await store.clearWhere((slice) => slice.endsWith("#draft"));
    expect(folder(encodeURIComponent("reports#draft"))).toEqual([]);
    expect(folder("clips")).not.toEqual([]);
    await store.purge();
    expect(readdirSync(userData)).toEqual(["auth"]);
  });
});
