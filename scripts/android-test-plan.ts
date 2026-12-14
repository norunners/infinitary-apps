import { readFileSync } from "node:fs";

/**
 * The Android check's emulator journeys (docs/testing.md, "The Android check on request"): each part is one
 * instrumented test class under `android/app/src/androidTest/`, run alone on an emulator. A part that checks what
 * an iPhone part checks names it in `iphone`, and the parity ledger's row for that part then names the Android test
 * (docs/android.md, "The parity ledger"; tests/android-parity.test.ts). `owns` lists the path prefixes only that
 * part reads, so a change to them reaches it alone; any other change to the app reaches every part.
 */
export type AndroidPartRow = {
  name: string;
  /** The instrumented test class, by its full name. */
  test: string;
  iphone?: string;
  owns?: readonly string[];
};

export const ANDROID_PARTS = [
  // The words a count is told in on Android's own ICU, and Arabic's direction: an Android-only device check.
  { name: "words", test: "com.getinfinitary.app.journeys.WordsOnDeviceJourney", owns: ["android/app/src/main/res/values"] },
] as const satisfies readonly AndroidPartRow[];

export type AndroidPart = (typeof ANDROID_PARTS)[number]["name"];

/** Where a part's test class lives. */
export const journeyFile = (row: Pick<AndroidPartRow, "test">) =>
  `android/app/src/androidTest/kotlin/${row.test.replaceAll(".", "/")}.kt`;

/** The phone generators, each of which writes Android files (docs/android-build.md, "Generated files"). */
export const PHONE_GENERATORS = [
  "scripts/generate-phone-contract.ts",
  "scripts/generate-phone-theme.ts",
  "scripts/generate-phone-scene.ts",
  "scripts/generate-phone-conversation.ts",
  "scripts/generate-phone-cards.ts",
  "scripts/generate-phone-settings.ts",
  "scripts/generate-messages.ts",
  "scripts/phone-android.ts",
] as const;

/** The Android check's own files: a change to one checks the check. */
export const ANDROID_LANE_FILES = [
  ".github/workflows/android.yml",
  "scripts/android-test-plan.ts",
  "scripts/affected-android.ts",
  "scripts/android-part-times.json",
] as const;

/** A path whose change the Android check reads: the app, a phone generator, or the check itself. */
export function androidPath(path: string): boolean {
  return (
    path.startsWith("android/") ||
    (PHONE_GENERATORS as readonly string[]).includes(path) ||
    (ANDROID_LANE_FILES as readonly string[]).includes(path)
  );
}

/** A JVM test's file, which the check's JVM tests and pictures run and no emulator journey reads. */
const jvmTest = (path: string) => /^android\/[^/]+\/src\/test\//.test(path);

export type JourneyReach = { parts: string[]; why: string[] };

/**
 * The journey parts a change reaches, in `parts` order: a part's own test file reaches that part, a path a part owns
 * reaches the parts that own it, a JVM test reaches none, and any other path `androidPath` reads, such as the app's
 * code, a shared journey helper, the build or a generator, reaches every part. An unreadable change reaches every part.
 */
export function journeyReach(
  paths: readonly string[] | undefined,
  parts: readonly AndroidPartRow[] = ANDROID_PARTS,
): JourneyReach {
  const every = (why: string): JourneyReach => ({ parts: parts.map((part) => part.name), why: [why] });
  if (paths === undefined) return every("The change could not be read, so every part runs.");
  const reached = new Set<string>();
  const why: string[] = [];
  for (const path of paths) {
    if (!androidPath(path) || jvmTest(path)) continue;
    const own = parts.find((part) => journeyFile(part) === path);
    if (own) {
      reached.add(own.name);
      why.push(`${path} is the ${own.name} part's test.`);
      continue;
    }
    const owners = parts.filter((part) => part.owns?.some((prefix) => path.startsWith(prefix)));
    if (owners.length > 0) {
      for (const owner of owners) reached.add(owner.name);
      why.push(`${path} is read by ${owners.map((owner) => owner.name).join(", ")}.`);
      continue;
    }
    return every(`${path} reaches every part.`);
  }
  return { parts: parts.filter((part) => reached.has(part.name)).map((part) => part.name), why };
}

/** A dealt job's recorded budget: about 20 minutes of journeys beside its emulator's start. */
export const ANDROID_JOB_BUDGET_MS = 20 * 60_000;

/** A part with no recorded time yet counts as this long until a run records one. */
export const UNRECORDED_PART_MS = 5 * 60_000;

/** Each part's recorded milliseconds on the emulator, from the Android check's own runs. */
export type AndroidPartTimes = Record<string, number>;

export function readAndroidPartTimes(path = new URL("./android-part-times.json", import.meta.url)): AndroidPartTimes {
  return JSON.parse(readFileSync(path, "utf8")) as AndroidPartTimes;
}

export type AndroidDealtJob = { number: number; parts: string[] };

/**
 * Deals parts into as few jobs of at most `budget` recorded milliseconds as the longest-first dealing fits: each part,
 * longest first, goes to the job it leaves lightest. A part longer than the budget runs alone. Each job keeps its parts
 * in the order given, and every part is dealt exactly once.
 */
export function dealAndroidParts(
  parts: readonly string[],
  times: AndroidPartTimes,
  budget = ANDROID_JOB_BUDGET_MS,
): AndroidDealtJob[] {
  if (parts.length === 0) return [];
  const ms = parts.map((part) => (times[part] ?? 0) > 0 ? times[part]! : UNRECORDED_PART_MS);
  const order = parts.map((_, index) => index).sort((a, b) => ms[b]! - ms[a]! || a - b);
  const deal = (count: number) => {
    const jobs = Array.from({ length: count }, () => ({ load: 0, indices: [] as number[] }));
    for (const index of order) {
      const lightest = jobs.reduce((best, job) => (job.load < best.load ? job : best));
      lightest.load += ms[index]!;
      lightest.indices.push(index);
    }
    return jobs;
  };
  const total = ms.reduce((sum, each) => sum + each, 0);
  let count = Math.max(1, Math.ceil(total / budget));
  let jobs = deal(count);
  while (jobs.some((job) => job.load > budget && job.indices.length > 1) && count < parts.length) jobs = deal(++count);
  return jobs
    .filter((job) => job.indices.length > 0)
    .map((job) => job.indices.toSorted((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!)
    .map((indices, at) => ({ number: at + 1, parts: indices.map((index) => parts[index]!) }));
}
