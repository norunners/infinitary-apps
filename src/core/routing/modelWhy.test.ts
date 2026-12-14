import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelPin } from "@shared/quota";
import { type TaskModelWhy, taskFactsOf } from "@shared/taskFacts";
import { describe, expect, it } from "vitest";
import {
  MODEL_WHY_RECORDS,
  type ModelWhyRecord,
  routeModelWhyRecord,
} from "../../../tests/e2e/modelWhyRecords";
import { freshDatabase } from "../../../tests/helpers/database";
import { DecisionStore, type RoutingCandidateFact } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { TaskService } from "../tasks/taskService";
import { modelChoiceOf } from "./modelChoice";
import { modelReasonOf } from "./modelReason";

// INF-11730, the captain's drawing A: Why this model draws the kind of work,
// then the level it asked for, then the model, each with why, from the
// decision's saved facts alone; an older record draws what it has and
// invents no reason. The rows are eight real routing decisions
// (`tests/fixtures/why-this-model/README.md`).
type Row = {
  key: string;
  rule: string;
  bucket: string;
  served: string;
  provider: string;
  model: string;
  shape: { kind: string; deliverable?: string };
  facts: { kind: "routing-candidates"; candidates: RoutingCandidateFact[] } | null;
};
const ROWS: Row[] = JSON.parse(
  readFileSync(join(__dirname, "../../../tests/fixtures/why-this-model/routing-rows.json"), "utf8"),
);

const nameOf = (model: string) => model.split("/")[1] ?? model;

/** The drawing's words for a task whose routing row is `row`, as saved. */
function drawn(row: Row): TaskModelWhy | null {
  const decisions = new DecisionStore(freshDatabase());
  decisions.recordRouting({
    taskId: row.key,
    rule: row.rule,
    reasons: [],
    provider: row.provider,
    model: row.model,
    bucket: row.bucket,
    served: row.served,
    ...(row.facts ? { facts: row.facts } : {}),
  } as Parameters<DecisionStore["recordRouting"]>[0]);
  const model = `${row.provider}/${row.model}`;
  const decidedBy = (row.facts as { selection?: { decidedBy?: string } } | null)?.selection
    ?.decidedBy;
  // The task named or pinned the model these rows chose; the export kept the decision, not the task.
  const shape = {
    ...row.shape,
    ...(decidedBy === "named" ? { override_model_id: row.model } : {}),
  };
  const pins: ModelPin[] =
    decidedBy === "pinned" ? [{ provider: row.provider, id: row.model }] : [];
  const task = { id: row.key, model, shape, parentId: null };
  const modelReason = modelReasonOf(task as never, {
    decisions,
    pins: () => pins,
    keyOf: () => undefined,
  });
  const modelChoice = modelChoiceOf(task, decisions);
  return taskFactsOf(
    { key: row.key, title: row.key, model, status: "done", modelReason, modelChoice } as never,
    nameOf,
  ).why;
}

/** What a reader sees: each step's value and note, and every other model's row. */
function seen(why: TaskModelWhy | null) {
  return {
    kind: why?.kind ?? null,
    level: why?.level ?? null,
    model: why?.model.note ?? null,
    others: [
      ...(why?.comparison?.candidates.filter((candidate) => !candidate.picked) ?? []),
      ...(why?.comparison?.dropped ?? []),
    ].map((other) => ({ name: other.name, note: other.note, dimmed: other.dimmed })),
    unplaced: why?.comparison?.unplaced ?? null,
  };
}

const row = (key: string): Row => {
  const found = ROWS.find((each) => each.key === key);
  if (!found) throw new Error(`no row ${key}`);
  return found;
};

describe("Why this model over the eight real routing rows (INF-11730)", () => {
  it("draws a fix not yet reproduced: Fix, then Hard, then the only model there", () => {
    expect(seen(drawn(row("INF-11731")))).toEqual({
      kind: { used: true, word: "Fix", note: "Not reproduced yet" },
      level: {
        used: true,
        asked: "high",
        served: "high",
        note: "This kind of work asks for Hard",
      },
      model: "The only model at Hard that could take it",
      others: [],
      unplaced: null,
    });
  });

  it("draws a review that fell from Hard, the used-up model dimmed with why", () => {
    const why = seen(drawn(row("INF-9296")));
    expect(why).toEqual({
      kind: { used: true, word: "Review", note: null },
      level: {
        used: true,
        asked: "high",
        served: "medium",
        note: "No model at Hard could take it",
      },
      model: "The only model at Normal that could take it",
      others: [{ name: "claude-opus-5-5", note: expect.any(String), dimmed: true }],
      unplaced: null,
    });
    expect(why.others[0]?.note).toMatch(/^Used up until /);
  });

  it("draws a build that fell to Simple, decided by allowance band", () => {
    expect(seen(drawn(row("INF-10759")))).toEqual({
      kind: { used: true, word: "Build", note: "From a verified plan" },
      level: {
        used: true,
        asked: "medium",
        served: "low",
        note: "No model at Normal could take it",
      },
      model: "More allowance to spare than gemini-4-neon",
      others: [{ name: "gemini-4-neon", note: null, dimmed: false }],
      unplaced: null,
    });
  });

  it("draws a lookup decided by spend priority", () => {
    expect(seen(drawn(row("INF-11696")))).toEqual({
      kind: { used: true, word: "Lookup", note: null },
      level: { used: true, asked: "low", served: "low", note: "This kind of work asks for Simple" },
      model: "Same outlook; its allowance is likelier to go unused",
      others: [{ name: "gpt-6.2-sol", note: null, dimmed: false }],
      unplaced: null,
    });
  });

  it("dims the builder's model a review left out", () => {
    expect(seen(drawn(row("INF-3271"))).others).toEqual([
      { name: "claude-opus-5-5", note: "Left out: the builder's provider", dimmed: true },
    ]);
  });

  it("skips kind and difficulty for a named model", () => {
    expect(seen(drawn(row("INF-11692")))).toEqual({
      kind: { used: false },
      level: { used: false },
      model: "You named this model",
      others: [],
      unplaced: null,
    });
  });

  it("draws only the model for a level a program chose, which no reason holds", () => {
    expect(seen(drawn(row("INF-5691")))).toEqual({
      kind: null,
      level: null,
      model: "No reading, so the usual order decided",
      others: [{ name: "gpt-6.1-terra", note: null, dimmed: false }],
      unplaced: null,
    });
  });

  it("says a pinned model was pinned, with what the work still asked for", () => {
    expect(drawn(row("INF-8132"))?.line).toBe("You pinned this model in Settings");
    expect(seen(drawn(row("INF-8132")))).toMatchObject({
      kind: { used: true, word: "Review" },
      level: { used: true, asked: "high", served: "high" },
      model: "Pinned in Settings",
    });
  });
});

describe("a decision saved today keeps each model's levels and outcome (INF-11730)", () => {
  /** Routes a record through the real router into fresh stores and reads its drawing. */
  function routed(record: ModelWhyRecord) {
    const db = freshDatabase();
    const tasks = new TaskService({ db });
    const decisions = new DecisionStore(db);
    const settings = new SettingsStore(db);
    expect(routeModelWhyRecord(record, { tasks, decisions, settings }, () => "acct")).toEqual(
      record.chosen,
    );
    const task = tasks.get(record.id);
    if (!task) throw new Error("no task");
    const facts = decisions.routingFacts(
      decisions.routing({ taskIds: [record.id] }).at(-1)?.id ?? 0,
    );
    const modelReason = modelReasonOf(task, {
      decisions,
      pins: () => settings.getRoutingSettings().pins,
      keyOf: () => undefined,
    });
    const modelChoice = modelChoiceOf(task, decisions);
    const why = taskFactsOf({ ...task, modelReason, modelChoice } as never, nameOf).why;
    return { facts, why: seen(why), modelReason };
  }

  it("saves every placed model's levels and what became of it, and counts the models at no level", () => {
    const { facts } = routed(MODEL_WHY_RECORDS.reviewFell);
    expect(facts).toMatchObject({ unplaced: 2 });
    const byModel = Object.fromEntries(
      (facts?.kind === "routing-candidates" ? facts.candidates : []).map((fact) => [
        fact.model,
        { levels: fact.levels, outcome: fact.outcome },
      ]),
    );
    const [opus, neon, sonnet, sol, fable, astra] = MODEL_WHY_RECORDS.reviewFell.offered.map(
      (model) => model.id,
    );
    expect(byModel).toEqual({
      [opus as string]: { levels: ["high", "medium"], outcome: "used-up" },
      [neon as string]: { levels: ["medium"], outcome: "chosen" },
      [sonnet as string]: { levels: ["low"], outcome: "not-reached" },
      [sol as string]: { levels: ["low"], outcome: "not-reached" },
      [fable as string]: { levels: ["premium"], outcome: "not-reached" },
      [astra as string]: { levels: ["premium"], outcome: "not-reached" },
    });
  });

  it("says the level fell because every model there had used its allowance up", () => {
    const { why, modelReason } = routed(MODEL_WHY_RECORDS.reviewFell);
    expect(modelReason).toMatchObject({
      work: "review",
      asked: "high",
      served: "medium",
      fell: "used-up",
    });
    expect(why.level).toEqual({
      used: true,
      asked: "high",
      served: "medium",
      note: "Every model at Hard had used up its allowance",
    });
    const opus = MODEL_WHY_RECORDS.reviewFell.offered[0]?.id;
    expect(why.others).toEqual([{ name: opus, note: "Used up", dimmed: true }]);
  });

  it("counts the offered models a fix's level could never reach", () => {
    const { why } = routed(MODEL_WHY_RECORDS.fixOneHard);
    expect(why).toMatchObject({
      kind: { used: true, word: "Fix" },
      model: "The only model at Hard that could take it",
      others: [],
      unplaced: 4,
    });
  });
});
