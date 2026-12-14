import { describe, expect, it } from "vitest";
import { SharedPass } from "./sharedPass";

/**
 * #740 (INF-10486, part listing-off-main-thread): callers that ask while a
 * process table pass runs share the next pass, and no caller receives a pass
 * that began before it asked, since a crew shell's claim must see the shell
 * that started just before it asked.
 *
 * Bounded check on the real SharedPass: every sequence of up to EVENTS
 * events, each a caller asking, the running pass ending, or the running pass
 * failing, then every pass left ending in turn.
 */
const EVENTS = 7;

/** Lets every promise reaction the last event queued run; a pass's end settles within a few. */
async function turn() {
  for (let step = 0; step < 10; step++) await Promise.resolve();
}

type Pass = { began: number };
type Event = "ask" | "end" | "fail";

async function run(sequence: readonly Event[]) {
  let clock = 0;
  const running: { began: number; end: (ok: boolean) => void }[] = [];
  let mostAtOnce = 0;
  const shared = new SharedPass<Pass>(
    () =>
      new Promise<Pass>((resolve, reject) => {
        const began = ++clock;
        const pass = {
          began,
          end: (ok: boolean) => {
            running.splice(running.indexOf(pass), 1);
            if (ok) resolve({ began });
            else reject({ began });
          },
        };
        running.push(pass);
        mostAtOnce = Math.max(mostAtOnce, running.length);
      }),
    (pass) => ({ ...pass }),
  );
  const callers: { asked: number; result?: Pass; failed?: Pass }[] = [];
  const ask = () => {
    const caller: (typeof callers)[number] = { asked: ++clock };
    callers.push(caller);
    shared.read().then(
      (result) => {
        caller.result = result;
      },
      (failed: Pass) => {
        caller.failed = failed;
      },
    );
  };
  for (const event of sequence) {
    if (event === "ask") ask();
    else running[0]?.end(event === "end");
    await turn();
  }
  for (let left = 0; running.length > 0 && left < EVENTS + 2; left++) {
    running[0]?.end(true);
    await turn();
  }
  return { callers, mostAtOnce, left: running.length };
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1))
    for (const event of ["ask", "end", "fail"] as const) yield [...head, event];
}

describe("a shared process table pass", () => {
  it(`gives no caller a pass that began before it asked, in every order of up to ${EVENTS} events`, async () => {
    let checked = 0;
    for (let length = 1; length <= EVENTS; length++) {
      for (const sequence of sequences(length)) {
        const { callers, mostAtOnce, left } = await run(sequence);
        expect(left, sequence.join(",")).toBe(0);
        expect(mostAtOnce, sequence.join(",")).toBeLessThanOrEqual(1);
        for (const caller of callers) {
          const answer = caller.result ?? caller.failed;
          expect(answer, sequence.join(",")).toBeDefined();
          expect(answer?.began, sequence.join(",")).toBeGreaterThan(caller.asked);
        }
        checked++;
      }
    }
    // 3 + 9 + ... + 3^7 orders.
    expect(checked).toBe(3279);
  });

  it("shares one pass among callers that asked while another ran, each with its own copy", async () => {
    let passes = 0;
    const ends: ((rows: number[]) => void)[] = [];
    const shared = new SharedPass<{ rows: number[] }>(
      () => {
        passes++;
        return new Promise((resolve) => ends.push((rows) => resolve({ rows })));
      },
      (pass) => ({ rows: [...pass.rows] }),
    );
    const first = shared.read();
    const second = shared.read();
    const third = shared.read();
    expect(passes).toBe(1);
    ends[0]?.([1]);
    await turn();
    expect(passes).toBe(2);
    ends[1]?.([2, 3]);
    const [a, b, c] = await Promise.all([first, second, third]);
    expect(a.rows).toEqual([1]);
    expect(b.rows).toEqual([2, 3]);
    b.rows.push(4);
    expect(c.rows).toEqual([2, 3]);
    expect(passes).toBe(2);
  });
});
