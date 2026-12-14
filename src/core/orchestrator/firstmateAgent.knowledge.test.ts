import type { Card } from "@shared/cards";
import { choiceWords, mergeClickRefusal } from "@shared/holds";
import { MERGE_WORDS } from "@shared/vocabulary";
import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  decodeContext,
  drained,
  fakeClockEachTest,
  firstmateCard,
  heldContext,
  notifyProse,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { ANSWER_ONLY_REFUSAL } from "./answerDelivery";
import { ANSWER_MISSING_OPENING } from "./captainWakes";
import { idleStallWays } from "./holds";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * Knowledge as needed (docs/knowledge.md): a conversation is told how much is
 * saved and carries standing directions separately, and only a write that
 * changed the collection is the turn's action.
 */
describe("FirstmateAgent with knowledge", () => {
  const finish = async (f: ReturnType<typeof setup>, text = "Noted.") => {
    f.session.emitTurnEnd(text);
    f.session.resolveNextPrompt();
    await tick();
  };

  // INF-4008, the captain: "saved knowledge should be discoverable by the
  // agent but not automatically injected".
  it("tells a conversation how much is saved, never a saved word, and carries standing directions separately", async () => {
    const f = setup({ knowledge: true });
    f.knowledge?.directions.change({
      op: "add",
      id: "squash-merges",
      text: "Always squash-merge when landing work.",
      reason: "captain said so",
    });
    const recorded = await f.knowledge?.record(
      { kind: "firstmate", origin: "captain-turn", canCreate: true },
      {
        action: "publish",
        requestId: "seed",
        kind: "concept",
        title: "Inbox delivery",
        aliases: ["wake queue"],
        explanation: "Every steer and wake rides one durable row until handled.",
      },
    );
    const id = recorded?.ids[0] as string;
    // Words that match the saved entry exactly still bring none of it in.
    await f.agent.converse("why does the wake queue retry? inbox delivery");
    const served = f.session.prompts[0] ?? "";
    const context = decodeContext(served);
    expect(context.knowledge).toBeUndefined();
    expect(context.saved_knowledge).toContain("1 personal entry");
    for (const word of [id, "Inbox delivery", "durable row"]) expect(served).not.toContain(word);
    const notes = context.directions as string;
    expect(notes).toContain("squash-merges");
    expect(notes).not.toContain("office-wifi");

    // Sent once per conversation: the next message, with nothing new saved, does not repeat it.
    await finish(f);
    await f.agent.converse("and the wake queue again?");
    expect(decodeContext(f.session.prompts[1] ?? "").saved_knowledge).toBeUndefined();
  });

  it("leaves the count out while nothing is saved", () => {
    const f = setup({ knowledge: true });
    expect(decodeContext(f.agent.buildContextBlock()).saved_knowledge).toBeUndefined();
  });

  it("keeps a write that changed knowledge as the turn's fact, and still asks for the card that answers the message", async () => {
    const f = setup({ silent: true, knowledge: true });
    const states = () => f.tasks.capture.listAsks().map((ask) => ask.delivery);
    await f.agent.converse("note that deploys happen on Tuesdays");
    const tools = toolsOf(f.specs);
    const call = {
      action: "publish",
      request_id: "deploys",
      kind: "concept",
      title: "Deploy day",
      text: "Deploys happen on Tuesdays.",
    };
    await tools.get("record_knowledge")?.execute("k1", call);
    await finish(f);
    // The write took effect and is the turn's reply line, but a message is
    // answered on a card (docs/task-capture.md "How a message ends").
    expect(f.tasks.capture.listAsks()[0]?.deliveryFacts.entries).toMatchObject([
      { outcome: "action", kind: "record", tool: "record_knowledge" },
    ]);
    expect(states()).toEqual(["retrying"]);
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain(ANSWER_MISSING_OPENING);
  });

  it("leaves a turn that only read, repeated or was refused to the answer-delivery retry", async () => {
    const f = setup({ silent: true, knowledge: true });
    const call = {
      action: "publish",
      request_id: "deploys",
      kind: "concept",
      title: "Deploy day",
      text: "Deploys happen on Tuesdays.",
    };
    await f.knowledge?.record(
      { kind: "firstmate", origin: "captain-turn", canCreate: true },
      {
        action: "publish",
        requestId: "deploys",
        kind: "concept",
        title: "Deploy day",
        explanation: "Deploys happen on Tuesdays.",
      },
    );
    await f.agent.converse("note that deploys happen on Tuesdays");
    const tools = toolsOf(f.specs);
    const repeated = await tools.get("record_knowledge")?.execute("k2", call);
    expect(repeated?.content[0]?.text).toContain("Already done");
    await tools.get("record_knowledge")?.execute("k3", { action: "publish", request_id: "bad" });
    await tools.get("knowledge")?.execute("k4", { action: "search", query: "deploy" });
    await finish(f);
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain(ANSWER_MISSING_OPENING);
    // The output-only retry refuses a knowledge write like any other change.
    const refused = await tools
      .get("record_knowledge")
      ?.execute("k5", { ...call, request_id: "n" });
    expect(refused?.content[0]?.text).toBe(ANSWER_ONLY_REFUSAL);
  });

  it("serves neither the knowledge pair nor a lookup where knowledge is off", async () => {
    const f = setup({ knowledge: false });
    await f.agent.converse("why does the wake queue retry?");
    const tools = toolsOf(f.specs);
    expect(tools.has("knowledge")).toBe(false);
    expect(tools.has("record_knowledge")).toBe(false);
    expect(decodeContext(f.session.prompts[0] ?? "").knowledge).toBeUndefined();
    expect(tools.has("remember")).toBe(false);
  });
});

/**
 * INF-242's plan, as the captain answered it (INF-473): only the first mate
 * records his override, in a turn that carries his own words, and the row
 * keeps those words as its reason.
 */
describe("the captain's override", () => {
  it("keeps his words from the turn that carries them, and refuses one in a turn without them", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "ab12", title: "Fix the meter", status: "idle", sessionFile: "/tmp/ab12.jsonl" },
      ],
    });
    const finish = async () => {
      f.session.emitTurnEnd("Noted.");
      f.session.resolveNextPrompt();
      await tick();
    };
    const declare = () =>
      toolsOf(f.specs)
        .get("update_task")
        ?.execute("override", {
          task: "ab12",
          override: { holds: ["waits", "checks"], until: "task" },
        });
    // An operational turn first: a wake, with no words of his.
    f.agent.notifyOp(
      {
        facts: {
          kind: "idle-stall",
          task: { id: "ab12", title: "Fix the meter" },
          crewmate: "crewmate 1",
          key: "FI3-1",
          idleMs: 20 * 60_000,
          thread: false,
          nudged: true,
          wakes: 1,
          last: { kind: "report", excerpt: "Done with step one." },
        },
        ways: idleStallWays("ab12"),
      },
      "agent",
      "ab12",
    );
    await tick();
    expect(JSON.stringify(await declare())).toContain("Override refused");
    expect(f.tasks.get("ab12")?.delivery?.override).toBeUndefined();
    await finish();
    const words = "The review covered it; merge it.";
    await f.agent.converse(words);
    expect(JSON.stringify(await declare())).toContain("Recorded the captain's override");
    expect(f.tasks.get("ab12")?.delivery?.override).toMatchObject({
      words,
      holds: ["waits", "checks"],
      until: "task",
    });
    await finish();
    f.agent.dispose();
    f.db.close();
  });
});

/**
 * INF-1939 friction 5, the captain's pick "Fact only; first mate passes your
 * words to each covered step": a part does not carry the override on the task
 * it is part of, so the answer to declaring or taking one back names the
 * task's open parts for the first mate to record the words on each covered one.
 */
describe("the captain's override on a task with parts", () => {
  it("names the open parts on recording, records his words from the task's card or its standing override on a part, and names the parts that carry one on taking it back", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        {
          id: "ab12",
          title: "Fix the sign-in check",
          status: "idle",
          sessionFile: "/tmp/ab12.jsonl",
        },
        { id: "cd34", title: "Check the journey on main", status: "idle", parentId: "ab12" },
        { id: "gh78", title: "Rerun the unit tests", status: "idle", parentId: "ab12" },
        { id: "ij90", title: "Bring the branch up to date", status: "idle", parentId: "cd34" },
        { id: "ef56", title: "Read the failed log", status: "cancelled", parentId: "ab12" },
      ],
      seedCards: [
        crewCard("card-ab12", "ab12", "The sign-in check still fails", "<p>Keep going?</p>"),
      ],
    });
    const update = (task: string, holds: string[], from?: string) =>
      toolsOf(f.specs)
        .get("update_task")
        ?.execute("override", {
          task,
          override: { holds, until: "task", ...(from ? { from } : {}) },
        });
    const reply = "Merge the sign-in fix and its checks without asking me.";
    f.supervisor.cardActions.replyToCard("card-ab12", reply);
    await tick();
    notifyProse(
      f.db,
      f.agent,
      `[fm-op] crewmate 1 reported on task ab12 "Fix the sign-in check": the captain said "${reply}" under card card-ab12`,
      "crewmate-report",
      "ab12",
    );
    await tick();
    const declared = JSON.stringify(await update("ab12", ["asks-first"], "card-ab12"));
    expect(declared).toContain("Recorded the captain's override");
    for (const title of [
      "Check the journey on main",
      "Rerun the unit tests",
      "Bring the branch up to date",
    ])
      expect(declared).toContain(title);
    expect(declared).not.toContain("Read the failed log");
    expect(f.tasks.get("cd34")?.delivery?.override).toBeUndefined();
    // The first mate passes the words to the parts they cover: from the
    // parent's card, and from the standing override of a task it is part of.
    expect(JSON.stringify(await update("cd34", ["asks-first"], "card-ab12"))).toContain(
      "Recorded the captain's override",
    );
    expect(f.tasks.get("cd34")?.delivery?.override).toMatchObject({ words: reply });
    expect(JSON.stringify(await update("ij90", ["asks-first"], "standing"))).toContain(
      "Recorded the captain's override",
    );
    expect(f.tasks.get("ij90")?.delivery?.override).toMatchObject({ words: reply });
    const withdrawn = JSON.stringify(await update("ab12", []));
    expect(withdrawn).toContain("Check the journey on main");
    expect(withdrawn).toContain("Bring the branch up to date");
    expect(withdrawn).not.toContain("Rerun the unit tests");
    expect(withdrawn).not.toContain("do not carry these words");
    f.session.emitTurnEnd("Noted.");
    f.session.resolveNextPrompt();
    await tick();
    f.agent.dispose();
    f.db.close();
  });
});

/**
 * INF-1216's accepted plan (direction A1): a reply under a crewmate's card,
 * or a line in its Crewmate tab, records the override in the relay turn the
 * crewmate's report starts, citing the captain's message; a card on another
 * task and a scheduled check record nothing, and the task line shows it.
 */
describe("the captain's override, cited from his message on the task", () => {
  it("records his reply's own words in the relay turn, and refuses another task's card and a scheduled check", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        {
          id: "ab12",
          title: "Steady the meter retry",
          status: "idle",
          sessionFile: "/tmp/ab12.jsonl",
        },
        { id: "cd34", title: "Trim the help copy", status: "idle", sessionFile: "/tmp/cd34.jsonl" },
      ],
      seedCards: [
        crewCard(
          "card-ab12",
          "ab12",
          "The checks are still failing",
          "<p>Do you accept these failed checks?</p>",
        ),
        crewCard("card-cd34", "cd34", "The help copy is one line", "<p>Done.</p>"),
      ],
    });
    const finish = async () => {
      f.session.emitTurnEnd("Noted.");
      f.session.resolveNextPrompt();
      await tick();
    };
    const declare = (from: string) =>
      toolsOf(f.specs)
        .get("update_task")
        ?.execute("override", {
          task: "ab12",
          override: { holds: ["checks"], until: "task", from },
        });
    const reply = "I accept the current failed checks on this task.";
    const tabLine = "Keep that exception for the rest of this task.";
    f.supervisor.cardActions.replyToCard("card-ab12", reply);
    f.supervisor.cardActions.replyToCard("card-cd34", "merge it");
    await tick();
    // The crewmate relays the reply: the first mate's turn is its report.
    notifyProse(
      f.db,
      f.agent,
      `[fm-op] crewmate 1 reported on task ab12 "Steady the meter retry": the captain said "${reply}" under card card-ab12`,
      "crewmate-report",
      "ab12",
    );
    await tick();
    expect(JSON.stringify(await declare("card-cd34"))).toContain("is not on");
    expect(f.tasks.get("ab12")?.delivery?.override).toBeUndefined();
    expect(JSON.stringify(await declare("card-ab12"))).toContain("Recorded the captain's override");
    expect(f.tasks.get("ab12")?.delivery?.override).toMatchObject({
      words: reply,
      holds: ["checks"],
      until: "task",
    });
    await finish();
    await f.supervisor.steer.steerFromCrewmateTab("ab12", tabLine);
    notifyProse(
      f.db,
      f.agent,
      `[fm-op] crewmate 1 reported on task ab12 "Steady the meter retry": the captain typed "${tabLine}" in the Crewmate tab`,
      "crewmate-report",
      "ab12",
    );
    await tick();
    expect(JSON.stringify(await declare("crewmate-tab"))).toContain(
      "Recorded the captain's override",
    );
    expect(f.tasks.get("ab12")?.delivery?.override?.words).toBe(tabLine);
    await finish();
    // A scheduled check sees it on the task line and cites none of the captain's words.
    f.agent.notifyOp(
      { facts: { kind: "scheduled", prompt: "check the meter retry", catchUp: false } },
      "scheduled",
    );
    await tick();
    expect(JSON.stringify(await declare("card-ab12"))).toContain(
      "A scheduled check cites no card, Crewmate tab line or standing words",
    );
    expect(f.tasks.get("ab12")?.delivery?.override?.words).toBe(tabLine);
    // The model holds the line from the input that last changed it.
    const crew = heldContext(f.session.prompts).crew as {
      task_id: string;
      override?: string;
    }[];
    expect(crew.find((entry) => entry.task_id === "ab12")?.override).toBe(
      "the checks for the rest of this task",
    );
    await finish();
    f.agent.dispose();
    f.db.close();
  });
});

/**
 * INF-1582 finding 2, filed on the captain's words "a click on a yes button
 * does not count as your yes": a click on a card's button is his words on
 * every card alike, his words typed while a turn runs count in that turn,
 * and the one sentence recorded names more holds without a second.
 */
describe("the captain's override, from a click, a thread or words typed mid-turn", () => {
  const meterTask = {
    id: "ab12",
    title: "Steady the meter retry",
    status: "idle" as const,
    sessionFile: "/tmp/ab12.jsonl",
  };
  const harness = (seedCards: Card[] = []) => {
    const f = setup({ silent: true, seedTasks: [meterTask], seedCards });
    const finish = async () => {
      f.session.emitTurnEnd("Noted.");
      f.session.resolveNextPrompt();
      await tick();
    };
    const declare = async (override: Record<string, unknown>, askId?: string) =>
      JSON.stringify(
        await toolsOf(f.specs)
          .get("update_task")
          ?.execute("override", { task: "ab12", override, ...(askId ? { ask_id: askId } : {}) }),
      );
    const report = (excerpt: string) =>
      notifyProse(
        f.db,
        f.agent,
        `[fm-op] crewmate 1 reported on task ab12 "Steady the meter retry": ${excerpt}`,
        "crewmate-report",
        "ab12",
      );
    const recorded = () => f.tasks.get("ab12")?.delivery?.override;
    return { ...f, finish, declare, report, recorded };
  };

  it("records the button's words from a click on the first mate's own card, and nothing from its script's choice", async () => {
    const rerun = "Rerun the meter fix's checks after a GitHub outage?";
    const f = harness([
      firstmateCard("card-fm-rerun", "ab12", rerun, [
        { id: "rerun", label: "Rerun the five checks", default: true },
        { id: "leave", label: "Leave them" },
      ]),
      firstmateCard("card-fm-timeline", "ab12", "Show the retry timeline?", [
        { id: "show", label: "Show it", default: true },
      ]),
    ]);
    // A script in the card's body chooses: its author's choice, never his.
    f.supervisor.cardActions.act("card-fm-timeline", "show", "frame");
    await drained(f.session, 1);
    expect(
      await f.declare({ holds: ["checks"], until: "task", from: "card-fm-timeline" }),
    ).toContain("The record holds no words of the captain's on card");
    expect(f.recorded()).toBeUndefined();
    await f.finish();
    // His click, as on Oct 26: its own turn cites the card it was on.
    f.supervisor.cardActions.act("card-fm-rerun", "rerun");
    await drained(f.session, 2);
    expect(await f.declare({ holds: ["checks"], until: "task", from: "card-fm-rerun" })).toContain(
      "Recorded the captain's override",
    );
    expect(f.recorded()).toMatchObject({
      words: choiceWords("Rerun the five checks", rerun),
      holds: ["checks"],
      until: "task",
    });
    await f.finish();
    f.agent.dispose();
    f.db.close();
  });

  it("records a click on a crewmate's card in the relay turn, and a reply under the first mate's card in a later turn", async () => {
    const failing = "The checks are still failing";
    const f = harness([
      {
        ...crewCard("card-ab12", "ab12", failing, "<p>Do you accept these failed checks?</p>"),
        actions: [{ id: "accept", label: "Accept the failed checks", default: true }],
      },
      firstmateCard("card-fm-review", "ab12", "Skip the review on the meter fix?", [
        { id: "skip", label: "Skip it", default: true },
      ]),
    ]);
    f.supervisor.cardActions.act("card-ab12", "accept");
    await tick();
    f.report(`the captain clicked "Accept the failed checks" on card card-ab12`);
    await drained(f.session, 1);
    expect(await f.declare({ holds: ["checks"], until: "task", from: "card-ab12" })).toContain(
      "Recorded the captain's override",
    );
    expect(f.recorded()?.words).toBe(choiceWords("Accept the failed checks", failing));
    await f.finish();
    // His reply under the first mate's card is its own turn; a report later cites it.
    const reply = "Skip the review this once; the diff is one line.";
    f.supervisor.cardActions.replyToCard("card-fm-review", reply);
    await drained(f.session, 2);
    await f.finish();
    f.report("the review is the one hold left.");
    await drained(f.session, 3);
    expect(await f.declare({ holds: ["checks"], until: "task", from: "card-fm-review" })).toContain(
      "Recorded the captain's override",
    );
    expect(f.recorded()).toMatchObject({ words: reply, holds: ["checks"] });
    await f.finish();
    f.agent.dispose();
    f.db.close();
  });

  it("records the words the captain typed while a crewmate's report was being read", async () => {
    const f = harness();
    f.report("five checks failed while GitHub could not serve downloads.");
    await drained(f.session, 1);
    // He types into the running turn, as at 5:34 PM on Oct 26.
    const words = "Rerun them, and merge if they pass.";
    await f.agent.converse(words);
    expect(f.session.steers).toHaveLength(1);
    // The override names the message it acts on, beside the report (INF-11307, "Per action").
    const ask = f.tasks.capture.listAsks().find((entry) => entry.text === words)?.id;
    expect(await f.declare({ holds: ["checks"], until: "task" }, ask)).toContain(
      "Recorded the captain's override",
    );
    expect(f.recorded()).toMatchObject({ words, holds: ["checks"], until: "task" });
    await f.finish();
    f.agent.dispose();
    f.db.close();
  });

  it("names more holds with the words already standing, and refuses that when none stands", async () => {
    const f = harness();
    f.report("the checks and the review both hold the merge.");
    await drained(f.session, 1);
    expect(await f.declare({ holds: ["checks"], until: "task", from: "standing" })).toContain(
      "No override stands on",
    );
    expect(f.recorded()).toBeUndefined();
    await f.finish();
    const words = "Get the meter fix merged today.";
    await f.agent.converse(words);
    await drained(f.session, 2);
    expect(await f.declare({ holds: ["checks"], until: "task" })).toContain(
      "Recorded the captain's override",
    );
    await f.finish();
    // A later report names a hold his sentence also reaches: the same words, no second ask.
    f.report("a wait on another task still holds the merge.");
    await drained(f.session, 3);
    expect(
      await f.declare({ holds: ["checks", "waits"], until: "task", from: "standing" }),
    ).toContain("Recorded the captain's override");
    expect(f.recorded()).toMatchObject({ words, holds: ["checks", "waits"], until: "task" });
    await f.finish();
    f.agent.dispose();
    f.db.close();
  });

  // INF-1966: on DOP-140 the first mate cited the captain's click on Merge
  // when checks pass as words passing the checks, and the pull request merged
  // with no word of theirs that the checks need not pass.
  it("refuses to turn an ordinary merge click into any override or standing words (INF-1966, INF-3284)", async () => {
    const ready = "The meter retry is ready to merge";
    const f = harness([
      {
        ...crewCard("card-ab12", "ab12", ready, "<p>The checks are still running.</p>"),
        actions: [
          {
            id: "merge-pr",
            label: MERGE_WORDS.whenChecksPass,
            default: true,
            effect: { kind: "merge", after: "close" },
          },
        ],
      },
    ]);
    f.supervisor.cardActions.act("card-ab12", "merge-pr");
    await tick();
    f.report(`the captain clicked "${MERGE_WORDS.whenChecksPass}" on card card-ab12`);
    await drained(f.session, 1);
    const clicked = choiceWords(MERGE_WORDS.whenChecksPass, ready);
    expect(await f.declare({ holds: ["checks"], until: "task", from: "card-ab12" })).toContain(
      JSON.stringify(mergeClickRefusal(clicked)).slice(1, -1),
    );
    expect(f.recorded()).toBeUndefined();
    // INF-3284's accepted retirement: even a non-check hold cannot turn
    // this scoped approval into general permission through the tool boundary.
    expect(await f.declare({ holds: ["waits"], until: "task", from: "card-ab12" })).toContain(
      JSON.stringify(mergeClickRefusal(clicked)).slice(1, -1),
    );
    expect(f.recorded()).toBeUndefined();
    await f.finish();
    // The rejected click created no standing words to cite later.
    f.report("the checks still hold the merge.");
    await drained(f.session, 2);
    expect(
      await f.declare({ holds: ["waits", "checks"], until: "task", from: "standing" }),
    ).toContain("Override refused");
    expect(f.recorded()).toBeUndefined();
    await f.finish();
    f.agent.dispose();
    f.db.close();
  });
});
