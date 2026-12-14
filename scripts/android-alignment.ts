import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The Android app's 16 KB page check (docs/android-build.md, "Tailscale"), plain Node with no install.
 *
 *   node scripts/android-alignment.ts <apk>
 *
 * Play requires every native library of an app targeting Android 15 or later to load on a phone with 16 KB pages: each
 * library's ELF LOAD segments aligned to at least 16 KB, and each library stored uncompressed at a 16 KB boundary of
 * the APK. zipalign -c -P 16 checks the second; this reads the first from each library's program headers. It also
 * refuses an APK missing the Tailscale library for any ABI the app ships.
 */

export const PAGE = 16 * 1024;
export const TAILSCALE_LIBRARY = "libinfinitary_tailscale.so";
export const ABIS = ["arm64-v8a", "armeabi-v7a", "x86_64"] as const;
const PT_LOAD = 1;

/** The alignment of each LOAD segment in an ELF file, in its program header order. */
export function loadAlignments(elf: Buffer): number[] {
  if (elf.readUInt32BE(0) !== 0x7f454c46) throw new Error("Not an ELF file.");
  const wide = elf[4] === 2;
  const little = elf[5] === 1;
  const u16 = (at: number) => (little ? elf.readUInt16LE(at) : elf.readUInt16BE(at));
  const u32 = (at: number) => (little ? elf.readUInt32LE(at) : elf.readUInt32BE(at));
  const u64 = (at: number) => Number(little ? elf.readBigUInt64LE(at) : elf.readBigUInt64BE(at));
  const tableAt = wide ? u64(0x20) : u32(0x1c);
  const entrySize = u16(wide ? 0x36 : 0x2a);
  const entries = u16(wide ? 0x38 : 0x2c);
  const alignments: number[] = [];
  for (let index = 0; index < entries; index++) {
    const at = tableAt + index * entrySize;
    if (u32(at) !== PT_LOAD) continue;
    alignments.push(wide ? u64(at + 0x30) : u32(at + 0x1c));
  }
  return alignments;
}

/** What is wrong with the native libraries unpacked from an APK under `lib/<abi>/`: nothing when the list is empty. */
export function alignmentFindings(libRoot: string): { findings: string[]; read: string[] } {
  const findings: string[] = [];
  const read: string[] = [];
  for (const abi of ABIS) {
    if (!existsSync(join(libRoot, abi, TAILSCALE_LIBRARY))) findings.push(`lib/${abi}/${TAILSCALE_LIBRARY} is missing.`);
  }
  const abis = existsSync(libRoot) ? readdirSync(libRoot).sort() : [];
  for (const abi of abis) {
    for (const name of readdirSync(join(libRoot, abi)).filter((each) => each.endsWith(".so")).sort()) {
      const path = `lib/${abi}/${name}`;
      const alignments = loadAlignments(readFileSync(join(libRoot, abi, name)));
      const smallest = Math.min(...alignments);
      read.push(`${path}: ${alignments.length} LOAD segments, smallest alignment ${smallest}`);
      if (alignments.length === 0) findings.push(`${path} has no LOAD segment.`);
      else if (smallest < PAGE) findings.push(`${path} has a LOAD segment aligned to ${smallest}, below ${PAGE}.`);
    }
  }
  return { findings, read };
}

/** The newest build-tools' zipalign, which knows -P from build-tools 35. */
function zipalign(): string {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? "";
  const tools = join(sdk, "build-tools");
  const versions = existsSync(tools)
    ? readdirSync(tools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    : [];
  const newest = versions.at(-1);
  if (!newest) throw new Error("No Android build-tools under ANDROID_HOME; zipalign checks the APK.");
  return join(tools, newest, "zipalign");
}

function main(): void {
  const apk = resolve(process.argv[2] ?? "");
  if (!existsSync(apk)) throw new Error("Usage: node scripts/android-alignment.ts <apk>");
  const work = mkdtempSync(join(tmpdir(), "android-alignment-"));
  try {
    execFileSync("unzip", ["-q", "-o", apk, "lib/*", "-d", work], { stdio: "inherit" });
    const { findings, read } = alignmentFindings(join(work, "lib"));
    for (const line of read) console.log(line);
    try {
      execFileSync(zipalign(), ["-c", "-P", "16", "4", apk], { stdio: "inherit" });
      console.log("zipalign -c -P 16: every uncompressed library starts at a 16 KB boundary.");
    } catch {
      findings.push("zipalign -c -P 16 refused the APK: a native library is not at a 16 KB boundary.");
    }
    if (findings.length > 0) throw new Error(findings.join("\n"));
    console.log("Every native library loads on 16 KB pages.");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "The alignment check failed.");
    process.exitCode = 1;
  }
}
