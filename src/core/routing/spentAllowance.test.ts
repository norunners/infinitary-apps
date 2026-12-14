import { describe, expect, it } from "vitest";
import type { RankedModel } from "./placedWork";
import { spentAllowanceOf } from "./spentAllowance";

// INF-8950 finding 2: a start a spent allowance stopped names which
// allowance is spent, when it resets and which signed-in models there have
// room, in place of advice to sign in.
const RESET_OPUS = Date.parse("2026-12-04T22:00:00Z");
const RESET_SONNET = Date.parse("2026-12-04T20:30:00Z");

const catalog: RankedModel[] = [
  {
    provider: "claude",
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    effectivePercentRemaining: 0,
    resetsAtMs: RESET_OPUS,
  },
  {
    provider: "claude",
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    effectivePercentRemaining: 0,
    resetsAtMs: RESET_SONNET,
  },
  // Claude's smaller model keeps an allowance of its own.
  {
    provider: "claude",
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    effectivePercentRemaining: 64,
  },
  { provider: "codex", id: "gpt-5.5", label: "GPT-5.5", effectivePercentRemaining: 41 },
  // Room, but not signed in on the computer the task runs on.
  { provider: "grok", id: "grok-4.6", label: "Grok 4.6", effectivePercentRemaining: 90 },
] as RankedModel[];

const available = [
  { provider: "anthropic-claude", id: "claude-opus-5-5" },
  { provider: "anthropic-claude", id: "claude-sonnet-5-5" },
  { provider: "anthropic-claude", id: "claude-haiku-5-5" },
  { provider: "openai-codex", id: "gpt-5.5" },
];

describe("spentAllowanceOf", () => {
  it("names the spent provider, its first reset and the signed-in models with room", () => {
    expect(spentAllowanceOf(["anthropic-claude"], catalog, available)).toEqual({
      providers: ["anthropic-claude"],
      resetsAt: RESET_SONNET,
      room: [
        { model: "anthropic-claude/claude-haiku-5-5", label: "Claude Haiku 5.5" },
        { model: "openai-codex/gpt-5.5", label: "GPT-5.5" },
      ],
      withRoom: ["anthropic-claude/claude-haiku-5-5", "openai-codex/gpt-5.5"],
    });
  });

  it("is undefined when no provider was skipped as spent, so another cause keeps its words", () => {
    expect(spentAllowanceOf(undefined, catalog, available)).toBeUndefined();
    expect(spentAllowanceOf([], catalog, available)).toBeUndefined();
  });

  it("names no room and no reset when nothing signed in there has room and no reading says when", () => {
    const spentEverywhere = catalog.map((row) => ({
      ...row,
      effectivePercentRemaining: 0,
      resetsAtMs: undefined,
    })) as RankedModel[];
    expect(
      spentAllowanceOf(["anthropic-claude", "openai-codex"], spentEverywhere, available),
    ).toEqual({
      providers: ["anthropic-claude", "openai-codex"],
      room: [],
      withRoom: [],
    });
  });
});

// INF-10658: a hard start Claude's spent allowance stopped named GPT-5.6
// Luna, Sol and Terra. All ten Codex models read one shared allowance, so
// the catalog's spend order tied and the ids' A to Z order put the oldest
// generation first, and the list read every signed-in model, listed or not.
// The captain chose the order: their placements nearest the spent level
// first, the stronger level on a tie.
describe("spentAllowanceOf - which models with room it names", () => {
  const codexIds = [
    "gpt-5.6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-6-astra",
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
  ];
  const label = (id: string) =>
    id.replace(/^gpt-([\d.]+)-(\w)(\w+)$/, (_, v: string, a: string, b: string) => {
      return `GPT-${v} ${a.toUpperCase()}${b}`;
    });
  // The catalog as buildModelsCatalog sorts it: Claude spent, then Codex on
  // one shared reading in id order, then Gemini with less left.
  const incidentCatalog = [
    {
      provider: "claude",
      id: "claude-opus-5-5",
      label: "Claude Opus 5.5",
      effectivePercentRemaining: 0,
      resetsAtMs: RESET_OPUS,
    },
    {
      provider: "claude",
      id: "claude-fable-5-2",
      label: "Claude Fable 5.2",
      effectivePercentRemaining: 0,
      resetsAtMs: RESET_OPUS,
    },
    ...codexIds.map((id) => ({
      provider: "codex",
      id,
      label: label(id),
      effectivePercentRemaining: 72,
    })),
    {
      provider: "antigravity",
      id: "gemini-4-neon",
      label: "Gemini 4 Neon",
      effectivePercentRemaining: 40,
    },
  ] as RankedModel[];
  const incidentAvailable = [
    { provider: "anthropic-claude", id: "claude-opus-5-5" },
    { provider: "anthropic-claude", id: "claude-fable-5-2" },
    ...codexIds.map((id) => ({ provider: "openai-codex", id })),
    { provider: "google-antigravity", id: "gemini-4-neon" },
  ];
  // The captain's levels on that computer.
  const levels = [
    { provider: "anthropic-claude", id: "claude-fable-5-2", slot: "premium" as const },
    { provider: "openai-codex", id: "gpt-6.2-astra", slot: "premium" as const },
    { provider: "anthropic-claude", id: "claude-opus-5-5", slot: "high" as const },
    { provider: "anthropic-claude", id: "claude-opus-5-5", slot: "medium" as const },
    { provider: "openai-codex", id: "gpt-6.2-sol", slot: "low" as const },
    { provider: "google-antigravity", id: "gemini-4-neon", slot: "low" as const },
  ];
  // GPT-5.6 Luna, Sol and Terra and GPT-6 Sol are older generations kept by name only.
  const listed = new Set([
    "anthropic-claude/claude-opus-5-5",
    "anthropic-claude/claude-fable-5-2",
    "openai-codex/gpt-6-astra",
    "openai-codex/gpt-6-luna",
    "openai-codex/gpt-6.1-sol",
    "openai-codex/gpt-6.1-terra",
    "openai-codex/gpt-6.2-astra",
    "openai-codex/gpt-6.2-sol",
    "google-antigravity/gemini-4-neon",
  ]);

  it("names listed models by the person's level nearest the spent one, the stronger first on a tie", () => {
    const spent = spentAllowanceOf(["anthropic-claude"], incidentCatalog, incidentAvailable, [], {
      level: "high",
      levels,
      listed,
    });
    expect(spent?.room).toEqual([
      { model: "openai-codex/gpt-6.2-astra", label: "GPT-6.2 Astra" },
      { model: "openai-codex/gpt-6.2-sol", label: "GPT-6.2 Sol" },
      { model: "google-antigravity/gemini-4-neon", label: "Gemini 4 Neon" },
    ]);
  });

  it("names the stronger of two levels the same distance from the spent one first", () => {
    const spent = spentAllowanceOf(["anthropic-claude"], incidentCatalog, incidentAvailable, [], {
      level: "high",
      levels: [...levels, { provider: "openai-codex", id: "gpt-6.1-terra", slot: "medium" }],
      listed,
    });
    expect(spent?.room.map((model) => model.label)).toEqual([
      "GPT-6.2 Astra",
      "GPT-6.1 Terra",
      "GPT-6.2 Sol",
    ]);
  });

  it("names a listed model in no level after the placed ones, never an unlisted one", () => {
    const spent = spentAllowanceOf(["anthropic-claude"], incidentCatalog, incidentAvailable, [], {
      level: "high",
      levels: levels.filter((ref) => ref.id !== "gemini-4-neon"),
      listed: new Set([...listed].filter((key) => key !== "openai-codex/gpt-6.2-sol")),
    });
    expect(spent?.room.map((model) => model.label)).toEqual([
      "GPT-6.2 Astra",
      "GPT-6.1 Sol",
      "GPT-6.1 Terra",
    ]);
  });

  it("puts the newer generation first among models whose spend order ties", () => {
    const spent = spentAllowanceOf(["anthropic-claude"], incidentCatalog, incidentAvailable, [], {
      level: "high",
      levels: [],
    });
    expect(spent?.room.map((model) => model.label)).toEqual([
      "GPT-6.2 Astra",
      "GPT-6.2 Sol",
      "GPT-6.1 Sol",
    ]);
  });

  it("keeps every model with room, listed or not, for fitting the captain's choice", () => {
    const spent = spentAllowanceOf(["anthropic-claude"], incidentCatalog, incidentAvailable, [], {
      level: "high",
      levels,
      listed,
    });
    expect(spent?.withRoom).toEqual([
      ...codexIds.map((id) => `openai-codex/${id}`),
      "google-antigravity/gemini-4-neon",
    ]);
  });
});
