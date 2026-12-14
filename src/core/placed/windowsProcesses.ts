import { basename } from "node:path";
import koffi from "koffi";
import type { ProcessReading } from "./processResources";

/**
 * What Windows lists of its programs, read from the system itself rather
 * than from a program the app starts (docs/heavy-runs.md, "On Windows"):
 * each program's number, parent, birth, processor time and resident memory
 * (`NtQuerySystemInformation`), which program holds the client end of a
 * loopback connection (`GetExtendedTcpTable`), each program's working folder
 * and program file, and the Windows job objects the app makes in place of
 * the process groups a Mac or Linux shell starts (`WindowsJobs`). Only
 * numbers, times, folders and program file paths are read; no argument or
 * environment of any program is read into the app.
 *
 * Every layout here is the 64-bit one: the app runs on Intel and AMD PCs only.
 */

/** A FILETIME counts 100 ns ticks from 1601; the epoch is this many ms later. */
const FILETIME_EPOCH_MS = 11_644_473_600_000n;
const TICKS_PER_MS = 10_000n;

/** `SystemProcessInformation`, and the answer for a buffer too small for it. */
const SYSTEM_PROCESS_INFORMATION = 5;
const STATUS_INFO_LENGTH_MISMATCH = -1073741820;
/** `SYSTEM_PROCESS_INFORMATION`'s fields on 64-bit Windows. */
const SPI = {
  next: 0x00,
  createTime: 0x20,
  userTime: 0x28,
  kernelTime: 0x30,
  /** `UNICODE_STRING ImageName`: length in bytes, then its buffer pointer at 0x40. */
  imageLength: 0x38,
  imageBuffer: 0x40,
  pid: 0x50,
  parent: 0x58,
  workingSet: 0x90,
} as const;
/** An image name longer than this is not a program name this reading trusts. */
const IMAGE_NAME_BYTES = 1024;

/** `AF_INET`, `TCP_TABLE_OWNER_PID_CONNECTIONS` and `MIB_TCP_STATE_ESTAB`. */
const AF_INET = 2;
const TCP_TABLE_OWNER_PID_CONNECTIONS = 4;
const TCP_ESTABLISHED = 5;
const NO_ERROR = 0;
const ERROR_INSUFFICIENT_BUFFER = 122;
/** One `MIB_TCPROW_OWNER_PID`: state, local address and port, remote address and port, owner. */
const TCP_ROW_BYTES = 24;

const PROCESS_TERMINATE = 0x0001;
const PROCESS_VM_READ = 0x0010;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_SUSPEND_RESUME = 0x0800;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
/** `JOB_OBJECT_TERMINATE`, so a task can cancel its own run's job. */
const JOB_OBJECT_TERMINATE = 0x0008;
/** `JOB_OBJECT_QUERY | JOB_OBJECT_ASSIGN_PROCESS | JOB_OBJECT_SET_ATTRIBUTES | JOB_OBJECT_TERMINATE`. */
const JOB_ACCESS = 0x0004 | 0x0001 | 0x0010 | JOB_OBJECT_TERMINATE;
/** A cancelled run's programs exit as a shell program ended by SIGTERM reports: 128 + 15. */
const CANCELLED_EXIT = 143;
/** `JobObjectBasicProcessIdList`. */
const JOB_PROCESS_IDS = 3;
/** `PROCESS_BASIC_INFORMATION`'s size and its `PebBaseAddress`. */
const BASIC_INFORMATION_BYTES = 48;
const PEB_BASE = 8;
/** The PEB's `ProcessParameters`, and their `CurrentDirectory.DosPath`. */
const PEB_PARAMETERS = 0x20;
const PARAMETERS_CURRENT_DIRECTORY = 0x38;
/** The longest path `QueryFullProcessImageNameW` and a working folder can hold, in characters. */
const PATH_CHARACTERS = 32_768;

/** A Windows birth stamp: its 100 ns ticks since 1601, which the system never repeats for a number. */
export function windowsBirth(createTime: bigint): string {
  return `win:${createTime}`;
}

/**
 * The programs in a `SystemProcessInformation` answer, one row each. A
 * program's parent is the number it was started by, which Windows never
 * changes: once that parent ends, the number can name a later program, so a
 * parent born after its child, or no longer listed, is no parent (0), and
 * walking up from a program stops there, as it stops at the first process
 * on a Mac. The system idle process (0) is no program.
 */
export function processesFromSystemInformation(buffer: Buffer): ProcessReading[] | null {
  const rows: (ProcessReading & { created: bigint })[] = [];
  for (let offset = 0; offset + SPI.workingSet + 8 <= buffer.length; ) {
    const pid = Number(buffer.readBigUInt64LE(offset + SPI.pid));
    const created = buffer.readBigInt64LE(offset + SPI.createTime);
    if (pid > 0) {
      const cpu =
        buffer.readBigInt64LE(offset + SPI.userTime) +
        buffer.readBigInt64LE(offset + SPI.kernelTime);
      const row = {
        pid,
        parent: Number(buffer.readBigUInt64LE(offset + SPI.parent)),
        group: 0,
        started: windowsBirth(created),
        cpuMs: Number(cpu) / Number(TICKS_PER_MS),
        residentBytes: Number(buffer.readBigUInt64LE(offset + SPI.workingSet)),
        created,
        ...(created > 0n ? { bornMs: Number(created / TICKS_PER_MS - FILETIME_EPOCH_MS) } : {}),
      };
      if (!Number.isSafeInteger(row.pid) || !Number.isSafeInteger(row.residentBytes)) return null;
      rows.push(row);
    }
    const next = buffer.readUInt32LE(offset + SPI.next);
    if (next === 0) break;
    offset += next;
  }
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  return rows.length
    ? rows.map(({ created, ...row }) => {
        const parent = byPid.get(row.parent);
        return !parent || parent.pid === row.pid || parent.created > created
          ? { ...row, parent: 0 }
          : row;
      })
    : null;
}

/** One program's image name and working set, from the same system table. */
export type WindowsImage = { pid: number; name: string; residentBytes: number };

/**
 * Image names in a `SystemProcessInformation` answer. Each name's pointer is into
 * this same buffer, so its offset is the pointer minus `base`, the buffer's address.
 * A name that does not land in the buffer is skipped. Null when a number is not a
 * safe integer, as the process table is.
 */
export function imagesFromSystemInformation(buffer: Buffer, base: bigint): WindowsImage[] | null {
  const rows: WindowsImage[] = [];
  for (let offset = 0; offset + SPI.workingSet + 8 <= buffer.length; ) {
    const pid = Number(buffer.readBigUInt64LE(offset + SPI.pid));
    if (pid > 0) {
      const residentBytes = Number(buffer.readBigUInt64LE(offset + SPI.workingSet));
      if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(residentBytes)) return null;
      const name = imageNameAt(buffer, offset, base);
      if (name) rows.push({ pid, name, residentBytes });
    }
    const next = buffer.readUInt32LE(offset + SPI.next);
    if (next === 0) break;
    offset += next;
  }
  return rows;
}

/** The image name at one row, or nothing when its pointer does not land in this buffer. */
function imageNameAt(buffer: Buffer, offset: number, base: bigint): string | null {
  const length = buffer.readUInt16LE(offset + SPI.imageLength);
  if (length === 0 || length % 2 !== 0 || length > IMAGE_NAME_BYTES) return null;
  const pointer = buffer.readBigUInt64LE(offset + SPI.imageBuffer);
  if (pointer < base) return null;
  const nameOffset = Number(pointer - base);
  if (!Number.isSafeInteger(nameOffset) || nameOffset < 0 || nameOffset + length > buffer.length)
    return null;
  const name = buffer.toString("utf16le", nameOffset, nameOffset + length).replace(/\0/g, "");
  return name.length > 0 ? name : null;
}

/** The WSL 2 machine's program, not the older inbox WSL's shared `vmmem`. */
export function isVmmemWsl(name: string): boolean {
  return name.replace(/\.exe$/i, "").toLowerCase() === "vmmemwsl";
}

/**
 * Working set of the one `vmmemWSL` program. None or more than one, such as another
 * account's machine, is no figure: the reading cannot tell which machine it would read.
 */
export function vmmemWslResidentBytes(images: readonly WindowsImage[]): number | undefined {
  const matches = images.filter((row) => isVmmemWsl(row.name));
  return matches.length === 1 ? matches[0]?.residentBytes : undefined;
}

/** A loopback connection's two ends, by port: the caller's and the app's own. */
export type LoopbackPorts = { clientPort: number; serverPort: number };

/**
 * The programs holding the client end of a loopback connection, from a
 * `TCP_TABLE_OWNER_PID_CONNECTIONS` table: each row's state, its local and
 * remote IPv4 address and port (in network order) and the program that owns it.
 */
export function loopbackOwnersFromTcpTable(buffer: Buffer, ends: LoopbackPorts): number[] {
  if (buffer.length < 4) return [];
  const count = buffer.readUInt32LE(0);
  const owners = new Set<number>();
  const port = (offset: number) => buffer.readUInt16BE(offset);
  const loopback = (offset: number) =>
    buffer[offset] === 127 &&
    buffer[offset + 1] === 0 &&
    buffer[offset + 2] === 0 &&
    buffer[offset + 3] === 1;
  for (let index = 0; index < count; index++) {
    const row = 4 + index * TCP_ROW_BYTES;
    if (row + TCP_ROW_BYTES > buffer.length) break;
    if (
      buffer.readUInt32LE(row) === TCP_ESTABLISHED &&
      loopback(row + 4) &&
      port(row + 8) === ends.clientPort &&
      loopback(row + 12) &&
      port(row + 16) === ends.serverPort
    ) {
      const pid = buffer.readUInt32LE(row + 20);
      if (pid > 0) owners.add(pid);
    }
  }
  return [...owners];
}

/**
 * Each program's group from the jobs the app keeps (`lists`, each job's
 * leader with the programs in it). A job made inside another job lists in
 * both, so a program's group is the smallest job that lists it, as a
 * program in a heavy run inside a crewmate's shell is in the run's group;
 * of two jobs that list the same programs, the one made later (later in
 * `lists`) is the inner one. A program in none of them is in no group (0).
 */
export function groupsFromJobs(lists: ReadonlyMap<number, readonly number[]>): Map<number, number> {
  const groups = new Map<number, { leader: number; size: number }>();
  for (const [leader, pids] of lists)
    for (const pid of pids) {
      const before = groups.get(pid);
      if (!before || pids.length <= before.size) groups.set(pid, { leader, size: pids.length });
    }
  return new Map([...groups].map(([pid, { leader }]) => [pid, leader]));
}

/** The process numbers in a `JOBOBJECT_BASIC_PROCESS_ID_LIST`, or null when it did not fit. */
export function jobProcessIds(buffer: Buffer): number[] | null {
  const assigned = buffer.readUInt32LE(0);
  const listed = buffer.readUInt32LE(4);
  if (listed < assigned || 8 + listed * 8 > buffer.length) return null;
  return Array.from({ length: listed }, (_, index) =>
    Number(buffer.readBigUInt64LE(8 + index * 8)),
  );
}

/** The job's name: its leader's number and birth, so a later program with that number gets its own. */
export function jobName(pid: number, started: string): string {
  return `Local\\Infinitary-group-${pid}-${started.replace(/^win:/, "")}`;
}

type Handle = unknown;
type Native = {
  querySystem: (kind: number, buffer: Buffer, size: number, needed: number[]) => number;
  tcpTable: (
    buffer: Buffer | null,
    size: number[],
    order: number,
    family: number,
    kind: number,
    reserved: number,
  ) => number;
  openProcess: (access: number, inherit: number, pid: number) => Handle;
  queryProcess: (
    process: Handle,
    kind: number,
    buffer: Buffer,
    size: number,
    returned: number[],
  ) => number;
  readMemory: (
    process: Handle,
    address: bigint,
    buffer: Buffer,
    size: number,
    read: number[],
  ) => number;
  imageName: (process: Handle, flags: number, buffer: Buffer, size: number[]) => number;
  processTimes: (
    process: Handle,
    created: Buffer,
    exited: Buffer,
    kernel: Buffer,
    user: Buffer,
  ) => number;
  closeHandle: (handle: Handle) => number;
  currentProcess: () => Handle;
  resumeProcess: (process: Handle) => number;
  createJob: (attributes: null, name: string) => Handle;
  openJob: (access: number, inherit: number, name: string) => Handle;
  assign: (job: Handle, process: Handle) => number;
  queryJob: (job: Handle, kind: number, info: Buffer, size: number, returned: number[]) => number;
  terminateJob: (job: Handle, exitCode: number) => number;
  terminateProcess: (process: Handle, exitCode: number) => number;
};

let native: Native | undefined;

/** The system's own functions, loaded once and only on Windows. */
function system(): Native {
  if (native) return native;
  const ntdll = koffi.load("ntdll.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const iphlpapi = koffi.load("iphlpapi.dll");
  native = {
    querySystem: ntdll.func(
      "int32_t __stdcall NtQuerySystemInformation(int32_t kind, _Out_ void *buffer, uint32_t size, _Out_ uint32_t *needed)",
    ),
    queryProcess: ntdll.func(
      "int32_t __stdcall NtQueryInformationProcess(void *process, int32_t kind, _Out_ void *buffer, uint32_t size, _Out_ uint32_t *returned)",
    ),
    tcpTable: iphlpapi.func(
      "uint32_t __stdcall GetExtendedTcpTable(_Out_ void *table, _Inout_ uint32_t *size, int32_t order, uint32_t family, int32_t kind, uint32_t reserved)",
    ),
    openProcess: kernel32.func(
      "void * __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)",
    ),
    readMemory: kernel32.func(
      "int32_t __stdcall ReadProcessMemory(void *process, uint64_t address, _Out_ void *buffer, uint64_t size, _Out_ uint64_t *read)",
    ),
    imageName: kernel32.func(
      "int32_t __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, _Out_ void *buffer, _Inout_ uint32_t *size)",
    ),
    processTimes: kernel32.func(
      "int32_t __stdcall GetProcessTimes(void *process, _Out_ void *created, _Out_ void *exited, _Out_ void *kernel, _Out_ void *user)",
    ),
    closeHandle: kernel32.func("int32_t __stdcall CloseHandle(void *handle)"),
    // i18n-exempt: a native function signature, never shown to a person.
    currentProcess: kernel32.func("void * __stdcall GetCurrentProcess()"),
    // i18n-exempt: a native function signature, never shown to a person.
    resumeProcess: ntdll.func("int32_t __stdcall NtResumeProcess(void *process)"),
    createJob: kernel32.func(
      "void * __stdcall CreateJobObjectW(void *attributes, const char16_t *name)",
    ),
    openJob: kernel32.func(
      "void * __stdcall OpenJobObjectW(uint32_t access, int32_t inherit, const char16_t *name)",
    ),
    assign: kernel32.func("int32_t __stdcall AssignProcessToJobObject(void *job, void *process)"),
    queryJob: kernel32.func(
      "int32_t __stdcall QueryInformationJobObject(void *job, int32_t kind, _Out_ void *info, uint32_t size, _Out_ uint32_t *returned)",
    ),
    // i18n-exempt: a native function signature, never shown to a person.
    terminateJob: kernel32.func(
      "int32_t __stdcall TerminateJobObject(void *job, uint32_t exitCode)",
    ),
    // i18n-exempt: a native function signature, never shown to a person.
    terminateProcess: kernel32.func(
      "int32_t __stdcall TerminateProcess(void *process, uint32_t exitCode)",
    ),
  } as Native;
  return native;
}

/** The system's process-table bytes, or null when it would not give them. Callers parse the same bytes. */
function systemInformationBuffer(): Buffer | null {
  try {
    const { querySystem } = system();
    let size = 512 * 1024;
    for (let attempt = 0; attempt < 8; attempt++) {
      const buffer = Buffer.alloc(size);
      const needed = [0];
      const status = querySystem(SYSTEM_PROCESS_INFORMATION, buffer, size, needed);
      if (status === 0) return buffer.subarray(0, needed[0] || size);
      if (status !== STATUS_INFO_LENGTH_MISMATCH) return null;
      // The table can grow between the two calls; ask with room to spare.
      size = Math.max(size * 2, (needed[0] ?? 0) + 64 * 1024);
    }
    return null;
  } catch {
    return null;
  }
}

/** The whole process table in one answer, or null when the system would not give it. */
export function readWindowsTable(): ProcessReading[] | null {
  const buffer = systemInformationBuffer();
  return buffer ? processesFromSystemInformation(buffer) : null;
}

/** Image names from the same table, or null when the system would not give it. */
export function readWindowsImages(): WindowsImage[] | null {
  const buffer = systemInformationBuffer();
  return buffer ? imagesFromSystemInformation(buffer, koffi.address(buffer)) : null;
}

/** Working set of the one `vmmemWSL`, or nothing when the table lists none or more than one. */
export function readVmmemWslResident(): number | undefined {
  const images = readWindowsImages();
  return images ? vmmemWslResidentBytes(images) : undefined;
}

/** The programs holding the client end of a loopback connection, or null when unreadable. */
export function readWindowsLoopbackOwners(ends: LoopbackPorts): number[] | null {
  try {
    const { tcpTable } = system();
    let size = 64 * 1024;
    for (let attempt = 0; attempt < 8; attempt++) {
      const buffer = Buffer.alloc(size);
      const asked = [size];
      const status = tcpTable(buffer, asked, 0, AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS, 0);
      if (status === NO_ERROR) return loopbackOwnersFromTcpTable(buffer, ends);
      if (status !== ERROR_INSUFFICIENT_BUFFER) return null;
      size = Math.max(size * 2, (asked[0] ?? 0) + 4 * 1024);
    }
    return null;
  } catch {
    return null;
  }
}

function withProcess<T>(pid: number, access: number, read: (process: Handle) => T): T | undefined {
  const { openProcess, closeHandle } = system();
  const process = openProcess(access, 0, pid);
  if (!process) return undefined;
  try {
    return read(process);
  } finally {
    closeHandle(process);
  }
}

function readPointer(process: Handle, address: bigint): bigint | undefined {
  const buffer = Buffer.alloc(8);
  return system().readMemory(process, address, buffer, buffer.length, [0])
    ? buffer.readBigUInt64LE(0)
    : undefined;
}

/**
 * The working folder a program of this account works in, from its own
 * process parameters: the folder it was started in or last changed to.
 * A program of another account, or one that ended, has none.
 */
function workingFolder(process: Handle): string | undefined {
  const { queryProcess, readMemory } = system();
  const basic = Buffer.alloc(BASIC_INFORMATION_BYTES);
  if (queryProcess(process, 0, basic, basic.length, [0]) !== 0) return undefined;
  const peb = basic.readBigUInt64LE(PEB_BASE);
  if (peb === 0n) return undefined;
  const parameters = readPointer(process, peb + BigInt(PEB_PARAMETERS));
  if (!parameters) return undefined;
  // CurrentDirectory.DosPath: its length in bytes, then (aligned) its buffer.
  const text = Buffer.alloc(16);
  if (!readMemory(process, parameters + BigInt(PARAMETERS_CURRENT_DIRECTORY), text, 16, [0]))
    return undefined;
  const length = text.readUInt16LE(0);
  const address = text.readBigUInt64LE(8);
  if (length === 0 || length > PATH_CHARACTERS * 2 || address === 0n) return undefined;
  const path = Buffer.alloc(length);
  if (!readMemory(process, address, path, length, [0])) return undefined;
  return windowsFolder(path.toString("utf16le"));
}

/** A folder as Windows writes it, without the `\\?\` prefix or a trailing separator below its drive. */
export function windowsFolder(path: string): string {
  const plain = path.replace(/^\\\\\?\\/, "");
  return /^[A-Za-z]:\\$/.test(plain) ? plain : plain.replace(/[\\/]+$/, "");
}

function imagePath(process: Handle, buffer: Buffer): string | undefined {
  const size = [PATH_CHARACTERS];
  if (!system().imageName(process, 0, buffer, size)) return undefined;
  return buffer.subarray(0, (size[0] ?? 0) * 2).toString("utf16le");
}

/** What one program of this account works in and runs: its working folder and its program file. */
export type WindowsPlaces = { folder?: string; image?: string };

/**
 * Each program's working folder and, when `image` is asked for, its
 * program file, for those this account may read; a program it may not
 * read, or one that ended, is left out. Serial, one handle at a time, so a
 * large table cannot use up handles.
 */
export function readWindowsPlaces(
  pids: readonly number[],
  { image: withImage }: { image: boolean },
): Map<number, WindowsPlaces> | null {
  try {
    system();
  } catch {
    return null;
  }
  const buffer = Buffer.alloc(PATH_CHARACTERS * 2);
  const places = new Map<number, WindowsPlaces>();
  for (const pid of pids) {
    const read: WindowsPlaces | undefined =
      withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, (process) => {
        const folder = workingFolder(process);
        const image = withImage ? imagePath(process, buffer) : undefined;
        return { ...(folder ? { folder } : {}), ...(image ? { image } : {}) };
      }) ??
      (withImage
        ? withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION, (process) => {
            const image = imagePath(process, buffer);
            return image ? { image } : {};
          })
        : undefined);
    if (read && (read.folder || read.image)) places.set(pid, read);
  }
  return places;
}

/** A program's file name, as its holder's name (`node.exe`). */
export function programName(image: string): string {
  return basename(image.replace(/\\/g, "/"));
}

function birthOf(process: Handle): string | undefined {
  const created = Buffer.alloc(8);
  const ignored = Buffer.alloc(8);
  if (!system().processTimes(process, created, Buffer.alloc(8), ignored, Buffer.alloc(8)))
    return undefined;
  return windowsBirth(created.readBigInt64LE(0));
}

/** This program's own birth, as Windows keeps it, or null where it cannot be read. */
export function ownWindowsBirth(): string | null {
  try {
    return birthOf(system().currentProcess()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether the program under `pid` is still the one born at `birth`: false
 * once another program holds the number, null where Windows would not open
 * it or read its birth, as for a number no program holds any more.
 */
export function windowsRunHolds(pid: number, birth: string): boolean | null {
  try {
    const native = system();
    const process = native.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!process) return null;
    try {
      const born = birthOf(process);
      return born === undefined ? null : born === birth;
    } finally {
      native.closeHandle(process);
    }
  } catch {
    return null;
  }
}

/**
 * Lets a suspended program go on, through a handle to the program whose
 * birth is `birth` (docs/run.md, "When the command does not answer"): the
 * handle holds that one program, so a later one that took its number is
 * never touched. `other` where the number names another program now, or
 * none; `unknown` where Windows would not open it or let it go on.
 */
export function resumeWindowsRun(pid: number, birth: string): "resumed" | "other" | "unknown" {
  try {
    const native = system();
    const process = native.openProcess(
      PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION,
      0,
      pid,
    );
    if (!process) return "unknown";
    try {
      const born = birthOf(process);
      if (born === undefined) return "unknown";
      if (born !== birth) return "other";
      return native.resumeProcess(process) === 0 ? "resumed" : "unknown";
    } finally {
      native.closeHandle(process);
    }
  } catch {
    return "unknown";
  }
}

/**
 * The programs the leader started before it joined its job, and theirs:
 * the app can only put a program in a job once it runs, by which time it
 * may have started one (Git Bash's launcher starts its bash at once).
 */
function joinStarted(job: Handle, leader: number): void {
  const rows = readWindowsTable();
  if (!rows) return;
  const children = new Map<number, number[]>();
  for (const row of rows) children.set(row.parent, [...(children.get(row.parent) ?? []), row.pid]);
  const pending = [...(children.get(leader) ?? [])];
  const seen = new Set<number>([leader]);
  for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
    if (seen.has(pid)) continue;
    seen.add(pid);
    withProcess(pid, PROCESS_SET_QUOTA | PROCESS_TERMINATE, (process) =>
      system().assign(job, process),
    );
    pending.push(...(children.get(pid) ?? []));
  }
}

function jobMembers(job: Handle): number[] | null {
  const { queryJob } = system();
  let room = 64;
  for (let attempt = 0; attempt < 8; attempt++) {
    const buffer = Buffer.alloc(8 + room * 8);
    const answered = queryJob(job, JOB_PROCESS_IDS, buffer, buffer.length, [0]) !== 0;
    const ids = jobProcessIds(buffer);
    if (answered && ids) return ids;
    // Too small a list still says how many programs are in the job; any other failure says nothing.
    if (!answered && buffer.readUInt32LE(0) === 0) return null;
    room = Math.max(room * 2, buffer.readUInt32LE(0) + 16);
  }
  return null;
}

/**
 * The Windows job objects the app makes in place of process groups: one for
 * each crewmate shell, each Claude crewmate's command, each heavy run and
 * each run of the Antigravity allowance read, led by the program the app put in it first. Every program a program in a
 * job starts is in the job too, after the program that started it ends; no
 * program in it may leave, since Git Bash's programs leave every job that
 * lets them. A job is named after its leader's number and birth (`jobName`),
 * so the app finds a heavy run's job again after it restarts (`adopt`). A
 * job sets no limit: nothing in it is slowed, capped or ended for being in
 * it, until the app ends its programs (`end`, `stop`).
 */
export class WindowsJobs {
  private readonly jobs = new Map<number, { handle: Handle; started: string }>();

  /**
   * Make the program lead a job of its own, when it still has the birth the
   * app read (`started`; absent, whatever birth it has): every program it
   * starts from now on is in its group. The answer is the leader's birth,
   * or undefined when the app cannot reach it, it has ended, or a job the app
   * keeps under its number still holds a program.
   */
  lead(pid: number, started?: string): string | undefined {
    const held = this.jobs.get(pid);
    if (held && held.started === started) return started;
    try {
      const { createJob, assign, closeHandle } = system();
      return withProcess(
        pid,
        PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
        (process) => {
          const birth = birthOf(process);
          if (!birth || (started !== undefined && birth !== started)) return undefined;
          if (held?.started === birth) return birth;
          // Windows may give an ended leader's number to a new program while
          // its job still holds a program; that job keeps its group, and the
          // new program leads none.
          if (held && jobMembers(held.handle)?.length !== 0) return undefined;
          const job = createJob(null, jobName(pid, birth));
          if (!job) return undefined;
          // The job sets no rule, not even leaving on request: Git Bash's
          // programs leave every job that allows it, which would let a
          // program a shell left running escape its group.
          if (!assign(job, process)) {
            closeHandle(job);
            return undefined;
          }
          if (held) closeHandle(held.handle);
          // Kept in the order made, which `groupsFromJobs` reads for nesting.
          this.jobs.delete(pid);
          this.jobs.set(pid, { handle: job, started: birth });
          joinStarted(job, pid);
          return birth;
        },
      );
    } catch {
      return undefined;
    }
  }

  /** Find a job the app made before it restarted, while a program is still in it. */
  adopt(pid: number, started: string): boolean {
    if (this.jobs.get(pid)?.started === started) return true;
    try {
      const job = system().openJob(JOB_ACCESS, 0, jobName(pid, started));
      if (!job) return false;
      this.jobs.set(pid, { handle: job, started });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Each kept job's programs, by its leader. A job no program is in any
   * more has ended, and is let go. Null when a job could not be read.
   */
  members(): Map<number, number[]> | null {
    const lists = new Map<number, number[]>();
    try {
      for (const [leader, { handle }] of [...this.jobs]) {
        const pids = jobMembers(handle);
        if (!pids) return null;
        if (pids.length === 0) {
          system().closeHandle(handle);
          this.jobs.delete(leader);
        } else lists.set(leader, pids);
      }
    } catch {
      return null;
    }
    return lists;
  }

  /**
   * End every program still in the job kept under `pid` whose leader had the
   * birth `started`, by force, and let the job go: what a job's leader
   * started is found here even after the leader has ended, where `taskkill
   * /T` no longer reaches it. A job under that number with another birth is
   * another owner's, and is left alone. False when no such job is kept or
   * Windows would not end it; a job it would not end stays kept.
   */
  end(pid: number, started: string): boolean {
    const held = this.jobs.get(pid);
    if (!held || held.started !== started) return false;
    try {
      const { terminateJob, closeHandle } = system();
      if (terminateJob(held.handle, 1) === 0) return false;
      closeHandle(held.handle);
      this.jobs.delete(pid);
      return true;
    } catch {
      return false;
    }
  }

  /** The birth of the program the app made lead the job kept under `pid`. */
  started(pid: number): string | undefined {
    return this.jobs.get(pid)?.started;
  }

  /**
   * Ends the programs in the job kept under `pid`, for a task cancelling its
   * own run: every one but the leader, or with `leaderToo` the whole job. The
   * exit status is the one a terminated shell program reports.
   */
  stop(pid: number, leaderToo: boolean): boolean {
    const held = this.jobs.get(pid);
    if (!held) return false;
    try {
      if (leaderToo) return system().terminateJob(held.handle, CANCELLED_EXIT) !== 0;
      const members = jobMembers(held.handle);
      if (!members) return false;
      for (const member of members)
        if (member !== pid)
          withProcess(member, PROCESS_TERMINATE, (process) =>
            system().terminateProcess(process, CANCELLED_EXIT),
          );
      return true;
    } catch {
      return false;
    }
  }

  exists(pid: number): boolean {
    const held = this.jobs.get(pid);
    if (!held) return false;
    try {
      const pids = jobMembers(held.handle);
      return pids === null || pids.length > 0;
    } catch {
      return true;
    }
  }
}

/** One set of jobs in each app process, read by every process-table reading. */
export const windowsJobs = new WindowsJobs();

export function readWindowsProcesses(jobs: WindowsJobs = windowsJobs): ProcessReading[] | null {
  const lists = jobs.members();
  const rows = readWindowsTable();
  if (!rows || !lists) return null;
  const groups = groupsFromJobs(lists);
  for (const row of rows) {
    row.group = groups.get(row.pid) ?? 0;
    const started = row.group ? jobs.started(row.group) : undefined;
    if (started) row.groupStarted = started;
  }
  return rows;
}
