import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANTIGRAVITY_PROVIDER_ID,
  antigravityChipInstallNote,
  antigravityInstallLink,
  antigravityMissingText,
} from "@shared/antigravity";
import { CLIENT_MISSING } from "@shared/claudeClient";
import * as m from "@shared/i18n/messages.generated";
import type { ProviderUnavailable } from "@shared/providers";
import {
  type AccountBackend,
  type AccountBinding,
  type AccountLoginRequest,
  type AccountRef,
  type AccountStatus,
  type LogoutOutcome,
  statusFromHealth,
} from "../accounts/accountBackend";
import type { CredentialHealth, RenewalOutcome } from "../accounts/credentialHealth";
import { hostEnv } from "../hostEnv";
import { AcpConnection, AcpTimeout, isRecord } from "./acpConnection";
import {
  isOfferedAntigravityModel,
  type OfferedModel,
  versionAtLeast,
  versionOf,
} from "./acpReading";
import { antigravityAppFound, resolveAgyExecutable } from "./agyExecutable";
import {
  ANTIGRAVITY_FOLDER_FILE,
  antigravityAccountHome,
  antigravityTokenFile,
  buildAgyFolderLaunch,
  ensureAntigravityFolder,
  hasAntigravityTokenFile,
  readAntigravityFolder,
  writeAntigravityFolder,
} from "./antigravityFolder";
import { AGY_OLDEST_SERVED, ANTIGRAVITY_WORDS } from "./antigravitySession";
import { checkSignIn, SIGN_IN_CHECK_MS } from "./antigravitySignInCheck";
import { usageEnv } from "./antigravityUsage";

/**
 * The account backend for a Google AI plan run through the Antigravity
 * program the person installed (INF-3776; per-account folders in INF-9071
 * part 2; docs/antigravity-client.md). The program holds the person's Google
 * sign-in and is the only thing that reads it: each folder account keeps its
 * agy folder at `accounts/google-antigravity/<id>/home/.gemini` (mode 0700),
 * signs in with `agy acp --login --gemini-dir <folder>` and
 * `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, and Infinitary never reads, copies or
 * refreshes what it saves and never touches the person's Terminal Keychain
 * sign-in.
 *
 * A new account signs directly into its own folder; an existing folder account
 * with a token file checks that folder first unless `another` was requested.
 * Removing a folder account sends ACP `logout` on its folder and deletes the
 * folder; removing a legacy terminal account unbinds only. The background offer
 * check (`checkOffers`) runs on the account's folder (or a legacy `offer-check`
 * folder) to read models and tier without judging the sign-in.
 */

/** How long the program's own sign-in may take, a browser page included. */
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

/** The sign-in's words, read when said so they speak the current language. */
export const ANTIGRAVITY_LOGIN_WORDS = {
  get opening() {
    return m.accountsAntigravityLoginOpening();
  },
  get finish() {
    return m.accountsAntigravityLoginFinish();
  },
  get code() {
    return m.accountsAntigravityLoginCode();
  },
  get codePlaceholder() {
    return m.accountsAntigravityLoginCodePlaceholder();
  },
  get unfinished() {
    return m.accountsAntigravityLoginUnfinished();
  },
  get timedOut() {
    return m.accountsAntigravityLoginTimedOut();
  },
  get keyRefused() {
    return m.accountsAntigravityLoginKeyRefused();
  },
  get checking() {
    return m.accountsAntigravityLoginChecking();
  },
  get noToken() {
    return m.accountsAntigravityLoginNoToken();
  },
};

/**
 * How the backend starts the program: the command and any leading
 * arguments, to which folder sign-in adds `acp --login --gemini-dir <folder>`,
 * folder/legacy checks and folder logout add `acp --gemini-dir <folder>`.
 * A stand-in replaces it in tests.
 */
export type AgyProgram = (
  env: NodeJS.ProcessEnv,
) => { command: string; args: string[] } | undefined;

export const defaultAgyProgram: AgyProgram = (env) => {
  const command = resolveAgyExecutable(env);
  return command ? { command, args: [] } : undefined;
};

/** The file in an account's folder that names the plan tier the check last read. */
const TIER_FILE = "antigravity-tier.json";

/** Legacy terminal accounts only: the temporary folder inside an account's folder for `checkOffers`. */
const OFFER_CHECK_FOLDER = "offer-check";

/**
 * What one background offer check found (`checkOffers`): the models and
 * tier of the session it opened, why it did not run, or why its answer
 * changes nothing: the program opened no session, or the session it opened
 * offered no Gemini model (`no-gemini`).
 */
export type OfferCheck =
  | { outcome: "opened"; offered: OfferedModel[]; tierChanged: boolean }
  | { outcome: "skipped"; why: "missing" | "signing-in" }
  | { outcome: "failed"; why: "signed-out" | "timed-out" | "stopped" | "other" | "no-gemini" };

export type AntigravityAuthBackendOptions = {
  /** Where the program is; the installed `agy` by default. */
  program?: AgyProgram;
  /** The environment the program runs in; the host's by default. */
  env?: () => NodeJS.ProcessEnv;
  loginTimeoutMs?: number;
  /** How long the sign-in check may take (`SIGN_IN_CHECK_MS` by default). */
  checkTimeoutMs?: number;
  /** This app's version, which the check names itself with. */
  clientVersion?: string;
  /** Whether Google's Antigravity app or IDE is here; `antigravityAppFound` by default. */
  appFound?: (env: NodeJS.ProcessEnv) => boolean;
  /** Hears the models a check's opened session offered, as each session's are heard. */
  onOffered?: (accountId: string, models: readonly OfferedModel[]) => void;
};

export class AntigravityAuthBackend implements AccountBackend {
  readonly id = "antigravity" as const;
  private readonly program: AgyProgram;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly loginTimeoutMs: number;
  private readonly appFound: (env: NodeJS.ProcessEnv) => boolean;
  /** Sign-ins running now: a background check waits for none and starts during none. */
  private signingIn = 0;

  constructor(private readonly options: AntigravityAuthBackendOptions = {}) {
    this.program = options.program ?? defaultAgyProgram;
    this.env = options.env ?? (() => hostEnv());
    this.loginTimeoutMs = options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS;
    this.appFound = options.appFound ?? ((env) => antigravityAppFound(env));
  }

  private installed(): boolean {
    return this.program(this.env()) !== undefined;
  }

  /** A Google AI plan signs in through the program; there is no key to paste here. */
  authTypes(providerId: string): ("oauth" | "api_key")[] {
    return providerId === ANTIGRAVITY_PROVIDER_ID && this.installed() ? ["oauth"] : [];
  }

  /**
   * No program on this computer: the chip stays, disabled, says so, and links
   * Google's install page; when Google's Antigravity app or IDE is here
   * without the program, it says that instead.
   */
  unavailable(): ProviderUnavailable | undefined {
    if (this.installed()) return undefined;
    const appFound = this.appFound(this.env());
    return {
      note: antigravityChipInstallNote(),
      detail: antigravityMissingText(undefined, appFound),
      link: antigravityInstallLink(),
      ...(appFound ? { appFound } : {}),
    };
  }

  /**
   * Signs into the account's own folder (`accounts/google-antigravity/<id>/home/.gemini`)
   * with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, never touching the person's Terminal
   * Keychain sign-in. For an existing folder account with a token file already present
   * (unless `another` was requested), checks that folder's sign-in first; otherwise runs
   * `agy acp --login --gemini-dir <folder>` and verifies the token file exists afterward
   * without reading it.
   */
  async login(request: AccountLoginRequest): Promise<void> {
    if (request.type !== "oauth") throw new Error(ANTIGRAVITY_LOGIN_WORDS.keyRefused);
    const env = this.env();
    const program = this.program(env);
    if (!program) throw new Error(antigravityMissingText());
    const geminiDir = ensureAntigravityFolder(request.dir);
    this.signingIn += 1;
    try {
      if (
        !request.another &&
        readAntigravityFolder(request.dir) !== undefined &&
        hasAntigravityTokenFile(geminiDir) &&
        (await this.signedInAlready(request, env, program, geminiDir))
      ) {
        return;
      }
      // A program older than sessions serve may have no `acp --login` and
      // answer it with usage text whose address is no sign-in page (#691).
      if (
        !(await programServed(
          program,
          env,
          geminiDir,
          this.options.clientVersion ?? "0.0.0",
          this.options.checkTimeoutMs ?? SIGN_IN_CHECK_MS,
        ))
      ) {
        throw new Error(ANTIGRAVITY_WORDS.old);
      }
      // A tier the check read before names an earlier sign-in, perhaps another account's.
      rmSync(join(request.dir, TIER_FILE), { force: true });
      await this.programLogin(request, env, program, geminiDir);
      if (!hasAntigravityTokenFile(geminiDir)) {
        throw new Error(ANTIGRAVITY_LOGIN_WORDS.noToken);
      }
      writeAntigravityFolder(request.dir);
    } finally {
      this.signingIn -= 1;
    }
  }

  /**
   * The background offer check (INF-8664's approved plan, part 1;
   * docs/antigravity-client.md, "The model list"): the sign-in check's
   * exchange with no sign-in after it. A session it opened names the models
   * the program offers this sign-in and the plan tier, which it saves for
   * the row when the program named one beside a Gemini model. Any other
   * answer, a session offering no Gemini model included, changes nothing:
   * a background check never runs the program's own sign-in, never opens a
   * browser and never records a sign-out, since sessions and the person's
   * press stay the only judges of the sign-in. It runs in a folder of the
   * account's own and never during a sign-in; its one caller,
   * `AntigravityHome.checkOffers`, runs one check at a time.
   */
  async checkOffers(account: AccountRef): Promise<OfferCheck> {
    const env = this.env();
    const program = this.program(env);
    if (!program) return { outcome: "skipped", why: "missing" };
    if (this.signingIn > 0) return { outcome: "skipped", why: "signing-in" };
    const ownGeminiDir = readAntigravityFolder(account.dir);
    const checked = await checkSignIn({
      program,
      env: usageEnv(env),
      folder: ownGeminiDir ?? join(account.dir, OFFER_CHECK_FOLDER),
      ...(ownGeminiDir
        ? { ownFolder: true, keepFolder: true, launcherKind: "offer-check" as const }
        : {}),
      clientVersion: this.options.clientVersion ?? "0.0.0",
      ...(this.options.checkTimeoutMs !== undefined ? { waitMs: this.options.checkTimeoutMs } : {}),
    });
    if (!checked.signedIn) return { outcome: "failed", why: checked.why };
    if (!checked.offered.some(isOfferedAntigravityModel))
      return { outcome: "failed", why: "no-gemini" };
    // A sign-in that began while the program answered may be another
    // Google account's, so its tier is the sign-in's to write.
    let tierChanged = false;
    if (this.signingIn === 0 && checked.tier && checked.tier !== readTier(account.dir)) {
      try {
        writeTier(account.dir, checked.tier);
        tierChanged = true;
      } catch {
        // The row keeps the tier it named; the next check writes again.
      }
    }
    return { outcome: "opened", offered: checked.offered, tierChanged };
  }

  /** Asks the program whether the account's folder is signed in; true when its session opened. */
  private async signedInAlready(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
    geminiDir: string,
  ): Promise<boolean> {
    const { bridge } = request;
    const where = { providerId: request.providerId, accountId: request.accountId };
    bridge.notify({ ...where, kind: "progress", message: ANTIGRAVITY_LOGIN_WORDS.checking });
    const checked = await checkSignIn({
      program,
      env: usageEnv(env),
      folder: geminiDir,
      ownFolder: true,
      keepFolder: true,
      launcherKind: "sign-in-check",
      clientVersion: this.options.clientVersion ?? "0.0.0",
      ...(this.options.checkTimeoutMs !== undefined ? { waitMs: this.options.checkTimeoutMs } : {}),
      ...(bridge.signal ? { signal: bridge.signal } : {}),
    });
    if (bridge.signal?.aborted) throw new Error("The sign-in was stopped.");
    if (!checked.signedIn) return false;
    writeTier(request.dir, checked.tier ?? null);
    this.options.onOffered?.(request.accountId, checked.offered);
    return true;
  }

  /**
   * Runs the program's own sign-in (`agy acp --login --gemini-dir <folder>`)
   * with file-token storage forced so the sign-in stays inside this account's
   * folder and never touches the Terminal's Keychain sign-in.
   */
  private async programLogin(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
    geminiDir: string,
  ): Promise<void> {
    const { bridge } = request;
    const where = { providerId: request.providerId, accountId: request.accountId };
    bridge.notify({ ...where, kind: "progress", message: ANTIGRAVITY_LOGIN_WORDS.opening });
    const launch = buildAgyFolderLaunch({
      kind: "login",
      baseArgs: program.args,
      geminiDir,
      env,
    });
    const child = spawn(program.command, launch.args, {
      env: launch.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let output = "";
    let asked = false;
    let refusedFlag = false;
    let timedOut = false;
    let cancelled = false;
    const stop = () => stopChild(child);
    bridge.signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, this.loginTimeoutMs);
    timer.unref?.();
    // The program may exit while the code is being written; its exit says how it went.
    child.stdin?.on("error", () => {});
    const read = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (asked || refusedFlag) return;
      // The flag error comes before the usage text it prints, whose
      // addresses are the program's own pages, never Google's sign-in.
      if (FLAG_REFUSED.test(output)) {
        refusedFlag = true;
        return;
      }
      const link = signInLink(output);
      if (!link) return;
      asked = true;
      const notice = {
        ...where,
        kind: "auth_url" as const,
        message: ANTIGRAVITY_LOGIN_WORDS.finish,
        url: link,
      };
      bridge.notify(notice);
      void bridge.openExternal(link).catch(() => {
        bridge.notify({ ...notice, openFailed: true });
      });
      bridge
        .prompt({
          promptId: randomUUID(),
          ...where,
          kind: "manual_code",
          message: ANTIGRAVITY_LOGIN_WORDS.code,
          placeholder: ANTIGRAVITY_LOGIN_WORDS.codePlaceholder,
        })
        .then(
          (code) => {
            if (code.trim() && child.stdin?.writable) child.stdin.write(`${code.trim()}\n`);
          },
          () => {
            // The person left the code prompt: the sign-in ends here, not at the timeout.
            cancelled = true;
            stop();
          },
        );
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    }).finally(() => {
      clearTimeout(timer);
      bridge.signal?.removeEventListener("abort", stop);
    });
    if (code === 0) return;
    if (bridge.signal?.aborted || cancelled) throw new Error("The sign-in was stopped.");
    if (timedOut) throw new Error(ANTIGRAVITY_LOGIN_WORDS.timedOut);
    if (refusedFlag) throw new Error(ANTIGRAVITY_WORDS.old);
    throw new Error(ANTIGRAVITY_LOGIN_WORDS.unfinished);
  }

  /**
   * For a folder account, sends ACP `logout` on its folder (best-effort),
   * empties the token inode across any Windows hard links in task or seat
   * folders, and removes the account folder. For a legacy terminal account,
   * unbinds only so the person's Terminal Keychain sign-in stays untouched.
   */
  async logout(account: AccountRef): Promise<LogoutOutcome> {
    const geminiDir = readAntigravityFolder(account.dir);
    if (!geminiDir) return { login: "kept" };
    const env = this.env();
    const program = this.program(env);
    const tokenPath = antigravityTokenFile(geminiDir);
    // Hold one more hard link across ACP logout so truncating it empties any
    // Windows hard links left in seat or task folders even if logout fails or
    // unlinks the account's own token path.
    const wipePath = join(account.dir, ".antigravity-token-wipe");
    let linkedForWipe = false;
    try {
      linkSync(tokenPath, wipePath);
      linkedForWipe = true;
    } catch {
      // Token file absent or hard link unsupported; folder deletion still proceeds.
    }
    try {
      if (program && hasAntigravityTokenFile(geminiDir)) {
        await acpLogoutFolder(program, env, geminiDir, this.options.clientVersion ?? "0.0.0");
      }
    } finally {
      if (linkedForWipe) {
        try {
          truncateSync(wipePath, 0);
        } catch {
          // Best-effort wipe before unlinking.
        }
        rmSync(wipePath, { force: true });
      }
    }
    rmSync(antigravityAccountHome(account.dir), { recursive: true, force: true });
    rmSync(join(account.dir, ANTIGRAVITY_FOLDER_FILE), { force: true });
    return { login: "signed-out" };
  }

  /**
   * The program on this computer, the folder token file (existence only, never
   * read) for a folder account, and the plan tier the last check read are the
   * facts read here.
   */
  async health(account: AccountRef): Promise<CredentialHealth> {
    const geminiDir = readAntigravityFolder(account.dir);
    const antigravityLogin = geminiDir ? ("own-folder" as const) : ("terminal" as const);
    if (!this.installed()) {
      return {
        state: "degraded",
        reason: CLIENT_MISSING,
        detail: antigravityMissingText(undefined, this.appFound(this.env())),
        antigravityLogin,
      };
    }
    if (geminiDir && !hasAntigravityTokenFile(geminiDir)) {
      return { state: "unsigned", antigravityLogin };
    }
    const tier = readTier(account.dir);
    return {
      state: "healthy",
      authType: "oauth",
      antigravityLogin,
      ...(tier ? { identity: { plan: tier } } : {}),
    };
  }

  /** The program renews its own sign-in; the app has nothing to renew. */
  async renew(): Promise<RenewalOutcome> {
    return { outcome: "unsupported" };
  }

  async status(account: AccountRef): Promise<AccountStatus> {
    return statusFromHealth(await this.health(account));
  }

  binding(account: AccountRef): AccountBinding {
    const geminiDir = readAntigravityFolder(account.dir);
    return geminiDir ? { via: "antigravity-folder", geminiDir } : { via: "antigravity-login" };
  }
}

/**
 * The program's own flag parser refusing an argument the sign-in passes,
 * as agy 1.4.11 answers `acp --login`: "flags provided but not defined: -login".
 */
const FLAG_REFUSED = /flags? provided but not defined:/;

/**
 * Whether the program is one sessions serve (`AGY_OLDEST_SERVED`), asked as
 * a session's start asks: ACP `initialize` on the account's folder. A program
 * that exits on it has no `acp` mode, and one naming an older version is
 * refused; one that names no version or does not answer in time is left to
 * its own sign-in, as a session leaves it to its own start.
 */
async function programServed(
  program: { command: string; args: readonly string[] },
  env: NodeJS.ProcessEnv,
  geminiDir: string,
  clientVersion: string,
  waitMs: number,
): Promise<boolean> {
  const launch = buildAgyFolderLaunch({
    kind: "sign-in-check",
    baseArgs: program.args,
    geminiDir,
    env,
  });
  const acp = new AcpConnection(
    { command: program.command, args: launch.args, cwd: geminiDir, env: launch.env },
    async () => null,
  );
  try {
    const init = await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "infinitary", title: "Infinitary", version: clientVersion },
      },
      waitMs,
    );
    const agentInfo = isRecord(init) && isRecord(init.agentInfo) ? init.agentInfo : {};
    const version = versionOf(agentInfo.version);
    return !version || versionAtLeast(version, AGY_OLDEST_SERVED);
  } catch (caught) {
    return acp.alive || caught instanceof AcpTimeout;
  } finally {
    await acp.close(500);
  }
}

/** Sends ACP `initialize` + `logout` on a folder account; deleting the folder is the fallback. */
async function acpLogoutFolder(
  program: { command: string; args: readonly string[] },
  env: NodeJS.ProcessEnv,
  geminiDir: string,
  clientVersion: string,
): Promise<void> {
  const launch = buildAgyFolderLaunch({
    kind: "logout",
    baseArgs: program.args,
    geminiDir,
    env,
  });
  const acp = new AcpConnection(
    { command: program.command, args: launch.args, cwd: geminiDir, env: launch.env },
    async () => null,
  );
  try {
    await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "infinitary", title: "Infinitary", version: clientVersion },
      },
      5_000,
    );
    await acp.request("logout", {}, 5_000);
  } catch {
    // Best-effort: removing the folder clears the sign-in even if logout fails.
  } finally {
    await acp.close(500);
  }
}

/** The plan tier the check last read into an account's folder: the program's name for it, never a Google address. */
function readTier(dir: string): string | undefined {
  try {
    const saved: unknown = JSON.parse(readFileSync(join(dir, TIER_FILE), "utf8"));
    const tier = (saved as { tier?: unknown } | null)?.tier;
    return typeof tier === "string" && tier ? tier : undefined;
  } catch {
    return undefined;
  }
}

/** Saves the plan tier a check read into an account's folder, for the row (`health`). */
function writeTier(dir: string, tier: string | null): void {
  writeFileSync(join(dir, TIER_FILE), JSON.stringify({ tier }), { mode: 0o600 });
}

/**
 * The first web link the program printed whole (followed by a space or a
 * line end, so a link split across two reads is never opened cut short)
 * that is not its own page on this computer.
 */
export function signInLink(output: string): string | undefined {
  for (const match of output.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) {
    try {
      const url = new URL(match[0]);
      if (url.hostname === "localhost" || url.hostname === "127.0.0.1") continue;
      return match[0];
    } catch {
      // Not a link; keep looking.
    }
  }
  return undefined;
}

function stopChild(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
}
