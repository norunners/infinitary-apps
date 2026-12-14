import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ENDINGS_KEPT, Endings, type Known, knownOf } from "./known";

/**
 * How the home tells a file that only grew without keeping every file's
 * last bytes (docs/devices.md, "One numbered stream"): a copy's record of
 * a file is its size and hash alone, and only the endings of the contents
 * read or grown most recently are kept.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

/** What `run` answers, and how many bytes its reads of any file asked for. */
async function reading<T>(run: () => Promise<T>): Promise<{ answer: T; bytes: number }> {
  const sample = join(scratchDir("infinitary-known-sample-"), "sample");
  writeFileSync(sample, "sample");
  const handle = await open(sample, "r");
  const prototype = Object.getPrototypeOf(handle) as { read: (...args: unknown[]) => unknown };
  await handle.close();
  const read = vi.spyOn(prototype, "read");
  const answer = await run();
  const bytes = read.mock.calls.reduce((sum, args) => sum + Number(args[2]), 0);
  read.mockRestore();
  return { answer, bytes };
}

/** A transcript of `lines` lines, about 64 bytes each. */
function transcript(lines: number, word = "turn"): { abs: string; known: Known } {
  const abs = join(scratchDir("infinitary-known-"), "transcript.jsonl");
  const data = Buffer.from(
    Array.from({ length: lines }, (_, line) => `{"type":"assistant","${word}":${line}}\n`).join(""),
  );
  writeFileSync(abs, data);
  return { abs, known: knownOf(data) };
}

const whole = (abs: string) => knownOf(readFileSync(abs));

describe("telling a file that only grew", () => {
  it("with no ending kept, the file's start is read once more, and from then on only its end", async () => {
    const endings = new Endings();
    const { abs, known: listed } = transcript(2_000);
    appendFileSync(abs, '{"type":"user","text":"one more turn"}\n');

    const first = await reading(() => endings.grown(abs, listed, whole(abs).size));
    expect(first.answer?.added.toString()).toBe('{"type":"user","text":"one more turn"}\n');
    expect(first.answer?.known).toEqual(whole(abs));
    expect(first.bytes).toBeGreaterThanOrEqual(listed.size);

    appendFileSync(abs, '{"type":"assistant","text":"and its answer"}\n');
    const grown = first.answer?.known as Known;
    const second = await reading(() => endings.grown(abs, grown, whole(abs).size));
    expect(second.answer?.added.toString()).toBe('{"type":"assistant","text":"and its answer"}\n');
    expect(second.answer?.known).toEqual(whole(abs));
    expect(second.bytes).toBeLessThanOrEqual(4096 + 64);

    // Another copy still holds the file as it was listed: its ending was kept too.
    const behind = await reading(() => endings.grown(abs, listed, whole(abs).size));
    expect(behind.answer?.added.length).toBe(whole(abs).size - listed.size);
    expect(behind.answer?.known).toEqual(whole(abs));
    expect(behind.bytes).toBeLessThanOrEqual(4096 + 128);
  });

  it("a file written anew is not told as grown, whether its start changed or its end", async () => {
    const endings = new Endings();
    const { abs, known: listed } = transcript(2_000);
    const data = readFileSync(abs);
    // Its start changed, the last bytes as they were: no ending kept, so the start is read.
    writeFileSync(abs, Buffer.concat([Buffer.from("["), data.subarray(1), Buffer.from("{}\n")]));
    expect(await endings.grown(abs, listed, whole(abs).size)).toBeNull();

    // Its end changed, from an ending kept as it was read.
    const read = endings.of(data);
    writeFileSync(abs, Buffer.concat([data.subarray(0, -3), Buffer.from("}}\n{}\n")]));
    expect(await endings.grown(abs, read, whole(abs).size)).toBeNull();

    // Cut shorter than the copy holds, or gone.
    writeFileSync(abs, data.subarray(0, 100));
    expect(await endings.grown(abs, listed, data.length + 10)).toBeNull();
    expect(await endings.grown(join(abs, "gone"), listed, data.length + 10)).toBeNull();
  });

  it("keeps at most its bound of endings, the one used least recently going first", async () => {
    const endings = new Endings();
    const { abs } = transcript(2_000);
    const listed = endings.of(readFileSync(abs));
    for (let index = 0; index < ENDINGS_KEPT - 1; index++)
      endings.of(Buffer.from(`older ${index}`));
    appendFileSync(abs, '{"type":"user","text":"one more turn"}\n');

    // Used now, so it outlasts every ending kept before it.
    const used = await reading(() => endings.grown(abs, listed, whole(abs).size));
    expect(used.answer?.known).toEqual(whole(abs));
    expect(used.bytes).toBeLessThanOrEqual(4096 + 64);
    for (let index = 0; index < ENDINGS_KEPT - 2; index++)
      endings.of(Buffer.from(`newer ${index}`));
    const kept = await reading(() => endings.grown(abs, listed, whole(abs).size));
    expect(kept.answer?.known).toEqual(whole(abs));
    expect(kept.bytes).toBeLessThanOrEqual(4096 + 64);

    // A bound's worth of newer ones drops it, so its start is read again.
    for (let index = 0; index < ENDINGS_KEPT; index++) endings.of(Buffer.from(`newest ${index}`));
    const dropped = await reading(() => endings.grown(abs, listed, whole(abs).size));
    expect(dropped.answer?.known).toEqual(whole(abs));
    expect(dropped.bytes).toBeGreaterThanOrEqual(listed.size);
  });
});
