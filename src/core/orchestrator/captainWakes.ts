import { type CardNote, pointedAtLines } from "@shared/cardNotes";
import { typedWords } from "@shared/servedFrame";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";

/**
 * The captain's own moves as a lane hears them: a card's choice, close or
 * thread reply, a line in the Crewmate tab, a returned browser, a project
 * setup or change, how an add the captain started on the first mate's card ended, a closed answer task, a stale validation question, and
 * the retry when the captain's message moved nothing.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { attachmentWords } from "@shared/attachments";
import { cardAnswerLines, REPLY_SETTINGS_HEAD } from "@shared/cardAnswerLines";
import { DECLINE_ACTION_ID, NOTE_GOT_IT_LABEL } from "@shared/cardLeave";
import {
  type CardAnswer,
  type CardEffect,
  type ChoiceCarriedRecord,
  TURN_IMAGES_MAX,
} from "@shared/cards";
import { COMPUTER, HERE } from "@shared/deviceNames";
import type { ProjectSetupOutcome, ProjectSetupRowOutcome } from "@shared/projectSetup";
import { SAVED_SIGN_IN_FAILED_WORDS, UNKNOWN_OUTCOME_WORDS } from "@shared/taskBrowser";
import type { Through } from "@shared/through";
import type { WriteAskOutcome } from "@shared/writeAsk";
import { browserCommand } from "../browser/commandWords";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { FROM_THE_COMMAND } from "../integrations/commandWords";
import { appCardThreadPreamble } from "../prompts/appCardThread";
import { browserSlotFreeWords } from "../prompts/browserSlotFree";
import {
  ABANDON,
  APPROVE_AND_BUILD,
  ordinaryNoteReadGuidance,
  SAVE_AND_DEFER,
  START_THE_NEXT_STEP,
} from "../prompts/cardContract";
import {
  CARRIED_OUT_ASKER_WORDS,
  CARRIED_OUT_WORDS,
  CARRIED_WITH_CHOICE_LEAD,
} from "../prompts/choiceCarried";
import { pageUnansweredWords } from "../prompts/pageUnanswered";
import { morePicturesOnChoiceHint } from "./handedPictures";
import { readerSavedLine, withReaderDataReminder } from "./readerData";
import type { KindWords, TypedWake, WakeFacts, WakeLane } from "./wakes";

export type CaptainFacts =
  | {
      kind: "validation-question-stale";
      card: string;
      reason: string;
      /** The first mate's card asked about the task's gaps (INF-11899 part G), not the crewmate's own. */
      firstmateCard?: true;
    }
  | {
      /**
       * INF-11899 part G: the captain answered the task's gap requests on
       * the first mate's card, which its crewmate never saw: the ids the
       * click accepted without live proof and the ones it left held.
       */
      kind: "validation-gaps-decided";
      card: string;
      accepted: string[];
      held: string[];
    }
  | {
      /**
       * The captain pressed a card button the app could not carry out
       * (INF-4072 finding 1): the first mate hears it at once with the
       * reason, rather than a feed line nobody acts on. `undone` names the
       * part of the click the app could not do.
       */
      kind: "card-action-undone";
      card: { id: string; title: string };
      task: { id: string; key: string; title: string };
      label: string;
      undone: CardActionUndone;
      reason: string;
      /** An unsafe data reader wrote the card, so the words it wrote are marked when served. */
      readerCard?: true;
    }
  | {
      /** The captain's choice closed an answer task; the payload is the wake. */
      kind: "answer-closed";
      handoff: AnswerTaskClosedPayload;
      /**
       * What else the captain's closing choice carried (`choice-attachments.md`):
       * its notes and files in words, and its pictures, which ride the turn.
       */
      carried?: ChoiceCarriedRecord;
      /**
       * An unsafe data reader wrote the answer's card. The handoff keeps its
       * title and label as written, since the close record and the turn's
       * origin the captain reads take them from it; only the wake marks them.
       */
      readerCard?: true;
    }
  | {
      /** The captain chose on a card with no effect: the choice returns to its author. */
      kind: "card-choice";
      to: WakeLane;
      card: { title: string; id?: string; taskId?: string };
      source?: "chrome" | "frame";
      choice: WakeChoice;
      /**
       * The app made this choice under a Decision cards setting
       * (docs/fleet.md, "Decision cards"): the captain did not pick it.
       */
      automatic?: AutomaticChoiceMark;
      /**
       * The computer or phone whose window the captain chose from, in the
       * crewmate's words (docs/devices.md, "Where the captain is"); absent
       * with one computer, from a script, and on older rows.
       */
      from?: string;
      /**
       * The structured place the captain chose from, for the first mate's
       * `captain_at` line; absent with one computer, from a script, and on older rows.
       */
      place?: CaptainInputPlace;
      /**
       * The choice was a request card's open-browser action, and the browser
       * the card named was gone (docs/task-browser.md, "Asking for help"): it
       * had stopped, or it ended when the app quit.
       */
      browserGone?: "stopped" | "quit";
      /** The choice came from the captain's own command, `infinitary-axi` (INF-3898 piece 2). */
      through?: Through;
      /**
       * The app already carried out the choice - a merge, a discard, an app
       * card's own button - and its author hears nothing of what the card's
       * field sent with it, so the first mate is told once, with it
       * (`choice-attachments.md`); on the app's own card for a crewmate's
       * ask, that crewmate is told instead (`Card.answeredBy`).
       */
      carriedOut?: true;
      /**
       * The captain's Decline on a card for a step only they can do dropped
       * that step's task (INF-7234), with the steps still waiting on it.
       */
      declinedStep?: { waiting: { key: string; title: string }[] };
      /**
       * The captain's Yes, and make it standing beside a crewmate's kept
       * write (docs/forge.md, "A yes that still stands"): how the write's send
       * ended, and these words, shown on the card, are the project direction
       * to keep, whatever the send's outcome.
       */
      standing?: {
        covers: string;
        project: { id: string; name: string };
        sent: WriteAskOutcome;
      };
    }
  | {
      /**
       * The captain's Got it on an ordinary note, or a legacy/duplicate card
       * closure without choosing. The host marks Got it as `read`; only that
       * fact carries acknowledgement.
       */
      kind: "card-closed";
      card: { id: string; title: string };
      /** The captain pressed Got it on an ordinary note, rather than putting a card aside. */
      read?: true;
      /** The earlier card it repeats, when the captain closed it as a duplicate (INF-759). */
      duplicateOf?: { id: string; title: string };
    }
  | {
      /**
       * The captain answered the app's setup card for a project the
       * Firstmate proposed (docs/fleet.md, "Asking the first mate to add a
       * project"): added with the settings he chose there, already on the
       * list, explicit Not now, or setup failure. Told once; putting the
       * card aside produces no setup outcome.
       */
      kind: "project-setup";
      outcome: ProjectSetupOutcome;
      name: string;
      /** All proposed project names when a batch setup card was declined with Not now. */
      names?: string[];
      repoId?: string;
      /** The settings it was added with, in words. */
      settings?: string;
      /** The work the card said the Firstmate starts once it is added. */
      work?: string;
      /** Why it could not be added, or which setting could not be saved. */
      reason?: string;
    }
  | {
      /**
       * The captain clicked Add projects on a batch setup card: every proposed
       * row's outcome in order, told once.
       */
      kind: "project-setup";
      outcome: "batch";
      rows: ProjectSetupRowOutcome[];
      /** The work the card said the Firstmate starts once they are added. */
      work?: string;
    }
  | {
      /**
       * A forge sign-in the captain started from a first mate card's open
       * effect reached `ok` (issue #613): told once when no waiting project
       * setup already resumed for that host.
       */
      kind: "forge-sign-in";
      host: string;
      name: string;
      card: { id: string; title: string };
      actionLabel: string;
    }
  | {
      /**
       * An add by address the captain started from the first mate's add
       * card ended (docs/devices.md, "Asking the first mate"): the computer
       * is on the list, with the lines that finished the add, or the add was
       * refused, with what happened and what to do. Told once
       * (`devices/cardAdds.ts`); a question on the way is not its end.
       */
      kind: "device-add";
      address: string;
      outcome: "added" | "refused";
      /** Its name and id on the list, once added. */
      name?: string;
      deviceId?: string;
      /** The feed's own words: the lines that finished it, or the refusal's two. */
      lines: string[];
    }
  | {
      /**
       * The captain pressed Run in Terminal on a step's card and it did not
       * complete the step: the command exited non-zero, or its folder was not
       * ready, so nothing ran (docs/required-actions.md, "A step that runs in
       * your terminal"). The card is offered again, as It failed does.
       */
      kind: "terminal-step";
      task: { id: string; key: string };
      card: { id: string; title: string };
      /** The computer's name it ran on. */
      computer: string;
      exit?: number;
      /** The end of its output, as the card's thread shows it. */
      output?: string;
      refused?: string;
      /** What the folder was at, for a folder off the step's version. */
      head?: string;
    }
  | {
      kind: "project-change";
      outcome: "applied" | "not-now" | "failed";
      title: string;
      reason?: string;
    }
  | {
      /** The captain replied in a crewmate card's thread: the crewmate's steer. */
      kind: "thread-reply";
      /**
       * The card, and the captain message and lifecycle this reply is
       * (docs/card-threads.md, "Shared cards"); older rows name neither.
       */
      card: { id: string; title: string; messageId?: number; lifecycle?: string };
      /** The captain's words, verbatim. */
      words: string;
      answers?: CardAnswer[];
      notes?: CardNote[];
      /**
       * The text files that rode the message, as the crewmate reads them: each one's name, its
       * start and where its full copy is. Kept apart from the captain's words, which overrides and
       * the record cite as theirs, so a file's content is never quoted as something they typed.
       */
      files?: string;
      /** The computer or phone whose window they wrote from, as `card-choice` names it. */
      from?: string;
      /**
       * The captain holds the browser this request card asked about and
       * wrote from beside its page (docs/task-browser.md, "Asking for help").
       */
      browserHeld?: true;
      /**
       * The card is the app's own card for the crewmate's ask (a secret to
       * keep or use, secrets to move in, an integration call), which the
       * crewmate cannot revise or close (`Card.answeredBy`).
       */
      appCard?: true;
      /**
       * The card had already ended when the captain typed under it: it
       * takes no revision, and showing it again under its id would ask
       * them anew (docs/card-threads.md, "Shared cards").
       */
      ended?: true;
    }
  | {
      /**
       * A line the captain typed in the task card's Crewmate tab
       * (docs/task-card-tabs.md, "Typing"): the crewmate's steer.
       */
      kind: "crewmate-tab-line";
      /** The words rendered to the crewmate, preserving the existing delivery behavior. */
      words: string;
      /** Original input before delivery normalization; unknown on older rows. */
      captainText?: string;
      /** The notes on the task's running page that left with the line (docs/task-browser.md, "Pointing at a page"). */
      notes?: CardNote[];
      /**
       * The text files that rode the message, as the crewmate reads them: each one's name, its
       * start and where its full copy is. Kept apart from the captain's words, which overrides and
       * the record cite as theirs, so a file's content is never quoted as something they typed.
       */
      files?: string;
    }
  | {
      /**
       * The captain opened a card's page in the task's browser and nothing
       * answers at its loopback address (docs/task-browser.md, "When
       * nothing answers"): its crewmate's one steer for that outage.
       */
      kind: "page-unanswered";
      /** The page's host and port. */
      site: string;
      /** The page's address, bare of its query and fragment. */
      url: string;
      /** The saved start the host ran first and how it failed (docs/task-browser.md, "Starting a page again"). */
      start?: { command: string; exit?: number | null; ranOut?: true; log: string };
    }
  | {
      /**
       * Room came free on the computer that runs the task, whose
       * crewmate's open the limit refused (docs/task-browser.md, "What a
       * crewmate has"): its one steer for that, to open it again.
       */
      kind: "browser-slot-free";
    }
  | {
      /**
       * The captain returned the task's browser (docs/task-browser.md,
       * "Taking control"): its crewmate's one steer, to take a fresh look.
       */
      kind: "browser-returned";
      cancelled?: true;
      /** The page's host and port, as the captain read it. */
      site: string;
      /** What the crewmate said it would do once control came back, when it asked. */
      after?: string;
      /**
       * The captain let the task use the saved sign-in for the site rather
       * than signing in (docs/task-browser.md, "Signed-in sites").
       */
      saved?: true;
      /**
       * With `saved`, the kept sign-in the captain chose when it is not the
       * page's own site, such as one offered on a shared sign-in page.
       */
      kept?: string;
      /**
       * What the captain left in the reply field of the request docked
       * beside the page as he returned control, verbatim
       * (docs/task-browser.md, "Asking for help").
       */
      words?: string;
    }
  | {
      /**
       * The answer-delivery check's one retry: the captain's message was read
       * and nothing took effect after it. Served alone, and the turn may only
       * show an answer (`ANSWER_ONLY_REFUSED_TOOLS`).
       */
      kind: "answer-missing";
      askId: string;
      excerpt: string;
      filedOn?: { id: string; title: string };
      /** The Firstmate card the message was a reply under, when it was. */
      aboutCard?: { id: string; title: string; messageId?: number };
      /** Why the card was refused, when a refusal is typed. */
      refusal?: "crewmate-owns" | "card-refused";
      /** The card that owns the work, when a refused card named it. */
      ownedBy?: string;
      /** The work a crewmate ran for the message, all ended with no card answering it. */
      workEnded?: { id: string; title: string }[];
    }
  | {
      /**
       * The captain took back a message the first mate read (docs/task-capture.md,
       * "Taking back a message"). `held` is the live steer into the turn that
       * holds it; `ended` is the wake after that turn, listing what the
       * message already caused, for the first mate to undo.
       */
      kind: "taken-back";
      stage: "held" | "ended";
      askId: string;
      excerpt: string;
      /** When the captain sent it, as an ISO time. */
      sentAt: string;
      /** What took effect for it before the press, oldest first, each by its tool and what it names. */
      caused: {
        tool: string;
        ref?: string;
        /** The task by the id its tools take and the key the captain reads. */
        task?: { id: string; key: string; title: string };
      }[];
      /** The words of the message that replaced it, when one did. */
      replacement?: string;
    };

/** What the app's Decline means to the card's author (INF-3108, revised INF-9684). */
export const DECLINE_WORDS =
  "The captain chose none of the choices on the card; their words, if any, say why. If the subject was settled elsewhere, treat it as settled there, read that work and go on from it without redoing or undoing it; if the question no longer applies, drop it; otherwise go on without these choices, and ask again only with something new.";

/** What the first mate hears beside `DECLINE_WORDS` when that Decline dropped a step (INF-7234). */
// i18n-exempt: a wake served to the first mate, never shown to a person
export const DECLINED_STEP_WORDS = "The app dropped the step's task and closed its card.";

/** The steps waiting on a declined one, which its drop never clears (INF-7234, revised INF-9684). */
function declinedStepText(
  declined: { waiting: { key: string; title: string }[] } | undefined,
): string {
  if (!declined) return "";
  const waiting = declined.waiting.map((step) => `${step.key} "${step.title}"`).join(", ");
  // i18n-exempt: a wake served to the first mate, never shown to a person
  return ` ${DECLINED_STEP_WORDS}${waiting ? ` These steps wait on it and stay blocked, since a dropped step never clears a wait: ${waiting}. If the captain's words name the task doing the step, move each waiting step's wait onto that task.` : ""}`;
}

/** How the steer telling a crewmate the captain closed its card begins (FI3-435). */
export const CARD_CLOSED_STEER_PREFIX = "The captain closed your card ";

/** How the steer telling a crewmate the captain pressed Got it on its note begins (INF-2794). */
export const NOTE_GOT_IT_STEER_PREFIX = `The captain pressed ${NOTE_GOT_IT_LABEL} on your note `;

/** Whether a crewmate's served guidance is that steer: the replay finds it no recorded answer. */
export function isCardClosedSteer(text: string): boolean {
  return text.startsWith(CARD_CLOSED_STEER_PREFIX) || text.startsWith(NOTE_GOT_IT_STEER_PREFIX);
}

/**
 * The relay of standing words (INF-1216): the crewmate judges whether the
 * captain's words pass a hold or stand in for asking them, and if so
 * relays them, naming where they came, so the first mate records them as
 * the override in the turn that report starts. Nothing in the host reads
 * the words.
 */
function standingWordsRelay(where: string): string {
  return `When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming ${where}, so the first mate records them as their standing override; carry on with what their words already allow.`;
}

/**
 * The fixed host preamble every captain thread reply carries (cards-as-
 * threads phase 1, R4). It is the process direction the Firstmate used to
 * relay by hand on 27 of 40 turns, said once by the host instead: where to
 * answer, how to change the card, and what is not the crewmate's to do.
 *
 * Since contract v4.14 it also says WHEN (the captain's "ship it" of
 * 2026-09-27, docs/card-threads.md "When a card reaches the stage"): the
 * card comes back at the crewmate's close-out - its turn end since INF-926,
 * never a report while it works on - so the crewmate does the work first,
 * answers once, then reports - and never acknowledges, the shape that
 * brought 4 of 25 answered cards back before their answer.
 *
 * The last clause is the settle hand-off, and it is INSTRUCTION, not a
 * classifier: nothing in the host reads the captain's words. A crewmate
 * asked to merge, land, discard, try afresh after a rejected result, or
 * take on new work closes its own card and carries those words verbatim
 * into its report, declaring needs_firstmate, which the whose-turn rule
 * routes to the Firstmate on any backend (FI3-710) - the turn that then
 * runs the settle the captain would have got from the main input. Words
 * that keep the same work going on another model are relayed the same way
 * but leave the card up: the first mate switches the task in place, which
 * keeps its cards and the captain's unsent picks.
 */
const THIS_CARD_RELAY = standingWordsRelay("this card's id");

export function threadSteerPreamble(mode?: AppToolWordsMode): string {
  return [
    "The captain replied in the thread on your card.",
    `Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with ${appTool("reply", mode)}(card_id, text) - prose only - and, when their words change what the card should say, also revise it with ${appTool("emit_card", mode)} under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report.`,
    "Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer.",
    `When the work will take more than a few minutes, first post one line with ${appTool("reply", mode)} and interim true saying what you are doing; it keeps their reply waiting for your answer.`,
    // i18n-exempt: served to the crewmate, never shown to a person
    "On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own.",
    "On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed.",
    // i18n-exempt: served to the crewmate, never shown to a person
    "Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending.",
    // i18n-exempt: served to the crewmate, never shown to a person
    "On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line.",
    // i18n-exempt: served to the crewmate, never shown to a person
    "The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles.",
    // i18n-exempt: served to the crewmate, never shown to a person
    "When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks.",
    `Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with ${appTool("close_card", mode)} and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it.`,
    THIS_CARD_RELAY,
  ].join(" ");
}

export const THREAD_STEER_PREAMBLE = threadSteerPreamble("tools");

/**
 * The durable wake emitted when a captain's declared choice closes an answer
 * task. Its effect is context only: direct effects remain host-owned.
 */
export type AnswerTaskClosedPayload = {
  version: 1;
  event: "answer_task_closed";
  task: { id: string; key: string; title: string };
  card: { id: string; title: string };
  choice: { id: string; label: string; effect: CardEffect | null };
  /** `host`: the app chose under a Decision cards setting, never the captain (docs/fleet.md). */
  close: { status: "done"; reason: "answered"; actor: "captain" | "host" };
  /** The Decision cards setting the app chose under, on its own choice only. */
  automatic?: AutomaticChoiceMark;
  /**
   * The captain's reply settled the card, as its crewmate marked it (#454):
   * their words and the crewmate's line under them, since the close ends
   * the crewmate's turn before it could report them.
   */
  settled?: { captain: string; crewmate: string };
};

/** The setting an automatic choice was made under, and where it was set. */
export type AutomaticChoiceMark = {
  setting: "choose";
  source: "task" | "project";
};

/**
 * The captain's choice on a card: the action's id and label, a frame's value
 * as JSON, and the answers to the body's own questions a footer click
 * carried (inline decisions, contract 4.22).
 */
export type WakeChoice = {
  id: string;
  label: string;
  value?: string;
  answers?: CardAnswer[];
  /**
   * What else the card's field sent with the choice (`choice-attachments.md`):
   * its notes and files, and on a first mate's choice its pictures, which ride
   * the turn. A crewmate's pictures ride its steer instead.
   */
  carried?: ChoiceCarriedRecord;
};

/**
 * What the card's field sent with a choice besides its words, as its reader
 * reads it: the files as a reply carries them, each note with where it
 * points, and the pictures by name. Served to a model, so English.
 */
export function carriedText(
  carried: ChoiceCarriedRecord | undefined,
  reader: "firstmate" | "crewmate" = "crewmate",
): string {
  const lines = carriedLines(carried);
  // The first mate is served only the first pictures (`rowAttachments`); a crewmate gets the rest by path.
  const more = (carried?.pictures?.length ?? 0) - TURN_IMAGES_MAX;
  if (reader === "firstmate" && more > 0) lines.push(morePicturesOnChoiceHint(more));
  return lines.length ? `\n${CARRIED_WITH_CHOICE_LEAD}\n${lines.join("\n")}` : "";
}

/** `carriedText`'s lines without their lead, as a builder's brief lists them. */
export function carriedLines(carried: ChoiceCarriedRecord | undefined): string[] {
  if (!carried) return [];
  return [
    ...(carried.files ? [carried.files] : []),
    ...pointedAtLines(carried.notes ?? []),
    ...(carried.pictures?.length ? [`[attached: ${attachmentWords(carried.pictures)}]`] : []),
  ];
}

/** How the wake for a browser the captain returned opens; a scripted stand-in recognizes it by it. */
export const BROWSER_RETURNED_OPENING = "The captain returned control of this task's browser";

/**
 * The captain's return of a task's browser, in the crewmate's words
 * (docs/task-browser.md, "Taking control"): what it may now read, and what
 * returning does not grant.
 */
function renderBrowserReturned(facts: Extract<WakeFacts, { kind: "browser-returned" }>): string {
  if (facts.cancelled)
    // i18n-exempt: a wake spoken only to the model.
    return "The disableBrowser policy closed the task browser and cancelled its handoff. The captain did not act on its request.";
  const after = facts.after
    ? ` You said that next you would: ${facts.after.replace(/\.$/, "")}.`
    : "";
  return `${renderBrowserReturnedLead(facts, after)}${facts.words ? `\n${BROWSER_RETURNED_WORDS_LEAD}\n${facts.words}` : ""}`;
}

export const BROWSER_RETURNED_WORDS_LEAD =
  "As they returned control, the captain left you these words in your request card's reply field. Do what they need first, and answer them in your next card or report. Their words, verbatim:";

function renderBrowserReturnedLead(
  facts: Extract<WakeFacts, { kind: "browser-returned" }>,
  after: string,
): string {
  if (facts.saved) {
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    const kept = facts.kept
      ? `${facts.kept}, and your browser is yours again: its page at ${facts.site} opened with that sign-in`
      : `${facts.site}, and your browser is yours again: its page opened with that sign-in`;
    return `The captain let this task use the sign-in kept on ${HERE.this} for ${kept}. Your earlier refs are gone: run ${browserCommand()} for a fresh look at the page as it is now, and check that it is signed in before you carry on.${after} ${SAVED_SIGN_IN_FAILED_WORDS} A kept sign-in gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first.`;
  }
  return `${BROWSER_RETURNED_OPENING}, on ${facts.site}. Your earlier refs are gone: run ${browserCommand()} for a fresh look at the page as it is now, including anything the captain signed in to, and check what changed before you carry on.${after} If you asked the captain to pay or submit something, read what the page says happened and keep only the result, such as a reference. If the page does not confirm it - an error, a page still processing, no answer, or a browser that is gone - the outcome is unknown: never submit, reload or resend it; check where the site lists it, such as its bookings, and ask the captain on a card to check in the browser. ${UNKNOWN_OUTCOME_WORDS} Returning control gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first. A browser outside the kept profile keeps nothing past its stop: what the captain signed in to there is gone once this browser stops. Tell the captain a sign-in stays only when your browser said it opened the site in the kept profile.`;
}

/** How the steer for a request card whose browser was gone opens; a scripted stand-in recognizes it by it. */
export const BROWSER_GONE_OPENING = "The captain chose to open your browser from your card";

/**
 * The captain's open-browser choice on a request card whose browser was
 * gone, in the crewmate's words (docs/task-browser.md, "Asking for help"):
 * what the click could not do, and how to ask anew. It never names the
 * action, so a saved sign-in the host offered on the card stays unnamed.
 */
/** What the Firstmate hears when the captain's setup-card confirmation could not add the project. */
export const SETUP_CARD_FAILED_WORDS = "it could not be added";

function renderProjectSetupRow(row: ProjectSetupRowOutcome): string {
  // i18n-exempt: wake served to the first mate, not shown to a person
  switch (row.outcome) {
    case "added":
      // i18n-exempt: wake served to the first mate, not shown to a person
      return `- ${row.name}: added (repo_id ${row.repoId}): ${row.settings}.${row.reason ? ` ${row.reason}` : ""}`;
    case "already":
      // i18n-exempt: wake served to the first mate, not shown to a person
      return `- ${row.name}: already on the list (repo_id ${row.repoId}), so nothing changed.`;
    case "not-ticked":
      // i18n-exempt: wake served to the first mate, not shown to a person
      return `- ${row.name}: not ticked, so not added.`;
    case "failed":
      // i18n-exempt: wake served to the first mate, not shown to a person
      return `- ${row.name}: ${SETUP_CARD_FAILED_WORDS}: ${row.reason}. Nothing was added.`;
  }
}

function renderProjectSetup(facts: Extract<WakeFacts, { kind: "project-setup" }>): string {
  if (facts.outcome === "batch") {
    const anyReady = facts.rows.some((row) => row.outcome === "added" || row.outcome === "already");
    const lines = [
      // i18n-exempt: wake served to the first mate, not shown to a person
      "[fm-op] the captain answered the batch setup card:",
      ...facts.rows.map(renderProjectSetupRow),
    ];
    if (facts.work && anyReady) {
      // i18n-exempt: wake served to the first mate, not shown to a person
      lines.push(`The card said you start this once they are added: ${facts.work}. Start it now.`);
    }
    return lines.join("\n");
  }
  const work = facts.work ? ` The card said you start this once it is added: ${facts.work}` : "";
  switch (facts.outcome) {
    case "added":
      return `[fm-op] the captain added ${facts.name} (repo_id ${facts.repoId ?? "unknown"}) on its setup card${facts.settings ? `: ${facts.settings}` : ""}.${facts.reason ? ` ${facts.reason}` : ""}${work ? `${work}. Start it now.` : ""}`;
    case "already":
      return `[fm-op] ${facts.name} (repo_id ${facts.repoId ?? "unknown"}) was already on the captain's list when they confirmed its setup card, so nothing changed.${work ? `${work}. Start it now.` : ""}`;
    case "not-now":
      return facts.names && facts.names.length > 1
        ? // i18n-exempt: wake served to the first mate, not shown to a person
          `[fm-op] the captain did not add ${facts.names.join(", ")}: they chose Not now on the batch setup card, or closed it. Nothing was added, so do not start work that needs them; ask again only if they do.`
        : `[fm-op] the captain did not add ${facts.name}: they chose Not now on its setup card, or closed it. Nothing was added, so do not start work that needs it; ask again only if they do.`;
    case "failed":
      return `[fm-op] the captain confirmed the setup card for ${facts.name}, and ${SETUP_CARD_FAILED_WORDS}: ${facts.reason ?? "no reason was given"}. Nothing was added.`;
  }
}

/** How an add the captain started from the first mate's card ended, as the first mate hears it once. */
function renderDeviceAdd(facts: Extract<WakeFacts, { kind: "device-add" }>): string {
  const said = facts.lines.map((line) => `"${line}"`).join(" ");
  if (facts.outcome === "added")
    // i18n-exempt: a wake served to the first mate, never shown to a person
    return `[fm-op] the captain chose on your card to add the ${COMPUTER.one} at ${facts.address}, and it is on the list now as ${facts.name ?? facts.address} (device id ${facts.deviceId ?? "unknown"}).${said ? ` The app finished with: ${said}` : ""} Tell the captain it was added, with anything those words say is still to do, and offer the next step toward what they asked it for, such as moving you there when they want you to live on it.`;
  return `[fm-op] the captain chose on your card to add the ${COMPUTER.one} at ${facts.address}, and it was not added. The app said: ${said} Tell the captain in full what happened and what it says to do, and offer the next step on one card: what those words say to try, or another way to add it.`;
}

/** How Run in Terminal ended without completing the step, as the first mate hears it once. */
function renderTerminalStep(facts: Extract<WakeFacts, { kind: "terminal-step" }>): string {
  const lead = `[fm-op] the captain pressed Run in Terminal on step "${facts.card.title}" (${facts.task.key}, card ${facts.card.id}) on ${facts.computer}`;
  // i18n-exempt: a wake served to the first mate, never shown to a person
  const how =
    facts.exit !== undefined
      ? `, and the command exited with status ${facts.exit}.${facts.output ? "" : " It printed nothing."}`
      : `, and nothing ran: ${facts.refused === "folder-missing" ? "its folder is not on that computer" : facts.refused === "folder-version" ? `its folder is at ${facts.head || "an unreadable version"}, not the step's version` : "its folder has uncommitted edits"}.`;
  // i18n-exempt: a wake served to the first mate, never shown to a person
  const next = ` The step is offered again, as It failed is. Answer on that card: find out why, and correct the step or offer the captain what to do next.`;
  if (facts.exit === undefined || !facts.output) return `${lead}${how}${next}`;
  // A fence longer than any run of backticks in the output keeps the output inside it.
  const fence = "`".repeat(
    Math.max(3, ...[...facts.output.matchAll(/`+/g)].map((run) => run[0].length + 1)),
  );
  // i18n-exempt: a wake served to the first mate, never shown to a person
  return `${lead}${how}${next}\nThe end of its output:\n${fence}\n${facts.output}\n${fence}`;
}

/** How the standing yes's own send ended, in the wake's words. */
function standingSendWords(sent: WriteAskOutcome): string {
  // i18n-exempt: served to the first mate
  if (sent.kind === "answered")
    return `sent the task's write, which where the project lives answered ${sent.status}`;
  // i18n-exempt: served to the first mate
  if (sent.kind === "unknown")
    return `sent the task's write, whose outcome is unknown (${sent.why})`;
  // i18n-exempt: served to the first mate
  if (sent.kind === "refused")
    return `asked to send the task's write, which was not sent (${sent.why})`;
  // i18n-exempt: served to the first mate
  return "sent the task's write";
}

/**
 * What the first mate does with a standing yes (docs/forge.md, "A yes that
 * still stands"): keep the card's words as the project's direction, heard
 * from the card, so a later write they cover names it as its allowance.
 */
function standingText(facts: Extract<WakeFacts, { kind: "card-choice" }>): string {
  if (!facts.standing || !facts.card.id) return "";
  // i18n-exempt: served to the first mate
  return ` The captain's click ${standingSendWords(facts.standing.sent)} and asked to make that yes standing for project ${facts.standing.project.name} (${facts.standing.project.id}), in the words the card showed: "${facts.standing.covers}". Keep them now as one of that project's directions: app_change direction, op add, scope ${facts.standing.project.id}, those words as text, from ${facts.card.id}. Revise a direction of that project that already says the same instead of adding a second.`;
}

/**
 * An answer task the app's own choice closed: the setting is the captain's
 * grant, so the choice authorizes what their click would, and the record
 * and every word keep it the app's.
 */
// i18n-exempt: a wake served to the first mate, never shown to a person
export const AUTOMATIC_ANSWER_WORDS =
  "The app made this choice automatically under the Decision cards setting named in automatic; the user did not pick it. Their setting authorizes it as their click would; never say they chose it.";

/**
 * The app's choice on a crewmate's card under a Decision cards setting: its
 * crewmate hears it was the app's, never the user's, and that a reply may
 * still change course.
 */
function renderAutomaticChoice(
  facts: Extract<WakeFacts, { kind: "card-choice" }>,
  mark: AutomaticChoiceMark,
): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  const where = mark.source === "task" ? "this task's" : "its project's";
  // i18n-exempt: served to the crewmate, never shown to a person
  return `Card "${facts.card.title}": the app chose "${facts.choice.label}" (${facts.choice.id}) automatically under ${where} Decision cards setting, with every recommended answer; the user did not pick it. A note tells the user what was chosen, and the user may reply to change course: carry on with this choice until they do.${answersText(facts.choice, "host")}`;
}

function renderBrowserGone(facts: Extract<WakeFacts, { kind: "card-choice" }>): string {
  const ended = facts.browserGone === "quit" ? "stopped when Infinitary quit" : "had stopped";
  return `${BROWSER_GONE_OPENING} "${facts.card.title}", but the browser that card named ${ended}, so the captain got no page and nothing the card asked for was done there. Nothing from that browser was kept, and any browser you have now is a newer one. If you still need the captain on the page, open the site again with ${browserCommand("open <url>")} and ask again on a new card with browser_handoff. If the card was about something whose outcome is unknown, such as a payment the site never confirmed, it still is: never submit, reload or resend it, and check where the site lists it, such as its bookings, before you ask. ${UNKNOWN_OUTCOME_WORDS}${answersText(facts.choice, facts.source)}`;
}

/** The name the answer-missing wake goes out once for: the message, so one retry ever. */
export function answerRepairOnce(askId: string): string {
  return `answer-repair:${askId}`;
}

/** The answer-delivery check's one retry for a captain message nothing took effect after. */
export function answerMissingWake(
  facts: Omit<Extract<WakeFacts, { kind: "answer-missing" }>, "kind">,
): TypedWake {
  return {
    facts: { kind: "answer-missing", ...facts },
    once: answerRepairOnce(facts.askId),
  };
}

/** The name the taken-back wake goes out once for: the message, so one undo ever. */
export function takenBackOnce(askId: string): string {
  return `taken-back:${askId}`;
}

type TakenBackFacts = Omit<Extract<WakeFacts, { kind: "taken-back" }>, "kind">;

/** The live steer telling the turn that holds a taken-back message to stop acting on it. */
export function takenBackHeldWake(facts: Omit<TakenBackFacts, "stage">): TypedWake {
  return { facts: { kind: "taken-back", stage: "held", ...facts } };
}

/** The one wake after a taken-back message's turn, asking the first mate to undo what it caused. */
export function takenBackWake(facts: Omit<TakenBackFacts, "stage">): TypedWake & { once: string } {
  return {
    facts: { kind: "taken-back", stage: "ended", ...facts },
    once: takenBackOnce(facts.askId),
  };
}

/** How the taken-back wake opens; a scripted stand-in recognizes it by this. */
// i18n-exempt: a wake served to the first mate, never shown to a person
export const TAKEN_BACK_OPENING = "The captain took back their message";

/** How the taken-back wake introduces the message that replaced it. */
// i18n-exempt: a wake served to the first mate, never shown to a person
export const TAKEN_BACK_REPLACED = "They replaced it with a new message:";

// i18n-exempt: a wake served to the first mate, never shown to a person
function causedItem(item: TakenBackFacts["caused"][number]): string {
  // i18n-exempt: a wake served to the first mate, never shown to a person
  if (item.task)
    return `${item.tool} on task ${item.task.id} (${item.task.key}) "${item.task.title}"`;
  return item.ref ? `${item.tool} (${item.ref})` : item.tool;
}

// i18n-exempt: a wake served to the first mate, never shown to a person
function renderTakenBack(facts: Extract<WakeFacts, { kind: "taken-back" }>): string {
  // i18n-exempt: a wake served to the first mate, never shown to a person
  const which = `${TAKEN_BACK_OPENING} ${facts.askId}, sent ${facts.sentAt}. Their words, verbatim: "${facts.excerpt}".`;
  // i18n-exempt: a wake served to the first mate, never shown to a person
  const replaced = facts.replacement
    ? ` ${TAKEN_BACK_REPLACED} "${facts.replacement}". That message is their request now: keep what it still asks for.`
    : "";
  if (facts.stage === "held") {
    // i18n-exempt: a wake served to the first mate, never shown to a person
    return `[fm-op] ${which}${replaced} Do not carry out what it asked, and finish this turn without it: every call for it is refused from now on, including one that names no message. Work for another message names that message's ask_id. Once this turn ends, the app lists what it already caused for you to undo.`;
  }
  // i18n-exempt: a wake served to the first mate, never shown to a person
  const caused =
    facts.caused.length > 0
      ? ` What it already caused: ${facts.caused.map(causedItem).join("; ")}. Undo each that came only from this message: drop a task it filed, stop a crewmate it started and keep its work, close a card it raised, tell a crewmate it steered to ignore those words, cancel a schedule it made, and retire knowledge or a direction it recorded. Set ask_id to "" on each of these calls.`
      : " The app recorded nothing it caused.";
  // i18n-exempt: a wake served to the first mate, never shown to a person
  return `[fm-op] ${which} Do not carry out what it asked.${caused}${replaced} Close with one line for the captain saying what you undid and what you cannot undo, such as a message already sent elsewhere or a merge already made.`;
}

/**
 * What a thread reply's steer adds while the captain holds the browser the
 * request card asked about (docs/task-browser.md, "Asking for help").
 */
export const THREAD_BROWSER_HELD =
  "The captain has control of your browser and wrote this from beside its page, where your card stays docked. You cannot see the page or use the browser until they return control: answer from what you know, and revise the card under the same id when the steps or values on it should change.";

export const THREAD_APP_CARD_PREAMBLE = appCardThreadPreamble(THIS_CARD_RELAY);

/**
 * What a thread reply's steer adds when the card had already ended: the
 * captain still reads its thread, so the answer goes there, never on the
 * card shown again.
 */
export function threadEndedCard(messageId: number | undefined): string {
  const named = messageId !== undefined ? ` ${messageId}` : "";
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `This card had already ended when the captain wrote, so it takes no revision, and ${appTool("emit_card")} under its id would show it to them again. Answer in its thread with ${appTool("reply")} on this card_id naming answers_message${named}: the line answers them, dated after the card ended. Anything new they must decide goes on a new card of its own.`;
}

/** The line after which a captain's message to a crewmate carries their words, then what rode them. */
export const CAPTAIN_WORDS_HEAD = "The captain's words, verbatim:";

export function threadReplyLead(facts: Extract<WakeFacts, { kind: "thread-reply" }>): string {
  return [
    facts.appCard ? THREAD_APP_CARD_PREAMBLE : threadSteerPreamble(),
    ...(facts.browserHeld ? [THREAD_BROWSER_HELD] : []),
    ...(facts.ended ? [threadEndedCard(facts.card.messageId)] : []),
    `Card "${facts.card.title}" (${facts.card.id}).${facts.card.messageId !== undefined ? ` This is the captain's message ${facts.card.messageId}${facts.card.lifecycle ? ` in lifecycle ${facts.card.lifecycle}` : ""}; a line on this card answers it only when it names it in answers_message.` : ""}${fromText(facts.from, "wrote it")}`,
    CAPTAIN_WORDS_HEAD,
  ].join("\n");
}

/**
 * What the captain sent from the Crewmate tab's box, as the crewmate reads it: his words, then
 * the notes on the task's running page that left with them. Notes need no words beside them.
 */
export function crewmateTabLine(facts: { words: string; notes?: CardNote[] }): string {
  return [...(facts.words ? [facts.words] : []), ...pointedAtLines(facts.notes ?? [])].join("\n");
}

export const CREWMATE_TAB_STEER_LEAD = [
  "The captain typed this to you in your task's Crewmate tab, where they read your session as you work.",
  "Treat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.",
  "Putting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.",
  standingWordsRelay("the Crewmate tab"),
  CAPTAIN_WORDS_HEAD,
].join("\n");

/**
 * The first line of each message that carries the captain's words to a crewmate: from the
 * Crewmate tab, or under a card of theirs or of the app's. A prompt that opens with a brief has
 * the brief end before any of them, and their files after.
 */
export const CAPTAIN_MESSAGE_OPENINGS: readonly string[] = [
  CREWMATE_TAB_STEER_LEAD,
  threadSteerPreamble(),
  THREAD_APP_CARD_PREAMBLE,
].map((lead) => lead.split("\n")[0] ?? lead);

/** How the answer-delivery retry's wake opens; a scripted stand-in recognizes the retry by it. */
export const ANSWER_MISSING_OPENING = "Nothing took effect after the captain's message";

function renderAnswerMissing(facts: Extract<WakeFacts, { kind: "answer-missing" }>): string {
  const about = facts.aboutCard
    ? ` It was ${facts.aboutCard.messageId !== undefined ? `the captain's message ${facts.aboutCard.messageId}, ` : ""}a reply under your card "${facts.aboutCard.title}" (${facts.aboutCard.id}).`
    : facts.filedOn
      ? ` It was filed on task ${facts.filedOn.id} "${facts.filedOn.title}".`
      : "";
  const refused = facts.refusal
    ? facts.refusal === "crewmate-owns"
      ? ` Your card was refused because ${facts.ownedBy ? `the crewmate's card ${facts.ownedBy}` : "the crewmate's card"} is already on screen for that work: write on it with emit_card and its id.`
      : " Your card was refused."
    : "";
  if (facts.workEnded?.length) {
    const work = facts.workEnded.map((task) => `${task.id} "${task.title}"`).join(", ");
    return `[fm-op] ${ANSWER_MISSING_ENDED_OPENING}: ${work}, so they have no answer yet. Their words, verbatim: "${facts.excerpt}".${about} Show them the answer the work found now with emit_card and answering true, from its record. If another task took the work over, link it as the replacement with link_tasks instead. Starting, steering, stopping or closing work and changing settings are refused this turn.`;
  }
  // Under a card, its thread is the one place for the answer (INF-5202):
  // a wake naming two places had the first mate answer in both. A refused
  // card already names where its answer goes.
  const answer =
    facts.aboutCard && !facts.refusal
      ? ` Answer it once, in that card's thread: emit_card with id ${facts.aboutCard.id}, reply and answers_message ${facts.aboutCard.messageId ?? "naming their message"}. Change the card itself only when the answer changes what it says. A reaction may stand in only when the message asks for nothing.`
      : " Show them the answer now with emit_card and answering true, or answer in the card's thread; a reaction may stand in only when the message asks for nothing.";
  return `[fm-op] ${ANSWER_MISSING_OPENING}, so they have no answer yet. Their words, verbatim: "${facts.excerpt}".${about}${refused}${answer} Starting, steering, stopping or closing work and changing settings are refused this turn.`;
}

export const ANSWER_MISSING_ENDED_OPENING =
  "The work for the captain's message ended with no card that answers it";

/**
 * Where the captain's choice or reply came from (docs/devices.md, "Where
 * the captain is"): the computer or phone whose window they used, which is
 * where they are, whatever the card's words said.
 */
function fromText(from: string | undefined, did: string): string {
  return from ? ` The captain ${did} in their window on ${from}.` : "";
}

/** A frame action's value, as the choice's author reads it. */
function valueText(choice: WakeChoice): string {
  return choice.value !== undefined ? `\nCard action value (JSON): ${choice.value}` : "";
}

/** The answers a footer click carried, as the card's author reads them. */
function answersText(choice: WakeChoice, source?: "chrome" | "frame" | "host"): string {
  if (!choice.answers?.length) return "";
  const who =
    source === "frame"
      ? "The script submitted answers"
      : source === "host"
        ? // i18n-exempt: served to the crewmate, never shown to a person
          "The recommended answers the app took"
        : "The user's answers";
  return `\n${who} to the card's questions:\n${cardAnswerLines(choice.answers).join("\n")}`;
}

/**
 * The part of a card button's click the app could not carry out: the rigor
 * the button sets, or the review it starts once that rigor is recorded.
 */
export type CardActionUndone = "set-rigor" | "start-review";

const CARD_ACTION_UNDONE_WORDS: Record<CardActionUndone, string> = {
  "set-rigor": "record the rigor the button sets, so the task's rigor and review are unchanged",
  "start-review":
    "start the review the button asks for; the task's new rigor is recorded, and no review of it is open",
};

/** Marks a reader card's own words with the card's saved fence; others pass as written. */
function readerCardWords(cardId: string, reader: true | undefined): (words: string) => string {
  return (words) => (reader ? readerSavedLine(`card:${cardId}`, words) : words);
}

export const CAPTAIN_WORDS: KindWords<CaptainFacts> = {
  "card-action-undone": (facts) => {
    const words = readerCardWords(facts.card.id, facts.readerCard);
    // A task gone from the record is named by its card's title, which the reader wrote.
    const task = facts.task.title === facts.card.title ? words(facts.task.title) : facts.task.title;
    return withReaderDataReminder(
      `[fm-op] The captain pressed "${words(facts.label)}" on card "${words(facts.card.title)}" (${facts.card.id}) for task ${facts.task.key} "${task}", and the app could not ${CARD_ACTION_UNDONE_WORDS[facts.undone]}. The reason: ${facts.reason.trim()} Carry out what the captain's click asked for with your own tools, or tell the captain on a card what stops it.`,
    );
  },
  "validation-question-stale": (facts) =>
    facts.firstmateCard
      ? // i18n-exempt: a wake served to the crewmate's model, never shown to a person
        `The captain tried to accept your gaps on the first mate's card ${facts.card}, but nothing was approved: ${facts.reason} Its unusable actions were removed. Record a fresh gap request for the current gap and ask about it on your own card.`
      : `The captain tried to answer validation question ${facts.card}, but nothing was approved: ${facts.reason} Its unusable actions were removed. Record a fresh request with a new identity and revise that same card for the current facts; do not repeat an unknown effect.`,
  "validation-gaps-decided": (facts) =>
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    `The captain answered your gap requests on the first mate's card ${facts.card}. Accepted without live proof: ${facts.accepted.join(", ") || "none"}. Still held: ${facts.held.join(", ") || "none"}. An accepted gap stays accepted on every later version until its check runs and fails or leaves the list of checks, so ask about it on no card again.`,
  "answer-closed": (facts) => {
    const words = readerCardWords(facts.handoff.card.id, facts.readerCard);
    return withReaderDataReminder(
      `[fm-op] ${JSON.stringify({
        ...facts.handoff,
        card: { ...facts.handoff.card, title: words(facts.handoff.card.title) },
        choice: { ...facts.handoff.choice, label: words(facts.handoff.choice.label) },
        ...(facts.handoff.settled
          ? {
              settled: {
                ...facts.handoff.settled,
                crewmate: words(facts.handoff.settled.crewmate),
              },
            }
          : {}),
        read: {
          tool: "tasks",
          arguments: { key: facts.handoff.task.key || facts.handoff.task.id },
        },
        next: `This receipt is not the plan. For any choice that files, starts or saves work, use read to recover the full report, closing offer and submitted answers before acting. Judge the choice by meaning, not its label: ${APPROVE_AND_BUILD}, ${START_THE_NEXT_STEP} and ${SAVE_AND_DEFER} are examples, not an allowlist. Routine acknowledgements and choices that abandon work (for example, ${ABANDON}) need no read. Follow HANDOFF and the plans guide: reuse an existing successor for authorized work, save deferred work unstarted, and keep design-only and later gates.${facts.handoff.automatic ? ` ${AUTOMATIC_ANSWER_WORDS}` : ""}`,
      })}${carriedText(facts.carried, "firstmate")}`,
    );
  },
  "card-choice": (facts) => {
    // The app's Decline (INF-3108) is the captain's no to every choice.
    const declined = facts.choice.id === DECLINE_ACTION_ID ? ` ${DECLINE_WORDS}` : "";
    if (facts.to === "firstmate") {
      const about = `card "${facts.card.title}"${facts.card.id ? ` (${facts.card.id})` : ""}${facts.card.taskId ? ` on task ${facts.card.taskId}` : ""}`;
      return facts.source === "frame"
        ? `[fm-op] a script chose "${facts.choice.label}" (${facts.choice.id}) on ${about}.${valueText(facts.choice)}${answersText(facts.choice, facts.source)}`
        : `[user]\n${facts.choice.label}\nChoice on ${about}${facts.through ? `, ${FROM_THE_COMMAND}` : ""}.${declined}${declinedStepText(facts.declinedStep)}${facts.carriedOut ? ` ${CARRIED_OUT_WORDS}` : ""}${standingText(facts)}${valueText(facts.choice)}${answersText(facts.choice)}${carriedText(facts.choice.carried, "firstmate")}`;
    }
    if (facts.browserGone) return renderBrowserGone(facts);
    if (facts.automatic) return renderAutomaticChoice(facts, facts.automatic);
    return `Card "${facts.card.title}": ${facts.source === "frame" ? "a script" : "the user"} chose "${facts.choice.label}" (${facts.choice.id}).${fromText(facts.from, "chose it")}${declined}${facts.carriedOut ? ` ${CARRIED_OUT_ASKER_WORDS}` : ""}${valueText(facts.choice)}${answersText(facts.choice, facts.source)}${carriedText(facts.choice.carried)}`;
  },
  "card-closed": (facts) =>
    facts.duplicateOf
      ? `${CARD_CLOSED_STEER_PREFIX}"${facts.card.title}" (${facts.card.id}) as a duplicate of "${facts.duplicateOf.title}" (${facts.duplicateOf.id}), without choosing.`
      : facts.read
        ? `${NOTE_GOT_IT_STEER_PREFIX}"${facts.card.title}" (${facts.card.id}). ${ordinaryNoteReadGuidance()}`
        : `${CARD_CLOSED_STEER_PREFIX}"${facts.card.title}" (${facts.card.id}) without choosing.`,
  "project-change": (facts) =>
    `The captain answered the app’s project change card “${facts.title}”: ${facts.outcome}.${facts.reason ? ` ${facts.reason}` : ""} Read the current project values before starting work. This is an outcome, not permission for another change.`,
  "project-setup": (facts) => renderProjectSetup(facts),
  "forge-sign-in": (facts) =>
    // i18n-exempt: a wake served to the first mate, never shown to a person
    `[fm-op] the captain finished signing in to ${facts.name} (${facts.host}) after choosing ${facts.actionLabel} on card "${facts.card.title}" (${facts.card.id}). Continue from where that card left off.`,
  "device-add": (facts) => renderDeviceAdd(facts),
  "terminal-step": (facts) => renderTerminalStep(facts),
  "crewmate-tab-line": (facts) =>
    [
      CREWMATE_TAB_STEER_LEAD,
      typedWords(crewmateTabLine(facts)),
      ...(facts.files ? [facts.files] : []),
    ].join("\n"),
  "thread-reply": (facts) =>
    [
      threadReplyLead(facts),
      typedWords(facts.words),
      ...pointedAtLines(facts.notes ?? []),
      ...(facts.files ? [facts.files] : []),
      ...(facts.answers?.length ? [REPLY_SETTINGS_HEAD, ...cardAnswerLines(facts.answers)] : []),
    ].join("\n"),
  "browser-returned": (facts) => renderBrowserReturned(facts),
  "page-unanswered": (facts) => pageUnansweredWords(facts),
  "browser-slot-free": () => browserSlotFreeWords(),
  "answer-missing": (facts) => renderAnswerMissing(facts),
  "taken-back": (facts) => renderTakenBack(facts),
};
