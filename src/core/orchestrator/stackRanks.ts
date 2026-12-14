import { type Card, compareStack } from "@shared/cards";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import type { TaskService } from "../tasks/taskService";
import type { EndedCards } from "./endedCards";
import { reviewedTaskOf } from "./reviewCard";
import { isRunCard, type RunCards } from "./runCards";

/**
 * The task rank of a card with no task, or one whose task the record does
 * not know: a normal task's (P2), as the heavy-run line ranks one.
 */
const NORMAL_TASK_RANK = 2;

/** What the ranks read: the task record, and the cards a run card lists in its place. */
type StackRankReader = {
  tasks: Pick<TaskService, "rankRow" | "capture" | "listedTasks">;
  /** The open cards a run card lists in its place (`RunCards.listedIn`). */
  listedIn(runCardId: string): readonly string[];
  /** An open card by id, for a run card's rows. */
  card(id: string): Pick<Card, "taskId"> | undefined;
};

/**
 * Each card's task rank, the stack's second key inside one card priority
 * (`compareStack`): the priority of the task the card asks about, 0 urgent
 * to 3 low, read from each task's row without composing its record.
 *
 * - A reviewer's Review finding card asks about its builder (`reviewedTaskOf`).
 * - A run card asks about its most urgent row's task.
 * - A first mate decision with no task asks about the most urgent task its
 *   newest emit named in `related` (`cardRelated`).
 * - A host card several tasks share, such as a Secrets use card, asks about
 *   the most urgent task it lists (`TaskService.listedTasks`).
 * - Any other card asks about its own task.
 *
 * No task, or a task the record does not know, ranks normal.
 */
function stackRanks(
  read: StackRankReader,
  cards: readonly Card[],
): (card: Pick<Card, "id">) => number {
  // The lean row reads keep the task flags' snapshot free of composed records (INF-2186).
  const rows = { get: (id: string) => read.tasks.rankRow(id) };
  const priorityOf = (taskId: string | undefined) =>
    (taskId ? rows.get(taskId)?.priority : undefined) ?? NORMAL_TASK_RANK;
  const mostUrgent = (taskIds: readonly (string | undefined)[]) =>
    taskIds.length === 0 ? NORMAL_TASK_RANK : Math.min(...taskIds.map(priorityOf));
  const rankOf = (card: Card): number => {
    if (isRunCard(card.id))
      return mostUrgent(read.listedIn(card.id).map((id) => read.card(id)?.taskId));
    const reviewed = reviewedTaskOf(card, rows);
    if (reviewed) return priorityOf(reviewed);
    if (card.author === "firstmate" && !card.taskId && card.actions.length > 0)
      return mostUrgent(read.tasks.capture.cardRelated(card.id));
    const listed = card.taskId ? [] : read.tasks.listedTasks.of(card.id);
    return listed.length > 0 ? mostUrgent(listed) : priorityOf(card.taskId);
  };
  const ranks = new Map(cards.map((card) => [card.id, rankOf(card)]));
  return (card) => ranks.get(card.id) ?? NORMAL_TASK_RANK;
}

/**
 * The stack's order, and its push when a task change moved it, such as a
 * priority change, and only then: task writes are frequent (INF-6958), so a
 * change that leaves the order as last pushed pushes nothing. It checks once
 * after the current turn's changes are in, not once per change.
 */
export class StackOrder {
  private pushed = "";
  private check: ReturnType<typeof setImmediate> | undefined;
  private readonly read: StackRankReader;
  private readonly step: StepRunner;
  private readonly unsubscribe: () => void;

  constructor(
    host: {
      tasks: StackRankReader["tasks"] & Pick<TaskService, "onChange">;
      step?: StepRunner | undefined;
    },
    /** The open cards as their authors last wrote them. */
    private readonly cards: ReadonlyMap<string, Card>,
    /** Read at each sort: the service builds them after its order. */
    private readonly service: {
      readonly runs: Pick<RunCards, "listedIn">;
      /** The ended cards the views' stack still draws. */
      readonly ended: Pick<EndedCards, "values">;
    },
    private readonly stack: {
      /** A card as the stage shows it (`CardService.stageVersion`). */
      staged(card: Card): Card;
      push(): void;
    },
  ) {
    this.read = {
      tasks: host.tasks,
      listedIn: (id) => service.runs.listedIn(id),
      card: (id) => cards.get(id),
    };
    this.step = host.step ?? unstepped;
    this.unsubscribe = host.tasks.onChange(() => this.taskChanged());
  }

  /** These cards in stack order. */
  sort<C extends Card>(cards: readonly C[]): C[] {
    const rank = stackRanks(this.read, cards);
    return [...cards].sort((a, b) => compareStack(a, b, rank));
  }

  /** The stack went out in its current order. */
  pushedNow(): void {
    this.pushed = this.orderKey();
  }

  private taskChanged(): void {
    if (this.check) return;
    this.check = setImmediate(() =>
      this.step("card-order", () => {
        this.check = undefined;
        if (this.orderKey() !== this.pushed) this.stack.push();
      }),
    );
  }

  private orderKey(): string {
    const open = [...this.cards.values()].map((card) => this.stack.staged(card));
    return this.sort([...open, ...this.service.ended.values()])
      .map((card) => card.id)
      .join("\n");
  }

  dispose(): void {
    this.unsubscribe();
    if (this.check) clearImmediate(this.check);
    this.check = undefined;
  }
}
