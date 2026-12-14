import { Worker } from "node:worker_threads";
import { sourceIdentitySchema } from "@shared/selfSource";
import { z } from "zod";
import { type FreezeIncident, freezeIncidentSchema } from "./freezeRecorder";

/**
 * The freeze recorder's per-version tally (docs/freeze-recorder.md, "The
 * per-version tally"; INF-3044's plan): every stall each installed version
 * had, across every run on this computer, beside the bounded record and
 * never cut short by it. Each stall counts toward the version in its own
 * build identity, so an unfinished stall recovered at the next start counts
 * for the version that had it. When the app first starts on a new version,
 * the earlier versions are taken out of the tally whole as their summaries.
 * The tally lives on a thread of its own, which reads, counts and writes it:
 * written whole every minute, a tally of alpha.131's size, 8 MB, held the
 * main thread 10 ms on a fast core and up to 120 ms on an efficiency core.
 */

const locationSchema = z.object({
  /** The captured call path, innermost first; empty when none was captured. */
  frames: z.array(
    z.object({ name: z.string(), file: z.string(), line: z.number(), column: z.number() }),
  ),
  stalls: z.number().int().nonnegative(),
  stallMs: z.number().int().nonnegative(),
  cpuMs: z.number().int().nonnegative(),
  longestMs: z.number().int().nonnegative(),
  firstAt: z.string(),
  lastAt: z.string(),
  /** How many of its stalls carried each uncertain mark. */
  waited: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
});
export type FreezeLocation = z.infer<typeof locationSchema>;

const versionSchema = z.object({
  version: z.string(),
  build: sourceIdentitySchema.optional(),
  /** Runs of this version the recorder started. */
  runs: z.number().int().nonnegative(),
  /** Time those runs were awake, on the monotonic clock, which a sleeping computer stops. */
  runningMs: z.number().nonnegative(),
  /** Completed stalls, their time between heartbeats and their main thread processor time. */
  stalls: z.number().int().nonnegative(),
  stallMs: z.number().int().nonnegative(),
  cpuMs: z.number().int().nonnegative(),
  /** Stalls that never finished: no duration, processor time or call path is known. */
  interrupted: z.number().int().nonnegative(),
  firstAt: z.string().optional(),
  lastAt: z.string().optional(),
  /** Every captured location, most time first when summarized. */
  locations: z.array(locationSchema),
  /** The longest completed stall, or the newest unfinished one when none completed. */
  example: freezeIncidentSchema.optional(),
});
export type VersionTally = z.infer<typeof versionSchema>;

/** One version's whole tally, its locations most time first, as the first mate hears it. */
export type VersionSummary = VersionTally & { example: FreezeIncident };

const summarySchema = versionSchema.extend({ example: freezeIncidentSchema });

/**
 * How long stopping waits for the tally's thread to write what is left. A
 * physical bound, not a judgment: the write of a tally of alpha.131's size
 * took at most 120 ms on an efficiency core, and a thread that cannot
 * finish never holds the app's quit longer than this.
 */
const STOP_WAIT_MS = 2_000;

/**
 * The tally's thread, run from source as the watchdog is. It reads the file
 * as it starts, before any message, so what the recorder sends counts on top
 * of what earlier runs kept; a file it cannot read, or one whose counts are
 * not numbers, starts it empty. Messages come in the order the main thread
 * sent them. It writes the file whole, through a temporary file renamed over
 * it, only when something changed, and says it stopped through `stopped`.
 */
// i18n-exempt: code the tally's thread runs
const TALLY_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const { path, current, build, stopped } = workerData;
const versions = new Map();
// Each version's locations by call path.
const index = new Map();
let dirty = false;
const keyOf = (version, frames) => version + "\n" + JSON.stringify(frames);
const counts = (one, names) => names.every((name) => typeof one[name] === "number");
const VERSION_COUNTS = ["runs", "runningMs", "stalls", "stallMs", "cpuMs", "interrupted"];
const LOCATION_COUNTS = ["stalls", "stallMs", "cpuMs", "longestMs", "waited", "late"];
try {
  const saved = JSON.parse(fs.readFileSync(path, "utf8"));
  const kept = Array.isArray(saved?.versions) ? saved.versions : [];
  const whole = kept.every(
    (one) =>
      typeof one?.version === "string" &&
      counts(one, VERSION_COUNTS) &&
      Array.isArray(one.locations) &&
      one.locations.every((location) => Array.isArray(location?.frames) && counts(location, LOCATION_COUNTS)),
  );
  if (whole)
    for (const one of kept) {
      versions.set(one.version, one);
      for (const location of one.locations) index.set(keyOf(one.version, location.frames), location);
    }
} catch {}

function of(version) {
  let tally = versions.get(version);
  if (!tally) {
    tally = { version, runs: 0, runningMs: 0, stalls: 0, stallMs: 0, cpuMs: 0, interrupted: 0, locations: [] };
    versions.set(version, tally);
  }
  dirty = true;
  return tally;
}

function seen(tally, at) {
  if (!tally.firstAt || at < tally.firstAt) tally.firstAt = at;
  if (!tally.lastAt || at > tally.lastAt) tally.lastAt = at;
}

function addLocation(tally, line) {
  const key = keyOf(tally.version, line.frames);
  let location = index.get(key);
  if (!location) {
    location = {
      frames: line.frames,
      stalls: 0,
      stallMs: 0,
      cpuMs: 0,
      longestMs: 0,
      firstAt: line.at,
      lastAt: line.at,
      waited: 0,
      late: 0,
    };
    tally.locations.push(location);
    index.set(key, location);
  }
  location.stalls += 1;
  location.stallMs += line.wallMs;
  location.cpuMs += line.cpuMs;
  location.longestMs = Math.max(location.longestMs, line.wallMs);
  seen(location, line.at);
  if (line.uncertain === "waited") location.waited += 1;
  if (line.uncertain === "late") location.late += 1;
}

// A completed stall, or a recovered unfinished one, counts toward its own build's version.
function add(line) {
  const tally = of(line.build?.version ?? current);
  if (line.build && !tally.build) tally.build = line.build;
  if ("wallMs" in line) {
    tally.stalls += 1;
    tally.stallMs += line.wallMs;
    tally.cpuMs += line.cpuMs;
    seen(tally, line.at);
    addLocation(tally, line);
    const longest = tally.example && "wallMs" in tally.example ? tally.example : undefined;
    if (!longest || line.wallMs > longest.wallMs) tally.example = line;
  } else if (line.status === "interrupted") {
    tally.interrupted += 1;
    seen(tally, line.at);
    if (!tally.example || !("wallMs" in tally.example)) tally.example = line;
  }
}

// Once taken, a version is never summarized again.
function takeEarlier() {
  const ended = [];
  for (const [version, tally] of versions) {
    if (version === current) continue;
    versions.delete(version);
    for (const location of tally.locations) index.delete(keyOf(version, location.frames));
    dirty = true;
    if (!tally.example) continue;
    ended.push({ ...tally, locations: [...tally.locations].sort((a, b) => b.stallMs - a.stallMs) });
  }
  flush();
  return ended;
}

function flush() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.writeFileSync(path + ".next", JSON.stringify({ versions: [...versions.values()] }), { mode: 0o600 });
    fs.renameSync(path + ".next", path);
  } catch {}
}

parentPort.on("message", (message) => {
  if (message.startRun) {
    const tally = of(current);
    tally.runs += 1;
    if (build && !tally.build) tally.build = build;
  } else if (typeof message.ran === "number") {
    if (message.ran > 0) of(current).runningMs += message.ran;
  } else if (message.add) add(message.add);
  else if (message.flush) flush();
  else if (typeof message.earlier === "number")
    parentPort.postMessage({ earlier: message.earlier, summaries: takeEarlier() });
  else if (message.stop) {
    flush();
    Atomics.store(stopped, 0, 1);
    Atomics.notify(stopped, 0);
    parentPort.close();
  }
});
`;

/**
 * The tally at `path`, kept by a thread of its own, its one writer. Each
 * call hands that thread a message and returns, so the main thread never
 * reads, counts or writes the tally; only `stop` waits, for the last
 * write. A thread that cannot start keeps nothing.
 */
export class FreezeTally {
  private readonly worker: Worker | undefined;
  private readonly stopped = new Int32Array(new SharedArrayBuffer(4));
  private ended = false;
  private asked = 0;
  private readonly answers = new Map<number, (summaries: VersionSummary[]) => void>();

  constructor(
    path: string,
    /** The installed version this run is. */
    current: string,
    build?: z.infer<typeof sourceIdentitySchema>,
  ) {
    try {
      this.worker = new Worker(TALLY_SOURCE, {
        eval: true,
        workerData: { path, current, build, stopped: this.stopped },
      });
    } catch {
      return;
    }
    this.worker.unref();
    this.worker.on("message", (message: { earlier?: unknown; summaries?: unknown }) => {
      if (typeof message.earlier !== "number") return;
      const answer = this.answers.get(message.earlier);
      this.answers.delete(message.earlier);
      const summaries = z.array(summarySchema).safeParse(message.summaries);
      answer?.(summaries.success ? summaries.data : []);
    });
    const end = () => {
      this.ended = true;
      for (const answer of this.answers.values()) answer([]);
      this.answers.clear();
    };
    this.worker.on("error", end);
    this.worker.on("exit", end);
  }

  private send(message: object): void {
    if (!this.ended) this.worker?.postMessage(message);
  }

  startRun(): void {
    this.send({ startRun: true });
  }

  ran(ms: number): void {
    if (ms > 0) this.send({ ran: ms });
  }

  /** Counts one completed or recovered unfinished stall toward its own build's version. */
  add(line: FreezeIncident): void {
    this.send({ add: line });
  }

  /**
   * Takes every version but the current one out of the tally and answers
   * the ones that had a stall, each with its locations most time first.
   * Once taken, a version is never summarized again.
   */
  takeEarlier(): Promise<VersionSummary[]> {
    if (this.ended || !this.worker) return Promise.resolve([]);
    const asked = ++this.asked;
    return new Promise((resolve) => {
      this.answers.set(asked, resolve);
      this.send({ earlier: asked });
    });
  }

  /** Writes the tally whole, atomically, when it changed. */
  flush(): void {
    this.send({ flush: true });
  }

  /** Writes what is left and ends the thread, waiting at most `STOP_WAIT_MS` for it. */
  stop(): void {
    if (this.ended || !this.worker) return;
    this.send({ stop: true });
    this.ended = true;
    Atomics.wait(this.stopped, 0, 0, STOP_WAIT_MS);
    for (const answer of this.answers.values()) answer([]);
    this.answers.clear();
  }
}
