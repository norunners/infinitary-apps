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
  /** The part joins a second computer too (`tests/helpers/phoneSecondHome.ts`), whose ports the runner forwards first. */
  secondHome?: boolean;
  /**
   * The part starts a computer that keeps a copy (`tests/helpers/phoneTakeOver.ts`), whose port is known only once the
   * journey starts it, so the runner forwards each port `standby-state` names while the class runs.
   */
  standby?: boolean;
};

const TASK_LIST_JOURNEY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/TaskListJourney.kt";
const KEYBOARD_PROBE = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/KeyboardJourney.kt";
const CARD_BODY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/CardBodyJourney.kt";
const TALK_JOURNEY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/TalkJourney.kt";

export const ANDROID_PARTS = [
  // The words a count is told in on Android's own ICU, and Arabic's direction: an Android-only device check.
  { name: "words", test: "com.getinfinitary.app.journeys.WordsOnDeviceJourney", owns: ["android/app/src/main/res/values"] },
  // The scene's graphics-chip pen against its Canvas reference: an Android-only device check, as the emulator's
  // OpenGL ES driver is the boundary it proves.
  { name: "scene-pen", test: "com.getinfinitary.app.scene.ScenePenAgreementTest", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/scene/"] },
  // The scene's renderer keeps drawing on its own thread through a stalled main thread: the device's Choreographer and
  // EGL are what it proves.
  { name: "scene-thread", test: "com.getinfinitary.app.scene.SceneRendererThreadTest", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/scene/"] },
  // The iPhone's join parts (docs/android.md, "The parity ledger"): each joins its own disposable test home through the
  // shared harness `Journey` (android/app/src/androidTest/.../journeys/Journey.kt), so a change to the harness reaches
  // every part and a change to the app reaches them all.
  { name: "join-read", test: "com.getinfinitary.app.journeys.JoinAndReadJourney", iphone: "join-read" },
  { name: "join-activity", test: "com.getinfinitary.app.journeys.JoinActivityJourney", iphone: "join-activity" },
  { name: "join-away", test: "com.getinfinitary.app.journeys.JoinAwayJourney", iphone: "join-away" },
  { name: "homes", test: "com.getinfinitary.app.journeys.HomesJourney", iphone: "homes", secondHome: true },
  { name: "address", test: "com.getinfinitary.app.journeys.AddressJourney", iphone: "address" },
  { name: "tailscale", test: "com.getinfinitary.app.journeys.TailscaleJourney", iphone: "tailscale" },
  // Card alerts: the app is handed the stand-in relay's FCM messages as FCM's service would hand them.
  { name: "push", test: "com.getinfinitary.app.journeys.PushJourney", iphone: "push" },
  // The iPhone's task-list parts (issue #46): each sizes its own board through `TaskListJourney`, which only they read.
  { name: "task-updates-bottom", test: "com.getinfinitary.app.journeys.TaskListStartAtBottomJourney", iphone: "task-updates-bottom", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-middle", test: "com.getinfinitary.app.journeys.TaskListStartInMiddleJourney", iphone: "task-updates-middle", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesJourney", iphone: "task-updates-finish", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-start", test: "com.getinfinitary.app.journeys.TaskListFamilyStartsJourney", iphone: "task-updates-start", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish-middle", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesInMiddleJourney", iphone: "task-updates-finish-middle", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-open-done", test: "com.getinfinitary.app.journeys.TaskListOpensDoneAtBottomJourney", iphone: "task-updates-open-done", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-short", test: "com.getinfinitary.app.journeys.TaskListShortListKeepsPositionJourney", iphone: "task-updates-short", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish-short", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesToFitJourney", iphone: "task-updates-finish-short", owns: [TASK_LIST_JOURNEY] },
  { name: "pick", test: "com.getinfinitary.app.journeys.PickJourney", iphone: "pick" },
  { name: "cards-form", test: "com.getinfinitary.app.journeys.CardsFormJourney", iphone: "cards-form" },
  { name: "cards-media", test: "com.getinfinitary.app.journeys.CardsMediaJourney", iphone: "cards-media" },
  { name: "cards-revised-scroll", test: "com.getinfinitary.app.journeys.CardsRevisedScrollJourney", iphone: "cards-revised-scroll" },
  { name: "cards-reader", test: "com.getinfinitary.app.journeys.CardsReaderJourney", iphone: "cards-reader" },
  { name: "cards-edges", test: "com.getinfinitary.app.journeys.CardsEdgesJourney", iphone: "cards-edges" },
  { name: "cards-new", test: "com.getinfinitary.app.journeys.CardsNewJourney", iphone: "cards-new" },
  // The iPhone's card parts on the diagram's cover and a run's card: each joins its own
  // home through `Journey` and reads a card body's page through `CardNodes`, beside them.
  { name: "cards-diagram", test: "com.getinfinitary.app.journeys.CardsDiagramJourney", iphone: "cards-diagram" },
  { name: "cards-run", test: "com.getinfinitary.app.journeys.CardsRunJourney", iphone: "cards-run" },
  // A card's live reads: it reads the shown card's body through `CardBodyJourney`, which it shares only with the keyboard parts.
  { name: "cards-reads", test: "com.getinfinitary.app.journeys.CardsReadsJourney", iphone: "cards-reads", owns: [CARD_BODY] },
  { name: "cards-place", test: "com.getinfinitary.app.journeys.CardsPlaceJourney", iphone: "cards-place" },
  // The iPhone's file parts: they share `TalkJourney`, which stands the emulator's night mode, rotation and app language
  // in for the simulator controls, so a change to it reaches these parts alone.
  { name: "cards-files", test: "com.getinfinitary.app.journeys.CardsFilesJourney", iphone: "cards-files", owns: [TALK_JOURNEY] },
  { name: "task-files", test: "com.getinfinitary.app.journeys.TaskFilesJourney", iphone: "task-files", owns: [TALK_JOURNEY] },
  { name: "sent-rows", test: "com.getinfinitary.app.journeys.SentRowsJourney", iphone: "sent-rows", owns: [TALK_JOURNEY] },
  { name: "panels", test: "com.getinfinitary.app.journeys.PanelsTabJourney", iphone: "panels", owns: [TALK_JOURNEY] },
  { name: "panels-files", test: "com.getinfinitary.app.journeys.PanelFilesJourney", iphone: "panels-files", owns: [TALK_JOURNEY] },
  // The talk area's question stepper at a card's foot shares `TalkJourney` with them.
  { name: "card-questions", test: "com.getinfinitary.app.journeys.CardQuestionsJourney", iphone: "card-questions", owns: [TALK_JOURNEY] },
  // A card body read whole through accessibility each time a new body follows a closed one: an Android-only device
  // check, as Android System WebView's accessibility tree is the boundary it proves.
  { name: "card-body-read", test: "com.getinfinitary.app.journeys.CardBodyReadJourney", owns: [TALK_JOURNEY] },
  { name: "project-filter", test: "com.getinfinitary.app.journeys.ProjectFilterJourney", iphone: "project-filter" },
  { name: "tasks-rest", test: "com.getinfinitary.app.journeys.TasksRestJourney", iphone: "tasks-rest" },
  { name: "talk-drafts", test: "com.getinfinitary.app.journeys.TalkDraftsJourney", iphone: "talk-drafts" },
  { name: "scene-drift", test: "com.getinfinitary.app.journeys.SceneDriftJourney", iphone: "scene-drift" },
  // Google in Settings (docs/android.md, "Google in Settings"): the sign-in's setup, notice, caught and pasted returns,
  // Google Cloud's return checks and Sign out, against the test home's stand-in Google; then the computer's own update
  // under the message box, which the iPhone checks in talk-drafts.
  { name: "google", test: "com.getinfinitary.app.journeys.GoogleJourney", iphone: "google" },
  // The iPhone's Secrets and take over parts (docs/android.md, "Secrets approvals"): the emulator's screen lock PIN
  // answers the system's question where the simulator's Face ID does. The iPhone checks approvals in its rest part;
  // here they have a part of their own.
  { name: "cards-secret", test: "com.getinfinitary.app.journeys.CardsSecretJourney", iphone: "cards-secret" },
  { name: "cards-secret-bring", test: "com.getinfinitary.app.journeys.CardsSecretBringJourney", iphone: "cards-secret-bring" },
  { name: "secrets-approvals", test: "com.getinfinitary.app.journeys.SecretsApprovalsJourney" },
  { name: "take-over", test: "com.getinfinitary.app.journeys.TakeOverJourney", iphone: "take-over", standby: true },
  // The keyboard's room over a card (docs/android.md, "Home cards"): both parts read the screen through `KeyboardJourney`,
  // which only they read, and the card's body through `CardBodyJourney`, which only they and `cards-reads` read.
  { name: "keyboard-pinned", test: "com.getinfinitary.app.journeys.KeyboardPinnedJourney", iphone: "keyboard-pinned", owns: [KEYBOARD_PROBE, CARD_BODY] },
  { name: "body-field", test: "com.getinfinitary.app.journeys.BodyFieldJourney", iphone: "body-field", owns: [KEYBOARD_PROBE, CARD_BODY] },
  // The first screen's sample (docs/android.md, "The sample"): its made-up cards, tasks and Activity, and both ways out.
  { name: "sample", test: "com.getinfinitary.app.journeys.SampleJourney", iphone: "sample" },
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
  "scripts/android-journeys.ts",
  "scripts/android-alignment.ts",
  "scripts/build-android-tailscale.sh",
  ".github/actions/android-tailscale/action.yml",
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
