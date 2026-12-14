import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardCopyCase, GuardCopyReading } from "../helpers/browserProvided";

/**
 * A task browser on another computer brings a site's copy back to the
 * captain's own clipboard (docs/task-browser.md, "Copy"). The host reads the
 * page's computer's clipboard only after the page guard says a copy put words,
 * never before a press, since on Linux that read holds the page's computer
 * until something else wakes it. So the guard's word alone decides whether a
 * copy comes back, and it must match what Chromium's own copy does.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardCopies` (tests/helpers/pageGuardCopies.ts): a site's copy
 * or cut comes back exactly when Chromium put new words on the clipboard. The
 * host's side is the guard telling `copied` and the clipboard then holding
 * words (src/main/host/pageProtocol.ts, its carried input).
 */

const HELD = "words held before";

const COMMANDS: GuardCopyCase["command"][] = ["copy", "cut"];
const SELECTIONS: GuardCopyCase["selection"][] = ["none", "page", "field", "readonly", "editable"];
const HANDLERS: GuardCopyCase["handler"][] = [
  "none",
  "own words",
  "own words cleared",
  "own words as an item",
  "nothing set",
  "own words not cancelled",
];

function everyCase(): GuardCopyCase[] {
  const cases: GuardCopyCase[] = [];
  for (const command of COMMANDS)
    for (const selection of SELECTIONS)
      for (const handler of HANDLERS)
        for (const afterwards of ["kept", "removed"] as const) {
          if (selection === "none" && afterwards === "removed") continue;
          cases.push({ command, selection, handler, afterwards });
        }
  return cases;
}

const comesBack = (reading: GuardCopyReading): boolean =>
  reading.told.includes("copied") && reading.after !== "";

const putNewWords = (reading: GuardCopyReading): boolean =>
  reading.after !== HELD && reading.after !== "";

const toldWhole = (told: string[]): boolean =>
  told.length === 0 ||
  (told.length === 2 && told[0] === "copy" && ["copied", "copied nothing"].includes(told[1] ?? ""));

const named = (reading: GuardCopyReading): string =>
  `${reading.case.command} of ${reading.case.selection}, handler ${reading.case.handler}, ` +
  `${reading.case.afterwards}: told ${JSON.stringify(reading.told)}, clipboard ${JSON.stringify(reading.after)}`;

// Its own browser and 108 page loads: five times its fastest run, 6.5 s on a Mac (docs/test-cohorts.md, "Budgets").
test("a site's copy or cut comes back exactly when Chromium put new words on the clipboard", async () => {
  const readings = await commands.pageGuardCopies(HELD, everyCase());
  const wrong = readings.filter(
    (reading) => comesBack(reading) !== putNewWords(reading) || !toldWhole(reading.told),
  );
  expect(wrong.map(named)).toEqual([]);
  // Words each kind of copy puts, so the rule above is never met by copies that all copied nothing.
  const after = (wanted: Partial<GuardCopyCase>): string[] =>
    readings
      .filter((reading) =>
        Object.entries(wanted).every(
          ([key, value]) => reading.case[key as keyof GuardCopyCase] === value,
        ),
      )
      .map((reading) => reading.after);
  expect(
    after({ command: "copy", selection: "page", handler: "none", afterwards: "kept" }),
  ).toEqual(["words on the page"]);
  expect(
    after({ command: "copy", selection: "field", handler: "none", afterwards: "removed" }),
  ).toEqual(["words in a field"]);
  expect(
    after({ command: "cut", selection: "editable", handler: "none", afterwards: "kept" }),
  ).toEqual(["words that may be edited"]);
  expect(after({ command: "copy", selection: "none", handler: "own words" })).toEqual([
    "the site's own words",
  ]);
  expect(after({ command: "cut", selection: "page", handler: "none", afterwards: "kept" })).toEqual(
    [HELD],
  );
}, 35_000);

test("a copy event the page's own script dispatches is never told", async () => {
  const readings = await commands.pageGuardCopies(HELD, [
    { command: "script copy", selection: "page", handler: "own words", afterwards: "kept" },
    { command: "script copy", selection: "page", handler: "none", afterwards: "kept" },
  ]);
  expect(readings.map((reading) => ({ told: reading.told, after: reading.after }))).toEqual([
    { told: [], after: HELD },
    { told: [], after: HELD },
  ]);
});
