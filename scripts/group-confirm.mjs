/** The test files a failed job's own confirm runs again (docs/testing.md, "An
 * outside contributor's pull request"): an outside pull request's Mac lanes
 * and Linux journey groups confirm their own failed files, three rounds, in
 * the job that failed, as main's Linux test groups do (verify.yml's
 * linux-tests), so a group whose files pass its confirm passes in its own job.
 *
 *   LOG=<the job's test log> GITHUB_OUTPUT=<file> node scripts/group-confirm.mjs
 *
 * It writes `files=<file> <file>` to the step's output, or prints the error
 * line that keeps the group failed and exits 1: a run that never printed its
 * runner's closing summary, such as one its time limit stopped, a log that
 * names no failed file, or a Playwright run that left tests unrun or failed
 * outside any test failed for something no rerun of its failed files
 * answers: a confirm of those files alone would pass the group with
 * journeys that never ran.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { failedTestFiles } from "./batch-failures.mjs";

// biome-ignore lint/suspicious/noControlCharactersInRegex: a terminal's color codes start with ESC
const COLORS = /\u001b\[[0-9;]*m/g;
// The time GitHub puts before each line of a log it hands out, as a test
// reads a real job's log; the job's own copy of its log has none.
const LOG_PREFIX = /^\d{4}-\d\d-\d\dT[\d:.]+Z /gm;
// Vitest's closing count of files, and Playwright's closing count of failed
// tests, which comes before the list failedTestFiles reads.
const CLOSING = /^\s*(?:Test Files\s|\d+ failed[ \t\r]*$)/m;
// Playwright's closing counts of tests its run limit stopped or never
// reached, and of errors outside any test, such as that limit's own.
const UNRUN = /^\s*(?:\d+ (?:interrupted|did not run)[ \t\r]*$|\d+ errors? (?:was|were) not a part of any test)/m;

/** The failed files to confirm, or the error that keeps the group failed. */
export function groupConfirmFiles(log) {
  const plain = log.replace(COLORS, "").replace(LOG_PREFIX, "");
  if (!CLOSING.test(plain))
    return {
      error: {
        title: "The tests did not finish",
        message: "The test run printed no closing summary, so nothing runs again and this group stays failed.",
      },
    };
  if (UNRUN.test(plain))
    return {
      error: {
        title: "Not every test ran",
        message: "The run left tests unrun or failed outside any test, so nothing runs again and this group stays failed.",
      },
    };
  const files = failedTestFiles(log);
  if (!files.length)
    return {
      error: {
        title: "No failed test file",
        message: "The log named no failed test file, so nothing runs again and this group stays failed.",
      },
    };
  return { files };
}

function main() {
  const read = groupConfirmFiles(readFileSync(process.env.LOG ?? "", "utf8"));
  if (read.error) {
    console.log(`::error title=${read.error.title}::${read.error.message}`);
    process.exit(1);
  }
  appendFileSync(process.env.GITHUB_OUTPUT ?? "", `files=${read.files.join(" ")}\n`);
  console.log(`Failed test files: ${read.files.join(" ")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
