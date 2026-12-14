import type {
  Card,
  CardMessage,
  CardThread,
  ChoiceCarriedRecord,
  TaskFactsPart,
} from "@shared/cards";
import type { CrewResponse } from "@shared/crewResponses";
import type { FmEvent } from "@shared/events";
import type { StepRunner } from "../freeze/passSteps";
import type { CardStore } from "../storage/cardStore";
import type { TaskService } from "../tasks/taskService";
import type { AskEnding } from "./askEnding";
import type { CardEvidence } from "./cardEvidence";
import type { CardService } from "./cardService";
import type { CardStage } from "./cardStage";
import type { ReworkVerdict } from "./reworkHold";
import type { MergeBehind, SettleFactsTarget } from "./settleCardFacts";

/** Who resolved a card: `host` is the app's own choice under a Decision cards setting. */
export type CardActor = "captain" | "firstmate" | "crewmate" | "host";
type CardResponse = Parameters<AskEnding["captainResponded"]>[1];

/**
 * The author whose close-out releases its cards to the stage: a crewmate by
 * its task, or the Firstmate.
 */
export type CardAuthorRef = { kind: "crewmate"; taskId: string } | { kind: "firstmate" };

/**
 * What closed the author out: a crewmate's `report` or its idle (a turn
 * end, or the task ending), the Firstmate's turn end, or a restart, which
 * ended every author's turn.
 */
export type CloseOut = "report" | "idle" | "turn-end" | "restart";

/** What the card stack needs from the supervisor that composes it. */
export type CardServiceHost = {
  /** The host's one clock (the ticker's). */
  now: () => number;
  /**
   * Runs the stack's broadcast and presentation check as named steps for the
   * freeze recorder (docs/freeze-recorder.md, "Work outside the pass"); absent, they only run.
   */
  step?: StepRunner;
  tasks: TaskService;
  cardStore: CardStore;
  /** A card placed, revised or gone on a task: the ladder's captain gate follows. */
  syncCaptainGate(taskId: string, now: number): void;
  /** An answer task closes on its card's resolution (Task B); whether it did. */
  closeAnsweredTask(
    card: Card,
    action: string,
    by: CardActor,
    /** What else the captain's choice carried, for the first mate's closing notice. */
    carried?: ChoiceCarriedRecord,
  ): boolean;
  /** The fact strip a settle card carries (an HTML fragment), as much of it as the card takes. */
  settleFacts(taskId: string, part: TaskFactsPart, target?: SettleFactsTarget): string | undefined;
  /** The words a settle card's merge reads now, when the host names it; undefined leaves it. */
  mergeLabel?(card: Card): string | undefined;
  /** Whether a settle card offers Merge anyway beside its merge now (INF-1137 friction 6). */
  mergeAnyway?(card: Card): boolean;
  /** Why a merge card no longer shows its task's current change (INF-4031, `CardActions.mergeBehind`). */
  mergeBehind?(card: Card): MergeBehind | null | undefined;
  /**
   * A merge card the strip's pass read behind its change (INF-4031): the
   * host redraws it at the current story or wakes its author. Called after
   * the pass, never inside the task read it runs in.
   */
  mergeFellBehind?(cardId: string, behind: MergeBehind): void;
  /**
   * Whether a story note stays off the stack until its task's merge has a
   * result (INF-2533): the task merges on its own, is open, and its change
   * has not merged. Read from typed facts, never the card's words.
   */
  holdsUntilMerge?(card: Card): boolean;
  /**
   * What keeps a reworked merge card in its close-out wait (INF-6241,
   * `reworkHold`), or undefined when it returns as every card does. Read
   * from typed facts, never the card's words.
   */
  reworkHold?(card: Card): ReworkVerdict | undefined;
  /** Read the task's change now if the read after its crewmate's turn is still owed (INF-6241). */
  readAfterTurn?(taskId: string): void;
  /**
   * The merged line a story note carries once its change's receipt says
   * merged (INF-2678); undefined while it has not, and for any other card.
   */
  mergedLine?(card: Card): string | undefined;
  /**
   * Another of the task's pull requests the record keeps that has not
   * merged, besides the one its completion offer merges (INF-2525).
   */
  otherChangeOpen?(taskId: string): boolean;
  followupNotice(taskId: string): string | undefined;
  /**
   * Whether the captain's choice on this card still waits on its author's
   * lane, not yet handed to a turn (`InboxStore.holdsUndeliveredChoice`).
   * Absent reads as heard.
   */
  choiceUnheard?(card: Card): boolean;
  broadcastCrewCounts(): void;
  broadcastEvent: (event: FmEvent) => void;
  broadcastCards: (cards: Card[]) => void;
  presentationChanged?: () => void;
  /** One card's thread, whole, after any message lands on it (phase 1). */
  broadcastThread?: (thread: CardThread) => void;
  /**
   * The captain chose an action on a card or closed it: the message it may
   * answer hears it (INF-1610, `AskEnding.captainResponded`).
   */
  captainResponded?: (card: Card, response: CardResponse, action?: string) => void;
  /**
   * A card was placed, revised or released onto the stage from its
   * close-out hold: a notice it answers may be taken back.
   */
  cardPlaced?: (card: Card) => void;
  /**
   * A crewmate's card first reached the stage: the app takes its choice when
   * a Decision cards setting allows it (`CardActions.chooseAutomatically`),
   * before any broadcast or phone push shows it. Whether it chose.
   */
  chooseAutomatically?: (card: Card) => boolean;
  /**
   * A crewmate's card on the stage was revised or came back after the
   * captain's reply: Recommend defaults' untouched picks follow its newest
   * recommendation (`CardActions.recommendAgain`).
   */
  recommendAgain?: (card: Card) => void;
  /** The app build every observation is stamped with (docs/card-evidence.md). */
  build?: string;
  /**
   * A card answer carries a correlated response (INF-2222's one writer):
   * check it names a live request, this card's lifecycle and the captain
   * message the line answers, before anything is written; then save it in
   * the same transaction as the line. Absent, a response is refused.
   */
  checkCardResponse?: (
    taskId: string,
    response: CrewResponse,
    card: { id: string; lifecycleId?: string; messageId?: number },
  ) => void;
  submitCardResponse?: (
    taskId: string,
    response: CrewResponse,
    text: string,
    line: { cardId: string; messageId: number; clarification?: true },
  ) => void;
};

/**
 * The open stack as its owners share it (`CardThreads`, `CardEmits`): the
 * cards and what the stage holds back (`CardStage`), the one evidence writer, and the
 * stack's own moves, so a write from any owner lands, places and broadcasts
 * the way every other write does.
 */
export type CardStack = {
  cards: Map<string, Card>;
  stage: CardStage;
  evidence: CardEvidence;
  shown(id: string): Card | undefined;
  snapshot(): Card[];
  addMessage: CardService["addMessage"];
  placed(card: Card): void;
  scheduleBroadcast(): void;
  broadcastSnapshot(): void;
  topPriority(floor: number): number;
  othersOpen(taskId: string, except: string | undefined): boolean;
  resolve: CardService["resolve"];
  ended: Pick<CardService["ended"], "has" | "get">;
};
