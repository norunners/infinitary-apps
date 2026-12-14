import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";

const BUSY_TURNS = "infinitary.e2e.busyTurns";
const READS = 40;

/**
 * Intent: a read in the app's main process keeps its answer through a garbage
 * collection there (INF-12509). A batch's hosted Mac lost one in
 * task-browser-copy.spec.ts with "Resulting promise was garbage collected":
 * Electron's V8 inspector held the read's result only weakly until the
 * main-process turn it interrupted ended, and a full collection in that turn
 * freed it (docs/e2e-contracts.md, "A probe in the main process").
 *
 * Each turn here stays busy for 20 of every 25 ms and ends with a full
 * collection, so most reads arrive during a turn and meet a collection before
 * it ends: forty reads all answered only when every answer is kept.
 */
test("a read in the main process keeps its answer through a garbage collection", async () => {
  const launched = await launchApp();
  try {
    await launched.app.evaluate((_electron, key) => {
      process.getBuiltinModule("node:v8").setFlagsFromString("--expose-gc");
      const collect = process.getBuiltinModule("node:vm").runInNewContext("gc") as () => void;
      (globalThis as Record<symbol, unknown>)[Symbol.for(key)] = setInterval(() => {
        const end = Date.now() + 20;
        while (Date.now() < end) {}
        collect();
      }, 25);
    }, BUSY_TURNS);

    const answers: number[] = [];
    for (let read = 0; read < READS; read++)
      answers.push(await launched.app.evaluate((_electron, sent) => sent, read));
    expect(answers).toEqual(Array.from({ length: READS }, (_, read) => read));

    await launched.app.evaluate((_electron, key) => {
      clearInterval((globalThis as Record<symbol, NodeJS.Timeout>)[Symbol.for(key)]);
    }, BUSY_TURNS);
  } finally {
    await launched.close();
  }
});
