import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_GROUPS, JOURNEY_GROUPS, PARALLEL_GROUPS } from "../scripts/check-lanes.mjs";
import { timingsFromJourneyReports } from "../scripts/journey-group-timings.ts";
import {
  fileArgument,
  type JourneyLane,
  type JourneyPlatform,
  journeyGroup,
  laneFiles,
  readJourneyTimings,
} from "../scripts/journey-groups.ts";
import { hostEnv } from "../src/core/hostEnv.ts";
import { root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-2987, the captain: "Group journeys by measured time, add Linux groups
// and even out the three Mac jobs". The fixture is the committed record of
// measured times the groups are balanced by and trimmed results from a passing full check.
const timings = readJourneyTimings();
const linuxGroups = (lane: JourneyLane) =>
  JOURNEY_GROUPS.find((group) => group.lane === lane)?.groups ?? 0;
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(root, "tests/fixtures/journey-groups", name), "utf8"));

const splits: {
  platform: JourneyPlatform;
  lane: JourneyLane;
  count: number;
  jobs?: string[];
}[] = [
  // The Linux sweep's groups (INF-9124), widened on GitHub's free hosted
  // machines (INF-10880): the counts JOURNEY_GROUPS gives source-journeys.yml.
  { platform: "linux", lane: "parallel", count: linuxGroups("parallel") },
  { platform: "linux", lane: "desktop", count: linuxGroups("desktop") },
  // verify.yml: the parallel lanes between the parallel and mac jobs.
  { platform: "mac", lane: "parallel", count: 2, jobs: ["parallel", "mac"] },
  // verify.yml: the desktop lane in two jobs, each alone on its own Mac.
  { platform: "mac", lane: "desktop", count: 2 },
  // verify.yml on GitHub's Macs (INF-6330's plan; the captain's pick on
  // INF-9932; widened in INF-10880): the parallel lanes between the parallel
  // groups and the mac job, and the desktop lane in its groups, the last on
  // the project's Mac.
  {
    platform: "mac-hosted",
    lane: "parallel",
    count: PARALLEL_GROUPS.length + 1,
    jobs: [...PARALLEL_GROUPS.map(() => "parallel"), "mac"],
  },
  { platform: "mac-hosted", lane: "desktop", count: DESKTOP_GROUPS.length },
];
// The groups a split balances: on GitHub's Mac the desktop lane's last group
// is the project Mac's journeys, whatever their time.
const balanced = (split: (typeof splits)[number]) =>
  split.platform === "mac-hosted" && split.lane === "desktop" ? split.count - 1 : split.count;
const fileTimes = (platform: JourneyPlatform) =>
  platform === "mac-hosted" ? timings.macHosted : timings[platform];
const jobTimes = (platform: JourneyPlatform) =>
  platform === "mac-hosted" ? timings.macHostedJobs : timings.macJobs;

describe("journeyGroup", () => {
  it.each(splits)("puts every $lane file on $platform in exactly one of $count groups", (split) => {
    const groups = Array.from({ length: split.count }, (_, at) =>
      journeyGroup({ ...split, index: at + 1 }, timings),
    );
    expect(groups.flat().toSorted()).toEqual(laneFiles(split.lane));
    // The same split on every machine, whatever order it lists the files.
    expect(
      journeyGroup({ ...split, index: 1 }, timings, laneFiles(split.lane).toReversed()),
    ).toEqual(groups[0]);
  });

  it.each(splits)(
    "gives the $platform $lane groups about the same time, each job's own work counted",
    (split) => {
      const measured = fileTimes(split.platform);
      const ends = Array.from({ length: balanced(split) }, (_, at) => {
        const files = journeyGroup({ ...split, index: at + 1 }, timings);
        const own = split.jobs ? (jobTimes(split.platform)[split.jobs[at] ?? ""] ?? 0) : 0;
        return files.reduce((sum, file) => sum + (measured[file] ?? 0), own);
      });
      // The longest file bounds how even greedy packing can be.
      const slowest = Math.max(...laneFiles(split.lane).map((file) => measured[file] ?? 0));
      expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(slowest);
    },
  );

  it("gives the Mac job with more work of its own fewer journeys", () => {
    const split = {
      platform: "mac",
      lane: "parallel",
      count: 2,
      jobs: ["parallel", "mac"],
    } as const;
    const work = (index: number) =>
      journeyGroup({ ...split, index }, timings).reduce(
        (sum, file) => sum + (timings.mac[file] ?? 0),
        0,
      );
    expect(timings.macJobs.mac).toBeGreaterThan(timings.macJobs.parallel ?? 0);
    expect(work(2)).toBeLessThan(work(1));
    expect(() =>
      journeyGroup({ ...split, index: 1, jobs: ["parallel", "unknown"] }, timings),
    ).toThrow("unknown");
  });

  // The captain's pick on INF-9932 moved the batch's desktop lane to GitHub's
  // Macs, which had never run it, so the record held no GitHub time for its
  // files: its groups there balance by the project Mac's times rather than
  // weigh every file the same.
  it("balances a lane GitHub's Mac has no times for by the project Mac's times", () => {
    const split = {
      platform: "mac-hosted",
      lane: "desktop",
      count: DESKTOP_GROUPS.length,
    } as const;
    const projectMac = journeyGroup({ ...split, index: split.count }, timings);
    const files = laneFiles("desktop").filter((file) => !projectMac.includes(file));
    const recorded = files.filter((file) => timings.mac[file] !== undefined);
    expect(recorded.length).toBeGreaterThan(0);
    const unrecorded = {
      ...timings,
      macHosted: Object.fromEntries(
        Object.entries(timings.macHosted).filter(([file]) => !files.includes(file)),
      ),
    };
    const ends = Array.from({ length: split.count - 1 }, (_, at) =>
      journeyGroup({ ...split, index: at + 1 }, unrecorded)
        .filter((file) => timings.mac[file] !== undefined)
        .reduce((sum, file) => sum + timings.mac[file]!, 0),
    );
    const slowest = Math.max(...recorded.map((file) => timings.mac[file]!));
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(slowest);
    // Once a hosted run's times are in the record, they weigh the lane: a file
    // that took longer there than all the rest together holds a group alone.
    const [heavy = "", light = "", lighter = ""] = files;
    const hosted = {
      ...unrecorded,
      macHosted: { ...unrecorded.macHosted, [heavy]: 100_000, [light]: 1, [lighter]: 1 },
    };
    expect(journeyGroup({ ...split, index: 1 }, hosted)).toContain(heavy);
    expect(journeyGroup({ ...split, index: 1 }, hosted)).toHaveLength(1);
  });

  // Batches sent back the move of the desktop lane to GitHub's Macs twice:
  // #796 because the freeze journey reached its 250 ms processor-time line
  // there (275 ms) on main's code, while the project's Macs read 48 to 50 ms,
  // and #805 because the quiet messages journey reached its 60-second limit
  // there, against about 34 s on the project's Macs. The bedrock provider,
  // ambient music and agent hover journeys took at least 54 s of that limit
  // on GitHub's Mac in the same trials.
  it("keeps the journeys GitHub's Mac runs too near a line in the last desktop group, and out of the rest", () => {
    const kept = [
      "tests/e2e/agent-hover-sidebar.spec.ts",
      "tests/e2e/ambient-music.spec.ts",
      "tests/e2e/bedrock-provider.spec.ts",
      "tests/e2e/main-thread-freeze.spec.ts",
      "tests/e2e/quiet-messages.spec.ts",
    ];
    for (const file of kept) expect(laneFiles("desktop")).toContain(file);
    const split = {
      platform: "mac-hosted",
      lane: "desktop",
      count: DESKTOP_GROUPS.length,
    } as const;
    expect(journeyGroup({ ...split, index: split.count }, timings)).toEqual(kept);
    for (let index = 1; index < split.count; index += 1)
      for (const file of kept)
        expect(journeyGroup({ ...split, index }, timings), `group ${index}`).not.toContain(file);
    // The project's own Macs keep them in their balanced desktop groups.
    const project = [1, 2].flatMap((index) =>
      journeyGroup({ platform: "mac", lane: "desktop", count: 2, index }, timings),
    );
    for (const file of kept) expect(project).toContain(file);
  });
});

describe("fileArgument", () => {
  // devices.spec.ts ends installed-devices.spec.ts's name: a group holding the
  // one must not run the other.
  it("selects exactly its own file in Playwright's own listing", () => {
    const listed = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "node_modules/@playwright/test/cli.js",
          "test",
          "--list",
          "--reporter=json",
          fileArgument("tests/e2e/devices.spec.ts"),
        ],
        { cwd: root, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
      ),
    ) as { suites: { file: string }[] };
    expect([...new Set(listed.suites.map((suite) => suite.file))]).toEqual(["devices.spec.ts"]);
  }, 60_000);
});

describe("the journey groups command", () => {
  const run = (group: string) => {
    const dir = scratchDir("infinitary-journey-groups-");
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const log = join(dir, "pnpm.log");
    writeFileSync(log, "");
    writeFileSync(join(bin, "pnpm"), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$COMMAND_LOG"\n');
    chmodSync(join(bin, "pnpm"), 0o755);
    const result = spawnSync(
      process.execPath,
      [
        "scripts/journey-groups.ts",
        "--platform",
        "linux",
        "--lane",
        "desktop",
        "--group",
        group,
        "--",
        "--no-deps",
        "--project=desktop",
      ],
      {
        cwd: root,
        env: { ...hostEnv(), PATH: `${bin}:${hostEnv().PATH}`, COMMAND_LOG: log },
        encoding: "utf8",
      },
    );
    return { status: result.status, stderr: result.stderr, call: readFileSync(log, "utf8").trim() };
  };

  it("runs Playwright over its group's files after the given arguments", () => {
    const { status, stderr, call } = run("2/3");
    expect(status, stderr).toBe(0);
    const files = journeyGroup({ platform: "linux", lane: "desktop", index: 2, count: 3 }, timings);
    expect(call).toBe(
      ["exec playwright test --no-deps --project=desktop", ...files.map(fileArgument)].join(" "),
    );
  });

  it("runs nothing for a group with no file, since Playwright with no file runs every one", () => {
    const count = laneFiles("desktop").length + 1;
    const { status, stderr, call } = run(`${count}/${count}`);
    expect(status, stderr).toBe(0);
    expect(call).toBe("");
  });

  it("refuses a group outside its count", () => {
    expect(run("4/3").status).toBe(2);
  });
});

describe("timingsFromJourneyReports", () => {
  // Expected seconds come from the captured reports, not the regularly refreshed weights.
  const macFiles = {
    "tests/renderer/collapsedRailPanel.spec.ts": 2.4,
    "tests/renderer/detailsReveal.spec.ts": 1.2,
  };
  // The native job's 408 seconds outside its journeys less its unit files'
  // step, 18:19:57 to 18:22:56: those files left it for a job of their own
  // (INF-10880), so the replay and package job's own work is the rest.
  const macJobs = { mac: 408 - 179, parallel: 87 };

  it("reads each platform's file times and each Mac job's own work from the run", () => {
    const linux = fixture("linux-report.json");
    const mac = fixture("mac-report.json");
    const { jobs } = fixture("mac-jobs.json");
    const written = timingsFromJourneyReports([linux, mac], [jobs], {
      linux: {},
      mac: {},
      macJobs: {},
      macHosted: {},
      macHostedJobs: {},
    });
    expect(written.linux).toEqual({
      "tests/e2e/activity-runs.spec.ts": 0.1,
      "tests/e2e/activity-updates.spec.ts": 9.3,
      "tests/e2e/add-project.spec.ts": 11,
    });
    expect(written.mac).toEqual(macFiles);
    for (const file of Object.keys(written.mac)) expect(laneFiles("parallel")).toContain(file);
    expect(written.macJobs).toEqual(macJobs);
  });

  it("keeps the record's times for what a run did not measure", () => {
    const kept = readJourneyTimings();
    expect(timingsFromJourneyReports([], [], kept)).toEqual(kept);
    const linux = { ...fixture("linux-report.json"), complete: false };
    expect(timingsFromJourneyReports([linux], [], kept).linux).toBe(kept.linux);
  });

  // INF-6330's plan: a run on GitHub's Macs writes their own times, whose
  // parallel journeys ran in four groups, and keeps the project's Macs' times;
  // the mac job is read by its name since the unit files left it too.
  it("writes a GitHub Mac run's times as GitHub's, each parallel group a parallel job", () => {
    const kept = readJourneyTimings();
    const mac = fixture("mac-report.json");
    const { jobs } = fixture("mac-jobs.json") as {
      jobs: Parameters<typeof timingsFromJourneyReports>[1][number];
    };
    const grouped = jobs.map((job) => ({
      ...job,
      name: job.name
        .replace("Parallel journeys (Mac)", "Parallel journeys (Mac; group 3/4)")
        .replace("Native tests, replay and package (Mac)", "Replay and package (Mac)"),
    }));
    const written = timingsFromJourneyReports([mac], [grouped], kept, true);
    expect(written.mac).toBe(kept.mac);
    expect(written.macJobs).toBe(kept.macJobs);
    expect(written.macHosted).toEqual(macFiles);
    expect(written.macHostedJobs).toEqual(macJobs);
  });
});
