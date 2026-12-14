/**
 * A scripted stand-in for the Antigravity program's two one-off commands the
 * app runs (INF-3776's approved plan: "test against a scripted stand-in",
 * never a real Google sign-in): its own sign-in (`agy acp --login`), its
 * usage subcommand (`agy usage --json`) and its print-mode usage report
 * (`agy -p /usage --output-format json`). It plays
 * one scenario - what it prints, whether it waits for a pasted code on its
 * stdin, whether it hangs, and how it exits - and logs what it was started
 * with, one JSON line: its arguments, the environment switches it was given
 * and any code it read. Like the program, a print-mode run whose automatic
 * update is not switched off logs that it started the program's updater,
 * and a usage run starts every tool server its home's
 * `.gemini/config/mcp_config.json` names and never stops them (agy 1.5.25,
 * INF-10041's lab).
 * Given a scenario for the program's mode for other apps (`acp`), a plain
 * `agy acp`, such as the sign-in check, is played by
 * `tests/helpers/agyStandIn.ts` with that scenario, logging to the same log.
 *
 *   node tests/helpers/agyCommandStandIn.ts <scenario.json> <log.jsonl> <agy arguments...>
 *
 * A computer's `agy` can be a two-line shell script that runs it, so the
 * app finds it where the program installs itself (`agyHome` in `tests/e2e/agyStandIn.ts`).
 */

import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AgyScenario } from "./agyStandIn";

/** What one command does. */
export type AgyCommandPlay = {
  /** What it prints on stdout, as it runs. */
  stdout?: string;
  /** What it prints on stderr. */
  stderr?: string;
  /** Waits for one line on stdin (a pasted code) before it exits. */
  readCode?: boolean;
  /** Never exits on its own; only a stop ends it. */
  hang?: boolean;
  /**
   * Starts a program of its own that keeps its output open after it stops,
   * as a helper the program left running would; logs that program's pid.
   */
  holdOutput?: boolean;
  /** For `acp --login` with `--gemini-dir`: write the token file on exit 0 (default true). */
  writeToken?: boolean;
  /**
   * Plays a print-mode run with no usable sign-in, as agy 1.5.25 does: it
   * opens Google's sign-in page with the `open` on its search path.
   */
  opensSignIn?: boolean;
  exit?: number;
};

/**
 * The sign-in (`acp --login`) and the print-mode report (`-p ...`), each its
 * own play, and any other `acp` run, played over the protocol.
 */
export type AgyCommandScenario = {
  login?: AgyCommandPlay;
  print?: AgyCommandPlay;
  /** `agy usage`; without one it plays a signed-in program's, which exits 0. */
  usage?: AgyCommandPlay;
  acp?: AgyScenario;
};

const [scenarioPath, logPath, ...args] = process.argv.slice(2);
if (!scenarioPath || !logPath) throw new Error("usage: agyCommandStandIn <scenario> <log> ...");
const scenarios = JSON.parse(readFileSync(scenarioPath, "utf8")) as AgyCommandScenario;

const log = (entry: Record<string, unknown>) =>
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
/** What it was started with: its arguments and the environment switches it was given. */
function logStart(): void {
  const fileToken = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE;
  const reading = args[0] === "usage" || args[0] === "-p" || args[0] === "--print";
  log({
    args,
    // The home a usage run reads its settings and tool servers from.
    ...(reading ? { home: process.env.HOME ?? null } : {}),
    env: {
      AGY_CLI_DISABLE_AUTO_UPDATE: process.env.AGY_CLI_DISABLE_AUTO_UPDATE ?? null,
      AGY_CLI_HIDE_ACCOUNT_INFO: process.env.AGY_CLI_HIDE_ACCOUNT_INFO ?? null,
      ...(fileToken !== undefined
        ? {
            AGY_CLI_FORCE_FILE_TOKEN_STORAGE: fileToken,
            HOME: process.env.HOME ?? null,
            ...(process.env.USERPROFILE !== undefined
              ? { USERPROFILE: process.env.USERPROFILE }
              : {}),
          }
        : {}),
    },
  });
}

/** The page a signed-out print-mode run opens. */
const GOOGLE_SIGN_IN = "https://accounts.google.com/o/oauth2/auth?client_id=agy";

/** Starts each `command` server in the home's tool server list, as the program does, and leaves it running. */
function startHomeServers(): void {
  const home = process.env.HOME;
  if (!home) return;
  let servers: Record<string, { command?: string; args?: string[] }>;
  try {
    const config = JSON.parse(
      readFileSync(join(home, ".gemini", "config", "mcp_config.json"), "utf8"),
    ) as { mcpServers?: typeof servers };
    servers = config.mcpServers ?? {};
  } catch {
    return;
  }
  for (const [name, server] of Object.entries(servers)) {
    if (!server.command) continue;
    // On Windows, Node ends every child it did not start detached when it
    // exits (libuv's kill-on-close job), which the program never does; a
    // detached server outlives the stand-in as the program's own servers do.
    const started = spawn(server.command, server.args ?? [], {
      stdio: "ignore",
      detached: process.platform === "win32",
    });
    log({ server: name, pid: started.pid });
  }
}

function writeFolderTokenIfNeeded(exitCode: number, scenario: AgyCommandPlay): void {
  if (exitCode !== 0 || scenario.writeToken === false) return;
  if (args[0] !== "acp" || !args.includes("--login")) return;
  const idx = args.indexOf("--gemini-dir");
  const geminiDir = idx >= 0 ? args[idx + 1] : undefined;
  if (!geminiDir) return;
  const appDataDir = join(geminiDir, "antigravity-cli");
  mkdirSync(appDataDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(appDataDir, "antigravity-oauth-token"), "{}", { mode: 0o600 });
}

if (args[0] === "acp" && !args.includes("--login") && scenarios.acp) {
  logStart();
  const acpPath = `${scenarioPath}.acp.json`;
  writeFileSync(acpPath, JSON.stringify(scenarios.acp));
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "agyStandIn.ts"), acpPath, logPath, ...args.slice(1)],
    { stdio: "inherit" },
  );
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  child.once("exit", (code) => process.exit(code ?? 143));
} else {
  playCommand();
}

function playCommand(): void {
  const printing = args[0] === "-p" || args[0] === "--print";
  const usage = args[0] === "usage";
  const scenario: AgyCommandPlay = (args[0] === "acp" && args.includes("--login")
    ? scenarios.login
    : undefined) ??
    (printing ? scenarios.print : undefined) ??
    (usage ? (scenarios.usage ?? { exit: 0 }) : undefined) ?? {
      stderr: `unknown command: ${args.join(" ")}\n`,
      exit: 2,
    };

  // The stop is heard before the first line is logged, so that line is the
  // signal a test waits for before it stops the program.
  process.on("SIGTERM", () => {
    log({ stopped: true });
    process.exit(143);
  });
  logStart();
  // agy 1.5.23 to 1.5.25 in print mode start their background updater, which
  // replaces the installed program, unless this switch is exactly "true"
  // ("1" does not stop it). Their `acp` runs never start it.
  if (printing && process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") {
    log({ updater: "started" });
  }
  if (printing || usage) startHomeServers();
  if (scenario.opensSignIn) {
    const browser = spawn("open", [GOOGLE_SIGN_IN], { stdio: "ignore" });
    browser.once("error", () => log({ open: "missing" }));
  }

  if (scenario.holdOutput) {
    const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], {
      stdio: ["ignore", "inherit", "ignore"],
    });
    log({ helper: helper.pid });
  }
  if (scenario.stdout) process.stdout.write(scenario.stdout);
  if (scenario.stderr) process.stderr.write(scenario.stderr);

  if (scenario.readCode) {
    const lines = createInterface({ input: process.stdin });
    lines.once("line", (code) => {
      log({ code });
      lines.close();
      const exitCode = scenario.exit ?? 0;
      writeFolderTokenIfNeeded(exitCode, scenario);
      process.exit(exitCode);
    });
  } else if (scenario.hang) {
    setInterval(() => {}, 60_000);
  } else {
    const exitCode = scenario.exit ?? 0;
    writeFolderTokenIfNeeded(exitCode, scenario);
    process.exit(exitCode);
  }
}
