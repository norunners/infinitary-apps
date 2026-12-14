import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANDROID_PARTS, type AndroidPartRow } from "../scripts/android-test-plan.ts";
import { PHONE_PARTS } from "../scripts/phone-test-plan.ts";

// The approved Android plan (INF-10335), part android-ci: every part of the
// iPhone's check has an Android journey or a row in the parity ledger
// (docs/android.md, "The parity ledger"), so a part the iPhone gains cannot
// skip the Android app unnoticed.

type LedgerRow = { part: string; iphoneTest: string; android: string };

function ledger(text: string): LedgerRow[] {
  const section = text.split("## The parity ledger")[1]?.split(/\n## /)[0] ?? "";
  return [...section.matchAll(/^\| `([^`]+)` \| `([^`]+)`[^|]*\| ([^|]+?) \|$/gm)].map((row) => ({
    part: row[1]!,
    iphoneTest: row[2]!,
    android: row[3]!,
  }));
}

/** The parts the ledger and the Android plan leave without a journey or a row, and the rows that disagree. */
function parityGaps(
  rows: readonly LedgerRow[],
  iphone: readonly { name: string; test?: string; suite?: string }[],
  android: readonly AndroidPartRow[],
): string[] {
  const gaps: string[] = [];
  for (const part of iphone) {
    const journey = android.find((each) => each.iphone === part.name);
    const row = rows.filter((each) => each.part === part.name);
    if (row.length > 1) gaps.push(`${part.name} has ${row.length} ledger rows`);
    if (!journey && row.length === 0)
      gaps.push(`${part.name} has neither an Android journey nor a ledger row`);
    if (row[0] && row[0].iphoneTest !== (part.test ?? part.suite?.split("/")[0]))
      gaps.push(`${part.name}'s row names ${row[0].iphoneTest}`);
    if (journey && row[0] && row[0].android !== `\`${journey.test.split(".").at(-1)}\``)
      gaps.push(`${part.name}'s row says ${row[0].android}, not its journey ${journey.name}`);
  }
  for (const row of rows) {
    if (!iphone.some((part) => part.name === row.part))
      gaps.push(`the ledger names ${row.part}, no iPhone part`);
    if (!/^Phase [123]\b/.test(row.android) && !android.some((each) => each.iphone === row.part))
      gaps.push(`${row.part}'s row names ${row.android}, which no Android part checks`);
  }
  for (const each of android)
    if (each.iphone && !iphone.some((part) => part.name === each.iphone))
      gaps.push(`${each.name} names ${each.iphone}, no iPhone part`);
  return gaps;
}

const rows = ledger(readFileSync("docs/android.md", "utf8"));

describe("the Android app's parity with the iPhone's check", () => {
  it("gives every iPhone part an Android journey or a ledger row", () => {
    expect(parityGaps(rows, PHONE_PARTS, ANDROID_PARTS)).toEqual([]);
  });

  it("names a part the iPhone gains without a row", () => {
    const gained = [...PHONE_PARTS, { name: "pocket-dial", test: "testPocketDial" }];
    expect(parityGaps(rows, gained, ANDROID_PARTS)).toEqual([
      "pocket-dial has neither an Android journey nor a ledger row",
    ]);
  });

  it("asks a row to name the Android journey once one checks its part", () => {
    const iphone = [...PHONE_PARTS, { name: "pocket-dial", test: "testPocketDial" }];
    const waiting = [
      ...rows,
      { part: "pocket-dial", iphoneTest: "testPocketDial", android: "Phase 2" },
    ];
    const joined: AndroidPartRow[] = [
      ...ANDROID_PARTS,
      {
        name: "pocket-dial",
        test: "com.getinfinitary.app.journeys.PocketDialJourney",
        iphone: "pocket-dial",
      },
    ];
    expect(parityGaps(waiting, iphone, joined)).toEqual([
      "pocket-dial's row says Phase 2, not its journey pocket-dial",
    ]);
    const named = waiting.map((row) =>
      row.part === "pocket-dial" ? { ...row, android: "`PocketDialJourney`" } : row,
    );
    expect(parityGaps(named, iphone, joined)).toEqual([]);
    expect(parityGaps(named, iphone, ANDROID_PARTS)).toEqual([
      "pocket-dial's row names `PocketDialJourney`, which no Android part checks",
    ]);
  });
});
