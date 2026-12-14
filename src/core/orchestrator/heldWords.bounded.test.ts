/**
 * The rule the honest retry's held words keep (issue #703; docs/inbox.md,
 * "The honest retry"): through any order of provider failures, clean turns,
 * context-limit renewals, conversations replaced between turns, new rows and
 * prompts the session did or did not read, a crewmate's conversation receives
 * each lane row's words at most once, and every row a turn carries reaches
 * the conversation it goes to, as its words or as words that conversation
 * already holds. A bounded check run on the real `HeldWords`, driven the way
 * `CrewTurns.runTurn` and `endTurn` use it. A turn carries every due row, and
 * each row's own backoff after a failure (`next_attempt_at`) can leave a row
 * off a turn: only the newest row, or only the older ones.
 */
import { expect, it } from "vitest";
import { HeldWords } from "./heldWords";

type Step = {
  /** A new row arrives on the lane before the turn. */
  arrive: boolean;
  /** The conversation is replaced between turns (a restart, a move to another model). */
  replaced: boolean;
  /** The session reads the turn's prompt (`input_read`) before it ends. */
  read: boolean;
  end: "failed" | "clean" | "context-limit";
  /** Which pending rows are due and ride the turn. */
  carry: "all" | "newest" | "older";
};

const kinds = (carries: readonly Step["carry"][]): Step[] => {
  const steps: Step[] = [];
  for (const arrive of [false, true])
    for (const replaced of [false, true])
      for (const read of [false, true])
        for (const end of ["failed", "clean", "context-limit"] as const)
          for (const carry of carries) steps.push({ arrive, replaced, read, end, carry });
  return steps;
};

function* orders(depth: number, steps: readonly Step[]): Generator<Step[]> {
  if (depth === 0) {
    yield [];
    return;
  }
  for (const rest of orders(depth - 1, steps)) for (const step of steps) yield [...rest, step];
}

function carriedOf(pending: ReadonlySet<number>, carry: Step["carry"]): number[] {
  const rows = [...pending];
  if (rows.length < 2 || carry === "all") return rows;
  return carry === "newest" ? rows.slice(-1) : rows.slice(0, -1);
}

/** The first broken promise in one order of turns, or undefined. */
function play(order: readonly Step[]): string | undefined {
  const held = new HeldWords();
  const task = "task-1";
  let conversation = 1;
  let nextRow = 1;
  // The brief is the lane's first row.
  const pending = new Set<number>([nextRow++]);
  /** Each conversation's rows whose words it received. */
  const received = new Map<number, number[]>();
  for (const [turn, step] of order.entries()) {
    if (step.arrive) pending.add(nextRow++);
    if (step.replaced) conversation += 1;
    const carried = carriedOf(pending, step.carry);
    if (carried.length === 0) continue;
    const holds = held.of(task, String(conversation));
    const sent = carried.filter((row) => !holds.has(row));
    const hasWords = received.get(conversation) ?? [];
    for (const row of carried)
      if (!sent.includes(row) && !hasWords.includes(row))
        return `turn ${turn}: row ${row} left out of conversation ${conversation}, which never received it`;
    if (step.read) {
      for (const row of sent)
        if (hasWords.includes(row))
          return `turn ${turn}: row ${row} sent a second time into conversation ${conversation}`;
      received.set(conversation, [...hasWords, ...sent]);
    }
    if (step.end === "failed") {
      held.afterFailure(task, String(conversation), carried, new Set(step.read ? carried : []));
    } else {
      held.release(task, carried);
      if (step.end === "clean") for (const row of carried) pending.delete(row);
      else conversation += 1;
    }
  }
  return undefined;
}

function checkEvery(turns: number, steps: readonly Step[]): void {
  let cases = 0;
  for (const order of orders(turns, steps)) {
    cases += 1;
    const broken = play(order);
    if (broken) expect.fail(`${broken} in ${JSON.stringify(order)}`);
  }
  expect(cases).toBe(steps.length ** turns);
}

it("never sends a row twice into one conversation, nor leaves out one it lacks, in any order of four turns that carry every row", () => {
  checkEvery(4, kinds(["all"]));
});

it("keeps the same promise in any order of three turns when a row's own backoff leaves it off a turn", () => {
  checkEvery(3, kinds(["all", "newest", "older"]));
});
