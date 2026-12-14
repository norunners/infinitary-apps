import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ForgeCheckState } from "../src/shared/checkSnapshot.ts";
import type { TaskFactsInput } from "../src/shared/taskFacts.ts";
import { taskPriorityMarkOf } from "../src/shared/taskPriority.ts";
import type { TaskPlanItem } from "../src/shared/taskPlan.ts";
import type { TaskDetail, TaskView } from "../src/shared/tasks.ts";
import { BATCH_GATE } from "../src/shared/batchGate.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import type { PanelTaskBoard, PanelTaskRow } from "../src/shared/personal/contracts.ts";
import { staleGeneratedFile } from "./github-errors.ts";
import { ANDROID_APP_FIXTURES, ANDROID_ASSETS, ANDROID_KIT_FIXTURES, keepGenerated } from "./phone-android.ts";

/**
 * Where the Android app keeps each file (docs/android-build.md, "Generated files"): the scene's data the app draws
 * from, and the same readings for the Android tests, the app's beside the app and the kit's beside the kit.
 */
function androidCopy(file: string): string {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (file.startsWith("ios/Infinitary/InfinitaryApp/")) return `${ANDROID_ASSETS}/${name}`;
  if (file.startsWith("ios/Infinitary/InfinitaryTests/")) return `${ANDROID_APP_FIXTURES}/${name}`;
  if (file.startsWith("ios/Infinitary/InfinitaryKit/Tests/")) return `${ANDROID_KIT_FIXTURES}/${name}`;
  throw new Error(`No Android place for ${file}`);
}

/** The parts of the Mac's Tasks panel (src/panels/now/rows.ts) this reads; that module builds with the renderer, not here. */
type NowBoard = PanelTaskBoard;
type NowRow = { task: PanelTaskRow; depth: number; home?: string | null; rest?: string };
type NowFilter = { query: string; projectId: string | null; tag?: string | null };
type NowRows = {
  NOW_GROUPS: readonly string[];
  OPEN_BY_DEFAULT: ReadonlySet<string>;
  rowsOf(board: NowBoard, filter: NowFilter): Map<string, NowRow[]>;
  earlierRowsOf(tasks: NowBoard["tasks"], groups: Map<string, NowRow[]>, filter: NowFilter): NowRow[];
  wordOf(task: PanelTaskRow): string;
  rowTrailing(task: PanelTaskRow): unknown;
  newFilingCount(rows: readonly NowRow[]): number;
  failedStartCount(tasks: readonly PanelTaskRow[]): number;
  tagChipsOf(board: NowBoard, filter: NowFilter): { id: string | null; name: string; count: number | null }[];
};
/** The parts of the Mac's task board (src/panels/now/boardMoves.ts and boardTiles.ts) this reads; they build with the renderer too. */
type BoardMoves = {
  moveContextOf(task: PanelTaskRow): unknown;
  boardMenuOf(task: PanelTaskRow, lane: string, context: unknown): unknown[];
  boardMoveOf(task: PanelTaskRow, from: string, target: string, context: unknown): unknown;
  dropAskOf(key: string, effects: unknown): unknown;
};
type BoardTiles = { boardLaneOf(task: PanelTaskRow): string | null };

/** INF-1066: native drawing shares desktop geometry and tuning, not a web runtime.
 * The comparison traces are readings of the desktop's executable choreography. */
const runner = await openModuleRunner();
try {
  const character = join(REPO_ROOT, "src/renderer/src/character");
  const { FM_STATES } = await runner.import<typeof import("../src/renderer/src/character/targets.ts")>(join(character, "targets.ts"));
  const { EMOTE_DURATION_MS, FIDGET_DURATION_MS } = await runner.import<typeof import("../src/renderer/src/character/machine.ts")>(join(character, "machine.ts"));
  const { CAPTAIN_LIGHT, GEM_WIRES, TIER_SOLIDS, WAIT_LIGHT } = await runner.import<typeof import("../src/renderer/src/character/crew/crewmate.ts")>(join(character, "crew/crewmate.ts"));
  const { CROWDED_PLANES, GALAXY_ARM, GALAXY_DUST, GROWING_RING, LARGE_FLEET, formationRadius, planeRadius } = await runner.import<typeof import("../src/renderer/src/character/crew/orbitalPlanes.ts")>(join(character, "crew/orbitalPlanes.ts"));
  const { FleetLook } = await runner.import<typeof import("../src/renderer/src/character/crew/largeFleet.ts")>(join(character, "crew/largeFleet.ts"));
  const { CLUSTER_LAYOUT, ComputerOrbits } = await runner.import<typeof import("../src/renderer/src/character/crew/computers.ts")>(join(character, "crew/computers.ts"));
  const { OUT_OF_FOCUS_LIGHT, lightFrame, restedLight } = await runner.import<typeof import("../src/renderer/src/character/crew/focusLight.ts")>(join(character, "crew/focusLight.ts"));
  const { groupOf, groupPlanOf } = await runner.import<typeof import("../src/renderer/src/character/crew/crewGroups.ts")>(join(character, "crew/crewGroups.ts"));
  const { ORION, BIG_DIPPER } = await runner.import<typeof import("../src/renderer/src/character/constellations.ts")>(join(character, "constellations.ts"));
  const { SATURN } = await runner.import<typeof import("../src/renderer/src/character/saturn.ts")>(join(character, "saturn.ts"));
  const { GALAXY } = await runner.import<typeof import("../src/renderer/src/character/galaxy.ts")>(join(character, "galaxy.ts"));
  const { ALGOL } = await runner.import<typeof import("../src/renderer/src/character/algol.ts")>(join(character, "algol.ts"));
  const { TRAVEL_PER_SECOND, WARP, WARP_LEAD, WARP_SCHEDULE, WARP_STARS, WARP_TRAVEL } = await runner.import<typeof import("../src/renderer/src/character/warp.ts")>(join(character, "warp.ts"));
  const { WARP_RELEASE_MS } = await runner.import<typeof import("../src/renderer/src/character/crew/warp.ts")>(join(character, "crew/warp.ts"));
  const supernova = await runner.import<typeof import("../src/renderer/src/character/supernova.ts")>(join(character, "supernova.ts"));
  const { supernovaKick } = await runner.import<typeof import("../src/renderer/src/character/crew/supernova.ts")>(join(character, "crew/supernova.ts"));
  const meteors = await runner.import<typeof import("../src/renderer/src/character/meteors.ts")>(join(character, "meteors.ts"));
  const { CINCH, cinchFrame, cinchMotes } = await runner.import<typeof import("../src/renderer/src/character/cinch.ts")>(join(character, "cinch.ts"));
  const { FLICKER_TUNING } = await runner.import<typeof import("../src/renderer/src/character/flicker.ts")>(join(character, "flicker.ts"));
  const { CALM, CALM_REST } = await runner.import<typeof import("../src/renderer/src/character/calm.ts")>(join(character, "calm.ts"));
  const { REPLY_EMOTES, replyFrame } = await runner.import<typeof import("../src/renderer/src/character/replies.ts")>(join(character, "replies.ts"));
  const { CAPTAIN_BREATH_MS, CrewOrbit, DEFAULT_ORBIT, PLANES_GLYPH_PX, REMOTE_TRIP, WAIT_ARC_RATE } = await runner.import<typeof import("../src/renderer/src/character/crew/orbit.ts")>(join(character, "crew/orbit.ts"));
  const { CORNERS, FIXED_STARS, JITTER, NARROW_STEP_DEG, REACH_DEG, RHO, ROOM_PX, STEP_DEG, skyPlaces } = await runner.import<typeof import("../src/renderer/src/character/crew/fixedStars.ts")>(join(character, "crew/fixedStars.ts"));
  const { CONSTELLATION } = await runner.import<typeof import("../src/renderer/src/character/crew/constellation.ts")>(join(character, "crew/constellation.ts"));
  const { FIRSTMATE_SESSION_ID } = await runner.import<typeof import("../src/shared/observe.ts")>(join(REPO_ROOT, "src/shared/observe.ts"));
  const { DEPENDENCY_VISUAL } = await runner.import<typeof import("../src/shared/dependencyVisual.ts")>(join(REPO_ROOT, "src/shared/dependencyVisual.ts"));
  const { taskFactsOf } = await runner.import<typeof import("../src/shared/taskFacts.ts")>(join(REPO_ROOT, "src/shared/taskFacts.ts"));
  const { taskStatusLabel, taskStatusOf } = await runner.import<typeof import("../src/shared/taskPresentation.ts")>(join(REPO_ROOT, "src/shared/taskPresentation.ts"));
  const { checksFinishedAgo, checksSpanWords } = await runner.import<typeof import("../src/shared/checksSpan.ts")>(join(REPO_ROOT, "src/shared/checksSpan.ts"));
  const { reasoningWord } = await runner.import<typeof import("../src/shared/reasoning.ts")>(join(REPO_ROOT, "src/shared/reasoning.ts"));
  const { feedRelativeAge } = await runner.import<typeof import("../src/shared/relativeAge.ts")>(join(REPO_ROOT, "src/shared/relativeAge.ts"));
  const { clipPlanLine, foldPlan, planCounts } = await runner.import<typeof import("../src/shared/taskPlan.ts")>(join(REPO_ROOT, "src/shared/taskPlan.ts"));
  const { earlierRowsOf, failedStartCount, newFilingCount, NOW_GROUPS, OPEN_BY_DEFAULT, rowsOf, rowTrailing, tagChipsOf, wordOf } = await runner.import<NowRows>(join(REPO_ROOT, "src/panels/now/rows.ts"));
  const { failedCountWords, newCountWords } = await runner.import<typeof import("../src/panels/now/words.ts")>(join(REPO_ROOT, "src/panels/now/words.ts"));
  const { recordBarOf } = await runner.import<typeof import("../src/shared/recordBar.ts")>(join(REPO_ROOT, "src/shared/recordBar.ts"));
  const { partsSentenceSpeaks, partsStatusOf, recordAttentionOf, recordClosedLineOf } = await runner.import<typeof import("../src/shared/recordAttention.ts")>(join(REPO_ROOT, "src/shared/recordAttention.ts"));
  const { recordStartOf } = await runner.import<typeof import("../src/shared/recordStart.ts")>(join(REPO_ROOT, "src/shared/recordStart.ts"));
  const { taskWaitStatus } = await runner.import<typeof import("../src/shared/taskWaits.ts")>(join(REPO_ROOT, "src/shared/taskWaits.ts"));
  const { boardMenuOf, boardMoveOf, dropAskOf, moveContextOf } = await runner.import<BoardMoves>(join(REPO_ROOT, "src/panels/now/boardMoves.ts"));
  const { boardLaneOf } = await runner.import<BoardTiles>(join(REPO_ROOT, "src/panels/now/boardTiles.ts"));
  const { taskMovesOf } = await runner.import<typeof import("../src/shared/taskMoves.ts")>(join(REPO_ROOT, "src/shared/taskMoves.ts"));
  const { rowControlsOf, rowStartOf } = await runner.import<{
    rowStartOf: (task: PanelTaskRow) => { label: string; reason: string | null } | null;
    rowControlsOf: (task: PanelTaskRow, group: string, home?: string | null) => unknown;
  }>(join(REPO_ROOT, "src/panels/now/rows.ts"));
  const { dropQuestionOf, dropRefusalOf } = await runner.import<typeof import("../src/shared/recordDrop.ts")>(join(REPO_ROOT, "src/shared/recordDrop.ts"));
  const { recordPillToneOf } = await runner.import<typeof import("../src/renderer/src/cards/recordFooter.ts")>(join(REPO_ROOT, "src/renderer/src/cards/recordFooter.ts"));
  // The record's tabs and head are renderer modules the scripts' project does not compile (a store behind the tabs,
  // JSX in the head), so these name only the shapes this reading takes from them.
  const { taskTabFactsOf, taskTabsOf } = await runner.import<{
    taskTabFactsOf: (task: TaskDetail) => unknown;
    taskTabsOf: (browser: null, facts: unknown) => Array<{ kind: string; label: string; count?: number }>;
  }>(join(REPO_ROOT, "src/renderer/src/cards/taskTabs.ts"));
  const { taskFilesOf } = await runner.import<typeof import("../src/shared/taskFiles.ts")>(join(REPO_ROOT, "src/shared/taskFiles.ts"));
  const { TASK_TIME_LANES, taskTimeOf } = await runner.import<typeof import("../src/shared/taskTime.ts")>(join(REPO_ROOT, "src/shared/taskTime.ts"));
  const { laneWords, timeWords } = await runner.import<typeof import("../src/renderer/src/cards/taskTimeWords.ts")>(
    join(REPO_ROOT, "src/renderer/src/cards/taskTimeWords.ts"));
  const { crewStateOf } = await runner.import<typeof import("../src/renderer/src/cards/crewmateState.ts")>(join(REPO_ROOT, "src/renderer/src/cards/crewmateState.ts"));
  const { recordAsksOf, recordWordsFoldName } = await runner.import<{
    recordAsksOf: (task: TaskDetail) => Array<{ id: string }>;
    recordWordsFoldName: (task: TaskDetail) => string | null;
  }>(join(REPO_ROOT, "src/renderer/src/cards/RecordHead.tsx"));
  // The stack is a renderer module the scripts' project does not compile, so this names only the shapes it reads.
  const { departureIndex, neighboursOf } = await runner.import<{
    departureIndex: (shown: Array<{ id: string }>, unread: readonly string[], action: "depart", neighbours: readonly string[]) => number;
    neighboursOf: (ids: readonly string[], left: string) => string[];
  }>(join(REPO_ROOT, "src/renderer/src/app/stack.ts"));
  const { satellitePhase } = await runner.import<typeof import("../src/renderer/src/character/crew/satellites.ts")>(join(character, "crew/satellites.ts"));
  const { heldFocus, holdsBack, pillShown, projectPillsOf, waitingElsewhere } = await runner.import<typeof import("../src/shared/projectFocus.ts")>(join(REPO_ROOT, "src/shared/projectFocus.ts"));
  const { workingLightOf } = await runner.import<typeof import("../src/shared/nowPanel.ts")>(join(REPO_ROOT, "src/shared/nowPanel.ts"));
  const { focusedKeyOf, linesInFocus } = await runner.import<typeof import("../src/panels/activity/feedRows.ts")>(join(REPO_ROOT, "src/panels/activity/feedRows.ts"));
  const { arrangePanels, RAIL_SLOTS } = await runner.import<typeof import("../src/shared/panelArrangement.ts")>(join(REPO_ROOT, "src/shared/panelArrangement.ts"));
  const { offForFocus, panelShowsIn } = await runner.import<typeof import("../src/shared/panelProjects.ts")>(join(REPO_ROOT, "src/shared/panelProjects.ts"));
  const { isPanelHidden } = await runner.import<typeof import("../src/shared/preferences.ts")>(join(REPO_ROOT, "src/shared/preferences.ts"));
  const { OPEN_EXTERNAL_HREF_MAX, splitCardBodyUrls } = await runner.import<typeof import("../src/shared/linkify.ts")>(join(REPO_ROOT, "src/shared/linkify.ts"));
  const outputs = {
    "ios/Infinitary/InfinitaryApp/PhoneSceneData.generated.json": {
      orbit: DEFAULT_ORBIT, remoteTrip: REMOTE_TRIP, program: Object.fromEntries(Object.entries(CONSTELLATION).filter(([, value]) => typeof value === "number")),
      firstmateID: FIRSTMATE_SESSION_ID, dependency: { ...DEPENDENCY_VISUAL, phase: satellitePhase(0, 1, 0, true) },
      targets: FM_STATES, durations: EMOTE_DURATION_MS, fidgets: FIDGET_DURATION_MS,
      solids: TIER_SOLIDS, gemWires: GEM_WIRES, planes: CROWDED_PLANES,
      ring: { startRadiusPx: GROWING_RING.startRadiusPx, remoteShare: CLUSTER_LAYOUT.sizeShare, glyphPx: PLANES_GLYPH_PX,
        remoteGlyphPx: CLUSTER_LAYOUT.crewGlyphPx, crowdedGlyphPx: CLUSTER_LAYOUT.crowdedGlyphPx, crowdedCrew: CLUSTER_LAYOUT.crowdedCrew }, constellations: { orion: ORION, dipper: BIG_DIPPER },
      saturn: SATURN, galaxy: GALAXY, algol: ALGOL, flicker: FLICKER_TUNING, calm: { ...CALM, restOuter: CALM_REST[0], restInner: CALM_REST[1] }, cinch: CINCH, warp: warpData(), supernova: supernovaData(),
      meteors: meteorsData(),
      captain: { ...CAPTAIN_LIGHT, breathMs: CAPTAIN_BREATH_MS },
      wait: { ...WAIT_LIGHT, arcRate: WAIT_ARC_RATE },
      batch: BATCH_GATE,
      focus: { outOfFocusLight: OUT_OF_FOCUS_LIGHT },
      largeFleet: LARGE_FLEET,
      fixedStars: { ...FIXED_STARS, corners: CORNERS, rho: RHO, jitter: JITTER, stepDeg: STEP_DEG, narrowStepDeg: NARROW_STEP_DEG, roomPx: ROOM_PX, reachDeg: REACH_DEG },
    },
    "ios/Infinitary/InfinitaryTests/PhoneSceneTraces.generated.json": REPLY_EMOTES.flatMap((emote) =>
      [0, 0.05, 0.15, 0.25, 0.4, 0.55, 0.7, 0.85, 1].map((progress) => ({ emote, progress, frame: replyFrame(emote, progress) }))),
    "ios/Infinitary/InfinitaryTests/PhoneCinchTraces.generated.json": cinchTraces(),
    "ios/Infinitary/InfinitaryTests/PhoneFocusLight.generated.json": focusLightTraces(),
    "ios/Infinitary/InfinitaryTests/PhoneCrewGroups.generated.json": crewGroupReadings(),
    "ios/Infinitary/InfinitaryTests/PhoneSupernovaTraces.generated.json": supernovaTraces(),
    "ios/Infinitary/InfinitaryTests/PhoneMeteorsTraces.generated.json": meteorsTraces(),
    "ios/Infinitary/InfinitaryTests/PhoneOrbitSeats.generated.json": orbitSeats(),
    "ios/Infinitary/InfinitaryTests/PhoneFixedStars.generated.json": fixedStarReadings(),
    "ios/Infinitary/InfinitaryTests/PhoneLargeFleet.generated.json": largeFleetReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneTaskFacts.generated.json": taskFactReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneTaskList.generated.json": taskListReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneTaskRecord.generated.json": taskRecordReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneRowMoves.generated.json": taskMoveReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneCardDeparture.generated.json": departureReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhonePanelOrder.generated.json": panelOrderReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhonePanelProjects.generated.json": panelProjectsReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneLinkedWords.generated.json": addressReadings(),
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneProjectFocus.generated.json": projectFocusReadings(),
  };
  /**
   * INF-7045's plan, part 2: thread replies as the computer splits them at the addresses the opener takes
   * (src/shared/linkify.ts), for the phone's twin of that split to replay.
   */
  function address(total: number): string {
    const head = "https://example.com/long?q=";
    return head + "a".repeat(total - head.length);
  }
  function addressReadings() {
    return [
      "Open https://openrouter.ai/settings/keys and sign in.",
      "I kept your harbour reply with this chart. Its survey is at https://www.charts.noaa.gov/ChartCatalog/, and the older copy at http://www.charts.noaa.gov/old.",
      "PR is up: https://github.com/acme/repo.",
      "Run it at http://localhost:5173/ or http://127.0.0.1:8080/health, or http://[::1]:3000/; the preview is http://app.localhost:5173/ and not http://localhost.example.com/.",
      "(see https://en.wikipedia.org/wiki/API_(disambiguation)) and [https://openrouter.ai/docs]",
      "打开 https://openrouter.ai/settings/keys。然后登录（https://openrouter.ai/docs）",
      "Tracked at https://acme.atlassian.net/browse/INF-12 as INF-12.",
      "openrouter.ai/keys has no scheme, and javascript:alert(1) or file:///etc/hosts open nothing.",
      "Two lines\nhttps://openrouter.ai/activity\nend",
      "HTTPS://OpenRouter.ai/Keys in capitals 🚢 then https://openrouter.ai/models?order=top&q=neon#list!",
      "Done, thanks.",
      // Issue #699: an address the thread's opener can carry stays a link; one character past that cap stays words.
      address(OPEN_EXTERNAL_HREF_MAX),
      address(OPEN_EXTERNAL_HREF_MAX + 1),
    ].map((text) => ({ text, parts: splitCardBodyUrls(text) }));
  }
  /** INF-3830 piece 2: the computer's rails read as one column, left top to right bottom, for the phone's panel order to replay. */
  function panelOrderReadings() {
    type Slot = { x: "left" | "right"; y: "top" | "bottom" };
    const at = (x: Slot["x"], y: Slot["y"]): Slot => ({ x, y });
    const panels = [
      { id: "open-prs", preferred: at("left", "top"), order: 100 },
      { id: "quota-glance", preferred: at("right", "top"), order: 20 },
      { id: "crew-reports", preferred: at("left", "top"), order: 100 },
      { id: "tokyo-clock", preferred: at("left", "bottom"), order: 5 },
      { id: "token-watch", preferred: at("right", "bottom"), order: 50 },
      { id: "token-watch-2", preferred: at("right", "bottom"), order: 50 },
      { id: "now-playing", preferred: at("left", "bottom"), order: 7 },
    ];
    const layouts: Array<[string, Record<string, unknown>]> = [
      ["no arrangement, each where it asks", {}],
      ["no arrangement, a saved placement moves one", { placements: { "open-prs": at("right", "bottom") } }],
      ["no arrangement, More picks rank top and bottom", { panelOrder: ["crew-reports", "now-playing", "tokyo-clock"] }],
      ["an arrangement lists them all", { arrangement: { left: { top: ["tokyo-clock", "open-prs"], bottom: ["crew-reports"] },
        right: { top: ["token-watch", "quota-glance"], bottom: ["now-playing", "token-watch-2"] } } }],
      ["an arrangement, new panels land at each slot's middle", { arrangement: { left: { top: ["tasks", "open-prs"], bottom: ["activity"] },
        right: { top: [], bottom: ["token-watch"] } } }],
      ["an arrangement lists one panel twice", { arrangement: { left: { top: ["open-prs", "quota-glance"], bottom: ["open-prs"] },
        right: { top: [], bottom: [] } } }],
    ];
    return layouts.map(([name, patch]) => {
      const layout = { collapsedPanels: {}, hiddenPanels: {}, placements: {}, ...patch } as Parameters<typeof arrangePanels>[0];
      const arranged = arrangePanels(layout, panels);
      const known = new Set(panels.map((panel) => panel.id));
      return { name, layout, panels, column: RAIL_SLOTS.flatMap((slot) => arranged[slot.x][slot.y]).filter((id) => known.has(id)) };
    });
  }
  /**
   * INF-12223's phone piece: which panels the computer's rails keep under a project focus (src/shared/panelProjects.ts),
   * for the phone's Panels column to replay. `rule` is every case of hidden, a panel's projects and the focus over three
   * projects, `archived` among them as a project the focus no longer holds; `columns` is one layout's rails read as one
   * column under each focus, each panel off for the focus left out as its rail leaves it out.
   */
  function panelProjectsReadings() {
    const focuses = [null, "north-pier", "south-pier", "tide-tables"];
    const lists = [undefined, ["north-pier"], ["south-pier"], ["north-pier", "south-pier"], ["archived"]];
    const rule = [false, true].flatMap((hidden) => lists.flatMap((projects) => focuses.map((focus) =>
      ({ hidden, projects: projects ?? null, focus, shows: panelShowsIn({ hidden, projects, focus }) }))));
    type Slot = { x: "left" | "right"; y: "top" | "bottom" };
    const at = (x: Slot["x"], y: Slot["y"]): Slot => ({ x, y });
    const panels = [
      { id: "open-prs", preferred: at("left", "top"), order: 100 },
      { id: "quota-glance", preferred: at("right", "top"), order: 20 },
      { id: "crew-reports", preferred: at("left", "top"), order: 100 },
      { id: "tokyo-clock", preferred: at("left", "bottom"), order: 5 },
      { id: "token-watch", preferred: at("right", "bottom"), order: 50 },
      { id: "now-playing", preferred: at("left", "bottom"), order: 7 },
    ];
    const layout = {
      collapsedPanels: { "open-prs": true }, hiddenPanels: { "now-playing": true }, placements: {},
      arrangement: { left: { top: ["open-prs", "crew-reports"], bottom: ["tokyo-clock", "now-playing"] },
        right: { top: ["quota-glance"], bottom: ["token-watch"] } },
      panelProjects: { "open-prs": ["north-pier", "south-pier"], "crew-reports": ["south-pier"], "token-watch": ["archived"],
        "now-playing": ["north-pier"] },
    } as Parameters<typeof arrangePanels>[0];
    const arranged = arrangePanels(layout, panels);
    const known = new Set(panels.map((panel) => panel.id));
    const columns = focuses.map((focus) => ({
      focus,
      column: RAIL_SLOTS.flatMap((slot) => arranged[slot.x][slot.y])
        .filter((id) => known.has(id) && !isPanelHidden(layout, id) && !offForFocus(layout, id, focus)),
    }));
    return { rule, layout, panels, columns };
  }
  /** The Files tab's list as `taskFilesOf` reads a task's cards: each item by its identity and the card naming it. */
  function filesReading(row: TaskDetail) {
    const list = taskFilesOf(row.cards);
    return { files: list.files.map(({ file, card }) => ({ id: file.id, card: card.id })),
      pictures: list.pictures.map(({ picture, card }) => ({ src: picture.src, card: card.id })),
      recordings: list.recordings.map(({ picture, card }) => ({ src: picture.src, card: card.id })),
      sounds: list.sounds.map(({ sound, card }) => ({ src: sound.src, card: card.id })), count: list.count };
  }
  /** INF-3155: the card the Mac's stack brings up when the shown card leaves, for the phone's to replay. */
  function departureReadings() {
    const stacks: Array<[string, string[], string, string[], string[]]> = [
      ["all read, a middle card closes", ["a", "b", "c", "d"], "b", ["a", "c", "d"], []],
      ["all read, the first card closes", ["a", "b", "c"], "a", ["b", "c"], []],
      ["all read, the last card closes", ["a", "b", "c"], "c", ["a", "b"], []],
      ["all read, the next card left too", ["a", "b", "c", "d"], "b", ["a", "d"], []],
      ["all read, the last two left together", ["a", "b", "c"], "c", ["a"], []],
      ["all read, the stack reordered as it closed", ["a", "b", "c"], "a", ["c", "b"], []],
      ["an unread card waits before it", ["a", "b", "c", "d"], "c", ["a", "b", "d"], ["a"]],
      ["an unread card arrived as it closed", ["a", "b"], "b", ["a", "c"], ["c"]],
      ["only new cards are left", ["a"], "a", ["x", "y"], []],
      ["the only card closes", ["a"], "a", [], []],
    ];
    return stacks.map(([name, previous, left, ids, unread]) => {
      const at = departureIndex(ids.map((id) => ({ id })), unread, "depart", neighboursOf(previous, left));
      return { name, previous, left, ids, unread, comesUp: ids[at] ?? null };
    });
  }
  /** INF-6951: the desktop's light for one board, two computers and two projects, as summaries open and close, for the phone's to replay. */
  function focusLightTraces() {
    const projects: Record<string, string> = { "web-home": "website", "shop-home": "shop", "web-studio": "website", "shop-studio": "shop" };
    const projectOf = (id: string) => projects[id];
    const crew = [...Object.keys(projects), "unnamed-home"].map((id) => ({ id, alpha: 1 }));
    const frame = { crew } as unknown as Parameters<typeof lightFrame>[0];
    const durationMs = 360;
    const steps: Array<{ held: string | null; rested: string | null; elapsedMs: number }> = [
      { held: null, rested: null, elapsedMs: 0 },
      { held: null, rested: "web-home", elapsedMs: 120 },
      { held: null, rested: "web-home", elapsedMs: 300 },
      { held: null, rested: "shop-studio", elapsedMs: 180 },
      { held: null, rested: "unnamed-home", elapsedMs: 400 },
      { held: "website", rested: "shop-home", elapsedMs: 400 },
      { held: "website", rested: null, elapsedMs: 90 },
      { held: null, rested: null, elapsedMs: 400 },
    ];
    const state = new Map<string, number>();
    return { projects, durationMs, steps: steps.map((step) => {
      const lit = lightFrame(frame, restedLight({ project: step.held, projectOf }, step.rested), state, step.elapsedMs, durationMs);
      return { ...step, light: Object.fromEntries(lit.crew.map((c) => [c.id, Math.round(c.alpha * 1e9) / 1e9])) };
    }) };
  }
  /**
   * Grouping the crew animation by project (docs/crew-orbits.md, "Grouping by project"): the desktop's own groups for
   * rosters across the captain's answers - one project of the person's own with crew sits with the first mate, the
   * built-in projects always do, an away computer's crew stay in its frozen group - for the phone's port to replay.
   */
  function crewGroupReadings() {
    const projects = [
      { id: "scratch", name: "Scratch", builtIn: true },
      { id: "workspace", name: "Workspace", builtIn: true },
      { id: "website", name: "website", builtIn: false },
      { id: "shop", name: "shop", builtIn: false },
    ];
    const ofTask: Record<string, string> = {
      "web-home": "website", "web-studio": "website", "shop-home": "shop", "shop-studio": "shop",
      "scratch-studio": "scratch", "workspace-home": "workspace", "web-away": "website", "shop-away": "shop",
    };
    type Crew = { id: string; computer: string; away: boolean };
    const at = (id: string): Crew => ({ id, computer: id.endsWith("-home") ? "home" : id.endsWith("-studio") ? "studio" : "away-mac", away: id.endsWith("-away") });
    const rosters: Array<{ name: string; grouping: "computer" | "project"; focus: string | null; crew: string[]; unknown?: string }> = [
      { name: "by computer", grouping: "computer", focus: null, crew: ["web-home", "shop-studio"] },
      { name: "one project of the person's own", grouping: "project", focus: null, crew: ["web-home", "web-studio", "scratch-studio", "workspace-home"] },
      { name: "two projects, nothing focused", grouping: "project", focus: null, crew: ["web-home", "web-studio", "shop-home", "shop-studio", "scratch-studio"] },
      { name: "two projects, one focused", grouping: "project", focus: "shop", crew: ["web-home", "web-studio", "shop-home", "shop-studio"] },
      { name: "a built-in project focused", grouping: "project", focus: "scratch", crew: ["web-home", "shop-studio", "scratch-studio"] },
      { name: "an away computer's crew", grouping: "project", focus: null, crew: ["web-home", "shop-studio", "web-away", "shop-away"] },
      { name: "a project the board does not name yet", grouping: "project", focus: null, crew: ["web-home", "shop-home", "shop-studio"], unknown: "shop-studio" },
    ];
    return { projects, rosters: rosters.map((roster) => {
      const projectOf = (id: string) => (id === roster.unknown ? "gone" : ofTask[id]);
      const input = { grouping: roster.grouping, projects, projectOf, focus: roster.focus };
      const crew = roster.crew.map(at);
      const plan = groupPlanOf(input, crew);
      return {
        name: roster.name, grouping: roster.grouping, focus: roster.focus,
        crew: crew.map((cm) => ({ ...cm, project: projectOf(cm.id) })),
        plan, groups: plan ? Object.fromEntries(crew.map((cm) => [cm.id, groupOf(plan, input, cm)])) : null,
      };
    }) };
  }
  /** INF-3011: the desktop cinch's frames and motes through a shortening that runs and one only heard ending, for the phone's to replay. */
  function cinchTraces() {
    const fixed = (n: number) => Math.round(n * 1e9) / 1e9;
    const spans: Array<number | null> = [null, 4300, 0];
    return spans.flatMap((endedAt) => [0, 120, 450, 899, 900, 1500, 2100, 3300, 4300, 4700, 5100, 5390, 1000, 1700].map((t) => {
      const frame = cinchFrame(t, endedAt);
      const flight = frame ? cinchMotes(frame) : null;
      return {
        endedAt, t,
        frame: frame && { phase: frame.phase, k: fixed(frame.k), vis: fixed(frame.vis), lift: fixed(frame.lift), holdS: fixed(frame.holdS), u: fixed(frame.u) },
        motes: flight?.motes.map((mote) => ({ slot: mote.slot, u: fixed(mote.u) })) ?? [], arrival: fixed(flight?.arrival ?? 0),
      };
    }));
  }
  /** INF-1755: the warps' settings, schedule, travel and the very stars the desktop draws, only the ones it reads. */
  function warpData() {
    const fixed = (n: number) => Math.round(n * 1e6) / 1e6;
    const stars = (list: Array<[number, number, number]>, count: number) => list.slice(0, count).map((s) => s.map(fixed));
    return { ...WARP, travelPerSecond: TRAVEL_PER_SECOND, releaseMs: WARP_RELEASE_MS, schedule: WARP_SCHEDULE, lead: WARP_LEAD,
      travel: Array.from(WARP_TRAVEL, fixed), head: stars(WARP_STARS.head, WARP.stars), side: stars(WARP_STARS.side, Math.ceil(WARP.stars * 0.6)),
      inner: stars(WARP_STARS.inner, WARP_STARS.inner.length) };
  }
  /** The supernova fidget's settings, schedule and tables: every spark, ray, shard and flight the desktop draws. */
  function supernovaData() {
    const fixed = (n: number) => Math.round(n * 1e6) / 1e6;
    const { SUPERNOVA, SN_SCHEDULE, SN_SPARKS, SN_RAYS, SN_SHARDS, SN_FLING } = supernova;
    return { ...SUPERNOVA, releaseMs: WARP_RELEASE_MS, schedule: SN_SCHEDULE,
      sparks: SN_SPARKS.map((k) => [k.a, k.f, k.near, k.size, k.alpha, k.big ? 1 : 0, k.glint ? 1 : 0].map(fixed)),
      rays: SN_RAYS.map((r) => [r.a, r.len, r.alpha, r.width].map(fixed)),
      shards: SN_SHARDS.map((h) => [h.a, h.r, h.spin, h.turn, h.half, h.alpha].map(fixed)),
      // The flights stay whole: the phone replays the vertices to the desktop's own digits.
      fling: SN_FLING.map((v) => [v.far, v.delay]) };
  }
  /** The desktop supernova's curves, eyes, vertices and crew kick through one fidget, for the phone's to replay. */
  function supernovaTraces() {
    const fixed = (n: number) => Math.round(n * 1e9) / 1e9;
    const { snCollapse, snFront, snFade, snFlash, snPulsar, supernovaBody, supernovaEyes, placeSupernovaVertices } = supernova;
    const rank = [3, 4, 0, 1, 7, 5, 15, 2, 9, 11, 13, 12, 8, 10, 14, 6];
    const c = 100, R = 27;
    return [0, 0.04, 0.1, 0.18, 0.2, 0.21, 0.22, 0.24, 0.3, 0.4, 0.55, 0.7, 0.76, 0.85, 0.93, 0.97, 1].map((et) => {
      const pts = Array.from({ length: 16 }, (_, i) => [c + Math.cos(i * 0.4) * R, c + Math.sin(i * 0.7) * R, 1, 0] as [number, number, number, number]);
      const progress = new Float64Array(16);
      const dots = { scale: new Float64Array(16).fill(1), white: new Float64Array(16) };
      const trails = placeSupernovaVertices(et, rank, pts, c, R, 3.5, progress, dots);
      const frame = { et, t: 3.5, release: 1, coreR: 81, heat: 0 };
      const body = supernovaBody(et), eyes = supernovaEyes(et);
      return {
        et, collapse: fixed(snCollapse(et)), front: fixed(snFront(et)), fade: fixed(snFade(et)), flash: fixed(snFlash(et)), pulsar: fixed(snPulsar(et)),
        body: [body.squeeze, body.spin, body.glow].map(fixed), eyes: [eyes.look[0], eyes.look[1], eyes.lid, eyes.wide, eyes.gather].map(fixed),
        rank, points: pts.map((p) => [p[0], p[1]].map(fixed)), progress: Array.from(progress, fixed),
        scale: Array.from(dots.scale, fixed), white: Array.from(dots.white, fixed), trails: trails.length,
        kick: [0, 60, 120, 180, 240].map((d) => fixed(supernovaKick(d, frame))),
      };
    });
  }
  /** The meteor fidgets' settings, schedule and tables: every meteor, piece, star and grain of dust the desktop draws. */
  function meteorsData() {
    const { METEORS, METEOR_SCHEDULE, STORM_DIR, FIREBALL_PATH, SHOWER_METEORS, STORM_METEORS, FIREBALL_HERALDS, FIREBALL_FRAGMENTS,
      FIREBALL_BURST, METEOR_STARS, FIREBALL_DUST } = meteors;
    // The desktop builds its tables on a grid every machine agrees on (meteors.ts), so they go over as they are and
    // the phone replays their lights to the desktop's own digits.
    const meteor = (m: (typeof SHOWER_METEORS)[number]) =>
      [m.x0, m.y0, m.ux, m.uy, m.L, m.t0, m.life, m.lifeF, m.mag, m.w, m.flare, m.linger, m.near ? 1 : 0];
    const piece = (f: (typeof FIREBALL_FRAGMENTS)[number]) => [f.u, f.v, f.drag, f.side, f.life, f.w, f.a, f.turn];
    return { shower: METEORS.shower, storm: METEORS.storm, fireball: METEORS.fireball, stars: METEORS.stars, crewLight: METEORS.crewLight,
      reachPx: METEORS.reachPx, releaseMs: WARP_RELEASE_MS,
      schedule: Object.fromEntries(Object.entries(METEOR_SCHEDULE).filter(([, value]) => typeof value === "number")),
      flares: METEOR_SCHEDULE.flares, stormDir: STORM_DIR, path: FIREBALL_PATH,
      showerMeteors: SHOWER_METEORS.map(meteor), stormMeteors: STORM_METEORS.map(meteor), heralds: FIREBALL_HERALDS.map(meteor),
      fragments: FIREBALL_FRAGMENTS.map(piece), burst: FIREBALL_BURST.map(piece), skyStars: METEOR_STARS.map((s) => [s.x, s.y, s.m]),
      dust: FIREBALL_DUST };
  }
  /** The desktop meteor fidgets' carriage, eyes, lights, storm points and crew light through each fidget, for the phone's to replay. */
  function meteorsTraces() {
    // Seven places: Math.exp and its kin differ in their last bits between machines, and a finer grid would let
    // that cross a step on some of these readings; the replay compares to six.
    const fixed = (n: number) => Math.round(n * 1e7) / 1e7;
    const { meteorBody, meteorEyes, meteorLights, meteorLitAt, placeStormVertices, stormFlights, stormLanded } = meteors;
    const rank = [3, 4, 0, 1, 7, 5, 15, 2, 9, 11, 13, 12, 8, 10, 14, 6];
    const c = 140, R = 75.6;
    const home = new Float64Array(32);
    // On the grid the tables use, so every machine reads the same points.
    for (let i = 0; i < 16; i++) { home[2 * i] = fixed(Math.cos(i * 0.4) * R * 0.8); home[2 * i + 1] = fixed(Math.sin(i * 0.7) * R * 0.8); }
    const crew: Array<[number, number]> = [[0, 0], [110, -40], [-150, 60], [40, 180], [-90, -200], [220, 90]];
    return (["shower", "storm", "fireball"] as const).flatMap((variant) =>
      [0, 0.03, 0.08, 0.12, 0.2, 0.3, 0.4, 0.5, 0.53, 0.56, 0.6, 0.65, 0.7, 0.72, 0.75, 0.8, 0.84, 0.88, 0.9, 0.93, 0.97, 1].map((et) => {
        const flights = variant === "storm" ? stormFlights(et, rank, home) : [];
        const sky = meteorLights(variant, et, flights);
        const landed = variant === "storm" ? stormLanded(et, rank, home) : null;
        const body = meteorBody(variant, et), eyes = meteorEyes(variant, et, sky.watch, landed, R);
        const pts = Array.from({ length: 16 }, (_, i) => [c + (home[2 * i] ?? 0), c + (home[2 * i + 1] ?? 0)]);
        const progress = new Float64Array(16), placed = new Float64Array(32);
        const dots = { scale: new Float64Array(16).fill(1), fade: new Float64Array(16).fill(1), white: new Float64Array(16) };
        const glints = variant === "storm" ? placeStormVertices(et, rank, pts, c, progress, dots, placed).length : 0;
        return {
          variant, et, rank, home: Array.from(home),
          body: [body.hush, body.spin, body.follow, body.wish].map(fixed),
          eyes: [eyes.look[0], eyes.look[1], eyes.lid, eyes.wide, eyes.happy].map(fixed),
          watch: [sky.watch.x, sky.watch.y, sky.watch.v].map(fixed), lights: sky.lights.length,
          lit: crew.map(([x, y]) => fixed(meteorLitAt(sky.lights, x, y))),
          flights: flights.map((f) => [f.i, f.x, f.y, f.dn].map(fixed)),
          progress: Array.from(progress, fixed), scale: Array.from(dots.scale, fixed), fade: Array.from(dots.fade, fixed),
          white: Array.from(dots.white, fixed), glints,
        };
      }));
  }
  /** INF-1926: the desktop crew summary's own facts and words for rows in each state it reads, for the phone's sheet to replay. */
  function taskFactReadings() {
    const now = Date.UTC(2026, 9, 29, 17, 0);
    const min = 60_000;
    const modelNames: Record<string, string> = { "openai-codex/gpt-6.1-terra": "GPT-6.1 Terra", "anthropic/claude-opus-5-5": "Claude Opus 5.5" };
    const modelName = (model: string) => modelNames[model] ?? model.slice(model.indexOf("/") + 1);
    const base: TaskView = {
      id: "t-1887", key: "INF-1887", projectId: "p-inf", parentId: null, kind: "work", title: "Show the crewmate's checks on the phone",
      goal: "Show the crewmate's checks on the phone", priority: 0, status: "active", activity: "running",
      workPosture: { state: "active", reason: "turn" }, closedReason: null, startPolicy: "when-ready",
      flags: { blocked: false, held: false, needsYou: false, ready: false }, blockedBy: [], blocks: [], children: { total: 0, closed: 0 },
      assignee: "crewmate", model: "openai-codex/gpt-6.1-terra", tier: "high", repo: { name: "infinitary", branch: "fm/task-1887" },
      delivery: null, outcomeSummary: null, waitingCardId: null, createdAt: now - 90 * min, updatedAt: now - 2 * min,
      startedAt: now - 80 * min, closedAt: null,
    };
    const log: TaskDetail["activityLog"] = [
      { id: 1, at: now - 80 * min, kind: "dispatched", text: "The crewmate started on GPT-6.1 Terra." },
      { id: 2, at: now - 40 * min, kind: "progress", text: "Read the phone's task row and the desktop's summary." },
      { id: 3, at: now - 12 * min, kind: "pr_opened", text: "Opened pull request #612.", change: { url: "https://github.com/infinitary-labs/infinitary/pull/612", from: 7, to: 23 },
        actions: [{ at: now - 9 * min, text: "Running the phone's unit tests" }] },
      { id: 4, at: now - 3 * min, kind: "steered", text: "You asked it to keep the scene still." },
      { id: 5, at: now - 2 * min, kind: "progress", text: "Checked the waiting task's words.", from: { id: "t-1890", key: "INF-1890" } },
    ];
    const items = (labels: string[], current: number, skipped: number[] = []) => labels.map((label, i) => ({
      label, short: label.split(" ")[0] ?? label, since: now - (labels.length - i) * 5 * min,
      state: skipped.includes(i) ? ("skipped" as const) : i < current ? ("done" as const) : i === current ? ("current" as const) : ("next" as const),
    }));
    const plan = { items: items(["Brief the work", "Port the facts", "Draw the sheet", "Photograph it"], 2), at: now - 6 * min };
    const read: Partial<TaskDetail> = { activityLog: log, said: { at: now - 5 * min, text: "Drawing the sheet's fact strip." }, plan,
      reasoning: { level: "high", lower: "quick" } };
    const pr = { mode: "direct-pr" as const, prNumber: 612, prUrl: "https://github.com/infinitary-labs/infinitary/pull/612", headSha: "c0ffee1" };
    const checks = (states: ForgeCheckState[], extra: object = {}) => ({ headSha: "c0ffee1", items: states.map((state, i) => ({ name: `check-${i + 1}`, state })), absenceDeclared: false, ...extra });
    const cases: Array<[string, Partial<TaskView> & Partial<TaskDetail>]> = [
      ["working with its record, plan and checks", { ...read, delivery: { ...pr, ci: "pending", ciAt: now - min, ciStartedAt: now - 15 * min,
        checks: checks(["pending", "success", "pending"]) } }],
      ["working before its record answers", { delivery: { ...pr, ci: "pending" } }],
      ["waiting for your merge", { ...read, waitingCardId: "card-1", waitingCardMerges: true, workPosture: { state: "idle", reason: "captain" }, activity: "idle",
        delivery: { ...pr, ci: "green", ciAt: now - 4 * min, ciStartedAt: now - 30 * min, ciFinishedAt: now - 16 * min, checks: checks(["success", "success", "skipped"]) } }],
      ["a decision card is ready", { waitingCardId: "card-2", activity: "idle", workPosture: { state: "idle", reason: "captain" } }],
      ["waiting for prerequisites", { requiredAction: { cardId: "card-3", state: "blocked", result: "Waiting for INF-1880" } }],
      ["a required action is ready", { requiredAction: { cardId: "card-3", state: "ready", result: "Ready" } }],
      ["starting", { status: "open", activity: null, workPosture: undefined, startAttempt: { phase: "preparing", since: now - min } }],
      ["could not start", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", startNotice: { reason: "No model" } }],
      ["queued behind other work", { status: "open", activity: null, workPosture: undefined, queueWait: { line: "Waiting for a crew place since 9:58 AM", since: now - 62 * min } }],
      ["backlog, blocked", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", flags: { blocked: true, held: false, needsYou: false, ready: false } }],
      ["queued, held", { status: "open", activity: null, workPosture: undefined, flags: { blocked: false, held: true, needsYou: false, ready: false } }],
      ["a program waiting on its parts", { status: "open", activity: null, workPosture: undefined, program: true, children: { total: 3, closed: 1 } }],
      ["a backlog parent whose part works", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", children: { total: 3, closed: 1 },
        partsStatus: "working" }],
      ["a backlog parent whose part waits on you", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", children: { total: 3, closed: 1 },
        partsStatus: "waiting" }],
      ["a program waiting on its one part", { status: "open", activity: null, workPosture: undefined, program: true, children: { total: 1, closed: 0 } }],
      ["backlog on a computer out of reach", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request",
        executionDeviceId: "dev-mini", place: { name: "Mac mini", where: "on Mac mini", reach: "out-of-reach" } }],
      ["backlog by itself", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request" }],
      // INF-8452: a task handed to the first mate reads Working with its words; one only assigned waits for Start.
      ["handed to the first mate", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", assignee: "firstmate", firstmate: "handed" }],
      ["assigned to the first mate", { status: "open", activity: null, workPosture: undefined, startPolicy: "on-request", assignee: "firstmate", firstmate: "assigned" }],
      ["waiting for a batch", { ...read, workPosture: { state: "active", reason: "checks", batch: "waiting" } }],
      ["running in a batch", { ...read, workPosture: { state: "active", reason: "checks", batch: "in-batch" } }],
      ["paused in a batch", { ...read, workPosture: { state: "active", reason: "checks", batch: "paused" } }],
      ["retrying at its provider", { ...read, workPosture: { state: "active", reason: "guidance", atProvider: "retrying" } }],
      ["stuck at its provider", { ...read, workPosture: { state: "idle", reason: "inactive", atProvider: "stuck" } }],
      ["held after the app stopped twice", { ...read, activity: "interrupted", workPosture: { state: "idle", reason: "inactive", crashHeld: true } }],
      ["waiting for its checks", { ...read, workPosture: { state: "active", reason: "checks" }, delivery: { ...pr, ci: "red", ciStartedAt: now - 50 * min, ciFinishedAt: now - 38 * min,
        checks: checks(["failure", "success", "success"]) } }],
      ["background work", { workPosture: { state: "active", reason: "job" } }],
      ["working on a computer connecting", { executionDeviceId: "dev-mini", place: { name: "Mac mini", where: "on Mac mini", reach: "connecting" } }],
      ["working on a computer out of reach", { executionDeviceId: "dev-mini", place: { name: "Mac mini", where: "on Mac mini", reach: "reconnecting" } }],
      // The captain's ask: a computer being updated reads updating, never out of reach, whatever its reach.
      ["working on a computer being updated", { executionDeviceId: "dev-mini", place: { name: "Mac mini", where: "on Mac mini", reach: "out-of-reach", updating: true } }],
      ["idle with an older computer being updated", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, executionDeviceId: "dev-mini",
        place: { name: "Mac mini", where: "on Mac mini", reach: "in-reach", noNewWork: true, updating: true } }],
      ["interrupted", { activity: "interrupted", workPosture: undefined }],
      ["idle on one task", { activity: "idle", workPosture: { state: "idle", reason: "dependency" }, blockedBy: ["INF-1880"], blockedSince: { "INF-1880": now - 25 * min } }],
      ["idle on two tasks", { activity: "idle", workPosture: { state: "idle", reason: "dependency" }, blockedBy: ["INF-1880", "INF-1881"] }],
      ["idle on a computer that takes no new work", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, executionDeviceId: "dev-mini",
        place: { name: "Mac mini", where: "on Mac mini", reach: "in-reach", noNewWork: true } }],
      ["idle with an older computer", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, executionDeviceId: "dev-mini",
        place: { name: "Mac mini", where: "on Mac mini", reach: "out-of-reach", noNewWork: true } }],
      ["idle with no continuing work", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, model: "anthropic/claude-opus-5-5", tier: "premium",
        ...read, reasoning: { level: "xhigh", lower: "capped" }, delivery: { ...pr, checks: checks([], { absenceDeclared: true }) } }],
      ["idle with no posture", { activity: "idle", workPosture: undefined, model: null, tier: null, ...read }],
      ["paused for access", { activity: "idle", workPosture: { state: "paused", reason: "access" }, delivery: { ...pr, ci: "pending", checks: checks(["success"], { problem: "the host refused the read" }) } }],
      ["done and answered", { status: "done", activity: null, workPosture: undefined, closedReason: "answered", ...read,
        delivery: { ...pr, ci: "merged", reviewVerdict: "pass", reviewRisk: "low" } }],
      ["done with its required action", { status: "done", activity: null, workPosture: undefined, closedReason: "merged", requiredAction: { cardId: "card-4", state: "checked", result: "Installed 1.4" } }],
      ["dropped after failing", { status: "dropped", activity: null, workPosture: undefined, closedReason: "failed", delivery: { ...pr, reviewVerdict: "findings", reviewRisk: "high" } }],
      ["a version its checks were not read for", { delivery: { ...pr, headSha: "d00d1e2", ci: "pending", checks: checks(["success"]) } }],
      ["a reading still incomplete", { delivery: { ...pr, ci: "pending", checks: checks(["success", "neutral"], { complete: false }) } }],
      // INF-4552: a finished neutral check holds nothing; a check a person must start holds.
      ["a neutral check", { delivery: { ...pr, ci: "green", checks: checks(["neutral", "success"]) } }],
      ["a check waiting to be started", { delivery: { ...pr, ci: "pending",
        checks: { ...checks(["success"]), items: [{ name: "check-1", state: "success" }, { name: "approve", state: "neutral", manual: true }] } } }],
      // INF-4557: a GitLab job that failed where its project allows it holds nothing and says so.
      ["a check allowed to fail", { delivery: { ...pr, ci: "green",
        checks: { ...checks(["success"]), items: [{ name: "check-1", state: "success" }, { name: "lint", state: "neutral", failureAllowed: true }] } } }],
      // INF-11418 fix 2: the app's own batch check waiting in line counts apart, never as a check running.
      ["its checks passed, waiting for its batch", { delivery: { ...pr, ci: "pending", ciStartedAt: now - 3 * 60 * min,
        checks: { ...checks(["success", "success"]), items: [{ name: "check-1", state: "success" }, { name: "check-2", state: "success" }, { name: "infinitary/queue", state: "pending" }] } } }],
      ["no checks reported yet", { delivery: { ...pr, ci: "pending", ciStartedAt: now - 2 * min, checks: checks([]) } }],
      // INF-3915: PR #1600's first reading, one skipped check before the checks that run registered.
      ["only a skipped check", { delivery: { ...pr, ci: "pending", ciStartedAt: now - 2 * min, checks: checks(["skipped"], { complete: true }) } }],
      ["only skipped checks, declared", { delivery: { ...pr, ci: "green", checks: checks(["skipped", "skipped"], { complete: true, absenceDeclared: true }) } }],
      ["a branch with no reading", { delivery: { mode: "local-only", changeLabel: "fm/task-1887", ci: "no-pr" } }],
      ["green with no reading", { delivery: { ...pr, ci: "green", ciStartedAt: now - 3 * 60 * min - 5 * min, ciFinishedAt: now - 30 * 1000 } }],
      ["a run started by hand", { delivery: { mode: "local-only", ci: "no-pr", runChecks: { runId: 7, name: "verify", state: "running", startedAt: now - 70 * min, at: now - min } } }],
      ["a run cancelled by hand", { delivery: { mode: "local-only", runChecks: { runId: 8, name: "verify", state: "cancelled", startedAt: now - 9 * min, finishedAt: now - 4 * min, at: now - 4 * min } } }],
      ["a review blocked", { delivery: { ...pr, ci: "green", reviewVerdict: "blocked" } }],
      ["only another task's rows", { ...read, activityLog: [{ id: 9, at: now - 7 * min, kind: "progress", text: "Its blocker merged.", from: { id: "t-1880", key: "INF-1880" } }], said: null, plan: null }],
      ["only the start line", { ...read, activityLog: [{ id: 1, at: now - 8 * min, kind: "dispatched", text: "The crewmate started." }, { id: 2, at: now - min, kind: "steered", text: "You wrote to it." }], said: null }],
      ["a long plan, clipped", { ...read, plan: { items: items(Array.from({ length: 18 }, (_, i) => `Item ${i + 1} of the long plan`), 2), at: now - 2 * min } }],
      ["a long plan, folded and clipped", { ...read, plan: { items: items(Array.from({ length: 24 }, (_, i) => `Item ${i + 1} of the longer plan`), 9, [3]), at: now - 2 * min } }],
      ["a plan folded", { ...read, plan: { items: items(Array.from({ length: 10 }, (_, i) => `Step ${i + 1}`), 6), at: now - 61 * min } }],
      ["a plan all done", { ...read, plan: { items: items(["Brief", "Build"], 2), at: now - 26 * 60 * min } }],
      ["a plan between items", { ...read, plan: { items: items(["Brief", "Build", "Ship"], 1).map((item) => item.state === "current" ? { ...item, state: "next" as const } : item), at: now } }],
    ];
    /** The summary's line of dots as `PlanDots` builds it: the finished items folded, then the tail past the line's room. */
    function planDots(plan: TaskPlanItem[]) {
      type Dot = { label: string; short: string; state: TaskPlanItem["state"]; group?: number };
      const fold = foldPlan(plan);
      const unclipped: Dot[] = fold
        ? [{ state: "done", short: `${fold.folded.length} done`, label: fold.folded.map((item) => item.label).join(", "), group: fold.folded.length }, ...fold.rest]
        : plan;
      const clip = clipPlanLine(unclipped);
      const nodes: Dot[] = clip
        ? [...clip.shown, { state: clip.later.every((node) => node.state === "done") ? "done" : "next", short: `${clip.later.length} more`,
            label: clip.later.map((node) => node.label).join(", "), group: clip.later.length }]
        : unclipped;
      return nodes.map(({ label, short, state, group }) => ({ label, short, state, group }));
    }
    return { now, modelNames, cases: cases.map(([name, patch]) => {
      const row = { ...base, ...patch } as TaskFactsInput & TaskView;
      const facts = taskFactsOf(row, modelName);
      const shown = facts.plan ? facts.plan.items : [];
      const counts = planCounts(shown);
      const checks = facts.delivery?.checks;
      return { name, row, facts: { ...facts, why: undefined, label: taskStatusLabel(facts.status),
        reasoningWords: facts.reasoning ? reasoningWord(facts.reasoning) : undefined,
        nowAge: facts.now ? feedRelativeAge(facts.now.at, now) : undefined,
        planAge: facts.plan ? feedRelativeAge(facts.plan.at, now) : undefined,
        planWords: facts.plan ? { count: `${counts.done} of ${counts.total}`, skipped: counts.skipped,
          current: counts.current ? counts.current.label : counts.done === counts.total ? "All done" : "Between items" } : undefined,
        planDots: facts.plan ? planDots(shown) : undefined,
        checksWords: checks ? (checks.span ? checksSpanWords(checks.words, checks.span, now) : checks.words) : undefined,
        // INF-2528: the summary's footer says the checks as one state with its time.
        checksStateWords: checks ? (checks.span ? checksSpanWords(checks.state, checks.span, now) : checks.state) : undefined,
        checksAgo: checks?.span?.finishedAt != null ? checksFinishedAgo(checks.span.finishedAt, now) : undefined } };
    }) };
  }
  /**
   * INF-2928 piece 1: the desktop Tasks panel's own reading of one board - its Pinned section (INF-3127), its groups,
   * their order and depth, each row's word and trailing words, the wait line and the folding headers' counts - with and
   * without a search, for the phone's list to replay.
   */
  /** The rows the task list's and the project focus's readings build their boards from. */
  function boardRows() {
    const now = Date.UTC(2026, 10, 6, 17, 0);
    const min = 60_000;
    const project = (id: string, key: string, name: string, repo: string | null, kind?: "personal") => ({ id, key, name, archived: false,
      repo: repo ? { name: repo, delivery: "direct-pr" as const, autonomy: false, ...(kind ? { kind } : {}) } : null,
      counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 } });
    const row = (n: number, title: string, patch: Record<string, unknown> = {}): TaskView => ({
      id: `t-${n}`, key: `INF-${n}`, projectId: "p-inf", parentId: null, kind: "work", title, goal: title, priority: 2,
      status: "open", activity: null, closedReason: null, startPolicy: "when-ready",
      flags: { blocked: false, held: false, needsYou: false, ready: false }, blockedBy: [], blocks: [], children: { total: 0, closed: 0 },
      assignee: null, model: null, tier: null, repo: null, delivery: null, outcomeSummary: null, waitingCardId: null,
      createdAt: now - (3000 - n) * min, updatedAt: now - min, startedAt: null, closedAt: null, ...patch }) as TaskView;
    const started = (minutes: number) => ({ status: "active", startedAt: now - minutes * min, assignee: "crewmate" });
    const idle = (reason: string) => ({ activity: "idle", workPosture: { state: "inactive", reason } });
    const running = { activity: "running", workPosture: { state: "active", reason: "turn" } };
    const flags = (blocked: boolean, held: boolean) => ({ flags: { blocked, held, needsYou: false, ready: false } });
    const done = (closed: number) => ({ status: "done", closedReason: "landed", startedAt: now - 2 * closed * min, closedAt: now - closed * min });
    return { now, min, project, row, started, idle, running, flags, done };
  }
  /**
   * INF-2820 piece 2: the desktop's project focus over one board, for the phone's Filter to replay: which projects get
   * a pill and what each counts (`projectPillsOf`), whether the pills show (`pillShown`), which saved focus holds
   * (`heldFocus`), the tail (`waitingElsewhere`) and the Activity lines a focus keeps (`linesInFocus`). Scratch and the
   * app's own workspace get a pill only while each lists a task, an archived project none.
   * INF-2820 piece 3: which cards each focus holds off Home (`holdsBack`), the board read and before it is.
   * INF-9261: how each task that counts as working reads, working now or idle by its row's mark (`workingLightOf`).
   */
  function projectFocusReadings() {
    const { now, min, project, row, started, idle, running, done } = boardRows();
    const keyed = (n: number, key: string, projectId: string, title: string, patch: Record<string, unknown> = {}) =>
      row(n, title, { key: `${key}-${n}`, projectId, ...patch });
    const projects = [project("p-inf", "INF", "Infinitary", "infinitary"), project("p-har", "HAR", "Harbour", "harbour"),
      project("p-web", "WEB", "Website", "website"), { ...project("p-old", "OLD", "Old site", "old-site"), archived: true },
      project("p-scr", "SCR", "Scratch", null), project("p-ws", "WS", "Workspace", "workspace", "personal"),
      project("p-own", "OWN", "Your notes", "notes", "personal")];
    const tasks = [
      keyed(1, "INF", "p-inf", "Answer the harbour master", { ...started(50), ...idle("captain"), waitingCardId: "card-1" }),
      keyed(2, "INF", "p-inf", "Port the row's word", { ...started(40), ...running }),
      // A parent that lists under Working only beside its working part counts as itself, not as working.
      keyed(3, "INF", "p-inf", "Rebuild the pier", { ...started(45), ...idle("inactive") }),
      keyed(4, "INF", "p-inf", "Sink the piles", { ...started(25), ...running, parentId: "t-3" }),
      keyed(5, "HAR", "p-har", "Relight the lamp", { ...started(30), ...idle("captain"), waitingCardId: "card-5" }),
      keyed(6, "HAR", "p-har", "Ring the bell", { ...started(20), ...idle("captain"), waitingCardId: "card-6" }),
      keyed(7, "WEB", "p-web", "Compress the hero images", { ...started(10), ...running }),
      keyed(8, "OLD", "p-old", "Retire the old site", { ...started(10), ...idle("captain"), waitingCardId: "card-8" }),
      keyed(9, "WS", "p-ws", "Tidy the workspace notes", { ...done(30) }),
      keyed(10, "INF", "p-inf", "Mark the old wreck", { status: "dropped", closedReason: "dropped", closedAt: now - 5 * min }),
      // INF-7344: work resting on another project's maintainers, or on the captain's own put-off, lists but is not working.
      keyed(11, "INF", "p-inf", "Contribute the widget fix upstream", { ...started(35), activity: "idle",
        workPosture: { state: "idle", reason: "checks", maintainers: true } }),
      keyed(12, "HAR", "p-har", "Choose the logo later", { ...started(15), activity: "idle",
        workPosture: { state: "idle", reason: "captain", putOff: "word" } }),
      // INF-9261: a checks or batch wait, a dependency and a timed wait count as idle; a background job works now.
      keyed(13, "INF", "p-inf", "Wait for the pier checks", { ...started(12), activity: "idle",
        workPosture: { state: "active", reason: "checks" } }),
      keyed(14, "WEB", "p-web", "Wait for the batch check", { ...started(11), activity: "idle",
        workPosture: { state: "active", reason: "checks", batch: "waiting" } }),
      keyed(15, "HAR", "p-har", "Polish the lamp lens", { ...started(9), activity: "idle",
        workPosture: { state: "active", reason: "job" } }),
      keyed(16, "WEB", "p-web", "Swap the hero copy", { ...started(8), activity: "idle", blockedBy: ["INF-2"],
        workPosture: { state: "idle", reason: "dependency" } }),
      keyed(17, "INF", "p-inf", "Retry the tide table", { ...started(7), activity: "idle",
        workPosture: { state: "idle", reason: "timed-wait" } }),
      keyed(18, "HAR", "p-har", "Answer the guidance", { ...started(6), activity: "idle",
        workPosture: { state: "active", reason: "guidance" } }),
      keyed(19, "INF", "p-inf", "Plan the next pier", { status: "open", firstmate: "handed" }),
    ];
    const board = { seq: 1, tasks, projects, closedLeftOut: { done: { "p-scr": ["t-99"] } } };
    const pills = projectPillsOf(board);
    const taskProjects = new Map(board.tasks.map((task) => [task.id, task.projectId]));
    const card = (id: string, title: string, taskId?: string) =>
      ({ id, title, author: taskId ? "crewmate" : "firstmate", body: "<p>Read it.</p>", actions: [], ...(taskId ? { taskId } : {}) });
    // Cards about a task of each project, the first mate's own about no task, one about a task in an archived project and
    // one about a closed task the board left out.
    const cards = [card("card-1", "Answer the harbour master", "t-1"), card("card-5", "Relight the lamp", "t-5"),
      card("card-fm", "First mate's note"), card("card-6", "Ring the bell", "t-6"), card("card-7", "Compress the hero images", "t-7"),
      card("card-8", "Retire the old site", "t-8"), card("card-99", "A closed task's card", "t-99")];
    const one = { seq: 1, tasks: tasks.filter((task) => task.projectId === "p-inf"), projects: projects.slice(0, 1) };
    const lines = [
      { kind: "spawn", taskKey: "INF-2", text: "Started: Port the row's word", at: now - 9 * min },
      { kind: "info", text: "First mate answered you", at: now - 8 * min },
      { kind: "report", taskKey: "HAR-5", text: "Reported: Relight the lamp", at: now - 7 * min },
      { kind: "spawn", taskKey: "INFRA-3", text: "Started: a key that only begins with INF", at: now - 6 * min },
      { kind: "done", taskKey: "INF-77", text: "Merged: a task the board no longer lists", at: now - 5 * min },
    ];
    return {
      board, one, lines,
      pills, shown: pillShown(pills),
      lights: tasks.map((task) => ({ id: task.id, light: workingLightOf(task) })), oneShown: pillShown(projectPillsOf(one)),
      held: ["p-inf", "p-old", "p-gone", null].map((saved) => ({ saved, held: heldFocus(saved, pills),
        oneHeld: heldFocus(saved, projectPillsOf(one)) })),
      elsewhere: [null, "p-inf", "p-har", "p-web"].map((focus) => ({ focus, waiting: waitingElsewhere(pills, focus) })),
      kept: [null, "p-inf", "p-har"].map((focus) => ({ focus,
        lines: linesInFocus(lines as never, focusedKeyOf(projects, focus)).map((line) => line.text) })),
      cards,
      holds: [null, "p-inf", "p-har"].map((focus) => ({ focus,
        held: cards.filter((card) => holdsBack(card, focus, taskProjects)).map((card) => card.id),
        beforeBoard: cards.filter((card) => holdsBack(card, focus, null)).map((card) => card.id) })),
    };
  }
  function taskListReadings() {
    const { now, min, project, row, started, idle, running, flags, done } = boardRows();
    const tasks: TaskView[] = [
      row(2901, "Answer the harbour master's question", { ...started(50), ...idle("captain"), priority: 1, waitingCardId: "card-2901" }),
      row(2902, "Move the phone's list to the desktop's order", { ...started(40), ...running,
        place: { where: "on Mac mini", name: "Mac mini", reach: "out-of-reach" } }),
      row(2930, "Publish the lighthouse map", { ...started(30), activity: "idle", projectId: "p-har", workPosture: { state: "active", reason: "checks", batch: "waiting" } }),
      row(2903, "Wait for the lighthouse checks", { ...started(30), activity: "idle", priority: 0, projectId: "p-har",
        workPosture: { state: "active", reason: "checks" } }),
      row(2904, "Port the row's word", { ...started(20), ...idle("dependency"), parentId: "t-2902", blockedBy: ["INF-2905"] }),
      row(2914, "Read the reach of each place", { ...started(10), ...running, parentId: "t-2904" }),
      row(2915, "Name the computer", { ...started(5), ...running, parentId: "t-2914" }),
      row(2916, "Spell the place", { ...started(4), ...running, parentId: "t-2915" }),
      row(2905, "Chart the harbour entrance", { priority: 1, pinnedAt: now - 12 * min,
        queueWait: { line: "Waiting for a free crewmate · since Nov 6, 8:40 AM", since: now - 20 * min } }),
      row(2906, "Count the buoys", { priority: 1, startAttempt: { phase: "preparing" } }),
      row(2917, "Relight the lamp", { priority: 3, projectId: "p-har", place: { where: "on Studio", name: "Studio", reach: "connecting" } }),
      row(2931, "Ring the harbour bell", { priority: 3, projectId: "p-har", place: { where: "on Studio", name: "Studio", reach: "in-reach", updating: true } }),
      row(2907, "Mend the harbour nets", { startPolicy: "on-request", foundOn: "INF-2901", filingNew: true }),
      row(2908, "Paint the jetty", { startPolicy: "on-request", startNotice: { reason: "No crewmate could start" } }),
      row(2909, "Clear the slipway", { startPolicy: "on-request", ...flags(false, true), pinnedAt: now - 40 * min }),
      row(2910, "Dredge the channel", { startPolicy: "on-request", priority: 0, ...flags(true, false) }),
      row(2918, "Repair the crane", { ...started(60), ...idle("inactive"), backlogSince: now - 15 * min, startPolicy: "on-request" }),
      row(2920, "Answer the pilot's note", { ...started(70), ...idle("inactive"), answerNoteId: "note-2920", answerSince: now - 95 * min }),
      row(2911, "Survey the harbour floor", { ...done(60), pinnedAt: now - 25 * min }),
      // INF-3127: work closed long ago that the captain pinned: the board lists it for its pin alone.
      row(2921, "Retire the old harbour light", { ...done(9000), pinnedAt: now - 5 * min }),
      // INF-3512: a pinned parent's parts list under it in Pinned, unpinned themselves: a working part with a part of
      // its own and one never started. One done this week lists in Done instead. A search for "harbour" finds only
      // the working part.
      row(2922, "Rebuild the north pier", { ...started(45), ...idle("inactive"), pinnedAt: now - 30 * min }),
      row(2923, "Sink the harbour piles", { ...started(25), ...running, parentId: "t-2922" }),
      row(2924, "Lay the deck", { ...started(15), ...running, parentId: "t-2923" }),
      row(2925, "Order the deck planks", { startPolicy: "on-request", parentId: "t-2922", priority: 1 }),
      row(2926, "Measure the old pier", { ...done(90), parentId: "t-2922" }),
      row(2912, "Log the tides", { ...done(10), priority: 0 }),
      row(2919, "Check the moorings", { ...done(30), parentId: "t-2912" }),
      row(2913, "Mark the old wreck", { status: "dropped", closedReason: "dropped", closedAt: now - 5 * min }),
      // INF-11309: a plan answered before the week, unpinned, that the board holds as the parent of an open part: it
      // lists in no done · 7d group, and its part lists on its own.
      row(2932, "Plan the harbour lights", { ...done(12000), closedReason: "answered" }),
      row(2933, "Fit the harbour lights", { ...started(8), ...running, parentId: "t-2932" }),
    ];
    const earlier = [
      row(2801, "Paint the harbour wall", { ...done(8000), createdAt: now - 9000 * min }),
      row(2802, "Rope the harbour bell", { status: "dropped", closedReason: "dropped", createdAt: now - 9500 * min, closedAt: now - 7000 * min }),
      row(2911, "Survey the harbour floor", { ...done(60), pinnedAt: now - 25 * min }),
    ];
    // The board's read time, which the week's rule (`closedPastWeek`) reads.
    const several = { at: now, tasks, projects: [project("p-inf", "INF", "Infinitary", "infinitary"), project("p-har", "HAR", "Harbour", "harbour")] };
    const single = { at: now, tasks, projects: [project("p-inf", "INF", "Infinitary", "infinitary"), project("p-har", "HAR", "Harbour", null)] };
    // INF-6620 piece 5: the tag row and a pressed tag, read where Infinitary is the only project with tags, and where
    // both have tags, so no row shows and a tag asked for is let go, as the Mac's panel lets go of it.
    const tag = (id: string, name: string) => ({ id: `tag-${id}`, name, description: `Tasks about ${name}.`, revision: 1, tasks: 0 });
    const projectTags = [tag("bug", "bug"), tag("feature", "feature"), tag("idea", "idea")];
    const carried: Record<string, string[]> = {
      "INF-2902": ["feature"], "INF-2905": ["bug"], "INF-2907": ["idea"], "INF-2908": ["bug", "feature"],
      "INF-2912": ["feature"], "INF-2922": ["feature"], "INF-2801": ["bug"],
    };
    const tagged = (row: TaskView): TaskView => {
      const names = carried[row.key];
      return names ? { ...row, tags: names.map((name) => ({ id: `tag-${name}`, name, by: "captain" as const })) } : row;
    };
    const taggedTasks = tasks.map(tagged);
    const taggedEarlier = earlier.map(tagged);
    const oneTagged = { at: now, tasks: taggedTasks, projects: [{ ...project("p-inf", "INF", "Infinitary", "infinitary"), tags: projectTags },
      project("p-har", "HAR", "Harbour", "harbour")] };
    const bothTagged = { at: now, tasks: taggedTasks, projects: [{ ...project("p-inf", "INF", "Infinitary", "infinitary"), tags: projectTags },
      { ...project("p-har", "HAR", "Harbour", "harbour"), tags: [tag("lamp", "lamp")] }] };
    type Board = NowBoard;
    const read = (name: string, board: typeof several, query: string, found: TaskView[], asked: string | null = null,
      projectId: string | null = null) => {
      const panel = board as unknown as Board;
      const chips = tagChipsOf(panel, { query, projectId });
      const filter = { query, projectId, tag: chips.some((chip) => chip.id === asked) ? asked : null };
      const groups = rowsOf(panel, filter);
      const older = earlierRowsOf(found as unknown as Board["tasks"], groups, filter);
      const sections = [["pinned" as const, groups.get("pinned") ?? []] as const,
        ...NOW_GROUPS.map((group) => [group, groups.get(group) ?? []] as const), ["earlier" as const, older] as const]
        .filter(([, rows]) => rows.length > 0)
        .map(([section, rows]) => {
          const fresh = section === "queued" || section === "backlog" ? newFilingCount(rows) : 0;
          const failed = failedStartCount(rows.map((r) => r.task));
          return { section, folds: !OPEN_BY_DEFAULT.has(section), count: rows.length,
            newWords: fresh > 0 ? newCountWords(fresh) : undefined,
            failedWords: section === "backlog" && failed > 0 ? failedCountWords(failed) : undefined,
            rows: rows.map(({ task, depth, home, rest }) => ({ key: task.key, depth, rest, word: wordOf(task), trailing: rowTrailing(task),
              mark: taskStatusOf(task, now).mark, reason: taskStatusOf(task, now).reason,
              priority: taskPriorityMarkOf(task) ?? undefined,
              // The group it lists under by its state, where a pinned row would list unpinned: its Start and wait line follow it.
              home: section === "pinned" ? (home ?? undefined) : section === "earlier" ? undefined : section,
              wait: (section === "queued" || home === "queued") && task.queueWait && task.status === "open" ? task.queueWait.line : undefined })) };
        });
      // The phone reads a board with its seq, which a panel reading has no use for.
      return { name, query, tag: asked, project: projectId, now, board: { seq: 1, ...board }, earlier: found, chips, sections };
    };
    // INF-7344: started work only someone outside can move, or that the captain put off, lists last in Working under
    // its own sub-line, a tree resting only when every part rests the same way; a clock wait keeps its place.
    const posture = (workPosture: Record<string, unknown>) => ({ activity: "idle", workPosture });
    const resting = { at: now, tasks: [
      row(2950, "Contribute the widget fix upstream", { ...started(50), ...posture({ state: "idle", reason: "checks", maintainers: true }) }),
      row(2951, "Choose the logo later", { ...started(48), ...posture({ state: "idle", reason: "captain", putOff: "word" }) }),
      row(2952, "Confirm the caterer's quote", { ...started(46), ...posture({ state: "idle", reason: "inactive", outside: "the caterer" }) }),
      row(2953, "Renew the certificate next week", { ...started(44), ...posture({ state: "idle", reason: "timed-wait", putOff: "date" }) }),
      row(2954, "Book the venue once its email arrives", { ...started(43),
        ...posture({ state: "idle", reason: "inactive", putOff: "event", outside: "gmail" }) }),
      row(2955, "Port the row's word", { ...started(42), ...running }),
      row(2956, "Print the menus", { ...started(40), ...posture({ state: "idle", reason: "inactive", outside: "the printer" }) }),
      row(2957, "Proof the menus", { ...started(38), ...posture({ state: "idle", reason: "inactive", outside: "the printer" }), parentId: "t-2956" }),
      row(2958, "Hang the signs", { ...started(36), ...posture({ state: "idle", reason: "inactive", outside: "the sign maker" }) }),
      row(2959, "Letter the signs", { ...started(34), ...running, parentId: "t-2958" }),
      // INF-8759: a kept merge waiting on the review its host requires reads the review's own words.
      row(2960, "Merge the invite expiry", { ...started(32),
        ...posture({ state: "idle", reason: "inactive", outside: "@alice", review: { state: "required", who: "@alice" } }) }),
      row(2961, "Merge the search fix", { ...started(30),
        ...posture({ state: "idle", reason: "inactive", outside: "@bob", review: { state: "changes", who: "@bob" } }) }),
    ], projects: [project("p-inf", "INF", "Infinitary", "infinitary")] };
    return { readings: [read("several projects", several, "", []), read("one project", single, "", []),
      read("tasks resting at Working's end", resting, "", []),
      read("a search", several, "HARBOUR", earlier),
      read("the tag row", oneTagged, "", []),
      read("a tag", oneTagged, "", [], "tag-bug"),
      read("no tag", oneTagged, "", [], "none"),
      read("a tag and words", oneTagged, "HARBOUR", taggedEarlier, "tag-bug"),
      read("two projects with tags", bothTagged, "", [], "tag-bug"),
      // INF-2820 piece 2: the phone's project focus narrows every group, Pinned and Earlier to its project, and the tag
      // row follows the focused project, letting go of a tag it lacks.
      read("a focused project", several, "", [], null, "p-har"),
      read("a focused search", several, "HARBOUR", earlier, null, "p-inf"),
      read("the focused project's tags", bothTagged, "", [], "tag-lamp", "p-har"),
      read("a focused project with no tags", oneTagged, "", [], "tag-bug", "p-har")] };
  }
  /**
   * INF-2935 (INF-2928 piece 2): the desktop task record's own reading of one task in each state it draws - its bar, its
   * pill's tone and reason, why a start could not begin, its tabs, the attention sentence, the closed line, the fold under
   * the goal, Drop task's question and the Crewmate tab's state - for the phone's record to replay. A wait carries no
   * time here: the clock's words are each platform's own formatter.
   */
  function taskRecordReadings() {
    const now = Date.UTC(2026, 10, 6, 18, 0);
    const min = 60_000;
    const base = {
      id: "t-3001", key: "INF-3001", projectId: "p-har", parentId: null, kind: "work", title: "Chart the outer harbour",
      goal: "Chart the outer harbour before the storm.", priority: 2, status: "active", activity: "running",
      workPosture: { state: "active", reason: "turn" }, closedReason: null, startPolicy: "when-ready",
      flags: { blocked: false, held: false, needsYou: false, ready: false }, blockedBy: [], blocks: [], children: { total: 0, closed: 0 },
      assignee: "crewmate", model: null, tier: null, repo: { name: "harbour", branch: "fm/task-3001" }, delivery: null,
      outcomeSummary: null, waitingCardId: null, createdAt: now - 90 * min, updatedAt: now - min, startedAt: now - 80 * min, closedAt: null,
      intent: { goal: "Chart the outer harbour before the storm.", userWords: "chart the outer harbour before the storm" },
      rigor: "standard", deliverable: "change", basis: null, skippedPlanBecause: null, brief: "", outcome: null, modelLabel: null,
      cards: [], events: [], activityLog: [], plan: null, closing: null, problem: null, asks: [],
    };
    const unstarted = { status: "open", activity: null, workPosture: undefined, startedAt: null };
    const ask = (id: string, minutes: number, text: string) => ({ id, at: now - minutes * min, text, images: 0, attachedVia: null, turnState: "closed" });
    const wait = (id: string, kind: string, label: string) => ({ id, kind, label });
    const cards = [
      { id: "card-3001-b", kind: "decision", title: "Which channel first?", state: "open", at: now - 5 * min },
      { id: "card-3001-a", kind: "note", title: "The chart so far", state: "closed", ending: "You pressed Got it", at: now - 3 * 60 * min },
    ];
    const log = [{ id: 1, at: now - 80 * min, kind: "dispatched", text: "The crewmate started." }];
    // INF-9315's plan, part files-place-phone: what two cards hold for the Files tab, as the detail read sends it. The
    // letter is on both cards, the gauge picture too, which lists once by its digest, and the valve picture, kept before
    // pictures carried one, lists once by its copy; the form and the label picture share their bytes, which list once as a file and once as a
    // picture; the knock is on both cards by its copy.
    const digest = (n: number) => n.toString(16).padStart(2, "0").repeat(32);
    const kept = (n: number, name: string, bytes: number) =>
      ({ id: `t-3001-${digest(n).slice(0, 32)}`, name, bytes, sha256: digest(n), path: `/cards/t-3001/${name}` });
    // Each kept copy has a served name of its own (`verifyCardImages`), so the same picture on two cards has two names.
    const shot = (n: number, copy: number, alt: string, sha = true) => ({ src: `app-frame://images/t-3001-${digest(copy).slice(0, 32)}.png`,
      alt, width: 1280, height: 720, ...(sha ? { sha256: digest(n) } : {}) });
    const knock = { src: `app-frame://media/t-3001-${digest(9).slice(0, 32)}.m4a`, caption: "The knock before it stops", durationMs: 4_000 };
    const holdingCards = [
      { id: "card-3001-d", kind: "note", title: "The letter and the form", state: "open", at: now - 5 * min,
        files: [kept(1, "landlord-letter.txt", 182), kept(2, "repair-form.pdf", 48_210)],
        pictures: [shot(3, 0x31, "The gauge reading zero"), shot(2, 0x32, "The model label"),
          { ...shot(4, 0x33, "The boiler starting"), demo: { src: `app-frame://media/t-3001-${digest(5).slice(0, 32)}.mp4`, kind: "mp4",
            durationMs: 6_500, sha256: digest(5), caption: "The boiler lights after the reset.", sound: true } }],
        sounds: [knock] },
      { id: "card-3001-c", kind: "decision", title: "Which papers to send?", state: "closed", ending: "You picked Both", at: now - 60 * min,
        files: [kept(1, "landlord-letter.txt", 182), kept(6, "gauge-note.txt", 77)],
        pictures: [shot(3, 0x41, "The gauge again"), shot(7, 0x42, "The radiator valve", false), shot(7, 0x42, "The radiator valve", false)],
        sounds: [knock, { ...knock, src: `app-frame://media/t-3001-${digest(8).slice(0, 32)}.m4a`, caption: "" }] },
      { id: "card-3001-a", kind: "note", title: "The chart so far", state: "closed", ending: "You pressed Got it", at: now - 3 * 60 * min },
    ];
    // A newer card holding only a picture comes before an older one holding only a file.
    const lateCards = [
      { id: "card-3001-f", kind: "note", title: "A picture of the reef", state: "open", at: now - 2 * min, pictures: [shot(10, 0x51, "")] },
      { id: "card-3001-e", kind: "note", title: "The survey", state: "closed", ending: "You pressed Got it", at: now - 9 * min,
        files: [kept(11, "survey.csv", 2_048)] },
    ];
    const effects = (parts: { key: string; title: string; started: boolean }[], waiting: string[], underway: string[]) => ({ parts,
      waiting: waiting.map((key) => ({ key, title: `Wait for ${key}` })), underway: underway.map((key) => ({ key, title: `Work on ${key}` })) });
    // A parent's parts as its record sends them (INF-6805): each as its Tasks row reads it.
    const part = (seq: number, title: string, patch: Record<string, unknown>) => ({ ...base, id: `t-${seq}`, key: `INF-${seq}`,
      parentId: base.id, title, goal: null, intent: null, ...unstarted, startPolicy: "on-request", ...patch });
    const closedPart = (seq: number, title: string, closedReason: string) =>
      part(seq, title, { status: "done", closedReason, closedAt: now - (seq - 3040) * 60 * min });
    const closedParts = [closedPart(3041, "Survey the channel", "answered"), closedPart(3042, "Buoy the shoal", "merged")];
    const openPart = (seq: number, patch: Record<string, unknown>) => part(seq, "Mark the reef", patch);
    // The plan for outside request #457, part time-on-phones: where the task's time went, as the detail read sends it,
    // with a lane in each kind of span: waiting to start, a turn, a plan's limit inside it, checks still running.
    const time = taskTimeOf({ from: base.createdAt, to: now, open: true, records: [
      { record: "waiting-to-start", from: base.createdAt, to: now - 80 * min },
      { record: "crew-turn", from: now - 80 * min, to: now - 40 * min },
      { record: "plan-limit", from: now - 70 * min, to: now - 60 * min },
      { record: "change-checks", from: now - 30 * min, to: null },
    ] });
    const cases: Array<[string, Record<string, unknown>, { since: number } | null]> = [
      // A computer on an older app sends no time, so its record shows no Timeline beside its Activity.
      ["working with its cards and activity", { cards, activityLog: log }, null],
      ["working, its time read", { cards, activityLog: log, time }, null],
      ["its time read with no Activity line yet", { time }, null],
      ["working, its cards holding files, pictures, a recording and clips", { cards: holdingCards, activityLog: log }, null],
      ["working, a newer card holding only a picture", { cards: lateCards }, null],
      ["working between turns, its live words still coming", { activity: "idle", workPosture: { state: "idle", reason: "inactive" } }, { since: now - 2 * min }],
      // INF-9997: a turn held after the app stopped under it twice - its attention words, and no Continue on its bar.
      ["held after the app stopped twice", { activity: "interrupted", workPosture: { state: "idle", reason: "inactive", crashHeld: true } }, null],
      ["backlog, never started", { ...unstarted, startPolicy: "on-request", dropEffects: effects([], ["INF-3002"], ["INF-3003", "INF-3004"]) }, null],
      ["queued behind other work, held by a gate", { ...unstarted, queueWait: { line: "Waiting for a free crewmate · since 9:40 AM", since: now - 20 * min },
        hold: { title: "Held until the allowance resets", text: "It starts once your plan's allowance resets." } }, null],
      ["queued, waiting on two tasks", { ...unstarted, startPolicy: "on-request", blockedBy: ["INF-3010", "INF-3011"], flags: { blocked: true, held: false, needsYou: false, ready: false },
        dropEffects: effects([], ["INF-3002", "INF-3005"], ["INF-3003"]) }, null],
      ["starting", { ...unstarted, startAttempt: { phase: "preparing", since: now - 5_000 } }, null],
      ["still starting", { ...unstarted, startAttempt: { phase: "preparing", since: now - 20_000 } }, null],
      ["checking whether it started", { ...unstarted, startAttempt: { phase: "checking", since: now - 40_000 } }, null],
      ["could not start", { ...unstarted, startPolicy: "on-request", startNotice: { reason: "No crewmate could start." }, dropEffects: effects([], [], []) }, null],
      ["what it waited on was dropped", { ...unstarted, flags: { blocked: true, held: false, needsYou: false, ready: false } }, null],
      ["a parent whose part started", { ...unstarted, children: { total: 3, closed: 1 },
        dropEffects: effects([{ key: "INF-3012", title: "Sound the channel", started: true }, { key: "INF-3013", title: "Mark the reef", started: false }], [], []) }, null],
      ["a parent with two open parts", { ...unstarted, children: { total: 2, closed: 0 },
        dropEffects: effects([{ key: "INF-3012", title: "Sound the channel", started: false }, { key: "INF-3013", title: "Mark the reef", started: false }], [], []) }, null],
      ["a parent whose last part waits in the backlog", { ...unstarted, startPolicy: "on-request", children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, {})] }, null],
      ["a parent whose last part works", { ...unstarted, startPolicy: "on-request", children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, { status: "active", activity: "running", workPosture: { state: "active", reason: "turn" }, startedAt: now - 9 * min })] }, null],
      ["a parent whose last part waits on you", { ...unstarted, startPolicy: "on-request", children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, { status: "active", activity: "idle", workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3043",
          startedAt: now - 9 * min })] }, null],
      ["a parent whose last part was interrupted", { ...unstarted, startPolicy: "on-request", children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, { status: "active", activity: "interrupted", workPosture: undefined, startedAt: now - 9 * min })] }, null],
      ["a parent with three open parts", { ...unstarted, startPolicy: "on-request", children: { total: 4, closed: 1 },
        parts: [closedParts[0], openPart(3043, { status: "active", activity: "running", workPosture: { state: "active", reason: "turn" }, startedAt: now - 9 * min }),
          openPart(3044, {}), openPart(3045, {})] }, null],
      ["a running program with an open part", { ...unstarted, startPolicy: "on-request", program: true, children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, {})] }, null],
      ["a parent that starts by itself when nothing holds it", { ...unstarted, startPolicy: "when-ready", children: { total: 3, closed: 2 },
        parts: [...closedParts, openPart(3043, {})] }, null],
      ["waiting on a task, no time recorded", { activity: "idle", workPosture: { state: "idle", reason: "dependency" }, blockedBy: ["INF-3010"],
        waits: [wait("w-6", "dependency", "INF-3010")] }, null],
      ["interrupted", { activity: "interrupted", workPosture: undefined, problem: "The model stopped answering.", activityLog: log }, null],
      ["interrupted with no problem said", { activity: "interrupted", workPosture: undefined }, null],
      ["waiting on its decision", { activity: "idle", workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3001-b", cards }, null],
      ["the first mate's question", { kind: "decision", startedAt: null, activity: null, workPosture: undefined, waitingCardId: "card-q" }, null],
      ["an answer ready for Done", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, answerNoteId: "note-3001", answerSince: now - 95 * min }, null],
      ["a required step ready", { ...unstarted, requiredAction: { cardId: "card-r", state: "ready" } }, null],
      ["paused by its report", { activity: "idle", workPosture: { state: "idle", reason: "captain" }, captainWait: true, outcomeSummary: "It needs the old harbour chart." }, null],
      ["paused with no report", { activity: "idle", workPosture: { state: "idle", reason: "captain" }, flags: { blocked: false, held: false, needsYou: true, ready: false } }, null],
      ["held by a gate after starting", { activity: "idle", workPosture: { state: "idle", reason: "inactive" }, hold: { title: "Held for the tide", text: "It goes on at high tide." } }, null],
      ["standing waits with no times", { activity: "idle", workPosture: { state: "idle", reason: "timed-wait" },
        waits: [wait("w-1", "job", "Sounding job"), wait("w-2", "start", "Start at the tide")] }, null],
      ["a lone job wait", { activity: "idle", workPosture: { state: "active", reason: "job" }, waits: [wait("w-3", "job", "Sounding job")] }, null],
      ["a decision wait beside its card", { activity: "idle", workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3001-b",
        waits: [wait("w-4", "decision", "Your answer")] }, null],
      ["a checks wait", { activity: "idle", workPosture: { state: "active", reason: "checks" }, waits: [wait("w-5", "checks", "Checks on #812")] }, null],
      ["back in the backlog, waiting on a task", { activity: "idle", workPosture: { state: "idle", reason: "dependency" }, backlogSince: now - 15 * min,
        startPolicy: "on-request", blockedBy: ["INF-3010"] }, null],
      ["its browser in your hands", { activity: "idle", workPosture: { state: "idle", reason: "inactive" },
        browser: { state: "open", site: "localhost:5173", url: "http://localhost:5173/", title: "Chart", control: "captain" } }, null],
      ["merged as a pull request", { status: "done", activity: null, workPosture: undefined, closedReason: "landed", closedAt: now - 31 * min,
        closing: { at: now - 30 * min, note: null }, cards, activityLog: log,
        delivery: { mode: "direct-pr", prNumber: 812, prUrl: "https://github.com/harbour/harbour/pull/812", ci: "green" } }, null],
      ["merged as a branch", { status: "done", activity: null, workPosture: undefined, closedReason: "merged", closedAt: now - 3 * 60 * min,
        delivery: { mode: "local-only", changeLabel: "fm/task-3001", ci: "no-pr" } }, null],
      ["carried on by another task", { status: "done", activity: null, workPosture: undefined, closedReason: "superseded",
        closing: { at: now - 26 * 60 * min, note: "INF-3020 carries the rest" } }, null],
      ["dropped with a reason", { status: "dropped", activity: null, workPosture: undefined, closedReason: "cancelled",
        closing: { at: now - 2 * 60 * min, note: "No longer wanted" } }, null],
      ["dropped and replaced", { status: "dropped", activity: null, workPosture: undefined, closedReason: "cancelled", replacedBy: "INF-3030", closedAt: now - min }, null],
      ["failed", { status: "dropped", activity: null, workPosture: undefined, closedReason: "failed", problem: "The checks never passed.", closedAt: now - 5 * min }, null],
      ["done with no reason", { status: "done", activity: null, workPosture: undefined, closedAt: now - 10 * min }, null],
      ["a filing not yet started", { ...unstarted, startPolicy: "on-request", filing: { why: "The reef moved in the last storm.", originKey: "INF-2990", verdict: null },
        asks: [ask("a-1", 100, "chart the outer harbour before the storm"), ask("a-2", 30, "and the reef too")] }, null],
      ["a filing under way, built without a plan", { filing: { why: "", originKey: "INF-2990", verdict: "Worth doing now" },
        skippedPlanBecause: "A one-line fix.", intent: null, asks: [ask("a-3", 50, "go ahead")] }, null],
      ["a first mate's own operation", { kind: "operation", intent: null }, null],
    ];
    // The Files tab's bound: every way two cards can each hold at most two items of a small pool that has each way two
    // items can be the same content or not - a file on both cards, a file and a picture of the same bytes, two copies of
    // one picture by digest, two pictures with no digest by their copies, two copies of one recording, each with its own
    // poster and recording copy, by the recording's digest, and two clips by their copies. A card holds its items in the
    // pool's order.
    const recording = (poster: number, copy: number, alt: string) => ({ ...shot(poster, copy, alt), demo: {
      src: `app-frame://media/t-3001-${digest(copy + 0x80).slice(0, 32)}.mp4`, kind: "mp4", durationMs: 6_500, sha256: digest(5),
      caption: "The boiler lights after the reset.", sound: true } });
    const pool = [
      { kind: "files", item: kept(1, "landlord-letter.txt", 182) },
      { kind: "files", item: kept(3, "gauge.png", 9_000) },
      { kind: "pictures", item: shot(3, 0x31, "The gauge reading zero") },
      { kind: "pictures", item: shot(3, 0x41, "The gauge again") },
      { kind: "pictures", item: shot(7, 0x42, "The radiator valve", false) },
      { kind: "pictures", item: shot(12, 0x43, "The pipe under the valve", false) },
      { kind: "pictures", item: recording(4, 0x33, "The boiler starting") },
      { kind: "pictures", item: recording(13, 0x44, "The boiler starting again") },
      { kind: "sounds", item: knock },
      { kind: "sounds", item: { ...knock, src: `app-frame://media/t-3001-${digest(8).slice(0, 32)}.m4a` } },
    ];
    const holdings = [[] as number[]];
    for (let a = 0; a < pool.length; a++) {
      holdings.push([a]);
      for (let b = a + 1; b < pool.length; b++) holdings.push([a, b]);
    }
    const boundCard = (id: string, at: number, held: number[]) => {
      const card: Record<string, unknown> = { id, kind: "note", title: id, state: "open", at };
      pool.forEach(({ kind, item }, index) => {
        if (held.includes(index)) card[kind] = [...((card[kind] as unknown[] | undefined) ?? []), item];
      });
      return card;
    };
    // Each case and its reading on one line, which keeps the fixture small: "newer/older|files|pictures|recordings|sounds|
    // count", a card's holding as its pool places, "0,2", and each item `taskFilesOf` lists as its pool place and its
    // card, "2n" for the newer card's and "2o" for the older's.
    const named = (identity: string | undefined) => pool.findIndex(({ item }) => ("id" in item ? item.id : item.src) === identity);
    const words = (items: { id?: string; src?: string; card: string }[]) =>
      items.map((entry) => `${named(entry.id ?? entry.src)}${entry.card === "card-n" ? "n" : "o"}`).join(" ");
    const filesBound = { pool, cases: holdings.flatMap((newer) => holdings.map((older) => {
      const read = filesReading({ cards: [boundCard("card-n", now - min, newer), boundCard("card-o", now - 60 * min, older)] } as unknown as TaskDetail);
      return [`${newer.join(",")}/${older.join(",")}`, words(read.files), words(read.pictures), words(read.recordings), words(read.sounds),
        read.count].join("|");
    })) };
    // The Timeline tab's words for a length and a lane (`timeWords`, `laneWords`), each length on a boundary of its form.
    const lengths = [0, 1, 59_999, 60_000, 59 * min + 59_999, 60 * min, 3 * 60 * min + 12 * min, 24 * 60 * min - 1,
      24 * 60 * min, 52 * 60 * min + 30 * min];
    const timeline = { lengths: lengths.map((ms) => [ms, timeWords(ms)]),
      lanes: TASK_TIME_LANES.map((lane) => [lane, laneWords(lane)]) };
    return { now, filesBound, timeline, cases: cases.map(([name, patch, live]) => {
      const given = { ...base, ...patch } as unknown as TaskDetail;
      // The host's own fact on a parent: its open parts' most pressing word (`settlePartsStatus`).
      const partsStatus = given.parts ? partsStatusOf(given, given.parts) : undefined;
      const row = partsStatus ? { ...given, partsStatus } : given;
      const read = taskWaitStatus(row, taskStatusOf(row, now), now);
      const start = recordStartOf(row, now);
      const reason = start.reason ?? (partsSentenceSpeaks(row) ? "" : read.reason);
      const bar = recordBarOf(row);
      const closed = recordClosedLineOf(row);
      const end = bar?.end === "drop-task" || bar?.end === "stop-task" ? bar.end : null;
      const effects = row.dropEffects ?? null;
      const refusal = end ? dropRefusalOf(end, effects) : null;
      const question = end && !refusal ? dropQuestionOf(row.key, end, effects) : null;
      return { name, row, live: live ? { text: "", since: live.since } : null, bar, pillTone: recordPillToneOf(row),
        status: { mark: read.mark, word: read.word, reason }, notice: start.notice,
        tabs: taskTabsOf(null, taskTabFactsOf(row)).map((tab) => ({ kind: tab.kind, label: tab.label, count: tab.count })),
        files: filesReading(row),
        crew: crewStateOf(row, live ? { taskId: row.id, text: "", since: live.since } : null),
        attention: recordAttentionOf(row, now),
        closed: closed ? `${closed.lead}${closed.at !== null ? checksFinishedAgo(closed.at, now) : ""}${closed.change ? ` as ${closed.change.noun} ${closed.change.label}` : ""}${closed.tail}` : null,
        fold: recordWordsFoldName(row), asks: recordAsksOf(row).map((entry) => entry.id),
        drop: end ? { refusal, question } : null };
    }) };
  }
  /**
   * INF-2928 piece 3: the desktop's moves on one row in each state they read - the task board's menu with each entry's
   * reason, what moving the row to each lane or the Drop task tray does, a backlog row's Start, the controls the Tasks
   * panel's row shows on rest where it lists (`rowControlsOf`), and Drop task's question from the effects its record
   * lists - for the phone's long press and swipe to replay. Each row carries the moves its board row carries
   * (`taskMovesOf`). A pinned row lists in Pinned with its state's group as its home, a dropped one that is not pinned
   * only among a search's earlier matches.
   */
  function taskMoveReadings() {
    const now = Date.UTC(2026, 10, 7, 17, 0);
    const min = 60_000;
    const row = (n: number, title: string, patch: Record<string, unknown> = {}) => {
      const task = { id: `t-${n}`, key: `INF-${n}`, projectId: "p-har", parentId: null, kind: "work", title, goal: title, priority: 2,
        status: "open", activity: null, closedReason: null, startPolicy: "on-request",
        flags: { blocked: false, held: false, needsYou: false, ready: false }, blockedBy: [], blocks: [], children: { total: 0, closed: 0 },
        assignee: null, model: null, tier: null, repo: null, delivery: null, outcomeSummary: null, waitingCardId: null,
        createdAt: now - (4000 - n) * min, updatedAt: now - min, startedAt: null, closedAt: null, ...patch } as unknown as TaskView;
      return { ...task, moves: taskMovesOf(task) } as unknown as PanelTaskRow;
    };
    const started = (minutes: number) => ({ status: "active", startedAt: now - minutes * min, assignee: "crewmate" });
    const flags = (blocked: boolean, held: boolean) => ({ flags: { blocked, held, needsYou: false, ready: false } });
    const rows: Array<[string, PanelTaskRow, "earlier"?]> = [
      ["backlog, free to start", row(3101, "Chart the outer harbour")],
      ["backlog, waiting on one task", row(3102, "Sound the channel", { ...flags(true, false), blockedBy: ["INF-3101"] })],
      ["backlog, waiting on three tasks", row(3103, "Mark the reef", { ...flags(true, false), blockedBy: ["INF-3101", "INF-3102", "INF-3110"] })],
      ["backlog, held", row(3104, "Clear the slipway", flags(false, true))],
      ["backlog, a parent with open parts", row(3105, "Rebuild the pier", { children: { total: 2, closed: 1 } })],
      ["backlog, a parent whose parts closed", row(3106, "Paint the pier", { children: { total: 2, closed: 2 } })],
      ["backlog, could not start", row(3107, "Paint the jetty", { startNotice: { reason: "No crewmate could start." } })],
      ["backlog, started and put back", row(3108, "Repair the crane", { ...started(60), activity: "idle",
        workPosture: { state: "idle", reason: "inactive" }, backlogSince: now - 15 * min })],
      ["backlog, started and waiting on a task", row(3109, "Repair the winch", { ...started(50), activity: "idle",
        workPosture: { state: "idle", reason: "dependency" }, backlogSince: now - 15 * min, blockedBy: ["INF-3101"] })],
      ["queued", row(3110, "Count the buoys", { startPolicy: "when-ready" })],
      ["queued, waiting on a task", row(3111, "Light the buoys", { startPolicy: "when-ready", ...flags(true, false), blockedBy: ["INF-3110"] })],
      ["queued, starting", row(3112, "Ring the bell", { startPolicy: "when-ready", startAttempt: { phase: "preparing", since: now - 5_000 } })],
      // INF-8452: a task handed to the first mate lists under Working with nothing to start or queue.
      ["handed to the first mate", row(3128, "Draft the harbour notice", { startPolicy: "on-request", assignee: "firstmate", firstmate: "handed" })],
      ["working", row(3113, "Survey the floor", { ...started(30), activity: "running", workPosture: { state: "active", reason: "turn" } })],
      ["working, interrupted", row(3114, "Haul the nets", { ...started(40), activity: "interrupted", problem: "The model stopped answering." })],
      // INF-9997: a turn held after the app stopped under it twice offers no Continue.
      ["working, held after the app stopped twice", row(3129, "Haul the traps", { ...started(45), activity: "interrupted",
        workPosture: { state: "idle", reason: "inactive", crashHeld: true } })],
      ["working, a part of a working parent", row(3115, "Mend the nets", { ...started(20), activity: "running",
        workPosture: { state: "active", reason: "turn" }, parentId: "t-3114" })],
      ["waiting on its decision", row(3116, "Pick the channel", { ...started(70), activity: "idle",
        workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3116" })],
      ["waiting on its completion card", row(3117, "Merge the charts", { ...started(80), activity: "idle",
        workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3117", waitingCardMerges: true })],
      ["waiting with its card put aside", row(3118, "Answer the pilot", { ...started(90), activity: "idle",
        workPosture: { state: "idle", reason: "captain" }, waitingCardId: "card-3118", minimizedCardId: "card-3118" })],
      ["an answer ready for Done", row(3119, "Read the tide table", { ...started(95), activity: "idle",
        workPosture: { state: "idle", reason: "inactive" }, answerNoteId: "note-3119", answerSince: now - 20 * min })],
      ["the first mate's question", row(3120, "Which harbour first?", { kind: "decision", waitingCardId: "card-3120" })],
      ["a required step ready", row(3121, "Sign the harbour permit", { requiredAction: { cardId: "card-3121", state: "ready" } })],
      ["done", row(3122, "Log the tides", { status: "done", closedReason: "landed", startedAt: now - 60 * min, closedAt: now - 10 * min })],
      ["dropped", row(3123, "Mark the old wreck", { status: "dropped", closedReason: "cancelled", closedAt: now - 5 * min })],
      ["an earlier search match", row(3124, "Paint the harbour wall", { status: "done", closedReason: "landed",
        startedAt: now - 9000 * min, closedAt: now - 8000 * min }), "earlier"],
      ["pinned, in the backlog", row(3125, "Chart the inner harbour", { pinnedAt: now - 3 * min })],
      ["pinned, done", row(3126, "Log the neap tides", { status: "done", closedReason: "landed", startedAt: now - 70 * min,
        closedAt: now - 20 * min, pinnedAt: now - 2 * min })],
      ["pinned, dropped", row(3127, "Mark the new wreck", { status: "dropped", closedReason: "cancelled", closedAt: now - 6 * min,
        pinnedAt: now - min })],
    ];
    const targets = ["waiting", "backlog", "queued", "working", "landed", "drop"] as const;
    const readings = rows.map(([name, task, earlier]) => {
      const lane = earlier ?? boardLaneOf(task);
      if (lane === null) throw new Error(`${name} has no lane`);
      const context = moveContextOf(task);
      const state = NOW_GROUPS.includes(lane) ? lane : null;
      const pinned = task.pinnedAt !== undefined;
      const group = earlier ?? (pinned ? "pinned" : (state ?? "earlier"));
      const home = group === "pinned" ? state : null;
      return { name, row: task, lane, menu: boardMenuOf(task, lane, context),
        moves: Object.fromEntries(targets.map((target) => [target, boardMoveOf(task, lane, target, context)])),
        rowStart: rowStartOf(task), group, home, controls: rowControlsOf(task, group, home) };
    });
    const part = (key: string, title: string, started: boolean) => ({ key, title, started });
    const named = (keys: string[]) => keys.map((key) => ({ key, title: `Work on ${key}` }));
    const effects: Array<[string, { parts: ReturnType<typeof part>[]; waiting: ReturnType<typeof named>; underway: ReturnType<typeof named> } | null]> = [
      ["no effects read", null],
      ["nothing else affected", { parts: [], waiting: [], underway: [] }],
      ["one task waiting, two working", { parts: [], waiting: named(["INF-3202"]), underway: named(["INF-3204", "INF-3203"]) }],
      ["two tasks waiting", { parts: [], waiting: named(["INF-3206", "INF-3205"]), underway: [] }],
      ["a part still open", { parts: [part("INF-3207", "Sound the channel", false)], waiting: [], underway: [] }],
      ["a part started", { parts: [part("INF-3207", "Sound the channel", false), part("INF-3208", "Mark the reef", true)], waiting: [], underway: [] }],
    ];
    const drops = effects.map(([name, read]) => ({ name, key: "INF-3201", effects: read, ask: dropAskOf("INF-3201", read) }));
    return { readings, drops };
  }
  /** INF-3634: the desktop's fixed stars - the constellation's places over the orbits a crew fills, and where a settled
   * stage hangs the pinned crew - for the phone to replay. */
  function fixedStarReadings() {
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    /** The occupied orbits for `n` crew, at the radius their idle crew sit at, as the orbit hands them to the stars. */
    const orbitsFor = (n: number) => {
      const counts = CROWDED_PLANES.map(() => 0);
      for (let i = 0; i < n; i++) {
        const open = counts.findIndex((c, plane) => c < (CROWDED_PLANES[plane]?.capacity ?? 0));
        const plane = open >= 0 ? open : counts.indexOf(Math.min(...counts));
        counts[plane] = (counts[plane] ?? 0) + 1;
      }
      return { counts, orbits: counts.flatMap((c, plane) => (c > 0 ? [{ plane, radius: planeRadius(plane, counts) * (1 + DEFAULT_ORBIT.idleOffset) }] : [])) };
    };
    const places = [1, 5, 8, 11, 24, 30, 48, 60].flatMap((crew) => [1, 2, 3, 7, 12, 24].map((count) => {
      const { orbits } = orbitsFor(crew);
      const sky = skyPlaces(count, orbits);
      return { crew, count, orbits: orbits.map((o) => ({ plane: o.plane, radius: round(o.radius) })),
        points: sky.points.map((p) => [round(p.x), round(p.y)]), joins: sky.joins };
    }));
    const stages = ([[6, ["crew-3", "crew-1"]], [8, ["crew-5"]], [12, ["crew-2", "crew-9", "crew-4", "crew-11"]], [30, ["crew-27", "crew-1", "crew-14"]]] as const).map(([crew, pinned]) => {
      const orbit = new CrewOrbit(0, { ...DEFAULT_ORBIT }, () => 0.5, "adaptive");
      for (let i = 1; i <= crew; i++) orbit.spawn(`crew-${i}`, "idle", 0, true);
      orbit.settleBootRoster(0);
      orbit.setPinned(pinned);
      const frame = orbit.update(16, true);
      const stars = Object.fromEntries(frame.crew.filter((c) => (c.star ?? 0) > 0).map((c) => [c.id, [round(c.x), round(c.y)]]));
      return { crew, pinned, stars, joins: (frame.starJoins ?? []).map((j) => [j.fromId, j.toId]) };
    });
    return { places, stages };
  }
  /**
   * INF-10492's pick C, the large fleet's galaxy: the desktop's arm table, star dust, glyph sizes and switch,
   * for the phone's twin (PhoneLargeFleet.swift) to read back.
   */
  function largeFleetReadings() {
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    const drawn = (c: { size: number; depth: number }) => round(c.size / (0.84 + 0.32 * c.depth));
    const counts = [48, 49, 72, 96, 144];
    const home = Object.fromEntries(counts.map((n) => {
      const orbit = new CrewOrbit(0, undefined, () => 0.5, "adaptive");
      for (let i = 0; i < n; i++) orbit.spawn(`crew-${i}`, "working", 0, true);
      orbit.settleBootRoster(0);
      const crew = orbit.update(0, true).crew;
      return [n, CROWDED_PLANES.map((_, plane) => drawn(crew.find((c) => c.plane === plane) ?? { size: 0, depth: 0 }))];
    }));
    const cluster = Object.fromEntries(counts.map((n) => {
      const model = new ComputerOrbits(0, () => 0.5);
      model.configure([{ id: "studio", kind: "work", name: "Studio", pairedAt: 1, inReach: true }]);
      for (let i = 0; i < n; i++) { model.setPlacement(`crew-${i}`, "studio"); model.spawn(`crew-${i}`, "working", 0, true); }
      model.settleBootRoster(0);
      const crew = model.update(0, true).crew.filter((c) => c.computerId === "studio");
      return [n, CROWDED_PLANES.map((_, plane) => drawn(crew.find((c) => c.plane === plane) ?? { size: 0, depth: 0 }))];
    }));
    // The switch over a crossing: the glide in from the moment it may start, then back.
    const look = new FleetLook({ px: PLANES_GLYPH_PX, share: 1 });
    look.step(48, false, 0, true);
    const switching: number[][] = [];
    for (const [count, landing, at] of [[49, true, 0], [49, false, 100], [49, false, 475], [49, false, 850], [49, false, 1225], [49, false, 1600],
      [48, false, 2000], [48, false, 2150], [48, false, 2300], [48, false, 2600], [48, false, 2700]] as const) {
      look.step(count, landing, at, false);
      switching.push([count, landing ? 1 : 0, at, round(look.blend), round(look.shimmer)]);
    }
    return {
      arm: { length: round(GALAXY_ARM.length), turnAt: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((along) => [along, round(GALAXY_ARM.turnAt(along))]) },
      dust: GALAXY_DUST.slice(0, 8).map((m) => [m.arm, round(m.u), round(m.turn), round(m.offsetPx), round(m.sizePx), round(m.alpha), round(m.twinkle), round(m.tint)]),
      home,
      cluster,
      switching,
    };
  }
  /** INF-1325: the desktop's own seat choices through arrivals and departures, for the phone to replay. */
  function orbitSeats() {
    type Step = { arrive?: string[]; leave?: string[]; program?: { id: string; parts: string[] }; read?: boolean };
    const range = (prefix: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
    // Every step is replayed; these arrivals, and every other step, are read back.
    const read = new Set([1, 2, 3, 9, 23, 24, 25, 26, 47, 48, 49, 50, 59, 60]);
    const grow = range("crew-", 1, 60).map((id, i) => ({ arrive: [id], read: read.has(i + 1) }));
    const sequences: Record<string, Step[]> = {
      // Growth to two full orbits and past them, a first-orbit departure above its seats, refills
      // from the second orbit below them, the second orbit closing, and a new start from empty.
      ring: [...grow, { leave: ["crew-3"] }, ...range("crew-", 4, 12).map((id) => ({ leave: [id] })),
        { leave: range("crew-", 25, 50) }, { leave: ["crew-51"] }, { leave: ["crew-60"] },
        { leave: [...range("crew-", 1, 2), ...range("crew-", 13, 24), ...range("crew-", 52, 59)] },
        ...range("crew-", 61, 63).map((id) => ({ arrive: [id] }))],
      // A program's ring takes a seat on the first orbit among the crew, and each part keeps one.
      program: [...range("crew-", 1, 5).map((id) => ({ arrive: [id] })),
        { arrive: ["part-1"], program: { id: "program", parts: ["part-1"] } }, { arrive: ["crew-6"], program: { id: "program", parts: ["part-1"] } },
        { arrive: ["part-2"], program: { id: "program", parts: ["part-1", "part-2"] } }, { leave: ["crew-2"], program: { id: "program", parts: ["part-1", "part-2"] } },
        { leave: ["part-1", "part-2"] }],
    };
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    return Object.fromEntries(Object.entries(sequences).map(([name, steps]) => {
      const orbit = new CrewOrbit(0, undefined, () => 0.5, "adaptive");
      let now = 0, present = new Set<string>(), program: Step["program"];
      return [name, steps.map((step) => {
        now += 1000;
        for (const id of step.leave ?? []) { orbit.leave(id, "home", now); present.delete(id); }
        for (const id of step.arrive ?? []) { orbit.spawn(id, "working", now); present.add(id); }
        const parts = (step.program ?? program)?.parts ?? [];
        if (step.program || program) orbit.setPrograms([{ id: (step.program ?? program)!.id, state: step.program ? "live" : "done",
          parts: parts.map((id) => ({ id, parents: [], state: present.has(id) ? "live" : "done" as const })) }], now);
        program = step.program;
        const frame = orbit.update(now, true);
        const { read, ...change } = step;
        if (read === false) return change;
        const crew = Object.fromEntries(frame.crew.filter((c) => !parts.includes(c.id)).map((c) => [c.id, [c.plane, round(c.x), round(c.y)]]));
        const marks = Object.fromEntries(frame.programs.filter((p) => p.alpha > 0).map((p) => [p.id, [round(p.x), round(p.y)]]));
        // Past 48 crew the formation's edge is the galaxy's outer rim.
        const outer = formationRadius(present.size);
        return { ...change, crew, marks, outer: round(outer) };
      })];
    }));
  }
  for (const [file, data] of Object.entries(outputs)) {
    const path = join(REPO_ROOT, file);
    const text = `${JSON.stringify(data, null, 2)}\n`;
    if (process.argv.includes("--check")) {
      if (readFileSync(path, "utf8") !== text) throw staleGeneratedFile(file, "node scripts/generate-phone-scene.ts");
    } else writeFileSync(path, text);
    keepGenerated(androidCopy(file), text, "node scripts/generate-phone-scene.ts");
  }
} finally { await runner.close(); }
