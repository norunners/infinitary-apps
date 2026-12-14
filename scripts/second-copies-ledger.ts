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
const SIGN_IN_THERE = "an allowance reset or a credit belongs to a sign-in on one computer, so its use names that computer";
const TOOLS_THERE = "a session's tools are built on the computer that runs it; another computer's cross the connection as the proxy lists them";
const RUNS_ON_NULL = "a project's Runs on keeps null for this Mac, so a choice naming this Mac is turned into the record's null";
const HANDS_IN_ADAPTER = "the home hands each area the adapter that reaches a computer that runs work, so its wiring names that adapter to tell it from this Mac's own";
const NULL_IS_HOME = "a saved or reported computer id of null is this Mac, the one record's way of naming the home";
const SETTINGS_ROWS = "Settings and the channels it reads draw the home's own rows, which are this computer's own and not a reading of another's";
const OWN_WIRING = "the home's own wiring hands its own store to the part that serves it, before the shape is built from it";
const FOLDER_RECORD = "the task record keeps the folder of its working copy, which the home reads to reach it or to tell its task apart";
const OWN_POLICY = "this computer's own surface applies its own administrator's policy where the surface is built";
const DEVICES = "Settings, Devices acts on one named computer: its setup, update or move";
const HAND_OVER = "a first mate arriving on a computer takes over the work its work service ran there, so it names that service and the folders of its working copies";

export const LEDGER: Ledger = {
  branches: {
    "src/core/antigravity/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/claude/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/kiro/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/pi/session.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/codex/autoSavedResets.ts": [stands("owns", SIGN_IN_THERE, 2)],
    "src/core/codex/savedResets.ts": [stands("owns", SIGN_IN_THERE, 1)],
    "src/core/dispatcher.ts": [
      stands("one record", "a project's Runs on names the computer its work runs on, null for the home", 1),
    ],
    "src/core/files/fileRouter.ts": [stands("owns", FILES_THERE, 4)],
    "src/core/homeMove/arriving.ts": [stands("link", HAND_OVER, 1)],
    "src/core/homeMove/wiring.ts": [stands("link", "moving the home finds the tasks that run on the home itself", 1)],
    "src/core/integrations/savedOutsideData.ts": [
      stands("owns", "a conversation on a computer that runs work is replaced there, by the computer that holds it", 1),
    ],
    "src/core/observe/transcriptSource.ts": [
      stands("link", "a conversation on another computer is read from the copy the home keeps of it", 1),
    ],
    "src/core/orchestrator/cardBrowserActions.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/changeContext.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/changePresentations.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/orchestrator/changePublication.ts": [stands("one record", BRANCH_HOME, 5)],
    "src/core/orchestrator/checkedOutHead.ts": [stands("one record", BRANCH_HOME, 2)],
    "src/core/orchestrator/crewBrief.ts": [stands("owns", "the brief names the folders and files of the computer that runs the task", 8)],
    "src/core/orchestrator/computerMoveEligibility.ts": [stands("link", MOVES, 7)],
    "src/core/orchestrator/crewFacts.ts": [
      stands("link", "a task on another computer is read from the copy the home keeps of its conversation, which that computer reports over the connection", 2),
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
    "src/core/orchestrator/crewSession.ts": [stands("owns", TOOLS_THERE, 10)],
    "src/core/orchestrator/crewHandover.ts": [
      stands("owns", "a crewmate's session, its folders, files and tools are made on the computer that runs the task, so the home takes the placed way for another computer", 2),
      stands("older", "a computer takes hand-over files and source files only where its contract lists the change that adds them", 2),
    ],
    "src/core/orchestrator/crewSessions.ts": [
      stands("owns", "a crewmate's session, its folders, files and tools are made on the computer that runs the task, so the home takes the placed way for another computer", 16),
      stands("older", "a crewmate is told of the app's own search tool only where its computer's contract has the change that adds it", 1),
    ],
    "src/core/orchestrator/customConnection.ts": [
      stands("owns", "a custom connection lives on the computer that runs the task, so its removal is read from that computer's own accounts", 1),
    ],
    "src/core/orchestrator/crewImages.ts": [
      stands("owns", "a picture is made on the computer that runs the crewmate, on that computer's own Codex accounts, and only the switch is asked of the home", 1),
    ],
    "src/core/orchestrator/crewWebSearch.ts": [
      stands("older", "the routed web search and the provider search switch reach a computer only where its contract has the change that adds them, and a function asked before each search cannot cross the link", 1),
    ],
    "src/core/orchestrator/crewSteer.ts": [stands("older", "a computer takes a response expectation and hand-over files only where its contract lists the change that adds them", 2), stands("owns", "a file kept for a message is copied to the computer that runs the task", 2)],
    "src/core/orchestrator/crewSupervisor.ts": [
      stands("one record", "a task on another computer is adopted from the home's record of it, which keeps where it runs", 1),
      stands("owns", "a turn the home's own quit stopped is resumed at the home; a computer that runs a task resumes its own", 1),
    ],
    "src/core/orchestrator/crewToolHooks.ts": [
      stands("owns", TOOLS_THERE, 9),
      stands("older", "a computer takes knowledge tools and merge-card calls only where its contract lists the change that adds them", 2),
      stands("one record", "the first mate runs only at the home, so a policy met there names the first mate, and one met on another computer names that computer", 1),
      stands("owns", FILES_THERE, 1),
    ],
    "src/core/orchestrator/crewTurns.ts": [
      stands("owns", "a computer that runs a task installs its dependencies in the working copy it holds", 1),
      stands("link", "a turn on another computer is confirmed by asking that computer, which answers over the connection", 1),
      stands("one record", BRANCH_HOME, 1),
      stands("owns", "a cut-off is recorded on the computer whose own sign-in met it, which keeps that account", 1),
    ],
    "src/core/orchestrator/crewUpdates.ts": [
      stands("one record", "each computer saves the turns that run on it; the home's crew picks its own turns from the task record it holds", 3),
    ],
    "src/core/orchestrator/crewWatch.ts": [
      stands("link", "a quiet turn on another computer asks that computer first, and its alert goes once that computer answers", 1),
    ],
    "src/core/orchestrator/doneClose.ts": [
      stands("owns", "a close reads the working copy on the computer the task's record names, wherever it holds one", 1),
    ],
    "src/core/orchestrator/homeCrew.ts": [
      stands("link", "a computer's load line is confirmed from that computer over the connection, and this Mac's is keyed by null", 1),
      stands("older", "a computer reads its load line only when its contract has the load reading", 1),
    ],
    "src/core/orchestrator/homeFirstmate.ts": [
      stands("one record", "the first mate runs only at the home, so its account is never another computer's", 2),
    ],
    "src/core/orchestrator/idleAccountHolds.ts": [stands("owns", OWN_SESSION, 1)],
    "src/core/orchestrator/keptApproval.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/lostStarts.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/core/orchestrator/modelReroutes.ts": [stands("link", MOVES, 4)],
    "src/core/orchestrator/personalRead.ts": [stands("owns", "the personal workspace's version is read on the computer that holds it", 1)],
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
    "src/core/orchestrator/starts.ts": [
      stands("owns", "a task on a computer that runs work has its working copy made there, none here, and its background jobs are named by that computer", 2),
    ],
    "src/core/orchestrator/startSettle.ts": [
      stands("link", "a start on another computer waits for that computer and its sign-in over the connection", 8),
    ],
    "src/core/orchestrator/taskClose.ts": [
      stands("link", "a closed task's copy on another computer is retired by the same rule once that computer is in reach, so the home never reads a path there", 1),
    ],
    "src/core/orchestrator/taskMoves.ts": [stands("link", MOVES, 18)],
    "src/core/orchestrator/taskPlacement.ts": [
      stands("owns", "a task routes among the sign-ins of the computer it runs on, which live there; this Mac's own need no pool", 2),
      stands("owns", "only this Mac's own runtime serves a start that routing placed on no model; a computer that runs work serves only its own sign-ins", 1),
      stands("link", "a computer that has said nothing of its sign-ins cannot be routed for, so the start or review waits", 2),
      stands("one record", "a task's Runs on keeps null for this Mac, so a selector naming this Mac is turned into the record's null", 2),
      stands("link", "placement chooses the computer a task runs on, never one whose Can take work is off, and waits for one out of reach", 11),
    ],
    "src/core/orchestrator/useOnHold.ts": [
      stands("owns", "a plain account id on a task another computer runs is that computer's own, so its Use on is read where that computer binds it", 1),
    ],
    "src/core/orchestrator/workflowEvidence.ts": [stands("owns", FILES_THERE, 6)],
    "src/core/orchestrator/workShape.ts": [stands("owns", FILES_THERE, 4)],
    "src/core/quota/creditsCards.ts": [stands("owns", SIGN_IN_THERE, 1)],
    "src/core/quota/homeCredits.ts": [stands("owns", SIGN_IN_THERE, 3)],
    "src/core/routing/router.ts": [
      stands("owns", "a run-out fact names the computer whose own sign-ins ran out; a pool of no one computer raises none", 4),
    ],
    "src/core/services.ts": [
      stands("one record", "each computer saves the turns that run on it; the home resets only the turns of tasks that run on another computer by their saved record", 1),
    ],
    "src/core/tasks/closedTaskFiles.ts": [
      stands("link", OUT_OF_REACH, 2),
      stands("owns", "the task's files live on the computer that runs it, so the home keeps them longer there by holding that computer's cleanup order", 1),
      stands("older", "a computer whose contract lists kept-files-there keeps the files apart itself; an older one has its cleanup order held instead", 1),
    ],
    "src/core/tasks/leftoverPrograms.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/tasks/seedTask.ts": [stands("one record", RECORD_FIELD, 1)],
    "src/core/tasks/taskService.ts": [stands("one record", "a task on another computer is resumable from the home's record, since that computer keeps its session", 1), stands("one record", RECORD_FIELD, 2)],
    "src/core/tasks/taskStarts.ts": [stands("owns", "a task on a computer that runs work has its working copy there, none here", 1)],
    "src/core/tasks/taskTemp.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/workspace/projectChanges.ts": [stands("one record", RUNS_ON_NULL, 1)],
    "src/core/workspace/projectSetups.ts": [stands("one record", RUNS_ON_NULL, 2)],
    "src/core/workspace/repoRegistry.ts": [stands("owns", FILES_THERE, 1)],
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
    "src/shared/workComputer.ts": [stands("captain", "the captain's Runs on choice may name this Mac, which is the home and no other computer", 1)],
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
        { path: "src/shared/cardAnswers.ts", name: "cardAnswerSchema" },
        { path: "src/shared/workCards.ts", name: "placedCardAnswerSchema" },
        { path: "src/shared/cardAnswers.ts", name: "CardAnswer" },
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

  flags: {
    "src/core/files/fileRouter.ts": [stands("owns", FILES_THERE, 3)],
    "src/core/orchestrator/changePublication.ts": [stands("one record", BRANCH_HOME, 10)],
    "src/core/orchestrator/crewBrief.ts": [stands("owns", "the brief names the folders and files of the computer that runs the task", 2)],
    "src/core/orchestrator/crewFacts.ts": [stands("link", OUT_OF_REACH, 1)],
    "src/core/orchestrator/crewSessions.ts": [stands("owns", OWN_SESSION, 7)],
    "src/core/orchestrator/crewToolHooks.ts": [stands("owns", TOOLS_THERE, 1)],
    "src/core/orchestrator/crewImages.ts": [
      stands("older", "the picture tool, and its Grok row, reach a computer only where its contract has the change that adds each, and there the switches are asked of the home before each picture", 3),
    ],
    "src/core/orchestrator/crewWebSearch.ts": [stands("older", "the routed web search reaches a computer only where its contract has the change that adds it", 4)],
    "src/core/orchestrator/keptApproval.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/modelReroutes.ts": [stands("link", MOVES, 7)],
    "src/core/orchestrator/personalRead.ts": [stands("owns", "the personal workspace's version is read on the computer that holds it", 2)],
    "src/core/orchestrator/settleService.ts": [stands("one record", BRANCH_HOME, 1)],
    "src/core/orchestrator/startSettle.ts": [stands("link", "a start on another computer waits for that computer and its sign-in over the connection", 4)],
    "src/core/orchestrator/starts.ts": [
      stands("owns", "a task on a computer that runs work has its working copy made there, so a flag set from where it runs steers each step of its start", 10),
      stands("link", "only a computer that runs work waits for its own person's yes, so only a start placed there goes back in line for it", 1),
    ],
    "src/core/orchestrator/taskMoves.ts": [stands("link", MOVES, 3)],
    "src/core/orchestrator/taskPlacement.ts": [stands("link", "placement chooses the computer a task runs on, and each step then reads whether it runs there", 16)],
    "src/core/tasks/closedTaskFiles.ts": [stands("owns", FILES_THERE, 2)],
    "src/core/workspace/projectSetups.ts": [stands("one record", RUNS_ON_NULL, 5)],
    "src/renderer/src/design/core/TaskStatusMark.tsx": [stands("link", OUT_OF_REACH, 4)],
  },

  names: {
    "src/core/accounts/homeAccountCards.ts": [stands("owns", "a task on a computer that runs work has its account bound by that computer, which its session there reports", 2)],
    "src/core/browser/homeBrowsers.ts": [stands("link", HANDS_IN_ADAPTER, 3)],
    "src/core/orchestrator/crewSupervisorOptions.ts": [merges("secrets-there", 1)],
    "src/core/orchestrator/homeChangeDelivery.ts": [stands("one record", BRANCH_HOME, 10), stands("link", HANDS_IN_ADAPTER, 1)],
    "src/core/orchestrator/homeCrew.ts": [stands("link", HANDS_IN_ADAPTER, 6)],
    "src/core/orchestrator/noticeWakes.ts": [stands("one record", NULL_IS_HOME, 1)],
    "src/core/orchestrator/settleHost.ts": [stands("link", HANDS_IN_ADAPTER, 1)],
    "src/core/orchestrator/starts.ts": [stands("owns", "a task on a computer that runs work has its working copy prepared there by that computer", 9)],
    "src/core/orchestrator/workflowEvidence.ts": [stands("owns", FILES_THERE, 1)],
    "src/core/routing/placementEngine.ts": [stands("one record", NULL_IS_HOME, 2)],
    "src/core/routing/router.ts": [stands("owns", "a placed task routes among the sign-ins of the computer it runs on, which that computer prepares", 8)],
    "src/core/services.ts": [stands("link", HANDS_IN_ADAPTER, 17)],
    "src/core/storage/askStore.ts": [stands("one record", NULL_IS_HOME, 1)],
    "src/core/storage/settingsStore.ts": [stands("one record", NULL_IS_HOME, 1)],
    "src/core/tasks/closedTaskFiles.ts": [stands("owns", FILES_THERE, 8)],
    "src/core/tasks/homeTaskFiles.ts": [
      stands("link", HANDS_IN_ADAPTER, 3),
      stands("link", "files a closed task kept on another computer are swept when that computer is back in reach", 9),
    ],
    "src/core/tasks/taskStarts.ts": [stands("owns", "a task on a computer that runs work has its working copy there, none here", 1)],
    "src/renderer/src/character/crew/computers.ts": [stands("one record", "the crew drawing places each task at the computer its record names, and the home for none", 6)],
    "src/renderer/src/design/core/TaskResourceUse.tsx": [stands("one record", NULL_IS_HOME, 1)],
    "src/shared/placement.ts": [stands("one record", NULL_IS_HOME, 1)],
  },

  twins: {
    "src/core/orchestrator/spentStarts.ts": [
      stands("owns", "a start that finds no model sends the person to where its sign-ins live: this Mac's Settings, or the computer it runs on, which owns its own", 1),
    ],
    "src/renderer/src/devices/SetUpThere.tsx": [
      stands("link", "the component sets up another computer from this one over the connection; SetUpHere is the type of the answer a set-up sends, sharing only the word", 1),
    ],
  },

  wordsOnly: {
    "src/core/forge/presentationTiers.ts": "`placed` is the function that places a story's sections, not a place",
    "src/core/orchestrator/changePublication.ts": "`elsewhere` is a change that targets another project's repository, not another computer",
    "src/core/orchestrator/crewBrief.ts": "`elsewhere` is code that lives in another project, not another computer",
    "src/core/orchestrator/doneClose.ts": "`elsewhere` is whether a change merged or was carried in another task, not a computer",
    "src/core/orchestrator/holdRules.ts": "`placed` is whether a hold rule was put in place",
    "src/core/orchestrator/settleCardFacts.ts": "`elsewhere` is the name of another project's repository, not a computer",
    "src/core/tasks/taskDeliveries.ts": "`elsewhere` lists delivery fields kept in another record, not another computer",
    "src/panels/now/rows.ts": "`placed` is the set of rows already drawn",
    "src/renderer/src/character/crew/CrewOrbit.tsx": "`data-placed` marks a drawn layer",
    "src/renderer/src/settings/DeviceTopology.tsx": "`placed` is where a tile is drawn on the topology canvas",
    "src/shared/dependencyVisual.ts": "`placed` is the set of tasks already laid out",
  },
  /**
   * The stores of each area that has one shape every computer reports, and the reads of them outside the
   * adapter folders that stand or that a part merges (docs/helper.md, "A new feature"). A line that reads a
   * store the ledger does not hold reads the shape through the computer port instead.
   */
  shapes: {
    accounts: {
      shape: "the account and allowance shape every computer reports (`ComputerSignIns`, built by `signInsReport`), read through the port's `signIns` side",
      stores: {
        "account vault": String.raw`\b(?:vault|accountVault)\.(?:views|customViews|availableModelsByAccount)\(`,
        "allowance reading": String.raw`\bquota\.latest\(`,
      },
      reads: {
        "src/core/accounts/homeAccountUpkeep.ts": [stands("owns", OWN_WIRING, 1)],
        "src/core/dispatcher.ts": [
          stands("owns", SETTINGS_ROWS, 4),
          stands(
            "one record",
            "a panel's feed and task record are the home's one record, named from the home's newest allowance reading, whose names already cover every computer's Claude sign-ins, as the published views are",
            1,
          ),
        ],
        "src/core/dispatcher/signInActions.ts": [stands("owns", OWN_WIRING, 1)],
        "src/core/firstLaunch.ts": [stands("owns", OWN_WIRING, 1)],
        "src/core/index.ts": [stands("owns", OWN_WIRING, 1)],
        "src/core/orchestrator/flagship.ts": [merges("accounts-readers", 1)],
        "src/core/quota/homeCredits.ts": [merges("accounts-readers", 2)],
        "src/core/quota/homeQuota.ts": [merges("accounts-readers", 5)],
        "src/core/quota/readerless.ts": [merges("accounts-readers", 1)],
        "src/core/routing/accountRouter.ts": [merges("accounts-shape", 3)],
        "src/core/routing/homeRouting.ts": [merges("accounts-shape", 2)],
        "src/core/routing/modelNews.ts": [merges("accounts-readers", 1)],
        "src/core/routing/quotaGate.ts": [
          stands(
            "owns",
            "a quota-reset gate clears on the allowance readings of the computer the task runs on, which `quotaGateWhere` hands the one rule: the home's own or that computer's pool",
            1,
          ),
        ],
        "src/core/routing/router.ts": [merges("accounts-shape", 2)],
        "src/core/services.ts": [stands("owns", OWN_WIRING, 1)],
      },
    },
    copies: {
      shape: "a task's working copy shape (`CopyShape`, built by `copyShapeOf`), read through the port's `copies` side",
      stores: {
        "worktree folder": String.raw`\b(?:worktreeDir|worktreePath)\b`,
      },
      reads: {
        "src/core/browser/homeTaskBrowsers.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/homeProjects.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/integrations/savedOutsideData.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/observe/transcriptSource.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/cardBrowserActions.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/changeContext.ts": [stands("one record", FOLDER_RECORD, 2)],
        "src/core/orchestrator/changePublication.ts": [stands("one record", FOLDER_RECORD, 4)],
        "src/core/orchestrator/changeRebuild.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/checkedOutHead.ts": [stands("one record", FOLDER_RECORD, 4)],
        "src/core/orchestrator/crewBrief.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/crewSessions.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/crewSupervisor.ts": [stands("one record", FOLDER_RECORD, 2)],
        "src/core/orchestrator/crewWatch.ts": [merges("copy-shape", 3)],
        "src/core/orchestrator/crewmateCards.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/doneClose.ts": [merges("copy-shape", 1)],
        "src/core/orchestrator/githubGateway.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/orchestrator/homeChangeDelivery.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/homeMove/handOver.ts": [stands("link", HAND_OVER, 1)],
        "src/core/orchestrator/hostOps.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/intake.ts": [stands("one record", FOLDER_RECORD, 2)],
        "src/core/orchestrator/intakeReviews.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/reportIntake.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/orchestrator/repositoryMoves.ts": [stands("one record", FOLDER_RECORD, 4)],
        "src/core/orchestrator/settleService.ts": [merges("copy-shape", 1)],
        "src/core/orchestrator/startSettle.ts": [merges("copy-shape", 1)],
        "src/core/orchestrator/starts.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/orchestrator/taskClose.ts": [merges("copy-shape", 1)],
        "src/core/orchestrator/taskDrop.ts": [merges("copy-shape", 1)],
        "src/core/orchestrator/taskMoves.ts": [merges("copy-shape", 5)],
        "src/core/orchestrator/workflowEvidence.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/secrets/wiring.ts": [stands("one record", FOLDER_RECORD, 4)],
        "src/core/storage/taskRecordRows.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/storage/taskRecordTypes.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/storage/taskRecords.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/tasks/crewActions.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/tasks/crewTranscript.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/tasks/leftoverPrograms.ts": [merges("copy-shape", 2)],
        "src/core/tasks/projectMove.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/tasks/repositoryMove.ts": [stands("one record", FOLDER_RECORD, 3)],
        "src/core/tasks/seedTask.ts": [stands("one record", FOLDER_RECORD, 4)],
        "src/core/tasks/taskExport.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/tasks/taskPlacement.ts": [stands("one record", FOLDER_RECORD, 2), stands("link", HAND_OVER, 3)],
        "src/core/tasks/taskService.ts": [stands("one record", FOLDER_RECORD, 1)],
        "src/core/tasks/taskStarts.ts": [stands("one record", FOLDER_RECORD, 7)],
        "src/core/workspace/projectContributions.ts": [stands("one record", FOLDER_RECORD, 8)],
      },
    },
    policy: {
      shape: "the administrator's policy each computer reports, read through the port's `policy`",
      stores: {
        "policy owner": String.raw`\bpolicy\.current\(`,
      },
      reads: {
        "src/core/browser/homeBrowsers.ts": [stands("owns", OWN_POLICY, 3)],
        "src/core/connection/connection.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/dispatcher.ts": [stands("owns", SETTINGS_ROWS, 2), stands("owns", OWN_POLICY, 1)],
        "src/core/dispatcher/browserHandlers.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/hooks/openHomeHooks.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/index.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/integrations/homeIntegrations.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/policy/localYesWiring.ts": [
          stands("owns", "the yes a computer's own policy asks for is that computer's alone, kept by its own process for the devices that would drive it", 1),
        ],
        "src/core/runbooks/homeRunbooks.ts": [stands("owns", OWN_POLICY, 2)],
        "src/core/services.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/settingsChannels.ts": [merges("policy-shape", 2)],
        "src/core/sharing/homeSharing.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/tailscale/homeTailscale.ts": [stands("owns", OWN_POLICY, 1)],
        "src/core/usageReport/homeUsageReport.ts": [stands("owns", OWN_POLICY, 2)],
        "src/main/app.ts": [stands("owns", OWN_POLICY, 1)],
        "src/main/shellHomeNetwork.ts": [stands("owns", OWN_POLICY, 1)],
      },
    },
  },
};
