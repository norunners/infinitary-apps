import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { type LoadJournalEntry, LoadLine } from "./loadLine";

vi.setConfig({ testTimeout: 35_000 });

// INF-11058 fix 4, the captain's pick "wrapping never delays a command placing itself":
// a project lists in its .infinitary/settings.json the commands that take their own place
// in the line, and infinitary-load-axi run starts a listed command at once, with no hold.
// Fixture: the real native wrapper, task channel, command process and line, in a working
// copy whose settings file lists one of its scripts as a project lists its own checks; the
// recorded ordinary-use Mac reading (loadLine.integration.test.ts) for capacity.
// Failure: a listed command that claims a place or waits, loses its output or exit status,
// or still rides a hold; an unlisted one that no longer claims its place.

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
const stops: (() => unknown)[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A script that says which hold it runs under, then ends with its own status. */
const PLACES_ITSELF = 'printf "placing with hold %s\\n" "$INFINITARY_LOAD_HOLD"\nexit 5\n';

async function setup(settings: object | undefined) {
  const dir = scratchDir("infinitary-load-own-place-");
  mkdirSync(join(dir, ".git"));
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts", "check.sh"), PLACES_ITSELF);
  if (settings) {
    mkdirSync(join(dir, ".infinitary"));
    writeFileSync(join(dir, ".infinitary", "settings.json"), JSON.stringify(settings));
  }
  const line = new LoadLine({
    stateFile: join(dir, "load.json"),
    now: stillClock,
    wallClock: stillClock,
  });
  stops.push(() => line.dispose());
  line.observe(busy, null);
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: bin,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  stops.push(() => channel.close());
  const shell = channel.grant("INF-11058", { load: line.forTask("INF-11058") });
  const journal = (): LoadJournalEntry[] => {
    const file = join(dir, "journal.jsonl");
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((text) => JSON.parse(text) as LoadJournalEntry);
  };
  return { dir, shell, journal };
}

function run(
  shell: TaskShell,
  cwd: string,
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
    {
      cwd,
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
  child.stdin.end();
  return {
    child,
    output: () => output,
    errors: () => errors,
    ended: once(child, "close").then(([code]) => code as number | null),
  };
}

const LISTS_CHECK = { ownPlaceCommands: ["/bin/sh  scripts/check.sh"] };

describe("a command its project lists as taking its own place", () => {
  it("starts at once with no hold, from anywhere in the working copy, keeping its output and status", async () => {
    const f = await setup(LISTS_CHECK);
    // A package folder deep in the working copy, with its own script, as in a monorepo.
    mkdirSync(join(f.dir, "packages", "app", "scripts"), { recursive: true });
    writeFileSync(join(f.dir, "packages", "app", "scripts", "check.sh"), PLACES_ITSELF);
    const program = run(f.shell, join(f.dir, "packages", "app"), [
      "/bin/sh",
      "scripts/check.sh",
      "--scope",
      "full",
    ]);
    expect(await program.ended).toBe(5);
    expect(program.output()).toBe("placing with hold \n");
    expect(program.errors()).toBe(
      `state: started at once with no hold, since its project lists "/bin/sh scripts/check.sh" as taking its own place in this computer's line\n`,
    );
    expect(f.journal()).toEqual([]);
  });

  it("leaves an unlisted command, and every command of a project listing none, waiting in the line", async () => {
    const listing = await setup(LISTS_CHECK);
    const other = run(listing.shell, listing.dir, ["/bin/sh", "-c", "echo unlisted"]);
    expect(await other.ended).toBe(0);
    expect(other.output()).toBe("unlisted\n");
    expect(other.errors()).not.toContain("started at once");
    expect(listing.journal().map((each) => each.event)).toContain("admit");

    const silent = await setup(undefined);
    const check = run(silent.shell, silent.dir, ["/bin/sh", "scripts/check.sh"]);
    expect(await check.ended).toBe(5);
    expect(check.output()).toMatch(/^placing with hold \S+\n$/);
    expect(check.errors()).not.toContain("started at once");
  });
});
