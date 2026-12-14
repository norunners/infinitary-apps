import { z } from "zod";
import { diskObservationSchema, diskReceiptSchema, diskResourcesSchema } from "./diskResources";
import { keptFilesOrders } from "./keptFiles";
import { keptJobOrders } from "./keptJobs";
import { leftBehindOrders } from "./leftoverPrograms";
import { computerLoadReadingSchema, loadOrders } from "./load";
import type { PanelComputerResourceReading, PanelComputerResources } from "./personal/contracts";

/** Resource facts are observations, never a promise or an enforced process limit. */
export const RESOURCE_SAMPLE_MS = 250;
export const RESOURCE_MAX_SAMPLE_MS = 5_000;
export const RESOURCE_MAX_AGE_MS = 10_000;
export const RESOURCE_READ_TIMEOUT_MS = 5_000;
export const RESOURCE_OBSERVATIONS_SINCE = "6.3.0";
export const DISK_ORDER = "inf:computer:disk";
export const RESOURCE_ORDER = "inf:computer:resources";

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** macOS `kern.memorystatus_vm_pressure_level`. The one memory figure counts inactive memory only while this is normal. */
export const macMemoryPressureSchema = z.enum(["normal", "warning", "critical"]);
export type MacMemoryPressure = z.infer<typeof macMemoryPressureSchema>;
export const resourceMemorySchema = z.object({
  totalBytes: bytes.positive(),
  /** Swap occupancy, not part of installed memory or the placement allowance. */
  swapUsedBytes: bytes.optional(),
  freeBytes: bytes,
  /** Linux MemAvailable. A reading with this is Linux to the one memory figure. */
  availableBytes: bytes.optional(),
  /** macOS facts. A reading with either of these is a Mac to the one memory figure. */
  purgeableBytes: bytes.optional(),
  fileBackedBytes: bytes.optional(),
  /** macOS inactive and speculative pages. Absent on Linux, an older computer, or a failed read. */
  inactiveBytes: bytes.optional(),
  speculativeBytes: bytes.optional(),
  /** Absent when macOS did not report a pressure level with this sample. */
  memoryPressure: macMemoryPressureSchema.optional(),
  /**
   * The one WSL 2 machine on a Windows reading. Absent when the table lists
   * none or more than one, and its Linux figures are absent until this sample
   * read them. An older home drops the field.
   */
  wslMachine: z
    .object({
      /** Working set of the one `vmmemWSL` program, read in this sample. */
      residentBytes: bytes,
      /** Linux MemTotal. Present only together with `availableBytes`, and only from this sample. */
      totalBytes: bytes.positive().optional(),
      /** Linux MemAvailable. Present only together with `totalBytes`, and only from this sample. */
      availableBytes: bytes.optional(),
    })
    .optional(),
});
export type ResourceMemory = z.infer<typeof resourceMemorySchema>;

/** What a memory read may ask of this computer's heavy-run line. */
export type ResourceMemoryGate = { lineHoldsRun: () => boolean };

export const FSEVENTSD_NOTICE_BYTES = 1024 ** 3;
/** The opt-in root job's fixed limit (INF-8106's plan, part fseventsd-auto-restart). */
export const FSEVENTSD_AUTO_RESTART_BYTES = 2 * 1024 ** 3;
const pidSchema = z
  .number()
  .int()
  .min(2)
  .max(2 ** 31 - 1);
/**
 * The Mac's opt-in automatic restart as an unprivileged reader sees it: `on`
 * only while the root-owned job is installed exactly as this build writes it,
 * and the last line of its root-owned log. Absent from a computer that
 * cannot turn it on.
 */
export const fseventsdAutomaticSchema = z.object({
  on: z.boolean(),
  last: z
    .object({
      at: z.number().int().positive().max(8.64e15),
      result: z.enum(["restarted", "failed"]),
      pid: pidSchema,
      footprintBytes: bytes,
    })
    .optional(),
});
export type FseventsdAutomatic = z.infer<typeof fseventsdAutomaticSchema>;
export const fseventsdReadingSchema = z.object({
  pid: pidSchema,
  started: z.number().int().positive().max(8.64e15),
  footprintBytes: bytes,
  compressedBytes: bytes,
  cpuPercent: z.number().nonnegative(),
  automatic: fseventsdAutomaticSchema.optional(),
});
export type FseventsdReading = z.infer<typeof fseventsdReadingSchema>;
export const FSEVENTSD_RESTART_ORDER = "inf:computer:fseventsd-restart";
export const fseventsdRestartResultSchema = z.union([
  z.object({ status: z.literal("requested"), footprintBytes: bytes }),
  z.enum(["changed", "cancelled", "failed", "unknown"]),
]);
export type FseventsdRestartResult = z.infer<typeof fseventsdRestartResultSchema>;
export const FSEVENTSD_AUTO_OFF_ORDER = "inf:computer:fseventsd-auto-off";
export const fseventsdAutoOffResultSchema = z.enum(["off", "cancelled", "failed"]);
export type FseventsdAutoOffResult = z.infer<typeof fseventsdAutoOffResultSchema>;

const processShareSchema = z.object({
  processCount: z.number().int().nonnegative(),
  residentBytes: bytes,
  /** Processor equivalents from cumulative process-time deltas; omitted for new/unreadable processes. */
  cpuCores: z.number().nonnegative().optional(),
});
export const processResourcesSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("sampled"),
    processCount: z.number().int().nonnegative(),
    tasks: z.array(processShareSchema.extend({ taskId: z.string().min(1) })),
    other: processShareSchema,
  }),
  z.object({ status: z.literal("unknown") }),
]);
export type ProcessResources = z.infer<typeof processResourcesSchema>;

const stamp = {
  /** One sampler lifetime; no host clock or permanent hardware identifier crosses. */
  epoch: z.string().uuid(),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
};
const sampledResourceObservationSchema = z.object({
  ...stamp,
  status: z.literal("sampled"),
  sampleMs: z.number().min(RESOURCE_SAMPLE_MS).max(RESOURCE_MAX_SAMPLE_MS),
  cpu: z.object({
    logicalCpus: z.number().int().positive().max(65_536),
    /** Mean idle share over a CPU-time delta, not a load average. */
    idleFraction: z.number().min(0).max(1),
  }),
  memory: resourceMemorySchema,
  /** Absent on older computers. Task process identifiers do not cross the connection. */
  processes: processResourcesSchema.optional(),
  disk: diskResourcesSchema.optional(),
  /** macOS system daemon only; absent elsewhere or when its reading is unavailable. */
  fseventsd: fseventsdReadingSchema.optional(),
});
export const resourceObservationSchema = z.discriminatedUnion("status", [
  sampledResourceObservationSchema,
  z.object({
    ...stamp,
    status: z.literal("unknown"),
    reason: z.enum(["unavailable", "interrupted"]),
  }),
]);
export type ResourceObservation = z.infer<typeof resourceObservationSchema>;

/** Receiver-owned freshness, shared by placement, screens and personal panels. */
export const computerResourceReadingSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("fresh"),
    observation: sampledResourceObservationSchema,
    ageMs: z.number().nonnegative().max(RESOURCE_MAX_AGE_MS),
    /**
     * Installed memory the home counts as used, once, by Automatic's rule.
     * Absent when the reading has no figure. At most `totalBytes`
     * (`validMemoryUsedBytes`).
     */
    memoryUsedBytes: bytes.optional(),
  }),
  z.object({
    status: z.literal("unknown"),
    reason: z.enum([
      "missing",
      "stale",
      "out-of-reach",
      "unsupported",
      "unavailable",
      "invalid",
      "timeout",
    ]),
  }),
]);
export type ComputerResourceReading = z.infer<typeof computerResourceReadingSchema>;

/** A current reading for each work computer, including this home as null. */
export const computerResourcesSchema = z.object({
  computers: z.array(
    z.object({
      computerId: z.string().min(1).max(128).nullable(),
      label: z.string().min(1).max(256),
      reading: computerResourceReadingSchema,
      load: computerLoadReadingSchema.optional(),
    }),
  ),
}) satisfies z.ZodType<PanelComputerResources>;
export type ComputerResourcesView = z.infer<typeof computerResourcesSchema>;

// Subscribers renew demand, not sampling: only the core owns the shared loop.
export const RESOURCE_REFRESH_MS = 2_000;
export const RESOURCE_DEMAND_RENEW_MS = 5_000;
export const RESOURCE_DEMAND_LEASE_MS = 15_000;

/** Computer facts, declared-run admission and kept jobs' own commands; none loads accounts or opens a conversation. */
export const resourceOrders = {
  ...loadOrders,
  ...leftBehindOrders,
  ...keptJobOrders,
  ...keptFilesOrders,
  [DISK_ORDER]: {
    effect: "read",
    request: z.union([z.tuple([]), z.tuple([diskReceiptSchema])]),
    response: diskObservationSchema.nullable(),
  },
  [FSEVENTSD_RESTART_ORDER]: {
    effect: "change",
    // The second item turns the automatic restart on in the same administrator prompt.
    request: z.union([
      z.tuple([fseventsdReadingSchema.pick({ pid: true, started: true })]),
      z.tuple([
        fseventsdReadingSchema.pick({ pid: true, started: true }),
        z.object({ automatic: z.literal(true) }),
      ]),
    ]),
    response: fseventsdRestartResultSchema,
  },
  [FSEVENTSD_AUTO_OFF_ORDER]: {
    effect: "change",
    request: z.tuple([]),
    response: fseventsdAutoOffResultSchema,
  },
  [RESOURCE_ORDER]: {
    effect: "read",
    // The second item skips the file change service reading (`resource-read-without-fseventsd.md`).
    request: z.union([
      z.tuple([]),
      z.tuple([diskReceiptSchema]),
      z.tuple([diskReceiptSchema.nullable(), z.object({ fseventsd: z.literal(false) })]),
    ]),
    response: resourceObservationSchema,
  },
} as const;

/** Cross-field bounds supplement the published shape, at both ends of the connection. */
export function validResourceMemory(memory: ResourceMemory): boolean {
  return (
    resourceMemorySchema.safeParse(memory).success &&
    [
      memory.freeBytes,
      memory.availableBytes,
      memory.purgeableBytes,
      memory.fileBackedBytes,
      memory.inactiveBytes,
      memory.speculativeBytes,
    ].every((value) => value === undefined || value <= memory.totalBytes) &&
    wslMachineInBounds(memory)
  );
}

/** Linux figures are a pair, each within the machine, and the machine is smaller than Windows. */
function wslMachineInBounds(memory: ResourceMemory): boolean {
  const machine = memory.wslMachine;
  if (!machine) return true;
  const total = machine.totalBytes;
  const available = machine.availableBytes;
  if ((total === undefined) !== (available === undefined)) return false;
  if (total === undefined || available === undefined) return true;
  return available <= total && total < memory.totalBytes;
}

export function validMemoryUsedBytes(
  totalBytes: number,
  memoryUsedBytes: number | undefined,
): boolean {
  return (
    memoryUsedBytes === undefined ||
    (Number.isSafeInteger(memoryUsedBytes) && memoryUsedBytes >= 0 && memoryUsedBytes <= totalBytes)
  );
}

/**
 * What a panel is given for `computers.resources`: installed memory, the one
 * figure and Mac pressure. The raw counts stay on the published reading and
 * never reach a panel, so a panel cannot compute its own RAM used.
 */
export function panelComputerResources(view: ComputerResourcesView): PanelComputerResources {
  return {
    computers: view.computers.map((computer) => ({
      computerId: computer.computerId,
      label: computer.label,
      reading: panelReading(computer.reading),
    })),
  };
}

function panelReading(reading: ComputerResourceReading): PanelComputerResourceReading {
  if (reading.status !== "fresh") return reading;
  const { memoryPressure } = reading.observation.memory;
  return {
    status: "fresh",
    ageMs: reading.ageMs,
    ...(reading.memoryUsedBytes === undefined ? {} : { memoryUsedBytes: reading.memoryUsedBytes }),
    observation: {
      status: "sampled",
      epoch: reading.observation.epoch,
      sequence: reading.observation.sequence,
      sampleMs: reading.observation.sampleMs,
      cpu: {
        logicalCpus: reading.observation.cpu.logicalCpus,
        idleFraction: reading.observation.cpu.idleFraction,
      },
      memory: {
        totalBytes: reading.observation.memory.totalBytes,
        ...(memoryPressure === undefined ? {} : { memoryPressure }),
      },
    },
  };
}

/** The task record and pressure notice use the same literal, unit-labelled facts. */
export function taskResourceWords(share: {
  cpuCores?: number;
  residentBytes: number;
  processCount: number;
}): string {
  const used = share.cpuCores?.toFixed(2);
  const cpu =
    used === undefined
      ? "Processor use unavailable"
      : `${used} ${used === "1.00" ? "processor" : "processors"}`;
  const memory =
    share.residentBytes >= 1024 ** 3
      ? `${(share.residentBytes / 1024 ** 3).toFixed(2)} GB resident`
      : `${(share.residentBytes / 1024 ** 2).toFixed(1)} MB resident`;
  return `${cpu} · ${memory} · ${share.processCount} ${share.processCount === 1 ? "process" : "processes"}`;
}

export const TASK_USE_UNAVAILABLE = "Use unavailable";
export const TASK_USE_EMPTY = "No processes running for this task";
