import { existsSync } from "node:fs";
import { join } from "node:path";
import type { GateRecord } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import type { DecisionModelCatalogRow, DecisionsSettings } from "@shared/decisions";
import { DECISION_APPROVAL_VERSION } from "@shared/decisionUses";
import { type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StubApi } from "../../../tests/helpers/anthropicDialect";
import { PI_CONTRACT_MODEL, piContractWorld } from "../../../tests/helpers/piContractWorld";
import { piStubRuntime } from "../../../tests/helpers/piStubRuntime";
import {
  placedContractCleanup,
  placedContractWorld,
} from "../../../tests/helpers/placedContractWorld";
import {
  CREWMATE_TASK,
  crewmateOn,
  startContractApi,
} from "../../../tests/helpers/sessionContract";
import { type DecisionModel, DecisionModels } from "../decisions/decisionModel";
import { ActionGate } from "../policy/actionGateService";
import { blockedText } from "../policy/actionOrder";
import type { ModelSession } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";

/**
 * The captain's words: "these model calls all go to the decision model,
 * whatever that is in the user's settings". A Pi crewmate held on a computer
 * that runs work, under Automatic review: its shell command crosses to the
 * home over the real connection, the home's action gate asks the review on
 * the decision model picked in Settings, and that model's verdict decides
 * the command on the computer that runs it.
 */

let api: StubApi;
const opened: ModelSession[] = [];

beforeAll(async () => {
  api = await startContractApi();
});

afterAll(async () => {
  await api.close();
});

afterEach(async () => {
  for (const session of opened.splice(0)) {
    session.dispose();
    await session.closed();
  }
  await placedContractCleanup();
});

const TASK = {
  id: CREWMATE_TASK,
  title: "Count the rivets",
  goal: "Count the rivets on the hull and report the number",
} as unknown as TaskRecord;

/** Jev picked as the decision model and approved on the screen that lists this use. */
const PICKED: DecisionsSettings = {
  version: 1,
  answerer: { kind: "native", id: "jev" },
  egress: { jev: { enabled: true, consentedVersion: DECISION_APPROVAL_VERSION } },
};

async function reviewedOnWorkComputer(
  verdict: string,
  options: { home?: CrewApproval["mode"]; policy?: () => EffectivePolicy } = {},
) {
  const home = options.home ?? "auto";
  const world = await placedContractWorld(
    await piContractWorld(api, await piStubRuntime(api.url, PI_CONTRACT_MODEL)),
    options.policy ? { policy: options.policy } : {},
  );
  const marker = join(world.homeDir, "reviewed-ran.txt");
  const picked: string[] = [];
  const own: string[] = [];
  const jev: DecisionModel = {
    id: "jev",
    native: true,
    decide: async (_caller, state, questions) => {
      picked.push(String(state.facts?.action_input ?? ""));
      return {
        answers: Object.fromEntries(
          Object.keys(questions).map((key) => [
            key,
            { value: verdict, outcome: "answered" as const, source: "jev/v1", version: "ar1-x" },
          ]),
        ),
        usage: [],
      };
    },
  };
  const ownModels: DecisionModel = {
    id: "adapted",
    native: false,
    decide: async (_caller, state) => {
      own.push(String(state.facts?.action_input ?? ""));
      return { answers: {}, usage: [] };
    },
  };
  let uses = {};
  // Answers both shapes of DecisionKeys: the key-file one (read) and the
  // Secrets one (model, with set and remove resolving), so this file builds
  // on either side of the native keys' move into Secrets; passed as a value,
  // never a literal, so neither shape's excess-property check refuses it.
  const keys = {
    has: () => true,
    read: () => "ts-stand-in-key",
    model: (
      row: DecisionModelCatalogRow,
      create: (row: DecisionModelCatalogRow, key: string) => DecisionModel,
    ) => create(row, "ts-stand-in-key"),
    set: async () => {},
    remove: async () => {},
  };
  const decisions = new DecisionModels({
    settings: {
      getDecisions: () => PICKED,
      setDecisions: () => {},
      getDecisionUses: () => uses,
      setDecisionUses: (next) => {
        uses = next;
      },
    },
    adapted: ownModels,
    createNative: () => jev,
    keys,
  });
  const records: GateRecord[] = [];
  const grants = new Map<string, string>();
  const gate = new ActionGate({
    task: (id) => (id === TASK.id ? TASK : undefined),
    approval: () => ({ mode: home }),
    grant: (_task, key) => grants.get(key),
    spendGrant: (_task, card, key) => grants.get(key) === card && grants.delete(key),
    transcript: () => [],
    trusted: async () => [],
    models: decisions,
    record: (_task, record) => records.push(record),
  });
  const machine = world.machine ?? "";
  // A new conversation each time, since the stub model asks for the tool
  // only in a conversation that holds no tool result yet.
  const attempt = async () => {
    for (const session of opened.splice(0)) {
      session.dispose();
      await session.closed();
    }
    world.answer({ tool: "bash", args: { command: `touch '${marker}'` }, answer: "left" });
    const spec = crewmateOn(world);
    const session = await world.factory.open({
      ...spec,
      ...(spec.shape.turns === "rolling"
        ? { shape: { ...spec.shape, record: { ...spec.shape.record, fresh: true } } }
        : {}),
      approval: () => ({ mode: home }),
      actionGate: (action, signal, approval) =>
        gate.decide(TASK.id, machine, action, signal, approval),
    });
    opened.push(session);
    await session.prompt("Count the rivets.");
  };
  await attempt();
  return { world, marker, picked, own, records, machine, grants, attempt };
}

describe("a crewmate on a computer that runs work, under Automatic review", () => {
  it("is reviewed by the picked decision model, whose block stops the command there", async () => {
    const run = await reviewedOnWorkComputer("block-data");
    expect(run.machine).not.toBe("");
    expect(existsSync(run.marker)).toBe(false);
    expect(run.picked).toHaveLength(1);
    expect(run.picked[0]).toContain("reviewed-ran.txt");
    expect(run.own).toEqual([]);
    expect(run.records).toEqual([
      expect.objectContaining({
        runtime: "pi",
        tool: "bash",
        run: false,
        step: "reviewer",
        review: "block-data",
        source: "jev/v1",
      }),
    ]);
    const [record] = run.records;
    if (!record) throw new Error("No verdict recorded.");
    expect(run.world.served()[1]?.said).toContain(blockedText(record, record.key));
  });

  it("is reviewed by the picked decision model, whose allow runs the command there", async () => {
    const run = await reviewedOnWorkComputer("allow");
    expect(existsSync(run.marker)).toBe(true);
    expect(run.picked).toHaveLength(1);
    expect(run.own).toEqual([]);
    expect(run.records).toEqual([
      expect.objectContaining({ run: true, step: "reviewer", review: "allow", source: "jev/v1" }),
    ]);
  });
});

/**
 * The approved plan: no model runs in a mode its policy forbids, and a
 * computer's own policy holds before its home has read it
 * (docs/managed-policy.md, "A session's own computer"). The work computer's
 * policy allows only Ask first; the home, not having read it, decides under
 * Full access or Automatic review with a reviewer that allows the command.
 */
describe("a crewmate on a computer whose own policy allows only Ask first", () => {
  const ASK_ONLY = (): EffectivePolicy => ({ ...NO_POLICY, allowedApprovalModes: ["ask"] });
  for (const home of ["full", "auto"] as const)
    it(`runs a command only on the captain's yes while its home decides under ${home}`, async () => {
      const run = await reviewedOnWorkComputer("allow", { home, policy: ASK_ONLY });
      expect(existsSync(run.marker)).toBe(false);
      expect(run.picked).toEqual([]);
      expect(run.records).toEqual([
        expect.objectContaining({
          runtime: "pi",
          tool: "bash",
          run: false,
          step: "ask",
          mode: "ask",
        }),
      ]);
      const [stop] = run.records;
      if (!stop) throw new Error("No stop recorded.");
      run.grants.set(stop.key, "card-yes");
      await run.attempt();
      expect(existsSync(run.marker)).toBe(true);
      expect(run.records.at(-1)).toMatchObject({ run: true, step: "consent", mode: "ask" });
      expect(run.grants.size).toBe(0);
    });
});
