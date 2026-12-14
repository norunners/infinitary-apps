import type { PlacedSpec } from "@shared/work";
import { expect, it } from "vitest";
import type { SessionSpec } from "../session/session";
import { askedSpec, type HeldSpec, type OpenTakes } from "./placedSpecs";
import { PLACED_SPEC_FIELDS } from "./sessionCrossing";

// INF-11366's approved plan, part 3: every SessionSpec field the coverage
// map names carried reaches the open order a computer that runs work reads,
// so the map cannot claim a field crosses that `askedSpec` drops.

const STARTER = { provider: "openai-codex", id: "gpt-6.1-starter" };

/** A crewmate's held spec with only what every open carries. */
const BASE = {
  machine: "mac-mini",
  owner: "task-footer",
  cwd: "/work/task-footer",
  binding: { backend: "pi", runtime: {} },
  thinking: { level: "medium" },
  instructions: { base: "Fix the footer." },
  builtins: "coding",
  tools: [{ name: "report" }],
  shape: { turns: "rolling", record: { dir: "/home/crewmates/task-footer/sessions" } },
} as unknown as HeldSpec;

/** One realistic value for each field the map names carried, as the home's crewmate specs set it. */
const SET: { [K in keyof SessionSpec]?: Partial<HeldSpec> } = {
  homeSource: {
    homeSource: {
      computer: "MacBook Pro",
      version: "0.8.17",
      commit: "df7f49162c068ef534a0e65dc101cc5d667797e5",
      mutable: false,
    },
  },
  binding: { binding: { backend: "pi", accountId: "acct_codex" } as HeldSpec["binding"] },
  model: { model: STARTER },
  speed: { speed: { requested: () => "fast", record: () => undefined } },
  thinking: { thinking: { level: "high", quick: true } },
  instructions: { instructions: { base: "Fix the footer and its test." } },
  fenced: { fenced: true },
  providerSearch: { providerSearch: false },
  personalResources: { personalResources: true },
  noClaudePluginSkills: { noClaudePluginSkills: true },
  noRepositorySkills: { noRepositorySkills: true },
  runbookSkills: {
    runbookSkills: [{ name: "careful-change", files: { "SKILL.md": "# Careful" } }],
  },
  runbooks: {
    runbooks: [
      { id: "careful-change", source: "builtin" },
      { id: "team-deploys", source: "installed" },
    ],
  },
  tools: { tools: [{ name: "report" }, { name: "emit_card" }] as unknown as HeldSpec["tools"] },
  appCommands: { appCommands: [{ name: "note_progress" }] as unknown as HeldSpec["tools"] },
  shape: {
    shape: { turns: "rolling", record: { dir: "/sessions", reattach: true, fresh: true } },
  } as Partial<HeldSpec>,
  bounds: { bounds: { request: { retries: 3 } } },
  compaction: { compaction: { maxContextTokens: 200_000 } },
  approval: { approval: () => ({ mode: "ask" }) },
  hooks: {
    hooks: {
      runs: () => [
        {
          id: "user-0",
          name: "Claude Code user settings: npx eslint --max-warnings 0 src/",
          event: "PostToolUse",
          matcher: "Edit|Write",
          timeout: 60,
          parts: ["npx eslint --max-warnings 0 src/"],
          files: [],
        },
      ],
      context: { copies: undefined, owner: "task-1" },
    },
  },
  browserEligible: { browserEligible: true },
  load: { load: true },
  stops: { stops: true },
  callbacks: {
    callbacks: { integrations: {}, files: {} } as unknown as HeldSpec["callbacks"],
  },
};

/** A computer on the current contract, which takes everything a spec can ask. */
const TAKES_ALL: OpenTakes = {
  takesStops: () => true,
  takesKeeps: () => true,
  takesIntegrations: () => true,
  takesFiles: () => true,
  takesSecrets: () => true,
  takesSecretUses: () => true,
  takesSecretAsks: () => true,
  takesSecretBrings: () => true,
  listsChange: () => true,
};

const THERE = {
  deviceId: "mac-mini",
  resume: undefined,
  speed: true,
  roster: { browsers: true },
  takes: TAKES_ALL,
  project: null,
};

it("sends every SessionSpec field the coverage map names carried in the open a computer reads", () => {
  const base = askedSpec("pi", BASE, THERE);
  const cases = Object.entries(PLACED_SPEC_FIELDS).flatMap(([field, crossing]) =>
    "carries" in crossing ? [{ field, carries: crossing.carries }] : [],
  );
  // Every carried field, from the map itself, so a new carried entry joins the check.
  expect(cases.map((crossing) => crossing.field)).toContain("fenced");
  for (const { field, carries } of cases) {
    // The task is the open order's own field beside the spec (`PlacedOpens.askOpen`).
    const specKeys = carries.filter((name) => name !== "task") as (keyof PlacedSpec)[];
    if (specKeys.length === 0) continue;
    const set = SET[field as keyof SessionSpec];
    expect(set, `a value for ${field}`).toBeDefined();
    const opened = askedSpec("pi", { ...BASE, ...set } as HeldSpec, THERE);
    const moved = specKeys.filter(
      (key) =>
        JSON.stringify(opened[key]) !== JSON.stringify(base[key]) && opened[key] !== undefined,
    );
    expect(moved, `${field} reaches ${specKeys.join(" or ")}`).not.toEqual([]);
  }
});

it("sends a reader's fence to a computer that lists fenced-reader, and refuses any other", () => {
  const fenced = { ...BASE, fenced: true } as HeldSpec;
  expect(askedSpec("pi", fenced, THERE).fenced).toBe(true);
  const older = {
    ...THERE,
    takes: { ...TAKES_ALL, listsChange: (_: string, change: string) => change !== "fenced-reader" },
  };
  expect(() => askedSpec("pi", fenced, older)).toThrow(
    expect.objectContaining({ name: "ComputerBehindError", change: "fenced-reader" }),
  );
});
