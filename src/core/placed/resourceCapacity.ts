import type { LoadDemand } from "@shared/load";
import type { ComputerResourceReading, ResourceMemory } from "@shared/resources";

/** Memory kept back from placement and admission: the greater of 512 MiB or 10 percent. */
export function memoryMarginBytes(totalBytes: number): number {
  return Math.max(512 * 1024 ** 2, totalBytes * 0.1);
}

/** The share of idle processors placement and admission may give out. */
const IDLE_SHARE = 0.8;

/**
 * The most one run gets on this computer with nothing else running: the idle
 * share of every processor, and installed memory less the margin.
 */
export function emptyCapacity(logicalCpus: number, totalBytes: number): LoadDemand {
  return {
    cpu: logicalCpus * IDLE_SHARE,
    memoryBytes: Math.max(0, Math.floor(totalBytes - memoryMarginBytes(totalBytes))),
  };
}

/** The existing placement margins, shared with declared heavy-run admission. */
export function resourceCapacity(reading: ComputerResourceReading): LoadDemand | null {
  if (reading.status !== "fresh" || reading.memoryUsedBytes === undefined) return null;
  const { cpu, memory } = reading.observation;
  const usable = memory.totalBytes - reading.memoryUsedBytes;
  return {
    cpu: cpu.logicalCpus * cpu.idleFraction * IDLE_SHARE,
    memoryBytes: Math.max(0, Math.floor(usable - memoryMarginBytes(memory.totalBytes))),
  };
}

/** A pressure warning blocks heavy-run admission even where the sampled room fits. */
export function pressureBlocksAdmission(memory: ResourceMemory): boolean {
  return memory.memoryPressure === "warning" || memory.memoryPressure === "critical";
}
