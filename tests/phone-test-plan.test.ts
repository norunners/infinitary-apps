import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PHONE_DEVICE_START_MS,
  PHONE_JOB_BUDGET_MS,
  recordedPartMs,
} from "../scripts/phone-deadlines";
import {
  dealPhonePasses,
  devicePartNames,
  devicePhotos,
  endPhoneGate,
  firstPhoneLanes,
  joinPhonePassTimes,
  keepPhonePasses,
  macTestFilter,
  PHONE_APP,
  PHONE_DEVICES,
  PHONE_PART_TIMES,
  PHONE_PARTS,
  PHONE_PASS_TIMES,
  PHONE_STORE_TEST,
  PHONE_TOOL_TESTS,
  type PhoneDevice,
  type PhoneJob,
  type PhonePassEnd,
  type PhonePassTimes,
  partDevices,
  partIdentifier,
  partOnMac,
  partPlanEdits,
  partPlanPath,
  partRunsJourney,
  partSelection,
  partTestStarted,
  partTimes,
  phoneAnimationWaits,
  phoneCasesEnded,
  phoneExecutionArguments,
  phoneJobMs,
  phoneJobs,
  phoneLanePlan,
  phoneLanes,
  phonePasses,
  phonePassesLeft,
  phonePassMs,
  phonePassName,
  phoneSelectedCases,
  phoneSelectionRunsJourney,
  phoneTestSelection,
  phoneTestsStarted,
  phoneWork,
  phoneWorkPast,
  readPhonePasses,
  readPhonePlan,
  runDeviceLanes,
  runSideBySide,
  testHomeKeys,
} from "../scripts/phone-test-plan";
import { scratchDir } from "./helpers/scratchDirs";

// INF-662 piece 1 (the captain's "Approve and build"): one build serves the iPhone and the
// iPad at once, so each device's copy of the built test plan must name its own test home.
// The fixture is Xcode 26.4's actual plan for this scheme, read as JSON, trimmed to the
// fields this reads and the targets' names.
const built = JSON.parse(readFileSync("tests/fixtures/phone-test-plan/xcode-26.4.json", "utf8"));

describe("the phone check's built test plan", () => {
  it("names PHONE_TEST_HOME in both the app-hosted and the UI test targets", () => {
    expect(testHomeKeys(built).sort()).toEqual([
      "InfinitaryTests.EnvironmentVariables.PHONE_TEST_HOME",
      "InfinitaryUITests.EnvironmentVariables.PHONE_TEST_HOME",
    ]);
  });
  it("refuses a plan where the scheme no longer passes a test home", () => {
    const without = structuredClone(built);
    for (const target of ["InfinitaryTests", "InfinitaryUITests"])
      delete without[target].EnvironmentVariables.PHONE_TEST_HOME;
    expect(() => testHomeKeys(without)).toThrow(/no PHONE_TEST_HOME/);
  });
  // INF-11497: the iPhone and iPad stalls of TestFlight runs 48508254089 and 48521035203 came while XCTest's automatic
  // screen recording ran through the host's SimRenderServer. The test home has the shape `startPhoneHome` serves.
  it("writes each target's test home, budgets and site visit, and turns XCTest's automatic screen capture off", () => {
    const home = "http://127.0.0.1:51573/3f0c9e2a7d4b4c61a8e5f1b2c3d4e5f60718293a4b5c6d7e";
    expect(partPlanEdits(built, { home, budgets: true, siteVisit: false })).toEqual(
      ["InfinitaryUITests", "InfinitaryTests"].flatMap((target) => [
        [`${target}.EnvironmentVariables.PHONE_TEST_HOME`, home],
        [`${target}.EnvironmentVariables.INFINITARY_PERF_BUDGETS`, "1"],
        [`${target}.EnvironmentVariables.INFINITARY_PHONE_SITE_VISIT`, "0"],
        [`${target}.SystemAttachmentLifetime`, "keepNever"],
      ]),
    );
  });
  it("gives each simulator its own copy beside the built plan, so two passes of one part never share a test home", () => {
    // Phone run 43797348609: the edited talk-drafts part's first two passes ran at once on the iPhone's two lanes, each
    // wrote its copy to one path named for the part alone, and the first pass then drove the second pass's test home.
    const products =
      "/var/folders/p7/f_99nxmj7s16qrxbl0cbpz4r0000gn/T/infinitary-native-AFTDPH/DerivedData/Build/Products";
    const builtPlan = join(products, "Infinitary_iphonesimulator27.1-arm64.xctestrun");
    const lanes = ["D2BE64A7-904E-449F-874B-71AD830D05AD", "9B291690-9562-4A2F-B268-AC5CEC9521A9"];
    const copies = lanes.map((simulator) =>
      partPlanPath(builtPlan, "iphone", "talk-drafts", simulator),
    );
    expect(new Set(copies).size).toBe(lanes.length);
    for (const copy of copies) expect(dirname(copy)).toBe(products);
  });
});

// INF-662 piece 2 (the captain's "Both at once, journey in parts"): the journey's four parts run
// side by side, each from its own simulator, and every check the single journey made stays.
// The scheme's compiled test names, recorded with test-without-building -enumerate-tests; this inventory names tests,
// not a toolchain pin. INF-2625 retired testCards, testJoinAndRecover and testTalkAndTasks; INF-4326 moved the weak-link
// checks out of the app's build into a test target of the phone's package.
const everyTest: string[] = JSON.parse(
  readFileSync("tests/fixtures/phone-test-plan/xcode-27.1-tests.json", "utf8"),
);
// INF-4326: every test of the parts on the Mac, from `swift test list` of the phone's package, as XCTest names them.
const macTests = readFileSync("tests/fixtures/phone-test-plan/swift-test-list.txt", "utf8")
  .split("\n")
  .filter(Boolean)
  .map((test) => test.replace(".", "/"));
const onDevices = PHONE_PARTS.filter((part) => !partOnMac(part.name));
// xcodebuild's -only-testing and -skip-testing name a target, a class or a test, matched whole.
const chosen = (selection: string[], test: string) => {
  const names = (kind: string) =>
    selection.filter((arg) => arg.startsWith(kind)).map((arg) => arg.slice(kind.length));
  const named = (identifier: string) => test === identifier || test.startsWith(`${identifier}/`);
  const only = names("-only-testing:");
  return (only.length === 0 || only.some(named)) && !names("-skip-testing:").some(named);
};
// The table's first part, which the side-by-side runs below fail and stop on.
const [first] = PHONE_PARTS.map((part) => part.name);
const partsRunning = (test: string) =>
  PHONE_PARTS.filter((part) => chosen(partSelection(part.name), test)).map((part) => part.name);

describe("the phone journey's parts", () => {
  it("run every test the build has exactly once, each journey test in its own part", () => {
    expect(everyTest.length).toBeGreaterThan(PHONE_PARTS.length);
    // INF-4241: the phone check's own tool tests run in no part, only in the tool selection.
    const tool = (test: string) => chosen(partSelection("rest", "tools"), test);
    for (const test of everyTest) expect(partsRunning(test), test).toHaveLength(tool(test) ? 0 : 1);
    expect(everyTest.filter(tool).length).toBeGreaterThan(0);
    for (const part of onDevices) expect(partsRunning(partIdentifier(part))).toEqual([part.name]);
    // INF-2989: the weak link checks run in their own part, every one of them and only there; INF-4326: on the Mac,
    // chosen from the package's tests by the part's own filter, and none of them left in the app's build.
    const weakLink = macTests.filter((test) =>
      test.startsWith("PhoneWeakLinkTests/PhoneWeakLinkTests/"),
    );
    expect(weakLink.length).toBeGreaterThan(0);
    const [, filter] = macTestFilter("weak-link");
    for (const test of macTests)
      expect(new RegExp(filter!).test(test.replace("/", ".")), test).toBe(weakLink.includes(test));
    expect(everyTest.filter((test) => test.includes("PhoneWeakLinkTests"))).toEqual([]);
    expect(PHONE_PARTS.filter((part) => partOnMac(part.name)).map((part) => part.name)).toEqual([
      "weak-link",
    ]);
    // The other app-hosted tests ride with the rest part.
    expect(
      partsRunning("InfinitaryTests/RecoveryTests/testMissingCertificateReusesTheStoredKey"),
    ).toEqual(["rest"]);
  });
  // INF-2625's phone guard: a part names a test the build has, so no part selects nothing.
  it("name only tests the build has", () => {
    for (const part of PHONE_PARTS) {
      const identifier = partIdentifier(part);
      expect(
        (partOnMac(part.name) ? macTests : everyTest).filter(
          (test) => test === identifier || test.startsWith(`${identifier}/`),
        ),
        part.name,
      ).not.toHaveLength(0);
    }
  });
  // INF-2625's phone guard: XCTest passes a selection that matched no test, so the gate reads that the
  // part's own test started. The log is the iPhone's join-read part in the 0.8.0 phone release check.
  it("start their own journey test, read from XCTest's own lines", () => {
    const joinRead = readFileSync(
      "tests/fixtures/phone-test-plan/join-read-xcodebuild.log",
      "utf8",
    );
    expect(partTestStarted("join-read", joinRead)).toBe(true);
    expect(partTestStarted("cards-form", joinRead)).toBe(false);
    expect(partTestStarted("rest", joinRead)).toBe(false);
    expect(
      partTestStarted("join-read", joinRead.replaceAll("PhoneJourney", "PhoneJourneyParts")),
    ).toBe(false);
    // INF-2989: a part that runs a whole class reads the class's own "Test Suite ... started" line. INF-4326: the log
    // is the weak link class's own swift test run on a Mac, its lines as the gate reads them.
    const weakLink = readFileSync(
      "tests/fixtures/phone-test-plan/weak-link-swift-test.log",
      "utf8",
    );
    expect(partTestStarted("weak-link", weakLink)).toBe(true);
    expect(partTestStarted("weak-link", joinRead)).toBe(false);
    expect(partTestStarted("join-read", weakLink)).toBe(false);
    // It drives no UI, so the gate does not ask it for the journeys' animation-wait line.
    expect(
      PHONE_PARTS.filter((part) => !partRunsJourney(part.name)).map((part) => part.name),
    ).toEqual(["weak-link"]);
    expect(() => partTestStarted("everything", joinRead)).toThrow(
      /No phone journey part is named everything/,
    );
  });
  // INF-4241 piece 6 (the captain's direction B, "a full iPhone pass, a short Duo pass at its four sizes and a short
  // iPad pass"): every part runs on the iPhone, and the iPad runs only the parts whose row names it, each with the
  // reason the iPad alone shows what it checks.
  it("runs every part on the iPhone and only the parts about the iPad on the iPad", () => {
    expect(devicePartNames("iphone")).toEqual(PHONE_PARTS.map(({ name }) => name));
    const ipad = devicePartNames("ipad");
    expect(ipad.length).toBeGreaterThan(0);
    expect(ipad.length).toBeLessThan(PHONE_PARTS.length);
    expect(phoneJobs(["ipad"]).map(({ part }) => part)).toEqual(ipad);
    for (const part of PHONE_PARTS)
      if ("devices" in part) expect(part.why.length, part.name).toBeGreaterThan(0);
    expect(() => partDevices("everything")).toThrow(/No phone journey part is named everything/);
  });
  it("still runs a test no part names, such as a new or renamed one", () => {
    expect(partsRunning("InfinitaryUITests/PhoneJourney/testSomethingNew")).toEqual(["rest"]);
    expect(partsRunning("InfinitaryUITests/PhoneSettingsJourney/testSettings")).toEqual(["rest"]);
  });
  // INF-1438: each part in the table's start order, on the slower iPad first.
  // INF-2052: the parts that choose a photo run last on each device, so a held library photo holds no part before them.
  // INF-4241 piece 6: a part runs on the iPad only when its row names the iPad.
  it("starts each part on the iPad, then the iPhone, the parts that choose a photo last", () => {
    expect(phoneJobs(["iphone", "ipad"]).map(({ device, part }) => `${device} ${part}`)).toEqual(
      PHONE_PARTS.flatMap((part) => [
        ...(partDevices(part.name).includes("ipad") ? [`ipad ${part.name}`] : []),
        `iphone ${part.name}`,
      ]),
    );
    const photos = (part: string) => PHONE_PARTS.find((each) => each.name === part)!.photos;
    const order = phoneJobs(["iphone"]).map(({ part }) => photos(part));
    expect(order).toEqual([...order].sort((a, b) => Number(a) - Number(b)));
    expect(phoneJobs(["iphone"], ["cards-form"])).toEqual([
      { device: "iphone", part: "cards-form" },
    ]);
    expect(() => phoneJobs(["iphone"], ["everything"])).toThrow(
      /No phone journey part is named everything/,
    );
  });
});

describe("running the parts side by side", () => {
  it("runs every part once, no more at a time than the simulators allow, and a failure stops none", async () => {
    let running = 0;
    let most = 0;
    const ran: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"]);
    const outcome = runSideBySide(jobs, 3, async ({ device, part }) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      ran.push(`${device} ${part}`);
      if (part === first) throw new Error(`${device} ${first} failed`);
      return part;
    });
    await expect(outcome).rejects.toThrow(`${first} failed`);
    expect(most).toBe(3);
    expect(ran.sort()).toEqual(jobs.map(({ device, part }) => `${device} ${part}`).sort());
  });
  // INF-1343 (the captain's "Stop a failing pull request check at its first failed part").
  it("stops the running parts and starts no other once a part fails, when asked to", async () => {
    const started: string[] = [];
    const stopped: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"]);
    const outcomes = await runSideBySide(
      jobs,
      3,
      async ({ device, part }, stopping) => {
        const name = `${device} ${part}`;
        started.push(name);
        if (name === `iphone ${first}`) return { name, failed: true };
        // A running part ends when the gate stops it, as an interrupted part does.
        await new Promise((resolve) => stopping.addEventListener("abort", resolve, { once: true }));
        stopped.push(name);
        return { name, failed: false };
      },
      ({ failed }) => failed,
    );
    // The three slots start the plan's first three jobs; every one but the failed part is stopped.
    const firstThree = jobs.slice(0, 3).map(({ device, part }) => `${device} ${part}`);
    expect(firstThree).toContain(`iphone ${first}`);
    expect(started).toEqual(firstThree);
    expect(stopped.sort()).toEqual(firstThree.filter((name) => name !== `iphone ${first}`).sort());
    expect(outcomes.filter(Boolean).map((outcome) => outcome!.name)).toEqual(started);
    expect(outcomes.slice(started.length)).toEqual(jobs.slice(started.length).map(() => undefined));
  });
  it("refuses to run with no simulator", async () => {
    await expect(runSideBySide(phoneJobs(["iphone"]), 0, async () => 0)).rejects.toThrow(
      /at least one simulator/,
    );
  });
});

// INF-1438 (the captain's "Start each simulated device once per phone check, not once per part"): a
// device's parts run one after the other on the one simulator its lane starts, the lanes side by side.
describe("running each device's parts on one started device", () => {
  type Job = { device: PhoneDevice; part: string };
  const name = ({ device, part }: Job) => `${device} ${part}`;
  it("starts each device once, runs its parts in order on it and ends it after the last", async () => {
    const events: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"]);
    const outcomes = await runDeviceLanes(jobs, 6, {
      open: async (device) => {
        events.push(`start ${device}`);
        return `${device}-simulator`;
      },
      run: async (job, opened) => {
        expect(opened).toBe(`${job.device}-simulator`);
        await new Promise((resolve) => setImmediate(resolve));
        events.push(`run ${name(job)}`);
        return name(job);
      },
      close: async (opened) => {
        events.push(`end ${opened}`);
      },
    });
    expect(outcomes).toEqual(jobs.map(name));
    const lane = (device: string) => events.filter((event) => event.includes(device));
    for (const device of ["ipad", "iphone"])
      expect(lane(device)).toEqual([
        `start ${device}`,
        ...devicePartNames(device as PhoneDevice).map((part) => `run ${device} ${part}`),
        `end ${device}-simulator`,
      ]);
    expect(events.filter((event) => event.startsWith("start"))).toHaveLength(2);
  });
  it("runs no more devices at a time than asked, and a failed part stops none of the others", async () => {
    let running = 0;
    let most = 0;
    const ran: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"]);
    const outcome = runDeviceLanes(jobs, 1, {
      open: async (device) => {
        running += 1;
        most = Math.max(most, running);
        return device;
      },
      run: async (job) => {
        await new Promise((resolve) => setImmediate(resolve));
        ran.push(name(job));
        if (job.part === first) throw new Error(`${job.device} ${first} failed`);
        return name(job);
      },
      close: async () => {
        running -= 1;
      },
    });
    await expect(outcome).rejects.toThrow(`${first} failed`);
    expect(most).toBe(1);
    expect(ran).toEqual(
      ["ipad", "iphone"].flatMap((device) => jobs.filter((job) => job.device === device).map(name)),
    );
  });
  // INF-1343 (the captain's "Stop a failing pull request check at its first failed part").
  it("stops every lane at its running part and starts no other once a part fails, when asked to", async () => {
    const started: string[] = [];
    const stopped: string[] = [];
    const ended: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"]);
    const outcomes = await runDeviceLanes(
      jobs,
      2,
      {
        open: async (device) => device,
        run: async (job, _opened, stopping) => {
          started.push(name(job));
          if (name(job) === `iphone ${first}`) return { name: name(job), failed: true };
          // A running part ends when the gate stops it, as an interrupted part does.
          await new Promise((resolve) =>
            stopping.addEventListener("abort", resolve, { once: true }),
          );
          stopped.push(name(job));
          return { name: name(job), failed: false };
        },
        close: async (opened) => {
          ended.push(opened);
        },
      },
      ({ failed }) => failed,
    );
    expect(started).toEqual([`ipad ${first}`, `iphone ${first}`]);
    expect(stopped).toEqual([`ipad ${first}`]);
    expect(ended.sort()).toEqual(["ipad", "iphone"]);
    expect(
      outcomes
        .filter(Boolean)
        .map((outcome) => outcome!.name)
        .sort(),
    ).toEqual(started.sort());
    expect(outcomes.filter((outcome) => !outcome)).toHaveLength(jobs.length - 2);
  });
  it("leaves a device's parts unstarted when it cannot start, runs the other device's, and ends them all", async () => {
    const ran: string[] = [];
    const ended: string[] = [];
    const jobs = phoneJobs(["iphone", "ipad"], ["cards-form", "rest"]);
    const outcome = runDeviceLanes(jobs, 2, {
      open: async (device) => {
        if (device === "ipad") throw new Error("ipad: its simulator could not start");
        return device;
      },
      run: async (job) => {
        ran.push(name(job));
        return name(job);
      },
      close: async (opened) => {
        ended.push(opened);
      },
    });
    await expect(outcome).rejects.toThrow(/ipad: its simulator could not start/);
    expect(ran).toEqual(["iphone cards-form", "iphone rest"]);
    expect(ended).toEqual(["iphone"]);
  });
});

// INF-4241 piece 3 (INF-4308, the captain's "Build on two at once"): a Mac with room runs several simulated devices
// of one device from one build, each started once, sharing the device's parts by their recorded times.
describe("several simulated devices of one device", () => {
  const GiB = 1024 ** 3;
  const recorded = partTimes(readFileSync(PHONE_PART_TIMES, "utf8"))!;
  it("runs as many as the Mac's processors and memory hold, and always one", () => {
    // INF-4308's reading of a compute Mac VM (sysctl hw.ncpu and hw.memsize), where two passed and three swapped.
    expect(phoneLanes({ processors: 10, memoryBytes: 9_663_676_416 })).toBe(2);
    // The rented Mac's VM gives a job 5 cores and 10,240 MB; INF-2101's 4-core VMs could not hold two.
    expect(phoneLanes({ processors: 5, memoryBytes: 10_240 * 1024 ** 2 })).toBe(1);
    expect(phoneLanes({ processors: 4, memoryBytes: 16 * GiB })).toBe(1);
    expect(phoneLanes({ processors: 2, memoryBytes: 2 * GiB })).toBe(1);
  });
  it("has a recorded time for every part", () => {
    expect([...recorded.keys()].sort()).toEqual(PHONE_PARTS.map(({ name }) => name).sort());
  });
  it("shares one device's parts longest first, a later round after every earlier one, over two lanes", () => {
    const jobs = phonePasses(["iphone"], {
      parts: PHONE_PARTS.map(({ name }) => name),
      repeats: ["cards-form"],
    });
    const plan = phoneLanePlan(jobs, 2, recorded);
    expect(plan.lanes).toEqual([
      { device: "iphone", number: 1 },
      { device: "iphone", number: 2 },
    ]);
    const order = plan.queues.get("iphone")!.map((index) => jobs[index]!);
    expect(order.filter((job) => job.round === 1).map((job) => recorded.get(job.part))).toEqual(
      [...recorded.values()].sort((a, b) => b - a),
    );
    expect(order.slice(-2)).toEqual([
      { device: "iphone", part: "cards-form", round: 2 },
      { device: "iphone", part: "cards-form", round: 3 },
    ]);
  });
  it("starts a part with no recorded time first, and keeps plan order on a device with one lane", () => {
    const jobs = phonePasses(["ipad", "iphone"], { parts: ["join-read", "rest", "address"] });
    const unknown = new Map([...recorded].filter(([part]) => part !== "join-read"));
    const plan = phoneLanePlan(jobs, 3, unknown);
    expect(plan.lanes.filter((lane) => lane.device === "ipad")).toHaveLength(2);
    expect(plan.queues.get("ipad")!.map((index) => jobs[index]!.part)).toEqual([
      "join-read",
      "rest",
      "address",
    ]);
    expect(plan.queues.get("iphone")!.map((index) => jobs[index]!.part)).toEqual([
      "join-read",
      "address",
      "rest",
    ]);
    expect(plan.lanes).toHaveLength(3);
  });
  it("gives a further lane to the device with more recorded work, and no device more lanes than parts", () => {
    const jobs = phonePasses(["ipad", "iphone"], {
      parts: ["join-read"],
      iphoneOnly: ["rest", "weak-link"],
    });
    const plan = phoneLanePlan(jobs, 6, recorded);
    expect(plan.lanes).toEqual([
      { device: "iphone", number: 1 },
      { device: "iphone", number: 2 },
      { device: "iphone", number: 3 },
      { device: "ipad", number: 1 },
    ]);
  });
  // INF-4241 piece 8: the every-device gate on a Mac that runs two simulators at once ran the iPad's and the Duo's
  // lanes first, so the iPhone's whole pass waited for the iPad's to end and the job neared its time limit.
  it("starts the device with the most work per lane first when there are fewer simulators than devices", () => {
    const jobs = phonePasses(["ipad", "duo", "iphone"], {
      parts: PHONE_PARTS.map(({ name }) => name),
    });
    expect(phoneLanePlan(jobs, 2, recorded).lanes[0]).toEqual({ device: "iphone", number: 1 });
  });
  it("starts each lane once, runs every part once on two at a time, and leaves a failed lane's parts to the other", async () => {
    const jobs = phonePasses(["iphone"], { parts: PHONE_PARTS.map(({ name }) => name) });
    const plan = phoneLanePlan(jobs, 2, recorded);
    for (const failing of [undefined, 2]) {
      let running = 0;
      let most = 0;
      const opened: number[] = [];
      const ended: string[] = [];
      const ran: string[] = [];
      const outcome = runDeviceLanes(
        jobs,
        2,
        {
          open: async (device, _stopping, lane) => {
            opened.push(lane);
            if (lane === failing)
              throw new Error(`${device}: the simulator of its lane ${lane} could not start`);
            return `${device}-${lane}`;
          },
          run: async (job) => {
            running += 1;
            most = Math.max(most, running);
            await new Promise((resolve) => setImmediate(resolve));
            running -= 1;
            ran.push(job.part);
            return job.part;
          },
          close: async (simulator) => {
            ended.push(simulator);
          },
        },
        undefined,
        plan,
      );
      if (failing) await expect(outcome).rejects.toThrow("lane 2 could not start");
      else expect(await outcome).toEqual(jobs.map((job) => job.part));
      expect(opened.sort()).toEqual([1, 2]);
      expect(ran.sort()).toEqual(jobs.map((job) => job.part).sort());
      expect(most).toBe(failing ? 1 : 2);
      expect(ended.sort()).toEqual(failing ? ["iphone-1"] : ["iphone-1", "iphone-2"]);
    }
  });
});

// INF-6407: on a compute Mac VM of 10 cores and 9 GiB, an iPhone Duo beside another simulated device slowed both, and
// the iPad's panels part ran past its allowance beside the Duo's start and its fold part.
describe("an iPhone Duo on a Mac of two places", () => {
  const recorded = partTimes(readFileSync(PHONE_PART_TIMES, "utf8"))!;
  const everyDevice = phonePasses(["ipad", "duo", "iphone"], {
    parts: PHONE_PARTS.map(({ name }) => name),
  });

  it("runs alone after the devices that share the Mac, which keep the Mac's places", () => {
    const plan = phoneLanePlan(everyDevice, 2, recorded);
    expect(plan.lanes).toEqual([
      { device: "iphone", number: 1 },
      { device: "ipad", number: 1 },
      { device: "duo", number: 1 },
    ]);
    expect([...plan.places]).toEqual([
      ["ipad", 1],
      ["duo", 2],
      ["iphone", 1],
    ]);
    // With the Duo out of the shared places, the iPhone's parts take both of them.
    const iphoneAndDuo = phonePasses(["duo", "iphone"], {
      parts: ["fold", "panels", "cards-place"],
    });
    expect(phoneLanePlan(iphoneAndDuo, 2, recorded).lanes).toEqual([
      { device: "iphone", number: 1 },
      { device: "iphone", number: 2 },
      { device: "duo", number: 1 },
    ]);
  });

  it("keeps the one-place Mac's order, and lets a Mac of more places run the Duo beside others", () => {
    const one = phoneLanePlan(everyDevice, 1, recorded);
    expect(one.lanes.map((lane) => lane.device)).toEqual(["iphone", "ipad", "duo"]);
    expect([...one.places.values()]).toEqual([1, 1, 1]);
    const four = phoneLanePlan(everyDevice, 4, recorded);
    expect(four.places.get("duo")).toBe(2);
    expect(four.lanes.filter((lane) => lane.device !== "duo")).toHaveLength(2);
    expect(four.lanes.map((lane) => lane.device)).toContain("duo");
  });

  it("starts only the lanes whose places fit while the app builds", () => {
    expect(firstPhoneLanes(phoneLanePlan(everyDevice, 2, recorded), 2)).toEqual([
      { device: "iphone", number: 1 },
      { device: "ipad", number: 1 },
    ]);
    // The fold part runs once on each, so the iPhone has one lane and a place left that the Duo cannot take.
    const iphoneAndDuo = phonePasses(["duo", "iphone"], { parts: ["fold"] });
    const plan = phoneLanePlan(iphoneAndDuo, 2, recorded);
    expect(plan.lanes).toEqual([
      { device: "iphone", number: 1 },
      { device: "duo", number: 1 },
    ]);
    expect(firstPhoneLanes(plan, 2)).toEqual([{ device: "iphone", number: 1 }]);
    const duoAlone = phoneLanePlan(phonePasses(["duo"], { parts: ["fold"] }), 2, recorded);
    expect(firstPhoneLanes(duoAlone, 2)).toEqual([{ device: "duo", number: 1 }]);
  });

  it("starts the Duo only once every other lane has ended, and starts no lane beside it", async () => {
    const plan = phoneLanePlan(everyDevice, 2, recorded);
    const open = new Set<string>();
    const beside: string[][] = [];
    const events: string[] = [];
    const outcomes = await runDeviceLanes(
      everyDevice,
      2,
      {
        open: async (device) => {
          open.add(device);
          beside.push([...open]);
          events.push(`start ${device}`);
          return device;
        },
        run: async (job) => {
          await new Promise((resolve) => setImmediate(resolve));
          beside.push([...open]);
          return job.part;
        },
        close: async (device) => {
          events.push(`end ${device}`);
          open.delete(device);
        },
      },
      undefined,
      plan,
    );
    expect(outcomes).toEqual(everyDevice.map((job) => job.part));
    expect(beside.filter((devices) => devices.includes("duo") && devices.length > 1)).toEqual([]);
    expect(beside.some((devices) => devices.length === 2)).toBe(true);
    expect(events.indexOf("start duo")).toBeGreaterThan(events.indexOf("end iphone"));
    expect(events.indexOf("start duo")).toBeGreaterThan(events.indexOf("end ipad"));
  });

  it("holds a job of two places until both are free, and starts no later job before it", async () => {
    const order: string[] = [];
    let running = 0;
    const beside: number[] = [];
    const jobs = ["a", "b", "duo", "c"];
    await runSideBySide(
      jobs,
      2,
      async (job) => {
        order.push(job);
        running += 1;
        beside.push(running);
        await new Promise((resolve) => setImmediate(resolve));
        if (job === "duo") expect(running).toBe(1);
        running -= 1;
        return job;
      },
      undefined,
      (job) => (job === "duo" ? 2 : 1),
    );
    expect(order).toEqual(jobs);
    expect(Math.max(...beside)).toBe(2);
    // A job asking for more places than the Mac has takes them all rather than never starting.
    expect(
      await runSideBySide(
        ["duo"],
        1,
        async (job) => job,
        undefined,
        () => 3,
      ),
    ).toEqual(["duo"]);
  });
});

// INF-1083: timeouts stay on in both modes; grading keeps Xcode's own allowances.
// INF-2052: a photo added during Photos' background migration held the first part's app install for 1 to 13 minutes.
describe("a device's Photos in two stages", () => {
  const stages = () => {
    const steps: string[] = [];
    let opened!: () => void;
    const photos = devicePhotos(
      () => {
        steps.push("watch");
        return new Promise<void>((resolve) => {
          opened = resolve;
        });
      },
      async () => {
        steps.push("add");
      },
    );
    return { steps, photos, opened: () => opened() };
  };

  it("waits for Photos from the device's start and adds the photo only when a part that chooses one asks", async () => {
    const { steps, photos, opened } = stages();
    const watching = photos.watched();
    expect(photos.watched()).toBe(watching);
    opened();
    await watching;
    expect(steps).toEqual(["watch"]);
    await photos.ready();
    await photos.ready();
    expect(steps).toEqual(["watch", "add"]);
  });

  it("adds the photo only after Photos has opened its library, and once for every part that asks", async () => {
    const { steps, photos, opened } = stages();
    const first = photos.ready();
    expect(photos.ready()).toBe(first);
    await new Promise((resolve) => setImmediate(resolve));
    expect(steps).toEqual(["watch"]);
    opened();
    await first;
    expect(steps).toEqual(["watch", "add"]);
  });

  it("tells every part that chooses a photo when Photos never opened, and adds nothing", async () => {
    const steps: string[] = [];
    const photos = devicePhotos(
      async () => {
        throw new Error("Photos had not opened");
      },
      async () => {
        steps.push("add");
      },
    );
    photos.watched().catch(() => {});
    await expect(photos.ready()).rejects.toThrow("Photos had not opened");
    await expect(photos.ready()).rejects.toThrow("Photos had not opened");
    expect(steps).toEqual([]);
  });

  it("waits and adds again for a device that started again", async () => {
    const { steps, photos, opened } = stages();
    const before = photos.watched();
    opened();
    await photos.ready();
    photos.restarted();
    const after = photos.watched();
    expect(after).not.toBe(before);
    opened();
    await photos.ready();
    expect(steps).toEqual(["watch", "add", "watch", "add"]);
  });
});

describe("the native test's outer deadline", () => {
  // INF-5387's plan, piece 1: an ordinary test's allowance is its part's deadline, in whole seconds.
  it("gives ordinary tests their part's deadline, leaves graded allowances to Xcode, and collects no diagnostics", () => {
    expect(phoneExecutionArguments(false, 960_611 / 1000)).toEqual([
      "-test-timeouts-enabled",
      "YES",
      "-collect-test-diagnostics",
      "never",
      "-default-test-execution-time-allowance",
      "961",
      "-maximum-test-execution-time-allowance",
      "961",
    ]);
    expect(phoneExecutionArguments(true, 960_611 / 1000)).toEqual([
      "-test-timeouts-enabled",
      "YES",
      "-collect-test-diagnostics",
      "never",
    ]);
  });
});

// INF-12060: once every test a part selected has ended, its xcodebuild has a minute more (`PHONE_WRAP_UP_BUDGET_MS`).
// The first log is the iPhone panels-files part whose simulator froze in run 48717586309: after its failure xcodebuild
// printed its own lines and then nothing for eight minutes. The second is the iPhone cards-swipe part failing on purpose
// in run 48669516378, whose test program xcodebuild started again before it ended 6.1 seconds after the failure. Each
// keeps the lines from its selection's start to the last steps before the failure, then everything after; the CI
// checkout's folder is cut from the failure lines, and lines naming other CI folders are left out.
describe("the end of a part's selected tests", () => {
  const frozen = readFileSync(
    "tests/fixtures/phone-test-plan/panels-files-frozen-xcodebuild.log",
    "utf8",
  ).split("\n");
  const failed = readFileSync(
    "tests/fixtures/phone-test-plan/cards-swipe-failed-xcodebuild.log",
    "utf8",
  ).split("\n");
  const panels = "-[InfinitaryUITests.PhoneJourney testPanelFiles]";
  const swipe = "-[InfinitaryUITests.PhoneJourney testCardsSwipeToDecide]";
  // The index of the line on which `ended` settled, or -1 when it never did.
  const endsAt = async (lines: readonly string[], cases: readonly string[]) => {
    const listener = phoneCasesEnded(cases);
    let ended = false;
    void listener.ended.then(() => {
      ended = true;
    });
    for (const [at, line] of lines.entries()) {
      listener.receive(line);
      await Promise.resolve();
      if (ended) return at;
    }
    return -1;
  };

  it("names each case a selection of test methods runs, and none for a class or for every test a part skips", () => {
    expect(phoneSelectedCases(phoneTestSelection("panels-files"))).toEqual([panels]);
    expect(
      phoneSelectedCases(
        phoneTestSelection(
          "rest",
          ["InfinitaryUITests/PhoneJourney/testCharacterAndPastChoices"],
          undefined,
          ["InfinitaryUITests/PhoneWaitsTests/testMissingWorkReachesItsFailureDeadline"],
        ),
      ),
    ).toEqual([
      "-[InfinitaryUITests.PhoneJourney testCharacterAndPastChoices]",
      "-[InfinitaryUITests.PhoneWaitsTests testMissingWorkReachesItsFailureDeadline]",
    ]);
    expect(phoneSelectedCases(phoneTestSelection("weak-link"))).toBeUndefined();
    expect(phoneSelectedCases(phoneTestSelection("rest"))).toBeUndefined();
    expect(phoneSelectedCases(partSelection("rest", "waits"))).toBeUndefined();
  });

  it("ends on the failure line of a part whose simulator froze, and of one whose test program started again", async () => {
    expect(await endsAt(frozen, [panels])).toBe(
      frozen.indexOf(`Test Case '${panels}' failed (188.960 seconds).`),
    );
    const end = failed.indexOf(`Test Case '${swipe}' failed (196.826 seconds).`);
    expect(await endsAt(failed, [swipe])).toBe(end);
    expect(end).toBeLessThan(
      failed.indexOf(
        "Restarting after unexpected exit, crash, or test timeout; summary will include totals from previous launches.",
      ),
    );
    // Another part's log never ends this one's test.
    expect(await endsAt(failed, [panels])).toBe(-1);
  });

  // Formal verification, a bounded check of the rule "a part's wrap-up deadline never starts while a test it selected is
  // still running, whatever order xcodebuild's lines come in": every order of every choice of the lines below, two
  // selected tests' starts, failure messages and ends among them, 109,601 sequences, each fed to the listener line by
  // line.
  it("never ends while a selected test is still running, whatever order xcodebuild's lines come in", async () => {
    const line = (lines: readonly string[], pattern: RegExp) =>
      lines.find((each) => pattern.test(each))!;
    const panelsEnd = line(frozen, /^Test Case '.+' failed/);
    const swipeEnd = line(failed, /^Test Case '.+' failed/);
    const pool = [
      line(frozen, /^Test Case '.+' started\.$/),
      line(frozen, /: error: -\[/),
      panelsEnd,
      line(failed, /^Test Case '.+' started\.$/),
      swipeEnd,
      line(failed, /^Restarting after unexpected exit/),
      line(failed, /^Test Suite 'Selected tests' passed/),
      // A test the part did not select, as the iPhone's join-read part printed its end.
      "Test Case '-[InfinitaryUITests.PhoneJourney testJoinAndRead]' passed (93.243 seconds).",
    ];
    expect(new Set(pool).size).toBe(8);
    let sequences = 0;
    const each = async (order: readonly string[]): Promise<void> => {
      sequences++;
      const expected =
        order.includes(panelsEnd) && order.includes(swipeEnd)
          ? Math.max(order.indexOf(panelsEnd), order.indexOf(swipeEnd))
          : -1;
      const at = await endsAt(order, [panels, swipe]);
      if (at !== expected) expect({ order, at }).toEqual({ order, at: expected });
      for (const next of pool) if (!order.includes(next)) await each([...order, next]);
    };
    await each([]);
    expect(sequences).toBe(109_601);
  });
});

// INF-1083: the native clock proof is not a grading of unrelated UI recovery latency.
describe("the native clock proof selection", () => {
  it("selects only the existing native clock class on request, leaving ordinary parts unchanged", () => {
    expect(partSelection("rest", "waits")).toEqual([
      "-only-testing:InfinitaryUITests/PhoneWaitsTests",
    ]);
    // INF-4326: a part on the Mac is no target of the app's build, so the rest part skips only the device parts. It
    // skips the App Store pictures' store test too, which only the sample part's pass at the store's sizes runs.
    const rest = partSelection("rest");
    expect(rest).toHaveLength(
      PHONE_PARTS.filter((part) => !partOnMac(part.name)).length - 1 + PHONE_TOOL_TESTS.length + 1,
    );
    expect(rest).toContain(`-skip-testing:${PHONE_STORE_TEST}`);
    expect(() => partSelection("cards-form", "waits")).toThrow(
      "Native wait-clock and tool tests belong to the rest part",
    );
  });
});

// The rest part skips the phone check's own tool tests, so a pass of it runs a tool test whose own code changed only by
// name (`tools`), beside whatever else the pass selects.
describe("an edited tool test in a pass of the rest part", () => {
  const holding = everyTest.filter((test) => test.startsWith("InfinitaryUITests/PhoneWaitsTests/"));
  const [edited] = holding;
  const restRuns = (test: string) => chosen(partSelection("rest"), test);
  it("runs the tool class that holds it beside the part's own tests, and skips every other tool test", () => {
    expect(holding.length).toBeGreaterThan(1);
    expect(restRuns(edited!)).toBe(false);
    const selection = phoneTestSelection("rest", [], undefined, [edited!]);
    for (const test of everyTest)
      expect(chosen(selection, test), test).toBe(restRuns(test) || holding.includes(test));
    // A further round that names its tests runs them and the edited tool test, and nothing else.
    const named = ["InfinitaryUITests/PhoneJourney/testCharacterAndPastChoices"];
    const further = phoneTestSelection("rest", named, undefined, [edited!]);
    expect(everyTest.filter((test) => chosen(further, test))).toEqual(
      everyTest.filter((test) => test === named[0] || test === edited),
    );
    expect(() => partSelection("cards-form", undefined, [edited!])).toThrow(
      "The cards-form part runs no tool tests; the rest part does",
    );
    expect(() => partSelection("rest", undefined, named)).toThrow(
      `${named[0]} is not a test of the phone check's own tools`,
    );
  });
  it("is in every pass of the rest part, and the gate reads it from a dealt plan", () => {
    const passes = phonePasses(["iphone", "ipad"], {
      parts: ["rest"],
      repeats: ["rest"],
      toolTests: { rest: [edited!] },
    });
    expect(passes.map(({ device, round, tools }) => `${device} ${round} ${tools}`)).toEqual([
      `ipad 1 ${edited}`,
      `iphone 1 ${edited}`,
      `iphone 2 ${edited}`,
      `iphone 3 ${edited}`,
    ]);
    expect(readPhonePlan(JSON.stringify(passes))).toEqual(passes);
    expect(() =>
      readPhonePlan(
        JSON.stringify([{ device: "iphone", part: "talk-tasks", round: 1, tools: [edited] }]),
      ),
    ).toThrow("The talk-tasks part runs no tool tests; the rest part does");
    expect(() =>
      readPhonePlan(JSON.stringify([{ device: "iphone", part: "rest", round: 1, tools: [7] }])),
    ).toThrow(/tests are identifiers/);
  });
  it("fails a pass whose own test started but whose edited tool test never did", () => {
    // The iPhone's join-read part in the 0.8.0 phone release check, as its log printed it.
    const joinRead = readFileSync(
      "tests/fixtures/phone-test-plan/join-read-xcodebuild.log",
      "utf8",
    );
    const [, suite, method] = edited!.split("/");
    expect(phoneTestsStarted("join-read", joinRead)).toBe(true);
    expect(phoneTestsStarted("join-read", joinRead, [], [edited!])).toBe(false);
    const started = `${joinRead}\nTest Case '-[InfinitaryUITests.${suite} ${method}]' started.\n`;
    expect(phoneTestsStarted("join-read", started, [], [edited!])).toBe(true);
  });
});

// INF-1541 piece 1 (the captain's choice "The test code skips Apple's animation wait and checks each target itself"):
// the gate fails a journey part whose log never says it skipped XCTest's animation wait, and counts every animation
// wait XCTest still ran out. The first lines are INF-1538's stalled iPhone talk part, as its log printed them.
const stalled = `    t =    68.22s Setting device orientation to Landscape Left
    t =    68.22s     Device orientation changed to Landscape Left
    t =    68.30s     Interface orientation changed to Landscape Right
    t =    68.30s     Wait for com.getinfinitary.infinitary to idle
    t =   128.32s App animations complete notification not received, will attempt to continue.
    t =   128.32s Open com.getinfinitary.infinitary
    t =   128.33s     Activate com.getinfinitary.infinitary
    t =   128.34s         Wait for com.getinfinitary.infinitary to idle
    t =   188.38s App animations complete notification not received, will attempt to continue.
    t =   188.39s Checking existence of \`"message-box" TextField\``;
// Piece 1's own iPhone join part, as its log printed the start of the journey.
const skipped = `    t =     0.13s Set Up
Phone animation wait skipped: -[XCUIApplicationProcess waitForQuiescenceIncludingAnimationsIdle:usingActivity:isPreEvent:]
    t =     0.13s Setting device orientation to Portrait
    t =     0.13s     Device orientation changed to Portrait
    t =     0.15s     Wait for com.apple.springboard to idle`;

describe("a part's animation waits", () => {
  it("counts each animation wait XCTest ran out, and a part that never skipped the wait", () => {
    expect(phoneAnimationWaits(stalled)).toEqual({ skipped: false, missed: 2 });
  });

  it("reads the hook's own line as a part that skipped the wait", () => {
    expect(phoneAnimationWaits(skipped)).toEqual({ skipped: true, missed: 0 });
  });
});

// INF-2582 direction A (the captain's "A: wait once and trim the soak" and "iPhone only; iPad waits
// for the release check") and INF-2732 (the captain's "run each edited phone part three times on the
// iPhone and once on the iPad"): one gate runs every pass on the devices it started, so a request
// waits for a phone Mac once. The selection is the shape the chooser gives a change that edits the
// talk-tasks test and reaches join-read and rest.
describe("every pass in one gate", () => {
  const selection = {
    parts: ["talk-tasks"],
    iphoneOnly: ["join-read", "rest"],
    repeats: ["talk-tasks"],
  };
  it("runs reached parts on the iPhone alone and edited parts three times on the iPhone and once on the iPad", () => {
    const jobs = phonePasses(["iphone", "ipad"], selection);
    const label = ({ device, part, round }: { device: string; part: string; round: number }) =>
      `${device} ${part} ${round}`;
    expect(jobs.map(label)).toEqual([
      "ipad talk-tasks 1",
      "iphone join-read 1",
      "iphone talk-tasks 1",
      "iphone rest 1",
      "iphone talk-tasks 2",
      "iphone talk-tasks 3",
    ]);
    // A gate of every part on both devices, as the release runs, has one pass and leaves no device out:
    // each device's lane runs every part its rows name once, in the parts' own order.
    const every = phonePasses(["iphone", "ipad"], { parts: PHONE_PARTS.map(({ name }) => name) });
    for (const device of ["ipad", "iphone"] as const)
      expect(every.filter((job) => job.device === device)).toEqual(
        phoneJobs([device]).map((job) => ({ ...job, round: 1 })),
      );
    expect(every).toHaveLength(phoneJobs(["iphone", "ipad"]).length);
    expect(() => phonePasses(["iphone"], { repeats: ["talk"] })).toThrow(/No phone journey part/);
  });
  it("starts a device's later passes after its ordinary pass, and none after a failure", async () => {
    const jobs = phonePasses(["iphone", "ipad"], selection);
    const lane = (fail?: string) => {
      const started: string[] = [];
      return {
        started,
        run: () =>
          runDeviceLanes(
            jobs,
            1,
            {
              open: async (device) => device,
              run: async (job) => {
                const name = `${job.device} ${job.part} ${job.round}`;
                started.push(name);
                return { failed: name === fail };
              },
              close: async () => {},
            },
            ({ failed }) => failed,
          ),
      };
    };
    const passing = lane();
    await passing.run();
    expect(passing.started).toEqual(jobs.map((job) => `${job.device} ${job.part} ${job.round}`));
    const failing = lane("iphone talk-tasks 2");
    const outcomes = await failing.run();
    expect(failing.started).toEqual([
      "ipad talk-tasks 1",
      "iphone join-read 1",
      "iphone talk-tasks 1",
      "iphone rest 1",
      "iphone talk-tasks 2",
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(5);
  });
});

// INF-827: a full gate keeps each part's minutes on each device as part-times.json, which phone.yml
// uploads in each device's phone logs (docs/testing.md, "Actions artifact retention"); since INF-2582 the
// release check runs a full gate of one device on each phone Mac. INF-3243: a shadowed flag kept every
// gate from writing it. The plan is the one scripts/test-phone.ts builds for a gate that names no part,
// run through the gate's own lanes on a stand-in device that times each pass as the gate does.
// INF-5387's plan, piece 2 (the captain's "how can we make them last <30m at max"): a manual request's passes are
// dealt into jobs of at most the job budget's recorded minutes, each on its own phone Mac, read by the gate from its
// plan. The times are the recorded part times the chooser deals by. INF-5546: a job counts a start for each device past
// its first, since a phone Mac with one simulator starts a device only after the last one's parts.
describe("dealing a request's passes into jobs", () => {
  const recorded = JSON.parse(readFileSync(PHONE_PART_TIMES, "utf8")) as PhonePassTimes;
  const load = (passes: readonly PhoneJob[], times = recorded) =>
    passes.reduce((sum, pass) => sum + phonePassMs(pass, times), 0);
  const every = phonePasses([...PHONE_DEVICES], { parts: PHONE_PARTS.map(({ name }) => name) });
  it("deals every pass once into as few jobs of the budget as its recorded time needs, each in plan order", () => {
    const jobs = dealPhonePasses(every, recorded);
    expect(PHONE_JOB_BUDGET_MS).toBe(20 * 60_000);
    expect(
      jobs
        .flatMap((job) => job.passes)
        .map(phonePassName)
        .sort(),
    ).toEqual(every.map(phonePassName).sort());
    for (const job of jobs) {
      expect(phoneJobMs(job.passes, recorded)).toBeLessThanOrEqual(PHONE_JOB_BUDGET_MS);
      expect(job.passes).toEqual(every.filter((pass) => job.passes.includes(pass)));
    }
    // As few jobs as the budget needs: no two of them would fit in one job, their device starts counted.
    for (const [at, job] of jobs.entries())
      for (const other of jobs.slice(at + 1))
        expect(phoneJobMs([...job.passes, ...other.passes], recorded)).toBeGreaterThan(
          PHONE_JOB_BUDGET_MS,
        );
    expect(jobs.map((job) => job.number)).toEqual(jobs.map((_, index) => index + 1));
  });
  it("counts a start for each device past a job's first, and deals apart passes that would overrun with it", () => {
    // Run 44868828667's second job: four iPad parts and an iPhone part, dealt together, ran past the gate step's
    // 21 minutes on a phone Mac with one simulator, which started the iPhone only after the iPad's parts ended.
    const passes = [
      ...phonePasses(["ipad"], { parts: ["join-read", "settings-pages", "talk-compose", "rest"] }),
      ...phonePasses(["iphone"], { parts: ["cards-revise"] }),
    ];
    expect(phoneJobMs(passes, recorded)).toBe(load(passes) + PHONE_DEVICE_START_MS);
    // With room for exactly their recorded times, the iPhone's start leaves them too long for one job.
    const jobs = dealPhonePasses(passes, recorded, load(passes));
    expect(jobs).toHaveLength(2);
    for (const job of jobs)
      expect(phoneJobMs(job.passes, recorded)).toBeLessThanOrEqual(load(passes));
  });
  it("puts the Mac part in the first job, beside the package tests whose build it reuses", () => {
    const jobs = dealPhonePasses(every, recorded);
    expect(jobs[0]!.passes.some((pass) => partOnMac(pass.part))).toBe(true);
    expect(jobs.slice(1).some((job) => job.passes.some((pass) => partOnMac(pass.part)))).toBe(
      false,
    );
  });
  it("runs a pass longer than the budget in a job of its own, and keeps every other job inside it", () => {
    // A part recorded well past the budget beside ten short ones: the long pass runs alone, the short ones fill as
    // few jobs as the budget needs, and none of those passes it.
    const [long, ...short] = PHONE_PARTS.filter(({ name }) => !partOnMac(name))
      .slice(0, 11)
      .map(({ name }) => name);
    const times: PhonePassTimes = {
      [long!]: { iphone: 25 * 60_000 },
      ...Object.fromEntries(short.map((part) => [part, { iphone: 2 * 60_000 }])),
    };
    const passes = phonePasses(["iphone"], { parts: [long!, ...short] });
    const jobs = dealPhonePasses(passes, times);
    const alone = jobs.find((job) => job.passes.some((pass) => pass.part === long))!;
    expect(alone.passes.map((pass) => pass.part)).toEqual([long]);
    const others = jobs.filter((job) => job !== alone);
    for (const job of others)
      expect(phoneJobMs(job.passes, times)).toBeLessThanOrEqual(PHONE_JOB_BUDGET_MS);
    expect(others).toHaveLength(
      Math.ceil(
        load(
          passes.filter((pass) => pass.part !== long),
          times,
        ) / PHONE_JOB_BUDGET_MS,
      ),
    );
  });
  it("keeps a device's passes together when the balance allows", () => {
    // Four parts on both devices, each as long on the iPad as on the iPhone: two jobs of one device each balance.
    const parts = ["join-read", "talk-tasks", "address", "rest"];
    const times = Object.fromEntries(
      parts.map((part) => [
        part,
        { ipad: recorded[part]!.iphone!, iphone: recorded[part]!.iphone! },
      ]),
    );
    const passes = phonePasses(["ipad", "iphone"], { parts });
    const jobs = dealPhonePasses(passes, times, load(passes, times) / 2);
    expect(jobs.map((job) => [...new Set(job.passes.map((pass) => pass.device))])).toEqual([
      ["ipad"],
      ["iphone"],
    ]);
  });
  it("counts a pass of a part with no recorded time as the median recorded part", () => {
    const { rest: _rest, ...unrecorded } = recorded;
    const rest = { device: "iphone" as const, part: "rest", round: 1 };
    expect(phonePassMs(rest, unrecorded)).toBe(
      recordedPartMs("rest", partTimes(JSON.stringify(unrecorded))),
    );
    expect(phonePassMs(rest, unrecorded)).toBeGreaterThan(0);
  });
  it("hands the gate exactly a dealt job's passes, and refuses any plan the dealing cannot make", () => {
    for (const job of dealPhonePasses(every, recorded))
      expect(readPhonePlan(JSON.stringify(job.passes))).toEqual(job.passes);
    const further = phonePasses(["iphone"], {
      parts: ["rest"],
      repeats: ["talk-tasks"],
      repeatTests: { "talk-tasks": ["InfinitaryUITests/PhoneJourney/testTasksAndSteer"] },
    });
    expect(readPhonePlan(JSON.stringify(further))).toEqual(further);
    for (const [plan, refusal] of [
      [[], /at least one/],
      [[{ device: "watch", part: "rest", round: 1 }], /names a device and a part/],
      [[{ device: "ipad", part: "fold", round: 1 }], /does not run on the ipad/],
      [[{ device: "ipad", part: "rest", round: 2 }], /has no round 2/],
      [[{ device: "iphone", part: "rest", round: 4 }], /has no round 4/],
      [[{ device: "iphone", part: "rest", round: 1, tests: [7] }], /tests are identifiers/],
      [
        [
          { device: "iphone", part: "rest", round: 1 },
          { device: "iphone", part: "rest", round: 1 },
        ],
        /iphone rest twice/,
      ],
    ] as const)
      expect(() => readPhonePlan(JSON.stringify(plan))).toThrow(refusal);
  });
});

describe("a gate's end", () => {
  const everyPart = PHONE_PARTS.map(({ name }) => name);
  const gate = async (jobs: PhoneJob[], fails?: string, stopEarly = false) =>
    runDeviceLanes<PhoneJob, PhoneDevice, PhonePassEnd>(
      jobs,
      2,
      {
        open: async (device) => device,
        run: async (job) => {
          const began = performance.now();
          await Promise.resolve();
          const outcome = phonePassName(job) === fails ? "failed" : "passed";
          return { outcome, ms: performance.now() - began };
        },
        close: async () => {},
      },
      stopEarly ? ({ outcome }) => outcome === "failed" : undefined,
    );
  const kept = (evidence: string) => join(evidence, "part-times.json");

  it("writes every part's minutes on each device of a full gate, and still writes them when a part fails", async () => {
    for (const devices of [["iphone"], ["ipad"], ["ipad", "iphone"]] satisfies PhoneDevice[][]) {
      const jobs = phonePasses(devices, { parts: everyPart });
      const ends = await gate(jobs);
      const evidence = scratchDir("infinitary-phone-gate-end-");
      endPhoneGate(jobs, ends, evidence);
      const times = JSON.parse(readFileSync(kept(evidence), "utf8"));
      const parts = everyPart.filter((part) =>
        devices.some((device) => partDevices(part).includes(device)),
      );
      expect(Object.keys(times).sort()).toEqual([...parts].sort());
      for (const [index, { device, part }] of jobs.entries())
        expect(times[part][device]).toBe(ends[index]?.ms);
      for (const part of parts)
        expect(Object.keys(times[part]).sort()).toEqual(
          devices.filter((device) => partDevices(part).includes(device)).sort(),
        );
    }
    // The release check keeps discovering after a failed part, so its gate ran every part to its end.
    const jobs = phonePasses(["ipad"], { parts: everyPart });
    const failing = jobs.map(phonePassName).at(-1);
    const ends = await gate(jobs, failing);
    const evidence = scratchDir("infinitary-phone-gate-end-");
    expect(() => endPhoneGate(jobs, ends, evidence)).toThrow(
      `The phone gate failed: ${failing}; see its results in ${evidence}`,
    );
    expect(Object.keys(JSON.parse(readFileSync(kept(evidence), "utf8"))).sort()).toEqual(
      [...devicePartNames("ipad")].sort(),
    );
  });

  it("writes none for a gate of named parts, or one that stopped at its first failed part", async () => {
    const named = phonePasses(["iphone"], { parts: everyPart.slice(1) });
    const namedEvidence = scratchDir("infinitary-phone-gate-end-");
    endPhoneGate(named, await gate(named), namedEvidence);
    expect(existsSync(kept(namedEvidence))).toBe(false);
    const jobs = phonePasses(["iphone"], { parts: everyPart });
    const [first, ...rest] = jobs.map(phonePassName);
    const ends = await gate(jobs, first, true);
    const evidence = scratchDir("infinitary-phone-gate-end-");
    expect(() => endPhoneGate(jobs, ends, evidence)).toThrow(
      `The phone gate failed: ${first}; it never started ${rest.join(", ")}; see its results in ${evidence}`,
    );
    expect(existsSync(kept(evidence))).toBe(false);
  });

  // INF-7175: the phone release's check of every part is dealt into jobs that each run only some parts (INF-7079's
  // fix 5), so no job's gate writes part-times.json; each gate keeps its passes' own minutes, and the join gives back
  // the record its one job wrote. The minutes are the recorded part times the chooser deals by.
  const recorded = JSON.parse(readFileSync(PHONE_PART_TIMES, "utf8")) as PhonePassTimes;
  const keptTimes = (evidence: string) =>
    JSON.parse(readFileSync(join(evidence, PHONE_PASS_TIMES), "utf8")) as PhonePassTimes;

  it("keeps the minutes of each ordinary pass that ran to its end, in a gate that ran only some parts", () => {
    const [passed, failed, stopped, unstarted] = [
      "join-read",
      "join-activity",
      "join-away",
      "talk-tasks",
    ] as const;
    const jobs = phonePasses(["iphone"], {
      parts: [passed, failed, stopped, unstarted],
      repeats: [passed],
    });
    const ms = (part: string) => recorded[part]!.iphone!;
    const ends = jobs.map((job): PhonePassEnd | undefined =>
      job.part === unstarted
        ? undefined
        : {
            outcome: job.part === failed ? "failed" : job.part === stopped ? "stopped" : "passed",
            // A later round of the passed part takes longer, so its ordinary pass's minutes show.
            ms: ms(job.part) + (job.round - 1) * 60_000,
          },
    );
    const evidence = scratchDir("infinitary-phone-gate-end-");
    expect(() => endPhoneGate(jobs, ends, evidence)).toThrow(
      "The phone gate failed: iphone join-activity;",
    );
    expect(keptTimes(evidence)).toEqual({
      "join-read": { iphone: ms("join-read") },
      "join-activity": { iphone: ms("join-activity") },
    });
    expect(existsSync(kept(evidence))).toBe(false);
  });

  it("joins the times a check's dealt jobs kept into the record one gate of every part writes", () => {
    const every = phonePasses([...PHONE_DEVICES], { parts: everyPart });
    const end = (pass: PhoneJob): PhonePassEnd => ({
      outcome: "passed",
      ms: phonePassMs(pass, recorded),
    });
    const one = scratchDir("infinitary-phone-gate-end-");
    endPhoneGate(every, every.map(end), one);
    const jobs = dealPhonePasses(every, recorded);
    expect(jobs.length).toBeGreaterThan(1);
    const byJob = jobs.map(({ passes }) => {
      const evidence = scratchDir("infinitary-phone-gate-end-");
      endPhoneGate(passes, passes.map(end), evidence);
      return keptTimes(evidence);
    });
    const joined = joinPhonePassTimes(PHONE_DEVICES, byJob);
    expect(joined.missing).toEqual([]);
    // The same file, each part and device in the one gate's order.
    expect(`${JSON.stringify(joined.times, null, 2)}\n`).toBe(
      readFileSync(join(one, "part-times.json"), "utf8"),
    );
    // A job whose times never arrived leaves the record out, naming each of its passes.
    const lost = jobs.at(-1)!.passes;
    const partial = joinPhonePassTimes(PHONE_DEVICES, byJob.slice(0, -1));
    expect(partial.missing.toSorted()).toEqual(lost.map(phonePassName).toSorted());
  });

  // INF-4496's fix 2 (the captain's "Let a passing phone retry clear the failed run it retried, so nobody
  // reruns the whole failed job"): a rerun of the failed job runs only what earlier attempts did not pass.
  it("reruns only the passes an earlier attempt of the run failed, stopped or never started", async () => {
    const record = join(scratchDir("infinitary-phone-passes-"), "phone-passes", "passes.json");
    expect(readPhonePasses(record)).toEqual([]);
    // An edited part's three iPhone passes, as an affected request with edited test code runs them.
    const jobs = phonePasses(["iphone"], { parts: everyPart, repeats: [everyPart[1]!] });
    const failing = phonePassName(jobs[1]!);
    const first = await gate(jobs, failing, true);
    keepPhonePasses(record, readPhonePasses(record), jobs, first);
    const left = phonePassesLeft(jobs, readPhonePasses(record));
    const notPassed = jobs.filter((_, index) => first[index]?.outcome !== "passed");
    expect(left).toEqual(notPassed);
    expect(left.map(phonePassName)).toContain(failing);
    expect(left.length).toBeLessThan(jobs.length);
    // The rerun passes what was left: the run has now passed every pass, and a further rerun runs none.
    const second = await gate(left);
    keepPhonePasses(record, readPhonePasses(record), left, second);
    expect(readPhonePasses(record).sort()).toEqual(jobs.map(phonePassName).sort());
    expect(phonePassesLeft(jobs, readPhonePasses(record))).toEqual([]);
  });
});

// INF-4326 (INF-4241's guard, the captain's "a guard that counts screen reads and launches per part, never seconds"):
// each pass counts its work from XCTest's own activity lines, and every gate names a part past its recorded amount in
// scripts/phone-work.json. The log is the iPhone's relaunch-first part in phone run 43667234857, one pair: the fresh
// launch, then the dark and the light relaunch (a part main has since dropped; the log is still XCTest's own lines),
// with the app's identifier changed to the one the app has since its move to the company's Apple team.
describe("a part's work", () => {
  const log = readFileSync("tests/fixtures/phone-test-plan/relaunch-first-xcodebuild.log", "utf8");
  const lines = log.split("\n");
  it("counts each top-level look into the screen and each launch, never the looks inside a tap", () => {
    const work = phoneWork(log);
    expect(work.launches).toBe(3);
    expect(work.reads).toBeGreaterThan(0);
    // One find the test asked for less is one read less.
    const find = lines.findIndex((line) => /^ {4}t = +[\d.]+s Find the /.test(line));
    expect(phoneWork(lines.filter((_, at) => at !== find).join("\n")).reads).toBe(work.reads - 1);
    // A tap's own find, inside its action, is the tap's.
    const inTap = lines.findIndex((line) => /^ {4}t = +[\d.]+s {5}Find the /.test(line));
    expect(inTap).toBeGreaterThan(-1);
    expect(phoneWork(lines.filter((_, at) => at !== inTap).join("\n")).reads).toBe(work.reads);
    // Seconds are never read: the same work at another pace counts the same.
    expect(phoneWork(log.replace(/t = +[\d.]+s/g, "t =    99.99s"))).toEqual(work);
  });
  // A launch is the tested app's own: a log of an app under another identifier counts none.
  it("counts the launches of the app the Xcode project builds", () => {
    const project = readFileSync(
      "ios/Infinitary/Infinitary.xcodeproj/project.pbxproj",
      "utf8",
    ).split("\n");
    const app = project
      .filter((line) => line.includes("INFOPLIST_FILE = Info.plist;"))
      .map((line) => /PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/.exec(line)?.[1]);
    expect(app.length).toBeGreaterThan(0);
    expect(new Set(app)).toEqual(new Set([PHONE_APP]));
    expect(phoneWork(log.replaceAll(PHONE_APP, "com.example.other")).launches).toBe(0);
  });
  it("names each pass past its recorded amount or with none, and nothing for a pass with no work read", () => {
    const work = phoneWork(log);
    const jobs = phonePasses(["iphone"], {
      parts: ["talk-tasks", "join-read", "weak-link"],
      repeats: ["talk-tasks"],
    });
    const ends = jobs.map(
      (job): PhonePassEnd => ({
        outcome: "passed",
        ms: 1,
        ...(job.part === "weak-link"
          ? {}
          : { work: job.round === 3 ? { ...work, reads: work.reads + 1 } : work }),
      }),
    );
    const record = { "talk-tasks": { iphone: work } };
    expect(phoneWorkPast(jobs, ends, record)).toEqual([
      `iphone join-read made ${work.reads} screen reads and ${work.launches} app launches, and has no recorded amount`,
      `iphone talk-tasks round 3 made ${work.reads + 1} screen reads and ${work.launches} app launches, past its recorded ${work.reads} and ${work.launches}`,
    ]);
    const launched = ends.map((end) =>
      end.work ? { ...end, work: { ...end.work, reads: 0, launches: work.launches + 1 } } : end,
    );
    expect(
      phoneWorkPast(jobs, launched, { ...record, "join-read": { iphone: work } }),
    ).toHaveLength(4);
  });
  it("has a recorded amount for every part on each device it runs on, except the parts on the Mac", () => {
    const record = JSON.parse(readFileSync("scripts/phone-work.json", "utf8"));
    for (const part of onDevices) {
      expect(Object.keys(record[part.name] ?? {}).sort(), part.name).toEqual(
        [...partDevices(part.name)].sort(),
      );
      for (const device of partDevices(part.name))
        expect(record[part.name][device], `${part.name} on the ${device}`).toEqual({
          reads: expect.any(Number),
          launches: expect.any(Number),
        });
    }
    expect(Object.keys(record).sort()).toEqual(onDevices.map((part) => part.name).sort());
  });
});

// Approved phone-check cut 2: a changed test repeats, not every test in its suite.
it("repeats exact tests on iPhone and requires each selected test to have started", () => {
  const output = readFileSync("tests/fixtures/phone-test-plan/weak-link-swift-test.log", "utf8");
  const started = [...output.matchAll(/Test Case '-\[(\w+)\.(\w+) (test\w+)\]' started\./g)].map(
    (match) => `${match[1]}/${match[2]}/${match[3]}`,
  );
  expect(started.length).toBeGreaterThan(1);
  const tests = started.slice(0, 1);
  const jobs = phonePasses(["iphone", "ipad"], {
    parts: ["weak-link"],
    repeats: ["weak-link"],
    repeatTests: { "weak-link": tests },
  });
  // The screenless weak-link suite runs on the iPhone alone (INF-4241 piece 6).
  expect(jobs.filter(({ round }) => round === 1)).toEqual([
    { part: "weak-link", device: "iphone", round: 1 },
  ]);
  expect(jobs.filter(({ round }) => round > 1)).toEqual(
    [2, 3].map((round) => ({ part: "weak-link", device: "iphone", round, tests })),
  );
  expect(phoneTestSelection("weak-link", tests)).toEqual(
    tests.map((test) => `-only-testing:${test}`),
  );
  // INF-4326: on the Mac, swift test runs exactly the selected test of the weak link class.
  const [, filter] = macTestFilter("weak-link", tests);
  expect(started.filter((test) => new RegExp(filter!).test(test.replace("/", ".")))).toEqual(tests);
  expect(() => macTestFilter("cards-form")).toThrow(/runs on a device/);
  expect(() => phoneTestSelection("cards-form", tests)).toThrow(/does not own/);
  expect(phoneTestsStarted("weak-link", output, tests)).toBe(true);
  expect(
    phoneTestsStarted(
      "weak-link",
      output.replaceAll(tests[0]!.split("/").at(-1)!, "notTheSelectedTest"),
      tests,
    ),
  ).toBe(false);
  expect(phoneSelectionRunsJourney("rest", tests)).toBe(false);
  expect(phoneSelectionRunsJourney("rest")).toBe(true);
});
