import { randomUUID } from "node:crypto";
import { attachmentWords } from "@shared/attachments";
import { replyWithSettings } from "@shared/cardAnswerLines";
import { type CardNote, cardNotesSchema, noteTexts } from "@shared/cardNotes";
import {
  anythingElseOf,
  CARD_ANSWERS_MAX_BYTES,
  CARD_ANSWERS_TOO_LONG,
  CARD_REPLY_MAX_CHARS,
  type Card,
  type CardAnswer,
  type CardThread,
  cardAnswerer,
  cardAnswersBytes,
  cardAnswersSchema,
  cardMessageText,
  cardTakesReplies,
  mergeEffectOf,
  onStage,
  type ShellEffect,
  scriptChooser,
  type TurnImage,
} from "@shared/cards";
import { readyPresentation } from "@shared/changePresentation";
import { isFeedbackRequest } from "@shared/feedback";
import { choiceWords } from "@shared/holds";
import {
  FSEVENTSD_AUTO_OFF_OP,
  FSEVENTSD_AUTO_RESTART_OP,
  FSEVENTSD_RESTART_OP,
} from "@shared/hostOps";
import * as m from "@shared/i18n/messages.generated";
import { notAllowedAsks, unreadableRowAnswers } from "@shared/integrations";
import type { InvokeRequest } from "@shared/ipc";
import { VALIDATION_GAPS_FIELD } from "@shared/liveValidation";
import { heldMerges } from "@shared/mergeHeld";
import { isTurnReferencedFile, type TurnFile } from "@shared/pictureSets";
import { unknownOpenCardRefusal } from "@shared/refusalList";
import { SECRET_BRING_CARD_WORDS } from "@shared/secretBring";
import { SECRET_ASK_CARD_WORDS } from "@shared/secrets";
import { ACTION_VALUE_MAX_BYTES } from "../../shared/plugins/bridge";
import { askedFromAView, askingViewLists } from "../askedFromAView";
import { THROUGH_THE_COMMAND, throughNow } from "../askedFromTheCommand";
import { keepFiles, keepImages } from "../attachments";
import type { BrowserReturned, BrowserSlotFree, PageUnanswered } from "../browser/taskBrowsers";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import type { IntegrationAskTaken } from "../integrations";
import { type MessageFile, withKeptFiles, withPastedFiles } from "../overflow";
import { SECRETS_FROM_A_VIEW } from "../secrets/fromAWindow";
import { checklistApprovesNothing, StaleValidationDecisionError } from "../tasks/liveValidation";
import { TaskService } from "../tasks/taskService";
import { answerTaskChoice } from "./answerTaskResponse";
import {
  type AutomaticChoiceFacts,
  automaticChoice,
  automaticChoiceNote,
  recommendedPicks,
} from "./automaticChoice";
import { carriedText, type WakeChoice } from "./captainWakes";
import { CardBrowserClicks } from "./cardBrowserClicks";
import { cardEmitter, FIRSTMATE_CARD_PREFIX } from "./cardEmit";
import type { CardInteractionEvidence } from "./cardEvidence";
import { CardForgeSignIns } from "./cardForgeSignIns";
import type { CardService } from "./cardService";
import {
  chromeValue,
  forCrewmate,
  gestureSchema,
  interactionOf,
  type KeptCarried,
  keepCarried,
  keptPictures,
  type NotePress,
  withoutCarried,
} from "./cardSubmissionValue";
import { CardWriteAsks, type TakenCard } from "./cardWriteAsks";
import type { CrewCore } from "./crewCore";
import { SUPERVISOR_STEER } from "./crewRuntime";
import type { WriteAskSent } from "./githubGateway";
import { standingAuthorization } from "./mergeAuthorization";
import { MergeCardActions } from "./mergeCardActions";
import type { ProjectFilter } from "./projectFilter";
import { reviewedTaskOf } from "./reviewCard";
import { reviewHistory } from "./reviewHistory";
import { decliningAction, parseRunCardArg, rowOwnAnswers } from "./runCards";
import { holdsMerge, type MergeBehind } from "./settleCardFacts";
import { askedUnderCardLine } from "./threadWords";
import type { TypedWake } from "./wakes";

/** Typed refusal lets non-UI consumers retain the open card rather than accept it. */
export class CardChoiceUnavailableError extends Error {
  constructor(
    reason:
      | "not-ready"
      | "task-closed"
      | "undeclared"
      | "action-changed"
      | "merge-behind"
      | "merge-redrawn"
      | "nothing-ticked" = "not-ready",
    behind?: MergeBehind,
  ) {
    super(
      reason === "merge-behind"
        ? mergeBehindRefusal(behind)
        : reason === "merge-redrawn"
          ? "This card changed while you were reading it, so I did not merge. Read it again before you choose."
          : reason === "nothing-ticked"
            ? "Tick at least one check to accept it, or choose another option."
            : reason === "action-changed"
              ? "This action changed or still waits for other work. Read its current card before confirming."
              : reason === "undeclared"
                ? "This choice is not offered on this card. Choose one of its available options."
                : reason === "task-closed"
                  ? "This choice is not available. Its task is no longer open."
                  : "This choice is not ready. Wait for the card to return.",
    );
  }
}

/**
 * The refused click on a merge card behind its change (INF-4031): what
 * changed, and that the card now shows it, since the refusal holds or
 * redraws the card at once.
 */
function mergeBehindRefusal(behind: MergeBehind | undefined): string {
  if (behind?.why === "earlier") return m.mergeRefusedEarlier();
  if (behind?.why === "unpushed") return m.mergeRefusedUnpushed();
  if (behind?.why === "other")
    return "Another pull request became this task's current change after this card went up, so I did not merge. The card now says so.";
  const version = behind?.current ? `, ${behind.current.slice(0, 7)},` : "";
  return `A newer version${version} was pushed after this card went up, so I did not merge. The card now shows it.`;
}

/**
 * The captain's card actions (docs/card-threads.md): a click on a card's
 * button, dispatched on its declared effect, a reply typed under a card,
 * a crewmate's kept write sent on the captain's click, and an ordinary
 * read's close told to its author. Shares the crew's state through
 * `CrewCore`, and composes the merge card's part (`MergeCardActions`), a
 * request card's browser (`CardBrowserClicks`) and the held writes a card
 * answers (`CardWriteAsks`).
 */
export { forgeHostOfSignIn } from "./cardForgeSignIns";

export class CardActions {
  readonly merges: MergeCardActions;
  private readonly browsers: CardBrowserClicks;
  private readonly forgeSignIns: CardForgeSignIns;
  private readonly writeAsks: CardWriteAsks;

  constructor(private readonly core: CrewCore) {
    this.merges = new MergeCardActions(core);
    this.browsers = new CardBrowserClicks(core, {
      taskTitle: (taskId) => this.taskTitle(taskId),
      steerChoice: (taskId, card, source, choice, browserGone) =>
        this.steerChoice(taskId, card, source, choice, browserGone),
    });
    this.forgeSignIns = new CardForgeSignIns(core);
    this.writeAsks = new CardWriteAsks(core);
  }

  finishForgeSignIn(host: string, name?: string, options?: { suppressWake?: boolean }): boolean {
    return this.forgeSignIns.finish(host, name, options);
  }

  /** A reply as a window or the phone sends it (`inf:cards:reply`), with the filter it came with. */
  replyFromView(
    cardId: string,
    payload: InvokeRequest<"inf:cards:reply">[1],
    submission: unknown,
    projectFilter: ProjectFilter | null,
  ): CardThread {
    const reply: Exclude<typeof payload, string> =
      typeof payload === "string" ? { text: payload } : payload;
    return this.replyToCard(
      cardId,
      reply.text ?? "",
      reply.images,
      submission,
      reply.answers,
      reply.files,
      reply.notes,
      undefined,
      projectFilter,
      reply.attachedFiles,
    );
  }

  /**
   * The captain's reply, typed under a card. A crewmate card's reply is a
   * captain steer to that crewmate - the same control-plane path a card
   * click takes, stamped `via: "thread"`. A Firstmate card's reply is a
   * captain turn about that card. It resolves nothing: the card's buttons
   * stay pinned and the decision is still his to make.
   *
   * Delivery is not awaited, exactly as a card click's round-trip is not:
   * the message is on the record the moment it is typed, and a delivery
   * failure is a feed line rather than a lost reply. Images ride where the
   * session can carry them.
   */
  replyToCard(
    cardId: string,
    rawText: string,
    images?: TurnImage[],
    submission?: unknown,
    answers?: CardAnswer[],
    files?: { text: string; name?: string }[],
    notes?: CardNote[],
    /**
     * The note whose own button these words rode, which that press just
     * closed (`replyWithNotePress`); the first mate takes them when the press
     * closed its task.
     */
    pressed?: { card: Card; closesTask: boolean },
    /** The project filter the captain's window or phone sent with it; absent keeps the last one. */
    projectFilter?: ProjectFilter | null,
    attachedFiles?: readonly TurnFile[],
  ): CardThread {
    const id = cardId.trim();
    // An ended card keeps its reply field (INF-3071): the words reach its
    // author, or the first mate once its task has closed, as on an open card.
    const card = pressed?.card ?? this.core.cards.get(id) ?? this.core.cards.ended.get(id);
    if (!card) {
      if (this.core.cards.stored(id)) {
        throw new Error(`Card "${id}" is closed; its thread takes no more replies.`);
      }
      throw new Error(
        unknownOpenCardRefusal(
          id,
          this.core.cards.snapshot().map((entry) => entry.id),
        ),
      );
    }
    if (!cardTakesReplies(card)) {
      throw new Error(
        card.replies === false
          ? `Card "${id}" takes no reply.`
          : `Card "${id}" has no author to reply to.`,
      );
    }
    const typed = rawText.trim();
    const hasImages = Boolean(images?.length);
    if (notes) cardNotesSchema.parse(notes);
    if (!typed && !hasImages && !files?.length && !attachedFiles?.length && !notes?.length)
      throw new Error("A reply needs some words.");
    if (typed.length > CARD_REPLY_MAX_CHARS) {
      throw new Error(`A reply is at most ${CARD_REPLY_MAX_CHARS} characters.`);
    }
    if (answers) {
      cardAnswersSchema.parse(answers);
      if (cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
        throw new Error(CARD_ANSWERS_TOO_LONG);
      }
    }
    const feedback = isFeedbackRequest(typed);
    const toFirstmate = this.replyToFirstmate(card, typed, pressed?.closesTask === true);
    // Files a task's computer cannot take refuse the reply before its thread records it.
    const keptTurnFiles = (attachedFiles ?? []).filter((file) => !isTurnReferencedFile(file));
    const cannotCross = this.filesRefusal(
      card,
      typed,
      [...(files ?? []), ...keptTurnFiles],
      pressed?.closesTask === true,
    );
    if (cannotCross) throw cannotCross;
    const messageFiles: MessageFile[] = [];
    const textAttached = withPastedFiles(
      "",
      files,
      messageFiles,
      toFirstmate ? "firstmate" : "crewmate",
    );
    const keptBinary = attachedFiles?.length
      ? keepFiles(randomUUID(), attachedFiles, this.core.options.captainPlaces?.sourceComputer?.())
      : [];
    if (keptBinary.length) messageFiles.push(...keptBinary);
    const attached = toFirstmate
      ? withKeptFiles(textAttached, keptBinary, "firstmate")
      : textAttached;
    const text = [
      typed,
      toFirstmate ? attached : withKeptFiles(textAttached, keptBinary, "crewmate"),
    ]
      .filter(Boolean)
      .join("\n\n");
    const context = replyWithSettings(cardMessageText({ text, notes }), answers);
    // The thread names what rode along: a picture is a line, never markup.
    // The row keeps the text as the author read it; the thread reads the
    // settings back apart from his words (`CardStore.messages`, FI3-617).
    const shown = hasImages
      ? `${replyWithSettings(text, answers)}${text ? "\n" : ""}[attached ${attachmentWords(
          (images ?? []).map((image) => ({ name: image.name || image.mimeType.slice(6) })),
        )}]`
      : replyWithSettings(text, answers);
    this.refusePictureSet(toFirstmate ? undefined : card.taskId, images?.length ?? 0);
    // An accepted reply owns copies of its pictures before the thread, the
    // lane or the first mate's message records it: one copy per send, which
    // the thread line and whatever delivers it both name.
    const kept = hasImages ? keepImages(randomUUID(), images ?? []) : undefined;
    const asked = this.core.cards.addMessage(
      id,
      "captain",
      shown || (notes?.length ? "" : "sent a picture"),
      submission,
      answers,
      undefined,
      false,
      {
        notes,
        captainText: typed,
        ...(kept ? { attachments: kept } : {}),
        ...(messageFiles.length ? { files: messageFiles } : {}),
        ...(feedback ? { owesNoAnswer: true as const } : {}),
      },
    );
    if (toFirstmate) {
      // The message keeps the line it was typed as (INF-6115 piece 3), and
      // its receipt the captain's own words whenever the text the first mate
      // reads carries notes or a cut file's preview.
      const pasted = messageFiles.length ? messageFiles : undefined;
      const receipt =
        notes?.length || pasted
          ? [typed, ...noteTexts(notes ?? [])].filter(Boolean).join("\n")
          : undefined;
      const place = this.core.options.captainPlaces?.place();
      this.core
        .hooks()
        .converseAboutCard?.(
          id,
          context,
          hasImages ? images : undefined,
          pasted,
          receipt,
          asked.id,
          projectFilter,
          kept,
          ...(place ? [place] : []),
        );
      return this.core.cards.thread(id);
    }
    const taskId = card.taskId;
    if (taskId) {
      // The card stays shown with its thread while its author answers;
      // this one line is the send's record in the feed (the captain's Q2 A).
      const crewmate = this.core.tasks.get(taskId)?.crewmate ?? "the crewmate";
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        text: askedUnderCardLine(crewmate, card.title),
      });
      const reply = (given?: string): TypedWake => ({
        facts: {
          kind: "thread-reply",
          card: {
            id: card.id,
            title: card.title,
            messageId: asked.id,
            ...(card.lifecycleId ? { lifecycle: card.lifecycleId } : {}),
          },
          words: typed,
          answers,
          notes,
          ...this.captainFrom(),
          ...(this.browsers.browserHeldFor(card) ? { browserHeld: true as const } : {}),
          ...(card.author === "host" ? { appCard: true as const } : {}),
          ...(this.core.cards.get(id) ? {} : { ended: true as const }),
          // A reply's files reach its crewmate apart from the captain's words.
          ...(given ? { files: given } : {}),
        },
      });
      const failed = (message: string) =>
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver the reply on "${card.title}": ${message}`,
          taskId,
        });
      void this.core.steer
        .steerReplyWithFiles(
          taskId,
          reply,
          attached,
          messageFiles,
          {
            via: "thread",
            cardId: id,
            images: hasImages ? images : undefined,
            attachments: kept,
            // The Crewmate tab draws each file as a row beside their words, never its preview.
            ...(messageFiles.length ? { files: messageFiles } : {}),
          },
          failed,
        )
        .catch((caught: unknown) =>
          failed(caught instanceof Error ? caught.message : String(caught)),
        );
    }
    return this.core.cards.thread(id);
  }

  /**
   * The captain's Send my picks or Not now on a rule's run card (docs/automation.md,
   * "A run's card"), already checked against the offer it showed and, for a
   * send, a whole reading of it (`RunCards.complete`): each row the host
   * kept for that offer, whose own card still shows the offer drawn there,
   * is answered through a click on its own card at that offer, with the
   * row's choice, or its own way to say no, and only the answers to its own
   * fields. A row that joined or changed since, or whose card refuses, stays
   * open, and the run card raised next lists it again.
   */
  answerRunCard(
    runCard: Card,
    arg: string | undefined,
    answers: readonly CardAnswer[] | undefined,
  ): void {
    const parsed = parseRunCardArg(arg);
    if (!parsed || !runCard.offerId) return;
    const runs = this.core.cards.runs;
    runs.holding(() => {
      for (const { row, drawn } of runs.answerable(parsed.ruleId, runCard.offerId ?? "")) {
        const card = row.card;
        const choice = answers?.find((answer) => answer.name === drawn.field)?.values[0];
        const picked =
          parsed.answer === "decline"
            ? decliningAction(card)
            : card.actions.find((action) => action.id === choice);
        if (!picked) continue;
        try {
          this.act(
            card.id,
            picked.id,
            "chrome",
            { answers: rowOwnAnswers(drawn, answers) },
            {
              id: randomUUID(),
              offerId: drawn.offerId,
              ...(drawn.lifecycleId ? { lifecycleId: drawn.lifecycleId } : {}),
            },
          );
          runs.noteAnswered(card.id, picked.label);
        } catch (caught) {
          console.warn(`[crew] a run card's row ${card.id} was not answered:`, caught);
        }
      }
    });
  }

  /** A task's title for a feed line, or what the caller had when there is no record. */
  taskTitle(taskId: string | null | undefined): string {
    if (!taskId) return "a task";
    return this.core.options.tasks.get(taskId)?.title ?? taskId;
  }

  /**
   * A card action (cards/tasks/agents P1): the host dispatches on the
   * action's declared EFFECT and never on its id. A settle effect runs the
   * host settle for the card's task (a merge resolved from the delivery
   * posture); an open effect is handed to the shell; a host effect is one
   * of the agent-down cards' own operations; no effect is a reply - an
   * [fm-op] for a Firstmate card, a steer for a crewmate's. Returns the
   * shell-level effect the renderer applies, if any; card bookkeeping
   * happens here.
   *
   * A footer click carries the answers to the questions the body asked with
   * its own form (inline decisions, contract 4.22): they ride the choice's
   * wake in words, and a closing choice records them on the card row and
   * the task's `card_resolved` event.
   */
  act(
    cardId: string,
    actionId: string,
    source: "chrome" | "frame" = "chrome",
    value?: unknown,
    submission?: unknown,
  ): { effect?: ShellEffect } {
    // The version the captain chose from: the stage's, while a revision
    // waits on its author's close-out.
    const card = this.core.cards.shown(cardId);
    if (!card) return {};
    // A reviewer's question is the builder's to answer once its review closed.
    const asked = reviewedTaskOf(card, this.core.options.tasks) ?? card.taskId;
    const associated = asked
      ? this.core.options.tasks.get(asked)
      : (this.core.options.tasks.capture.openCardTaskFor(card.id) ??
        this.core.options.tasks.capture.taskForCard(card.id));
    const taskUnavailable = Boolean(
      (asked && !associated) || (associated && TaskService.isClosed(associated)),
    );
    if (!onStage(card) || card.status !== "ready" || taskUnavailable) {
      throw new CardChoiceUnavailableError(taskUnavailable ? "task-closed" : "not-ready");
    }
    // Admit only an action declared by the shown offer, before any choice
    // bookkeeping. Resolution can close the card's answer task as well.
    const chosen = card.actions.find((action) => action.id === actionId);
    if (!chosen) {
      // A Merge the app took off a card behind its change (INF-4031) says why.
      const behind = heldMerges(card.body)?.some((held) => held.id === actionId)
        ? this.merges.mergeBehind(card, associated)
        : undefined;
      if (holdsMerge(behind)) throw new CardChoiceUnavailableError("merge-behind", behind);
      throw new CardChoiceUnavailableError("undeclared");
    }
    // A put-off (INF-3846 piece 3) is kept only on the captain's own click,
    // never a body's script; the frame is never offered it (`bridgeActionIds`).
    if (chosen.until && source !== "chrome") throw new CardChoiceUnavailableError("undeclared");
    // Keep on an ask card goes with its typed values on `inf:secrets:keep`, never
    // as a choice: a window or phone that draws no field, an older one, sends it
    // here, and the card stays up saying where to answer (docs/secrets.md).
    if (chosen.effect?.kind === "host" && chosen.effect.op === "secrets-keep")
      throw new Error(SECRET_ASK_CARD_WORDS.elsewhere);
    // Bring into Secrets goes with its ticked rows on `inf:secrets:bring`, never as a choice.
    if (chosen.effect?.kind === "host" && chosen.effect.op === "secrets-bring")
      throw new Error(SECRET_BRING_CARD_WORDS.fine);
    // An act Settings shows only on the first mate's own computer (docs/view.md): a paired
    // window's click, an older one's included, leaves the card up for the captain there.
    // Secrets opens in a window that has its page (`secrets-from-a-view.md`).
    if (
      chosen.effect?.kind === "open" &&
      chosen.effect.fromHome &&
      askedFromAView() &&
      !(chosen.effect.section === "secrets" && askingViewLists(SECRETS_FROM_A_VIEW))
    )
      throw new Error(m.viewFromHomeOnlyThere());
    if (
      chosen.effect?.kind === "host" &&
      (chosen.effect.op === FSEVENTSD_RESTART_OP || chosen.effect.op === FSEVENTSD_AUTO_RESTART_OP)
    ) {
      if (source !== "chrome" || card.author !== "host" || chosen.effect.arg !== card.id)
        throw new CardChoiceUnavailableError("undeclared");
      this.core.hostOps.checkFseventsd(card.id, chosen.effect.op === FSEVENTSD_AUTO_RESTART_OP);
    }
    if (chosen.effect?.kind === "host" && chosen.effect.op === FSEVENTSD_AUTO_OFF_OP) {
      if (source !== "chrome" || card.author !== "host" || chosen.effect.arg !== card.id)
        throw new CardChoiceUnavailableError("undeclared");
      this.core.hostOps.checkFseventsdOff(card.id);
    }
    // A frame value belongs only to a frame reply, never a host effect; a
    // footer click's value is only ever its answers.
    let valueJson: string | undefined;
    if (source === "frame" && value !== undefined) {
      const json = JSON.stringify(value);
      if (json === undefined || Buffer.byteLength(json, "utf8") > ACTION_VALUE_MAX_BYTES) {
        throw new Error("Card settings must be JSON no larger than 4,096 bytes.");
      }
      valueJson = json;
    }
    // A body script's own choice carries nothing from the card's field.
    const chrome = source === "chrome" ? chromeValue(value) : undefined;
    const answers = chrome?.answers;
    const decisionTaskId = card.taskId ?? associated?.id;
    if (source === "frame" && (chosen.effect || chosen.care)) {
      throw new Error("This action is available only from the card controls.");
    }
    // An approval card's rows are read off these answers once the card
    // resolves, so a row that reads as no choice the card offers refuses the
    // click here, before any row is taken or any write runs.
    const unreadable =
      card.author === "host" && chosen.effect?.kind === "request_write" && chosen.effect.integration
        ? unreadableRowAnswers(
            answers,
            card.taskId ? this.core.buildRows.offeredChoices(card.taskId, card.id) : () => [],
          )
        : [];
    if (unreadable.length > 0)
      throw new Error(
        `Nothing ran: the answer for ${unreadable.join(", ")} is not one this card offers. Read the card again and choose.`,
      );
    // The request stays with the page (docs/task-browser.md, "Asking for
    // help"): the captain's open-browser click on a request card hands him
    // its browser and leaves the card up, docked beside the page with its
    // thread, until his Return control closes it. A card whose browser is
    // gone is answered as before, so its crewmate hears that it was gone.
    if (
      source === "chrome" &&
      chosen.effect?.kind === "open" &&
      chosen.effect.target === "browser" &&
      !chosen.effect.savedSignIn &&
      card.attachment?.kind === "browser" &&
      card.attachment.handoff &&
      card.taskId &&
      card.attachment.taskId === card.taskId &&
      !this.browsers.cardBrowserGone(card.taskId, card.attachment)
    )
      return this.browsers.openBrowserBesideCard(card, { id: chosen.id, label: chosen.label });
    // The record keeps the task as it stood before this choice moves it
    // (docs/card-evidence.md), beside what the shell said it showed.
    const context = decisionTaskId
      ? this.core.options.tasks.capture.decisionContext(decisionTaskId)
      : undefined;
    const evidence: CardInteractionEvidence = {
      source,
      ...(submission !== undefined ? { submission } : {}),
      ...(valueJson !== undefined ? { frameValue: valueJson } : {}),
      ...(context ? { context } : { contextGap: decisionTaskId ? "task-missing" : "no-task" }),
    };
    const by = source === "chrome" ? "captain" : scriptChooser(card.author);
    // Resolution records the choice and its true source, not operation
    // success. All actions retire their card before external work starts.
    // An answer task closes on this very resolution (Task B), so its
    // crewmate is gone: the choice has nowhere to round-trip to.
    const effect = chosen.effect;
    // The one merge effect (INF-2744), whichever pull request it names.
    const merge = mergeEffectOf(chosen);
    // A merge click merges the change its card was shown for, at the version
    // it showed: a card behind its change is refused (`mergeBehind`), and
    // the card is held or redrawn at once, so the next look shows why.
    if (merge && !merge.review && associated) {
      if (this.merges.unboundStoryClick(card, associated)) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const behind = this.merges.mergeBehind(card, associated);
      if (holdsMerge(behind)) {
        this.core.cards.refreshSettleFacts([associated.id]);
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("merge-behind", behind);
      }
    }
    const exception =
      chosen.passes === "checks" && source === "chrome"
        ? this.merges.checkExceptionTarget(card)
        : undefined;
    if (chosen.passes === "checks" && source === "chrome" && !exception)
      throw new CardChoiceUnavailableError("action-changed");
    // The captain's merge click mints his approval of the offer he was
    // reading, in the resolution's own transaction (FI3-304). A frame or
    // agent never reaches here with a settle effect, so nothing else can.
    // An approval of another pull request than the one whose approval
    // stands waits its turn, and the host runs it then (INF-2746).
    let queued = false;
    const approve =
      source === "chrome" &&
      card.taskId &&
      merge &&
      (merge.review || this.merges.mergeModeFor(card.taskId) === "merge-pr")
        ? () => {
            queued =
              this.core.settling.approvals.authorizeMerge(
                card.taskId as string,
                {
                  cardId: card.id,
                  ...(card.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
                  ...(card.offerId ? { offerId: card.offerId } : {}),
                  actionId,
                  ...interactionOf(submission),
                },
                merge.proceedWithOpen ?? false,
                merge.review,
                { after: merge.after },
              ) === "queued";
          }
        : undefined;
    // A card for a step only the captain can do (docs/required-actions.md).
    const stepCard = Boolean(card.taskId && associated?.delivery?.captainAction);
    // The captain's no on it - the app's Decline, which such a card always
    // takes - drops the step and closes the card (INF-7234), instead of
    // reaching its thread the way It failed does.
    const declinesStep = stepCard && source === "chrome" && chosen.declines === true && !effect;
    const confirming = effect?.kind === "host" && effect.op === "confirm-required-action";
    const consequentialMerge = card.requiredActions !== undefined && merge !== undefined;
    if ((confirming || consequentialMerge || declinesStep) && submission !== undefined) {
      const gesture = gestureSchema.safeParse(submission);
      if (
        !gesture.success ||
        gesture.data.remounted ||
        gesture.data.offerId !== card.offerId ||
        gesture.data.lifecycleId !== card.lifecycleId
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError(merge ? "merge-redrawn" : "action-changed");
      }
    }
    if (effect?.kind === "host" && effect.op === "confirm-required-action") {
      if (this.core.cards.get(card.id)?.awaiting === "answer")
        throw new CardChoiceUnavailableError("not-ready");
      const [id, generation] = (effect.arg ?? "").split(":");
      const action = associated?.delivery?.captainAction;
      if (
        !id ||
        id !== card.taskId ||
        !action ||
        action.generation !== Number(generation) ||
        action.presentedGeneration !== Number(generation) ||
        !this.core.options.tasks.delivery.captainActionReady(id)
      ) {
        if (id && this.core.options.tasks.delivery.captainActionReady(id)) {
          this.core.cards.presentRequiredAction(id);
          this.core.cards.showOpenCard(action?.cardId ?? card.id);
        }
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    const carryOffer =
      source === "chrome" && merge && card.taskId
        ? () => {
            if (card.requiredActions !== undefined && card.offerId)
              this.core.options.tasks.delivery.declareRequiredActions(card.taskId as string, {
                cardId: card.id,
                offerId: card.offerId,
                actions: card.requiredActions,
                head: merge.review
                  ? this.core.crewmateCards.mergeReviewOf(card.taskId as string, merge.review)
                      ?.headSha
                  : (readyPresentation(associated?.delivery?.presentation)?.head ??
                    associated?.delivery?.headSha),
              });
            else if (associated?.delivery?.requiredActionOffer)
              this.core.options.tasks.delivery.recordPermissionRecords(card.taskId as string, {
                requiredActionOffer: undefined,
              });
            // Which card's after-merge steps the captain saw, for a merge
            // with no kept approval to say it (INF-4574).
            if (!merge.review && card.offerId)
              this.core.options.tasks.delivery.recordMergeClick(
                card.taskId as string,
                card.id,
                card.offerId,
              );
            approve?.();
          }
        : approve;
    const validationDecision = associated?.delivery?.liveValidation?.permissions.some(
      (item) => item.state === "requested" && item.decision?.card === card.id,
    );
    if (validationDecision) {
      if (
        !associated?.delivery?.liveValidation?.permissions.some(
          (item) =>
            item.state === "requested" &&
            item.decision?.card === card.id &&
            item.decision.offer === card.offerId,
        )
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const gesture = submission === undefined ? undefined : gestureSchema.safeParse(submission);
      if (
        source !== "chrome" ||
        (gesture &&
          (!gesture.success ||
            gesture.data.remounted ||
            gesture.data.offerId !== card.offerId ||
            gesture.data.lifecycleId !== card.lifecycleId))
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      // INF-4497 finding 3: approving a checklist with no row ticked accepts
      // nothing, so it is refused and records no decision; the card stays.
      if (
        associated?.delivery?.liveValidation &&
        card.offerId &&
        checklistApprovesNothing(associated.delivery.liveValidation, {
          card: card.id,
          offer: card.offerId,
          action: actionId,
          ticked: answers?.find((answer) => answer.name === VALIDATION_GAPS_FIELD)?.values ?? [],
        })
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("nothing-ticked");
      }
    }
    // INF-3170 piece 2: the captain's own click on a crewmate's marked yes
    // is kept as what they allowed. A click on an older offer of the card,
    // whose yes may have covered something else, is refused.
    const allowanceOffer =
      source === "chrome" && card.taskId && card.author === "crewmate"
        ? this.core.options.tasks.delivery.allowanceOffer(
            card.taskId,
            card.id,
            card.offerId,
            actionId,
          )
        : undefined;
    if (allowanceOffer && submission !== undefined) {
      const gesture = gestureSchema.safeParse(submission);
      if (!gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    // A crewmate's approval card lists the asks that joined it while it
    // waited (INF-2993 piece 2): a click answers exactly the asks of the
    // offer it showed, so a click on an older offer, or a yes that names no
    // offer, is refused and the card shows its current list. A Not now that
    // names no offer stands: it refuses only the card's own asks.
    if (
      card.taskId &&
      card.author === "host" &&
      effect?.kind === "request_write" &&
      effect.integration
    ) {
      const gesture = submission === undefined ? undefined : gestureSchema.safeParse(submission);
      if (
        gesture === undefined
          ? effect.integration !== "deny"
          : !gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    // The same offer can still draw other asks than now name its card, as
    // when the app stopped between keeping an ask and drawing it: the click
    // is refused before it resolves the card, so its saved picks stay, and
    // the card is drawn again from the asks now naming it.
    if (
      card.taskId &&
      card.author === "host" &&
      effect?.kind === "request_write" &&
      effect.integration &&
      !this.core.integrationAsks.drewAsks(card.taskId, card.id, card.body, effect.ask)
    ) {
      this.core.integrationAsks.showAsks(card.taskId, card.id);
      throw new CardChoiceUnavailableError("action-changed");
    }
    // A rule's run card answers only the rows the offer it showed drew, and
    // a send only with every row's answers read: a click with no reading of
    // that offer, or a row it left unread, sends nothing (docs/automation.md,
    // "A run's card").
    if (effect?.kind === "host" && effect.op === "answer-run-card") {
      const gesture = gestureSchema.safeParse(submission);
      if (!gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const run = parseRunCardArg(effect.arg);
      if (
        !run ||
        (run.answer === "send" &&
          !this.core.cards.runs.complete(run.ruleId, card.offerId ?? "", answers))
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("not-ready");
      }
    }
    // INF-1108: the first mate's held call waits on its card's own row, which
    // this resolution closes, so the click takes it in the same transaction.
    const firstmateAsk =
      !card.taskId &&
      associated &&
      card.author === "host" &&
      source === "chrome" &&
      effect?.kind === "request_write" &&
      effect.integration
        ? {
            rowId: associated.id,
            ask: effect.ask,
            choice: effect.integration,
            pick: effect.pick,
            // Not now refuses on any approval card; a place's own Don't allow sends its answer and declines.
            declined: chosen.declines === true || effect.integration === "deny",
          }
        : undefined;
    let takenFirstmateAsk: IntegrationAskTaken | undefined;
    // A crewmate's approval card: the click takes its rows in the write that
    // resolves it, so a stop after the click never offers them again.
    let takenCard: TakenCard | undefined;
    // INF-4446: the captain's yes to a check, kept with their other yeses.
    let checkYes = false;
    // What else the field sent goes on the choice's record, its pictures
    // copied once for every reader (`choice-attachments.md`).
    const recipient = this.choiceRecipient(card, chosen, stepCard && !declinesStep);
    this.refusePictureSet(recipient, chrome?.carried?.images?.length ?? 0);
    const carriedKeptCount = (chrome?.carried?.attachedFiles ?? []).filter(
      (file) => !isTurnReferencedFile(file),
    ).length;
    this.refuseChoiceFiles(
      recipient,
      carriedKeptCount + (stepCard && !declinesStep ? (chrome?.carried?.files?.length ?? 0) : 0),
    );
    const kept = chrome?.carried
      ? keepCarried(chrome.carried, this.core.options.captainPlaces?.sourceComputer?.())
      : undefined;
    if (kept) evidence.carried = kept.record;
    let closedAnswer: ReturnType<CardService["resolve"]>;
    try {
      closedAnswer = this.core.cards.resolve(
        card,
        actionId,
        actionId,
        answers,
        by,
        evidence,
        () => {
          if (chosen.until) this.core.cards.putOffs.keep(card, actionId, chosen.until);
          // The captain's click on a merge card of the task's own change is
          // their last act there, which a returning merge card names
          // (INF-5035, `sinceSeen.ts`), with or without a sighting before it.
          if (source === "chrome" && card.offerId)
            this.core.cards.keepSeenMerge(
              card,
              card.offerId,
              merge ? { kind: "approved" } : { kind: "chose", button: chosen.label },
            );
          if (firstmateAsk)
            takenFirstmateAsk = this.core.options.tasks.delivery.takeWriteAsk(
              firstmateAsk.rowId,
              firstmateAsk.ask,
            );
          if (
            card.taskId &&
            source === "chrome" &&
            card.author === "host" &&
            effect?.kind === "request_write" &&
            effect.integration
          )
            takenCard = this.writeAsks.takeIntegrationCard(
              card.id,
              card.taskId,
              effect.integration,
              notAllowedAsks(answers),
            );
          if (validationDecision && card.taskId && card.offerId)
            checkYes = this.core.options.tasks.delivery.decideLiveValidation(card.taskId, {
              card: card.id,
              offer: card.offerId,
              action: actionId,
              label: chosen.label,
              words: choiceWords(chosen.label, card.title, anythingElseOf(answers)),
              head: associated?.delivery?.validationHead ?? "",
              ticked:
                answers?.find((answer) => answer.name === VALIDATION_GAPS_FIELD)?.values ?? [],
            });
          if (allowanceOffer && card.taskId)
            this.core.options.tasks.delivery.recordAllowance(card.taskId, {
              words: choiceWords(chosen.label, card.title, anythingElseOf(answers)),
              covers: allowanceOffer.covers,
              card: card.id,
              at: this.core.now(),
            });
          carryOffer?.();
          if (card.taskId && associated?.delivery?.captainAction) {
            if (effect?.kind === "host" && effect.op === "confirm-required-action") {
              const [id, generation] = (effect.arg ?? "").split(":");
              if (id === card.taskId)
                this.core.options.tasks.delivery.completeCaptainAction(
                  id,
                  Number(generation),
                  "confirmed",
                );
            } else if (declinesStep)
              this.core.options.tasks.close(card.taskId, {
                status: "dropped",
                reason: "cancelled",
                actor: "captain",
              });
            else this.core.options.tasks.delivery.deferCaptainAction(card.taskId);
          }
        },
      );
    } catch (error) {
      if (!(error instanceof StaleValidationDecisionError) || !card.taskId || !card.offerId)
        throw error;
      this.core.options.tasks.delivery.expireValidationDecision(
        card.taskId,
        card.id,
        card.offerId,
        error.message,
      );
      this.core.cards.put({
        ...card,
        actions: [],
        title: "This validation question needs a new answer",
        body: `<p>This question changed, so I accepted no answer.</p><p>The crewmate must ask about the current validation facts.</p>${card.body}`,
      });
      this.core.cards.showOpenCard(card.id);
      // The app's own notice (INF-765): the captain's click was refused, so
      // it is neither his answer nor the first mate's steer, and it reopens
      // no cap either would.
      void this.core.steer
        .steerInternal(
          card.taskId,
          {
            facts: {
              kind: "validation-question-stale",
              card: card.id,
              reason: error.message,
            },
          },
          { ...SUPERVISOR_STEER, cardId: card.id },
        )
        .catch((caught: unknown) => {
          console.warn("[crew] stale validation notice not delivered:", caught);
        });
      throw new CardChoiceUnavailableError("action-changed");
    }
    // The yes waits on the crewmate's lane ahead of the choice, as the
    // whole list it now reads; a yes to a check joins that list (INF-4446).
    if ((allowanceOffer || checkYes) && card.taskId)
      this.core.overrides.allowedNoticed(card.taskId);
    const choice: WakeChoice = {
      id: actionId,
      label: chosen.label,
      ...(valueJson !== undefined ? { value: valueJson } : {}),
      ...(answers ? { answers } : {}),
      ...(kept ? { carried: kept.record } : {}),
    };
    // Where no author hears the choice - the app carried it out, or nobody
    // reads it - the first mate is told once, with what went with it, the
    // words typed in the field alone included, so work it files from them
    // can name this card as its source (INF-9547). An answer task's own
    // close carries it on the first mate's closing notice. On the app's own
    // card for a crewmate's ask, what the captain wrote with a button goes
    // to that crewmate instead, beside the outcome its ask hears on its own
    // (`Card.answeredBy`). Two buttons already carry the words to a reader,
    // so the first mate hears only what else went with them: an open-browser
    // or saved sign-in button whose browser is gone at the press tells its
    // crewmate (`withoutCarried`), and a standing yes wakes the first mate
    // with the whole choice once its write is sent (`standingYes`).
    const asker =
      card.author === "host" && card.taskId && cardAnswerer(card) === "crewmate"
        ? card.taskId
        : undefined;
    const written = anythingElseOf(answers) !== undefined;
    const wordsHeardElsewhere =
      (effect?.kind === "open" &&
        effect.target === "browser" &&
        card.taskId !== undefined &&
        card.attachment?.kind === "browser" &&
        card.attachment.taskId === card.taskId &&
        this.browsers.cardBrowserGone(card.taskId, card.attachment) !== undefined) ||
      (effect?.kind === "request_write" &&
        !effect.integration &&
        card.author === "crewmate" &&
        effect.standing !== undefined &&
        source === "chrome");
    const tellFirstmate = () => {
      if (closedAnswer) return;
      if (asker && source === "chrome" && (kept || written))
        this.steerChoice(asker, card, source, choice, undefined, kept, true);
      else if (wordsHeardElsewhere) {
        if (!kept) return;
        const { answers: _heard, ...carried } = choice;
        this.carriedOut(card, carried, decisionTaskId);
      } else if (kept || written) this.carriedOut(card, choice, decisionTaskId);
    };
    // Review carefully (INF-562): the captain's care lands on the record
    // first, so its notice waits on the crewmate's lane ahead of the choice
    // that starts it below, the way any choice on its card does.
    if (
      chosen.care &&
      card.taskId &&
      !closedAnswer &&
      this.merges.careFromCard(card, card.taskId, chosen.label, chosen.care)
    )
      void this.merges.reviewFromCard(card, card.taskId, chosen.label);
    // Merge anyway (INF-1137 friction 6): his click passes the checks at
    // the card's version before the merge below runs, so it merges now.
    if (exception && card.taskId && !closedAnswer)
      this.merges.passChecksFromCard(card, exception, chosen.label, anythingElseOf(answers));
    // The merge card's click (INF-2744): the one merge effect, whichever
    // pull request it names and whatever it declared follows. Only this
    // chrome click runs it; the declaration granted nothing.
    if (merge) {
      tellFirstmate();
      if (!card.taskId || source !== "chrome" || queued) return {};
      // A merge sent earlier whose outcome was never read back came along
      // with this approval of its pull request: the click reads it back
      // first, as the kept run does, and sends nothing until it resolves.
      if (standingAuthorization(this.core.options.tasks.get(card.taskId)?.delivery)?.attempt) {
        void this.core.settling.kept.runMergeAuthorization(card.taskId).catch((caught: unknown) => {
          console.warn("[crew] kept merge read-back failed:", caught);
        });
        return {};
      }
      if (merge.review) {
        void this.core.settling.kept
          .requestMerge(card.taskId, merge.review, false, merge.after)
          .catch((caught: unknown) => {
            console.warn("[crew] requested merge failed:", caught);
          });
        return {};
      }
      void this.core.settling.settle.reportCardSettle(
        card.taskId,
        this.merges.mergeModeFor(card.taskId),
        undefined,
        merge.proceedWithOpen,
        merge.after,
      );
      return {};
    }
    if (effect) tellFirstmate();
    switch (effect?.kind) {
      case "settle": {
        // Host-owned teardown: the host runs it instead of steering the
        // crewmate, and reportCardSettle wakes the Firstmate with whatever
        // came back - so the choice still round-trips, just after the work.
        // Every emit boundary refuses a settle without a task; belt and
        // braces here rather than a settle of nothing.
        if (!card.taskId) return {};
        void this.core.settling.settle.reportCardSettle(
          card.taskId,
          "discard",
          effect.confirm,
          effect.proceedWithOpen,
        );
        return {};
      }
      case "request_write": {
        // The declaration sent nothing. Only this chrome click sends the
        // kept write, once; the crewmate hears what came of it once.
        if (firstmateAsk && takenFirstmateAsk) {
          this.core.integrationAsks.answerFirstmateAsk(
            firstmateAsk.rowId,
            firstmateAsk.ask,
            takenFirstmateAsk,
            firstmateAsk.choice,
            firstmateAsk.pick,
            firstmateAsk.declined,
          );
          return {};
        }
        if (!card.taskId || source !== "chrome") return {};
        const taskId = card.taskId;
        const askId = effect.ask;
        if (effect.integration) {
          // Integration asks can only be answered on the app's own card.
          if (card.author !== "host") return {};
          if (takenCard)
            void this.writeAsks.answerIntegrationCard(
              card.id,
              taskId,
              askId,
              effect.integration,
              takenCard,
              answers,
              effect.pick,
            );
          return {};
        }
        // The standing choice is its own yes, told to the first mate once the
        // send has an outcome, so the wake says how the write ended.
        const covers = card.author === "crewmate" ? effect.standing : undefined;
        this.writeAsks.answerWriteAsk(
          card.id,
          taskId,
          askId,
          covers ? (sent) => this.standingYes(card, choice, taskId, covers, sent) : undefined,
        );
        return {};
      }
      case "open":
        if (effect.target === "browser") {
          // Only a crewmate still there can hear that the card's browser was
          // gone; what else went with the choice went to the first mate.
          const told = closedAnswer ? undefined : withoutCarried(choice);
          return effect.savedSignIn
            ? this.browsers.grantSavedSignInFromCard(card, told)
            : this.browsers.openBrowserFromCard(card, told);
        }
        if (card.author === "firstmate" && effect.signIn) {
          this.forgeSignIns.record(effect.signIn, {
            cardId: card.id,
            cardTitle: card.title,
            actionLabel: chosen.label,
          });
        }
        return {
          effect: {
            kind: "open",
            target: effect.target,
            ...(effect.signIn ? { signIn: effect.signIn } : {}),
            ...(effect.make ? { make: effect.make } : {}),
            ...(effect.remove ? { remove: effect.remove } : {}),
            ...(effect.add ? { add: effect.add } : {}),
            ...(effect.addressForm ? { addressForm: effect.addressForm } : {}),
            ...(effect.update ? { update: effect.update } : {}),
            ...(effect.ability ? { ability: effect.ability } : {}),
            ...(effect.updateNow ? { updateNow: effect.updateNow } : {}),
            ...(typeof effect.tailscale === "boolean" ? { tailscale: effect.tailscale } : {}),
            ...(effect.privateSite ? { privateSite: effect.privateSite } : {}),
            ...(effect.signInOn ? { signInOn: effect.signInOn } : {}),
            ...(effect.forgeSignInOn ? { forgeSignInOn: effect.forgeSignInOn } : {}),
            ...(effect.addAccount ? { addAccount: effect.addAccount } : {}),
            ...(effect.section ? { section: effect.section } : {}),
            ...(effect.item ? { item: effect.item } : {}),
            ...(effect.readerCommand ? { readerCommand: effect.readerCommand } : {}),
            ...(effect.phone ? { phone: effect.phone } : {}),
          },
        };
      case "host":
        // A run card answers the rows the host kept for the clicked offer, so it takes that card.
        if (effect.op === "answer-run-card") {
          this.answerRunCard(card, effect.arg, answers);
          return {};
        }
        return this.core.hostOps.runHostOp(effect, answers);
      default:
        break;
    }
    if (source === "chrome" && card.taskId && stepCard && !declinesStep) {
      // An ordinary conversational choice closes its offer, just like any
      // card action. The outstanding operation is then offered again so its
      // author can answer on the same card, without completing the action.
      this.core.cards.presentRequiredAction(card.taskId);
      const output = anythingElseOf(answers);
      const carried = chrome?.carried;
      this.replyToCard(
        card.id,
        output ? `${chosen.label}\n\n${output}` : chosen.label,
        carried?.images,
        undefined,
        undefined,
        carried?.files,
        carried?.notes,
        undefined,
        undefined,
        carried?.attachedFiles,
      );
      return {};
    }
    if (cardId.startsWith(FIRSTMATE_CARD_PREFIX)) {
      const wake: TypedWake = {
        facts: {
          kind: "card-choice",
          to: "firstmate",
          source,
          card: {
            id: card.id,
            title: card.title,
            ...(decisionTaskId ? { taskId: decisionTaskId } : {}),
          },
          choice,
          ...(declinesStep && card.taskId
            ? { declinedStep: { waiting: this.waitingSteps(card.taskId) } }
            : {}),
          // A choice the captain's own command made says so (INF-3898 piece 2).
          ...(source === "chrome" && throughNow() ? { through: THROUGH_THE_COMMAND } : {}),
          ...(source === "chrome" ? this.captainPlace() : {}),
        },
      };
      const hooks = this.core.hooks();
      if (source === "chrome" && hooks.notifyCaptainChoice)
        hooks.notifyCaptainChoice(wake, decisionTaskId);
      else hooks.notifyOp(wake, "agent", decisionTaskId);
    } else if (card.taskId && !closedAnswer && card.author === "crewmate" && card.reviewTaskId) {
      // A reviewer's Review finding card (INF-4338's direction D): the
      // choice is the builder's to act on, with no first mate turn between.
      this.reviewChoice(card, card.taskId, source, choice, kept);
    } else if (card.taskId && !closedAnswer && card.author !== "host") {
      // The action round-trip: a declared choice on a crewmate's card
      // reaches its still-running session as a steering message. A host
      // card's choice with no effect only closes that card. The minus
      // instead keeps it pending.
      this.steerChoice(card.taskId, card, source, choice, undefined, kept);
    } else tellFirstmate();
    return {};
  }

  /**
   * Under Recommend defaults, a crewmate's card that was revised or came
   * back after the captain's reply takes its newest recommendation in each
   * question that still holds no pick or the app's last pick untouched
   * (`CardDrafts.prefill`); one the captain changed keeps their pick. A
   * card that no longer qualifies, or a setting that no longer recommends,
   * takes back the app's untouched picks.
   */
  recommendAgain(cardId: string): void {
    const card = this.core.cards.shown(cardId);
    if (!card?.taskId || !onStage(card)) return;
    const facts = this.decisionFacts(card);
    const picks = facts ? recommendedPicks(card, facts) : undefined;
    this.core.options.prefillCard?.(card.id, card.lifecycleId, picks ?? []);
  }

  /** The typed facts a Decision cards setting decides a crewmate's card by. */
  private decisionFacts(card: Card): AutomaticChoiceFacts | undefined {
    if (!card.taskId || !onStage(card) || card.status !== "ready") return undefined;
    const tasks = this.core.options.tasks;
    const record = tasks.get(card.taskId);
    if (!record) return undefined;
    // A reviewer's finding asks about the reviewed task, so that task's own
    // setting decides it, its override included.
    const reviewed = reviewedTaskOf(card, tasks);
    const setting = tasks.decisionCardsOf((reviewed && tasks.get(reviewed)) || record);
    return {
      setting,
      task: {
        status: record.status,
        kind: record.kind,
        repoKind: record.repoId ? this.core.options.repos.get(record.repoId)?.kind : undefined,
        unsafeDataReader: record.shape?.unsafe_data_reader === true,
      },
      allowance: Boolean(record.delivery?.allowanceOffers?.some((offer) => offer.card === card.id)),
      validationDecision: Boolean(
        record.delivery?.liveValidation?.permissions.some(
          (permission) => permission.state === "requested" && permission.decision?.card === card.id,
        ),
      ),
    };
  }

  /**
   * The app's own part in a crewmate's decision card as it first reaches
   * the stage (docs/fleet.md, "Decision cards"). In a project or task set
   * to Decide automatically, the card's default action and every proposed
   * answer, through the same resolution as a click, recorded as the host's,
   * never the captain's. Under Recommend defaults, the proposed answers are
   * picked in the card's draft and the card waits for the captain's press.
   * `automaticChoice` and `recommendedPicks` decide from typed facts alone;
   * a card they refuse stays for the captain, unpicked. Returns whether it
   * chose.
   */
  chooseAutomatically(cardId: string): boolean {
    const card = this.core.cards.shown(cardId);
    const facts = card && this.decisionFacts(card);
    if (!card?.taskId || !facts) return false;
    const tasks = this.core.options.tasks;
    const record = tasks.get(card.taskId);
    if (!record) return false;
    const picks = recommendedPicks(card, facts);
    if (picks) this.core.options.prefillCard?.(card.id, card.lifecycleId, picks);
    const chosen = automaticChoice(card, facts);
    if (!chosen) return false;
    const context = tasks.capture.decisionContext(card.taskId);
    const evidence: CardInteractionEvidence = {
      source: "host",
      ...(context ? { context } : { contextGap: "task-missing" }),
      ...(record.repoId ? { automatic: { ...chosen.mark, repoId: record.repoId } } : {}),
    };
    const action = chosen.action;
    const answers = chosen.answers.length ? chosen.answers : undefined;
    const closedAnswer = this.core.cards.resolve(
      card,
      action.id,
      action.id,
      answers,
      "host",
      evidence,
    );
    const automatic = chosen.mark;
    const choice: WakeChoice = {
      id: action.id,
      label: action.label,
      ...(answers ? { answers } : {}),
    };
    if (!closedAnswer && card.reviewTaskId) this.reviewChoice(card, card.taskId, "host", choice);
    else if (!closedAnswer)
      void this.core.steer
        .steerInternal(
          card.taskId,
          {
            facts: {
              kind: "card-choice",
              to: "crewmate",
              card: { title: card.title, id: card.id },
              choice: forCrewmate(choice),
              automatic,
            },
          },
          { ...SUPERVISOR_STEER, cardId: card.id },
        )
        .catch((caught: unknown) => {
          console.warn("[crew] automatic choice not delivered:", caught);
        });
    this.core.cards.put({
      ...automaticChoiceNote(card, chosen, facts.setting.source),
      createdAt: this.core.now(),
    });
    return true;
  }

  /**
   * The steps only the captain can do still waiting on this one: a dropped
   * step never clears their wait (docs/required-actions.md).
   */
  private waitingSteps(taskId: string): { key: string; title: string }[] {
    return this.core.options.tasks.graph
      .liveWaiters(taskId)
      .filter((task) => task.delivery?.captainAction)
      .map((task) => ({ key: task.key || task.id, title: task.title }));
  }

  /**
   * A choice whose author hears nothing of what the card's field sent with
   * it (`choice-attachments.md`): a merge, a discard or an app card's own
   * button the app carried out, or a card nobody reads. The first mate is
   * told once, on a turn of its own, with the words and pictures in it, so
   * work it files from them can name this card as its source.
   */
  private carriedOut(card: Card, choice: WakeChoice, taskId: string | undefined): void {
    const wake: TypedWake = {
      facts: {
        kind: "card-choice",
        to: "firstmate",
        source: "chrome",
        card: { id: card.id, title: card.title, ...(taskId ? { taskId } : {}) },
        choice,
        carriedOut: true,
        ...(throughNow() ? { through: THROUGH_THE_COMMAND } : {}),
        ...this.captainPlace(),
      },
    };
    const hooks = this.core.hooks();
    if (hooks.notifyCaptainChoice) hooks.notifyCaptainChoice(wake, taskId);
    else hooks.notifyOp(wake, "agent", taskId);
  }

  /**
   * Yes, and make it standing beside a crewmate's kept write (docs/forge.md,
   * "A yes that still stands"): the click sent the write, and the first mate
   * hears on a turn of the captain's choice the words to keep as the
   * project's direction, heard from this card. The host keeps nothing of its
   * own: the direction is the first mate's to save, and the captain's to
   * retire where directions are kept.
   */
  private standingYes(
    card: Card,
    choice: WakeChoice,
    taskId: string,
    covers: string,
    sent: WriteAskSent,
  ): void {
    const repoId = this.core.options.tasks.get(taskId)?.repoId;
    if (!repoId) return;
    const name = this.core.options.repos.get(repoId)?.name ?? repoId;
    const wake: TypedWake = {
      facts: {
        kind: "card-choice",
        to: "firstmate",
        source: "chrome",
        card: { id: card.id, title: card.title, taskId },
        choice,
        carriedOut: true,
        standing: { covers, project: { id: repoId, name }, sent: sent.outcome },
        ...(throughNow() ? { through: THROUGH_THE_COMMAND } : {}),
        ...this.captainPlace(),
      },
    };
    const hooks = this.core.hooks();
    if (hooks.notifyCaptainChoice) hooks.notifyCaptainChoice(wake, taskId);
    else hooks.notifyOp(wake, "agent", taskId);
  }

  /**
   * Where the captain input running now came from, for a crewmate's steer
   * (docs/devices.md, "Where the captain is"): nothing outside the captain's
   * own input, or with one computer.
   */
  private captainFrom(): { from?: string } {
    const from = this.core.options.captainPlaces?.inputFrom();
    return from ? { from } : {};
  }

  /** Where the captain input running now came from, for the first mate's `captain_at` line. */
  private captainPlace(): { place?: CaptainInputPlace } {
    const place = this.core.options.captainPlaces?.place();
    return place ? { place } : {};
  }

  private steerChoice(
    taskId: string,
    card: Card,
    source: "chrome" | "frame",
    choice: WakeChoice,
    browserGone?: "stopped" | "quit",
    kept?: KeptCarried,
    carriedOut?: true,
  ): void {
    void this.core.steer
      .steerCrewmate(
        taskId,
        {
          facts: {
            kind: "card-choice",
            to: "crewmate",
            source,
            card: { title: card.title, id: card.id },
            // Its pictures ride the steer, kept on the lane row by reference.
            choice: forCrewmate(choice),
            ...(source === "chrome" ? this.captainFrom() : {}),
            ...(browserGone ? { browserGone } : {}),
            ...(carriedOut ? { carriedOut } : {}),
          },
        },
        source === "chrome" ? "captain" : "firstmate",
        { via: "card", cardId: card.id, ...keptPictures(kept) },
      )
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver the card choice for "${this.taskTitle(taskId)}": ${message}`,
          taskId,
        });
      });
  }

  /**
   * Whether a reply under `card` goes to the first mate rather than its author:
   * a /feedback reply is a feedback request about the card (docs/feedback.md),
   * a host card the first mate answers names it (`Card.answeredBy`), and a
   * card whose task closed, or a press that closes it, has no crewmate left.
   */
  private replyToFirstmate(card: Card, typed: string, closesTask: boolean): boolean {
    const task = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    return (
      isFeedbackRequest(typed) ||
      closesTask ||
      cardAnswerer(card) === "firstmate" ||
      (task !== undefined && TaskService.isClosed(task))
    );
  }

  /**
   * The crewmate a choice's pictures reach, read before the choice resolves,
   * by the routes `act` takes after it: undefined when they reach only the
   * first mate. `replying` is a step card's choice that goes as a reply.
   */
  private choiceRecipient(
    card: Card,
    chosen: Card["actions"][number],
    replying: boolean,
  ): string | undefined {
    const tasks = this.core.options.tasks;
    // An answer task's choice closes it, and the first mate's notice carries the choice.
    if (!replying && card.taskId && answerTaskChoice(card, tasks.get(card.taskId), chosen.id))
      return undefined;
    const asker =
      card.author === "host" && card.taskId && cardAnswerer(card) === "crewmate"
        ? card.taskId
        : undefined;
    if (chosen.effect) return asker;
    if (replying) return card.taskId;
    if (card.id.startsWith(FIRSTMATE_CARD_PREFIX) || !card.taskId) return undefined;
    // A reviewer's finding card's choice goes to its builder, open or closed reviewer alike.
    if (card.author === "crewmate" && card.reviewTaskId)
      return tasks.get(card.taskId)?.parentId ?? undefined;
    return card.author !== "host" ? card.taskId : asker;
  }

  /**
   * Refuses a send whose pictures the computer of `taskId`, the crewmate they reach,
   * cannot take past those that ride, before the send is recorded or its offer
   * resolved, so the field and the offer stay as they were (`docs/task-capture.md`,
   * "Pictures stay with the task"). Pictures that reach only the first mate, or a
   * closed task, are never refused here.
   */
  private refusePictureSet(taskId: string | undefined, count: number): void {
    const task = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!task || TaskService.isClosed(task)) return;
    const refused = this.core.steer.pictureSetRefusal(task.id, count);
    if (refused) throw new Error(refused);
  }

  /**
   * Refuses a choice carrying attached files (or text files on a step-card reply) when the
   * receiving task's computer cannot take hand-over files, before the card is resolved.
   */
  private refuseChoiceFiles(taskId: string | undefined, count: number): void {
    if (count <= 0) return;
    const task = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!task || TaskService.isClosed(task)) return;
    const refused = this.core.steer.filesRefusal(task.id);
    if (refused) throw refused;
  }

  /** The same refusal for a note's press, whose words go as a reply unless Done closes its task. */
  refuseNotePictures(card: Card, press: NotePress | undefined): void {
    const closes =
      card.taskId !== undefined && this.core.cards.answerNoteForTask(card.taskId)?.id === card.id;
    if (!press || this.replyToFirstmate(card, press.words, closes)) return;
    this.refusePictureSet(card.taskId, press.carried?.images?.length ?? 0);
  }

  /**
   * The captain's choice on a reviewer's own Review finding card goes to the
   * builder the review reads, with the review history that now holds it;
   * the builder's next report returns to the reviewer (`Reviews.returnToReview`).
   */
  private reviewChoice(
    card: Card,
    reviewId: string,
    source: "chrome" | "frame" | "host",
    choice: WakeChoice,
    kept?: KeptCarried,
  ): void {
    const review = this.core.options.tasks.get(reviewId);
    const builder = review?.parentId ? this.core.options.tasks.get(review.parentId) : undefined;
    if (!builder || TaskService.isClosed(builder)) return;
    const wake: TypedWake = {
      facts: {
        kind: "review-handoff",
        from: review?.key || reviewId,
        head: review?.delivery?.headSha ?? "the reviewed version",
        // After the review closed, no reviewer reads the answer: the builder
        // delivers a chosen change as a new version.
        stage: review && TaskService.isClosed(review) ? "decided" : "decision",
        excerpt:
          source === "host"
            ? // i18n-exempt: served to the reviewer, never shown to a person
              `The app chose "${choice.label}" on "${card.title}" automatically, under the Decision cards setting; the captain did not pick it.`
            : `The captain chose "${choice.label}" on "${card.title}".${carriedText(forCrewmate(choice).carried)}`,
        history: reviewHistory(this.core.options.tasks, builder),
      },
      once: `review-decision:${card.id}:${card.offerId ?? card.lifecycleId ?? ""}`,
    };
    void this.core.steer
      .steerCrewmate(builder.id, wake, source === "chrome" ? "captain" : "firstmate", {
        via: "card",
        cardId: card.id,
        ...keptPictures(kept),
      })
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver the card choice for "${builder.title}": ${message}`,
          taskId: builder.id,
        });
      });
  }

  // The browser's events reach the card stack here (`homeTaskBrowsers.ts`,
  // `inf:browser:return`); their owner is `CardBrowserClicks`.
  browserReturned(taskId: string, returned: BrowserReturned): void {
    this.browsers.browserReturned(taskId, returned);
  }

  pageUnanswered(taskId: string, unanswered: PageUnanswered): void {
    this.browsers.pageUnanswered(taskId, unanswered);
  }

  browserSlotFree(taskId: string, free: BrowserSlotFree): void {
    this.browsers.browserSlotFree(taskId, free);
  }

  holdReturnWords(taskId: string, words: string | null): void {
    this.browsers.holdReturnWords(taskId, words);
  }

  /**
   * The words left in a note's field when the captain presses its own button
   * (Done or Got it) go to its author as their reply once the press has
   * closed the note, as they ride any other button (INF-924): the first mate
   * takes them when Done closed the note's task. They are read off the
   * press's value as the `anything_else` answer, before the press, so a value
   * that does not parse refuses the press rather than drop them.
   */
  notePress(value: unknown): NotePress | undefined {
    const { answers, carried } = chromeValue(value);
    const words = anythingElseOf(answers);
    return words !== undefined || carried ? { words: words ?? "", carried } : undefined;
  }

  /** An ended card's Close: what its field held goes as the reply it already sends. */
  replyWithEndedClose(cardId: string, press: NotePress): void {
    const { words, carried } = press;
    this.replyToCard(
      cardId,
      words,
      carried?.images,
      undefined,
      undefined,
      carried?.files,
      carried?.notes,
      undefined,
      undefined,
      carried?.attachedFiles,
    );
  }

  /**
   * Why text files given with a reply on this card cannot reach its task's computer, asked before
   * anything is recorded, a note's press included, which would otherwise close the note first.
   */
  filesRefusal(
    card: Card,
    words: string,
    files: readonly unknown[] | undefined,
    closesTask: boolean,
  ): Error | undefined {
    if (!files?.length || !card.taskId) return undefined;
    if (this.replyToFirstmate(card, words.trim(), closesTask)) return undefined;
    return this.core.steer.filesRefusal(card.taskId);
  }

  /** Why what a note's press carries cannot follow it, asked before the press closes the note. */
  notePressRefusal(card: Card, press: NotePress): Error | undefined {
    // Done on a saved answer closes its task, so the first mate takes its words (`pressNote`).
    const done = Boolean(
      card.taskId && this.core.cards.answerNoteForTask(card.taskId)?.id === card.id,
    );
    const keptTurnFiles = (press.carried?.attachedFiles ?? []).filter(
      (file) => !isTurnReferencedFile(file),
    );
    return this.filesRefusal(
      card,
      press.words,
      [...(press.carried?.files ?? []), ...keptTurnFiles],
      done,
    );
  }

  /** What a note's press carried, sent after that press closed the note. */
  replyWithNotePress(card: Card, press: NotePress, closesTask: boolean): void {
    const { words, carried } = press;
    this.replyToCard(
      card.id,
      words,
      carried?.images,
      undefined,
      undefined,
      carried?.files,
      carried?.notes,
      { card, closesTask },
      undefined,
      carried?.attachedFiles,
    );
  }

  /**
   * An ordinary read or duplicate closure on a live task reaches its author
   * through the existing turn path. Only an ordinary read acknowledges its note;
   * `duplicateOf` names the earlier card a duplicate closure repeats.
   */
  tellCardClosed(
    card: Card,
    duplicateOf?: { id: string; title: string },
    /** Words rode the press: the crewmate hears the read with them, even once finished. */
    withWords = false,
  ): void {
    const cardId = card.id;
    const taskId = card.taskId;
    const record = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!taskId || !record || TaskService.isClosed(record)) return;
    if (cardEmitter(card.id, taskId) !== "crewmate") return;
    // A crewmate that declared its work finished has nothing left to do
    // (INF-2718): its read is not restarted as a turn - after an update a
    // fresh conversation raised the closed note again (INF-2662) - and the
    // idle ladder hands its close to the first mate once no card of its is
    // up (`IdleLadder.finishedRead`). Words that rode the read wait for its
    // answer: the read and the words reach it in one turn, and the close is
    // asked once that turn ends.
    if (!duplicateOf && !withWords && record.delivery?.finishedAt !== undefined) {
      this.core.ladder.finishedRead(taskId, this.core.now());
      return;
    }
    // A record no crewmate can hear - no live session and none to resume -
    // has nobody to tell; the close stays on the record alone.
    if (!this.core.tasks.has(taskId) && !record.sessionFile) return;
    void this.core.steer
      .steerCrewmate(
        taskId,
        {
          facts: {
            kind: "card-closed",
            card: { id: card.id, title: card.title },
            ...(duplicateOf ? { duplicateOf } : { read: true as const }),
          },
        },
        "captain",
        { via: "card", cardId },
      )
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver your close of "${card.title}" for "${this.taskTitle(taskId)}": ${message}`,
          taskId,
        });
      });
  }
}
