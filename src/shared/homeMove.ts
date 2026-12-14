import { z } from "zod";
import {
  deviceFirewallSchema,
  deviceNameSchema,
  dialAddressSchema,
  PAIRING_LINK_ALSO_MAX,
  windowsFirewallSchema,
} from "./devices";
import { PLACED_COPY_CHUNK_BYTES } from "./work";

/**
 * Moving the first mate to another computer (docs/devices.md, "Moving the
 * first mate"): the captain's one click in Settings, Devices moves the live
 * home, its whole record, to a paired computer that runs work. The old home
 * stops acting, the record crosses, the new home starts with the next home
 * number, and every device follows it.
 *
 * The contract change that carries it is `home-move`
 * (`src/shared/contract-changes/home-move.md`): the welcome's `homeNumber`,
 * the `inf:home:moved` live frame, and the orders below.
 */

/** The contract change's name (`src/shared/contract-changes/home-move.md`). */
export const HOME_MOVE_CHANGE = "home-move";

/**
 * The live frame a home sends every device as its move finishes: where the
 * new home answers, its number, and which device on the list it is. A device
 * keeps the addresses and the number, then dials there; one that does not
 * know the frame ignores it and finds the new home by its announcement.
 */
export const HOME_MOVED_LIVE = "inf:home:moved";

/**
 * The captain's Start my first mate here again, which the move's hold lets
 * through: the hold refuses every other change while the first mate moves
 * (docs/devices.md, "A destination that never answers").
 */
export const HOME_MOVE_START_HERE = "inf:home-move:start-here";

export const homeMovedSchema = z.object({
  homeNumber: z.number().int().min(2),
  addresses: z
    .array(dialAddressSchema)
    .min(1)
    .max(PAIRING_LINK_ALSO_MAX + 1),
  /** The device the home moved to, as the list names it: its own window follows by starting over. */
  to: z.string().min(1).max(64),
  name: deviceNameSchema.optional(),
});
export type HomeMoved = z.infer<typeof homeMovedSchema>;

/** A move's own id: one folder on the destination, and every order of it. */
export const homeMoveIdSchema = z.string().uuid();

/** A file's place in the record, relative to the data folder, written with `/`. */
export const recordPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (path) =>
      !path.startsWith("/") &&
      !path.includes("\\") &&
      !path.includes("\0") &&
      path.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    // i18n-exempt: a check of the order, never shown
    { message: "a path inside the record" },
  );

export const recordFileSchema = z.object({
  path: recordPathSchema,
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RecordFile = z.infer<typeof recordFileSchema>;

/**
 * What the move sends beside the record files, in its manifest: each project
 * folder outside the data folder, as a bundle of every branch and the
 * remotes it had, cloned again on the destination.
 */
export const movedProjectSchema = z.object({
  id: z.string().min(1).max(200),
  path: z.string().min(1).max(4096),
  /** The bundle's place among the move's files; absent for a folder that is not a repository. */
  bundle: recordPathSchema.optional(),
  remotes: z
    .array(z.object({ name: z.string().min(1).max(200), url: z.string().min(1).max(4096) }))
    .max(32),
});
export type MovedProject = z.infer<typeof movedProjectSchema>;

/** The manifest, the move's last file: everything that must be on the destination, and nothing else. */
export const homeMoveManifestSchema = z.object({
  version: z.literal(1),
  files: z.array(recordFileSchema),
  projects: z.array(movedProjectSchema),
  /** The old home's data folder and home folder, which the record's saved paths name. */
  from: z.object({ userData: z.string().min(1).max(4096), homeDir: z.string().min(1).max(4096) }),
  /** The old home's own name, which the new one says it came from. */
  name: z.string().min(1).max(160),
  checkedAddress: z.object({ at: dialAddressSchema, by: z.string().min(1).max(64) }).optional(),
  /**
   * The old home's sign-ins, by name only: nothing of them crosses, and the
   * new home asks the captain for each (docs/devices.md, "What stays").
   */
  signIns: z
    .object({
      providers: z
        .array(z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(64) }))
        .max(64),
      forges: z
        .array(z.object({ host: z.string().min(1).max(253), name: z.string().min(1).max(64) }))
        .max(64),
    })
    .optional(),
});
export type HomeMoveManifest = z.infer<typeof homeMoveManifestSchema>;

export const HOME_MOVE_MANIFEST = "home-move-manifest.json";

/**
 * The manifest as a move sends it (`home-move-packs`): JSON lines, read one
 * at a time, so neither side holds the record's list whole. The first line is
 * `homeMoveManifestHeadSchema`, and each later line one `recordFileSchema`.
 * A takeover still lays out `HOME_MOVE_MANIFEST`.
 */
export const HOME_MOVE_MANIFEST_LINES = "home-move-manifest.jsonl";

export const homeMoveManifestHeadSchema = homeMoveManifestSchema.omit({ files: true });
export type HomeMoveManifestHead = z.infer<typeof homeMoveManifestHeadSchema>;

/** What the destination says of itself before a move (`inf:home:ready`). */
export const homeMoveFactsSchema = z.object({
  /** The Infinitary version it runs, for the Ready list to compare. */
  appVersion: z.string().min(1).max(64).nullable(),
  /** Free space where its data folder is, in bytes; null when unread. */
  freeBytes: z.number().int().nonnegative().nullable(),
  /**
   * Free space where a move's files wait until it arrives, in bytes, only
   * when that is another disk than the data folder's; null when unread there.
   * Absent from a computer on one disk, and from one without the change
   * (`home-move-holding-space.md`).
   */
  holdingFreeBytes: z.number().int().nonnegative().nullable().optional(),
  /** Where its first mate would answer once the home moves there. */
  addresses: z.array(dialAddressSchema).max(PAIRING_LINK_ALSO_MAX + 1),
  /** Its data folder holds a first mate's record of its own, which a move sets aside. */
  ownRecord: z.boolean(),
  /** A first mate runs there now, in its window or a command. */
  firstMateRunning: z.boolean(),
  /** It can start a first mate in the background, with no window open. */
  background: z.boolean(),
  /**
   * What it can do with the first mate's Secrets (`home-move-secrets`):
   * `lock`, it keeps a lock the Secrets can be sealed to; `own`, it keeps
   * Secrets of its own, so the first mate there asks which to use. Absent
   * from a computer without the change.
   */
  secrets: z.object({ lock: z.boolean(), own: z.boolean() }).optional(),
  /**
   * Bytes that earlier moves which never reached the stop left in its
   * holding folder (`home-move-resume`): a new move takes what still matches
   * and the rest goes once a move arrives or is cancelled, so the Ready list
   * counts them as room. Absent from a computer without the change.
   */
  leftBytes: z.number().int().nonnegative().optional(),
});
export type HomeMoveFacts = z.infer<typeof homeMoveFactsSchema>;

export const HOME_READY_ORDER = "inf:home:ready";
export const HOME_RECEIVE_ORDER = "inf:home:receive";
export const HOME_ARRIVE_ORDER = "inf:home:arrive";
export const HOME_ABANDON_ORDER = "inf:home:abandon";
export const HOME_LOCK_ORDER = "inf:home:lock";
export const HOME_PACK_ORDER = "inf:home:pack";
export const HOME_HOLDS_ORDER = "inf:home:holds";
export const HOME_REACH_ORDER = "inf:home:reach";
export const HOME_DIAL_ORDER = "inf:home:dial";
export const HOME_ARRIVE_STEPS_ORDER = "inf:home:arrive-steps";
export const HOME_PROGRAMS_ORDER = "inf:home:programs";

/**
 * The Ready list asking the destination whether each local server's
 * program is there (docs/devices.md, "The Ready list"): the contract
 * change's name (`src/shared/contract-changes/home-move-programs.md`). A
 * home asks `inf:home:programs` only of a computer whose hello lists it.
 */
export const HOME_MOVE_PROGRAMS_CHANGE = "home-move-programs";

/** How many local servers' programs one `inf:home:programs` names at most. */
export const HOME_PROGRAMS_MAX = 64;

/**
 * One local server's program as its command names it: a path, read from the
 * home folder when relative, or a name found on `path`, the search path the
 * command sets, or else the computer's own.
 */
export const homeProgramAskSchema = z.object({
  program: z.string().min(1).max(4096),
  path: z.string().max(32_768).optional(),
});
export type HomeProgramAsk = z.infer<typeof homeProgramAskSchema>;

/**
 * Small files crossing many to an order, and a large file's pieces with
 * their bytes compressed (docs/devices.md, "What crosses"): the contract
 * change's name (`src/shared/contract-changes/home-move-packs.md`). A home
 * moves only to a computer whose hello lists it.
 */
export const HOME_MOVE_PACKS_CHANGE = "home-move-packs";

/**
 * A move picking up what an earlier unfinished one left (docs/devices.md,
 * "Out of reach before the stop", "What an earlier move left"): the contract
 * change's name (`src/shared/contract-changes/home-move-resume.md`). A home
 * asks `inf:home:holds`, and sends `cancelled` with its abandon, only to a
 * computer whose hello lists it.
 */
export const HOME_MOVE_RESUME_CHANGE = "home-move-resume";

/**
 * A move checking it can reach the destination before Move now and before
 * the stop (docs/devices.md, "The Ready list"): the contract change's name
 * (`src/shared/contract-changes/home-move-reach.md`). A home moves only to a
 * computer whose hello lists it.
 */
export const HOME_MOVE_REACH_CHANGE = "home-move-reach";
export const HOME_MOVE_ADDED_ADDRESS_CHANGE = "home-move-added-address";

/**
 * The destination saying how far its arrive went while it runs
 * (docs/devices.md, "Where a move stands"): the contract change's name
 * (`src/shared/contract-changes/home-move-arrive-steps.md`). A home asks
 * `inf:home:arrive-steps` only of a computer whose hello lists it.
 */
export const HOME_MOVE_ARRIVE_STEPS_CHANGE = "home-move-arrive-steps";

/**
 * The arrive's own steps on the destination, in the order it takes them:
 * checking every file the list names, putting the record in place,
 * cloning each project, and starting the first mate.
 */
export const HOME_ARRIVE_PHASES = ["check", "place", "clone", "starting"] as const;
export type HomeArrivePhase = (typeof HOME_ARRIVE_PHASES)[number];

/**
 * Where a running arrive stands: files checked or put in place of the
 * list's files, or the project being cloned of all, by its place from 1.
 * `starting` counts nothing.
 */
export const homeArriveStepSchema = z.object({
  phase: z.enum(HOME_ARRIVE_PHASES),
  done: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
});
export type HomeArriveStep = z.infer<typeof homeArriveStepSchema>;

/** How long the destination listens after `inf:home:reach`, in milliseconds. */
export const HOME_REACH_LISTEN_MS = 60_000;

/**
 * Why the destination could not listen at an address it would offer:
 * `not-here`, the address is not one of its own now; `in-use`, another
 * program holds that port there; `failed`, any other refusal.
 */
export const homeReachListenFailureSchema = z.enum(["not-here", "in-use", "failed"]);
export type HomeReachListenFailure = z.infer<typeof homeReachListenFailureSchema>;

/** What the destination answers to `inf:home:reach`. */
export const homeReachAnswerSchema = z.object({
  /** Each address it would offer, and why it could not listen there, absent where it listens. */
  addresses: z
    .array(
      z.object({ address: dialAddressSchema, failure: homeReachListenFailureSchema.optional() }),
    )
    .max(PAIRING_LINK_ALSO_MAX + 1),
  /** Its own firewall that may keep devices out, as Devices reads a home's; absent when none is known to. */
  firewall: z.union([deviceFirewallSchema, windowsFirewallSchema]).optional(),
});
export type HomeReachAnswer = z.infer<typeof homeReachAnswerSchema>;

/**
 * Your other devices checking the destination too (docs/devices.md, "The
 * Ready list"): the contract change's name
 * (`src/shared/contract-changes/home-move-reach-devices.md`). A home asks a
 * computer that runs work `inf:home:dial`, and a window `inf:devices:reach`,
 * only when its hello lists it.
 */
export const HOME_MOVE_REACH_DEVICES_CHANGE = "home-move-reach-devices";

/**
 * A phone answering the same check (`src/shared/contract-changes/home-move-reach-phone.md`):
 * the home asks a phone `inf:devices:reach`, as a window, only when its hello lists it.
 */
export const HOME_MOVE_REACH_PHONE_CHANGE = "home-move-reach-phone";

/** What a device is asked to dial: the destination's addresses, and the pin of the key it must answer with. */
export const homeDialAskSchema = z.strictObject({
  addresses: z
    .array(dialAddressSchema)
    .min(1)
    .max(PAIRING_LINK_ALSO_MAX + 1),
  pin: z.string().min(1).max(128),
});
export type HomeDialAsk = z.infer<typeof homeDialAskSchema>;

/**
 * Why a device did not reach an address: `no-answer` in time, `refused` or
 * dropped, or `other-key`, another computer answered there.
 */
export const homeDialWhySchema = z.enum(["no-answer", "refused", "other-key"]);
export type HomeDialWhy = z.infer<typeof homeDialWhySchema>;

/** A device's answer: each address it was asked, with why where its key did not answer. */
export const homeDialAnswerSchema = z.object({
  addresses: z
    .array(z.object({ address: dialAddressSchema, why: homeDialWhySchema.optional() }))
    .max(PAIRING_LINK_ALSO_MAX + 1),
});
export type HomeDialAnswer = z.infer<typeof homeDialAnswerSchema>;

/** How many orders of a move's copy are on their way at once, unanswered. */
export const HOME_MOVE_ORDERS_IN_FLIGHT = 8;

/**
 * How many files one order of a record's copy names at most, a move's
 * `inf:home:pack` and a copy's `inf:standby:lacks` and `inf:standby:full`
 * alike (`STANDBY_FILES_PER_ORDER`).
 */
export const FILES_PER_ORDER = 4096;

/** A lock's ML-KEM-768 public half, SPKI DER as base64: 1,206 bytes (`standby-secrets-hybrid`). */
export const LOCK_HALF_KEY_CHARS = 1608;

/**
 * The Secrets crossing in a move (docs/devices.md, "Secrets in a move"): the
 * contract change's name (`src/shared/contract-changes/home-move-secrets.md`).
 * A home asks `inf:home:lock` only of a computer whose hello lists it.
 */
export const HOME_MOVE_SECRETS_CHANGE = "home-move-secrets";

/** The orders a home asks the computer it moves to (`home-move`). */
export const homeMoveOrders = {
  [HOME_READY_ORDER]: {
    effect: "read",
    request: z.tuple([]),
    response: homeMoveFactsSchema,
  },
  /**
   * One piece of one file, kept in the move's folder on the destination. A
   * piece asked again is written again at its offset, so a drop repeats it
   * safely; `complete` once the whole file is there and matches its hash.
   */
  [HOME_RECEIVE_ORDER]: {
    effect: "change",
    request: z.tuple([
      z.object({
        move: homeMoveIdSchema,
        path: recordPathSchema,
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        offset: z.number().int().nonnegative(),
        data: z.string().max(Math.ceil(PLACED_COPY_CHUNK_BYTES / 3) * 4),
      }),
    ]),
    response: z.object({ complete: z.boolean() }),
  },
  /**
   * Bytes of the record crossing: either whole small files, `files` naming
   * each one's size and SHA-256 in the order their bytes follow one another,
   * or one `piece` of a larger file at its offset, its SHA-256 on the piece
   * that ends it. `deflated` says the bytes are compressed with zlib's
   * deflate. The destination keeps a file only once its bytes match its size
   * and hash, and refuses the whole order otherwise; asked again, it writes
   * the same again. Answers how many files it kept whole.
   */
  [HOME_PACK_ORDER]: {
    effect: "change",
    request: z.tuple([
      z
        .object({
          move: homeMoveIdSchema,
          files: z.array(recordFileSchema).min(1).max(FILES_PER_ORDER).optional(),
          piece: z
            .object({
              path: recordPathSchema,
              size: z.number().int().nonnegative(),
              offset: z.number().int().nonnegative(),
              sha256: z
                .string()
                .regex(/^[0-9a-f]{64}$/)
                .optional(),
            })
            .optional(),
          deflated: z.boolean(),
          data: z.string().max(Math.ceil(PLACED_COPY_CHUNK_BYTES / 3) * 4),
        })
        .refine((order) => (order.files === undefined) !== (order.piece === undefined), {
          // i18n-exempt: a check of the order, never shown
          message: "either files or one piece",
        }),
    ]),
    response: z.object({ kept: z.number().int().nonnegative() }),
  },
  /**
   * Which of these files the destination lacks for this move, by their place
   * in the list, as a kept copy's `inf:standby:lacks` answers
   * (`home-move-resume`). A file this move already kept whole is not lacking;
   * one an earlier move that never reached the stop left there with the same
   * path, size and SHA-256 is taken into this move and is not lacking
   * either; one left there with other bytes is removed.
   */
  [HOME_HOLDS_ORDER]: {
    effect: "change",
    request: z.tuple([
      z.object({
        move: homeMoveIdSchema,
        files: z.array(recordFileSchema).min(1).max(FILES_PER_ORDER),
      }),
    ]),
    response: z.object({ lacks: z.array(z.number().int().nonnegative()) }),
  },
  /**
   * The move's commit: the destination checks every file the manifest names,
   * puts the record in place as its own with the next home number, and
   * starts its first mate. Asked again after it answered, it answers the same.
   */
  [HOME_ARRIVE_ORDER]: {
    effect: "change",
    request: z.tuple([
      z.object({
        move: homeMoveIdSchema,
        homeNumber: z.number().int().min(2),
        manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    ]),
    response: z.object({
      addresses: z
        .array(dialAddressSchema)
        .min(1)
        .max(PAIRING_LINK_ALSO_MAX + 1),
      started: z.boolean(),
    }),
  },
  /**
   * Listens up to `HOME_REACH_LISTEN_MS` at each address the destination
   * would offer, with TLS 1.3 and the key it joined with, closing each
   * connection after its handshake, so the old home can dial there pinned
   * to that key before Move now and before the stop (`home-move-reach`).
   * Asked again, it listens on from then.
   */
  [HOME_REACH_ORDER]: {
    effect: "read",
    request: z.tuple([]),
    response: homeReachAnswerSchema,
  },
  /**
   * Dials each address at once, pinned to `pin`, for `REACH_DIAL_MS` each,
   * and answers each with why where that key did not answer: the old home
   * asks each computer that runs work this while the destination listens
   * for its reach check (`home-move-reach-devices`).
   */
  /**
   * Which of these programs the destination does not have, by their place
   * in the list (`home-move-programs`): what each local server the
   * integrations run would start there after the move.
   */
  [HOME_PROGRAMS_ORDER]: {
    effect: "read",
    request: z.tuple([z.array(homeProgramAskSchema).min(1).max(HOME_PROGRAMS_MAX)]),
    response: z.object({
      missing: z.array(z.number().int().nonnegative()).max(HOME_PROGRAMS_MAX),
    }),
  },
  [HOME_DIAL_ORDER]: {
    effect: "read",
    request: z.tuple([homeDialAskSchema]),
    response: homeDialAnswerSchema,
  },
  /**
   * Where this move's arrive stands while it runs, or null while none runs
   * here (`home-move-arrive-steps`). It reads only: the old home asks it
   * every few seconds beside the arrive, for the move panel's start row,
   * and nothing the move decides waits on it.
   */
  [HOME_ARRIVE_STEPS_ORDER]: {
    effect: "read",
    request: z.tuple([z.object({ move: homeMoveIdSchema })]),
    response: homeArriveStepSchema.nullable(),
  },
  /**
   * The lock the Secrets cross sealed to, for this move: the destination
   * reads its own lock, or makes one when it keeps none, and answers its
   * public half (X25519, SPKI DER as base64); null when it cannot keep one
   * now. A lock made for the move goes with the move's abandon.
   */
  [HOME_LOCK_ORDER]: {
    effect: "change",
    /** `hybrid` asks the lock's ML-KEM half too (`standby-secrets-hybrid`). */
    request: z.tuple([z.object({ move: homeMoveIdSchema, hybrid: z.boolean().optional() })]),
    response: z.object({
      key: z.string().min(1).max(200).nullable(),
      /** The lock's ML-KEM-768 public half, when asked and this computer keeps one. */
      pq: z.string().min(1).max(LOCK_HALF_KEY_CHARS).optional(),
    }),
  },
  /**
   * A move that did not finish: its folder on the destination goes. While its
   * arrive still runs it is refused, and a half-finished arrive is undone first.
   */
  [HOME_ABANDON_ORDER]: {
    effect: "change",
    /**
     * `cancelled`, the captain cancelled the move (`home-move-resume`): every
     * folder an earlier unfinished move left there goes too.
     */
    request: z.tuple([z.object({ move: homeMoveIdSchema, cancelled: z.boolean().optional() })]),
    /**
     * `dropped` once nothing of the move is in place there: false while its
     * arrive still runs, or once it arrived, so the old home never starts its
     * first mate again beside the new one.
     */
    response: z.object({ dropped: z.boolean() }),
  },
} as const;
export type HomeMoveOrderChannel = keyof typeof homeMoveOrders;
export const HOME_MOVE_ORDER_CHANNELS = Object.keys(homeMoveOrders) as HomeMoveOrderChannel[];
export function isHomeMoveOrderChannel(channel: string): channel is HomeMoveOrderChannel {
  return Object.hasOwn(homeMoveOrders, channel);
}

/** The longest line of the Ready list or step of a move, in characters. */
export const HOME_MOVE_TEXT_MAX = 600;

/** `text` cut to `HOME_MOVE_TEXT_MAX`, ending in an ellipsis where it was cut, so it passes the schemas below. */
export function homeMoveText(text: string): string {
  const chars = Array.from(text);
  return chars.length <= HOME_MOVE_TEXT_MAX
    ? text
    : `${chars.slice(0, HOME_MOVE_TEXT_MAX - 1).join("")}…`;
}

/**
 * One line of the Ready list (docs/devices.md, "The Ready list"): a gap on
 * the destination the captain should know before the click. `blocks` keeps
 * the move from starting; `notes` says what will differ after it.
 */
export const homeMoveGapSchema = z.object({
  id: z.string().min(1).max(64),
  level: z.enum(["blocks", "notes"]),
  text: z.string().min(1).max(HOME_MOVE_TEXT_MAX),
  /**
   * A line short of disk space offers Look for space to free while a runbook
   * offers the look (`home-move-look-for-space.md`); an older home sends neither field.
   */
  offer: z.literal("cleanup-look").optional(),
  /**
   * A line saying the destination answered at none of its addresses
   * (`home-move-reach`): each address dialed with why it did not answer, in
   * mono, and the command that lets devices in through its firewall, when
   * it reported one.
   */
  tried: z
    .array(z.object({ address: z.string().min(1).max(300), why: z.string().min(1).max(300) }))
    .max(PAIRING_LINK_ALSO_MAX + 1)
    .optional(),
  way: z.string().min(1).max(2000).optional(),
  /**
   * A note shown in `--warn` that still lets the move start: a device that
   * reached none of the destination's addresses (`home-move-reach-devices`),
   * with `tried`. An older view shows it as any note.
   */
  tone: z.literal("warn").optional(),
  /** The disk's free space and what the move needs there, in bytes, beside `offer`. */
  space: z
    .object({
      freeBytes: z.number().int().nonnegative(),
      needBytes: z.number().int().nonnegative(),
    })
    .optional(),
});
export type HomeMoveGap = z.infer<typeof homeMoveGapSchema>;

export const homeMoveReadySchema = z.object({
  deviceId: z.string().min(1).max(64),
  name: z.string().min(1).max(160),
  gaps: z.array(homeMoveGapSchema).max(64),
  canGiveAddress: z.literal(true).optional(),
  addressCheck: z.enum(["reached", "other-key", "no-answer"]).optional(),
});
export type HomeMoveReady = z.infer<typeof homeMoveReadySchema>;

/**
 * The move's six steps in the order they run, each one segment of the move
 * panel's bar (docs/devices.md, "Where a move stands").
 */
export const HOME_MOVE_STEPS = ["tasks", "projects", "list", "copy", "last", "start"] as const;
export type HomeMoveStepId = (typeof HOME_MOVE_STEPS)[number];

/** Times are milliseconds since the epoch on the computer the first mate moves from. */
export const homeMoveStepSchema = z.object({
  id: z.enum(HOME_MOVE_STEPS),
  /** `waiting` and `failed` are the running step's own states: it waits for the destination, or the move failed there. */
  state: z.enum(["next", "now", "waiting", "failed", "done"]),
  /** Whole percent of the move this step stands for; the six add up to 100. */
  share: z.number().int().min(0).max(100),
  /** How much of this step is done, from 0 to 1; it only grows across one move. */
  fill: z.number().min(0).max(1),
  /** Items: started tasks moved of those asked, projects sent of all, files listed of the files counted. */
  done: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
  /** Bytes crossed of the bytes to cross; before the step starts, `ofBytes` is its measured size. */
  bytes: z.number().int().nonnegative().optional(),
  ofBytes: z.number().int().nonnegative().optional(),
  startedAt: z.number().int().nonnegative().optional(),
  endedAt: z.number().int().nonnegative().optional(),
  /**
   * The start's own step on the destination while it runs, as its arrive
   * last answered, with `done` and `total` its count (`home-move-arrive-steps`);
   * absent while the destination has not said, or cannot.
   */
  phase: z.enum(HOME_ARRIVE_PHASES).optional(),
});
export type HomeMoveStep = z.infer<typeof homeMoveStepSchema>;

/** Each step of a move with when it began, when the first mate stopped, and the copy's recent rate. */
export const homeMoveStepsSchema = z.object({
  /** Absent on a move a launch took up again after the stop, whose start this computer no longer knows. */
  startedAt: z.number().int().nonnegative().optional(),
  pausedAt: z.number().int().nonnegative().optional(),
  steps: z.array(homeMoveStepSchema).max(HOME_MOVE_STEPS.length),
  /** Bytes a minute the record's copy crossed over its last two minutes, once it has copied for a minute. */
  rate: z.number().nonnegative().optional(),
  /** The Secrets are kept here and do not go along, as the move's first and last words say. */
  secretsStay: z.literal(true).optional(),
});
export type HomeMoveSteps = z.infer<typeof homeMoveStepsSchema>;

/** The whole move's share done, from 0 to 1: each step's share times how much of it is done. */
export function moveShare(steps: readonly Pick<HomeMoveStep, "share" | "fill">[]): number {
  return steps.reduce((sum, step) => sum + step.share * step.fill, 0) / 100;
}

/** Where a move stands, pushed whole at each change (`inf:home-move:progress`). */
export const homeMoveProgressSchema = z.object({
  deviceId: z.string().min(1).max(64),
  name: z.string().min(1).max(160),
  stage: z.enum(["tasks", "copying", "stopping", "arriving", "moved", "failed", "cancelled"]),
  /** Bytes of the record's copy crossed of its total, on a step of the copy; any other count is in `text`. */
  done: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
  text: z.string().min(1).max(HOME_MOVE_TEXT_MAX),
  /**
   * The destination stayed out of reach so long that the captain may start
   * the first mate here again (docs/devices.md, "A destination that never answers").
   */
  startHere: z.literal(true).optional(),
  /** Each step of the move, beside `stage` and `text` (contract change `home-move-steps`); an older home sends none. */
  move: homeMoveStepsSchema.optional(),
});
export type HomeMoveProgress = z.infer<typeof homeMoveProgressSchema>;
