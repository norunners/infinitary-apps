import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentation } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { runbookManifestSchema } from "@shared/runbooks";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { presentationCardBody, presentationMarkdown } from "../forge/presentation";
import { filledSections } from "../orchestrator/storySections";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { readCardSections } from "./cardSections";
import { Runbooks } from "./runbooks";

/**
 * The Formal verification runbook's own card section files
 * (resources/runbooks/formal-verification/sections), which INF-8259's
 * approved plan moved out of app code: the merge card and the pull request
 * draw the block as INF-8540's approved plan redrew it - a list of rules, each
 * led by the method that checked it - and its words never claim more than the
 * declared method shows (the formal-verification skill, "The words for the
 * card").
 *
 * The rule, in one sentence: the card and the pull request say proved only
 * when a rule declares method proof, and never say verified or guaranteed.
 * A second rule (INF-10192): they say found and fixed only when a rule lists
 * a bug in fixed, whatever alsoCovers holds.
 * A property test over generated rules in both data shapes with a fixed
 * seed; the rules' own words never use a claim word, so any claim word is the
 * templates'.
 */
const ROOT = join(process.cwd(), "resources/runbooks/formal-verification");
const SECTIONS = readCardSections(
  ROOT,
  runbookManifestSchema.parse(JSON.parse(readFileSync(join(ROOT, "runbook.json"), "utf8"))),
);
const lookup = (id: string) => {
  const found = SECTIONS.find((section) => section.declaration.id === id);
  return found ? { ...found, rank: 0 } : undefined;
};
const SEED = 20261201;
const CASES = 400;

const RULES = [
  "Loading a saved meter reading gives back exactly the reading that was saved, unit included.",
  "The parts of a split bill always sum to the total, to the cent.",
  "An order is never shipped before it is paid, across retries and restarts.",
  "Only the owner of a document can delete it, whatever path the request takes.",
];
const BREAKS = [
  "Dropping the unit on save failed 37 of 2,000 cases, then the code was restored.",
  "Rounding each part down failed on a bill of 10.01 split three ways.",
  "Moving the ship step before the payment check failed on the second order.",
];
const UNCHECKED = [
  "Readings saved by an earlier version of the meter.",
  "Bills in currencies with three decimal places.",
  "More than three restarts in a row.",
];
const BOUNDS = ["3 actors and 2 restarts", "lists of up to 6 items", "2 clicks and a restart"];
const EACH_CASE = [
  "A reading of 0 to 10,000 in liters, gallons or cubic meters, saved and loaded back.",
  "A bill of 0.01 to 5,000.00 split among 2 to 9 people.",
];
const CONDITIONS = [
  "It is not the first model.",
  "The first model passed its own check there.",
  "The home's check counts.",
  "Its line equals the home's.",
];
const FIXED = [
  "A retry after a restart shipped an order whose payment had failed.",
  "A reading in gallons loaded back in liters.",
];
const ALSO_COVERS = [
  "A refunded order could ship from the retry queue.",
  "A reading saved twice kept only the first unit.",
];
const TESTS = ["src/meter/readings.test.ts", "src/bills/split.test.ts"];

type Rule = Record<string, string | number | string[]> & { method: string };

/** A rule in the earlier sentence shape, as rules.schema.json took it before INF-8540. */
function earlierRule(next: () => number): Rule {
  const method = pickFrom(next, ["property", "bounded", "proof"]);
  const words = {
    rule: pickFrom(next, RULES),
    breakCheck: pickFrom(next, BREAKS),
    unchecked: pickFrom(next, UNCHECKED),
  };
  if (method === "property")
    return {
      ...words,
      method,
      cases: 1 + Math.floor(next() * 100_000),
      seed: String(Math.floor(next() * 1e9)),
    };
  if (method === "bounded") return { ...words, method, bound: pickFrom(next, BOUNDS) };
  return { ...words, method };
}

const some = (next: () => number, from: readonly string[], least: number) =>
  from.slice(0, least + Math.floor(next() * (from.length - least + 1)));

/** A rule in the list shape INF-8540's plan added, with each optional field present or not. */
function listedRule(next: () => number): Rule {
  const method = pickFrom(next, ["property", "bounded", "spec", "proof"]);
  const rule: Rule = {
    rule: pickFrom(next, RULES),
    method,
    breaks: some(next, BREAKS, 1),
    unknown: some(next, UNCHECKED, 1),
  };
  if (next() < 0.5) rule.conditions = some(next, CONDITIONS, 2);
  if (next() < 0.5) rule.fixed = some(next, FIXED, 1);
  if (next() < 0.5) rule.alsoCovers = some(next, ALSO_COVERS, 1);
  if (next() < 0.5) rule.test = pickFrom(next, TESTS);
  if (method === "property") {
    rule.cases = 1 + Math.floor(next() * 100_000);
    rule.seed = String(Math.floor(next() * 1e9));
    rule.eachCase = pickFrom(next, EACH_CASE);
  }
  if (method === "bounded" || method === "spec") rule.bound = pickFrom(next, BOUNDS);
  return rule;
}

const rule = (next: () => number) => (next() < 0.5 ? earlierRule(next) : listedRule(next));

const HEAD = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
function story(section: Parameters<typeof filledSections>[0][number]): ChangePresentation {
  return {
    version: 2,
    taskId: "inf-8227",
    revision: 1,
    title: "fix: saved meter readings load back whole",
    base: HEAD,
    head: HEAD,
    destination: {
      host: "github.com",
      projectId: 1,
      fullName: "infinitary-labs/meterlab",
      visibility: "public",
    },
    why: ["A saved meter reading came back without its unit."],
    whatChanged: ["A saved reading loads back whole."],
    before: ["A reading saved in liters loaded back as a bare number."],
    after: ["It loads back in liters."],
    views: [],
    noPicture: "Nothing on screen changed: a reading loads back whole.",
    checked: [{ check: "Meter unit tests", result: "12 of 12 passed three runs in a row." }],
    cardSections: filledSections([section], lookup),
    verification: ["Ran the meter's unit tests three times."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "Storage only" }]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    pictures: [],
    assets: [],
  };
}

const TWO_RULES: { rules: Rule[] } = {
  rules: [
    {
      rule: RULES[0] as string,
      method: "property",
      cases: 2000,
      seed: "20261201",
      breakCheck: BREAKS[0] as string,
      unchecked: UNCHECKED[0] as string,
    },
    {
      rule: RULES[1] as string,
      method: "bounded",
      bound: "lists of up to 6 items",
      breakCheck: BREAKS[1] as string,
      unchecked: UNCHECKED[1] as string,
    },
  ],
};

const LISTED: { rules: Rule[] } = {
  rules: [
    {
      rule: RULES[0] as string,
      method: "property",
      cases: 2000,
      seed: "20261201",
      eachCase: EACH_CASE[0] as string,
      breaks: ["Dropping the unit on save", "Rounding the reading to a whole number"],
      unknown: [UNCHECKED[0] as string, UNCHECKED[2] as string],
      test: TESTS[0] as string,
    },
    {
      rule: RULES[2] as string,
      method: "spec",
      conditions: ["The payment was taken.", "The payment was not refunded."],
      bound: "3 actors and 2 restarts",
      breaks: ["Moving the ship step before the payment check"],
      fixed: [FIXED[0] as string],
      unknown: ["A payment service that answers twice."],
    },
  ],
};

describe("the Formal verification runbook's card sections", () => {
  it("say proved only for a declared proof, never verified or guaranteed, and found and fixed only for a fixed list", () => {
    const next = seededRandom(SEED);
    let proofs = 0;
    for (let index = 0; index < CASES; index++) {
      const rules = Array.from({ length: 1 + Math.floor(next() * 6) }, () => rule(next));
      const declaresProof = rules.some((each) => each.method === "proof");
      if (declaresProof) proofs++;
      const shown = story({ id: "formal-verification", data: { rules } });
      const rest = shown.cardSections?.[0]?.foot?.rest ?? "";
      for (const [where, text] of [
        ["card", presentationCardBody(shown)],
        ["pull request", presentationMarkdown(shown, new Map(), "passed")],
        ["foot", rest],
      ] as const) {
        const context = `case ${index} (seed ${SEED}) on the ${where}: ${JSON.stringify(rules)}`;
        expect(/\bproved\b/i.test(text), context).toBe(declaresProof);
        expect(/\b(verified|guaranteed)\b/i.test(text), context).toBe(false);
        // INF-10192: found and fixed credits only the fixed list, never alsoCovers.
        if (where !== "foot")
          expect(/found and fixed/i.test(text), context).toBe(rules.some((each) => each.fixed));
      }
    }
    expect(proofs).toBeGreaterThan(0);
    expect(proofs).toBeLessThan(CASES);
  });

  // INF-8540's approved plan: each rule is a row led by its method label and what the check
  // covered, its details folded behind the row, each point not checked its own row shown without
  // a press, and one Your part row; the pull request is the same facts as a flat list.
  it("draw each rule as a row led by its method, first under Checked", () => {
    const shown = story({ id: "formal-verification", data: LISTED });
    expect(presentationMarkdown(shown, new Map(), "passed")).toContain(`## Checked

**Formal verification** · 2 rules that must always hold

* **Property test** (2,000 cases tried): Loading a saved meter reading gives back exactly the reading that was saved, unit included\\.
  - Found: The rule held in each of 2,000 generated cases. A case outside those could still break it.
  - Each case: A reading of 0 to 10,000 in liters, gallons or cubic meters, saved and loaded back\\.
  - Caught a bug added on purpose to test the check: Dropping the unit on save
  - Caught a bug added on purpose to test the check: Rounding the reading to a whole number
  - Kept in: src\\/meter\\/readings\\.test\\.ts
  - Seed: 20261201
  - **Not checked:** Readings saved by an earlier version of the meter\\.
  - **Not checked:** More than three restarts in a row\\.
* **Spec check** (every order up to 3 actors and 2 restarts, in a spec · found and fixed 1 bug): An order is never shipped before it is paid, across retries and restarts\\.
  - The payment was taken\\.
  - The payment was not refunded\\.
  - Found: The rule held in every order of events up to 3 actors and 2 restarts, in a written spec of the design. The spec is not the code, and a larger case could still break it.
  - Caught a bug added on purpose to test the check: Moving the ship step before the payment check
  - Found in this change and fixed: A retry after a restart shipped an order whose payment had failed\\.
  - **Not checked:** A payment service that answers twice\\.

- [x] Meter unit tests: 12 of 12 passed three runs in a row\\.`);
    expect(presentationMarkdown(shown, new Map(), "passed")).not.toContain("Your part");
    const card = presentationCardBody(shown);
    const block = card.indexOf("data-formal-verification");
    expect(block).toBeGreaterThan(card.indexOf("<h3>Checked</h3>"));
    expect(block).toBeLessThan(card.indexOf("Meter unit tests"));
    expect(card).toContain(
      '<strong style="font-size:14px;color:var(--fg-1)">Formal verification</strong> <span style="color:var(--fg-2)">2 rules that must always hold</span>',
    );
    const rows = card.split("<div data-formal-rule").slice(1);
    expect(rows).toHaveLength(2);
    const [first = "", second = ""] = rows;
    // The label, what was covered and the rule sit in the row's summary; the details hold the rest.
    const summary = first.slice(first.indexOf("<summary"), first.indexOf("</summary>"));
    expect(summary).toContain(">Property test</span>");
    expect(summary).toContain("2,000 cases tried");
    expect(summary).toContain("Loading a saved meter reading");
    const details = first.slice(first.indexOf("</summary>"), first.indexOf("</details>"));
    expect(details).toContain("The rule held in each of 2,000 generated cases.");
    expect(details).toContain(">Each case</span>");
    expect(details).toContain("<li>Rounding the reading to a whole number</li>");
    expect(details).toContain(">Kept in</span>");
    expect(details).toContain("20261201 makes the same cases again.");
    expect(first).not.toContain("<details open");
    // Each point not checked is its own row after the fold, shown without a press.
    const after = first.slice(first.indexOf("</details>"));
    expect(after.match(/data-formal-gap/g)).toHaveLength(2);
    expect(after).toContain("More than three restarts in a row.");
    expect(second).toContain(">Spec check</span>");
    // The rule's conditions sit in the row's summary, shown while the row is closed.
    const secondSummary = second.slice(second.indexOf("<summary"), second.indexOf("</summary>"));
    expect(secondSummary).toContain(">The payment was taken.</span>");
    expect(secondSummary).toContain(">The payment was not refunded.</span>");
    expect(second).toContain(" · found and fixed 1 bug");
    expect(second).toContain(">Fixed</span>");
    expect(card.match(/data-formal-your-part/g)).toHaveLength(1);
    expect(card).toContain(
      "Confirm each rule says what you want. Ask for a check of any point marked Not checked that matters to you.",
    );
  });

  // INF-10192's approved fix: fixed lists only a bug the check's own run found first, and a bug a
  // review, another test or the brief named first goes in alsoCovers, drawn as Now also covers and
  // never as found. Only the fixed list reads found and fixed, on the card and the pull request.
  it("say found and fixed only for the fixed list, and now also covers for the rest", () => {
    const shown = story({
      id: "formal-verification",
      data: {
        rules: [
          {
            rule: RULES[2] as string,
            method: "bounded",
            bound: "3 orders, 2 retries and a restart",
            breaks: ["Moving the ship step before the payment check"],
            fixed: [FIXED[0] as string],
            alsoCovers: [ALSO_COVERS[0] as string],
            unknown: ["A payment service that answers twice."],
          },
          {
            rule: RULES[1] as string,
            method: "bounded",
            bound: "lists of up to 6 items",
            breaks: ["Rounding each part down"],
            alsoCovers: ALSO_COVERS,
            unknown: ["Bills in currencies with three decimal places."],
          },
        ],
      },
    });
    const markdown = presentationMarkdown(shown, new Map(), "passed");
    expect(markdown).toContain(
      `* **Bounded check** (every case up to 3 orders, 2 retries and a restart · found and fixed 1 bug · now also covers 1 bug): An order is never shipped before it is paid, across retries and restarts\\.
  - Found: The rule held in every case up to 3 orders, 2 retries and a restart, run on the real code. A larger case could still break it.
  - Caught a bug added on purpose to test the check: Moving the ship step before the payment check
  - Found in this change and fixed: A retry after a restart shipped an order whose payment had failed\\.
  - Now also covers, named first by a review, another test or the brief: A refunded order could ship from the retry queue\\.
`,
    );
    expect(markdown).toContain(
      `* **Bounded check** (every case up to lists of up to 6 items · now also covers 2 bugs): The parts of a split bill always sum to the total, to the cent\\.
  - Found: The rule held in every case up to lists of up to 6 items, run on the real code. A larger case could still break it.
  - Caught a bug added on purpose to test the check: Rounding each part down
  - Now also covers, named first by a review, another test or the brief: A refunded order could ship from the retry queue\\.
  - Now also covers, named first by a review, another test or the brief: A reading saved twice kept only the first unit\\.
`,
    );
    const [first = "", second = ""] = presentationCardBody(shown)
      .split("<div data-formal-rule")
      .slice(1);
    const summary = (row: string) => row.slice(row.indexOf("<summary"), row.indexOf("</summary>"));
    expect(summary(first)).toContain(" · found and fixed 1 bug · now also covers 1 bug");
    expect(first).toContain(
      "The check's own run found 1 bug in this change before anything else named it. It was fixed before this card.",
    );
    expect(first).toContain(">Covers</span>");
    expect(first).toContain(
      "Now also covers 1 bug that a review, another test or the brief named first. The check fails if it comes back.",
    );
    expect(first).toContain(`<li>${ALSO_COVERS[0]}</li>`);
    // A rule with nothing its own run found first never says found and fixed, anywhere.
    expect(second).not.toMatch(/found and fixed|>Fixed<\/span>/);
    expect(summary(second)).toContain(" · now also covers 2 bugs");
    expect(second).toContain(
      "Now also covers 2 bugs that a review, another test or the brief named first. The check fails if one comes back.",
    );
  });

  it("draw a rule in the earlier sentence shape in the same rows", () => {
    const shown = story({ id: "formal-verification", data: TWO_RULES });
    expect(
      presentationMarkdown(shown, new Map(), "passed"),
    ).toContain(`**Formal verification** · 2 rules that must always hold

* **Property test** (2,000 cases tried): Loading a saved meter reading gives back exactly the reading that was saved, unit included\\.
  - Found: The rule held in each of 2,000 generated cases. A case outside those could still break it.
  - The check failed against code broken on purpose to test it: Dropping the unit on save failed 37 of 2,000 cases, then the code was restored\\.
  - Seed: 20261201
  - **Not checked:** Readings saved by an earlier version of the meter\\.
* **Bounded check** (every case up to lists of up to 6 items): The parts of a split bill always sum to the total, to the cent\\.
  - Found: The rule held in every case up to lists of up to 6 items. A larger case could still break it.
  - The check failed against code broken on purpose to test it: Rounding each part down failed on a bill of 10\\.01 split three ways\\.
  - **Not checked:** Bills in currencies with three decimal places\\.
`);
    const card = presentationCardBody(shown);
    expect(card).toContain(">Bounded check</span>");
    expect(card).toContain(
      "The check failed against code broken on purpose to test it. Rounding each part down failed on a bill of 10.01 split three ways.",
    );
    expect(card.match(/data-formal-gap/g)).toHaveLength(2);
  });

  // INF-8540's done-when: a story in today's shape still saves and draws in the new layout, since
  // a work computer on an older build still sends it. A property test over the earlier shape at its
  // limits; the expected words are each rule's own, which hold no character HTML escapes.
  it("accept and draw every rule the earlier schema took", () => {
    const next = seededRandom(SEED + 1);
    for (let index = 0; index < CASES; index++) {
      const rules = Array.from({ length: 1 + Math.floor(next() * 6) }, () => {
        const each = earlierRule(next);
        if (each.method === "property" && next() < 0.2) each.cases = 1;
        if (next() < 0.1) each.unchecked = `${"x".repeat(999)}.`;
        return each;
      });
      const context = `case ${index} (seed ${SEED + 1}): ${JSON.stringify(rules)}`;
      const shown = story({ id: "formal-verification", data: { rules } });
      const card = presentationCardBody(shown);
      const rows = card.split("<div data-formal-rule").slice(1);
      expect(rows, context).toHaveLength(rules.length);
      rules.forEach((each, at) => {
        const row = rows[at] ?? "";
        expect(row, context).toContain(
          {
            property: ">Property test</span>",
            bounded: ">Bounded check</span>",
            proof: ">Proof</span>",
          }[each.method],
        );
        expect(row, context).toContain(each.rule as string);
        expect(row, context).toContain(each.breakCheck as string);
        // The earlier shape also filed checks of a written spec under bounded, so its row never
        // says the real code ran.
        if (each.method === "bounded") expect(row, context).not.toContain("run on the real code");
        const gap = row.slice(row.indexOf("data-formal-gap"));
        expect(gap, context).toContain(each.unchecked as string);
      });
    }
  });

  it("put the no-rule line first under How it was checked", () => {
    const shown = story({
      id: "formal-verification-none",
      data: { reason: "This change only renames a label, so no rule must hold in every case." },
    });
    expect(
      presentationMarkdown(shown, new Map(), "passed"),
    ).toContain(`<summary>How it was checked</summary>

Formal verification: no rule\\. This change only renames a label, so no rule must hold in every case\\.

Ran the meter's unit tests three times\\.`);
    const card = presentationCardBody(shown);
    expect(card).not.toContain("data-formal-verification");
    expect(card).toContain(
      "<p>Formal verification: no rule. This change only renames a label, so no rule must hold in every case.</p>",
    );
  });

  it("count the rules on the foot in each language the runbook words", () => {
    const [one] = filledSections(
      [{ id: "formal-verification", data: { rules: [TWO_RULES.rules[0] as Rule] } }],
      lookup,
    );
    const [two] = filledSections([{ id: "formal-verification", data: TWO_RULES }], lookup);
    expect(one?.foot?.label.en).toBe("Formal verification");
    expect(one?.foot?.label.de).toBe("Formale Verifikation");
    expect(one?.foot?.label.vi).toBe("Xác minh hình thức");
    expect(one?.foot?.value.en).toBe("1 rule");
    expect(two?.foot?.value.en).toBe("2 rules");
    expect(one?.foot?.value.de).toBe("1 Regel");
    expect(one?.foot?.value.vi).toBe("1 quy tắc");
    expect(two?.foot?.value.vi).toBe("2 quy tắc");
    // The strip's hover words give each rule, then its label and what the check covered.
    expect(one?.foot?.rest).toBe(
      "Loading a saved meter reading gives back exactly the reading that was saved, unit included. Property test: 2,000 cases tried.",
    );
    expect(Object.keys(one?.foot?.value ?? {}).sort()).toEqual(
      ["ar", "de", "en", "es", "fr", "ja", "ko", "pt-BR", "ru", "vi", "zh-Hans", "zh-Hant"].sort(),
    );
  });

  it("refuse a rule whose numbers do not fit its method, naming where", () => {
    const words = {
      rule: RULES[1] as string,
      breakCheck: BREAKS[1] as string,
      unchecked: UNCHECKED[1] as string,
    };
    const listed = {
      rule: RULES[1] as string,
      breaks: [BREAKS[1] as string],
      unknown: [UNCHECKED[1] as string],
    };
    for (const [rules, path] of [
      [[{ ...words, method: "property", cases: 2000 }], "rules[0]"],
      [[{ ...words, method: "proof", cases: 2000, seed: "1" }], "rules[0]"],
      [[{ ...words, method: "bounded" }], "rules[0]"],
      [Array.from({ length: 7 }, () => ({ ...words, method: "proof" })), "rules"],
      // INF-8540: a spec check exists only in the list shape, a property test there says what
      // each case varied, and a rule never mixes the two shapes.
      [[{ ...words, method: "spec", bound: "3 actors" }], "rules[0]"],
      [[{ ...listed, method: "property", cases: 2000, seed: "1" }], "rules[0]"],
      [[{ ...listed, method: "proof", unchecked: words.unchecked }], "rules[0]"],
      [[{ ...listed, method: "proof", breaks: [] }], "rules[0]"],
      // INF-10192: alsoCovers is a list-shape field that names at least one bug.
      [[{ ...listed, method: "proof", breaks: [words.breakCheck], alsoCovers: [] }], "rules[0]"],
      [[{ ...words, method: "proof", alsoCovers: [ALSO_COVERS[0] as string] }], "rules[0]"],
    ] satisfies [Rule[], string][]) {
      expect(() =>
        filledSections([{ id: "formal-verification", data: { rules } }], lookup),
      ).toThrow(
        `the Formal verification section's data does not match sections/rules.schema.json: ${path}`,
      );
    }
  });

  // INF-8259's done-when: a person's copy of this runbook with an edited card
  // template draws the edited block on the next story, with no app change.
  it("draw a person's copy with its own edited card template once the copy is on", () => {
    const settings = new SettingsStore(openInMemoryDatabase());
    const personal = scratchDir("inf-formal-verification-copy-");
    const books = new Runbooks(
      join(process.cwd(), "resources/runbooks"),
      settings,
      () => [],
      personal,
    );
    books.copy("formal-verification", "my-formal-verification", "My formal verification");
    const copied = join(personal, "my-formal-verification", "sections/rules.card.html");
    writeFileSync(
      copied,
      "<section data-my-checks><h4>{{title}}</h4>{{#rules}}<p>{{rule}} ({{>strength}})</p>{{/rules}}</section>\n",
    );
    books.set("my-formal-verification", true);
    const lookupCopy = (id: string) => books.cardSection(id);
    const [section] = filledSections(
      [{ id: "formal-verification", data: { rules: [TWO_RULES.rules[0] as Rule] } }],
      lookupCopy,
    );
    expect(section?.card).toBe(
      "<section data-my-checks><h4>Formal verification</h4><p>Loading a saved meter reading gives back exactly the reading that was saved, unit included. (Property test: 2,000 cases tried)</p></section>",
    );
    // The pull request template the copy left alone still draws the approved words.
    expect(section?.markdown).toContain("**Formal verification** · 1 rule that must always hold");
  });
});
