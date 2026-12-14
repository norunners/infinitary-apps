import { z } from "zod";
import {
  automaticStartupSchema,
  deviceChipSchema,
  deviceKindSchema,
  deviceNameSchema,
  deviceRoleSchema,
  deviceSystemSchema,
  deviceUserNameSchema,
  dialAddressSchema,
  foundToolsSchema,
  KEY_TEXT_PATTERN,
} from "./devices";
import { localYesRefusalSchema } from "./localYes";

export type { FoundTools } from "./devices";

import { buildIdentitySchema } from "./buildIdentity";
import type { ContractAccess } from "./contractFeatures";
import { phoneStandbysSchema } from "./standbyPhone";

/**
 * The connection's wire (docs/connection.md): what a paired device and the
 * home say to each other over one WebSocket. The requests and pushes it
 * carries are the contract's own (`src/shared/ipc.ts`); this file adds only
 * the envelope around them - the handshake, a numbered push, and a request's
 * answer - so every client parses the same frames the home writes.
 *
 * A push is numbered at the connection: `epoch` names one run of the home's
 * journal and `seq` counts its pushes from 1. A client keeps the last pair it
 * saw as its cursor and hands it back on its next hello. The home answers
 * `replay` and sends exactly the pushes after it, or `reload` when it cannot
 * (another epoch, or older than the journal keeps), and the client then reads
 * its state again through ordinary requests.
 *
 * Requests go both ways with the same two frames: a device asks the home
 * with `invoke` and gets one `result`, and the home asks a computer that
 * runs work the same way (src/shared/work.ts).
 *
 * Before any of that, a device uses its link once at `PAIR_PATH`
 * (docs/devices.md); every byte rides TLS pinned to the home's key.
 *
 * Both sides read a frame leniently: a field this version does not know is
 * ignored, so adding an optional one is a minor change under the version
 * rule (docs/contract.md), never a closed connection. Every shape here is
 * published in docs/contract.json beside the contract's own.
 */

/** Where a paired device dials the home for its WebSocket. */
export const CONNECTION_PATH = "/connection";

/** Where a device uses its link, once, to join (docs/devices.md, "Joining"). */
export const PAIR_PATH = "/pair";

export const PAIR_BODY_MAX_BYTES = 4 * 1024;

/**
 * Where a command run on another Mac gets Firstmate from its home, with the
 * link the command carries (docs/devices.md, "Getting Firstmate from this
 * Mac"): `POST` with `{ "code" }`, answered with this app as a gzipped tar
 * of its one bundle. The code must be open and made for a computer that runs
 * work; reading it never spends it, so only `/pair` joins. A computer that
 * runs work already on the home's list, updated by its home, sends `{}`: the
 * key it shows in TLS proves it (docs/devices.md, "Updating over the
 * connection"). That path and body never change across majors, so a
 * computer on any version from `WORK_UPDATE_SINCE` on gets the home's
 * Firstmate. A refusal is `/pair`'s, with the same statuses, or 404 `none`
 * from a home that cannot send itself.
 */
export const FETCH_APP_PATH = "/firstmate";

/**
 * Where a computer that runs work, already on the home's list, gets the
 * home's source (`source-builds`; docs/devices.md, "Sending source"): a home
 * run from source answers a gzipped tar of the committed tree at the commit
 * the body names, which must be the one it runs, never its uncommitted
 * edits. The computer proves itself by the key it shows in TLS, as for
 * `FETCH_APP_PATH`, and sends `{ commit }`. A home that runs no source, or
 * another commit, answers 404 `none`.
 */
export const FETCH_SOURCE_PATH = "/infinitary-source";

/** What a computer sends to `FETCH_SOURCE_PATH`: the commit it was asked to build. */
export const fetchSourceRequestSchema = z.strictObject({
  commit: z.string().regex(/^[a-f0-9]{40,64}$/),
});

/** What a command, or a computer being updated, sends to `FETCH_APP_PATH`. */
export const fetchAppRequestSchema = z.strictObject({
  /** The code of the link a command carries; absent from a computer already on the list. */
  code: z.string().regex(KEY_TEXT_PATTERN).optional(),
  /**
   * The system and chip the asking computer runs (docs/devices.md, "Firstmate
   * for another system"), from protocol `FETCH_APP_SYSTEM_SINCE` on: the home
   * answers the Firstmate published for them at its own version, or its own
   * when it is that system's. A computer that names neither gets the home's
   * own, as before; one that names a system the home cannot send is `none`.
   */
  system: deviceSystemSchema.optional(),
  chip: deviceChipSchema.optional(),
  /**
   * Asks for the Ubuntu package for that system and chip rather than its
   * AppImage (major 15): the command for another computer
   * asks it on Ubuntu 24.04 and 26.04 with no Infinitary installed, and
   * installs it there (docs/devices.md, "Joining by a command"). Only this
   * home's own command asks it, so no older home is ever asked it.
   */
  package: z.literal("deb").optional(),
  /**
   * Asks only whether the code is still open, and sends nothing (from
   * protocol 8.15): the home answers 204, or the same refusal. A command
   * asks it before it downloads Firstmate from its published release
   * (docs/devices.md, "Joining by a command"), and only this home's own
   * command does, so no older home is ever asked it.
   */
  check: z.literal(true).optional(),
});
export type FetchAppRequest = z.infer<typeof fetchAppRequestSchema>;

/**
 * How `FETCH_APP_PATH` answers, by its `Content-Type`: a gzipped tar of a
 * Mac's one app bundle (`application/gzip`), as it always has; a Mac's
 * published zip from a home that is not a Mac (`application/zip`); or a
 * Linux AppImage itself (`application/octet-stream`).
 */
export const FETCH_APP_TYPES = {
  bundle: "application/gzip",
  zip: "application/zip",
  appImage: "application/octet-stream",
} as const;

/**
 * The header `FETCH_APP_PATH` answers a published build with: its SHA-256 in
 * hex, which root checks the Ubuntu package against before it installs it
 * (docs/devices.md, "Joining by a command").
 */
export const FETCH_APP_SHA256_HEADER = "x-infinitary-sha256";

/**
 * The user a computer joins as (docs/devices.md, "Joining"): its name, and
 * on a Mac or Linux its number, which only tells the home whether a device
 * on the home's own computer runs as the home's own user. Windows gives a
 * user no number, so a Windows PC says its security identifier, `S-1-5-...`,
 * in its place.
 */
export const deviceUserSchema = z.union([
  z.strictObject({ name: deviceUserNameSchema, uid: z.number().int().nonnegative() }),
  z.strictObject({
    name: deviceUserNameSchema,
    sid: z
      .string()
      .regex(/^S-1-\d+(?:-\d+)+$/)
      .max(184),
  }),
]);
export type DeviceUser = z.infer<typeof deviceUserSchema>;

/**
 * What a device sends to `/pair`: the link's code, the kind it is, its own
 * label, and - for a computer that runs work, which must say it - the user
 * it runs as (`deviceUserSchema`, docs/helper.md), and what it found there.
 * The home keeps the name. `again`: a
 * device already on the list finds its home where the link says it is now,
 * showing the key it was paired with (docs/devices.md, "Finding the home
 * again").
 */
export const pairRequestSchema = z.strictObject({
  code: z.string().regex(KEY_TEXT_PATTERN),
  kind: deviceKindSchema,
  name: deviceNameSchema,
  user: deviceUserSchema.optional(),
  found: foundToolsSchema.optional(),
  again: z.literal(true).optional(),
  /**
   * The app joining at its own first launch, with its window, rather than
   * its work mode (docs/view.md, "Joining"): from this Mac itself it joins
   * as a second app that only controls, never as work run as anyone here.
   */
  window: z.literal(true).optional(),
  /**
   * The system the device runs (docs/devices.md, "What a device is").
   * A phone (`ios` or `android`) joins as a `view` whichever link it used, so it is never
   * a computer that runs work (docs/devices.md, "Joining").
   */
  system: deviceSystemSchema.optional(),
  /**
   * A computer that already hosts its own first mate, or runs work for
   * another, joins as one that only controls, whatever the link was made for
   * (docs/devices.md, "A computer that only controls"). An older home refuses
   * the field as malformed before spending the link, and the computer then
   * joins as before and sets no work up for it.
   */
  controls: z.literal(true).optional(),
});
export type PairRequest = z.infer<typeof pairRequestSchema>;

/**
 * The home's answer to a link used well: who the device now is on its list.
 * The device proves itself afterwards with the key it showed in TLS, so the
 * answer carries no secret.
 */
export const pairGrantSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  kind: deviceKindSchema,
});
export type PairGrant = z.infer<typeof pairGrantSchema>;

/**
 * Why `/pair` refused, with the status each answers as. Only a link used
 * well is spent: every refusal leaves it as it was. `same-user`: a computer
 * that runs work dialed from this Mac as the macOS user the home itself runs
 * as, which would give its work the captain's own files (docs/helper.md).
 * `removed`: a device finding its home again showed a key the list no
 * longer holds, because the home removed it while it was out of reach.
 */
export const PAIR_REFUSAL_STATUS = {
  malformed: 400,
  unknown: 401,
  unproven: 401,
  kind: 409,
  paired: 409,
  "same-user": 409,
  used: 410,
  expired: 410,
  removed: 410,
} as const;
export type PairRefusal = keyof typeof PAIR_REFUSAL_STATUS;

export const pairRefusalSchema = z.strictObject({
  refused: z.enum([
    "malformed",
    "unknown",
    "unproven",
    "kind",
    "paired",
    "same-user",
    "used",
    "expired",
    "removed",
  ]),
  reason: z.string(),
});

/**
 * Why `FETCH_APP_PATH` refused, with the status each answers as: `/pair`'s
 * refusals of a link, and `none` from a home that cannot send itself - one
 * run from a checkout rather than an installed app. Every refusal is
 * `{ "refused", "reason" }`.
 */
export const FETCH_APP_REFUSAL_STATUS = {
  malformed: 400,
  unknown: 401,
  kind: 409,
  used: 410,
  expired: 410,
  none: 404,
} as const;
export type FetchAppRefusal = keyof typeof FETCH_APP_REFUSAL_STATUS;

export const fetchAppRefusalSchema = z.strictObject({
  refused: z.enum(["malformed", "unknown", "kind", "used", "expired", "none"]),
  reason: z.string(),
});

/** The port a paired device dials, on loopback and on the chosen address alike. */
export const CONNECTION_PORT = 47_623;

/**
 * The local door (docs/connection.md, "The local door"): how a client on the
 * first mate's own computer, as its own account, reaches the connection with
 * no pairing - the window there, and any second local client. The connection
 * listens on a loopback port of its own while the first mate runs, and
 * writes that address, the pin of the door's own TLS key and a key into
 * this folder of its data (0700, each file 0600). Reading the key is the permission: only
 * this account can. The key travels in this header on the upgrade.
 */
export const LOCAL_DOOR_FOLDER = "local-door";
export const LOCAL_DOOR_FILES = { address: "address", pin: "pin", key: "key", run: "run" } as const;
/** The header the local door's key travels in on the WebSocket upgrade. */
export const LOCAL_DOOR_KEY_HEADER = "x-infinitary-local-key";
/**
 * Where `infinitary-axi` posts on the local door's own listener, carrying
 * the door's key in the same header (docs/axi-commands.md, "Infinitary from
 * your terminal"). Only the door's listener answers it.
 */
export const COMMAND_PATH = "/command";

/**
 * The largest frame either side accepts. Sized to the largest request the
 * contract admits - a turn with its images and pasted files at their caps -
 * with room to spare.
 */
export const CONNECTION_MAX_FRAME_BYTES = 64 * 1024 * 1024;

/**
 * The words a view's link refuses a request with when one of its frames would pass
 * `CONNECTION_MAX_FRAME_BYTES` (docs/connection.md, "A request longer than a frame"); the
 * window shows its own words in their place for a message refused with them.
 */
// i18n-exempt: a connection refusal, as every other refusal the link answers is English
export const FRAME_REFUSAL =
  "This message is too long to send to the other computer at once, so nothing was sent. Send fewer pictures or shorter files with it, or update Infinitary there.";

const versionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);

/**
 * The channel of the push a replay sends in place of one a later whole list
 * in the same replay replaces (docs/connection.md, "Catching up"): numbered
 * as that push was, with a null payload, so a device's numbering stays whole and
 * it reads nothing from it. A device that knows no such channel ignores it,
 * as it does any push it does not read.
 */
export const REPLACED_PUSH_CHANNEL = "inf:replaced";

/**
 * The contract change by which a phone says how long its catch-up took
 * (docs/connection.md, "The catch-up log"): a phone that lists it sends
 * `shown` once, and only to a home whose welcome lists it, since an older
 * home closes a connection on a frame it does not know.
 */
export const CATCH_UP_SHOWN = "catch-up-shown";

/**
 * The contract change by which a device hears its removal as a frame
 * (docs/devices.md, "Remove"): a device that lists it is sent `unpaired`
 * when its pairing goes and closes the connection itself, since a phone's
 * socket can lose the `unpaired` close when its own send is still going as
 * the close arrives. A device that lists nothing hears only the close.
 */
export const REMOVAL_NOTICE = "removal-notice";
/** Per-computer switches, a window's control-off refusal and the work's own switches (`device-abilities.md`). */
export const DEVICE_ABILITIES = "device-abilities";
/**
 * The live push that tells a computer's work its own switches again when
 * either changes (`device-abilities`), as its welcome's `abilities` did.
 */
export const OWN_ABILITIES_LIVE = "inf:devices:own-abilities";
/** A computer's own switches, as its work hears them: may it control, and may it be given work. */
export const ownAbilitiesSchema = z.strictObject({ control: z.boolean(), work: z.boolean() });
export type OwnAbilities = z.infer<typeof ownAbilitiesSchema>;

/** A place in the numbered pushes: the journal's run and the last push seen. */
export const connectionCursorSchema = z.strictObject({
  epoch: z.string().min(1).max(64),
  seq: z.number().int().nonnegative(),
});
export type ConnectionCursor = z.infer<typeof connectionCursorSchema>;

/**
 * The spellings of channel names a side reads (`@shared/codeNames`; the
 * Infinitary rename, docs/connection.md "Two spellings"): `fm` for
 * `inf:cards`, `inf` for `inf:cards`. Each side writes a name in its own
 * spelling when the other reads it, and in `fm` otherwise; a side that says
 * nothing reads only `fm`. Open strings, so a later spelling still parses.
 */
const spellingsSchema = z.array(z.string().min(1).max(32)).max(16).optional();

/**
 * The most names a hello's or welcome's `changes` holds: every build from
 * before `laterChanges` refuses a frame whose list is longer, so this number
 * never moves (docs/contract.md, "Two lists of names").
 */
export const CHANGES_LIMIT = 256;

/**
 * The name of each minor contract change a side has, one per file in
 * `src/shared/contract-changes/` but the major's
 * (`src/core/connection/contractChanges.ts`, docs/contract.md "Changes by
 * name"), in two lists: `changes` holds the names a build from before the
 * second list may know, and `laterChanges` every name added since, which
 * such a build drops unread. A reader takes both as one (`listedChanges`).
 * A feature that needs the other side to have a change waits for its name
 * there; a side that says nothing has none. Open strings, as spellings are.
 * `laterChanges` has no count of its own: the frame's size bounds it
 * (`CONNECTION_MAX_FRAME_BYTES`), so a build that reads it never refuses a
 * hello or welcome for how many names it lists.
 */
const changesSchema = z.array(z.string().min(1).max(64)).max(CHANGES_LIMIT).optional();
const laterChangesSchema = z.array(z.string().min(1).max(64)).optional();

/**
 * A hello or welcome with both its lists of change names read as one, in
 * `changes`: every feature that waits for a name reads that field alone.
 * Sorted by name, the order a build lists its own (`contractChangeFiles`),
 * so the joined list matches the sender's whichever list carried each name.
 */
export function listedChanges<F extends { changes?: string[]; laterChanges?: string[] }>(
  frame: F,
): F {
  return frame.laterChanges?.length
    ? { ...frame, changes: [...(frame.changes ?? []), ...frame.laterChanges].sort() }
    : frame;
}

const requestIdSchema = z.union([z.number().int().nonnegative(), z.string().min(1).max(64)]);

/** A request, either way: the device asks the home, and the home asks a computer that runs work. */
const invokeFrameSchema = z.object({
  t: z.literal("invoke"),
  id: requestIdSchema,
  channel: z.string().min(1).max(128),
  args: z.unknown(),
  /**
   * A view's request sent in parts (docs/connection.md, "A request longer than a frame"): its
   * long strings came first in `stage` frames naming its id. Absent, the request is read as it came.
   */
  staged: z.literal(true).optional(),
  /**
   * A view's read names the digest of the answer it holds to the same read (`held-answers`;
   * docs/connection.md, "A read the view already holds"). Absent, the home answers whole.
   */
  held: z.string().min(1).max(64).optional(),
});

/**
 * A request's arguments as an `invoke` frame carries them. JSON writes an
 * empty (undefined) array item as null, and a contract's optional last
 * argument refuses null, so the empty ones at the end are left off, as the
 * window's own call leaves them off (INF-3153). An empty argument before a
 * given one still goes as null, which JSON has no other way to write, so
 * that request's contract reads null there as absent (INF-3159).
 */
export function invokeArgs(args: unknown): unknown {
  if (!Array.isArray(args)) return args;
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) end -= 1;
  return end === args.length ? args : args.slice(0, end);
}

/** One answer per request id, either way: the answer, or why there is none. */
const resultFrameSchemas = [
  z.object({
    t: z.literal("result"),
    id: requestIdSchema,
    ok: z.literal(true),
    value: z.unknown().optional(),
    /** The answer the read named by its digest stands, and no value crosses (`held-answers`). */
    held: z.literal(true).optional(),
  }),
  z.object({
    t: z.literal("result"),
    id: requestIdSchema,
    ok: z.literal(false),
    error: z.string(),
    /** The order waits for, or was refused by, the person at the computer that answered (`local-yes`). */
    refusal: localYesRefusalSchema.optional(),
  }),
] as const;

/**
 * What a device sends: one hello first, then any number of requests, and
 * `leave` when its person leaves this home: the home takes the device off
 * its list and closes it as `unpaired`, telling it first when it lists
 * `removal-notice` (docs/devices.md, "Leave"). A
 * computer that runs work also answers what the home asks it, with one
 * `result` per request id (src/shared/work.ts). A phone whose home lists
 * `CATCH_UP_SHOWN` sends one `shown` once its catch-up shows. A view whose
 * home lists `message-picture-sets` sends a request longer than a frame as
 * `stage` frames, one per long string, then the request naming each by its
 * key (docs/connection.md, "A request longer than a frame").
 */
export const clientFrameSchema = z.union([
  z.discriminatedUnion("t", [
    z.object({
      t: z.literal("hello"),
      /** The contract version the device speaks (`PROTOCOL_VERSION`); the version rule reads its major. */
      protocolVersion: versionSchema,
      /**
       * The version of Firstmate the device runs, the app's own, which the
       * home says in Settings -> Devices when it is not its own
       * (docs/devices.md, "Another version"). Absent from a device too old
       * to say it.
       */
      appVersion: z.string().min(1).max(64).optional(),
      /**
       * A computer that runs work went back to the copy it kept, because the
       * one an update brought did not reach the home (docs/helper.md, "A copy
       * that does not start"), which is the home's own version, the one it
       * sent. Said until the home has heard it.
       */
      failedUpdate: z.literal(true).optional(),
      /**
       * A Linux computer that runs work keeping no copy of its own for the
       * update order to replace, such as Ubuntu's system package
       * (`system-package-hello`; docs/devices.md, "Updating"). Absent from any other.
       */
      systemPackage: z.literal(true).optional(),
      canKeepCopy: z.literal(true).optional(),
      keepsOwnCopy: z.literal(true).optional(),
      /**
       * Which system package it runs from, read from that package's
       * `resources/package-type` (`package-install-order`; docs/devices.md,
       * "Updating a package over the connection"). Said only beside
       * `systemPackage`; absent from any other.
       */
      packageKind: z.enum(["deb", "rpm", "arch", "nix"]).optional(),
      /**
       * The build it runs (`source-builds`; docs/devices.md, "Matching the
       * home's build"): a release's commit, or that it runs from source
       * (`source: true`) with the commit it names. Absent from a device too
       * old to say it, which the home compares by version alone.
       */
      build: buildIdentitySchema.optional(),
      /** The last push it saw on an earlier connection; absent on a first one. */
      cursor: connectionCursorSchema.optional(),
      /**
       * A computer's join dials once only to hear the home's name
       * (docs/helper.md, "Joining"): the home welcomes it, and counts
       * nothing of it as that computer in reach, so Devices can tell a
       * computer whose work never reached the home since it joined.
       */
      nameOnly: z.literal(true).optional(),
      automaticStartup: automaticStartupSchema.optional(),
      /**
       * What this connection of the device does (docs/connection.md,
       * "Hello"): `view`, Firstmate open there controlling this one, or
       * `work`, its work. A Mac that does both says it on each; absent, a
       * device does what its kind does, and a Mac its work.
       */
      as: deviceRoleSchema.optional(),
      /**
       * For a view: the oldest home major it can still change things on, its
       * own build's `VIEW_FLOOR` (docs/contract.md, "The version rule"), so a
       * newer view keeps changing things on an older home. Absent from a
       * view too old to say it, which changes things on its own major and
       * newer only; a computer that runs work never says it.
       */
      viewFloor: z.number().int().nonnegative().optional(),
      /**
       * The system the device runs and its chip (docs/devices.md, "What a
       * device is"), which the home keeps beside its kind. Absent from a
       * device too old to say them, or on a system it has no word for.
       */
      system: deviceSystemSchema.optional(),
      chip: deviceChipSchema.optional(),
      spellings: spellingsSchema,
      changes: changesSchema,
      laterChanges: laterChangesSchema,
    }),
    invokeFrameSchema,
    z.object({ t: z.literal("leave") }),
    /**
     * A phone's catch-up showed (`CATCH_UP_SHOWN`): its replay was read, or
     * a re-read's first reads were answered, `ms` after it sent its hello by
     * its own clock. Sent once per connection.
     */
    z.object({ t: z.literal("shown"), ms: z.number().int().nonnegative() }),
    /**
     * A view's long string sent ahead of request `id`, which is marked `staged` and names it
     * by `key` (docs/connection.md, "A request longer than a frame").
     */
    z.object({
      t: z.literal("stage"),
      id: requestIdSchema,
      key: z.string().min(1).max(64),
      text: z.string(),
    }),
  ]),
  ...resultFrameSchemas,
]);
export type ClientFrame = z.infer<typeof clientFrameSchema>;

/**
 * What the home sends. Pushes after a `replay` welcome are the missed ones,
 * in order. Only a computer that runs work is asked anything (`invoke`),
 * and only once its welcome said it takes work.
 */
export const homeFrameSchema = z.union([
  z.object({
    t: z.literal("welcome"),
    protocolVersion: versionSchema,
    /** The journal's run and its newest push; the cursor a device starts from. */
    epoch: z.string().min(1).max(64),
    seq: z.number().int().nonnegative(),
    catchUp: z.enum(["replay", "reload"]),
    /**
     * What the version rule lets this device ask, from the version its hello
     * spoke and, for a view, the floor it said: everything, or the reads
     * alone (`contractAccess`).
     */
    access: z.enum(["full", "read"]) satisfies z.ZodType<ContractAccess>,
    /**
     * The home Mac's own name, such as its computer name, which a view says
     * it controls. Absent when the home could not read it.
     */
    name: deviceNameSchema.optional(),
    /** Authenticated routing alternatives; absent on an older home. */
    addresses: z.array(dialAddressSchema).optional(),
    /**
     * Which home of its record this is: 1 until the first mate moves to
     * another computer, then one more at each move (`home-move`,
     * docs/devices.md "Moving the first mate"). A device that heard a higher
     * number refuses this home. Absent on a home from before, read as 1.
     */
    homeNumber: z.number().int().positive().optional(),
    /**
     * The takeover that made this home from a copy (`standby-take-over`,
     * docs/devices.md "Taking over"): a device keeps it beside the home
     * number, and refuses another home that says the same number with
     * another id. Absent on a home a move or a first join made.
     */
    takeOver: z.string().uuid().optional(),
    /**
     * For a phone: each computer that keeps a copy, with its own key and
     * where it listens, so a phone that cannot reach this home asks one of
     * them to take over (`standby-phone`, docs/devices.md "Taking over from a
     * phone"). Absent for a computer, and on a home from before.
     */
    standbys: phoneStandbysSchema.optional(),
    /**
     * For a computer that runs work alone: whether its version may take new
     * work from this home, which needs the same major (`takesWork`,
     * docs/helper.md). Absent for a view.
     */
    takesWork: z.boolean().optional(),
    /**
     * For a computer that runs work: the home's own app version, which an
     * update that waits for a yes there names beside its own (`local-yes`).
     * Absent for a view, and on a home from before.
     */
    appVersion: z.string().min(1).max(64).optional(),
    /**
     * For a computer that runs work: whether it runs on the home's own Mac,
     * as the home found where it joined from (`onThisMac` on its list), which
     * decides the priority its work runs at (docs/helper.md, "In the
     * background"). Absent for a view, and while the home's list does not
     * say (protocol 9.1).
     */
    onHomeMac: z.boolean().optional(),
    /**
     * For a computer's work whose hello listed `device-abilities`: its own
     * switches (docs/devices.md, "What a computer can do"), which it keeps
     * beside its grant for its window to read. Absent otherwise.
     */
    abilities: ownAbilitiesSchema.optional(),
    /**
     * Sent only to a view from before one rule for every view
     * (`every-view-asks`), which waits to hear it before it asks what every
     * view now may. No build on this major reads it; a major that breaks
     * views removes it.
     */
    startedByCommand: z.literal(true).optional(),
    spellings: spellingsSchema,
    changes: changesSchema,
    laterChanges: laterChangesSchema,
  }),
  z.object({
    t: z.literal("push"),
    seq: z.number().int().positive(),
    channel: z.string(),
    payload: z.unknown(),
  }),
  /**
   * A push for this connection alone, such as a picture of a task's page it
   * watches (docs/connection.md, "Live pushes"): never numbered, journaled or
   * replayed, so it moves no cursor. A device that does not know it ignores it.
   */
  z.object({
    t: z.literal("live"),
    channel: z.string(),
    payload: z.unknown(),
  }),
  /**
   * To a device whose hello listed `frame-parts`: the next frame, longer
   * than one piece, comes as whole text messages after this one, each a
   * piece of its JSON text, whose UTF-8 bytes add up to `bytes`
   * (docs/connection.md, "Pacing and liveness").
   */
  z.object({
    t: z.literal("parts"),
    bytes: z.number().int().positive().max(CONNECTION_MAX_FRAME_BYTES),
  }),
  /**
   * To a device whose hello listed `removal-notice`, once its pairing went:
   * the last frame it is sent, in place of any not yet begun. It closes the
   * connection itself; the home closes it as `unpaired` a second after the
   * device answered for this frame, if it has not.
   */
  z.object({ t: z.literal("unpaired") }),
  /**
   * To a window whose hello listed `device-abilities`, once its computer's
   * Can control your first mate went off (docs/devices.md, "What a computer
   * can do"): the last frame it is sent, before the `controlOff` close. It
   * stays on the list and stops dialing as a window until told control is on.
   */
  z.object({ t: z.literal("control-off") }),
  ...resultFrameSchemas,
  invokeFrameSchema,
]);
export type HomeFrame = z.infer<typeof homeFrameSchema>;

/**
 * Why the home closed a connection, as WebSocket close codes in the range
 * reserved for applications. A device that broke the protocol gets
 * `protocol`; one whose pairing went gets `unpaired`; a client too slow to
 * take its pushes gets `behind` and comes back with its cursor.
 */
export const CONNECTION_CLOSE = {
  protocol: 4400,
  unpaired: 4401,
  /**
   * A window of a computer that may no longer control this first mate, to a
   * window whose hello listed `device-abilities`; an older one gets
   * `protocol`. Neither is `unpaired`, which makes a computer forget its key.
   */
  controlOff: 4403,
  behind: 4408,
  closing: 1001,
} as const;
