import {
  DEFAULT_DECISIONS,
  type DecisionLastAnswer,
  type DecisionsView,
  decisionOfferingSchema,
  decisionProviderViewSchema,
  decisionsViewSchema,
} from "@shared/decisions";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  DECISION_CHECKS,
  DECISION_GEMINI,
  DECISION_LAST_USE,
  DECISION_PROVIDERS,
  decisionsFor,
} from "./cardCompatibility";

// Intent: the contract rule that a new member of a closed set breaks an
// older strict view - a view from before `decision-providers` reads the
// Decisions view in the shape it knows, and a current view reads it whole.
const go: DecisionsView = {
  settings: {
    ...DEFAULT_DECISIONS,
    answerer: { kind: "provider", provider: "opencode-go", model: "jev-1.14" },
    egress: { "opencode-go": { enabled: true, consentedVersion: 2 } },
  },
  stateVersion: 1,
  providers: [
    {
      provider: "opencode-go",
      models: [{ id: "jev-1.14", name: "Jev 1.14", vendor: "TypeSafe", inputPrice: 0.042 }],
      state: "ready",
      consented: true,
      last: null,
    },
  ],
  natives: [],
};

/** The Decisions view as a home before `decision-providers` sent it, read as strictly as that view read it. */
const olderViewSchema = decisionsViewSchema.omit({ providers: true }).extend({
  settings: decisionsViewSchema.shape.settings.extend({
    answerer: decisionsViewSchema.shape.settings.shape.answerer.refine(
      (answerer) => answerer.kind !== "provider",
    ),
  }),
});

it("answers an older view on every Decisions channel in the shape it reads strictly", () => {
  for (const channel of [
    "inf:settings:decisions",
    "inf:settings:decisions:set",
    "inf:decisions:key:set",
    "inf:decisions:key:remove",
    "inf:decisions:use:set",
  ]) {
    const older = decisionsFor(channel, go, []) as DecisionsView;
    expect(olderViewSchema.safeParse(older).success).toBe(true);
    expect(older.settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  }
});

it("answers a current view, and every other channel, unchanged", () => {
  expect(decisionsFor("inf:settings:decisions", go, [DECISION_PROVIDERS, DECISION_CHECKS])).toBe(
    go,
  );
  expect(decisionsFor("inf:settings:look", go, [])).toBe(go);
});

// Intent: plan part offer-checked (INF-8891) - the set call answering with the
// test question's outcome is a contract change, and a view from before it
// reads the answer strictly and sees the setting unchanged after a refusal.
it("answers a view from before decision-checks without the test question's outcome", () => {
  const refused: DecisionsView = {
    ...go,
    providers: [
      {
        provider: "openrouter",
        models: [
          { id: "typesafe/jev-1.13", name: "Jev 1.13", vendor: "TypeSafe", inputPrice: 0.042 },
          {
            id: "respan/span-01",
            name: "Span-01",
            vendor: "Respan",
            inputPrice: 0.02,
            refused: true,
          },
        ],
        state: "ready",
        consented: true,
        last: null,
        check: { model: "respan/span-01", outcome: "refused", reason: "refused" },
      },
    ],
  };
  /** The Decisions view as a home before `decision-checks` sent it, read as strictly. */
  const beforeChecks = decisionsViewSchema.extend({
    providers: z
      .array(
        decisionProviderViewSchema.omit({ check: true }).extend({
          models: z.array(decisionOfferingSchema.omit({ refused: true })),
        }),
      )
      .optional(),
  });
  const older = decisionsFor("inf:settings:decisions:set", refused, [
    DECISION_PROVIDERS,
  ]) as DecisionsView;
  expect(beforeChecks.safeParse(older).success).toBe(true);
  expect(older.settings.answerer).toEqual(go.settings.answerer);
  expect(older.providers?.[0]?.models.map((model) => model.id)).toEqual([
    "typesafe/jev-1.13",
    "respan/span-01",
  ]);
  expect(beforeChecks.safeParse(refused).success).toBe(false);
});

// Intent: plan part gemini-decision-native - a saved Gemini pick must not break
// a view from before it, which reads the model ids strictly.
it("answers a view from before gemini-decision-model with the Gemini pick as auto and no Gemini row", () => {
  const native = (id: "jev" | "gemini") => ({
    id,
    name: id,
    vendor: id,
    keysUrl: "https://example.test/keys",
    state: "ready" as const,
    keyStored: true,
    consented: true,
    last: null,
  });
  const picked: DecisionsView = {
    settings: {
      ...DEFAULT_DECISIONS,
      answerer: { kind: "native", id: "gemini" },
      egress: { gemini: { enabled: true, consentedVersion: 2 } },
    },
    stateVersion: 1,
    providers: [],
    natives: [native("jev"), native("gemini")],
  };
  const older = decisionsFor("inf:settings:decisions", picked, [
    DECISION_PROVIDERS,
    DECISION_CHECKS,
  ]) as DecisionsView;
  expect(older.settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  expect(older.natives.map((row) => row.id)).toEqual(["jev"]);
  expect(
    decisionsFor("inf:settings:decisions", picked, [
      DECISION_PROVIDERS,
      DECISION_CHECKS,
      DECISION_GEMINI,
    ]),
  ).toBe(picked);
  const jevOnly = {
    ...picked,
    settings: { ...picked.settings, answerer: { kind: "native" as const, id: "jev" as const } },
    natives: [native("jev")],
  };
  expect(
    decisionsFor("inf:settings:decisions", jevOnly, [DECISION_PROVIDERS, DECISION_CHECKS]),
  ).toBe(jevOnly);
});

/** The last answer as a view before `decision-last-use` read it, strictly. */
const lastBefore = z
  .strictObject({ value: z.string(), tokens: z.number().int(), at: z.number() })
  .nullable();
/** The Decisions view as a view before `decision-last-use` read it, strictly. */
const beforeLastUse = decisionsViewSchema.extend({
  openrouter: decisionsViewSchema.shape.openrouter.unwrap().extend({ last: lastBefore }).optional(),
  providers: z.array(decisionProviderViewSchema.extend({ last: lastBefore })).optional(),
  natives: z.array(decisionsViewSchema.shape.natives.element.extend({ last: lastBefore })),
});

// Intent: #683 - a last answer now names its use and every answer, and a view
// from before `decision-last-use` reads the last answer strictly, so it gets
// the fields it knows, and a current view gets the whole answer.
it("answers a view from before decision-last-use with the last answer it reads", () => {
  const last = {
    value: "fails",
    tokens: 612,
    at: Date.parse("2026-12-12T16:09:00.000Z"),
    use: "card-reader",
    answers: [
      { question: "clear-sentences", value: "fails" },
      { question: "effect-stated", value: "passes" },
    ],
  };
  const answered: DecisionsView = {
    ...go,
    providers: go.providers?.map((row) => ({ ...row, last })),
    natives: [
      {
        id: "jev",
        name: "Jev",
        vendor: "TypeSafe",
        keysUrl: "https://console.typesafe.ai/keys",
        state: "ready",
        keyStored: true,
        consented: true,
        last,
      },
    ],
  };
  const older = decisionsFor("inf:settings:decisions", answered, [
    DECISION_PROVIDERS,
    DECISION_CHECKS,
    DECISION_GEMINI,
  ]) as DecisionsView;
  expect(beforeLastUse.safeParse(older).success).toBe(true);
  expect(older.natives[0]?.last).toEqual({ value: "fails", tokens: 612, at: last.at });
  expect(older.providers?.[0]?.last).toEqual({ value: "fails", tokens: 612, at: last.at });
  expect(
    decisionsFor("inf:settings:decisions", answered, [
      DECISION_PROVIDERS,
      DECISION_CHECKS,
      DECISION_GEMINI,
      DECISION_LAST_USE,
    ]),
  ).toBe(answered);
});

// Intent: #683 - the exchange rule behind `decision-last-use`: whatever last
// answers a home holds, a view whose hello does not list the change receives
// each as its option id, tokens and time alone, which it reads strictly, and a
// view that lists it receives each whole. Bounded check: every view of up to
// two native rows, up to two provider rows and an OpenRouter row, each last
// answer in each of five shapes, against every list of Decisions changes a
// hello can carry (they accrue in this order, so a hello lists a prefix).
it("answers every view with each last answer in the shape its hello reads", () => {
  const hellos = [
    [],
    [DECISION_PROVIDERS],
    [DECISION_PROVIDERS, DECISION_CHECKS],
    [DECISION_PROVIDERS, DECISION_CHECKS, DECISION_GEMINI],
    [DECISION_PROVIDERS, DECISION_CHECKS, DECISION_GEMINI, DECISION_LAST_USE],
  ];
  // Each row's answer carries its own option id, tokens and time, so an
  // answer that reaches the view names the row it came from.
  const shapes = (row: string, n: number): (DecisionLastAnswer | null)[] => {
    const bare = { value: row, tokens: 100 + n, at: 1000 + n };
    return [
      null,
      bare,
      { ...bare, use: "card-reader" },
      { ...bare, answers: [] },
      { ...bare, use: "kind", answers: [{ question: "kind", value: row }] },
    ];
  };
  const each = <T>(lists: T[][]): T[][] =>
    lists.reduce<T[][]>(
      (all, list) => all.flatMap((pick) => list.map((item) => [...pick, item])),
      [[]],
    );
  const native = (id: "jev" | "gemini", last: DecisionLastAnswer | null) => ({
    id,
    name: id,
    vendor: id,
    keysUrl: "https://example.test/keys",
    state: "ready" as const,
    keyStored: true,
    consented: true,
    last,
  });
  const provider = (name: string, last: DecisionLastAnswer | null) => ({
    provider: name,
    models: [{ id: `${name}-1`, name: `${name} 1`, vendor: name, inputPrice: 0.042 }],
    state: "ready" as const,
    consented: true,
    last,
  });
  const nativeLists = [[], ["jev"], ["gemini"], ["jev", "gemini"]] as const;
  const providerLists = [
    undefined,
    [],
    ["opencode-go"],
    ["openrouter"],
    ["opencode-go", "openrouter"],
  ];
  const views: DecisionsView[] = [];
  for (const ids of nativeLists)
    for (const nativeLasts of each(ids.map((id, n) => shapes(id, n))))
      for (const names of providerLists)
        for (const providerLasts of names
          ? each(names.map((name, n) => shapes(name, 10 + n)))
          : [[]])
          for (const alone of [undefined, ...shapes("openrouter-alone", 20)])
            views.push({
              ...go,
              natives: ids.map((id, n) => native(id, nativeLasts[n] ?? null)),
              ...(names
                ? { providers: names.map((name, n) => provider(name, providerLasts[n] ?? null)) }
                : { providers: undefined }),
              ...(alone === undefined
                ? {}
                : {
                    openrouter: {
                      models: [],
                      state: "ready" as const,
                      consented: true,
                      last: alone,
                    },
                  }),
            });
  let answers = 0;
  for (const view of views) {
    const held = new Map<string, DecisionLastAnswer>();
    for (const row of [
      ...view.natives,
      ...(view.providers ?? []),
      ...(view.openrouter ? [view.openrouter] : []),
    ])
      if (row.last) held.set(row.last.value, row.last);
    for (const hello of hellos) {
      const current = hello.includes(DECISION_LAST_USE);
      const sent = decisionsFor("inf:settings:decisions", view, hello) as DecisionsView;
      if (!current) expect(beforeLastUse.safeParse(sent).success).toBe(true);
      for (const row of [
        ...sent.natives,
        ...(sent.providers ?? []),
        ...(sent.openrouter ? [sent.openrouter] : []),
      ]) {
        if (!row.last) continue;
        const kept = held.get(row.last.value);
        expect(kept).toBeDefined();
        if (!kept) continue;
        expect(row.last).toEqual(
          current ? kept : { value: kept.value, tokens: kept.tokens, at: kept.at },
        );
        answers += 1;
      }
      for (const row of sent.natives)
        expect(row.last === null).toBe(
          view.natives.find((input) => input.id === row.id)?.last === null,
        );
    }
  }
  // 36 native lists (1 + 5 + 5 + 25), 37 provider lists (1 + 1 + 5 + 5 + 25), 6 OpenRouter rows.
  expect(views.length).toBe(36 * 37 * 6);
  expect(answers).toBeGreaterThan(0);
});
