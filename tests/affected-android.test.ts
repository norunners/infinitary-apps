import { describe, expect, it } from "vitest";
import { batchRunsAndroid, namedParts } from "../scripts/affected-android.ts";
import {
  ANDROID_JOB_BUDGET_MS,
  type AndroidPartRow,
  dealAndroidParts,
  journeyReach,
  UNRECORDED_PART_MS,
} from "../scripts/android-test-plan.ts";

// The approved Android plan (INF-10335), part android-ci: the Android check's
// emulator journeys are chosen by the parts a change reaches and dealt into
// jobs of about 20 recorded minutes, and the swept batch runs the Android
// JVM tests and pictures when a member changes android/ or a phone generator.

const minutes = (count: number) => count * 60_000;

const parts: AndroidPartRow[] = [
  {
    name: "words",
    test: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
    owns: ["android/app/src/main/res/values"],
  },
  {
    name: "join-read",
    test: "com.getinfinitary.app.journeys.JoinAndReadJourney",
    iphone: "join-read",
  },
];

describe("which Android journeys a change reaches", () => {
  it("reaches a part through its own test file alone", () => {
    expect(
      journeyReach(
        ["android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/JoinAndReadJourney.kt"],
        parts,
      ).parts,
    ).toEqual(["join-read"]);
  });

  it("reaches the parts that own a changed path", () => {
    expect(journeyReach(["android/app/src/main/res/values-ar/strings.xml"], parts).parts).toEqual([
      "words",
    ]);
  });

  it("reaches no journey for a JVM test or a change outside the Android check", () => {
    expect(
      journeyReach(
        [
          "android/app/src/test/kotlin/com/getinfinitary/app/pictures/ScreenPicturesTest.kt",
          "android/kit/src/test/kotlin/com/getinfinitary/kit/PhoneMessagesTest.kt",
          "src/core/devices/homeLink.ts",
          "docs/testing.md",
        ],
        parts,
      ).parts,
    ).toEqual([]);
  });

  it("reaches every part for the app's code, a phone generator, or an unreadable change", () => {
    const every = ["words", "join-read"];
    expect(
      journeyReach(["android/app/src/main/kotlin/com/getinfinitary/app/MainActivity.kt"], parts)
        .parts,
    ).toEqual(every);
    expect(journeyReach(["scripts/generate-phone-theme.ts"], parts).parts).toEqual(every);
    expect(journeyReach(["android/app/build.gradle.kts"], parts).parts).toEqual(every);
    expect(journeyReach(undefined, parts).parts).toEqual(every);
  });
});

describe("dealing the Android journeys into jobs", () => {
  it("keeps parts within one 20-minute job together", () => {
    expect(ANDROID_JOB_BUDGET_MS).toBe(minutes(20));
    expect(
      dealAndroidParts(["a", "b", "c"], { a: minutes(6), b: minutes(7), c: minutes(5) }),
    ).toEqual([{ number: 1, parts: ["a", "b", "c"] }]);
  });

  it("opens another job once the recorded minutes pass 20, each part once", () => {
    const jobs = dealAndroidParts(["a", "b", "c", "d"], {
      a: minutes(12),
      b: minutes(11),
      c: minutes(9),
      d: minutes(8),
    });
    expect(jobs).toEqual([
      { number: 1, parts: ["a", "d"] },
      { number: 2, parts: ["b", "c"] },
    ]);
  });

  it("runs a part longer than a job alone and counts an unrecorded part as five minutes", () => {
    expect(UNRECORDED_PART_MS).toBe(minutes(5));
    expect(dealAndroidParts(["long", "new1", "new2"], { long: minutes(25) })).toEqual([
      { number: 1, parts: ["long"] },
      { number: 2, parts: ["new1", "new2"] },
    ]);
    expect(dealAndroidParts([], {})).toEqual([]);
  });
});

describe("the swept batch's Android reading", () => {
  it("runs the Android check for the app, a phone generator, the check itself, or an unreadable change", () => {
    expect(batchRunsAndroid(["android/gradle/libs.versions.toml"])).toBe(true);
    expect(batchRunsAndroid(["scripts/generate-messages.ts", "src/shared/i18n/en.ts"])).toBe(true);
    expect(batchRunsAndroid([".github/workflows/android.yml"])).toBe(true);
    expect(batchRunsAndroid(undefined)).toBe(true);
  });

  it("skips it for a change the Android check does not read", () => {
    expect(
      batchRunsAndroid(["ios/Infinitary/InfinitaryApp/PhoneSceneTouches.swift", "docs/ios.md"]),
    ).toBe(false);
  });
});

describe("a request's named parts", () => {
  it("keeps the plan's order and refuses a part the plan does not have", () => {
    expect(namedParts("  words  ")).toEqual(["words"]);
    expect(() => namedParts("words join-reed")).toThrow(
      "No Android part is named join-reed; the parts are words",
    );
  });
});
