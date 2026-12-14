import type { SaidPart } from "@shared/i18n/said";

/**
 * A new conversation does not open: the model the task routed to left
 * every level and no other model where it opens can take it (`routeAgainIfLeft`).
 * The task says why once and its lane holds (`waitsForModel`); a reopen that
 * meets this is no failure and is tried again when that changes.
 */
export class ModelWaitError extends Error {
  constructor(
    message?: string,
    /** The wait's saved fact, when it has one, for a line that shows it later (docs/i18n.md, "Saved facts"). */
    readonly said?: SaidPart,
  ) {
    super(message);
  }
}

/**
 * A conversation opened but was not accepted - it opened on another model
 * than it asked, or its check could not finish - so it took no words and
 * was let go: no delivery happened, and the next open tries again.
 */
export class NotAcceptedError extends Error {}

/**
 * An open that surely opened nothing - it failed here, or its computer
 * answered that nothing opened - on a model it keeps: no words went, so
 * the work goes back unspent as for `NotAcceptedError`, and the failure is
 * still said where an open's failure is said.
 */
export class OpenedNothingError extends NotAcceptedError {}
