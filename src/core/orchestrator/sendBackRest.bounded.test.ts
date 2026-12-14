import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  candidateHead,
  declareMergeRepair,
  keptMergeRests,
  type LineageFacts,
  recordSentBack,
} from "./mergeAuthorization";

/**
 * The rule (INF-12070's fix 1; docs/forge.md, "A change sent back"): a kept
 * merge approval never counts as resting in the batch line while a send-back
 * of a version it covers stands that its crewmate has not answered - by a
 * repair the approval accepted after the send-back, or, where the approval
 * already covered a newer version than the one sent back, by declaring that
 * newer version answers it. A send-back of a version the approval never
 * covered asks nothing of it.
 *
 * A bounded check: every sequence of up to four events from five - the
 * crewmate's repair to a new version, a send-back of the approval's newest
 * version, a send-back of its approved head, a send-back of a version it
 * never covered, and the crewmate's same-version answer - runs through the
 * host's own `recordSentBack`, `declareMergeRepair` and `keptMergeRests` on
 * a task record. The expected answer is worked out from the rule's words over
 * the events, never from the code's own reading.
 */

const EVENTS = ["repair", "send-tip", "send-approved", "send-other", "answer"] as const;
type Event = (typeof EVENTS)[number];

const APPROVED = "a".repeat(40);
const OTHER = "f".repeat(40);
const BASE = "0".repeat(40);
const version = (index: number) => index.toString(16).padStart(40, "c");

const FACTS: LineageFacts = {
  known: true,
  toHeadHere: true,
  baseInTo: true,
  approvedPaths: ["src/parser.ts"],
  repairedPaths: ["src/parser.ts"],
};

function* sequences(bound: number, prefix: Event[] = []): Generator<Event[]> {
  yield prefix;
  if (prefix.length === bound) return;
  for (const event of EVENTS) yield* sequences(bound, [...prefix, event]);
}

function approval(): MergeAuthorization {
  return {
    version: 1,
    id: "approval-1",
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: "card-done", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "acme",
      name: "meter",
      branch: "inf/parser",
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: APPROVED,
    lineage: [],
    proceedWithOpen: false,
    status: "standing",
  };
}

/** The rule's own reading of the events: owed, the version sent back, the newest covered version. */
type Model = { owed: boolean; sent?: string; tip: string };

describe("a change sent back from its batch rests only once its crewmate answers it (INF-12070)", () => {
  it("never rests in line while a send-back of a covered version is unanswered, for every sequence of up to four events", () => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1, strict: true });
    const task = seedTask(tasks, {
      id: "own",
      title: "Parse dates",
      status: "running",
      repoId: "r1",
    });
    const wrong: string[] = [];
    let cases = 0;
    let owedCases = 0;
    let answered = 0;
    for (const events of sequences(4)) {
      cases++;
      seedDelivery(tasks, task.id, { mergeAuthorization: approval() });
      const model: Model = { owed: false, tip: APPROVED };
      let clock = 10;
      let made = 0;
      for (const event of events) {
        clock += 10;
        const kept = tasks.get(task.id)?.delivery?.mergeAuthorization;
        if (!kept) throw new Error("the approval went missing");
        if (event === "repair") {
          const toHead = version(++made);
          const answer = declareMergeRepair(
            tasks,
            task.id,
            {
              fromHead: candidateHead(kept),
              toHead,
              newBase: BASE,
              impact: "none",
              changedPaths: [],
              evidence: "rebuilt on the default branch",
              validation: "the unit tests",
            },
            FACTS,
            clock,
          );
          if (!answer.text.startsWith("Repair accepted"))
            wrong.push(`${events.join(", ")}: repair refused: ${answer.text}`);
          model.tip = toHead;
          model.owed = false;
        } else if (event === "answer") {
          const tip = candidateHead(kept);
          const answer = declareMergeRepair(
            tasks,
            task.id,
            {
              fromHead: tip,
              toHead: tip,
              newBase: BASE,
              impact: "none",
              changedPaths: [],
              evidence: "the newer version already repairs it",
              validation: "the checks the project names for a sent-back change",
            },
            FACTS,
            clock,
          );
          const expected = model.owed && model.sent !== model.tip;
          if (answer.read !== expected)
            wrong.push(
              `${events.join(", ")}: answer expected ${expected ? "accepted" : "refused"}, got ${answer.text}`,
            );
          if (expected) {
            model.owed = false;
            answered++;
          }
        } else {
          const head =
            event === "send-tip" ? model.tip : event === "send-approved" ? APPROVED : OTHER;
          recordSentBack(tasks, task.id, head, clock);
          if (event !== "send-other") {
            model.owed = true;
            model.sent = head;
          }
        }
      }
      // The line holds the approval's newest version, as the batch line's wait records it.
      const kept = tasks.get(task.id)?.delivery?.mergeAuthorization;
      if (!kept) throw new Error("the approval went missing");
      const delivery = {
        mergeAuthorization: {
          ...kept,
          waiting: { on: "queue" as const, head: model.tip, at: clock },
        },
      };
      const rests = keptMergeRests(delivery as Parameters<typeof keptMergeRests>[0]);
      if (model.owed) owedCases++;
      if (rests !== !model.owed)
        wrong.push(
          `${events.join(", ") || "nothing"}: expected ${model.owed ? "not resting" : "resting"}`,
        );
    }
    expect(wrong).toEqual([]);
    // The bound: 1 + 5 + 25 + 125 + 625 sequences, and both sides of the rule were reached.
    expect(cases).toBe(781);
    expect(owedCases).toBeGreaterThan(0);
    expect(cases).toBeGreaterThan(owedCases);
    expect(answered).toBeGreaterThan(0);
  });
});
