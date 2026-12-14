import { describe, expect, it, vi } from "vitest";
import type { AskAttachedVia } from "../storage/askStore";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { createQueryIndexes } from "../storage/queryIndexes";
import { TaskEventStore } from "../storage/taskEventStore";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

/**
 * The line under a card's title (INF-2326, the captain's words on INF-2299
 * and INF-2326: "Give the You asked line the nearest-starting-message rule,
 * with automations, follow-ups, chain names and recorded clicks" and "when
 * it comes from an automation, it should just say it's ran by an automation
 * and name which one"). Each chain below has the shape of one of the six
 * real cards INF-2299 replayed; the walk reads saved messages and origins
 * through the task graph, nearest first.
 */

function setup() {
  const db = openInMemoryDatabase();
  let now = 1_000;
  const tasks = new TaskService({ db, strict: true, now: () => now });
  const said = (
    id: string,
    text: string,
    taskId: string,
    via: AskAttachedVia,
    starts?: boolean,
  ) => {
    now += 1;
    tasks.capture.openAsk({ id, text, at: now });
    now += 1;
    tasks.capture.attachAsk(id, taskId, via, starts);
    tasks.capture.closeAsk(id, "closed");
  };
  const cards = new CardStore(db);
  const addCard = (id: string, title: string, taskId?: string) => {
    now += 1;
    cards.upsert({
      id,
      ...(taskId ? { taskId } : {}),
      author: taskId ? "crewmate" : "firstmate",
      priority: 0,
      title,
      meta: taskId ? "crewmate" : "firstmate",
      body: "<p>Body.</p>",
      actions: [],
      status: "ready",
      createdAt: now,
    });
  };
  const addReply = (cardId: string, text: string) => {
    now += 1;
    return cards.appendMessage({ cardId, who: "captain", text, at: now });
  };
  return { db, tasks, cards, addCard, addReply, said, tick: () => (now += 1) };
}

/**
 * INF-6115: the thread a message ends on and the You asked line read one
 * origin. The messages whose thread reaches a task through the work it came
 * from are exactly the one its line quotes from beyond it, and none when the
 * line names an automation, a click, a task or a message on the task itself.
 * A report's route and a follow-up are lines only: a thread never follows
 * them, so their fixtures are left out.
 */
function threadAgrees(tasks: TaskService, ...ids: string[]) {
  for (const id of ids) {
    const line = tasks.capture.originAbout(id);
    const direct = new Set(
      tasks.timeline(id).flatMap((event) => (event.kind === "ask" && event.ref ? [event.ref] : [])),
    );
    const beyond = tasks.capture
      .asksAbove(id, false)
      .filter((ask) => !direct.has(ask.id))
      .map((ask) => ask.text);
    expect(beyond, id).toEqual(line?.kind === "asked" && line.through > 0 ? [line.text] : []);
  }
}

describe("where a card's work came from", () => {
  it("skips a part's own later steer and reads the message that started its parent", () => {
    // INF-2229's card quoted a 2:17 PM steer instead of the message that started the work.
    const { tasks, said } = setup();
    seedTask(tasks, { id: "assess", title: "Assess the journey checks", status: "idle" });
    said(
      "start",
      "recently we removed journey checks and phone checks from our PR checks. i want an assessment",
      "assess",
      "tool:spawn_crewmate",
      true,
    );
    seedTask(tasks, {
      id: "compare",
      title: "Compare failures",
      status: "idle",
      parentId: "assess",
    });
    said("steer", "also look at the phone lane", "compare", "tool:steer_crewmate");
    expect(tasks.capture.originAbout("compare")).toMatchObject({
      kind: "asked",
      text: expect.stringContaining("i want an assessment"),
      through: 1,
    });
    threadAgrees(tasks, "assess", "compare");
  });

  it("never quotes a merge or interruption, and names how many tasks the source sits behind", () => {
    // The saved-story card quoted an unrelated merge click; its start sat four tasks away.
    const { tasks, said } = setup();
    seedTask(tasks, { id: "start", title: "Show saved stories", status: "completed" });
    said(
      "why",
      "hmm we already have a 'merged on its own' card but this is not it",
      "start",
      "tool:create_task",
      true,
    );
    seedTask(tasks, {
      id: "plan",
      title: "Plan the story",
      status: "completed",
      parentId: "start",
    });
    const plan = tasks.get("plan");
    seedTask(tasks, {
      id: "build",
      title: "Build the story",
      status: "completed",
      shape: { kind: "implement", basis: plan?.key },
    });
    seedTask(tasks, { id: "fix", title: "Fix the story", status: "completed", parentId: "build" });
    seedTask(tasks, { id: "again", title: "Fix the story again", status: "idle" });
    tasks.graph.link("fix", "again", "replaced-by", "firstmate");
    said("merge", "merge it", "again", "tool:settle_task");
    said("stop", "stop that", "again", "tool:interrupt_crewmate");
    expect(tasks.capture.originAbout("again")).toMatchObject({
      kind: "asked",
      text: expect.stringContaining("merged on its own"),
      through: 4,
    });
    threadAgrees(tasks, "start", "plan", "build", "fix", "again");
  });

  it("says an automation filed the work and keeps its name once the automation is gone", () => {
    // A nightly audit's card had no line at all.
    const { tasks } = setup();
    seedTask(tasks, { id: "audit", title: "Check package versions", status: "idle" });
    tasks.capture.saveOrigin("audit", {
      kind: "automation",
      ruleId: "r-night",
      name: "Nightly product audit",
    });
    // A later origin adds nothing: the first one saved stands.
    expect(tasks.capture.saveOrigin("audit", { kind: "report", taskId: "audit" })).toBe(false);
    expect(tasks.capture.originAbout("audit")).toEqual({
      kind: "automation",
      at: expect.any(Number),
      name: "Nightly product audit",
      through: 0,
    });
    seedTask(tasks, {
      id: "part",
      title: "Read the changelogs",
      status: "idle",
      parentId: "audit",
    });
    expect(tasks.capture.originAbout("part")).toMatchObject({ kind: "automation", through: 1 });
    threadAgrees(tasks, "audit", "part");
  });

  it("reads a click the work was filed from, with the button's words and what the captain wrote", () => {
    // INF-2326's own cards: the captain's click on INF-2299's card, with what they wrote.
    const { tasks, said } = setup();
    seedTask(tasks, { id: "file", title: "File card improvements", status: "idle" });
    tasks.capture.saveOrigin("file", {
      kind: "chose",
      cardId: "card-plan",
      card: "Plan for clearer cards",
      choice: "File the picked improvements",
      written: "when it comes from an automation, it should just say it's ran by an automation",
    });
    // A message that came later and swept several tasks is never the source.
    seedTask(tasks, { id: "other", title: "Another task", status: "idle" });
    said("sweep", "how are these going?", "file", "tool:steer_crewmate");
    said("sweep2", "and these?", "other", "tool:steer_crewmate");
    expect(tasks.capture.originAbout("file")).toMatchObject({
      kind: "chose",
      choice: "File the picked improvements",
      text: expect.stringContaining("ran by an automation"),
      through: 0,
    });
    threadAgrees(tasks, "file", "other");
  });

  it("follows a report the work was filed after to the reporting task's own origin", () => {
    const { tasks, said } = setup();
    seedTask(tasks, { id: "alpha", title: "Cut tonight's alpha", status: "completed" });
    said(
      "cut",
      "cut an alpha tonight and tell me what is slow",
      "alpha",
      "tool:spawn_crewmate",
      true,
    );
    seedTask(tasks, { id: "slow", title: "Fix the slow journey", status: "idle" });
    tasks.capture.saveOrigin("slow", { kind: "report", taskId: "alpha" });
    expect(tasks.capture.originAbout("slow")).toMatchObject({
      kind: "asked",
      text: "cut an alpha tonight and tell me what is slow",
      through: 1,
    });
  });

  it("quotes the words a report passed on, counting back to the task they were typed on", () => {
    // INF-3202 replays INF-3192's line, which read "You asked · 1:57 PM ·
    // through 2 tasks" with INF-3106's first message. The captain had typed
    // message 4280 under INF-3106's plan card at 5:53 PM; its crewmate passed
    // it on, and INF-3188 was filed from that report, INF-3192 after
    // INF-3188's own report.
    const { tasks } = setup();
    const started = 1_794_175_020_000; // 1:57 PM, the day of message 4280
    const typed = 1_794_189_223_422; // message 4280, 5:53 PM
    const first =
      "two pieces of feedback for ios infinitary app. let's plan them in parallel, and don't constrain the solution to exactly what the user asked. understand their pain point and design a thoughtful solution for each: 1) Keyboard trap: replying to a card";
    const relayed =
      "ask first mate to separately investigate and fix this stale picture problem. that was super confusing";
    seedTask(tasks, { id: "inf-3106", title: "Plan the keyboard trap fix", status: "idle" });
    tasks.capture.openAsk({ id: "m-first", text: first, at: started });
    tasks.capture.attachAsk("m-first", "inf-3106", "tool:spawn_crewmate", true);
    tasks.capture.closeAsk("m-first", "closed");
    seedTask(tasks, { id: "inf-3188", title: "Fix stale card pictures", status: "completed" });
    expect(
      tasks.capture.saveOrigin("inf-3188", {
        kind: "report",
        taskId: "inf-3106",
        words: { text: relayed, at: typed },
      }),
    ).toBe(true);
    seedTask(tasks, {
      id: "inf-3192",
      title: "Show the captain when a card's pictures did not change",
      status: "idle",
    });
    tasks.capture.saveOrigin("inf-3192", { kind: "report", taskId: "inf-3188" });
    expect(tasks.capture.originAbout("inf-3192")).toEqual({
      kind: "asked",
      at: typed,
      text: relayed,
      through: 2,
    });
    expect(tasks.capture.originAbout("inf-3188")).toMatchObject({ at: typed, through: 1 });
    expect(tasks.timeline("inf-3188").at(-1)?.text).toBe(
      `Filed after ${tasks.get("inf-3106")?.key}'s report, which passed on your words`,
    );
    // A report that named no words still leads on to the reporting task's own origin.
    seedTask(tasks, { id: "inf-3187", title: "Plan the stale picture fix", status: "idle" });
    tasks.capture.saveOrigin("inf-3187", { kind: "report", taskId: "inf-3106" });
    expect(tasks.capture.originAbout("inf-3187")).toEqual({
      kind: "asked",
      at: started,
      text: first,
      through: 1,
    });
  });

  it("names the task a change the first mate marked its own came from, never quoting its message", () => {
    // INF-3653 replays INF-3650's merge card, which read "You asked · Nov 9,
    // 10:39 AM · through 1 task" with INF-3323's lavish-axi message, though
    // the first mate started INF-3650 itself after INF-3323's report. The
    // captain's rule A: "work the first mate marked its own reads "From" its task".
    const { tasks, said } = setup();
    const lavish =
      "i want a fable crewmate to look into my OSS project lavish-axi, and specifically it allows user the select elements on the page and annotate it with comments that get sent back to the agent";
    seedTask(tasks, {
      id: "f55e327c",
      title: "Annotate card parts on the iOS app",
      status: "idle",
    });
    said("d769166a", lavish, "f55e327c", "tool:create_task", true);
    seedTask(tasks, {
      id: "52bdee35",
      title: "Fix merge cards refused over a missing kept picture",
      status: "idle",
      shape: { kind: "implement", internal_step: true },
    });
    tasks.capture.saveOrigin("52bdee35", { kind: "report", taskId: "f55e327c" });
    const reporter = tasks.get("f55e327c");
    expect(tasks.capture.originAbout("52bdee35")).toEqual({
      kind: "from",
      at: reporter?.createdAt,
      key: reporter?.key,
      title: "Annotate card parts on the iOS app",
    });
    // A part of that change reads "From" the change, not the message beyond it.
    seedTask(tasks, {
      id: "part",
      title: "Keep the proof",
      status: "idle",
      parentId: "52bdee35",
    });
    expect(tasks.capture.originAbout("part")).toMatchObject({
      kind: "from",
      key: tasks.get("52bdee35")?.key,
    });
    // An answer step of a sequence carries the same mark and still reads the
    // captain's message it answers; so does the same work not marked its own.
    seedTask(tasks, {
      id: "step",
      title: "Read the annotation code",
      status: "idle",
      shape: { kind: "research", internal_step: true, deliverable: "answer" },
    });
    tasks.capture.saveOrigin("step", { kind: "report", taskId: "f55e327c" });
    seedTask(tasks, { id: "asked-fix", title: "Fix the annotation picker", status: "idle" });
    tasks.capture.saveOrigin("asked-fix", { kind: "report", taskId: "f55e327c" });
    for (const id of ["step", "asked-fix"])
      expect(tasks.capture.originAbout(id)).toMatchObject({
        kind: "asked",
        text: lavish,
        through: 1,
      });
    threadAgrees(tasks, "f55e327c", "part");
  });

  it("falls back to a message aimed at this work alone, then to the nearest task it came from", () => {
    // INF-2112's card had no line: its work came from a task nobody asked for in words.
    const { tasks, said } = setup();
    seedTask(tasks, {
      id: "alpha",
      title: "Cut tonight's alpha and report slow and new failures",
      status: "completed",
    });
    seedTask(tasks, {
      id: "slow",
      title: "Fix the slow journey",
      status: "idle",
      parentId: "alpha",
    });
    const alpha = tasks.get("alpha");
    expect(tasks.capture.originAbout("slow")).toEqual({
      kind: "from",
      at: alpha?.createdAt,
      key: alpha?.key,
      title: "Cut tonight's alpha and report slow and new failures",
    });
    said("note", "keep the timeout as it is", "slow", "tool:steer_crewmate");
    expect(tasks.capture.originAbout("slow")).toMatchObject({
      kind: "said",
      text: "keep the timeout as it is",
      through: 0,
    });
    threadAgrees(tasks, "alpha", "slow");
  });

  it("reads no task beyond the nearest one that holds the origin", () => {
    // The card stack draws this line for every open card each time it
    // rebuilds; a walk that read every task a card's work follows up on
    // paused the window while a checks reading redrew one card (INF-6958).
    const { tasks, said } = setup();
    const chain = ["older", "old", "start"];
    chain.forEach((id, index) => {
      seedTask(tasks, {
        id,
        title: `Fix the slow journey, round ${index + 1}`,
        status: "completed",
      });
      said(
        `ask-${id}`,
        `look at the slow journey again, round ${index + 1}`,
        id,
        "tool:create_task",
        true,
      );
      const earlier = chain[index - 1];
      if (earlier) tasks.graph.link(id, earlier, "discovered-from", "firstmate");
    });
    seedTask(tasks, { id: "part", title: "Time the journey", status: "idle", parentId: "start" });
    const read = vi.spyOn(TaskEventStore.prototype, "listOriginEvents");
    try {
      expect(tasks.capture.originAbout("part")).toMatchObject({
        kind: "asked",
        text: "look at the slow journey again, round 3",
        through: 1,
      });
      expect(new Set(read.mock.calls.map(([taskId]) => taskId))).toEqual(
        new Set(["part", "start"]),
      );
    } finally {
      read.mockRestore();
    }
  });

  // INF-9278: INF-9268 (review) -> INF-9066 (build) -> INF-9049 (plan with a
  // wordless report origin to INF-8785 and a startedFromCard note) -> INF-8785
  // -> INF-8768 (Dec 3 listening animation ask). The walk reads the
  // started-from-card note ahead of the wordless report and quotes the reply
  // 2 tasks away without reopening the closed ask's thread.
  it("quotes a started-from-card reply ahead of a wordless report without reopening the ask's thread", () => {
    const { db, tasks, addCard, addReply, said } = setup();
    try {
      seedTask(tasks, {
        id: "inf-8768",
        title: "Prototype non-spinning listening",
        status: "completed",
      });
      said(
        "dec3",
        "let's prototype some variants of the listening animation",
        "inf-8768",
        "tool:spawn_crewmate",
        true,
      );
      const inf8768 = tasks.get("inf-8768");
      seedTask(tasks, {
        id: "inf-8785",
        title: "Make calm first mate the default",
        status: "completed",
        shape: { kind: "implement", basis: inf8768?.key },
      });

      const cardId = "card-run-91e2cfe0";
      addCard(cardId, "Outside intake: issue #287");
      const reply = addReply(cardId, "actually i'd like to plan this one");
      const replyAskAt = 5_000;
      tasks.capture.openAsk({
        id: "64c3eecf",
        text: "actually i'd like to plan this one",
        at: replyAskAt,
        typedUnder: { cardId, line: reply.id },
      });
      // Fallback filed the ask to a closed scratch question and ended its thread.
      tasks.capture.fileQuestion({
        id: "scr-1897",
        title: "actually i'd like to plan this one",
        outcome: "Planned.",
        fallback: "question",
      });
      tasks.capture.attachAsk("64c3eecf", "scr-1897", "host:fallback", true);
      tasks.capture.closeAsk("64c3eecf", "closed");
      tasks.capture.markAnswered("64c3eecf", null);
      const answeredAt = tasks.capture.getAsk("64c3eecf")?.answeredAt;
      expect(answeredAt).toEqual(expect.any(Number));

      seedTask(tasks, { id: "inf-9049", title: "Plan for issue #287", status: "completed" });
      tasks.capture.saveOrigin("inf-9049", { kind: "report", taskId: "inf-8785" });
      tasks.capture.recordStartedFromCard("inf-9049", { cardId, reply: reply.id });

      const inf9049 = tasks.get("inf-9049");
      seedTask(tasks, {
        id: "inf-9066",
        title: "Decision cards setting per repository",
        status: "idle",
        shape: { kind: "implement", basis: inf9049?.key },
      });
      seedTask(tasks, {
        id: "inf-9268",
        title: "Review of the Decision cards setting",
        status: "idle",
        parentId: "inf-9066",
        shape: { kind: "review", kind_source: "host:review" },
      });

      expect(tasks.capture.originAbout("inf-9268")).toEqual({
        kind: "replied",
        at: replyAskAt,
        text: "actually i'd like to plan this one",
        cardId,
        card: "Outside intake: issue #287",
        through: 2,
      });
      expect(tasks.capture.originAbout("inf-9066")).toEqual({
        kind: "replied",
        at: replyAskAt,
        text: "actually i'd like to plan this one",
        cardId,
        card: "Outside intake: issue #287",
        through: 1,
      });
      expect(tasks.capture.originAbout("inf-9049")).toEqual({
        kind: "replied",
        at: replyAskAt,
        text: "actually i'd like to plan this one",
        cardId,
        card: "Outside intake: issue #287",
        through: 0,
      });
      // The closed ask stays answered and never reopens into open threads or asksAbove.
      expect(tasks.capture.getAsk("64c3eecf")?.answeredAt).toBe(answeredAt);
      expect(tasks.capture.openThreadAsks().some((ask) => ask.id === "64c3eecf")).toBe(false);
      expect(tasks.capture.asksAbove("inf-9268").some((ask) => ask.id === "64c3eecf")).toBe(false);
      expect(tasks.capture.asksAbove("inf-9049").some((ask) => ask.id === "64c3eecf")).toBe(false);
    } finally {
      db.close();
    }
  });

  // INF-10811 replays INF-9444's card, which read "You asked · Dec 4, 1:52 AM ·
  // through 1 task" with INF-8917's TestFlight message, though INF-8917's
  // crewmate filed INF-9444 as a defect it found on main (the captain's words:
  // "this "you asked" line is completely wrong").
  it("names the task a crewmate found a follow-up on, never quoting the message that started it", () => {
    const { db, tasks, said } = setup();
    try {
      const title = "Cut a TestFlight release after active iOS work merges";
      const testflight =
        "once all current active ongoing ios infinitary work all merged, cut a testflight";
      seedTask(tasks, { id: "0f2238c4", title, status: "completed" });
      said("6c1d0a2e", testflight, "0f2238c4", "tool:spawn_crewmate", true);
      const follow = (id: string, followTitle: string) =>
        tasks.fileFollowup({
          id,
          originId: "0f2238c4",
          title: followTitle,
          goal: "The iOS journey passes on main again.",
          why: "testJoinAndRead timed out waiting for Appearance on main.",
          prompt: "Investigate the timeout.",
          actor: "crewmate",
        }).record;
      const found = follow("c73b4b28", "Investigate testJoinAndRead Appearance timeout on main");
      const origin = tasks.get("0f2238c4");
      const from = { kind: "from", at: origin?.createdAt, key: origin?.key, title };
      expect(tasks.capture.originAbout(found.id)).toEqual(from);
      // The first mate starting it on the finder's report names the same task.
      expect(tasks.capture.saveOrigin(found.id, { kind: "report", taskId: "0f2238c4" })).toBe(true);
      expect(tasks.capture.originAbout(found.id)).toEqual(from);
      // A message aimed at the follow-up alone still reads as the captain's.
      said("4b7e9f10", "look at the Settings shortcut first", found.id, "tool:steer_crewmate");
      expect(tasks.capture.originAbout(found.id)).toMatchObject({
        kind: "said",
        text: "look at the Settings shortcut first",
        through: 0,
      });

      // A program the crewmate started for its own work, and its part, still
      // read the message that started that work.
      seedTask(tasks, {
        id: "program",
        title: "Compare the TestFlight builds",
        status: "running",
        shape: { kind: "research", program: { script: "return null;", bound: 4 } },
      });
      tasks.graph.link("program", "0f2238c4", "discovered-from", "crewmate");
      seedTask(tasks, {
        id: "program-part",
        title: "Read the last build's log",
        status: "idle",
        parentId: "program",
      });
      expect(tasks.capture.originAbout("program")).toMatchObject({
        kind: "asked",
        text: testflight,
        through: 1,
      });
      expect(tasks.capture.originAbout("program-part")).toMatchObject({
        kind: "asked",
        text: testflight,
        through: 2,
      });
      // So does a takeover the crewmate filed, branched from the work it continues.
      const takeover = follow("takeover", "Take over: my branch");
      tasks.updateFields(takeover.id, { branchFrom: origin?.key }, "firstmate");
      expect(tasks.capture.originAbout(takeover.id)).toMatchObject({
        kind: "asked",
        text: testflight,
        through: 1,
      });
    } finally {
      db.close();
    }
  });

  // Bounded check for INF-10811's rule: the line quotes the message that
  // started a chain only when no hop between it and the card is a follow-up a
  // crewmate found; across one, it reads "From" the task beside the card's.
  it("quotes a chain's starting message unless a crewmate follow-up sits between, across every chain of up to three hops", () => {
    const { db, tasks, said } = setup();
    const kinds = ["parent", "basis", "handed", "report", "found", "program", "firstmate"] as const;
    type Hop = (typeof kinds)[number];
    const chains: Hop[][] = [];
    const extend = (chain: Hop[]): void => {
      if (chain.length) chains.push(chain);
      if (chain.length < 3) for (const kind of kinds) extend([...chain, kind]);
    };
    extend([]);
    try {
      chains.forEach((chain, index) => {
        const ids = [0, ...chain.map((_, hop) => hop + 1)].map((at) => `c${index}-t${at}`);
        const text = `ship chain ${index}`;
        seedTask(tasks, {
          id: ids[0] as string,
          title: `Chain ${index} start`,
          status: "completed",
        });
        said(`c${index}-ask`, text, ids[0] as string, "tool:spawn_crewmate", true);
        chain.forEach((hop, at) => {
          const [earlier, id] = [ids[at] as string, ids[at + 1] as string];
          const title = `Chain ${index} hop ${at + 1}`;
          if (hop === "found") {
            tasks.fileFollowup({
              id,
              originId: earlier,
              title,
              goal: "The defect is fixed.",
              why: "Found outside the task's work.",
              prompt: "Fix it.",
              actor: "crewmate",
            });
            return;
          }
          seedTask(tasks, {
            id,
            title,
            status: "idle",
            ...(hop === "parent" ? { parentId: earlier } : {}),
            ...(hop === "basis"
              ? { shape: { kind: "implement" as const, basis: tasks.get(earlier)?.key } }
              : {}),
            ...(hop === "program"
              ? {
                  shape: {
                    kind: "research" as const,
                    program: { script: "return null;", bound: 2 },
                  },
                }
              : {}),
          });
          if (hop === "handed") tasks.graph.link(earlier, id, "replaced-by", "firstmate");
          if (hop === "report") tasks.capture.saveOrigin(id, { kind: "report", taskId: earlier });
          if (hop === "program") tasks.graph.link(id, earlier, "discovered-from", "crewmate");
          if (hop === "firstmate") tasks.graph.link(id, earlier, "discovered-from", "firstmate");
        });
        const card = ids[chain.length] as string;
        const label = `chain ${chain.join(" > ")}`;
        if (!chain.includes("found")) {
          expect(tasks.capture.originAbout(card), label).toMatchObject({
            kind: "asked",
            text,
            through: chain.length,
          });
          return;
        }
        // "From" names the task beside the card's, or the task whose work it
        // took over, which the walk places ahead of it.
        let named = chain.length - 1;
        while (named > 0 && chain[named - 1] === "handed") named -= 1;
        expect(tasks.capture.originAbout(card), label).toMatchObject({
          kind: "from",
          key: tasks.get(ids[named] as string)?.key,
        });
      });
      expect(chains).toHaveLength(7 + 7 ** 2 + 7 ** 3);
    } finally {
      db.close();
    }
  });

  it("falls back to the card reply's own text and time when no typed ask row names it", () => {
    const { db, tasks, addCard, addReply } = setup();
    try {
      seedTask(tasks, { id: "reporter", title: "Reporter task", status: "completed" });
      const cardId = "card-crew-1";
      addCard(cardId, "Crewmate card", "reporter");
      const reply = addReply(cardId, "split that into a follow-up");
      seedTask(tasks, { id: "follow", title: "Follow-up task", status: "idle" });
      tasks.capture.saveOrigin("follow", { kind: "report", taskId: "reporter" });
      tasks.capture.recordStartedFromCard("follow", { cardId, reply: reply.id });

      expect(tasks.capture.originAbout("follow")).toEqual({
        kind: "replied",
        at: reply.at,
        text: "split that into a follow-up",
        cardId,
        card: "Crewmate card",
        through: 0,
      });
    } finally {
      db.close();
    }
  });

  it("upgrades an older task_events_origin partial index so startedFromCard notes are read", () => {
    const { db, tasks, addCard, addReply } = setup();
    try {
      db.exec("DROP INDEX task_events_origin");
      db.exec(
        `CREATE INDEX task_events_origin ON task_events (task_id, at, id)
         WHERE (kind = 'ask' OR (kind = 'note'
           AND CASE WHEN json_valid(data_json) THEN json_type(data_json, '$.origin') END = 'object'))`,
      );
      createQueryIndexes(db);
      const cardId = "card-upgrade";
      addCard(cardId, "Upgraded card");
      const reply = addReply(cardId, "plan this after upgrade");
      seedTask(tasks, { id: "upgraded", title: "Upgraded plan", status: "idle" });
      tasks.capture.recordStartedFromCard("upgraded", { cardId, reply: reply.id });

      expect(tasks.capture.originAbout("upgraded")).toEqual({
        kind: "replied",
        at: reply.at,
        text: "plan this after upgrade",
        cardId,
        card: "Upgraded card",
        through: 0,
      });
    } finally {
      db.close();
    }
  });

  // Bounded check for INF-9278's walk rule: across every combination of earlier
  // origin (none, starting ask, automation, wordless report), startedFromCard
  // presence (absent, present), and resolution state (typed ask + card reply,
  // card reply only, neither) on the real TaskService and CardStore.
  it("resolves started-from-card precedence across every bounded combination of earlier origins and resolution states", () => {
    const { db, tasks, addCard, addReply, said } = setup();
    let cases = 0;
    try {
      seedTask(tasks, { id: "upstream", title: "Upstream task", status: "completed" });
      said("upstream-ask", "upstream request", "upstream", "tool:spawn_crewmate", true);

      for (const earlier of ["none", "starting-ask", "automation", "wordless-report"] as const)
        for (const hasFromCard of [false, true])
          for (const resolution of ["typed-ask", "card-reply", "neither"] as const) {
            cases += 1;
            const taskId = `walk-${cases}`;
            const cardId = `card-${cases}`;
            seedTask(tasks, { id: taskId, title: `Task ${cases}`, status: "idle" });

            if (earlier === "starting-ask") {
              said(`ask-${cases}`, `direct ask ${cases}`, taskId, "tool:spawn_crewmate", true);
            } else if (earlier === "automation") {
              tasks.capture.saveOrigin(taskId, {
                kind: "automation",
                ruleId: `rule-${cases}`,
                name: `Rule ${cases}`,
                run: cases,
              });
            } else if (earlier === "wordless-report") {
              tasks.capture.saveOrigin(taskId, { kind: "report", taskId: "upstream" });
            }

            let replyLine = 999;
            let replyAt = 0;
            const typedAt = 9_000 + cases;
            if (resolution !== "neither") {
              addCard(cardId, `Card ${cases}`);
              const msg = addReply(cardId, `reply words ${cases}`);
              replyLine = msg.id;
              replyAt = msg.at;
            }
            if (resolution === "typed-ask") {
              tasks.capture.openAsk({
                id: `typed-${cases}`,
                text: `typed ask ${cases}`,
                at: typedAt,
                typedUnder: { cardId, line: replyLine },
              });
              tasks.capture.closeAsk(`typed-${cases}`, "closed");
              tasks.capture.markAnswered(`typed-${cases}`, null);
            }
            if (hasFromCard) {
              tasks.capture.recordStartedFromCard(taskId, { cardId, reply: replyLine });
            }

            const label = `earlier=${earlier}, fromCard=${hasFromCard}, resolution=${resolution}`;
            const line = tasks.capture.originAbout(taskId);
            if (earlier === "starting-ask") {
              expect(line, label).toMatchObject({
                kind: "asked",
                text: `direct ask ${cases}`,
                through: 0,
              });
            } else if (earlier === "automation") {
              expect(line, label).toMatchObject({
                kind: "automation",
                name: `Rule ${cases}`,
                through: 0,
              });
            } else if (hasFromCard && resolution === "typed-ask") {
              expect(line, label).toEqual({
                kind: "replied",
                at: typedAt,
                text: `typed ask ${cases}`,
                cardId,
                card: `Card ${cases}`,
                through: 0,
              });
            } else if (hasFromCard && resolution === "card-reply") {
              expect(line, label).toEqual({
                kind: "replied",
                at: replyAt,
                text: `reply words ${cases}`,
                cardId,
                card: `Card ${cases}`,
                through: 0,
              });
            } else if (earlier === "wordless-report") {
              expect(line, label).toMatchObject({
                kind: "asked",
                text: "upstream request",
                through: 1,
              });
            } else {
              expect(line, label).toBeUndefined();
            }
            if (resolution === "typed-ask") {
              expect(
                tasks.capture.openThreadAsks().some((a) => a.id === `typed-${cases}`),
                label,
              ).toBe(false);
            }
          }
      expect(cases).toBe(24);
    } finally {
      db.close();
    }
  });

  // Issue #618 / INF-9632: a reply typed under an older card that starts new
  // work names that card and keeps its id, and a click origin also keeps cardId.
  it("names and links the source card for a typed-under-card ask and keeps cardId on chose", () => {
    const { db, tasks, addCard, addReply } = setup();
    try {
      const draftCardId = "card-release-draft";
      addCard(draftCardId, "Release notes draft is ready");
      const reply = addReply(draftCardId, "update this");

      seedTask(tasks, { id: "reply-work", title: "Update release notes", status: "idle" });
      tasks.capture.openAsk({
        id: "ask-reply",
        text: "update this",
        at: 2_000,
        typedUnder: { cardId: draftCardId, line: reply.id },
      });
      tasks.capture.attachAsk("ask-reply", "reply-work", "tool:spawn_crewmate", true);
      tasks.capture.closeAsk("ask-reply", "closed");

      expect(tasks.capture.originAbout("reply-work")).toEqual({
        kind: "replied",
        at: 2_000,
        text: "update this",
        cardId: draftCardId,
        card: "Release notes draft is ready",
        through: 0,
      });

      seedTask(tasks, { id: "click-work", title: "Publish release notes", status: "idle" });
      tasks.capture.saveOrigin("click-work", {
        kind: "chose",
        cardId: draftCardId,
        card: "Release notes draft is ready",
        choice: "Publish",
      });

      expect(tasks.capture.originAbout("click-work")).toMatchObject({
        kind: "chose",
        cardId: draftCardId,
        card: "Release notes draft is ready",
        choice: "Publish",
        through: 0,
      });
    } finally {
      db.close();
    }
  });
});
