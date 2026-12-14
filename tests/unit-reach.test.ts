import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACTS_PATH } from "../scripts/generate-personal-env.ts";
import { directUnitReach, TWO_HOP_IMPORTER_CAP, unitFiles } from "../scripts/unit-reach.ts";
import { selectLinuxReach } from "../scripts/unit-repeats.ts";

// INF-2394 measure 3: exercise the actual consumers that motivated local
// direct reach, without a synthetic graph or a transitive dependency sweep.
const root = resolve(import.meta.dirname, "..");
describe("local direct unit reach", () => {
  it("selects relative, aliased, and capped two-hop imports but not unrelated or hub two-hop readers", () => {
    const readers = [
      "tests/generate-self-source.test.ts",
      "tests/phone-order.test.ts",
      "tests/unit-repeats.test.ts",
    ];
    expect(directUnitReach(["src/shared/ipc.ts"], readers, root)).toEqual([
      "tests/generate-self-source.test.ts",
      "tests/phone-order.test.ts",
    ]);
    // INF-9437: unit-repeats.test imports unit-repeats (under TWO_HOP_IMPORTER_CAP test importers), which imports unit-reach.
    expect(
      directUnitReach(["scripts/unit-reach.ts"], ["tests/unit-repeats.test.ts"], root),
    ).toEqual(["tests/unit-repeats.test.ts"]);
    // A middle module with more than TWO_HOP_IMPORTER_CAP test importers (src/core/storage/db.ts)
    // does not select arbitrary two-hop importers that have no explicit contract row.
    expect(TWO_HOP_IMPORTER_CAP).toBe(25);
    expect(
      directUnitReach(
        ["src/core/storage/migrations.ts"],
        ["src/core/storage/cardStore.test.ts"],
        root,
      ),
    ).toEqual([]);
  });

  it("resolves the renderer UI alias for its direct panel consumers", () => {
    expect(
      directUnitReach(
        ["src/renderer/src/design/index.ts"],
        ["src/panels/now/boardMoves.test.ts"],
        root,
      ),
    ).toEqual(["src/panels/now/boardMoves.test.ts"]);
  });

  it("selects workflow readers by literal path, not just module imports", () => {
    const readers = [
      "tests/unit-repeats-workflow.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/phone-order.test.ts",
      "src/shared/actions.test.ts",
    ];
    // phone-order.test.ts reads every workflow's job names through
    // tests/helpers/ciJobNames.ts, a declared reader since INF-7820's audit.
    expect(directUnitReach([".github/workflows/ci.yml"], readers, root)).toEqual([
      "tests/phone-order.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/unit-repeats-workflow.test.ts",
    ]);
    expect(directUnitReach(["unrelated/ci.yml"], readers, root)).toEqual([]);
    expect(
      directUnitReach(
        [".github/workflows/main.yml"],
        ["tests/unit-repeats-workflow.test.ts"],
        root,
      ),
    ).toEqual([]);
  });

  it("selects joined paths and workflow template directory readers", () => {
    expect(
      directUnitReach(
        ["packaging/old-cask-switch.json"],
        ["tests/release-workflows-resolve.test.ts"],
        root,
      ),
    ).toEqual(["tests/release-workflows-resolve.test.ts"]);
    expect(
      directUnitReach(
        [".github/workflows/republish-casks.yml"],
        ["tests/release-workflows-pr-checks.test.ts"],
        root,
      ),
    ).toEqual(["tests/release-workflows-pr-checks.test.ts"]);
  });

  // INF-2426: b4c11e3fd and 61ba81374 edited the testing runbook's text and
  // broke the crewmate budget and the guidance contract on main, because the
  // runbook text is imported by piResources.ts, never by a test.
  // INF-1988 moves Testing to Markdown; Care remains a real imported JSON fixture.
  it("selects the tests that read a runbook's text through the module importing it", () => {
    const readers = [
      "tests/crewmate-fixed-context.test.ts",
      "src/core/pi/piResources.test.ts",
      // seat.ts imports piResources.ts: an importer of the importer stays out.
      "src/core/orchestrator/seat.test.ts",
    ];
    expect(directUnitReach(["resources/runbooks/care/default.json"], readers, root)).toEqual([
      "src/core/pi/piResources.test.ts",
      "tests/crewmate-fixed-context.test.ts",
    ]);
    expect(
      directUnitReach(
        ["resources/runbooks/naming/runbook.json"],
        ["tests/naming-replacement.test.ts", "src/core/workspace/naming.test.ts", ...readers],
        root,
      ),
    ).toEqual(["tests/naming-replacement.test.ts"]);
  });

  // INF-2925's audit, the captain's fix-1: "Widen the pull request's unit
  // selection one step for served text, so a runbook or generated-fallback
  // change runs the budget and prompt tests." PR 1166 changed exactly these
  // files; its pull request selected only tests/release-notes.test.ts, and
  // its 41 tokens over the crew budget first failed in the swept batch.
  it("selects the budget and prompt tests for a runbook and generated-fallback change", () => {
    const changed = [
      "docs/runbooks.md",
      "release-notes/changes/repairs-stop-on-evidence.json",
      "resources/runbooks/delivery/crew.md",
      "src/core/pi/piResources.test.ts",
      "src/core/runbooks/fallback.generated.ts",
      "src/core/runbooks/runbooks.test.ts",
    ];
    const readers = [
      "tests/crewmate-fixed-context.test.ts",
      "tests/firstmate-fixed-context.test.ts",
      "tests/served-boundary.test.ts",
      // seat.ts imports piResources.ts: an importer of the importer stays out.
      "src/core/orchestrator/seat.test.ts",
    ];
    expect(directUnitReach(changed, readers, root)).toEqual([
      "tests/crewmate-fixed-context.test.ts",
      "tests/firstmate-fixed-context.test.ts",
      "tests/served-boundary.test.ts",
    ]);
    // A runbook the app loads from its folder reaches the tests that name
    // the folder, never ones that only name the resources folder above it.
    expect(
      directUnitReach(
        ["resources/runbooks/care/guide.md"],
        [
          "src/core/runbooks/runbooks.test.ts",
          "tests/eval-host-runbooks.test.ts",
          "src/shared/resources.test.ts",
        ],
        root,
      ),
    ).toEqual(["src/core/runbooks/runbooks.test.ts", "tests/eval-host-runbooks.test.ts"]);
  });

  // INF-3262's accepted repair: these real indirect contracts failed late;
  // declare only their owners, without selecting arbitrary transitive readers.
  it("selects the six audited contracts only for their declared indirect owners", () => {
    const inventories = ["src/shared/actions.test.ts", "src/shared/ipc.test.ts"];
    const migrations = [
      "src/core/storage/decisionMigrations.test.ts",
      "src/core/storage/inboxMigrations.test.ts",
      "src/core/storage/retireKeepOpen.test.ts",
    ];
    const policy = ["src/core/orchestrator/settleService.boundary.test.ts"];
    const readers = [...inventories, ...migrations, ...policy];
    expect(directUnitReach(["src/shared/channels/settings.ts"], readers, root)).toEqual(
      inventories,
    );
    expect(directUnitReach(["src/core/storage/migrations.ts"], readers, root)).toEqual(migrations);
    // Other migration tests directly import taskService; this pins only the
    // formerly missed policy consumer, not the existing direct readers.
    expect(directUnitReach(["src/core/tasks/taskService.ts"], policy, root)).toEqual(policy);
    expect(directUnitReach(["src/renderer/src/design/index.ts"], readers, root)).toEqual([]);
    // The channel folder is an explicit owner, including a deleted definition.
    expect(directUnitReach(["src/shared/channels/removed.ts"], readers, root)).toEqual(inventories);
    expect(
      directUnitReach(["src/shared/channels/settings.ts", ...inventories], readers, root),
    ).toEqual([]);
  });

  // The accepted daily velocity audit asks inventory tests to name their
  // covered files, beyond the six explicit contract edges already installed.
  it.each([
    "src/shared/decisions.ts",
    "src/shared/preferences.ts",
    "src/shared/quota.ts",
    "src/shared/sharing.ts",
    "src/shared/update.ts",
  ])("routes the action inventory to the PR check for its declared schema %s", (schema) => {
    const inventory = "src/shared/actions.test.ts";
    expect(directUnitReach([schema], [inventory], root)).toEqual([inventory]);
    expect(selectLinuxReach([schema], root).run).toContain(inventory);
    expect(directUnitReach([schema, inventory], [inventory], root)).toEqual([]);
  });

  // A contracts edit without `pnpm generate:personal-env` passed its pull
  // request check and failed the merge batch: the freshness test reads the
  // contracts only through the generator's path, so it declares that read.
  it("routes the personal contracts' freshness test to the PR check when the contracts change", () => {
    const freshness = "src/core/personal/infinitaryEnv.test.ts";
    const contracts = relative(root, CONTRACTS_PATH);
    expect(directUnitReach([contracts], [freshness], root)).toEqual([freshness]);
    expect(selectLinuxReach([contracts], root).run).toContain(freshness);
    expect(directUnitReach(["src/shared/voice.ts"], [freshness], root)).toEqual([]);
    expect(directUnitReach([contracts, freshness], [freshness], root)).toEqual([]);
  });

  // INF-3545, INF-3614 and INF-3678: four changes passed their pull request
  // checks and failed the merge batch on a test that pins their output through
  // another module. Each change's own product files, as its pull request had them.
  it("routes the pins of a changed output to the PR check", () => {
    const contract = "src/shared/publishedContract.test.ts";
    const feed = "src/core/orchestrator/crewFacts.test.ts";
    const wakes = [
      "src/core/orchestrator/wakes.words.batches.test.ts",
      "src/core/orchestrator/wakes.words.cards.test.ts",
      "src/core/orchestrator/wakes.words.corrections.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.checks.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.forge.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.captain.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.idle.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.notices.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.outages.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.reports.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.starts.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.turns.test.ts",
    ];
    const pins = [contract, feed, ...wakes];
    // PR 1408 widened the devices requests and regenerated the contract.
    const devices = ["docs/contract.json", "src/shared/channels/devices.ts"];
    expect(directUnitReach(devices, pins, root)).toEqual([contract]);
    expect(selectLinuxReach(devices, root).run).toContain(contract);
    // PR 1427 renamed the Starting feed line.
    expect(directUnitReach(["src/core/orchestrator/starts.ts"], pins, root)).toEqual([feed]);
    expect(selectLinuxReach(["src/core/orchestrator/starts.ts"], root).run).toContain(feed);
    // PR 1452 added a sentence to the review findings wake, and PR 1444
    // reworded the queue update offer in the notice wakes; wakes.ts itself
    // and its other word modules reach the same pins.
    for (const words of [
      "src/core/orchestrator/reportWakes.ts",
      "src/core/orchestrator/noticeWakes.ts",
      "src/core/orchestrator/wakes.ts",
      "src/core/orchestrator/captainWakes.ts",
    ]) {
      expect(directUnitReach([words], pins, root)).toEqual(wakes);
      expect(selectLinuxReach([words], root).run).toEqual(expect.arrayContaining(wakes));
    }
    expect(directUnitReach(["src/core/orchestrator/mainCheckWake.ts"], pins, root)).toEqual([]);
    expect(directUnitReach(["src/shared/voice.ts"], pins, root)).toEqual([]);
    // An edited pin keeps its own three rounds.
    expect(directUnitReach(["src/core/orchestrator/starts.ts", feed], pins, root)).toEqual([]);
  });

  // INF-4500's weekly audit, addition 6, which the captain chose ("The alpha's
  // build-list test for script changes"): a change gave the message generator
  // a new shared error printer, which the desktop build reaches, without the
  // alpha's build list, and the alpha cut failed. Its scripts, as it had them.
  it("routes the alpha's build-list test to the PR check for a change under scripts/", () => {
    const buildList = "tests/release-workflows-alpha-cut.test.ts";
    const scripts = ["scripts/generate-messages.ts", "scripts/github-errors.ts"];
    expect(directUnitReach(scripts, [buildList], root)).toEqual([buildList]);
    expect(selectLinuxReach(scripts, root).run).toContain(buildList);
    expect(directUnitReach(["src/shared/voice.ts"], [buildList], root)).toEqual([]);
    // An edited build-list test keeps its own three rounds.
    expect(directUnitReach([...scripts, buildList], [buildList], root)).toEqual([]);
  });

  // Two changes passed their pull request checks and failed the merge batch on
  // a Claude test that reaches them only through another file. Each change's
  // product files, as its pull request had them when the batch ran.
  it("routes the Claude session contract and classifier tests to the PR check for their indirect owners", () => {
    const contracts = [
      "src/core/claude/claudeSession.contract.integration.test.ts",
      "src/core/claude/claudeSession.contract.test.ts",
    ];
    const classifier = "src/core/claude/claudeClassifierSession.integration.test.ts";
    const readers = [classifier, ...contracts];
    // PR 1524 stamped the seat's prompt per backend; the contract tests read
    // the stamp through tests/helpers/sessionContract.ts.
    const seat = ["src/core/orchestrator/seat.ts", "src/core/pi/piResources.ts"];
    // The classifier test imports both modules directly, so it runs too.
    for (const owner of seat) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(contracts));
    }
    // PR 1589 gave the provider catalog an import that plain Node could not
    // load; both integration tests reach providers.ts in two hops. The classifier's narrowest
    // middle module has 20 test importers, the widest catch two-hop reach owns, which INF-9787's
    // replay set the cap above; the contract test's, tests/e2e/mockClaudeClient.ts, has more,
    // so it keeps a contract row.
    expect(directUnitReach(["src/shared/providers.ts"], readers, root)).toEqual([
      classifier,
      "src/core/claude/claudeSession.contract.integration.test.ts",
    ]);
    expect(selectLinuxReach(["src/shared/providers.ts"], root).run).toContain(classifier);
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
    expect(directUnitReach(["src/core/orchestrator/seatDigest.ts"], contracts, root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([...seat, ...contracts], contracts, root)).toEqual([]);
  });

  // INF-6259's weekly audit, the captain's pick "Twelve reach links": twelve
  // changes passed their branch checks and failed the merge batch on a test
  // that reaches the changed file only through a helper or an import chain.
  // Each case is one change's product file, as it had it, and the tests it
  // broke.
  it.each([
    [
      "src/core/forge/forge.ts",
      [
        "src/core/orchestrator/changeCutover.test.ts",
        "src/core/orchestrator/changePublication.stories.test.ts",
        "src/core/orchestrator/mergeReviews.test.ts",
      ],
    ],
    ["src/core/orchestrator/changePublication.ts", ["src/core/placed/placedWorkingCopies.test.ts"]],
    ["src/core/orchestrator/changeContext.ts", ["src/core/placed/placedWorkingCopies.test.ts"]],
    ["src/core/pi/taskTools.ts", ["tests/firstmate-fixed-context.test.ts"]],
    ["src/core/pi/forgeTools.ts", ["tests/crewmate-fixed-context.test.ts"]],
    ["src/core/tasks/workPresentation.ts", ["src/core/core.projects.test.ts"]],
    ["src/core/storage/cardStore.ts", ["src/core/storage/cardThreadMigrations.test.ts"]],
    ["src/core/storage/cardThreadRows.ts", ["src/core/storage/cardThreadMigrations.test.ts"]],
    ["src/core/placed/placedLedger.ts", ["src/core/placed/placedClaude.contract.test.ts"]],
    ["src/core/program/programRunner.ts", ["src/core/orchestrator/crewPrograms.test.ts"]],
    ["src/core/placed/placedCopies.ts", ["src/core/placed/placedCallbacks.test.ts"]],
    ["src/shared/holds.ts", ["src/core/orchestrator/wakes.words.crewmate.test.ts"]],
    ["src/core/forge/index.ts", ["tests/gitlabMergeReview.test.ts"]],
    ["src/core/placed/placedCopies.ts", ["src/core/placed/placedSignIns.test.ts"]],
    [
      "src/core/notifications.ts",
      ["src/core/core.projects.test.ts", "src/main/shell.beside.test.ts"],
    ],
  ])(
    "routes the readers a change to %s broke in the merge batch to the PR check",
    (owner, broke) => {
      expect(directUnitReach([owner], broke, root)).toEqual(broke);
      expect(directUnitReach(["src/shared/voice.ts"], broke, root)).toEqual([]);
      // An edited reader keeps its own three rounds.
      expect(directUnitReach([owner, ...broke], broke, root)).toEqual([]);
    },
  );

  // INF-7820's weekly audit, the captain's pick "Four reach rows": each case
  // is one late failure's changed file and the tests the merge batch failed
  // on, with the readers that hold the same assertion.
  const workflowReaders = [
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
  ];
  const migrationReaders = [
    "src/core/storage/cardThreadMigrations.test.ts",
    "src/core/storage/settingsMigrations.test.ts",
  ];
  // The four tests the batch repair for the project filter change re-typed.
  const cardReplyReaders = [
    "src/core/orchestrator/cardActions.settle.test.ts",
    "src/core/orchestrator/cardAnnotations.test.ts",
    "src/core/orchestrator/idleLadder.test.ts",
    "src/core/orchestrator/starts.queued.test.ts",
  ];
  it.each([
    [".github/workflows/ci.yml", workflowReaders],
    [".github/workflows/release.yml", workflowReaders],
    ["src/core/storage/migrations.ts", migrationReaders],
    ["src/core/storage/queryIndexes.ts", migrationReaders],
    ["src/core/prompts/cardContract.ts", ["src/core/orchestrator/firstmateAgent.turns.test.ts"]],
    ["src/core/orchestrator/cardActions.ts", cardReplyReaders],
    ["src/core/orchestrator/crewSupervisorOptions.ts", cardReplyReaders],
    ["src/core/orchestrator/firstmateAgent.ts", cardReplyReaders],
    ["src/core/orchestrator/firstmateContext.ts", cardReplyReaders],
    ["src/core/orchestrator/projectFilter.ts", cardReplyReaders],
  ])("routes the readers a change to %s failed late to the PR check", (owner, broke) => {
    expect(directUnitReach([owner], broke, root)).toEqual(broke);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(broke));
    expect(directUnitReach(["src/shared/voice.ts"], broke, root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([owner, ...broke], broke, root)).toEqual([]);
  });

  // The workspace split keeps revision reads in reach through the service, home and helper.
  it("selects workspace review revision readers without selecting unrelated tests", () => {
    const readers = [
      "src/core/helper/workingCopies.test.ts",
      "src/core/orchestrator/reviews.version.test.ts",
      "src/core/workspace/workspaceService.test.ts",
    ];
    expect(
      directUnitReach(
        ["src/core/workspace/reviewRevision.ts"],
        [...readers, "src/core/workspace/worktreePool.test.ts"],
        root,
      ),
    ).toEqual(readers);
  });

  // The card actions split keeps the automatic decisions that the crew harness drives in reach.
  it("selects the automatic decision tests for changes to their owner", () => {
    const readers = ["src/core/orchestrator/cardActions.automatic.test.ts"];
    expect(
      directUnitReach(["src/core/orchestrator/cardDecisionActions.ts"], readers, root),
    ).toEqual(readers);
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the owners the task service keeps behind its
  // own methods select the tests that drive them, which reach them only through that hub.
  it("keeps the task service's readers selected for the owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/tasks/recordCloses.ts": [
        "src/core/orchestrator/doneClose.test.ts",
        "src/core/orchestrator/taskDrop.test.ts",
        "src/core/tasks/recordConcerns.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
        "src/core/tasks/taskService.stepDrop.test.ts",
        "src/core/tasks/taskService.test.ts",
      ],
      "src/core/tasks/crewFilings.ts": [
        "src/core/orchestrator/crewStarted.automation.test.ts",
        "src/core/tasks/taskProtocol.view.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
        "src/core/tasks/taskService.test.ts",
      ],
      "src/core/tasks/taskCardClicks.ts": [
        "src/core/orchestrator/idleLadder.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": the owners split out of TaskDeliveries
  // keep the tests their code selected while it lived there, and select its after-merge tests.
  it("keeps the delivery records' readers selected for the owners split out of them", () => {
    const read = [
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
    ];
    for (const owner of ["src/core/tasks/afterMergeSteps.ts", "src/core/tasks/mergeClick.ts"]) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      const linux = selectLinuxReach([owner], root);
      expect([...linux.run, ...linux.elsewhere]).toEqual(expect.arrayContaining(read));
    }
    expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the owners split out of ChangePresentations
  // keep the tests their code selected while it lived there.
  it("keeps the saved story's readers selected for the owners split out of it", () => {
    const read = [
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
    ];
    for (const owner of ["storyAttachments", "storyHostWords", "storyRetainedMedia"]) {
      const path = `src/core/orchestrator/${owner}.ts`;
      expect(directUnitReach([path], read, root)).toEqual(read);
      const linux = selectLinuxReach([path], root);
      expect([...linux.run, ...linux.elsewhere]).toEqual(expect.arrayContaining(read));
    }
    expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the answers at /pair and /firstmate, split
  // out of the connection, select the tests that post to them through startConnection.
  it("keeps the connection's readers selected for the answers behind its listener", () => {
    const readers: Record<string, string[]> = {
      "src/core/connection/pairRequest.ts": [
        "src/core/connection/connection.test.ts",
        "src/core/connection/localDoor.test.ts",
        "src/core/tailscale/admissionEquivalence.test.ts",
        "src/main/shell.test.ts",
      ],
      "src/core/connection/homeApp.ts": [
        "src/core/devices/computerUpdate.test.ts",
        "src/core/devices/computerUpdateDownload.test.ts",
        "src/core/devices/computerUpdateLimit.test.ts",
        "src/core/devices/computerUpdateTrial.test.ts",
        "src/core/devices/joinCommand.test.ts",
        "src/core/devices/packageConnectionUpdate.test.ts",
        "src/core/devices/packageKeptCopy.test.ts",
        "src/core/tailscale/admissionEquivalence.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      // The update and join probes go to the probe step; the rest run in the PR check.
      const { run, elsewhere } = selectLinuxReach([owner], root);
      expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": the tests that drive an update over the
  // connection reach its owner only through tests/helpers/computerUpdateWorld.ts and Computers.
  it("keeps the update tests selected for the update over the connection's owner", () => {
    const readers = [
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ];
    const owner = "src/core/devices/computerConnectionUpdates.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    // Two of them are probes, which main's full check runs rather than the PR check's reader step.
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the record owners device pairing keeps behind
  // its own methods select the tests that drive them. These are readers the Linux reach step runs;
  // Mac-listed and probe readers such as sshConnections.test.ts run elsewhere by design.
  it("keeps the device pairing's readers selected for the record owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/devices/pairingSshRecords.ts": [
        "src/core/devices/computerRestart.test.ts",
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingRecords.test.ts",
        "src/core/placed/placedUpdateSave.test.ts",
      ],
      "src/core/devices/pairingSystems.ts": [
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingAndroid.test.ts",
        "src/core/devices/pairingRecords.test.ts",
      ],
      "src/core/devices/pairingFarewells.ts": [
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingRecords.test.ts",
        "src/core/helper/helper.test.ts",
      ],
      "src/core/devices/pairingWayBack.ts": [
        "src/core/devices/homeLink.test.ts",
        "src/core/devices/pairingNames.test.ts",
        "src/core/homeMove/homeMove.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": src/shared/devices.ts re-exports both owners
  // and is a hub over TWO_HOP_IMPORTER_CAP, so a test naming an export through it, one parsing
  // it as it runs and a browser test whose window parses it reach the owner only by its row.
  it.each([
    {
      owner: "src/shared/homeAddresses.ts",
      readers: [
        "src/core/connection/addressCompatibility.test.ts",
        "src/core/devices/pairingAdded.test.ts",
        "tests/browser/devices-tab-links.test.tsx",
      ],
    },
    {
      owner: "src/shared/thisMac.ts",
      readers: [
        "src/core/placed/placedComputers.test.ts",
        "src/core/standby/stepDown.test.ts",
        "tests/browser/card-overlay-arm.test.tsx",
      ],
    },
  ])("keeps the readers of $owner selected through devices.ts", ({ owner, readers }) => {
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": src/shared/cards.ts re-exports what a card's
  // footer click carries from its owner and is a hub over TWO_HOP_IMPORTER_CAP, so a test naming
  // an answer export through it, one parsing answers as it runs and a browser test whose window
  // reads them reach the owner only by its row.
  it("keeps the readers of a card's answers selected through cards.ts", () => {
    const readers = [
      "src/core/orchestrator/answeredQuestion.test.ts",
      "src/core/orchestrator/cardEmit.test.ts",
      "tests/browser/card-drafts.test.tsx",
    ];
    expect(directUnitReach(["src/shared/cardAnswers.ts"], readers, root)).toEqual(readers);
    const reach = selectLinuxReach(["src/shared/cardAnswers.ts"], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": CardStore is a hub over TWO_HOP_IMPORTER_CAP,
  // so its thread and evidence owners select the tests that drive their tables through it by their
  // rows.
  it.each([
    [
      "src/core/storage/cardThreadStore.ts",
      [
        "src/core/orchestrator/cardThreads.test.ts",
        "src/core/orchestrator/firstmateAgent.turns.test.ts",
        "src/core/storage/cardOriginalMessages.test.ts",
        "src/core/storage/cardStore.test.ts",
        "src/core/storage/cardThreadMigrations.test.ts",
      ],
    ],
    [
      "src/core/storage/cardEvidenceStore.ts",
      [
        "src/core/orchestrator/cardCaptainInput.test.ts",
        "src/core/orchestrator/cardEvidence.quiet.test.ts",
        "src/core/orchestrator/cardEvidence.test.ts",
        "src/core/storage/cardStore.test.ts",
      ],
    ],
  ])("keeps the readers of %s selected through cardStore.ts", (owner, readers) => {
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": most shell tests reach the shell's owners
  // only through tests/helpers/viewShell.ts or besideShell.ts and Shell, three hops away.
  it("keeps the shell tests selected for the shell's owners", () => {
    const readers = [
      "src/main/shell.beside.restart.test.ts",
      "src/main/shell.beside.test.ts",
      "src/main/shell.besideKick.test.ts",
      "src/main/shell.besideStartHere.test.ts",
      "src/main/shell.besideStarting.test.ts",
      "src/main/shell.signIn.test.ts",
      "src/main/shell.test.ts",
    ];
    for (const owner of [
      "src/main/shellHome.ts",
      "src/main/shellJoin.ts",
      "src/main/shellOptions.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      // The sign-in case is a probe, which main's full check runs rather than the PR check's reader step.
      const { run, elsewhere } = selectLinuxReach([owner], root);
      expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(
        expect.arrayContaining(readers),
      );
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  it("keeps the task-move readers selected when eligibility moves to its owner", () => {
    const readers = [
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
      "src/core/orchestrator/taskMoves.test.ts",
    ];
    for (const owner of [
      "src/core/orchestrator/taskMoves.ts",
      "src/core/orchestrator/computerMoveEligibility.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": an owner split out of services.ts selects every
  // test a change to services.ts selects, though only services.ts imports it.
  it("keeps the core-boot tests selected for the owners split out of services.ts", () => {
    // This file names every path below, which makes it a literal-path reader of each.
    const readers = directUnitReach(["src/core/services.ts"], unitFiles(root), root).filter(
      (file) => file !== "tests/unit-reach.test.ts",
    );
    expect(readers).toContain("src/core/core.boot.test.ts");
    const owners = [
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
    ];
    for (const owner of owners) expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const { run, elsewhere } = selectLinuxReach(owners, root);
    expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the work-mode update owner split out of
  // src/core/helper/run.ts keeps its update, restart and package tests selected through run.ts.
  it("keeps the work-mode update tests selected for runUpdates.ts", () => {
    const readers = [
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ];
    const owner = "src/core/helper/runUpdates.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const { run, elsewhere } = selectLinuxReach([owner], root);
    expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the routing-again owner selects the tests that
  // route a task again off a model that left every level, which reach it only past the two-hop cap.
  it("selects the tests that route a task again when the routing-again owner changes", () => {
    const readers = [
      "src/core/orchestrator/crewSessions.leftModel.test.ts",
      "src/core/orchestrator/crewSessions.leftModelThere.test.ts",
      "src/core/orchestrator/crewSessions.useOnWait.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
    ];
    const owner = "src/core/orchestrator/modelReroutes.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // The split of mcpIntegration.test.ts keeps its key and sign-in cases
  // selected for every change that selected them in the one file: they reach
  // the binding through tests/helpers/mcpIntegrationHome.ts.
  it("keeps the MCP binding's key and sign-in readers selected for the binding and what it imports", () => {
    const readers = [
      "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
    ];
    for (const owner of [
      "src/core/integrations/providers/mcp/mcpIntegration.ts",
      "src/core/integrations/providers/mcp/signIn.ts",
      "src/core/secrets/programBroker.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the owners the protected Secrets owner keeps
  // behind its own methods select the tests that drive them, which reach them only through that hub.
  it("keeps the protected Secrets owner's readers selected for the owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/secrets/brokeredUses.ts": [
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
      "src/core/secrets/recoverySealing.ts": [
        "src/core/homeMove/secrets.test.ts",
        "src/core/secrets/legacyLinks.test.ts",
        "src/core/secrets/protected.test.ts",
        "src/core/secrets/recoveryOwner.test.ts",
        "src/core/secrets/recoveryRestore.test.ts",
        "src/core/secrets/settings.forTask.test.ts",
        "src/core/secrets/settings.test.ts",
        "src/core/standby/secrets.test.ts",
      ],
      "src/core/secrets/vault.ts": ["src/core/secrets/settings.test.ts"],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  it("does not broaden inventory coverage to unrelated files or the whole shared folder", () => {
    const inventory = "src/shared/actions.test.ts";
    expect(directUnitReach(["src/shared/voice.ts"], [inventory], root)).toEqual([]);
    expect(selectLinuxReach(["src/shared/voice.ts"], root).run).not.toContain(inventory);
  });

  // INF-9437's audit, the captain's pick "1. Four reach rows" (repo rule):
  // widen *Tools.ts to *Tool.ts (INF-8959), firstmateTools.ts -> firstmateAgent.actions.test.ts
  // (INF-9222), any edited test file -> tests/mac-unit-gates.test.ts (INF-8098), and any
  // src/core/ change -> src/core/core.capture.test.ts (INF-7327).
  it("routes INF-9437's four reach rows to the PR check", () => {
    expect(
      directUnitReach(
        ["src/core/pi/personalizeTool.ts"],
        ["tests/firstmate-fixed-context.test.ts", "tests/crewmate-fixed-context.test.ts"],
        root,
      ),
    ).toEqual(["tests/crewmate-fixed-context.test.ts", "tests/firstmate-fixed-context.test.ts"]);
    expect(
      directUnitReach(
        ["src/core/orchestrator/firstmateTools.ts"],
        ["src/core/orchestrator/firstmateAgent.actions.test.ts"],
        root,
      ),
    ).toEqual(["src/core/orchestrator/firstmateAgent.actions.test.ts"]);
    // Test-only edits still select mac-unit-gates.test.ts; editing mac-unit-gates itself keeps its three rounds.
    expect(
      directUnitReach(["tests/phone-order.test.ts"], ["tests/mac-unit-gates.test.ts"], root),
    ).toEqual(["tests/mac-unit-gates.test.ts"]);
    expect(
      directUnitReach(["tests/mac-unit-gates.test.ts"], ["tests/mac-unit-gates.test.ts"], root),
    ).toEqual([]);
    // Any non-test src/core/ edit selects core.capture.test.ts; non-core and core test-only edits do not.
    expect(directUnitReach(["src/core/paths.ts"], ["src/core/core.capture.test.ts"], root)).toEqual(
      ["src/core/core.capture.test.ts"],
    );
    expect(
      directUnitReach(["src/core/paths.test.ts"], ["src/core/core.capture.test.ts"], root),
    ).toEqual([]);
    expect(
      directUnitReach(["src/shared/voice.ts"], ["src/core/core.capture.test.ts"], root),
    ).toEqual([]);
  });

  // INF-9787's replay: a Tailscale change's branch check failed these two tests, which it reached
  // only through capped two-hop reach (coreServices.ts through a middle module with 7 test
  // importers, dispatcher.ts through one with 1), so the tuned cap must keep them.
  it("keeps the two-hop catches the replay saw under the tuned cap", () => {
    expect(
      directUnitReach(
        ["src/core/coreServices.ts"],
        ["tests/direction-lifecycle-eval.test.ts"],
        root,
      ),
    ).toEqual(["tests/direction-lifecycle-eval.test.ts"]);
    expect(
      directUnitReach(["src/core/dispatcher.ts"], ["tests/reader-offer-eval.test.ts"], root),
    ).toEqual(["tests/reader-offer-eval.test.ts"]);
  });

  // INF-10224's audit, the captain's pick "1. Six reach rows for tests that read files at run
  // time" (repo rule): each case is one late fault's changed files, as its change had them, and
  // the test the merge batch or the alpha failed on.
  it.each([
    // INF-9347 changed when an appearance save settles; merge batch #626 failed the save test.
    [["src/renderer/src/app/appearance.ts"], "src/renderer/src/app/appearance.test.ts"],
    // INF-9098 edited only the native modules test; batch #626 failed the statement census.
    [["tests/linux-native-modules.test.ts"], "tests/statement-check.test.ts"],
    // The batch repair's fix: vitest.config.ts runs the native modules test on its own.
    [["vitest.config.ts"], "tests/statement-check.test.ts"],
    // INF-9109 reworded the refusals; batch #626 failed the first mate capture test.
    [
      ["src/core/orchestrator/askAttribution.ts", "src/shared/refusalList.ts"],
      "src/core/orchestrator/firstmateAgent.capture.test.ts",
    ],
    [["src/core/pi/cardTool.ts"], "src/core/orchestrator/firstmateAgent.capture.test.ts"],
    // INF-9681 uploaded every download file at once; batch #658 failed the release handoff test.
    [
      ["scripts/publish-downloads.ts", "scripts/release-storage.mjs"],
      "tests/release-workflows-handoff.test.ts",
    ],
    // INF-8265 drew Live validation from section files the command process bundles; batch #338
    // failed the secret task folder test, which forks that bundle.
    [
      [
        "src/core/forge/recordSections.ts",
        "src/core/runbooks/cardSections.ts",
        "src/shared/cardSections.ts",
      ],
      "src/core/axi/secretTaskFolder.test.ts",
    ],
    // INF-9638's Tailscale helper failed alphas 136 and 137; the contract test that now holds
    // every Mac packaging job to build the helper reads these by folder listing and built path.
    [
      [
        ".github/workflows/release.yml",
        "electron-builder.yml",
        "scripts/build-tailscale.ts",
        "scripts/verify-app.sh",
      ],
      "tests/release-tailscale-contract.test.ts",
    ],
  ])("routes %j to the test it failed late on", (changed, broke) => {
    for (const file of changed) expect(directUnitReach([file], [broke], root)).toEqual([broke]);
    expect(selectLinuxReach(changed, root).run).toContain(broke);
    expect(directUnitReach(["src/renderer/src/design/index.ts"], [broke], root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([...changed, broke], [broke], root)).toEqual([]);
  });

  it("leaves edited tests to their three rounds rather than adding a fourth", () => {
    const reader = "tests/phone-order.test.ts";
    expect(directUnitReach(["src/shared/ipc.ts", reader], [reader], root)).toEqual([]);
  });
});
