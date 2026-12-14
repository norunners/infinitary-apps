import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  ANDROID_JOB_BUDGET_MS,
  ANDROID_PARTS,
  androidPath,
  dealAndroidParts,
  journeyReach,
  readAndroidPartTimes,
} from "./android-test-plan.ts";

/**
 * The Android check's chooser (docs/testing.md, "The Android check on request"), plain Node with no install.
 *
 *   node scripts/affected-android.ts --base <ref> [--affected] [--parts "<part> ..."]   (android.yml's request job)
 *     Chooses the emulator journey parts, every part unless --affected or --parts narrows them, and deals them into
 *     jobs of about 20 recorded minutes; writes `jobs=<JSON>` to $GITHUB_OUTPUT and the choice to the step summary.
 *   node scripts/affected-android.ts --batch --base <ref>   (batch-checks.yml's android-paths job)
 *     Writes `android=true|false`: whether the batch changes the Android app, a phone generator or the check itself.
 */

/** Every path the change touches since where it left base, a rename counted at both ends; undefined when unreadable. */
function changedSince(base: string): string[] | undefined {
  try {
    const git = (...args: string[]) =>
      execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
    const from = git("merge-base", base, "HEAD").trim();
    return git("diff", "--name-only", "--no-renames", from, "HEAD").split("\n").filter(Boolean);
  } catch {
    return undefined;
  }
}

/** Whether a batch's change needs the Android check; an unreadable change does. */
export function batchRunsAndroid(paths: readonly string[] | undefined): boolean {
  return paths === undefined || paths.some(androidPath);
}

/** The parts a request names, refusing any the plan does not have. */
export function namedParts(text: string): string[] {
  const names = text.split(/\s+/).filter(Boolean);
  const known = new Set<string>(ANDROID_PARTS.map((part) => part.name));
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`No Android part is named ${unknown.join(", ")}; the parts are ${[...known].join(", ")}`);
  return ANDROID_PARTS.map((part) => part.name).filter((name) => names.includes(name));
}

function output(lines: string[], summary: string[]): void {
  for (const line of summary) console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n\n")}\n`);
}

function main(): void {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      batch: { type: "boolean", default: false },
      affected: { type: "boolean", default: false },
      parts: { type: "string", default: "" },
    },
  });
  if (!values.base) throw new Error("usage: node scripts/affected-android.ts --base <ref> [--batch | --affected | --parts <names>]");
  if (values.batch) {
    const paths = changedSince(values.base);
    const runs = batchRunsAndroid(paths);
    output([`android=${runs}`], [
      paths === undefined
        ? `Could not read the batch's change since ${values.base}; the Android check runs.`
        : runs
          ? "The batch changes the Android app, a phone generator or the Android check; its JVM tests and pictures run."
          : "The batch changes nothing the Android check reads; it skips.",
    ]);
    return;
  }
  const summary: string[] = [];
  let parts: string[];
  if (values.parts.trim() !== "") {
    parts = namedParts(values.parts);
    summary.push(`The request names ${parts.join(", ")}.`);
  } else if (values.affected) {
    const reach = journeyReach(changedSince(values.base));
    parts = reach.parts;
    summary.push(parts.length ? `The change reaches ${parts.join(", ")}.` : "The change reaches no journey part.", ...reach.why);
  } else {
    parts = ANDROID_PARTS.map((part) => part.name);
    summary.push("The request runs every journey part.");
  }
  const jobs = dealAndroidParts(parts, readAndroidPartTimes()).map((job) => ({
    number: job.number,
    parts: job.parts.join(" "),
    classes: job.parts.map((name) => ANDROID_PARTS.find((part) => part.name === name)!.test).join(","),
  }));
  summary.push(
    jobs.length
      ? `Dealt into ${jobs.length} job${jobs.length === 1 ? "" : "s"} of at most ${ANDROID_JOB_BUDGET_MS / 60_000} recorded minutes: ${jobs.map((job) => `job ${job.number}: ${job.parts}`).join("; ")}.`
      : "No emulator job runs.",
  );
  output([`jobs=${JSON.stringify(jobs)}`, `count=${jobs.length}`], summary);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
