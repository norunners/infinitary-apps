import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, normalize, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * INF-9437's audit, the captain's pick "4. Capped two-hop reach, replacing reactive rows":
 * also select an unedited test file that imports a module importing a changed file,
 * when at most this many test files import that middle module.
 *
 * Tuned by replay (INF-9787's fix 6): over 197 branch-check heads, middle modules with 26 to 40
 * test importers added about 4% of the selected tests' measured seconds and no known catch.
 * The widest catch two-hop reach owns, src/shared/providers.ts reaching the Claude classifier
 * test, goes through a middle module with 20 test importers; 25 leaves room for a few more.
 * A catch whose middle module grows past this cap needs a contract row below.
 */
export const TWO_HOP_IMPORTER_CAP = 25;

export const VITEST_FILE = /^(src|tests)\/.+\.test\.tsx?$/;

/** What the compiler reads as a module; any other imported file is data. */
const CODE_FILE = /\.[cm]?[jt]sx?$/;

/**
 * Served text: words the app serves its agents, which a test reads through
 * the module that builds the prompt (INF-2925's audit: the crew prompt's
 * budget test imports piResources.ts, which imports the generated runbook
 * fallback, two edges from the change). A served-text module is carried like
 * data, one step past the test's own imports, and a test naming a folder
 * that holds it, as the runbook loaders' tests do, reads it too.
 */
export function servedText(path: string): boolean {
  return path.startsWith("resources/runbooks/") || path === "src/core/runbooks/fallback.generated.ts";
}

export function unitFiles(root: string): string[] {
  return ["src", "tests"]
    .flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
        .filter((file) => VITEST_FILE.test(file)),
    )
    .sort();
}

/**
 * Explicit indirect contracts that capped two-hop reach does not cover:
 * hub middle modules (> TWO_HOP_IMPORTER_CAP test importers), chains of
 * three or more hops, and non-import readers such as globs or literal paths.
 */
const CONTRACT_DEPENDENCIES: ReadonlyArray<{
  owns: (path: string, root: string) => boolean;
  readers: readonly string[];
  includeTests?: true;
}> = [
  {
    owns: (path) =>
      path === "src/core/orchestrator/taskMoves.ts" ||
      path === "src/core/orchestrator/computerMoveEligibility.ts",
    readers: [
      "src/core/orchestrator/taskMoves.test.ts",
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/workspace/reviewRevision.ts",
    readers: [
      "src/core/helper/workingCopies.test.ts",
      "src/core/orchestrator/reviews.version.test.ts",
      "src/core/workspace/workspaceService.test.ts",
    ],
  },
  // The tests that route a task again off a model that left every level reach
  // its owner three hops away, through crewHarness or placedHome and CrewSupervisor.
  {
    owns: (path) => path === "src/core/orchestrator/modelReroutes.ts",
    readers: [
      "src/core/orchestrator/crewSessions.leftModel.test.ts",
      "src/core/orchestrator/crewSessions.leftModelThere.test.ts",
      "src/core/orchestrator/crewSessions.useOnWait.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
    ],
  },
  {
    owns: (path) =>
      path === "src/core/helper/sessionHost.ts" || path === "src/core/helper/sessionHostOutbox.ts",
    readers: [
      "src/core/helper/sessionHost.test.ts",
      "src/core/helper/sessionHostCardFiles.test.ts",
      "src/core/helper/sessionHostDeadlines.test.ts",
      "src/core/helper/sessionHostOutbox.test.ts",
      "src/core/helper/sessionHostRestarts.test.ts",
      "src/core/helper/sessionHostUpdateSave.test.ts",
      "src/core/placed/placedUpdateSave.test.ts",
    ],
  },
  {
    owns: (path) =>
      path === "src/core/orchestrator/crewHandover.ts" ||
      path === "src/core/orchestrator/crewSessions.ts",
    readers: [
      "src/core/orchestrator/attachedFiles.test.ts",
      "src/core/orchestrator/crewSessions.lifecycle.test.ts",
      "src/core/orchestrator/crewSteer.pictures.test.ts",
      "src/core/orchestrator/crewSteer.test.ts",
      "src/core/orchestrator/handedResult.test.ts",
      "src/core/placed/placedCallbacks.test.ts",
      "src/core/placed/placedOutside.test.ts",
    ],
  },
  {
    owns: (path) => path.startsWith("src/shared/channels/"),
    readers: ["src/shared/actions.test.ts", "src/shared/ipc.test.ts"],
  },
  {
    owns: (path) =>
      path === "src/core/storage/migrations.ts" || path === "src/core/storage/schemaMigrations.ts",
    readers: [
      "src/core/storage/decisionMigrations.test.ts",
      "src/core/storage/inboxMigrations.test.ts",
      "src/core/storage/retireKeepOpen.test.ts",
    ],
  },
  // The wake words pins read every wake's words byte for byte through
  // tests/helpers/wakeWords.ts and wakes.ts, which takes them from its
  // `*Wakes.ts` modules, and the waiting messages' words they quote: a
  // changed wake reached the merge batch unread (INF-3614).
  {
    owns: (path) =>
      /^src\/core\/orchestrator\/(wakes|[a-z]+Wakes|waitingWords)\.ts$/.test(path),
    readers: [
      "src/core/orchestrator/wakes.words.batches.test.ts",
      "src/core/orchestrator/wakes.words.cards.test.ts",
      "src/core/orchestrator/wakes.words.corrections.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.checks.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.forge.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.test.ts",
      "src/core/orchestrator/wakes.words.finishedOpen.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.captain.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.idle.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.notices.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.outages.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.reports.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.starts.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.turns.test.ts",
    ],
  },
  // The alpha's build-list test walks the desktop build's imports into
  // scripts/ and refuses a script the build reaches that the alpha's list of
  // what it builds from leaves out: a new build script missing from that list
  // passed its pull request check and failed the alpha cut (INF-4500's weekly
  // audit, addition 6).
  {
    owns: (path) => path.startsWith("scripts/"),
    readers: ["tests/release-workflows-alpha-cut.test.ts"],
  },
  // Failed-turn events reach these tests through the Pi session entry point,
  // a hub over TWO_HOP_IMPORTER_CAP.
  {
    owns: (path) => path === "src/core/pi/failedTurns.ts",
    readers: [
      "src/core/pi/codingSession.realSession.test.ts",
      "src/core/pi/codingSession.roomCut.test.ts",
      "src/core/pi/firstmateSession.realSession.test.ts",
      "src/core/pi/requestObserver.test.ts",
      "src/core/pi/roomCutHold.test.ts",
    ],
  },
  // The Claude session contract runs the co-released client through
  // tests/e2e/mockClaudeClient.ts, which loads the provider catalog: a hub
  // over TWO_HOP_IMPORTER_CAP (28 test importers).
  {
    owns: (path) => path === "src/shared/providers.ts",
    readers: ["src/core/claude/claudeSession.contract.integration.test.ts"],
  },
  // The publication tests pin putIn's exact arguments, through the forge
  // barrel (a hub over TWO_HOP_IMPORTER_CAP) and tests/helpers/prCiHarness.ts.
  {
    owns: (path) => path === "src/core/forge/forge.ts",
    readers: [
      "src/core/orchestrator/changeCutover.test.ts",
      "src/core/orchestrator/changePublication.stories.test.ts",
      "src/core/orchestrator/mergeReviews.test.ts",
    ],
  },
  // The GitLab merge review test reaches the forge barrel through
  // tests/helpers/prCiHarness.ts, a hub over TWO_HOP_IMPORTER_CAP since its
  // 26th test importer (changePublication.deliveryMove.test.ts).
  {
    owns: (path) => path === "src/core/forge/index.ts",
    readers: ["tests/gitlabMergeReview.test.ts"],
  },
  // A placed computer's working copy is published through the delivery that
  // tests/helpers/placedHome.ts builds: an address guard refused its stand-in.
  {
    owns: (path) =>
      path === "src/core/orchestrator/changePublication.ts" ||
      path === "src/core/orchestrator/changeContext.ts",
    readers: ["src/core/placed/placedWorkingCopies.test.ts"],
  },
  // The fixed-context ledgers pin the tool words served to the first mate
  // and a crewmate, through the supervisor and its tool modules (widened to
  // `*Tool.ts` in INF-9437 so single-tool files such as personalizeTool.ts
  // select the ledgers too).
  {
    owns: (path) => /^src\/core\/pi\/[a-zA-Z]+Tools?\.ts$/.test(path),
    readers: ["tests/crewmate-fixed-context.test.ts", "tests/firstmate-fixed-context.test.ts"],
  },
  // The task service's close and drop, a crewmate's own filings and the read of
  // the captain's task card clicks sit behind TaskService's own methods, a hub
  // over TWO_HOP_IMPORTER_CAP, so the tests that drive them reach them only
  // through it.
  {
    owns: (path) => path === "src/core/tasks/recordCloses.ts",
    readers: [
      "src/core/orchestrator/doneClose.test.ts",
      "src/core/orchestrator/taskDrop.test.ts",
      "src/core/tasks/recordConcerns.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
      "src/core/tasks/taskService.stepDrop.test.ts",
      "src/core/tasks/taskService.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/tasks/crewFilings.ts",
    readers: [
      "src/core/orchestrator/crewStarted.automation.test.ts",
      "src/core/tasks/taskProtocol.view.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
      "src/core/tasks/taskService.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/tasks/taskCardClicks.ts",
    readers: [
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/tasks/taskService.graph.test.ts",
    ],
  },
  // The answers to a device's link at /pair and to a request for the app at
  // /firstmate sit behind startConnection's listener, a hub over
  // TWO_HOP_IMPORTER_CAP, so the tests that post to them reach them only
  // through it.
  {
    owns: (path) => path === "src/core/connection/pairRequest.ts",
    readers: [
      "src/core/connection/connection.test.ts",
      "src/core/connection/localDoor.test.ts",
      "src/core/tailscale/admissionEquivalence.test.ts",
      "src/main/shell.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/connection/homeApp.ts",
    readers: [
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/joinCommand.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/tailscale/admissionEquivalence.test.ts",
    ],
  },
  // The MCP binding's key and sign-in cases build the binding through
  // tests/helpers/mcpIntegrationHome.ts, a hop further than
  // mcpIntegration.test.ts, which imports it itself: without this row a change
  // to signIn.ts selected none of the sign-in cases.
  {
    owns: (path, root) => path === MCP_BINDING || mcpBindingImports(root).has(path),
    readers: [
      "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
    ],
  },
  // DevicePairing keeps its records in owners behind its own methods, a hub
  // over TWO_HOP_IMPORTER_CAP, so the tests that drive a record through it
  // reach that record's owner only through it.
  {
    owns: (path) => path === "src/core/devices/pairingSshRecords.ts",
    readers: [
      "src/core/devices/cardAdds.test.ts",
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/dialTarget.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
      "src/core/devices/pairing.test.ts",
      "src/core/devices/pairingRecords.test.ts",
      "src/core/devices/remoteLogin.test.ts",
      "src/core/devices/remoteLoginDownload.test.ts",
      "src/core/devices/remoteLoginForward.test.ts",
      "src/core/devices/remoteLoginFound.test.ts",
      "src/core/devices/remoteLoginPassword.test.ts",
      "src/core/devices/remoteLoginRestart.test.ts",
      "src/core/devices/remoteLoginUbuntu.test.ts",
      "src/core/devices/remoteLoginUpdate.test.ts",
      "src/core/devices/resetFarewellsRemoteLogin.test.ts",
      "src/core/devices/sshConnections.test.ts",
      "src/core/helper/connect.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/placed/placedComputers.test.ts",
      "src/core/placed/placedUpdateSave.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/devices/pairingSystems.ts",
    readers: [
      "src/core/antigravity/antigravityPlaced.integration.test.ts",
      "src/core/connection/connection.reach.test.ts",
      "src/core/connection/connection.test.ts",
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computers.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/homeLink.test.ts",
      "src/core/devices/homeRoutes.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
      "src/core/devices/pairing.test.ts",
      "src/core/devices/pairingAndroid.test.ts",
      "src/core/devices/pairingRecords.test.ts",
      "src/core/devices/remoteLogin.test.ts",
      "src/core/devices/remoteLoginUbuntu.test.ts",
      "src/core/devices/resetFarewells.test.ts",
      "src/core/devices/sshConnections.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/helper/policyReport.test.ts",
      "src/core/helper/sessionHost.idleLetGo.test.ts",
      "src/core/helper/sessionHost.test.ts",
      "src/core/helper/sessionHostAppCommands.test.ts",
      "src/core/helper/sessionHostCardFiles.test.ts",
      "src/core/helper/sessionHostDeadlines.test.ts",
      "src/core/helper/sessionHostJobs.test.ts",
      "src/core/helper/sessionHostPersonal.test.ts",
      "src/core/helper/sessionHostRestarts.test.ts",
      "src/core/helper/sessionHostUpdateSave.test.ts",
      "src/core/helper/signIns.forges.test.ts",
      "src/core/helper/signIns.test.ts",
      "src/core/helper/stoppingLink.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedCallbacks.test.ts",
      "src/core/placed/placedClaude.contract.test.ts",
      "src/core/placed/placedClaudeCost.integration.test.ts",
      "src/core/placed/placedComputers.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/placed/placedJobs.test.ts",
      "src/core/placed/placedLostStarts.test.ts",
      "src/core/placed/placedModelLabel.test.ts",
      "src/core/placed/placedOutside.test.ts",
      "src/core/placed/placedPersonal.test.ts",
      "src/core/placed/placedPi.contract.test.ts",
      "src/core/placed/placedReach.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
      "src/core/placed/placedRunsOn.test.ts",
      "src/core/placed/placedSignIns.test.ts",
      "src/core/placed/placedStuckStop.test.ts",
      "src/core/placed/placedUpdateSave.test.ts",
      "src/core/placed/placedWorkingCopies.test.ts",
      "src/core/tailscale/admissionEquivalence.test.ts",
      "src/main/shell.beside.restart.test.ts",
      "src/main/shell.beside.test.ts",
      "src/main/shell.firstMates.test.ts",
      "src/main/shell.signIn.test.ts",
      "src/main/shell.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/devices/pairingFarewells.ts",
    readers: [
      "src/core/devices/computers.test.ts",
      "src/core/devices/pairing.test.ts",
      "src/core/devices/pairingRecords.test.ts",
      "src/core/devices/remoteLoginFound.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/placed/placedComputers.test.ts",
      "src/main/shell.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/devices/pairingWayBack.ts",
    readers: [
      "src/core/devices/homeLink.test.ts",
      "src/core/devices/pairingNames.test.ts",
      "src/core/homeMove/homeMove.test.ts",
    ],
  },
  // The started core broadcasts through the services' presentation and
  // notifications, three or more hops from core.projects.test.ts and the
  // beside window's test.
  {
    owns: (path) =>
      path === "src/core/tasks/homeTaskProtocol.ts" ||
      path === "src/core/tasks/homeCrewRecords.ts" ||
      path === "src/core/tasks/workPresentation.ts" ||
      path === "src/core/notifications.ts",
    readers: ["src/core/core.projects.test.ts"],
  },
  {
    owns: (path) => path === "src/core/notifications.ts",
    readers: ["src/main/shell.beside.test.ts"],
  },
  // The thread migrations read cardThreadRows through cardStore and
  // tests/helpers/cardServiceHarness.ts (three hops).
  {
    owns: (path) => path === "src/core/storage/cardThreadRows.ts",
    readers: ["src/core/storage/cardThreadMigrations.test.ts"],
  },
  // CardStore is a hub over TWO_HOP_IMPORTER_CAP, so its thread and evidence
  // owners select the tests that drive their tables through it here.
  {
    owns: (path) => path === "src/core/storage/cardThreadStore.ts",
    readers: [
      "src/core/claude/claudeToolSurface.test.ts",
      "src/core/core.capture.test.ts",
      "src/core/decisions/correctionCases.test.ts",
      "src/core/decisions/correctionSources.test.ts",
      "src/core/firstRun.test.ts",
      "src/core/homeMove/homeMove.test.ts",
      "src/core/orchestrator/answeredQuestion.bounded.test.ts",
      "src/core/orchestrator/answeredQuestion.test.ts",
      "src/core/orchestrator/cardActions.merge.test.ts",
      "src/core/orchestrator/cardActions.test.ts",
      "src/core/orchestrator/cardAnnotations.test.ts",
      "src/core/orchestrator/cardCaptainInput.test.ts",
      "src/core/orchestrator/cardDrafts.test.ts",
      "src/core/orchestrator/cardEmit.test.ts",
      "src/core/orchestrator/cardEvidence.quiet.test.ts",
      "src/core/orchestrator/cardEvidence.test.ts",
      "src/core/orchestrator/cardLeave.test.ts",
      "src/core/orchestrator/cardService.hostCards.test.ts",
      "src/core/orchestrator/cardService.settleFacts.test.ts",
      "src/core/orchestrator/cardService.showHeld.test.ts",
      "src/core/orchestrator/cardService.stackOrder.property.test.ts",
      "src/core/orchestrator/cardService.stackOrder.test.ts",
      "src/core/orchestrator/cardService.test.ts",
      "src/core/orchestrator/cardService.threads.test.ts",
      "src/core/orchestrator/cardSettle.test.ts",
      "src/core/orchestrator/cardSignOff.ended.test.ts",
      "src/core/orchestrator/cardSignOff.test.ts",
      "src/core/orchestrator/cardThreads.test.ts",
      "src/core/orchestrator/chosenAnswer.test.ts",
      "src/core/orchestrator/crewSessions.reopen.test.ts",
      "src/core/orchestrator/crewSupervisor.doors.test.ts",
      "src/core/orchestrator/crewSupervisor.ended.test.ts",
      "src/core/orchestrator/crewTurns.workspace.test.ts",
      "src/core/orchestrator/crewmateCards.test.ts",
      "src/core/orchestrator/doneClose.test.ts",
      "src/core/orchestrator/firstmateAgent.actions.test.ts",
      "src/core/orchestrator/firstmateAgent.context.test.ts",
      "src/core/orchestrator/firstmateAgent.flagship.test.ts",
      "src/core/orchestrator/firstmateAgent.lane.test.ts",
      "src/core/orchestrator/firstmateAgent.reply.test.ts",
      "src/core/orchestrator/firstmateAgent.seat.test.ts",
      "src/core/orchestrator/firstmateAgent.tools.test.ts",
      "src/core/orchestrator/firstmateAgent.turns.test.ts",
      "src/core/orchestrator/firstmateRunout.test.ts",
      "src/core/orchestrator/firstmateSpentAttempt.test.ts",
      "src/core/orchestrator/hostCards.test.ts",
      "src/core/orchestrator/idleLadder.served.test.ts",
      "src/core/orchestrator/idleLadder.waits.test.ts",
      "src/core/orchestrator/integrationAsks.test.ts",
      "src/core/orchestrator/ownBatchAfterMerge.test.ts",
      "src/core/orchestrator/ownBatchChange.test.ts",
      "src/core/orchestrator/planStepWhen.test.ts",
      "src/core/orchestrator/planSteps.test.ts",
      "src/core/orchestrator/planTagWaits.test.ts",
      "src/core/orchestrator/putOffs.test.ts",
      "src/core/orchestrator/settleCardFacts.test.ts",
      "src/core/orchestrator/settleOwners.autonomy.test.ts",
      "src/core/orchestrator/sharedCards.test.ts",
      "src/core/orchestrator/startedFromCard.test.ts",
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
      "src/core/orchestrator/workPosture.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedCallbacks.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/placed/placedRunsOn.test.ts",
      "src/core/placed/placedSignIns.test.ts",
      "src/core/plugins/pluginInstaller.test.ts",
      "src/core/releaseNotes/startup.test.ts",
      "src/core/sentFiles.test.ts",
      "src/core/storage/cardHolds.test.ts",
      "src/core/storage/cardMessagePictures.test.ts",
      "src/core/storage/cardOriginalMessages.test.ts",
      "src/core/storage/cardShapeMigrations.test.ts",
      "src/core/storage/cardStore.test.ts",
      "src/core/storage/cardThreadMigrations.test.ts",
      "src/core/storage/conversationRead.test.ts",
      "src/core/storage/correctionMigrations.test.ts",
      "src/core/storage/queryIndexes.test.ts",
      "src/core/tasks/readyWaiting.test.ts",
      "src/core/tasks/taskOrigin.test.ts",
      "src/core/tasks/taskTimeRead.test.ts",
      "src/core/tasks/taskTimeline.test.ts",
      "tests/accepted-plan-read.test.ts",
      "tests/account-eval-accepted-plan.test.ts",
      "tests/account-eval-answer-ownership.test.ts",
      "tests/account-eval.test.ts",
      "tests/direction-lifecycle-eval.test.ts",
      "tests/eval-host-runbooks.test.ts",
      "tests/export-human-supervision.test.ts",
      "tests/reader-offer-eval.test.ts",
      "tests/replay-captain-session.test.ts",
      "tests/replay-claude-session.test.ts",
      "tests/replay-command-calls.test.ts",
      "tests/replay-gate-catches-lint.test.ts",
      "tests/replay-gate-catches-lock-refusal.test.ts",
      "tests/replay-operations.test.ts",
      "tests/replay-synthetic-recordings.test.ts",
      "tests/scale-check.test.ts",
      "tests/served-boundary.test.ts",
      "tests/stall-recovery-eval.test.ts",
      "tests/statement-check.test.ts",
      "tests/tool-arm-eval.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/storage/cardEvidenceStore.ts",
    readers: [
      "src/core/claude/claudeToolSurface.test.ts",
      "src/core/core.capture.test.ts",
      "src/core/decisions/correctionCases.test.ts",
      "src/core/decisions/correctionDelivery.test.ts",
      "src/core/decisions/correctionSources.test.ts",
      "src/core/firstRun.test.ts",
      "src/core/homeMove/homeMove.test.ts",
      "src/core/orchestrator/answeredQuestion.bounded.test.ts",
      "src/core/orchestrator/answeredQuestion.test.ts",
      "src/core/orchestrator/cardActions.merge.test.ts",
      "src/core/orchestrator/cardActions.test.ts",
      "src/core/orchestrator/cardAnnotations.test.ts",
      "src/core/orchestrator/cardCaptainInput.test.ts",
      "src/core/orchestrator/cardDrafts.test.ts",
      "src/core/orchestrator/cardEmit.test.ts",
      "src/core/orchestrator/cardEvidence.quiet.test.ts",
      "src/core/orchestrator/cardEvidence.test.ts",
      "src/core/orchestrator/cardLeave.test.ts",
      "src/core/orchestrator/cardService.answerNote.test.ts",
      "src/core/orchestrator/cardService.hostCards.test.ts",
      "src/core/orchestrator/cardService.settleFacts.test.ts",
      "src/core/orchestrator/cardService.showHeld.test.ts",
      "src/core/orchestrator/cardService.stackOrder.property.test.ts",
      "src/core/orchestrator/cardService.stackOrder.test.ts",
      "src/core/orchestrator/cardService.test.ts",
      "src/core/orchestrator/cardService.threads.test.ts",
      "src/core/orchestrator/cardSettle.test.ts",
      "src/core/orchestrator/cardSignOff.ended.test.ts",
      "src/core/orchestrator/cardSignOff.test.ts",
      "src/core/orchestrator/cardTaskIds.test.ts",
      "src/core/orchestrator/cardThreads.test.ts",
      "src/core/orchestrator/carefulRepair.test.ts",
      "src/core/orchestrator/changePresentations.test.ts",
      "src/core/orchestrator/chosenAnswer.test.ts",
      "src/core/orchestrator/crewCounts.reads.test.ts",
      "src/core/orchestrator/crewSessions.leftModel.test.ts",
      "src/core/orchestrator/crewSessions.leftModelThere.test.ts",
      "src/core/orchestrator/crewSessions.reopen.test.ts",
      "src/core/orchestrator/crewSessions.reopenUseOn.test.ts",
      "src/core/orchestrator/crewSessions.useOnWait.test.ts",
      "src/core/orchestrator/crewSupervisor.doors.test.ts",
      "src/core/orchestrator/crewSupervisor.ended.test.ts",
      "src/core/orchestrator/crewTurns.crashHeld.test.ts",
      "src/core/orchestrator/crewTurns.workspace.test.ts",
      "src/core/orchestrator/crewmateCards.test.ts",
      "src/core/orchestrator/doneClose.test.ts",
      "src/core/orchestrator/externalMerge.test.ts",
      "src/core/orchestrator/firstmateAgent.actions.test.ts",
      "src/core/orchestrator/firstmateAgent.context.test.ts",
      "src/core/orchestrator/firstmateAgent.flagship.test.ts",
      "src/core/orchestrator/firstmateAgent.lane.test.ts",
      "src/core/orchestrator/firstmateAgent.reply.test.ts",
      "src/core/orchestrator/firstmateAgent.seat.test.ts",
      "src/core/orchestrator/firstmateAgent.tools.test.ts",
      "src/core/orchestrator/firstmateAgent.turns.test.ts",
      "src/core/orchestrator/firstmateRunout.test.ts",
      "src/core/orchestrator/firstmateSpentAttempt.test.ts",
      "src/core/orchestrator/holdRules.test.ts",
      "src/core/orchestrator/hostCards.test.ts",
      "src/core/orchestrator/idleLadder.served.test.ts",
      "src/core/orchestrator/idleLadder.waits.test.ts",
      "src/core/orchestrator/integrationAsks.test.ts",
      "src/core/orchestrator/modelSwitch.test.ts",
      "src/core/orchestrator/ownBatchAfterMerge.test.ts",
      "src/core/orchestrator/ownBatchChange.test.ts",
      "src/core/orchestrator/planStepWhen.test.ts",
      "src/core/orchestrator/planSteps.test.ts",
      "src/core/orchestrator/planTagWaits.test.ts",
      "src/core/orchestrator/putOffs.test.ts",
      "src/core/orchestrator/reviewHandoff.test.ts",
      "src/core/orchestrator/settleCardFacts.test.ts",
      "src/core/orchestrator/settleFolderWork.test.ts",
      "src/core/orchestrator/settleOwners.autonomy.test.ts",
      "src/core/orchestrator/sharedCards.test.ts",
      "src/core/orchestrator/signInWaitHere.test.ts",
      "src/core/orchestrator/startedFromCard.test.ts",
      "src/core/orchestrator/starts.placedAccount.test.ts",
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
      "src/core/pi/codingSession.roomCut.test.ts",
      "src/core/pi/codingSession.summaryFits.test.ts",
      "src/core/placed/moveLeavesLine.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedCallbacks.test.ts",
      "src/core/placed/placedClaudeCost.integration.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
      "src/core/placed/placedRunsOn.test.ts",
      "src/core/placed/placedSignIns.test.ts",
      "src/core/plugins/pluginInstaller.test.ts",
      "src/core/releaseNotes/startup.test.ts",
      "src/core/sentFiles.test.ts",
      "src/core/storage/cardHolds.test.ts",
      "src/core/storage/cardStore.test.ts",
      "src/core/storage/cardThreadMigrations.test.ts",
      "src/core/storage/conversationRead.test.ts",
      "src/core/storage/correctionMigrations.test.ts",
      "src/core/storage/retireKeepOpen.test.ts",
      "src/core/tasks/readyWaiting.test.ts",
      "src/core/tasks/taskQuery.test.ts",
      "src/core/tasks/taskRecordRetirement.test.ts",
      "src/core/tasks/taskTimeRead.test.ts",
      "src/core/tasks/taskTimeline.test.ts",
      "tests/accepted-plan-read.test.ts",
      "tests/account-eval-accepted-plan.test.ts",
      "tests/account-eval-answer-ownership.test.ts",
      "tests/account-eval.test.ts",
      "tests/antigravity-tool-budget.test.ts",
      "tests/direction-lifecycle-eval.test.ts",
      "tests/eval-host-runbooks.test.ts",
      "tests/export-human-supervision.test.ts",
      "tests/firstmate-fixed-context.test.ts",
      "tests/generate-self-source.test.ts",
      "tests/reader-offer-eval.test.ts",
      "tests/replay-captain-session.test.ts",
      "tests/replay-claude-session.test.ts",
      "tests/replay-command-calls.test.ts",
      "tests/replay-gate-catches-lint.test.ts",
      "tests/replay-gate-catches-lock-refusal.test.ts",
      "tests/replay-operations.test.ts",
      "tests/replay-synthetic-recordings.test.ts",
      "tests/scale-check.test.ts",
      "tests/served-boundary.test.ts",
      "tests/stall-recovery-eval.test.ts",
      "tests/tool-arm-eval.test.ts",
    ],
  },
  // The placed Claude contract reads the call ledger's bytes through
  // tests/helpers/placedContractWorld.ts.
  {
    owns: (path) => path === "src/core/placed/placedLedger.ts",
    readers: ["src/core/placed/placedClaude.contract.test.ts"],
  },
  // A program's parts get their briefs through tests/helpers/crewHarness.ts.
  {
    owns: (path) => path === "src/core/program/programRunner.ts",
    readers: ["src/core/orchestrator/crewPrograms.test.ts"],
  },
  // A placed computer's copies and sessions run under tests/helpers/placedHome.ts.
  {
    owns: (path) =>
      path === "src/core/placed/placedCopies.ts" || path === "src/core/placed/placedSessions.ts",
    readers: ["src/core/placed/placedCallbacks.test.ts"],
  },
  {
    owns: (path) => path === "src/core/placed/placedCopies.ts",
    readers: ["src/core/placed/placedSignIns.test.ts"],
  },
  // A batch's last look, which waits for a crewmate's answer to the captain's words, runs
  // under tests/helpers/ownBatchesHome.ts, three hops from the tests of those words.
  {
    owns: (path) => path === "src/core/batches/merge.ts",
    readers: ["src/core/orchestrator/ownBatchesWords.test.ts"],
  },
  // An update over the connection runs under tests/helpers/computerUpdateWorld.ts,
  // three hops from the tests that drive it through Computers.update.
  {
    owns: (path) => path === "src/core/devices/computerConnectionUpdates.ts",
    readers: [
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ],
  },
  // src/shared/devices.ts re-exports where devices find this computer and what this app
  // is on its own computer from these two owners, and is a hub over TWO_HOP_IMPORTER_CAP,
  // so the tests that name their exports through it, or parse them as they run, browser
  // tests included, reach them only here.
  {
    owns: (path) => path === "src/shared/homeAddresses.ts",
    readers: [
      "src/core/connection/addressCompatibility.test.ts",
      "src/core/connection/addresses.test.ts",
      "src/core/core.connection.test.ts",
      "src/core/core.settingsParity.test.ts",
      "src/core/devices/firewall.test.ts",
      "src/core/devices/homeLink.test.ts",
      "src/core/devices/pairingAdded.test.ts",
      "src/core/devices/pairingAndroid.test.ts",
      "src/core/devices/pairingNames.test.ts",
      "src/core/devices/pairingPresentation.test.ts",
      "src/core/devices/reachAnother.test.ts",
      "src/core/devices/relay.test.ts",
      "src/core/helper/fromHome.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/helper/signIns.test.ts",
      "src/core/helper/windowKept.test.ts",
      "src/core/homeMove/homeMove.test.ts",
      "src/core/homeMove/reach.test.ts",
      "src/core/homeMove/resume.test.ts",
      "src/core/homeMove/secrets.test.ts",
      "src/core/homeMove/space.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/standby/standby.test.ts",
      "src/main/linkCommand.test.ts",
      "src/main/view/reachAnotherAddress.test.ts",
      "src/renderer/src/settings/DevicesTab.test.tsx",
      "src/shared/homeAt.test.ts",
      "tests/browser/devices-phone-stores.test.tsx",
      "tests/browser/devices-tab-add-pending.test.tsx",
      "tests/browser/devices-tab-add-windows.test.tsx",
      "tests/browser/devices-tab-add.test.tsx",
      "tests/browser/devices-tab-home-move-offer.test.tsx",
      "tests/browser/devices-tab-home-move.test.tsx",
      "tests/browser/devices-tab-links.test.tsx",
      "tests/browser/devices-tab-local-tailscale-away.test.tsx",
      "tests/browser/devices-tab-phone-arrival.test.tsx",
      "tests/browser/devices-tab-read-overtaken.test.tsx",
      "tests/browser/devices-tab-rename.test.tsx",
      "tests/browser/devices-tab-rows.test.tsx",
      "tests/browser/devices-tab-run-fixed.test.tsx",
      "tests/browser/devices-tab-run-switches.test.tsx",
      "tests/browser/devices-tab-topology.test.tsx",
      "tests/browser/devices-tab-update-by-itself.test.tsx",
      "tests/browser/devices-tab-update-from-card.test.tsx",
      "tests/browser/devices-tab-update-saving.test.tsx",
      "tests/browser/devices-tab-updating.test.tsx",
      "tests/browser/devices-ubuntu-update-other-cancel.test.tsx",
      "tests/browser/devices-ubuntu-update-questions.test.tsx",
      "tests/browser/devices-ubuntu-update-uncertain.test.tsx",
      "tests/browser/devices-ubuntu-update.test.tsx",
      "tests/browser/first-mates-cannot-control.test.tsx",
      "tests/browser/first-mates-row-take-over.test.tsx",
      "tests/browser/first-mates-shown-row.test.tsx",
      "tests/browser/settings-tabs-still.test.tsx",
      "tests/browser/welcome-set-up-there-leave.test.tsx",
      "tests/browser/welcome-set-up-there.test.tsx",
    ],
  },
  {
    owns: (path) => path === "src/shared/thisMac.ts",
    readers: [
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/firstMates.test.ts",
      "src/core/devices/homeRoutes.test.ts",
      "src/core/devices/joinCommand.test.ts",
      "src/core/devices/joinedHome.test.ts",
      "src/core/devices/reachAnother.test.ts",
      "src/core/devices/remoteLoginUbuntu.test.ts",
      "src/core/devices/sshConnections.test.ts",
      "src/core/helper/background.test.ts",
      "src/core/helper/cleanUp.test.ts",
      "src/core/helper/connect.test.ts",
      "src/core/helper/fromHome.test.ts",
      "src/core/helper/fromWindow.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/helper/moveWork.test.ts",
      "src/core/helper/words.test.ts",
      "src/core/helper/workRecordHeld.test.ts",
      "src/core/helper/workSetup.test.ts",
      "src/core/homeMove/homeMove.test.ts",
      "src/core/homeMove/secrets.test.ts",
      "src/core/homeMove/space.test.ts",
      "src/core/placed/placedComputers.test.ts",
      "src/core/standby/stepDown.test.ts",
      "src/main/reset/workHome.test.ts",
      "src/main/shell.firstMates.test.ts",
      "src/main/shell.localWindow.test.ts",
      "src/main/shell.signIn.test.ts",
      "src/main/shell.test.ts",
      "src/main/view/homeCardReads.test.ts",
      "src/main/view/reachAnotherAddress.test.ts",
      "src/main/view/viewBackend.test.ts",
      "src/main/view/viewLook.test.ts",
      "src/main/view/viewTakeOver.test.ts",
      "src/renderer/src/app/LastTurn.test.tsx",
      "src/renderer/src/app/WorkSetupNotice.test.tsx",
      "src/renderer/src/app/firstMateSearchRows.test.ts",
      "src/renderer/src/app/firstMateWords.test.ts",
      "src/renderer/src/app/store.minimize.test.ts",
      "src/renderer/src/app/store.reconnect.test.ts",
      "src/renderer/src/attachments/viewFiles.property.test.ts",
      "src/renderer/src/devices/SetUpThere.test.tsx",
      "src/renderer/src/devices/viewWords.test.tsx",
      "src/renderer/src/settings/SettingsScreen.test.tsx",
      "src/renderer/src/settings/WebsiteSignInsSection.test.tsx",
      "tests/browser/card-overlay-arm.test.tsx",
      "tests/browser/card-overlay-shape.test.tsx",
      "tests/browser/card-press-input.test.tsx",
      "tests/browser/crew-galaxy-hover.test.tsx",
      "tests/browser/crew-remote-away.test.tsx",
      "tests/browser/devices-tab-add-pending.test.tsx",
      "tests/browser/devices-tab-add-windows.test.tsx",
      "tests/browser/devices-tab-add.test.tsx",
      "tests/browser/devices-tab-home-move-offer.test.tsx",
      "tests/browser/devices-tab-home-move.test.tsx",
      "tests/browser/devices-tab-links.test.tsx",
      "tests/browser/devices-tab-local-tailscale-away.test.tsx",
      "tests/browser/devices-tab-local-tailscale-older-home.test.tsx",
      "tests/browser/devices-tab-phone-arrival.test.tsx",
      "tests/browser/devices-tab-read-overtaken.test.tsx",
      "tests/browser/devices-tab-rename.test.tsx",
      "tests/browser/devices-tab-rows.test.tsx",
      "tests/browser/devices-tab-run-fixed.test.tsx",
      "tests/browser/devices-tab-run-switches.test.tsx",
      "tests/browser/devices-tab-topology.test.tsx",
      "tests/browser/devices-tab-update-by-itself.test.tsx",
      "tests/browser/devices-tab-update-from-card.test.tsx",
      "tests/browser/devices-tab-update-saving.test.tsx",
      "tests/browser/devices-tab-updating.test.tsx",
      "tests/browser/devices-ubuntu-update-other-cancel.test.tsx",
      "tests/browser/devices-ubuntu-update-questions.test.tsx",
      "tests/browser/devices-ubuntu-update-uncertain.test.tsx",
      "tests/browser/devices-ubuntu-update.test.tsx",
      "tests/browser/first-launch-choices.test.tsx",
      "tests/browser/first-mates-cannot-control.test.tsx",
      "tests/browser/first-mates-row-take-over.test.tsx",
      "tests/browser/first-mates-shown-row.test.tsx",
      "tests/browser/integrations-mcp-refill-late.test.tsx",
      "tests/browser/integrations-mcp-refill-left-settings.test.tsx",
      "tests/browser/integrations-mcp-refill-older-home.test.tsx",
      "tests/browser/integrations-mcp-refill.test.tsx",
      "tests/browser/join-nearby.test.tsx",
      "tests/browser/settings-tabs-still.test.tsx",
      "tests/browser/view-card-no-healthcheck.test.tsx",
      "tests/browser/view-computer-account-row.test.tsx",
      "tests/browser/welcome-set-up-there-leave.test.tsx",
      "tests/browser/welcome-set-up-there.test.tsx",
      "tests/browser/work-notice-folds.test.tsx",
    ],
  },
  // src/shared/cards.ts re-exports what a card's footer click carries from
  // src/shared/cardAnswers.ts and is a hub over TWO_HOP_IMPORTER_CAP, so the tests
  // that name those exports through it, parse or call them as they run, browser tests
  // included, or fail when one of their bounds or words changes reach it only here.
  {
    owns: (path) => path === "src/shared/cardAnswers.ts",
    readers: [
      "src/core/axi/captainCommands.test.ts",
      "src/core/claude/claudeToolSurface.test.ts",
      "src/core/connection/cardCompatibility.test.ts",
      "src/core/connection/livePushes.test.ts",
      "src/core/core.connection.test.ts",
      "src/core/core.contract.test.ts",
      "src/core/core.projects.test.ts",
      "src/core/decisions/correctionCases.test.ts",
      "src/core/firstRun.test.ts",
      "src/core/orchestrator/answeredQuestion.bounded.test.ts",
      "src/core/orchestrator/answeredQuestion.crew.test.ts",
      "src/core/orchestrator/answeredQuestion.test.ts",
      "src/core/orchestrator/attachedFiles.test.ts",
      "src/core/orchestrator/captainAllowances.test.ts",
      "src/core/orchestrator/captainOverrides.checks.test.ts",
      "src/core/orchestrator/cardActions.automatic.test.ts",
      "src/core/orchestrator/cardActions.browser.test.ts",
      "src/core/orchestrator/cardActions.carried.test.ts",
      "src/core/orchestrator/cardActions.cutFileHint.test.ts",
      "src/core/orchestrator/cardActions.merge.test.ts",
      "src/core/orchestrator/cardActions.settle.test.ts",
      "src/core/orchestrator/cardActions.test.ts",
      "src/core/orchestrator/cardActions.wordsReader.test.ts",
      "src/core/orchestrator/cardAnnotations.test.ts",
      "src/core/orchestrator/cardCaptainInput.test.ts",
      "src/core/orchestrator/cardDecline.test.ts",
      "src/core/orchestrator/cardDrafts.test.ts",
      "src/core/orchestrator/cardEmit.test.ts",
      "src/core/orchestrator/cardEvidence.test.ts",
      "src/core/orchestrator/cardService.test.ts",
      "src/core/orchestrator/cardService.threads.test.ts",
      "src/core/orchestrator/cardSignOff.ended.test.ts",
      "src/core/orchestrator/cardSignOff.test.ts",
      "src/core/orchestrator/cardThreads.test.ts",
      "src/core/orchestrator/chosenAnswer.test.ts",
      "src/core/orchestrator/costLimits.test.ts",
      "src/core/orchestrator/crewBrief.context.test.ts",
      "src/core/orchestrator/crewSteer.test.ts",
      "src/core/orchestrator/crewSupervisor.doors.test.ts",
      "src/core/orchestrator/crewSupervisor.ended.test.ts",
      "src/core/orchestrator/crewToolHooks.test.ts",
      "src/core/orchestrator/crewTurns.failures.test.ts",
      "src/core/orchestrator/crewWatch.quiet.test.ts",
      "src/core/orchestrator/crewmateCards.completion.test.ts",
      "src/core/orchestrator/crewmateCards.emit.test.ts",
      "src/core/orchestrator/crewmateCards.mergeCard.test.ts",
      "src/core/orchestrator/crewmateCards.reworkHold.test.ts",
      "src/core/orchestrator/crewmateCards.storyNote.test.ts",
      "src/core/orchestrator/crewmateCards.test.ts",
      "src/core/orchestrator/declaredCloses.reader.test.ts",
      "src/core/orchestrator/directionsHeard.test.ts",
      "src/core/orchestrator/endedCardAnswers.test.ts",
      "src/core/orchestrator/feedbackReply.test.ts",
      "src/core/orchestrator/firstmateAgent.actions.test.ts",
      "src/core/orchestrator/firstmateAgent.answerCount.test.ts",
      "src/core/orchestrator/firstmateAgent.capture.test.ts",
      "src/core/orchestrator/firstmateAgent.cardHeldStart.test.ts",
      "src/core/orchestrator/firstmateAgent.context.test.ts",
      "src/core/orchestrator/firstmateAgent.delivery.test.ts",
      "src/core/orchestrator/firstmateAgent.flagship.test.ts",
      "src/core/orchestrator/firstmateAgent.handoffs.test.ts",
      "src/core/orchestrator/firstmateAgent.knowledge.test.ts",
      "src/core/orchestrator/firstmateAgent.lane.test.ts",
      "src/core/orchestrator/firstmateAgent.provenance.test.ts",
      "src/core/orchestrator/firstmateAgent.seat.test.ts",
      "src/core/orchestrator/firstmateAgent.tools.test.ts",
      "src/core/orchestrator/firstmateAgent.turns.test.ts",
      "src/core/orchestrator/firstmatePictures.test.ts",
      "src/core/orchestrator/firstmateSpentAttempt.test.ts",
      "src/core/orchestrator/hostOps.test.ts",
      "src/core/orchestrator/idleLadder.mergeLine.test.ts",
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/orchestrator/idleLadder.waits.test.ts",
      "src/core/orchestrator/intake.taskGraph.test.ts",
      "src/core/orchestrator/intake.test.ts",
      "src/core/orchestrator/integrationAheadCard.test.ts",
      "src/core/orchestrator/integrationAsks.reader.test.ts",
      "src/core/orchestrator/integrationAsks.test.ts",
      "src/core/orchestrator/lastPartCard.test.ts",
      "src/core/orchestrator/mergeCard.unpushed.test.ts",
      "src/core/orchestrator/nextMove.test.ts",
      "src/core/orchestrator/pictureSets.test.ts",
      "src/core/orchestrator/planPartOrigin.test.ts",
      "src/core/orchestrator/planStepWhen.test.ts",
      "src/core/orchestrator/planSteps.test.ts",
      "src/core/orchestrator/putOffs.resumed.test.ts",
      "src/core/orchestrator/putOffs.test.ts",
      "src/core/orchestrator/reviews.test.ts",
      "src/core/orchestrator/reviews.tier.test.ts",
      "src/core/orchestrator/reviews.wakes.test.ts",
      "src/core/orchestrator/runCards.test.ts",
      "src/core/orchestrator/secretsCompletion.test.ts",
      "src/core/orchestrator/settleOwners.autonomy.test.ts",
      "src/core/orchestrator/settleOwners.discard.test.ts",
      "src/core/orchestrator/settleOwners.keptMerge.test.ts",
      "src/core/orchestrator/settleOwners.keptMergeRepairs.test.ts",
      "src/core/orchestrator/sharedCards.test.ts",
      "src/core/orchestrator/sinceSeen.test.ts",
      "src/core/orchestrator/spentStarts.test.ts",
      "src/core/orchestrator/starts.queued.test.ts",
      "src/core/orchestrator/taskMoves.claudeSwitch.test.ts",
      "src/core/orchestrator/taskMoves.claudeSwitchThere.test.ts",
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
      "src/core/orchestrator/turnOrigins.test.ts",
      "src/core/orchestrator/updateSaveLimit.test.ts",
      "src/core/orchestrator/workShape.test.ts",
      "src/core/pi/cardLint.test.ts",
      "src/core/placed/placedOutside.test.ts",
      "src/core/placed/placedReach.test.ts",
      "src/core/plugins/pluginInstaller.test.ts",
      "src/core/sentFiles.test.ts",
      "src/core/storage/cardColumnMigrations.test.ts",
      "src/core/storage/cardStore.test.ts",
      "src/core/storage/planChainTicks.test.ts",
      "src/core/storage/usageWrapped.test.ts",
      "src/core/tasks/taskQuery.test.ts",
      "src/core/workspace/projectSetups.test.ts",
      "src/main/security/frameBridgeHash.test.ts",
      "src/main/view/cardAnswerSkipped.test.ts",
      "src/main/view/viewBackend.test.ts",
      "src/renderer/src/app/cardActions.test.ts",
      "src/renderer/src/app/savedCardAnswers.test.ts",
      "src/renderer/src/app/stackActions.test.ts",
      "src/renderer/src/cards/PastCard.test.tsx",
      "src/renderer/src/cards/returnWords.test.ts",
      "src/renderer/src/plugins/frames/frameController.test.ts",
      "src/shared/cardAnswerLines.test.ts",
      "src/shared/cardWrittenText.test.ts",
      "src/shared/composer.test.ts",
      "src/shared/plugins/bridge.test.ts",
      "tests/browser/after-merge-strip.test.tsx",
      "tests/browser/allowance-reader-offer-sheet.test.tsx",
      "tests/browser/card-action-feedback-pending.test.tsx",
      "tests/browser/card-annotation-inline.test.tsx",
      "tests/browser/card-annotation-mapping.test.tsx",
      "tests/browser/card-annotation-review.test.tsx",
      "tests/browser/card-asked-line.test.tsx",
      "tests/browser/card-body-room.test.tsx",
      "tests/browser/card-draft-unshown.test.tsx",
      "tests/browser/card-drafts-preview.test.tsx",
      "tests/browser/card-drafts-recommended.test.tsx",
      "tests/browser/card-drafts.test.tsx",
      "tests/browser/card-files-fold.test.tsx",
      "tests/browser/card-find-answer-stays.test.ts",
      "tests/browser/card-find-step-refind.test.ts",
      "tests/browser/card-maximize-wide.test.tsx",
      "tests/browser/card-overlay-message-last-card.test.tsx",
      "tests/browser/card-overlay-no-view-switch.test.tsx",
      "tests/browser/card-overlay-stays.test.tsx",
      "tests/browser/card-overlay-thread.test.tsx",
      "tests/browser/card-overlay-width.test.tsx",
      "tests/browser/card-picture-marks.test.tsx",
      "tests/browser/card-press-input.test.tsx",
      "tests/browser/card-seen-frame-focus.test.tsx",
      "tests/browser/card-threads.test.tsx",
      "tests/browser/card-tradeoff-restored-pick.test.tsx",
      "tests/browser/custom-connection-reader-offer.test.tsx",
      "tests/browser/devices-tab-update-from-card.test.tsx",
      "tests/browser/github-kind-sign-in.test.tsx",
      "tests/browser/phase4-cards.test.tsx",
      "tests/browser/reply-clear.test.tsx",
      "tests/browser/risk-chart.test.tsx",
      "tests/browser/settle-facts-seen.test.tsx",
      "tests/browser/stage-reveals-reply-focus.test.tsx",
      "tests/browser/thread-first-reply.test.tsx",
      "tests/browser/thread-place.test.tsx",
      "tests/browser/thread-steady-height-waiting.test.tsx",
      "tests/browser/thread-steady-height.test.tsx",
      "tests/browser/thread-working-reveal.test.tsx",
      "tests/browser/view-card-no-healthcheck.test.tsx",
      "tests/card-draft-sync.test.ts",
      "tests/export-human-supervision.test.ts",
      "tests/phone-card-readiness.test.ts",
      "tests/phone-reading-note.test.ts",
      "tests/phone-scene-projection.test.ts",
      "tests/replay-captain-session.test.ts",
      "tests/replay-claude-session.test.ts",
      "tests/replay-gate-catches-lint.test.ts",
      "tests/replay-gate-catches-lock-refusal.test.ts",
      "tests/replay-synthetic-recordings.test.ts",
    ],
  },
  // The shell's owners sit a hop behind src/main/shell.ts, which most shell
  // tests reach only through tests/helpers/viewShell.ts or besideShell.ts:
  // three hops from the tests that drive them through Shell.
  {
    owns: (path) =>
      path === "src/main/shellHome.ts" ||
      path === "src/main/shellJoin.ts" ||
      path === "src/main/shellOptions.ts",
    readers: [
      "src/main/shell.beside.restart.test.ts",
      "src/main/shell.beside.test.ts",
      "src/main/shell.besideKick.test.ts",
      "src/main/shell.besideStartHere.test.ts",
      "src/main/shell.besideStarting.test.ts",
      "src/main/shell.signIn.test.ts",
      "src/main/shell.test.ts",
    ],
  },
  // The crewmate wake words quote the override sentences the wakes take
  // from the shared holds module.
  {
    owns: (path) => path === "src/shared/holds.ts",
    readers: ["src/core/orchestrator/wakes.words.crewmate.test.ts"],
  },
  // The GitLab review runs through tests/helpers/prCiHarness.ts, which
  // reaches the publication's repository three hops away.
  {
    owns: (path) => path === "src/core/orchestrator/publicationRepo.ts",
    readers: ["tests/gitlabMergeReview.test.ts"],
  },
  // The workflow tests read every workflow's job names through
  // tests/helpers/ciJobNames.ts: a renamed job failed cut-stop.test.ts.
  {
    owns: (path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path),
    readers: [
      "tests/batch-pull.alpha.test.ts",
      "tests/batch-pull.confirm.test.ts",
      "tests/batch-pull.main.test.ts",
      "tests/batch-pull.test.ts",
      "tests/ci-job-names.test.ts",
      "tests/cut-stop.test.ts",
      "tests/installer-reuse.test.ts",
      "tests/journey-budget.test.ts",
      "tests/phone-order.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/release-workflows-verification.test.ts",
    ],
  },
  // The settings and thread migrations open their database through db.ts
  // (a hub over TWO_HOP_IMPORTER_CAP), which runs migrations and builds indexes.
  {
    owns: (path) =>
      path === "src/core/storage/migrations.ts" ||
      path === "src/core/storage/schemaMigrations.ts" ||
      path === "src/core/storage/queryIndexes.ts",
    readers: [
      "src/core/storage/cardThreadMigrations.test.ts",
      "src/core/storage/settingsMigrations.test.ts",
    ],
  },
  // These four tests pin the exact arguments a card reply passes to the first
  // mate, through tests/helpers/crewHarness.ts (a hub over TWO_HOP_IMPORTER_CAP).
  {
    owns: (path) =>
      /^src\/core\/orchestrator\/(cardActions|crewSupervisorOptions|firstmateAgent|firstmateContext|projectFilter)\.ts$/.test(
        path,
      ),
    readers: [
      "src/core/orchestrator/cardActions.settle.test.ts",
      "src/core/orchestrator/cardAnnotations.test.ts",
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/orchestrator/starts.queued.test.ts",
    ],
  },
  // The automatic decision tests reach the decision owner through the crew harness.
  {
    owns: (path) => path === "src/core/orchestrator/cardDecisionActions.ts",
    readers: ["src/core/orchestrator/cardActions.automatic.test.ts"],
  },
  // INF-9437's audit, the captain's pick "1. Four reach rows" (the `*Tool.ts`
  // widening sits above): firstmateTools.ts reaches firstmateAgent.actions.test.ts
  // through three hops, mac-unit-gates.test.ts globs every test file, and
  // core.capture.test.ts boots the whole core.
  {
    owns: (path) => path === "src/core/orchestrator/firstmateTools.ts",
    readers: ["src/core/orchestrator/firstmateAgent.actions.test.ts"],
  },
  {
    owns: (path) => VITEST_FILE.test(path),
    includeTests: true,
    readers: ["tests/mac-unit-gates.test.ts"],
  },
  {
    owns: (path) => path.startsWith("src/core/"),
    readers: ["src/core/core.capture.test.ts"],
  },
  // The owners split out of services.ts (INF-10972) are imported by it alone,
  // so the tests that boot the core through src/core/index.ts lie three hops
  // away: these are the tests a change to services.ts itself reaches, less
  // core.capture.test.ts, which the row above already gives every core file.
  {
    owns: (path) =>
      [
        "src/core/accounts/homeAccountCards.ts",
        "src/core/accounts/homeAccountUpkeep.ts",
        "src/core/browser/homeBrowsers.ts",
        "src/core/computers/homeComputerPort.ts",
        "src/core/decisions/homeQuestions.ts",
        "src/core/observe/homeObserve.ts",
        "src/core/personal/homeLaunchWatch.ts",
        "src/core/placed/homeAutomaticPlacement.ts",
        "src/core/placed/homePlacedCrew.ts",
        "src/core/runbooks/homeRunbooks.ts",
        "src/core/secrets/homeSecrets.ts",
        "src/core/sharing/homeSharing.ts",
        "src/core/tailscale/homeTailscale.ts",
        "src/core/tasks/homeWorkPresentation.ts",
        "src/core/update/homeUpdateChecker.ts",
      ].includes(path),
    readers: [
      "src/core/axi/captainCommands.test.ts",
      "src/core/core.boot.test.ts",
      "src/core/core.connection.phonePush.test.ts",
      "src/core/core.connection.test.ts",
      "src/core/core.contract.test.ts",
      "src/core/core.feedback.test.ts",
      "src/core/core.lineWait.test.ts",
      "src/core/core.projectAccountChoices.integration.test.ts",
      "src/core/core.projects.test.ts",
      "src/core/core.settings.doors.test.ts",
      "src/core/core.settings.test.ts",
      "src/core/core.settings.trail.test.ts",
      "src/core/core.settingsParity.test.ts",
      "src/core/core.wiring.test.ts",
      "src/core/dispatcher.media.test.ts",
      "src/core/dispatcher.panelReads.test.ts",
      "src/core/dispatcher.placement.test.ts",
      "src/core/forge/signInResume.test.ts",
      "src/main/homeConnection.remoteAccess.test.ts",
      "tests/main-thread-waits.test.ts",
    ],
  },
  // The work-mode self-update owner split out of src/core/helper/run.ts is
  // imported by run.ts alone, so the update, restart and package tests that
  // boot a helper through tests/helpers/computerUpdateWorld.ts lie three hops away.
  {
    owns: (path) => path === "src/core/helper/runUpdates.ts",
    readers: [
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ],
  },
  // INF-10224's audit, the captain's pick "1. Six reach rows for tests that read
  // files at run time" (repo rule). Each row names the late fault it answers.
  //
  // The appearance save test reaches the look's slice only through the shell
  // store, a hub over TWO_HOP_IMPORTER_CAP: a change to when a save settles
  // passed its branch check and failed merge batch #626 (INF-9347).
  {
    owns: (path) => path === "src/renderer/src/app/appearance.ts",
    readers: ["src/renderer/src/app/appearance.test.ts"],
  },
  // The Linux native modules test loads electron-builder, whose builder-util
  // installs source-map-support for its whole worker, after which the statement
  // census names compiled lines: merge batch #626 failed on statement-check.test.ts
  // after a change edited only the first (INF-9098). vitest.config.ts now runs the
  // first in a process of its own, so a change to that config reaches the census too.
  {
    owns: (path) => path === "tests/linux-native-modules.test.ts" || path === "vitest.config.ts",
    includeTests: true,
    readers: ["tests/statement-check.test.ts"],
  },
  // The first mate capture test pins refusal words its tools build through
  // askAttribution.ts and refusalList.ts, three hops or more away: a reworded
  // origin refusal failed merge batch #626 (INF-9109).
  {
    owns: (path) =>
      path === "src/shared/refusalList.ts" ||
      path === "src/core/orchestrator/askAttribution.ts" ||
      /^src\/core\/pi\/[a-zA-Z]+Tools?\.ts$/.test(path),
    readers: ["src/core/orchestrator/firstmateAgent.capture.test.ts"],
  },
  // The release handoff test runs the publication scripts as child processes
  // with a storage stand-in preloaded: uploading every download file at once
  // failed merge batch #658 (INF-9681).
  {
    owns: (path) => path === "scripts/publish-downloads.ts" || path === "scripts/release-storage.mjs",
    readers: ["tests/release-workflows-handoff.test.ts"],
  },
  // The secret task folder and ask status tests build the command process into one bundle and
  // forks it, so every file the bundle inlines is read at run time: a change that
  // pulled SQLite into the bundle failed merge batch #338 (INF-8265, repaired by INF-8390).
  {
    owns: (path, root) => axiProcessBundle(root).has(path),
    readers: ["src/core/axi/secretTaskFolder.test.ts", "src/core/axi/secretAskStatus.test.ts"],
  },
  // The resume tests reach the transfer through move wiring and OutgoingHomeMove,
  // beyond two hops. They exercise shared cancellation, reuse and interrupted copies.
  {
    owns: (path) =>
      path === "src/core/homeMove/outgoingRecord.ts" || path === "src/core/homeMove/outgoingRun.ts",
    readers: ["src/core/homeMove/resume.test.ts"],
  },
  // The protected Secrets owner keeps its brokered uses and the archives it
  // seals for a backup, a copy or a move in owners behind its own methods, a
  // hub over TWO_HOP_IMPORTER_CAP, so the tests that drive them, through it or
  // the Settings controller, reach those owners only through it.
  {
    owns: (path) => path === "src/core/secrets/brokeredUses.ts",
    readers: [
      "src/core/homeMove/secrets.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
      "src/core/integrations/providers/mcp/ownApp.test.ts",
      "src/core/integrations/providers/signInEnded.test.ts",
      "src/core/integrations/savedOutsideData.test.ts",
      "src/core/secrets/brokered.test.ts",
      "src/core/secrets/legacyLinks.test.ts",
      "src/core/secrets/recoveryRestore.test.ts",
      "src/core/secrets/settings.fromAWindow.test.ts",
      "src/core/secrets/settings.test.ts",
      "src/core/secrets/startOver.test.ts",
      "src/core/standby/secrets.test.ts",
      "src/core/usageReport/usageConnection.integration.test.ts",
      "src/core/usageReport/usageConnection.test.ts",
      "src/main/view/macApprover.test.ts",
    ],
  },
  {
    owns: (path) => path === "src/core/secrets/recoverySealing.ts",
    readers: [
      "src/core/homeMove/secrets.test.ts",
      "src/core/secrets/legacyLinks.test.ts",
      "src/core/secrets/protected.test.ts",
      "src/core/secrets/recoveryOwner.test.ts",
      "src/core/secrets/recoveryRestore.test.ts",
      "src/core/secrets/settings.forTask.test.ts",
      "src/core/secrets/settings.test.ts",
      "src/core/standby/secrets.test.ts",
    ],
  },
  // The secrets an approval names (`preparedSecret`) reach the Settings view
  // and the phone's list through the same owner, where only the Settings
  // test pins each one's environment.
  {
    owns: (path) => path === "src/core/secrets/vault.ts",
    readers: ["src/core/secrets/settings.test.ts"],
  },
  // The owners split out of `ChangePresentations`, a hub over `TWO_HOP_IMPORTER_CAP`:
  // the tests an edit to it selects, which no import walk reaches them from.
  {
    owns: (path) =>
      /^src\/core\/orchestrator\/(storyAttachments|storyHostWords|storyRetainedMedia)\.ts$/.test(path),
    readers: [
      "src/core/core.capture.test.ts",
      "src/core/orchestrator/changeCutover.test.ts",
      "src/core/orchestrator/changePresentations.contributor.test.ts",
      "src/core/orchestrator/changePresentations.deliveryMove.test.ts",
      "src/core/orchestrator/changePresentations.files.test.ts",
      "src/core/orchestrator/changePresentations.issue.test.ts",
      "src/core/orchestrator/changePresentations.part.test.ts",
      "src/core/orchestrator/changePresentations.sections.test.ts",
      "src/core/orchestrator/changePresentations.test.ts",
      "src/core/orchestrator/changePresentations.words.test.ts",
      "src/core/orchestrator/changePublication.test.ts",
      "src/core/orchestrator/changeRebuild.local.git.test.ts",
      "src/core/orchestrator/changeRebuild.test.ts",
      "src/core/orchestrator/ownBatchBranch.bounded.test.ts",
      "src/core/orchestrator/ownBatchChange.held.test.ts",
      "src/core/orchestrator/ownBatchChange.ownPull.test.ts",
      "src/core/orchestrator/ownBatchChange.test.ts",
      "src/core/orchestrator/ownBatches.test.ts",
      "src/core/orchestrator/ownBatchesWords.test.ts",
      "src/core/orchestrator/reviewHandoff.test.ts",
      "src/core/orchestrator/sinceSeen.test.ts",
      "src/core/orchestrator/stackApproval.test.ts",
      "src/core/orchestrator/taskOwnBranch.resolver.test.ts",
      "src/core/orchestrator/taskOwnBranch.test.ts",
      "src/core/orchestrator/workingBranchMerge.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/placed/placedRebuild.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
      "src/core/placed/placedRunsOn.test.ts",
      "src/core/placed/placedSignIns.test.ts",
      "src/core/session/refusalSites.test.ts",
      "src/core/workspace/projectContributions.test.ts",
      "tests/affected-journeys.test.ts",
      "tests/githubStub.test.ts",
      "tests/gitlabStub.test.ts",
    ],
  },
  // The owners split out of `TaskDeliveries`, a hub over `TWO_HOP_IMPORTER_CAP`:
  // the tests an edit to it selects, and the after-merge tests that reach these
  // owners through it from three hops away.
  {
    owns: (path) =>
      path === "src/core/tasks/afterMergeSteps.ts" || path === "src/core/tasks/mergeClick.ts",
    readers: [
      "src/core/batches/line.test.ts",
      "src/core/core.capture.test.ts",
      "src/core/forge/providers/bitbucket/workflows.test.ts",
      "src/core/forge/providers/github/runChecks.test.ts",
      "src/core/forge/providers/github/runDiagnosis.test.ts",
      "src/core/orchestrator/changeCutover.test.ts",
      "src/core/orchestrator/changePresentations.files.test.ts",
      "src/core/orchestrator/changePresentations.part.test.ts",
      "src/core/orchestrator/changePresentations.sections.test.ts",
      "src/core/orchestrator/changePresentations.test.ts",
      "src/core/orchestrator/changePublication.test.ts",
      "src/core/orchestrator/firstmateAgent.turns.test.ts",
      "src/core/orchestrator/hostOps.test.ts",
      "src/core/orchestrator/ownBatchAfterMerge.test.ts",
      "src/core/orchestrator/reviewHandoff.test.ts",
      "src/core/orchestrator/runWatch.test.ts",
      "src/core/orchestrator/settleCardFacts.test.ts",
      "src/core/orchestrator/settleFeed.test.ts",
      "src/core/orchestrator/starts.classify.test.ts",
      "src/core/orchestrator/taskMoves.test.ts",
      "src/core/orchestrator/taskTitles.test.ts",
      "src/core/session/refusalSites.test.ts",
      "src/core/tasks/afterMergeSteps.test.ts",
      "tests/githubStub.test.ts",
      "tests/gitlabStub.test.ts",
      "tests/replay-captain-session.test.ts",
    ],
  },
];

const MCP_BINDING = "src/core/integrations/providers/mcp/mcpIntegration.ts";
const bindingImportsCache = new Map<string, ReadonlySet<string>>();

/**
 * The project files the MCP binding imports, type-only imports included as
 * the selector counts them, read from its text so a new import needs no edit
 * here.
 */
function mcpBindingImports(root: string): ReadonlySet<string> {
  const known = bindingImportsCache.get(root);
  if (known) return known;
  const config = ts.readConfigFile(join(root, "tsconfig.node.json"), ts.sys.readFile);
  const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options;
  const absolute = join(root, MCP_BINDING);
  const files = new Set<string>();
  const source = ts.createSourceFile(
    MCP_BINDING,
    readFileSync(absolute, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier)) continue;
    const resolved = ts.resolveModuleName(specifier.text, absolute, options, ts.sys).resolvedModule
      ?.resolvedFileName;
    const file = resolved === undefined ? undefined : relative(root, resolved);
    if (file && !file.startsWith("..") && !file.includes("node_modules/")) files.add(file);
  }
  bindingImportsCache.set(root, files);
  return files;
}

const AXI_PROCESS_ENTRY = "src/core/axi/axiProcess.ts";
const bundleCache = new Map<string, ReadonlySet<string>>();

/**
 * The project files tests/helpers/axiProcessBundle.ts inlines into the command
 * process: the value imports of its entry, followed to the end, with the data
 * they import. This one bundle is the only closure the reader builds, because a
 * test forks it and so reads all of it; built once per root, only when a change
 * could reach its reader.
 */
function axiProcessBundle(root: string): ReadonlySet<string> {
  const known = bundleCache.get(root);
  if (known) return known;
  const config = ts.readConfigFile(join(root, "tsconfig.node.json"), ts.sys.readFile);
  const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options;
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const files = new Set<string>();
  const pending = [AXI_PROCESS_ENTRY];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const absolute = join(root, file);
    if (!CODE_FILE.test(file) || !existsSync(absolute)) continue;
    const visit = (node: ts.Node): void => {
      let specifier: string | undefined;
      if (
        (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
        (ts.isExportDeclaration(node) && !node.isTypeOnly)
      ) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
          specifier = node.moduleSpecifier.text;
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        specifier = node.arguments[0].text;
      }
      if (specifier !== undefined) {
        const bare = specifier.replace(/\?.*$/, "");
        const resolved =
          ts.resolveModuleName(bare, absolute, options, ts.sys, cache).resolvedModule
            ?.resolvedFileName ?? (bare.startsWith(".") ? resolve(dirname(absolute), bare) : undefined);
        const imported = resolved === undefined ? undefined : relative(root, resolved);
        if (imported && !imported.startsWith("..") && !imported.includes("node_modules/"))
          pending.push(imported);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true));
  }
  bundleCache.set(root, files);
  return files;
}

/**
 * Read the compiler aliases, including renderer UI imports; never build a closure.
 *
 * A data file or served text a module imports is part of that module's own text,
 * so every test importing that module directly reads it with no importer cap
 * (INF-2426, INF-2925). Any other changed file also reaches tests two hops away
 * when the middle module has at most `TWO_HOP_IMPORTER_CAP` test importers
 * (INF-9437), so non-hub helpers and barrels are covered without reactive rows.
 */
export function directUnitReach(
  changed: readonly string[],
  files: readonly string[],
  root: string,
): string[] {
  if (changed.length === 0) return [];
  const changedSet = new Set(changed);
  const subjects = new Set(changed.filter((file) => !VITEST_FILE.test(file)));
  const matchesContract = (file: string) =>
    CONTRACT_DEPENDENCIES.some(
      ({ owns, readers, includeTests }) =>
        readers.includes(file) &&
        (includeTests ? changed : [...subjects]).some((path) => owns(path, root)),
    );
  if (subjects.size === 0) {
    return files.filter((file) => !changedSet.has(file) && matchesContract(file)).sort();
  }
  const paths: Record<string, string[]> = {};
  let options: ts.CompilerOptions = {};
  for (const name of ["tsconfig.node.json", "tsconfig.web.json"]) {
    const config = ts.readConfigFile(join(root, name), ts.sys.readFile);
    if (config.error)
      throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
    const converted = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
    if (converted.errors.length)
      throw new Error(ts.flattenDiagnosticMessageText(converted.errors[0]!.messageText, "\n"));
    options = converted.options;
    Object.assign(paths, options.paths);
  }
  options.paths = paths;
  const aliasTargets = new Map<string, string[]>();
  for (const [alias, targets] of Object.entries(paths)) {
    if (alias.includes("*")) continue;
    for (const raw of targets) {
      const normalized = normalize(raw);
      const list = aliasTargets.get(normalized) ?? [];
      list.push(alias);
      aliasTargets.set(normalized, list);
    }
  }
  const quickTokens = (file: string): string[] => {
    const stem = basename(file).replace(/\.[cm]?[jt]sx?$/, "");
    const tokens = [stem];
    if (stem === "index") tokens.push(basename(dirname(file)));
    for (const alias of aliasTargets.get(file) ?? []) tokens.push(alias);
    return tokens;
  };
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const data = [...subjects].filter((file) => !CODE_FILE.test(file) || servedText(file));
  // A module is imported without its extension; data keeps its own.
  const dataNames = [...new Set(data.flatMap(quickTokens))];
  const subjectNames = [...new Set([...subjects].flatMap(quickTokens))];
  const host: ts.ModuleResolutionHost = {
    ...ts.sys,
    // A deleted module still has direct importers that must run.
    fileExists: (file) => subjects.has(file.slice(root.length + 1)) || ts.sys.fileExists(file),
  };
  /** The project file a specifier names, ignoring a bundler query such as `?raw`. */
  const target = (specifier: string, from: string): string | undefined => {
    const bare = specifier.replace(/\?.*$/, "");
    const resolved =
      ts.resolveModuleName(bare, from, options, host, cache).resolvedModule?.resolvedFileName ??
      (bare.startsWith(".") ? resolve(dirname(from), bare) : undefined);
    const file = resolved === undefined ? undefined : relative(root, resolved);
    return file && !file.startsWith("..") ? file : undefined;
  };
  const specifiers = (node: ts.Node): string | undefined => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      return node.moduleSpecifier.text;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      const specifier = node.arguments[0];
      if (specifier && ts.isStringLiteral(specifier)) return specifier.text;
    }
    return undefined;
  };
  const readsData = new Map<string, boolean>();
  /** Whether a module a test imports imports a changed data file itself. */
  const importsChangedData = (imported: string): boolean => {
    // A package never imports a project file.
    if (data.length === 0 || VITEST_FILE.test(imported) || imported.includes("node_modules/"))
      return false;
    const known = readsData.get(imported);
    if (known !== undefined) return known;
    const absolute = join(root, imported);
    const text = CODE_FILE.test(imported) && existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
    let found = false;
    if (dataNames.some((name) => text.includes(name))) {
      const visit = (node: ts.Node): void => {
        if (found) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const file = target(specifier, absolute);
          if (file && data.includes(file)) found = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(imported, text, ts.ScriptTarget.Latest, true));
    }
    readsData.set(imported, found);
    return found;
  };
  const readsSubject = new Map<string, boolean>();
  /** Whether a middle module directly imports any changed non-test file. */
  const importsSubject = (imported: string): boolean => {
    if (VITEST_FILE.test(imported) || imported.includes("node_modules/") || !CODE_FILE.test(imported))
      return false;
    const known = readsSubject.get(imported);
    if (known !== undefined) return known;
    const absolute = join(root, imported);
    const text = existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
    let found = false;
    if (subjectNames.some((name) => text.includes(name))) {
      const visit = (node: ts.Node): void => {
        if (found) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const file = target(specifier, absolute);
          if (file && subjects.has(file)) found = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(imported, text, ts.ScriptTarget.Latest, true));
    }
    readsSubject.set(imported, found);
    return found;
  };
  const testText = new Map<string, string>();
  const readTestText = (file: string): string => {
    let text = testText.get(file);
    if (text === undefined) {
      text = readFileSync(join(root, file), "utf8");
      testText.set(file, text);
    }
    return text;
  };
  const aliasPrefixes = Object.keys(paths).map((key) =>
    key.endsWith("/*") ? key.slice(0, -1) : key,
  );
  const isLocalSpecifier = (specifier: string) =>
    specifier.startsWith(".") ||
    aliasPrefixes.some((prefix) =>
      prefix.endsWith("/") ? specifier.startsWith(prefix) : specifier === prefix,
    );
  const IMPORT_SPECIFIER = /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g;
  let importerCounts: Map<string, number> | undefined;
  /**
   * Count direct test importers across the whole repository in one pass so a
   * narrow `files` argument never undercounts a hub module and wide changes
   * never re-parse test files per middle module.
   */
  const withinTwoHopCap = (mid: string): boolean => {
    if (importerCounts === undefined) {
      importerCounts = new Map<string, number>();
      for (const testFile of unitFiles(root)) {
        const seen = new Set<string>();
        const from = resolve(root, testFile);
        for (const [, specifier] of readTestText(testFile).matchAll(IMPORT_SPECIFIER)) {
          if (!specifier || !isLocalSpecifier(specifier)) continue;
          const imported = target(specifier, from);
          if (imported && !imported.includes("node_modules/")) seen.add(imported);
        }
        for (const imported of seen) importerCounts.set(imported, (importerCounts.get(imported) ?? 0) + 1);
      }
    }
    return (importerCounts.get(mid) ?? 0) <= TWO_HOP_IMPORTER_CAP;
  };
  return files
    .filter((file) => {
      if (changedSet.has(file)) return false;
      if (matchesContract(file)) return true;
      const source = ts.createSourceFile(file, readTestText(file), ts.ScriptTarget.Latest, true);
      let reached = false;
      const directImports: string[] = [];
      const pathMatches = (value: string) => {
        if (!value) return false;
        const candidates = [normalize(value), normalize(join(dirname(file), value))];
        return [...subjects].some(
          (subject) =>
            candidates.includes(subject) ||
            // A test that loads the runbook folder serves every runbook in it.
            (servedText(subject) &&
              candidates.some(
                (folder) => servedText(`${folder}/`) && subject.startsWith(`${folder}/`),
              )),
        );
      };
      const visit = (node: ts.Node): void => {
        if (reached) return;
        const specifier = specifiers(node);
        if (specifier !== undefined) {
          const imported = target(specifier, resolve(root, file));
          if (imported) {
            if (subjects.has(imported) || importsChangedData(imported)) reached = true;
            else directImports.push(imported);
          }
        } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          if (pathMatches(node.text)) reached = true;
        } else if (ts.isTemplateExpression(node)) {
          // Workflow readers iterate names inside a literal directory. Keep that
          // directory's candidates rather than trying to execute the test.
          if (
            node.head.text.endsWith("/") &&
            [...subjects].some((subject) => subject.startsWith(node.head.text))
          )
            reached = true;
        } else if (ts.isCallExpression(node)) {
          const name = ts.isIdentifier(node.expression)
            ? node.expression.text
            : ts.isPropertyAccessExpression(node.expression)
              ? node.expression.name.text
              : "";
          if (name === "join" || name === "resolve") {
            const parts = node.arguments
              .filter((arg) => ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
              .map((arg) => arg.text);
            if (parts.length && pathMatches(join(...parts))) reached = true;
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (reached) return true;
      return directImports.some((mid) => importsSubject(mid) && withinTwoHopCap(mid));
    })
    .sort();
}
