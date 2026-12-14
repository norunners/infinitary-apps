import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { LocalYesRefusal } from "../policy/localYes";
import { SUPERVISOR_STEER } from "./crewRuntime";

fakeCrewTimersEachTest();

/**
 * The rule (the captain's choice on the review of INF-10846: "Hold that task
 * after Not now until you start or move it"; docs/managed-policy.md, "A yes
 * on this computer"): after the person at a computer says Not now to a
 * running task's words, nothing gives that task's words to that computer
 * again, whatever wakes or steers it, until the captain's Start; the Start
 * gives each message that waited exactly as many times as it was sent.
 *
 * A bounded check on the real host (a CrewSupervisor through the crew
 * harness): every sequence of one or two of the events that deliver a
 * task's words - its lane's sweep, the inbox sweep, the captain's steer from
 * the crewmate tab, the first mate's steer, a host wake, and an idle pass
 * with its gate sweep - each ten minutes after the last, then the captain's
 * Start. The words that must arrive are the ones the case itself sent.
 */
type Harness = ReturnType<typeof setup>;
type Event = {
  name: string;
  /** The words it gives, which the Start must hand over. */
  words?: string;
  run: (h: Harness, taskId: string) => Promise<unknown>;
};

const EVENTS: Event[] = [
  { name: "lane sweep", run: (h, id) => h.supervisor.watch.sweepTaskLane(id, Date.now()) },
  { name: "inbox sweep", run: (h) => h.supervisor.watch.sweepInbox(Date.now()) },
  {
    name: "captain's steer",
    words: "Captain: keep the dial.",
    run: (h, id) => h.supervisor.steer.steerFromCrewmateTab(id, "Captain: keep the dial."),
  },
  {
    name: "first mate's steer",
    words: "First mate: check the gauge.",
    run: (h, id) => h.supervisor.steer.steerCrewmate(id, "First mate: check the gauge."),
  },
  {
    name: "host wake",
    words: "Host: checks passed.",
    run: (h, id) => h.supervisor.steer.steerInternal(id, "Host: checks passed.", SUPERVISOR_STEER),
  },
  {
    name: "idle pass",
    run: async (h) => {
      h.supervisor.watch.reconcileIdle(Date.now());
      await h.supervisor.watch.sweepGates(Date.now());
    },
  },
];

const CASES: Event[][] = [
  ...EVENTS.map((event) => [event]),
  ...EVENTS.flatMap((first) => EVENTS.map((second) => [first, second])),
];

describe("a running task after Not now at its computer", () => {
  it.each(CASES.map((events) => [events.map((event) => event.name).join(", then "), events]))(
    "gives its words to that computer only at the captain's Start: %s",
    async (_name, events) => {
      const crewmate = fakeCrewmate();
      const h = setup(crewmate);
      const { taskId } = await h.supervisor.intake.commission({
        title: "Meter",
        intent: intentOf("go"),
      });
      await tick();
      crewmate.finishPrompt();
      await tick();

      const prompt = crewmate.prompt;
      let yes = false;
      crewmate.prompt = (text, images, order) => {
        if (yes) return prompt(text, images, order);
        crewmate.promptCalls.push(text);
        return Promise.reject(
          new LocalYesRefusal({ kind: "local-yes", state: "refused", computer: "Mac mini" }),
        );
      };
      await h.supervisor.steer.steerFromCrewmateTab(taskId, "Keep the old meter too.");
      await tick();
      expect(h.tasks.get(taskId)?.backlogSince).toEqual(expect.any(Number));
      const asked = crewmate.promptCalls.length;

      for (const event of events) {
        vi.setSystemTime(Date.now() + 10 * 60_000);
        await event.run(h, taskId);
        await tick();
      }
      expect(crewmate.promptCalls).toHaveLength(asked);
      expect(h.tasks.get(taskId)?.backlogSince).toEqual(expect.any(Number));

      // The person there now allows, and the captain's Start hands every waiting word over at once.
      yes = true;
      await h.supervisor.starts.startQueuedNow(taskId);
      await tick();
      expect(h.tasks.get(taskId)?.backlogSince).toBeNull();
      const given = crewmate.promptCalls.slice(asked).join("\n");
      // Each message arrives as many times as it was sent: no more, no fewer.
      const sent = ["Keep the old meter too.", ...events.flatMap((e) => e.words ?? [])];
      for (const words of new Set(sent))
        expect(given.split(words).length - 1, words).toBe(sent.filter((w) => w === words).length);
    },
  );
});
