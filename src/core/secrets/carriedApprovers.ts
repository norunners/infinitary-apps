import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import { z } from "zod";
import type { ApprovalDevice } from "./authority";
import { canonical } from "./custody";
import type { RecoveryFiles } from "./recoveryArchive";

/**
 * The approving devices a move carries beside its sealed values
 * (docs/devices.md, "Approving devices in a move"): kept apart from the
 * recovery archive, which holds no enrolled device and which a backup and a
 * copy's takeover also open, and sealed under a key derived from the
 * archive's own key, bound to that exact archive and to the one lock the
 * captain confirmed at Move now. Only a first mate that opens the archive
 * with that same lock starts with these devices.
 */
const MAGIC = Buffer.from("infinitary-move-approvers/1\n");
const INFO = "infinitary-move-approvers/1";
// File-format fields, not resource limits.
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/**
 * The archive and key a copy or a move hands over, with a move's sealed
 * approving devices and the public half of the lock that opened the archive.
 */
export type StandbyFiles = RecoveryFiles & { carried?: { approvers: string; lock: string } };
/** A move's seal: the archive under a fresh key, this home, the lock the captain confirmed and the approving devices held now. */
export type MoveSeal<T> = (
  files: RecoveryFiles,
  home: string,
  /** The destination's lock the captain confirmed, with its ML-KEM half when it gave one. */
  lock: { device: string; key: string; pq?: string },
  devices: ApprovalDevice[],
) => T;

const carriedSchema = z.strictObject({
  format: z.literal(1),
  /** The move's lock, X25519 SPKI DER as base64: the only lock whose first mate takes these devices. */
  lock: z.string().min(1).max(200),
  devices: z
    .array(
      z.strictObject({
        device: z.string().min(1).max(200),
        label: z.string().max(200),
        generation: z.number().int().positive(),
        publicKey: z.string().min(1).max(400),
        paired: z.string().min(1).max(200).optional(),
      }),
    )
    // One entry per device, as the authority holds them.
    .refine((devices) => new Set(devices.map(({ device }) => device)).size === devices.length),
});

function keyFor(files: RecoveryFiles, digest: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", files.key, digest, Buffer.from(INFO), KEY_BYTES));
}

/** The devices sealed for one move, as base64: only the archive's key and that archive open them. */
export function sealApprovers(
  files: RecoveryFiles,
  lock: string,
  devices: ApprovalDevice[],
): string {
  const digest = createHash("sha256").update(files.archive).digest();
  const key = keyFor(files, digest);
  const body = Buffer.from(
    canonical(
      carriedSchema.parse({
        format: 1,
        lock,
        // Only the fields this format carries, so a destination of any version opens it:
        // which computer confirmed a device's setup (`confirmedOn`) stays with the old home.
        devices: devices.map(({ device, label, generation, publicKey, paired }) => ({
          device,
          label,
          generation,
          publicKey,
          ...(paired ? { paired } : {}),
        })),
      }),
    ),
  );
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.concat([MAGIC, digest]));
    const encrypted = Buffer.concat([cipher.update(body), cipher.final()]);
    return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), encrypted]).toString("base64");
  } finally {
    key.fill(0);
    body.fill(0);
  }
}

/**
 * The devices a move carried, for the first mate that opened `files` with
 * the lock whose public half is `lock`: undefined when they were sealed for
 * another archive or another lock, or do not authenticate.
 */
export function openApprovers(
  files: RecoveryFiles,
  sealed: string,
  lock: string,
): ApprovalDevice[] | undefined {
  const bytes = Buffer.from(sealed, "base64");
  const bodyStart = MAGIC.length + NONCE_BYTES + TAG_BYTES;
  if (bytes.length <= bodyStart || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) return undefined;
  const digest = createHash("sha256").update(files.archive).digest();
  const key = keyFor(files, digest);
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(MAGIC.length, MAGIC.length + NONCE_BYTES),
    );
    decipher.setAAD(Buffer.concat([MAGIC, digest]));
    decipher.setAuthTag(bytes.subarray(MAGIC.length + NONCE_BYTES, bodyStart));
    const body = Buffer.concat([decipher.update(bytes.subarray(bodyStart)), decipher.final()]);
    const parsed = carriedSchema.safeParse(JSON.parse(body.toString("utf8")));
    if (!parsed.success || parsed.data.lock !== lock) return undefined;
    return parsed.data.devices.map((device) => ({
      device: device.device,
      label: device.label,
      generation: device.generation,
      publicKey: device.publicKey,
      ...(device.paired ? { paired: device.paired } : {}),
    }));
  } catch {
    return undefined;
  } finally {
    key.fill(0);
  }
}

/**
 * What a copy's or a move's takeover starts with: the carried devices only
 * when they were sealed for the lock that opened `files`, and, when it
 * replaces values kept here, the confirmation reason, which names the
 * devices a move brings.
 */
export function takeoverStart(
  files: StandbyFiles,
  replaceOwn: boolean,
  standbyReason: string,
): { reason: string | null; devices: ApprovalDevice[] | undefined } {
  const carried = files.carried;
  const devices = carried && openApprovers(files, carried.approvers, carried.lock);
  if (!replaceOwn) return { reason: null, devices };
  return { reason: devices?.length ? m.secretsMoveReplaceReason() : standbyReason, devices };
}
