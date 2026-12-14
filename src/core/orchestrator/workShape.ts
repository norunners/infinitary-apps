import { cardAnswerLines, replyWithSettings } from "@shared/cardAnswerLines";
import { cardPictureFiles } from "@shared/cardPictures";
import { type CardAnswer, cardAnswersSchema, cardMessageText } from "@shared/cards";
import { type ContributionRoute, contributesUpstream } from "@shared/contributions";
import { softHoldWords } from "@shared/holds";
import { deliveryForRecord, opensPullRequest, ownsBatches, type RepoView } from "@shared/repos";
import {
  type Deliverable,
  type Escalation,
  isFolderWork,
  type WorkShape,
  type WorkShapeAsk,
} from "@shared/routingPolicy";
import { recordsCopy } from "../computers/copyClose";
import { withoutFirstmateHint } from "../overflow";
import { CLASSIFY_TIMEOUT_MS } from "../routing/decisionKindClassifier";
import { KIND_SOURCE, type KindInput, resolveKind } from "../routing/kindClassifier";
import { escalationFloor } from "../routing/policy";
import type { TaskRecord } from "../storage/taskRecords";
import { elsewhereWords, MERGE_FROM_BESIDE_BRANCH_FROM } from "../tasks/taskRelationships";
import { resultSchemaRefusal } from "../tasks/taskResult";
import type { TaskService } from "../tasks/taskService";
import { branchNameRefusal } from "../workspace/taskBranches";
import { keptRefFor } from "../workspace/workspaceService";
import { carriedLines } from "./captainWakes";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import {
  assertDeliverableConstraints,
  type BasisBriefFacts,
  deliverableFor,
  type EscalationBriefFacts,
  type SpawnIntent,
} from "./intentBrief";
import {
  answersWithAuthorWordsMarked,
  crewmateWriterOf,
  readerDataAnswer,
  readerDataLine,
  readerSavedLine,
  servedTaskTitle,
} from "./readerData";

/** The task's prepared routing wins; local-only delivery never contributes to a host. */
export function contributionForTask(
  record: TaskRecord | undefined,
  repo: RepoView | undefined,
): ContributionRoute | undefined {
  if (!record || !opensPullRequest(deliveryForRecord(record, repo?.delivery, repo)))
    return undefined;
  if (record.delivery?.publicationOrigin !== undefined) return record.delivery.contribution;
  return record.delivery?.contribution ?? repo?.contribution;
}

export function taskContributesUpstream(
  record: TaskRecord | undefined,
  repo: RepoView | undefined,
): boolean {
  return contributesUpstream(contributionForTask(record, repo));
}

/**
 * Whether a task's change joins this person's own batches (docs/forge.md,
 * "Batches of your own"): a task of a project on the batched delivery. A
 * pull request the task names by number is never batched, and neither is
 * a contribution through a fork. `change` "own" asks about the task's own
 * branch, which a pull request selected by number leaves batched: a held
 * batch's repair selects the batch's pull request to read its checks, and
 * its own branch still joins that batch as its fix (INF-6910).
 */
export function mergesInOwnBatch(
  record: TaskRecord | undefined,
  repo: RepoView | undefined,
  change: "current" | "own" = "current",
): boolean {
  if (!record?.repoId || !repo) return false;
  if (change === "current" && record.delivery?.checkTarget) return false;
  if (taskContributesUpstream(record, repo)) return false;
  return ownsBatches(deliveryForRecord(record, repo.delivery, repo), repo);
}

/**
 * A resolved escalation (S4): the attempt the captain rejected, the stamp
 * the tier table reads for R1b, and the facts the fresh crewmate's brief
 * is rendered from. Built once, before anything is created, so every
 * refusal happens before a row exists.
 */
export type EscalationPlan = {
  previous: TaskRecord;
  stamp: Escalation;
  facts: EscalationBriefFacts;
};

/** What a source's facts read: its record, its card's saved answers and where pictures live. */
type SourceOptions = Pick<CrewSupervisorOptions, "tasks" | "cardStore" | "paths">;

type SourceCards = Pick<
  CardService,
  "newestAnswerForTask" | "newestResolutionForTask" | "messages"
>;

/**
 * The escalation an `escalate_from` asks for (S4, report section 4).
 * Every check that can refuse runs here, before a row exists, and every
 * refusal is a loud tool error the Firstmate reads in conversation:
 *
 * - the named task must exist and be crewmate work;
 * - it must really have run (Q1's "never on first dispatch"): a row that
 *   never started produced no result for the captain to reject;
 * - the lineage may spend `maxEscalations` rungs, and nothing sits above
 *   premium - both refusals come from the policy, not from here.
 */
export function resolveEscalation(
  resolveTaskRef: (ref: string, param: string) => TaskRecord,
  ref: string | undefined,
  premiumAsk = false,
): EscalationPlan | undefined {
  const named = ref?.trim();
  if (!named) return undefined;
  const previous = resolveTaskRef(named, "escalate_from");
  const handle = previous.key || previous.id;
  if (previous.kind !== "work") {
    throw new Error(
      `${handle} is not crewmate work, so there is no attempt to escalate. Name the task whose result the captain rejected.`,
    );
  }
  if (!previous.startedAt && !previous.outcome) {
    throw new Error(
      `${handle} has never run, so there is no result to reject. Escalation is for an attempt the captain has seen; start it, or spawn the work plainly.`,
    );
  }
  const attempt = (previous.shape?.escalation?.attempt ?? 0) + 1;
  // A row that never routed (for example, a pre-S2 record)
  // is read at the engine's own default so the ladder still has a rung
  // to climb from.
  const floor = escalationFloor(previous.difficulty ?? "medium", attempt);
  if ("refused" in floor) {
    throw new Error(
      `Cannot escalate ${handle}: ${floor.refused}. Ask the captain which model to try instead and pass it as override_model_id. ${softHoldWords("escalation", "firstmate")}`,
    );
  }
  // R1a outranks R1b: the captain's premium click still spends a bounded
  // escalation, but its brief, record and feed name the tier it serves.
  const servedFloor = premiumAsk ? "premium" : floor.floor;
  return {
    previous,
    stamp: { from: handle, attempt: floor.attempt, floor: servedFloor },
    facts: {
      attempt: floor.attempt,
      previousKey: handle,
      tier: servedFloor,
      ...(previous.model ? { previousModel: previous.model } : {}),
      ...(previous.outcome ? { previousOutcome: previous.outcome } : {}),
      // The attempt's worktree and branch go when it is superseded, here or
      // on the computer that ran it; what it did is saved on its kept ref
      // here first (`supersedeAttempt`).
      ...(recordsCopy(previous) && previous.workspaceState === "present"
        ? { previousWork: keptRefFor(previous.id) }
        : {}),
      // A failure leaves its pull request open (`TaskClosing.closeRecord`):
      // the retry is told, and decides whether to build on it or overwrite it.
      ...(previous.status === "dropped" &&
      previous.closedReason === "failed" &&
      previous.delivery?.prNumber !== undefined &&
      previous.branch
        ? {
            previousPullRequest: {
              number: previous.delivery.prNumber,
              branch: previous.branch,
              ...(previous.delivery.prUrl ? { url: previous.delivery.prUrl } : {}),
            },
          }
        : {}),
    },
  };
}

/**
 * The shape the tier is computed from (S2). The Firstmate supplies the
 * facts only it can see; the host adds the two it must not be trusted
 * for:
 *
 * - the KIND, which a classifier establishes (S3). Until then every
 *   shape is `unclear`, which R8 routes high - the captain's own call
 *   (Q5 A) that an unknown piece of work is worth the stronger model.
 * - the BASIS verdict. A named basis buys a cheaper tier only when it
 *   resolves to a real task that is done or has reported something; an
 *   unnamed, unknown or still-running basis reads unverified and is
 *   treated as absent, so a claimed spec can never talk the router down
 *   on its own. The verdict rides the shape to the router and is derived
 *   again at every read; the record never stores it.
 */
export function workShape(
  tasks: TaskService,
  ask: WorkShapeAsk | undefined,
  escalation?: EscalationPlan,
): WorkShape {
  const basis = ask?.basis?.trim();
  if (escalation) {
    // An escalation is the SAME work at a higher tier (S4): the kind and
    // the basis are inherited rather than re-established, because nothing
    // about the work changed - only the model that will attempt it. So
    // `classifyShape` skips the call and stamps `skipped:escalation` over
    // the placeholder below; the inherited kind's own provenance, and the
    // confidence its classification carried, stay on the row the lineage
    // edge points at rather than being restated here as if this row had
    // measured them. The previous row's `premium_ask` is deliberately NOT
    // inherited either: R1a outranks R1b, so a stale ask would decide this
    // attempt's tier in place of the ladder. A premium ask the captain
    // repeats in the rejection arrives on this spawn as its own fact.
    const inherited = escalation.previous.shape;
    const basisRef = basis ?? inherited?.basis;
    const deliveryAsk = ask?.delivery_ask ?? inherited?.delivery_ask;
    // The captain's word on who merges this work is a property of the
    // work, not of the attempt that failed, so it rides the lineage the
    // way the posture does.
    const autonomyAsk = ask?.autonomy_ask ?? inherited?.autonomy_ask;
    // So is the captain's word on where it runs (docs/helper.md, "A
    // task's own Runs on").
    const runsOnAsk = ask?.runs_on_ask ?? inherited?.runs_on_ask;
    // Whether the work is one of the Firstmate's own steps does not change
    // with the attempt either.
    const internalStep = ask?.internal_step ?? inherited?.internal_step;
    // So does working in the project's folder (INF-567).
    const inFolder = ask?.in_folder || isFolderWork(inherited?.in_place);
    // A stronger-model retry of an unsafe data reader reads the same strangers' words.
    const unsafeDataReader = ask?.unsafe_data_reader || inherited?.unsafe_data_reader;
    return {
      ...(inherited?.deliverable === "operation" ? { deliverable: "operation" as const } : {}),
      ...((ask?.ongoing ?? inherited?.ongoing) !== undefined
        ? { ongoing: ask?.ongoing ?? inherited?.ongoing }
        : {}),
      ...((ask?.intelligence ?? inherited?.intelligence)
        ? { intelligence: ask?.intelligence ?? inherited?.intelligence }
        : {}),
      kind: inherited?.kind ?? "unclear",
      kind_source: "none",
      ...(ask?.premium_ask ? { premium_ask: true as const } : {}),
      ...(ask?.override_model_id ? { override_model_id: ask.override_model_id } : {}),
      ...(ask?.override_speed ? { override_speed: ask.override_speed } : {}),
      ...(ask?.override_reasoning ? { override_reasoning: ask.override_reasoning } : {}),
      ...(basisRef ? { basis: basisRef, basis_verified: tasks.graph.basisHolds(basisRef) } : {}),
      ...(ask?.rigor_ask ? { rigor_ask: ask.rigor_ask } : {}),
      ...(deliveryAsk ? { delivery_ask: deliveryAsk } : {}),
      ...(autonomyAsk !== undefined ? { autonomy_ask: autonomyAsk } : {}),
      ...(runsOnAsk ? { runs_on_ask: runsOnAsk } : {}),
      ...((ask?.placement_requirements ?? inherited?.placement_requirements)
        ? {
            placement_requirements:
              ask?.placement_requirements ?? inherited?.placement_requirements,
          }
        : {}),
      ...(internalStep ? { internal_step: true } : {}),
      ...(unsafeDataReader ? { unsafe_data_reader: true } : {}),
      ...(inFolder ? { in_place: { folder: true as const } } : {}),
      ...(ask?.skipped_plan_because ? { skipped_plan_because: ask.skipped_plan_because } : {}),
      escalate_from: escalation.stamp.from,
      escalation: escalation.stamp,
    };
  }
  return {
    ...(ask?.ongoing !== undefined ? { ongoing: ask.ongoing } : {}),
    ...(ask?.intelligence ? { intelligence: ask.intelligence } : {}),
    kind: ask?.kind ?? "unclear",
    kind_source: ask?.kind ? "firstmate:declared" : "none",
    ...(ask?.premium_ask ? { premium_ask: true as const } : {}),
    ...(ask?.override_model_id ? { override_model_id: ask.override_model_id } : {}),
    ...(ask?.override_speed ? { override_speed: ask.override_speed } : {}),
    ...(ask?.override_reasoning ? { override_reasoning: ask.override_reasoning } : {}),
    ...(basis ? { basis, basis_verified: tasks.graph.basisHolds(basis) } : {}),
    ...(ask?.rigor_ask ? { rigor_ask: ask.rigor_ask } : {}),
    ...(ask?.delivery_ask ? { delivery_ask: ask.delivery_ask } : {}),
    ...(ask?.autonomy_ask !== undefined ? { autonomy_ask: ask.autonomy_ask } : {}),
    ...(ask?.runs_on_ask?.trim() ? { runs_on_ask: ask.runs_on_ask.trim() } : {}),
    ...(ask?.placement_requirements ? { placement_requirements: ask.placement_requirements } : {}),
    ...(ask?.internal_step ? { internal_step: true } : {}),
    ...(ask?.doer ? { doer: ask.doer } : {}),
    ...(ask?.unsafe_data_reader ? { unsafe_data_reader: true } : {}),
    ...(ask?.in_folder ? { in_place: { folder: true as const } } : {}),
    ...(ask?.skipped_plan_because ? { skipped_plan_because: ask.skipped_plan_because } : {}),
  };
}

/**
 * Establish the shape's KIND (S3). Three shapes are never classified,
 * because the table decides them ABOVE the kind and a call could only
 * cost quota without changing the outcome: the captain named a model
 * (R0), the captain asked for premium (R1a), or this is an escalation
 * rung (R1b). Each records WHY it was skipped rather than leaving the
 * stopgap `none`, so the audit row never has to guess.
 *
 * Everything else asks the classifier, which cannot throw: its failures
 * and its abstentions both come back `unclear`, carrying their reason as
 * `kind_source`, and R8 routes them high exactly as S2 did.
 *
 * `declared` says the intent is the Firstmate's own, whose `read-only`
 * constraint decides the deliverable, so the classifier picks only within
 * that branch (INF-1430 piece 1). A crewmate's filed follow-up declares
 * nothing: its kind decides its deliverable, so every kind is offered.
 */
export async function classifyShape(
  options: Pick<CrewSupervisorOptions, "classifier" | "repos" | "tasks">,
  taskId: string,
  title: string,
  intent: SpawnIntent,
  repoId: string | null,
  shape: WorkShape,
  declared: boolean,
): Promise<WorkShape> {
  if (shape.deliverable === "operation" || deliverableFor(intent, undefined) === "operation")
    return { ...shape, kind: "unclear", kind_source: `${KIND_SOURCE.skipped}operation` };
  if (shape.kind_source === "firstmate:declared") return shape;
  const skip = shape.override_model_id
    ? "override"
    : shape.premium_ask
      ? "premium-ask"
      : shape.escalation
        ? "escalation"
        : undefined;
  if (skip) return { ...shape, kind_source: `${KIND_SOURCE.skipped}${skip}` };
  // A review's kind is the host's (delivery rigor phase 2), never asked.
  if (shape.kind === "review") return shape;
  const classifier = options.classifier;
  if (!classifier) return shape;
  const verdict = await classifier.classify(
    classifierInput(options, taskId, title, intent, repoId, shape, declared),
    AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
  );
  return {
    ...shape,
    kind: resolveKind(verdict),
    kind_source: verdict.source,
    ...(verdict.detail ? { kind_detail: verdict.detail } : {}),
  };
}

/** The bounded facts the classifier is given: no transcript, no repo map. */
function classifierInput(
  options: Pick<CrewSupervisorOptions, "repos" | "tasks">,
  taskId: string,
  title: string,
  intent: SpawnIntent,
  repoId: string | null,
  shape: WorkShape,
  declared: boolean,
): KindInput {
  const repo = repoId ? options.repos.get(repoId) : undefined;
  const constraints = (intent.constraints ?? [])
    .map((constraint) =>
      constraint.text ? `${constraint.kind}: ${constraint.text}` : constraint.kind,
    )
    .join("; ");
  // Only a VERIFIED basis is shown. An unverified one buys no cheaper
  // tier (R3/R5), so letting it colour the classification would smuggle
  // a claimed spec back in through the other door.
  const basis =
    shape.basis && options.tasks.graph.basisHolds(shape.basis)
      ? options.tasks.resolve(shape.basis)
      : undefined;
  return {
    taskId,
    title,
    goal: intent.goal,
    userWords: intent.userWords,
    // The branch the classifier picks within: the read-only declaration,
    // never the kind it is about to give (INF-1430 piece 1).
    ...(declared ? { deliverable: deliverableFor(intent, undefined) as "answer" | "change" } : {}),
    ...(constraints ? { constraints } : {}),
    ...(repo
      ? {
          repoName: repo.name,
          ...(repo.kind === "personal"
            ? {}
            : {
                delivery: deliveryForRecord({ shape }, repo.delivery, repo),
              }),
        }
      : {}),
    ...(basis
      ? {
          basis: {
            key: basis.key,
            title: basis.title,
            outcomeHead: basis.outcomeSummary ?? basis.outcome ?? "",
          },
        }
      : {}),
  };
}

/**
 * Stamp what the work DELIVERS on its shape (Task B). Derived by the host
 * from the typed `read-only` constraint the Firstmate declared
 * (`deliverableFor`), or from the kind for a crewmate's follow-up, which
 * carries no declaration, and re-derived wherever the kind moves. A
 * `review` task keeps whatever the derivation says; it is ungated for its
 * kind either way.
 */
export function withDeliverable(shape: WorkShape, intent: SpawnIntent | undefined): WorkShape {
  assertDeliverableConstraints(
    intent,
    isFolderWork(shape.in_place) || shape.deliverable === "operation",
  );
  const deliverable =
    isFolderWork(shape.in_place) || shape.deliverable === "operation"
      ? "operation"
      : deliverableFor(intent, shape.kind);
  // A typed result would reach the first mate as the reader's unmarked words.
  if (shape.unsafe_data_reader && (deliverable !== "answer" || shape.result_schema))
    throw new Error(UNSAFE_DATA_READER_ANSWERS);
  return { ...shape, deliverable };
}

/** Why an unsafe data reader in the personal workspace is refused before it starts. */
export const UNSAFE_DATA_READER_PROJECT =
  // i18n-exempt: a refusal served to the first mate
  "An unsafe data reader never runs in the personal workspace, whose files are the captain's own: name another project as repo_id, or none for an empty folder of its own.";

/** Why an unsafe data reader that would deliver anything but an answer is refused before it starts. */
export const UNSAFE_DATA_READER_ANSWERS_RULE =
  // i18n-exempt: a refusal served to the first mate
  "An unsafe data reader only answers in words: give it the read-only constraint, and neither operation, in_folder nor result_schema.";
// i18n-exempt: a refusal served to the first mate
export const UNSAFE_DATA_READER_ANSWERS = `${UNSAFE_DATA_READER_ANSWERS_RULE} Nothing was started.`;

/** What a record's shape says it delivers; a pre-axis row shipped a change. */
export function deliverableOf(record: TaskRecord | undefined): Deliverable {
  return record?.shape?.deliverable ?? "change";
}

/**
 * A shape with its basis verdict derived now, for the routing table. The
 * record never stores the verdict (`TaskService.graph.basisHolds`): a step
 * planned behind the task it builds on names a basis that has not
 * answered yet, and the verdict that counts is the one at the moment the
 * work routes.
 */
export function withBasisVerdict(tasks: TaskService, shape: WorkShape): WorkShape {
  if (!shape.basis) return shape;
  return { ...shape, basis_verified: tasks.graph.basisHolds(shape.basis) };
}

/**
 * The answer a change is built on (Task B, F3 A). A verified basis is a
 * task whose answer the host can hand over verbatim - its report and the
 * card the captain read - so the builder starts from the finding instead
 * of being told to go and repeat it. Nothing here judges: `basisHolds`
 * decides the basis counts, and an unverified one buys neither a cheaper
 * tier nor this section.
 */
export function basisFacts(
  options: SourceOptions,
  cards: SourceCards,
  record: TaskRecord | undefined,
): BasisBriefFacts | undefined {
  const ref = record?.shape?.basis;
  if (!ref || !options.tasks.graph.basisHolds(ref)) return undefined;
  const basis = options.tasks.resolve(ref);
  if (!basis || basis.id === record.id) return undefined;
  return sourceFacts(options, cards, basis);
}

/** Read a declared source; its existence alone is never approval. */
export function sourceFacts(
  options: SourceOptions,
  cards: SourceCards,
  basis: TaskRecord,
): BasisBriefFacts {
  const timeline = options.tasks.timeline(basis.id);
  const card = cards.newestAnswerForTask(basis.id);
  // An unsafe data reader's card words may carry words anyone can write: a
  // builder reads them between reader-data marks (docs/agents-reach.md).
  const reader = basis.shape?.unsafe_data_reader === true;
  const at = Date.now();
  const mark = (words: string) => (reader ? readerDataLine(words, at) : words);
  // Its option labels in the captain's answers, marked the same each time so
  // a label equal to its value reads once; the captain's words stay as written.
  const authorWords = (answers: readonly CardAnswer[]) =>
    reader && card
      ? answersWithAuthorWordsMarked(answers, (words) => readerSavedLine(`card:${card.id}`, words))
      : answers;
  // Only a change's working copy holds its work: an answer task commits
  // nothing and its scratch copy goes with it, so its answer is the report
  // and the card below, never a branch to start from.
  const change = deliverableOf(basis) === "change";
  // A branch on another computer is read here only once its work is home,
  // on the kept ref.
  const branch =
    change && basis.workspaceState === "present" && basis.branch && !basis.deviceId
      ? basis.branch
      : undefined;
  const keptRef = change && !branch ? keptRefOf(options.tasks, basis.id) : undefined;
  // Each reply reaches the builder with the settings it was sent with, as
  // its author read it then; the thread shows them apart (FI3-617).
  const thread = card
    ? cards
        .messages(card.id)
        .filter((message) => message.text.trim() || message.notes?.length)
        .map((message) => {
          const text = replyWithSettings(
            withoutFirstmateHint(cardMessageText(message)),
            message.answers && authorWords(message.answers),
          );
          return {
            who: message.who,
            text: crewmateWriterOf(card, message) === basis.id ? mark(text) : text,
          };
        })
    : [];
  // The choice, the answers and the body all come off that one card, so a
  // later card on the task never lends the builder its choice instead.
  const resolution = card ? cards.newestResolutionForTask(basis.id, card.id, true) : undefined;
  const offer = resolution?.offer ?? resolution?.card;
  const choice = offer?.actions.find((entry) => entry.id === resolution?.action)?.label;
  // Current submissions on that card (actions or replies) supersede
  // legacy resolution-only answers, including Firstmate-authored replies.
  const submitted = card
    ? options.cardStore
        .observations(card.id)
        .filter(
          (event) =>
            (event.kind === "action" || event.kind === "message_ref") && event.actor === "captain",
        )
        .map((event) =>
          cardAnswersSchema.safeParse((event.payload as { answers?: unknown }).answers),
        )
        .filter((parsed) => parsed.success)
        .at(-1)
    : undefined;
  const latest = submitted?.success ? submitted.data : resolution?.answers;
  const answers = latest ? cardAnswerLines(authorWords(latest)) : undefined;
  // What the captain's field sent with the closing choice (`choice-attachments.md`):
  // its notes and files as words here, its pictures among the brief's own.
  const sent = resolution?.carried;
  const carried = sent
    ? carriedLines({ ...sent, ...(sent.files ? { files: withoutFirstmateHint(sent.files) } : {}) })
    : [];
  const result = options.tasks.latestResult(basis.id);
  const unmarkedBody = offer?.body ?? card?.body;
  // The body may be saved whole in a file, so it carries its own reminder.
  const rawBody = unmarkedBody && reader ? readerDataAnswer(unmarkedBody, at) : unmarkedBody;
  const cardBody = rawBody ? cardPictureFiles(rawBody, options.paths.crewmatesDir) : undefined;
  return {
    key: basis.key || basis.id,
    taskId: basis.id,
    title: servedTaskTitle(basis, options.tasks.graph, "line"),
    ...(basis.intent?.userWords ? { userWords: basis.intent.userWords } : {}),
    ...(basis.outcome ? { outcome: basis.outcome } : {}),
    ...(result ? { result: result.value } : {}),
    reports: timeline
      .filter((event) => event.kind === "report")
      .map((event) => ({ event_id: event.id, text: event.text })),
    ...(cardBody ? { card: cardBody.body } : {}),
    ...(cardBody?.pictures.length ? { pictures: cardBody.pictures } : {}),
    ...(cardBody?.recordings.length ? { recordings: cardBody.recordings } : {}),
    ...(branch ? { branch } : {}),
    ...(keptRef ? { keptRef } : {}),
    ...(thread.length > 0 ? { thread } : {}),
    ...(choice ? { choice: mark(choice) } : {}),
    ...(choice && resolution?.by === "host" ? { automatic: true as const } : {}),
    ...(answers ? { answers } : {}),
    ...(carried.length > 0 ? { carried } : {}),
  };
}

/**
 * Where a task that branches from another starts (INF-799 piece 1,
 * `branch_from`): that task's branch head while its working copy is
 * present on this Mac, else the kept ref its work was saved on. Answers a
 * refusal in words when the named task is unknown, is this task, is in
 * another project, or has neither, so a tool call reads it as text and a
 * start fails with it.
 */
export function branchFromSource(
  tasks: TaskService,
  ref: string,
  repoId: string | null,
  selfId?: string,
): { task: TaskRecord; ref: string } | { refused: string } {
  const source = tasks.resolve(ref.trim());
  if (!source) return { refused: `Unknown branch_from "${ref}": name a task by its key.` };
  const key = source.key || source.id;
  if (source.id === selfId) return { refused: "A task cannot branch from itself." };
  if (source.repoId !== repoId) {
    const projectId =
      (selfId ? tasks.get(selfId)?.projectId : undefined) ??
      (repoId ? tasks.projects.forRepo(repoId)?.id : undefined) ??
      "";
    return {
      refused: elsewhereWords("branch_from", source, { repoId, projectId }, (record) =>
        tasks.repositoryNameOf(record),
      ),
    };
  }
  if (source.workspaceState === "present" && source.branch && !source.deviceId)
    return { task: source, ref: source.branch };
  const kept = keptRefOf(tasks, source.id);
  if (kept) return { task: source, ref: kept };
  if (source.workspaceState === "present" && source.deviceId) {
    // INF-3718: say what works now, not only the wait for its work to come home.
    const change =
      source.delivery?.prUrl && source.delivery.prNumber !== undefined
        ? `its pull request ${source.delivery.changeLabel ?? source.delivery.prUrl}`
        : source.branch
          ? `its branch ${source.branch}, if it pushed it,`
          : "the version it pushed";
    return {
      refused: `branch_from ${key}'s working copy is on another computer, so nothing here can branch from it yet. What works now: leave branch_from out and name ${change} in the brief for the new crewmate to start from. Or call again with branch_from once ${key}'s work is home and saved.`,
    };
  }
  return {
    refused: `branch_from ${key} has no branch or saved work to start from: name a task that has started work in this project.`,
  };
}

/**
 * A `branch_from` source whose crewmate has closed while its working copy
 * is still on the computer that ran it, with nothing of it saved here yet:
 * its work is on its way home (`PlacedCopies.retire`), which saves it on
 * the source's kept ref and only then marks the copy removed. A task that
 * branches from it waits for that save instead of being refused, and
 * starts at the saved commit (`branchFromSource`). Undefined for every
 * other source, which `branchFromSource` answers as it always has.
 */
export function sourceComingHome(
  tasks: TaskService,
  ref: string,
  repoId: string | null,
  selfId?: string,
): { task: TaskRecord; deviceId: string } | undefined {
  const source = tasks.resolve(ref.trim());
  if (!source || source.id === selfId || source.repoId !== repoId) return undefined;
  // Open and active work is not closed: its crewmate may still commit there.
  if (source.status === "open" || source.status === "active") return undefined;
  if (source.workspaceState !== "present" || !source.deviceId) return undefined;
  if (keptRefOf(tasks, source.id)) return undefined;
  return { task: source, deviceId: source.deviceId };
}

/** A listed part whose saved work a combining part brings in, at `ref`. */
export type MergeSource = { task: TaskRecord; ref: string };
/** A listed part a combining part leaves out: dropped, or closed with nothing saved. */
export type MergeLeftOut = { task: TaskRecord; why: "dropped" | "nothing-saved" };

/**
 * Where each listed part a program part combines stands (`merge_from`,
 * docs/programs.md, "Parts that combine"), read in the order listed: a part
 * closed done with saved work is a source at that work (`branchFromSource`),
 * a dropped part or one closed with nothing saved is left out, and the first
 * part closed on another computer with its work not home yet is `coming`,
 * which the start waits for. A part still open or running, unknown, this
 * task itself or in another repository refuses the start in words: the
 * part's `blocks` links hold its start until each listed part closes, so a
 * refusal means a link was removed.
 */
export function mergeFromSources(
  tasks: TaskService,
  refs: readonly string[],
  repoId: string | null,
  selfId?: string,
):
  | { sources: MergeSource[]; leftOut: MergeLeftOut[] }
  | { coming: { task: TaskRecord; deviceId: string } }
  | { refused: string } {
  const sources: MergeSource[] = [];
  const leftOut: MergeLeftOut[] = [];
  for (const ref of refs) {
    const task = tasks.resolve(ref.trim());
    const named = mergeFromRefusal(tasks, ref, task, repoId, selfId);
    if (named) return { refused: named };
    if (!task) continue;
    const key = task.key || task.id;
    // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
    if (task.status === "open" || task.status === "active")
      return {
        refused: `merge_from ${key} is still ${task.status}: a task that combines others starts only once each has closed.`,
      };
    if (task.status === "dropped") {
      leftOut.push({ task, why: "dropped" });
      continue;
    }
    const home = sourceComingHome(tasks, ref, repoId, selfId);
    if (home) return { coming: home };
    const source = branchFromSource(tasks, ref, repoId, selfId);
    if ("refused" in source) leftOut.push({ task, why: "nothing-saved" });
    else sources.push(source);
  }
  return { sources, leftOut };
}

/** Why one listed part cannot be combined at all, whatever state it is in. */
function mergeFromRefusal(
  tasks: TaskService,
  ref: string,
  task: TaskRecord | undefined,
  repoId: string | null,
  selfId: string | undefined,
): string | undefined {
  // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
  if (!task) return `Unknown merge_from "${ref}": name a task by its key.`;
  // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
  if (task.id === selfId) return "A task cannot combine its own work.";
  if (task.repoId === repoId) return undefined;
  const projectId =
    (selfId ? tasks.get(selfId)?.projectId : undefined) ??
    (repoId ? tasks.projects.forRepo(repoId)?.id : undefined) ??
    "";
  return elsewhereWords("merge_from", task, { repoId, projectId }, (record) =>
    tasks.repositoryNameOf(record),
  );
}

/**
 * The waits a task that combines others takes (`merge_from`): each listed
 * task still open or running, by id, as `blocks` links, since its start
 * reads only closed work (`mergeFromSources`). A closed task holds nothing
 * to wait for, and an unknown one is refused by `mergeFromShape`.
 */
export function mergeFromWaits(tasks: TaskService, refs: readonly string[] | undefined): string[] {
  return (refs ?? []).flatMap((ref) => {
    const task = ref.trim() ? tasks.resolve(ref.trim()) : undefined;
    return task && (task.status === "open" || task.status === "active") ? [task.id] : [];
  });
}

/**
 * The `merge_from` a program part or the first mate's task is filed with: each listed task by key,
 * in the order listed, refused in words when one is unknown, repeated,
 * this task or in another repository. Whether each has saved work is read
 * at the start (`mergeFromSources`), since a listed part may still run.
 */
export function mergeFromShape(
  tasks: TaskService,
  refs: readonly string[],
  repoId: string | null,
  selfId?: string,
): { merge_from: string[] } | { refused: string } {
  // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
  if (refs.length < 2) return { refused: "merge_from names two or more tasks." };
  const keys: string[] = [];
  for (const ref of refs) {
    const task = tasks.resolve(ref.trim());
    const refused = mergeFromRefusal(tasks, ref, task, repoId, selfId);
    // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
    if (refused || !task) return { refused: refused ?? `Unknown merge_from "${ref}".` };
    const key = task.key || task.id;
    // i18n-exempt: tool text served to the first mate or a program's crewmate, never shown to a person
    if (keys.includes(key)) return { refused: `merge_from names ${key} twice.` };
    keys.push(key);
  }
  return { merge_from: keys };
}

/**
 * The typed hand-off a new task declares (INF-799 piece 1): its result
 * shape, checked to be a JSON Schema with an object at its root, and the
 * task it branches from, checked to hold a branch or saved work in the
 * same project and stored by key, or to be closed with that work still on
 * its way home (`sourceComingHome`), or the tasks whose work it combines
 * (`mergeFromShape`), never both. A refusal is words, nothing filed.
 */
export function handOffShape(
  tasks: TaskService,
  ask:
    | Pick<WorkShapeAsk, "result_schema" | "branch_from" | "merge_from" | "branch" | "into">
    | undefined,
  repoId: string | null,
  selfId?: string,
):
  | Pick<WorkShape, "result_schema" | "branch_from" | "merge_from" | "branch" | "into">
  | { refused: string } {
  const refused = ask?.result_schema ? resultSchemaRefusal(ask.result_schema) : undefined;
  if (refused) return { refused };
  const mergeRefs = ask?.merge_from?.map((ref) => ref.trim()).filter(Boolean) ?? [];
  if (mergeRefs.length > 0 && ask?.branch_from?.trim())
    return { refused: MERGE_FROM_BESIDE_BRANCH_FROM };
  const merging: { merge_from?: string[] } | { refused: string } =
    mergeRefs.length > 0 ? mergeFromShape(tasks, mergeRefs, repoId, selfId) : {};
  if ("refused" in merging) return merging;
  // The first mate's branch name is taken as written or refused in words,
  // never rewritten to fit (docs/architecture.md, "A task's branch").
  const branch = ask?.branch;
  const branchRefused = branch === undefined ? undefined : branchNameRefusal(branch);
  if (branchRefused) return { refused: branchRefused };
  const ref = ask?.branch_from?.trim();
  const source = ref ? branchFromSource(tasks, ref, repoId, selfId) : undefined;
  // A step filed behind the step it continues names work with no working
  // copy yet: not started, or claimed while its copy is still being made
  // (`claimForDispatch` marks it active with no assignee; `dispatch` records
  // the copy and the assignee together). Work dispatched with no copy, such
  // as a personal-workspace task, has an assignee and stays refused.
  // Its branch is checked again when this one starts.
  const named = ref ? tasks.resolve(ref) : undefined;
  const unstarted =
    named?.workspaceState === "none" &&
    (named.status === "open" || (named.status === "active" && !named.assignee));
  // A source that closed with its work still on another computer is checked
  // again at the start, which waits for that work to come home.
  const comingHome = ref ? sourceComingHome(tasks, ref, repoId, selfId) : undefined;
  if (
    source &&
    "refused" in source &&
    !comingHome &&
    !(unstarted && named.repoId === repoId && named.id !== selfId)
  )
    return source;
  return {
    ...(ask?.result_schema ? { result_schema: ask.result_schema } : {}),
    ...(named ? { branch_from: named.key || named.id } : {}),
    ...merging,
    ...(branch ? { branch } : {}),
    // Checked where the project lives by the tool call (`checkTaskInto`).
    ...(ask?.into?.trim() ? { into: ask.into.trim() } : {}),
  };
}

/**
 * The hidden ref a task's unlanded work was saved on when its working
 * copy went, read off the timeline's save note (`retireClosedCopy`); none
 * when nothing was saved, its work all merged.
 */
function keptRefOf(tasks: TaskService, taskId: string): string | undefined {
  const saves = tasks
    .timeline(taskId)
    .map((event) => (event.data as { saved?: { ref?: unknown } } | null)?.saved?.ref)
    .filter((ref): ref is string => typeof ref === "string" && ref.length > 0);
  return saves.at(-1);
}
