import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CARD_FILE_PIECE_BYTES, type CardFilePiece } from "@shared/cardFiles";
import { fileViewFileUrl, fileViewUrl } from "@shared/fileViewer";
import { describe, expect, it } from "vitest";
import { MOVING_BOX_MP4 } from "../../../tests/helpers/mp4Fixture";
import { FileViews } from "./fileViews";
import { bytesHash } from "./frameMounts";
import { answerFrameRequest } from "./frameProtocol";

/**
 * Formal verification (property test), the task's rule: "the viewer frame
 * reaches only the one file it opened". Every answer under a view's host is
 * either that open view's own document or bytes of the very copy it opened,
 * and a PDF's view answers no file address at all, across any order of
 * opening, closing, replacing a kept copy and asking any address.
 *
 * Why a property test: the requests are addresses and byte ranges, too many
 * to run every one, and the rule is about values the frame scheme answers,
 * not about an order of actors a spec check would explore.
 */

const SEED = 0x9710;
const RUNS = 400;
const STEPS = 30;

/** A small fixed-seed generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number) => Math.floor(next() * below);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  return { next, int, pick };
}

const WALKTHROUGH = readFileSync(MOVING_BOX_MP4);
const longer = (bytes: Buffer, past: number) =>
  Buffer.concat(Array(Math.ceil(past / bytes.length) + 1).fill(bytes));

/** Real files a card holds, two longer than one piece so ranges cross pieces. */
const KEPT: Record<string, Buffer> = {
  "report.pdf": readFileSync("tests/fixtures/pdf/boiler-service-report.pdf"),
  "walkthrough.mp4": longer(WALKTHROUGH, CARD_FILE_PIECE_BYTES * 2),
  "start.png": readFileSync("tests/fixtures/before-after-pictures/ebb865979007a6c5.png"),
  "voicemail.m4a": readFileSync("tests/fixtures/sound/tone.m4a"),
  "gauge.webm": readFileSync("tests/fixtures/viewable/moving-box.webm"),
  "notes.txt": Buffer.from("The engineer replaced the pressure relief valve on Tuesday.\n"),
};

const PINS = { "viewer/view.mjs": bytesHash(Buffer.from("the viewer")) };

const hex32 = /^[0-9a-f]{32}$/;

describe("formal verification: a file view reaches only the one file it opened", () => {
  it(`holds across ${RUNS} generated runs of ${STEPS} steps (seed ${SEED})`, async () => {
    const rng = random(SEED);
    // How far the generated runs reached, so a run that only met refusals cannot pass.
    const reached = { files: 0, documents: 0, refused: 0, pdfAsked: 0, cut: 0 };
    for (let run = 0; run < RUNS; run++) {
      const kept: Record<string, Buffer> = { ...KEPT };
      const read = async (_card: string, file: string, offset: number): Promise<CardFilePiece> => {
        const bytes = kept[file];
        if (!bytes) throw new Error("That file is no longer kept.");
        return {
          name: file,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          offset,
          data: bytes.subarray(offset, offset + CARD_FILE_PIECE_BYTES).toString("base64"),
        };
      };
      let minted = 0;
      const views = new FileViews(
        read,
        () => PINS,
        () => (run * 1000 + minted++).toString(16).padStart(32, "0"),
      );
      // What the test knows on its own: each open view's file as it was when opened, and its kind.
      const opened = new Map<string, { copy: Buffer; pdf: boolean }>();
      const ever: string[] = [];
      for (let step = 0; step < STEPS; step++) {
        const roll = rng.next();
        if (roll < 0.25) {
          const name = rng.pick(Object.keys(kept));
          const view = await views.open("card", name);
          if (!("refused" in view)) {
            opened.set(view.id, { copy: kept[name] as Buffer, pdf: view.kind === "pdf" });
            ever.push(view.id);
            // The open view's document admits its own file address and no other view's.
            const document = await answerFrameRequest(view.url, hosts(views));
            const policy = document.headers.get("content-security-policy") ?? "";
            for (const other of ever) if (other !== view.id) expect(policy).not.toContain(other);
            if (view.kind === "pdf") expect(policy).not.toContain(fileViewFileUrl(view.id));
            else expect(policy).toContain(fileViewFileUrl(view.id));
          }
          // A fifth view forgets the oldest.
          while (opened.size > 4) opened.delete(opened.keys().next().value as string);
        } else if (roll < 0.33 && opened.size > 0) {
          const id = rng.pick([...opened.keys()]);
          views.close(id);
          opened.delete(id);
        } else if (roll < 0.4) {
          // The kept copy is replaced under any open view by a later take, every byte moved.
          const name = rng.pick(["walkthrough.mp4", "voicemail.m4a", "report.pdf"]);
          kept[name] = Buffer.concat([Buffer.from(`take ${step} `), kept[name] as Buffer]);
        } else {
          const id =
            ever.length > 0 && rng.next() < 0.8
              ? rng.pick(ever)
              : (run * 1000 + 999).toString(16).padStart(32, "0");
          const url = rng.next() < 0.4 ? fileViewFileUrl(id) : rng.pick(addresses(id));
          const size = 3 * CARD_FILE_PIECE_BYTES;
          const start = rng.int(size);
          const range = rng.pick([
            null,
            `bytes=${start}-`,
            `bytes=${start}-${start + rng.int(CARD_FILE_PIECE_BYTES)}`,
            `bytes=-${rng.int(4096) + 1}`,
            "bytes=0-0",
          ]);
          const method = rng.pick(["GET", "GET", "GET", "HEAD", "POST"]);
          const answer = await answerFrameRequest(url, hosts(views), undefined, {
            method,
            ...(range ? { range } : {}),
          });
          if (opened.get(id)?.pdf && url === fileViewFileUrl(id)) reached.pdfAsked++;
          if (answer.status !== 200 && answer.status !== 206) {
            reached.refused++;
            continue;
          }
          const view = opened.get(id);
          // An answer comes only from an open view, at its document or at its file.
          expect(view, `${url} answered for a view not open`).toBeDefined();
          if (!view) continue;
          // The address as the scheme reads it: dots folded, no fragment, which no request carries.
          const asked = new URL(url);
          asked.hash = "";
          if (asked.href === fileViewUrl(id)) {
            expect(answer.headers.get("content-type")).toContain("text/html");
            reached.documents++;
            continue;
          }
          expect(asked.href, "only the document and the file answer").toBe(fileViewFileUrl(id));
          expect(view.pdf, "a PDF's view answers no file address").toBe(false);
          // A whole-file answer streams a piece at a time, so a copy replaced
          // under its view ends the answer early: the bytes that came still
          // have to be the opened copy's.
          const { body, cut } = await bytesUntilRefused(answer);
          if (cut) reached.cut++;
          const from =
            answer.status === 206
              ? Number(/bytes (\d+)-/.exec(answer.headers.get("content-range") ?? "")?.[1])
              : 0;
          // The bytes are the copy the view opened, at the range it names.
          expect(body.equals(view.copy.subarray(from, from + body.length)), url).toBe(true);
          reached.files++;
          expect(
            answer.headers.get("content-range")?.endsWith(`/${view.copy.length}`) ?? true,
          ).toBe(true);
        }
      }
    }
    for (const [what, count] of Object.entries(reached))
      expect(count, what).toBeGreaterThan(what === "cut" ? 0 : 50);
  });
});

/** An answer's bytes as they arrive, up to the end or to a refusal partway. */
async function bytesUntilRefused(answer: Response): Promise<{ body: Buffer; cut: boolean }> {
  const chunks: Uint8Array[] = [];
  const reader = answer.body?.getReader();
  if (!reader) return { body: Buffer.alloc(0), cut: false };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { body: Buffer.concat(chunks), cut: false };
      chunks.push(value);
    }
  } catch {
    return { body: Buffer.concat(chunks), cut: true };
  }
}

const noPictures = (): never => {
  throw new Error("a file view reads no picture host");
};

function hosts(views: FileViews) {
  return { mounts: undefined as never, fonts: {}, pictures: noPictures, views };
}

/** Addresses a frame could ask, its own and every near miss of them. */
function addresses(id: string): string[] {
  expect(id).toMatch(hex32);
  const host = `app-frame://view-${id}`;
  return [
    fileViewUrl(id),
    fileViewFileUrl(id),
    `${host}/file/`,
    `${host}/FILE`,
    `${host}/file?part=2`,
    `${host}/file#start`,
    `${host}/./file`,
    `${host}/x/../file`,
    `${host}/%66ile`,
    `${host}/..%2Ffile`,
    `${host}/index.html`,
    `${host}/viewer/view.mjs`,
    `app-frame://view-${id.toUpperCase()}/file`,
    `app-frame://view-${id.slice(1)}/file`,
    `app-frame://view-${id}0/file`,
    `app-frame://lib/viewer/view.mjs`,
    `app-frame://view-/file`,
  ];
}
