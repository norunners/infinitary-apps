import type { ComputerSize } from "../../src/core/browser/browserLimit";

/**
 * What real computers read as through `os.totalmem()` and
 * `os.availableParallelism()`: a Mac reports its installed memory exactly,
 * Linux a little less, since the kernel keeps some before it counts.
 */
const GIB = 1024 ** 3;

/** A 16 GB Apple silicon laptop with 8 processors: the common computer, which runs four browsers. */
export const MAC_16GB: ComputerSize = { memoryBytes: 16 * GIB, processors: 8 };
/** An 8 GB Apple silicon laptop with 8 processors. */
export const MAC_8GB: ComputerSize = { memoryBytes: 8 * GIB, processors: 8 };
/** A 32 GB Mac with 12 processors. */
export const MAC_32GB_12: ComputerSize = { memoryBytes: 32 * GIB, processors: 12 };
/** A 64 GB Mac mini with 14 processors. */
export const MAC_MINI_64GB_14: ComputerSize = { memoryBytes: 64 * GIB, processors: 14 };
/** A 128 GB Mac Studio with 20 processors. */
export const MAC_STUDIO_128GB_20: ComputerSize = { memoryBytes: 128 * GIB, processors: 20 };
/** A 4 GB Linux server with 2 processors, reading MemTotal 3,995,476 kB. */
export const LINUX_4GB_2: ComputerSize = { memoryBytes: 3_995_476 * 1024, processors: 2 };
/** A 16 GB Linux machine with 4 processors, reading MemTotal 16,365,604 kB (about 15.6 GiB). */
export const LINUX_16GB_4: ComputerSize = { memoryBytes: 16_365_604 * 1024, processors: 4 };
/** An 8 GB two-processor Linux machine reading MemTotal 8,131,168 kB (about 7.75 GiB), as a hosted CI runner does. */
export const LINUX_8GB_2: ComputerSize = { memoryBytes: 8_131_168 * 1024, processors: 2 };
