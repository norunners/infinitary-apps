import { z } from "zod";
import { KEY_TEXT_PATTERN } from "./devices";

/**
 * Card pushes to a phone (docs/phone-push.md): the shapes a paired phone,
 * its computer and Infinitary's relay agree on. The computer seals each card
 * for one phone under that phone's own key; the relay forwards bytes it
 * cannot read.
 */

/** Where a computer posts every card push: Infinitary's relay (docs/architecture.md §1). */
export const PHONE_PUSH_RELAY = "https://push.getinfinitary.com/v1/push";

/**
 * Where a computer posts a withdrawal, beside `PHONE_PUSH_RELAY` on the same
 * relay (or a development run's stand-in): its `withdraw` request.
 */
export function phoneWithdrawRelay(pushRelay: string): string {
  return new URL("withdraw", pushRelay).toString();
}

/**
 * Which of Apple's push services a phone's address belongs to: production for
 * TestFlight and App Store builds, development (Apple's sandbox) for builds
 * signed for development. An Android phone's address is always production.
 */
export const phonePushEnvironmentSchema = z.enum(["production", "development"]);
export type PhonePushEnvironment = z.infer<typeof phonePushEnvironmentSchema>;

/**
 * Which push service carries a phone's pushes (contract change
 * `phone-push-fcm`): Apple's for an iPhone or iPad, Google's Firebase Cloud
 * Messaging for an Android phone. A registration or letter without one means
 * Apple's, as every one did before the change.
 */
export const phonePushServiceSchema = z.enum(["apns", "fcm"]);
export type PhonePushService = z.infer<typeof phonePushServiceSchema>;

/** The phone's push address from Apple, lowercase hexadecimal, as the relay takes it. */
export const apnsTokenSchema = z.string().regex(/^(?:[0-9a-f]{2}){32,100}$/);
/**
 * The phone's registration token from FCM, as the relay takes it: FCM
 * publishes no exact form, so the range is wide enough for every token seen
 * and short enough that a renew letter carrying one stays inside the relay's
 * 1,024-character letter.
 */
export const fcmTokenSchema = z.string().regex(/^[A-Za-z0-9_:-]{64,512}$/);
/** The relay's grant for a push address: its expiry in seconds, a dot and its signature. */
export const phonePushGrantSchema = z.string().regex(/^\d{10}\.[A-Za-z0-9_-]{43}$/);
/** A phone's sealing key for one computer, 32 bytes in base64url. */
export const phonePushKeySchema = z.string().regex(KEY_TEXT_PATTERN);

const registrationRest = {
  /** The relay's grant for that address. */
  grant: phonePushGrantSchema,
  /** The phone's sealing key. */
  key: phonePushKeySchema,
  /**
   * The phone removes notifications a withdrawal names (contract change
   * `phone-push-withdraw`). A phone sends it only to a computer that lists
   * that change, since an older computer's registration refuses it.
   */
  withdrawals: z.literal(true).optional(),
};

/**
 * What a paired phone hands its computer (`inf:devices:push`): its push
 * address and which service it belongs to, the grant the relay sent that
 * address, and the AES-256-GCM key it seals with, 32 random bytes in
 * base64url. The computer keeps it beside the phone's device entry and
 * forgets it with the entry. The token and grant take the relay's own shapes,
 * so a registration the relay would refuse is refused here. An Android phone
 * names `service: "fcm"`, and only to a computer that lists `phone-push-fcm`,
 * since an older computer's registration refuses a field it does not know.
 */
export const phonePushRegistrationSchema = z.union([
  z.strictObject({
    service: z.literal("apns").optional(),
    token: apnsTokenSchema,
    environment: phonePushEnvironmentSchema,
    ...registrationRest,
  }),
  z.strictObject({
    service: z.literal("fcm"),
    token: fcmTokenSchema,
    environment: z.literal("production"),
    ...registrationRest,
  }),
]);
export type PhonePushRegistration = z.infer<typeof phonePushRegistrationSchema>;

/** One phone the computer pushes to (`DevicePairing.pushTargets`), with its registration. */
export type PhonePushTarget = {
  deviceId: string;
  registration: PhonePushRegistration;
};

/**
 * What the computer answers a phone's registration: whether it keeps it.
 * False for null, and for a grant the relay already refused this run (it
 * expired, the relay's key changed, or Apple no longer takes the address):
 * then the phone gets a new registration from the relay and hands that.
 * Registering costs the phone one of Apple's background pushes, so the phone
 * registers only on this answer, near its grant's expiry, or when its push
 * address or environment changed, and hands what it holds on each welcome.
 */
export const phonePushAnswerSchema = z.strictObject({ kept: z.boolean() });
export type PhonePushAnswer = z.infer<typeof phonePushAnswerSchema>;

/** The most waiting cards and working tasks a glance names, as the widget's record keeps (`PhoneGlance`). */
export const GLANCE_CARD_LIMIT = 4;
export const GLANCE_TASK_LIMIT = 3;

/**
 * What the computer adds to each sealed card push and withdrawal for the
 * phone's Home Screen widget (docs/phone-push.md, "What the widget is told"):
 * what the phone's Home would show of this computer at `at`, in milliseconds by the
 * computer's clock. The counts are the Filter's All projects totals, `open`
 * how many cards of the open stack wait, and the rows the first of them; a
 * push that has no room for every row names fewer, never other counts. A
 * phone without the change ignores it.
 */
export const phonePushGlanceSchema = z.strictObject({
  at: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
  working: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  cards: z
    .array(
      z.strictObject({
        id: z.string(),
        task: z.string().optional(),
        /** The card's task key, such as WEB-212. */
        key: z.string().optional(),
        title: z.string(),
        /** What the card asks: a merge, a choice among its buttons, or only to be read. */
        ask: z.enum(["merge", "decision", "note"]),
        /** The name of its task's project. */
        project: z.string().optional(),
      }),
    )
    .max(GLANCE_CARD_LIMIT),
  tasks: z
    .array(z.strictObject({ id: z.string(), key: z.string(), title: z.string() }))
    .max(GLANCE_TASK_LIMIT),
});
export type PhonePushGlance = z.infer<typeof phonePushGlanceSchema>;

/**
 * What one sealed push says once the phone opens it: a new card or an
 * answered reply, the card to open on a tap, and the words the Mac's own
 * notification shows.
 */
export const phonePushCardSchema = z.strictObject({
  v: z.literal(1),
  kind: z.enum(["card", "reply"]),
  cardId: z.string(),
  title: z.string(),
  body: z.string(),
  /**
   * This push's own random name, never given to another: a withdrawal names
   * the pushes it withdraws, so the phone keeps any other push of the same
   * card, such as a newer reply. An older computer sends none, and a
   * notification without one is never withdrawn.
   */
  push: z.string().min(1).optional(),
  /** What the widget shows of this computer as the push goes (`phonePushGlanceSchema`). */
  glance: phonePushGlanceSchema.optional(),
});
export type PhonePushCard = z.infer<typeof phonePushCardSchema>;

/**
 * What one sealed withdrawal says once the phone opens it: the cards whose
 * notifications the phone removes, newest first, each with the pushes of it
 * that were withdrawn (`PhonePushCard.push`); the phone removes only those,
 * so another push of the same card keeps its notification. It names every
 * card withdrawn since the phone last handed its registration, as many as
 * fit, because iOS keeps only the newest silent push for an app.
 */
export const phonePushWithdrawalSchema = z.strictObject({
  v: z.literal(1),
  kind: z.literal("withdraw"),
  cards: z.array(z.strictObject({ cardId: z.string(), pushes: z.array(z.string().min(1)) })),
  /** What the widget shows of this computer as the withdrawal goes (`phonePushGlanceSchema`). */
  glance: phonePushGlanceSchema.optional(),
});
export type PhonePushWithdrawal = z.infer<typeof phonePushWithdrawalSchema>;

/**
 * What the computer posts to the relay, a card push or a withdrawal alike:
 * nothing the relay could read of the cards.
 */
export const phonePushRelayRequestSchema = z.strictObject({
  token: z.string(),
  environment: phonePushEnvironmentSchema,
  grant: z.string(),
  /** The registration's service; the relay reads a request without one as Apple's. */
  service: phonePushServiceSchema,
  /** base64url of the 12-byte nonce, then the ciphertext, then the 16-byte tag. */
  sealed: z.string(),
});
export type PhonePushRelayRequest = z.infer<typeof phonePushRelayRequestSchema>;

/**
 * Where the phone leaves a sealed letter for one computer it keeps, beside
 * `PHONE_PUSH_RELAY` on the same relay: its `letter` request
 * (docs/phone-push.md, "Letters").
 */
export function phoneLetterRelay(pushRelay: string): string {
  return new URL("letter", pushRelay).toString();
}

/** Where a computer reads its box: the relay's `letter/read` request. */
export function phoneLetterReadRelay(pushRelay: string): string {
  return new URL("letter/read", pushRelay).toString();
}

/**
 * The HKDF-SHA256 info strings a phone and one computer derive a letter's box
 * and its sealing key with, from that computer's sealing key, with no salt.
 * The box names where the letter waits; the relay sees it, never the key.
 */
export const LETTER_BOX_INFO = "infinitary-push letter box v1";
export const LETTER_SEAL_INFO = "infinitary-push letter seal v1";

/**
 * What one letter says once a computer opens it: renew, with the phone's
 * current push address, its service and environment (absent service meaning
 * Apple's) and the relay's grant for them; or stop,
 * when the phone forgot this computer. `at` is when the phone wrote it, in
 * milliseconds since 1970 by the phone's clock: a computer takes a letter
 * only when it is newer than the last it took.
 */
export const phonePushLetterSchema = z.union([
  z.strictObject({
    v: z.literal(1),
    kind: z.literal("renew"),
    service: z.literal("apns").optional(),
    token: apnsTokenSchema,
    environment: phonePushEnvironmentSchema,
    grant: phonePushGrantSchema,
    at: z.number().int().nonnegative(),
  }),
  z.strictObject({
    v: z.literal(1),
    kind: z.literal("renew"),
    service: z.literal("fcm"),
    token: fcmTokenSchema,
    environment: z.literal("production"),
    grant: phonePushGrantSchema,
    at: z.number().int().nonnegative(),
  }),
  z.strictObject({
    v: z.literal(1),
    kind: z.literal("stop"),
    at: z.number().int().nonnegative(),
  }),
]);
export type PhonePushLetter = z.infer<typeof phonePushLetterSchema>;

/** What the relay answers a box read that holds a letter. */
export const phoneLetterReadAnswerSchema = z.object({ sealed: z.string().min(1) });
