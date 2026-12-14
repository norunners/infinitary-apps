import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { afterEach, beforeAll, vi } from "vitest";
import { AxiChannel, type TaskShell } from "../../src/core/axi/channel";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import { scratchDir } from "./scratchDirs";

export const BIN_DIR = resolve(__dirname, "../../resources/axi-bin");

export function channelFixture(bundleAxiProcess: () => Promise<string>) {
  vi.setConfig({ testTimeout: 30_000 });
  let entry: string;
  const channels: AxiChannel[] = [];

  beforeAll(async () => {
    entry = await bundleAxiProcess();
  }, 60_000);

  afterEach(() => {
    vi.useRealTimers();
    for (const channel of channels.splice(0)) channel.close();
  });

  async function openChannel(
    keysDir = join(scratchDir("infinitary-axi-channel-"), "task-channel"),
    answering?: (shell: string) => void,
  ) {
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: BIN_DIR,
      version: "9.9.9-test",
      keysDir,
      ...(answering ? { answering } : {}),
    });
    channels.push(channel);
    return channel;
  }

  return {
    channels,
    get entry() {
      return entry;
    },
    openChannel,
  };
}

type Run = { stdout: string; exitCode: number };

/** Run the launcher the way a task's shell does: by name, on the path the grant gave. */
export function shell(
  granted: TaskShell | undefined,
  args: string[],
  extra: NodeJS.ProcessEnv = {},
  command = "infinitary-browser-axi",
): Promise<Run> {
  const env: NodeJS.ProcessEnv = {
    PATH: [...(granted?.path ?? [BIN_DIR]), process.env.PATH ?? ""].join(":"),
    HOME: process.env.HOME,
    ...(granted?.env ?? {}),
    ...extra,
  };
  return new Promise((done) => {
    execFile("/bin/sh", ["-c", `${command} "$@"`, "sh", ...args], { env }, (error, stdout) => {
      const exitCode = error ? Number((error as { code?: number }).code ?? 1) : 0;
      done({ stdout, exitCode });
    });
  });
}
