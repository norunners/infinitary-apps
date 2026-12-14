import { describe, expect, it } from "vitest";
import {
  groupsFromJobs,
  imagesFromSystemInformation,
  vmmemWslResidentBytes,
  type WindowsImage,
} from "./windowsProcesses";

// Windows has no process groups, so a program's group is the smallest job the
// app made that holds it (INF-4253). Numbers are shaped like the Windows live
// proof's: a crewmate shell 15884 led a job, and a heavy run it started, led by
// 16020, leads a job made later inside it, which also holds the run's 16100.
describe("each Windows program's group from the app's jobs", () => {
  it("puts a heavy run's programs in the run's job, inside its shell's", () => {
    const groups = groupsFromJobs(
      new Map([
        [15884, [15884, 16020, 16100]],
        [16020, [16020, 16100]],
      ]),
    );
    expect(Object.fromEntries(groups)).toEqual({ 15884: 15884, 16020: 16020, 16100: 16020 });
  });

  it("gives the later job a tie, once the shell that led the outer one has ended", () => {
    // The shell ended and the jobs now list the same programs; the run's job,
    // made later, is the inner one, so the run's line still finds its group.
    const groups = groupsFromJobs(
      new Map([
        [15884, [16020, 16100]],
        [16020, [16020, 16100]],
      ]),
    );
    expect(Object.fromEntries(groups)).toEqual({ 16020: 16020, 16100: 16020 });
  });
});

/**
 * Outside request #698: the WSL 2 machine is the one program named vmmemWSL in
 * the system's table. Rows follow SYSTEM_PROCESS_INFORMATION's x64 layout
 * (0x100 bytes, ImageName at 0x38, pid at 0x50, working set at 0x90), each name
 * after its row as the system writes it; numbers are the hosted Windows lab's.
 */
const ROW = 0x100;
const BASE = 0x1_f000_0000n;

function table(rows: { pid: number; name: string; resident: number; pointer?: bigint }[]): Buffer {
  const names = rows.map((row) => Buffer.from(row.name, "utf16le"));
  const sizes = names.map((name) => ROW + Math.ceil(name.length / 8) * 8);
  const buffer = Buffer.alloc(sizes.reduce((sum, size) => sum + size, 0));
  let offset = 0;
  rows.forEach((row, index) => {
    const name = names[index] ?? Buffer.alloc(0);
    const size = sizes[index] ?? ROW;
    buffer.writeUInt32LE(index === rows.length - 1 ? 0 : size, offset);
    buffer.writeUInt16LE(name.length, offset + 0x38);
    buffer.writeUInt16LE(name.length, offset + 0x3a);
    buffer.writeBigUInt64LE(row.pointer ?? BASE + BigInt(offset + ROW), offset + 0x40);
    buffer.writeBigUInt64LE(BigInt(row.pid), offset + 0x50);
    buffer.writeBigUInt64LE(BigInt(row.resident), offset + 0x90);
    name.copy(buffer, offset + ROW);
    offset += size;
  });
  return buffer;
}

const VMMEM_WSL = { pid: 7756, name: "vmmemWSL", resident: 8_114_165_350 };
const NODE = { pid: 2004, name: "node.exe", resident: 65_498_726 };

describe("each Windows program's image name from the system's table (#698)", () => {
  it("reads each name through its pointer into the same buffer", () => {
    expect(imagesFromSystemInformation(table([VMMEM_WSL, NODE]), BASE)).toEqual<WindowsImage[]>([
      { pid: 7756, name: "vmmemWSL", residentBytes: 8_114_165_350 },
      { pid: 2004, name: "node.exe", residentBytes: 65_498_726 },
    ]);
  });

  it("skips a name whose pointer lands outside the buffer", () => {
    const outside = { ...NODE, pointer: BASE - 0x1000n };
    expect(imagesFromSystemInformation(table([VMMEM_WSL, outside]), BASE)).toEqual([
      { pid: 7756, name: "vmmemWSL", residentBytes: 8_114_165_350 },
    ]);
  });

  it("finds the one vmmemWSL, and no figure for none, two, or the older shared vmmem", () => {
    const one = imagesFromSystemInformation(table([VMMEM_WSL, NODE]), BASE) ?? [];
    expect(vmmemWslResidentBytes(one)).toBe(8_114_165_350);
    const two = imagesFromSystemInformation(
      table([VMMEM_WSL, { ...VMMEM_WSL, pid: 9120 }, NODE]),
      BASE,
    );
    expect(vmmemWslResidentBytes(two ?? [])).toBeUndefined();
    const inbox = imagesFromSystemInformation(table([{ ...VMMEM_WSL, name: "vmmem" }]), BASE);
    expect(vmmemWslResidentBytes(inbox ?? [])).toBeUndefined();
    expect(
      vmmemWslResidentBytes(
        [NODE].map(({ resident, ...row }) => ({ ...row, residentBytes: resident })),
      ),
    ).toBeUndefined();
  });
});
