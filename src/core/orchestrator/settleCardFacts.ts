import { BATCH_CHECK, type BatchSendBackFact, batchKindOf } from "@shared/batches";
import {
  type Card,
  MERGE_ANYWAY_ACTION,
  MERGE_HELD_MARK,
  mergeEffectOf,
  SETTLE_FACT_VALUE_CLASS,
  SETTLE_FACTS_OPEN,
  SETTLE_LEVELS,
  type SettleFact,
  type SettleLevel,
  splitSettleFacts,
  type TaskFactsPart,
  takesTaskFacts,
  taskFactsPartOf,
  withMergeClosesLine,
} from "@shared/cards";
import type { ChangeReceipt, ChangeRecord } from "@shared/change";
import {
  CHECKS_ABSENT_WORDS,
  CHECKS_UNREADABLE_WORDS,
  checkSnapshotState,
  currentCheckSummary,
  ownChecks,
} from "@shared/checkSnapshot";
import {
  checksDuration,
  checksFinishedAgo,
  checksRestWords,
  checksSpanOf,
  checksSpanWords,
} from "@shared/checksSpan";
import { type FactDotState, factDotSvg } from "@shared/factDot";
import { changePageUrl } from "@shared/forgeKinds";
import { overrideCellWords, overrideWords, standingOverride } from "@shared/holds";
import { formatList } from "@shared/i18n/format";
import { englishOf, type Said, said, saidMark, saidPart, saidWords } from "@shared/i18n/said";
import { HELD_LINE, heldMerges, mergeActionsOf } from "@shared/mergeHeld";
import {
  type ProjectFileChange,
  type ProjectSettingChange,
  projectFileReach,
  projectSettingSaid,
} from "@shared/projectFiles";
import {
  codeOwnerHandles,
  type KeptPullReview,
  offersReviewDraft,
  reviewerHandle,
  reviewWho,
} from "@shared/pullReview";
import { opensPullRequest, type RepoDelivery } from "@shared/repos";
import {
  BATCH_CHECK_WORDS,
  CHECK_WORDS,
  CHECKS_NOT_READ_WORDS,
  changeLinesShortWords,
  changeLinesWords,
  DEFAULT_WORKSPACE_WORD,
  MERGE_ANYWAY_WORDS,
  REVIEW_EARLIER_WORDS,
  REVIEW_WORDS,
  RIGOR_REFERENCE_WORD,
  RIGOR_WORDS,
  RUN_WATCH_WORDS,
  reviewSameFilesWords,
} from "@shared/vocabulary";
import { goesIntoOwnBranch } from "@shared/workingBranch";
import { changeLineBatchBases } from "../batches/line";
import { recordSections } from "../forge/recordSections";
import type { EmittedCardInput } from "../session/tools";
import { currentChange, currentReceipt, mergingClose } from "../storage/changeProjection";
import type { RunWatch, TaskDelivery, TaskRecord } from "../storage/taskRecords";
import { crewFilingStateOf } from "../tasks/queueWait";
import { TaskService } from "../tasks/taskService";
import { escapeCardText } from "./cardText";
import { checkVerdicts } from "./checkVerdicts";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { offeredDraftReview, offeredPullReview } from "./pullReviews";
import { reviewCoversHead, reviewPassesUnpushed, reviewSameFilesAt } from "./reviewCarry";

/**
 * What a settle card carries from the record rather than its author's words
 * (contract v2.0, captain ruling D4; the fact strip at v2.7): the facts the
 * host holds about its task - project, crewmate model, posture, PR link, CI
 * state - with the app's line saying whether its merge closes the task
 * (INF-2490), the words its merge reads now (INF-23), and Merge anyway
 * beside the merge while the host offers it (INF-1137 friction 6). The card
 * stack applies them when a card is emitted and again whenever the task's
 * record changes; they never come from an agent.
 */

/** What the facts are read from: the task's record and the stack, never the card's words. */
export type SettleFactsReading = {
  /** The task's fact strip now, as much of it as the card carries (`taskFactsPartOf`). */
  facts: (part: TaskFactsPart) => string | undefined;
  /** Whether something besides this card keeps the task open past its merge (INF-2525). */
  othersOpen: () => boolean;
  /** The words a settle card's merge reads now, when the host names it; undefined leaves it. */
  mergeLabel?: (card: Card) => string | undefined;
  mergeAnyway?: (card: Card) => boolean;
  /**
   * Why a merge card no longer shows its task's current change
   * (`MergeBehind`): null while it shows it, undefined when the card has
   * no offer to compare.
   */
  behind?: (card: Card) => MergeBehind | null | undefined;
  /** The rows of work the crew filed under the task's name now (`SettleFacts.followupNotice`). */
  followups?: () => string | undefined;
  /** The titles of the review's questions about the task still waiting on the captain. */
  reviewQuestions?: () => readonly string[];
};

/**
 * Why an open merge card no longer shows its task's current change
 * (INF-4031): the one fact its click and its drawing both read
 * (`CardActions.mergeBehind`). A push since the card went up, or another of
 * the task's pull requests current now, refuses its click, so the card holds
 * its Merge until it is redrawn; a newer story at the same version keeps the
 * click (INF-3623) and only asks for the redraw.
 */
export type MergeBehind = {
  /**
   * `earlier`: an earlier version of Infinitary saved the card's offer
   * without where its change lives, so its click approves nothing until the
   * card is shown again, though the change itself did not move.
   * `unpushed`: the task's working copy holds commits newer than the card's
   * version that were never pushed (INF-7438), so a merge would leave them out.
   * `committed`: a local-only change's working copy is at a newer commit
   * than the card's version (#483), which no push ever names.
   */
  why: "pushed" | "other" | "earlier" | "unpushed" | "committed" | "story";
  /** The version the card showed. */
  shown?: string;
  /** The change's version now, when the record names one. */
  current?: string;
  /** The newest story revision of the change, which a redraw would show. */
  newest?: number;
  /** Where that revision's publication stands, which a redraw on a hosted project waits for. */
  published?: string;
};

/** Whether a reason refuses the card's click, and so holds its Merge. */
export function holdsMerge(behind: MergeBehind | null | undefined): behind is MergeBehind {
  return behind != null && behind.why !== "story";
}

/** The held line itself, keeping the merges it took off. */
export function heldLine(
  why: "pushed" | "other" | "earlier" | "unpushed" | "committed",
  merges: Card["actions"],
): string {
  const kept = escapeCardText(JSON.stringify(merges));
  const words = said(
    why === "pushed"
      ? "mergeHeldPushed"
      : why === "earlier"
        ? "mergeHeldEarlier"
        : why === "unpushed"
          ? "mergeHeldUnpushed"
          : why === "committed"
            ? "mergeHeldCommitted"
            : "mergeHeldOther",
  );
  return `<p class="inf-panel" ${MERGE_HELD_MARK}="${kept}">${saidMark(words, "strong")}</p>`;
}

/**
 * The line a merge card carries while the review's questions about its task
 * wait on the captain (INF-5396's audit, finding 2): each question by its
 * title, since the merge waits for their answers.
 */
const REVIEW_QUESTIONS_LINE = /<div class="inf-panel" data-merge-waits[^>]*>[\s\S]*?<\/ul><\/div>/;

function reviewQuestionsLine(titles: readonly string[]): string {
  if (titles.length === 0) return "";
  const items = titles.map((title) => `<li>${escapeCardText(title)}</li>`).join("");
  return `<div class="inf-panel" data-merge-waits style="margin-bottom: var(--space-3)">${saidMark(said("mergeWaitsForReview"), "p")}<ul>${items}</ul></div>`;
}

/** The work-filed rows a merge card carries (`SettleFacts.followupNotice`): each row closes on its last span. */
const FOLLOWUPS = /<div class="inf-followups" data-followups>[\s\S]*?<\/span><\/div><\/div>/;

/**
 * A card with the facts the record holds now: its strip replaced in place,
 * its merge relabeled, and Merge anyway standing beside the merge or gone.
 * The same card back when nothing moved, and any card that takes no task
 * facts as it is.
 */
export function settleCardFacts(card: Card, read: SettleFactsReading): Card {
  if (!takesTaskFacts(card)) return card;
  // The merge of the task's current change, whose words the checks draw.
  const merges = (action: Card["actions"][number]) => {
    const merge = mergeEffectOf(action);
    return merge !== undefined && !merge.review && !action.passes;
  };
  // The follow-up rows follow the record like the strip (INF-4031): a row
  // whose task closed goes, and the rows go when none is open.
  if (read.followups && FOLLOWUPS.test(card.body)) {
    const rows = read.followups() ?? "";
    const body = card.body.replace(FOLLOWUPS, () => rows);
    if (body !== card.body) card = { ...card, body };
  }
  // A card behind its change holds its Merge (INF-4031): the click would
  // only be refused, so no such button is left, and one line says why. A
  // card current again gets back the merge the line kept; a line on a card
  // with no offer to compare is dropped and brings nothing back.
  const line = HELD_LINE.test(card.body);
  const behind = line || card.actions.some(merges) ? read.behind?.(card) : undefined;
  if (line && read.behind && !holdsMerge(behind)) {
    const ids = new Set(card.actions.map((action) => action.id));
    const back = behind === undefined ? [] : (heldMerges(card.body) ?? []);
    card = {
      ...card,
      body: card.body.replace(HELD_LINE, ""),
      actions: [...back.filter((action) => !ids.has(action.id)), ...card.actions],
    };
  } else if (line && holdsMerge(behind)) {
    // The line follows its reason while it holds (INF-8206's review): a
    // card held for unpushed commits says a newer version was pushed once
    // the push lands, never that the commits still need pushing.
    const why = behind.why === "story" ? "pushed" : behind.why;
    const body = card.body.replace(HELD_LINE, () => heldLine(why, heldMerges(card.body) ?? []));
    if (body !== card.body) card = { ...card, body };
  } else if (holdsMerge(behind) && card.actions.some(merges)) {
    const taken = card.actions.filter(merges);
    card = {
      ...card,
      body: line
        ? card.body
        : `${heldLine(behind.why === "story" ? "pushed" : behind.why, taken)}${card.body}`,
      actions: card.actions.filter((action) => !merges(action) && action.passes !== "checks"),
    };
  }
  // The review's open questions follow the record like the strip: a merge
  // card names each while it waits on the captain, and drops the line once
  // they are answered.
  const offersMerge = mergeActionsOf(card).length > 0;
  if (read.reviewQuestions && (offersMerge || REVIEW_QUESTIONS_LINE.test(card.body))) {
    const titles = offersMerge ? read.reviewQuestions() : [];
    const line = reviewQuestionsLine(titles);
    const rest = card.body.replace(REVIEW_QUESTIONS_LINE, "");
    const body = `${line}${rest}`;
    if (body !== card.body) card = { ...card, body };
  }
  const relabeled = (card: Card): Card => {
    const label = read.mergeLabel?.(card);
    if (!label || !card.actions.some((action) => merges(action) && action.label !== label))
      return card;
    return {
      ...card,
      actions: card.actions.map((action) => (merges(action) ? { ...action, label } : action)),
    };
  };
  // Merge anyway follows the record like the merge's words: it stands
  // beside the merge while the host offers it, and goes when it does not.
  const anyway = (card: Card): Card => {
    const offered = card.actions.some((action) => action.passes === "checks");
    const wanted = card.actions.some(merges) && read.mergeAnyway?.(card) === true;
    if (offered === wanted) return card;
    if (!wanted)
      return { ...card, actions: card.actions.filter((action) => action.passes !== "checks") };
    const at = card.actions.findIndex(merges);
    const beside = card.actions[at];
    const action: Card["actions"][number] = {
      id: MERGE_ANYWAY_ACTION,
      label: MERGE_ANYWAY_WORDS,
      variant: "secondary",
      effect: (beside && mergeEffectOf(beside)) ?? { kind: "merge", after: "close" },
      passes: "checks",
    };
    return {
      ...card,
      actions: [...card.actions.slice(0, at), action, ...card.actions.slice(at)],
    };
  };
  const facts = withMergeClosesLine(
    read.facts(taskFactsPartOf(card)),
    card.actions,
    read.othersOpen(),
  );
  const split = facts ? splitSettleFacts(card.body) : undefined;
  if (!facts || !split) return anyway(relabeled(card));
  const body = split.body.slice(0, split.at) + facts + split.body.slice(split.at);
  return anyway(relabeled(body === card.body ? card : { ...card, body }));
}

/**
 * An emitted card on a task with the facts the host holds about it, on add
 * and on every in-place revision, so no prompt asks an agent to write them.
 * So does the story note of a task that merges on its own (INF-1219). Every
 * merge card's strip ends with the app's line saying whether its click
 * closes the task (INF-2490). A merge card also says what the crew filed
 * under the task's name (captain, 2026-09-14): deciding whether to land is
 * the one moment those follow-ups bear on the captain's choice, so they are
 * named here rather than met later as a refusal.
 */
export function emittedSettleFacts(
  input: EmittedCardInput,
  read: Pick<SettleFactsReading, "facts" | "othersOpen"> & {
    followups: () => string | undefined;
  },
): EmittedCardInput {
  const facts = takesTaskFacts(input) ? read.facts(taskFactsPartOf(input)) : undefined;
  const strip = withMergeClosesLine(facts, input.actions, read.othersOpen());
  let next = strip ? { ...input, body: `${input.body}${strip}` } : input;
  if (next.actions.some((action) => mergeEffectOf(action))) {
    const notice = read.followups();
    if (notice) next = { ...next, body: `${next.body}${notice}` };
  }
  return next;
}

type FollowupState = "hold" | "after" | "deferred" | "working" | "queued" | "backlog";
/**
 * Row order on a settle card, and each state's word and hover sentence,
 * except `deferred`, whose words are catalog messages (`followupNotice`). The
 * last three are the Tasks panel's own group words (src/shared/nowPanel.ts).
 */
const FOLLOWUP_STATES: FollowupState[] = [
  "hold",
  "after",
  "deferred",
  "working",
  "queued",
  "backlog",
];
const FOLLOWUP_WORDS: Record<
  Exclude<FollowupState, "deferred">,
  { word: string; sentence: string }
> = {
  hold: {
    word: "must close first",
    sentence:
      "This merge waits on it. Merge is refused until it closes, or until the wait is removed or your words pass it.",
  },
  after: {
    word: "starts once this merges",
    sentence: "It waits for this to merge, then starts. It does not hold this merge up.",
  },
  working: {
    word: "working",
    sentence: "A crewmate is working on it. It does not hold this merge up.",
  },
  queued: {
    word: "queued",
    sentence: "It starts by itself when nothing holds it. It does not hold this merge up.",
  },
  backlog: {
    word: "backlog",
    sentence: "It waits for your word to start. It does not hold this merge up.",
  },
};

/** One 10px state dot, the one drawing every fact strip shares (`@shared/factDot`). */
const statusDot = factDotSvg;

/**
 * The change a card's fact strip describes (issue #619): derived from its
 * completion offer or its merge action's review id. When absent or matching the
 * task's current change, the strip reads the task's current delivery slot;
 * otherwise it reads that pull request's own `ChangeRecord`.
 */
export type SettleFactsTarget = {
  prNumber?: number;
  repoId?: string;
  branch?: string;
  headSha?: string;
  reviewId?: string;
  prUrl?: string;
};

/** Extract the strip target from a card's offer or merge review effect. */
export function settleFactsTargetOf(
  card: Pick<Card, "actions"> & { id?: string; offerId?: string },
  record: TaskRecord | undefined,
): SettleFactsTarget | undefined {
  const delivery = record?.delivery;
  const offer =
    card.id && card.offerId
      ? delivery?.completionOffers?.find(
          (entry) => entry.cardId === card.id && entry.offerId === card.offerId,
        )
      : undefined;
  const reviewId = card.actions.map(mergeEffectOf).find((effect) => effect?.review)?.review;
  if (!offer && !reviewId) return undefined;
  const review = reviewId
    ? delivery?.checkTarget?.id === reviewId
      ? delivery.checkTarget
      : delivery?.mergeReviews?.find((entry) => entry.id === reviewId)
    : undefined;
  const prNumber = offer ? (offer.shownFor ?? offer.prNumber) : review?.number;
  const repoId = offer?.destination?.repoId ?? review?.repoId;
  const branch = offer?.destination?.branch ?? review?.branch;
  const headSha = offer?.headSha ?? review?.headSha;
  const prUrl = review
    ? changePageUrl(review.kind, review.host, `${review.owner}/${review.name}`, review.number)
    : undefined;
  return {
    ...(prNumber !== undefined ? { prNumber } : {}),
    ...(repoId !== undefined ? { repoId } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(headSha !== undefined ? { headSha } : {}),
    ...(reviewId !== undefined ? { reviewId } : {}),
    ...(prUrl ? { prUrl } : {}),
  };
}

/** Stable cache key for a strip target within a projection pass. */
function settleFactsTargetKey(target: SettleFactsTarget | undefined): string {
  if (!target) return "";
  return `${target.prNumber ?? ""}\0${target.repoId ?? ""}\0${target.branch ?? ""}\0${target.headSha ?? ""}\0${target.reviewId ?? ""}`;
}

/** Per-pass symbol map so open cards for different targets cache strips separately. */
export function settleFactsOwners(): (
  part: TaskFactsPart,
  target: SettleFactsTarget | undefined,
) => symbol {
  const owners = new Map<string, symbol>();
  return (part, target) => {
    const key = `${part}:${settleFactsTargetKey(target)}`;
    let owner = owners.get(key);
    if (!owner) {
      owner = Symbol(`settle facts ${key}`);
      owners.set(key, owner);
    }
    return owner;
  };
}

/** What the fact strip reads of the supervisor beyond its options. */
export type SettleFactsHost = {
  now(): number;
  taskDelivery(taskId: string): RepoDelivery | undefined;
  reviewOpen(taskId: string): boolean;
};

/**
 * The facts a settle card's task writes on the card: its fact strip, read
 * from the record and kept current as the record changes, and the work the
 * crew filed under its name.
 */
export class SettleFacts {
  /** Tasks whose change lines are being read now (`readChangeLines`). */
  private readonly readingLines = new Set<string>();

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: SettleFactsHost,
  ) {}

  /**
   * What the host knows about a settle card's task and writes on the card
   * itself (contract v2.0, captain ruling D4; the fact strip of v2.7,
   * rebuilt as a status line by INF-3709's plan): the facts the host holds
   * at emit time, so the crewmate's completion card and any Firstmate
   * settle card need not repeat them and cannot get them wrong. The strip
   * is at most two parts, each the card's full width:
   *
   * - The status line: one item per state the task has - its checks, each
   *   requested run the app watches, the batch check, a review, the
   *   captain's override - each a state mark and its words on one line,
   *   sorted failing, warning, running or waiting, passed (`SETTLE_LEVELS`);
   *   and at the line's far end the reference in quiet mono: the project,
   *   the change as a link, its lines, and the rigor level when it is not
   *   Default. Counts, durations, read times and a review's risk ride each
   *   state's `title`, shown on rest; a state with such words is a Tab stop
   *   whose focus shows them on a line under the states.
   * - What needs the captain: the batch's own words under a batch check
   *   that failed or holds, why the checks could not be read, and a row
   *   per failed check (`checkVerdicts`).
   *
   * The model and the computer are not here: the card's top line draws
   * both. A Review finding card's strip (`part` reference) keeps the
   * reference alone, with no states and nothing under the line
   * (`taskFactsPartOf`). Returns an HTML fragment, or undefined when the
   * task is unknown.
   */
  strip(
    taskId: string,
    part: TaskFactsPart = "whole",
    target?: SettleFactsTarget,
  ): string | undefined {
    const record = this.options.tasks.get(taskId);
    if (!record) return undefined;
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    const delivery = this.host.taskDelivery(taskId) ?? "local-only";
    const now = this.host.now();
    const scoped = target ? this.resolveNonCurrentTarget(record, target) : undefined;
    const factsDelivery = scoped ? scoped.delivery : record.delivery;
    const states: { level: SettleLevel; html: string }[] = [];
    const needs: string[] = [];
    // Each state names its fact in `data-fact`, so a reader finds a fact by
    // what it is, never by its label's words. Its words on rest are its
    // `title`, and the same words on a line the keyboard's focus shows: a
    // state whose value holds a link rides that link's focus.
    const state = (
      fact: SettleFact,
      dot: FactDotState,
      label: string | undefined,
      value: string,
      rest?: string,
      /** More attributes for the state, such as which section it counts. */
      attributes = "",
    ) => {
      const level = LEVEL_OF_DOT[dot];
      const stop = rest && !value.includes("<a ") ? ' tabindex="0"' : "";
      const title = rest ? ` title="${escapeCardText(rest)}"` : "";
      states.push({
        level,
        html: `<span class="inf-foot-state${label ? "" : " inf-foot-alone"}" data-fact="${fact}"${attributes ? ` ${attributes}` : ""} data-level="${level}"${title}${stop}>${statusDot(dot)}${label ? `<span class="inf-foot-k">${label}</span> ` : ""}<span class="${SETTLE_FACT_VALUE_CLASS}">${value}</span></span>${rest ? `<span class="inf-foot-rest" data-rest="${fact}" aria-hidden="true">${escapeCardText(rest)}</span>` : ""}`,
      });
    };
    const ci = factsDelivery?.ci;
    // The Checks state counts and times the change's own checks; where the
    // change stands in its batch has its own Batch check state (INF-3208).
    const own = factsDelivery ? ownDelivery(factsDelivery) : undefined;
    const observed = own ? currentCheckSummary(own) : undefined;
    const ciAt = factsDelivery?.ciAt;
    if ((ci || observed) && ciAt !== undefined) {
      // In the open: the one state word, how long running checks have run
      // and how long ago finished ones finished. On rest: the counts, how
      // long they took, when they started and when the app last read them
      // (INF-587; the captain's answer 4 on INF-3709's plan). The host
      // rewrites the strip on every tick, so both ages stay current while
      // the card is up.
      const span = own ? checksSpanOf(own) : null;
      const counts = observed?.words ?? (ci ? CHECK_WORDS[ci] : CHECKS_NOT_READ_WORDS);
      const dot =
        observed?.dot ??
        (ci === "green" || ci === "merged"
          ? "ok"
          : ci === "red"
            ? "failed"
            : ci === "pending"
              ? "running"
              : "idle");
      const reading =
        own?.checks && (!own.headSha || own.checks.headSha === own.headSha)
          ? own.checks
          : undefined;
      const word = reading ? checkSnapshotState(reading) : counts;
      const words = span && word === CHECK_WORDS.pending ? checksSpanWords(word, span, now) : word;
      const detail = span ? checksSpanWords(counts, span, now) : counts;
      const age =
        span?.finishedAt != null
          ? `<span class="inf-foot-age"> · ${checksFinishedAgo(span.finishedAt, now)}</span>`
          : "";
      const alone = STANDALONE_CHECK_WORDS.has(word);
      state(
        "checks",
        dot,
        alone ? undefined : "Checks",
        `${escapeCardText(words)}${age}`,
        checksRestWords(span, ciAt, detail === words ? undefined : detail),
      );
      // Why the app could not read them all, in the open under the line.
      if (observed?.problem) needs.push(why("checks", escapeCardText(observed.problem)));
    } else if (opensPullRequest(delivery)) {
      state("checks", "idle", "Checks", CHECKS_NOT_READ_WORDS);
    }
    // Each requested run the app watches for the version on offer, such as
    // a phone check, in a state of its own named by the run: the Checks
    // state counts only the pull request's own checks, so a long wait for a
    // machine would otherwise show nowhere.
    for (const run of factsDelivery ? watchedRuns(factsDelivery) : []) {
      state(
        "run",
        run.reading.state === "running" ? "running" : "idle",
        escapeCardText(run.name),
        runLink(
          run.reading.url,
          `${RUN_WATCH_WORDS[run.reading.state]} for ${checksDuration(now - run.reading.since)}`,
        ),
        `Requested run ${run.runId} at ${run.reading.head.slice(0, 7)}, which the app watches; read ${checksFinishedAgo(run.reading.at, now)}`,
      );
    }
    const batch = factsDelivery ? batchCheck(factsDelivery) : undefined;
    if (batch) {
      state("batch", batch.dot, BATCH_CHECK_WORDS.label, batch.value, batch.rest);
      if (batch.why) needs.push(why("batch", batch.why));
      if (batch.history) needs.push(batch.history);
    }
    const verdicts = factsDelivery ? checkVerdicts(factsDelivery, now) : "";
    if (verdicts) needs.push(verdicts);
    // The independent review's word on a change (delivery rigor phase 2,
    // at any care since INF-1875): the verdict in the open, the head it
    // read and the risk beside CI on rest, never a hold (Q4), or where the
    // review stands while it is live; only a Careful task awaits one.
    const offered = factsDelivery?.headSha;
    {
      const review = factsDelivery;
      if (review?.reviewVerdict) {
        // A pass that does not cover the version on offer reads as one at
        // an earlier version, never a plain green pass (INF-3141), or at a
        // newer one when it read a commit not pushed past it (INF-7438).
        const uncovered =
          review.reviewVerdict === "pass" &&
          offered !== undefined &&
          !reviewCoversHead(review, offered);
        const newer = uncovered && reviewPassesUnpushed(review, offered);
        const earlier = uncovered && !newer;
        // A pass that covers the version on offer because its files are the same.
        const sameFiles = !uncovered && reviewSameFilesAt(review, offered);
        // A pass a takeover carries names the task that earned it.
        const carried = review.reviewVerdict === "pass" ? review.reviewFrom : undefined;
        state(
          "review",
          review.reviewVerdict === "pass" && !uncovered
            ? "ok"
            : review.reviewVerdict === "blocked"
              ? "failed"
              : "warn",
          "Review",
          newer
            ? saidMark(said("recordReviewPassedNewer"))
            : earlier
              ? REVIEW_EARLIER_WORDS
              : carried
                ? saidMark(said("recordReviewPassedIn", { key: carried.key }))
                : REVIEW_WORDS[review.reviewVerdict],
          // On rest: the version it read and its risk, then that it does
          // not cover the version on offer, then the reviewer's note on the risk.
          [
            `${capital(REVIEW_WORDS[review.reviewVerdict])}${review.reviewSha ? ` ${review.reviewSha.slice(0, 7)}` : ""}${review.reviewRisk ? ` · risk ${review.reviewRisk}` : ""}${uncovered || sameFiles || review.reviewRiskNote ? "." : ""}`,
            ...(uncovered
              ? [`It does not cover ${offered.slice(0, 7)}, the version on offer.`]
              : []),
            ...(sameFiles ? [reviewSameFilesWords(offered)] : []),
            ...(review.reviewRiskNote ? [review.reviewRiskNote] : []),
          ].join(" "),
        );
      } else if (!scoped && this.host.reviewOpen(record.id)) {
        state("review", "running", "Review", "open");
      }
    }
    // A review the host requires of the pull request on offer (docs/forge.md,
    // "A review the host requires"): who it waits on or who asked for
    // changes. Its own fact, beside the crew's Review above.
    const approval = offeredPullReview(factsDelivery);
    // The crew's review draft (docs/forge.md, "A project whose merges need a
    // review"): who the click would ask, before anyone has seen it.
    const draft = offersReviewDraft(factsDelivery);
    if (draft) {
      const kept = offeredDraftReview(factsDelivery);
      state(
        "approval",
        "idle",
        saidMark(said("settleApprovalLabel")),
        saidMark(draftApprovalWords(kept)),
      );
    } else if (approval) {
      const who = reviewWho(approval);
      // Each reviewer asked as a code owner is marked; all of them in one word.
      const owners = codeOwnerHandles(approval);
      const held =
        approval.state === "changes-requested"
          ? who
            ? saidPart("settleApprovalChangesBy", { who })
            : saidPart("settleApprovalChanges")
          : who
            ? !owners
              ? saidPart("settleApprovalWaitsOn", { who })
              : owners === who
                ? saidPart("settleApprovalWaitsOnOwners", { who })
                : saidPart("settleApprovalWaitsOnSomeOwners", { who, owners })
            : saidPart("settleApprovalNoOne");
      state(
        "approval",
        approval.state === "changes-requested" ? "warn" : "idle",
        saidMark(said("settleApprovalLabel")),
        // The button then merges at once, so the strip promises no wait.
        saidMark(
          approval.signInMaySkip ? said("settleApprovalSignInMaySkip", { state: held }) : held,
        ),
      );
    }
    // The captain's standing override (docs/delivery-rigor.md, "The
    // holds"): what his words passed, with his words and how long on rest.
    // One for an earlier version passes nothing now, so it shows nothing.
    const override = standingOverride(factsDelivery, factsDelivery?.headSha);
    if (override) {
      state(
        "override",
        "warn",
        "Override",
        escapeCardText(overrideCellWords(override.holds)),
        overrideWords(override),
      );
    }
    // A state for each section of the offered change's story that counts
    // something (docs/card-authoring.md, "The fact strip"): its runbook's
    // words in each language, saved with the story, so whoever draws the
    // strip words it in its own language and a reader that does not shows
    // the English. A section the host draws from its record, such as a
    // runbook's Live validation, counts the record as its card draws it.
    const story = this.options.tasks.delivery
      .changePresentation(taskId, scoped?.branch, scoped?.prNumber)
      ?.revisions.at(-1);
    if (story && (offered === undefined || story.head === offered)) {
      const records = recordSections(story, (id) =>
        this.options.runbooks?.cardSection(id, record.repoId ?? undefined),
      );
      for (const section of [...records, ...(story.cardSections ?? [])]) {
        if (!section.foot) continue;
        state(
          "section",
          "ok",
          saidMark(saidWords(section.foot.label)),
          saidMark(saidWords(section.foot.value)),
          section.foot.rest,
          section.id ? `data-section="${escapeCardText(section.id)}"` : "",
        );
      }
    }
    // The reference, at the line's far end: what the card is about, never
    // a state.
    const refs: string[] = [];
    const ref = (fact: SettleFact, value: string, title?: string, after = "") =>
      refs.push(
        `<span data-fact="${fact}"${title ? ` title="${escapeCardText(title)}"` : ""}><span class="${SETTLE_FACT_VALUE_CLASS}">${value}</span>${after}</span>`,
      );
    ref("project", repo ? escapeCardText(repo.name) : DEFAULT_WORKSPACE_WORD);
    // A change going into a branch other than the project's own names it
    // (docs/forge.md, "A task's own branch").
    const into = goesIntoOwnBranch(record, repo) ? record.shape?.into?.trim() : undefined;
    if (into) ref("into", saidMark(said("settleIntoBranch", { branch: into })));
    // The change by the forge's own label (`#N`, or the sent-up branch) and
    // its page where the host has one - never parsed back out of a link.
    const changeLabel =
      factsDelivery?.changeLabel ??
      (factsDelivery?.prNumber !== undefined ? `#${factsDelivery.prNumber}` : undefined);
    const prUrl = factsDelivery?.prUrl;
    const link = prUrl && /^https:\/\//.test(prUrl) ? escapeCardText(prUrl) : undefined;
    // A change open_change opened in another managed project names that
    // project beside its number (INF-2510).
    const targetRepo = scoped ? scoped.repoId : record.delivery?.checkTarget?.repoId;
    const elsewhere =
      targetRepo && targetRepo !== record.repoId
        ? this.options.repos.get(targetRepo)?.name
        : undefined;
    if (changeLabel || link) {
      const label = escapeCardText(
        `${elsewhere ? `${elsewhere} ` : ""}${changeLabel ?? (prUrl as string)}`,
      );
      ref(
        "change",
        link ? `<a href="${link}">${label}</a>` : label,
        undefined,
        draft ? ` · ${saidMark(said("settleChangeDraft"))}` : "",
      );
    }
    // What the whole offered change adds and deletes (INF-820), read from
    // git by the host, beside the change it measures: the signed counts in
    // the open, the words on rest. Shown only while it was read at the
    // version on offer; an unread change shows nothing, never a zero.
    // Files the project marks generated are counted apart and named after
    // the written lines, so a regenerated table neither swells the count nor
    // hides.
    const lines = factsDelivery?.changeLines;
    if (lines && (offered === undefined || lines.head === offered)) {
      const made = lines.generated;
      ref(
        "lines",
        made
          ? `${changeLinesShortWords(lines.added, lines.deleted)} · ${saidMark(said("settleLinesGenerated", { lines: changeLinesShortWords(made.added, made.deleted) }))}`
          : changeLinesShortWords(lines.added, lines.deleted),
        made
          ? `${changeLinesWords(lines.added, lines.deleted)} · ${englishOf(said("settleLinesGeneratedRest", { lines: changeLinesWords(made.added, made.deleted) }))}`
          : changeLinesWords(lines.added, lines.deleted),
      );
    }
    // What merging changes in the repository's own rules (docs/project-files.md,
    // "On a merge card"), from the paths the same reading found.
    const filesLine =
      part === "whole" && lines?.projectFiles && (offered === undefined || lines.head === offered)
        ? this.projectFilesLine(
            record.repoId ?? undefined,
            lines.projectFiles,
            lines.projectSettings ?? [],
          )
        : "";
    if (!scoped) this.readChangeLines(record);
    // The stamped tier is the care this task actually ran at, including
    // the captain's per-task ask, not the project's standing setting; it
    // shows only when it is not Default (the captain's answer 3).
    const policies = this.options.tasks.policiesOf(record);
    if (policies && policies.rigor.value !== "standard")
      ref("care", RIGOR_WORDS[policies.rigor.value], undefined, ` ${RIGOR_REFERENCE_WORD}`);
    // A Review finding card names the change it asks about and none of its
    // states or what needs the captain under them.
    const shown = part === "whole" ? states : [];
    const needed = part === "whole" ? needs : [];
    const line = `<p class="inf-foot-line">${
      shown.length > 0
        ? `<span class="inf-foot-states">${shown
            .map((each, index) => ({ ...each, index }))
            .sort(
              (a, b) =>
                SETTLE_LEVELS.indexOf(a.level) - SETTLE_LEVELS.indexOf(b.level) ||
                a.index - b.index,
            )
            .map((each) => each.html)
            .join("")}</span>`
        : ""
    }<span class="inf-foot-ref">${refs.join("")}</span></p>${filesLine}`;
    return `${SETTLE_FACTS_OPEN}${line}${needed.length > 0 ? `<section class="inf-foot-needs">${needed.join("")}</section>` : ""}</div>`;
  }

  /**
   * When a card targets a change other than the task's current one (issue #619),
   * build a scoped delivery view from that change's own `ChangeRecord`, omitting
   * current-only facts such as line counts. Returns undefined when `target` is
   * already the task's current change.
   */
  private resolveNonCurrentTarget(
    record: TaskRecord,
    target: SettleFactsTarget,
  ):
    | {
        delivery: TaskDelivery;
        repoId: string | undefined;
        branch: string | undefined;
        prNumber: number | undefined;
      }
    | undefined {
    const delivery = record.delivery;
    const current = currentChange(delivery, record.branch);
    const currentRepoId = delivery?.checkTarget?.repoId ?? record.repoId ?? undefined;
    const prNumber = target.prNumber;
    const branch = target.branch;
    const repoId = target.repoId ?? record.repoId ?? undefined;
    const headSha = target.headSha;
    const nonCurrent =
      (prNumber !== undefined && prNumber !== current.number) ||
      (branch !== undefined && branch !== current.branch) ||
      (repoId !== undefined && repoId !== currentRepoId);
    if (!nonCurrent) return undefined;
    const changes = this.options.tasks.changesFor?.(record.id) ?? [];
    const change =
      changes.find(
        (item) =>
          (repoId === undefined || item.repoId === repoId) &&
          (prNumber !== undefined
            ? item.handle?.number === prNumber &&
              (branch === undefined || item.head.branch === branch)
            : branch !== undefined && item.head.branch === branch),
      ) ??
      (prNumber !== undefined
        ? changes.find(
            (item) =>
              (repoId === undefined || item.repoId === repoId) && item.handle?.number === prNumber,
          )
        : undefined);
    return nonCurrentDelivery(record, change, {
      prNumber,
      repoId,
      branch,
      headSha,
      prUrl: target.prUrl,
    });
  }

  /** One sentence per rule or file the change reaches under `.infinitary/`, or nothing. */
  private projectFilesLine(
    repoId: string | undefined,
    changes: readonly ProjectFileChange[],
    settings: readonly ProjectSettingChange[],
  ): string {
    const names = new Map(
      (repoId ? (this.options.fileRules?.(repoId) ?? []) : []).flatMap((rule) =>
        rule.source && rule.name ? [[rule.source.key, rule.name] as const] : [],
      ),
    );
    const sentences = projectFileReach(changes).flatMap((reach) => {
      if (reach.kind === "settings")
        return settings.length > 0
          ? settings.map(projectSettingSaid)
          : [said("projectFilesMergeSettings")];
      if (reach.kind === "other") return said("projectFilesMergeOther", { path: reach.path });
      const rule = names.get(reach.key) ?? reach.key;
      if (reach.change === "add") return said("projectFilesMergeAdd", { rule });
      if (reach.change === "remove") return said("projectFilesMergeRemove", { rule });
      return reach.part === "prompt"
        ? said("projectFilesMergePrompt", { rule })
        : reach.part === "times"
          ? said("projectFilesMergeTimes", { rule })
          : said("projectFilesMergeBoth", { rule });
    });
    return sentences.length
      ? `<div class="inf-foot-files" data-project-files>${sentences.map((words) => saidMark(words, "p")).join("")}</div>`
      : "";
  }

  /**
   * Read the lines the task's offered change adds and deletes and keep them
   * on its delivery facts (INF-820), when the version on offer or its base
   * moved since the last reading. The offered version is the head the last
   * check reading saw, else the task's branch, read on the computer holding
   * that working copy. Recording the reading refreshes
   * the open cards' strips; a closed card keeps the strip it was shown.
   */
  private readChangeLines(record: TaskRecord): void {
    if (!record.deviceId && (!record.repoDir || !record.branch)) return;
    if (this.readingLines.has(record.id)) return;
    this.readingLines.add(record.id);
    void (async () => {
      const workspace = this.options.workspace;
      // Counted from the approved version a part started on while its version still builds on it.
      const builtOn = this.options.tasks.graph.startedOn(record);
      const batch = record.repoId ? this.options.repos.get(record.repoId)?.batch : undefined;
      const batchBases = batch
        ? changeLineBatchBases(batch, record.id, record.delivery?.headSha)
        : [];
      const remote = record.deviceId
        ? await this.options.machines?.revision(
            record.deviceId,
            record.id,
            record.delivery?.headSha,
            builtOn?.head,
            ...(batchBases.length ? [batchBases] : []),
          )
        : undefined;
      const head = record.deviceId
        ? remote?.headSha
        : (record.delivery?.headSha ??
          (await workspace.branchHead(record.repoDir, record.branch as string)));
      if (!head || (record.delivery?.headSha && record.delivery.headSha !== head)) return;
      const reading = record.deviceId
        ? remote?.changeLines
        : await workspace.changeLines(
            record.repoDir,
            head,
            builtOn?.head,
            // A task's own branch is counted from, as its review reads it.
            await workspace.taskReviewBase(record.repoDir, record.id, false),
            batchBases,
          );
      if (!reading) return;
      const current = this.options.tasks.get(record.id);
      // A read crossing the connection may finish after the offered version or placement moved.
      if (
        !current ||
        current.deviceId !== record.deviceId ||
        current.delivery?.headSha !== record.delivery?.headSha
      )
        return;
      const kept = current.delivery?.changeLines;
      if (
        kept?.head === head &&
        kept.base === reading.base &&
        kept.added === reading.added &&
        kept.deleted === reading.deleted &&
        kept.generated?.added === reading.generated?.added &&
        kept.generated?.deleted === reading.generated?.deleted &&
        JSON.stringify(kept.projectFiles ?? []) === JSON.stringify(reading.projectFiles ?? []) &&
        JSON.stringify(kept.projectSettings ?? []) === JSON.stringify(reading.projectSettings ?? [])
      )
        return;
      this.options.tasks.delivery.recordChangeEvidence(record.id, {
        changeLines: { ...reading, head, at: this.host.now() },
      });
    })()
      .catch(() => {
        // An unreadable change keeps no reading: the strip shows no Lines cell.
      })
      .finally(() => {
        this.readingLines.delete(record.id);
        const current = this.options.tasks.get(record.id);
        if (
          current &&
          (current.deviceId !== record.deviceId ||
            current.delivery?.headSha !== record.delivery?.headSha)
        )
          this.readChangeLines(current);
      });
  }

  /**
   * What a settle card must say about work the crew filed under this task's
   * name (captain, 2026-09-14; rows by FI3-430's plan): follow-ups are
   * planned work the captain never chose, and the decision to land is the
   * one moment they bear on it. Returns an HTML fragment - a micro label
   * and one row per open follow-up (key, title, one word) - or undefined
   * when there are none. The word comes from the record's links and status,
   * never the title: this merge waits on it until it closes (any wait on it,
   * as the close gate reads it: a wait the captain's words passed holds
   * nothing, so it reads free), it waits for this merge and then starts or,
   * on request, then waits for your Start, a crewmate is on it, or it is
   * queued or in the backlog by its start policy. Each row's `title`
   * attribute is the full sentence, with a crew filing's standing with the
   * first mate after it.
   */
  followupNotice(taskId: string): string | undefined {
    const holding = new Set(
      this.options.tasks.graph.holdingClose(taskId).map((blocker) => blocker.id),
    );
    const waiting = new Set(this.options.tasks.graph.blocking(taskId).map((task) => task.id));
    const rows = this.options.tasks.graph
      .discoveredFrom(taskId)
      .filter((followUp) => !TaskService.isClosed(followUp))
      .map((followUp) => {
        // The start policy before the after state (INF-1283): a merge only
        // frees an on-request follow-up for your Start, never starts it.
        const state = holding.has(followUp.id)
          ? "hold"
          : waiting.has(followUp.id)
            ? followUp.status === "open" && followUp.startPolicy === "on-request"
              ? "deferred"
              : "after"
            : followUp.status === "active"
              ? "working"
              : followUp.startPolicy === "on-request"
                ? "backlog"
                : "queued";
        return { followUp, state: state as FollowupState };
      })
      .map((row, index) => ({ ...row, index }))
      .sort(
        (a, b) =>
          FOLLOWUP_STATES.indexOf(a.state) - FOLLOWUP_STATES.indexOf(b.state) || a.index - b.index,
      );
    if (rows.length === 0) return undefined;
    const html = rows
      .map(({ followUp, state }) => {
        // A row's title is English like the rest of its sentences; its word
        // is a fact the window words in its own language (`saidMark`).
        const words =
          state === "deferred"
            ? {
                word: saidMark(said("settleFollowupDeferred"), "span", 'class="inf-followup-word"'),
                sentence: englishOf(said("settleFollowupDeferredSentence")),
              }
            : {
                word: `<span class="inf-followup-word">${state === "hold" ? statusDot("warn") : ""}${FOLLOWUP_WORDS[state].word}</span>`,
                sentence: FOLLOWUP_WORDS[state].sentence,
              };
        const sentence = [words.sentence, this.filingSentence(followUp)].filter(Boolean).join(" ");
        return `<div class="inf-followup" data-followup="${state}" title="${escapeCardText(sentence)}"><span class="inf-followup-key">${escapeCardText(followUp.key || followUp.id)}</span><span class="inf-followup-title">${escapeCardText(followUp.title)}</span>${words.word}</div>`;
      })
      .join("");
    return `<div class="inf-followups" data-followups><div class="inf-followups-k">Filed while working on this</div>${html}</div>`;
  }

  /**
   * Where a crew filing stands with the first mate, as its Backlog wait
   * reads it (`crewFilingStateOf`): its verdict, or that it has none yet.
   * Undefined for a row with no filing state, such as work a crewmate is on.
   */
  private filingSentence(followUp: TaskRecord): string | undefined {
    const { tasks } = this.options;
    const filing = crewFilingStateOf(
      followUp,
      tasks.crewFilingOrigin(followUp.id) !== undefined,
      () => tasks.starts.stoppedByCaptain(followUp),
    );
    if (filing === "unread") return `${englishOf(said("taskQueueWaitFilingUnread"))}.`;
    if (filing === "yours")
      return englishOf(
        said("settleFollowupFilingVerdict", { verdict: followUp.verdict?.trim() ?? "" }),
      );
    return undefined;
  }
}

function nonCurrentDelivery(
  record: TaskRecord,
  change: ChangeRecord | undefined,
  target: {
    prNumber?: number;
    repoId?: string;
    branch?: string;
    headSha?: string;
    prUrl?: string;
  },
): {
  delivery: TaskDelivery;
  repoId: string | undefined;
  branch: string | undefined;
  prNumber: number | undefined;
} {
  const version =
    (target.headSha ? change?.versions.find((v) => v.head === target.headSha) : undefined) ??
    change?.versions.at(-1);
  const headSha = target.headSha ?? version?.head;
  const checks = version?.checks ?? undefined;
  const reviewedVersion = version?.review
    ? version
    : change
      ? [...change.versions].reverse().find((v) => v.review !== null)
      : undefined;
  const review = reviewedVersion?.review ?? undefined;
  const prNumber = change?.handle?.number ?? target.prNumber;
  const prUrl = change?.handle?.url ?? target.prUrl;
  const changeLabel =
    change?.handle?.label ?? (prNumber !== undefined ? `#${prNumber}` : undefined);
  const override = version?.consent?.override ?? change?.override ?? undefined;
  const pullReview =
    prNumber !== undefined && record.delivery?.pullReview?.number === prNumber
      ? record.delivery.pullReview
      : undefined;
  const reviewDraft =
    prNumber !== undefined && record.delivery?.reviewDraft?.number === prNumber
      ? record.delivery.reviewDraft
      : undefined;
  return {
    repoId: change?.repoId ?? target.repoId ?? record.repoId ?? undefined,
    branch: change?.head.branch ?? target.branch,
    prNumber,
    delivery: {
      mode: record.delivery?.mode ?? "local-only",
      ...(prNumber !== undefined ? { prNumber } : {}),
      ...(prUrl ? { prUrl } : {}),
      ...(changeLabel ? { changeLabel } : {}),
      ...(headSha ? { headSha } : {}),
      ...(checks?.state ? { ci: checks.state } : {}),
      ...(checks?.snapshot ? { checks: checks.snapshot } : {}),
      ...(checks?.at !== undefined
        ? { ciAt: checks.at }
        : version?.at != null
          ? { ciAt: version.at }
          : {}),
      ...(checks?.startedAt !== undefined ? { ciStartedAt: checks.startedAt } : {}),
      ...(checks?.finishedAt !== undefined ? { ciFinishedAt: checks.finishedAt } : {}),
      ...(checks?.main && version ? { mainChecks: { head: version.head, ...checks.main } } : {}),
      ...(review && reviewedVersion
        ? {
            reviewVerdict: review.verdict,
            reviewSha: reviewedVersion.head,
            ...(review.risk ? { reviewRisk: review.risk } : {}),
            ...(review.riskNote ? { reviewRiskNote: review.riskNote } : {}),
            ...(review.at !== undefined ? { reviewedAt: review.at } : {}),
          }
        : {}),
      ...(override ? { override: override as TaskDelivery["override"] } : {}),
      ...(pullReview ? { pullReview } : {}),
      ...(reviewDraft ? { reviewDraft } : {}),
    },
  };
}

/**
 * The delivery facts the Checks cell reads (INF-3208): the reading without
 * the batch check. The reading's times span that check too, so the cell
 * shows no duration rather than one the change's place in line stretched.
 */
function ownDelivery(delivery: TaskDelivery): TaskDelivery {
  const reading = delivery.checks;
  if (!reading?.items.some((item) => item.name === BATCH_CHECK)) return delivery;
  return {
    ...delivery,
    checks: ownChecks(reading),
    ciStartedAt: undefined,
    ciFinishedAt: undefined,
  };
}

/**
 * The requested runs the app watches that a read found unfinished at the
 * version on offer, in the order they were watched; at any version while
 * none is on offer.
 */
function watchedRuns(
  delivery: TaskDelivery,
): (RunWatch & { reading: NonNullable<RunWatch["reading"]> })[] {
  return (delivery.runWatches ?? []).flatMap((watch) =>
    watch.reading && (delivery.headSha === undefined || watch.reading.head === delivery.headSha)
      ? [{ ...watch, reading: watch.reading }]
      : [],
  );
}

function runLink(url: string, words: string): string {
  return /^https:\/\//.test(url) ? `<a href="${escapeCardText(url)}">${words}</a>` : words;
}

/**
 * The Batch check state (INF-3208): the change's place in its batch at the
 * version on offer. Its state word stands on the status line; a batch that
 * failed or is held says its own words under the line, wrapped whole,
 * followed by the link to the batch's pull request. Any other state keeps
 * the words on rest and links its word to that pull request. Undefined when
 * the reading of the version on offer carries no batch check.
 */
function batchCheck(
  delivery: TaskDelivery,
): { dot: FactDotState; value: string; rest?: string; why?: string; history?: string } | undefined {
  const reading = delivery.checks;
  if (!reading || (delivery.headSha && reading.headSha !== delivery.headSha)) return undefined;
  const kept = delivery.queueStatus?.head === reading.headSha ? delivery.queueStatus : undefined;
  const history = kept?.sentBack?.length ? sentBackHistory(kept.sentBack) : undefined;
  const item = reading.items.find((check) => check.name === BATCH_CHECK);
  // A version not in line yet, of a change sent back before (INF-5097): how
  // often it went back stands on the line, its reasons under it.
  if (!item)
    return history && kept?.sentBack
      ? { dot: "warn", value: BATCH_CHECK_WORDS.sentBack(kept.sentBack.length), history }
      : undefined;
  const kind = kept?.kind ?? batchKindOf(item.state);
  const dot =
    kind === "passed"
      ? "ok"
      : kind === "failed"
        ? "failed"
        : kind === "paused"
          ? "warn"
          : kind === "in-batch"
            ? "running"
            : "idle";
  const word = BATCH_CHECK_WORDS.states[kind];
  const run = kept?.link && /^https:\/\//.test(kept.link) ? escapeCardText(kept.link) : undefined;
  if (kept?.words && (kind === "paused" || kind === "failed")) {
    const link = run ? ` <a href="${run}">${BATCH_CHECK_WORDS.run}</a>` : "";
    return {
      dot,
      value: word,
      why: `${escapeCardText(kept.words)}${link}`,
      ...(history ? { history } : {}),
    };
  }
  return {
    dot,
    value: run ? `<a href="${run}">${word}</a>` : word,
    ...(kept?.words ? { rest: kept.words } : {}),
    ...(history ? { history } : {}),
  };
}

/**
 * Every send-back of the change under the status line (INF-5097): how many
 * in the open, and in its details each one's batch, reason and the batch
 * checks that never ran there, oldest first.
 */
function sentBackHistory(entries: readonly BatchSendBackFact[]): string {
  const items = entries.map((entry) => {
    const link = entry.link && /^https:\/\//.test(entry.link) ? escapeCardText(entry.link) : "";
    const change = entry.change
      ? link
        ? `<a href="${link}">${escapeCardText(entry.change)}</a>: `
        : `${escapeCardText(entry.change)}: `
      : "";
    const never = !entry.notRun
      ? ` ${escapeCardText(BATCH_CHECK_WORDS.neverRanUnknown)}`
      : entry.notRun.length
        ? ` ${escapeCardText(BATCH_CHECK_WORDS.neverRan(entry.notRun))}`
        : "";
    return `<li>${change}${escapeCardText(entry.reason)}${never}</li>`;
  });
  return `<details class="inf-foot-why" data-history="batch"><summary>${escapeCardText(BATCH_CHECK_WORDS.sentBackSummary(entries.length))}</summary><ul>${items.join("")}</ul></details>`;
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** A line under the status line saying why a state needs the captain, in the open. */
function why(fact: SettleFact, words: string): string {
  return `<p class="inf-foot-why" data-why="${fact}">${words}</p>`;
}

/** How much a state needs the captain, by the mark it draws. */
const LEVEL_OF_DOT: Record<FactDotState, SettleLevel> = {
  failed: "problem",
  warn: "warn",
  running: "waiting",
  idle: "waiting",
  ok: "ok",
};

/**
 * Checks words that say the whole state by themselves, so the status line
 * reads them without the Checks label before them, their first letter drawn
 * as a capital: `No checks`, never `Checks no checks`.
 */
const STANDALONE_CHECK_WORDS: ReadonlySet<string> = new Set([
  CHECKS_ABSENT_WORDS,
  CHECKS_UNREADABLE_WORDS,
  CHECK_WORDS["no-pr"],
  CHECK_WORDS.merged,
]);

/**
 * The merge a story note's line tells (INF-2678): its change's receipt once
 * it says merged. A close that merged tells every note. A merge that kept
 * the task open tells only notes made before it, and a local one only the
 * story version it landed (`landedHead`): a note made, or revised under
 * its id, for a later version waits for its own merge, and a later close
 * that merged nothing does not lend it the earlier merge's line. A local
 * merge let past its story's check names a version its story does not, so
 * its note shows at the close (INF-2678).
 */
export function storyNoteMergeReceipt(record: TaskRecord, card: Card): ChangeReceipt | undefined {
  const receipt = currentReceipt(record);
  if (receipt?.outcome !== "merged") return undefined;
  // The close that merged is the change's last merge: every note tells it.
  if (TaskService.isClosed(record) && mergingClose(record.closedReason)) return receipt;
  // A note made after this merge tells a later one; a note revised under
  // its first id keeps its first time, so its story's version decides. A
  // local merge names the version it landed; a pull request's later story
  // needs a change of its own, so one merged past its story still tells it.
  if (receipt.at !== null && receipt.at < card.createdAt) return undefined;
  const story = record.delivery?.presentation?.revisions.at(-1)?.head;
  const landed = record.delivery?.landedHead;
  if (story && landed && story !== landed) return undefined;
  return receipt;
}

/**
 * What the merge click does with the crew's review draft, as the Approval
 * state says it: who the host would ask, code owners marked, or who its
 * rules let approve where it asks no one by itself; that no one would be
 * asked, so the captain may name someone; or, when the host could
 * not say, only that it sends it. A sign-in the host lets merge past the
 * review merges at once.
 */
function draftApprovalWords(review: KeptPullReview | undefined): Said {
  if (review?.signInMaySkip) return said("settleApprovalDraftSignInMaySkip");
  const asks = review?.asks;
  if (!asks) return said("settleApprovalDraftUnknown");
  if (asks.length === 0) return said("settleApprovalDraftNoOne");
  const handles = [...new Set(asks.map(reviewerHandle))];
  if (review?.asksEligible)
    return said("settleApprovalDraftEligible", { who: formatList(handles) });
  const owners = [...new Set(asks.filter((item) => item.codeOwner).map(reviewerHandle))];
  const who = formatList(handles);
  if (owners.length === 0) return said("settleApprovalDraftAsks", { who });
  if (owners.length === handles.length) return said("settleApprovalDraftAsksOwners", { who });
  return said("settleApprovalDraftAsksSomeOwners", { who, owners: formatList(owners) });
}
