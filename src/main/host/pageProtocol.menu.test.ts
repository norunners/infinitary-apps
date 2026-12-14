import type { HostBrowserInput, HostBrowserInputAnswer, HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * The task browser's right click (docs/task-browser.md, "Copy"): a right
 * click the page leaves to the browser answers `menu`, and the view opens the
 * window's own Copy, Paste and Select All. The captain's words: "currently i
 * can't copy some text from within a task browser to my desktop"; INF-7386
 * found a right click showed no menu, and INF-8565 found the menu missing on
 * Linux once the page's report of the right click came after the release's
 * answer.
 *
 * The rule, checked in every order the engine may run and deliver things in:
 * a right click's release answers `menu` exactly when the page left that
 * click's menu to the browser. The engine is a stand-in that keeps only what
 * Chromium keeps: the page runs inputs in the order they came and protocol
 * commands in the order they came, in any interleaving of the two; what the
 * page tells and answers on its protocol channel arrives in the order the page
 * sent it; and an input's answer, which the browser sends once the page ran
 * that input, arrives in input order, anywhere among the channel's messages.
 * A probe of Electron's engine under load saw both of the orders the old
 * answer missed the menu in: a command sent beside the right click answered
 * before the page's report of it, and both of the click's input answers
 * ahead of that report.
 */

type Sent = { method: string; params: Record<string, unknown>; answer: () => void };

/** Where the page fires `contextmenu`: at the press on Linux and the Mac, at the release on Windows. */
type MenuAt = "mousePressed" | "mouseReleased";

type Scenario = {
  menuAt: MenuAt;
  /** For each right click in turn, whether the page leaves its menu to the browser. */
  leaves: boolean[];
};

type Run = {
  /** Each right click's release answer, or none when it never answered. */
  answers: (HostBrowserInputAnswer | undefined)[];
  /** How many moves the engine could make at each step. */
  widths: number[];
  /** The moves the engine made, which a wrong answer names. */
  steps: string[];
};

const right = (type: "down" | "up"): HostBrowserInput => ({
  kind: "pointer",
  type,
  x: 200,
  y: 85,
  button: "right",
  clickCount: 1,
  modifiers: 0,
});

/**
 * Every promise chain the last move started runs to its next wait on the
 * engine. The input waits on the engine only through promises, so turns of
 * the microtask queue reach that wait, far sooner than a turn of the event
 * loop at every step: the turns stop once `progress` held still for 20.
 */
async function settle(progress: () => number): Promise<void> {
  let last = progress();
  for (let still = 0; still < 20; ) {
    await Promise.resolve();
    const now = progress();
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * The captain's right clicks, one after another as a person makes them,
 * the next once the last one's release answered, with the engine making the
 * move `choices` names at each step, and its first move past them.
 */
async function run(scenario: Scenario, choices: number[]): Promise<Run> {
  const inputs: Sent[] = [];
  const commands: Sent[] = [];
  const channel: { name: string; deliver: () => void }[] = [];
  const acks: { name: string; deliver: () => void }[] = [];
  let menuEvents = 0;
  let sends = 0;
  let answered = 0;
  const grants = new AskGrants();
  // The captain holds the browser, so each press first lets the site write the clipboard.
  grants.holdWrites();
  const shared: ProtocolPage = {
    sendTo: <T>(method: string, params: Record<string, unknown> = {}) =>
      new Promise<T>((resolve) => {
        sends += 1;
        const sent = { method, params, answer: () => resolve({} as T) };
        (method.startsWith("Input.") ? inputs : commands).push(sent);
      }),
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants,
    alive: () => true,
    url: () => "https://notes.example/",
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
  };
  const state = protocolState(shared, { width: 800, height: 600 });
  const page = protocolCommands(shared, state);
  const answers: (HostBrowserInputAnswer | undefined)[] = scenario.leaves.map(() => undefined);
  void (async () => {
    for (let click = 0; click < scenario.leaves.length; click += 1) {
      void page.input(right("down"));
      answers[click] = await page.input(right("up"));
      answered += 1;
    }
  })();

  const moves = (): { name: string; make: () => void }[] => {
    const found: { name: string; make: () => void }[] = [];
    const input = inputs[0];
    if (input) {
      found.push({
        name: `page runs ${String(input.params.type)}`,
        make: () => {
          inputs.shift();
          if (input.params.type === scenario.menuAt) {
            const leaves = scenario.leaves[menuEvents] === true;
            menuEvents += 1;
            if (leaves) {
              channel.push({
                name: "page tells menu",
                deliver: () =>
                  protocolMessage(shared, state, "Runtime.bindingCalled", {
                    name: state.pickerBinding,
                    payload: "menu",
                  }),
              });
            }
          }
          acks.push({ name: `${String(input.params.type)} answered`, deliver: input.answer });
        },
      });
    }
    const command = commands[0];
    if (command) {
      found.push({
        name: `page runs ${command.method}`,
        make: () => {
          commands.shift();
          channel.push({ name: `${command.method} answered`, deliver: command.answer });
        },
      });
    }
    for (const [queue, kind] of [
      [channel, "channel"],
      [acks, "input answer"],
    ] as const) {
      const head = queue[0];
      if (head) {
        found.push({
          name: `${kind}: ${head.name}`,
          make: () => {
            queue.shift();
            head.deliver();
          },
        });
      }
    }
    return found;
  };

  const widths: number[] = [];
  const steps: string[] = [];
  for (;;) {
    await settle(() => sends + answered);
    const now = moves();
    if (now.length === 0) break;
    const move = now[choices[widths.length] ?? 0];
    if (!move) throw new Error("A choice past the moves the engine had");
    widths.push(now.length);
    steps.push(move.name);
    move.make();
  }
  return { answers, widths, steps };
}

/**
 * The first order of the engine's moves in which a right click answers other
 * than the page left it, trying each choice at each step in turn, and how
 * many orders it tried.
 */
async function firstWrongOrder(scenario: Scenario): Promise<{ wrong?: string; orders: number }> {
  let choices: number[] = [];
  for (let orders = 1; ; orders += 1) {
    const done = await run(scenario, choices);
    const got = done.answers.map((answer) => (answer ? answer.menu === true : "never answered"));
    if (JSON.stringify(got) !== JSON.stringify(scenario.leaves)) {
      return { wrong: `answered ${JSON.stringify(got)}: ${done.steps.join(" > ")}`, orders };
    }
    const taken = done.widths.map((_, at) => choices[at] ?? 0);
    let at = taken.length - 1;
    while (at >= 0 && (taken[at] ?? 0) + 1 >= (done.widths[at] ?? 0)) at -= 1;
    if (at < 0) return { orders };
    choices = [...taken.slice(0, at), (taken[at] ?? 0) + 1];
  }
}

const SCENARIOS: Scenario[] = (["mousePressed", "mouseReleased"] as const).flatMap((menuAt) => [
  { menuAt, leaves: [true] },
  { menuAt, leaves: [false] },
  { menuAt, leaves: [true, false] },
  { menuAt, leaves: [false, true] },
  { menuAt, leaves: [true, true] },
]);

describe("a right click on the task browser's page", () => {
  it.each(SCENARIOS)(
    "answers menu exactly when the page left it, fired at $menuAt, for clicks the page leaves $leaves, in every order",
    async (scenario) => {
      const { wrong, orders } = await firstWrongOrder(scenario);
      expect(wrong).toBeUndefined();
      // More than the one order a quiet engine takes, so the check reached the orders a busy one takes.
      expect(orders).toBeGreaterThan(1);
    },
  );
});
