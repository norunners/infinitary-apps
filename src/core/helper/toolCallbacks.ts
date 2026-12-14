import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import {
  CARD_MEDIA_PIECE_BYTES,
  cardSoundNames,
  cardTypefaceNames,
  parseCardMediaFileName,
  parseCardTypefaceFileName,
} from "@shared/cardPictures";
import type { StagedChangePresentation } from "@shared/changePresentation";
import { wireRepairImpact } from "@shared/checkRepair";
import { changesStoryAround, keepsCardTypefaces } from "@shared/contractFeatures";
import { HOME } from "@shared/deviceNames";
import type { WorkInvokeChannel } from "@shared/ipc";
import { PLACED_COPY_CHUNK_BYTES, placedCardAnswerSchema, placedSecretsSchema } from "@shared/work";
import { toolTextSchema, WORK_TOOL_REQUESTS, type WorkToolChannel } from "@shared/workTools";
import { appTool } from "../axi/appToolWords";
import { contractChange, listsChange } from "../connection/contractChanges";
import { filesAskedOfHome, type TaskFiles } from "../files/taskFiles";
import { PLACED_RELEASE_FILE_REFUSAL } from "../forge";
import type { TaskIntegrations } from "../integrations";
import type { MediaProbe, TypefaceProbe } from "../pi/cardImages";
import { verifyKeptValidationEvidenceSync } from "../pi/validationEvidence";
import type { SecretsCatalog } from "../secrets/requests";
import { answersInWords, fieldsOf, forwardedCallbacks } from "../session/toolCrossing";
import { CardRefusedError, type CrewmateToolDelegate } from "../session/tools";
import { HANDOVER_OUT_DIR_NAME } from "../tasks/handoverFiles";
import { integrationsAskedOfHome } from "./integrationsThere";
import {
  carryStory,
  type PlacedMedia,
  sendCardData,
  sendCardSounds,
  sendPictures,
} from "./placedStoryMedia";
import type { PlacedTasks } from "./placedTasks";

/**
 * What a crewmate's tools and commands ask of its home from a computer that
 * runs work (docs/helper.md, "Holding a conversation"): the callbacks its
 * tools run on, and the files, integrations and secrets its commands reach.
 * `SessionHost` gives each task's conversation these, asking through its own
 * requests for that task, so each still waits for every event written before
 * it and keeps its callback's one deadline.
 */

/** A task's requests of its home, which `SessionHost` makes for it. */
export type TaskAsks = {
  readonly task: string;
  /** One work request, after prior events reach the home, within its callback's deadline. */
  call: (channel: WorkInvokeChannel, fields: object, signal?: AbortSignal) => Promise<unknown>;
  /** One deadline spanning every request of a callback; the tool's own cancellation and the home's stop order end them too. */
  withDeadline: <T>(
    channel: WorkInvokeChannel,
    run: (signal: AbortSignal) => Promise<T>,
    toolSignal?: AbortSignal,
  ) => Promise<T>;
  log: (line: string) => void;
};

/** What this computer lends a task's tools here (`SessionHostOptions`, where each is described). */
export type ToolCallbackOptions = {
  tasks: PlacedTasks;
  protectedPlaces?: readonly string[];
  mediaProbe?: MediaProbe;
  typefaceProbe?: TypefaceProbe;
  homeVersion?: () => string | null;
  homeChanges?: () => readonly string[] | null;
};

/** A follow-up's issue and start, which only the home's own unsafe data reader may give (`followup-build-rows.md`). */
const FOLLOWUP_BUILD_ROWS = contractChange("followup-build-rows");
/** A reader's follow-up names a runbook offer by its id (`followup-offer.md`). */
const FOLLOWUP_OFFER = contractChange("followup-offer");
/** A report's waits on other tasks reach a home only once it keeps them. */
const REPORT_WAITS_ON = contractChange("report-waits-on");
const CREW_STOP = contractChange("crew-stop");
/** A tasks query's `tag` filter reaches a home only once it reads it. */
const TASKS_TAG = contractChange("tasks-tag");
/** A tasks query's `side_effect` filter reaches a home only once it reads it. */
const TASKS_SIDE_EFFECT = contractChange("tasks-side-effect");
/** A reword of a waiting write (`github-write-replaces.md`). */
const GITHUB_WRITE_REPLACES = contractChange("github-write-replaces");
const PLACED_REPLACES_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer
  "Refused: the home app is too old to reword a waiting write, so nothing was kept or sent. Update Infinitary on the home computer, or leave the write as it is.";

/** A read that keeps only some fields of its answer (`github-read-fields.md`). */
const GITHUB_READ_FIELDS = contractChange("github-read-fields");

/** A story's files for its merge card (`merge-card-files.md`). */
const MERGE_CARD_FILES = contractChange("merge-card-files");

/** What a card file's bytes said it is (`card-file-kind.md`). */
const CARD_FILE_KIND = contractChange("card-file-kind");

/**
 * Files as a home reads them: one without `card-file-kind` reads a card's
 * and a story's files strictly, so they go without their kind, and its
 * windows offer Save alone.
 */
function filesForHome<File extends { kind?: unknown }>(
  files: readonly File[] | undefined,
  homeChanges: readonly string[] | null,
): File[] | undefined {
  if (!files || listsChange(homeChanges, CARD_FILE_KIND)) return files as File[] | undefined;
  return files.map(({ kind: _kind, ...file }) => file as File);
}

/** A story's card sections (`story-sections.md`). */
const STORY_SECTIONS = contractChange("story-sections");
const STORY_SQUASH_TEXT = contractChange("story-squash-text");

/** A plan card's parts past an older home's count (`plan-parts-uncapped.md`). */
const PLAN_PARTS_UNCAPPED = contractChange("plan-parts-uncapped");
/** What a home without `plan-parts-uncapped` reads of one plan card: its strict schema refuses more. */
const OLDER_HOME_PLAN_PARTS_MAX = 12;
/** A plan part's change and answer kinds (`plan-part-answer-kinds.md`). */
const PLAN_PART_ANSWER_KINDS = contractChange("plan-part-answer-kinds");
/** The part kinds a home without `plan-part-answer-kinds` reads: its strict schema refuses the rest. */
const OLDER_HOME_PART_KINDS: readonly (string | undefined)[] = [undefined, "implement", "plan"];

/**
 * An older home's strict story schema refuses a story with files or card
 * sections whole, so such a story is refused here, before anything is sent.
 */
function olderHomeStoryRefusal(
  story: StagedChangePresentation | undefined,
  homeChanges: readonly string[] | null,
): string | undefined {
  if (story?.squash && !listsChange(homeChanges, STORY_SQUASH_TEXT))
    // i18n-exempt: compatibility refusal served only to the crewmate
    return `Refused: ${HOME.the} must be updated before it can keep the story’s squash message. Nothing was sent.`;
  if (story?.sections?.length && !listsChange(homeChanges, STORY_SECTIONS))
    // i18n-exempt: served to the crewmate as a tool answer
    return `Refused: ${HOME.the} runs an older Infinitary whose story cannot carry sections. Nothing was sent; say what each section would show in checked facts instead, or report the gap to the first mate.`;
  if (!story?.files?.length || listsChange(homeChanges, MERGE_CARD_FILES)) return undefined;
  // i18n-exempt: served to the crewmate as a tool answer
  return `Refused: ${HOME.the} runs an older Infinitary whose merge card cannot carry files. Nothing was sent; prepare the story without files, or report the gap to the first mate.`;
}

/**
 * The callbacks a crewmate's tools run on here: each asks the home, after
 * every event the conversation wrote before it, so the home hears them in
 * the order they happened.
 */
export function toolCallbacks(
  asks: TaskAsks,
  folders: ReturnType<PlacedTasks["folders"]>,
  options: ToolCallbackOptions,
): CrewmateToolDelegate {
  // One tool request, its callback's arguments as its fields, within the deadline the caller holds.
  const send = async (channel: WorkToolChannel, args: readonly unknown[], signal: AbortSignal) => {
    const answer = await asks.call(
      channel,
      { callId: randomUUID(), ...fieldsOf(channel, args) },
      signal,
    );
    return answersInWords(channel)
      ? toolTextSchema.parse(answer).text
      : WORK_TOOL_REQUESTS[channel].response.parse(answer);
  };
  // A request in words, within a deadline of its own, for a tool whose forwarder checks first.
  const words = (channel: WorkToolChannel, args: readonly unknown[], toolSignal?: AbortSignal) =>
    asks.withDeadline(
      channel,
      async (deadline) => String(await send(channel, args, deadline)),
      toolSignal,
    );
  const forwarded = forwardedCallbacks(send, asks.withDeadline);
  const media: PlacedMedia = {
    task: asks.task,
    tasks: options.tasks,
    call: (channel, fields, signal) =>
      asks.call(channel, { callId: randomUUID(), ...fields }, signal),
  };
  return {
    taskId: asks.task,
    cwd: folders.work,
    picturesDir: folders.cards,
    ...(options.protectedPlaces ? { protectedPlaces: options.protectedPlaces } : {}),
    cardBodiesDir: folders.cardBodies,
    evidenceDir: folders.evidence,
    // Reported files are kept in the temporary folder, which goes when the task closes.
    handoverDir: join(folders.temp, HANDOVER_OUT_DIR_NAME),
    ...(options.mediaProbe ? { mediaProbe: options.mediaProbe } : {}),
    ...(options.typefaceProbe ? { typefaceProbe: options.typefaceProbe } : {}),
    contributionNotes: true,
    // Every tool's forwarder as its declaration gives it; those below check or send first.
    ...forwarded,
    onCard: (card, toolSignal) =>
      asks.withDeadline(
        "inf:work:card",
        async (signal) => {
          // A card whose preview names a project font of this task's own goes
          // only to a home that keeps one: an older home is told nothing, not
          // even the card's pictures.
          const typefaces = cardTypefaceNames(card.body).flatMap((name) => {
            const typeface = parseCardTypefaceFileName(name);
            return typeface?.taskId === asks.task ? [typeface] : [];
          });
          // Work admission requires this major, whose home compares copied
          // story facts with the saved revision before answering the tool.
          const home = options.homeVersion?.() ?? null;
          if (typefaces.length > 0 && home !== null && !keepsCardTypefaces(home)) {
            throw new Error(
              `Card font refused: ${HOME.the} runs an older Infinitary that cannot show a project's fonts; draw the preview in the app's own typefaces until it is updated.`,
            );
          }
          // A card with a sound clip of this task's own goes only to a home that
          // keeps one (`card-sound-clips.md`): an older home is told nothing.
          const sounds = cardSoundNames(card.body).filter(
            (name) => parseCardMediaFileName(name)?.taskId === asks.task,
          );
          if (
            sounds.length > 0 &&
            !listsChange(options.homeChanges?.() ?? null, contractChange("card-sound-clips"))
          ) {
            throw new Error(
              `Card sound refused: ${HOME.the} runs an older Infinitary that cannot play a card's sound clips; say it in words until it is updated.`,
            );
          }
          if (
            (card.planParts?.length ?? 0) > OLDER_HOME_PLAN_PARTS_MAX &&
            !listsChange(options.homeChanges?.() ?? null, PLAN_PARTS_UNCAPPED)
          ) {
            throw new Error(
              `Card refused: ${HOME.the} runs an older Infinitary that files at most ${OLDER_HOME_PLAN_PARTS_MAX} parts of one plan, and this card declares ${card.planParts?.length}. Declare at most ${OLDER_HOME_PLAN_PARTS_MAX} parts here and the rest on a later plan card, or wait until it is updated.`,
            );
          }
          const newKind = card.planParts?.find(
            (part) => !OLDER_HOME_PART_KINDS.includes(part.kind),
          );
          if (newKind && !listsChange(options.homeChanges?.() ?? null, PLAN_PART_ANSWER_KINDS)) {
            throw new Error(
              `Card refused: ${HOME.the} runs an older Infinitary whose plan parts take only the kinds implement and plan, and part ${newKind.id} is ${newKind.kind}. Give implement for a part that ships a change and plan for one that finds something out, or wait until it is updated.`,
            );
          }
          await sendCardSounds(media, card.body, signal);
          // Work admission requires this major, whose home shows a merge
          // card's summary, keeps a card's files and put-off choices, loads
          // the app's own parts by reference and hands a card its data files.
          // Each data file its script reads goes first.
          await sendCardData(media, card.body, signal);
          // Each picture's bytes first, so the home holds them when it shows the card.
          await sendPictures(media, card.pictures ?? [], signal);
          // Each project font its preview names, before the card too.
          for (const typeface of typefaces) {
            await asks.call(
              "inf:work:typeface",
              {
                callId: randomUUID(),
                id: typeface.id,
                extension: typeface.kind,
                data: options.tasks.typeface(asks.task, typeface.fileName).toString("base64"),
              },
              signal,
            );
          }
          const answer = placedCardAnswerSchema.parse(
            await asks.call(
              "inf:work:card",
              {
                callId: randomUUID(),
                card: card.files
                  ? { ...card, files: filesForHome(card.files, options.homeChanges?.() ?? null) }
                  : card,
              },
              signal,
            ),
          );
          if ("refused" in answer)
            throw new CardRefusedError(
              answer.refused.message,
              answer.refused.reason,
              answer.refused.why,
            );
          return answer.mutation ?? answer.cardId;
        },
        toolSignal,
      ),
    onCardRefused: (refusal) => {
      // A refusal record is not the card's request, so the card's cancellation does not reach it.
      void asks
        .call("inf:work:card-refused", { callId: randomUUID(), refusal })
        .catch((error: unknown) =>
          asks.log(`a refused card was not recorded: ${messageOf(error)}`),
        );
    },
    onQueryTasks: (input, signal) => {
      // An older home drops the tag filter and would answer any tag's name as first_tag.
      if (input.tag !== undefined && !listsChange(options.homeChanges?.() ?? null, TASKS_TAG))
        // i18n-exempt: served to the crewmate as a tool error
        throw new Error(
          `${HOME.the} runs an older Infinitary that cannot filter first_tag by tag.`,
        );
      // An older home drops the side_effect filter and would list every task.
      if (
        input.side_effect !== undefined &&
        !listsChange(options.homeChanges?.() ?? null, TASKS_SIDE_EFFECT)
      )
        // i18n-exempt: served to the crewmate as a tool error
        throw new Error(
          `${HOME.the} runs an older Infinitary that cannot list tasks by side_effect.`,
        );
      return (
        forwarded.onQueryTasks?.(input, signal) ??
        Promise.reject(new Error("tasks is not forwarded."))
      );
    },
    onFollowup: (input, signal) => {
      // An older home drops these fields and would file an ordinary follow-up; a newer
      // one judges them itself, refusing them from any task but an unsafe data reader.
      const homeChanges = options.homeChanges?.() ?? null;
      if (
        ((input.issue !== undefined || input.startAs !== undefined) &&
          !listsChange(homeChanges, FOLLOWUP_BUILD_ROWS)) ||
        (input.offer !== undefined && !listsChange(homeChanges, FOLLOWUP_OFFER))
      )
        return Promise.resolve(
          // i18n-exempt: served to the crewmate as a tool answer
          `Refused: ${HOME.the} runs an older Infinitary that does not take this follow-up's issue or offer. Nothing was filed.`,
        );
      return words("inf:work:followup", [input], signal);
    },
    onReport: (report, summary, declared, toolSignal) =>
      // An older home drops the waits and would take the report with none
      // recorded, so nothing is sent, proof and handed files included.
      declared?.waitsOn?.length && !listsChange(options.homeChanges?.() ?? null, REPORT_WAITS_ON)
        ? Promise.resolve(
            // i18n-exempt: served to the crewmate as a tool answer
            `Refused: ${HOME.the} runs an older Infinitary that cannot keep a ${appTool("report")}'s waits_on. Nothing was reported; ${appTool("report")} again without waits_on and name the tasks in your text.`,
          )
        : // An older home drops the stop and would send the change on to review.
          declared?.stop && !listsChange(options.homeChanges?.() ?? null, CREW_STOP)
          ? Promise.resolve(
              // i18n-exempt: served to the crewmate as a tool answer
              `Refused: ${HOME.the} runs an older Infinitary that cannot keep a ${appTool("report")}'s stop. Nothing was reported; ${appTool("report")} again without stop, with needs_firstmate naming what says to pause, and end your turn.`,
            )
          : asks.withDeadline(
              "inf:work:report",
              async (signal) => {
                if (declared?.validation?.kind === "run") {
                  verifyKeptValidationEvidenceSync(
                    declared.validation.evidence,
                    folders.cards,
                    asks.task,
                  );
                  for (const proof of declared.validation.evidence) {
                    for (const file of [
                      proof.file,
                      ...(proof.posterFile ? [proof.posterFile] : []),
                    ]) {
                      if (file.includes("/") || !file.startsWith(`${asks.task}-`))
                        throw new Error("That proof is not this task's.");
                      const dot = file.lastIndexOf(".");
                      const data = readFileSync(join(folders.cards, file));
                      for (let offset = 0; offset < data.length; offset += CARD_MEDIA_PIECE_BYTES) {
                        await asks.call(
                          "inf:work:media",
                          {
                            callId: randomUUID(),
                            id: file.slice(0, dot),
                            extension: file.slice(dot + 1),
                            offset,
                            size: data.length,
                            data: data
                              .subarray(offset, offset + CARD_MEDIA_PIECE_BYTES)
                              .toString("base64"),
                          },
                          signal,
                        );
                      }
                    }
                  }
                }
                // Each handed file goes home whole, a piece at a time, before the
                // report that names it; its content is never logged here.
                if (declared?.files && declared.files.length > 0) {
                  const piece = Buffer.alloc(PLACED_COPY_CHUNK_BYTES);
                  for (const handed of declared.files) {
                    const fd = openSync(
                      join(folders.temp, HANDOVER_OUT_DIR_NAME, handed.file),
                      "r",
                    );
                    try {
                      for (let offset = 0; offset < handed.size; ) {
                        const read = readSync(fd, piece, 0, piece.length, offset);
                        if (!read) throw new Error("A handed file changed before it was sent.");
                        await asks.call(
                          "inf:work:handover-file",
                          {
                            callId: randomUUID(),
                            file: handed.file,
                            size: handed.size,
                            sha256: handed.sha256,
                            offset,
                            data: piece.subarray(0, read).toString("base64"),
                          },
                          signal,
                        );
                        offset += read;
                      }
                    } finally {
                      closeSync(fd);
                    }
                  }
                }
                return String(await send("inf:work:report", [report, summary, declared], signal));
              },
              toolSignal,
            ),
    onGithubRead: (input, signal) => {
      // An older home drops fields it does not know and would answer whole.
      if (
        input.fields !== undefined &&
        !listsChange(options.homeChanges?.() ?? null, GITHUB_READ_FIELDS)
      )
        return Promise.resolve(
          // i18n-exempt: served to the crewmate as a tool answer
          `Refused: ${HOME.the} runs an older Infinitary that would send the whole answer, not only fields. Nothing was read.`,
        );
      return words("inf:work:github-read", [input], signal);
    },
    onGithubWrite: (input, signal) => {
      if (input.file !== undefined) return Promise.resolve(PLACED_RELEASE_FILE_REFUSAL);
      if (
        input.replaces !== undefined &&
        !listsChange(options.homeChanges?.() ?? null, GITHUB_WRITE_REPLACES)
      )
        return Promise.resolve(PLACED_REPLACES_REFUSAL);
      return words("inf:work:github-write", [input], signal);
    },
    // The home opens, checks and merges with its own sign-in, once it has
    // brought the branch home; an artifact is written here before it answers.
    onPrepareChange: (drafted, toolSignal) => {
      const homeChanges = options.homeChanges?.() ?? null;
      const refused = olderHomeStoryRefusal(drafted, homeChanges);
      if (refused) return Promise.resolve(refused);
      const story = drafted.files
        ? { ...drafted, files: filesForHome(drafted.files, homeChanges) }
        : drafted;
      return asks.withDeadline(
        "inf:work:prepare-change",
        (signal) =>
          carryStory(media, story, signal, async () =>
            String(await send("inf:work:prepare-change", [story], signal)),
          ),
        toolSignal,
      );
    },
    // show_merge_card walks the steps at the home, which work admission
    // puts on this major; the story's pictures travel first.
    onShowMergeCard: (asked, toolSignal) => {
      const homeChanges = options.homeChanges?.() ?? null;
      const refused = olderHomeStoryRefusal(asked.story, homeChanges);
      if (refused) return Promise.resolve(refused);
      const input = asked.story?.files
        ? {
            ...asked,
            story: { ...asked.story, files: filesForHome(asked.story.files, homeChanges) },
          }
        : asked;
      return asks.withDeadline(
        "inf:work:show-merge-card",
        (signal) =>
          carryStory(media, input.story, signal, async () =>
            String(await send("inf:work:show-merge-card", [input], signal)),
          ),
        toolSignal,
      );
    },
    onOpenChange: async (input, signal) => {
      // An older home would drop around and answer as if nothing was asked.
      const home = options.homeVersion?.() ?? null;
      if (
        input.recovery?.squash &&
        !listsChange(options.homeChanges?.() ?? null, STORY_SQUASH_TEXT)
      )
        // i18n-exempt: compatibility refusal served only to the crewmate
        return `Refused: ${HOME.the} must be updated before it can reconcile the squash message. Nothing was sent.`;
      if (input.around && home !== null && !changesStoryAround(home))
        throw new Error(
          `around refused: ${HOME.the} runs an older Infinitary that cannot change the words around a story; nothing was sent. Report it until ${HOME.the} is updated.`,
        );
      return words("inf:work:open-change", [input], signal);
    },
    onCheckChange: (input, signal) => {
      const repair = input?.conflictRepair;
      const wire = repair
        ? { ...input, conflictRepair: { ...repair, impact: wireRepairImpact(repair.impact) } }
        : input;
      return words("inf:work:check-change", [wire ?? {}], signal);
    },
  };
}

/**
 * The files command here (docs/files.md): each list and copy asked of the
 * home, which reads the file on the computer it is on and delivers the
 * copy into this task's hand-over folder here.
 */
export function filesCommand(asks: TaskAsks): TaskFiles {
  const ask = (
    channel: "inf:work:files" | "inf:work:copy-file",
    input: object,
    signal?: AbortSignal,
  ): Promise<unknown> =>
    asks.withDeadline(
      channel,
      (deadline) => asks.call(channel, { callId: randomUUID(), input }, deadline),
      signal,
    );
  return filesAskedOfHome({
    read: (input, signal) => ask("inf:work:files", input, signal),
    copy: (target, signal) => ask("inf:work:copy-file", { target }, signal),
  });
}

export function integrationsCommand(
  asks: TaskAsks,
  homeChanges?: () => readonly string[] | null,
): TaskIntegrations {
  return integrationsAskedOfHome(
    (channel, input, signal) =>
      asks.withDeadline(
        channel,
        (deadline) => asks.call(channel, { callId: randomUUID(), input }, deadline),
        signal,
      ),
    () => listsChange(homeChanges?.() ?? null, INTEGRATIONS_ASK_AHEAD),
  );
}

/** A home that keeps rows asked ahead (`integrations-ask-ahead.md`). */
const INTEGRATIONS_ASK_AHEAD = contractChange("integrations-ask-ahead");

/**
 * The secrets a task's command lists here (docs/secrets.md, "Current
 * command seam"): each list is asked of the home, which answers the same
 * catalog its own crewmates list, as metadata only. There is no use,
 * receipt or approval here, so no value or custody reaches this computer.
 */
export function secretsCommand(asks: TaskAsks): SecretsCatalog {
  return {
    list: async () =>
      placedSecretsSchema.parse(
        await asks.withDeadline("inf:work:secrets", (deadline) =>
          asks.call("inf:work:secrets", { callId: randomUUID(), input: {} }, deadline),
        ),
      ).secrets,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
