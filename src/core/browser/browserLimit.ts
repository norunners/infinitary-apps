import { availableParallelism, totalmem } from "node:os";
import { settingFrom } from "@shared/envSettings";

/**
 * How many task browsers a computer runs at once, worked out from the
 * computer itself as the app starts (docs/task-browser.md, "What a crewmate
 * has").
 */

/** What the limit reads of a computer. */
export type ComputerSize = {
  /** Installed memory, or the container's memory cap where one is set, in bytes. */
  memoryBytes: number;
  /** Logical processors the app may use. */
  processors: number;
};

const GIB = 1024 ** 3;
/**
 * Memory set aside per browser, together with the crewmate driving it: it
 * keeps four browsers on the common 16 GB computer, and a browser on
 * ordinary pages, a second page included, holds under 2 GB of it.
 */
const GIB_PER_BROWSER = 4;
const TASK_BROWSERS_FLOOR = 1;
const TASK_BROWSERS_CEILING = 16;

/**
 * Whole GB rounded to the nearest, since Linux reports a little less than
 * is installed (a 16 GB machine reads about 15.6), then one browser per
 * 4 GB, at most one per processor, and from 1 to 16.
 */
export function taskBrowserLimit(size: ComputerSize): number {
  const gib = Math.round(size.memoryBytes / GIB);
  const byMemory = Math.floor(gib / GIB_PER_BROWSER);
  const processors = Math.floor(size.processors);
  const limit = Math.min(byMemory, processors, TASK_BROWSERS_CEILING);
  // NaN from an unreadable reading falls to the floor too.
  return limit >= TASK_BROWSERS_FLOOR ? limit : TASK_BROWSERS_FLOOR;
}

/**
 * This computer's own size. A Linux container's memory cap counts where
 * one is set: `process.constrainedMemory()` answers 0 with none and on
 * other systems, and a value past the installed memory when the cap is
 * unlimited.
 */
export function thisComputerSize(): ComputerSize {
  const installed = totalmem();
  const cap = process.constrainedMemory();
  return {
    memoryBytes: cap > 0 && cap < installed ? cap : installed,
    processors: availableParallelism(),
  };
}

/**
 * The size a development or end-to-end run stands in for this computer's
 * with INFINITARY_COMPUTER_SIZE (`<GB>gb/<processors>`, such as `16gb/8`),
 * as INFINITARY_MEMORY_PRESSURE stands in its memory pressure: the computer
 * running a test is not the one the test describes, and a small runner would
 * otherwise run fewer browsers than a journey opens. A packaged build always
 * reads the computer.
 */
export function computerSizeStandIn(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
): ComputerSize | undefined {
  if (packaged) return undefined;
  const match = /^(\d+)gb\/(\d+)$/i.exec(settingFrom(env, "COMPUTER_SIZE")?.trim() ?? "");
  if (!match) return undefined;
  return { memoryBytes: Number(match[1]) * GIB, processors: Number(match[2]) };
}
