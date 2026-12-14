import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ResourceObservation } from "@shared/resources";
import { encode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { ComputerBrowsers } from "../helper/browsers";
import { hostEnv } from "../hostEnv";
import { createEventBashTool } from "../pi/bashTool";
import { LoadLine } from "../placed/loadLine";
import { forkChildProcess } from "../sql/forkChildProcess";
import { type JobExit, JobManager, type JobStop, withJobStop } from "./jobManager";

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
const managers: JobManager[] = [];
const computers: ComputerBrowsers[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const jobs of managers.splice(0)) jobs.disposeAll();
  for (const computer of computers.splice(0)) computer.closeAll();
  for (const channel of channels.splice(0)) channel.close();
  for (const line of lines.splice(0)) line.dispose();
});

/** One load command in the task's shell, as a crewmate runs it. */
async function command(
  shell: TaskShell,
  dir: string,
  args: string[],
): Promise<{ code: number; stdout: string }> {
  try {
    const { stdout } = await exec(launcher, args, {
      cwd: dir,
      env: hostEnv(shell.env),
      encoding: "utf8",
    });
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { code: number; stdout: string };
    return { code: failed.code, stdout: failed.stdout };
  }
}

/**
 * INF-11899 part H: a crewmate waited an hour on its own earlier test job,
 * which held its working copy: the job manager stopped jobs only for a whole
 * task or at quit, and the job's heavy run had taken its own place in the
 * line, in a process group of its own. A crewmate now stops one of its own
 * jobs with its load command's cancel, by the id its shell answered.
 * Fixture: the crewmate's bash tool and the home's load grant
 * (`withJobStop`), the real job manager running a background job in a task's
 * shell, whose command takes its own place through the real native load wrapper,
 * as a self-placing gate does; the real task channel and command processes.
 * Failure: a receipt without the command, another task's cancel reaching the job, the owner's cancel leaving
 * the heavy run's group running or its place held, or the end told other
 * than once, as the owner's stop.
 */
describe.skipIf(process.platform === "win32")("stopping a task's own background job", () => {
  it("stops the owner's job and the heavy run it placed, refuses another task, and tells the end once", async () => {
    const dir = scratchDir("infinitary-job-stop-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    lines.push(line);
    line.observe(busy, null);
    const exits: JobExit[] = [];
    const jobs = new JobManager({ onExit: (exit) => exits.push(exit), belowUi: false });
    managers.push(jobs);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const owner = channel.grant("owner", {
      load: withJobStop(line.forTask("owner"), jobs, "owner"),
    });
    const other = channel.grant("other", {
      load: withJobStop(line.forTask("other"), jobs, "other"),
    });

    // The crewmate's own bash tool, in a shell that has the load command.
    const bash = createEventBashTool(
      (input) =>
        jobs.run({
          ownerId: "owner",
          command: input.command,
          cwd: dir,
          background: true,
          shell: owner,
        }),
      true,
    );
    const receipt = await bash.execute(
      "c1",
      {
        command: `"${launcher}" run --processors 4 --memory-mib 4096 -- "${process.execPath}" -e "setInterval(() => {}, 1000)"`,
      },
      undefined,
      undefined,
      {} as Parameters<typeof bash.execute>[4],
    );
    const text = (receipt.content[0] as { text: string }).text;
    const jobId = /background job ([0-9a-f]{8});/.exec(text)?.[1];
    if (!jobId) throw new Error(`the command did not become a job: ${text}`);
    expect(text).toContain(`To stop it early, run \`infinitary-load-axi cancel ${jobId}\`.`);
    await expect
      .poll(() => line.snapshot().runs.map((run) => [run.taskId, run.state]), { timeout: 15_000 })
      .toEqual([["owner", "running"]]);

    const refused = await command(other, dir, ["cancel", jobId]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain(
      `This task has no running background job ${jobId}; nothing was stopped.`,
    );
    expect(jobs.hasRunningJobs("owner")).toBe(true);
    expect(line.snapshot().runs.map((run) => run.taskId)).toEqual(["owner"]);

    const stopped = await command(owner, dir, ["cancel", jobId]);
    expect(stopped.code).toBe(0);
    // The command's table is TOON, which quotes an id of digits alone.
    expect(stopped.stdout).toContain(`${encode({ stopped: jobId, signal: "TERM", groups: 2 })}\n`);
    expect(stopped.stdout).toContain("Its end reaches you once, as a job you stopped.");

    await expect.poll(() => jobs.hasRunningJobs("owner"), { timeout: 10_000 }).toBe(false);
    await expect.poll(() => line.forTask("owner").groups(), { timeout: 10_000 }).toEqual([]);
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ jobId, ownerId: "owner", stopped: "owner" });

    const again = await command(owner, dir, ["cancel", jobId]);
    expect(again.code).not.toBe(0);
    expect(exits).toHaveLength(1);
  });

  // A computer that runs work for its home grants the load command through
  // ComputerBrowsers, whose cancel must reach that computer's job manager
  // under the granted task alone.
  it("routes a work computer's cancel of a job id to its job manager, under the task it granted", async () => {
    const dir = scratchDir("infinitary-job-stop-computer-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    lines.push(line);
    const asked: [string, string][] = [];
    const computer = await ComputerBrowsers.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
      load: line,
      stopJob: async (task, jobId): Promise<JobStop | undefined> => {
        asked.push([task, jobId]);
        return task === "owner" ? { jobId, already: false, groups: 1 } : undefined;
      },
      evidenceDir: (task) => join(dir, task, "evidence"),
      tell: async () => undefined,
      ask: async () => undefined,
      log: () => undefined,
    });
    computers.push(computer);
    const owner = computer.grant("owner", { browser: false, load: true }).shell;
    const other = computer.grant("other", { browser: false, load: true }).shell;

    const refused = await command(other, dir, ["cancel", "30d411a0"]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain(
      "This task has no running background job 30d411a0; nothing was stopped.",
    );
    const stopped = await command(owner, dir, ["cancel", "30d411a0"]);
    expect(stopped.code).toBe(0);
    expect(stopped.stdout).toContain(
      `${encode({ stopped: "30d411a0", signal: "TERM", groups: 1 })}\n`,
    );
    expect(asked).toEqual([
      ["other", "30d411a0"],
      ["owner", "30d411a0"],
    ]);
  });
});
