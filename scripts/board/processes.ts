import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import koffi from "koffi";

/**
 * What macOS says about each of the app's processes, for the scoreboard's
 * reading at rest (docs/testing.md, "The local scoreboard"), read from the
 * kernel's own record of the process (`proc_pid_rusage`), which needs no
 * root for this account's own processes: its physical footprint, the number
 * Activity Monitor shows as Memory; its processor time so far; and its
 * wakeups so far. `top`'s IDLEW column reads 0 for every Electron process,
 * so it is not used. Times and wakeups are totals since the process
 * started, so a stretch's reading is the difference of two snapshots.
 */

const libSystem = koffi.load("/usr/lib/libSystem.B.dylib");
const procPidRusage = libSystem.func(
  "int proc_pid_rusage(int pid, int flavor, _Out_ uint8_t *buffer)",
);
const procPidPath = libSystem.func(
  "int proc_pidpath(int pid, _Out_ uint8_t *buffer, uint32_t size)",
);
koffi.struct("mach_timebase_info", { numer: "uint32", denom: "uint32" });
const machTimebaseInfo = libSystem.func("int mach_timebase_info(_Out_ mach_timebase_info *info)");
/** `rusage_info_v2`'s flavor, and its fields' byte offsets (`<sys/resource.h>`). */
const RUSAGE_INFO_V2 = 2;
const USER_TIME = 16;
const SYSTEM_TIME = 24;
const INTERRUPT_WAKEUPS = 40;
const PHYS_FOOTPRINT = 72;
/** The processor times are in the machine's own ticks; this many nanoseconds each. */
const NANOSECONDS_PER_TICK = (() => {
  const info = { numer: 0, denom: 0 };
  machTimebaseInfo(info);
  return info.numer / info.denom;
})();

export type ProcessRow = { pid: number; ppid: number; command: string };

export type Snapshot = {
  at: number;
  rows: Map<number, { footprintBytes: number; cpuSeconds: number; wakeups: number }>;
};

export type ProcessReading = {
  role: string;
  pid: number;
  footprintMB: number;
  cpuPercent: number;
  wakeupsPerSecond: number;
};

export function processTable(): ProcessRow[] {
  const out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? "" }));
}

/** Each root and every process under it, roots first. */
export function treeOf(roots: readonly number[], table: readonly ProcessRow[]): ProcessRow[] {
  const byParent = new Map<number, ProcessRow[]>();
  for (const row of table) byParent.set(row.ppid, [...(byParent.get(row.ppid) ?? []), row]);
  const found: ProcessRow[] = [];
  const seen = new Set<number>();
  const visit = (row: ProcessRow) => {
    if (seen.has(row.pid)) return;
    seen.add(row.pid);
    found.push(row);
    for (const child of byParent.get(row.pid) ?? []) visit(child);
  };
  for (const pid of roots) {
    const row = table.find((candidate) => candidate.pid === pid);
    if (row) visit(row);
  }
  return found;
}

/**
 * A process's part in words: its Chromium process type, or else its
 * program's name, never a path or its arguments, so the printed reading
 * carries nothing of this computer's folders.
 */
export function roleOf(row: ProcessRow): string {
  const type = /--type=([\w-]+)/.exec(row.command)?.[1];
  const utility = /--utility-sub-type=([\w.]+)/.exec(row.command)?.[1];
  if (type === "utility" && utility) return `${type} ${utility.split(".").at(-1)}`;
  if (type) return type;
  const path = Buffer.alloc(4096);
  const length = procPidPath(row.pid, path, path.length);
  return length > 0 ? basename(path.subarray(0, length).toString("utf8")) : "unknown";
}

export function snapshot(pids: readonly number[]): Snapshot {
  const at = performance.now();
  const rows: Snapshot["rows"] = new Map();
  for (const pid of pids) {
    const info = Buffer.alloc(512);
    if (procPidRusage(pid, RUSAGE_INFO_V2, info) !== 0) continue;
    const field = (offset: number) => Number(info.readBigUInt64LE(offset));
    rows.set(pid, {
      footprintBytes: field(PHYS_FOOTPRINT),
      cpuSeconds: ((field(USER_TIME) + field(SYSTEM_TIME)) * NANOSECONDS_PER_TICK) / 1e9,
      wakeups: field(INTERRUPT_WAKEUPS),
    });
  }
  return { at, rows };
}

/**
 * Each process present in both snapshots: its footprint at the end, and its
 * processor time and idle wakeups across the stretch between them.
 */
export function readingBetween(
  before: Snapshot,
  after: Snapshot,
  processes: readonly ProcessRow[],
  roles: ReadonlyMap<number, string>,
): ProcessReading[] {
  const seconds = (after.at - before.at) / 1000;
  return processes.flatMap((process) => {
    const start = before.rows.get(process.pid);
    const end = after.rows.get(process.pid);
    if (!start || !end) return [];
    return [
      {
        role: roles.get(process.pid) ?? roleOf(process),
        pid: process.pid,
        footprintMB: Math.round(end.footprintBytes / 1024 ** 2),
        cpuPercent: round2(((end.cpuSeconds - start.cpuSeconds) / seconds) * 100),
        wakeupsPerSecond: round2((end.wakeups - start.wakeups) / seconds),
      },
    ];
  });
}

export function totalOf(readings: readonly ProcessReading[]) {
  return {
    processes: readings.length,
    footprintMB: readings.reduce((sum, reading) => sum + reading.footprintMB, 0),
    cpuPercent: round2(readings.reduce((sum, reading) => sum + reading.cpuPercent, 0)),
    wakeupsPerSecond: round2(readings.reduce((sum, reading) => sum + reading.wakeupsPerSecond, 0)),
  };
}

export const round2 = (value: number) => Math.round(value * 100) / 100;
