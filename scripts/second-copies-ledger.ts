/**
 * The data `scripts/second-copies.ts` keeps in step with the code (docs/helper.md,
 * "A new feature"). Taken from INF-8661's survey of what the home and a computer
 * that runs work each wrote for themselves: a slice or pair that `merges` names
 * the part of that plan which removes it, and deletes the entry in the same
 * change; one that `stands` names one of the seven listed reasons and why.
 * Data only, with type-only imports, so the check can load the base's copy.
 */
import type { Ledger, Owner, Reason, Slice } from "./second-copies.ts";

const merges = (part: Extract<Owner, { merges: unknown }>["merges"], count: number): Slice => ({ merges: part, count });
const stands = (reason: Reason, why: string, count: number): Slice => ({ stands: reason, why, count });

const OWN_SESSION = "a model session runs on the computer whose sign-in it uses; another computer's runs through PlacedSessions.factories";
const BRANCH_HOME = "merges and publication happen only at the home, so a branch on another computer is brought home first";
const FILES_THERE = "the task's files live on the computer that runs it, so the home names that computer to reach them";
const OUT_OF_REACH = "a computer can be out of reach, and this draws or waits on that fact";
const RECORD_FIELD = "the task record keeps which computer a task runs on, and only the home writes it";
const MOVES = "moving a task or a project between computers carries it over the connection";
const DEVICES = "Settings, Devices acts on one named computer: its setup, update or move";

export const LEDGER: Ledger = {
  branches: {
    "src/core/antigravity/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/claude/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/kiro/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/pi/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/codex/autoSavedResets.ts": [merges("computer-port", 2)],
    "src/core/codex/savedResets.ts": [merges("computer-port", 1)],
    "src/core/dispatcher.ts": [
      stands("one record", "a project's Runs on names the computer its work runs on, null for the home", 1),
    ],
    "src/core/files/fileRouter.ts": [stands("owns", FILES_THERE, 4)],
    "src/core/homeMove/wiring.ts": [stands("link", "moving the home finds the tasks that run on the home itself", 1)],
    "src/core/integrations/savedOutsideData.ts": [merges("restart-rules", 1)],
    "src/core/observe/transcriptSource.ts": [
      stands("link", "a conversation on another computer is read from the copy the home keeps of it", 1),
    ],
    "src/core/orchestrator/cardBrowserActions.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/changeContext.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/changePresentations.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/changePublication.ts": [stands("one record", BRANCH_HOME, 5)],
    "src/core/orchestrator/checkedOutHead.ts": [stands("one record", BRANCH_HOME, 2)],
    "src/core/orchestrator/crewBrief.ts": [stands("owns", "the brief names the folders and files of the computer that runs the task", 6)],
    "src/core/orchestrator/computerMoveEligibility.ts": [merges("computer-port", 1), stands("link", MOVES, 6)],
    "src/core/orchestrator/crewFacts.ts": [
      merges("computer-port", 2),
      stands("older", "a computer on an older contract does not report its conversation's folds", 1),
      stands("link", OUT_OF_REACH, 1),
    ],
    "src/core/orchestrator/crewmateCards.ts": [stands("owns", FILES_THERE, 3)],
    "src/core/orchestrator/crewRenewals.ts": [
      stands("owns", "a lane held after a run ended unexpectedly names the computer whose run it was", 1),
    ],
    "src/core/orchestrator/crewServing.ts": [
      stands("owns", "a turn's usage is booked on the account id the computer that served it named", 1),
    ],
    "src/core/orchestrator/crewAppCommands.ts": [
      stands("older", "a computer serves app tools as task commands only when its contract lists app-tool-commands; the home's own task channel always can", 1),
    ],
    "src/core/orchestrator/crewSession.ts": [merges("tool-table", 10)],
    "src/core/orchestrator/crewSessions.ts": [
      merges("restart-rules", 22),
      stands("older", "a crewmate is told of the app's own search tool only where its computer's contract has the change that adds it", 1),
    ],
    "src/core/orchestrator/crewSteer.ts": [merges("restart-rules", 2), stands("owns", "a file kept for a message is copied to the computer that runs the task", 2)],
    "src/core/orchestrator/crewSupervisor.ts": [merges("restart-rules", 2)],
    "src/core/orchestrator/crewToolHooks.ts": [
      merges("tool-table", 11),
      stands("one record", "the first mate runs only at the home, so a policy met there names the first mate, and one met on another computer names that computer", 1),
    ],
    "src/core/orchestrator/crewTurns.ts": [
      merges("restart-rules", 3),
      stands("owns", "a cut-off is recorded on the computer whose own sign-in met it, which keeps that account", 1),
    ],
    "src/core/orchestrator/crewUpdates.ts": [
      stands("one record", "each computer saves the turns that run on it; the home's crew picks its own turns from the task record it holds", 3),
    ],
    "src/core/orchestrator/crewWatch.ts": [merges("restart-rules", 1)],
    "src/core/orchestrator/doneClose.ts": [merges("working-copies", 1)],
    "src/core/orchestrator/homeCrew.ts": [
      merges("computer-port", 1),
      stands("older", "a computer reads its load line only when its contract has the load reading", 1),
    ],
    "src/core/orchestrator/homeFirstmate.ts": [
      stands("one record", "the first mate runs only at the home, so its account is never another computer's", 2),
    ],
    "src/core/orchestrator/idleAccountHolds.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/orchestrator/keptApproval.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/lostStarts.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/core/orchestrator/modelReroutes.ts": [stands("link", MOVES, 4)],
    "src/core/orchestrator/pictureHandover.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/reportIntake.ts": [stands("one record", BRANCH_HOME, 2)],
    "src/core/orchestrator/reportSort.ts": [stands("link", OUT_OF_REACH, 3)],
    "src/core/orchestrator/repositoryMoves.ts": [stands("link", MOVES, 1)],
    "src/core/orchestrator/reviewCarry.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/reviewReads.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/reviews.ts": [stands("owns", FILES_THERE, 2)],
    "src/core/orchestrator/reworkHold.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/core/orchestrator/settleCardFacts.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/settleService.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/standingWork.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/core/orchestrator/starts.ts": [merges("restart-rules", 2)],
    "src/core/orchestrator/startSettle.ts": [
      stands("link", "a start on another computer waits for that computer and its sign-in over the connection", 8),
    ],
    "src/core/orchestrator/taskClose.ts": [
      stands("link", "a closed task's copy on another computer is retired by the same rule once that computer is in reach, so the home never reads a path there", 1),
    ],
    "src/core/orchestrator/taskMoves.ts": [merges("computer-port", 1), stands("link", MOVES, 17)],
    "src/core/orchestrator/taskPlacement.ts": [
      stands("owns", "a task routes among the sign-ins of the computer it runs on, which live there; this Mac's own need no pool", 1),
      stands("link", "a computer that has said nothing of its sign-ins cannot be routed for, so the start or review waits", 2),
      merges("computer-port", 2),
      stands("link", "placement chooses the computer a task runs on, never one whose Can take work is off, and waits for one out of reach", 11),
    ],
    "src/core/orchestrator/workflowEvidence.ts": [stands("owns", FILES_THERE, 6)],
    "src/core/orchestrator/workShape.ts": [merges("working-copies", 3), stands("owns", FILES_THERE, 1)],
    "src/core/quota/creditsCards.ts": [merges("computer-port", 1)],
    "src/core/quota/homeCredits.ts": [merges("computer-port", 3)],
    "src/core/routing/router.ts": [
      stands("owns", "a run-out fact names the computer whose own sign-ins ran out; a pool of no one computer raises none", 4),
    ],
    "src/core/services.ts": [merges("restart-rules", 1)],
    "src/core/tasks/closedTaskFiles.ts": [
      stands("link", OUT_OF_REACH, 2),
      stands("owns", "the task's files live on the computer that runs it, so the home keeps them longer there by holding that computer's cleanup order", 1),
      stands("older", "a computer whose contract lists kept-files-there keeps the files apart itself; an older one has its cleanup order held instead", 1),
    ],
    "src/core/tasks/leftoverPrograms.ts": [merges("working-copies", 1)],
    "src/core/tasks/seedTask.ts": [stands("one record", RECORD_FIELD, 1)],
    "src/core/tasks/taskService.ts": [merges("restart-rules", 1), stands("one record", RECORD_FIELD, 2)],
    "src/core/tasks/taskStarts.ts": [stands("owns", "a task on a computer that runs work has its working copy there, none here", 1)],
    "src/core/tasks/taskTemp.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/workspace/projectChanges.ts": [merges("computer-port", 1)],
    "src/core/workspace/projectSetups.ts": [merges("computer-port", 2)],
    "src/core/workspace/repoRegistry.ts": [merges("working-copies", 1)],
    "src/panels/now/cards/board.tsx": [stands("link", OUT_OF_REACH, 1)],
    "src/panels/now/row.tsx": [stands("link", OUT_OF_REACH, 3)],
    "src/renderer/src/design/core/TaskStatusMark.tsx": [stands("link", OUT_OF_REACH, 2)],
    "src/renderer/src/settings/devicesState.ts": [stands("link", DEVICES, 3)],
    "src/renderer/src/settings/DevicesTab.tsx": [stands("link", DEVICES, 1)],
    "src/renderer/src/settings/DeviceTopology.tsx": [stands("link", DEVICES, 1)],
    "src/renderer/src/settings/HomeMove.tsx": [stands("one record", "moving the home moves the one record to another computer", 1)],
    "src/shared/actions.ts": [
      stands(
        "owns",
        "another computer's project sign-ins are checked there rather than in this computer's own list",
        1,
      ),
    ],
    "src/shared/settingsActs.ts": [stands("link", DEVICES, 1)],
    "src/shared/taskWaits.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/shared/workComputer.ts": [merges("computer-port", 1)],
  },

  pairs: {
    // Sign-ins, accounts and routing.
    "secret-brings": {
      stands: "owns",
      why: "the secrets a bring reads live on the computer that holds them, which reads them there and delivers them home once",
      sides: [
        { path: "src/core/secrets/bring.ts", name: "SecretBrings" },
        { path: "src/core/helper/secretBrings.ts", name: "SecretBringsThere" },
      ],
    },

    // Conversations and tools.
    "cut-turn": {
      stands: "link",
      why: "each computer marks the turn its own stop cut, and the home reads another computer's cut from that turn's end; one counting rule puts the rows back on both paths",
      sides: [
        { path: "src/core/storage/inboxStore.ts", name: "resetInFlight" },
        { path: "src/core/storage/taskRecords.ts", name: "interruptLeftRunning" },
        { path: "src/core/helper/sessionHost.ts", name: "interruptNumberedTurn" },
        { path: "src/core/placed/placedSession.ts", name: "ended" },
      ],
    },
    "busy-and-idle-let-go": {
      stands: "link",
      why: "both computers answer busy and the idle let-go by one rule over their own facts; the home's copy of a conversation elsewhere knows only the events that crossed",
      sides: [
        { path: "src/core/orchestrator/crewSessions.ts", name: "conversationBusy" },
        { path: "src/core/placed/placedSession.ts", name: "isStreaming" },
        { path: "src/core/helper/sessionHost.ts", name: "busy" },
      ],
    },
    "outside-data-pass": {
      stands: "one record",
      why: "the home keeps when each conversation was last read, so only it narrows the read; a computer that runs work answers one order of a task at a time, so nothing reopens it mid-pass",
      sides: [
        { path: "src/core/integrations/savedOutsideData.ts", name: "visit" },
        { path: "src/core/helper/sessionHost.ts", name: "deleteOutside" },
      ],
    },
    "session-event-follow": {
      merges: "restart-rules",
      sides: [
        { path: "src/core/orchestrator/crewToolHooks.ts", name: "follow" },
        { path: "src/core/helper/sessionHost.ts", name: "held.unsubscribe = await followCompletions(" },
      ],
    },
    "session-spec": {
      stands: "link",
      why: "the spec crosses the connection as a wire shape the work computer rebuilds; no part of the plan merges it yet",
      sides: [
        { path: "src/core/orchestrator/crewSession.ts", name: "crewmateSessionSpec" },
        { path: "src/core/placed/placedSpecs.ts", name: "askedSpec" },
        { path: "src/core/helper/sessionHost.ts", name: "sessionSpec" },
      ],
    },
    "placed-card-shapes": {
      stands: "link",
      why: "a card from another computer crosses the connection as declared, and the home's host words or refuses it",
      sides: [
        { path: "src/shared/cards.ts", name: "cardSchema" },
        { path: "src/shared/workCards.ts", name: "placedCardSchema" },
        { path: "src/shared/cards.ts", name: "cardAnswerSchema" },
        { path: "src/shared/workCards.ts", name: "placedCardAnswerSchema" },
        { path: "src/shared/cards.ts", name: "CardAnswer" },
        { path: "src/shared/workCards.ts", name: "PlacedCardAnswer" },
      ],
    },
    "placed-secret-shapes": {
      stands: "link",
      why: "a secret use, ask or bring from another computer crosses the connection in its own wire shape",
      sides: [
        { path: "src/shared/secrets.ts", name: "SecretUseAnswer" },
        { path: "src/shared/workSecrets.ts", name: "PlacedSecretUseAnswer" },
        { path: "src/core/secrets/asks.ts", name: "SecretAskInput" },
        { path: "src/shared/workSecrets.ts", name: "PlacedSecretAskInput" },
        { path: "src/core/secrets/asks.ts", name: "SecretAskAnswer" },
        { path: "src/shared/workSecrets.ts", name: "PlacedSecretAskAnswer" },
        { path: "src/shared/secretBring.ts", name: "secretBringInputSchema" },
        { path: "src/shared/workSecrets.ts", name: "placedSecretBringInputSchema" },
        { path: "src/shared/secretBring.ts", name: "SecretBringInput" },
        { path: "src/shared/workSecrets.ts", name: "PlacedSecretBringInput" },
        { path: "src/shared/secretBring.ts", name: "SecretBringAnswer" },
        { path: "src/shared/workSecrets.ts", name: "PlacedSecretBringAnswer" },
      ],
    },

    // Working copies and task files.
    "leftover-copy": {
      stands: "owns",
      why: "the rule that saves and removes a leftover copy is written once (retireCopy); each side finds the copies its own computer holds, the home by its folders and records, another computer by its roster and the copies a move left there",
      sides: [
        { path: "src/core/orchestrator/crewWatch.ts", name: "retireOrphanWorktrees" },
        { path: "src/core/placed/placedCopies.ts", name: "retireLeftover" },
      ],
    },
    "fork-push-check": {
      stands: "link",
      why: "the home matches a contribution's origin to its project; a computer that runs work checks a fork's push address it receives over the connection before its git is told to push there",
      sides: [
        { path: "src/shared/contributions.ts", name: "contributionOriginMatches" },
        { path: "src/core/helper/workingCopies.ts", name: "checkPushOrigin" },
      ],
    },

    // Start, update, resources and main wiring.
    "checked-download": {
      stands: "captain",
      why: "the shell steps serve every Mac download, a Mac added by its address or a pasted join command with no copy of the app yet and a Mac that runs work updating itself; the in-app one serves the home's Linux and Windows updates. The captain chose to keep both rather than build one declared step both render",
      sides: [
        { path: "src/core/update/updateDownload.ts", name: "downloadChecked" },
        { path: "src/core/devices/remoteDownload.ts", name: "MAC_DOWNLOAD" },
      ],
    },
    "capability-bag": {
      merges: "start-and-update",
      sides: [
        { path: "src/core/host.ts", name: "HostCapabilities" },
        { path: "src/core/helper/cli.ts", name: "CliContext" },
      ],
    },
    "save-before-update": {
      stands: "one record",
      why: "both saves stop their turns through the one UpdateStops; what stays on each side is that computer's own record of a stopped turn, the home's lane rows and a work computer's saved state",
      sides: [
        { path: "src/core/orchestrator/crewUpdates.ts", name: "saveForUpdate" },
        { path: "src/core/helper/updateSaves.ts", name: "saveForUpdate" },
      ],
    },

  },

  nameOnly: {
    "src/core/placed/placedLedger.ts PlacedLedger":
      "the home's record of the calls a conversation on another computer made; Ledger is the release notes' catalog",
    "src/core/standby/takeOver.ts TakeOverHere":
      "a standby taking over the home on this computer; folderMove's TakeOver moves the data folder",
    "src/core/tasks/leftBehind.ts LeftBehindHere": "this computer's record of what finished tasks left; LeftBehind is the shape it holds",
    "src/core/tasks/leftoverPrograms.ts leftBehindHere": "reads this computer's left-behind list; folderMove's leftBehind walks a folder tree",
    "src/main/view/namedHere.ts namedHere": "what this window is named; knowledge's named finds an entry",
    "src/renderer/src/settings/DeviceRow.tsx DeviceRow": "a computer's row in Settings, Devices; Row is a generic list row",
    "src/renderer/src/settings/devicesWords.ts deviceStatus": "words for a computer's state; knowledge's status reads an entry's",
    "src/renderer/src/settings/devicesWords.ts deviceSummary": "words summing up a computer; knowledge's summary reads an entry's",
    "src/shared/deviceSetup.ts deviceSetupCardId": "the setup card of a computer; setupCardId is a project's setup card",
    "src/shared/devices.ts deviceLabel": "a computer's label; the scheduler's label names a schedule",
    "src/shared/devices.ts deviceTakesWork":
      "whether a computer's Can take work switch is on; contractFeatures' takesWork reads whether a version can run work",
    "src/shared/devices.ts deviceNamed": "finds a computer by name; knowledge's named finds an entry",
  },
};
