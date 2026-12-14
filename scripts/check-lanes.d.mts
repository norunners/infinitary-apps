/** A lane of verify.yml's linux-tests matrix, with the matrix's own keys. */
export type TestGroup = {
  lane: string;
  tests: string;
  projects: string;
  shard: number;
  shards: number;
  chromium?: boolean;
};
/** A group of source-journeys.yml's full suite, with the matrix's own keys. */
export type JourneyGroup = { lane: "desktop" | "parallel"; shard: number; groups: number; farLinux?: boolean };
export const TEST_GROUPS: readonly TestGroup[];
export const JOURNEY_GROUPS: readonly JourneyGroup[];
export const PARALLEL_GROUPS: readonly string[];
export const DESKTOP_GROUPS: readonly string[];
export const PROJECT_MAC_GROUP: string;
export const PROJECT_DESKTOP_GROUPS: readonly string[];
export const MAC_NATIVE: string;
export const MAC_UNIT: string;
export const OLD_MAC_NATIVE: string;
export const MAIN_LANES: readonly string[];
export const JOURNEY_LANES: readonly string[];
export function testGroupName(group: Pick<TestGroup, "tests" | "shard" | "shards">): string;
/** What verify.yml runs for a `lanes` list; an id no lane has throws. */
export function selectLanes(
  lanes: readonly string[],
  parallel?: readonly string[],
  desktop?: readonly string[],
): { lanes: string[]; tests: Omit<TestGroup, "lane">[]; journeys: JourneyGroup[] };
/** The lanes `jobs` passed, read by their names from before the trigger-first rename. */
export function lanesPassed(
  jobs: readonly { name: string; status: string; conclusion: string | null }[],
  prefix?: string,
  startup?: string,
): Set<string>;
