import type { ServedWakeOrigin } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase as openInMemoryDatabase } from "../../../tests/helpers/database";
import { fakeClockEachTest, setup, tick } from "../../../tests/helpers/firstmateHarness";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { Scheduler } from "./scheduler";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/*
 * The captain's ask (INF-11307, finding 3 of the Dec 9 session audit): a
 * message that is not the captain's is never treated as theirs, and the
 * captain's own words never lose their authority for sharing a turn.
 *
 * Rule, per source (INF-11307's plan, "Per action"): an action takes the
 * captain's typed authority only from a message of theirs this turn holds,
 * named with ask_id or left to a turn that holds only their messages; a
 * click gives its own choice's authority to an action naming it, or to one
 * left to a turn that holds it alone; an answer-closed wake (the app's
 * automatic choice among them), a crewmate report, an automation run, a
 * notice give none, and an action naming only a message from an earlier
 * turn is decided as one naming no message. An action left to a turn whose
 * sources carry different authority is refused; one answering none of the
 * captain's messages (ask_id "") takes the least they give.
 *
 * Bounded check, first part: how the captain's words joined the turn
 * (idle, steered, parked) x the wake beside them (an automation run, a
 * crewmate report, a notice) x how the action names its source (omitted,
 * empty, the captain's message) x, for a steer, whether the session marked
 * it read before the action (read) or only accepted it (accepted, as a
 * session that reads a steer only at the turn's end does). Second part: every turn
 * that holds one source or two other than that pair - their messages
 * alone, a click, an answer-closed wake by the captain or by the app, a
 * relayed report alone or beside a notice, a run the captain asked for, a
 * notice after an earlier turn's message, and their messages or a relayed
 * report beside a notice after an earlier one, named alone or beside an
 * origin, and a crewmate's answer to the captain's question served in a turn
 * of its own - x each naming that turn admits. Each case runs two consent
 * checks on the real agent: schedule_prompt (enabled or draft) and
 * update_task cost_limit (set only on the captain's words).
 */

type Start = "idle" | "steered" | "parked";
type Wake = Extract<ServedWakeOrigin, "scheduled" | "crewmate-report" | "agent">;
type Naming = "omitted" | "empty" | "captain";
type ReadOrder = "read" | "accepted";

const STARTS: Start[] = ["idle", "steered", "parked"];
const WAKES: Wake[] = ["scheduled", "crewmate-report", "agent"];
const NAMINGS: Naming[] = ["omitted", "empty", "captain"];
const WORDS = "watch the stable tag every day";

/** What the rule says each case does: worked out from the naming alone. */
const EXPECTED: Record<Naming, { schedule: string; costLimit: string }> = {
  captain: { schedule: "enabled", costLimit: "set" },
  empty: { schedule: "draft", costLimit: "not the captain's" },
  omitted: { schedule: "refused", costLimit: "refused" },
};

function fixture() {
  const store = new ScheduleStore(openInMemoryDatabase());
  const scheduler = new Scheduler({ store, notify: () => {}, broadcastEvent: () => {} });
  const f = setup({
    scheduler,
    seedTasks: [{ id: "t1", title: "Ship the tag", status: "idle", sessionFile: "/tmp/t1.jsonl" }],
  });
  const tool = (name: string) => {
    const found = f.specs.at(-1)?.tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
  };
  return { ...f, store, tool };
}

async function outcome(run: () => Promise<{ text: string }>): Promise<string> {
  try {
    return (await run()).text;
  } catch (caught) {
    return `refused: ${(caught as Error).message}`;
  }
}

const cases: [Start, Wake, Naming, ReadOrder][] = [];
for (const start of STARTS)
  for (const wake of WAKES)
    for (const naming of NAMINGS)
      for (const read of start === "steered"
        ? (["read", "accepted"] as const)
        : (["read"] as const))
        cases.push([start, wake, naming, read]);

describe("a first mate action takes the captain's authority only from the message it names", () => {
  it("covers every start, wake, naming and read order", () => {
    expect(cases).toHaveLength(36);
  });

  it.each(cases)("%s / %s / %s / %s", async (start, wake, naming, read) => {
    const f = fixture();
    const inbox = new InboxStore(f.db);
    const ref = wake === "crewmate-report" ? "t1" : undefined;
    const body = `[fm-op] a ${wake} wake about stale branches`;
    inbox.enqueueWake(FIRSTMATE_RECIPIENT, body, wake, ref);
    if (start === "idle") {
      await f.agent.converse(WORDS);
      await tick();
    } else {
      f.agent.pokeInbox();
      await vi.advanceTimersByTimeAsync(3_100);
      await tick();
      f.session.holdSteers();
      await f.agent.converse(WORDS);
      await tick();
      if (start === "steered") {
        if (read === "read") f.session.readSteers();
        await tick();
      } else {
        // The steer goes unread and the turn ends: the words are parked and
        // drain beside the next wake.
        inbox.enqueueWake(FIRSTMATE_RECIPIENT, `${body} (second)`, wake, ref);
        f.session.emitTurnEnd("Done.");
        f.session.resolveNextPrompt();
        await tick();
        await vi.advanceTimersByTimeAsync(3_100);
        await tick();
        expect(f.session.prompts.at(-1)).toContain(WORDS);
      }
    }
    const ask = f.tasks.capture.listAsks().find((entry) => entry.text === WORDS);
    expect(ask).toBeDefined();
    const named =
      naming === "omitted" ? {} : naming === "empty" ? { ask_id: "" } : { ask_id: ask?.id };
    const scheduled = await outcome(() =>
      f.tool("schedule_prompt").run({
        prompt: "check for a stable tag",
        every_minutes: 1440,
        ...named,
      }),
    );
    const saved = f.store.list().at(-1);
    const schedule = scheduled.startsWith("refused") ? "refused" : (saved?.state ?? "none");
    const limited = await outcome(() =>
      f.tool("update_task").run({ task: "t1", cost_limit: "none", ...named }),
    );
    const costLimit = limited.startsWith("refused")
      ? "refused"
      : limited.includes("has no cost limit")
        ? "set"
        : limited.includes("only on the captain's words")
          ? "not the captain's"
          : limited;
    expect({ schedule, costLimit }).toEqual(EXPECTED[naming]);
    if (naming === "omitted") {
      // The refusal lists what the turn holds, so the retry can name one.
      expect(scheduled).toContain(ask?.id ?? "");
      expect(f.store.list()).toHaveLength(0);
    }
  });
});

type Source =
  | "messages"
  | "click"
  | "answer-closed"
  | "automatic answer-closed"
  | "relayed report"
  | "relayed report and notice"
  | "asked-for run"
  | "earlier message"
  | "messages after an earlier one"
  | "relayed report and notice after an earlier one"
  | "requested response";
type SourceNaming =
  | "omitted"
  | "empty"
  | "message"
  | "click"
  | "answer"
  | "report"
  | "earlier"
  | "earlier and report";

const CAPTAINS = { schedule: "enabled", costLimit: "set" };
const NONE = { schedule: "draft", costLimit: "not the captain's" };
const REFUSED = { schedule: "refused", costLimit: "refused" };

/** What the rule says each turn and naming does, typed from the rule's sentences. */
const SOURCE_CASES: [Source, SourceNaming, typeof CAPTAINS][] = [
  ["messages", "omitted", CAPTAINS],
  ["messages", "empty", NONE],
  ["messages", "message", CAPTAINS],
  ["click", "omitted", CAPTAINS],
  ["click", "click", CAPTAINS],
  ["answer-closed", "omitted", NONE],
  ["answer-closed", "answer", NONE],
  ["automatic answer-closed", "omitted", NONE],
  ["automatic answer-closed", "answer", NONE],
  ["relayed report", "omitted", NONE],
  ["relayed report", "report", NONE],
  ["relayed report and notice", "omitted", REFUSED],
  ["relayed report and notice", "empty", NONE],
  ["relayed report and notice", "report", NONE],
  ["asked-for run", "omitted", NONE],
  ["earlier message", "omitted", NONE],
  ["earlier message", "message", NONE],
  ["messages after an earlier one", "earlier", CAPTAINS],
  ["relayed report and notice after an earlier one", "earlier", REFUSED],
  ["relayed report and notice after an earlier one", "earlier and report", NONE],
  ["requested response", "omitted", NONE],
  ["requested response", "message", NONE],
];

const EARLIER = "keep the release notes in step with the tag";

/** An answer task's close the first mate hears of, with the choice that closed it. */
function answerClosed(automatic: boolean) {
  return {
    facts: {
      kind: "answer-closed",
      handoff: {
        version: 1,
        event: "answer_task_closed",
        task: { id: "t1", key: "INF-1", title: "Ship the tag" },
        card: { id: "card-plan", title: "Pick a release day" },
        choice: { id: "thursday", label: "Release on Thursday", effect: null },
        close: { status: "done", reason: "answered", actor: automatic ? "host" : "captain" },
        ...(automatic ? { automatic: { setting: "choose", source: "project" } } : {}),
      },
    },
  } as const;
}

describe("each source a turn holds keeps its own authority", () => {
  it.each(SOURCE_CASES)("%s / %s", async (source, naming, expected) => {
    const f = fixture();
    const inbox = new InboxStore(f.db);
    const drain = async () => {
      f.agent.pokeInbox();
      await vi.advanceTimersByTimeAsync(3_100);
      await tick();
    };
    let click: string | undefined;
    const afterEarlier = source.endsWith("after an earlier one");
    if (afterEarlier) {
      // An earlier turn's message stays open while the work it filed runs.
      await f.agent.converse(EARLIER);
      await f.tool("create_task").run({
        title: "Keep the release notes in step",
        goal: "The release notes match each tag.",
        user_words: EARLIER,
        ask_id: f.tasks.capture.listAsks().find((entry) => entry.text === EARLIER)?.id,
      });
      f.session.emitTurnEnd("Filed it.");
      f.session.resolveNextPrompt();
      await tick();
    }
    if (source === "messages" || source === "messages after an earlier one")
      await f.agent.converse(WORDS);
    if (source === "requested response") {
      // The captain's question goes to the crewmate; its answer comes back
      // in a turn of its own that serves the answer, never the question.
      await f.agent.converse(WORDS);
      await f.tool("steer_crewmate").run({ task_id: "t1", message: "Is the stable tag watched?" });
      f.session.emitTurnEnd("I'll answer once it reports.");
      f.session.resolveNextPrompt();
      await tick();
      const [request] = inbox.pendingResponses("t1");
      if (!request) throw new Error("No open request on t1");
      inbox.submitResponse(
        { requestId: request.id, responseId: "r1", status: "answered" },
        { task: "t1", session: null },
        "Yes, every day at noon.",
      );
    }
    if (source === "earlier message") {
      await f.agent.converse(WORDS);
      const earlier = f.tasks.capture.listAsks().find((entry) => entry.text === WORDS)?.id;
      await f.tool("create_task").run({
        title: "Watch the stable tag",
        goal: "The stable tag is checked every day.",
        user_words: WORDS,
        ask_id: earlier,
      });
      f.session.emitTurnEnd("Filed it.");
      f.session.resolveNextPrompt();
      await tick();
      inbox.enqueueWake(FIRSTMATE_RECIPIENT, "[fm-op] the nightly sweep found nothing", "agent");
      await drain();
      expect(f.session.prompts.at(-1)).not.toContain(WORDS);
    }
    if (source === "answer-closed" || source === "automatic answer-closed")
      inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        answerClosed(source === "automatic answer-closed") as never,
        "agent",
        "t1",
      );
    if (source === "click") {
      click = f.supervisor.addFirstmateCard({
        title: "Watch the tag",
        body: "<p>Watch the stable tag every day?</p>",
        actions: [
          { id: "watch", label: "Watch it every day", default: true },
          { id: "skip", label: "Not now" },
        ],
      });
      f.supervisor.cardActions.act(click, "watch");
    }
    const relayed = source.startsWith("relayed report");
    if (relayed)
      inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: {
            kind: "report",
            task: { id: "t1", title: "Ship the tag" },
            crewmate: "crewmate",
            excerpt: "The tag is cut.",
            filed: [],
            cards: [],
            captainWords: { text: WORDS, at: Date.now() },
          },
        } as never,
        "crewmate-report",
        "t1",
      );
    if (relayed && source !== "relayed report")
      inbox.enqueueWake(FIRSTMATE_RECIPIENT, "[fm-op] the nightly sweep found nothing", "agent");
    if (source === "asked-for run")
      inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: { kind: "scheduled", prompt: WORDS, catchUp: false, captainRequested: true },
        } as never,
        "scheduled",
      );
    if (!source.startsWith("messages") && source !== "earlier message") await drain();
    if (source === "requested response") {
      expect(f.session.prompts.at(-1)).toContain("Yes, every day at noon.");
      expect(f.session.prompts.at(-1)).not.toContain(WORDS);
    }
    if (afterEarlier) expect(f.session.prompts.at(-1)).not.toContain(EARLIER);
    expect(f.session.prompts.length).toBeGreaterThan(0);
    const ask = f.tasks.capture.listAsks().find((entry) => entry.text === WORDS);
    const earlier = f.tasks.capture.listAsks().find((entry) => entry.text === EARLIER)?.id;
    const named =
      naming === "earlier"
        ? { ask_id: earlier }
        : naming === "earlier and report"
          ? { ask_id: earlier, origin: f.tasks.get("t1")?.key }
          : naming === "omitted"
            ? {}
            : naming === "empty"
              ? { ask_id: "" }
              : naming === "message"
                ? { ask_id: ask?.id }
                : {
                    origin:
                      naming === "click"
                        ? click
                        : naming === "answer"
                          ? "card-plan"
                          : f.tasks.get("t1")?.key,
                  };
    const scheduled = await outcome(() =>
      f.tool("schedule_prompt").run({
        prompt: "check for a stable tag",
        every_minutes: 1440,
        ...named,
      }),
    );
    const saved = f.store.list().at(-1);
    const schedule = scheduled.startsWith("refused") ? "refused" : (saved?.state ?? "none");
    const limited = await outcome(() =>
      f.tool("update_task").run({ task: "t1", cost_limit: "none", ...named }),
    );
    const costLimit = limited.startsWith("refused")
      ? "refused"
      : limited.includes("has no cost limit")
        ? "set"
        : limited.includes("only on the captain's words")
          ? "not the captain's"
          : limited;
    expect({ schedule, costLimit }).toEqual(expected);
  });
});
