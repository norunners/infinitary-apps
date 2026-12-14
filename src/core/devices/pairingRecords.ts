import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADDED_ADDRESSES_MAX,
  automaticStartupSchema,
  deviceChipSchema,
  deviceKindSchema,
  deviceNameSchema,
  deviceSystemSchema,
  deviceViewSchema,
  dialAddressSchema,
  KEY_TEXT_PATTERN,
} from "@shared/devices";
import { remoteLoginAddressSchema } from "@shared/remoteLogin";
import { z } from "zod";

/** A saved file in `dir` read through its schema; undefined when it is not there, and throws when it cannot be read. */
export function readSaved<T>(dir: string, file: string, schema: z.ZodType<T>): T | undefined {
  const path = join(dir, file);
  return existsSync(path) ? schema.parse(JSON.parse(readFileSync(path, "utf8"))) : undefined;
}

/**
 * The files `DevicePairing` keeps in `userData/devices/` (docs/devices.md):
 * their names and the shapes it reads and writes them in. `DevicePairing`
 * stays the one writer; this file only says what the records are.
 */

/** Which takeover made this home, in its record (`TAKE_OVER_RECORD`, src/core/standby/takeOver.ts). */
export const TAKE_OVER_FILE = "take-over.json";
export const takeOverIdSchema = z.object({ id: z.string().uuid() });

/**
 * The way back of a home whose record is copied (docs/devices.md, "An old
 * home that returns"): a Mac on its own list whose id the record names
 * (`returning.json`, copied with it), and whose key only this home keeps
 * (`returning-key.json`, never copied), so a computer that takes over from
 * a copy already lets the old home in when it returns.
 */
export const RETURNING_FILE = "returning.json";
/** Its file name in the devices folder; `WAY_BACK_KEY` in the record's terms (src/core/homeMove/record.ts). */
export const RETURNING_KEY_FILE = "returning-key.json";
export const returningKeySchema = z.object({
  version: z.literal(1),
  deviceId: z.string().min(1).max(64),
  key: z.string().min(1),
  cert: z.string().min(1),
});
export type ReturningIdentity = { deviceId: string; key: string; cert: string };

/** The way back a home made, whose key it keeps in the devices folder `dir`; null on a home that made none. */
export function readReturningKey(dir: string): ReturningIdentity | null {
  try {
    const read = returningKeySchema.parse(
      JSON.parse(readFileSync(join(dir, RETURNING_KEY_FILE), "utf8")),
    );
    return { deviceId: read.deviceId, key: read.key, cert: read.cert };
  } catch {
    return null;
  }
}
export const returningIdSchema = z.object({ deviceId: z.string().min(1).max(64) });

export const LIST_FILE = "devices.json";
export const LIST_VERSION = 1;
/**
 * When each device was last in reach, and the computers that run work the
 * captain chose to remove once they are back (docs/devices.md, "Remove"):
 * files of their own beside the list, so a list an older app reads is
 * still the list it knows.
 */
export const SEEN_FILE = "seen.json";
export const seenFileSchema = z.strictObject({
  version: z.literal(1),
  seen: z.record(z.string(), z.number().int().nonnegative()),
});
/**
 * The version of Firstmate that did not start on each computer that runs
 * work, which went back to the copy it kept (docs/helper.md, "A copy that
 * does not start"): never sent there again.
 */
export const FAILED_UPDATES_FILE = "failed-updates.json";
export const failedUpdatesFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.record(z.string(), z.string().min(1).max(64)),
});
/** Computers the captain let run this Mac's source, asked once each (docs/devices.md). */
export const SOURCE_ALLOWED_FILE = "source-builds.json";
export const sourceAllowedFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.array(z.string().min(1).max(64)),
});
export const WHEN_BACK_FILE = "removing.json";
export const whenBackFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.array(z.string().min(1).max(64)),
});
/**
 * A computer removed while out of reach has not heard it was removed
 * (docs/devices.md, "Remove"): its key's pin is kept, so the home listens for
 * it and refuses it, which it reads as removed, and then removes what
 * Firstmate set up there. Kept until it has been refused `FAREWELL_TELLS`
 * times - a device needs two refusals in a row - or for `FAREWELL_MS`
 * (`PairingFarewells`, `./pairingFarewells.ts`).
 */
export const FAREWELL_FILE = "removed.json";
export const farewellFileSchema = z.strictObject({
  version: z.literal(1),
  removed: z.array(
    z.strictObject({
      keyPin: z.string().regex(KEY_TEXT_PATTERN),
      at: z.number().int().nonnegative(),
      told: z.number().int().nonnegative(),
    }),
  ),
});
/**
 * How this Mac reaches each computer it set up over Remote Login
 * (docs/devices.md, "Kept with the device"): the address it was added at,
 * which the home updates Firstmate at and removes what it set up there
 * through, and its connection - `ssh` when that computer reaches this Mac
 * only through this Mac's own SSH connection to the address, `network` when
 * it dials this Mac's network address itself.
 */
export const SSH_FILE = "ssh.json";
export const PACKAGE_UPDATE_ADDRESSES = "package-update-addresses.json";
export const packageUpdateAddressesSchema = z.record(z.string(), remoteLoginAddressSchema);
export const sshConnectionSchema = z.enum(["ssh", "network"]);
export const sshRecordSchema = z.strictObject({
  address: remoteLoginAddressSchema,
  connection: sshConnectionSchema,
});
export type SshRecord = z.infer<typeof sshRecordSchema>;
/**
 * A computer this Mac removed while what Firstmate set up there could not be
 * removed over SSH yet (docs/devices.md, "Removing it there"): bound to the
 * removed computer's id, never an active connection, and tried again until
 * thirty days after `at`. `name` is how the list named it, for the words.
 */
export const sshCleanupSchema = z.strictObject({
  address: remoteLoginAddressSchema,
  name: z.string().min(1).max(160),
  at: z.number().int().nonnegative(),
});
export type SshCleanup = z.infer<typeof sshCleanupSchema> & { deviceId: string };
export const sshFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.record(z.string(), sshRecordSchema),
  cleanups: z.record(z.string(), sshCleanupSchema).optional(),
});
/**
 * Where each device last reached this Mac: the address and port it dialed,
 * as its connection's socket says (docs/devices.md, "Finding the home
 * again"), so Devices can say when this Mac's address changed since.
 */
export const REACHED_FILE = "reached.json";
export const reachedFileSchema = z.strictObject({
  version: z.literal(1),
  reached: z.record(z.string(), z.string().min(1).max(64)),
});
/**
 * What each device said it is in its hello (docs/devices.md, "What a device
 * is"): its system and chip, kept beside the list in a file of their own, so
 * a list an older app reads is still the list it knows.
 */
export const SYSTEMS_FILE = "systems.json";
export const systemRecordSchema = z.strictObject({
  automaticStartup: automaticStartupSchema.optional(),
  system: deviceSystemSchema.optional(),
  chip: deviceChipSchema.optional(),
});
export type SystemRecord = z.infer<typeof systemRecordSchema>;
export const systemsFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.record(z.string(), systemRecordSchema),
});

/**
 * Which phones said `android` (docs/devices.md, "The saved list"): `systems.json` keeps such a phone as `ios`, a
 * word an older build reads as a phone, and this file of its own says which of those are Android phones, so an older
 * build never reads the strict systems file as unreadable (docs/saved-data-compatibility.md).
 */
export const ANDROID_FILE = "android.json";
export const androidFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.array(z.string()),
});

/**
 * The names the person chose (docs/devices.md, "A name the person chooses"):
 * one per device id, and `own` for the first mate's own computer, which has
 * no entry on its own list. A file of its own beside the list, so a list an
 * older app reads is still the list it knows.
 */
export const NAMES_FILE = "names.json";
export const namesFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.record(z.string().min(1).max(64), deviceNameSchema),
  own: deviceNameSchema.optional(),
});
export type NamesFile = z.infer<typeof namesFileSchema>;

/**
 * What the captain allows each device (docs/devices.md, "What a computer can
 * do"): for each device whose switches changed, its true kind - the list
 * keeps the narrower one (`narrowedKind`, `src/shared/deviceAbilities.ts`) -
 * and both switches, and `ownFirstMate` for a computer that joined to
 * control only beside a first mate of its own. A file of its own beside the
 * list, so a list an older app reads is still the list it knows.
 */
export const ABILITIES_FILE = "abilities.json";
export const abilityRecordSchema = z.strictObject({
  kind: deviceKindSchema,
  control: z.boolean(),
  work: z.boolean(),
  ownFirstMate: z.literal(true).optional(),
});
export type AbilityRecord = z.infer<typeof abilityRecordSchema>;
export const abilitiesFileSchema = z.strictObject({
  version: z.literal(1),
  devices: z.record(z.string().min(1).max(64), abilityRecordSchema),
});

/**
 * Addresses a window gave this home (docs/devices.md, "An address a window
 * gave"), newest first: each with the id of the device that gave it and
 * when. A file of its own, and never part of the record a move or a copy
 * carries: each address reaches this computer, not the first mate.
 */
export const ADDED_ADDRESSES_FILE = "added-addresses.json";
export const addedAddressesFileSchema = z.strictObject({
  version: z.literal(1),
  added: z
    .array(
      z.strictObject({
        address: dialAddressSchema,
        by: z.string().min(1).max(64),
        at: z.number().int().nonnegative(),
      }),
    )
    .max(ADDED_ADDRESSES_MAX),
});
export type AddedAddressesFile = z.infer<typeof addedAddressesFileSchema>;

// What the list keeps of a device: never what the home reads of it live.
export const entrySchema = deviceViewSchema
  .pick({ id: true, kind: true, name: true, pairedAt: true, user: true, onThisMac: true })
  .extend({ keyPin: z.string().regex(KEY_TEXT_PATTERN) });
export type Entry = z.infer<typeof entrySchema>;
export const listSchema = z.strictObject({
  version: z.literal(LIST_VERSION),
  devices: z.array(entrySchema),
});
