import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ClaudeAuthBackend } from "./claudeAuth";
import {
  CLAUDE_AUTH_STATUS_ARGS,
  NO_BROWSER,
  resolveClaudeExecutable,
  runClaude,
} from "./claudeCli";
import { credentialMarker, readClaudeStore } from "./claudeQuota";
import { ClaudeRenewalRecord } from "./claudeRenewalRecord";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { askClaudeUsage } from "./claudeUsageRead";

/**
 * Ordinary runs exercise the probe's isolation through a recording client
 * that speaks the SDK's stream-json control protocol, started by the real
 * renewal step (`askClaudeUsage`) through the SDK's own spawn.
 * The installed-client legs are opt-in, on Linux's file-backed store only:
 * INFINITARY_CLAUDE_RENEW_PROBE=1, optionally with INFINITARY_CLAUDE_RENEW_PROBE_DIR
 * naming a THROWAWAY account's config root. Never copy the captain's login:
 * refresh tokens are single use. No probe starts a sign-in or a model turn.
 *
 * The production step names the account's folder for store selection, but
 * the probe also boxes HOME, temporary and XDG folders, so it lays its own
 * environment over the child's and observes the same file store. A
 * directory check cannot prove anything about a Keychain credential, so
 * macOS real-client runs are refused, not reported as passes.
 * See docs/claude-renew-probe.md.
 */
const probeRequested = process.env.INFINITARY_CLAUDE_RENEW_PROBE === "1";
const probeDir = process.env.INFINITARY_CLAUDE_RENEW_PROBE_DIR?.trim();
/** Long enough for a cold start of a 300MB single-file client. */
const PROBE_TIMEOUT_MS = 90_000;
/** The step's own words when its time limit ends it (`claudeUsageRead.ts`). */
const TIMED_OUT = /did not answer its usage read in time/;

afterEach(() => vi.unstubAllEnvs());

/** One identity for the child's store and every assertion about that store. */
function isolatedProbe(accountDir?: string, timeoutMs = PROBE_TIMEOUT_MS) {
  const home = scratchDir("infinitary-claude-renew-home-");
  const configDir = accountDir ?? join(home, ".claude");
  const temp = join(home, "tmp");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(temp);
  const credentials = join(configDir, ".credentials.json");
  // The step's own overlay leaves CLAUDE_CONFIG_DIR to the product, so the
  // stand-in's recorded folder shows what the step names, not this test.
  const box = {
    HOME: home,
    CFFIXED_USER_HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    TMPDIR: temp,
    CLAUDE_CODE_TMPDIR: temp,
    BROWSER: NO_BROWSER,
    DISABLE_AUTOUPDATER: "1",
  };
  const status = () =>
    runClaude([...CLAUDE_AUTH_STATUS_ARGS], configDir, {
      timeoutMs: PROBE_TIMEOUT_MS,
      env: { ...box, CLAUDE_CONFIG_DIR: configDir },
    });
  /** The production renewal step, boxed: resolves when the client answered, rejects otherwise. */
  const renewStep = () => askClaudeUsage({ configDir, timeoutMs, env: box, cwd: home });
  const marker = async () =>
    credentialMarker(
      await readClaudeStore(configDir, { bypassCache: true }).then((read) =>
        read.state === "present" ? read.auth : undefined,
      ),
    );
  const assertEmpty = async () => {
    // Check the actual store, not an unrelated scratch directory. On Linux
    // this is the client's credential backend; status also proves signed out.
    expect(existsSync(credentials), "the client wrote a credential into its store").toBe(false);
    const read = await status();
    expect(JSON.parse(read.stdout).loggedIn).toBe(false);
    expect(existsSync(credentials), "the status command wrote a credential").toBe(false);
  };
  return { home, configDir, credentials, renewStep, marker, assertEmpty };
}

/** The step ran to an end of its own: an answer or the client's refusal, never the time limit. */
async function checkUsageStep(probe: ReturnType<typeof isolatedProbe>) {
  const ended = await probe.renewStep().then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(String(ended ?? ""), "the client never answered its usage read").not.toMatch(TIMED_OUT);
}

async function measureRenewal(probe: ReturnType<typeof isolatedProbe>) {
  const marker = await probe.marker();
  expect(marker, "the probe directory holds no credential to renew").toBeDefined();
  const answered = await probe.renewStep().then(
    () => true,
    () => false,
  );
  const next = await probe.marker();
  expect(next, "the client lost its credential rather than renewing it").toBeDefined();
  return { step: "usage read", answered, changed: next !== marker };
}

describe.skipIf(!probeRequested)("the installed client's idle renewal step (opt-in)", () => {
  beforeAll(() => {
    if (process.platform !== "linux") {
      throw new Error("Run the renewal probe on disposable Linux with a file-backed Claude store.");
    }
    if (!resolveClaudeExecutable())
      throw new Error("The requested Claude client is not installed.");
  });

  it("the usage read ends on its own and leaves an empty store signed out", async () => {
    const probe = isolatedProbe();
    await probe.assertEmpty();
    await checkUsageStep(probe);
    await probe.assertEmpty();
  }, 240_000);

  it.skipIf(!probeDir)(
    "records whether one usage read renews a throwaway expired session",
    async () => {
      const probe = isolatedProbe(throwawayAccountDir(probeDir as string));
      const findings = await measureRenewal(probe);
      // Names and booleans only: no token, marker or store contents. The test
      // runner's output is the record; no unowned file is left in shared temp.
      console.log(JSON.stringify(findings));
      expect(findings.changed).toBe(true);
    },
    240_000,
  );
});

/** Fail closed on missing input, the default login, or a credential-file alias. */
function throwawayAccountDir(input: string): string {
  if (!isAbsolute(input)) throw new Error("The throwaway config root must be an absolute path.");
  const dir = realpathSync(input);
  const defaultDir = resolve(homedir(), ".claude");
  if (dir === defaultDir || (existsSync(defaultDir) && dir === realpathSync(defaultDir))) {
    throw new Error("The account probe must not use the machine's default Claude login.");
  }
  const stat = lstatSync(join(dir, ".credentials.json"));
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error("The throwaway credential must be a regular file, not a link.");
  }
  return dir;
}

/**
 * What the recording client does when the usage read arrives: answer it
 * (`none`), renew the saved sign-in first as the real client does (`write`),
 * lose it (`delete`), refuse the request as a client that does not know it
 * (`refuse`), never answer (`silent`), or answer and, only when told
 * `--debug-to-stderr`, print a refresh failure to its debug output in the
 * real client's shape, "OAuth refresh failed (expected): <error message>",
 * as its session is closed (`refresh-fails`): the line arrives after the
 * answer settled, as a slow pipe on a loaded computer delivers it.
 */
type UsageEffect = "none" | "write" | "delete" | "refuse" | "silent" | "refresh-fails";

/** The secrets the `refresh-fails` client prints, which no record may keep. */
const PRINTED_TOKEN = "sk-ant-ort01-SyntheticRefreshTokenNotARealOne_0123456789";
const PRINTED_EMAIL = "held.person@example.com";

/**
 * A real subprocess that uses the store selected by the environment it
 * received. It answers `auth status --json` and, in a stream-json session,
 * the SDK's control requests: `initialize` with an empty catalog and
 * `get_usage` per its effect. Every start and request goes to its log.
 */
function recordingClient(effect: UsageEffect = "none") {
  const root = scratchDir("infinitary-renew-recording-");
  const log = join(root, "calls.jsonl");
  const executable = join(root, "claude-stand-in");
  writeFileSync(
    executable,
    `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME, '.claude');
const credentials = path.join(dir, '.credentials.json');
const effect = ${JSON.stringify(effect)};
const record = (entry) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(entry) + '\\n');
record({ kind: 'start', args, dir, home: process.env.HOME, fixedHome: process.env.CFFIXED_USER_HOME,
  ambientKey: !!process.env.ANTHROPIC_API_KEY, pid: process.pid });
if (!args.includes('--input-format')) {
  console.log(JSON.stringify({ loggedIn: fs.existsSync(credentials) }));
  process.exit(0);
}
const answer = (request_id, response) =>
  process.stdout.write(JSON.stringify({ type: 'control_response', response: { request_id, ...response } }) + '\\n');
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.type !== 'control_request') {
    record({ kind: 'message', type: message.type });
    return;
  }
  const subtype = message.request && message.request.subtype;
  record({ kind: 'request', subtype });
  if (subtype === 'initialize') {
    answer(message.request_id, { subtype: 'success', response: { commands: [], agents: [], models: [], account: {} } });
    return;
  }
  if (subtype !== 'get_usage') return;
  if (effect === 'silent') return;
  if (effect === 'refuse') {
    answer(message.request_id, { subtype: 'error', error: 'Unsupported control request subtype: get_usage' });
    return;
  }
  if (effect === 'write') {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(credentials, JSON.stringify({ claudeAiOauth: { accessToken: 'synthetic-renewed' } }));
  }
  if (effect === 'delete') fs.rmSync(credentials, { force: true });
  if (effect === 'refresh-fails' && args.includes('--debug-to-stderr')) {
    process.stderr.write('[DEBUG] Loaded settings from flagSettings\\n');
    printsOnClose = true;
  }
  answer(message.request_id, { subtype: 'success', response: { session: {}, rate_limits_available: false, rate_limits: null } });
});
let printsOnClose = false;
let closing = false;
const close = () => {
  if (closing) return;
  closing = true;
  if (!printsOnClose) process.exit(0);
  setTimeout(() => {
    process.stderr.write('[DEBUG] OAuth refresh failed (expected): Request failed with status code 400 ' +
      ${JSON.stringify(PRINTED_TOKEN)} + ' for ' + ${JSON.stringify(PRINTED_EMAIL)} + '\\n', () => process.exit(0));
  }, 200);
};
lines.on('close', close);
process.on('SIGTERM', close);
`,
    { mode: 0o755 },
  );
  vi.stubEnv("INFINITARY_CLAUDE_CLI", executable);
  return () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
}

/** Whether a process id still names a running process. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function syntheticAccount() {
  const home = scratchDir("infinitary-renew-outer-home-");
  const defaultDir = join(home, ".claude");
  mkdirSync(defaultDir);
  writeFileSync(join(defaultDir, ".credentials.json"), "do not read or change this login");
  vi.stubEnv("HOME", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", defaultDir);
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-ambient-key");
  const account = scratchDir("infinitary-renew-account-");
  writeFileSync(
    join(account, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "synthetic-expired", expiresAt: 1 } }),
  );
  return { account, defaultDir };
}

describe("the renewal probe's store boundary (recording client only)", () => {
  it("INF-2320: sends the usage read in the checked store, never the ambient login", async () => {
    const { defaultDir } = syntheticAccount();
    const calls = recordingClient();
    const probe = isolatedProbe();
    await probe.assertEmpty();
    await checkUsageStep(probe);
    await probe.assertEmpty();
    const starts = calls().filter((call) => call.kind === "start");
    expect(starts.map((call) => call.args.includes("--input-format"))).toEqual([
      false,
      true,
      false,
    ]);
    for (const call of starts) {
      expect(call).toMatchObject({
        dir: probe.configDir,
        home: probe.home,
        fixedHome: probe.home,
        ambientKey: false,
      });
    }
    // The idle session asks the usage read and sends no prompt: no model turn.
    expect(calls().filter((call) => call.kind !== "start")).toEqual(
      expect.arrayContaining([{ kind: "request", subtype: "get_usage" }]),
    );
    expect(calls().some((call) => call.kind === "message")).toBe(false);
    expect(readFileSync(join(defaultDir, ".credentials.json"), "utf8")).toBe(
      "do not read or change this login",
    );
  });

  it("catches a credential written by the child into its actual store", async () => {
    recordingClient("write");
    const probe = isolatedProbe();
    await checkUsageStep(probe);
    await expect(probe.assertEmpty()).rejects.toThrow("the client wrote a credential");
  });

  it("observes renewal in the selected account store, not the default login", async () => {
    const { account, defaultDir } = syntheticAccount();
    const calls = recordingClient("write");
    const probe = isolatedProbe(throwawayAccountDir(account));
    const findings = await measureRenewal(probe);
    expect(findings).toEqual({ step: "usage read", answered: true, changed: true });
    expect(
      calls()
        .filter((call) => call.kind === "start")
        .every((call) => call.dir === realpathSync(account)),
    ).toBe(true);
    expect(readFileSync(join(defaultDir, ".credentials.json"), "utf8")).toBe(
      "do not read or change this login",
    );
  });

  it("does not count a deleted credential as renewal", async () => {
    const { account } = syntheticAccount();
    recordingClient("delete");
    await expect(measureRenewal(isolatedProbe(throwawayAccountDir(account)))).rejects.toThrow(
      "the client lost its credential",
    );
  });

  it("plan INF-8652: a client without the usage read ends the step refused, renewing nothing", async () => {
    const { account } = syntheticAccount();
    recordingClient("refuse");
    const probe = isolatedProbe(throwawayAccountDir(account));
    await expect(probe.renewStep()).rejects.toThrow("Unsupported control request subtype");
    expect(await measureRenewal(probe)).toEqual({
      step: "usage read",
      answered: false,
      changed: false,
    });
  });

  it("stops a client that never answers at the time limit", async () => {
    const { account } = syntheticAccount();
    const calls = recordingClient("silent");
    const probe = isolatedProbe(throwawayAccountDir(account), 1_500);
    await expect(probe.renewStep()).rejects.toThrow(TIMED_OUT);
    const [started] = calls().filter((call) => call.kind === "start");
    await vi.waitFor(() => expect(running(started.pid)).toBe(false), { timeout: 10_000 });
  });

  it.each([true, false])(
    "plan part 3: a renewal records the client's refresh failure line and no token (utility spawn %s)",
    async (utilityQos) => {
      resetStoreLeasesForTest();
      const { account } = syntheticAccount();
      const calls = recordingClient("refresh-fails");
      const home = scratchDir("infinitary-renew-record-home-");
      const path = join(scratchDir("infinitary-renew-record-logs-"), "claude-renewals.jsonl");
      const backend = new ClaudeAuthBackend({
        available: () => true,
        client: async () => ({ state: "ready", executable: "stand-in", version: "2.1.335" }),
        configDir: () => account,
        usageRead: (configDir, output) =>
          askClaudeUsage({ configDir, utilityQos, cwd: home, env: { HOME: home }, output }),
        renewalRecord: path,
      });
      const ref = { providerId: "claude", accountId: "acct_held", dir: account };
      expect(await backend.renew(ref, "vendor_rejected")).toEqual({ outcome: "unchanged" });
      const [record, ...rest] = await new ClaudeRenewalRecord(path).read();
      expect(rest).toEqual([]);
      expect(record).toMatchObject({
        account: "acct_held",
        outcome: "unchanged",
        step: "answered",
        planWindows: false,
        client: "2.1.335",
        lines: [
          "[DEBUG] OAuth refresh failed (expected): Request failed with status code 400 [redacted api key] for [email]",
        ],
      });
      const file = readFileSync(path, "utf8");
      expect(file).not.toContain(PRINTED_TOKEN.slice("sk-ant-".length));
      expect(file).not.toContain(PRINTED_EMAIL);
      const [started] = calls().filter(
        (call) => call.kind === "start" && call.args.includes("--input-format"),
      );
      expect(started?.args).toContain("--debug-to-stderr");
      expect(started?.args).not.toContain("--debug");
    },
  );

  it("plan part 3: a renewal whose client never answers records the step as timed out", async () => {
    resetStoreLeasesForTest();
    const { account } = syntheticAccount();
    recordingClient("silent");
    const home = scratchDir("infinitary-renew-record-silent-home-");
    const path = join(scratchDir("infinitary-renew-record-silent-logs-"), "claude-renewals.jsonl");
    const backend = new ClaudeAuthBackend({
      available: () => true,
      configDir: () => account,
      usageRead: (configDir, output) =>
        askClaudeUsage({ configDir, timeoutMs: 1_500, cwd: home, env: { HOME: home }, output }),
      renewalRecord: path,
    });
    const ref = { providerId: "claude", accountId: "acct_held", dir: account };
    expect(await backend.renew(ref, "vendor_rejected")).toEqual({ outcome: "failed" });
    expect(await new ClaudeRenewalRecord(path).read()).toMatchObject([
      {
        outcome: "failed",
        step: "timed_out",
        error: "Claude did not answer its usage read in time.",
      },
    ]);
  });

  it("refuses the default login, its aliases and relative paths before running a client", () => {
    const { defaultDir } = syntheticAccount();
    const alias = join(scratchDir("infinitary-renew-alias-"), "config");
    symlinkSync(defaultDir, alias);
    expect(() => throwawayAccountDir(defaultDir)).toThrow("machine's default Claude login");
    expect(() => throwawayAccountDir(alias)).toThrow("machine's default Claude login");
    expect(() => throwawayAccountDir(".claude")).toThrow("absolute path");
  });

  it.each(["symbolic", "hard"])("refuses a %s link to another store's credential", (kind) => {
    const { defaultDir } = syntheticAccount();
    const dir = scratchDir("infinitary-renew-linked-credential-");
    const link = kind === "symbolic" ? symlinkSync : linkSync;
    link(join(defaultDir, ".credentials.json"), join(dir, ".credentials.json"));
    expect(() => throwawayAccountDir(dir)).toThrow("not a link");
  });
});
