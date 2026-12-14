import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { workLabelOf } from "@shared/codeNames";
import type { DeviceGrant } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "../devices/identity";
import { JoinedHome } from "../devices/joinedHome";
import { writeMoveRecord } from "../folderMove/record";
import {
  acquireMoveLock,
  MOVE_LOCK_TRUST_MS,
  moveLockPathFor,
  releaseMoveLock,
} from "../storage/moveLock";
import {
  agentProbe,
  type BackgroundContext,
  moveInBackground,
  pauseNewerWork,
  readInstalled,
  retireStrays,
  serviceLabel,
  servicePlist,
  startInBackground,
  stopInBackground,
  writeInstalled,
} from "./background";
import { lockFolder } from "./lock";
import { RUN_STOP_FILE } from "./windowsTask";

/**
 * Running in the background (docs/helper.md, "In the background"): the
 * agent in the joining user's own LaunchAgents, started at once when its
 * session can take it, and taken away with its file first. launchctl is a
 * stand-in that writes down what it was asked: no test ever loads an agent.
 */

/** The refusal a session that is there can answer, which no login mends. */
const REFUSED = "Bootstrap failed: 122: Path had bad ownership/permissions";

/**
 * `bootstrap: false` refuses the agent; `session: false` is a user with no
 * login session, whose domain launchd does not know.
 */
function context(answers: { bootstrap?: boolean; session?: boolean } = {}) {
  const asked: string[][] = [];
  const homeDir = scratchDir("infinitary-background-home-");
  const ctx: BackgroundContext = {
    flavor: "dev",
    dataDir: join(scratchDir("infinitary-background-"), "work"),
    homeDir,
    uid: 502,
    launchctl: async (args) => {
      asked.push([...args]);
      if (args[0] === "bootstrap" && answers.bootstrap === false)
        return { ok: false, output: REFUSED };
      if (args[0] === "print" && answers.session === false)
        return { ok: false, output: `Could not find domain for user ${args[1]}` };
      return { ok: true, output: "" };
    },
  };
  return { ctx, asked };
}

const LAUNCHER = {
  executable: "/Applications/Infinitary.app/Contents/MacOS/Infinitary",
  args: [],
};

describe("running in the background", () => {
  it("sets up the user's own agent that runs the app's work mode while the user is joined", async () => {
    const { ctx, asked } = context();
    expect(await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null })).toBe(
      "running",
    );
    const label = serviceLabel("dev");
    const file = join(ctx.homeDir, "Library", "LaunchAgents", `${label}.plist`);
    // The load reads the job once: a stand-in's answer names no runs, so it is taken as started.
    expect(asked).toEqual([
      ["bootout", `gui/502/${label}`],
      ["bootstrap", "gui/502", file],
      ["print", `gui/502/${label}`],
    ]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const plist = readFileSync(file, "utf8");
    expect(plist).toContain(`<string>${label}</string>`);
    expect(plist).toContain(
      "<string>/Applications/Infinitary.app/Contents/MacOS/Infinitary</string>\n\t\t<string>work</string>\n\t\t<string>run</string>\n\t\t<string>--background</string>",
    );
    // Kept alive only while its grant is there: a removal is its last stop.
    expect(plist).toContain(`<key>${join(ctx.dataDir, "home.json")}</key>`);
    expect(plist).toContain("<key>RunAtLoad</key>\n\t<true/>");
    expect(plist).not.toContain("EnvironmentVariables");
    expect(readInstalled(ctx.dataDir)).toEqual({ service: { label, file }, app: null });
  });

  // INF-247 and the captain on INF-255 ("Keep low priority for another user
  // on your own Mac"): a separate Mac's run starts as an app, never as a
  // throttled daemon, while another user's on the home's own Mac keeps the
  // low priority it always had. The captain's pick on INF-460 ("Carry the
  // separate-Mac fact from your Mac on the work grant as a typed field"):
  // what the home said decides, kept on the grant.
  it("starts a separate Mac's run as an app, and another user's on the home's own Mac as before", async () => {
    const agentFor = async (grant: Pick<DeviceGrant, "kind" | "at" | "via" | "onHomeMac">) => {
      const { ctx } = context();
      const own = createKeyIdentity("Firstmate device");
      new JoinedHome(ctx.dataDir, () => {}).join(
        {
          ...grant,
          homeKey: createKeyIdentity("The home").pin,
          deviceId: "mini",
          key: own.key,
          cert: own.cert,
        },
        1_000,
      );
      await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
      const label = serviceLabel("dev");
      return readFileSync(join(ctx.homeDir, "Library", "LaunchAgents", `${label}.plist`), "utf8");
    };
    // A separate Mac, joined by the command for another Mac at the home's address.
    expect(await agentFor({ kind: "mac", at: "192.0.2.20:47623" })).toContain(
      "<key>ProcessType</key>\n\t<string>Interactive</string>",
    );
    // Another user on the home's own Mac, joined by the command for one.
    expect(await agentFor({ kind: "work", at: "127.0.0.1:47623" })).not.toContain("ProcessType");
    // A Mac added by its address, which the home's own look found on another
    // Mac (review INF-255 S2).
    expect(await agentFor({ kind: "mac", at: "127.0.0.1:47623", via: "ssh" })).toContain(
      "<key>ProcessType</key>\n\t<string>Interactive</string>",
    );
    // The Mac mini: `work` through the home's SSH connection, whose grant
    // names only that connection's far end, as the home said it is
    // elsewhere; and another user here added at this Mac's own address.
    expect(
      await agentFor({ kind: "work", at: "127.0.0.1:47623", via: "ssh", onHomeMac: false }),
    ).toContain("<key>ProcessType</key>\n\t<string>Interactive</string>");
    expect(
      await agentFor({ kind: "work", at: "127.0.0.1:47623", via: "ssh", onHomeMac: true }),
    ).not.toContain("ProcessType");
  });

  it("starts at the next login when the user has no login session to give it to", async () => {
    const { ctx, asked } = context({ bootstrap: false, session: false });
    expect(await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null })).toBe(
      "at-login",
    );
    expect(asked.at(-1)).toEqual(["print", "gui/502"]);
    expect(readInstalled(ctx.dataDir).service).not.toBeNull();
  });

  it("fails when the user's session is there and refused it, which no login mends", async () => {
    const { ctx, asked } = context({ bootstrap: false });
    expect(await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null })).toBe("failed");
    expect(asked.at(-1)).toEqual(["print", "gui/502"]);
  });

  // INF-7402's fix sketch, the captain's Start the fix now: the work job loads as the run's agent
  // does, so a job launchd took and never started, asked directly too, is one it cannot start.
  it("fails when launchd took the agent and never started it, even when asked directly", async () => {
    const { ctx, asked } = context();
    const label = serviceLabel("dev");
    const held = Object.assign(
      async (args: readonly string[]) => {
        asked.push([...args]);
        if (args[0] === "print" && args[1] === `gui/502/${label}`)
          return {
            ok: true,
            output: `gui/502/${label} = {\n\tstate = not running\n\truns = 0\n\tlast exit code = (never exited)\n}`,
            code: 0,
          };
        return { ok: true, output: "", code: 0 };
      },
      { startWaitMs: 0 },
    );
    expect(
      await startInBackground(
        { ...ctx, launchctl: held },
        { launcher: LAUNCHER, env: {}, app: null },
      ),
    ).toBe("failed");
    expect(asked).toContainEqual(["kickstart", `gui/502/${label}`]);
  });

  it("throws when its agent cannot be written, which the join and the update say as failed", async () => {
    const { ctx, asked } = context();
    writeFileSync(join(ctx.homeDir, "Library"), "not a folder");
    await expect(
      startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null }),
    ).rejects.toThrow();
    expect(asked).toEqual([]);
  });

  it("carries a development run's stand-ins, and the copy a command fetched", async () => {
    const { ctx } = context();
    const app = join(ctx.dataDir, "app", "Infinitary.app");
    await startInBackground(ctx, {
      launcher: { executable: "/x/Electron", args: ["/x/checkout & co"] },
      env: { INFINITARY_HELPER_DATA_DIR: ctx.dataDir },
      app,
    });
    const { service } = readInstalled(ctx.dataDir);
    const plist = readFileSync(service?.file ?? "", "utf8");
    expect(plist).toContain("<string>/x/checkout &amp; co</string>");
    expect(plist).toContain(
      `<key>INFINITARY_HELPER_DATA_DIR</key>\n\t\t<string>${ctx.dataDir}</string>`,
    );
    expect(readInstalled(ctx.dataDir).app).toBe(app);
  });

  it("takes the agent away, its file first", async () => {
    const { ctx, asked } = context();
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    const { service } = readInstalled(ctx.dataDir);
    if (!service) throw new Error("no agent");
    asked.length = 0;
    await stopInBackground(ctx, service);
    expect(existsSync(service.file)).toBe(false);
    expect(asked).toEqual([["bootout", `gui/502/${service.label}`]]);
  });

  // Work a newer Infinitary saved (INF-5468's plan, piece 2): its run pauses
  // the agent, so launchd does not start this version on it again and again.
  it("pauses the agent on work a newer Infinitary saved, keeping its file, unless a live run holds the folder or an update's trial is open", async () => {
    const { ctx, asked } = context();
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    const { service } = readInstalled(ctx.dataDir);
    if (!service) throw new Error("no agent");
    asked.length = 0;
    await pauseNewerWork(ctx);
    expect(asked).toEqual([["bootout", `gui/502/${service.label}`]]);
    expect(existsSync(service.file)).toBe(true);

    // A live run holds the folder, the newer copy's own: it is left running.
    asked.length = 0;
    const release = lockFolder(ctx.dataDir, { pid: process.ppid });
    try {
      await pauseNewerWork(ctx);
    } finally {
      release();
    }
    expect(asked).toEqual([]);

    // A trial still open is its watcher's: it goes back to the copy before.
    asked.length = 0;
    mkdirSync(join(ctx.dataDir, "app"), { recursive: true });
    writeFileSync(join(ctx.dataDir, "app", "trial.json"), "{}\n");
    await pauseNewerWork(ctx);
    expect(asked).toEqual([]);
  });

  it("names one agent per flavor", () => {
    expect(serviceLabel("release")).toBe("com.getinfinitary.infinitary.work");
    expect(serviceLabel("dev")).toBe("com.getinfinitary.infinitary.dev.work");
    expect(
      servicePlist({ label: "x", launcher: LAUNCHER, dataDir: "/d", env: {} }).startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>',
      ),
    ).toBe(true);
  });
});

/**
 * The Infinitary rename (FI3-1780 step 2): an agent kept under the other
 * app's label moves to this app's own in one step. The new one is set up and
 * started before the old one goes, and one the service manager refuses
 * leaves the old one as it was.
 */
// INF-4260's plan, piece 10, and the captain's pick on it ("While you are
// signed in to Windows, as on a Mac. It needs no administrator."): a Windows
// PC's work runs as this account's own Task Scheduler task, started again
// after a crash or an update's exit, and Remove deletes it. schtasks is a
// stand-in that writes down what it was asked: no test registers a task.
describe("running in the background on Windows", () => {
  const PC_LAUNCHER = {
    executable: "C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\Infinitary\\Infinitary.exe",
    args: [],
  };

  function windowsContext() {
    const asked: string[][] = [];
    const ctx: BackgroundContext = {
      flavor: "dev",
      dataDir: join(scratchDir("infinitary-background-"), "work"),
      homeDir: scratchDir("infinitary-background-home-"),
      uid: -1,
      account: "DESKTOP-7Q2\\ada",
      schtasks: async (args) => {
        asked.push([...args]);
        return { ok: true, output: "SUCCESS" };
      },
    };
    return { ctx, asked };
  }

  it("registers this account's own task that runs the work mode while it is signed in, and starts it now", async () => {
    const { ctx, asked } = windowsContext();
    expect(await startInBackground(ctx, { launcher: PC_LAUNCHER, env: {}, app: null })).toBe(
      "running",
    );
    const label = serviceLabel("dev");
    const file = join(ctx.dataDir, `${label}.xml`);
    expect(asked).toEqual([
      ["/Create", "/TN", label, "/XML", file, "/F"],
      ["/Run", "/TN", label],
    ]);
    const xml = readFileSync(file).subarray(2).toString("utf16le");
    expect(xml).toContain(`<Command>${PC_LAUNCHER.executable}</Command>`);
    expect(xml).toContain("<Arguments>work run --background</Arguments>");
    // Only this account, only in its signed-in session, with no administrator.
    expect(xml).toContain("<UserId>DESKTOP-7Q2\\ada</UserId>");
    expect(xml).toContain("<LogonType>InteractiveToken</LogonType>");
    expect(xml).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    // Started again within a minute after it ends, and never twice at once.
    expect(xml).toContain("<Interval>PT1M</Interval>");
    expect(xml).toContain("<StopAtDurationEnd>false</StopAtDurationEnd>");
    expect(xml).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
    expect(readInstalled(ctx.dataDir)).toEqual({ service: { label, file }, app: null });
  });

  it("deletes the task on removal, its file first, and asks the run to stop itself", async () => {
    const { ctx, asked } = windowsContext();
    await startInBackground(ctx, { launcher: PC_LAUNCHER, env: {}, app: null });
    const { service } = readInstalled(ctx.dataDir);
    if (!service) throw new Error("no task");
    asked.length = 0;
    await stopInBackground(ctx, service);
    expect(existsSync(service.file)).toBe(false);
    expect(asked).toEqual([["/Delete", "/TN", service.label, "/F"]]);
    expect(existsSync(join(ctx.dataDir, RUN_STOP_FILE))).toBe(true);
  });
});

describe("moving the background between the app's two names", () => {
  const FIRSTMATE = workLabelOf("fm", "dev");
  const agentFile = (ctx: BackgroundContext, label: string) =>
    join(ctx.homeDir, "Library", "LaunchAgents", `${label}.plist`);

  /** An agent Firstmate 3000 set up for this folder, as its record and its file. */
  const keptByFirstmate = (ctx: BackgroundContext) => {
    const file = agentFile(ctx, FIRSTMATE);
    mkdirSync(join(ctx.homeDir, "Library", "LaunchAgents"), { recursive: true });
    writeFileSync(
      file,
      servicePlist({ label: FIRSTMATE, launcher: LAUNCHER, dataDir: ctx.dataDir, env: {} }),
    );
    writeInstalled(ctx.dataDir, { service: { label: FIRSTMATE, file }, app: null });
    return { label: FIRSTMATE, file };
  };

  it("starts this app's own agent first, then takes the other one away", async () => {
    const { ctx, asked } = context();
    const old = keptByFirstmate(ctx);
    expect(await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null })).toBe(
      "running",
    );
    const label = serviceLabel("dev");
    const file = agentFile(ctx, label);
    expect(asked).toEqual([
      ["bootout", `gui/502/${label}`],
      ["bootstrap", "gui/502", file],
      ["print", `gui/502/${label}`],
      ["bootout", `gui/502/${old.label}`],
    ]);
    expect(existsSync(file)).toBe(true);
    expect(existsSync(old.file)).toBe(false);
    expect(readInstalled(ctx.dataDir).service).toEqual({ label, file });
  });

  it("leaves the old agent as it was when the service manager refuses the new one", async () => {
    const { ctx, asked } = context({ bootstrap: false });
    const old = keptByFirstmate(ctx);
    const moved = await moveInBackground(ctx, {
      label: serviceLabel("dev"),
      launcher: LAUNCHER,
      env: {},
      app: null,
    });
    expect(moved.state).toBe("failed");
    await moved.retire();
    expect(existsSync(agentFile(ctx, serviceLabel("dev")))).toBe(false);
    expect(existsSync(old.file)).toBe(true);
    expect(readInstalled(ctx.dataDir).service).toEqual(old);
    // The old one is started again, and never taken away.
    expect(asked.at(-1)).toEqual(["bootstrap", "gui/502", old.file]);
    expect(asked).not.toContainEqual(["bootout", `gui/502/${old.label}`]);
  });

  it("takes away what a move left: another label's agent for this folder, and another kept copy", async () => {
    const { ctx, asked } = context();
    const app = join(ctx.dataDir, "app", "Infinitary Dev.app");
    const left = join(ctx.dataDir, "app", "Firstmate 3000 Dev.app");
    mkdirSync(app, { recursive: true });
    mkdirSync(left, { recursive: true });
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app });
    // An agent of the other label naming this folder, as a move that stopped partway leaves it.
    const stray = agentFile(ctx, FIRSTMATE);
    writeFileSync(
      stray,
      servicePlist({ label: FIRSTMATE, launcher: LAUNCHER, dataDir: ctx.dataDir, env: {} }),
    );
    asked.length = 0;
    await retireStrays(ctx);
    expect(existsSync(stray)).toBe(false);
    expect(asked).toEqual([["bootout", `gui/502/${FIRSTMATE}`]]);
    expect(existsSync(app)).toBe(true);
    expect(existsSync(left)).toBe(false);
    expect(existsSync(agentFile(ctx, serviceLabel("dev")))).toBe(true);
  });

  it("takes away an agent a move left that names the folder this one moved from", async () => {
    const { ctx, asked } = context();
    const older = scratchDir("infinitary-background-older-");
    writeMoveRecord(dirname(ctx.dataDir), {
      schemaVersion: 1,
      state: "done",
      from: older,
      to: dirname(ctx.dataDir),
      at: "2026-10-14T00:00:00.000Z",
    });
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    // The other label's agent, still naming the older folder's grant.
    const stray = agentFile(ctx, FIRSTMATE);
    writeFileSync(
      stray,
      servicePlist({
        label: FIRSTMATE,
        launcher: LAUNCHER,
        dataDir: join(older, "work"),
        env: {},
      }),
    );
    asked.length = 0;
    await retireStrays(ctx);
    expect(existsSync(stray)).toBe(false);
    expect(asked).toEqual([["bootout", `gui/502/${FIRSTMATE}`]]);
    expect(existsSync(agentFile(ctx, serviceLabel("dev")))).toBe(true);
  });

  it("keeps its label with the folder its work is in", async () => {
    const { ctx, asked } = context();
    const older = { ...ctx, spelling: "fm" as const };
    expect(await startInBackground(older, { launcher: LAUNCHER, env: {}, app: null })).toBe(
      "running",
    );
    expect(readInstalled(ctx.dataDir).service).toEqual({
      label: FIRSTMATE,
      file: agentFile(ctx, FIRSTMATE),
    });
    expect(asked.slice(-2)).toEqual([
      ["bootstrap", "gui/502", agentFile(ctx, FIRSTMATE)],
      ["print", `gui/502/${FIRSTMATE}`],
    ]);
  });

  it("leaves another folder's agent under the other label alone", async () => {
    const { ctx, asked } = context();
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    const other = agentFile(ctx, FIRSTMATE);
    writeFileSync(
      other,
      servicePlist({ label: FIRSTMATE, launcher: LAUNCHER, dataDir: "/elsewhere/work", env: {} }),
    );
    asked.length = 0;
    await retireStrays(ctx);
    expect(existsSync(other)).toBe(true);
    expect(asked).toEqual([]);
  });
});

/**
 * INF-49: a run that moves its older folder in holds no run lock until the
 * move ends, and a move of a large folder outlasts the probe's two beats; the
 * connection said "could not start" while the work was moving.
 */
describe("the connection's probe of a loaded agent", () => {
  it("says the work cannot start after two beats with no run, but not while its folder is moving", async () => {
    const { ctx } = context();
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    const { service } = readInstalled(ctx.dataDir);
    if (!service) throw new Error("no agent");
    const lock = moveLockPathFor(dirname(ctx.dataDir));
    expect(acquireMoveLock(lock, process.pid, () => new Date())).toBe(true);
    const probe = agentProbe(ctx, service);
    for (let beat = 0; beat < 4; beat++) expect(await probe()).toBe("unknown");
    releaseMoveLock(lock);
    expect(await probe()).toBe("unknown");
    expect(await probe()).toBe("failed");
  });

  /**
   * A move believed for `MOVE_LOCK_TRUST_MS` only: past it the lock belongs to
   * a move that is stuck or abandoned, and the row says "could not start"
   * again rather than connecting for good.
   */
  it("stops waiting on a move whose lock is older than the limit, readable or not", async () => {
    const { ctx } = context();
    await startInBackground(ctx, { launcher: LAUNCHER, env: {}, app: null });
    const { service } = readInstalled(ctx.dataDir);
    if (!service) throw new Error("no agent");
    const lock = moveLockPathFor(dirname(ctx.dataDir));
    const beats = async (now: () => number) => {
      const probe = agentProbe(ctx, service, now);
      return [await probe(), await probe()];
    };
    const old = new Date(Date.now() - MOVE_LOCK_TRUST_MS - 60_000);

    // Written long ago by a live process: not believed.
    expect(acquireMoveLock(lock, process.pid, () => old)).toBe(true);
    expect(await beats(Date.now)).toEqual(["unknown", "failed"]);
    releaseMoveLock(lock);

    // Written just now: believed.
    expect(acquireMoveLock(lock, process.pid, () => new Date())).toBe(true);
    expect(await beats(Date.now)).toEqual(["unknown", "unknown"]);
    releaseMoveLock(lock);

    // Unreadable: counted from when its file was written.
    writeFileSync(lock, "not a lock");
    expect(await beats(Date.now)).toEqual(["unknown", "unknown"]);
    utimesSync(lock, old, old);
    expect(await beats(Date.now)).toEqual(["unknown", "failed"]);
    releaseMoveLock(lock);
    rmSync(lock, { force: true });
  });
});
