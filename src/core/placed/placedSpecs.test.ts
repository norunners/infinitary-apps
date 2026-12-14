import type { PlacedSpec } from "@shared/work";
import { expect, it, vi } from "vitest";
import {
  askedSpec,
  askReopen,
  type HeldSpec,
  type OpenTakes,
  openOutcome,
  type ReopenProgress,
  reopenedSpec,
  routedSpec,
} from "./placedSpecs";

const STARTER = { provider: "openai-codex", id: "gpt-6.1-starter" };

/** The spec a reopen asks an older computer for, on the model the task had. */
const asked = {
  model: STARTER,
  binding: { backend: "pi", accountId: "acct_codex" },
  thinking: { level: "medium" },
  tools: ["report"],
  instructions: "Fix the footer.",
} as unknown as PlacedSpec;

// INF-5438 round 10 finding 8: an older computer believed to hold the task's
// conversation may open anew instead of reattaching, so what it answers is
// marked refused before it is asked and checked as opened anew: when the
// starter left every level while that open was asked, it takes no words.
it("checks what an older computer holding the conversation answers as opened anew", async () => {
  const progress: ReopenProgress = { asked, anew: false };
  const creating = vi.fn();
  const answer = await askReopen(progress, {
    reattachOnly: false,
    held: true,
    refused: false,
    ours: () => true,
    ask: async () => ({ state: { model: STARTER } }),
    route: async () => undefined,
    letGo: vi.fn(),
    creating,
  });
  expect(answer).toEqual({ state: { model: STARTER } });
  expect(creating).toHaveBeenCalledOnce();
  const letGo = vi.fn();
  const kept = vi.fn(async () => false);
  expect(
    await reopenedSpec(
      progress,
      { model: STARTER },
      { ours: () => true, letGo, refuse: vi.fn(), kept },
    ),
  ).toBe(false);
  expect(kept).toHaveBeenCalledOnce();
  expect(letGo).toHaveBeenCalledOnce();
});

// INF-7694: a part whose named model sits at premium without its program's
// premium ask routes to "wait" (`CrewSupervisor.reopenModel`). A computer that
// keeps only what it holds still reattaches to it; one that holds nothing is
// asked for no new conversation, and the task's next turn holds it instead.
it("reattaches to what a computer holds while its task waits for a model, and opens nothing new", async () => {
  const ask = vi.fn(async (_spec: PlacedSpec) => ({ state: { model: STARTER } }));
  const kept = await askReopen(
    { asked, anew: false },
    {
      reattachOnly: true,
      held: false,
      refused: false,
      ours: () => true,
      ask,
      route: async () => "wait" as const,
      letGo: vi.fn(),
      creating: vi.fn(),
    },
  );
  expect(kept).toEqual({ state: { model: STARTER } });
  expect(ask.mock.calls.map(([spec]) => spec.reattach)).toEqual([true]);

  const letGo = vi.fn();
  const none = vi.fn(async (spec: PlacedSpec) =>
    spec.reattach ? ({ needsOpen: true } as const) : { state: { model: STARTER } },
  );
  const opened = await askReopen(
    { asked, anew: false },
    {
      reattachOnly: true,
      held: false,
      refused: false,
      ours: () => true,
      ask: none,
      route: async () => "wait" as const,
      letGo,
      creating: vi.fn(),
    },
  );
  expect(opened).toBeUndefined();
  expect(none.mock.calls.map(([spec]) => spec.reattach)).toEqual([true]);
  expect(letGo).toHaveBeenCalledOnce();
});

// INF-5438 round 11 finding 7: an open's answer is read as exactly one
// outcome; an empty answer, or one the home did not ask for, says nothing
// sure about what opened there and is never leave to open anew.
it("reads an open's answer only as its state, an asked-for needsOpen or an asked-for notOpened", () => {
  const state = { model: STARTER };
  expect(openOutcome({ state }, {})).toEqual({ state });
  expect(openOutcome({ needsOpen: true }, { reattach: true })).toEqual({ needsOpen: true });
  expect(openOutcome({ notOpened: "no sign-in" }, { notOpened: true })).toEqual({
    notOpened: "no sign-in",
  });
  expect(() => openOutcome({}, { reattach: true, notOpened: true })).toThrow("nothing sure");
  expect(() => openOutcome({ needsOpen: true }, {})).toThrow("nothing sure");
  expect(() => openOutcome({ notOpened: "no sign-in" }, {})).toThrow("nothing sure");
  expect(() => openOutcome({ state, needsOpen: true }, { reattach: true })).toThrow("nothing sure");
});

// INF-7003's fix: Max is a reasoning level above Extra high, and a computer
// that runs work on an older build refuses a spec naming a level it has no
// word for, so only one listing `reasoning-max` is asked for Max.
it("asks a computer for Max only when it lists the change, and Extra high otherwise", () => {
  const held = {
    binding: { backend: "pi", runtime: {} },
    model: { provider: "zai", id: "glm-5.3" },
    thinking: { level: "max" },
    instructions: { base: "Fix the footer." },
    tools: [{ name: "report" }],
    shape: { turns: "rolling", record: {} },
  } as unknown as HeldSpec;
  const takes = (changes: readonly string[]): OpenTakes => ({
    takesStops: () => false,
    takesKeeps: () => undefined,
    takesIntegrations: () => false,
    takesFiles: () => false,
    takesSecrets: () => false,
    takesSecretUses: () => false,
    takesSecretAsks: () => false,
    takesSecretBrings: () => false,
    listsChange: (_machine, change) => changes.includes(change),
  });
  const there = (changes: readonly string[]) => ({
    deviceId: "mac",
    resume: undefined,
    speed: false,
    roster: { browsers: false },
    takes: takes(changes),
    project: null,
  });
  expect(askedSpec("pi", held, there(["reasoning-max"])).thinking).toEqual({ level: "max" });
  expect(askedSpec("pi", held, there([])).thinking).toEqual({ level: "xhigh" });
});

// The captain's account Use on ask (docs/subscriptions-tab.md, "Use on"): a computer that runs
// work binds no account of its own whose Use on leaves out the task's project, so the spec the
// home asks it to open names that project, and a spec routed again onto another model keeps it.
it("names the task's project on the spec a computer opens, and keeps it when the spec is routed again", () => {
  const held = {
    binding: { backend: "pi", runtime: {} },
    model: STARTER,
    thinking: { level: "medium" },
    instructions: { base: "Fix the footer." },
    tools: [{ name: "report" }],
    shape: { turns: "rolling", record: {} },
  } as unknown as HeldSpec;
  const takes: OpenTakes = {
    takesStops: () => false,
    takesKeeps: () => undefined,
    takesIntegrations: () => false,
    takesFiles: () => false,
    takesSecrets: () => false,
    takesSecretUses: () => false,
    takesSecretAsks: () => false,
    takesSecretBrings: () => false,
    listsChange: () => false,
  };
  const there = (project: string | null) => ({
    deviceId: "mac",
    resume: undefined,
    speed: false,
    roster: { browsers: false },
    takes,
    project,
  });
  const opened = askedSpec("pi", held, there("proj-acme"));
  expect(opened.binding.project).toBe("proj-acme");
  expect(askedSpec("pi", held, there(null)).binding.project).toBeNull();
  const routed = routedSpec(opened, {
    model: { provider: "zai", id: "glm-5.3" },
    thinking: { level: "medium" },
  });
  expect(routed.binding).toEqual({ backend: "pi", provider: "zai", project: "proj-acme" });
});

// The captain's answer on the audit stream's review: a computer that runs
// work gets each task's key with its open, so its own audit records and
// errors carry it (docs/audit-stream.md).
it("names the task's key on the spec a computer opens, and none for a task without one", () => {
  const held = {
    binding: { backend: "pi", runtime: {} },
    model: STARTER,
    thinking: { level: "medium" },
    instructions: { base: "Fix the footer." },
    tools: [{ name: "report" }],
    shape: { turns: "rolling", record: {} },
  } as unknown as HeldSpec;
  const takes: OpenTakes = {
    takesStops: () => false,
    takesKeeps: () => undefined,
    takesIntegrations: () => false,
    takesFiles: () => false,
    takesSecrets: () => false,
    takesSecretUses: () => false,
    takesSecretAsks: () => false,
    takesSecretBrings: () => false,
    listsChange: () => false,
  };
  const there = {
    deviceId: "mac",
    resume: undefined,
    speed: false,
    roster: { browsers: false },
    takes,
    project: null,
  };
  expect(askedSpec("pi", held, { ...there, taskKey: "ACME-12" }).taskKey).toBe("ACME-12");
  expect(askedSpec("pi", held, there)).not.toHaveProperty("taskKey");
});

// INF-9584's approved plan, part 6 (`switch`): a crewmate served commands is
// opened on a computer that runs work with every tool it binds there named,
// and the ask for commands that keeps the bridged ones in its shell alone.
it("asks a computer to bind a crewmate's commands for its shell alone when it is served commands", () => {
  const held = {
    binding: { backend: "pi", runtime: {} },
    model: STARTER,
    thinking: { level: "medium" },
    instructions: { base: "Fix the footer." },
    tools: [{ name: "web_read" }],
    appCommands: [{ name: "report" }, { name: "emit_card" }],
    shape: { turns: "rolling", record: {} },
  } as unknown as HeldSpec;
  const takes: OpenTakes = {
    takesStops: () => false,
    takesKeeps: () => undefined,
    takesIntegrations: () => false,
    takesFiles: () => false,
    takesSecrets: () => false,
    takesSecretUses: () => false,
    takesSecretAsks: () => false,
    takesSecretBrings: () => false,
    listsChange: () => false,
  };
  const there = {
    deviceId: "mac",
    resume: undefined,
    speed: false,
    roster: { browsers: false },
    takes,
    project: null,
  };
  const opened = askedSpec("pi", held, there);
  expect(opened.tools).toEqual(["web_read", "report", "emit_card"]);
  expect(opened.appCommands).toBe(true);
  const { appCommands: _, ...asTools } = held;
  expect(askedSpec("pi", asTools as HeldSpec, there).appCommands).toBeUndefined();
});

// The approved plan for organizations adopting the app (docs/managed-policy.md):
// the spec a computer opens carries the task's skill switches. One that lists
// `policy-skill-switches` is told to leave plugin skills out; an older one, which
// cannot, opens with no personal resources at all rather than serve them.
it("carries the policy's skill switches, and asks an older computer for no personal resources under the plugin key", () => {
  const held = {
    binding: { backend: "pi", runtime: {} },
    model: STARTER,
    thinking: { level: "medium" },
    instructions: { base: "Fix the footer." },
    tools: [{ name: "report" }],
    shape: { turns: "rolling", record: {} },
    personalResources: true,
    noClaudePluginSkills: true,
    noRepositorySkills: true,
  } as unknown as HeldSpec;
  const there = (changes: readonly string[]) => ({
    deviceId: "mac",
    resume: undefined,
    speed: false,
    roster: { browsers: false },
    takes: {
      takesStops: () => false,
      takesKeeps: () => undefined,
      takesIntegrations: () => false,
      takesFiles: () => false,
      takesSecrets: () => false,
      takesSecretUses: () => false,
      takesSecretAsks: () => false,
      takesSecretBrings: () => false,
      listsChange: (_machine: string, change: string) => changes.includes(change),
    } as OpenTakes,
    project: null,
  });
  const current = askedSpec("pi", held, there(["policy-skill-switches"]));
  expect(current).toMatchObject({
    personalResources: true,
    noClaudePluginSkills: true,
    noRepositorySkills: true,
  });
  const older = askedSpec("pi", held, there([]));
  expect(older.personalResources).toBe(false);
  expect(older.noClaudePluginSkills).toBeUndefined();
  expect(older.noRepositorySkills).toBe(true);
  const unset = askedSpec(
    "pi",
    { ...held, noClaudePluginSkills: undefined, noRepositorySkills: undefined } as HeldSpec,
    there([]),
  );
  expect(unset.personalResources).toBe(true);
  expect(unset).not.toHaveProperty("noRepositorySkills");
});
