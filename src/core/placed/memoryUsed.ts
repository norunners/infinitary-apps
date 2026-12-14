import type { ResourceMemory } from "@shared/resources";

/**
 * Bytes of installed memory counted as used, once, by Automatic's rule.
 * A reading with `availableBytes` is Linux or Windows: used is installed
 * memory minus that estimate. A reading with purgeable or file-backed bytes is a Mac.
 * At normal pressure, free, speculative and inactive memory count as free,
 * and so do free, purgeable and file-backed bytes; the larger free part
 * wins, capped at installed memory. Warning or critical pressure counts
 * nothing as free. A Mac reading without pressure, or without inactive and
 * speculative bytes, counts free, purgeable and file-backed bytes as free.
 * Anything else has no figure.
 * On Windows, a WSL 2 machine's file cache sits in `vmmemWSL`'s working set, which
 * Windows' available memory already counts as used. The part of that working set
 * Linux still counts as available is cache, so it counts as available too, and a
 * run that takes it shows up once as growth in Linux's used memory.
 */
export function memoryUsedBytes(memory: ResourceMemory): number | undefined {
  if (memory.availableBytes !== undefined) {
    return clampUsed(memory.totalBytes, memory.totalBytes - windowsOrLinuxFree(memory));
  }
  if (memory.purgeableBytes === undefined && memory.fileBackedBytes === undefined) return undefined;
  return clampUsed(memory.totalBytes, memory.totalBytes - macFreeBytes(memory));
}

/**
 * Windows' available memory, plus the part of the one WSL 2 machine's working
 * set that Linux still counts as available. Never more than installed memory,
 * and never less than Windows' own figure. Without Linux's figures, Windows' figure alone.
 */
function windowsOrLinuxFree(memory: ResourceMemory): number {
  const windows = memory.availableBytes ?? 0;
  const machine = memory.wslMachine;
  if (
    machine?.totalBytes === undefined ||
    machine.availableBytes === undefined ||
    machine.totalBytes >= memory.totalBytes
  ) {
    return windows;
  }
  const linuxUsed = machine.totalBytes - machine.availableBytes;
  const handed = Math.min(machine.availableBytes, Math.max(0, machine.residentBytes - linuxUsed));
  return Math.min(memory.totalBytes, windows + handed);
}

/** Whether a Windows reading lists the WSL 2 machine but has no Linux figures for it yet. */
export function awaitsLinux(memory: ResourceMemory): boolean {
  return memory.wslMachine !== undefined && memory.wslMachine.availableBytes === undefined;
}

/** Free bytes Automatic counts on a Mac, capped at installed memory. */
function macFreeBytes(memory: ResourceMemory): number {
  const handedBack = Math.min(
    memory.totalBytes,
    memory.freeBytes + (memory.purgeableBytes ?? 0) + (memory.fileBackedBytes ?? 0),
  );
  if (memory.memoryPressure === "warning" || memory.memoryPressure === "critical") return 0;
  if (
    memory.memoryPressure !== "normal" ||
    memory.inactiveBytes === undefined ||
    memory.speculativeBytes === undefined
  ) {
    return handedBack;
  }
  return Math.min(
    memory.totalBytes,
    Math.max(handedBack, memory.freeBytes + memory.speculativeBytes + memory.inactiveBytes),
  );
}

function clampUsed(totalBytes: number, used: number): number {
  if (!Number.isFinite(used)) return totalBytes;
  return Math.min(totalBytes, Math.max(0, used));
}
