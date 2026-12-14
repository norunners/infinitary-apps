import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ManagedSpool, type SpoolAnswer } from "./managedSpool";
import type { OtlpSignal } from "./usageReportFormats";

/**
 * The rule for the managed destination's kept batches (the plan's part (3),
 * "kept until accepted ... nothing arrives twice"), checked on the real
 * spool over every sequence of up to three steps:
 *
 * every batch put is, after any steps, restarts and clock moves, exactly
 * one of accepted by the collector once, still waiting on disk, or counted
 * as dropped; the collector never accepts a batch twice; and what waits
 * never takes more than the size limit.
 */

const DAY = 24 * 60 * 60 * 1000;
/** Room for three small batches, so a large one forces the oldest out. */
const MAX_BYTES = 3 * 64;

type Step =
  | "put"
  | "put-large"
  | "pass-accepts"
  | "pass-refuses"
  | "pass-unreachable"
  | "pass-alternates"
  | "restart"
  | "clock-4-days"
  | "clock-back";
const STEPS: readonly Step[] = [
  "put",
  "put-large",
  "pass-accepts",
  "pass-refuses",
  "pass-unreachable",
  "pass-alternates",
  "restart",
  "clock-4-days",
  "clock-back",
];
const LONGEST = 3;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

const root = scratchDir("spool-rules-");
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Runs one sequence on a fresh spool and checks the rule after every step; answers the first break. */
async function check(steps: readonly Step[], index: number): Promise<string | null> {
  const dir = join(root, String(index));
  mkdirSync(dir);
  let clock = 1_796_770_000_000;
  const open = () =>
    new ManagedSpool(dir, { now: () => clock, maxBytes: MAX_BYTES, log: () => {} });
  let spool = open();
  let put = 0;
  let dropped = 0;
  const accepted: number[] = [];
  const pass = (answer: (index: number) => SpoolAnswer) => {
    let asked = 0;
    return spool.drain(async (_signal: OtlpSignal, body: string) => {
      const said = answer(asked++);
      if (said === "accepted") accepted.push((JSON.parse(body) as { id: number }).id);
      return said;
    });
  };
  for (const step of steps) {
    switch (step) {
      case "put":
        spool.put("logs", { id: put++, pad: "" });
        break;
      case "put-large":
        spool.put("metrics", { id: put++, pad: "x".repeat(100) });
        break;
      case "pass-accepts":
        await pass(() => "accepted");
        break;
      case "pass-refuses":
        await pass(() => "refused");
        break;
      case "pass-unreachable":
        await pass(() => "unreachable");
        break;
      case "pass-alternates":
        await pass((asked) => (asked % 2 === 0 ? "accepted" : "refused"));
        break;
      case "restart":
        spool = open();
        break;
      case "clock-4-days":
        clock += 4 * DAY;
        break;
      case "clock-back":
        clock -= DAY;
        break;
    }
    // Asking what waits drops what aged out first, as the heartbeat's count does.
    const waiting = spool.waiting();
    dropped += spool.takeDropped();
    const files = readdirSync(dir).filter(
      (name) => name.endsWith(".json") && name !== "dropped.json",
    );
    if (new Set(accepted).size !== accepted.length) return `accepted twice: ${accepted}`;
    if (files.length !== waiting) return `${files.length} files but ${waiting} waiting`;
    const bytes = files.reduce((sum, name) => sum + statSync(join(dir, name)).size, 0);
    if (bytes > MAX_BYTES) return `${bytes} bytes waiting`;
    if (accepted.length + waiting + dropped !== put)
      return `${put} put, ${accepted.length} accepted, ${waiting} waiting, ${dropped} dropped`;
  }
  return null;
}

describe("the managed destination's kept batches, over every sequence of steps", () => {
  it(`keeps every batch accepted once, waiting or counted dropped, up to ${LONGEST} steps`, async () => {
    const broken: string[] = [];
    let index = 0;
    let cases = 0;
    for (let length = 1; length <= LONGEST; length++)
      for (const steps of sequences(length)) {
        cases += 1;
        const fault = await check(steps, index++);
        if (fault) broken.push(`${steps.join(", ")}: ${fault}`);
        if (broken.length >= 5) break;
      }
    expect(broken).toEqual([]);
    expect(cases).toBe(9 + 9 ** 2 + 9 ** 3);
  });
});
