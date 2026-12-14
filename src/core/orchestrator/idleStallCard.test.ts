/**
 * The host's stall card names the task's pull request with its link (outside
 * issue #407, reproduced by INF-10929): on stable 0.8.13 the card repeated a
 * crewmate's "PR #412" as plain text though the record held the page.
 */

import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { raiseStallCard } from "./idleStallCard";

/** Dec 8, 2026, 6:00 PM UTC. */
const T0 = Date.UTC(2026, 11, 8, 18, 0);
const PR_URL = "https://github.com/octo/chart/pull/412";

function stalledTask(pullRequest?: { prNumber: number; prUrl: string }) {
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => T0 });
  const inbox = new InboxStore(db, { now: () => T0 });
  const record = seedTask(tasks, {
    id: "chart",
    title: "Draw the chart's legend",
    branch: "inf/draw-chart-legend",
    status: "idle",
    createdAt: T0,
  });
  if (pullRequest) tasks.delivery.recordChangeEvidence(record.id, pullRequest);
  tasks.turns.recordReport(record.id, {
    text: "Opened PR #412 and its checks wait for a free runner.",
    declared: {
      workWait: {
        observation: "PR #412's checks have waited two hours for a runner.",
        cheapestWay: "Free a runner.",
      },
    },
  });
  const raised: Card[] = [];
  raiseStallCard(
    {
      tasks,
      inbox,
      recordSort: (_task, _title, _wake, _verdict, _reason, _rule, effect) => effect(),
      raiseCard: (card) => raised.push(card),
    },
    tasks.get(record.id) ?? record,
    false,
    T0,
  );
  return raised;
}

describe("the host's stall card", () => {
  it("links the pull request the task's record names", () => {
    const [card] = stalledTask({ prNumber: 412, prUrl: PR_URL });
    expect(card?.body).toContain(
      `<p>Its pull request is <a class="inf-mono" href="${PR_URL}">PR #412</a>.</p>`,
    );
  });

  it("names no pull request when the record holds none", () => {
    const [card] = stalledTask();
    expect(card?.body).toBeDefined();
    expect(card?.body).not.toContain("<a ");
    expect(card?.body).not.toContain("Its pull request is");
  });
});
