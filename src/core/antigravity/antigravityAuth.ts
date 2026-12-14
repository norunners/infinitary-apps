import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANTIGRAVITY_PROVIDER_ID,
  antigravityChipInstallNote,
  antigravityInstallLink,
  antigravityMissingText,
} from "@shared/antigravity";
import { CLIENT_MISSING } from "@shared/claudeClient";
import * as m from "@shared/i18n/messages.generated";
import { keepsOneAccount, type ProviderUnavailable } from "@shared/providers";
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
  ANTIGRAVITY_TIER_FILE,
  buildAgyFolderLaunch,
  ensureAntigravityFolder,
  hasAntigravityTokenFile,
  holdAntigravityTokenForWipe,
  holdsAntigravityFolder,
  readAntigravityFolder,
  removeAntigravityFolder,
  wipeAntigravityFolder,
  writeAntigravityFolder,
} from "./antigravityFolder";
import { AGY_OLDEST_SERVED, ANTIGRAVITY_WORDS } from "./antigravitySession";
import {
  checkSignIn,
  SIGN_IN_CHECK_MS,
  type SignInCheck,
  type SignInCheckOptions,
} from "./antigravitySignInCheck";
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
 * Once the program's own sign-in ends signed in, the same check reads what
 * it offers the new sign-in, so its models reach the lists at once.
 * Removing a folder account sends ACP `logout` on its folder and deletes the
 * folder; removing a legacy terminal account unbinds only. The background offer
 * check (`checkOffers`) runs on the account's folder (or a legacy `offer-check`
 * folder) to read models and tier without judging the sign-in.
 *
 * While Antigravity keeps one account (`keepsOneAccount`, the build's
 * default), none of that folder path runs: every account binds to agy's own
 * sign-in, connecting asks agy whether it is signed in and otherwise runs
 * agy's own sign-in with no folder and then asks again, and removing an
 * account sends agy nothing (docs/antigravity-client.md, "One account on agy's own sign-in").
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

/** Accounts on agy's own sign-in: the temporary folder inside an account's folder for `checkOffers`. */
const OFFER_CHECK_FOLDER = "offer-check";

/** Accounts on agy's own sign-in: the temporary folder inside an account's folder for the sign-in's check. */
const SIGN_IN_CHECK_FOLDER = "check";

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
  /** Hears each sign-in that ended signed in, once it has read what the program offers. */
  onSignedIn?: (accountId: string) => void;
};

/** Where a sign-in asks the program whether it opens a session (`checkSignIn`). */
type SignInFolder = Pick<
  SignInCheckOptions,
  "folder" | "ownFolder" | "agyOwnSignIn" | "keepFolder" | "launcherKind"
>;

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
   * Connects the account through the program's own sign-in: on agy's own
   * sign-in while Antigravity keeps one account (`loginOnAgy`), otherwise
   * into the account's own folder (`loginInFolder`). A sign-in that ran the
   * program's own sign-in then asks the program once what it offers, so the
   * account's lists name every offered model at once (#808).
   */
  async login(request: AccountLoginRequest): Promise<void> {
    if (request.type !== "oauth") throw new Error(ANTIGRAVITY_LOGIN_WORDS.keyRefused);
    const env = this.env();
    const program = this.program(env);
    if (!program) throw new Error(antigravityMissingText());
    this.signingIn += 1;
    try {
      if (keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)) await this.loginOnAgy(request, env, program);
      else await this.loginInFolder(request, env, program);
      // Inside the sign-in, so a background check that the sign-in skipped is forgotten too.
      this.options.onSignedIn?.(request.accountId);
    } finally {
      this.signingIn -= 1;
    }
  }

  /**
   * Signs into the account's own folder (`accounts/google-antigravity/<id>/home/.gemini`)
   * with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, never touching the person's Terminal
   * Keychain sign-in. For an existing folder account with a token file already present
   * (unless `another` was requested), checks that folder's sign-in first; otherwise runs
   * `agy acp --login --gemini-dir <folder>`, verifies the token file exists afterward
   * without reading it, and reads what the folder's sign-in offers.
   */
  private async loginInFolder(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
  ): Promise<void> {
    const geminiDir = ensureAntigravityFolder(request.dir);
    const where: SignInFolder = {
      folder: geminiDir,
      ownFolder: true,
      keepFolder: true,
      launcherKind: "sign-in-check",
    };
    if (
      !request.another &&
      readAntigravityFolder(request.dir) !== undefined &&
      hasAntigravityTokenFile(geminiDir) &&
      (await this.signedInAlready(request, env, program, where))
    ) {
      return;
    }
    // A program older than sessions serve may have no `acp --login` and
    // answer it with usage text whose address is no sign-in page (#691).
    const served = buildAgyFolderLaunch({
      kind: "sign-in-check",
      baseArgs: program.args,
      geminiDir,
      env,
    });
    if (!(await this.served(program, served, geminiDir))) throw new Error(ANTIGRAVITY_WORDS.old);
    // A tier the check read before names an earlier sign-in, perhaps another account's.
    rmSync(join(request.dir, ANTIGRAVITY_TIER_FILE), { force: true });
    await this.programLogin(
      request,
      program,
      buildAgyFolderLaunch({ kind: "login", baseArgs: program.args, geminiDir, env }),
    );
    if (!hasAntigravityTokenFile(geminiDir)) {
      throw new Error(ANTIGRAVITY_LOGIN_WORDS.noToken);
    }
    writeAntigravityFolder(request.dir);
    await this.readOffers(request, env, program, where);
  }

  /**
   * Connects an account on agy's own sign-in, the only sign-in while
   * Antigravity keeps one account: asks agy, in a scratch folder of the
   * account's own, whether it is signed in, and if a session opens keeps its
   * plan tier and models with no Google page. Otherwise it runs agy's own
   * sign-in, `agy acp --login` with no folder and no file-token switch, so
   * the sign-in lands where agy keeps its own, as the terminal's would; the
   * app opens Google's link and passes the code back, then asks agy the same
   * way what it offers the new sign-in. No account folder is made, read or
   * written.
   */
  private async loginOnAgy(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
  ): Promise<void> {
    const scratch = join(request.dir, SIGN_IN_CHECK_FOLDER);
    const where: SignInFolder = { folder: scratch, agyOwnSignIn: true };
    if (await this.signedInAlready(request, env, program, where)) return;
    ensureScratch(scratch);
    try {
      const served = {
        args: [...program.args, "acp", "--gemini-dir", scratch],
        env: usageEnv(env),
      };
      if (!(await this.served(program, served, scratch))) throw new Error(ANTIGRAVITY_WORDS.old);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    // A tier the check read before names an earlier sign-in, perhaps another account's.
    rmSync(join(request.dir, ANTIGRAVITY_TIER_FILE), { force: true });
    await this.programLogin(request, program, {
      args: [...program.args, "acp", "--login"],
      env,
    });
    await this.readOffers(request, env, program, where);
  }

  /**
   * Before the program's own sign-in: asks the program whether this sign-in
   * already opens a session, and keeps its tier and models when it does.
   */
  private async signedInAlready(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
    where: SignInFolder,
  ): Promise<boolean> {
    const { bridge } = request;
    bridge.notify({
      providerId: request.providerId,
      accountId: request.accountId,
      kind: "progress",
      message: ANTIGRAVITY_LOGIN_WORDS.checking,
    });
    const checked = await this.ask(request, env, program, where);
    if (bridge.signal?.aborted) throw new Error("The sign-in was stopped.");
    if (!checked.signedIn) return false;
    writeTier(request.dir, checked.tier ?? null);
    this.options.onOffered?.(request.accountId, checked.offered);
    return true;
  }

  /**
   * After the program's own sign-in ended signed in: asks the program once,
   * as the check before it does, what it offers the new sign-in, and keeps
   * the models and the tier a session that opened named. Any other answer,
   * or a person stopping it, leaves the sign-in as it is, with the shipped
   * list until a later offer check reads the program's own.
   */
  private async readOffers(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
    where: SignInFolder,
  ): Promise<void> {
    const checked = await this.ask(request, env, program, where);
    if (!checked.signedIn) return;
    this.options.onOffered?.(request.accountId, checked.offered);
    try {
      writeTier(request.dir, checked.tier ?? null);
    } catch {
      // The row names no tier until the next offer check writes one.
    }
  }

  /** Asks the program, in the folder `where` names, whether this sign-in opens a session. */
  private ask(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
    where: SignInFolder,
  ): Promise<SignInCheck> {
    return checkSignIn({
      program,
      env: usageEnv(env),
      ...where,
      clientVersion: this.options.clientVersion ?? "0.0.0",
      ...(this.options.checkTimeoutMs !== undefined ? { waitMs: this.options.checkTimeoutMs } : {}),
      ...(request.bridge.signal ? { signal: request.bridge.signal } : {}),
    });
  }

  /**
   * Whether the program is one sessions serve, asked with a launch the
   * caller built (`programServed`).
   */
  private served(
    program: { command: string },
    launch: { args: string[]; env: NodeJS.ProcessEnv },
    cwd: string,
  ): Promise<boolean> {
    return programServed(
      { command: program.command, args: launch.args, env: launch.env, cwd },
      this.options.clientVersion ?? "0.0.0",
      this.options.checkTimeoutMs ?? SIGN_IN_CHECK_MS,
    );
  }

  /** The account's own folder, which no run reads while Antigravity keeps one account. */
  private ownFolder(accountDir: string): string | undefined {
    return keepsOneAccount(ANTIGRAVITY_PROVIDER_ID) ? undefined : readAntigravityFolder(accountDir);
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
    const ownGeminiDir = this.ownFolder(account.dir);
    const checked = await checkSignIn({
      program,
      env: usageEnv(env),
      folder: ownGeminiDir ?? join(account.dir, OFFER_CHECK_FOLDER),
      ...(ownGeminiDir
        ? { ownFolder: true, keepFolder: true, launcherKind: "offer-check" as const }
        : keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)
          ? { agyOwnSignIn: true }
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

  /**
   * Runs the program's own sign-in with the launch the caller built: into
   * an account's folder with file-token storage forced (`buildAgyFolderLaunch`),
   * or, while Antigravity keeps one account, `agy acp --login` alone, which
   * signs in where agy keeps its own sign-in. The program prints Google's
   * link and reads the code the page shows from its stdin.
   */
  private async programLogin(
    request: AccountLoginRequest,
    program: { command: string },
    launch: { args: string[]; env: NodeJS.ProcessEnv },
  ): Promise<void> {
    const { bridge } = request;
    const where = { providerId: request.providerId, accountId: request.accountId };
    bridge.notify({ ...where, kind: "progress", message: ANTIGRAVITY_LOGIN_WORDS.opening });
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
   * empties the token inode across any Windows hard links in task folders or
   * kept first mate folders, and removes the account folder. For a legacy terminal account,
   * unbinds only so the person's Terminal Keychain sign-in stays untouched.
   *
   * While Antigravity keeps one account, removing one unbinds it and never
   * signs agy out; a folder sign-in left from before is wiped and deleted
   * with nothing sent to the program (`wipeAntigravityFolder`).
   */
  async logout(account: AccountRef): Promise<LogoutOutcome> {
    if (keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)) {
      if (holdsAntigravityFolder(account.dir)) wipeAntigravityFolder(account.dir);
      return { login: "kept" };
    }
    const geminiDir = readAntigravityFolder(account.dir);
    if (!geminiDir) return { login: "kept" };
    const env = this.env();
    const program = this.program(env);
    // One more hard link held across ACP logout, so the wipe empties it even
    // if logout fails or unlinks the account's own token path.
    const wipe = holdAntigravityTokenForWipe(account.dir);
    try {
      if (program && hasAntigravityTokenFile(geminiDir)) {
        await acpLogoutFolder(program, env, geminiDir, this.options.clientVersion ?? "0.0.0");
      }
    } finally {
      wipe();
    }
    removeAntigravityFolder(account.dir);
    return { login: "signed-out" };
  }

  /**
   * The program on this computer, the folder token file (existence only, never
   * read) for a folder account, and the plan tier the last check read are the
   * facts read here.
   */
  async health(account: AccountRef): Promise<CredentialHealth> {
    const geminiDir = this.ownFolder(account.dir);
    // While Antigravity keeps one account, every account is on agy's own
    // sign-in and names no login: a row named `terminal` would ask to move
    // into a folder of its own (`asksOwnFolderSignIn`), which no longer exists.
    const login = keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)
      ? {}
      : { antigravityLogin: geminiDir ? ("own-folder" as const) : ("terminal" as const) };
    if (!this.installed()) {
      return {
        state: "degraded",
        reason: CLIENT_MISSING,
        detail: antigravityMissingText(undefined, this.appFound(this.env())),
        ...login,
      };
    }
    if (geminiDir && !hasAntigravityTokenFile(geminiDir)) {
      return { state: "unsigned", ...login };
    }
    const tier = readTier(account.dir);
    return {
      state: "healthy",
      authType: "oauth",
      ...login,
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
    const geminiDir = this.ownFolder(account.dir);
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
  launch: { command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string },
  clientVersion: string,
  waitMs: number,
): Promise<boolean> {
  const acp = new AcpConnection(launch, async () => null);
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
    const saved: unknown = JSON.parse(readFileSync(join(dir, ANTIGRAVITY_TIER_FILE), "utf8"));
    const tier = (saved as { tier?: unknown } | null)?.tier;
    return typeof tier === "string" && tier ? tier : undefined;
  } catch {
    return undefined;
  }
}

/** Saves the plan tier a check read into an account's folder, for the row (`health`). */
function writeTier(dir: string, tier: string | null): void {
  writeFileSync(join(dir, ANTIGRAVITY_TIER_FILE), JSON.stringify({ tier }), { mode: 0o600 });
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

/** Makes the scratch folder the version question runs in, readable by this user alone. */
function ensureScratch(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}

function stopChild(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
}
