import { z } from "zod";
import {
  DIAGNOSTIC_VERSION_PATTERN,
  PHONE_DEVICES,
  PHONE_DIAGNOSTIC_EVENT_NAMES,
  PHONE_SCENE_LEVELS,
  type PhoneDiagnosticEventName,
} from "./diagnostics";

/**
 * The two switches (roadmap 1.4; captain locks F2b and F4c; Diagnostics on by default since the captain's decision
 * of 2026-09-22, and widened to the event set by the captain the same day):
 * what may leave this machine FOR US. No feature is gated on either.
 *
 * - `diagnostics`: the events `src/shared/diagnostics.ts` declares - the
 *   app launching, a Firstmate turn ending or failing, and the first-run
 *   funnel, and a paired phone's own events under its own ID - each with
 *   enum/boolean/number fields, the app version and an
 *   anonymous random install ID, and never a transcript, a prompt, code, a
 *   card body or anything else a person wrote. It is ON by default (the
 *   switch is the opt-out), and nothing goes until the person has been
 *   told: the first-launch notice or the Settings viewer painted.
 * - `contribution`: redacted records of the Firstmate's own decisions (the
 *   R2 `decided` events, the shapes the corpus export packages). Off by
 *   default; it has no destination until the terms are published, and the
 *   switch is absent from every build until then (`DATA_TERMS.published`).
 *
 * Each switch remembers when the person was first SHOWN what it sends (the
 * first-launch notice or the viewer painted) and when it last SENT
 * anything; nothing is sent before the first showing.
 *
 * `ask` is the one-time ask at local-model enablement (F4c): asked once,
 * answered once, never repeated by the app on its own.
 */

export const DATA_TERMS = {
  /**
   * Only published contribution terms can enable this: it puts
   * the contribution switch on the General tab and lets the ask fire.
   */
  published: false,
  version: "unpublished",
} as const;

/**
 * One event a paired phone hands its computer (docs/sharing.md, "A phone's
 * events"): a declared `ios_*` name, its fields, the phone's own app
 * version and when it happened on the phone. The computer keeps it only
 * while its own Diagnostics would send.
 */
export const phoneDiagnosticSchema = z
  .strictObject({
    name: z.enum(
      PHONE_DIAGNOSTIC_EVENT_NAMES as [PhoneDiagnosticEventName, ...PhoneDiagnosticEventName[]],
    ),
    data: z.strictObject({
      device: z.enum(PHONE_DEVICES),
      // Only `ios_scene_level` carries it, and it always does (`contract-changes/phone-scene-level.md`).
      level: z.enum(PHONE_SCENE_LEVELS).optional(),
    }),
    version: z.string().regex(DIAGNOSTIC_VERSION_PATTERN),
    at: z.number().int().nonnegative(),
  })
  .refine((event) => (event.name === "ios_scene_level") === (event.data.level !== undefined), {
    path: ["data", "level"],
  });
export type PhoneDiagnostic = z.infer<typeof phoneDiagnosticSchema>;

export const sharingChannelSchema = z.enum(["diagnostics", "contribution"]);
export type SharingChannel = z.infer<typeof sharingChannelSchema>;

export const sharingSwitchSchema = z.strictObject({
  enabled: z.boolean(),
  /** When the person was first shown what this channel sends; null = never, so nothing sent. */
  viewedAt: z.number().nullable(),
  sentAt: z.number().nullable(),
});
export type SharingSwitch = z.infer<typeof sharingSwitchSchema>;

/**
 * One event recorded and not yet accepted by the endpoint: its declared
 * name and data (`src/shared/diagnostics.ts`). Kept on the row so a send
 * that failed, or one waiting for the person to be told, survives a
 * relaunch; the body is built from it at send time. Loose on purpose - an
 * entry the policy no longer allows is dropped unsent, never a row that
 * fails to parse.
 */
export const pendingDiagnosticSchema = z.strictObject({
  at: z.number(),
  name: z.string(),
  data: z.record(z.string(), z.unknown()),
  /** The paired phone a phone event came from: its install ID is that phone's own. */
  phone: z.string().optional(),
  /** The phone's own app version, which a phone event carries in place of this app's. */
  version: z.string().optional(),
});
export type PendingDiagnostic = z.infer<typeof pendingDiagnosticSchema>;

/** One paired phone's install ID and the first-run steps it has reached. */
export const phoneDiagnosticsSchema = z.strictObject({
  installId: z.string(),
  milestones: z.array(z.string()).default([]),
});
export type PhoneDiagnostics = z.infer<typeof phoneDiagnosticsSchema>;

/**
 * Diagnostics' row: the switch, plus the anonymous install ID (a random
 * UUID; null while the switch is off - turning it back on mints a new one)
 * and what the install has recorded. The new keys default, so a row
 * written before them still parses.
 */
export const diagnosticsSwitchSchema = sharingSwitchSchema.extend({
  installId: z.string().nullable().default(null),
  /** The first-run milestones this install has reached, each sent once at most. */
  milestones: z.array(z.string()).default([]),
  /** Recorded events not yet accepted by the endpoint, oldest first. */
  pending: z.array(pendingDiagnosticSchema).default([]),
  /**
   * Each paired phone that handed an event while Diagnostics was on, by its
   * device id: the phone's own install ID and first-run steps. Dropped with
   * the switch, and when the phone leaves the list (docs/sharing.md, "A
   * phone's events").
   */
  phones: z.record(z.string(), phoneDiagnosticsSchema).default({}),
});
export type DiagnosticsSwitch = z.infer<typeof diagnosticsSwitchSchema>;

export const sharingAskAnswerSchema = z.enum(["contribute", "not-now"]);
export type SharingAskAnswer = z.infer<typeof sharingAskAnswerSchema>;

export const sharingAskSchema = z.strictObject({
  askedAt: z.number().nullable(),
  answeredAt: z.number().nullable(),
  answer: sharingAskAnswerSchema.nullable(),
});
export type SharingAsk = z.infer<typeof sharingAskSchema>;

export const sharingSchema = z.strictObject({
  diagnostics: diagnosticsSwitchSchema,
  contribution: sharingSwitchSchema,
  ask: sharingAskSchema,
});
export type Sharing = z.infer<typeof sharingSchema>;

const OFF: SharingSwitch = { enabled: false, viewedAt: null, sentAt: null };

/**
 * A fresh install: Diagnostics on (sending once the person has been told;
 * the install ID is minted at boot), contribution off. A row already
 * written keeps whatever it says, so a switch someone turned off stays off.
 */
export const DEFAULT_SHARING: Sharing = {
  diagnostics: {
    enabled: true,
    viewedAt: null,
    sentAt: null,
    installId: null,
    milestones: [],
    pending: [],
    phones: {},
  },
  contribution: OFF,
  ask: { askedAt: null, answeredAt: null, answer: null },
};

/** The row plus what the window needs to render it honestly. */
const sharingViewObject = sharingSchema.extend({
  /** False hides the contribution switch and refuses to turn it on. */
  termsPublished: z.boolean(),
  termsVersion: z.string(),
  /**
   * The host diagnostics go to, for the person to read; null when this
   * build has no destination at all (a source or dev build), in which case
   * the switch is a preference for a build that has one and nothing sends.
   */
  diagnosticsDestination: z.string().nullable(),
  /** The local model was enabled and the ask has not been answered yet. */
  askPending: z.boolean(),
  /**
   * The administrator's policy turns Diagnostics off on this computer
   * (docs/managed-policy.md); left out by a home without the key.
   */
  diagnosticsLocked: z.literal(true).optional(),
});
// Interfaces, so the four channels that answer with the view print its name
// rather than its whole shape (TS7056 on the IPC contract, as ManagedPolicy).
export interface SharingView extends z.output<typeof sharingViewObject> {}
export interface SharingViewInput extends z.input<typeof sharingViewObject> {}
export const sharingViewSchema: z.ZodType<SharingView, SharingViewInput> = sharingViewObject;

/** One event exactly as its request body reads on the wire. */
export const diagnosticRecordSchema = z.strictObject({
  at: z.number(),
  name: z.string(),
  body: z.record(z.string(), z.unknown()),
});
export type DiagnosticRecord = z.infer<typeof diagnosticRecordSchema>;

/**
 * What would leave, and what did: the payload viewer's value. Pending is
 * every recorded event the endpoint has not accepted yet, as the body it
 * will go as (empty while the switch is off: nothing is recorded then);
 * sent is the most recent history, so a record is inspectable after the
 * fact as the terms promise.
 */
export const sharingPreviewSchema = z.strictObject({
  diagnostics: z.strictObject({
    pending: z.array(diagnosticRecordSchema),
    sent: z.array(diagnosticRecordSchema),
  }),
  contribution: z.strictObject({
    /** The newest pending decision records, redacted; `pendingCount` is the whole backlog. */
    pending: z.array(z.record(z.string(), z.unknown())),
    pendingCount: z.number(),
  }),
});
export type SharingPreview = z.infer<typeof sharingPreviewSchema>;

/**
 * What Diagnostics sends, in one sentence: the same words the first-launch
 * notice and the alpha notice use (`docs/sharing.md`).
 */
export const DIAGNOSTICS_SUMMARY =
  "Anonymous events - the app opening, your first mate finishing or failing a turn, how far first-time setup has come, and on an iPhone, iPad or Android phone you pair the app opening, being set up, a message sent and a card answered, and on an Android phone how smoothly its crew scene draws - with the app version and a random install ID that resets when Diagnostics is turned off and back on.";

/** The first-launch notice's words, under the input. */
export const DIAGNOSTICS_NOTICE_TEXT =
  "Infinitary sends anonymous usage events, from this computer and any phone you pair, with a random install ID, reset when you turn them off and on - never what you type. Turn off here or in Settings.";

/** The viewer's empty waiting list, by whether Diagnostics is on. */
export const DIAGNOSTICS_NOTHING_WAITING = {
  on: "Nothing waiting: everything recorded has been sent.",
  off: "Nothing is recorded while Diagnostics is off.",
} as const;
