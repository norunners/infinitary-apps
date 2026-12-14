import { execFile } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { join, resolve } from "node:path";
import type { Card } from "@shared/cards";
import { secretBringRows } from "@shared/secretBring";
import { decode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { deferred } from "../../../tests/helpers/deferred";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BrowserAnswer } from "../browser/crewmateCommands";
import type { CrewmateBrowser } from "../browser/taskBrowsers";
import type { TaskFiles } from "../files/taskFiles";
import { hostEnv } from "../hostEnv";
import type { IntegrationAnswer, TaskIntegrations } from "../integrations";
import { JobManager } from "../jobs/jobManager";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { SecretAskInput } from "../secrets/asks";
import { SecretBrings } from "../secrets/bring";
import {
  SECRET_ASK_WORDS,
  SECRET_BRING_WORDS,
  SECRETS_CHECK_WORDS,
  SECRETS_ELSEWHERE_HELP,
} from "../secrets/commandWords";
import { ProtectedSecrets } from "../secrets/protected";
import { type Injection, SECRETS_COMMAND, SecretRequests } from "../secrets/requests";
import type { BoundTool } from "../session/tools";
import { forkChildProcess } from "../sql/forkChildProcess";
import { isBridgedAppTool } from "./appToolRegistry";
import { appTool, withAppToolWords } from "./appToolWords";
import { BROWSER_COMMANDS } from "./browserCommands";
import {
  AXI_BASH_ENV,
  AxiChannel,
  SHELL_CAP_ENV,
  SHELL_STARTED_ENV,
  type TaskShell,
} from "./channel";

/**
 * The task channel for real: the shell launcher in `resources/axi-bin`,
 * run by `sh` with the system's curl, reaching the app's socket with the
 * key its task's file holds; the command process bundled as the app
 * bundles it and forked with Node; and a stand-in for the task's browser,
 * so what reaches a browser - and what never does - is read off its calls.
 */

vi.setConfig({ testTimeout: 30_000 });

const BIN_DIR = resolve(__dirname, "../../../resources/axi-bin");

let entry: string;
const channels: AxiChannel[] = [];

beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  for (const channel of channels.splice(0)) channel.close();
});

function page(title: string, did: string, extra: Partial<BrowserAnswer> = {}): BrowserAnswer {
  return {
    text: `Page: "${title}" at http://127.0.0.1:5555/\nrefs: g1\ndid: ${did}`,
    page: { title, url: "http://127.0.0.1:5555/", refs: "g1", controls: 2, errors: 0, did },
    body: 'outline: lines 1-2 of 2\nheading "Sign up" (level 1)\n  textbox "Name" [g1:e1]',
    next: [],
    ...extra,
  };
}

function standIn(title: string): CrewmateBrowser & { calls: { op: string; input: unknown }[] } {
  const calls: { op: string; input: unknown }[] = [];
  const record =
    (op: string, answer: () => Promise<BrowserAnswer>) =>
    async (input?: unknown): Promise<BrowserAnswer> => {
      calls.push({ op, input });
      return answer();
    };
  return {
    calls,
    navigate: record("navigate", async () => page(title, "Opened http://127.0.0.1:5555/.")),
    inspect: record("inspect", async () => page(title, "Read the page.")),
    act: record("act", async () => page(title, 'Clicked button "Send" [g1:e2].')),
    capture: record("capture", async () => ({
      ...page(title, "Saved the visible page."),
      image: { data: "AAAA", mimeType: "image/png" },
      picture: { path: "/evidence/page-1.png", width: 1280, height: 800, what: "the visible page" },
    })),
    close: record("close", async () => ({ text: "Stopped this task's browser." })),
    pages: record("pages", async () => ({
      text: "One page is open.",
      pages: [{ place: 1, title, url: "http://127.0.0.1:5555/", current: true }],
    })),
  };
}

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

type Run = { stdout: string; exitCode: number };

/** One request to the channel as anything on this Mac could send it, with the headers given. */
function fetchRun(port: number, headers: Record<string, string>): Promise<string> {
  return new Promise((done, fail) => {
    const request = httpRequest(
      { host: "127.0.0.1", port, method: "POST", path: "/run", headers, setHost: false },
      (response) => {
        let text = "";
        response.on("data", (chunk: Buffer) => {
          text += chunk.toString("utf8");
        });
        response.on("end", () => done(text));
      },
    );
    request.on("error", fail);
    request.end("tool=infinitary-browser-axi&arg=snapshot");
  });
}

/** Run the launcher the way a task's shell does: by name, on the path the grant gave. */
function shell(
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

describe("the task channel and the infinitary-browser-axi launcher", () => {
  it("hands a saved start the folder its command's shell was in", async () => {
    const channel = await openChannel();
    const mine = standIn("Mine");
    const granted = channel.grant("task-a", { browser: mine });
    const folder = scratchDir("infinitary-axi-start-folder-");
    const opened = await shell(
      granted,
      ["open", "http://127.0.0.1:5555/", "--start", "pnpm dev", "--within", "45"],
      {},
      `cd ${JSON.stringify(folder)} && infinitary-browser-axi`,
    );
    expect(opened.exitCode).toBe(0);
    expect(mine.calls).toEqual([
      {
        op: "navigate",
        input: {
          url: "http://127.0.0.1:5555/",
          start: { command: "pnpm dev", withinSeconds: 45, cwd: folder },
        },
      },
    ]);
  });

  it("reaches only the browser its key names, with the key never on a command line or in the environment", async () => {
    const channel = await openChannel();
    const mine = standIn("Mine");
    const theirs = standIn("Theirs");
    const granted = channel.grant("task-a", { browser: mine });
    channel.grant("task-b", { browser: theirs });

    const opened = await shell(granted, ["open", "http://127.0.0.1:5555/"]);
    expect(opened.exitCode).toBe(0);
    expect(decode(opened.stdout.split("\noutline:")[0] ?? "")).toMatchObject({
      page: { title: "Mine", url: "http://127.0.0.1:5555/", refs: "g1", controls: 2, errors: 0 },
      did: "Opened http://127.0.0.1:5555/.",
    });
    expect(opened.stdout).toContain('textbox "Name" [g1:e1]');
    expect(mine.calls).toEqual([{ op: "navigate", input: { url: "http://127.0.0.1:5555/" } }]);
    expect(theirs.calls).toEqual([]);

    // The shell carries where the key is, never the key; the file is its owner's alone.
    const keyFile = granted.env.INFINITARY_AXI_KEY as string;
    const key = readFileSync(keyFile, "utf8").trim().split(": ")[1] as string;
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.values(granted.env).join("\n")).not.toContain(key);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(statSync(join(keyFile, "..")).mode & 0o777).toBe(0o700);

    // A key of its own making names no task, and a shell with none never asks.
    const forged = join(scratchDir("infinitary-axi-forged-"), "k");
    writeFileSync(forged, `x-infinitary-axi-key: ${"0".repeat(64)}\n`, { mode: 0o600 });
    for (const file of [forged, `${forged}-missing`]) {
      const stranger = await shell(
        { env: { ...granted.env, INFINITARY_AXI_KEY: file }, path: granted.path },
        ["open", "http://127.0.0.1:5555/"],
      );
      expect(stranger.exitCode).toBe(1);
      expect(stranger.stdout).toContain("code: NO_CHANNEL");
    }

    // A web page can reach a loopback port too: a request naming another
    // host, or carrying an origin, is refused even with the task's own key.
    const [host, port] = (granted.env.INFINITARY_AXI_ADDRESS as string).split(":");
    const asked: Record<string, string>[] = [
      { host: `rebound.example:${port}` },
      { host: `${host}:${port}`, origin: "https://page.example" },
    ];
    for (const headers of asked) {
      const response = await fetchRun(Number(port), { ...headers, "x-infinitary-axi-key": key });
      expect(response).toContain("NO_CHANNEL");
    }

    channel.revoke("task-a");
    const revoked = await shell(granted, ["snapshot"]);
    expect(revoked.exitCode).toBe(1);
    expect(revoked.stdout).toContain("NO_CHANNEL");
    expect(mine.calls).toHaveLength(1);
    expect(theirs.calls).toEqual([]);
  });

  it("keeps its keys in the app's own folder, emptied when it opens and when it closes", async () => {
    const keysDir = join(scratchDir("infinitary-axi-keys-"), "task-channel");
    const first = await openChannel(keysDir);
    const stale = first.grant("task-a", { browser: standIn("Sign up") }).env
      .INFINITARY_AXI_KEY as string;
    // A run that was killed never closed its channel: the next one opens on what it left.
    const next = await openChannel(keysDir);
    expect(existsSync(stale)).toBe(false);
    expect(statSync(keysDir).mode & 0o777).toBe(0o700);
    next.grant("task-b", { browser: standIn("Sign up") });
    expect(readdirSync(keysDir)).toHaveLength(1);
    next.close();
    expect(existsSync(keysDir)).toBe(false);
    first.close();
  });

  it("prints a refusal as an error with exit 1, and a malformed command with exit 2 before reaching the browser", async () => {
    const channel = await openChannel();
    const browser = standIn("Sign up");
    browser.act = vi.fn(async () => ({
      text: "g0:e9 is from a page this browser showed before it moved to a new address or closed, so it is not used on the page now.",
      refused: "refused" as const,
    }));
    const granted = channel.grant("task-a", { browser });

    const stale = await shell(granted, ["click", "@g0:e9"]);
    expect(stale.exitCode).toBe(1);
    expect(decode(stale.stdout)).toMatchObject({ code: "REFUSED" });
    expect(stale.stdout).toContain("before it moved to a new address");

    for (const args of [
      ["snapshot", "--bogus"],
      ["press", "Explode"],
      ["click"],
      ["eval", "1"],
      ["update"],
    ]) {
      const answer = await shell(granted, args);
      expect(answer.exitCode, args.join(" ")).toBe(2);
      expect(answer.stdout).toContain("error:");
    }
    expect(browser.calls).toEqual([]);
  });

  it("answers help and the version without a task, and lists no command outside the approved table", async () => {
    const version = await shell(undefined, ["-v"], { INFINITARY_AXI_VERSION: "1.2.3" });
    expect(version).toMatchObject({ exitCode: 0, stdout: "1.2.3\n" });
    const noChannel = await shell(undefined, ["snapshot"]);
    expect(noChannel.exitCode).toBe(1);
    expect(noChannel.stdout).toContain("NO_CHANNEL");

    const channel = await openChannel();
    const browser = standIn("Sign up");
    const granted = channel.grant("task-a", { browser });
    const help = await shell(granted, ["--help"]);
    expect(help.exitCode).toBe(0);
    const listed = (decode(help.stdout) as { commands: { command: string }[] }).commands.map(
      (each) => each.command,
    );
    // The approved table is browserCommands.test.ts's to type; the launcher's help lists exactly it.
    expect(listed.sort()).toEqual(Object.keys(BROWSER_COMMANDS).sort());
    const clickHelp = await shell(granted, ["click", "--help"]);
    expect(decode(clickHelp.stdout)).toMatchObject({
      command: "click",
      usage: "infinitary-browser-axi click @ref",
    });
    expect(browser.calls).toEqual([]);
  });

  it("keeps an answer that runs past the shell's limit for the next command, never sending it twice", async () => {
    const channel = await openChannel();
    const browser = standIn("Sign up");
    let release: (() => void) | undefined;
    browser.act = vi.fn(
      () =>
        new Promise<BrowserAnswer>((done) => {
          release = () => done(page("Sign up", 'Clicked button "Send" [g1:e2].'));
        }),
    );
    const granted = channel.grant("task-a", { browser });
    const limit = { [SHELL_CAP_ENV]: "1500" };

    const click = await shell(granted, ["click", "@g1:e2"], limit);
    expect(click.exitCode).toBe(0);
    // It answered while the click was still running in the browser.
    expect(decode(click.stdout)).toMatchObject({ running: "click" });
    expect(release).toBeDefined();

    const busy = await shell(granted, ["snapshot"], limit);
    expect(busy.exitCode).toBe(1);
    expect(decode(busy.stdout)).toMatchObject({ code: "BUSY" });

    release?.();
    const look = await shell(granted, [], limit);
    expect(look.exitCode).toBe(0);
    expect(look.stdout).toContain("earlier: Your earlier click finished");
    expect(look.stdout).toContain('did: "Clicked button \\"Send\\" [g1:e2]."');
    expect(browser.act).toHaveBeenCalledTimes(1);
    expect(browser.calls.filter((call) => call.op === "inspect")).toEqual([]);
  });

  it("returns a command's answer through Pi's shell when the app is held up past the shell's limit", async () => {
    // INF-531: on a loaded Mac the app's process did not run from before the
    // channel's deadline until after Pi's limit. When it ran again, Pi's
    // limit turned a look into a background job before its answer came
    // back. The channel now tells Pi's shell that the command reached it.
    const jobs = new JobManager({ onExit: () => {} });
    const channel = await openChannel(undefined, (shell) => jobs.answering(shell));
    const browser = standIn("Sign up");
    let looked: () => void = () => {};
    const looking = new Promise<void>((resolve) => {
      looked = resolve;
    });
    // The page never shows the words: the wait runs on in the browser.
    browser.inspect = vi.fn(() => {
      looked();
      return new Promise<BrowserAnswer>(() => {});
    });
    const granted = channel.grant("task-a", { browser });
    const cap = 1_500;
    // The shell's limit and the channel's deadline run on a clock the test
    // moves, so the look reaches the browser before either runs out however
    // long a loaded Mac takes to start the launcher (INF-1175).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const running = jobs.run({
      ownerId: "task-a",
      command: "infinitary-browser-axi wait Ready",
      cwd: "/tmp",
      capMs: cap,
      shell: granted,
    });
    // The look reached the browser: the launcher reached the app, which told
    // the shell, and the channel's deadline (750 ms before the limit) counts.
    await looking;
    // This process stops running from before that deadline until after the
    // limit, as the app's did: both run out back to back, before any answer
    // comes back.
    vi.advanceTimersByTime(cap + 300);

    const outcome = await running;
    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done") return;
    expect(outcome.exitCode).toBe(0);
    expect(decode(outcome.output)).toMatchObject({ running: "wait" });
    expect(browser.inspect).toHaveBeenCalledTimes(1);
  });

  // INF-2004: interrupted load claims may repeat, but an effectful command may not.
  it("keeps a timed-out browser action terminal and never labels it as a repeatable claim", async () => {
    const channel = await openChannel();
    const browser = standIn("Sign up");
    const entered = deferred<void>();
    const delayed = deferred<BrowserAnswer>();
    browser.act = vi.fn(() => {
      entered.resolve();
      return delayed.promise;
    });
    const granted = channel.grant("task-a", { browser });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const running = shell(granted, ["click", "@g1:e2"]);
    await entered.promise;
    vi.advanceTimersToNextTimer();
    vi.useRealTimers();
    const answer = await running;
    expect(answer.exitCode).toBe(1);
    expect(decode(answer.stdout)).toMatchObject({ code: "FAILED" });
    delayed.resolve(page("Sign up", "Clicked once."));
    expect(browser.act).toHaveBeenCalledTimes(1);
  });

  // INF-2004: curl's documented timeout exit is a lost answer, not a refusal.
  // Inject that transport result at curl's executable seam while running the
  // real launcher; no real task key, network destination or app state is used.
  it("marks transport timeouts recoverable only for native load claims and launch receipts", async () => {
    const dir = scratchDir("infinitary-axi-transport-timeout-");
    const curl = join(dir, "curl");
    writeFileSync(curl, "#!/bin/sh\nexit 28\n", { mode: 0o700 });
    const launcher = readFileSync(join(BIN_DIR, "infinitary-axi"), "utf8").replace(
      "curl=/usr/bin/curl",
      `curl='${curl.replaceAll("'", "'\"'\"'")}'`,
    );
    for (const name of ["infinitary-load-axi", "infinitary-browser-axi"])
      writeFileSync(join(dir, name), launcher, { mode: 0o700 });
    // The bare load command lists through the native wrapper, which asks the launcher beside it.
    copyFileSync(join(BIN_DIR, "infinitary-load-run"), join(dir, "infinitary-load-run"));
    const channel = await openChannel();
    const granted = channel.grant("transport", { browser: standIn("Sign up") });
    const fixture = { ...granted, path: [dir] };
    const claim = await shell(
      fixture,
      ["claim", "--pid", "1", "--processors", "2", "--memory-mib", "2048"],
      {},
      "infinitary-load-axi",
    );
    expect(claim.exitCode).toBe(1);
    expect(decode(claim.stdout)).toMatchObject({ code: "CLAIM_UNAVAILABLE" });
    // INF-2228: a receipt timeout repeats only receipt bookkeeping, never launch.
    const receipt = await shell(
      fixture,
      [
        "receipt",
        "--hold",
        "saved-hold",
        "--pid",
        "1",
        "--payload",
        "118",
        "--started",
        "Tue Oct 27 11:03:36 2026",
      ],
      {},
      "infinitary-load-axi",
    );
    expect(receipt.exitCode).toBe(1);
    expect(decode(receipt.stdout)).toMatchObject({ code: "RECEIPT_UNAVAILABLE" });
    for (const [name, args] of [
      ["infinitary-load-axi", []],
      ["infinitary-browser-axi", ["click", "@g1:e2"]],
    ] as const) {
      const answer = await shell(fixture, [...args], {}, name);
      expect(answer.exitCode).toBe(1);
      expect(decode(answer.stdout)).toMatchObject({ code: "NO_CHANNEL" });
    }
  });

  // INF-8835: a command process per ask cost waiting runs about four processors.
  // The wrapper's claims and receipts are answered by the app itself; its other
  // commands still run in a process of their own.
  it("answers load claims and receipts without a command process, with the words one would print", async () => {
    let spawns = 0;
    const native = forkChildProcess(entry);
    const channel = await AxiChannel.open({
      spawner: {
        spawn: () => {
          spawns++;
          return native.spawn();
        },
      },
      binDir: BIN_DIR,
      version: "9.9.9-test",
      keysDir: join(scratchDir("infinitary-axi-load-"), "task-channel"),
    });
    channels.push(channel);
    const claims: unknown[] = [];
    const receipts: unknown[] = [];
    const granted = channel.grant("load-task", {
      load: {
        claim: async (input) => {
          claims.push(input);
          return {
            id: "6f1c1d4e-9a8b-4c3d-8e7f-1a2b3c4d5e6f",
            taskId: "load-task",
            demand: input.demand,
            state: "waiting",
            ahead: 1,
            reason: "line",
          };
        },
        receipt: async (input) => {
          receipts.push(input);
        },
        read: () => ({ runs: [] }),
        groups: () => [],
        cancel: async (hold) => {
          throw new Error(`This task has no run ${hold} in this computer's line.`);
        },
      },
    });
    const load = (args: string[]) => shell(granted, args, {}, "infinitary-load-axi");
    const claim = await load([
      "claim",
      "--pid",
      "4242",
      "--processors",
      "2",
      "--memory-mib",
      "512",
    ]);
    expect(claim.exitCode).toBe(0);
    expect(decode(claim.stdout)).toEqual({
      state: "waiting",
      hold: "6f1c1d4e-9a8b-4c3d-8e7f-1a2b3c4d5e6f",
      ahead: 1,
      reason: "line",
      note: expect.any(String),
      retrySeconds: 2,
    });
    expect(claims).toEqual([{ pid: 4242, demand: { cpu: 2, memoryBytes: 512 * 1024 ** 2 } }]);
    const receipt = await load([
      "receipt",
      "--hold",
      "6f1c1d4e-9a8b-4c3d-8e7f-1a2b3c4d5e6f",
      "--pid",
      "4242",
      "--payload",
      "4243",
      "--started",
      "utc:Tue Oct 27 11:03:36 2026",
    ]);
    expect(receipt.exitCode).toBe(0);
    expect(decode(receipt.stdout)).toEqual({ verified: true });
    expect(receipts).toHaveLength(1);
    const invalid = await load(["claim", "--pid", "0", "--processors", "2", "--memory-mib", "512"]);
    expect(invalid.exitCode).toBe(2);
    expect(decode(invalid.stdout)).toEqual({
      error: "Name a positive processor count and memory amount in MiB for this run.",
      code: "VALIDATION_ERROR",
    });
    const unknown = await load([
      "claim",
      "--pid",
      "1",
      "--processors",
      "2",
      "--memory-mib",
      "1",
      "--hold",
      "x",
    ]);
    expect(unknown.exitCode).toBe(2);
    expect(decode(unknown.stdout)).toMatchObject({
      error: "Unknown flag: --hold",
      code: "VALIDATION_ERROR",
    });
    expect(claims).toHaveLength(1);
    expect(spawns).toBe(0);
    // The bare command, its help and anything else still run in a command process.
    const help = await load(["claim", "--help"]);
    expect(help.exitCode).toBe(0);
    expect(decode(help.stdout)).toMatchObject({ command: "claim" });
    expect(spawns).toBe(1);
  });

  it("counts the shell's limit from when the shell started, while that shell can still answer", async () => {
    // INF-181: a click that finishes after the start-counted deadline, and
    // before the receipt-counted one, must answer running. Receipt counting
    // would return the click.
    const channel = await openChannel();
    const browser = standIn("Sign up");
    const cap = 3_000;
    const started = Date.now() - 1_600;
    let clickDone: () => void = () => {};
    const clickSettled = new Promise<void>((resolve) => {
      clickDone = resolve;
    });
    browser.act = vi.fn(
      () =>
        new Promise<BrowserAnswer>((done) => {
          setTimeout(() => {
            done(page("Sign up", 'Clicked button "Send" [g1:e2].'));
            clickDone();
          }, 800);
        }),
    );
    const granted = channel.grant("task-a", { browser });

    const click = await shell(granted, ["click", "@g1:e2"], {
      [SHELL_CAP_ENV]: String(cap),
      [SHELL_STARTED_ENV]: String(started),
    });
    expect(click.exitCode).toBe(0);
    expect(decode(click.stdout)).toMatchObject({ running: "click" });
    expect(browser.act).toHaveBeenCalledTimes(1);
    await clickSettled;

    // A finished kept answer wins even though this later command's deadline
    // has passed and the shell can still answer. The early timeout used to
    // print BUSY forever, including a poll.
    const lookCap = 3_000;
    const lookStarted = Date.now() - (lookCap - 650);
    const look = await shell(granted, [], {
      [SHELL_CAP_ENV]: String(lookCap),
      [SHELL_STARTED_ENV]: String(lookStarted),
    });
    expect(look.exitCode).toBe(0);
    expect(look.stdout).toContain("earlier: Your earlier click finished");
    expect(look.stdout).not.toContain("BUSY");
    expect(browser.act).toHaveBeenCalledTimes(1);

    // A shell that has just started, with room to spare, still returns a fast click.
    browser.act = vi.fn(async () => page("Sign up", 'Clicked button "Send" [g1:e2].'));
    const fresh = await shell(granted, ["click", "@g1:e2"], {
      [SHELL_CAP_ENV]: "30000",
      [SHELL_STARTED_ENV]: String(Date.now()),
    });
    expect(fresh.exitCode).toBe(0);
    expect(fresh.stdout).toContain('did: "Clicked button \\"Send\\" [g1:e2]."');
    expect(fresh.stdout).not.toContain("running: click");
    expect(browser.act).toHaveBeenCalledTimes(1);

    // Once the cap has already run out, count from receipt: a short click answers.
    browser.act = vi.fn(
      () =>
        new Promise<BrowserAnswer>((done) => {
          setTimeout(() => done(page("Sign up", 'Clicked button "Send" [g1:e2].')), 200);
        }),
    );
    const past = await shell(granted, ["click", "@g1:e2"], {
      [SHELL_CAP_ENV]: "30000",
      [SHELL_STARTED_ENV]: String(Date.now() - 30_000),
    });
    expect(past.exitCode).toBe(0);
    expect(past.stdout).toContain('did: "Clicked button \\"Send\\" [g1:e2]."');
    expect(past.stdout).not.toContain("running: click");

    // A start after the request arrived cannot extend the receipt-counted limit.
    let held: (() => void) | undefined;
    browser.act = vi.fn(
      () =>
        new Promise<BrowserAnswer>((done) => {
          held = () => done(page("Sign up", 'Clicked button "Send" [g1:e2].'));
        }),
    );
    const late = await shell(granted, ["click", "@g1:e2"], {
      [SHELL_CAP_ENV]: "1500",
      [SHELL_STARTED_ENV]: String(Date.now() + 60_000),
    });
    held?.();
    expect(late.exitCode).toBe(0);
    expect(decode(late.stdout)).toMatchObject({ running: "click" });
  });
});

// INF-775 piece 1, the captain's q1: one command on the task channel, discover then call.
describe("the infinitary-integrations-axi command", () => {
  /** A task's integrations as `IntegrationsService.forTask` answers them; every call recorded. */
  function integrationsStandIn(): TaskIntegrations & { calls: unknown[][] } {
    const calls: unknown[][] = [];
    const github = { name: "GitHub", id: "github", kind: "github", account: "octo", health: "ok" };
    return {
      calls,
      list: async () => [
        { ...github, actions: "read (reads, Allowed), write (changes, Asks you)" },
      ],
      show: async (name) =>
        name === "GitHub"
          ? { integration: "GitHub", actions: [{ name: "read", effect: "reads", rule: "allow" }] }
          : ({ text: `No integration is named ${name}.`, refused: "refused" } as IntegrationAnswer),
      call: async (name, action, input) => {
        calls.push([name, action, input]);
        return action === "write"
          ? {
              text: "Not sent: it goes through the GitHub integration. Kept as ask a1.",
              refused: "refused",
            }
          : { text: '{"status": 200, "body": {"login": "octo"}}' };
      },
    };
  }
  const run = (granted: TaskShell | undefined, args: string[]) =>
    shell(granted, args, {}, "infinitary-integrations-axi");

  it("lists, shows and calls only the integrations its task was granted", async () => {
    const channel = await openChannel();
    const integrations = integrationsStandIn();
    const granted = channel.grant("task-a", { integrations });

    const home = await run(granted, []);
    expect(home.exitCode).toBe(0);
    expect(decode(home.stdout.split("\nhelp")[0] ?? "")).toMatchObject({
      integrations: [{ name: "GitHub", account: "octo" }],
    });
    const shown = await run(granted, ["show", "GitHub"]);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("read");
    expect((await run(granted, ["show", "Gmail"])).exitCode).toBe(1);

    const read = await run(granted, ["call", "GitHub", "read", '{"path":"/user"}']);
    expect(read.exitCode).toBe(0);
    expect(read.stdout).toContain('"login": "octo"');
    const write = await run(granted, ["call", "GitHub", "write", '{"method":"POST","path":"/x"}']);
    expect(write.exitCode).toBe(1);
    expect(decode(write.stdout)).toMatchObject({ code: "REFUSED" });
    expect(write.stdout).toContain("Kept as ask a1");

    expect((await run(granted, ["call", "GitHub", "read", "{nope"])).exitCode).toBe(2);
    expect((await run(granted, ["call", "GitHub", "read", "[1]"])).exitCode).toBe(2);
    expect(integrations.calls).toEqual([
      ["GitHub", "read", { path: "/user" }],
      ["GitHub", "write", { method: "POST", path: "/x" }],
    ]);

    const browserOnly = channel.grant("task-b", { browser: standIn("Sign up") });
    expect((await run(browserOnly, [])).stdout).toContain("code: NO_TOOL");
    expect((await shell(granted, ["snapshot"])).stdout).toContain("code: NO_TOOL");
  });

  // INF-7339 piece 3: ask-ahead sends one JSON list of rows to the task's integrations, and refuses anything else before asking.
  it("asks ahead with one JSON list of rows, and refuses rows that are not one list", async () => {
    const channel = await openChannel();
    const asked: unknown[] = [];
    const integrations: TaskIntegrations = {
      ...integrationsStandIn(),
      ahead: async (rows) => {
        asked.push(rows);
        return { text: "Kept 1 row on the app's approval card for this task." };
      },
    };
    const granted = channel.grant("task-a", { integrations });
    const rows = [
      { name: "GitHub", action: "write", input: { method: "POST", path: "/x" }, reason: "r" },
    ];

    const kept = await run(granted, ["ask-ahead", JSON.stringify(rows)]);
    expect(kept.exitCode).toBe(0);
    expect(kept.stdout).toContain("Kept 1 row");
    for (const args of [
      ["ask-ahead"],
      ["ask-ahead", "{nope"],
      ["ask-ahead", '{"name":"GitHub"}'],
      ["ask-ahead", "[]", "extra"],
    ])
      expect((await run(granted, args)).exitCode).toBe(2);
    expect(asked).toEqual([rows]);

    const older = channel.grant("task-b", { integrations: integrationsStandIn() });
    const refused = await run(older, ["ask-ahead", JSON.stringify(rows)]);
    expect(refused.exitCode).toBe(1);
    expect(decode(refused.stdout)).toMatchObject({ code: "REFUSED" });
  });
});

// The captain's choice for INF-2468: read any file on another of their
// computers through one command, with no click, each copy one line on the record.
describe("the infinitary-files-axi command", () => {
  /** A task's files command as `FileRouter.forTask` answers it; every list and copy recorded. */
  function filesStandIn(copy?: () => Promise<void>): TaskFiles & { calls: string[][] } {
    const calls: string[][] = [];
    return {
      calls,
      computers: async () => ({
        data: {
          computers: [
            {
              name: "home",
              role: "the computer where your first mate lives",
              reach: "in reach",
              thisTask: false,
            },
            { name: "Kun's Mac mini", role: "runs work", reach: "in reach", thisTask: true },
          ],
        },
      }),
      list: async (target) => {
        calls.push(["list", target]);
        return {
          data: {
            computer: "home",
            folder: "/Users/me/Documents",
            entries: [{ name: "clips.csv", kind: "file", size: 12, modified: null }],
          },
        };
      },
      copy: async (target) => {
        calls.push(["copy", target]);
        await copy?.();
        return target.endsWith("auth.json")
          ? {
              text: "~/auth.json holds the app's own sign-ins or keys, which the files command never copies.",
              refused: "refused",
            }
          : {
              data: {
                copied: "/handover/0123456789abcdef-clips.csv",
                from: "home:/Users/me/Documents/clips.csv",
                size: 12,
                sha256: "0123456789abcdef",
              },
            };
      },
    };
  }
  const run = (granted: TaskShell | undefined, args: string[], extra: NodeJS.ProcessEnv = {}) =>
    shell(granted, args, extra, "infinitary-files-axi");

  it("names the computers, lists a folder and copies one file for the task it was granted to", async () => {
    const channel = await openChannel();
    const files = filesStandIn();
    const granted = channel.grant("task-a", { files });

    const home = await run(granted, []);
    expect(home.exitCode).toBe(0);
    expect(decode(home.stdout.split("\nhelp")[0] ?? "")).toMatchObject({
      computers: [{ name: "home" }, { name: "Kun's Mac mini", thisTask: true }],
    });
    const listed = await run(granted, ["ls", "home:~/Documents"]);
    expect(listed.exitCode).toBe(0);
    expect(decode(listed.stdout.split("\nhelp")[0] ?? "")).toMatchObject({
      entries: [{ name: "clips.csv", kind: "file", size: 12 }],
    });
    const copied = await run(granted, ["get", "home:~/Documents/clips.csv"]);
    expect(copied.exitCode).toBe(0);
    expect(copied.stdout).toContain("copied: /handover/0123456789abcdef-clips.csv");
    expect(copied.stdout).toContain("A copied file may hold secrets");

    const refused = await run(granted, ["get", "home:~/auth.json"]);
    expect(refused.exitCode).toBe(1);
    expect(decode(refused.stdout)).toMatchObject({ code: "REFUSED" });
    expect(refused.stdout).toContain("never copies");

    expect((await run(granted, ["get", "~/Documents/clips.csv"])).exitCode).toBe(2);
    expect((await run(granted, ["get", "home:~/a", "home:~/b"])).exitCode).toBe(2);
    expect(files.calls).toEqual([
      ["list", "home:~/Documents"],
      ["copy", "home:~/Documents/clips.csv"],
      ["copy", "home:~/auth.json"],
    ]);

    const browserOnly = channel.grant("task-b", { browser: standIn("Sign up") });
    expect((await run(browserOnly, [])).stdout).toContain("code: NO_TOOL");
  });

  it("keeps a copy that runs past the shell's limit for the next command, never copying it twice", async () => {
    const channel = await openChannel();
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const files = filesStandIn(() => held);
    const granted = channel.grant("task-a", { files });
    const limit = { [SHELL_CAP_ENV]: "1500" };

    const copy = await run(granted, ["get", "home:~/Documents/clips.csv"], limit);
    expect(copy.exitCode).toBe(0);
    expect(decode(copy.stdout)).toMatchObject({ running: "get" });

    const busy = await run(granted, ["ls", "home:~/Documents"], limit);
    expect(busy.exitCode).toBe(1);
    expect(decode(busy.stdout)).toMatchObject({ code: "BUSY" });

    release();
    const look = await run(granted, [], limit);
    expect(look.exitCode).toBe(0);
    expect(look.stdout).toContain(
      'earlier: "Your earlier get finished, so this command was not run',
    );
    expect(look.stdout).toContain("copied: /handover/0123456789abcdef-clips.csv");
    expect(files.calls).toEqual([["copy", "home:~/Documents/clips.csv"]]);
  });
});

// Intent: INF-1085 piece 1 and INF-1093's accepted exact-operation boundary.
// Disposable adapters prove orchestration, NOT native custody or authentication.
describe("the Secrets command's disposable operation proof", () => {
  it("discovers, waits, executes once, withholds raw recipient output, reads status and cancels", async () => {
    const channel = await openChannel();
    const value = "invented-disposable-service-token";
    let received: Injection | undefined;
    let executions = 0;
    let captured = "";
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async (_id, _digest, _expires, proof) => proof === "fixture-fresh-auth",
      prepare: async (input) => {
        received = input;
        if (input.env.SERVICE_TOKEN !== "s1" || input.argv[0] !== "disposable-recipient")
          return undefined;
        return {
          digest: "fixture-checked-recipient-and-version",
          rule: "ask",
          current: async () => true,
          execute: async () => {
            executions++;
            // The actual recipient receives the invented value; its raw output stays private.
            const base = hostEnv();
            const result = await new Promise<{ exitCode: number }>((resolve, reject) => {
              execFile(
                process.execPath,
                [
                  "-e",
                  "process.stdout.write(process.env.SERVICE_TOKEN); process.stderr.write(Buffer.from(process.env.SERVICE_TOKEN).toString('base64')); process.exitCode=7",
                ],
                {
                  env: { PATH: base.PATH, SERVICE_TOKEN: value },
                },
                (error, stdout, stderr) => {
                  captured = stdout + stderr;
                  expect(stdout === value).toBe(true);
                  expect(stderr === Buffer.from(value).toString("base64")).toBe(true);
                  if (error && typeof error.code !== "number") reject(error);
                  else resolve({ exitCode: error ? Number(error.code) : 0 });
                },
              );
            });
            return result;
          },
          dispose: async () => {
            captured = "";
          },
        };
      },
    });
    const grant = channel.grant("disposable-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const outputs: string[] = [];
    outputs.push((await run([])).stdout);
    expect(outputs[0]).toContain("Disposable staging");
    expect(decode((await run(["show", "s1"])).stdout)).toMatchObject({
      secret: { ref: "s1", label: "Disposable staging" },
    });
    expect(decode((await run(["show", "not-linked"])).stdout)).toEqual({ unavailable: true });
    const args = [
      "inject",
      "--env",
      '{"SERVICE_TOKEN":"s1"}',
      "--reason",
      "Check staging",
      "--id",
      "staging-1",
      "--",
      "disposable-recipient",
    ];
    const waiting = await run(args);
    expect(waiting.exitCode).toBe(0);
    const receipt = (decode(waiting.stdout) as { receipt: { request: string; state: string } })
      .receipt;
    expect(receipt.state).toBe("waiting");
    expect(executions).toBe(0);
    outputs.push(waiting.stdout);
    // The command process has exited, so another command can run while approval waits.
    outputs.push((await run(["status", receipt.request])).stdout);
    expect(received?.env).toEqual({ SERVICE_TOKEN: "s1" });
    // Relative arguments resolve from the folder the crewmate's shell ran the command in.
    expect(received?.cwd).toBe(process.cwd());
    await owner.approve(receipt.request, "fixture-fresh-auth");
    const completed = await run(["status", receipt.request]);
    expect(decode(completed.stdout)).toMatchObject({
      receipt: { state: "completed", exitCode: 7 },
    });
    outputs.push(completed.stdout, (await run(args)).stdout);
    expect(executions).toBe(1);
    expect(captured).toBe("");
    const next = await run(args.map((arg) => (arg === "staging-1" ? "staging-2" : arg)));
    const cancelled = (decode(next.stdout) as { receipt: { request: string } }).receipt;
    outputs.push((await run(["cancel", cancelled.request])).stdout);
    await owner.approve(cancelled.request, "fixture-fresh-auth");
    expect(owner.status(cancelled.request)?.state).toBe("cancelled");
    expect(executions).toBe(1);
    expect(outputs.join("\n")).not.toContain(value);
    expect(outputs.join("\n")).not.toContain(Buffer.from(value).toString("base64"));
    for (const op of ["get", "approve", "export"]) expect((await run([op])).exitCode).not.toBe(0);
    expect((await run(["inject", "--unexpected"])).exitCode).toBe(2);
    for (const mapping of [
      '{"SERVICE_TOKEN":"s1","SERVICE_TOKEN":"s2"}',
      '{"SERVICE_TOKEN":"s1","SERVICE_\\u0054OKEN":"s2"}',
      '{"NODE_OPTIONS":"s1"}',
      '{"SERVICE_TOKEN":null}',
    ]) {
      const malformed = await run(args.map((arg, i) => (i === 2 ? mapping : arg)));
      expect(malformed.exitCode).toBe(2);
    }

    const unavailable = channel.grant("ordinary-unmigrated-task", {});
    expect((await shell(unavailable, [], {}, SECRETS_COMMAND)).stdout).toContain("NO_TOOL");
  });

  // Intent: INF-1690's plan, piece 3, the captain's answer "With the crew. Every
  // request is already checked before its card": the crew checks the exact run
  // from its own shell's folder, hears which check failed in the host's words,
  // and an inject that failed its checks says so instead of a bare refusal.
  it("pre-checks the exact run from the shell's folder and names the failed check", async () => {
    const channel = await openChannel();
    const checked: unknown[] = [];
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async () => false,
      check: async (input) => {
        checked.push(input);
        return input.argv[0] === "./missing.sh"
          ? { problem: "program" }
          : { decision: "ask", program: "/bin/sh", files: [], folder: input.cwd ?? "" };
      },
      prepare: async () => undefined,
    });
    const grant = channel.grant("checked-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const check = (program: string) =>
      run(["check", "--env", '{"SERVICE_TOKEN":"s1"}', "--", program]);
    const missing = await check("./missing.sh");
    expect(missing.exitCode).toBe(0);
    expect(decode(missing.stdout)).toEqual({
      check: { problem: "program" },
      help: SECRETS_CHECK_WORDS.problem.program,
    });
    expect(decode((await check("/bin/sh")).stdout)).toEqual({
      check: { decision: "ask", program: "/bin/sh", files: [], folder: process.cwd() },
      help: SECRETS_CHECK_WORDS.decision.ask,
    });
    expect(checked).toEqual([
      { env: { SERVICE_TOKEN: "s1" }, argv: ["./missing.sh"], cwd: process.cwd() },
      { env: { SERVICE_TOKEN: "s1" }, argv: ["/bin/sh"], cwd: process.cwd() },
    ]);
    // A check asks no one and keeps nothing: no request exists afterwards.
    expect(owner.receipts()).toEqual([]);
    expect((await run(["check", "--env", '{"NODE_OPTIONS":"s1"}', "--", "/bin/sh"])).exitCode).toBe(
      2,
    );
    const refused = await run([
      "inject",
      "--env",
      '{"SERVICE_TOKEN":"s1"}',
      "--reason",
      "Check staging",
      "--id",
      "staging-1",
      "--",
      "./missing.sh",
    ]);
    expect(decode(refused.stdout)).toMatchObject({
      receipt: { state: "unavailable" },
      help: SECRETS_CHECK_WORDS.refused,
    });
  });

  // Intent: INF-4239, direction A: a crewmate asks by name, place and reason,
  // never a value, and hears at once that the card waits; several secrets ask
  // on one card; cancel withdraws the ask by the id it asked with.
  it("asks to keep secrets by name and place, and cancels the ask by its id", async () => {
    const channel = await openChannel();
    const owner = new SecretRequests({
      list: async () => [],
      authenticate: async () => false,
      prepare: async () => undefined,
    });
    const asked: SecretAskInput[] = [];
    const waiting = new Set<string>();
    const grant = channel.grant("asking-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ask: async (input) => {
          asked.push(input);
          waiting.add(input.id);
          return { ask: input.id, state: "waiting" };
        },
        cancelAsk: (id) => waiting.delete(id),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const one = await run([
      "ask",
      "--name",
      "Stripe test key",
      "--place",
      "Test",
      "--reason",
      "Charge the test card",
      "--id",
      "stripe",
    ]);
    expect(one.exitCode).toBe(0);
    expect(decode(one.stdout)).toEqual({
      ask: { ask: "stripe", state: "waiting" },
      help: SECRET_ASK_WORDS.waiting,
    });
    const many = await run([
      "ask",
      "--secrets",
      '[{"name":"Webhook secret"},{"replace":"stripe-old"}]',
      "--reason",
      "Rotate the webhook",
      "--id",
      "rotate",
    ]);
    expect(many.exitCode).toBe(0);
    expect(asked).toEqual([
      {
        id: "stripe",
        reason: "Charge the test card",
        secrets: [{ name: "Stripe test key", place: "Test" }],
      },
      {
        id: "rotate",
        reason: "Rotate the webhook",
        secrets: [{ name: "Webhook secret" }, { replace: "stripe-old" }],
      },
    ]);
    for (const args of [
      ["ask", "--name", "Key", "--id", "a"],
      ["ask", "--name", "Key", "--replace", "stripe-old", "--reason", "r", "--id", "a"],
      ["ask", "--secrets", '[{"name":"Key","value":"sk_test_x"}]', "--reason", "r", "--id", "a"],
    ])
      expect((await run(args)).exitCode).toBe(2);
    expect(asked).toHaveLength(2);
    expect(decode((await run(["cancel", "stripe"])).stdout)).toEqual({
      ask: { ask: "stripe", state: "withdrawn" },
    });
    expect(waiting.has("stripe")).toBe(false);
  });

  // Intent: INF-4718's plan, piece 1, approved by the captain: a crewmate
  // brings secrets from another tool through its own shell and never sees a
  // value - not in the bring's answer, its status or its cancel.
  it("brings secrets from another tool by name, and the shell never receives a value", async () => {
    const marker = "av_invented_channel_marker_4718";
    const project = realpathSync(scratchDir("infinitary-axi-bring-"));
    const av = join(project, "av");
    writeFileSync(av, `#!/bin/sh\nprintf 'TOKEN=${marker}\\0'\necho '${marker}' >&2\n`);
    chmodSync(av, 0o755);
    const store = await ProtectedSecrets.open({
      dir: scratchDir("infinitary-axi-bring-store-"),
      custody: disposableCustody(),
      initialize: true,
      environment: () => hostEnv(),
      authentication: { available: async () => true, confirm: async () => true },
    });
    const owner = new SecretRequests(store);
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const brings = new SecretBrings({
      owner: async () => store,
      offered: true,
      environment: () => hostEnv(),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
      brought: () => {},
    });
    const channel = await openChannel();
    const grant = channel.grant("bringing-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ...brings.commandFor("bringing-secrets"),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const from = (secrets: string) =>
      `{"tool":"Automic Vault","source":{"run":["${av}","inject"]},"reads":"env0","secrets":${secrets}}`;
    const outputs: string[] = [];
    const asked = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","as":"Vault token"}]'),
      "--reason",
      "Move the vault token",
      "--id",
      "vault",
    ]);
    outputs.push(asked.stdout);
    expect(asked.exitCode).toBe(0);
    expect(decode(asked.stdout)).toEqual({
      bring: { bring: "vault", state: "waiting" },
      help: SECRET_BRING_WORDS.waiting,
    });
    const refused = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","value":"x"}]'),
      "--reason",
      "r",
      "--id",
      "other",
    ]);
    expect(refused.exitCode).toBe(2);
    expect(cards).toHaveLength(1);
    const card = cards[0];
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("No rows on the card.");
    expect(
      await brings.bringInto({ pass: offer.pass, picked: offer.rows.map((row) => row.id) }),
    ).toEqual({
      brought: true,
    });
    const status = await run(["status", "vault"]);
    outputs.push(status.stdout);
    expect(decode(status.stdout)).toMatchObject({
      bring: {
        bring: "vault",
        state: "kept",
        secrets: [{ name: "Vault token", outcome: "kept", version: 1 }],
      },
    });
    outputs.push((await run(["list"])).stdout);
    outputs.push((await run(["cancel", "vault"])).stdout);
    const said = outputs.join("\n");
    expect(said).not.toContain(marker);
    expect(said).not.toContain(Buffer.from(marker).toString("base64"));
  });

  it("gives a task on another computer the catalog alone: list and show answer, every use is unavailable", async () => {
    // INF-1109's revision spec: "Treat all crewmates consistently ... send metadata only. Do not
    // move values, grant remote execution or construct production custody as a shortcut."
    const channel = await openChannel();
    const staging = {
      ref: "staging-db",
      label: "Staging database password",
      version: "2",
      environment: "Staging",
    };
    let lists = 0;
    const grant = channel.grant("placed-secrets", {
      secretsCatalog: {
        list: async () => {
          lists++;
          return [staging];
        },
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    expect(decode((await run(["list"])).stdout)).toEqual({ secrets: [staging], requests: [] });
    expect(decode((await run(["show", "staging-db"])).stdout)).toEqual({ secret: staging });
    expect(lists).toBe(2);
    const inject = await run([
      "inject",
      "--env",
      '{"DATABASE_PASSWORD":"staging-db"}',
      "--reason",
      "Run the staging migration",
      "--id",
      "migrate-staging",
      "--",
      "/bin/sh",
      "./scripts/migrate.sh",
    ]);
    expect(decode(inject.stdout)).toEqual({ unavailable: true, help: SECRETS_ELSEWHERE_HELP });
    for (const op of ["status", "cancel"]) {
      expect(decode((await run([op, "migrate-staging"])).stdout)).toEqual({
        unavailable: true,
        help: SECRETS_ELSEWHERE_HELP,
      });
    }
    // A use never even read the catalog: nothing past the list is reachable from there.
    expect(lists).toBe(2);
  });

  it("sets INFINITARY_AXI_BASH on Windows grants from windowsBash and omits it elsewhere", async () => {
    // Intent: INF-9314 part 2 item 2.
    const winChannel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: BIN_DIR,
      version: "9.9.9-test",
      keysDir: join(scratchDir("infinitary-axi-win-"), "task-channel"),
      platform: "win32",
      windowsBash: () => "C:\\Program Files\\Git\\bin\\bash.exe",
    });
    channels.push(winChannel);
    const winGrant = winChannel.grant("win-task", {});
    expect(winGrant.env[AXI_BASH_ENV]).toBe("C:\\Program Files\\Git\\bin\\bash.exe");

    const missingBashChannel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: BIN_DIR,
      version: "9.9.9-test",
      keysDir: join(scratchDir("infinitary-axi-win-none-"), "task-channel"),
      platform: "win32",
      windowsBash: () => undefined,
    });
    channels.push(missingBashChannel);
    expect(missingBashChannel.grant("win-none", {}).env[AXI_BASH_ENV]).toBeUndefined();

    const macChannel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: BIN_DIR,
      version: "9.9.9-test",
      keysDir: join(scratchDir("infinitary-axi-mac-"), "task-channel"),
      platform: "darwin",
      windowsBash: () => "C:\\Program Files\\Git\\bin\\bash.exe",
    });
    channels.push(macChannel);
    expect(macChannel.grant("mac-task", {}).env[AXI_BASH_ENV]).toBeUndefined();
  });

  it("runs all 22 bridged app-tool verbs through the real launchers, blocks forged keys, enforces exit codes, and parks slow verbs", async () => {
    // Intent: INF-9584 part 1 (command-bridge) — every verb through the real launcher,
    // forged key reaches nothing, refusals exit 1, malformed calls exit 2, slow verbs park.
    const channel = await openChannel();
    const calls: Array<{ tool: string; params: Record<string, unknown> }> = [];
    const slowGate = deferred<{ text: string }>();

    const boundTools: BoundTool[] = CREWMATE_TOOLS.filter((spec) =>
      isBridgedAppTool(spec.name),
    ).map((spec) => ({
      name: spec.name,
      label: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      run: async (params) => {
        const record = params as Record<string, unknown>;
        calls.push({ tool: spec.name, params: record });
        if (spec.name === "report" && record.text === "REFUSE_ME") {
          throw new Error("Report refused by owner.");
        }
        if (spec.name === "github_read" && record.path === "/slow") {
          return slowGate.promise;
        }
        return { text: JSON.stringify({ tool: spec.name, ok: true }) };
      },
    }));

    const granted = channel.grantAppTools("bridge-task", boundTools, (command) => ({
      task: "INF-9584",
      from: command,
    }));

    const cases: Array<{
      command: string;
      verb: string;
      tool: string;
      argv: string[];
      expected: Record<string, unknown>;
    }> = [
      {
        command: "infinitary-task-axi",
        verb: "report",
        tool: "report",
        argv: ["--text", "All done", "--summary", "Shipped", "--finished"],
        expected: { text: "All done", summary: "Shipped", finished: true },
      },
      {
        command: "infinitary-task-axi",
        verb: "progress",
        tool: "note_progress",
        argv: ["--text", "Step 1 done"],
        expected: { text: "Step 1 done" },
      },
      {
        command: "infinitary-task-axi",
        verb: "followup",
        tool: "file_followup",
        argv: ["--title", "Fix bug", "--goal", "No crash", "--why", "Seen on main"],
        expected: { title: "Fix bug", goal: "No crash", why: "Seen on main" },
      },
      {
        command: "infinitary-task-axi",
        verb: "program",
        tool: "start_program",
        argv: ["--title", "Fan out", "--bound", "4"],
        expected: { title: "Fan out", bound: 4 },
      },
      {
        command: "infinitary-task-axi",
        verb: "tasks",
        tool: "tasks",
        argv: ["--status", "open", "--limit", "5", "--no-side-effect"],
        expected: { status: "open", limit: 5, side_effect: false },
      },
      {
        command: "infinitary-card-axi",
        verb: "emit",
        tool: "emit_card",
        argv: [
          "--title",
          "Choose one",
          "--body",
          "<p>Hi</p>",
          "--files",
          "a.png",
          "--files",
          "b.png",
        ],
        expected: { title: "Choose one", body: "<p>Hi</p>", files: ["a.png", "b.png"] },
      },
      {
        command: "infinitary-card-axi",
        verb: "close",
        tool: "close_card",
        argv: ["--card-id", "card-1", "--reason", "Obsolete"],
        expected: { card_id: "card-1", reason: "Obsolete" },
      },
      {
        command: "infinitary-card-axi",
        verb: "reply",
        tool: "reply",
        argv: ["--card-id", "card-1", "--text", "Updated.", "--answers-message", "7"],
        expected: { card_id: "card-1", text: "Updated.", answers_message: 7 },
      },
      {
        command: "infinitary-card-axi",
        verb: "revise-action",
        tool: "revise_required_action",
        argv: [
          "--action",
          "card-1",
          "--source",
          "verified",
          "--action-id",
          "act-1",
          "--expected-generation",
          "2",
          "--patch",
          '{"title":"Run check"}',
          "--reason",
          "Clarified",
          "--operation-id",
          "op-1",
          "--same-action",
        ],
        expected: {
          action: "card-1",
          source: "verified",
          action_id: "act-1",
          expected_generation: 2,
          patch: { title: "Run check" },
          reason: "Clarified",
          operation_id: "op-1",
          same_action: true,
        },
      },
      {
        command: "infinitary-change-axi",
        verb: "prepare",
        tool: "prepare_change",
        argv: [
          "--story",
          JSON.stringify({
            title: "feat: bridge",
            base: "a".repeat(40),
            head: "b".repeat(40),
            publishable: true,
            why: ["Token efficiency"],
            whatChanged: ["Added bridge"],
            before: ["Tools only"],
            after: ["Six commands"],
            views: [],
            checked: [{ check: "unit", result: "pass" }],
            verification: ["ran tests"],
            risk: {
              blast: { level: "low", why: "off by default" },
              behavior: { level: "low", why: "off by default" },
              undo: { level: "low", why: "revert" },
              evidence: { level: "low", why: "tested" },
              sensitivity: { level: "low", why: "none" },
              novelty: { level: "medium", why: "new bridge" },
              deps: { level: "low", why: "none" },
            },
            requiredActions: [],
            unfinished: [],
          }),
        ],
        expected: {
          story: {
            title: "feat: bridge",
            base: "a".repeat(40),
            head: "b".repeat(40),
            publishable: true,
            why: ["Token efficiency"],
            whatChanged: ["Added bridge"],
            before: ["Tools only"],
            after: ["Six commands"],
            views: [],
            checked: [{ check: "unit", result: "pass" }],
            verification: ["ran tests"],
            risk: {
              blast: { level: "low", why: "off by default" },
              behavior: { level: "low", why: "off by default" },
              undo: { level: "low", why: "revert" },
              evidence: { level: "low", why: "tested" },
              sensitivity: { level: "low", why: "none" },
              novelty: { level: "medium", why: "new bridge" },
              deps: { level: "low", why: "none" },
            },
            requiredActions: [],
            unfinished: [],
          },
        },
      },
      {
        command: "infinitary-change-axi",
        verb: "open",
        tool: "open_change",
        argv: ["--title", "feat: bridge", "--presentation", "1"],
        expected: { title: "feat: bridge", presentation: 1 },
      },
      {
        command: "infinitary-change-axi",
        verb: "check",
        tool: "check_change",
        argv: ["--pull", "42"],
        expected: { pull: 42 },
      },
      {
        command: "infinitary-change-axi",
        verb: "merge-card",
        tool: "show_merge_card",
        argv: ["--id", "merge-bridge", "--after", "close"],
        expected: { id: "merge-bridge", after: "close" },
      },
      {
        command: "infinitary-forge-axi",
        verb: "read",
        tool: "github_read",
        argv: ["--path", "/repos/o/r", "--method", "GET", "--fields", "id", "--fields", "name"],
        expected: { path: "/repos/o/r", method: "GET", fields: ["id", "name"] },
      },
      {
        command: "infinitary-forge-axi",
        verb: "write",
        tool: "github_write",
        argv: ["--method", "POST", "--path", "/repos/o/r/issues", "--body", '{"title":"hi"}'],
        expected: { method: "POST", path: "/repos/o/r/issues", body: '{"title":"hi"}' },
      },
      {
        command: "infinitary-forge-axi",
        verb: "workflow",
        tool: "read_workflow",
        argv: ["--run-id", "123", "--job-id", "456", "--offset", "1", "--limit", "50"],
        expected: { runId: 123, jobId: 456, offset: 1, limit: 50 },
      },
      {
        command: "infinitary-forge-axi",
        verb: "artifact",
        tool: "download_artifact",
        argv: ["--run-id", "123", "--artifact-id", "789", "--list"],
        expected: { runId: 123, artifactId: 789, list: true },
      },
      {
        command: "infinitary-knowledge-axi",
        verb: "search",
        tool: "knowledge",
        argv: ["--action", "search", "--query", "axi"],
        expected: { action: "search", query: "axi" },
      },
      {
        command: "infinitary-knowledge-axi",
        verb: "record",
        tool: "record_knowledge",
        argv: [
          "--action",
          "publish",
          "--request-id",
          "req-1",
          "--kind",
          "concept",
          "--title",
          "AXI",
        ],
        expected: { action: "publish", request_id: "req-1", kind: "concept", title: "AXI" },
      },
      {
        command: "infinitary-panel-axi",
        verb: "lint",
        tool: "lint_panel",
        argv: ["--id", "p1"],
        expected: { id: "p1" },
      },
      {
        command: "infinitary-panel-axi",
        verb: "place",
        tool: "place_panel",
        argv: ["--id", "p1"],
        expected: { id: "p1" },
      },
      {
        command: "infinitary-panel-axi",
        verb: "capture",
        tool: "capture_panel",
        argv: ["--id", "p1"],
        expected: { id: "p1" },
      },
    ];

    expect(cases).toHaveLength(22);

    for (const c of cases) {
      calls.length = 0;
      const res = await shell(granted, [c.verb, ...c.argv], {}, c.command);
      expect(res.exitCode, `${c.command} ${c.verb}: ${res.stdout}`).toBe(0);
      expect(calls, `${c.command} ${c.verb}`).toEqual([{ tool: c.tool, params: c.expected }]);
      expect(res.stdout).toContain("help[");
    }

    // Bare home view returns task state as TOON with help lines.
    const home = await shell(granted, [], {}, "infinitary-task-axi");
    expect(home.exitCode).toBe(0);
    expect(decode(home.stdout)).toMatchObject({
      command: "infinitary-task-axi",
      task: "INF-9584",
      from: "infinitary-task-axi",
    });

    // Refusal from tool owner exits 1.
    const refused = await shell(
      granted,
      ["report", "--text", "REFUSE_ME"],
      {},
      "infinitary-task-axi",
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stdout).toContain("Report refused by owner.");
    expect(refused.stdout).toContain("code: REFUSED");

    // Malformed call exits 2 naming the field and its help.
    const malformed = await shell(
      granted,
      ["report", "--summary", "Missing text"],
      {},
      "infinitary-task-axi",
    );
    expect(malformed.exitCode).toBe(2);
    expect(malformed.stdout).toContain("code: VALIDATION_ERROR");
    expect(malformed.stdout).toContain("--text");

    // Host-side validateToolArgs enforces minLength and minItems, exiting 2 without running the tool.
    calls.length = 0;
    const emptyFile = await shell(
      granted,
      ["artifact", "--run-id", "1", "--artifact-id", "2", "--file", ""],
      {},
      "infinitary-forge-axi",
    );
    expect(emptyFile.exitCode).toBe(2);
    expect(emptyFile.stdout).toContain("code: VALIDATION_ERROR");
    const emptyFiles = await shell(
      granted,
      ["artifact", "--run-id", "1", "--artifact-id", "2", "--files-json", "[]"],
      {},
      "infinitary-forge-axi",
    );
    expect(emptyFiles.exitCode).toBe(2);
    expect(emptyFiles.stdout).toContain("code: VALIDATION_ERROR");
    expect(calls).toEqual([]);

    // Forged key reaches nothing.
    const forged = join(scratchDir("infinitary-bridge-forged-"), "k");
    writeFileSync(forged, `x-infinitary-axi-key: ${"f".repeat(64)}\n`, { mode: 0o600 });
    calls.length = 0;
    const denied = await shell(
      { env: { ...granted.env, INFINITARY_AXI_KEY: forged }, path: granted.path },
      ["progress", "--text", "Should not reach"],
      {},
      "infinitary-task-axi",
    );
    expect(denied.exitCode).toBe(1);
    expect(denied.stdout).toContain("code: NO_CHANNEL");
    expect(calls).toEqual([]);

    // Verb past Pi's shell cap answers `running:`, next call answers `BUSY`, then `earlier:`.
    calls.length = 0;
    const started = String(Date.now());
    const slow = await shell(
      granted,
      ["read", "--path", "/slow"],
      { [SHELL_CAP_ENV]: "900", [SHELL_STARTED_ENV]: started },
      "infinitary-forge-axi",
    );
    expect(slow.exitCode).toBe(0);
    expect(decode(slow.stdout)).toMatchObject({ running: "read" });

    const busy = await shell(
      granted,
      [],
      { [SHELL_CAP_ENV]: "900", [SHELL_STARTED_ENV]: String(Date.now()) },
      "infinitary-forge-axi",
    );
    expect(busy.exitCode).toBe(1);
    expect(busy.stdout).toContain("code: BUSY");

    slowGate.resolve({ text: JSON.stringify({ status: 200, ok: true }) });
    const earlier = await shell(granted, [], {}, "infinitary-forge-axi");
    expect(earlier.exitCode).toBe(0);
    expect(earlier.stdout).toContain("earlier:");
    expect(earlier.stdout).toContain("status: 200");
    expect(calls).toHaveLength(1);

    // Remote work computer without panel tools: infinitary-panel-axi exits 1 with NO_TOOL.
    const remoteGrant = channel.grantAppTools(
      "remote-task",
      boundTools.filter((t) => !t.name.endsWith("_panel")),
    );
    const noPanel = await shell(remoteGrant, ["lint", "--id", "p1"], {}, "infinitary-panel-axi");
    expect(noPanel.exitCode).toBe(1);
    expect(noPanel.stdout).toContain("code: NO_TOOL");

    // A grant recorded under commands mode delivers that mode to command processes outside the ALS scope.
    const commandsGrant = withAppToolWords("commands", () =>
      channel.grant("commands-mode-task", { browser: standIn("Commands") }),
    );
    const cmdHelp = await shell(commandsGrant, ["click", "--help"], {}, "infinitary-browser-axi");
    expect(cmdHelp.exitCode).toBe(0);
    expect(cmdHelp.stdout).toContain("infinitary-card-axi emit");
    expect(cmdHelp.stdout).not.toContain("emit_card");
  });
});

// Intent: INF-9584's approved plan, part 6 (`switch`), and its review: a
// command's answer names the app's tools in the words its task's grant
// records, wherever in the call the browser words it.
describe("a browser command's words", () => {
  it("names the app's tools in its grant's words", async () => {
    const channel = await openChannel();
    const withdrawing = (): CrewmateBrowser => ({
      ...standIn("Sign in"),
      close: async () => ({
        text: `Withdrew your request. Close your request card with ${appTool("close_card")} if it is still up.`,
      }),
    });
    const tools = channel.grant("tools-task", { browser: withdrawing() });
    const commands = withAppToolWords("commands", () =>
      channel.grant("commands-task", { browser: withdrawing() }),
    );
    const inTools = await shell(tools, ["stop"]);
    const inCommands = await shell(commands, ["stop"]);
    expect(inTools.stdout).toContain("with close_card if");
    expect(inCommands.stdout).toContain("with infinitary-card-axi close if");
    expect(inCommands.stdout).not.toContain("close_card");
  });
});
