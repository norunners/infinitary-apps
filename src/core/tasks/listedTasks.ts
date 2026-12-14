import type { Card } from "@shared/cards";

/**
 * The tasks a host card with no task of its own asks about, read from its
 * owner each time it goes up: a Secrets use card several tasks share. Every
 * reader of the cards about a task counts the card for each task listed
 * here (`asksAbout`), and the card's every exit - an answer, a withdrawal,
 * a revision that lists other tasks - releases the tasks it listed, whose
 * gates are then synced, so no task keeps a stale gate or an entry here.
 */
export class ListedTasks {
  private read: (card: string) => readonly string[] = () => [];
  private readonly listed = new Map<string, readonly string[]>();

  setReader(read: (card: string) => readonly string[]): void {
    this.read = read;
  }

  /** The card's tasks now, and every task whose gate its placing touches: these and any it listed before. */
  placed(card: Card): { listed: readonly string[]; touched: string[] } {
    const before = this.listed.get(card.id) ?? [];
    const listed = card.taskId ? [] : this.read(card.id);
    if (listed.length > 0) this.listed.set(card.id, listed);
    else this.listed.delete(card.id);
    return { listed, touched: [...new Set([...before, ...listed])] };
  }

  /** The card left the stack: the tasks it listed, now listed no longer. */
  released(card: string): readonly string[] {
    const before = this.listed.get(card) ?? [];
    this.listed.delete(card);
    return before;
  }

  of(card: string): readonly string[] {
    return this.listed.get(card) ?? [];
  }
}
