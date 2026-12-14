import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { BatchHostForge } from "../../../tests/helpers/batchHost";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { BRANCH, HEAD, home, REPO, STORY, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { repairFixesOf, repairTrialOf } from "../../shared/batches";
import type { ChangePresentation } from "../../shared/changePresentation";
import { BATCH_WORDS } from "../batches/batches";
import { BATCH_OPEN_WORDS } from "./changePublication";
import { BATCH_DECLARATION_WORDS } from "./checkChangeTool";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";
import { storyValidationOf } from "./reviewCarry";

// Intent: the captain's approved plan for batches of their own, piece 1: a repair answers a
// held batch by a typed declaration: send changes back, each with a reason, or declare its
// own change the fix. Split out of `ownBatchChange.test.ts` along its owner, the repair's
// declaration; the project and its host are `tests/helpers/ownBatchChangeHome.ts`.

// One case reads a repair with real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("a repair's answer to its project's held batch", () => {
  const PARSER_HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
  const EXPORT_HEAD = "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736";
  const LEGEND_HEAD = "7e6d5c4b3a2918070f6e5d4c3b2a190817263544";
  const AXIS_HEAD = "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1";

  /** Three other tasks' changes in one batch whose checks failed; this task is the repair. */
  async function held(where: Parameters<typeof home>[0] = {}) {
    const at = home(where);
    at.other("parser01", "fix(parser): read dates with a time zone", PARSER_HEAD);
    at.other("export02", "feat(export): add a CSV export", EXPORT_HEAD);
    at.other("legend03", "fix(chart): keep the legend inside the chart", LEGEND_HEAD);
    await at.pass();
    at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
    await at.pass();
    expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["unit-tests"] });
    return at;
  }
  const evidence =
    "The date test fails with the parser change alone and passes without it; the export and legend changes touch neither.";

  // Intent: the captain's approved plan for a held batch's declared fix: once the fix's story
  // is confirmed on its own branch, the batch runs its checks at the held version plus the fix.
  it("runs the held batch's checks with the declared fix once its story is confirmed on its branch", async () => {
    const at = await held({ fixOnHeld: true });
    const version = at.forge.batchHead;
    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );

    await at.confirmed();
    await at.pass();

    expect(repairTrialOf(at.batches.record(REPO))).toMatchObject({ task: TASK, version: HEAD });
    expect(at.forge.batchHead).toBe(repairTrialOf(at.batches.record(REPO))?.head);
    expect(at.open()).toMatchObject({ head: version, hold: { head: version } });
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
    ]);
  });

  // Intent: INF-8414's approved plan, the captain's "avoid having a repair itself run the full
  // check run": a Careful fix confirms its story on the batch route before its proof is
  // accepted, so the batch's run with it starts beside the proof, and the same story's words
  // prepared again once the proof is accepted start no second run.
  it("starts the batch's run with a Careful fix confirmed before its proof is accepted, and no second run once it is", async () => {
    // The task reads its version with git once it carries a live validation record.
    const { dir } = gitRepo("meter");
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    git("checkout", "-q", "-b", BRANCH);
    writeFileSync(join(dir, "parser.ts"), "// read dates with a time zone\n");
    git("add", "parser.ts");
    git("commit", "-q", "-m", STORY.title);
    const head = git("rev-parse", "HEAD");
    const at = await held({ fixOnHeld: true, dir, head });
    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    const awaiting = { ...noSurfaceProof(head), reviews: [] };
    seedDelivery(at.tasks, TASK, { liveValidation: awaiting });
    const tiered = (revision: number): ChangePresentation => ({
      ...STORY,
      head,
      version: 2,
      revision,
      validationRows: [],
      checked: [{ check: "Ran the parser's date tests", result: "They pass." }],
      liveValidation: storyValidationOf(at.tasks.get(TASK)?.delivery, head, []),
    });
    const early = tiered(1);
    expect(early.liveValidation).toBeDefined();
    expect(early.liveValidation?.verdict).toBeUndefined();
    at.prepare(early);

    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 1 })).toBe(
      BATCH_OPEN_WORDS.confirmed(BRANCH),
    );
    await at.pass();
    const run = repairTrialOf(at.batches.record(REPO));
    expect(run).toMatchObject({ task: TASK, version: head });
    expect(at.forge.batchHead).toBe(run?.head);

    seedDelivery(at.tasks, TASK, { liveValidation: noSurfaceProof(head) });
    const accepted = tiered(2);
    expect(accepted.liveValidation?.verdict).toBe("no-surface");
    at.tasks.delivery.updateChangePresentation(TASK, (current) =>
      current
        ? { ...current, revisions: [...current.revisions, accepted] }
        : { revisions: [accepted], receipts: [] },
    );
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 2 })).toBe(
      BATCH_OPEN_WORDS.confirmed(BRANCH),
    );
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))).toEqual(run);
    expect(at.forge.batchHead).toBe(run?.head);
  });

  it("refuses a declaration where no batch of the project is held", async () => {
    const at = home();
    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.none,
    );
  });

  it("sends two changes back, each with the reason its crewmate reads, and the rest go on", async () => {
    const at = await held();
    const said = await at.service.checkTool.checkForCrew(TASK, {
      batch: {
        sendBack: [
          { task: "parser01", reason: "its date test fails on the batch's version" },
          { task: "export02", reason: "its export reads the dates the parser change moved" },
        ],
        evidence,
      },
    });
    expect(said).toBe(BATCH_DECLARATION_WORDS.sentBack(2));
    expect(at.heard.sentBack).toEqual([
      { taskId: "parser01", reason: "its date test fails on the batch's version" },
      { taskId: "export02", reason: "its export reads the dates the parser change moved" },
    ]);
    expect(at.open()?.members.map((member) => member.taskId)).toEqual(["legend03"]);
    expect(at.open()?.hold).toBeUndefined();
  });

  it("refuses a send-back that names a change the batch does not carry, or gives no reason", async () => {
    const at = await held();
    expect(
      await at.service.checkTool.checkForCrew(TASK, {
        batch: { sendBack: [{ task: TASK, reason: "it broke the date test" }], evidence },
      }),
    ).toBe(
      // The batch's changes are named by the keys a person reads on their tasks.
      BATCH_DECLARATION_WORDS.notMember(
        TASK,
        ["parser01", "export02", "legend03"].map((member) => at.tasks.get(member)?.key as string),
      ),
    );
    expect(
      await at.service.checkTool.checkForCrew(TASK, {
        batch: { sendBack: [{ task: "parser01", reason: "  " }], evidence },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.reason("parser01"));
    expect(at.heard.sentBack).toEqual([]);
    expect(at.open()?.members).toHaveLength(3);
  });

  it("refuses a declaration with no evidence, with neither answer, and one sent beside another declaration", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    expect(await tool.checkForCrew(TASK, { batch: { fix: true, evidence: " " } })).toBe(
      BATCH_DECLARATION_WORDS.evidence,
    );
    expect(await tool.checkForCrew(TASK, { batch: { evidence } })).toBe(
      BATCH_DECLARATION_WORDS.one,
    );
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        absentChecks: { headSha: HEAD, evidence: "none run", localGate: "passed" },
      }),
    ).toBe("Batch declaration refused: send batch on its own, not beside absentChecks.");
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
    expect(at.open()?.hold).toBeDefined();
  });

  // Intent: INF-9435's approved plan, part 1 (refuse-batch-beside): check_change reads batch
  // before change and pull, and refuses it in words, recording nothing, when sent beside pull,
  // skipRules, another declaration, absentChecks, or a change that is not the current one.
  it("refuses a batch declaration beside pull, skipRules, or any other declaration without recording anything", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    const batchNumber = at.forge.batch?.number as number;
    const batch = { fix: true, evidence };
    const cases: [string, Parameters<typeof tool.checkForCrew>[1]][] = [
      ["pull", { batch, pull: batchNumber }],
      ["skipRules", { batch, skipRules: { headSha: HEAD, method: "squash" } }],
      [
        "pull, skipRules",
        { batch, pull: batchNumber, skipRules: { headSha: HEAD, method: "squash" } },
      ],
      [
        "pull, declaration",
        {
          batch,
          pull: batchNumber,
          declaration: { headSha: HEAD, verdict: "flake", evidence: "Runner lost disk." },
        },
      ],
      [
        "declaration",
        {
          batch,
          declaration: { headSha: HEAD, verdict: "flake", evidence: "Runner lost disk." },
        },
      ],
      [
        "diagnosis",
        {
          batch,
          diagnosis: {
            headSha: HEAD,
            check: "unit-tests",
            classification: "own-regression",
            evidence: "Fails locally.",
          },
        },
      ],
      [
        "repair",
        {
          batch,
          repair: {
            id: "r1",
            sourceHead: PARSER_HEAD,
            headSha: HEAD,
            check: "unit-tests",
            evidence: "Fixed date parsing.",
          },
        },
      ],
      [
        "rerun",
        {
          batch,
          rerun: { headSha: HEAD, check: "unit-tests", evidence: "Transient runner error." },
        },
      ],
      [
        "conflictRepair",
        {
          batch,
          conflictRepair: {
            fromHead: PARSER_HEAD,
            toHead: HEAD,
            newBase: EXPORT_HEAD,
            impact: "none",
            changedPaths: [],
            evidence: "Rebased cleanly.",
            validation: "Unit tests pass.",
          },
        },
      ],
      [
        "captainGuidance",
        {
          batch,
          captainGuidance: { mark: 1, impact: "none", evidence: "Note only." },
        },
      ],
    ];

    at.forge.calls.length = 0;
    for (const [beside, input] of cases) {
      expect(await tool.checkForCrew(TASK, input)).toBe(
        `Batch declaration refused: send batch on its own, not beside ${beside}.`,
      );
      expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
      expect(at.open()?.hold).toBeDefined();
      expect(at.tasks.get(TASK)?.delivery?.checkTarget).toBeUndefined();
      expect(at.tasks.get(TASK)?.delivery?.mergeReviews).toBeUndefined();
      expect(at.tasks.get(TASK)?.delivery?.ciRepair).toBeUndefined();
      expect(at.forge.calls).toEqual([]);
    }
  });

  // Intent: INF-9435's approved plan, part 1 (refuse-batch-beside): a batch declaration sent
  // beside a change id that is not the task's current change is refused and switches nothing,
  // while naming the current change id is accepted.
  it("refuses a batch declaration beside a change that is not current and accepts one beside the current change", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    const batchNumber = at.forge.batch?.number as number;

    // An unknown change id is not the current change.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        change: "not-a-change",
      }),
    ).toBe("Batch declaration refused: send batch on its own, not beside change.");
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);

    // Seed the task's own change and select the held batch's PR as the current change.
    await tool.checkForCrew(TASK);
    const ownId = at.tasks.changeFor(TASK)?.id as string;
    expect(ownId).toBeTruthy();
    await tool.checkForCrew(TASK, { pull: batchNumber });
    const batchChangeId = at.tasks
      .changesFor(TASK)
      .find((change) => change.handle?.number === batchNumber)?.id as string;
    expect(batchChangeId).toBeTruthy();
    expect(batchChangeId).not.toBe(ownId);
    expect(at.tasks.get(TASK)?.delivery?.checkTarget).toMatchObject({ number: batchNumber });

    // With the batch PR selected, naming the task's own change is refused and switches nothing.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        change: ownId,
      }),
    ).toBe("Batch declaration refused: send batch on its own, not beside change.");
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
    expect(at.tasks.get(TASK)?.delivery?.checkTarget).toMatchObject({ number: batchNumber });

    // Naming the currently selected batch PR change is accepted.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        change: batchChangeId,
      }),
    ).toBe(BATCH_DECLARATION_WORDS.fix);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
    expect(at.tasks.get(TASK)?.delivery?.checkTarget).toMatchObject({ number: batchNumber });

    // On a fresh held batch where the task's own change is current (and the batch PR's review
    // was evicted), naming the non-current batch PR is refused without reading the forge.
    const ownCurrent = await held();
    const ownTool = ownCurrent.service.checkTool;
    const ownBatchNumber = ownCurrent.forge.batch?.number as number;
    await ownTool.checkForCrew(TASK);
    const ownChangeId = ownCurrent.tasks.changeFor(TASK)?.id as string;
    await ownTool.checkForCrew(TASK, { pull: ownBatchNumber });
    const evictedBatchId = ownCurrent.tasks
      .changesFor(TASK)
      .find((change) => change.handle?.number === ownBatchNumber)?.id as string;
    await ownTool.checkForCrew(TASK, { change: ownChangeId });
    seedDelivery(ownCurrent.tasks, TASK, { mergeReviews: [] });
    ownCurrent.forge.calls.length = 0;

    expect(
      await ownTool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        change: evictedBatchId,
      }),
    ).toBe("Batch declaration refused: send batch on its own, not beside change.");
    expect(repairFixesOf(ownCurrent.batches.record(REPO))).toEqual([]);
    expect(ownCurrent.tasks.get(TASK)?.delivery?.checkTarget).toBeUndefined();
    expect(ownCurrent.forge.calls).toEqual([]);

    // Naming the task's own current change is accepted.
    expect(
      await ownTool.checkForCrew(TASK, {
        batch: { fix: true, evidence },
        change: ownChangeId,
      }),
    ).toBe(BATCH_DECLARATION_WORDS.fix);
    expect(repairFixesOf(ownCurrent.batches.record(REPO))).toEqual([TASK]);
    expect(ownCurrent.tasks.get(TASK)?.delivery?.checkTarget).toBeUndefined();
  });

  // Intent: the captain's approved plan to stop changes bouncing between batches, piece 3:
  // one declaration sends the change at fault back and declares the repair's own change the
  // fix, which the old route refused.
  it("sends a change back and declares its own change the fix in one declaration: the batch waits for the fix", async () => {
    const at = await held();
    const before = at.forge.batchHead;
    const sendBack = [{ task: "parser01", reason: "its date test fails on the batch's version" }];
    expect(
      await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, sendBack, evidence } }),
    ).toBe(BATCH_DECLARATION_WORDS.fixAndSentBack(1));
    expect(at.heard.sentBack).toEqual([
      { taskId: "parser01", reason: "its date test fails on the batch's version" },
    ]);
    // The change sent back keeps its approval (INF-5097, the captain's answer Keep), and
    // its version stands sent back, so it cannot join with the fix.
    expect(at.approvals.has("parser01")).toBe(true);
    expect(at.batches.standing(REPO, "parser01", PARSER_HEAD)).toMatchObject({
      state: "sent-back",
    });
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
    await at.pass();
    expect(at.open()?.hold).toBeDefined();
    expect(at.forge.batchHead).toBe(before);

    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "export02",
      "legend03",
      TASK,
    ]);
    expect(at.open()?.hold).toBeUndefined();
    expect(at.forge.batchHead).not.toBe(before);
  });

  // Intent: INF-4421's finding, a bug being fixed: a repair's change approved before it was
  // declared the held batch's fix never joined, and its kept approval left it no new merge
  // card, so the batch and the fix waited on each other. The changes waiting in line stay there
  // for the next batch (the captain's pick on INF-7598's card, "Only the held changes and its
  // fix; waiting changes go next").
  it("declares its own change the fix after its approval: it joins the held batch at once, and the changes waiting in line go next", async () => {
    const at = await held();
    const before = at.forge.batchHead;
    at.other("axis04", "fix(chart): label the time axis in local time", AXIS_HEAD);
    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.hold).toBeDefined();
    expect(at.line().map((change) => change.taskId)).toEqual(["axis04", TASK]);

    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fixApproved,
    );
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
      TASK,
    ]);
    expect(at.open()?.hold).toBeUndefined();
    expect(at.line().map((change) => change.taskId)).toEqual(["axis04"]);
    expect(at.forge.batchHead).not.toBe(before);
  });

  const REPAIR = "repair09";
  const REPAIR_BRANCH = `fm/task-${REPAIR}`;
  /**
   * Another repair of the held batch with a working copy of its own, a real repository: its
   * branch checked out at the commit of its fix, built on an earlier commit of that fix.
   */
  function repairCopy(at: ReturnType<typeof home>) {
    const { dir } = gitRepo("meter");
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    const commit = (file: string, subject: string) => {
      writeFileSync(join(dir, file), `// ${subject}\n`);
      git("add", file);
      git("commit", "-q", "-m", subject);
      return git("rev-parse", "HEAD");
    };
    git("checkout", "-q", "-b", REPAIR_BRANCH);
    const earlier = commit("parser.ts", STORY.title);
    const head = commit("export.ts", "fix(export): read dates through the parser's new form");
    insertTask(at.tasks, { id: REPAIR, repoId: REPO, branch: REPAIR_BRANCH, worktreeDir: dir });
    return { dir, git, earlier, head };
  }

  // Intent: upstream issue #55, "Held batch does not resume when a takeover delivers the
  // approved repair commit", a bug being fixed, and its review's findings: the declaration is
  // bound to the exact commit the repair's own working copy has committed as it declares, not
  // to a version the host read on its branch before, and another task approved at that commit
  // ends the hold.
  it("binds a declared fix to the commit its task has committed: another task approved there ends the hold, and at an earlier version does not", async () => {
    const at = await held();
    const before = at.forge.batchHead;
    const repair = repairCopy(at);
    // The host read an earlier version of the repair's branch where the project lives.
    at.tasks.delivery.recordChangeEvidence(REPAIR, { headSha: repair.earlier });
    expect(
      await at.service.checkTool.checkForCrew(REPAIR, { batch: { fix: true, evidence } }),
    ).toBe(BATCH_DECLARATION_WORDS.fix);
    expect(
      at.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
    ).toBe(repair.head);

    at.other("earlier05", STORY.title, repair.earlier);
    await at.pass();
    expect(at.open()?.hold).toBeDefined();
    expect(at.forge.batchHead).toBe(before);

    at.other("deliver06", STORY.title, repair.head);
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
      "deliver06",
    ]);
    expect(at.line().map((change) => change.taskId)).toEqual(["earlier05"]);
    expect(at.open()?.hold).toBeUndefined();
    expect(at.forge.batchHead).not.toBe(before);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([REPAIR]);
  });

  // Intent: the same issue's reviews: every declaration of a fix binds that commit, and one
  // made again beside work its commit does not hold binds none, the commit named before
  // included.
  it.each([
    ["alone", () => ({ fix: true, evidence })],
    [
      "beside a send-back",
      () => ({
        fix: true,
        sendBack: [{ task: "parser01", reason: "its date test fails on the batch's version" }],
        evidence,
      }),
    ],
    [
      "beside a version that passed on a rerun",
      (version: string) => ({ passed: version, fix: true, evidence }),
    ],
  ])(
    "binds the commit of a fix declared %s, and none once work is left to commit there",
    async (_way, batch) => {
      const at = await held();
      const repair = repairCopy(at);
      // An earlier declaration bound the commit the repair had committed then.
      await at.service.checkTool.checkForCrew(REPAIR, { batch: { fix: true, evidence } });
      expect(
        at.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
      ).toBe(repair.head);
      writeFileSync(join(repair.dir, "scale.ts"), "export const scale = 1;\n");
      await at.service.checkTool.checkForCrew(REPAIR, { batch: batch(at.forge.batchHead) });
      expect(repairFixesOf(at.batches.record(REPO))).toEqual([REPAIR]);
      expect(
        at.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
      ).toBeUndefined();

      const again = await held();
      const committed = repairCopy(again);
      await again.service.checkTool.checkForCrew(REPAIR, { batch: batch(again.forge.batchHead) });
      expect(
        again.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
      ).toBe(committed.head);
    },
  );

  // Intent: the same issue's second review, a bug being fixed: the commit was read from
  // whatever the working copy had checked out, with its untracked files passed over, so a
  // declaration could name a commit that does not hold the fix.
  it.each([
    [
      "an edit to a tracked file left to commit",
      (copy: ReturnType<typeof repairCopy>) =>
        writeFileSync(join(copy.dir, "parser.ts"), "export const zone = false;\n"),
    ],
    [
      "another branch checked out",
      (copy: ReturnType<typeof repairCopy>) => copy.git("checkout", "-q", "main"),
    ],
    [
      "its commit checked out with no branch",
      (copy: ReturnType<typeof repairCopy>) => copy.git("checkout", "-q", "--detach"),
    ],
  ])("binds no commit to a fix declared from a working copy with %s", async (_state, leave) => {
    const at = await held();
    const repair = repairCopy(at);
    leave(repair);
    expect(
      await at.service.checkTool.checkForCrew(REPAIR, { batch: { fix: true, evidence } }),
    ).toBe(BATCH_DECLARATION_WORDS.fix);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([REPAIR]);
    expect(
      at.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
    ).toBeUndefined();
  });

  // Intent: the same finding, where the repair runs on another computer: the commit is the
  // one its own branch has checked out there, and only with nothing left to commit there.
  it.each([
    ["with nothing left to commit", { branch: REPAIR_BRANCH, head: HEAD, dirty: false }, true],
    ["with work left to commit", { branch: REPAIR_BRANCH, head: HEAD, dirty: true }, false],
    ["on another branch", { branch: "fm/task-other", head: HEAD, dirty: false }, false],
    ["on no branch", { branch: null, head: HEAD, dirty: false }, false],
    ["that cannot be read", null, false],
  ])(
    "reads the commit of a fix declared from a working copy on another computer %s",
    async (_state, there, bound) => {
      const at = await held({ checkedOut: async () => there });
      insertTask(at.tasks, { id: REPAIR, repoId: REPO, branch: REPAIR_BRANCH, deviceId: "mini" });
      await at.service.checkTool.checkForCrew(REPAIR, { batch: { fix: true, evidence } });
      expect(repairFixesOf(at.batches.record(REPO))).toEqual([REPAIR]);
      expect(
        at.batches.record(REPO).repairSet?.fixes.find((f) => f.taskId === REPAIR)?.boundCommit,
      ).toBe(bound ? HEAD : undefined);
    },
  );

  // Intent: the same review, a bug being fixed: a fix declared alone was saved on whatever
  // version the batch held at once its commit was read, so a repair that had read one held
  // version was recorded as the repair of the next.
  it("refuses a fix declared alone once the batch holds at another version than its task read", async () => {
    let meanwhile: (() => Promise<void>) | undefined;
    const at = await held({
      checkedOut: async () => {
        await meanwhile?.();
        return { branch: REPAIR_BRANCH, head: HEAD, dirty: false };
      },
    });
    insertTask(at.tasks, { id: REPAIR, repoId: REPO, branch: REPAIR_BRANCH, deviceId: "mini" });
    const read = at.forge.batchHead;
    // While the commit is read, Try again combines the batch anew and its checks fail again.
    meanwhile = async () => {
      meanwhile = undefined;
      await at.batches.answer(REPO, { action: "try-again", head: read });
      at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
      await at.pass();
    };

    expect(
      await at.service.checkTool.checkForCrew(REPAIR, { batch: { fix: true, evidence } }),
    ).toBe(`Batch declaration refused: ${BATCH_WORDS.ended}`);
    expect(at.open()?.hold?.head).toBe(at.forge.batchHead);
    expect(at.forge.batchHead).not.toBe(read);
    expect(at.open()?.repair).toBeUndefined();
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
  });

  it("declares its own change the batch's fix: once approved it joins the held batch and ends the hold", async () => {
    const at = await held();
    const before = at.forge.batchHead;
    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
    // Declared, not yet approved: the batch stays held.
    await at.pass();
    expect(at.open()?.hold).toBeDefined();

    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
      TASK,
    ]);
    expect(at.open()?.hold).toBeUndefined();
    expect(at.forge.batchHead).not.toBe(before);
    expect(at.forge.batch?.title).toBe("merge 4 approved changes");
  });

  // Intent: INF-6910's defect, a bug being fixed: the repair read the held batch's checks with
  // check_change pull, which made the batch's pull request its current change, so
  // show_merge_card judged the repair's own branch by that selection and opened a pull request
  // of its own instead of confirming the declared fix on its pushed branch.
  it("confirms its declared fix on its pushed branch while it reads the held batch's pull request, and the fix joins the batch", async () => {
    const at = await held();
    const before = at.forge.batchHead;
    const batch = at.forge.batch?.number as number;
    await at.service.checkTool.checkForCrew(TASK, { pull: batch });
    expect(at.tasks.get(TASK)?.delivery?.checkTarget).toMatchObject({ number: batch });
    expect(await at.service.checkTool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    // The story is saved for the branch the working copy has checked out, the repair's own;
    // changePublication's tests own reading that branch and its version with git.
    at.tasks.delivery.updateChangePresentation(
      TASK,
      () => ({ revisions: [STORY], receipts: [] }),
      BRANCH,
    );
    vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
    vi.spyOn(at.service.publication, "presentationBranch").mockResolvedValue(BRANCH);

    expect(await at.service.mergeCard.walk(TASK)).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(BRANCH)],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    // The batch's own pull request is the only one opened.
    expect(at.forge.calls.filter((call) => call.startsWith(`openChange ${BRANCH}`))).toEqual([]);
    // The confirmed branch is the change the merge card and its approval act on.
    expect(at.tasks.get(TASK)?.delivery?.checkTarget).toBeUndefined();

    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
      TASK,
    ]);
    expect(at.open()?.hold).toBeUndefined();
    expect(at.forge.batchHead).not.toBe(before);
  });

  // Intent: the captain's fix 2 from the daily velocity review: "Merge a held batch once its
  // version passes, even on a rerun, and send a test-only fix declared meanwhile to the next
  // batch." The project's own rerun passed the failed test, while the host still reads it failed.
  it("declares the held version passed on its rerun beside its own fix: the batch merges as it is, and the fix goes next", async () => {
    const at = await held();
    const version = at.forge.batchHead;
    expect(
      await at.service.checkTool.checkForCrew(TASK, {
        batch: { passed: version, fix: true, evidence },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.passedRecorded(true));
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
    (at.forge.batch as NonNullable<BatchHostForge["batch"]>).readiness = "clean";
    await at.pass();
    expect(at.open()).toBeUndefined();
    expect(at.batches.record(REPO).receipts.map((receipt) => receipt.taskId)).toEqual([
      "parser01",
      "export02",
      "legend03",
    ]);

    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members).toMatchObject([{ taskId: TASK }]);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
  });

  it("refuses passed for a version the batch is not held at, or beside a send-back", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    expect(await tool.checkForCrew(TASK, { batch: { passed: PARSER_HEAD, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.passedOtherVersion(at.forge.batchHead),
    );
    expect(
      await tool.checkForCrew(TASK, {
        batch: {
          passed: at.forge.batchHead,
          sendBack: [{ task: "parser01", reason: "its date test fails" }],
          evidence,
        },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.passedSentBack);
    expect(at.batches.record(REPO).repairSet?.passed).toBeUndefined();
    expect(at.open()?.members).toHaveLength(3);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
  });

  // Intent: INF-9435 approved plan part 2: batch.fix false withdraws a repair's own fix declaration.
  it("withdraws a repair's own fix declaration when check_change receives batch.fix false", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    expect(await tool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);

    expect(await tool.checkForCrew(TASK, { batch: { fix: false, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fixWithdrawn,
    );
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);

    expect(await tool.checkForCrew(TASK, { batch: { fix: false, evidence } })).toContain(
      "Batch declaration refused",
    );
  });

  // batch.fix false beside a refused passed or sendBack declaration does not
  // withdraw the fix, and returns the withdrawal refusal when no fix was declared.
  it("does not withdraw a declared fix when batch.fix false is sent beside a refused passed or sendBack", async () => {
    const at = await held();
    const tool = at.service.checkTool;
    expect(await tool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);

    // Refused because passed is beside sendBack -> fix stays declared.
    expect(
      await tool.checkForCrew(TASK, {
        batch: {
          fix: false,
          passed: at.forge.batchHead,
          sendBack: [{ task: "parser01", reason: "failed" }],
          evidence,
        },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.passedSentBack);
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);

    // Refused because passed names another version -> fix stays declared.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: false, passed: PARSER_HEAD, evidence },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.passedOtherVersion(at.forge.batchHead));
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);

    // Valid passed + fix false -> records passed and withdraws the fix.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: false, passed: at.forge.batchHead, evidence },
      }),
    ).toBe(BATCH_DECLARATION_WORDS.passedRecorded(false));
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);

    // With no fix declared, passed + fix false returns the withdrawal refusal without mutating.
    expect(
      await tool.checkForCrew(TASK, {
        batch: { fix: false, passed: at.forge.batchHead, evidence },
      }),
    ).toContain("Batch declaration refused");
  });

  // Intent: INF-9435 approved plan part 3 (absorbs INF-8069): batch.passed names both accepted
  // versions on other-version refusal, accepts the early run's version, and open_change warns
  // when confirming new words would replace a passed early run with the same files.
  it("names both held and early-run versions on passed refusal, accepts the early run's version, and warns before replacing a passed early run with the same files", async () => {
    const at = await held({ fixOnHeld: true });
    const tool = at.service.checkTool;
    const heldHead = at.forge.batchHead;

    expect(await tool.checkForCrew(TASK, { batch: { fix: true, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.fix,
    );
    await at.confirmed();
    await at.pass();
    const trialHead = repairTrialOf(at.batches.record(REPO))?.head as string;
    expect(trialHead).toBeDefined();
    expect(trialHead).not.toBe(heldHead);

    // Other-version refusal names both the held version and the early run's version.
    expect(await tool.checkForCrew(TASK, { batch: { passed: PARSER_HEAD, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.passedOtherVersion(heldHead, trialHead),
    );

    // Refused before any failure is recorded on the early run.
    expect(await tool.checkForCrew(TASK, { batch: { passed: trialHead, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.passed["no-failed-checks"],
    );

    // Accepting passed at the early run's version answers only that run and leaves the held version held.
    at.forge.atHead[trialHead] = [{ name: "mac-test", state: "failure" }];
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))?.failed).toEqual(["mac-test"]);

    // Withdrawing the fix that owns the early run beside passed for that run is refused cleanly.
    expect(
      await tool.checkForCrew(TASK, { batch: { passed: trialHead, fix: false, evidence } }),
    ).toBe(BATCH_DECLARATION_WORDS.passedTrialWithWithdraw);
    expect(at.batches.record(REPO).repairSet?.passed).toBeUndefined();
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([TASK]);
    expect(repairTrialOf(at.batches.record(REPO))?.head).toBe(trialHead);

    expect(await tool.checkForCrew(TASK, { batch: { passed: trialHead, evidence } })).toBe(
      BATCH_DECLARATION_WORDS.passedRecorded(false, true),
    );
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))?.passed).toBe(true);
    expect(at.open()?.hold?.head).toBe(heldHead);

    // Public prose isn't the authored squash: changing only the prose keeps the passed run.
    const rewordedStory: ChangePresentation = {
      ...STORY,
      revision: 2,
      whatChanged: ["Reworded what changed without touching files."],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (current) =>
      current
        ? { ...current, revisions: [...current.revisions, rewordedStory] }
        : { revisions: [rewordedStory], receipts: [] },
    );
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 2 })).toBe(
      BATCH_OPEN_WORDS.confirmed(BRANCH),
    );
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))).toMatchObject({ head: trialHead, passed: true });

    const changedMessage: ChangePresentation = {
      ...rewordedStory,
      revision: 3,
      squash: { subject: "APP-42 Read dates with a time zone", body: "Keep the original offset." },
    };
    at.tasks.delivery.updateChangePresentation(TASK, (current) => ({
      ...current,
      revisions: [...(current?.revisions ?? []), changedMessage],
      receipts: current?.receipts ?? [],
    }));
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 3 })).toBe(
      `${BATCH_OPEN_WORDS.confirmed(BRANCH)}\n\n${BATCH_OPEN_WORDS.replacesPassedTrial(trialHead, "words", HEAD)}`,
    );

    // Pass the restarted run, then confirm a new commit with the same files: names the new-commit cause.
    await at.pass();
    const secondTrialHead = repairTrialOf(at.batches.record(REPO))?.head as string;
    at.forge.atHead[secondTrialHead] = [{ name: "mac-test", state: "success" }];
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))?.passed).toBe(true);

    const newHead = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";
    const sameTree = "1111111111111111111111111111111111111111";
    const sameReading = "2222222222222222222222222222222222222222";
    at.forge.pushed = newHead;
    seedDelivery(at.tasks, TASK, {
      versionTrees: { [HEAD]: sameTree, [newHead]: sameTree },
      versionReadings: { [HEAD]: sameReading, [newHead]: sameReading },
    });
    const newCommitStory: ChangePresentation = {
      ...changedMessage,
      revision: 4,
      head: newHead,
    };
    at.tasks.delivery.updateChangePresentation(TASK, (current) =>
      current
        ? { ...current, revisions: [...current.revisions, newCommitStory] }
        : { revisions: [newCommitStory], receipts: [] },
    );
    expect(await at.service.publication.open(TASK, { title: STORY.title, presentation: 4 })).toBe(
      `${BATCH_OPEN_WORDS.confirmed(BRANCH)}\n\n${BATCH_OPEN_WORDS.replacesPassedTrial(secondTrialHead, "version", HEAD)}`,
    );
  });
});
