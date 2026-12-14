import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import type { Socket } from "node:net";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { LOAD_COMMAND } from "../src/shared/load.ts";
import { PHONE_LANE_NEEDS } from "./phone-test-plan.ts";

/** INF-1621 piece 3 (INF-1664): a local heavy run declares its needs in the
 * load line of the computer it runs on (docs/heavy-runs.md) and holds them
 * until it ends. A shell whose app has no line starts the run at once, with
 * no other place to ask (INF-2137). The run says which path it took.
 */
export type HeavyRunNeeds = { processors: number; memoryMib: number };

export type HeavyRunPlace = {
  close(): void;
  /** The load-line hold this run owns or rides, when admitted to the line. */
  hold?: string;
  /** The needs granted by the line; undefined in CI, BORROWED_PLACE, no line, or when riding an outer hold. */
  needs?: HeavyRunNeeds;
};

export type HeavyRunKind = "phone" | "journeys" | "check-changed" | "unit-repeats" | "vitest";
export type CheckChangedScope = "none" | "typecheck" | "full";

/** INF-9271 captain choice (`run_size = up-to-four`): local repo checks and Vitest runs ask at most 4 processors. */
export const LOCAL_RUN_MAX_PROCESSORS = 4;

/** Measured on the 14-core Mac mini: a 1-file Vitest run took 1.04 avg processors and 1.76 GiB RSS. */
const VITEST_WORKER_MIB = 1024;
const VITEST_RUNNER_MIB = 1024;

/**
 * The most files a full `check:changed` lints and still asks the small place.
 * Lint time barely grows with the files (the adherence lint took 1.5 s on 1
 * renderer file and 2.2 s on 150 on the Mac mini; Biome 1.0 s on 200), so the
 * bound keeps the large place for wide changes, whose incremental typecheck
 * re-checks more. 40 holds about three changes in four on main (INF-10790).
 */
export const FEW_LINT_FILES = 40;

/**
 * Needs for `scripts/check-changed.ts` after choosing its scope (INF-9271 part 1):
 * - `none`: nothing runs, asks nothing.
 * - `typecheck`: warm incremental `tsrs -b` (measured 0.71 s at 1.38 avg processors on the Mac mini), 1 lane.
 * - `full` linting at most `FEW_LINT_FILES` files: 1 lane in 2 processors (INF-10790). Four idle
 *   processors were rarely free beside the runs a batch merge starts, so such a check waited a
 *   median 3.9 minutes in the Mac mini's line for a run of under a minute.
 * - `full` linting more: 2 lanes within 4 processors (measured 30.75 s at 2.86 avg processors on
 *   the Mac mini, 19.6 s at 3.8 on the MacBook Pro), 2 GiB per lane.
 */
export function checkChangedNeeds(scope: CheckChangedScope, lintFiles: number): HeavyRunNeeds | undefined {
  if (scope === "none") return undefined;
  if (scope === "typecheck" || lintFiles <= FEW_LINT_FILES) return { processors: 2, memoryMib: 2048 };
  return { processors: LOCAL_RUN_MAX_PROCESSORS, memoryMib: 4096 };
}

/** Each `check:changed` lane uses ~2 processors; derive lane count from the granted place, not `jobCores()`. */
export function checkChangedLanes(needs: HeavyRunNeeds): number {
  return Math.max(1, Math.floor(needs.processors / 2));
}

/**
 * Worker count and load-line needs for a local Vitest or `unit-repeats --run` run,
 * bounded to the file count, any caller limit, and `LOCAL_RUN_MAX_PROCESSORS` (INF-9271 part 1).
 */
export function vitestRunNeeds(
  files: number,
  maxWorkers?: number,
): { workers: number; needs: HeavyRunNeeds } {
  const limit =
    maxWorkers !== undefined && maxWorkers > 0
      ? Math.min(maxWorkers, LOCAL_RUN_MAX_PROCESSORS)
      : LOCAL_RUN_MAX_PROCESSORS;
  const workers = Math.max(1, Math.min(Math.max(1, files), limit));
  return {
    workers,
    needs: { processors: workers, memoryMib: workers * VITEST_WORKER_MIB + VITEST_RUNNER_MIB },
  };
}

/** INF-2165: local journeys default to two workers; CLI overrides are resolved by Playwright. */
export const LOCAL_JOURNEY_WORKERS = 2;

/** INF-2165's measured basis: 1.5 GiB per journey worker, its app included, */
const JOURNEY_WORKER_MIB = 1536;
/** and 0.5 GiB for the runner. */
const JOURNEY_RUNNER_MIB = 512;

export function journeyRunNeeds(workers: number) {
  return { processors: workers, memoryMib: workers * JOURNEY_WORKER_MIB + JOURNEY_RUNNER_MIB };
}

/**
 * How many journey workers a CI job starts: one per core, at most `most` and
 * always one, and no more than the job's memory holds at the measured share
 * beside the runner (`journeyRunNeeds`, INF-5216). The share is an estimate,
 * not a bound on what a journey can use (docs/testing.md).
 */
export function ciJourneyWorkers({
  cores,
  memoryBytes,
  most,
}: {
  cores: number;
  memoryBytes: number;
  most: number;
}): number {
  const byMemory = Math.floor((memoryBytes / 1024 ** 2 - JOURNEY_RUNNER_MIB) / JOURNEY_WORKER_MIB);
  return Math.max(1, Math.min(most, cores, byMemory));
}

/** INF-4241 piece 3: a phone gate holds 4 processors and 8 GiB with one simulated device, and 4 processors and
 * 4 GiB more for each further one it runs at once (`PHONE_LANE_NEEDS`), so one simulated device asks what it did. */
export function phoneRunNeeds(simulators: number) {
  const { processors, memoryMib } = PHONE_LANE_NEEDS;
  return { processors: processors * simulators, memoryMib: memoryMib * simulators + 4096 };
}

/** Default needs per kind; journeys, phone, check-changed, unit-repeats and vitest size to their actual scope/workers. */
export const HEAVY_RUN_NEEDS: Record<HeavyRunKind, HeavyRunNeeds> = {
  phone: phoneRunNeeds(1),
  journeys: journeyRunNeeds(LOCAL_JOURNEY_WORKERS),
  "check-changed": { processors: LOCAL_RUN_MAX_PROCESSORS, memoryMib: 4096 },
  "unit-repeats": vitestRunNeeds(LOCAL_RUN_MAX_PROCESSORS).needs,
  vitest: vitestRunNeeds(LOCAL_RUN_MAX_PROCESSORS).needs,
};

/** How a person starts each run that takes its own place, for the line it prints when it finds itself wrapped. */
const SELF_PLACING_COMMAND: Record<Exclude<HeavyRunKind, "phone" | "journeys">, string> = {
  "check-changed": "pnpm check:changed",
  "unit-repeats": "pnpm test:repeats",
  vitest: "vitest run",
};

/**
 * Set beside INFINITARY_LOAD_HOLD when a self-placing run passes its hold on to
 * its own child commands, so a child riding it knows its parent already took
 * the place and only an outside wrapper's hold draws the wrapped line.
 */
export const PASSED_HOLD_ENV = "INFINITARY_HEAVY_RUN_PASSED_HOLD";

/** The environment a self-placing run gives its child commands to ride its hold. */
export function passHold(hold: string): NodeJS.ProcessEnv {
  return { INFINITARY_LOAD_HOLD: hold, [PASSED_HOLD_ENV]: hold };
}

export const heavyRunWords = {
  asking: (kind: HeavyRunKind, needs = HEAVY_RUN_NEEDS[kind]) =>
    `Asking this computer's load line for ${needs.processors} processors and ${needs.memoryMib} MiB (${LOAD_COMMAND}).`,
  admitted: (kind: HeavyRunKind, needs = HEAVY_RUN_NEEDS[kind]) =>
    `Admitted by this computer's load line; holding ${needs.processors} processors and ${needs.memoryMib} MiB until this run ends.`,
  held: (hold: string) => `This run rides load hold ${hold}; not asking the load line.`,
  wrapped: (kind: keyof typeof SELF_PLACING_COMMAND, needs = HEAVY_RUN_NEEDS[kind]) =>
    `${SELF_PLACING_COMMAND[kind]} takes its own place in this computer's load line (${needs.processors} processors and ${needs.memoryMib} MiB at most); run it directly, without ${LOAD_COMMAND} run, whose hold it rides now and which declares more than it needs.`,
  borrowed: (place: string) => `This run rides borrowed place ${place}; not asking the load line.`,
  noLine: `${LOAD_COMMAND} is not available in this shell; starting at once.`,
};

/** Runs the load command and outlives the gate. However the gate ends, even
 * stopped with its whole process group, its end closes this input: a run still
 * waiting then leaves the line instead of holding its place until admitted.
 */
// A POSIX shell may replace a background list's stdin with /dev/null before
// applying its redirects. Keep the gate's pipe on fd 3 so dash can restore it.
const SUPERVISE = `exec 3<&0
"$@" <&3 3<&- &
run=$!
(cat; for group in $(pgrep -P "$run"); do kill -TERM "-$group"; done) <&3 3<&- >/dev/null 2>&1 &
watch=$!
exec 3<&-
wait "$run"
status=$?
kill "$watch" 2>/dev/null
exit "$status"`;

/** The admitted program: it names its hold, then lives until the gate's input closes. */
const HOLD = `printf '%s\\n' "$INFINITARY_LOAD_HOLD"; exec cat >/dev/null`;

function onPath(env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const command = join(dir, LOAD_COMMAND);
    try {
      accessSync(command, constants.X_OK);
      return command;
    } catch {}
  }
  return undefined;
}

/** The task's line answers a bare read of its declared runs. Like the command's
 * own wrapper, the short request answers itself rather than wait as a shell's job.
 */
function lineAnswers(command: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn(command, [], {
      env: {
        ...env,
        INFINITARY_SHELL_CAP_MS: "",
        FM3000_SHELL_CAP_MS: "", // the older name still reads as this limit
        INFINITARY_SHELL_ID: "",
      },
      stdio: "ignore",
    });
    child.once("error", () => done(false));
    child.once("exit", (code) => done(code === 0));
  });
}

function takeLine(
  command: string,
  kind: HeavyRunKind,
  needs: { processors: number; memoryMib: number },
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
): Promise<HeavyRunPlace> {
  const { processors, memoryMib } = needs;
  log(heavyRunWords.asking(kind, needs));
  const child = spawn(
    "/bin/sh",
    ["-c", SUPERVISE, "sh", command, "run", "--processors", `${processors}`, "--memory-mib", `${memoryMib}`, "--", "/bin/sh", "-c", HOLD],
    // Inside a run the caller already declared, the hold stays in that run's
    // group, where the app checks the outer declaration covers this one.
    { env, stdio: ["pipe", "pipe", "pipe"], detached: !env.INFINITARY_LOAD_HOLD },
  );
  // The command prints where the run stands in line on its error output.
  let told = "";
  createInterface({ input: child.stderr }).on("line", (line) => {
    told += `${line}\n`;
    log(line);
  });
  return new Promise((done, reject) => {
    child.once("error", reject);
    createInterface({ input: child.stdout }).once("line", (line) => {
      log(heavyRunWords.admitted(kind, needs));
      // From here the gate's own work keeps it alive, and its end ends the hold.
      child.unref();
      for (const stream of [child.stdin, child.stdout, child.stderr]) (stream as unknown as Socket).unref();
      done({ close: () => child.stdin.destroy(), hold: line.trim() || undefined, needs });
    });
    child.once("close", (code) => {
      child.stdin.destroy();
      reject(new Error(`This computer's load line did not admit this run (exit ${code}).\n${told.trimEnd()}`));
    });
  });
}

/** Waits for a place for a local heavy run and holds it until close() or this
 * process ends. In CI the job already holds its runner's place and asks nothing;
 * a shell with no line asks nothing either and starts at once.
 */
export async function takeHeavyRunPlace(
  kind: HeavyRunKind,
  options: {
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
    workers?: number;
    simulators?: number;
    needs?: HeavyRunNeeds;
  } = {},
): Promise<HeavyRunPlace> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  if (env.BORROWED_PLACE) {
    log(heavyRunWords.borrowed(env.BORROWED_PLACE));
    return { close() {} };
  }
  if (env.CI) return { close() {} };
  // Local repo check/test runs ride an already-held load place without asking again,
  // including child processes spawned under a sidecar hold from an outer repo script.
  // Phone and journey gates still verify against the line when nested.
  if (env.INFINITARY_LOAD_HOLD && kind !== "phone" && kind !== "journeys") {
    log(
      env[PASSED_HOLD_ENV] === env.INFINITARY_LOAD_HOLD
        ? heavyRunWords.held(env.INFINITARY_LOAD_HOLD)
        : heavyRunWords.wrapped(kind, options.needs),
    );
    return { close() {}, hold: env.INFINITARY_LOAD_HOLD };
  }
  const command = onPath(env);
  if (command && (await lineAnswers(command, env)))
    return takeLine(
      command,
      kind,
      options.needs ??
        (kind === "journeys" && options.workers !== undefined
          ? journeyRunNeeds(options.workers)
          : kind === "phone" && options.simulators !== undefined
            ? phoneRunNeeds(options.simulators)
            : HEAVY_RUN_NEEDS[kind]),
      env,
      log,
    );
  log(heavyRunWords.noLine);
  return { close() {} };
}
