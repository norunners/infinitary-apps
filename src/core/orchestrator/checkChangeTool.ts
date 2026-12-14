import { repairTrialOf } from "@shared/batches";
import type { CheckChangeInput, MergeRepairDeclaration } from "@shared/checkRepair";
import { checksThatRan } from "@shared/checkSnapshot";
import { deliveryForRecord, opensPullRequest } from "@shared/repos";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { appTool } from "../axi/appToolWords";
import { type BatchPassedRefusal, NO_DECLARED_FIX_REFUSAL } from "../batches/batches";
import { type Forge, type ForgeChange, isSignInForgeFailure } from "../forge";
import type { TaskRecord } from "../storage/taskRecords";
import { readChangeReading } from "../workspace/changeReading";
import { git } from "../workspace/git";
import { landingBranch } from "../workspace/localLand";
import { fileManages } from "../workspace/repoFileSettings";
import { approvedBaseCandidates, approvedChangeBase, followBase } from "./baseFollow";
import {
  carefulRepairFrom,
  currentCarefulApproval,
  recordCarefulRepair,
  requireRepairAttestation,
} from "./carefulRepair";
import type { ChangeChecks } from "./changeChecks";
import {
  type ChangeContext,
  type ChangeDeliveryOptions,
  type CheckedChange,
  crewSignInText,
  type Located,
  projectOf,
} from "./changeContext";
import { checkedOutBranch, LOCAL_BRANCH_WORDS } from "./changePublication";
import { declareRebuild, REBUILD_WORDS } from "./changeRebuild";
import { declareCheckAction } from "./checkRepair";
import {
  candidateHead,
  declareMergeGuidance,
  declareMergeRepair,
  keptApprovalLine,
  type LineageFacts,
  type LineageQuestion,
  standInFront,
  standingAuthorization,
  unaccountedPaths,
} from "./mergeAuthorization";
import type { MergeReviews } from "./mergeReviews";
import { publicationRepo, savedRequestAtRepo } from "./publicationRepo";
import { taskChangeReader } from "./reviewCarry";

/** What check_change answers a declaration about the project's held batch. */
export const BATCH_DECLARATION_WORDS = {
  none: "Batch declaration refused: no batch of approved changes is held in this task's project, so there is nothing to answer.",
  evidence:
    "Batch declaration refused: evidence is empty. Say how you accounted for every failed test against every change in the batch.",
  one: "Batch declaration refused: give fix true, fix false, sendBack, passed, or fix true with one of them.",
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  fixWithdrawn:
    "Recorded: this task's fix declaration was withdrawn from the held batch's repair set.",
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  passedSentBack:
    "Batch declaration refused: passed goes without sendBack, since the held version carries the changes sent back. Send them back, or declare passed alone.",
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  passed: {
    "not-held":
      "Batch declaration refused: the batch is no longer held, so there is nothing to answer.",
    "other-version":
      "Batch declaration refused: passed names neither the batch's held version nor its early run's version. Read the batch again and name one of them.",
    "not-checks":
      "Batch declaration refused: the batch is held for something other than its checks, so passed answers nothing.",
    "sent-back":
      "Batch declaration refused: the batch waits for a fix after changes were sent back, and its held version still carries them, so it cannot merge as it is.",
    "no-failed-checks":
      "Batch declaration refused: no failed checks are recorded at that version yet, so passed answers nothing. Wait for the check reading before declaring passed.",
  } satisfies Record<BatchPassedRefusal, string>,
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  passedTrialWithWithdraw:
    "Batch declaration refused: cannot withdraw this task's fix declaration beside passed for its own early run, because withdrawing the fix drops that early run. Declare passed alone, or withdraw the fix without passed.",
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  passedOtherVersion: (held: string, trial?: string) =>
    trial
      ? `Batch declaration refused: passed names a version that is neither the held version (${held}) nor the early run's version (${trial}). Read the batch again and name one of them.`
      : `Batch declaration refused: passed names a version that is neither the held version (${held}) nor an early run's version. Read the batch again and name ${held}.`,
  // i18n-exempt: a tool answer served to the agent, not shown to a person
  passedRecorded: (fix: boolean, trial = false) =>
    trial
      ? `Recorded: the early run passed on its rerun. Its failed checks are answered at that version while the held version stays held; once every other check passes and the fix is approved at that version and words, that commit merges as it is. If a check fails that you did not answer, the early run fails again.`
      : `Recorded: the held version passed on its rerun. Its failed checks are answered at that version, and the batch merges once every other check passes.${fix ? ` This task's change is declared its fix too: it goes to the next batch with the changes waiting in line, so push it, confirm its story with ${appTool("open_change")} and show its merge card as usual.` : ""} If a check fails that you did not answer, the batch holds again.`,
  reason: (task: string) =>
    `Batch declaration refused: ${task} has no reason. Its crewmate reads the reason, so say what its change broke.`,
  notMember: (task: string, members: readonly string[]) =>
    `Batch declaration refused: ${task} is not in the held batch. It carries ${members.join(", ")}.`,
  get fix() {
    return `Recorded: this task's change is the held batch's fix. Push it, confirm its story with ${appTool("open_change")} and show its merge card as usual. Once its story is confirmed, the batch runs its checks at its held version plus the fix, and you hear if they fail. Approved at that version once they passed, the batch merges as it is, and changes approved meanwhile wait for the next batch. Otherwise, once approved, it joins the held batch behind the changes already there, the batch is combined again with nothing else, and its checks run again; changes approved meanwhile wait for the next batch.`;
  },
  fixApproved:
    "Recorded: this task's change is the held batch's fix, and its approved version already waits in line, so it joins the held batch now behind the changes already there, and changes approved meanwhile wait for the next batch. The batch is combined again and its checks run again; show no new merge card for this version.",
  fixAndSentBack: (count: number) =>
    `Sent back ${count === 1 ? "one change" : `${count} changes`}: each lost its approval and its crewmate was told the reason. Recorded: this task's change is the held batch's fix, and the batch stays held at its version, combining nothing, until it is approved. Push it, confirm its story with ${appTool("open_change")} and show its merge card as usual, unless its approved version already waits in line: then it joins at once. Once its story is confirmed, the batch runs its checks at its held version plus the fix, without the changes sent back; approved at that version once they passed, the batch merges as it is. Otherwise the batch is combined again with the fix and the remaining changes alone, and its checks run again; changes waiting in line go up in the next batch.`,
  sentBack: (count: number) =>
    `Sent back ${count === 1 ? "one change" : `${count} changes`}: each one's crewmate was told the reason, with its earlier send-backs and the batch's checks that never ran on it, and a kept approval waits for its repair. The rest of the batch is being combined again, with nothing from the line, and its checks run again; with no change left, the batch ends and the line forms the next one.`,
} as const;

/**
 * What check_change answers the project part of an absence declaration
 * (docs/forge.md, "A project with no checks").
 */
export const PROJECT_ABSENCE_WORDS = {
  recorded:
    "Recorded for the whole project: it runs no checks. Every later change in it reads no checks with nothing watched, and its merge card can go up at once. The captain sees this as Require pull request checks off in the project's settings and can turn it back on. The first check that runs on any of its changes ends the record.",
  already: "The project was already recorded as running no checks; that record stays as it was.",
  withPull:
    "Absence declaration refused: project true goes with your own change's declaration only. Leave pull out, or leave project out to declare this pull request's version alone.",
  elsewhere:
    "Project not recorded: the app keeps no settings for the project this change is published to, so its checks stay its own.",
  fileRequires:
    // i18n-exempt: a tool answer served to the agent, not shown to a person
    "Project not recorded: the repository's own .infinitary/settings.json sets requireChecks true, so its checks stay required. Only a change to that file turns them off.",
  ran: (names: readonly string[]) =>
    `Project not recorded: ${names.join(", ")} ran at this version, so the project runs checks.`,
} as const;

/** What check_change records beside a reading, each declared on its own terms. */
const DECLARATIONS = [
  "declaration",
  "diagnosis",
  "repair",
  "rerun",
  "conflictRepair",
  "captainGuidance",
] as const;

/**
 * The crewmate's check_change (git integration PR 1.2): the same reading
 * check_pr_ci takes and records - so the fact strip and check watch see
 * it - in words for the crewmate, with the declarations the crew sends
 * beside it and the merge reviews it prepares.
 */
export class CheckChangeTool {
  private readonly options: ChangeDeliveryOptions;

  constructor(
    private readonly context: ChangeContext,
    private readonly checks: ChangeChecks,
    private readonly reviews: MergeReviews,
  ) {
    this.options = context.options;
  }

  /**
   * The crewmate's check_change: the reading in the crewmate's words. A
   * missing sign-in is the captain's to fix: the crewmate reports it, never
   * signs in itself.
   */
  async checkForCrew(taskId: string, input: CheckChangeInput = {}): Promise<string> {
    // An answer to the project's held batch is the repair's own declaration:
    // read it before change and pull so a declaration sent beside pull,
    // skipRules, another declaration, absentChecks, or a non-current change is
    // refused in words and records nothing, never dropped. Naming the current
    // change is accepted because it changes nothing and is the id the
    // reading's facts hand back.
    if (input.batch) {
      const beside: string[] = [];
      if (input.change !== undefined) {
        const current = this.currentChangeId(taskId);
        if (!current || input.change.trim() !== current) beside.push("change");
      }
      for (const field of [
        "pull",
        "skipRules",
        ...DECLARATIONS,
        "absentChecks",
        "rebuild",
      ] as const) {
        if (input[field] !== undefined) beside.push(field);
      }
      if (beside.length)
        return `Batch declaration refused: send batch on its own, not beside ${beside.join(", ")}.`;
      return this.declareBatch(taskId, input.batch);
    }
    // A rebuild moves the change every later field would name, so it goes alone.
    if (input.rebuild) {
      const beside = (Object.keys(input) as (keyof CheckChangeInput)[]).filter(
        (field) => field !== "rebuild" && input[field] !== undefined,
      );
      if (beside.length) return REBUILD_WORDS.beside(beside);
      const rebuilt = await declareRebuild(this.context, taskId, input.rebuild);
      if ("refused" in rebuilt) return rebuilt.refused;
      // Work that merges locally has no checks to read.
      if (rebuilt.local) return rebuilt.moved;
      return [rebuilt.moved, await this.checkForCrew(taskId)].join("\n");
    }
    // The reading names the change it is of (INF-1873): one of this task's
    // own changes (INF-2490). Naming another pull request's change makes it
    // the current one, as naming its number does.
    if (input.change !== undefined) {
      const changes = this.options.tasks.changesFor(taskId.trim());
      if (changes.length === 0)
        return `${appTool("check_change")} refused: this task has no change record yet; leave change out.`;
      const named = changes.find((change) => change.id === input.change?.trim());
      if (!named)
        return `${appTool("check_change")} refused: "${input.change}" is not one of this task's changes; its changes are ${changes.map((change) => change.id).join(", ")}.`;
      const record = this.options.tasks.get(taskId.trim());
      const repo = named.repoId ? this.options.repos.get(named.repoId) : undefined;
      if (
        repo &&
        record &&
        named.handle?.number !== undefined &&
        !savedRequestAtRepo(
          record,
          publicationRepo(record, repo),
          named.handle.number,
          named.head.branch,
          named.handle.url,
        )
      )
        // i18n-exempt: a tool answer served to the agent, not shown to a person
        return "The saved pull request belongs to the project's former address. Name a pull request at the current address explicitly.";
      const review = record?.delivery?.mergeReviews
        ?.filter(
          (item) =>
            item.number === named.handle?.number &&
            item.branch === named.head.branch &&
            (item.repoId ?? record?.repoId) === named.repoId &&
            !item.skips,
        )
        .sort((a, b) => b.at - a.at)[0];
      if (record && named.head.branch !== record.branch && !review && input.pull === undefined) {
        // Its review is no longer kept: the change is read again by its
        // number, never swapped for the current one.
        if (named.handle?.number === undefined)
          return `${appTool("check_change")} refused: change "${named.id}" names no pull request to read; pass pull with its number.`;
        const beside = DECLARATIONS.filter((field) => input[field] !== undefined);
        if (beside.length)
          return `${appTool("check_change")} refused: change "${named.id}" is not the current change; read it first with change alone, then send ${beside.join(", ")}.`;
        if (input.absentChecks?.project) return PROJECT_ABSENCE_WORDS.withPull;
        return this.reviews.prepareReview(taskId, named.handle.number, input.absentChecks, {
          repoId: named.repoId,
        });
      }
      if (record && named.head.branch !== record.branch && review)
        this.context.select(record, review);
      else if (record && named.head.branch === record.branch)
        this.options.tasks.delivery.selectOwnChange(record.id, {
          number: named.handle?.number,
          headSha: named.versions.at(-1)?.head,
          base: named.base ?? undefined,
        });
    }
    if (input.pull !== undefined) {
      if (input.declaration) {
        const recorded = declareCheckAction(
          this.options.tasks,
          taskId,
          { declaration: input.declaration },
          this.context.now(),
        );
        if (!recorded.read) return recorded.text;
      }
      if (input.absentChecks?.project) return PROJECT_ABSENCE_WORDS.withPull;
      return input.skipRules
        ? this.reviews.prepareSkipReview(taskId, input.pull, input.skipRules)
        : this.reviews.prepareReview(taskId, input.pull, input.absentChecks);
    }
    if (input.skipRules) {
      return "Merge review refused: skipRules goes with pull, the pull request's number.";
    }
    // An absence declaration with no pull named is for this task's own pull
    // request (INF-1955): read against it, stored or refused in words,
    // never dropped.
    if (input.absentChecks) {
      const beside = DECLARATIONS.filter((field) => input[field] !== undefined);
      if (beside.length)
        return `Absence declaration refused: send absentChecks on its own, not beside ${beside.join(", ")}.`;
      return this.declareOwnAbsence(taskId, input.absentChecks);
    }
    const { conflictRepair, captainGuidance, ...checkInput } = input;
    let declared = "";
    // The captain's guidance is declared first: it may ride beside a repair.
    if (captainGuidance) {
      const located = this.context.locate(taskId);
      if ("said" in located) return located.said;
      const declaration = declareMergeGuidance(
        this.options.tasks,
        located.record.id,
        captainGuidance,
        this.context.now(),
      );
      if (!declaration.read) return declaration.text;
      declared = declaration.text;
      // Words that changed the work take the change out of its batch at once; words that left
      // it as it was let its batch, which kept it, look again now (docs/forge.md, "Words to a
      // change's crewmate").
      if (captainGuidance.impact === "changed-work")
        this.options.guidanceChangedWork?.(located.record.id);
      else {
        const target = this.options.tasks.get(located.record.id)?.delivery?.mergeAuthorization
          ?.target;
        if (target) void this.options.batches?.()?.pass(target.repoId);
      }
    }
    if (conflictRepair) {
      if (checkInput.declaration || checkInput.diagnosis || checkInput.repair || checkInput.rerun) {
        return [
          declared,
          "Check declaration refused: send a conflictRepair on its own, not beside a diagnosis, repair or rerun.",
        ]
          .filter(Boolean)
          .join("\n");
      }
      // The repair is of the approval whose version it starts from (INF-2746).
      standInFront(
        this.options.tasks,
        taskId.trim(),
        (item) => candidateHead(item) === conflictRepair.fromHead,
      );
      const located = this.context.locate(taskId);
      if ("said" in located) {
        const record = this.options.tasks.get(taskId.trim());
        const approval = currentCarefulApproval(record);
        const repo = approval && this.options.repos.get(approval.target.repoId);
        if (
          !record ||
          !approval ||
          !repo ||
          approval.target.origin !== "" ||
          this.options.tasks.policiesOf(record)?.delivery.value !== "local-only"
        )
          return located.said;
        await this.context.branchHome(record);
        const builtOn = approvedBaseCandidates(this.options.tasks, record, this.options.repos);
        const head = await git(repo.path, [
          "rev-parse",
          `refs/heads/${approval.target.branch}`,
        ]).catch(() => "");
        const base = await landingBranch(repo.path, branchWorkGoesInto(record, repo)).catch(
          () => undefined,
        );
        const tip =
          base && (await git(repo.path, ["rev-parse", `refs/heads/${base}`]).catch(() => ""));
        const facts = await lineageFacts(repo.path, {
          approvedHead: approval.head,
          ...conflictRepair,
          builtOn,
        }).catch(() => undefined);
        if (
          (!builtOn.includes(conflictRepair.newBase.trim()) &&
            tip !== conflictRepair.newBase.trim()) ||
          !facts ||
          head.trim() !== conflictRepair.toHead.trim() ||
          !this.recordDetachedRepair(record.id, approval, conflictRepair, facts)
        )
          // i18n-exempt: tool refusal served only to the crewmate
          return "Repair declaration refused: the declaration does not identify the current local repair.";
        // i18n-exempt: tool guidance served only to the crewmate
        if (conflictRepair.impact === "unknown") return detachedAssessmentWords;
        // i18n-exempt: tool guidance served only to the crewmate
        return "Local repair recorded for review history only. No merge permission carries. Run the local gate and show a new merge card.";
      }
      const { record, dir, repo, forge } = located;
      const keptBefore = standingAuthorization(record.delivery);
      const careful = currentCarefulApproval(record);
      const approvedHead = keptBefore?.approvedHead ?? careful?.head;
      const builtOn = approvedBaseCandidates(this.options.tasks, record, this.options.repos);
      await this.context.branchHome(record);
      const facts: LineageFacts =
        !approvedHead || !dir
          ? { known: false, why: "no approved head or project folder" }
          : await (this.options.lineageFacts ?? lineageFacts)(dir, {
              approvedHead,
              fromHead: conflictRepair.fromHead,
              toHead: conflictRepair.toHead,
              newBase: conflictRepair.newBase,
              ...(builtOn.length ? { builtOn } : {}),
              read: taskChangeReader(this.options, record),
            }).catch(
              (caught: unknown): LineageFacts => ({
                known: false,
                why: caught instanceof Error ? caught.message : String(caught),
              }),
            );
      const atTarget = Boolean(
        careful &&
          repo &&
          publicationRepo(record, repo).origin === careful.target.origin &&
          (await repairHeadIsCurrent(forge, careful.target, conflictRepair.toHead.trim()).catch(
            () => false,
          )) &&
          (builtOn.includes(conflictRepair.newBase.trim()) ||
            (await this.context
              .workBranch(repo, forge, record)
              .then((base) => forge.branchHead?.(careful.target.base ?? base))
              .catch(() => undefined)) === conflictRepair.newBase.trim()),
      );
      // Only a check that asked this change's story for the record holds the
      // repair on it; a project whose check files merely name the record lets
      // that check judge the published version.
      const requiresAttestation =
        atTarget && record.delivery?.presentation?.pipelineRecord === true;
      const currentRecord = this.options.tasks.get(record.id);
      // i18n-exempt: tool refusal served only to the crewmate
      if (!currentRecord) return "Repair declaration refused: task not found.";
      const keptNow = standingAuthorization(currentRecord.delivery);
      if (keptNow?.id !== keptBefore?.id || keptNow?.generation !== keptBefore?.generation)
        // i18n-exempt: tool refusal served only to the crewmate
        return "Repair declaration refused: the merge approval changed while the host read the repair.";
      const sameCareful = currentCarefulApproval(currentRecord)?.offerId === careful?.offerId;
      if (careful && sameCareful && !atTarget && conflictRepair.impact !== "changed-work")
        // i18n-exempt: tool refusal served only to the crewmate
        return "Repair declaration refused: the host could not verify the repaired head and its base at the approved destination.";
      if (careful && sameCareful && requiresAttestation) {
        requireRepairAttestation(
          this.options.tasks,
          currentRecord,
          careful,
          conflictRepair.toHead.trim(),
        );
        // i18n-exempt: delivery guidance served only to the crewmate
        declared = [
          declared,
          "This project’s current-version Careful attestation requires review and accepted proof of this repair.",
        ]
          .filter(Boolean)
          .join("\n");
      }
      if (
        !keptNow &&
        careful &&
        atTarget &&
        this.recordDetachedRepair(record.id, careful, conflictRepair, facts)
      ) {
        if (conflictRepair.impact === "unknown")
          return [declared, detachedAssessmentWords].filter(Boolean).join("\n");
        const read = await this.checks.run(record.id, "crewmate");
        return [
          declared,
          // i18n-exempt: tool guidance served only to the crewmate
          "Repair recorded for review history only. No kept merge approval stands. Drive checks green and offer the repaired version on a new merge card.",
          read.text,
        ]
          .filter(Boolean)
          .join("\n");
      }
      const target = keptNow?.target;
      const declaration = declareMergeRepair(
        this.options.tasks,
        record.id,
        conflictRepair,
        facts,
        this.context.now(),
        target ? this.options.repos.get(target.repoId)?.batch : undefined,
        atTarget && sameCareful,
      );
      if (!declaration.read) return [declared, declaration.text].filter(Boolean).join("\n");
      declared = [declared, declaration.text].filter(Boolean).join("\n");
      // A repair the approval now covers follows the part under it at its version.
      const kept = this.options.tasks.get(record.id)?.delivery?.mergeAuthorization;
      if (kept?.status === "standing" && candidateHead(kept) === conflictRepair.toHead.trim())
        await followBase(this.options.tasks, record.id, conflictRepair.toHead.trim());
    }
    if (checkInput.declaration || checkInput.diagnosis || checkInput.repair || checkInput.rerun) {
      const declaration = declareCheckAction(
        this.options.tasks,
        taskId,
        checkInput,
        this.context.now(),
      );
      if (!declaration.read) return declaration.text;
      declared = [declared, declaration.text].filter(Boolean).join("\n");
    }
    const run = await this.checks.run(taskId, "crewmate");
    const reading = run.signIn ? crewSignInText(run.signIn) : run.text;
    // The approval's state rides the crewmate's reading, so the head a
    // repair starts from is never a guess. Once the pull request it would
    // merge reads merged outside the app, nothing is left for it to merge,
    // repair or hold (INF-4161): the reading's merged words say what follows.
    const kept = standingAuthorization(this.options.tasks.get(taskId.trim())?.delivery);
    const mergedUnder =
      run.merged !== undefined && run.merged.pull.number === kept?.target.prNumber;
    const keptLine = kept && !mergedUnder ? keptApprovalLine(kept) : "";
    return [declared, reading, keptLine, await this.elsewhereLine(taskId)]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * INF-10458: a builder rebuilt its work on a new branch, and the readings
   * went on naming the old branch's failures as the task's. A reading of the
   * own change says so when the working copy has another branch checked out.
   */
  private async elsewhereLine(taskId: string): Promise<string> {
    const record = this.options.tasks.get(taskId.trim());
    if (!record?.branch || record.delivery?.checkTarget) return "";
    const checkedOut = await checkedOutBranch(this.options, record).catch(() => undefined);
    if (!checkedOut || checkedOut === record.branch) return "";
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    // Work that merges locally lands only the task's own branch, so another
    // checked out is never just a delivery of someone else's change (#1119).
    return opensPullRequest(deliveryForRecord(record, repo?.delivery, repo))
      ? REBUILD_WORDS.elsewhere(checkedOut, record.branch)
      : LOCAL_BRANCH_WORDS.elsewhere(record.branch, checkedOut);
  }

  /** The id of the change this task currently reads, or undefined when none is recorded. */
  private currentChangeId(taskId: string): string | undefined {
    const record = this.options.tasks.get(taskId.trim());
    if (!record) return undefined;
    const selected = record.delivery?.checkTarget;
    if (!selected) return this.options.tasks.changeFor(record.id)?.id;
    return this.context.changeRecordOf(record, {
      branch: selected.branch,
      number: selected.number,
      headSha: selected.headSha,
      url: null,
    })?.id;
  }

  /**
   * The crew's absence declaration for this task's own pull request, sent
   * with no pull named (INF-1955): matched to the pull request the task's
   * branch holds where the project lives, by its number, branch and the
   * declared version, and stored on an owned merge review exactly as one
   * named with pull is. A declaration the record cannot match is refused
   * in words; an empty hosted reading alone never registers it.
   */
  private async declareOwnAbsence(
    taskId: string,
    absent: NonNullable<CheckChangeInput["absentChecks"]>,
  ): Promise<string> {
    const located = this.context.locate(taskId, "check", "own");
    if ("said" in located) return located.said;
    const { record, branch, forge } = located;
    if (!forge.hasChecks)
      return `Absence declaration refused: ${forge.place ?? "where this project lives"} runs no checks, so there is nothing to declare; the reading already says so.`;
    let change: ForgeChange | null;
    try {
      change = await forge.changeFor(branch);
    } catch (caught) {
      if (isSignInForgeFailure(caught))
        return crewSignInText(this.context.signInFact(forge, record.repoId));
      const message = caught instanceof Error ? caught.message : String(caught);
      return `Absence declaration refused: could not read this task's pull request. ${message}`;
    }
    if (!change && this.context.ownBatch(taskId)) {
      const answer = await this.declareBranchAbsence(record, branch, forge, absent);
      const checked = { forge, change: { branch, headSha: absent.headSha, url: null } };
      return this.declareProjectAbsence(located, checked, absent, answer);
    }
    if (!change || change.number === undefined)
      return `Absence declaration refused: this task has no open pull request for its branch yet. Open it with ${appTool("open_change")} first, or name the pull request with pull.`;
    if (absent.headSha !== change.headSha)
      return `Absence declaration refused: it names ${absent.headSha}, but this task's pull request ${forge.label(change)} is at ${change.headSha}. Declare that version, with the evidence and the local gate run at it.`;
    const answer = await this.reviews.prepareReview(taskId, change.number, absent, {});
    return this.declareProjectAbsence(
      located,
      { forge, change },
      absent,
      answer.replace(/^Merge review refused:/, "Absence declaration refused:"),
    );
  }

  /**
   * The project part of the crew's own absence declaration (docs/forge.md,
   * "A project with no checks"): once this version's declaration is stored
   * and no check ran at it, the task's project keeps the record that it runs
   * no checks, naming this task, the version and the evidence. The host
   * carries what the crew declared; it never infers it from missing
   * workflows.
   */
  private declareProjectAbsence(
    located: Located,
    checked: CheckedChange,
    absent: NonNullable<CheckChangeInput["absentChecks"]>,
    answer: string,
  ): string {
    if (!absent.project) return answer;
    const record = this.options.tasks.get(located.record.id);
    // The version's own declaration, without the project's record: a refusal already said why.
    if (!record || !this.checks.absenceDeclared(record, checked)) return answer;
    const { project } = projectOf(located);
    if (!project) return [answer, PROJECT_ABSENCE_WORDS.elsewhere].join("\n");
    const reading = record.delivery?.checks;
    const ran =
      reading?.headSha === absent.headSha
        ? checksThatRan(reading.items).map((check) => check.name)
        : [];
    if (ran.length > 0) return [answer, PROJECT_ABSENCE_WORDS.ran(ran)].join("\n");
    const before = this.options.repos.get(project)?.noChecks;
    const after = this.options.repos.recordNoChecks(project, {
      at: this.context.now(),
      task: record.key || record.id,
      head: absent.headSha,
      evidence: absent.evidence.trim(),
    });
    if (after && !after.noChecks && fileManages(after, "requireChecks"))
      return [answer, PROJECT_ABSENCE_WORDS.fileRequires].join("\n");
    // The personal workspace takes no project settings.
    if (!after?.noChecks) return [answer, PROJECT_ABSENCE_WORDS.elsewhere].join("\n");
    return [answer, before ? PROJECT_ABSENCE_WORDS.already : PROJECT_ABSENCE_WORDS.recorded].join(
      "\n",
    );
  }

  /**
   * The repair's answer to its project's held batch (docs/forge.md,
   * "Batches of your own"): its own change is the batch's fix, the
   * changes at fault go back, each with its reason, or both at once. The host carries what
   * the repair declared; it judges neither the fault nor the fix.
   */
  private async declareBatch(
    taskId: string,
    batch: NonNullable<CheckChangeInput["batch"]>,
  ): Promise<string> {
    const record = this.options.tasks.get(taskId.trim());
    const batches = this.context.batches;
    const repoId = record?.repoId;
    const open = repoId && batches ? batches.record(repoId).open : undefined;
    if (!record || !repoId || !batches || !open?.hold) return BATCH_DECLARATION_WORDS.none;
    if (!batch.evidence.trim()) return BATCH_DECLARATION_WORDS.evidence;
    const back = batch.sendBack ?? [];
    const passed = batch.passed?.trim();
    if (batch.fix !== true && batch.fix !== false && back.length === 0 && !passed)
      return BATCH_DECLARATION_WORDS.one;
    if (batch.fix === false && back.length === 0 && !passed) {
      const refused = await batches.withdrawFix(repoId, record.id);
      // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
      if (refused) return `Batch declaration refused: ${refused}`;
      this.options.tasks.note(
        record.id,
        // i18n-exempt: internal task timeline note for crewmate tool action
        `Withdrew this task's fix declaration from the held batch: ${batch.evidence.trim()}`,
        { news: true },
      );
      return BATCH_DECLARATION_WORDS.fixWithdrawn;
    }
    // A declared fix is bound to the exact commit its task has committed now, so another task
    // that delivers that commit carries the declaration; one that cannot be read binds none.
    const at = batch.fix === true ? await this.context.ownCommit(record) : undefined;
    if (passed) {
      if (back.length) return BATCH_DECLARATION_WORDS.passedSentBack;
      // When withdrawing beside `passed`, check the withdrawal precondition before mutating
      // and withdraw only once `declarePassed` is accepted, reusing `withdrawFix`'s refusal words.
      if (
        batch.fix === false &&
        !batches.record(repoId).repairSet?.fixes.some((fix) => fix.taskId === record.id)
      ) {
        // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
        return `Batch declaration refused: ${NO_DECLARED_FIX_REFUSAL}`;
      }
      const beforeRecord = batches.record(repoId);
      const trialBefore = repairTrialOf(beforeRecord);
      // Withdrawing the fix that owns the early run drops that run, so refuse fix false beside
      // an early-run pass before recording anything.
      if (batch.fix === false && trialBefore && trialBefore.head === passed) {
        const ownsTrial =
          trialBefore.task === record.id ||
          beforeRecord.repairSet?.fixes.some(
            (fix) => fix.taskId === record.id && fix.trial?.head === passed,
          );
        if (ownsTrial) return BATCH_DECLARATION_WORDS.passedTrialWithWithdraw;
      }
      const refused = await batches.declarePassed(
        repoId,
        passed,
        batch.fix === true ? record.id : undefined,
        record.id,
        at,
      );
      if (refused === "other-version") {
        const current = batches.record(repoId);
        const heldHead = current.open?.hold?.head;
        const trialHead = repairTrialOf(current)?.head;
        return heldHead
          ? BATCH_DECLARATION_WORDS.passedOtherVersion(heldHead, trialHead)
          : BATCH_DECLARATION_WORDS.passed["other-version"];
      }
      if (refused) return BATCH_DECLARATION_WORDS.passed[refused];
      if (batch.fix === false) {
        const withdrawRefused = await batches.withdrawFix(repoId, record.id);
        // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
        if (withdrawRefused) return `Batch declaration refused: ${withdrawRefused}`;
      }
      const onTrial = Boolean(trialBefore && trialBefore.head === passed);
      return BATCH_DECLARATION_WORDS.passedRecorded(batch.fix === true, onTrial);
    }
    if (batch.fix === true && back.length === 0) {
      const refused = await batches.declareFix(repoId, record.id, at, open.hold.head);
      if (refused) return `Batch declaration refused: ${refused}`;
      this.options.tasks.note(
        record.id,
        `Declared this task's change the fix of the held batch: ${batch.evidence.trim()}`,
        { news: true },
      );
      const waits = batches.record(repoId);
      const approved =
        waits.line.some((entry) => entry.taskId === record.id) ||
        Boolean(waits.open?.members.some((member) => member.taskId === record.id));
      return approved ? BATCH_DECLARATION_WORDS.fixApproved : BATCH_DECLARATION_WORDS.fix;
    }
    const changes: { taskId: string; reason: string }[] = [];
    for (const item of back) {
      const named = this.options.tasks.resolve(item.task.trim());
      const reason = item.reason.trim();
      if (!named || !open.members.some((member) => member.taskId === named.id))
        return BATCH_DECLARATION_WORDS.notMember(
          item.task,
          open.members.map((member) => this.options.tasks.get(member.taskId)?.key ?? member.taskId),
        );
      if (!reason) return BATCH_DECLARATION_WORDS.reason(item.task);
      changes.push({ taskId: named.id, reason });
    }
    const refused = await batches.answer(
      repoId,
      { action: "send-back", head: open.hold.head, changes },
      batch.fix === true ? record.id : batch.fix === false ? { withdraw: record.id } : undefined,
      record.id,
      at,
    );
    if (refused) return `Batch declaration refused: ${refused}`;
    const sent = changes.length === 1 ? "one change" : `${changes.length} changes`;
    this.options.tasks.note(
      record.id,
      batch.fix === true
        ? `Sent ${sent} back from the held batch and declared this task's change its fix: ${batch.evidence.trim()}`
        : `Sent ${sent} back from the held batch: ${batch.evidence.trim()}`,
      { news: true },
    );
    return batch.fix === true
      ? BATCH_DECLARATION_WORDS.fixAndSentBack(changes.length)
      : BATCH_DECLARATION_WORDS.sentBack(changes.length);
  }

  private recordDetachedRepair(
    taskId: string,
    approval: NonNullable<ReturnType<typeof currentCarefulApproval>>,
    repair: MergeRepairDeclaration,
    facts: LineageFacts,
  ): boolean {
    const record = this.options.tasks.get(taskId);
    const current = currentCarefulApproval(record);
    if (
      !record ||
      !current ||
      current.offerId !== approval.offerId ||
      standingAuthorization(record.delivery) ||
      carefulRepairFrom(current) !== repair.fromHead.trim() ||
      repair.toHead.trim() === repair.fromHead.trim() ||
      !repair.validation.trim() ||
      !repair.evidence.trim() ||
      current.pendingAssessment ||
      !facts.known ||
      !facts.toHeadHere ||
      !facts.baseInTo ||
      unaccountedPaths(facts, repair.changedPaths).length
    )
      return false;
    recordCarefulRepair(
      this.options.tasks,
      record,
      current,
      {
        ...repair,
        fromHead: repair.fromHead.trim(),
        toHead: repair.toHead.trim(),
        at: this.context.now(),
        generation: 0,
        paths: {
          approved: facts.approvedPaths,
          repaired: facts.repairedPaths,
          ...(facts.approvedBase ? { approvedBase: facts.approvedBase } : {}),
        },
      },
      true,
    );
    return true;
  }

  /** Absence is recorded against the exact pushed branch head, never the batch. */
  private async declareBranchAbsence(
    record: TaskRecord,
    branch: string,
    forge: Forge,
    absent: NonNullable<CheckChangeInput["absentChecks"]>,
  ): Promise<string> {
    const evidence = absent.evidence.trim();
    const localGate = absent.localGate.trim();
    if (!forge.branchHead)
      return "Absence declaration refused: where this project lives has no branch to read.";
    let head: string;
    try {
      head = await forge.branchHead(branch);
    } catch (caught) {
      if (isSignInForgeFailure(caught))
        return crewSignInText(this.context.signInFact(forge, record.repoId));
      const message = caught instanceof Error ? caught.message : String(caught);
      return `Absence declaration refused: could not read this task's pushed branch. ${message}`;
    }
    if (!evidence || !localGate || absent.headSha !== head)
      return `Absence declaration refused: it must name this task's pushed branch at its current version, ${head}, with the workflow and changed-file evidence and the local gate run at that version.`;
    this.options.tasks.delivery.recordChangeEvidence(record.id, {
      branchAbsence: { branch, headSha: head, evidence, localGate },
    });
    const checks = await this.checks.run(record.id, "crewmate");
    return [
      checks.text,
      "Absence evidence stored for this version. A merge offer expresses the crew's judgment; this evidence grants no merge permission.",
    ].join("\n");
  }
}

// i18n-exempt: tool guidance served only to the crewmate
const detachedAssessmentWords =
  "Recorded for review history only. End your turn for one independent impact assessment. Do not redeclare this repair. This grants no merge permission.";

async function repairHeadIsCurrent(
  forge: Forge,
  target: { prNumber?: number; branch: string; base?: string },
  head: string,
): Promise<boolean> {
  if (target.prNumber === undefined) return (await forge.branchHead?.(target.branch)) === head;
  const change = await forge.changeFor(target.branch);
  return (
    change?.number === target.prNumber &&
    change.branch === target.branch &&
    change.headSha === head &&
    target.base !== undefined &&
    change.base === target.base
  );
}

/**
 * A repair declaration's closed facts, read with git in the project's own
 * repository - a crewmate's working copy shares its commits. Every read is
 * against the ORIGINAL approved head, so drift across repairs adds up.
 */
export async function lineageFacts(dir: string, question: LineageQuestion): Promise<LineageFacts> {
  const { approvedHead, fromHead, toHead, newBase } = question;
  const commit = async (sha: string) =>
    git(dir, ["cat-file", "-e", `${sha}^{commit}`]).then(
      () => true,
      () => false,
    );
  if (!(await commit(toHead))) {
    return {
      known: true,
      toHeadHere: false,
      baseInTo: false,
      approvedPaths: [],
      repairedPaths: [],
    };
  }
  for (const sha of [approvedHead, fromHead, newBase]) {
    if (!(await commit(sha))) return { known: false, why: `${sha} is not a commit here` };
  }
  const ancestor = async (older: string, newer: string): Promise<boolean> => {
    try {
      await git(dir, ["merge-base", "--is-ancestor", older, newer]);
      return true;
    } catch (caught) {
      if ((caught as { code?: unknown }).code === 1) return false;
      throw caught;
    }
  };
  const paths = async (from: string, to: string) =>
    (await git(dir, ["diff", "--name-only", "--no-renames", from, to]))
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  // Read from the version the approved head was built on, so a batch or a part under it is never counted.
  const approvedBase = await approvedChangeBase(dir, approvedHead, newBase, question.builtOn);
  // The branch is already home. Store both versions' readings with the
  // repair so a kept merge compares stored facts and does not read again.
  const read = question.read ?? readChangeReading;
  const [approvedReading, repairedReading] = await Promise.all([
    read(dir, approvedHead).catch(() => null),
    read(dir, toHead).catch(() => null),
  ]);
  return {
    known: true,
    toHeadHere: true,
    baseInTo: await ancestor(newBase, toHead),
    approvedBase,
    approvedPaths: await paths(approvedBase, approvedHead),
    repairedPaths: await paths(newBase, toHead),
    approvedReading,
    repairedReading,
  };
}
