import { Worker } from "node:worker_threads";
import { settingFrom } from "@shared/envSettings";
import { isAlphaVersion } from "@shared/semver";

/**
 * The freeze recorder's watchdog (docs/freeze-recorder.md), kept apart from
 * the record's shape and the first mate's wake so the app's main entry can
 * arm it before the app's own code loads: this module loads nothing a
 * script of any size comes from.
 */

/**
 * The longest the watchdog goes between looks at the heartbeat. It also looks
 * at the moment a silence would reach the line, so it notices a stall at the
 * line rather than up to this much past it.
 */
const WATCH_MS = 20;
/** How long the watchdog waits for a call path after the stall ended before writing the line without one. */
const LATE_NAMES_MS = 1_000;
/**
 * How often the watchdog reads the whole computer's memory state
 * (./systemMemory.ts), besides once as each stall begins. A macOS reading
 * starts one short sysctl on the watchdog's thread, never the main one.
 */
const SYSTEM_READING_MS = 5_000;
/**
 * How long arming waits for the watchdog to start and connect to the main
 * thread. A physical bound, not a judgment: armed before the app's code
 * loads, a watchdog thread starts in tens of milliseconds, and one that
 * cannot never holds the app's start longer than this.
 */
const ARMING_WAIT_MS = 2_000;

/**
 * Whether this build runs the recorder: an alpha build, and nothing else
 * (the captain's answer on INF-2061, "activate it only in alpha builds"). A
 * run that sets INFINITARY_FREEZE_RECORDER=1 turns it on too, for an
 * end-to-end journey that reads the record of an unpackaged build.
 */
export function isFreezeRecorderEnabled(build: {
  packaged: boolean;
  version: string;
  env: Readonly<Record<string, string | undefined>>;
}): boolean {
  if (settingFrom(build.env, "FREEZE_RECORDER") === "1") return true;
  return build.packaged && isAlphaVersion(build.version);
}

/**
 * The watchdog, run as a worker thread from source so no build step or
 * packaged archive stands between the app and it. It connects an inspector
 * session to the main thread as it starts and says so through `armed`,
 * which the main thread waits on (`armWatchdog`). It watches only once the
 * recorder hands it its record (`{ record }`), then reads the main thread's
 * heartbeats, each stamped on the process's monotonic clock and carrying
 * `process.threadCpuUsage()`. The main thread also keeps its newest stamp in
 * memory the two threads share, so the watchdog reads how long the main
 * thread has been silent even before it has handled every heartbeat sent. On
 * a silence that reaches the line it asks the main thread once for its call
 * path. The main thread answers
 * where it is running, reading its stack frames and nothing else: a
 * debugger pause, which this used, read every frame's scopes on the main
 * thread and added tens of milliseconds to the stall it named (INF-4535).
 * Once it has handed over a previous run's
 * unfinished stalls it says `{ recovered: true }`. The incident start is written right after asking for names, in the same
 * turn, so the record's rewrite never delays the request; completion adds the
 * processor time when the next heartbeat arrives, and the stall's length as
 * the gap between the two heartbeats' stamps, so nothing the watchdog does
 * after noticing it counts in it. A gap the watchdog did not see while it
 * lasted, such as one just past the line or one while it was busy, is written
 * complete with no call path when its ending heartbeat arrives. Completion
 * also adds the main thread's garbage
 * collections that heartbeat says ran since the one before, and the
 * process's page faults, resident memory, file system reads and voluntary
 * context switches across the stall. Each line notes the newest
 * time the computer slept, seen as its wall clock running on past the
 * monotonic one, which stops in sleep, and the newest reading of the whole
 * computer's memory pressure and swap, read here every few seconds and again
 * as each stall begins. A gap through which the
 * watchdog itself did not run for the line, its own work aside, is the whole
 * process or computer pausing, such as for sleep, and is no freeze.
 */
const WATCHDOG_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const inspector = require("node:inspector");
const fs = require("node:fs");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { watchMs, lateMs, systemMs, armed } = workerData;

// Milliseconds on the process's monotonic clock, which every thread reads
// alike and which stops while the computer sleeps. The main thread stamps
// each heartbeat on it as a bigint of nanoseconds.
const msOf = (ns) => Number(ns / 1000n) / 1000;
const monoNow = () => msOf(process.hrtime.bigint());

function sayArmed(state) {
  Atomics.store(armed, 0, state);
  Atomics.notify(armed, 0);
}

let enabled = false;
const session = new inspector.Session();
try {
  session.connectToMainThread();
  enabled = true;
  sayArmed(1);
} catch {
  sayArmed(2);
}

// The call path, innermost first, read on the main thread where it is
// running when V8 next lets the inspector in. Node's getCallSites asks V8
// for the stack's frames alone: it reads no scope, formats no error and
// leaves the app's own stack settings untouched, so it names a stall held
// inside the app's own error formatting too. It reads the innermost 200
// frames, the most it gives, and leaves out this script's own. It stamps the
// read on the monotonic clock the heartbeats carry, so the watchdog tells a
// path read inside the stall from one read after the heartbeat that ended it,
// in whichever order the answer and that heartbeat reach it.
function readCallPath() {
  const sites = process.getBuiltinModule("node:util").getCallSites(200);
  const own = sites.find((site) => site.functionName === "readCallPath")?.scriptId;
  const frames = [];
  for (const site of sites) {
    if (site.scriptId === own) continue;
    frames.push({
      name: site.functionName || "(anonymous)",
      file: String(site.scriptName || "").split("/").pop() || "(unknown)",
      line: site.lineNumber,
      column: site.columnNumber ?? site.column,
    });
  }
  return { frames, at: process.hrtime.bigint().toString() };
}
const READ_CALL_PATH = "(" + readCallPath.toString() + ")()\n//# sourceURL=infinitary-freeze-capture";

let record = null;
let lines = [];
// Each kept line's incident identity, or null for a legacy line, so a rewrite
// finds an incident's line without parsing every kept one.
let ids = [];
// The newest heartbeat handled: its stamp and what it said.
let beatAt = 0;
let beatCpu = null;
let beatProbe = null;
let beatTaskWrites = null;
let fastestProbe = null;
let windowState = null;
// The minute pass's step running and the steps whose work is unsettled, as
// the main thread last said (./passSteps.ts), and its pass record.
let stepMark = null;
// The steps that ended since the last heartbeat, each with its own time less
// that of the steps inside it: a stall's are those ended before the beat
// that ends it.
let ranSinceBeat = [];
// The step mark as it stood at the newest heartbeat handled, for a gap seen
// only at its end.
let beatStep = null;
let passLines = null;
let passWriting = Promise.resolve();
let tickAt = monoNow();
let tickWall = Date.now();
// The newest time the computer slept: the wall clock ran on while the
// monotonic one, which stops while the computer sleeps, did not.
let lastSleep = null;
// The process's page faults, resident memory, file system reads and
// voluntary context switches at the last heartbeat, read here, since all are
// the whole process's, to see memory paged back in and the disk waited on.
let beatMemory = null;
let stall = null;
let capturing = null;
// The whole computer's memory state, newest first read (./systemMemory.ts).
let systemMemory = null;
let systemReading = false;
// The core process's scheduling priority, nice and (on macOS) QoS band.
let processScheduling = null;
let schedulingReading = false;
// When the watchdog last ran, a look or a message, and the time its own work
// had taken in all by then.
let lookAt = monoNow();
let ownMs = 0;
let lookOwnMs = 0;
let owning = false;
// When the watchdog last found it had itself gone the line without running:
// the main thread's silence before then is the whole process pausing.
let pausedAt = 0;

const cpuOf = (usage) => usage.user + usage.system;

// The newest heartbeat's stamp, read from the memory the main thread writes
// it to, so a heartbeat still waiting in this thread's messages counts.
const heard = () => msOf(Atomics.load(record.beatClock, 0));

// The wall time of a stamp, for labels only.
const wallAt = (stamp) => new Date(Date.now() - (monoNow() - stamp)).toISOString();

// Times the watchdog's own synchronous work, such as rewriting a large
// record, so a look it delays is not taken for the whole process pausing.
function own(work) {
  if (owning) return work();
  owning = true;
  const from = monoNow();
  try {
    return work();
  } finally {
    ownMs += monoNow() - from;
    owning = false;
  }
}

// A watchdog that went the line without running, its own work aside, was
// paused with the whole process or computer, such as for sleep, so the main
// thread's silence until now is no freeze. A stall already noticed goes on.
function look(now) {
  const away = now - lookAt - (ownMs - lookOwnMs);
  lookAt = now;
  lookOwnMs = ownMs;
  if (record !== null && !stall && away >= record.thresholdMs) pausedAt = now;
}

// The steps a step mark says were running or unsettled, if any.
function stepOf(mark) {
  if (!mark || (!mark.running && !mark.unsettled.length)) return undefined;
  const step = {};
  if (mark.running) step.running = mark.running;
  if (mark.triggers && mark.triggers.length) step.triggers = [...mark.triggers];
  if (mark.unsettled.length) step.unsettled = [...mark.unsettled];
  return step;
}

function memoryNow() {
  const usage = process.resourceUsage();
  return {
    major: usage.majorPageFault,
    minor: usage.minorPageFault,
    rss: process.memoryUsage.rss(),
    fsRead: usage.fsRead,
    voluntary: usage.voluntaryContextSwitches,
  };
}

const SIZE_UNIT = { K: 1024, M: 1024 * 1024, G: 1024 * 1024 * 1024 };
const PRESSURE_LEVEL = { 1: "normal", 2: "warn", 4: "critical" };

function readMacMemory(env) {
  return new Promise((resolve) => {
    execFile("/usr/sbin/sysctl", ["kern.memorystatus_vm_pressure_level", "kern.memorystatus_level",
      "vm.swapusage", "vm.compressor_bytes_used"], { env, timeout: 2000 }, (_error, stdout) => {
      // sysctl exits non-zero when one name is unknown, and still prints the others.
      const values = {};
      for (const text of String(stdout || "").split("\n")) {
        const at = text.indexOf(":");
        if (at > 0) values[text.slice(0, at).trim()] = text.slice(at + 1).trim();
      }
      const reading = {};
      const pressure = PRESSURE_LEVEL[values["kern.memorystatus_vm_pressure_level"]];
      if (pressure) reading.pressure = pressure;
      const available = Number.parseInt(values["kern.memorystatus_level"], 10);
      if (Number.isFinite(available) && available >= 0) reading.availablePercent = available;
      const swap = /total = ([\d.]+)([KMG])\s+used = ([\d.]+)([KMG])/.exec(values["vm.swapusage"] || "");
      if (swap) {
        reading.swapUsedBytes = Math.round(Number(swap[3]) * SIZE_UNIT[swap[4]]);
        reading.swapTotalBytes = Math.round(Number(swap[1]) * SIZE_UNIT[swap[2]]);
      }
      const compressed = Number.parseInt(values["vm.compressor_bytes_used"], 10);
      if (Number.isFinite(compressed) && compressed >= 0) reading.compressedBytes = compressed;
      resolve(reading);
    });
  });
}

async function readLinuxMemory() {
  const reading = {};
  try {
    const info = await fs.promises.readFile("/proc/meminfo", "utf8");
    const bytes = (name) => {
      const found = new RegExp("^" + name + ":\\s+(\\d+) kB", "m").exec(info);
      return found ? Number(found[1]) * 1024 : undefined;
    };
    const total = bytes("MemTotal");
    const available = bytes("MemAvailable");
    if (total && available !== undefined) reading.availablePercent = Math.round((available / total) * 100);
    const swapTotal = bytes("SwapTotal");
    const swapFree = bytes("SwapFree");
    if (swapTotal !== undefined && swapFree !== undefined) {
      reading.swapUsedBytes = Math.max(0, swapTotal - swapFree);
      reading.swapTotalBytes = swapTotal;
    }
  } catch {}
  try {
    const pressure = await fs.promises.readFile("/proc/pressure/memory", "utf8");
    const some = /^some avg10=([\d.]+)/m.exec(pressure);
    const full = /^full avg10=([\d.]+)/m.exec(pressure);
    if (some && full) reading.pressureStall = { someAvg10: Number(some[1]), fullAvg10: Number(full[1]) };
  } catch {}
  return reading;
}

// One reading at a time; the main thread hears each for its memory record.
function readSystem() {
  if (systemReading || !record) return;
  const read = process.platform === "darwin" ? readMacMemory(record.childEnv || {})
    : process.platform === "linux" ? readLinuxMemory() : null;
  if (!read) return;
  systemReading = true;
  const readAt = new Date().toISOString();
  read.then((reading) => {
    systemReading = false;
    if (Object.keys(reading).length === 0) return;
    systemMemory = { readAt, ...reading };
    parentPort.postMessage({ systemReading: systemMemory });
  }, () => { systemReading = false; });
}

function readLoadAvg() {
  if (process.platform !== "darwin" && process.platform !== "linux") return undefined;
  const avg = os.loadavg();
  if (!Array.isArray(avg) || avg.length !== 3) return undefined;
  return [
    Math.round(avg[0] * 100) / 100,
    Math.round(avg[1] * 100) / 100,
    Math.round(avg[2] * 100) / 100,
  ];
}

// Mach base priority thresholds from XNU (osfmk/kern/sched_prim.h).
function macQosOfPriority(priority) {
  if (priority >= 47) return "user-interactive";
  if (priority >= 37) return "user-initiated";
  if (priority >= 31) return "default";
  if (priority >= 20) return "utility";
  if (priority >= 4) return "background";
  return "maintenance";
}

function readMacScheduling(env) {
  return new Promise((resolve) => {
    execFile("/bin/ps", ["-o", "pri=,nice=", "-p", String(process.pid)], { env, timeout: 2000 }, (_error, stdout) => {
      const parts = String(stdout || "").trim().split(/\s+/);
      const reading = {};
      const priority = Number.parseInt(parts[0], 10);
      if (Number.isFinite(priority)) {
        reading.priority = priority;
        reading.qos = macQosOfPriority(priority);
      }
      const nice = Number.parseInt(parts[1], 10);
      if (Number.isFinite(nice)) reading.nice = nice;
      resolve(reading);
    });
  });
}

async function readLinuxScheduling() {
  const reading = {};
  try {
    const stat = await fs.promises.readFile("/proc/self/stat", "utf8");
    const close = stat.lastIndexOf(")");
    if (close >= 0) {
      // After ") ", field 3 is state (index 0); priority is field 18 (index 15), nice is field 19 (index 16).
      const fields = stat.slice(close + 2).trim().split(/\s+/);
      const priority = Number.parseInt(fields[15], 10);
      if (Number.isFinite(priority)) reading.priority = priority;
      const nice = Number.parseInt(fields[16], 10);
      if (Number.isFinite(nice)) reading.nice = nice;
    }
  } catch {}
  return reading;
}

function readScheduling() {
  if (schedulingReading || !record) return;
  const read = process.platform === "darwin" ? readMacScheduling(record.childEnv || {})
    : process.platform === "linux" ? readLinuxScheduling() : null;
  if (!read) return;
  schedulingReading = true;
  read.then((reading) => {
    schedulingReading = false;
    if (Object.keys(reading).length === 0) return;
    processScheduling = reading;
  }, () => { schedulingReading = false; });
}

// What the main thread's heartbeats said about the windows and its speed
// just before a stall, and the speed in the heartbeat that ended it.
function noteContext(line, target) {
  if (target.window) line.window = target.window;
  if (target.step) line.step = { ...target.step };
  if (target.ran && target.ran.length) {
    if (!line.step) line.step = {};
    line.step.ran = target.ran;
  }
  if (lastSleep) line.sleep = { ...lastSleep };
  if (systemMemory) line.system = { ...systemMemory };
  const scheduling = {};
  if (target.loadAvg) scheduling.loadAvg = target.loadAvg;
  if (processScheduling) {
    if (processScheduling.priority !== undefined) scheduling.priority = processScheduling.priority;
    if (processScheduling.nice !== undefined) scheduling.nice = processScheduling.nice;
    if (processScheduling.qos !== undefined) scheduling.qos = processScheduling.qos;
  }
  if (target.cpuShare !== undefined) scheduling.cpuShare = target.cpuShare;
  if (Object.keys(scheduling).length > 0) line.scheduling = scheduling;
  if (target.taskWrites !== undefined) line.taskWrites = target.taskWrites;
  if (target.gc) line.gc = { ...target.gc };
  if (target.memoryBefore && target.memoryAfter) {
    line.paging = {
      majorFaults: Math.max(0, target.memoryAfter.major - target.memoryBefore.major),
      minorFaults: Math.max(0, target.memoryAfter.minor - target.memoryBefore.minor),
      rssBeforeBytes: target.memoryBefore.rss,
      rssAfterBytes: target.memoryAfter.rss,
    };
    line.waits = {
      fileReads: Math.max(0, target.memoryAfter.fsRead - target.memoryBefore.fsRead),
      voluntarySwitches: Math.max(0, target.memoryAfter.voluntary - target.memoryBefore.voluntary),
    };
  }
  if (target.probeBefore !== undefined && fastestProbe !== null) {
    line.speed = { beforeNs: target.probeBefore, fastestNs: fastestProbe };
    if (target.probeAfter !== undefined) line.speed.afterNs = target.probeAfter;
  }
}

// The steps that ran in a stall, added up by name, most time first.
const tenths = (ms) => Math.round(ms * 10) / 10;
function ranOf(runs) {
  const byName = new Map();
  for (const run of runs) {
    const sum = byName.get(run.name) || { name: run.name, runs: 0, ms: 0, cpuMs: 0, triggers: [] };
    sum.runs += 1;
    sum.ms += run.selfMs;
    sum.cpuMs += run.cpuSelfMs;
    if (run.triggers) {
      for (const trigger of run.triggers) {
        if (!sum.triggers.includes(trigger)) sum.triggers.push(trigger);
      }
    }
    byName.set(run.name, sum);
  }
  return [...byName.values()]
    .map((sum) => {
      const entry = { name: sum.name, runs: sum.runs, ms: tenths(sum.ms), cpuMs: tenths(sum.cpuMs) };
      if (sum.triggers.length) entry.triggers = sum.triggers;
      return entry;
    })
    .sort((a, b) => b.ms - a.ms);
}

// Replace an incident's snapshot atomically: a crash keeps either its start
// or its final facts, never half a JSON line. Legacy lines retain their shape.
function persist(line) {
  own(() => {
    const index = line.incidentId ? ids.lastIndexOf(line.incidentId) : -1;
    if (index < 0) {
      lines.push(JSON.stringify(line));
      ids.push(line.incidentId || null);
    } else lines[index] = JSON.stringify(line);
    if (lines.length > record.maxLines) {
      lines = lines.slice(-record.maxLines);
      ids = ids.slice(-record.maxLines);
    }
    try {
      fs.writeFileSync(record.path + ".next", lines.join("\n") + "\n", { mode: 0o600 });
      fs.renameSync(record.path + ".next", record.path);
    } catch {}
  });
}

// The pass record is written off this thread's timer, in turn, so a large
// file never holds the watch long enough to look like the computer slept.
function writePass(pass) {
  const line = { at: pass.at, steps: pass.steps };
  if (pass.tallied && pass.tallied.length) line.tallied = pass.tallied;
  if (record.build) line.build = record.build;
  passWriting = passWriting.then(async () => {
    if (passLines === null) {
      try {
        passLines = (await fs.promises.readFile(record.passPath, "utf8")).split("\n").filter(Boolean);
      } catch {
        passLines = [];
      }
    }
    passLines.push(JSON.stringify(line));
    passLines = passLines.slice(-record.passMaxLines);
    try {
      await fs.promises.writeFile(record.passPath + ".next", passLines.join("\n") + "\n", { mode: 0o600 });
      await fs.promises.rename(record.passPath + ".next", record.passPath);
    } catch {}
  });
}

function write(done) {
  if (done.written) return;
  done.written = true;
  clearTimeout(done.timer);
  if (capturing === done) capturing = null;
  const wallMsExact = Math.max(0, done.endedAt - done.startedAt);
  const cpuMsExact = Math.max(0, (cpuOf(done.cpuAfter) - cpuOf(done.cpuBefore)) / 1000);
  const wallMs = Math.round(wallMsExact);
  const cpuMs = Math.round(cpuMsExact);
  done.cpuShare = wallMsExact > 0 ? Math.round((Math.min(cpuMsExact, wallMsExact) / wallMsExact) * 1000) / 1000 : 0;
  const late = done.readAt !== undefined && done.readAt >= done.endedAt;
  const uncertain = cpuMs * 2 < wallMs ? "waited" : late ? "late" : undefined;
  const line = { incidentId: done.incidentId, status: "completed", at: done.at,
    completedAt: done.completedAt, wallMs, cpuMs, frames: done.frames || [] };
  if (record.build) line.build = record.build;
  if (done.captureRequestedAt !== undefined) line.captureRequestedAt = new Date(done.captureRequestedAt).toISOString();
  if (done.capturedAt !== undefined) line.capturedAt = new Date(done.capturedAt).toISOString();
  if (uncertain) line.uncertain = uncertain;
  noteContext(line, done);
  persist(line);
  parentPort.postMessage(line);
}

function persistStarted(target) {
  const line = { incidentId: target.incidentId, status: "started", at: target.at };
  if (record.build) line.build = record.build;
  if (target.captureRequestedAt !== undefined) line.captureRequestedAt = new Date(target.captureRequestedAt).toISOString();
  if (target.capturedAt !== undefined) line.capturedAt = new Date(target.capturedAt).toISOString();
  noteContext(line, target);
  persist(line);
}

// Asks for the call path and leaves the start's write to the caller, after
// the request: a rewrite of a large record takes milliseconds, and a stall
// just past the line can end within them.
function capture(target) {
  if (capturing || !enabled) return;
  capturing = target;
  target.captureRequestedAt = Date.now();
  session.post("Runtime.evaluate", { expression: READ_CALL_PATH, returnByValue: true, silent: true }, (error, answer) => {
    // An answer after the line was written without names is not this one's.
    if (capturing !== target) return;
    capturing = null;
    const read = !error && answer && !answer.exceptionDetails && answer.result ? answer.result.value : undefined;
    if (!read || !Array.isArray(read.frames) || typeof read.at !== "string") {
      if (target.endedAt !== undefined) write(target);
      return;
    }
    target.capturedAt = Date.now();
    target.frames = read.frames;
    target.readAt = msOf(BigInt(read.at));
    if (target.endedAt === undefined) persistStarted(target);
    else write(target);
  });
}

// Ends a stall at the heartbeat that ended it, whose stamp is at.
function end(done, at, message, probe) {
  done.endedAt = at;
  done.cpuAfter = message.cpu;
  // The collections the main thread ran since its heartbeat before the stall.
  if (message.gc) done.gc = message.gc;
  done.ran = ranOf(ranSinceBeat);
  done.memoryAfter = memoryNow();
  if (typeof message.taskWrites === "number" && done.taskWritesBefore !== undefined) {
    done.taskWrites = Math.max(0, message.taskWrites - done.taskWritesBefore);
  }
  if (probe !== null) done.probeAfter = probe;
  done.completedAt = new Date().toISOString();
  if (done.frames || capturing !== done) write(done);
  else done.timer = setTimeout(() => write(done), lateMs);
}

parentPort.on("message", (message) => {
  const now = monoNow();
  look(now);
  if (message.record) {
    record = message.record;
    own(() => {
      try {
        lines = fs.readFileSync(record.path, "utf8").split("\n").filter(Boolean);
      } catch {}
      const kept = lines.map((text) => {
        try { return JSON.parse(text); } catch { return null; }
      });
      ids = kept.map((line) => (line && typeof line.incidentId === "string" ? line.incidentId : null));
      // A previous process never reported recovery. The observation is now,
      // not an invented stall end, duration, CPU reading or call path.
      for (const line of kept) {
        if (!line || line.status !== "started" || typeof line.incidentId !== "string") continue;
        const interrupted = { ...line, status: "interrupted", interruptedAt: new Date().toISOString() };
        persist(interrupted);
        parentPort.postMessage(interrupted);
      }
    });
    parentPort.postMessage({ recovered: true });
    // Defer initial subprocess reads so the queued first heartbeat captures baseline RSS before uv_spawn.
    setImmediate(() => {
      readSystem();
      readScheduling();
    });
    setInterval(() => { readSystem(); readScheduling(); }, systemMs);
    return;
  }
  // A step mark or a finished pass is not a heartbeat.
  if (message.steps) {
    stepMark = message.steps;
    if (message.ran) ranSinceBeat.push(message.ran);
    return;
  }
  if (message.pass) {
    if (record && record.passPath) writePass(message.pass);
    return;
  }
  const at = msOf(message.at);
  const probe = typeof message.probeNs === "number" ? Math.round(message.probeNs) : null;
  const taskWrites = typeof message.taskWrites === "number" ? message.taskWrites : null;
  if (probe !== null && (fastestProbe === null || probe < fastestProbe)) fastestProbe = probe;
  if (stall && at <= stall.startedAt) {
    // A heartbeat from before the stall, handled only now: the readings
    // before the stall are its.
    stall.cpuBefore = message.cpu;
    if (probe !== null) stall.probeBefore = probe;
    if (taskWrites !== null) stall.taskWritesBefore = taskWrites;
  } else if (stall) {
    const done = stall;
    stall = null;
    end(done, at, message, probe);
  } else if (record && beatCpu !== null && at - Math.max(beatAt, pausedAt) >= record.thresholdMs) {
    // A gap the watchdog did not see while it lasted, being busy or looking
    // just before the line: complete at once, with what stood as it began.
    const startedAt = Math.max(beatAt, pausedAt);
    const done = { incidentId: randomUUID(), at: wallAt(startedAt), startedAt, cpuBefore: beatCpu };
    if (windowState) done.window = windowState;
    if (beatProbe !== null) done.probeBefore = beatProbe;
    if (beatTaskWrites !== null) done.taskWritesBefore = beatTaskWrites;
    if (beatMemory) done.memoryBefore = beatMemory;
    const loadAvg = readLoadAvg();
    if (loadAvg) done.loadAvg = loadAvg;
    const step = stepOf(beatStep);
    if (step) done.step = step;
    end(done, at, message, probe);
  }
  if (message.window) windowState = message.window;
  beatAt = at;
  beatCpu = message.cpu;
  beatProbe = probe;
  if (taskWrites !== null) beatTaskWrites = taskWrites;
  beatMemory = memoryNow();
  beatStep = stepMark;
  ranSinceBeat = [];
});

// Looks at least every watchMs, and again the moment the main thread's
// silence would reach the line.
function watch() {
  const now = monoNow();
  const wall = Date.now();
  const asleepMs = wall - tickWall - (now - tickAt);
  if (record !== null && asleepMs >= record.thresholdMs) {
    lastSleep = { wokeAt: new Date(wall).toISOString(), sleptMs: Math.round(asleepMs) };
  }
  tickAt = now;
  tickWall = wall;
  look(now);
  let next = watchMs;
  if (record !== null && !stall && beatCpu !== null) {
    const since = Math.max(heard(), pausedAt);
    const silentMs = now - since;
    if (silentMs >= record.thresholdMs) begin(since);
    else next = Math.min(watchMs, Math.ceil(record.thresholdMs - silentMs));
  }
  setTimeout(watch, next);
}

function begin(since) {
  stall = { incidentId: randomUUID(), at: wallAt(since), startedAt: since, cpuBefore: beatCpu };
  if (windowState) stall.window = windowState;
  if (beatProbe !== null) stall.probeBefore = beatProbe;
  if (beatTaskWrites !== null) stall.taskWritesBefore = beatTaskWrites;
  if (beatMemory) stall.memoryBefore = beatMemory;
  const loadAvg = readLoadAvg();
  if (loadAvg) stall.loadAvg = loadAvg;
  const step = stepOf(stepMark);
  if (step) stall.step = step;
  // The start's write follows the request in this same turn, before any
  // answer or heartbeat can be handled: native waits may never answer the
  // request, and the whole process may end before another heartbeat.
  capture(stall);
  persistStarted(stall);
  readSystem();
  readScheduling();
}

setTimeout(watch, watchMs);
`;

/** The watchdog the main entry armed, until a recorder takes it. */
let armed: Worker | undefined;

/**
 * Starts the watchdog. `wait` waits until it has connected to the main
 * thread; otherwise it connects while the main thread goes on.
 */
function startWatchdog(wait: boolean): Worker | undefined {
  const state = new Int32Array(new SharedArrayBuffer(4));
  let worker: Worker;
  try {
    worker = new Worker(WATCHDOG_SOURCE, {
      eval: true,
      workerData: {
        watchMs: WATCH_MS,
        lateMs: LATE_NAMES_MS,
        systemMs: SYSTEM_READING_MS,
        armed: state,
      },
    });
  } catch {
    return undefined;
  }
  worker.unref();
  // A watchdog that fails before a recorder takes it is not handed over.
  worker.on("error", () => {
    if (armed === worker) armed = undefined;
  });
  if (wait) Atomics.wait(state, 0, 0, ARMING_WAIT_MS);
  return worker;
}

/**
 * Arms the watchdog for the recorder this process will start, before the
 * app's own code loads (src/main/index.ts), so the recorder that takes it
 * names a stall from its first moment. Reading a call path reads no
 * script, so the code loaded after arming costs it nothing. It watches
 * nothing until the recorder starts.
 */
export function armWatchdog(): void {
  armed ??= startWatchdog(true);
}

/**
 * The watchdog for a recorder that starts now: the one armed before the
 * app's code loaded, handed over once, or, where nothing armed one, such as
 * a core run in plain Node, one started here that connects while the
 * recorder already watches.
 */
export function takeWatchdog(): Worker | undefined {
  const worker = armed ?? startWatchdog(false);
  armed = undefined;
  return worker;
}
