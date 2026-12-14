import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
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

// INF-10486 part run-peak-line, the captain's pick "callers can size later runs from what
// they used" (#740): when a declared run's program ends, its wrapper prints one line on
// standard error, after the program's own output, naming the peak the line measured beside
// the declaration, and the run's release entry carries the same figure.
// Fixture: real native wrappers, task channel, command processes and supervisor; this
// computer's real process table read every 250 milliseconds while a program holds about
// 300 MiB; the recorded ordinary-use Mac reading (loadLine.integration.test.ts) for capacity.
// A cancelled run is measured or not by the test's choice, never by whether the loop's next
// pass beats the cancel on a loaded computer.
// Failure: no end line, a figure other than the release entry's, the line on standard output
// or before the program's output or the ended line, a changed exit status, or a made-up figure
// for a run no reading measured.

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
const MIB = 1024 ** 2;
const stillClock = () => 0;
const bin = resolve(__dirname, "../../../resources/axi-bin");
const launcher = join(bin, "infinitary-load-axi");
let entry: string;
const stops: (() => unknown)[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A program that says it is ready and runs until its input ends. */
const LONG =
  "console.log('ready');process.stdin.resume();process.stdin.on('end',()=>process.exit(0))";
/** Holds about 300 MiB of touched memory for 3 seconds, then prints and exits 3. */
const HOLDS =
  "const b=Buffer.alloc(300*1024*1024,7);console.log('holding');setTimeout(()=>{console.log('done',b[0]);process.exit(3)},3000)";

async function setup(readings: boolean) {
  const dir = scratchDir("infinitary-load-peak-");
  const line = new LoadLine({
    stateFile: join(dir, "load.json"),
    now: stillClock,
    wallClock: stillClock,
  });
  stops.push(() => line.dispose());
  line.observe(busy, null);
  let reading = readings;
  const read = async () => {
    while (reading) {
      const rows = await readProcesses();
      if (reading) line.observe(busy, rows);
      await new Promise((done) => setTimeout(done, 250));
    }
  };
  const loop = read();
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
  const shell = channel.grant("INF-10498", { load: line.forTask("INF-10498") });
  const journal = (): LoadJournalEntry[] =>
    readFileSync(join(dir, "journal.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((text) => JSON.parse(text) as LoadJournalEntry);
  const groups = () =>
    line
      .forTask("INF-10498")
      .groups()
      .map((group) => group.id);
  /** Hands the line readings of the process table until one lists the task's running group. */
  const measure = async () => {
    const [held] = line.forTask("INF-10498").groups();
    expect(held?.state).toBe("running");
    await expect
      .poll(
        async () => {
          const rows = await readProcesses();
          line.observe(busy, rows);
          return rows?.some((row) => row.group === held?.pid);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
  };
  return { dir, shell, journal, groups, measure };
}

/** Starts LONG, cancels it from its task once it runs, and returns what its wrapper printed. */
async function cancelled(f: Awaited<ReturnType<typeof setup>>, before?: () => Promise<void>) {
  const program = run(f.shell, f.dir, [process.execPath, "-e", LONG]);
  try {
    await expect.poll(program.output).toBe("ready\n");
    await expect.poll(() => f.groups()).toHaveLength(1);
    await before?.();
    const [id] = f.groups();
    await exec(launcher, ["cancel", id ?? ""], { cwd: f.dir, env: hostEnv(f.shell.env) });
    expect(await program.ended).toBe(143);
    return {
      errors: program.errors(),
      release: f.journal().find((each) => each.event === "release"),
    };
  } finally {
    program.child.stdin.end();
    await program.ended;
  }
}

const ENDED =
  "ended: signal TERM from outside the program ended this run after its program started\n";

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
    ["run", "--processors", "2", "--memory-mib", "1024", "--", ...argv],
    {
      cwd: dir,
      env: hostEnv(shell.env),
      stdio: ["pipe", "pipe", "pipe"],
    },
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
    // Close, not exit: the wrapper's last line can arrive after its exit.
    ended: once(child, "close").then(([code]) => code as number | null),
  };
}

describe("a declared run's end line", () => {
  it("prints the measured peak after the program's output, as the release entry writes it", async () => {
    const f = await setup(true);
    const program = run(f.shell, f.dir, [process.execPath, "-e", HOLDS]);
    program.child.stdin.end();
    expect(await program.ended).toBe(3);
    expect(program.output()).toBe("holding\ndone 7\n");
    const release = f.journal().find((each) => each.event === "release");
    expect(release?.readings).toBeGreaterThan(0);
    const peakMiB = Math.ceil((release?.peakBytes ?? 0) / MIB);
    // The 300 MiB buffer is touched, so every reading after it lists at least that much.
    expect(peakMiB).toBeGreaterThanOrEqual(300);
    expect(program.errors()).toMatch(
      new RegExp(
        `peak memory ${peakMiB} MiB measured of 1024 MiB declared \\(summed resident memory of the run's processes, highest of ${release?.readings} readings?, one every 2 seconds\\)\\n$`,
      ),
    );
  });

  it("prints the peak after the ended line when its task cancels the run", async () => {
    const f = await setup(true);
    // The loop's first reading of the run can land after the cancel (the next test's case).
    const { errors, release } = await cancelled(f, f.measure);
    expect(release?.readings).toBeGreaterThan(0);
    expect(errors).toMatch(
      new RegExp(
        `^${ENDED}peak memory ${Math.ceil((release?.peakBytes ?? 0) / MIB)} MiB measured of 1024 MiB declared \\(summed resident memory of the run's processes, highest of ${release?.readings} readings?, one every 2 seconds\\)\\n$`,
      ),
    );
  });

  it("says a run its task cancelled before any reading was not measured, after the ended line", async () => {
    const f = await setup(false);
    const { errors, release } = await cancelled(f);
    expect(errors).toBe(
      `${ENDED}peak memory not measured: the run ended before the line's first reading of it (one every 2 seconds); 1024 MiB declared\n`,
    );
    expect(release).toMatchObject({ readings: 0 });
    expect(release).not.toHaveProperty("peakBytes");
  });

  it("says a run no reading measured was not measured", async () => {
    const f = await setup(false);
    const program = run(f.shell, f.dir, ["/bin/sh", "-c", "echo quick"]);
    program.child.stdin.end();
    expect(await program.ended).toBe(0);
    expect(program.output()).toBe("quick\n");
    expect(program.errors()).toBe(
      "peak memory not measured: the run ended before the line's first reading of it (one every 2 seconds); 1024 MiB declared\n",
    );
    const release = f.journal().find((each) => each.event === "release");
    expect(release).toMatchObject({ readings: 0 });
    expect(release).not.toHaveProperty("peakBytes");
  });
});
