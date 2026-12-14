import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * Every Android job that sets Gradle up gives a download a repository refused with 429 Too Many Requests minutes to
 * recover, through two of Gradle's own system properties written to its home's gradle.properties
 * (tests/android-cache-workflow.test.ts holds which jobs and how long). This runs each workflow's step in bash, as a
 * runner runs it, and reads the file as Gradle does, since a misspelt property name leaves Gradle at its default of
 * three tries in three seconds without a word.
 */

type Step = { name?: string; run?: string; env?: Record<string, string | number> };
const RETRIES = "Give a refused download minutes to recover";

/** Each workflow's own copy of the step; a job that repeats it names the same step through a YAML alias. */
const copies = ["android.yml", "android-release.yml"].map((file) => {
  const { jobs } = loadYamlFile(`.github/workflows/${file}`) as {
    jobs: Record<string, { steps?: Step[] }>;
  };
  const step = Object.values(jobs)
    .flatMap((job) => job.steps ?? [])
    .find((each) => each.name === RETRIES);
  if (!step?.run) throw new Error(`${file} sets no patience for Gradle.`);
  return { file, step };
});

/** The system properties Gradle reads from that home's gradle.properties once the step ran there. */
function runStep(step: Step, env: Record<string, string>, gradleHome: string): Map<string, string> {
  const ran = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", step.run ?? ""],
    {
      env: {
        PATH: process.env.PATH,
        ...Object.fromEntries(
          Object.entries(step.env ?? {}).map(([key, value]) => [key, String(value)]),
        ),
        ...env,
      },
      encoding: "utf8",
    },
  );
  expect(ran.status, ran.stderr).toBe(0);
  const lines = readFileSync(join(gradleHome, "gradle.properties"), "utf8")
    .split("\n")
    .filter(Boolean);
  return new Map(lines.map((line) => line.split("=", 2) as [string, string]));
}

it("writes Gradle's retry settings into the Gradle home setup-gradle names, after what it already held", () => {
  for (const { file, step } of copies) {
    const home = join(scratchDir("infinitary-gradle-retries-"), "gradle-home");
    mkdirSync(home);
    writeFileSync(join(home, "gradle.properties"), "org.gradle.daemon=false\n");
    const read = runStep(step, { HOME: join(home, ".."), GRADLE_USER_HOME: home }, home);
    expect(Object.fromEntries(read), file).toEqual({
      "org.gradle.daemon": "false",
      "systemProp.org.gradle.internal.repository.max.tentatives": String(step.env?.MAX_TENTATIVES),
      "systemProp.org.gradle.internal.repository.initial.backoff": String(
        step.env?.INITIAL_BACKOFF_MS,
      ),
    });
  }
});

it("writes them into ~/.gradle when no Gradle home is named", () => {
  for (const { file, step } of copies) {
    const user = scratchDir("infinitary-gradle-retries-user-");
    const read = runStep(step, { HOME: user }, join(user, ".gradle"));
    expect(read.get("systemProp.org.gradle.internal.repository.max.tentatives"), file).toBe(
      String(step.env?.MAX_TENTATIVES),
    );
  }
});
