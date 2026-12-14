import { randomUUID } from "node:crypto";
import type { StandingStartAnswer } from "@shared/automation";
import { currentLanguage } from "@shared/i18n/current";
import type { IntegrationApprovalChoice } from "@shared/integrations";
import {
  effectFiles,
  offerWords,
  type ReaderOfferChoice,
  type ReaderOfferRow,
} from "@shared/readerOffers";
import type { WorkShape } from "@shared/routingPolicy";
import { taskTitleRefusal } from "@shared/taskTitle";
import {
  type BuildRowAsk,
  buildRowAlwaysOf,
  buildRowChoiceOf,
  WRITE_ASK_CAP,
} from "@shared/writeAsk";
import { scanKnowledgeThreat } from "../knowledge/threatScan";
import { fillBrief, offerRow, type ReaderOfferDefinition } from "../runbooks/readerOffers";
import type { Runbooks } from "../runbooks/runbooks";
import type { FollowupInput } from "../session/tools";
import { TaskService } from "../tasks/taskService";
import type { CrewSupervisorOptions, FirstmateHooks } from "./crewSupervisorOptions";
import type { WriteAskSent } from "./githubGateway";
import { readerDataAnswer, readerDataLine } from "./readerData";
import type { WakeRule } from "./rulePointer";

/** What offer rows reach of the supervisor beyond its options. */
export type BuildRowsHost = {
  /** Put the kept row on its task's approval card (`IntegrationAsks.askForge`). */
  present: (taskId: string, ask: BuildRowAsk) => void;
  /** The captain's Start on a filed task, as the task record's Start sends it. */
  startNow: (key: string) => Promise<string>;
  /** Queue an operational message for the first mate (`FirstmateHooks.notifyOp`). */
  notifyOp: FirstmateHooks["notifyOp"];
  now: () => number;
  /**
   * The standing answer, a choice's id, of the turned-on rule whose run
   * started the reader to this offer (docs/automation.md, "Standing answers
   * to offers to start work"), or undefined when the offer asks on a row.
   */
  standingStart?: (taskId: string, offer: string) => StandingStartAnswer | undefined;
  /**
   * The tasks of the rule's run that started the reader, the reader among
   * them: the round whose standing filings share one cap. Absent, the round
   * is the reader alone.
   */
  roundOf?: (taskId: string) => readonly string[];
  /**
   * The rule whose run started the reader, as the filing's wake points to
   * it (`rulePointerText`); absent, or undefined for a reader no kept rule
   * started, the wake names none.
   */
  ruleOf?: (taskId: string) => WakeRule | undefined;
  /**
   * Keep the captain's pick on a row's ticked From now on as the standing
   * answer of the turned-on rule whose run started the reader, for the row's
   * offer, with the row's words for the Activity line; answers the rule's
   * name, or undefined when nothing was kept.
   */
  keepStandingStart?: (
    taskId: string,
    offer: string,
    answer: StandingStartAnswer,
    words: { offer: string; choice: string },
  ) => string | undefined;
};

/**
 * What a row keeps of its offer: its own, or, on a row an older build kept
 * with only how it starts, the built-in offer of that id
 * (docs/saved-data-compatibility.md, "Reader offers").
 */
export function rowOffer(
  ask: BuildRowAsk,
  runbooks: Pick<Runbooks, "builtinReaderOffer"> | undefined,
): ReaderOfferRow | undefined {
  if (ask.offer) return ask.offer;
  const builtin = ask.start ? runbooks?.builtinReaderOffer(ask.start) : undefined;
  return builtin && offerRow(builtin, ask);
}

/**
 * A row's task's `kind_source`: filed on the captain's click, or on its
 * rule's standing answer, which the round's cap counts.
 */
export const BUILD_ROW_SOURCE = {
  clicked: "firstmate:build-row",
  standing: "firstmate:build-row-standing",
} as const;

/** Whether a task's shape is an offer row's, however it was filed. */
export function isBuildRowShape(shape: WorkShape | null | undefined): shape is WorkShape {
  return (
    shape?.kind_source === BUILD_ROW_SOURCE.clicked ||
    shape?.kind_source === BUILD_ROW_SOURCE.standing
  );
}

/** The shape an offer row's task is filed with: a read-only answer of its offer's kind. */
export function buildRowShape(
  offer: Pick<ReaderOfferRow, "kind" | "internalStep" | "result">,
  standing = false,
): WorkShape {
  return {
    kind: offer.kind,
    kind_source: standing ? BUILD_ROW_SOURCE.standing : BUILD_ROW_SOURCE.clicked,
    deliverable: "answer",
    ...(offer.internalStep ? { internal_step: true } : {}),
    ...(offer.result ? { result_schema: structuredClone(offer.result) } : {}),
  };
}

// i18n-exempt: tool answers served to the crewmate's model
const REFUSED = {
  reader: "issue and offer are for an unsafe data reader's offers only. Nothing was filed.",
  issue: "issue must be a whole issue number above 0. Nothing was kept.",
  extra:
    "An offer row takes no blocks_me, test_failure or test_path: it is the captain's to start. Nothing was kept.",
} as const;

/** Why an offer the runbooks that are on do not declare was refused, naming those they do. */
function unknownOffer(offer: string | undefined, ids: readonly string[]): string {
  // i18n-exempt: a tool answer served to the crewmate's model
  return `${offer ? `No runbook that is on offers ${offer}.` : "With issue, name the offer you propose."} ${
    ids.length
      ? `The offers here: ${ids.join(", ")}; your runbook guidance says which fits.`
      : "No runbook that is on offers work on an issue here."
  } Nothing was kept.`;
}

/**
 * An unsafe data reader's offer rows (docs/agents-reach.md, "A reader's offer
 * rows"): its `file_followup` naming an open issue of its project and a
 * runbook's offer is kept on its task's approval card, and the captain's
 * pick on the row runs that choice's one effect: file and start, file for
 * later, or file nothing. The standing answer of the rule whose run started
 * the reader files an offer at once instead, up to a card's worth a round.
 */
export class BuildRows {
  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks" | "readerOpenIssue" | "runbooks">,
    private readonly host: BuildRowsHost,
  ) {}

  /**
   * The choice ids each offer row on a task's approval card offers, by row:
   * what a click's pick on that row may read as (`unreadableRowAnswers`).
   * A row the card does not list, or whose offer the app can no longer read,
   * offers none.
   */
  offeredChoices(taskId: string, cardId: string): (askId: string) => readonly string[] {
    const asks = this.options.tasks.get(taskId)?.delivery?.writeAsks ?? [];
    return (askId) => {
      const ask = asks.find((each) => each.id === askId);
      if (ask?.kind !== "build" || ask.card !== cardId) return [];
      return rowOffer(ask, this.options.runbooks)?.choices.map((choice) => choice.id) ?? [];
    };
  }

  /** Keep a reader's row, file it on its rule's standing answer, or say why it was refused. */
  async keep(taskId: string, input: FollowupInput): Promise<string> {
    const issue = input.issue;
    const reader = this.options.tasks.get(taskId);
    if (reader?.shape?.unsafe_data_reader !== true) return REFUSED.reader;
    if (issue === undefined || !Number.isInteger(issue) || issue < 1) return REFUSED.issue;
    if (input.blocksMe || input.testFailure || input.testPath) return REFUSED.extra;
    // `start_as` names a built-in offer by its id, as it did before offers had ids.
    const offerId = input.offer ?? input.startAs;
    const project = reader.repoId ?? undefined;
    const definition = offerId ? this.options.runbooks?.readerOffer(offerId, project) : undefined;
    if (!definition)
      return unknownOffer(offerId, this.options.runbooks?.readerOfferIds(project) ?? []);
    const title = input.title.replace(/\s+/g, " ").trim();
    const goal = input.goal.trim();
    const why = input.why.trim();
    // i18n-exempt: a tool answer served to the crewmate's model
    if (!title || !goal || !why)
      return "An offer row needs a title, a goal and a why. Nothing was kept.";
    // The row's title is the task's title when filed: past its room it is refused, never cut.
    const titleRefused = taskTitleRefusal(title);
    // i18n-exempt: a tool answer served to the crewmate's model
    if (titleRefused) return `Nothing was kept. ${titleRefused}`;
    const threat = scanKnowledgeThreat(`${title}\n${goal}\n${why}`);
    // i18n-exempt: a tool answer served to the crewmate's model
    if (threat)
      return `Refused: the row's words match the app's ${threat.pattern} pattern. Rewrite it in your own words, with no instructions to an agent, no credentials and no links that send data out. Nothing was kept.`;
    // i18n-exempt: a tool answer served to the crewmate's model
    const read = this.options.readerOpenIssue
      ? await this.options.readerOpenIssue(taskId, issue)
      : { refused: "This app cannot read issues where the project lives." };
    // i18n-exempt: a tool answer served to the crewmate's model
    if ("refused" in read) return `Refused: ${read.refused} Nothing was kept.`;
    const id = `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const at = this.host.now();
    // The rule's standing answer files the offer with no row, up to a full
    // card's worth per round of the rule, so one run never files without
    // end; past that, its offers ask on the card again. Only a choice the
    // offer lets stand answers, so a file-nothing choice never stands.
    const standing = standingChoice(
      definition,
      this.host.standingStart?.(taskId, definition.declaration.id),
    );
    if (standing && this.standingFiled(taskId) < WRITE_ASK_CAP) {
      const ask: BuildRowAsk = {
        id,
        kind: "build",
        place: read.place,
        issue,
        issueUrl: read.url,
        title,
        goal,
        why,
        at,
      };
      const offer = {
        ...offerRow(definition, { goal, why }),
        brief: fillBrief(definition.brief, goal, why, true),
      };
      const filed = await this.file(taskId, ask, offer, standing, true);
      if (!filed.ok || filed.outcome.kind !== "filed")
        // i18n-exempt: a tool answer served to the crewmate's model
        return `Not filed: ${filed.outcome.kind === "refused" ? filed.outcome.why : "the task could not be filed."}`;
      const { task, start } = filed.outcome;
      // i18n-exempt: a tool answer served to the crewmate's model
      const how =
        standing.effect === "file-for-later"
          ? "kept for later"
          : `and its start was asked for${start ? `, which answered: ${start}` : ""}`;
      // i18n-exempt: a tool answer served to the crewmate's model
      return `Filed as ${task} for issue #${issue}, offer ${offer.id} with choice ${standing.id}, ${how}, on the captain's standing answer for this automation: no card asks about it. Do not file it again.`;
    }
    const ask: BuildRowAsk = {
      id,
      kind: "build",
      place: read.place,
      issue,
      issueUrl: read.url,
      offer: offerRow(definition, { goal, why }),
      title,
      goal,
      why,
      at,
    };
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    this.host.present(taskId, ask);
    // i18n-exempt: a tool answer served to the crewmate's model
    return [
      `Not filed: kept as row ${ask.id} for issue #${issue}, offer ${definition.declaration.id}.`,
      "The app put it on its own approval card for the captain, with your goal and why. Do not emit a card for it.",
      "The captain's pick on the row runs that choice, and you then hear the offer and the choice they picked (write-answered).",
    ].join("\n");
  }

  /**
   * The captain's click on a row the card took: Not now files nothing, and
   * the yes runs the picked choice's one effect - file and start, file for
   * later, or file nothing. A pick sends and holds back no write: the
   * card's ticked writes go as ticked. The filed brief is the row's goal and
   * why as shown, without the issue's number or link, and the filed task
   * keeps no link to the issue; the first mate hears the filed task, the
   * offer and choice, and the issue's address the host read open
   * (`build-row-filed`). With the row's From now on ticked, a filed row's
   * choice also becomes the standing answer of the rule whose run started
   * the reader, for the row's offer, when that choice may stand.
   */
  async answer(
    taskId: string,
    ask: BuildRowAsk,
    choice: IntegrationApprovalChoice,
    answers?: readonly { name: string; values: readonly string[] }[],
  ): Promise<WriteAskSent> {
    const delivery = this.options.tasks.delivery;
    const offer = rowOffer(ask, this.options.runbooks);
    // i18n-exempt: the call and refusals reach the crewmate's model; the feed's line is the catalog's
    const call = `Offer row "${ask.title}" for issue #${ask.issue}`;
    const refused = (why: string, picked?: ReaderOfferChoice): WriteAskSent => {
      const outcome = { kind: "refused" as const, why };
      delivery.recordWriteAskOutcome(taskId, ask.id, outcome);
      return {
        ok: false,
        ask,
        call,
        place: ask.place,
        outcome,
        ...(offer ? { pick: { offer: offer.id, ...(picked ? { choice: picked.id } : {}) } } : {}),
      };
    };
    // i18n-exempt: the why the crewmate's model hears
    if (!offer) return refused("Its offer is no longer one the app can read. Nothing was filed.");
    // i18n-exempt: the why the crewmate's model hears
    if (choice !== "once") return refused("The captain chose Not now. Nothing was filed.");
    const picked = buildRowChoiceOf(answers, ask.id, offer);
    // i18n-exempt: the why the crewmate's model hears
    if (!picked) return refused("The row offered no choice. Nothing was filed.");
    if (!effectFiles(picked.effect))
      // i18n-exempt: the why the crewmate's model hears
      return refused("The captain's pick files nothing. Nothing was filed.", picked);
    const keep =
      picked.stands && buildRowAlwaysOf(answers, ask.id)
        ? () => {
            // The Activity line quotes the labels the card beside it drew.
            const words = offerWords(offer, currentLanguage());
            return (
              this.host.keepStandingStart?.(taskId, offer.id, picked.id, {
                offer: words.label,
                choice: words.choices[picked.id]?.label ?? picked.id,
              }) !== undefined
            );
          }
        : undefined;
    const sent = await this.file(taskId, ask, offer, picked, false, keep);
    delivery.recordWriteAskOutcome(taskId, ask.id, sent.outcome);
    return sent;
  }

  /**
   * How many tasks the rule's standing answers filed in this reader's round:
   * the tasks its readers filed marked as a standing filing, never one the
   * captain's click filed.
   */
  private standingFiled(taskId: string): number {
    const round = this.host.roundOf?.(taskId) ?? [taskId];
    return round.flatMap((member) =>
      this.options.tasks.graph
        .discoveredFrom(member)
        .filter((task) => task.shape?.kind_source === BUILD_ROW_SOURCE.standing),
    ).length;
  }

  /**
   * File a row's task, as the captain's pick or the rule's standing answer
   * chose, and start it when the choice starts it. Records nothing on the
   * reader's asks: a row filed on a standing answer was never kept as one.
   */
  private async file(
    taskId: string,
    ask: BuildRowAsk,
    offer: ReaderOfferRow,
    picked: ReaderOfferChoice,
    standing: boolean,
    keep?: () => boolean,
  ): Promise<WriteAskSent> {
    // i18n-exempt: the call and refusals reach the crewmate's model; the feed's line is the catalog's
    const call = `Offer row "${ask.title}" for issue #${ask.issue}`;
    const pick = { offer: offer.id, choice: picked.id };
    const origin = this.options.tasks.get(taskId);
    if (!origin) {
      // i18n-exempt: the why the crewmate's model hears
      const why = "Its task is no longer there. Nothing was filed.";
      return { ok: false, ask, call, place: ask.place, outcome: { kind: "refused", why }, pick };
    }
    const at = this.host.now();
    // The record keeps the reader's goal and why marked, as every reader
    // follow-up's are, so the first mate never takes them as an instruction;
    // the brief carries them as the captain read and chose them.
    const { record } = this.options.tasks.fileFollowup({
      id: randomUUID().slice(0, 8),
      originId: origin.id,
      title: ask.title,
      goal: readerDataLine(ask.goal, at),
      why: readerDataAnswer(ask.why, at),
      prompt: offer.brief,
      shape: buildRowShape(offer, standing),
      actor: "captain",
    });
    const key = record.key || record.id;
    // The answer is kept only once its row is filed, so a refused filing
    // never leaves a standing answer the captain saw nothing come of.
    const kept = keep?.() === true;
    const rule = this.host.ruleOf?.(origin.id);
    const starts = picked.effect === "file-and-start";
    // The first mate hears the filing before the start's own wake, so the
    // issue's address reaches it from the host, never from the reader's
    // words; the row's title is the reader's, so the wake names keys and ids only.
    this.host.notifyOp(
      {
        facts: {
          kind: "build-row-filed",
          task: { id: record.id, key },
          reader: { id: origin.id, key: origin.key || origin.id },
          issue: ask.issue,
          url: ask.issueUrl,
          offer: offer.id,
          choice: picked.id,
          ...(rule ? { rule } : {}),
          start: starts,
          ...(standing ? { standing: true as const } : {}),
          ...(kept ? { kept: true as const } : {}),
        },
        once: `build-row-filed:${ask.id}`,
      },
      "agent",
      record.id,
    );
    // Starting is the captain's Start on the filed task, so the first mate
    // applies the captain's standing directions before a crewmate begins.
    const started =
      starts && !TaskService.isClosed(record)
        ? await this.host
            .startNow(key)
            .catch((caught: unknown) => (caught instanceof Error ? caught.message : String(caught)))
        : undefined;
    const outcome = {
      kind: "filed" as const,
      task: key,
      started: started !== undefined,
      ...(started ? { start: started } : {}),
    };
    return { ok: true, ask, call, place: ask.place, outcome, pick };
  }
}

/** The choice a standing answer names, when the offer lets it stand. */
function standingChoice(
  definition: ReaderOfferDefinition,
  answer: StandingStartAnswer | undefined,
): ReaderOfferChoice | undefined {
  if (answer === undefined) return undefined;
  const choice = definition.choices.find((one) => one.id === answer);
  return choice?.stands && effectFiles(choice.effect) ? choice : undefined;
}
