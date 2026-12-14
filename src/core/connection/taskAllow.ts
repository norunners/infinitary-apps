import { hasSince16, speaksSince } from "@shared/contractFeatures";
import { isPhoneSystem } from "@shared/devices";
import { SECRET_BRING_ELSEWHERE_HIDDEN, SECRET_BRING_ELSEWHERE_SHOWN } from "@shared/secretBring";
import { contractChange, listsChange } from "./contractChanges";

/** Asking to keep a secret (`secrets-ask.md`). */
const SECRETS_ASK = contractChange("secrets-ask");
/** Bringing secrets from another tool (`secrets-bring.md`). */
const SECRETS_BRING = contractChange("secrets-bring");

/** A card's Use a saved reset (`use-saved-reset.md`). */
const USE_SAVED_RESET = contractChange("use-saved-reset");

/** A run-out card's Use saved resets on their own (`auto-saved-resets.md`). */
const AUTO_SAVED_RESETS = contractChange("auto-saved-resets");

/** The event screen's offer card's Turn on (`event-screen-offer.md`). */
const EVENT_SCREEN_OFFER = contractChange("event-screen-offer");

/** A rule's run card's Send my picks and Not now (`run-card.md`). */
const RUN_CARD = contractChange("run-card");

/** A card's Open Wrapped, an open effect on the Wrapped view (`card-open-wrapped.md`). */
const CARD_OPEN_WRAPPED = contractChange("card-open-wrapped");

/** The move-back offer's Stay button (`move-back-stay.md`). */
const MOVE_BACK_STAY = contractChange("move-back-stay");

/** Declining an app-raised offer (`offer-answers.md`). */
const OFFER_ANSWERS = contractChange("offer-answers");

/** Major 15 includes this button; older read-only views still need its historical name. */
export function readsTaskAllow(version: string, changes?: readonly string[]): boolean {
  return speaksSince(version, "15.0.0") || (changes?.includes("integration-task-allow") ?? false);
}

/**
 * Whether a view reads the Keep going on credits button: a desktop view has
 * it from major 16, or lists `keep-going-on-credits` on major 15
 * (`hasSince16`); the phone reads a host effect's operation as text.
 */
export function readsKeepGoing(
  version: string | undefined,
  changes?: readonly string[],
  system?: string,
): boolean {
  return isPhoneSystem(system) || hasSince16(version, changes, "keep-going-on-credits");
}

/**
 * Whether a view draws the masked fields of an ask to keep a secret and
 * sends their values (`secrets-ask.md`): only a view, desktop or phone,
 * that lists the change. One without it reads the ask's words and its
 * line saying where to answer, with no Keep button.
 */
export function readsSecretKeep(changes?: readonly string[]): boolean {
  return listsChange(changes, SECRETS_ASK);
}

/**
 * Whether a view reads the event screen offer's Turn on
 * (`event-screen-offer.md`): a desktop view that lists the change; the phone
 * reads a host effect's operation as text. One without it gets the card with
 * Not now alone, and its words name Settings.
 */
export function readsEventScreenOffer(changes?: readonly string[], system?: string): boolean {
  return isPhoneSystem(system) || listsChange(changes, EVENT_SCREEN_OFFER);
}

/**
 * Whether a view reads a rule's run card's buttons (`run-card.md`): a
 * desktop view that lists the change; the phone reads a host effect's
 * operation as text. One without it reads the card's rows with no button,
 * and answers them from a view that has it.
 */
export function readsRunCard(changes?: readonly string[], system?: string): boolean {
  return isPhoneSystem(system) || listsChange(changes, RUN_CARD);
}

/**
 * Whether a view draws the tick rows of a bring card and sends the ticked
 * rows (`secrets-bring.md`): only a view that lists the change. One without
 * it reads the card's words, with no Bring into Secrets button.
 */
export function readsSecretBring(changes?: readonly string[]): boolean {
  return listsChange(changes, SECRETS_BRING);
}

/**
 * Whether a view reads a card's Use a saved reset (`use-saved-reset.md`):
 * only a view that lists the change, since without it the click's way on,
 * the account's row in Settings, does nothing there.
 */
export function readsSavedReset(changes?: readonly string[]): boolean {
  return listsChange(changes, USE_SAVED_RESET);
}

/**
 * Whether a view reads a run-out card's Use saved resets on their own
 * (`auto-saved-resets.md`): only a view that lists the change, since
 * without it the account's row the click opens does not turn it on there.
 */
export function readsAutoSavedResets(changes?: readonly string[]): boolean {
  return listsChange(changes, AUTO_SAVED_RESETS);
}

/**
 * Whether a view reads a card's open effect on Wrapped (`card-open-wrapped.md`):
 * a desktop or phone view that lists the change. One without it reads the
 * target as a closed set, so it gets the card without that button.
 */
export function readsOpenWrapped(changes?: readonly string[]): boolean {
  return listsChange(changes, CARD_OPEN_WRAPPED);
}

/**
 * Whether a view reads the move-back offer's Stay button (`move-back-stay.md`):
 * a desktop view that lists the change; the phone reads a host effect's
 * operation as text. One without it gets the card with Move back alone.
 */
export function readsMoveBackStay(changes?: readonly string[], system?: string): boolean {
  return isPhoneSystem(system) || listsChange(changes, MOVE_BACK_STAY);
}

/**
 * Whether a view reads the `decline-offer` host op (`offer-answers.md`): a
 * desktop view that lists the change; the phone reads a host effect's
 * operation as text. One without it gets those buttons with no `effect`, so
 * the card still parses and the click still records the no on the home.
 */
export function readsOfferAnswers(changes?: readonly string[], system?: string): boolean {
  return isPhoneSystem(system) || listsChange(changes, OFFER_ANSWERS);
}

/** Which card buttons an older view reads strictly, and so must not be sent. */
export interface ActionReads {
  /** Allow for the rest of this task (`readsTaskAllow`). */
  taskAllow: boolean;
  /** Keep going on credits (`readsKeepGoing`). */
  keepGoing: boolean;
  /** Keep in Secrets on an ask to keep a secret (`readsSecretKeep`); absent reads as true. */
  secretKeep?: boolean;
  /** Turn on on the event screen's offer (`readsEventScreenOffer`); absent reads as true. */
  eventScreen?: boolean;
  /** Bring into Secrets on a bring card (`readsSecretBring`); absent reads as true. */
  secretBring?: boolean;
  /** Use a saved reset on a spent-allowance or run-out card (`readsSavedReset`); absent reads as true. */
  savedReset?: boolean;
  /** Use saved resets on their own on a run-out card (`readsAutoSavedResets`); absent reads as true. */
  autoSavedResets?: boolean;
  /** Send my picks and Not now on a run card (`readsRunCard`); absent reads as true. */
  runCard?: boolean;
  /** Open Wrapped, an open effect on the Wrapped view (`readsOpenWrapped`); absent reads as true. */
  openWrapped?: boolean;
  /** Stay on the move-back offer (`readsMoveBackStay`); absent reads as true. */
  moveBackStay?: boolean;
  /** Declining an app-raised offer (`readsOfferAnswers`); absent reads as true. */
  offerAnswers?: boolean;
}

/** Which buttons a view reads, from what its hello says. */
export function actionReadsFor(hello: {
  protocolVersion: string;
  changes?: readonly string[];
  system?: string;
}): ActionReads {
  return {
    taskAllow: readsTaskAllow(hello.protocolVersion, hello.changes),
    keepGoing: readsKeepGoing(hello.protocolVersion, hello.changes, hello.system),
    secretKeep: readsSecretKeep(hello.changes),
    eventScreen: readsEventScreenOffer(hello.changes, hello.system),
    secretBring: readsSecretBring(hello.changes),
    savedReset: readsSavedReset(hello.changes),
    autoSavedResets: readsAutoSavedResets(hello.changes),
    runCard: readsRunCard(hello.changes, hello.system),
    openWrapped: readsOpenWrapped(hello.changes),
    moveBackStay: readsMoveBackStay(hello.changes, hello.system),
    offerAnswers: readsOfferAnswers(hello.changes, hello.system),
  };
}

/** The markers only a frame carrying one of those buttons holds, so most frames pass as they are. */
const TASK_ALLOW_MARK = '"integration":"task"';
const KEEP_GOING_MARK = '"op":"keep-going-on-credits"';
const SECRET_KEEP_MARK = '"op":"secrets-keep"';
const EVENT_SCREEN_MARK = '"op":"turn-on-event-screen"';
const SECRET_BRING_MARK = '"op":"secrets-bring"';
const SAVED_RESET_MARK = '"op":"use-saved-reset"';
const AUTO_SAVED_RESETS_MARK = '"op":"use-saved-resets"';
const RUN_CARD_MARK = '"op":"answer-run-card"';
const OPEN_WRAPPED_MARK = '"target":"wrapped"';
const MOVE_BACK_STAY_MARK = '"op":"decline-move-back"';
const OFFER_ANSWERS_MARK = '"op":"decline-offer"';

function effectOf(action: unknown): {
  kind?: unknown;
  integration?: unknown;
  op?: unknown;
  target?: unknown;
} {
  return (action as { effect?: { kind?: unknown } } | null)?.effect ?? {};
}

function unread(action: unknown, reads: ActionReads): boolean {
  const effect = effectOf(action);
  if (!reads.taskAllow && effect.kind === "request_write" && effect.integration === "task")
    return true;
  if (reads.secretKeep === false && effect.kind === "host" && effect.op === "secrets-keep")
    return true;
  if (reads.eventScreen === false && effect.kind === "host" && effect.op === "turn-on-event-screen")
    return true;
  if (reads.secretBring === false && effect.kind === "host" && effect.op === "secrets-bring")
    return true;
  if (reads.savedReset === false && effect.kind === "host" && effect.op === "use-saved-reset")
    return true;
  if (reads.autoSavedResets === false && effect.kind === "host" && effect.op === "use-saved-resets")
    return true;
  if (reads.runCard === false && effect.kind === "host" && effect.op === "answer-run-card")
    return true;
  if (reads.openWrapped === false && effect.kind === "open" && effect.target === "wrapped")
    return true;
  if (reads.moveBackStay === false && effect.kind === "host" && effect.op === "decline-move-back")
    return true;
  return !reads.keepGoing && effect.kind === "host" && effect.op === "keep-going-on-credits";
}

function stripDeclineOfferEffect(action: unknown, reads: ActionReads): unknown {
  if (reads.offerAnswers !== false || !action || typeof action !== "object") return action;
  const effect = effectOf(action);
  if (effect.kind === "host" && effect.op === "decline-offer") {
    const { effect: _stripped, ...rest } = action as Record<string, unknown>;
    return rest;
  }
  return action;
}

export function withoutUnreadActions(value: unknown, reads: ActionReads): unknown {
  if (
    reads.taskAllow &&
    reads.keepGoing &&
    reads.secretKeep !== false &&
    reads.eventScreen !== false &&
    reads.secretBring !== false &&
    reads.savedReset !== false &&
    reads.autoSavedResets !== false &&
    reads.runCard !== false &&
    reads.openWrapped !== false &&
    reads.moveBackStay !== false &&
    reads.offerAnswers !== false
  )
    return value;
  if (Array.isArray(value)) return value.map((entry) => withoutUnreadActions(entry, reads));
  if (!value || typeof value !== "object") return value;
  const actions = (value as { actions?: unknown }).actions;
  // A bring card that loses Bring into Secrets shows its line saying where to pick.
  const bringLeft =
    reads.secretBring === false &&
    Array.isArray(actions) &&
    actions.some((action) => {
      const effect = effectOf(action);
      return effect.kind === "host" && effect.op === "secrets-bring";
    });
  const entries = Object.entries(value).map(([key, entry]) => [
    key,
    key === "actions" && Array.isArray(entry)
      ? entry
          .filter((action) => !unread(action, reads))
          .map((action) => withoutUnreadActions(stripDeclineOfferEffect(action, reads), reads))
      : key === "body" && bringLeft && typeof entry === "string"
        ? entry.replace(SECRET_BRING_ELSEWHERE_HIDDEN, SECRET_BRING_ELSEWHERE_SHOWN)
        : withoutUnreadActions(entry, reads),
  ]);
  return Object.fromEntries(entries);
}

export function frameWithoutUnreadActions(text: string, reads: ActionReads): string {
  const carries =
    (!reads.taskAllow && text.includes(TASK_ALLOW_MARK)) ||
    (!reads.keepGoing && text.includes(KEEP_GOING_MARK)) ||
    (reads.secretKeep === false && text.includes(SECRET_KEEP_MARK)) ||
    (reads.eventScreen === false && text.includes(EVENT_SCREEN_MARK)) ||
    (reads.secretBring === false && text.includes(SECRET_BRING_MARK)) ||
    (reads.savedReset === false && text.includes(SAVED_RESET_MARK)) ||
    (reads.autoSavedResets === false && text.includes(AUTO_SAVED_RESETS_MARK)) ||
    (reads.runCard === false && text.includes(RUN_CARD_MARK)) ||
    (reads.openWrapped === false && text.includes(OPEN_WRAPPED_MARK)) ||
    (reads.moveBackStay === false && text.includes(MOVE_BACK_STAY_MARK)) ||
    (reads.offerAnswers === false && text.includes(OFFER_ANSWERS_MARK));
  return carries ? JSON.stringify(withoutUnreadActions(JSON.parse(text), reads)) : text;
}

export function withoutTaskAllow(value: unknown): unknown {
  return withoutUnreadActions(value, { taskAllow: false, keepGoing: true });
}

export function frameWithoutTaskAllow(text: string): string {
  return frameWithoutUnreadActions(text, { taskAllow: false, keepGoing: true });
}
