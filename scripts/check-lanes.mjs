/** The lanes of main's full check and of every journey, each by one id
 * (docs/testing.md, "The swept batch").
 *
 * A lane is a job, or a set of jobs that together check one thing, that a
 * merge batch's run, main's run and an alpha's run each run alike. Main's
 * sort names the lanes a batch did not pass on its first try by these ids
 * (scripts/batch.mjs), main's check and the alpha's verify call run exactly
 * the named ones (verify.yml's `lanes`, read by selectLanes), and the alpha's
 * proof reads each run's passed lanes back by the same ids
 * (scripts/main-alpha-proof.mjs). verify.yml's linux-tests matrix and
 * source-journeys.yml's full suite list the same groups as TEST_GROUPS and
 * JOURNEY_GROUPS: tests/release-workflows-verification.test.ts holds them
 * equal, since a workflow's matrix cannot read this file.
 */

/** verify.yml's linux-tests groups, in its matrix's order and with its matrix's keys. */
export const TEST_GROUPS = [
  ...[1, 2, 3].map((shard) => ({
    lane: `unit-${shard}`,
    tests: "Unit tests",
    projects: "--project pure --project unit --project unit-isolated",
    shard,
    shards: 3,
  })),
  ...[1, 2, 3].map((shard) => ({
    lane: `integration-${shard}`,
    tests: "Integration tests",
    projects: "--project integration",
    shard,
    shards: 3,
    chromium: true,
  })),
  ...[1, 2].map((shard) => ({
    lane: `environment-${shard}`,
    tests: "Environment checks",
    projects: "--project probe",
    shard,
    shards: 2,
  })),
  { lane: "browser", tests: "Browser tests", projects: "--project browser", shard: 1, shards: 1, chromium: true },
];

/**
 * source-journeys.yml's full suite, in its matrix's order: `desktop` is the
 * serial lane. The serial lane holds about twice the parallel lanes' measured
 * time on Linux, so it takes more groups and each group ends near the others.
 */
const LINUX_JOURNEY_GROUPS = { desktop: 10, parallel: 6 };
export const JOURNEY_GROUPS = ["desktop", "parallel"].flatMap((lane) =>
  Array.from({ length: LINUX_JOURNEY_GROUPS[lane] }, (_, at) => ({
    lane,
    shard: at + 1,
    groups: LINUX_JOURNEY_GROUPS[lane],
    ...(at === 0 ? { farLinux: true } : {}),
  })),
);

/** A test group's job name, as verify.yml's linux-tests writes it after the trigger. */
export const testGroupName = ({ tests, shard, shards }) =>
  shards > 1 ? `${tests} (Linux; group ${shard}/${shards})` : `${tests} (Linux)`;

const journeyLane = ({ lane, shard }) => `linux-${lane === "desktop" ? "serial" : lane}-${shard}`;

/**
 * verify.yml's lane matrix ids. `mac` is the replay gate, the Claude client
 * check and the package, and `mac-unit` the Mac's unit files, in jobs of
 * their own so neither waits for the other. `parallel` and `desktop` each
 * stand for their journeys however the run splits them: on the project's
 * Macs one parallel job and two desktop groups (desktop-1 and desktop-2), on
 * GitHub's Macs, which run them about 2.4 times slower, PARALLEL_GROUPS and
 * DESKTOP_GROUPS, so every Mac job ends near the Linux lanes
 * (docs/testing.md, "Journey groups by measured time"). The last desktop
 * group there, PROJECT_MAC_GROUP, holds the journeys GitHub's Mac runs too
 * close to a fixed line and runs on the project's Mac (PROJECT_MAC_JOURNEYS,
 * tests/e2e/lanes.ts). The two Mac jobs, the seven parallel groups and the
 * other nine desktop groups are the 18 GitHub Macs one run holds at once, of
 * the 50 the organization runs, which leaves room for an alpha's run beside
 * a batch's and for requests (docs/testing.md, "The swept batch").
 */
const MATRIX_LANES = ["linux-checks", "mac", "mac-unit"];
const MAC_JOURNEY_LANES = ["parallel", "desktop"];
const groups = (lane, count) => Array.from({ length: count }, (_, at) => `${lane}-${at + 1}`);
export const PARALLEL_GROUPS = groups("parallel", 7);
export const DESKTOP_GROUPS = groups("desktop", 10);
export const PROJECT_MAC_GROUP = DESKTOP_GROUPS.at(-1);
export const PROJECT_DESKTOP_GROUPS = groups("desktop", 2);

/**
 * Every lane main's full check runs that is no journey lane: verify.yml's code
 * checks and build, its two native Mac lanes and its Linux test groups, and main's
 * Linux startup fixtures (main.yml's startup job). Main's own check reruns
 * these.
 */
export const MAIN_LANES = [...MATRIX_LANES, ...TEST_GROUPS.map((group) => group.lane), "startup"];

/**
 * Every journey lane: the Mac's parallel and desktop journeys and the sixteen
 * Linux journey groups. Main's full check runs the Mac ones with only the
 * journeys that need a Mac; a batch and an alpha run them with every
 * journey, which holds the ones main runs, so an alpha's run of one stands
 * for main's too.
 */
export const JOURNEY_LANES = [...MAC_JOURNEY_LANES, ...JOURNEY_GROUPS.map(journeyLane)];

/**
 * What verify.yml runs for a `lanes` list: the lane matrix (with `parallel`
 * and `desktop` as the run's own splits given), the linux-tests groups and
 * the Linux journey groups, each in its workflow's order. A single group's id,
 * such as `parallel-3`, names that group alone, as a retry of a job GitHub
 * never placed does. Startup is main.yml's own job, never verify.yml's, and
 * an id no lane has is refused, so a typo never runs fewer lanes than were
 * named.
 */
export function selectLanes(lanes, parallel = ["parallel"], desktop = PROJECT_DESKTOP_GROUPS) {
  const named = new Set(lanes);
  const known = new Set([...MATRIX_LANES, ...MAC_JOURNEY_LANES, ...PARALLEL_GROUPS, ...DESKTOP_GROUPS,
    ...TEST_GROUPS.map((group) => group.lane), ...JOURNEY_GROUPS.map(journeyLane)]);
  const unknown = lanes.filter((lane) => !known.has(lane));
  if (unknown.length > 0) throw new Error(`verify.yml has no lane ${unknown.join(", ")}.`);
  const split = { parallel, desktop };
  const matrix = [...MATRIX_LANES, "parallel", ...PARALLEL_GROUPS, "desktop", ...DESKTOP_GROUPS]
    .flatMap((lane) => (lane in split ? (named.has(lane) ? split[lane] : []) : named.has(lane) ? [lane] : []));
  return {
    lanes: [...new Set(matrix)],
    tests: TEST_GROUPS.filter((group) => named.has(group.lane)).map(({ lane: _lane, ...group }) => group),
    journeys: JOURNEY_GROUPS.filter((group) => named.has(journeyLane(group))),
  };
}

const green = (job) => job.status === "completed" && job.conclusion === "success";

/**
 * The native Mac lanes' job names: the replay gate and package, and the Mac's
 * unit files. A run from before they split ran both in one job,
 * OLD_MAC_NATIVE, which passes both lanes.
 */
export const MAC_NATIVE = "Replay and package (Mac)";
export const MAC_UNIT = "Unit tests (Mac)";
export const OLD_MAC_NATIVE = "Native tests, replay and package (Mac)";

const MAC_JOURNEY_JOBS = { parallel: "Parallel journeys", desktop: "Desktop journeys" };

/**
 * Whether every group of one split passed, whatever count N the run split it
 * into: `name(shard, N)` for each shard 1 to N, the count read from the jobs'
 * own names (one group of a split passes nothing on its own).
 */
function someSplitPassed(jobs, passed, name) {
  const counts = new Set(
    jobs.flatMap((job) => {
      const group = /(\d+)\/(\d+)\)$/.exec(job.name);
      return group && job.name === name(Number(group[1]), Number(group[2])) ? [Number(group[2])] : [];
    }),
  );
  return [...counts].some((count) => Array.from({ length: count }, (_, at) => name(at + 1, count)).every(passed));
}

/** Whether `jobs` passed the Mac journey lane `lane` whole: its one job, or every group of one split. */
function everyGroupPassed(jobs, prefix, lane) {
  const title = `${prefix}${MAC_JOURNEY_JOBS[lane]} (Mac`;
  const passed = (name) => jobs.some((job) => job.name === name && green(job));
  return passed(`${title})`) || someSplitPassed(jobs, passed, (shard, count) => `${title}; group ${shard}/${count})`);
}

/**
 * The lanes `jobs` passed, by their names read before the trigger-first
 * rename (scripts/ci-job-names.mjs): verify.yml's jobs under `prefix`, and the
 * startup fixtures under `startup`. A set of jobs passes its lane only when
 * every one of them passed: a Mac journey lane as one job or every group of
 * its split, and a Linux test kind or journey lane split another way than
 * now as every group of that split.
 */
export function lanesPassed(jobs, prefix = "verify / ", startup = "Linux startup / ") {
  const passed = (name) => jobs.some((job) => job.name === name && green(job));
  const own = (name) => passed(`${prefix}${name}`);
  const lanes = new Set();
  if (own("Code checks and build (Linux)")) lanes.add("linux-checks");
  if (own(MAC_NATIVE) || own(OLD_MAC_NATIVE)) lanes.add("mac");
  if (own(MAC_UNIT) || own(OLD_MAC_NATIVE)) lanes.add("mac-unit");
  for (const lane of MAC_JOURNEY_LANES) if (everyGroupPassed(jobs, prefix, lane)) lanes.add(lane);
  for (const group of TEST_GROUPS) if (own(testGroupName(group))) lanes.add(group.lane);
  for (const group of JOURNEY_GROUPS)
    if (own(`linux-e2e / journeys (${group.lane} ${group.shard}/${group.groups})`)) lanes.add(journeyLane(group));
  // A run split into another count of groups, such as one from before a kind
  // took more groups, passes every lane of that kind once its whole split
  // passed: a released alpha's run still proves its stable.
  for (const tests of new Set(TEST_GROUPS.map((group) => group.tests)))
    if (someSplitPassed(jobs, passed, (shard, shards) => `${prefix}${testGroupName({ tests, shard, shards })}`))
      for (const group of TEST_GROUPS) if (group.tests === tests) lanes.add(group.lane);
  for (const lane of new Set(JOURNEY_GROUPS.map((group) => group.lane)))
    if (someSplitPassed(jobs, passed, (shard, count) => `${prefix}linux-e2e / journeys (${lane} ${shard}/${count})`))
      for (const group of JOURNEY_GROUPS) if (group.lane === lane) lanes.add(journeyLane(group));
  if (passed(`${startup}Automatic startup checks (Linux)`)) lanes.add("startup");
  return lanes;
}
