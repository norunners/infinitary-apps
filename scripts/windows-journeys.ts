import { appendFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The journeys a Windows check request names (docs/windows.md, "Named
 * journeys"): each one a journey file under tests/windows that the check job
 * runs, named without `.spec.ts`. An empty request runs every one, as a batch
 * and a release always do.
 *
 *   JOURNEYS="installed-windows" node scripts/windows-journeys.ts [--checks]   (windows.yml's build job)
 *
 * Plain Node with no install. It writes `journeys=` to $GITHUB_OUTPUT when
 * that is set: the names, one space apart, or empty for every journey. With
 * `--checks` it writes `checks=` instead, the JSON list of journeys the check
 * job runs, each in a job of its own: every journey when none is named. A
 * name that is no such journey fails the run before anything is built.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The update check's journey, which its own job runs on its own installers. */
const UPDATE_JOURNEY = "windows-update";

/** The journeys the check job runs, by name, from the files under tests/windows. */
export function checkJourneys(root = ROOT): string[] {
  return readdirSync(join(root, "tests/windows"))
    .filter((file) => file.endsWith(".spec.ts"))
    .map((file) => file.slice(0, -".spec.ts".length))
    .filter((name) => name !== UPDATE_JOURNEY)
    .sort();
}

/**
 * The asked journeys, in the check job's names. Names may be separated by
 * spaces or commas and may carry the folder or `.spec.ts`, as a person copies
 * a path.
 */
export function chosenJourneys(asked: string, known: readonly string[]): string[] {
  const names = asked
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((name) => name.replace(/^tests\/windows\//, "").replace(/\.spec\.ts$/, ""));
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a journey the Windows check runs; it runs ${known.join(", ")}.`,
    );
  }
  return [...new Set(names)];
}

/** The check job's matrix: each journey `chosen` names, or every one when it names none. */
export function checkJobs(chosen: readonly string[], known: readonly string[]): string[] {
  return chosen.length === 0 ? [...known] : [...chosen];
}

function main(): void {
  const known = checkJourneys();
  let chosen: string[];
  try {
    chosen = chosenJourneys(process.env.JOURNEYS ?? "", known);
  } catch (error) {
    console.log(`::error title=No such Windows journey::${(error as Error).message}`);
    process.exit(1);
  }
  console.log(
    chosen.length === 0
      ? `This run checks every journey: ${known.join(", ")}.`
      : `This run checks only ${chosen.join(", ")}, a diagnostic; a batch and a release check every journey.`,
  );
  if (!process.env.GITHUB_OUTPUT) return;
  if (process.argv.includes("--checks"))
    appendFileSync(process.env.GITHUB_OUTPUT, `checks=${JSON.stringify(checkJobs(chosen, known))}\n`);
  else appendFileSync(process.env.GITHUB_OUTPUT, `journeys=${chosen.join(" ")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
