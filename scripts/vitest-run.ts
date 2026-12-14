import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mayAskLine, takeHeavyRunPlace, vitestRunNeeds } from "./heavy-run-place.ts";

/**
 * `pnpm test`: `vitest run` with its arguments, which asks this computer's load
 * line before Vitest starts, so a run waiting in line holds no Vitest runner or
 * transform service, and the admitted Vitest is the hold's own program, whose
 * memory the line measures (docs/heavy-runs.md). Elsewhere, and for a direct
 * `vitest run`, Vitest's global setup takes the place (tests/helpers/vitestGlobalSetup.ts).
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Vitest options that take the next argument as their value, so it names no test file. */
const VALUE_OPTIONS = new Set([
  "-t",
  "--testNamePattern",
  "-c",
  "--config",
  "-r",
  "--root",
  "--dir",
  "--project",
  "--reporter",
  "--outputFile",
  "--exclude",
  "--shard",
  "--maxWorkers",
  "--max-workers",
  "--environment",
  "--pool",
  "--retry",
  "--bail",
  "--testTimeout",
  "--test-timeout",
  "--mode",
]);

/**
 * The size of the run before Vitest reads its config: the test files its
 * arguments name, when every filter is a file in `cwd`, and otherwise none
 * known, which sizes it at most; and the worker limit it gives.
 */
export function vitestArgsSize(args: string[], cwd: string): { files: number; maxWorkers?: number } {
  let files = 0;
  let unknown = false;
  let maxWorkers: number | undefined;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] as string;
    const [option, inline] = arg.startsWith("-") ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    if (option === "--maxWorkers" || option === "--max-workers") {
      const value = Number(inline ?? args[at + 1]);
      maxWorkers = Number.isInteger(value) && value > 0 ? value : undefined;
    }
    if (arg.startsWith("-")) {
      if (inline === undefined && VALUE_OPTIONS.has(option as string)) at++;
      continue;
    }
    try {
      if (statSync(resolve(cwd, arg)).isFile()) {
        files++;
        continue;
      }
    } catch {}
    // A directory or a name filter can match any number of files.
    unknown = true;
  }
  return { files: unknown || files === 0 ? Number.POSITIVE_INFINITY : files, maxWorkers };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const vitest = [process.execPath, join(root, "node_modules", "vitest", "vitest.mjs"), "run", ...args];
  const watch = args.some((arg) => arg === "--watch" || arg === "-w");
  if (!watch && mayAskLine()) {
    const size = vitestArgsSize(args, process.cwd());
    // Where the line answers, the admitted Vitest does the run and this process exits with its status.
    await takeHeavyRunPlace("vitest", { needs: vitestRunNeeds(size.files, size.maxWorkers).needs, rerun: vitest });
  }
  const [command, ...rest] = vitest as [string, ...string[]];
  const child = spawn(command, rest, { stdio: "inherit" });
  // A terminal's interrupt reaches Vitest in this process group itself; other stops pass on.
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  child.once("error", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  child.once("close", (code, signal) => {
    process.exit(code ?? (signal ? 1 : 0));
  });
}
