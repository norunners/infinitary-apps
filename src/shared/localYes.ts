import { z } from "zod";
import * as m from "./i18n/messages.generated";

/**
 * A yes at the computer itself (docs/managed-policy.md, "A yes on this
 * computer"): where its administrator's policy sets `requireLocalApproval`,
 * another device drives nothing there until the person at that computer says
 * yes. These are the shapes every side reads: what is asked, what a yes
 * holds, and the typed refusal an order carries back while it waits or after
 * Not now.
 */

/**
 * What another device asks to do here:
 * - `session`: open a crew conversation here, or give one words (a prompt or a steer);
 * - `files`: list a folder here or set a file aside to copy it off;
 * - `update`: replace Infinitary here, by the home's copy, a download, a build or a package;
 * - `control`: a window or a phone controlling this computer's first mate.
 */
export const localYesKindSchema = z.enum(["session", "files", "update", "control"]);
export type LocalYesKind = z.infer<typeof localYesKindSchema>;

/** How long one yes lets its device drive this computer: the captain's pick, 8 hours. */
export const LOCAL_YES_MS = 8 * 60 * 60_000;

/**
 * How long a Not now holds after it is answered: an order or a connection
 * from that device for the same thing is refused at once, without asking
 * again, so a phone that dials again or a home that tries the order again
 * does not raise the same question over and over.
 */
export const LOCAL_NOT_NOW_MS = 10 * 60_000;

/** The most asks one computer keeps waiting; an order past it is refused, not asked. */
export const LOCAL_YES_ASKS_MAX = 32;

const nameSchema = z.string().min(1).max(256);

/** What an update's ask names for a version its side did not say, as from a home before `local-yes`. */
export const UNKNOWN_VERSION = "unknown";

/** The two versions an update names: this computer's own and the one it would become. */
export const localYesVersionsSchema = z.object({
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
});
export type LocalYesVersions = z.infer<typeof localYesVersionsSchema>;

/** One question waiting for the person at this computer. */
export const localYesAskSchema = z.object({
  id: z.string().uuid(),
  deviceId: z.string().min(1).max(256),
  /** The asking device's name, as this computer knows it. */
  device: nameSchema,
  kind: localYesKindSchema,
  /** An update's two versions; absent for every other kind. */
  versions: localYesVersionsSchema.optional(),
  /** When it was first asked, in ms since the epoch. */
  at: z.number(),
});
export type LocalYesAsk = z.infer<typeof localYesAskSchema>;

/** One yes standing for a device: everything but an update, until `until`. */
export const localYesGrantSchema = z.object({
  deviceId: z.string().min(1).max(256),
  device: nameSchema,
  at: z.number(),
  until: z.number(),
});
export type LocalYesGrant = z.infer<typeof localYesGrantSchema>;

/**
 * What the computer's own file holds (`local-yes.json`), written by its
 * running process alone: whether its policy asks, the asks waiting and the
 * yeses standing. An update's yes is never kept: it is spent by the one
 * update it answered.
 */
export const localYesStateSchema = z.object({
  version: z.literal(1),
  required: z.boolean(),
  asks: z.array(localYesAskSchema).max(LOCAL_YES_ASKS_MAX),
  yeses: z.array(localYesGrantSchema).max(256),
});
export type LocalYesState = z.infer<typeof localYesStateSchema>;

/** The file under a computer's data folder that keeps the yes. */
export const LOCAL_YES_FILE = "local-yes.json";
/** The file naming the running process's door, port and key, for this computer's own window and commands. */
export const LOCAL_YES_DOOR_FILE = "local-yes-door.json";

/**
 * The typed refusal an order carries in its `result` frame beside the error's
 * words (`local-yes.md`): `waiting` while the person at `computer` has not
 * answered, `refused` after their Not now. A home before the change reads the
 * words alone.
 */
export const localYesRefusalSchema = z.object({
  kind: z.literal("local-yes"),
  state: z.enum(["waiting", "refused"]),
  computer: nameSchema,
});
export type LocalYesRefusalShape = z.infer<typeof localYesRefusalSchema>;

/** What one answer from this computer's own person says. */
export const localYesAnswerSchema = z.enum(["allow", "not-now"]);
export type LocalYesAnswer = z.infer<typeof localYesAnswerSchema>;

/**
 * What this computer's window, notification or command sends the running
 * process through its door: answer one ask, end the yeses standing (one
 * device's, or every one), or read the state.
 */
export const localYesDoorRequestSchema = z.discriminatedUnion("verb", [
  z.object({
    verb: z.literal("answer"),
    ask: z.string().uuid().optional(),
    /** Answers every ask of the device so named, when no ask id is given. */
    device: nameSchema.optional(),
    answer: localYesAnswerSchema,
  }),
  z.object({ verb: z.literal("end"), device: nameSchema.optional() }),
  z.object({ verb: z.literal("state") }),
  /**
   * The home's update over Remote Login, to `to`, asks the yes here as its
   * order over the connection does; the run names the home and this
   * computer's own version.
   */
  z.object({ verb: z.literal("update"), to: z.string().min(1).max(64) }),
]);
export type LocalYesDoorRequest = z.infer<typeof localYesDoorRequestSchema>;

export const localYesDoorAnswerSchema = z.union([
  z.object({
    ok: z.literal(true),
    state: localYesStateSchema,
    answered: z.number().int(),
    /** An update's wait or refusal (`update`); absent when it may run. */
    refusal: localYesRefusalSchema.optional(),
  }),
  z.object({ ok: z.literal(false), refused: z.string() }),
]);
export type LocalYesDoorAnswer = z.infer<typeof localYesDoorAnswerSchema>;

/** The door's own file: where the running process listens, and the key it reads. */
export const localYesDoorSchema = z.object({
  port: z.number().int().min(1).max(65535),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  pid: z.number().int().positive(),
});
export type LocalYesDoor = z.infer<typeof localYesDoorSchema>;

/**
 * What this computer's window reads of the yes of the work it runs for
 * another first mate: that run's state, or null when no run here keeps a
 * door; `failed` when the door did not take the last answer.
 */
export const localYesWorkStateSchema = z.object({
  state: localYesStateSchema.nullable(),
  failed: z.boolean(),
});
export type LocalYesWorkState = z.infer<typeof localYesWorkStateSchema>;

/** What one ask asks to do, as the window's sheet and the notification say it. */
export function localYesAsksTo(ask: Pick<LocalYesAsk, "kind" | "versions">): string {
  switch (ask.kind) {
    case "session":
      return m.localYesSession();
    case "files":
      return m.localYesFiles();
    case "update":
      return m.localYesUpdate({
        from: ask.versions?.from ?? UNKNOWN_VERSION,
        to: ask.versions?.to ?? UNKNOWN_VERSION,
      });
    case "control":
      return m.localYesControl();
  }
}
