import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/** One of the captain's messages and the title of the first mate's note answering it. */
type Answered = { ask: string; title: string };

/**
 * What the card-asked-line test's story reads back: a short message, then a
 * long one, then work an automation filed, work filed from a click, and work
 * that came from a task nobody asked for in words (INF-2326).
 */
type Input = {
  short: Answered;
  long: Answered;
  automation: { name: string; title: string };
  click: { card: string; choice: string; written: string; title: string };
  reply: { card: string; words: string; title: string };
  from: { parent: string; title: string };
};

/** Each note's thread, read when it shows or is prepared. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", ["asked-short"]],
  ["inf:cards:thread", ["asked-long"]],
  ["inf:cards:thread", ["asked-automation"]],
  ["inf:cards:thread", ["asked-click"]],
  ["inf:cards:thread", ["asked-reply"]],
  ["inf:cards:thread", ["asked-from"]],
  ["inf:cards:thread", ["card-draft"]],
  ["inf:cards:past", ["card-plan"]],
];

/**
 * Two messages of the captain's, each answered on the first mate's own note
 * through the question record filed for it, which the message attached to
 * (INF-1610, INF-2714), the short one on top. The other three notes are
 * each raised on the work whose origin they show: a first mate card reads
 * its line from its own record, never from a task it only names.
 */
export default function seed(
  userDataDir: string,
  { short, long, automation, click, reply, from }: Input,
): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const cards = new CardStore(db);
    for (const [name, answered, priority] of [
      ["short", short, 60],
      ["long", long, 50],
    ] as const) {
      const task = tasks.capture.fileQuestion({
        id: `asked-${name}-task`,
        title: answered.title,
        outcome: null,
        cardId: `asked-${name}`,
      });
      tasks.capture.openAsk({ id: `ask-${name}`, text: answered.ask });
      tasks.capture.attachAsk(`ask-${name}`, task.id, "tool:emit_card", true);
      tasks.capture.closeAsk(`ask-${name}`, "closed");
      cards.upsert({
        id: `asked-${name}`,
        author: "firstmate",
        meta: "firstmate",
        priority,
        title: answered.title,
        body: "<p>The stack now keeps a card you replied under in its place while its author answers.</p>",
        status: "ready",
        createdAt: Date.now(),
        actions: [],
      });
    }
    seedTask(tasks, { id: "asked-automation-task", title: automation.title, status: "completed" });
    tasks.capture.saveOrigin("asked-automation-task", {
      kind: "automation",
      ruleId: "rule-nightly",
      name: automation.name,
    });
    cards.upsert({
      id: "card-plan",
      author: "firstmate",
      meta: "firstmate",
      priority: 10,
      title: click.card,
      body: "<p>Pick the improvements you want filed.</p>",
      status: "ready",
      createdAt: Date.now() - 120_000,
      actions: [{ id: "file", label: click.choice, default: true }],
    });
    cards.resolve("card-plan", "file");

    seedTask(tasks, { id: "asked-click-task", title: click.title, status: "completed" });
    tasks.capture.saveOrigin("asked-click-task", {
      kind: "chose",
      cardId: "card-plan",
      card: click.card,
      choice: click.choice,
      written: click.written,
    });

    cards.upsert({
      id: "card-draft",
      author: "firstmate",
      meta: "firstmate",
      priority: 10,
      title: reply.card,
      body: "<p>Review the release notes draft and reply with any edits.</p>",
      status: "ready",
      createdAt: Date.now() - 180_000,
      actions: [],
    });
    const replyLine = cards.appendMessage({
      cardId: "card-draft",
      who: "captain",
      text: reply.words,
      at: Date.now() - 60_000,
    });

    seedTask(tasks, { id: "asked-reply-task", title: reply.title, status: "completed" });
    tasks.capture.openAsk({
      id: "ask-reply",
      text: reply.words,
      typedUnder: { cardId: "card-draft", line: replyLine.id },
    });
    tasks.capture.attachAsk("ask-reply", "asked-reply-task", "tool:spawn_crewmate", true);
    tasks.capture.closeAsk("ask-reply", "closed");
    tasks.capture.recordStartedFromCard("asked-reply-task", {
      cardId: "card-draft",
      reply: replyLine.id,
    });

    seedTask(tasks, { id: "asked-from-parent", title: from.parent, status: "completed" });
    seedTask(tasks, {
      id: "asked-from-task",
      title: from.title,
      status: "completed",
      parentId: "asked-from-parent",
    });
    for (const [name, title, priority] of [
      ["automation", automation.title, 40],
      ["click", click.title, 30],
      ["reply", reply.title, 25],
      ["from", from.title, 20],
    ] as const) {
      tasks.capture.recordCardRaised(`asked-${name}-task`, {
        cardId: `asked-${name}`,
        kind: "note",
        title,
      });
      cards.upsert({
        id: `asked-${name}`,
        author: "firstmate",
        meta: "firstmate",
        priority,
        title,
        body: "<p>I checked it and nothing else needs your attention.</p>",
        status: "ready",
        createdAt: Date.now(),
        actions: [],
      });
    }
  } finally {
    db.close();
  }
}
