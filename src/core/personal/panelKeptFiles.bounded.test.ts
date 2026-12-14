import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PanelKeptFiles } from "./panelKeptFiles";

/**
 * Two rules of outside issue #623's plan, part 2, checked on the real store
 * for every sequence of up to three keeps, each of one of three files into
 * one of two panels:
 *
 * 1. A panel reads back only a file its own server kept and still keeps,
 *    and reads back exactly the bytes it kept.
 * 2. A panel's kept files never hold more than its cap together; past it the
 *    oldest go first, and keeping the same bytes again makes them the newest.
 *
 * The expected state is the rule itself, kept beside the store as a plain
 * list per panel; the store's answers are compared with it after every keep.
 */

const PANELS = ["reports", "clips"] as const;
/** A cap two of the files fit under and all three do not, so every order of keeps meets it. */
const CAP = 400;
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Three pictures by their own first bytes, of 150, 200 and 250 bytes, each its own content. */
const FILES = [150, 200, 250].map((size, index) => {
  const data = Buffer.alloc(size, index + 1);
  PNG_HEAD.copy(data);
  return { name: `picture-${index}.png`, data, id: hash(data).slice(0, 32) };
});

function hash(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

type Keep = { panel: (typeof PANELS)[number]; file: number };

const STEPS: Keep[] = PANELS.flatMap((panel) => FILES.map((_, file) => ({ panel, file })));

function sequences(most: number): Keep[][] {
  const all: Keep[][] = [];
  let level: Keep[][] = [[]];
  for (let length = 1; length <= most; length++) {
    level = level.flatMap((before) => STEPS.map((step) => [...before, step]));
    all.push(...level);
  }
  return all;
}

/** The rule's own answer: each panel's files oldest first, the oldest let go past the cap. */
function expectedAfter(keeps: Keep[]): Record<string, number[]> {
  const held: Record<string, number[]> = { reports: [], clips: [] };
  for (const { panel, file } of keeps) {
    const list = [...(held[panel] ?? []).filter((other) => other !== file), file];
    const size = (files: number[]) =>
      files.reduce((sum, at) => sum + (FILES[at]?.data.length ?? 0), 0);
    while (size(list) > CAP) list.shift();
    held[panel] = list;
  }
  return held;
}

const root = mkdtempSync(join(tmpdir(), "panel-kept-bounded-"));
const sources = FILES.map(({ name, data }) => {
  const path = join(root, name);
  writeFileSync(path, data);
  return path;
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("a panel's kept files, every sequence of up to three keeps", () => {
  const cases = sequences(3);

  it(`holds both rules after each keep of ${cases.length} sequences`, async () => {
    let checked = 0;
    for (const keeps of cases) {
      const store = new PanelKeptFiles({
        root: join(root, "kept"),
        protectedPlaces: [],
        maxBytes: CAP,
      });
      for (let step = 1; step <= keeps.length; step++) {
        const keep = keeps[step - 1] as Keep;
        const source = sources[keep.file] as string;
        await store.keep(keep.panel, source);
        const expected = expectedAfter(keeps.slice(0, step));
        for (const panel of PANELS) {
          const listed = await store.list(panel);
          const held = expected[panel] ?? [];
          // Rule 2: the files it keeps, oldest first, and their total within the cap.
          expect(
            listed.map(({ id }) => id),
            `${JSON.stringify(keeps)} ${panel}`,
          ).toEqual(held.map((at) => FILES[at]?.id));
          expect(listed.reduce((sum, { size }) => sum + size, 0)).toBeLessThanOrEqual(CAP);
          // Rule 1: every file read through this panel answers only if it keeps it, byte for byte.
          for (const [at, { id, data }] of FILES.entries()) {
            const read = store.piece(panel, id, 0).then(
              (piece) => Buffer.from(piece.data, "base64"),
              () => null,
            );
            expect(await read, `${JSON.stringify(keeps)} ${panel} reads ${at}`).toEqual(
              held.includes(at) ? data : null,
            );
          }
        }
        checked += 1;
      }
      await store.purge();
    }
    expect(checked).toBe(cases.reduce((sum, keeps) => sum + keeps.length, 0));
  }, 120_000);
});
