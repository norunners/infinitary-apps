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
  ...[1, 2].map((shard) => ({
    lane: `integration-${shard}`,
    tests: "Integration tests",
    projects: "--project integration",
    shard,
    shards: 2,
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

/** source-journeys.yml's full suite, in its matrix's order: `desktop` is the serial lane. */
export const JOURNEY_GROUPS = ["desktop", "parallel"].flatMap((lane) =>
  [1, 2, 3, 4, 5, 6].map((shard) => ({
    lane,
    shard,
    groups: 6,
    ...(shard === 1 ? { farLinux: true } : {}),
  })),
);

/** A test group's job name, as verify.yml's linux-tests writes it after the trigger. */
export const testGroupName = ({ tests, shard, shards }) =>
  shards > 1 ? `${tests} (Linux; group ${shard}/${shards})` : `${tests} (Linux)`;

const journeyLane = ({ lane, shard }) => `linux-${lane === "desktop" ? "serial" : lane}-${shard}`;

/**
 * verify.yml's lane matrix ids. `parallel` and `desktop` each stand for their
 * journeys however the run splits them: on the project's Macs one parallel
 * job and two desktop groups (desktop-1 and desktop-2), on GitHub's Macs,
 * which run them about 2.4 times slower, PARALLEL_GROUPS and DESKTOP_GROUPS,
 * so every Mac job ends near the Linux lanes (docs/testing.md, "Journey
 * groups by measured time"). The last desktop group there, PROJECT_MAC_GROUP,
 * holds the journeys GitHub's Mac runs too close to a fixed line and runs on
 * the project's Mac (PROJECT_MAC_JOURNEYS, tests/e2e/lanes.ts).
 */
const MATRIX_LANES = ["linux-checks", "mac"];
const MAC_JOURNEY_LANES = ["parallel", "desktop"];
const groups = (lane, count) => Array.from({ length: count }, (_, at) => `${lane}-${at + 1}`);
export const PARALLEL_GROUPS = groups("parallel", 6);
export const DESKTOP_GROUPS = groups("desktop", 6);
export const PROJECT_MAC_GROUP = DESKTOP_GROUPS.at(-1);
export const PROJECT_DESKTOP_GROUPS = groups("desktop", 2);

/**
 * Every lane main's full check runs that is no journey lane: verify.yml's code
 * checks and build, its native Mac lane and its Linux test groups, and main's
 * Linux startup fixtures (main.yml's startup job). Main's own check reruns
 * these.
 */
export const MAIN_LANES = [...MATRIX_LANES, ...TEST_GROUPS.map((group) => group.lane), "startup"];

/**
 * Every journey lane: the Mac's parallel and desktop journeys and the twelve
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

const MAC_JOURNEY_JOBS = { parallel: "Parallel journeys", desktop: "Desktop journeys" };

/**
 * Whether `jobs` passed the Mac journey lane `lane` whole: its one job, or
 * every group of one split, `group 1/N` to `group N/N`, whichever N the run
 * split it into (one job of a split passes nothing on its own).
 */
function everyGroupPassed(jobs, prefix, lane) {
  const title = `${prefix}${MAC_JOURNEY_JOBS[lane]} (Mac`;
  const passed = (name) => jobs.some((job) => job.name === name && green(job));
  if (passed(`${title})`)) return true;
  const counts = new Set(
    jobs.flatMap((job) => {
      const group = job.name.startsWith(title) && /; group \d+\/(\d+)\)$/.exec(job.name.slice(title.length));
      return group ? [Number(group[1])] : [];
    }),
  );
  return [...counts].some((count) =>
    Array.from({ length: count }, (_, at) => `${title}; group ${at + 1}/${count})`).every(passed),
  );
}

/**
 * The lanes `jobs` passed, by their names read before the trigger-first
 * rename (scripts/ci-job-names.mjs): verify.yml's jobs under `prefix`, and the
 * startup fixtures under `startup`. A set of jobs passes its lane only when
 * every one of them passed: a Mac journey lane as one job or every group of
 * its split.
 */
export function lanesPassed(jobs, prefix = "verify / ", startup = "Linux startup / ") {
  const passed = (name) => jobs.some((job) => job.name === name && green(job));
  const own = (name) => passed(`${prefix}${name}`);
  const lanes = new Set();
  if (own("Code checks and build (Linux)")) lanes.add("linux-checks");
  if (own("Native tests, replay and package (Mac)")) lanes.add("mac");
  for (const lane of MAC_JOURNEY_LANES) if (everyGroupPassed(jobs, prefix, lane)) lanes.add(lane);
  for (const group of TEST_GROUPS) if (own(testGroupName(group))) lanes.add(group.lane);
  for (const group of JOURNEY_GROUPS)
    if (own(`linux-e2e / journeys (${group.lane} ${group.shard}/${group.groups})`)) lanes.add(journeyLane(group));
  if (passed(`${startup}Automatic startup checks (Linux)`)) lanes.add("startup");
  return lanes;
}
