import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { CLAUDE_FOLDER_FILE, ownFolderFor } from "../../src/core/claude/claudeAuth";
import { OWN_FOLDER_PREFIX } from "../../src/core/claude/claudeTranscript";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";

/**
 * @journey-area src/core/claude/
 *
 * A stand-in for Claude's own client, for e2e. It speaks the three commands
 * Infinitary drives - `--version`, `auth login --claudeai` and `auth status
 * --json` - and, when a spec names a listing, the SDK's `initialize`
 * handshake that carries the account's model list (the runtime catalog
 * read, docs/model-lists.md) - against
 * the machine's default store (`$HOME/.claude` when CLAUDE_CONFIG_DIR is
 * unset, matching CD-1=B production), so the app exercises its real spawn
 * path, its real environment scoping, and its real status parsing without a
 * subscription, a browser, or a person.
 *
 * Nothing here signs anybody in: the "credential" is the word `stub`.
 *
 * Turn mode (`turns`): a session that runs turns is handed to the SDK's
 * own co-released client from node_modules - never the client the machine
 * has installed - so a Claude crewmate's turn runs the real stream-json and
 * in-process tool protocol at the version the SDK ships with. That client
 * is boxed in: its config dir - the account's own folder the app names,
 * or `$HOME/.claude` when it names none - and its temp dir live in the
 * run's throwaway HOME (TMPDIR for the commands it runs, and
 * CLAUDE_CODE_TMPDIR for its own scratch, which it otherwise keeps in
 * `/tmp/claude-<uid>` and never removes), it holds a dummy key and talks
 * only to the e2e mock provider, and
 * the one Keychain tool on its path is a shim that records the lookup and
 * answers "not found". A set CLAUDE_CONFIG_DIR already suffixes the
 * Keychain service name (docs/claude-client.md), so the machine's
 * login is out of reach twice over; the shim's record is how a spec proves
 * it. `--version`, `auth *` and the model-list handshake stay stubbed.
 */

export type MockClaudeClientOptions = {
  /** The identity the stub reports once a store holds its marker. */
  email?: string;
  plan?: string;
  /**
   * What `--version` prints. The default is far above any floor the SDK
   * could name, so a stub never reads as an outdated client; a spec that
   * wants the outdated path names an old one.
   */
  version?: string;
  /**
   * The model rows the SDK's `initialize` answer carries (`supportedModels`),
   * read from this file on every run so a spec can change it between
   * launches: a JSON array of `{ value, displayName }`. Anything that is not
   * one is a failed read. Absent, an SDK session is not answered at all.
   */
  listModelsFile?: string;
  listModelsHangMs?: number;
  /**
   * A file the stub appends one line to for each model-list read it answers
   * (`initialize`), and one naming any other message a catalog session sent
   * it (`message user`), so a spec counts the reads and proves none ran a turn.
   */
  listModelsLog?: string;
  /** Run a turn session on a real client against the mock provider (turn mode, above). */
  turns?: MockClaudeTurns;
};

export type MockClaudeTurns = {
  /** The mock provider's origin, the client's ANTHROPIC_BASE_URL. */
  baseUrl: string;
  /** The client to hand a turn session to; the SDK's co-released one by default. */
  client?: string;
  /**
   * What the boxed client signs in with: a dummy API key (the default), or
   * a dummy subscription token, with which the client runs the way a
   * person's Claude login does - it reads the plan-window headers a reply
   * carries and pushes its rate-limit readings, which an API key never
   * sees. Either one only ever reaches `baseUrl`. With `settings` the
   * client is handed neither a credential nor `baseUrl`: the session's own
   * settings name the token command and the address, the way Claude Code
   * set up by an organization or in a person's settings file signs in.
   */
  credential?: "api-key" | "subscription" | "settings";
  /** The client's own retries of a failed request; its default when absent. */
  maxRetries?: number;
};

/** The dummy key a turn-mode client holds; a request carrying any other credential is not ours. */
export const MOCK_CLAUDE_API_KEY = "sk-ant-e2e-mock-client-not-a-real-key";

/** The dummy subscription token a turn-mode client holds with `credential: "subscription"`. */
export const MOCK_CLAUDE_OAUTH_TOKEN = "sk-ant-oat01-e2e-mock-client-not-a-real-token";

/**
 * The SDK's own client binary, found the way the SDK finds it: the
 * platform package beside the SDK in node_modules. The app never runs this
 * copy (docs/claude-client.md); only the e2e stub does.
 */
export function sdkBundledClaudeClient(): string {
  const sdk = createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk");
  const suffix = process.platform === "win32" ? ".exe" : "";
  return createRequire(sdk).resolve(
    `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${suffix}`,
  );
}

const STATE_DIR = ".infinitary-claude-stub";

function keychainLog(home: string): string {
  return join(home, STATE_DIR, "keychain-lookups.log");
}

/**
 * Every Keychain lookup the turn-mode client made from the scratch
 * `home`, one argument line each (`find-generic-password -a ... -s <service>`).
 */
export function mockClaudeKeychainLookups(home: string): string[] {
  const log = keychainLog(home);
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").split("\n").filter(Boolean);
}

/**
 * The Keychain shim a turn-mode client finds first on its path: it records
 * its arguments and answers the way `security` does for an item that is
 * not there (exit 44), so no lookup ever reaches the machine's Keychain.
 */
function writeKeychainShim(dir: string): string {
  const shimDir = join(dir, "keychain-shim");
  mkdirSync(shimDir, { recursive: true });
  const shim = join(shimDir, "security");
  writeFileSync(
    shim,
    `#!/bin/sh
# Refuse a missing destination; never fall through to the machine's tool.
[ -n "$INFINITARY_MOCK_CLAUDE_KEYCHAIN_LOG" ] || exit 2
printf '%s\\n' "$*" >> "$INFINITARY_MOCK_CLAUDE_KEYCHAIN_LOG" || exit 2
exit 44
`,
    { mode: 0o755 },
  );
  chmodSync(shim, 0o755);
  return shimDir;
}

export function claudeDefaultStore(homeDir: string): string {
  return join(homeDir, ".claude");
}

function shellLiteral(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * Writes a stub and returns its path for INFINITARY_CLAUDE_CLI. In turn mode,
 * `dir` must be the child's scratch HOME: only its private configuration is
 * written there; immutable executables are prepared once per worker process.
 * Auth/catalog-only stubs keep their standalone output-directory interface.
 */
export function writeMockClaudeClient(dir: string, options: MockClaudeClientOptions = {}): string {
  const settings = {
    email: options.email ?? "kun@example.com",
    plan: options.plan ?? "max",
    version: options.version ?? "99.0.0",
    listing: options.listModelsFile ?? null,
    hangMs: options.listModelsHangMs ?? 0,
    readsLog: options.listModelsLog ?? null,
  };
  if (!options.turns) {
    return writeClientScript(
      dir,
      `const { email, plan, version, listing, hangMs, readsLog, turns } = ${JSON.stringify({ ...settings, turns: null })};`,
    );
  }
  const prepared = boxedExecutables();
  const turns = {
    baseUrl: options.turns.baseUrl,
    client: options.turns.client ?? sdkBundledClaudeClient(),
    shimDir: prepared.shimDir,
    credential:
      options.turns.credential === "settings"
        ? {}
        : options.turns.credential === "subscription"
          ? { CLAUDE_CODE_OAUTH_TOKEN: MOCK_CLAUDE_OAUTH_TOKEN }
          : { ANTHROPIC_API_KEY: MOCK_CLAUDE_API_KEY },
    address:
      options.turns.credential === "settings" ? {} : { ANTHROPIC_BASE_URL: options.turns.baseUrl },
    retries:
      options.turns.maxRetries === undefined
        ? {}
        : { CLAUDE_CODE_MAX_RETRIES: String(options.turns.maxRetries) },
  };
  const state = join(dir, STATE_DIR);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  writeFileSync(join(state, "options.json"), JSON.stringify({ ...settings, turns }), {
    mode: 0o600,
  });
  const shellSettings = {
    mock_version: settings.version,
    mock_client: turns.client,
    mock_base_url: turns.baseUrl,
    mock_credential: options.turns.credential ?? "api-key",
    mock_retries: options.turns.maxRetries === undefined ? "" : String(options.turns.maxRetries),
  };
  writeFileSync(
    join(state, "turn-env.sh"),
    Object.entries(shellSettings)
      .map(([name, value]) => `${name}=${shellLiteral(value)}`)
      .join("\n"),
    { mode: 0o600 },
  );
  return prepared.launcher;
}

function writeClientScript(dir: string, initialization: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "claude-stub.mjs");
  writeFileSync(
    path,
    `#!/usr/bin/env node
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { delimiter, isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline";

${initialization}
const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write(version + " (Claude Code)" + "\\n");
  process.exit(0);
}
// Every session that runs turns names what it runs: a session (minted or
// resumed) or a model. The catalog read is the one that names neither - it
// asks the client which models exist - so it stays stubbed.
const runsTurns =
  args.includes("--input-format") &&
  args.some((arg) => arg.startsWith("--session-id=") || arg.startsWith("--resume=") || arg === "--model");
if (turns !== null && runsTurns) {
  const home = process.env.HOME;
  if (!home) {
    process.stderr.write("no HOME\\n");
    process.exit(2);
  }
  // The folder the app names is the account's own; with none named the
  // client keeps the Terminal's. One outside the run's HOME is never the
  // box's, so it is refused rather than handed a person's real folder.
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const within = relative(home, configDir);
  if (within === "" || within.startsWith("..") || isAbsolute(within)) {
    process.stderr.write("config folder outside HOME\\n");
    process.exit(2);
  }
  const tmp = join(home, ".claude-client-tmp");
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  mkdirSync(tmp, { recursive: true });
  const env = { ...process.env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN"]) {
    delete env[name];
  }
  delete env.ANTHROPIC_BASE_URL;
  Object.assign(env, turns.credential, turns.address, turns.retries, {
    CLAUDE_CONFIG_DIR: configDir,
    TMPDIR: tmp,
    CLAUDE_CODE_TMPDIR: tmp,
    INFINITARY_MOCK_CLAUDE_KEYCHAIN_LOG: join(home, ${JSON.stringify(STATE_DIR)}, "keychain-lookups.log"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    PATH: turns.shimDir + delimiter + (env.PATH ?? ""),
  });
  const client = spawn(turns.client, args, { stdio: "inherit", env });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => client.kill(signal));
  }
  client.on("error", (error) => {
    process.stderr.write(String(error) + "\\n");
    process.exit(1);
  });
  client.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
} else if (listing !== null && args.includes("--input-format")) {
  // The SDK's stream-json session: answer its initialize request with the
  // listing, the way the real client reports supportedModels(), and nothing
  // else - no turn ever starts.
  if (hangMs > 0) {
    setTimeout(() => process.exit(0), hangMs);
  } else {
    let rows;
    try {
      rows = JSON.parse(readFileSync(listing, "utf8"));
      if (!Array.isArray(rows)) throw new Error("not a listing");
    } catch {
      process.stderr.write("Authentication required\\n");
      process.exit(1);
    }
    const lines = createInterface({ input: process.stdin });
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const initialize = message.type === "control_request" && message.request?.subtype === "initialize";
      if (readsLog) appendFileSync(readsLog, initialize ? "initialize\\n" : "message " + message.type + "\\n");
      if (!initialize) return;
      process.stdout.write(
        JSON.stringify({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: message.request_id,
            response: { commands: [], agents: [], models: rows, account: {} },
          },
        }) + "\\n",
      );
    });
    lines.on("close", () => process.exit(0));
  }
} else {
const home = process.env.HOME;
if (!home) {
  process.stderr.write("no HOME\\n");
  process.exit(2);
}
const dir = process.env.CLAUDE_CONFIG_DIR || join(home, ".claude");
const marker = join(dir, "stub-credential");

if (args[0] === "auth" && args[1] === "login") {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The real client prints where it sent the user, then completes over a
  // loopback callback. The stub prints the same shape and completes at once.
  process.stdout.write("Opening browser to sign in...\\n");
  process.stdout.write("If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?stub=1\\n");
  writeFileSync(marker, "stub", { mode: 0o600 });
  // Where no Keychain item serves this run's user, the client keeps the
  // login in the folder's plain file, as it does on Linux. A wrapper that
  // wrote its own login first keeps it.
  const credentials = join(dir, ".credentials.json");
  if (!existsSync(credentials)) {
    writeFileSync(
      credentials,
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "stub-login-access",
          refreshToken: "stub-login-refresh",
          expiresAt: 4000000000000,
          refreshTokenExpiresAt: 4000000000000,
          subscriptionType: plan,
        },
      }),
      { mode: 0o600 },
    );
  }
  process.exit(0);
}

if (args[0] === "auth" && args[1] === "logout") {
  rmSync(marker, { force: true });
  rmSync(join(dir, ".credentials.json"), { force: true });
  process.exit(0);
}

const loggedIn = existsSync(marker);
// A folder may name its own login (seedClaudeFolderLogin), so two Claude
// accounts in two folders answer as two people, as the real client does.
let own = {};
try { own = JSON.parse(readFileSync(join(dir, "stub-identity.json"), "utf8")); } catch {}
process.stdout.write(
  JSON.stringify(
    loggedIn
      ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: own.email ?? email, subscriptionType: own.plan ?? plan }
      : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" },
  ) + "\\n",
);
process.exit(loggedIn ? 0 : 1);
}
`,
    { mode: 0o755 },
  );
  chmodSync(path, 0o755);
  return path;
}

type BoxedExecutables = { launcher: string; shimDir: string };
const BOXED_KEY = Symbol.for("infinitary.tests.boxedClaudeExecutables");
const boxedHolder = globalThis as { [BOXED_KEY]?: BoxedExecutables };

function boxedExecutables(): BoxedExecutables {
  const cached = boxedHolder[BOXED_KEY];
  if (cached) return cached;
  // No mutable client state is shared. Isolated Vitest workers finish one
  // integration file per process; scratchDir removes preparation after that
  // file (or at Playwright worker exit). Keep the existing cleanup and leak gate.
  const dir = scratchDir("infinitary-claude-executables-");
  const shimDir = writeKeychainShim(dir);
  const path = writeClientScript(
    dir,
    `
const home = process.env.HOME;
if (!home) { process.stderr.write("no HOME\\n"); process.exit(2); }
let settings;
try { settings = JSON.parse(readFileSync(join(home, ${JSON.stringify(STATE_DIR)}, "options.json"), "utf8")); }
catch { process.stderr.write("unconfigured HOME\\n"); process.exit(2); }
const { email, plan, version, listing, hangMs, readsLog, turns } = settings;
`,
  );
  const launcher = process.platform === "win32" ? path : join(dir, "claude-stub");
  if (process.platform !== "win32") {
    // Exec retains the actual client's stdin, stdout and signal/exit boundary,
    // without paying for a second Node runtime on every real turn.
    writeFileSync(
      launcher,
      `#!/bin/sh
if [ -z "$HOME" ] || [ ! -f "$HOME/${STATE_DIR}/turn-env.sh" ]; then
  printf 'unconfigured HOME\\n' >&2
  exit 2
fi
. "$HOME/${STATE_DIR}/turn-env.sh"
if [ "$1" = "--version" ]; then
  printf '%s (Claude Code)\\n' "$mock_version"
  exit 0
fi
input=0
turn=0
for arg in "$@"; do
  case "$arg" in
    --input-format) input=1 ;;
    --session-id=*|--resume=*|--model) turn=1 ;;
  esac
done
if [ "$input" = 1 ] && [ "$turn" = 1 ]; then
  # The same folder rule as the Node path.
  if [ -z "$CLAUDE_CONFIG_DIR" ]; then CLAUDE_CONFIG_DIR="$HOME/.claude"; fi
  case "$CLAUDE_CONFIG_DIR" in
    */../*|*/..) printf 'config folder outside HOME\\n' >&2; exit 2 ;;
    "$HOME"/?*) ;;
    *) printf 'config folder outside HOME\\n' >&2; exit 2 ;;
  esac
  export CLAUDE_CONFIG_DIR
  export TMPDIR="$HOME/.claude-client-tmp"
  export CLAUDE_CODE_TMPDIR="$TMPDIR"
  mkdir -p "$CLAUDE_CONFIG_DIR" "$TMPDIR" || exit 2
  chmod 700 "$CLAUDE_CONFIG_DIR" || exit 2
  unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CODE_OAUTH_REFRESH_TOKEN
  unset ANTHROPIC_BASE_URL
  if [ "$mock_credential" = subscription ]; then
    export CLAUDE_CODE_OAUTH_TOKEN=${shellLiteral(MOCK_CLAUDE_OAUTH_TOKEN)}
  elif [ "$mock_credential" != settings ]; then
    export ANTHROPIC_API_KEY=${shellLiteral(MOCK_CLAUDE_API_KEY)}
  fi
  if [ -n "$mock_retries" ]; then export CLAUDE_CODE_MAX_RETRIES="$mock_retries"; fi
  if [ "$mock_credential" != settings ]; then export ANTHROPIC_BASE_URL="$mock_base_url"; fi
  export INFINITARY_MOCK_CLAUDE_KEYCHAIN_LOG="$HOME/${STATE_DIR}/keychain-lookups.log"
  export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
  export DISABLE_AUTOUPDATER=1
  export PATH=${shellLiteral(shimDir)}:"$PATH"
  exec "$mock_client" "$@"
fi
exec ${shellLiteral(process.execPath)} ${shellLiteral(path)} "$@"
`,
      { mode: 0o755 },
    );
    chmodSync(launcher, 0o755);
  }
  const prepared = { launcher, shimDir };
  boxedHolder[BOXED_KEY] = prepared;
  return prepared;
}

/**
 * INF-2394 measure 1: one owner for a signed-in throwaway HOME.
 * The stand-in client reads its marker; the product reads its credential file.
 * A seat relaunch preserves credentials changed by the journey, like a real home.
 */
export type ClaudeHomeCredentials = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshTokenExpiresAt: number;
  subscriptionType?: string;
};

export function signedInClaudeHome(
  homeDir: string,
  options: { preserveCredentials?: boolean; credentials?: ClaudeHomeCredentials } = {},
): void {
  const store = claudeDefaultStore(homeDir);
  seedSignedInClaudeStore(store);
  if (!options.preserveCredentials) seedClaudeCredentialFile(store, options.credentials);
}

/** Caller-supplied expiry readings for the real quota journeys, using the same credential owner. */
export function claudeHomeWithCredential(
  accessToken: string,
  expiresAt: number,
  refreshTokenExpiresAt?: number,
) {
  return (homeDir: string) =>
    signedInClaudeHome(homeDir, {
      credentials: {
        accessToken,
        refreshToken: "stub-refresh",
        expiresAt,
        refreshTokenExpiresAt: refreshTokenExpiresAt ?? expiresAt + 30 * 24 * 3600 * 1000,
        subscriptionType: "max",
      },
    });
}

/** The client's account config is separate from the token file, exactly as its reader expects. */
export function writeClaudeIdentity(
  homeDir: string,
  accountUuid: string,
  emailAddress: string,
  stamp?: number,
  organizationUuid?: string,
): void {
  const file = join(homeDir, ".claude.json");
  writeFileSync(
    file,
    JSON.stringify({
      oauthAccount: {
        emailAddress,
        accountUuid,
        ...(organizationUuid === undefined ? {} : { organizationUuid }),
      },
    }),
  );
  if (stamp !== undefined) utimesSync(file, stamp, stamp);
}

export function claudeIdentityHome(accountUuid: string, emailAddress: string) {
  return (homeDir: string) => writeClaudeIdentity(homeDir, accountUuid, emailAddress);
}

/** A new external sign-in rewrites the credential stamp while the app is closed. */
export function rewrittenClaudeHome(homeDir: string): void {
  signedInClaudeHome(homeDir);
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(claudeDefaultStore(homeDir), ".credentials.json"), later, later);
}

/** A real client setting, used by the overflow-recovery journey rather than an app shortcut. */
export function uncompactedClaudeHome(homeDir: string): void {
  const config = claudeDefaultStore(homeDir);
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, ".claude.json"), JSON.stringify({ autoCompactEnabled: false }));
}

/**
 * Sign the stand-in client in inside one Claude account's own folder, laid
 * out as the client leaves a folder named by CLAUDE_CONFIG_DIR: the
 * credential with its plan, and `.claude.json` inside the folder, not in
 * HOME. The stand-in's status answers the same email and plan.
 */
export function seedClaudeFolderLogin(
  folder: string,
  login: { email: string; plan: string; accountUuid: string; accessToken?: string },
): void {
  seedSignedInClaudeStore(folder);
  seedClaudeCredentialFile(folder, {
    accessToken: login.accessToken ?? "fake-access",
    refreshToken: "fake-refresh",
    expiresAt: 4_000_000_000_000,
    refreshTokenExpiresAt: 4_000_000_000_000,
    subscriptionType: login.plan,
  });
  writeFolderIdentity(folder, login);
}

/** Who the folder's login is, as both its `.claude.json` and the stand-in's status name it. */
function writeFolderIdentity(
  folder: string,
  login: { email: string; plan?: string; accountUuid: string; organizationUuid?: string },
): void {
  writeClaudeIdentity(folder, login.accountUuid, login.email, undefined, login.organizationUuid);
  writeFileSync(
    join(folder, "stub-identity.json"),
    JSON.stringify({ email: login.email, ...(login.plan ? { plan: login.plan } : {}) }),
    { mode: 0o600 },
  );
}

/** The Claude Code folder an account connected on this computer signs in inside. */
export function claudeAccountFolder(homeDir: string, accountId: string): string {
  return ownFolderFor(claudeDefaultStore(homeDir), accountId);
}

/**
 * Every Claude Code folder in `homeDir` a client may keep transcripts in:
 * the Terminal's and each account's own.
 */
export function claudeLoginFolders(homeDir: string): string[] {
  const own = readdirSync(homeDir).filter((name) => name.startsWith(OWN_FOLDER_PREFIX));
  return [claudeDefaultStore(homeDir), ...own.map((name) => join(homeDir, name))];
}

function recordOwnFolder(userDataDir: string, accountId: string, folder: string): void {
  writeFileSync(
    join(userDataDir, "accounts", CLAUDE_PROVIDER_ID, accountId, CLAUDE_FOLDER_FILE),
    `${JSON.stringify({ version: 1, configDir: folder })}\n`,
    { mode: 0o600 },
  );
}

/**
 * What a finished sign-in leaves for each Claude account on this computer:
 * its login inside the account's own folder beside the Terminal's, and the
 * account's record naming that folder. `terminal` also signs the
 * Terminal's own `~/.claude` in, as a person who uses Claude Code there has
 * it. Returned as a `prepareHome` callback.
 */
export function claudeOwnFolderLogins(
  userDataDir: string,
  logins: readonly {
    id: string;
    email: string;
    plan: string;
    accountUuid: string;
    accessToken?: string;
  }[],
  terminal?: { accessToken: string; email: string; accountUuid: string },
): (home: string) => void {
  return (home) => {
    for (const login of logins) {
      const folder = claudeAccountFolder(home, login.id);
      seedClaudeFolderLogin(folder, login);
      recordOwnFolder(userDataDir, login.id, folder);
    }
    if (terminal) {
      claudeHomeWithCredential(terminal.accessToken, 4_000_000_000_000)(home);
      writeClaudeIdentity(home, terminal.accountUuid, terminal.email);
    }
  };
}

/**
 * Every Claude account seeded in `userDataDir`, signed in inside its own
 * folder as Connect leaves it: the stand-in's login and plain-file
 * credential there, and the record naming the folder. The status names the
 * stand-in's own identity unless a spec names one (`claudeFolderIdentity`).
 * `preserveCredentials` keeps a credential a relaunched journey changed;
 * `signedIn: false` leaves each folder with no login in it, as one whose
 * login was lost.
 */
export function claudeOwnFolderHome(
  userDataDir: string,
  options: { preserveCredentials?: boolean; signedIn?: boolean } = {},
): (home: string) => void {
  return (home) => {
    let accounts: string[] = [];
    try {
      accounts = readdirSync(join(userDataDir, "accounts", CLAUDE_PROVIDER_ID));
    } catch {}
    for (const accountId of accounts) {
      const folder = claudeAccountFolder(home, accountId);
      if (options.signedIn === false) mkdirSync(folder, { recursive: true, mode: 0o700 });
      else {
        seedSignedInClaudeStore(folder);
        if (!options.preserveCredentials) seedClaudeCredentialFile(folder);
      }
      recordOwnFolder(userDataDir, accountId, folder);
    }
  };
}

/** Name who an account's own folder is signed in as, as a sign-in inside it leaves it. */
export function claudeFolderIdentity(
  homeDir: string,
  accountId: string,
  login: { email: string; accountUuid: string; organizationUuid?: string },
): void {
  writeFolderIdentity(claudeAccountFolder(homeDir, accountId), login);
}

/** `claudeFolderIdentity` as a `prepareHome` callback. */
export function claudeFolderIdentityHome(
  accountId: string,
  login: { email: string; accountUuid: string; organizationUuid?: string },
): (homeDir: string) => void {
  return (homeDir) => claudeFolderIdentity(homeDir, accountId, login);
}

/** A new sign-in inside an account's own folder rewrites its credential while the app is closed. */
export function rewrittenClaudeFolder(accountId: string): (homeDir: string) => void {
  return (homeDir) => {
    const folder = claudeAccountFolder(homeDir, accountId);
    seedSignedInClaudeStore(folder);
    seedClaudeCredentialFile(folder);
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(folder, ".credentials.json"), later, later);
  };
}

export function quotaIdentityHome(
  accessToken: string,
  expiresAt: number,
  email: string,
  accountUuid: string,
  stamp: number,
) {
  return (homeDir: string) => {
    claudeHomeWithCredential(accessToken, expiresAt)(homeDir);
    writeClaudeIdentity(homeDir, accountUuid, email, stamp, "personal");
  };
}

function seedSignedInClaudeStore(accountDir: string): void {
  mkdirSync(accountDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(accountDir, "stub-credential"), "stub", { mode: 0o600 });
}

/**
 * Seed the store's own credential FILE, shaped like the client writes it
 * where no Keychain serves it: what `readClaudeStore` reads
 * when no client can be asked. Fake tokens, a far-future expiry.
 */
function seedClaudeCredentialFile(
  accountDir: string,
  credentials: ClaudeHomeCredentials = {
    accessToken: "fake-access",
    refreshToken: "fake-refresh",
    expiresAt: 4_000_000_000_000,
    refreshTokenExpiresAt: 4_000_000_000_000,
  },
): void {
  mkdirSync(accountDir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(accountDir, ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: credentials,
    }),
    { mode: 0o600 },
  );
}

/**
 * The SDK's stream-json session as the installed client answers it, in a
 * wrapper's own source: `initialize` is refused, so a catalog read fails as
 * it does against the plain stub, and the usage read (`get_usage`, the idle
 * renewal step, `src/core/claude/claudeUsageRead.ts`) runs `onUsage` before
 * it is answered, as the real client refreshes its sign-in before sending
 * that read. No turn ever runs.
 */
function usageSessionSource(onUsage: string): string {
  return `if (args.includes("--input-format")) {
  const answer = (request_id, response) =>
    process.stdout.write(JSON.stringify({ type: "control_response", response: { request_id, ...response } }) + "\\n");
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.type !== "control_request") return;
    const subtype = message.request?.subtype;
    if (subtype === "get_usage") {
      ${onUsage}
      answer(message.request_id, { subtype: "success", response: { rate_limits_available: false, rate_limits: null } });
      return;
    }
    answer(message.request_id, { subtype: "error", error: "Not answered by this stand-in: " + subtype });
  });
  lines.on("close", () => process.exit(0));
} else {`;
}

/** The installed client owns this renewal/login rewrite, not the app. */
export function writeRenewingClaudeClient(dir: string, client: string, requests: string): void {
  writeFileSync(
    join(dir, "renewing-claude.mjs"),
    `#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
const home = process.env.HOME;
const dir = process.env.CLAUDE_CONFIG_DIR || (home ? join(home, ".claude") : undefined);
const args = process.argv.slice(2);
${usageSessionSource(`appendFileSync(${JSON.stringify(requests)}, JSON.stringify([subtype]) + "\\n");
      if (dir) writeFileSync(join(dir, ".credentials.json"), JSON.stringify({
        claudeAiOauth: {
          accessToken: "renewed-token",
          refreshToken: "stub-refresh-2",
          expiresAt: Date.now() + 3600000,
          refreshTokenExpiresAt: Date.now() + 30 * 24 * 3600000,
          subscriptionType: "max",
        },
      }), { mode: 0o600 });`)}
  const run = spawnSync(process.execPath, [${JSON.stringify(client)}, ...args], { stdio: "inherit" });
  process.exit(run.status ?? 0);
}
`,
    { mode: 0o755 },
  );
}

/** The installed client owns this renewal/login rewrite, not the app. */
export function writeRefusedClaudeClient(dir: string, client: string): void {
  writeFileSync(
    join(dir, "refused-claude.mjs"),
    `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
const home = process.env.HOME;
const dir = process.env.CLAUDE_CONFIG_DIR || (home ? join(home, ".claude") : undefined);
const args = process.argv.slice(2);
const file = dir ? join(dir, ".credentials.json") : undefined;
const current = () => {
  try {
    return JSON.parse(readFileSync(file, "utf8")).claudeAiOauth.accessToken;
  } catch {
    return undefined;
  }
};
const write = (accessToken) =>
  writeFileSync(file, JSON.stringify({
    claudeAiOauth: {
      accessToken,
      refreshToken: "stub-refresh-" + accessToken,
      expiresAt: Date.now() + 3600000,
      subscriptionType: "max",
    },
  }), { mode: 0o600 });
${usageSessionSource(`if (file && current() !== "fresh-token") write("refused-" + Date.now());`)}
  if (file && args[0] === "auth" && args[1] === "login") write("fresh-token");
  const run = spawnSync(process.execPath, [${JSON.stringify(client)}, ...args], { stdio: "inherit" });
  process.exit(run.status ?? 0);
}
`,
    { mode: 0o755 },
  );
}

/**
 * The installed client signing in as `login`: its `auth login` inside a
 * folder the app names (CLAUDE_CONFIG_DIR) leaves that folder naming who
 * signed in, as the real client's does, then `client` runs as usual.
 */
export function writeSignInAsClaudeClient(
  dir: string,
  client: string,
  login: { email: string; accountUuid: string },
): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "sign-in-as-claude");
  const identity = JSON.stringify({
    oauthAccount: { emailAddress: login.email, accountUuid: login.accountUuid },
  });
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$1" = auth ] && [ "$2" = login ] && [ -n "$CLAUDE_CONFIG_DIR" ]; then
  mkdir -p "$CLAUDE_CONFIG_DIR" || exit 2
  printf '%s' ${shellLiteral(identity)} > "$CLAUDE_CONFIG_DIR/.claude.json" || exit 2
  printf '%s' ${shellLiteral(JSON.stringify({ email: login.email }))} > "$CLAUDE_CONFIG_DIR/stub-identity.json" || exit 2
fi
exec ${shellLiteral(client)} "$@"
`,
    { mode: 0o755 },
  );
  chmodSync(path, 0o755);
  return path;
}

/** The initialize handshake reads rows or the client's literal error response from this file. */
export function writeClaudeModelListing(
  file: string,
  rows: readonly { value: string; displayName: string }[] | string,
): void {
  writeFileSync(file, typeof rows === "string" ? rows : JSON.stringify(rows));
}
