import { existsSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import { type RunJob, runJobs } from "./helpers/ciJobNames";
import {
  githubScript,
  jobStarts,
  loadYamlFile,
  root,
  workflowValue,
} from "./helpers/releaseWorkflows";

// The Android check starts from caches written on main, so a brief miss on a public repository no longer fails a
// merge batch: batch pull request #895's Android job started from an empty Gradle home and failed when the Kotlin
// Gradle plugin did not resolve for a moment, and a request's took 429 Too Many Requests from Maven Central on a
// Robolectric jar. GitHub lets a run restore a cache from its own branch or the default branch alone, so only a run on
// main can fill the caches every request and batch reads. A request's emulator journeys later took 429 on
// junit-platform-launcher, part of AGP's test platform, which only connectedDebugAndroidTest resolves, so main's run
// fetches what that task reads too. Main's first fill (run 48239145582) then failed from an empty start when Maven
// Central answered 429, and setup-gradle still saved a 25 KB Gradle home entry that every request restored first and
// no later fill at that commit could replace; a fill that fails keeps nothing now. Three fills on main then failed on
// 429 within one day (runs 48941657739, 48989396627 and 49041279271), each once Gradle had asked three times in three
// seconds, and nothing filled the caches again for about 31 hours, so every Android job fetched what those pushes
// added until a burst of them took 429 too: a fill now gives a refused download minutes, then tries once more. A day
// later main's check, a batch's Android job and a request each failed on a 429 for a HEAD on the Kotlin plugin
// marker's jar, which every plugin marker lacks, with main's cache whole but 34 hours old: Gradle asks again for a
// file it recorded missing once a day has passed, so every job that sets Gradle up now gives a refused download
// minutes too.

const FILE = "android-cache.yml";
const SHA = "a".repeat(40);
const PUSH = { event_name: "push", ref: "refs/heads/main", sha: SHA };
type Status = Parameters<typeof workflowValue>[2];
const FAILED: Status = { success: false, failure: true, always: true, cancelled: false };
const CANCELLED: Status = { success: false, failure: false, always: true, cancelled: true };

type Workflow = {
  on: {
    push?: { branches?: string[]; paths?: string[] };
    schedule?: { cron: string }[];
  };
};
type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string | number>;
  with?: Record<string, unknown>;
};
const steps = ({ job }: RunJob) => (job as { steps?: Step[] }).steps ?? [];

const RETRIES = "Give a refused download minutes to recover";
const setsUpGradle = (step: Step) => step.uses?.startsWith("gradle/actions/setup-gradle@") ?? false;
// A build in the job's own steps, or the emulator journeys' script, which runs connectedDebugAndroidTest.
const runsGradle = (step: Step) =>
  `${step.run ?? ""} ${String(step.with?.script ?? "")}`.match(
    /\.\/gradlew|android-journeys\.ts/,
  ) !== null;

/**
 * Whether each cache a job keeps is written, as GitHub evaluates it in that job once its build ran with that outcome
 * and found nothing cached, and the job then stood at that status: each Gradle setup step's writing, each Tailscale
 * library step's saving and each cache save step's running, in the job's order.
 */
function writes(
  run: RunJob,
  outcome: "success" | "failure" = "success",
  status?: Status,
): boolean[] {
  const ran = {
    ...run.contexts,
    steps: { robolectric: { outputs: { "cache-hit": "false" } }, build: { outcome } },
  };
  return steps(run).flatMap((step) => {
    if (step.uses?.startsWith("gradle/actions/setup-gradle@"))
      return [!workflowValue(String(step.with?.["cache-read-only"]), ran)];
    // The action saves a library it built only when its save input is true; a step without the input never saves.
    if (step.uses === "./.github/actions/android-tailscale")
      return [String(workflowValue(String(step.with?.save ?? "false"), ran)) === "true"];
    if (step.uses?.startsWith("actions/cache/save@"))
      return [Boolean(workflowValue(String(step.if), ran, status))];
    return [];
  });
}

/**
 * The jobs that run when both fills failed, the first one's discard having passed: each fill's call of the build job
 * and each job of this workflow's own, which deletes the Gradle home entry a failed fill saved.
 */
function failedTwice(): { fills: RunJob[]; discards: RunJob[] } {
  const jobs = runJobs(FILE, {
    github: PUSH,
    needs: {
      fill: { result: "failure" },
      discard: { result: "success" },
      refill: { result: "failure" },
    },
  });
  return {
    fills: jobs.filter((each) => each.name.includes(" / ")),
    discards: jobs.filter((each) => !each.name.includes(" / ")),
  };
}

/** The script of the step that deletes a failed fill's Gradle home entry, from a job that runs after a failed fill. */
function discardScript(discard: RunJob): string {
  const script = steps(discard).find((step) => step.uses?.startsWith("actions/github-script@"))
    ?.with?.script;
  if (typeof script !== "string") throw new Error(`${discard.name} runs no deletion.`);
  return script;
}

/** Whether the build step reruns the JVM tests in that job, with Robolectric's framework restored or not. */
function rerunsTests(run: RunJob, restored: boolean): boolean[] {
  const ran = {
    ...run.contexts,
    steps: { robolectric: { outputs: { "cache-hit": String(restored) } } },
  };
  return steps(run)
    .filter((step) => step.id === "build")
    .map((step) => Boolean(workflowValue(String(step.env?.RERUN_TESTS), ran)));
}

/**
 * Whether the build job fetches, with no device, what the emulator journeys read, once its build ran with that
 * outcome: each step that runs the Gradle task for it.
 */
function fetchesJourneyInputs(run: RunJob, outcome: "success" | "failure"): boolean[] {
  const ran = { ...run.contexts, steps: { build: { outcome } } };
  return steps(run)
    .filter((step) => step.run?.includes(":app:fetchJourneyInputs"))
    .map((step) => Boolean(workflowValue(String(step.if), ran)));
}

describe("the Android check's caches", () => {
  const workflow = loadYamlFile(`.github/workflows/${FILE}`) as Workflow;

  it("are written by the build job alone on a push to main, with no emulator journey", () => {
    const jobs = runJobs(FILE, {
      github: { event_name: "push", ref: "refs/heads/main", sha: SHA },
    });
    expect(jobs.map((each) => each.name)).toEqual([
      "Main push · Fill the Android Gradle cache / Main push · Android build, JVM tests and pictures (Linux)",
    ]);
    // Gradle's cache, the Tailscale library, then Robolectric's framework.
    expect(jobs.flatMap((job) => writes(job))).toEqual([true, true, true]);
    // Robolectric fetches its framework only while the JVM tests run, and Gradle's restored build cache can answer
    // them without running, so main reruns them when it has no copy saved.
    expect(jobs.flatMap((job) => rerunsTests(job, false))).toEqual([true]);
    expect(jobs.flatMap((job) => rerunsTests(job, true))).toEqual([false]);
    // The emulator jobs write no cache and restore this one, so it also holds what their connectedDebugAndroidTest
    // reads beyond the build. A failed build keeps no Gradle cache, so nothing more is fetched after it.
    expect(jobs.flatMap((job) => fetchesJourneyInputs(job, "success"))).toEqual([true]);
    expect(jobs.flatMap((job) => fetchesJourneyInputs(job, "failure"))).toEqual([false]);
  });

  it("keep nothing a fill whose build failed fetched", () => {
    const [fill] = runJobs(FILE, { github: PUSH });
    if (!fill) throw new Error("No fill job on a push to main.");
    // setup-gradle saves Gradle's home after a failed build too, which the discard job below deletes; Robolectric's
    // framework is saved only after a build that passed, whose JVM tests fetched all of it. The Tailscale library is
    // saved before the build, once its own script built it whole.
    expect(writes(fill, "failure", FAILED)).toEqual([true, true, false]);
    // A later step that failed, such as the journeys' fetch, leaves the framework the build fetched whole.
    expect(writes(fill, "success", FAILED)).toEqual([true, true, true]);
    expect(writes(fill, "success", CANCELLED)).toEqual([true, true, false]);

    const discards = (result: string) =>
      runJobs(FILE, { github: PUSH, needs: { fill: { result } } })
        .map((each) => each.name)
        .filter((name) => !name.includes(" / "));
    expect(discards("failure")).toEqual(["Main push · Discard the Gradle cache of a failed fill"]);
    expect(discards("success")).toEqual([]);
    // A cancelled fill skips setup-gradle's save, which runs only when the job was not cancelled.
    expect(discards("cancelled")).toEqual([]);
  });

  it("give a download a repository refused minutes to recover in every job that sets Gradle up", () => {
    const dealt = {
      result: "success",
      outputs: {
        count: "1",
        jobs: JSON.stringify([
          {
            number: 1,
            parts: "words",
            classes: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
          },
        ]),
      },
    };
    const main = { event_name: "workflow_dispatch", ref: "refs/heads/main", sha: SHA };
    const release = (mode: string) =>
      runJobs("android-release.yml", {
        github: main,
        inputs: { version: "0.1.0", move: "none" },
        needs: {
          resolve: { result: "success", outputs: { mode, source_commit: SHA } },
          lane: { result: "success" },
          request: dealt,
        },
      });
    const jobs = [
      ...runJobs(FILE, { github: PUSH }),
      ...runJobs(
        "android.yml",
        {
          github: { event_name: "pull_request", ref: "refs/pull/895/merge" },
          inputs: { trigger: "Merge batch", ref: SHA, journeys: false },
        },
        true,
      ),
      ...runJobs("android.yml", {
        github: { event_name: "workflow_dispatch", ref: "refs/heads/inf/a-change" },
        inputs: { affected: true },
        needs: { request: dealt },
      }),
      ...release("upload"),
      ...release("closed"),
    ].filter((job) => steps(job).some(setsUpGradle));
    expect(jobs.map((job) => job.name)).toEqual([
      "Main push · Fill the Android Gradle cache / Main push · Android build, JVM tests and pictures (Linux)",
      "Merge batch · Android build, JVM tests and pictures (Linux)",
      "Manual request · Android build, JVM tests and pictures (Linux)",
      "Manual request · Android journeys (emulator; job 1/1)",
      "Requested Play upload · Android checks / Requested Play upload · Android build, JVM tests and pictures (Linux)",
      "Requested Play upload · Android checks / Requested Play upload · Android journeys (emulator; job 1/1)",
      "Requested Play upload · Build, sign and upload the bundle",
      "Requested Play move · Publish the listing and move the build",
    ]);
    for (const job of jobs) {
      const all = steps(job);
      const at = all.findIndex((step) => step.name === RETRIES);
      const step = all[at];
      if (!step) throw new Error(`${job.name} sets no patience for Gradle.`);
      // It runs whenever its job does, after setup-gradle restored the Gradle home and before the first build reads
      // the home's gradle.properties.
      expect(step.if, job.name).toBeUndefined();
      expect(at, job.name).toBeGreaterThan(all.findIndex(setsUpGradle));
      const build = all.findIndex(runsGradle);
      expect(build, job.name).toBeGreaterThan(-1);
      expect(at, job.name).toBeLessThan(build);
      // Gradle 9's ErrorHandlingModuleComponentRepository asks max.tentatives times, waiting initial.backoff
      // milliseconds after the first refusal and twice as long after each later one, and then stops reading the
      // repository for the rest of the build. Unset, 3 tries from 1000 ms give up after 3 seconds, as each failed
      // fill and the jobs that restored a cache 34 hours old did. tests/android-gradle-retries.test.ts runs the step
      // and reads what it writes for Gradle.
      const tries = Number(step.env?.MAX_TENTATIVES);
      const first = Number(step.env?.INITIAL_BACKOFF_MS);
      let waited = 0;
      for (let retry = 0; retry < tries - 1; retry += 1) waited += first * 2 ** retry;
      expect(waited, job.name).toBeGreaterThanOrEqual(5 * 60_000);
    }
  });

  it("leave no workflow job that sets Gradle up without that patience", () => {
    const workflows = readdirSync(join(root, ".github/workflows")).filter((file) =>
      file.endsWith(".yml"),
    );
    const unpatient = workflows.flatMap((file) => {
      const { jobs } = loadYamlFile(`.github/workflows/${file}`) as {
        jobs: Record<string, { steps?: Step[] }>;
      };
      return Object.entries(jobs)
        .filter(([, job]) => (job.steps ?? []).some(setsUpGradle))
        .filter(([, job]) => {
          const all = job.steps ?? [];
          const at = all.findIndex((step) => step.name === RETRIES);
          return at < all.findIndex(setsUpGradle) || all[at]?.if !== undefined;
        })
        .map(([id]) => `${file} ${id}`);
    });
    expect(unpatient).toEqual([]);
  });

  it("try a failed fill once more on a new machine, after deleting what it saved", () => {
    const { fills, discards } = failedTwice();
    expect(fills.map((each) => each.name)).toEqual([
      "Main push · Fill the Android Gradle cache / Main push · Android build, JVM tests and pictures (Linux)",
      "Main push · Fill the Android Gradle cache again / Main push · Android build, JVM tests and pictures (Linux)",
    ]);
    expect(discards.map((each) => each.name)).toEqual([
      "Main push · Discard the Gradle cache of a failed fill",
      "Main push · Discard the Gradle cache of a failed second fill",
    ]);
    // The second try builds the same commit and writes the same caches as the first.
    const [first, second] = fills;
    if (!first || !second) throw new Error("A failed fill is not tried again.");
    expect(second.contexts.inputs).toEqual(first.contexts.inputs);
    expect(writes(second)).toEqual([true, true, true]);
    // The deletion of every entry saved at this commit since the run started, which the test below runs, also
    // deletes what a failed second try saved.
    const [discard, rediscard] = discards;
    if (!discard || !rediscard) throw new Error("A failed second fill is not discarded.");
    expect(discardScript(rediscard)).toBe(discardScript(discard));
  });

  // Formal verification, a bounded check: every result each of this workflow's jobs can end with, and a newer push
  // cancelling the run before or during any of them, run through the workflow's own conditions as GitHub reads them.
  it("fill again only once a failed fill's entry is gone, never after a cancel, and keep no failed entry", () => {
    const workflow = loadYamlFile(`.github/workflows/${FILE}`) as {
      jobs: Record<string, { needs?: string | string[]; if?: string; uses?: string }>;
    };
    const jobs = Object.entries(workflow.jobs).map(([id, job]) => ({
      id,
      needs: [job.needs ?? []].flat(),
      condition: job.if ?? "true",
      fills: job.uses === "./.github/workflows/android.yml",
    }));
    // Each job needs only jobs above it, so the file's order is an order GitHub can run them in.
    for (const [index, job] of jobs.entries()) {
      for (const need of job.needs) {
        expect(jobs.findIndex((each) => each.id === need)).toBeLessThan(index);
      }
    }
    const ancestors = (id: string): string[] =>
      (jobs.find((each) => each.id === id)?.needs ?? []).flatMap((need) => [
        need,
        ...ancestors(need),
      ]);

    type Entry = { by: string; whole: boolean };
    type Path = {
      results: Record<string, string>;
      cancelled: boolean;
      kept: Entry[];
      deleted: Entry[];
      // Each fill as it started: whether the run was cancelled, the result of the fill before it and the entries
      // of failed fills still kept.
      starts: { cancelled: boolean; before?: string; failedKept: number }[];
      discards: { after: string[]; result: string }[];
    };
    const finished: Path[] = [];
    const walk = (index: number, path: Path) => {
      const job = jobs[index];
      if (!job) {
        finished.push(path);
        return;
      }
      // A newer push may cancel the run before this job is weighed.
      for (const cancelled of path.cancelled ? [true] : [false, true]) {
        const failed = ancestors(job.id).some((id) => path.results[id] === "failure");
        const passed = job.needs.every((need) => path.results[need] === "success");
        const starts = (cancel: boolean) =>
          jobStarts(
            job.condition,
            {
              needs: Object.fromEntries(
                job.needs.map((need) => [need, { result: path.results[need] }]),
              ),
            },
            { success: passed && !cancel, failure: failed, always: true, cancelled: cancel },
          );
        const next = (result: string, cancel: boolean, started = true) => {
          const results = { ...path.results, [job.id]: result };
          let { kept, deleted } = path;
          const ended = result === "success" || result === "failure";
          if (job.fills && ended) {
            // setup-gradle saves Gradle's home after a build that ended, passed or failed, never after a cancel.
            kept = [...kept, { by: job.id, whole: result === "success" }];
          }
          if (!job.fills && result === "success") {
            // The discard deletes every Gradle home entry saved at this commit since the run started.
            deleted = [...deleted, ...kept];
            kept = [];
          }
          const fills = jobs.filter((each) => each.fills && path.results[each.id] !== undefined);
          const starts =
            job.fills && started
              ? [
                  ...path.starts,
                  {
                    cancelled,
                    before: fills.length > 0 ? path.results[fills.at(-1)?.id ?? ""] : undefined,
                    failedKept: path.kept.filter((entry) => !entry.whole).length,
                  },
                ]
              : path.starts;
          const discards =
            !job.fills && started
              ? [...path.discards, { after: path.kept.map((entry) => entry.by), result }]
              : path.discards;
          walk(index + 1, { results, cancelled: cancel, kept, deleted, starts, discards });
        };
        if (!starts(cancelled)) {
          next(cancelled ? "cancelled" : "skipped", cancelled, false);
          continue;
        }
        for (const result of ["success", "failure"]) next(result, cancelled);
        // A cancel that arrives while the job runs: GitHub weighs its condition again and stops it unless it holds.
        if (!cancelled) {
          if (starts(true)) for (const result of ["success", "failure"]) next(result, true);
          else next("cancelled", true);
        }
      }
    };
    walk(0, {
      results: {},
      cancelled: false,
      kept: [],
      deleted: [],
      starts: [],
      discards: [],
    });

    for (const path of finished) {
      const where = JSON.stringify(path.results);
      // At most two fills, the second only after the first failed, its entry deleted, with the run not cancelled.
      expect(path.starts.length, where).toBeLessThanOrEqual(2);
      for (const later of path.starts.slice(1)) {
        expect(later, where).toEqual({ cancelled: false, before: "failure", failedKept: 0 });
      }
      // A failed fill's entry is gone once every discard that ran passed; each failed fill is followed by a discard,
      // even after a cancel; and a whole fill's entry is never deleted.
      if (path.discards.every((each) => each.result === "success")) {
        expect(
          path.kept.filter((entry) => !entry.whole),
          where,
        ).toEqual([]);
      }
      for (const entry of [...path.kept, ...path.deleted].filter((each) => !each.whole)) {
        expect(
          path.discards.some((each) => each.after.includes(entry.by)),
          where,
        ).toBe(true);
      }
      expect(
        path.deleted.filter((entry) => entry.whole),
        where,
      ).toEqual([]);
    }
    // The walk reaches the runs the rule turns on: a cancel after the second fill failed, a discard that failed and
    // a cancel during the second fill.
    expect(
      finished.some(
        (path) =>
          path.cancelled &&
          path.results.refill === "failure" &&
          path.results["discard-refill"] === "success",
      ),
    ).toBe(true);
    expect(finished.some((path) => path.results.discard === "failure")).toBe(true);
    expect(
      finished.some(
        (path) => path.results.discard === "success" && path.results.refill === "cancelled",
      ),
    ).toBe(true);
  });

  it("delete only the Gradle home entry the failed fill saved", async () => {
    // Main's caches as run 48239145582's failed fill left them, beside entries the discard leaves alone.
    const started = "2026-12-09T05:47:12Z";
    const home = (hash: string, sha: string) => `gradle-home-v2|Linux-X64|checks[${hash}]-${sha}`;
    const caches = [
      {
        id: 11821065697,
        ref: "refs/heads/main",
        key: home("fbc233a0", SHA),
        created_at: "2026-12-09T05:51:58Z",
      },
      // The pieces setup-gradle keeps apart by their contents, which no Gradle home entry lists once it is gone.
      {
        id: 11821063864,
        ref: "refs/heads/main",
        key: "gradle-dependencies-v2-9edba836",
        created_at: "2026-12-09T05:51:54Z",
      },
      {
        id: 11821064162,
        ref: "refs/heads/main",
        key: "gradle-wrapper-zips-v2-852daf03",
        created_at: "2026-12-09T05:51:57Z",
      },
      {
        id: 11821285833,
        ref: "refs/heads/main",
        key: "robolectric-Linux-73d1409f",
        created_at: "2026-12-09T05:51:59Z",
      },
      // The last whole fill, at an older commit, which later runs restore once the failed one is gone.
      {
        id: 11507812345,
        ref: "refs/heads/main",
        key: home("fbc233a0", "b".repeat(40)),
        created_at: "2026-12-03T09:41:00Z",
      },
      // An earlier run at the same commit, saved before this attempt started.
      {
        id: 11821011111,
        ref: "refs/heads/main",
        key: home("0e1f2a3b", SHA),
        created_at: "2026-12-09T05:40:00Z",
      },
      // A branch's entry at the same commit, which a fill on main never lists.
      {
        id: 11821099999,
        ref: "refs/heads/inf/a-change",
        key: home("fbc233a0", SHA),
        created_at: "2026-12-09T05:52:30Z",
      },
    ];
    const [discard] = failedTwice().discards;
    if (!discard) throw new Error("No discard runs after a failed fill.");
    const script = discardScript(discard);
    const deleted: number[] = [];
    const logged: string[] = [];
    const run = async (held: typeof caches, remove: (id: number) => Promise<unknown>) => {
      const github = {
        rest: {
          actions: {
            getWorkflowRun: async ({ run_id }: { run_id: number }) => ({
              data: { id: run_id, run_started_at: started },
            }),
            getActionsCacheList: () => {
              throw new Error("The cache list is read through paginate, every page of it.");
            },
            deleteActionsCacheById: ({ cache_id }: { cache_id: number }) => remove(cache_id),
          },
        },
        // GitHub's list: the entries of one branch whose key starts with the one asked for.
        paginate: async (method: unknown, { ref, key }: { ref: string; key: string }) => {
          expect(method).toBe(github.rest.actions.getActionsCacheList);
          return held.filter((entry) => entry.ref === ref && entry.key.startsWith(key));
        },
      };
      const context = {
        repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
        runId: 48239145582,
        ref: "refs/heads/main",
        sha: SHA,
      };
      await githubScript(script, ["github", "context", "core"])(github, context, {
        info: (line: string) => logged.push(line),
      });
    };

    await run(caches, async (id) => deleted.push(id));
    expect(deleted).toEqual([11821065697]);
    expect(logged).toEqual([expect.stringContaining(home("fbc233a0", SHA))]);

    // A fill that failed before it set Gradle up saved no Gradle home entry, so it deletes nothing.
    deleted.length = 0;
    logged.length = 0;
    await run(caches.slice(1), async (id) => deleted.push(id));
    expect(deleted).toEqual([]);
    expect(logged).toEqual(["This failed fill saved no Gradle home entry on refs/heads/main."]);

    // A delete GitHub had already carried out answers 404 when sent again; any other refusal fails the job.
    const refused = (status: number) => async () => {
      throw Object.assign(new Error(`HTTP ${status}`), { status });
    };
    await expect(run(caches, refused(404))).resolves.toBeUndefined();
    await expect(run(caches, refused(403))).rejects.toMatchObject({ status: 403 });
  });

  it("are only read by a batch's Android job and a branch's request", () => {
    const batch = runJobs(
      "android.yml",
      {
        github: { event_name: "pull_request", ref: "refs/pull/895/merge" },
        inputs: { trigger: "Merge batch", ref: SHA, journeys: false },
      },
      true,
    );
    // A request whose chooser dealt one emulator job, which sets up Gradle as the build job does.
    const request = runJobs("android.yml", {
      github: { event_name: "workflow_dispatch", ref: "refs/heads/inf/a-change" },
      inputs: { affected: true },
      needs: {
        request: {
          result: "success",
          outputs: {
            count: "1",
            jobs: JSON.stringify([
              {
                number: 1,
                parts: "words",
                classes: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
              },
            ]),
          },
        },
      },
    });
    expect(batch.flatMap((job) => writes(job))).toEqual([false, false, false]);
    expect(request.flatMap((job) => writes(job))).toEqual([false, false, false, false, false]);
    expect(batch.flatMap((job) => rerunsTests(job, false))).toEqual([false]);
    // A batch runs no journey and a request's own emulator job fetches what it reads, so neither fetches it twice.
    expect(batch.flatMap((job) => fetchesJourneyInputs(job, "success"))).toEqual([false]);
    expect(request.flatMap((job) => fetchesJourneyInputs(job, "success"))).toEqual([false]);
    // The build job restores, before its build, the same folder main saves.
    const build = batch.flatMap(steps);
    const saved = build.filter((step) => step.uses?.startsWith("actions/cache/save@"));
    const restored = build.filter((step) => step.uses?.startsWith("actions/cache/restore@"));
    expect(restored.map((step) => step.with?.path)).toEqual(saved.map((step) => step.with?.path));
    expect(build.findIndex((step) => step.uses?.startsWith("actions/cache/restore@"))).toBeLessThan(
      build.findIndex((step) => step.id === "build"),
    );
  });

  it("are only read by a release or a request on main, which are not the fill", () => {
    const dealt = {
      result: "success",
      outputs: {
        count: "1",
        jobs: JSON.stringify([
          {
            number: 1,
            parts: "words",
            classes: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
          },
        ]),
      },
    };
    const main = { event_name: "workflow_dispatch", ref: "refs/heads/main", sha: SHA };
    const release = runJobs("android-release.yml", {
      github: main,
      inputs: { version: "0.1.0", move: "none" },
      needs: {
        resolve: { result: "success", outputs: { mode: "upload", source_commit: SHA } },
        request: dealt,
      },
    }).filter((job) => job.name.startsWith("Requested Play upload · Android checks / "));
    const request = runJobs("android.yml", {
      github: main,
      inputs: { journeys: true },
      needs: { request: dealt },
    });
    // Each runs the build job, with its setup and framework save, and one emulator job.
    expect(release.flatMap((job) => writes(job))).toEqual([false, false, false, false, false]);
    expect(request.flatMap((job) => writes(job))).toEqual([false, false, false, false, false]);
    expect([...release, ...request].flatMap((job) => rerunsTests(job, false))).toEqual([
      false,
      false,
    ]);
    expect([...release, ...request].flatMap((job) => fetchesJourneyInputs(job, "success"))).toEqual(
      [false, false],
    );
  });

  it("are filled again when a merge to main changes what Gradle downloads", () => {
    expect(workflow.on.push?.branches).toEqual(["main"]);
    const paths = workflow.on.push?.paths ?? [];
    const selected = (file: string) => paths.some((glob) => posix.matchesGlob(file, glob));
    // The version catalog, the wrapper's pinned release, every build script and the Gradle properties decide which
    // plugins and libraries the build resolves; android.yml decides the setup-gradle release that keys the cache.
    for (const file of [
      "android/gradle/libs.versions.toml",
      "android/gradle/wrapper/gradle-wrapper.properties",
      "android/settings.gradle.kts",
      "android/build.gradle.kts",
      "android/app/build.gradle.kts",
      "android/kit/build.gradle.kts",
      "android/gradle.properties",
      ".github/workflows/android.yml",
      // The Tailscale library's cache is keyed by its sources and build script, so a change to them builds anew.
      "android/tailscale/go.mod",
      "android/tailscale/tailscale.go",
      "scripts/build-android-tailscale.sh",
      ".github/actions/android-tailscale/action.yml",
    ]) {
      expect(existsSync(join(root, file)), file).toBe(true);
      expect(selected(file), file).toBe(true);
    }
  });

  it("are filled at least once a week, since GitHub drops a cache no run has read for seven days", () => {
    const crons = (workflow.on.schedule ?? []).map((each) => each.cron.split(" "));
    expect(crons.length).toBeGreaterThan(0);
    for (const [minute, hour, day, month, weekday] of crons) {
      expect([minute, hour], "a fixed time of day").toEqual([
        expect.stringMatching(/^\d+$/),
        expect.stringMatching(/^\d+$/),
      ]);
      expect([day, month], "every day of every month").toEqual(["*", "*"]);
      expect(weekday, "every day or one day a week").toMatch(/^(\*|[0-6])$/);
    }
  });
});
