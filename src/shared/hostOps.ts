import { TERMINAL_STEP_OP } from "./terminalStep.ts";

/**
 * The host's own operations, carried only by the cards it authors (the
 * agent-down set, the consent card, and the idle-stall card): re-run an
 * account's sign-in (`arg` = account id), move the Firstmate flagship to
 * another provider (`arg` = provider id), decline a move-back offer and keep
 * the current first mate provider (`decline-move-back`), record a no on an
 * app-raised offer (`decline-offer`, `arg` = JSON `DeclineOfferArg`; INF-9313
 * part 2), retry the failed Firstmate turn,
 * try a refused account again (`arg` = account id; the only way a refusal
 * clears on the captain's word, W1 S9), turn an account's Keep going on
 * credits switch on from a run-out card (`arg` = account id; docs/quota.md),
 * use one of a Codex account's saved resets from a run-out card or the
 * spent-allowance card (`arg` = the account's key; docs/codex-client.md),
 * turn a Codex account's Use saved resets on their own on from a run-out
 * card (`arg` = the account's key; docs/quota.md),
 * add or turn down a plugin waiting on the captain's consent (`arg` =
 * plugin id; one plugin vehicle, Phase A, A2a), add or turn down a project
 * Firstmate proposed on the setup card (`arg` = the card's offer as JSON,
 * `ProjectSetupOffer`; Add project also reads the card's answers), tell a stuck
 * crewmate to carry on or stop its task, or park it in the backlog with its
 * work kept (`arg` = task id; idle crew recovery, INF-3143), move a started task off the provider that failed it to the
 * app's pick (`arg` = task id and that provider, joined by a colon; INF-849),
 * move the idle work waiting on a spent Claude account to another Claude
 * account (`arg` = the two account ids, joined by a colon;
 * docs/claude-client.md, "Moving work between Claude accounts"),
 * start a charted task now (`arg` = task id), answer a task's cost limit
 * card - Allow more, No limit for this task or Stop here (`arg` = task id;
 * docs/usage.md, "The cost limit") - and send a message
 * Firstmate never answered once more (`arg` = the message's id). Secrets'
 * own cards spend a one-time pass with `secrets-decision` (`arg` = the pass)
 * and keep what an agent asked for with `secrets-keep` (`arg` = the fields the
 * window draws as JSON, `SecretKeepOffer`): the window sends that one with the
 * typed values on `inf:secrets:keep`, never as a card choice; `secrets-bring`
 * (`arg` = the rows the window draws as JSON, `SecretBringOffer`) goes the
 * same way with the ticked rows on `inf:secrets:bring`. The offer of
 * the event screen turns Screen automation events on with
 * `turn-on-event-screen` (`arg` = the disclosure version the card showed;
 * docs/automation.md, "Offering the screen"). A rule's run card answers
 * its rows with `answer-run-card` (`arg` = `send` or `decline` and the
 * rule's id, joined by a colon; docs/automation.md, "A run's card"). `plan-queue`
 * and `keep-delivery` are retired: a card saved by an earlier version may
 * still carry one, and it does nothing. An effect is
 * never declared to a body's frame, so only the captain's click on the
 * card's own controls runs one.
 *
 * The task record's footer (`TASK_LIFECYCLE_OPS`, `inf:task:run`) runs the
 * same start, stop and continue ops, plus Drop task on never-started work,
 * and the task board adds queue and unqueue. Drop task, queue and unqueue
 * are not card effects. Merge, discard and keep stay on cards.
 */
export const FSEVENTSD_RESTART_OP = "restart-fseventsd" as const;
/** The same restart, turning the Mac's automatic restart on in its one prompt. */
export const FSEVENTSD_AUTO_RESTART_OP = "restart-fseventsd-automatic" as const;
/** Removes a Mac's automatic restart job once Computer cleanup is off. */
export const FSEVENTSD_AUTO_OFF_OP = "turn-off-fseventsd-automatic" as const;

export const HOST_OPS = [
  FSEVENTSD_RESTART_OP,
  FSEVENTSD_AUTO_RESTART_OP,
  FSEVENTSD_AUTO_OFF_OP,
  "restore-account",
  "move-flagship",
  "decline-move-back",
  "decline-offer",
  "retry-firstmate",
  "try-again",
  "keep-going-on-credits",
  "use-saved-reset",
  "use-saved-resets",
  "add-plugin",
  "decline-plugin",
  "apply-project-change",
  "decline-project-change",
  "plan-queue",
  "keep-delivery",
  "add-project",
  "decline-project",
  "continue-task",
  "backlog-task",
  "move-task",
  "switch-claude-account",
  "spent-start-answer",
  "stop-task",
  "start-task",
  "ask-again",
  "confirm-required-action",
  "defer-required-action",
  "allow-cost",
  "lift-cost-limit",
  "stop-at-cost",
  "secrets-decision",
  "secrets-keep",
  "turn-on-event-screen",
  "secrets-bring",
  "answer-run-card",
  // Run in Terminal on a step's card (`arg` = `TerminalStepPress` as JSON; docs/required-actions.md).
  TERMINAL_STEP_OP,
] as const;
