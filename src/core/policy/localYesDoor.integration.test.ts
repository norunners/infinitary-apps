import { type ChildProcess, execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_YES_DOOR_FILE } from "@shared/localYes";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createLocalYes } from "./localYes";
import {
  askDoor,
  LOCAL_YES_CREW_REFUSED,
  LOCAL_YES_KEY_HEADER,
  type LocalYesDoorOptions,
  LocalYesDoorServer,
} from "./localYesDoor";

/**
 * INF-10846's approved plan: only the person at a computer answers its yes,
 * never the crew. The door reads, from the system's own process table, which
 * program holds the other end of each request, and refuses one the running
 * process started, as the crew's programs are started. This test's own
 * process stands for that running process: a program it starts is the
 * crew's, while the test process itself, which nothing here started, stands
 * for the person's window or terminal. The door, the socket and the reading
 * are real (lsof on a Mac, /proc on Linux).
 */

const doors: LocalYesDoorServer[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const door of doors.splice(0)) door.close();
  for (const child of children.splice(0)) child.kill();
});

/** A request script: each door's state, in order, printed as one JSON list. */
function stateOf(folders: string[]): string {
  const doors = folders.map((folder) =>
    JSON.parse(readFileSync(join(folder, LOCAL_YES_DOOR_FILE), "utf8")),
  );
  const asks = doors.map(
    (door) =>
      `() => fetch("http://127.0.0.1:${door.port}/", { method: "POST", headers: { "${LOCAL_YES_KEY_HEADER}": "${door.key}" }, body: ${JSON.stringify(JSON.stringify({ verb: "state" }))} }).then((r) => r.json())`,
  );
  return `(async () => { const out = []; for (const ask of [${asks.join(", ")}]) out.push(await ask()); process.stdout.write(JSON.stringify(out)); })()`;
}

/** Sends the door one request from a program this process starts, as a crewmate's shell would. */
function fromChild(folder: string, body: unknown): Promise<unknown> {
  const door = JSON.parse(readFileSync(join(folder, LOCAL_YES_DOOR_FILE), "utf8"));
  const script = `fetch("http://127.0.0.1:${door.port}/", { method: "POST", headers: { "${LOCAL_YES_KEY_HEADER}": "${door.key}" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.text()).then((t) => process.stdout.write(t))`;
  return new Promise((resolve, reject) =>
    execFile(process.execPath, ["-e", script], (error, stdout) =>
      error ? reject(error) : resolve(JSON.parse(stdout)),
    ),
  );
}

describe("the door to the yes at this computer", () => {
  it("refuses a program the running process started and takes one it did not", async () => {
    const folder = scratchDir("infinitary-local-yes-door-");
    const yes = createLocalYes({ folder, required: () => true, computer: () => "Build Mac" });
    const door = new LocalYesDoorServer({ folder, yes });
    await door.open();
    doors.push(door);
    yes.gate({ deviceId: "home-key", device: "Office Mac", kind: "session" });
    const ask = yes.state().asks[0];

    expect(await fromChild(folder, { verb: "answer", ask: ask?.id, answer: "allow" })).toEqual({
      ok: false,
      refused: LOCAL_YES_CREW_REFUSED,
    });
    expect(await fromChild(folder, { verb: "end" })).toEqual({
      ok: false,
      refused: LOCAL_YES_CREW_REFUSED,
    });
    expect(yes.holds("home-key")).toBe(false);
    expect(yes.state().asks).toHaveLength(1);

    expect(await askDoor(folder, { verb: "answer", ask: ask?.id, answer: "allow" })).toMatchObject({
      ok: true,
      answered: 1,
    });
    expect(yes.holds("home-key")).toBe(true);
  });

  // docs/axi-commands.md, "Never the crew's": a program a crewmate's shell
  // left running with & or nohup, whose parent became the system's, is no
  // longer the run's descendant but is still in that shell's group. Here
  // the run is a separate program the requester does not descend from, and
  // the requester leads a group of its own, as a crewmate's shell does,
  // which the second door keeps as a crew shell's.
  it("refuses a program in a crew shell's group that the run no longer counts as its own", async () => {
    const run = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], {
      stdio: "ignore",
    });
    children.push(run);
    const runPid = run.pid ?? 0;
    const open = async (crewShell?: LocalYesDoorOptions["crewShell"]) => {
      const folder = scratchDir("infinitary-local-yes-door-");
      const yes = createLocalYes({ folder, required: () => true, computer: () => "Build Mac" });
      const door = new LocalYesDoorServer({
        folder,
        yes,
        appPid: runPid,
        ...(crewShell ? { crewShell } : {}),
      });
      await door.open();
      doors.push(door);
      return folder;
    };
    let left = 0;
    const plain = await open();
    const kept = await open((group) =>
      group === left ? { owner: "task-1", shellEnded: false } : undefined,
    );
    const requester = spawn(
      process.execPath,
      ["-e", `setTimeout(() => ${stateOf([plain, kept])}, 300)`],
      {
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    children.push(requester);
    left = requester.pid ?? -1;
    let out = "";
    requester.stdout?.on("data", (chunk) => {
      out += String(chunk);
    });
    await new Promise((resolve) => requester.on("exit", resolve));
    const [fromPlain, fromKept] = JSON.parse(out);
    expect(fromPlain).toMatchObject({ ok: true });
    expect(fromKept).toEqual({ ok: false, refused: LOCAL_YES_CREW_REFUSED });
  });
});
