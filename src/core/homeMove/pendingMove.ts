import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writePrivate } from "../devices/identity";

/** The move's mark, written before the commit and kept until the destination answered it. */
const PENDING_FILE = "pending.json";

const pendingMoveSchema = z.object({
  version: z.literal(1),
  move: z.string(),
  to: z.string(),
  name: z.string(),
  homeNumber: z.number().int().min(2),
  manifestSha256: z.string(),
  movedHome: z.object({ deviceId: z.string(), key: z.string(), cert: z.string() }),
  /** The destination's addresses that answered its reach check before the stop, which go first. */
  reached: z.array(z.string()).optional(),
});
export type PendingMove = z.infer<typeof pendingMoveSchema>;

export function writePendingMove(stagingDir: string, pending: PendingMove): void {
  writePrivate(join(stagingDir, PENDING_FILE), `${JSON.stringify(pending)}\n`);
}

/**
 * The move a home stopped for and sent, whose destination has not answered
 * yet, or null. A mark that cannot be read is still a mark: the home keeps
 * its first mate stopped rather than risk running beside the new one.
 */
export function readPendingMove(stagingDir: string): PendingMove | null {
  const file = join(stagingDir, PENDING_FILE);
  if (!existsSync(file)) return null;
  return pendingMoveSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function movePending(stagingDir: string): boolean {
  return existsSync(join(stagingDir, PENDING_FILE));
}
