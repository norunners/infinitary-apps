import { describe, expect, it } from "vitest";
import {
  linuxProcess,
  ProcessAttribution,
  processesFromPs,
  processResources,
} from "./processResources";
import { ProcessRoots } from "./processRoots";

// INF-1621 piece 1: metadata fields from this Mac's ps reading, not %CPU or arguments.
const PS = `    1     0     1   2:01.03  23008 Tue Oct 27 11:03:29 2026
  118     1   118   1:17.87  45040 Tue Oct 27 11:03:36 2026
  119     1   119   0:01.46   6320 Tue Oct 27 11:03:36 2026
`;

describe("accepted load plan: explicit task process shares", () => {
  it("reads cumulative time and resident bytes, and refuses a malformed table", () => {
    const rows = processesFromPs(PS);
    expect(rows?.[0]?.cpuMs).toBe(121030);
    expect(rows?.[1]?.residentBytes).toBe(45040 * 1024);
    expect(processesFromPs(`${PS}truncated row`)).toBeNull();
    expect(processesFromPs(PS.replace("2:01.03", "1-02:01:03"))?.[0]?.cpuMs).toBe(
      (86400 + 2 * 3600 + 63) * 1000,
    );
  });

  // INF-2228: a retained zombie PID is not evidence of a living payload launch.
  it("keeps birth identity separate from a recorded exited process state", () => {
    // Disposable fork retained with waitid(WNOWAIT), captured by this Mac's ps.
    const row = processesFromPs("81662 81648 81644 0:00.00 0 Sun Nov 1 19:09:50 2026 Z")?.[0];
    expect(row).toMatchObject({ pid: 81662, started: "Sun Nov 1 19:09:50 2026", exited: true });
    expect(processesFromPs(PS)?.every((process) => process.exited === undefined)).toBe(true);
  });

  it("attributes each process once, with explicit nested roots overriding an ancestor", () => {
    const rows = processesFromPs(PS)!;
    const attribution = new ProcessAttribution();
    const owners = attribution.owners(
      rows,
      new Map([
        [1, "outer"],
        [118, "inner"],
      ]),
    );
    const facts = processResources(rows, rows, owners, 250);
    expect(facts.status).toBe("sampled");
    if (facts.status !== "sampled") throw new Error("Expected measured processes");
    expect(facts.tasks.find((task) => task.taskId === "inner")).toEqual({
      taskId: "inner",
      processCount: 1,
      residentBytes: 45040 * 1024,
      cpuCores: 0,
    });
    expect(
      facts.tasks.reduce((sum, task) => sum + task.processCount, facts.other.processCount),
    ).toBe(rows.length);
    expect(
      facts.tasks.reduce((sum, task) => sum + task.residentBytes, facts.other.residentBytes),
    ).toBe(rows.reduce((sum, row) => sum + row.residentBytes, 0));
  });

  // INF-1621 piece 2: a declared group is not an everlasting claim on its leader's PID.
  it("attributes a registered group without claiming an unrelated process that reuses its leader PID", () => {
    const rows = processesFromPs(PS) ?? [];
    const [launchd, leader, other] = rows;
    if (!launchd || !leader || !other) throw new Error("The recorded process table is incomplete");
    const roots = new ProcessRoots();
    const release = roots.addGroup(leader.group, "declared", leader.started);
    expect(
      new ProcessAttribution().owners(rows, roots.read(), roots.readGroups()).get(leader.pid),
    ).toBe("declared");
    const reusedInOtherGroup = { ...other, pid: leader.pid };
    expect(
      new ProcessAttribution()
        .owners([reusedInOtherGroup], roots.read(), roots.readGroups())
        .has(leader.pid),
    ).toBe(false);
    const reusedGroup = { ...leader, started: launchd.started };
    expect(
      new ProcessAttribution()
        .owners([reusedGroup], roots.read(), roots.readGroups())
        .has(leader.pid),
    ).toBe(false);
    const nested = roots.add(leader.pid, "nested");
    expect(
      new ProcessAttribution().owners(rows, roots.read(), roots.readGroups()).get(leader.pid),
    ).toBe("nested");
    nested();
    release();
    expect(roots.readGroups().size).toBe(0);
  });

  // INF-4072 finding 3: a running task's test programs, left behind when their shell
  // ended, held 59 GB that the memory warning blamed on programs no task owns.
  it("counts a program reparented out of every task tree against the task whose folder it works in", () => {
    // A vitest left running after its shell exited, reparented to launchd, and its worker.
    const rows =
      processesFromPs(`${PS}  4211     1  4211   9:12.40 20480000 Thu Nov 12 16:21:07 2026
  4215  4211  4211  31:02.11 18874368 Thu Nov 12 16:21:08 2026
`) ?? [];
    // The worker's folder is not the task's; its parent's is.
    const folders = new Map([
      [4211, "running-task"],
      [119, "running-task"],
    ]);
    const owners = new ProcessAttribution().owners(
      rows,
      new Map([[118, "shell-task"]]),
      new Map(),
      folders,
    );
    expect(owners.get(4211)).toBe("running-task");
    expect(owners.get(4215)).toBe("running-task");
    // A registered root decides before any folder does.
    const rooted = new ProcessAttribution().owners(
      rows,
      new Map([[119, "rooted"]]),
      new Map(),
      folders,
    );
    expect(rooted.get(119)).toBe("rooted");
    const facts = processResources(rows, rows, owners, 250);
    if (facts.status !== "sampled") throw new Error("Expected measured processes");
    expect(facts.tasks.find((task) => task.taskId === "running-task")?.residentBytes).toBe(
      (20480000 + 18874368 + 6320) * 1024,
    );
    // Without the folder fact the same programs fall to everything else.
    const unread = processResources(
      rows,
      rows,
      new ProcessAttribution().owners(rows, new Map()),
      250,
    );
    if (unread.status !== "sampled") throw new Error("Expected measured processes");
    expect(unread.tasks).toEqual([]);
  });

  it("keeps known orphans but drops ownership on PID reuse and leaves new CPU counters unknown", () => {
    const rows = processesFromPs(PS)!;
    const attribution = new ProcessAttribution();
    attribution.owners(rows, new Map([[1, "task"]]));
    const orphan = rows.slice(1).map((row) => ({ ...row, parent: 0 }));
    expect(attribution.owners(orphan, new Map()).get(118)).toBe("task");
    const reused = orphan.map((row) => ({ ...row, started: "Tue Oct 27 12:03:36 2026" }));
    expect(attribution.owners(reused, new Map()).size).toBe(0);
    // Born seconds before the first reading yet missing from it: its time is not this window's.
    const facts = processResources(
      [],
      rows,
      new Map([[118, "task"]]),
      250,
      Date.parse("Tue Oct 27 11:03:40 2026"),
    );
    if (facts.status !== "sampled") throw new Error("Expected measured processes");
    expect(facts.tasks[0]?.cpuCores).toBeUndefined();
    expect(facts.tasks[0]?.residentBytes).toBe(45040 * 1024);
  });

  // INF-2123, the captain's "why most cards show processor use unavailable": a wait
  // loop's new process keeps the task's figure, counted from that process's start.
  it("counts a process born inside the window, or reborn under its number, from its start", () => {
    const first = processesFromPs(PS)!;
    const firstAt = Date.parse("Tue Oct 27 11:05:00 2026") + 400;
    const later =
      processesFromPs(`${PS.replace("1:17.87", "1:18.37")}  120   118   118   0:00.30   1200 Tue Oct 27 11:05:00 2026
`)!;
    const owners = new Map([
      [118, "task"],
      [120, "task"],
    ]);
    const counted = processResources(first, later, owners, 2000, firstAt);
    if (counted.status !== "sampled") throw new Error("Expected measured processes");
    // 0.50 s from the old process's growth and 0.30 s from the new one's whole life.
    expect(counted.tasks[0]?.cpuCores).toBeCloseTo(0.4);
    const reborn = later.map((row) =>
      row.pid === 119
        ? {
            ...row,
            cpuMs: 200,
            started: "Tue Oct 27 11:05:01 2026",
            bornMs: Date.parse("Tue Oct 27 11:05:01 2026"),
          }
        : row,
    );
    const rebornFacts = processResources(first, reborn, new Map([[119, "reborn"]]), 2000, firstAt);
    if (rebornFacts.status !== "sampled") throw new Error("Expected measured processes");
    expect(rebornFacts.tasks.find((task) => task.taskId === "reborn")?.cpuCores).toBeCloseTo(0.1);
    // With no first reading time, nothing says the process is new to this window.
    const untimed = processResources(first, later, owners, 2000);
    if (untimed.status !== "sampled") throw new Error("Expected measured processes");
    expect(untimed.tasks[0]?.cpuCores).toBeUndefined();
  });
});

/**
 * #740 (INF-10486): Linux reads the table from /proc in one pass instead of
 * starting ps, and its rows keep the meanings ps gave them. Fixture: one
 * Ubuntu 24.04 VM's /proc files (kernel 6.18, 4096-byte pages, 100 ticks a
 * second) and, read the same moment, `ps -o pid,ppid,pgid,time,rss,lstart,stat`:
 *   4170 4168 4168 00:00:00  1272 Mon Dec  7 23:46:57 2026 S
 *   4171 4168 4168 00:00:00   692 Mon Dec  7 23:46:57 2026 T
 *   4173 4168 4168 00:00:01 50136 Mon Dec  7 23:46:57 2026 Sl
 *   4175 4172 4168 00:00:00     0 Mon Dec  7 23:46:57 2026 Z
 * The first is a copy of sleep named "a) b", whose name holds a parenthesis.
 */
describe("a Linux process row from /proc", () => {
  const STAT: Record<number, [string, string]> = {
    4170: [
      "4170 (a) b) S 4168 4168 4168 0 -1 4194304 121 0 0 0 0 0 0 0 20 0 1 0 31750 2330624 297 18446744073709551615 187650893545472 187650893565596 281474797178224 0 0 0 0 6 0 1 0 0 17 7 0 0 0 0 0 187650893675408 187650893676760 187650902495232 281474797182829 281474797182843 281474797182843 281474797182958 0",
      "569 318 297 5 0 85 0",
    ],
    4171: [
      "4171 (bash) T 4168 4168 4168 0 -1 4194368 31 0 0 0 0 0 0 0 20 0 1 0 31750 4136960 131 18446744073709551615 187650471821312 187650473275960 281474580321360 0 0 0 81922 4 65536 1 0 0 17 0 0 0 0 0 0 187650473375392 187650473427856 187651229859840 281474580324232 281474580324253 281474580324253 281474580324330 19",
      "1010 173 112 356 0 107 0",
    ],
    4173: [
      "4173 (MainThread) S 4168 4168 4168 0 -1 4194304 3328 0 0 0 131 0 0 0 20 0 7 0 31750 1166508032 12411 18446744073709551615 4194304 104043789 281474914642816 0 0 0 0 16781312 17922 0 0 0 17 6 0 0 0 0 0 104121536 104405064 436375552 281474914643735 281474914643815 281474914643815 281474914643940 0",
      "284792 12534 10018 24378 0 78619 0",
    ],
    4175: [
      "4175 (sleep) Z 4172 4168 4168 0 -1 4227084 83 0 0 0 0 0 0 0 20 0 1 0 31750 0 0 18446744073709551615 0 0 0 0 0 0 0 6 0 1 0 0 17 5 0 0 0 0 0 0 0 0 0 0 0 0 0",
      "0 0 0 0 0 0 0",
    ],
  };
  // /proc/uptime read 319.51 s at 1796687219890 ms on the wall clock.
  const bootMs = 1796687219890 - 319_510;
  const row = (pid: keyof typeof STAT) => {
    const [stat, statm] = STAT[pid] ?? ["", ""];
    return linuxProcess(pid, stat, statm, 4096, 100, bootMs);
  };

  it("gives ps's parent, group, resident memory and state", () => {
    expect(row(4170)).toMatchObject({ pid: 4170, parent: 4168, group: 4168 });
    expect(row(4170)?.residentBytes).toBe(1272 * 1024);
    expect(row(4171)?.residentBytes).toBe(692 * 1024);
    expect(row(4173)?.residentBytes).toBe(50136 * 1024);
    expect(row(4175)).toMatchObject({ parent: 4172, group: 4168, residentBytes: 0, exited: true });
    expect(row(4171)?.stopped).toBe(true);
    expect(row(4170)?.stopped).toBeUndefined();
    expect(row(4170)?.exited).toBeUndefined();
  });

  it("gives processor time in ticks and the birth ps reads as 23:46:57", () => {
    // 131 user ticks and 0 system ticks at 100 a second; ps rounds it to 00:00:01.
    expect(row(4173)?.cpuMs).toBe(1310);
    expect(row(4170)?.started).toBe("linux:31750");
    // Born 317.50 s after boot.
    expect(row(4170)?.bornMs).toBe(Date.parse("2026-12-07T23:46:57.880Z"));
  });

  it("leaves processor time and birth unknown without the host's clock ticks", () => {
    const [stat, statm] = STAT[4173] ?? ["", ""];
    const untimed = linuxProcess(4173, stat, statm, 4096, undefined, bootMs);
    expect(untimed).toMatchObject({ pid: 4173, started: "linux:31750" });
    expect(untimed?.cpuMs).toBeUndefined();
    expect(untimed?.bornMs).toBeUndefined();
  });
});
