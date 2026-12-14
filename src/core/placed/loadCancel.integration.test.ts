import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { type LoadJournalEntry, LoadLine } from "./loadLine";
import { readProcesses } from "./processResources";

const exec = promisify(execFile);

vi.setConfig({ testTimeout: 35_000 });

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts), with its
// processors fully busy: the lone run starts and every later one waits behind it.
const busy: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};
const stillClock = () => 0;
const bin = resolve(__dirname, "../../../resources/axi-bin");
const launcher = join(bin, "infinitary-load-axi");
let entry: string;
const channels: AxiChannel[] = [];
const lines: LoadLine[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const channel of channels.splice(0)) channel.close();
  for (const line of lines.splice(0)) line.dispose();
});

/** A long program that says it is ready and runs until its input ends. */
const LONG =
  "console.log('ready');process.stdin.resume();process.stdin.on('end',()=>process.exit(0))";

function run(
  shell: TaskShell,
  dir: string,
  argv: string[],
): {
  child: ChildProcessWithoutNullStreams;
  output: () => string;
  errors: () => string;
  ended: Promise<number | null>;
} {
  const child = spawn(
    launcher,
    ["run", "--processors", "4", "--memory-mib", "4096", "--", ...argv],
    { cwd: dir, env: hostEnv(shell.env), stdio: ["pipe", "pipe", "pipe"] },
  );
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk.toString();
  });
  return {
    child,
    output: () => output,
    errors: () => errors,
    ended: once(child, "exit").then(([code]) => code as number | null),
  };
}

/** One load command in the task's shell, as a crewmate runs it. */
async function command(
  shell: TaskShell,
  dir: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await exec(launcher, args, {
      cwd: dir,
      env: hostEnv(shell.env),
      encoding: "utf8",
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

/**
 * INF-10198 finding 2, the captain's pick to build it: crewmates stopped their own heavy runs
 * with pkill on command text and ended other tasks' runs. A task cancels only its own run,
 * the bare command lists each run's id, command and folder, and a wrapper ended by an outside
 * signal says so and whether its program had started.
 * Fixture: real native wrappers, task channel, command processes and supervisor, the recorded
 * Mac reading with its processors busy, and a real pkill.
 * Failure: a cancel reaching another task's run, a cancelled or pkilled run ending silently or
 * with the wrong started state, or a listing showing another task's run or no command and folder.
 */
describe("cancelling a task's own heavy run", () => {
  it("stops only the asking task's runs, waiting or running, and lists each with its command and folder", async () => {
    const dir = scratchDir("infinitary-load-cancel-");
    const folder = realpathSync(dir);
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    lines.push(line);
    line.observe(busy, null);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const owner = channel.grant("owner", { load: line.forTask("owner") });
    const other = channel.grant("other", { load: line.forTask("other") });
    const running = run(owner, dir, [process.execPath, "-e", LONG, "owner-running-mark"]);
    let waiting: ReturnType<typeof run> | undefined;
    try {
      await expect.poll(running.output).toContain("ready");
      waiting = run(other, dir, [process.execPath, "-e", LONG, "other-waiting-mark"]);
      await expect
        .poll(() => line.snapshot().runs.map((run) => [run.taskId, run.state]))
        .toEqual([
          ["owner", "running"],
          ["other", "waiting"],
        ]);
      const [ownerRun, otherRun] = line.snapshot().runs;
      if (!ownerRun?.id || !otherRun?.id) throw new Error("both runs hold a place");

      const listed = await command(other, dir, []);
      expect(listed.code).toBe(0);
      expect(listed.stdout).toContain(
        `commands[1]:\n  - id: ${otherRun.id}\n    state: waiting\n    command: "${process.execPath} -e ${LONG} other-waiting-mark"\n    folder: "${folder}"\n`,
      );
      expect(listed.stdout).not.toContain(ownerRun.id);
      expect(listed.stdout).not.toContain("owner-running-mark");

      const refused = await command(other, dir, ["cancel", ownerRun.id]);
      expect(refused.code).not.toBe(0);
      expect(refused.stdout).toContain(
        `This task has no run ${ownerRun.id} in this computer's line`,
      );
      expect(line.snapshot().runs.map((run) => run.id)).toEqual([ownerRun.id, otherRun.id]);

      const ownerListed = await command(owner, dir, []);
      expect(ownerListed.stdout).toContain(
        `  - id: ${ownerRun.id}\n    state: running\n    command: "${process.execPath} -e ${LONG} owner-running-mark"\n    folder: "${folder}"\n`,
      );

      const stoppedWaiting = await command(other, dir, ["cancel", otherRun.id]);
      expect(stoppedWaiting.code).toBe(0);
      expect(stoppedWaiting.stdout).toContain(
        `cancelled: ${otherRun.id}\nwas: waiting\nsignal: TERM`,
      );
      expect(await waiting.ended).toBe(143);
      expect(waiting.output()).toBe("");
      expect(waiting.errors()).toContain(
        "ended: signal TERM from outside the program ended this run while it waited in line; its program never started\n",
      );

      const stoppedRunning = await command(owner, dir, ["cancel", ownerRun.id]);
      expect(stoppedRunning.code).toBe(0);
      expect(stoppedRunning.stdout).toContain(
        `cancelled: ${ownerRun.id}\nwas: running\nsignal: TERM`,
      );
      expect(await running.ended).toBe(143);
      expect(running.errors()).toContain(
        "ended: signal TERM from outside the program ended this run after its program started\n",
      );
      expect(line.snapshot().runs).toEqual([]);
    } finally {
      running.child.stdin.end();
      waiting?.child.stdin.end();
      channel.close();
      await Promise.all([running.ended, waiting?.ended]);
    }
  });

  it("says a run's program had started when pkill on its command text ends it", async () => {
    const dir = scratchDir("infinitary-load-pkill-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    lines.push(line);
    line.observe(busy, null);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const mark = `pkill-mark-${process.pid}-${Date.now()}`;
    const victim = run(channel.grant("victim", { load: line.forTask("victim") }), dir, [
      process.execPath,
      "-e",
      LONG,
      mark,
    ]);
    try {
      await expect.poll(victim.output).toContain("ready");
      await exec("pkill", ["-TERM", "-f", mark]);
      expect(await victim.ended).toBe(143);
      expect(victim.errors()).toContain(
        "ended: signal TERM from outside the program ended this run after its program started\n",
      );
    } finally {
      victim.child.stdin.end();
      channel.close();
      await victim.ended;
    }
  });
});

/**
 * #1139: a run's group can be left holding only zombies, exited processes whose parent outside
 * the group never collects them. Signal zero reads such a group as living (a Mac answers EPERM,
 * Linux success) and no signal ends it, so the run kept its place until that parent ended, its
 * wrapper's end line said its processes still ran, and a cancel took a kill signal and refused.
 * A run leaves the line once its group holds exited processes alone, a run whose program ended
 * while one it left still runs says so and how to stop it, and its cancel ends it.
 * Fixture: real native wrappers, task channel, command processes and supervisor; this computer's
 * real process table read every 250 milliseconds; a perl keeper outside the run's group, as the
 * reproduction's was, that moves children into the group and never collects them; the recorded
 * Mac reading with its processors busy.
 * Failure: the run kept after its group holds only zombies, an end line saying processes still
 * run, a listing without the program's end, or a cancel that refuses or takes a kill signal.
 */
describe("a group left holding only exited processes (#1139)", () => {
  const stops: (() => unknown)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop();
  });

  async function setup() {
    const dir = scratchDir("infinitary-load-zombies-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    stops.push(() => line.dispose());
    line.observe(busy, null);
    let reading = true;
    const loop = (async () => {
      while (reading) {
        const rows = await readProcesses();
        if (reading) line.observe(busy, rows);
        await new Promise((done) => setTimeout(done, 250));
      }
    })();
    stops.push(() => {
      reading = false;
      return loop;
    });
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    stops.push(() => channel.close());
    const shell = channel.grant("INF-1139", { load: line.forTask("INF-1139") });
    const journal = (): LoadJournalEntry[] =>
      readFileSync(join(dir, "journal.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((text) => JSON.parse(text) as LoadJournalEntry);
    return { dir, line, shell, journal };
  }

  /**
   * A keeper outside the group that moves `living` sleeping and `exited` ending children into
   * it and never collects them; resolves once the real table lists them all there. The line
   * reads each table this wait reads, so one has measured the running group before its
   * program ends, however slowly a loaded computer lists its processes.
   */
  async function keeper(line: LoadLine, group: number, living: number, exited: number) {
    // A living child ends once the keeper does, so a check that fails before its cancel
    // leaves nothing running.
    const script = `$| = 1; my ($g, $l, $z) = @ARGV; my $k = $$;
for my $i (1 .. $l + $z) {
  my $pid = fork() // die "fork: $!";
  if ($pid == 0) { setpgrp(0, $g) or die "setpgrp: $!"; if ($i <= $l) { sleep 1 while getppid() == $k } exit 0 }
}
print "moved\n"; sleep 600;`;
    const kept = spawn("perl", ["-e", script, String(group), String(living), String(exited)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const ended = once(kept, "exit");
    // Killing the keeper hands its zombies to the system, which collects them.
    stops.push(() => {
      if (kept.exitCode === null) kept.kill("SIGKILL");
      return ended;
    });
    await expect
      .poll(
        async () => {
          const rows = (await readProcesses()) ?? [];
          if (rows.length) line.observe(busy, rows);
          const members = rows.filter((row) => row.group === group && row.parent === kept.pid);
          return [
            members.filter((row) => !row.exited).length,
            members.filter((row) => row.exited).length,
          ];
        },
        { timeout: 10_000 },
      )
      .toEqual([living, exited]);
  }

  async function started(f: Awaited<ReturnType<typeof setup>>) {
    const program = run(f.shell, f.dir, [process.execPath, "-e", LONG]);
    stops.push(() => {
      program.child.stdin.end();
      return program.ended;
    });
    await expect.poll(program.output).toBe("ready\n");
    const [held] = f.line.forTask("INF-1139").groups();
    if (!held?.id) throw new Error("the run holds a place");
    return { program, id: held.id, group: held.pid };
  }

  it("leaves the line when its program ends and only zombies are left in its group", async () => {
    const f = await setup();
    const { program, group } = await started(f);
    await keeper(f.line, group, 0, 1);
    program.child.stdin.end();
    expect(await program.ended).toBe(0);
    expect(program.errors()).toMatch(/peak memory \d+ MiB measured of 4096 MiB declared \(/);
    expect(program.errors()).not.toContain("still run");
    await expect.poll(() => f.line.snapshot().runs).toEqual([]);
    expect(f.journal().filter((each) => each.event === "release")).toHaveLength(1);
  });

  it("names a program's end while a process it left runs, and its cancel ends the run", async () => {
    const f = await setup();
    const { program, id, group } = await started(f);
    await keeper(f.line, group, 1, 1);
    program.child.stdin.end();
    expect(await program.ended).toBe(0);
    expect(program.errors()).toContain(
      `processes its program left still run in its group, so its peak may still rise and the run stays in this computer's line until they end; infinitary-load-axi cancel ${id} stops them`,
    );
    await expect
      .poll(() => f.line.snapshot().runs.map((run) => [run.id, run.processesLeft]))
      .toEqual([[id, 1]]);

    const listed = await command(f.shell, f.dir, []);
    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain("processesLeft");
    expect(listed.stdout).toContain(
      `Run ${id}'s program has ended; 1 process it left still runs in its group`,
    );

    const stopped = await command(f.shell, f.dir, ["cancel", id]);
    expect(stopped.stdout).toContain(`cancelled: ${id}\nwas: running\nsignal: TERM`);
    expect(stopped.code).toBe(0);
    expect(f.line.snapshot().runs).toEqual([]);
  });
});
