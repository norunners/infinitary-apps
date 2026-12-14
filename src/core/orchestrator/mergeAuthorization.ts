import type { BatchRecord } from "@shared/batches";
import type { ChangeRecord } from "@shared/change";
import {
  MERGE_GUIDANCE_IMPACTS,
  type MergeGuidanceDeclaration,
  type MergeRepairDeclaration,
  type MergeRepairImpact,
  repairImpact,
} from "@shared/checkRepair";
import { failsAllowed, isRedCheckState, waitsToStart } from "@shared/checkSnapshot";
import { hasChangeRequests } from "@shared/forge";
import { changeHostOf, changeRequestHost, changeRequestHostAt } from "@shared/forgeKinds";
import { englishOf, type Said, said, saidLine, saidPart } from "@shared/i18n/said";
import type { MergeReview } from "@shared/mergeReview";
import { isHostAssessment } from "@shared/planCritique";
import { type KeptPullReview, reviewHolds, reviewWho } from "@shared/pullReview";
import { opensPullRequest, ownsBatches, type RepoDelivery } from "@shared/repos";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";
import { type ForgeRepo, forgeLocationOf } from "../forge";
import { currentChange } from "../storage/changeProjection";
import type {
  CompletionOffer,
  MergeAuthorization,
  MergeRepairAssessment,
  MergeRepairStep,
  MergeWait,
  TaskDelivery,
  TaskRecord,
} from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import type { TaskService } from "../tasks/taskService";
import {
  carefulRepairFrom,
  carefulRepairHistory,
  currentCarefulApproval,
  endedCarefulHistory,
} from "./carefulRepair";
import type { PrOutcome } from "./changeMerge";
import { BATCH_SENT_BACK_WORDS } from "./deliveryWakes";
import { approvalOwner } from "./mergeIssuerWords";
import { publicationRepo } from "./publicationRepo";
import { type GuidanceUnfit, unfitOf, type WakeBody } from "./wakes";

/**
 * The captain's kept merge approval (FI3-304, docs/delivery-rigor.md "A
 * kept merge approval"): the closed facts the host checks about it, kept
 * apart from the settle path that runs it (`./keptApproval.ts`,
 * `./keptMerge.ts`).
 *
 * - The candidate head is the approved head, or the newest repair the host
 *   accepted after it. No other head is ever merged on the approval.
 * - A repair is any new head after the approved one, declared on
 *   check_change: what it started from, what it pushed, the base it sits
 *   on, its impact on the approved work and its evidence. The host checks
 *   lineage, ancestry and the paths the change touches against the
 *   ORIGINAL approved change, so drift across several repairs is caught as
 *   surely as in one, and records the impact the crewmate declared: whether
 *   the repaired change still does what was approved is the crewmate's
 *   judgment (guard = builder; INF-493), never a parser's or a kind of
 *   repair the host names.
 * - A repair the crewmate cannot judge (`unknown`) is decided by one
 *   independent assessment the host commissions at that head (FI3-663,
 *   "uncertainty receives an independent bounded assessment"): its one
 *   typed line accepts the repair or ends the approval, so the merge
 *   neither waits on it forever nor runs on an unknown.
 */

/**
 * One of the task's pull requests, by its number (INF-2746): the current
 * change, the task's own change, or one a stored review names - with its
 * branch and that review. Undefined when the number names none of them.
 * A merge approval is kept to its own pull request through this, never to
 * whichever one is current.
 */
export function taskPull(
  record: TaskRecord,
  changes: readonly ChangeRecord[],
  number: number | undefined,
  binding?: Pick<NonNullable<CompletionOffer["destination"]>, "repoId" | "branch">,
): { branch: string; review?: MergeReview } | undefined {
  // An approval with no number is of the task's own pushed branch, which
  // merges in this person's batch (docs/forge.md, "Batches of your own").
  if (number === undefined) return record.branch ? { branch: record.branch } : undefined;
  const target = record.delivery?.checkTarget;
  const matches = (review: MergeReview) =>
    review.number === number &&
    (!binding ||
      ((review.repoId ?? record.repoId) === binding.repoId && review.branch === binding.branch));
  if (target && matches(target)) return { branch: target.branch, review: target };
  // The task's own pull request: the current change's number while it is
  // current, else the one its own change record names.
  const own = target
    ? changes.find((change) => change.head.branch === record.branch)?.handle?.number
    : record.delivery?.prNumber;
  if (
    own === number &&
    (!binding || (binding.repoId === record.repoId && binding.branch === record.branch))
  )
    return { branch: record.branch };
  const review = record.delivery?.mergeReviews?.find(matches);
  return review ? { branch: review.branch, review } : undefined;
}

/** Address-bound offers are never reinterpreted using the project's current address. */
export function matchesOfferDestination(
  record: TaskRecord,
  repo: ForgeRepo,
  offer: CompletionOffer,
  branch: string,
): boolean {
  if (offer.retired) return false;
  if (!offer.destination) return !hasChangeRequests(repo.host?.kind);
  return (
    offer.destination.origin === publicationRepo(record, repo).origin &&
    offer.destination.repoId === ("id" in repo ? repo.id : record.repoId) &&
    offer.destination.branch === branch
  );
}

/**
 * The offer a captain's merge click on this card approves (FI3-304): the
 * completion offer the host published after reading its known head, on a
 * pull request task (direct-pr or queue-pr) whose project lives on GitHub
 * or GitLab, for the change it was shown for, whoever opened it (INF-2490) -
 * with where that project lives. With the task's `changes`, that change may
 * be any of the task's pull requests (INF-2746: a click approves the pull
 * request its card showed); without them, only the current change.
 * Undefined where the click approves no head and is one attempt: a first
 * mate card, a seeded card, a plain Git host or an ambiguous baseline.
 */
export function approvableOffer(
  record: TaskRecord,
  repo: ForgeRepo | undefined,
  delivery: RepoDelivery | undefined,
  card: { cardId: string; offerId?: string | undefined },
  changes?: readonly ChangeRecord[],
  resolved?: ReturnType<typeof taskPull>,
): { baseline: CompletionOffer; host: string; owner: string; name: string } | undefined {
  if (!card.offerId || !opensPullRequest(delivery)) return undefined;
  if (!repo || !record.repoId || !hasChangeRequests(repo.host?.kind) || !record.branch)
    return undefined;
  const location = forgeLocationOf(publicationRepo(record, repo));
  if (!location.owner || !location.name || !location.host) return undefined;
  const baseline = record.delivery?.completionOffers?.find(
    (offer) => offer.cardId === card.cardId && offer.offerId === card.offerId,
  );
  if (!baseline) return undefined;
  const pull =
    resolved ??
    (changes ? taskPull(record, changes, baseline.prNumber, baseline.destination) : undefined);
  const branch = changes ? pull?.branch : currentChange(record.delivery, record.branch).branch;
  if (!branch || !matchesOfferDestination(record, repo, baseline, branch)) return undefined;
  if (baseline.prNumber === undefined) {
    // A pushed branch with no pull request of its own is approved only
    // where it merges in this person's batch (docs/forge.md, "Batches of
    // your own"); a pull request the task names by number is never batched.
    if (
      !delivery ||
      !ownsBatches(delivery, repo) ||
      record.delivery?.checkTarget ||
      currentChange(record.delivery, record.branch).number !== undefined
    )
      return undefined;
  } else if (
    changes ? !pull : baseline.prNumber !== currentChange(record.delivery, record.branch).number
  )
    return undefined;
  return {
    baseline,
    host: location.host,
    owner: location.owner,
    name: location.name,
  };
}

/**
 * The task's approvals with the one at `index` among the others put in
 * front (INF-2746): each approved pull request goes ahead on its own, and
 * the one in front is the one a run, a repair declaration or an assessment
 * acts on. The one that was in front goes back to the end of the others
 * (`toBack`, its turn passed) or just behind the new one. The captain's
 * guidance marks stay in front, so his words hold every merge on the task.
 * Undefined when nothing stands in front, its merge request is out, or no
 * other is at `index`.
 */
export function putInFront(
  top: MergeAuthorization,
  index: number,
  toBack = false,
): MergeAuthorization | undefined {
  const others = top.queued ?? [];
  const next = others[index];
  if (top.status !== "standing" || top.attempt || !next) return undefined;
  const rest = others.filter((_, at) => at !== index);
  const {
    queued: _others,
    guidance: _marks,
    queueRemovals: _removals,
    unsettled: _unsettled,
    ...stepped
  } = top;
  return {
    ...next,
    guidance: top.guidance,
    queueRemovals: top.queueRemovals,
    unsettled: top.unsettled,
    queued: toBack ? [...rest, stepped] : [stepped, ...rest],
  };
}

/**
 * The forge kind a managed project configured for a host's address (a
 * self-hosted GitLab's, say), when one did: what a host is, before its
 * public address.
 */
export type HostKindAt = (host: string) => string | null | undefined;

/**
 * The same pull request on the same host, owner and repository, compared as
 * the host reads them: a host that folds a project's owner and name, as
 * GitHub's and Bitbucket's do, matches them without regard to case
 * (`foldsNames`). The kind a managed project configured for that address
 * (`kindAt`) decides first, then the public host's, and a host neither
 * names reads as GitHub's, as a numbered request's identity does
 * (`requestIdentity`).
 */
export function samePullTarget(
  a: MergeAuthorization["target"],
  b: MergeAuthorization["target"],
  kindAt?: HostKindAt,
): boolean {
  if (a.host !== b.host || a.prNumber !== b.prNumber) return false;
  const folds = (
    changeRequestHost(kindAt?.(a.host)) ??
    changeRequestHostAt(a.host) ??
    changeHostOf(undefined)
  ).foldsNames;
  const fold = (word: string) => (folds ? word.toLowerCase() : word);
  return fold(a.owner) === fold(b.owner) && fold(a.name) === fold(b.name);
}

/**
 * The approval that replaces `previous` as the task's record, carrying every
 * merge sent whose outcome was never read back (INF-5193): `previous`'s own
 * attempt joins its unsettled list, kept by pull request, and the entry for
 * `next`'s pull request becomes `next`'s attempt, so it reads that merge back
 * before sending anything (`KeptMerge.reconcileAttempt`).
 */
export function carryUnsettled(
  previous: MergeAuthorization | undefined,
  next: MergeAuthorization,
  kindAt?: HostKindAt,
): MergeAuthorization {
  const same = (a: MergeAuthorization["target"], b: MergeAuthorization["target"]) =>
    samePullTarget(a, b, kindAt);
  let unsettled = [...(previous?.unsettled ?? []), ...(next.unsettled ?? [])];
  const keep = (entry: {
    target: MergeAuthorization["target"];
    attempt: NonNullable<MergeAuthorization["attempt"]>;
  }) => {
    unsettled = [...unsettled.filter((item) => !same(item.target, entry.target)), entry];
  };
  if (previous?.attempt) keep({ target: previous.target, attempt: previous.attempt });
  if (next.attempt) keep({ target: next.target, attempt: next.attempt });
  const own = unsettled.find((item) => same(item.target, next.target));
  const rest = unsettled.filter((item) => !same(item.target, next.target));
  return {
    ...next,
    ...(own ? { attempt: own.attempt } : {}),
    unsettled: rest.length > 0 ? rest : undefined,
  };
}

/**
 * Put the approval a declaration or an assessment is about in front
 * (INF-2746), when it is one of the others on the task.
 */
export function standInFront(
  tasks: TaskService,
  taskId: string,
  about: (authorization: MergeAuthorization) => boolean,
): void {
  const top = tasks.get(taskId)?.delivery?.mergeAuthorization;
  if (!top || about(top)) return;
  const index = top.queued?.findIndex(about) ?? -1;
  const front = index < 0 ? undefined : putInFront(top, index);
  if (front) tasks.delivery.recordPermissionRecords(taskId, { mergeAuthorization: front });
}

export function candidateHead(authorization: MergeAuthorization): string {
  return TaskGraph.newestApproved(authorization);
}

/** Whether `head` is the approved head or a repair the approval accepted. */
function coversVersion(authorization: MergeAuthorization, head: string): boolean {
  return (
    authorization.approvedHead === head ||
    authorization.lineage.some((step) => step.toHead === head)
  );
}

/**
 * Whether the approval's newest send-back still waits on its crewmate
 * (`MergeAuthorization.sentBack`): no repair was accepted after it and the
 * crewmate has not declared a newer covered version answers it. A repair
 * accepted in the same millisecond counts as before it, so the crewmate is
 * woken rather than left resting.
 */
export function sendBackOwed(authorization: MergeAuthorization): boolean {
  const sent = authorization.sentBack;
  if (!sent || sent.answered !== undefined) return false;
  return !authorization.lineage.some((step) => step.at > sent.at);
}

/** The approval with the send-back of `head` at `at` recorded, when it covers `head`. */
export function withSentBack(
  authorization: MergeAuthorization,
  head: string,
  at: number,
): MergeAuthorization {
  if (authorization.status !== "standing" || !coversVersion(authorization, head))
    return authorization;
  return { ...authorization, sentBack: { head, at } };
}

/**
 * Records a send-back of `head` from the project's batch on every standing
 * approval of the task that covers it, the one in front and those waiting
 * their turn: until its crewmate answers it, the kept merge does not rest
 * (INF-12070), so a passed run, the idle watch and the heartbeat reach it.
 */
export function recordSentBack(tasks: TaskService, taskId: string, head: string, at: number): void {
  const top = tasks.get(taskId)?.delivery?.mergeAuthorization;
  if (!top) return;
  const queued = top.queued?.map((other) => withSentBack(other, head, at));
  const front = withSentBack(top, head, at);
  const changed =
    front !== top || (queued ?? []).some((other, index) => other !== top.queued?.[index]);
  if (!changed) return;
  tasks.delivery.recordPermissionRecords(taskId, {
    mergeAuthorization: { ...front, ...(queued ? { queued } : {}) },
  });
}

/**
 * Every standing approval on the task (INF-2746): the one in front and the
 * others waiting their turn, each carrying the guidance marks the front
 * keeps, since the captain's words hold every merge on the task.
 */
export function standingApprovals(delivery: TaskDelivery | null | undefined): MergeAuthorization[] {
  const top = delivery?.mergeAuthorization;
  if (!top) return [];
  const others = (top.queued ?? [])
    .filter((other) => other.status === "standing")
    .map((other) => ({ ...other, guidance: top.guidance }));
  return top.status === "standing" ? [top, ...others] : others;
}

/**
 * The line a kept merge waits in, when every standing approval on the task
 * waits in one at its current version: this person's batch line (`queue`)
 * or the merge queue where the project lives (`host-queue`). The host or
 * the batch merges it from there, and only a send-back, a failed batch or
 * a removal from the queue needs the crewmate again, each with its own
 * wake. The front approval names the line; undefined when none stands or
 * any waits on something else.
 */
export function waitingInLine(
  delivery: TaskDelivery | null | undefined,
): { approval: MergeAuthorization; line: "queue" | "host-queue" } | undefined {
  const all = standingApprovals(delivery);
  const inLine = all.every(
    (kept) =>
      (kept.waiting?.on === "queue" || kept.waiting?.on === "host-queue") &&
      kept.waiting.head === candidateHead(kept),
  );
  const front = all[0];
  const line = front?.waiting?.on;
  if (!front || !inLine || (line !== "queue" && line !== "host-queue")) return undefined;
  return { approval: front, line };
}

/**
 * The waits a kept merge rests on (INF-10951): each moves without its
 * crewmate - the batch line, the host's merge queue, the review the host
 * requires, checks still running, or the host still working out the merge.
 * Every other wait needs the crewmate or a person.
 */
const RESTING_WAITS: ReadonlySet<MergeWait> = new Set([
  "queue",
  "host-queue",
  "review",
  "checks",
  "computing",
]);

/** Whether a kept merge's wait is one it rests on (`RESTING_WAITS`). */
export function restsOn(wait: MergeWait): boolean {
  return RESTING_WAITS.has(wait);
}

/**
 * The checks read on `head` are still running with none failed and none
 * waiting for a person to start it: a red check needs a repair, and a manual
 * one a person, so neither rests. An unread version does not rest either.
 */
function checksRunningClean(delivery: TaskDelivery | null | undefined, head: string): boolean {
  const reading = delivery?.checks;
  if (!reading || reading.headSha !== head || reading.problem) return false;
  return reading.items.every(
    (item) => !waitsToStart(item) && (!isRedCheckState(item.state) || failsAllowed(item)),
  );
}

/**
 * Whether the task's kept merge rests where the host or the batch merges it
 * on its own, so its idle crewmate is not stalled and its conversation can
 * end (INF-10951; docs/forge.md, "A requested merge"): every standing
 * approval waits at its current version on one of `RESTING_WAITS` - in a
 * line (`waitingInLine`), on the review its host requires (INF-8759), on
 * checks still running with none failed, or on the host still working out
 * whether it can merge - and none owes its crewmate an answer to a
 * send-back from its batch (`sendBackOwed`, INF-12070). `current` is what the
 * record names as the task's current version (`currentVersions`): once any
 * of it is a version no standing approval covers, the builder has moved past
 * the approved one, and the wait on that newer version is its own
 * (INF-9867). A version an approval
 * covered before an accepted repair is older, not newer: a review kept open
 * at the approved head does not end the rest once a rebase is accepted.
 */
export function keptMergeRests(
  delivery: TaskDelivery | null | undefined,
  current: readonly string[] = [],
): boolean {
  const all = standingApprovals(delivery);
  const approved = new Set(
    all.flatMap((kept) => [kept.approvedHead, ...kept.lineage.map((step) => step.toHead)]),
  );
  if (current.some((head) => !approved.has(head))) return false;
  return (
    all.length > 0 &&
    all.every((kept) => {
      // A send-back its crewmate has not answered owes work the line never does for it.
      if (sendBackOwed(kept)) return false;
      const head = candidateHead(kept);
      const on = kept.waiting?.on;
      return (
        on !== undefined &&
        RESTING_WAITS.has(on) &&
        kept.waiting?.head === head &&
        (on !== "checks" || checksRunningClean(delivery, head))
      );
    })
  );
}

/** `keptMergeRests` against what the record and its open children name as current. */
export function keptMergeRestsNow(
  record: TaskRecord,
  graph: { openChildren(id: string): readonly TaskRecord[] },
): boolean {
  return keptMergeRests(record.delivery, currentVersions(record, graph.openChildren(record.id)));
}

/**
 * The versions a task's record names as its current one (INF-9867): the
 * checked-out tip the host read ahead of the pushed head (`unpushed`), and
 * each open review's assignment. Every reviewer turn moves the assignment to
 * the builder's checked-out commit and a verdict is taken only at it, so the
 * assignment is never older than the review's last verdict, and a reviewer
 * returned to a newer version still names it after a turn with no verdict. A
 * repair assessment reads one repair of the approved change, whose own
 * declaration settles it, so it names none.
 */
export function currentVersions(
  record: Pick<TaskRecord, "delivery">,
  children: readonly Pick<TaskRecord, "id" | "shape" | "status" | "delivery">[],
): string[] {
  const reviews = children.filter(
    (child) =>
      child.shape?.kind === "review" &&
      !isHostAssessment(child.shape) &&
      child.status !== "done" &&
      child.status !== "dropped",
  );
  const read = reviews.map((review) => review.delivery?.headSha);
  return [record.delivery?.unpushed?.head, ...read].filter(
    (head): head is string => head !== undefined,
  );
}

/**
 * The standing approval that covers `head` of one of the task's pull
 * requests (INF-4018), in front or waiting its turn: the stored review a
 * merge card names, or the task's own change when `review` is undefined,
 * whose candidate head - the approved head or its newest accepted repair -
 * is that version. A merge card, a check-watch wake and the status line all
 * read this one fact.
 */
export function coveringApproval(
  record: TaskRecord | undefined,
  head: string | undefined,
  review?: string,
): MergeAuthorization | undefined {
  if (!record || !head) return undefined;
  const own =
    review === undefined ? currentChange(record.delivery, record.branch).number : undefined;
  return standingApprovals(record.delivery).find(
    (kept) =>
      kept.review?.id === review &&
      (own === undefined || own === kept.target.prNumber) &&
      candidateHead(kept) === head,
  );
}

/**
 * The approval of the task's own change that waits at `head` on the host's
 * branch rules (`protected`). The host announces nothing when its rules let
 * go, so a reading that finds the pull request clean at that version runs
 * the approval there and then, not at its next timed try (#1170).
 */
export function waitsOnRulesAt(
  record: TaskRecord | undefined,
  head: string,
): MergeAuthorization | undefined {
  const kept = coveringApproval(record, head);
  return kept?.waiting?.on === "protected" && kept.waiting.head === head ? kept : undefined;
}

/**
 * What failed at a version an approval covers (INF-4018): nothing, the
 * pull request's own checks, or the batch of this person's own that
 * carried the version, which no checks override passes (INF-3208;
 * docs/forge.md, "Batches of your own").
 */
export type CoveredFailure = "none" | "checks" | "batch";

/**
 * The step for a contributor's pull request its batch left out
 * (docs/forge.md, "An outside pull request in a batch"): nothing in their
 * code failed, so no changes are asked of them.
 */
export function coveredOutsideLeftOutStep(mode?: AppToolWordsMode): string {
  return `Put up no merge card and ask the contributor for no changes: their pull request was left out of its batch, as the batch check's words say, and nothing in their code failed. Where it no longer combines, bring it up to date on the author's branch where they allow edits and declare that update with ${appTool("check_change", mode)} conflictRepair, impact none; where their branch moved past the approved version, that newer version needs a new review with ${appTool("check_change", mode)} pull and a new merge card.`;
}

export const COVERED_OUTSIDE_LEFT_OUT_STEP = coveredOutsideLeftOutStep("tools");

export function coveredBatchStep(mode?: AppToolWordsMode): string {
  return `Put up no merge card: this version's batch failed with it alone, sent it back or left it out, as the batch check's words say, and no checks override passes a batch, so there is no Merge anyway. Fix the cause in a new version and declare it with ${appTool("check_change", mode)} conflictRepair: with impact none the approval goes ahead without a new card and the new version joins the project's next batch once its checks pass; with changed-work the approval ends and you put up a new merge card.`;
}

export const COVERED_BATCH_STEP = coveredBatchStep("tools");

/**
 * What a crewmate does instead of a merge card at a version an approval
 * covers (INF-4018): declare the captain's newer words; clear failed checks
 * by a declared repair, a rerun or the captain's recorded override; repair
 * a change its batch failed, sent back or left out (FAILED_BATCH_NOTE); or nothing,
 * since the app runs the merge once nothing holds it.
 */
export function coveredNextStep(
  kept: MergeAuthorization,
  failure: CoveredFailure,
  outside?: "failed" | "left-out",
): string {
  const stranded = strandedGuidance(kept);
  if (stranded !== undefined && pendingGuidance(kept) === undefined)
    // i18n-exempt: served to the crewmate, never shown to a person
    return `Put up no merge card and end your turn: the captain's guidance at mark ${stranded} never reached you, and the merge waits until the first mate puts it back on your lane and you declare the new mark it then carries.`;
  if (outstandingGuidance(kept) !== undefined)
    return `Put up no merge card: declare the impact of the captain's newer words with ${appTool("check_change")} captainGuidance instead.`;
  // An outside pull request's author repairs what their code fails; the reply asking them goes
  // on the captain's click. One left out failed nothing of theirs.
  if (failure === "batch" && outside === "left-out") return coveredOutsideLeftOutStep();
  if (failure === "batch" && outside) return BATCH_SENT_BACK_WORDS.outside;
  if (failure === "batch") return coveredBatchStep();
  if (failure === "checks" && kept.issuer === "autonomy")
    // i18n-exempt: repair guidance served to the crewmate
    return `Put up no merge card. Read the failed checks and fix failures in your change; declare a new version with ${appTool("check_change")} conflictRepair, or record an evidenced rerun with ${appTool("check_change")} rerun. If the remaining failures are not yours to fix and only the captain can pass the hold, ${appTool("report")} with needs_firstmate naming the checks and diagnoses and asking the first mate to set this task to ask first.`;
  if (failure === "checks")
    return `Put up no merge card: the approval waits for these checks. Push a fix and declare it with ${appTool("check_change")} conflictRepair, record a rerun with ${appTool("check_change")} rerun, or, when it is a Merge anyway case, report it naming each failed check and your diagnosis so the first mate records the captain's override; the approval then goes ahead without a new card.`;
  return "Put up no merge card and end your turn: the app runs the merge on that approval, with the project's batch where it merges in one, once nothing holds it; a new merge card is only for a new version.";
}

/**
 * The line every message to the crewmate about an approved version carries
 * (INF-4018): its check_change reading, a check-watch wake and the merge
 * card tool's refusal say the same words, from here.
 */
export function keptApprovalLine(kept: MergeAuthorization): string {
  const mark = pendingGuidance(kept);
  const stranded = strandedGuidance(kept);
  const repairAsk =
    kept.waiting?.on === "conflict"
      ? " Declare a repair that brings the change up to date with conflictRepair from that head."
      : kept.waiting?.on === "repair"
        ? " If the task's branch holds commits past that head that were never pushed, push them first. Declare the repair with conflictRepair from that head."
        : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  return `${kept.issuer === "autonomy" ? `${AUTONOMY_APPROVAL} The approval` : "The captain's merge approval"} is kept and covers ${candidateHead(kept)}${kept.waiting ? ` (the merge waits: ${kept.waiting.on})` : ""}.${repairAsk}${mark === undefined ? "" : ` Their guidance through mark ${mark} holds the merge until you declare its impact with captainGuidance.`}${stranded === undefined ? "" : ` Their guidance at mark ${stranded} never reached you: it holds the merge until the first mate puts it back on your lane and you declare the new mark it then carries.`}`;
}

export function standingAuthorization(
  delivery: TaskDelivery | null | undefined,
): MergeAuthorization | undefined {
  const authorization = delivery?.mergeAuthorization;
  return authorization?.status === "standing" ? authorization : undefined;
}

/**
 * Whether the standing approval says that the merge of pull request
 * `number` closes the task (INF-2744): the captain's click on its merge
 * card declared after close, or a merge of the task's own change declared
 * nothing. The approval's own declaration is the one writer of that fact.
 */
export function closingApprovalOn(
  delivery: TaskDelivery | null | undefined,
  number: number,
): MergeAuthorization | undefined {
  const authorization = standingAuthorization(delivery);
  if (!authorization || authorization.target.prNumber !== number) return undefined;
  return (authorization.after ?? (authorization.review ? "continue" : "close")) === "close"
    ? authorization
    : undefined;
}

/**
 * A standing approval as it ends - spent by its merge, or revoked,
 * invalidated or superseded - with no retry or wait left on it: the one
 * shape every end of an approval records. A merge spends its attempt;
 * any other end keeps it: a merge sent whose outcome was never read back is
 * not undone by the end, and the next approval of the same pull request
 * reads it back before sending again (`KeptApproval.authorizeMerge`).
 */
export function endedAuthorization(
  standing: MergeAuthorization,
  end: Pick<MergeAuthorization, "status" | "endedAt"> &
    Partial<Pick<MergeAuthorization, "reason" | "generation" | "holds" | "receipt">>,
): MergeAuthorization {
  return {
    ...standing,
    ...end,
    ...(end.status === "consumed" ? { attempt: undefined } : {}),
    retryAt: undefined,
    waiting: undefined,
  };
}

/**
 * The approval ended in a way that holds the task's merge for the captain
 * (FI3-304 section 2): he withdrew it, it was interrupted, his newer guidance
 * changed the work, or a repair changed it on a task that does not merge on
 * its own (`changedWorkHolds`). Project autonomy does not reach past that
 * hold - only a new click does.
 */
export function mergeHold(delivery: TaskDelivery | null | undefined): string | undefined {
  const authorization = delivery?.mergeAuthorization;
  if (!authorization?.holds) return undefined;
  if (authorization.status !== "revoked" && authorization.status !== "invalidated")
    return undefined;
  return authorization.reason ?? `${approvalOwner(authorization.issuer)} merge approval ended`;
}

/**
 * The newest mark of the captain's guidance its crewmate has not declared
 * yet (FI3-662), or undefined when none holds the merge.
 */
export function outstandingGuidance(authorization: MergeAuthorization): number | undefined {
  return pendingGuidance(authorization) ?? strandedGuidance(authorization);
}

/**
 * The newest mark past the declared one that the crewmate can still read:
 * marks are numbered one by one, and a set-aside mark never reaches it, nor
 * one its words left when they went back under a new mark.
 */
function pendingGuidance(authorization: MergeAuthorization): number | undefined {
  const guidance = authorization.guidance;
  if (!guidance) return undefined;
  const away = new Set([
    ...(guidance.stranded ?? []).map((entry) => entry.mark),
    ...(guidance.vacated ?? []),
  ]);
  for (let mark = guidance.latest; mark > guidance.declared; mark--)
    if (!away.has(mark)) return mark;
  return undefined;
}

/**
 * What of the captain's guidance holds a kept merge: the newest mark the crewmate was sent and
 * can declare, and the newest the lane set aside before it was read, which only the first mate's
 * next message puts back on its lane.
 */
export type GuidanceHold = { pending?: number; setAside?: number; unfit?: GuidanceUnfit };

export function guidanceHold(
  authorization: MergeAuthorization | undefined,
  unfit: (row: number) => GuidanceUnfit | undefined = () => undefined,
): GuidanceHold {
  if (!authorization) return {};
  const pending = pendingGuidance(authorization);
  const setAside = strandedGuidance(authorization);
  const why = unfitOf((authorization.guidance?.stranded ?? []).map((entry) => unfit(entry.row)));
  return {
    ...(pending !== undefined ? { pending } : {}),
    ...(setAside !== undefined ? { setAside } : {}),
    ...(why !== undefined ? { unfit: why } : {}),
  };
}

/** The newest mark the lane set aside unread, until the first mate puts its row back on the lane. */
export function strandedGuidance(authorization: MergeAuthorization): number | undefined {
  const stranded = authorization.guidance?.stranded ?? [];
  return stranded.length > 0 ? Math.max(...stranded.map((entry) => entry.mark)) : undefined;
}

/** Who sent a steer and how, in the typed terms the supervisor records. */
export type GuidanceSource = {
  actor: "firstmate" | "captain" | "supervisor";
  /** The Firstmate's steer named the captain's own words as its source. */
  captainWords?: boolean;
};

/**
 * Whether a steer is the captain's guidance (FI3-662), from typed facts
 * alone - never his words: his reply under a crewmate's card, his choice on
 * one, a line he types in the task's Crewmate tab,
 * and the Firstmate's steer that names his words as its source. His close of a
 * card is not a choice, and Continue is the host's own nudge, so neither
 * carries guidance.
 */
export function isCaptainGuidance(source: GuidanceSource, body: WakeBody): boolean {
  if (source.actor === "firstmate") return source.captainWords === true;
  if (source.actor !== "captain") return false;
  if (typeof body === "string") return true;
  return body.facts.kind !== "card-closed" && body.facts.kind !== "idle-nudge";
}

/**
 * The crewmate's declaration about the captain's guidance, checked as
 * closed facts and recorded on the task (FI3-662): the mark must be one the
 * host gave a message of his. `none` lifts the hold through that mark;
 * later marks still hold. `changed-work` ends the approval with a hold.
 */
export function declareMergeGuidance(
  tasks: TaskService,
  taskId: string,
  input: MergeGuidanceDeclaration,
  now: number,
): { text: string; read: boolean } {
  const task = tasks.get(taskId);
  if (!task) return { read: false, text: "Guidance declaration refused: task not found." };
  const authorization = task.delivery?.mergeAuthorization;
  if (authorization?.status !== "standing") {
    return {
      read: false,
      text: `Guidance declaration refused: no kept merge approval stands on this task${authorization?.reason ? ` (${authorization.reason})` : ""}.`,
    };
  }
  if (
    !Number.isInteger(input.mark) ||
    !MERGE_GUIDANCE_IMPACTS.includes(input.impact) ||
    !filled(input.evidence)
  ) {
    return {
      read: false,
      text: "Guidance declaration refused: give the mark the captain's message named, impact (none or changed-work) and evidence.",
    };
  }
  const guidance = authorization.guidance;
  if (!guidance || input.mark < 1 || input.mark > guidance.latest) {
    return {
      read: false,
      text: guidance
        ? `Guidance declaration refused: mark ${input.mark} is not one the captain's messages named; the newest is ${guidance.latest}.`
        : "Guidance declaration refused: no guidance from the captain holds this kept merge.",
    };
  }
  if (input.mark <= (guidance.from ?? 0)) {
    return {
      read: false,
      text: `Guidance declaration refused: mark ${input.mark} named the captain's guidance under an earlier merge approval; this approval's marks start at ${(guidance.from ?? 0) + 1}.`,
    };
  }
  if (guidance.vacated?.includes(input.mark)) {
    return {
      read: false,
      text: `Guidance declaration refused: the words mark ${input.mark} named now go under a newer mark, which you declare once you have read them.`,
    };
  }
  if (guidance.stranded?.some((entry) => entry.mark === input.mark)) {
    return {
      read: false,
      text: `Guidance declaration refused: the message with mark ${input.mark} was set aside before it reached you; the first mate puts it back on your lane under a new mark.`,
    };
  }
  const declared = {
    mark: input.mark,
    impact: input.impact,
    evidence: input.evidence.trim(),
  };
  if (input.impact === "changed-work") {
    const reason =
      "its crewmate declared that the captain's newer guidance changes the approved work";
    tasks.delivery.recordApprovedChangeReading(taskId, {
      ...endedCarefulHistory(task, authorization.card.offerId),
      mergeAuthorization: {
        ...authorization,
        status: "invalidated",
        reason,
        holds: true,
        endedAt: now,
        generation: authorization.generation + 1,
        guidance: { ...guidance, declared: Math.max(guidance.declared, input.mark) },
        waiting: undefined,
        retryAt: undefined,
      },
    });
    tasks.note(
      taskId,
      `${approvalOwner(authorization.issuer, true)} kept merge approval ended: ${reason}.`,
      {
        news: true,
        feed: true,
        data: { mergeGuidance: declared },
      },
    );
    return {
      read: true,
      // i18n-exempt: the declaration result served to the crewmate
      text: `Recorded: ${approvalOwner(authorization.issuer)} kept merge approval no longer covers this change. Do the work the captain's guidance asks, drive the checks green and put up a new merge card; ${authorization.issuer === "captain" ? "the captain decides again" : "the captain decides"}.`,
    };
  }
  const after = { ...guidance, declared: Math.max(guidance.declared, input.mark) };
  if (input.mark > guidance.declared) {
    tasks.delivery.recordPermissionRecords(taskId, {
      mergeAuthorization: {
        ...authorization,
        guidance: after,
        // The wait it stood on was this guidance: the next run reads every gate again.
        ...(authorization.waiting?.on === "guidance"
          ? { waiting: undefined, retries: undefined }
          : {}),
      },
    });
    tasks.note(
      taskId,
      `Its crewmate declared that the captain's guidance through mark ${input.mark} leaves the approved work as it was.`,
      { news: true, data: { mergeGuidance: declared } },
    );
  }
  const still = pendingGuidance({ ...authorization, guidance: after });
  const stranded = strandedGuidance({ ...authorization, guidance: after });
  return {
    read: true,
    text:
      still !== undefined
        ? `Recorded through mark ${input.mark}. The captain's newer guidance, mark ${still}, still holds the merge: read it and declare it too.`
        : stranded !== undefined
          ? // i18n-exempt: served to the crewmate, never shown to a person
            `Recorded through mark ${input.mark}. The captain's guidance at mark ${stranded} never reached you, so it still holds the merge until the first mate puts it back on your lane and you declare the new mark it then carries.`
          : `Recorded: the captain's guidance through mark ${input.mark} leaves the approved work as it was, so it no longer holds the merge. End your turn once the checks pass; the host merges by itself, with no new merge card.`,
  };
}

/** What `declareMergeRepair` needs read from git: closed facts only. */
export type LineageFacts =
  | { known: false; why: string }
  | {
      known: true;
      /** The repaired head is a commit in the project's repository here. */
      toHeadHere: boolean;
      /** The declared base is in the repaired head. */
      baseInTo: boolean;
      /** The version the approved head was built on, which its own difference is read from. */
      approvedBase?: string;
      /** The paths the approved change touches, against its own base. */
      approvedPaths: string[];
      /** The paths the repaired change touches, against the newer base. */
      repairedPaths: string[];
      /** The approved head's change reading, when this computer could read it. */
      approvedReading?: string | null;
      /** The repaired head's change reading, when this computer could read it. */
      repairedReading?: string | null;
    };

/** The git questions a declaration asks; `CheckChangeTool` answers them. */
export type LineageQuestion = {
  approvedHead: string;
  fromHead: string;
  toHead: string;
  newBase: string;
  /**
   * The versions the record says the approved change may have been built
   * on (`approvedBaseCandidates`): the part under it and each batch or
   * practice version it was rebuilt on. Its own base is the nearest of them
   * the approved head holds and where it leaves `newBase`
   * (`approvedChangeBase`); absent, it is read from where it leaves `newBase`.
   */
  builtOn?: string[];
  /**
   * Reads both versions' change readings as every carry gate does
   * (`taskChangeReader`); absent, they are read in the folder as last fetched.
   */
  read?: (dir: string, sha: string) => Promise<string | null>;
};

const filled = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/**
 * The paths that differ between the approved change and the repaired one
 * that the declaration does not name: a path either change touches and the
 * other does not. Empty when the declaration accounts for every one.
 */
export function unaccountedPaths(
  facts: { approvedPaths: string[]; repairedPaths: string[] },
  declared: string[],
): string[] {
  const approved = new Set(facts.approvedPaths);
  const repaired = new Set(facts.repairedPaths);
  const named = new Set(declared.map((path) => path.trim()));
  const differ = [
    ...facts.repairedPaths.filter((path) => !approved.has(path)),
    ...facts.approvedPaths.filter((path) => !repaired.has(path)),
  ];
  return [...new Set(differ)].filter((path) => !named.has(path)).sort();
}

/**
 * Whether a repair that changed the approved work holds the task's merge
 * for the captain (INF-9847): only when the task does not merge on its own
 * at that moment. A task that does merges its new merge card at green
 * through the one merge gate, as it would had the crewmate put up that card
 * without declaring the repair, whoever approved the earlier version. The
 * captain's withdrawal, an interruption and his newer guidance hold anyway.
 */
function changedWorkHolds(tasks: TaskService, taskId: string): boolean {
  const record = tasks.get(taskId);
  return !(record && tasks.policiesOf(record)?.autonomy.value);
}

/** Why a repair ended the approval, by who judged it changed: its crewmate or the assessment's verdict. */
type ChangedWorkWhy = "declared" | Exclude<NonNullable<MergeRepairAssessment["verdict"]>, "none">;

/**
 * The task's note for a changed-work end, worded where it is shown: whose
 * approval ended, why, and who decides the new merge card.
 */
function changedWorkNote(
  authorization: MergeAuthorization,
  why: ChangedWorkWhy,
  holds: boolean,
): { text: string; said: Said } {
  const approval = saidPart(
    authorization.issuer === "autonomy" ? "keptEndedApprovalApp" : "keptEndedApprovalYours",
  );
  const reason = saidPart(
    why === "declared"
      ? "keptEndedReasonDeclared"
      : why === "changed-work"
        ? "keptEndedReasonAssessedChanged"
        : why === "failed"
          ? "keptEndedReasonAssessedFailed"
          : "keptEndedReasonAssessedUnknown",
  );
  return saidLine(said(holds ? "keptEndedChanged" : "keptEndedChangedSelf", { approval, reason }));
}

/**
 * A repair declaration, checked as closed facts and recorded on the task
 * (FI3-304 section 3). `read` says whether check_change goes on to read
 * the checks at the new head, as a repair declaration's reading does.
 */
export function declareMergeRepair(
  tasks: TaskService,
  taskId: string,
  input: MergeRepairDeclaration,
  facts: LineageFacts,
  now: number,
  batch?: BatchRecord,
  repairAtTarget = false,
): { text: string; read: boolean } {
  const task = tasks.get(taskId);
  if (!task) return { read: false, text: "Repair declaration refused: task not found." };
  const authorization = task.delivery?.mergeAuthorization;
  if (authorization?.status !== "standing") {
    return {
      read: false,
      text: `Repair declaration refused: no kept merge approval stands on this task${authorization?.reason ? ` (${authorization.reason})` : ""}. Drive the checks green and put up the merge card when the work is ready.`,
    };
  }
  const impact = repairImpact(input.impact);
  if (
    !filled(input.fromHead) ||
    !filled(input.toHead) ||
    !filled(input.newBase) ||
    !filled(input.evidence) ||
    !filled(input.validation) ||
    !impact ||
    !Array.isArray(input.changedPaths) ||
    !input.changedPaths.every((path) => typeof path === "string")
  ) {
    return {
      read: false,
      text: "Repair declaration refused: give fromHead, toHead, newBase, impact (none, changed-work or unknown), changedPaths (may be empty), evidence and the validation you ran at toHead.",
    };
  }
  if (input.toHead === input.fromHead) {
    // A batch sent back an older version after the approval already covered this newer one:
    // nothing new to push, so declaring this version, once proved, answers the send-back.
    const tip = candidateHead(authorization);
    const sent = authorization.sentBack;
    if (
      sendBackOwed(authorization) &&
      sent &&
      sent.head !== tip &&
      input.toHead.trim() === tip &&
      impact === "none"
    ) {
      tasks.delivery.recordPermissionRecords(taskId, {
        mergeAuthorization: { ...authorization, sentBack: { ...sent, answered: now } },
      });
      return {
        read: true,
        text: `Recorded: ${tip} answers the send-back of ${sent.head}. The approval still covers ${tip}, which waits in line for the next batch; end your turn.`,
      };
    }
    return {
      read: false,
      text: "Repair declaration refused: toHead must be the new head you pushed, not the one you started from.",
    };
  }
  const repairedReading = facts.known ? (facts.repairedReading ?? undefined) : undefined;
  const approvedReading = facts.known ? (facts.approvedReading ?? undefined) : undefined;
  const step: MergeRepairStep = {
    fromHead: input.fromHead.trim(),
    toHead: input.toHead.trim(),
    newBase: input.newBase.trim(),
    impact,
    changedPaths: input.changedPaths.map((path) => path.trim()).filter(Boolean),
    evidence: input.evidence.trim(),
    validation: input.validation.trim(),
    generation: authorization.generation,
    at: now,
    ...(repairedReading ? { changeReading: repairedReading } : {}),
  };
  const approval = currentCarefulApproval(task);
  const tip = candidateHead(authorization);
  const told = batch?.rebuilds?.find((entry) => entry.taskId === taskId && entry.head === tip);
  const retired =
    told &&
    [told, ...(told.earlier ?? [])].some(
      (base) => base.on === step.newBase && base.restoredApproval === authorization.id,
    );
  const qualifies =
    approval &&
    repairAtTarget &&
    !retired &&
    outstandingGuidance(authorization) === undefined &&
    approval.target.branch === authorization.target.branch &&
    approval.target.prNumber === authorization.target.prNumber &&
    carefulRepairFrom(approval) === step.fromHead &&
    tip === step.fromHead &&
    facts.known &&
    facts.toHeadHere &&
    facts.baseInTo &&
    unaccountedPaths(facts, step.changedPaths).length === 0;
  const history = qualifies
    ? carefulRepairHistory(task, approval, step)
    : approval && step.impact === "changed-work"
      ? endedCarefulHistory(task, approval.offerId)
      : {};
  const patch = (
    next: Partial<MergeAuthorization>,
    note: string | { text: string; said: Said },
    feed = false,
  ) => {
    const latest = tasks.get(taskId)?.delivery;
    const versionReadings = { ...latest?.versionReadings };
    if (approvedReading) versionReadings[authorization.approvedHead] = approvedReading;
    if (repairedReading) versionReadings[step.toHead] = repairedReading;
    tasks.delivery.recordApprovedChangeReading(taskId, {
      mergeAuthorization: {
        ...authorization,
        ...(approvedReading && !authorization.changeReading
          ? { changeReading: approvedReading }
          : {}),
        ...next,
      },
      ...(approvedReading || repairedReading ? { versionReadings } : {}),
      ...history,
    });
    const line = typeof note === "string" ? { text: note } : note;
    tasks.note(taskId, line.text, {
      news: true,
      feed,
      data: { mergeRepair: step, ...("said" in line ? { said: line.said } : {}) },
    });
  };
  // The work changed: the approval no longer covers it, whatever the lineage.
  if (step.impact === "changed-work") {
    const reason = "its crewmate declared that its repair changed the approved work";
    const holds = changedWorkHolds(tasks, taskId);
    patch(
      {
        status: "invalidated",
        reason,
        holds,
        endedAt: now,
        generation: authorization.generation + 1,
        undecided: undefined,
        waiting: undefined,
        retryAt: undefined,
      },
      changedWorkNote(authorization, "declared", holds),
      true,
    );
    return {
      read: true,
      // i18n-exempt: served to the crewmate, never shown to a person
      text: `Recorded: ${approvalOwner(authorization.issuer)} kept merge approval no longer covers this change. Drive the checks green and put up a new merge card; ${holds ? "the captain decides again" : "this task merges on its own, so the app approves that card once its checks pass, unless that card asks the captain first"}.`,
    };
  }
  const undecided = authorization.undecided;
  // An unknown is the crewmate's last word on that repair: an independent
  // assessment decides it, never the crewmate's own later none.
  if (undecided && step.impact === "none") {
    return {
      read: false,
      text: `Repair declaration refused: you declared the repair to ${undecided.toHead} unknown, so an independent assessment decides it. End your turn; declare changed-work only if the work changed.`,
    };
  }
  if (
    undecided &&
    step.impact === "unknown" &&
    undecided.fromHead === step.fromHead &&
    undecided.toHead === step.toHead
  ) {
    return { read: true, text: unknownRecorded(step.toHead, authorization.issuer) };
  }
  if (step.fromHead !== tip) {
    return {
      read: false,
      text: `Repair declaration refused: a repair starts from ${tip}, the newest head ${approvalOwner(authorization.issuer)} approval covers. Declare the repair from that head, or changed-work if the work changed.`,
    };
  }
  // An already-undecided repair prevents reconciliation; a later unknown must not start an assessment here either.
  if (retired)
    return {
      read: false,
      // i18n-exempt: a declaration refusal served to the crewmate
      text: `Repair declaration refused: the rebuild on ${step.newBase} is no longer needed. The approval still covers ${tip}, not the late push. Keep the approved version published; if the branch has moved, report it rather than replacing the approval.`,
    };
  if (!facts.known) {
    return {
      read: false,
      text: `Repair declaration refused: the host could not read the repair's facts (${facts.why}). Make sure ${step.toHead} is committed in your working copy and try again.`,
    };
  }
  if (!facts.toHeadHere) {
    return {
      read: false,
      text: `Repair declaration refused: ${step.toHead} is not a commit in this project's repository. Commit and push the repair, then declare it.`,
    };
  }
  if (!facts.baseInTo) {
    return {
      read: false,
      text: `Repair declaration refused: ${step.newBase} is not in ${step.toHead}. newBase is the commit of the branch work goes into that the repaired change sits on, or the newest approved version of the task it was built on: name that one, or bring the change up to date with ${step.newBase} first.`,
    };
  }
  // The lineage holds, and the crewmate cannot tell what the repair did:
  // the host keeps the paths of both changes for the assessment to judge.
  if (step.impact === "unknown") {
    patch(
      {
        undecided: {
          ...step,
          paths: {
            approved: facts.approvedPaths,
            repaired: facts.repairedPaths,
            ...(facts.approvedBase ? { approvedBase: facts.approvedBase } : {}),
          },
        },
        waiting: { on: "evidence", head: step.toHead, at: now },
      },
      `The kept merge waits: the repair to ${step.toHead} was declared with an unknown impact, so an independent assessment decides it.`,
    );
    return { read: true, text: unknownRecorded(step.toHead, authorization.issuer) };
  }
  const unaccounted = unaccountedPaths(facts, step.changedPaths);
  if (unaccounted.length > 0) {
    return {
      read: false,
      text: `Repair declaration refused: these paths differ from the approved change and the declaration does not name them: ${unaccounted.join(", ")}. Name each in changedPaths if the repair needed it, give as newBase the base the repaired change sits on, or declare changed-work.`,
    };
  }
  patch(
    {
      lineage: [...authorization.lineage, step],
      undecided: undefined,
      waiting: undefined,
      retryAt: undefined,
      retries: undefined,
    },
    `${approvalOwner(authorization.issuer, true)} kept merge approval now covers ${step.toHead}: its crewmate declared that the repair leaves the approved work as it was, and the host checked its lineage.`,
  );
  return {
    read: true,
    text: `Repair accepted: ${approvalOwner(authorization.issuer)} kept merge approval now covers ${step.toHead}. Drive its checks green and end your turn; the host merges by itself, with no new merge card.`,
  };
}

/** What the crewmate hears once its unknown repair is recorded (FI3-663). */
function unknownRecorded(toHead: string, issuer: MergeAuthorization["issuer"]): string {
  return `Recorded as unknown, so the kept merge waits. Once your turn ends, the host asks an independent assessment of the repair at ${toHead}, and its verdict decides: none keeps ${approvalOwner(issuer)} approval and the host merges with no new card; anything else ends it, and you then put up a new merge card. End your turn now, and do not declare this repair again.`;
}

/**
 * How an independent repair assessment's report opens: its one typed line.
 * `conflict-only` is `none`'s older name, which an assessment asked before
 * INF-493 answers with.
 */
const ASSESSMENT_LINE = /^impact:\s*(none|conflict-only|changed-work|unknown)\b/i;

/**
 * The verdict an independent repair assessment's report states (FI3-663):
 * its first line, `impact: none|changed-work|unknown`. A report without it
 * states nothing, which the host reads as no verdict - and no verdict never
 * merges.
 */
export function parseRepairAssessment(report: string): MergeRepairImpact | "unstated" {
  const first =
    report
      .split(/\r?\n/)
      .map((line) => line.replace(/[*_`]/g, "").trim())
      .find((line) => line.length > 0) ?? "";
  const match = ASSESSMENT_LINE.exec(first);
  return (match && repairImpact(match[1]?.toLowerCase())) || "unstated";
}

/** How long an independent repair assessment may take before the approval stops waiting on it. */
export const ASSESSMENT_BOUND_MS = 60 * 60_000;

export function assessmentEndReason(
  verdict: Exclude<NonNullable<MergeRepairAssessment["verdict"]>, "none">,
): string {
  switch (verdict) {
    case "changed-work":
      return "an independent assessment found that its repair changed the approved work";
    case "unknown":
    case "unstated":
      return "an independent assessment could not show that its repair left the approved work as it was";
    case "failed":
      return "the independent assessment of its repair did not finish";
  }
}

/**
 * An independent assessment's verdict on the undecided repair, recorded on
 * the builder's approval (FI3-663). `none` accepts the repair into
 * the lineage - the host had checked its lineage when it was declared, and
 * the assessment judged every path either change touches - so the merge goes on
 * under every other gate; any other verdict ends the approval, holding the
 * merge for the captain only when the task does not merge on its own
 * (`changedWorkHolds`). A verdict about a repair
 * the approval no longer waits on - a newer repair, a newer approval, an
 * ended one - is stale and records nothing.
 */
export function decideMergeRepair(
  tasks: TaskService,
  builderId: string,
  assessorId: string,
  verdict: NonNullable<MergeRepairAssessment["verdict"]>,
  now: number,
):
  | { decided: "accepted"; head: string }
  | { decided: "ended"; head: string; reason: string; holds: boolean; app: boolean }
  | { decided: "stale" } {
  standInFront(tasks, builderId, (item) => item.undecided?.assessment?.taskId === assessorId);
  const authorization = standingAuthorization(tasks.get(builderId)?.delivery);
  const undecided = authorization?.undecided;
  if (!authorization || !undecided || undecided.assessment?.taskId !== assessorId) {
    return { decided: "stale" };
  }
  const assessment = { ...undecided.assessment, verdict, decidedAt: now };
  const builder = tasks.get(builderId);
  const approval = currentCarefulApproval(builder);
  const history =
    builder && approval?.repair?.impact === "unknown" && approval.repair.toHead === undecided.toHead
      ? verdict === "none" || verdict === "changed-work"
        ? carefulRepairHistory(builder, approval, { ...undecided, impact: verdict })
        : endedCarefulHistory(builder, approval.offerId)
      : {};
  if (verdict === "none") {
    const step: MergeRepairStep = {
      ...undecided,
      impact: "none",
      changedPaths: [
        ...new Set([
          ...undecided.changedPaths,
          ...(undecided.paths
            ? unaccountedPaths(
                {
                  approvedPaths: undecided.paths.approved,
                  repairedPaths: undecided.paths.repaired,
                },
                [],
              )
            : []),
        ]),
      ],
      assessment,
    };
    tasks.delivery.recordApprovedChangeReading(builderId, {
      ...history,
      mergeAuthorization: {
        ...authorization,
        lineage: [...authorization.lineage, step],
        undecided: undefined,
        waiting: undefined,
        retryAt: undefined,
        retries: undefined,
      },
    });
    tasks.note(
      builderId,
      `${approvalOwner(authorization.issuer, true)} kept merge approval now covers ${step.toHead}: an independent assessment found that the repair left the approved work as it was.`,
      { news: true, data: { mergeRepair: step } },
    );
    return { decided: "accepted", head: step.toHead };
  }
  const reason = assessmentEndReason(verdict);
  const assessed = { ...undecided, assessment };
  const holds = changedWorkHolds(tasks, builderId);
  tasks.delivery.recordApprovedChangeReading(builderId, {
    ...history,
    mergeAuthorization: {
      ...authorization,
      status: "invalidated",
      reason,
      holds,
      endedAt: now,
      generation: authorization.generation + 1,
      undecided: assessed,
      waiting: undefined,
      retryAt: undefined,
    },
  });
  const line = changedWorkNote(authorization, verdict, holds);
  tasks.note(builderId, line.text, {
    news: true,
    feed: true,
    data: { mergeRepair: assessed, said: line.said },
  });
  return {
    decided: "ended",
    head: undecided.toHead,
    reason,
    holds,
    app: authorization.issuer === "autonomy",
  };
}

export const MERGE_CHECKS_HOLD_REASON = "the checks have not all passed";

/**
 * The feed line for a click whose merge did not happen yet but whose
 * approval stands, in the vocabulary's words (never a raw failure). `place`
 * is where the project lives in the person's words ("GitHub", "GitLab", a
 * host's own address). The current check facts distinguish waiting for a fix
 * from waiting for results (captain F20/F27), never a separate crew verdict.
 * It is a line on the task's record, so the task's key names it (INF-1845).
 */
export function keptFeedLine(
  wait: MergeWait,
  place: string,
  checks?: string,
  review?: KeptPullReview,
): string {
  return englishOf(keptFeedSaid(wait, place, checks, review));
}

/**
 * The kept merge's feed line as a fact (`keptFeedLine`), worded where it is
 * shown; `place` empty names the project's host in the app's words. A
 * review wait names who it waits on from the task's kept `review`.
 */
export function keptFeedSaid(
  wait: MergeWait,
  place: string,
  checks?: string,
  review?: KeptPullReview,
): Said {
  const where = { place: place || saidPart("projectsHost") };
  switch (wait) {
    case "conflict":
      return said("keptConflict");
    case "repair":
      return said("keptRepair");
    case "evidence":
      return said("keptEvidence");
    case "checks":
      return checks === "red" ? said("keptChecksFailed") : said("keptChecks");
    case "cap":
      return said("keptCap");
    case "protected":
      return said("keptProtected", where);
    case "review": {
      const who = review && reviewHolds(review) ? reviewWho(review) : "";
      if (review?.state === "changes-requested")
        return who ? said("keptReviewChanges", { who }) : said("keptReviewChangesUnnamed");
      return who ? said("keptReview", { who }) : said("keptReviewUnnamed", where);
    }
    case "computing":
    case "transient":
    case "outcome":
      return said("keptUnclear", where);
    case "draft":
      return said("keptDraft");
    case "sign-in":
      return said("keptSignIn", where);
    case "refused":
      return said("keptRefused", where);
    case "guidance":
      return said("keptGuidance");
    case "queue":
      return said("keptQueueOwn");
    case "host-queue":
      return said("keptHostQueue", where);
    case "host-removed":
      return said("keptHostRemoved", where);
    case "questions":
      return said("keptQuestions");
  }
}

/**
 * What the Firstmate is told beside a checks wait of a change that was the
 * only one in its batch when the batch's checks failed (docs/forge.md,
 * "Batches of your own"): its own crewmate repairs it.
 */
export const FAILED_BATCH_NOTE =
  "The change's batch failed its checks with it alone, or sent it back. Merge anyway could do nothing there, so never offer or ask for it: the crewmate reads the failed checks on the batch's pull request and fixes the cause in a new version: one it declares unchanged joins the next batch under the kept approval once its checks pass, and a changed one ends the approval and goes up on a new merge card, which the app approves once its checks pass when the task merges on its own and the card does not ask the captain first, and the captain decides otherwise.";

// Autonomy can also take a merge card already on screen. Its issuer proves no captain click,
// not that the captain never saw a card; only a held story note was kept off the stack.
// i18n-exempt: issuer guidance shared by both agents
const AUTONOMY_APPROVAL =
  "Autonomy approved the merge, not the captain. A story note held off the stack has not shown the captain this version.";

// i18n-exempt: kept-approval guidance served to the first mate
export const KEPT_APPROVAL_WORDS = {
  captain:
    "The captain's merge approval is KEPT: the host merges by itself once the gates pass, so do not ask the captain to merge again or to put up a new card.",
  autonomy: `${AUTONOMY_APPROVAL} The approval is kept: the host merges by itself once the gates pass.`,
} satisfies Record<MergeAuthorization["issuer"], string>;

/**
 * What the Firstmate is told beside a wait on a kept approval: who moves
 * next, and that the captain is not asked for a second click. A checks wait
 * on a failed batch check carries what clears it (`batchNote`, INF-3208); a
 * wait on the branch rules carries whether the captain's sign-in may skip
 * them (`skip`, INF-4360), which steers the crewmate to the merge card that
 * skips them.
 */
export function keptNote(
  issuer: MergeAuthorization["issuer"],
  wait: MergeWait,
  head: string,
  place: string,
  checks?: string,
  batchNote?: string,
  skip?: PrOutcome["skip"],
  guidance: GuidanceHold = {},
): string {
  const kept = KEPT_APPROVAL_WORDS[issuer];
  const declare = `When the crewmate pushes a new version - brought up to date, or a fix for what stopped the merge - it declares the repair with check_change conflictRepair from ${head}: impact none keeps the approval; changed-work ends it and it puts up a new merge card, which the app approves once its checks pass when the task merges on its own and the card does not ask the captain first, and the captain decides otherwise.`;
  switch (wait) {
    case "conflict":
      return `${kept} Steer the crewmate to bring the branch up to date with the branch work goes into, rerun its validation, push, declare the repair, read the current check facts. ${declare}`;
    case "repair":
      return `${kept} The pull request is past the version the approval covers (${head}), or the task's branch holds commits past it that were never pushed. Steer the crewmate to push any such commits and declare what changed. ${declare}`;
    case "evidence":
      // i18n-exempt: tool guidance served only to the first mate
      return `${kept} The crewmate declared its repair from ${head} unknown. The host starts an independent impact assessment once its turn ends. Only when the task's current report says Careful review is owed does that review answer first; start it if none is open. The host starts the assessment if the review leaves it unanswered within an hour. Do not commission a review for a repair the host routes without routine review. none keeps the approval and the host merges after the gates pass; any other answer ends it and requires a new merge card.`;
    case "checks":
      if (checks === "red" && issuer === "autonomy" && !batchNote)
        // i18n-exempt: the first mate’s red-check recovery instruction
        return `${kept} For ${head}, the checks failed. The crewmate fixes failures in its change. When the remaining failures are not its own to fix and only the captain can pass the hold, it reports needs_firstmate with the checks and diagnoses, asking you to set this task to ask first. ${declare}`;
      return checks === "red"
        ? `${kept} For ${head}, the checks failed and the merge waits for a fix. The crewmate reads failed logs and fixes the cause; a changed version is declared as a repair.${batchNote ? ` ${batchNote}` : ""} ${declare}`
        : `${kept} For ${head}, ${MERGE_CHECKS_HOLD_REASON}. The crewmate reads missing results; the merge runs when its checks pass. ${declare}`;
    case "cap":
      return `${kept} A round cap holds the task: the captain's answer to the cap comes first, then the host merges.`;
    case "protected":
      if (skip?.may)
        return `${kept} ${place}'s rules on the main branch hold the merge, and ${place} says the captain's sign-in may skip every rule set that holds it, with squash allowed: ${skip.rules.map((rule) => `${rule.rule} (${rule.ruleset})`).join("; ")}. Steer the crewmate to prepare check_change skipRules at ${head} and put up its merge card, naming the rule ${place}'s refusal names: the kept approval never merges past the rules, so that card is the one new card this wait calls for, and only the captain's click on it sends the merge past the rules. Never ask the captain to get an approval or change the rule, and never merge another way, such as from a shell. If someone approves first, the host merges by itself and the crewmate's card finds nothing to skip.`;
      if (skip)
        return `${kept} ${place}'s rules on the main branch hold the merge (a required review or another protection), and the captain's sign-in cannot skip them: ${skip.why} The host tries again on its own; an approval or a change to the rule where the project lives clears it. Nothing is needed from the crewmate.`;
      return `${kept} ${place}'s rules on the main branch hold the merge (a required review or another protection); the host never bypasses them and tries again on its own. Nothing is needed from the crewmate.`;
    case "review":
      // i18n-exempt: served to the first mate, never shown to a person
      if (skip?.may)
        return `${kept} ${place} holds the merge for a review its rules require, and ${place} says the captain's sign-in may skip every rule set that holds it, with squash allowed: ${skip.rules.map((rule) => `${rule.rule} (${rule.ruleset})`).join("; ")}. The host reads the pull request every 5 minutes and merges ${head} on its own once the review clears it. Steer the crewmate to prepare check_change skipRules at ${head} and put up its merge card: the kept approval never merges past the rules, so that card is the one new card this wait calls for, and only the captain's click on it sends the merge past the rules. Never merge another way, such as from a shell, and never push just to bring the branch up to date while the review is pending unless ${place} reads it behind.`;
      // i18n-exempt: served to the first mate, never shown to a person
      return `${kept} ${place} holds the merge for a review its rules require: it merges ${head} on its own once the reviewers approve and ${place} reads it clean, reading the pull request every 5 minutes. Nothing is needed from the crewmate: it pushes nothing just to bring the branch up to date while the review is pending unless ${place} reads it behind. A changes request waits for the captain's word, unless the Pull request comments runbook hands it to the crewmate.`;
    case "computing":
    case "transient":
    case "outcome":
      return `${kept} ${place} gave no clear answer; the host reads it again on its own. Nothing is needed from you.`;
    case "draft":
      return `${kept} The pull request is a draft. For an approved prerequisite publication, the host marks it ready after current proof and independent review pass; otherwise the captain controls its draft status. Never ask the crewmate to change draft status through github_write.`;
    case "sign-in":
      return `${kept} The captain's ${place} sign-in is needed; the merge runs once they sign in again.`;
    case "refused":
      return `${kept} Steer the crewmate to fix the cause without changing the approved work; the host tries again when its turn ends. ${declare}`;
    case "guidance": {
      // i18n-exempt: served to the first mate, never shown to a person
      const setAside = `The captain's words at mark ${guidance.setAside} were set aside before the crewmate read them, so the merge also waits until your next steer_crewmate message to this task puts them back on its lane ahead of your message and the crewmate declares the new mark they then carry. Send it once the task can take messages again, and never send those words yourself.${guidance.unfit === "bare" ? " Words among them, alone, are longer than one order to a computer that runs work can carry, so they stay set aside while the task runs on such a computer: move_task it to this computer, whose orders have no such limit, before that message, or tell the captain their kept merge waits on words such a computer cannot take." : guidance.unfit === "context" ? " Words among them are too long for the order that would carry them now to the computer the task runs on, with what it carries beside them, such as pending answers listed beside them or the summary rule, or with the way that computer's link frames the order, so they stay set aside: your message puts them back once the order that would carry them then fits, as a steer into a turn running there carries the words alone, a prompt fits once less rides beside them, and that computer's link frames the order shorter once it speaks a shorter spelling or this app starts again and counts its orders from one; move_task it to this computer, whose orders have no such limit, if they must go sooner." : ""}`;
      if (guidance.pending === undefined && guidance.setAside !== undefined)
        return `${kept} ${setAside}`;
      // i18n-exempt: the first mate’s guidance-hold instruction
      const sent = `${kept} The captain gave the crewmate new guidance after ${issuer === "autonomy" ? "autonomy approved the merge" : "their click"}, and the merge holds until it declares that guidance's impact with check_change captainGuidance: none keeps the approval; changed-work ends it and it puts up a new merge card.`;
      return guidance.setAside !== undefined
        ? `${sent} The message itself told the crewmate. ${setAside}`
        : `${sent} The message itself told the crewmate, so nothing is needed from you unless it ends its turn without declaring.`;
    }
    case "queue":
      return `${kept} The project merges approved changes together: ${head} is in line for one batch pull request, as one commit of its own, and the host merges that pull request once its checks pass. A change the batch leaves out, or the only change of a batch whose checks fail, wakes its crewmate; a failed batch of several is told to you once. Nothing is needed from you now. ${declare}`;
    case "host-queue":
      return `${kept} ${place} took ${head} into the merge queue of its branch: it is queued there, not merged. ${place} merges it once the queue's own checks pass, and the task closes then; the host reads the queue on its own and sends nothing again meanwhile. Nothing is needed from you or the crewmate. ${declare}`;
    case "questions":
      // i18n-exempt: a note served to the first mate, not shown to a person
      return `${kept} The review's questions about the task still wait on the captain's answers, and the merge waits for them: the host runs it once they are answered. Nothing is needed from you or the crewmate.`;
    case "host-removed":
      return `${kept} ${place} removed ${head} from the merge queue of its branch without merging it, and the host sends nothing again at that version on its own. Steer the crewmate to read why on the pull request's page (failed checks of the queue's group, a conflict with the branch, or someone removed it). A fault in the change it fixes in a new version, which the host sends to the queue once its repair is declared; with nothing left to change, it answers the removal with check_change's answered verdict at ${head}, and the host sends that version to the queue once more when its turn ends. ${declare}`;
  }
}

/**
 * The kept-merge stops the host sends the task itself as a typed repair row
 * (INF-10951 part 2; docs/forge.md, "A repair of an approved change"): only
 * a new version clears them, and nobody but the crewmate makes one.
 */
export type RepairStop = "conflict" | "repair" | "host-removed";

export function isRepairStop(wait: MergeWait): wait is RepairStop {
  return wait === "conflict" || wait === "repair" || wait === "host-removed";
}

/** What the first mate is told of a repair stop the host already sent the crewmate. */
export function keptStopSentNote(head: string, issuer: MergeAuthorization["issuer"]): string {
  // i18n-exempt: served to the first mate, never shown to a person
  return `${KEPT_APPROVAL_WORDS[issuer]} The host sent this stop at ${head} to the task's own crewmate as a repair: when the builder's conversation has ended while the approval waited, the repair opens in a fresh conversation on the same task. Nothing is needed from you: steer nothing about it unless the crewmate asks.`;
}

/** Waits the tick reads again on its own, and how soon. */
const TIMED_WAITS: Partial<Record<MergeWait, number>> = {
  // An independent assessment that stopped without answering, or ran past
  // its bound, wakes nothing either (FI3-663).
  evidence: 10 * 60_000,
  refused: 10 * 60_000,
  protected: 5 * 60_000,
  review: 5 * 60_000,
  computing: 60_000,
  transient: 60_000,
  outcome: 60_000,
  "sign-in": 10 * 60_000,
  draft: 10 * 60_000,
  // A change in line is read again here: its place moves with the batch, not with a check of its own.
  queue: 10 * 60_000,
  // The host's own merge queue tells the app nothing: its place there is read again.
  "host-queue": 60_000,
  // The check watch stops at its bound, and a resting builder has no turn to
  // read the checks again (INF-10951), so the kept merge reads them itself.
  checks: 10 * 60_000,
};

const MAX_RETRY_MS = 30 * 60_000;

/**
 * A wait only a read ends, since the host announces nothing: how far apart
 * its reads may grow, which is how late the app can learn the host merged
 * or now lets the merge go.
 */
const READ_ONLY_WAITS: Partial<Record<MergeWait, number>> = {
  "host-queue": 5 * 60_000,
  // An approval where the project lives announces nothing to the app either.
  review: 5 * 60_000,
  // Nor do the branch's rules letting go, which can be moments after the
  // checks pass: a longer back-off lands the merge long after the host allows it (#1170).
  protected: 5 * 60_000,
};

export function retryAfter(wait: MergeWait, retries: number, now: number): number | undefined {
  const base = TIMED_WAITS[wait];
  if (base === undefined) return undefined;
  return now + Math.min(base * 2 ** Math.min(retries, 5), READ_ONLY_WAITS[wait] ?? MAX_RETRY_MS);
}

/**
 * Waits that need someone to move whom nothing else wakes, so the Firstmate
 * hears of each once per head: not the checks (the check watch wakes the
 * crewmate), not an unknown impact (the host's independent assessment
 * decides it), not a hiccup or a cap (the tick and the cap's own wake
 * handle those).
 */
export function wakesFirstmate(wait: MergeWait): boolean {
  return (
    wait === "conflict" ||
    wait === "repair" ||
    wait === "refused" ||
    wait === "sign-in" ||
    wait === "protected" ||
    wait === "review" ||
    wait === "draft" ||
    wait === "host-removed"
  );
}
