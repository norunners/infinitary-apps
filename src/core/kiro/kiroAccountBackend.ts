import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import * as m from "@shared/i18n/messages.generated";
import type {
  AccountBackend,
  AccountBinding,
  AccountLoginRequest,
  AccountRef,
  AccountStatus,
  LogoutOutcome,
} from "../accounts/accountBackend";
import { statusFromHealth } from "../accounts/accountBackend";
import type { CredentialHealth, RenewalOutcome, RenewReason } from "../accounts/credentialHealth";
import { hostEnv } from "../hostEnv";
import { CATALOG_READ_CEILING_MS, type CatalogReadResult } from "../models/servedModels";
import { readKiroStore } from "./kiroStore";

export const KIRO_PROVIDER_ID = "kiro";
/**
 * A renewal goes over the network; one that stalls past this is stopped, so
 * it never holds up the allowance reading of every other account.
 */
const RENEW_TIME_LIMIT_MS = 60_000;
/**
 * A sign-in waits on the person entering its code; one nobody finished in
 * ten minutes is stopped, and Sign in starts a new one.
 */
const LOGIN_TIME_LIMIT_MS = 10 * 60_000;

export type KiroModel = { id: string; name?: string };
export type KiroRun = {
  timeoutMs?: number;
  /** Each piece of the command's output, as it prints it. */
  onStdout?: (chunk: string) => void;
  /** Stops the command. */
  signal?: AbortSignal;
};
/**
 * Runs kiro-cli in an account's data folder and resolves with what it
 * printed. A command that fails rejects with an error carrying its `stdout`,
 * as `execFile`'s does.
 */
export type KiroCommand = (args: readonly string[], root: string, run?: KiroRun) => Promise<string>;

export type KiroAccountBackendOptions = {
  command?: string;
  run?: KiroCommand;
  env?: () => NodeJS.ProcessEnv;
};

/** `kiro-cli whoami --format json` (3.10.2), an IAM Identity Center sign-in naming where it signs in. */
type KiroWhoami = { identity?: { label: string }; startUrl?: string; region?: string };
type KiroSignIn = { license: "free" } | { license: "pro"; startUrl: string; region: string };

const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;

/**
 * Runs Kiro with an account-specific vendor data root. The backend keeps the
 * root location and parses public command results; credential files remain
 * owned and written by Kiro, and a renewal compares only their saved expiry
 * before and after (kiroStore.ts).
 */
export class KiroAccountBackend implements AccountBackend {
  readonly id = "kiro" as const;
  private readonly command: string;
  private readonly runCommand: KiroCommand;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly lists = new Map<string, KiroModel[]>();

  constructor(options: KiroAccountBackendOptions = {}) {
    this.command = options.command ?? "kiro-cli";
    this.env = options.env ?? (() => hostEnv());
    this.runCommand = options.run ?? ((args, root, run) => this.run(args, root, run));
  }

  authTypes(providerId: string): ("oauth" | "api_key")[] {
    return providerId === KIRO_PROVIDER_ID ? ["oauth"] : [];
  }

  /**
   * kiro-cli's device sign-in, the one it runs without a terminal and from
   * a computer with no browser at hand: the person enters the code it
   * prints on the page it names. kiro-cli refuses a sign-in while its folder
   * holds one, so that one is signed out first.
   */
  async login(request: AccountLoginRequest): Promise<void> {
    if (request.providerId !== KIRO_PROVIDER_ID || request.type !== "oauth")
      throw new Error("This provider uses its own sign-in.");
    const { bridge } = request;
    const signIn = await this.askSignIn(request);
    mkdirSync(request.dir, { recursive: true, mode: 0o700 });
    let output = "";
    let shown = false;
    try {
      if (readKiroStore(request.dir).state !== "absent")
        await this.runCommand(["logout"], request.dir);
      await this.runCommand(loginArgs(signIn), request.dir, {
        timeoutMs: LOGIN_TIME_LIMIT_MS,
        ...(bridge.signal ? { signal: bridge.signal } : {}),
        onStdout: (chunk) => {
          output += chunk;
          if (shown) return;
          const code = deviceCode(output);
          if (!code) return;
          shown = true;
          const notice = {
            providerId: request.providerId,
            accountId: request.accountId,
            kind: "device_code" as const,
            message: m.kiroSignInCode(),
            url: code.url,
            userCode: code.userCode,
          };
          bridge.notify(notice);
          void bridge.openExternal(code.url).catch(() => {
            bridge.notify({ ...notice, openFailed: true });
          });
        },
      });
    } catch (error) {
      if (bridge.signal?.aborted) throw error;
      throw new Error(m.kiroSignInUnfinished());
    }
    await this.health(request);
    await this.discoverModels(request);
  }

  async logout(account: AccountRef): Promise<LogoutOutcome | undefined> {
    try {
      await this.runCommand(["logout"], account.dir);
      this.forget(account.accountId);
      return { login: "signed-out" };
    } catch {
      return { login: "not-signed-out" };
    }
  }

  async health(account: AccountRef): Promise<CredentialHealth> {
    let whoami: KiroWhoami;
    try {
      whoami = parseWhoami(await this.runCommand(["whoami", "--format", "json"], account.dir));
    } catch (error) {
      if (isUnsigned(error)) return { state: "unsigned" };
      return { state: "degraded", reason: "unavailable" };
    }
    const store = readKiroStore(account.dir);
    const expiresAt = store.state === "present" ? store.expiresAt : undefined;
    return {
      state: "healthy",
      authType: "oauth",
      ...(whoami.identity ? { identity: whoami.identity } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    };
  }

  async renew(account: AccountRef, _reason: RenewReason): Promise<RenewalOutcome> {
    const before = readKiroStore(account.dir);
    if (before.state === "absent") return { outcome: "no_credential" };
    if (before.state === "unreadable") return { outcome: "unreadable" };
    // `whoami` answers from the saved sign-in, and kiro-cli renews an expired
    // access before it does; only the saved expiry moving forward is a
    // renewal, whatever the command printed.
    const answered = await this.runCommand(["whoami"], account.dir, {
      timeoutMs: RENEW_TIME_LIMIT_MS,
    }).then(
      () => true,
      () => false,
    );
    const after = readKiroStore(account.dir);
    if (after.state === "absent") return { outcome: "no_credential" };
    if (after.state === "unreadable") return { outcome: "unreadable" };
    if ((after.expiresAt ?? 0) > (before.expiresAt ?? 0)) return { outcome: "renewed" };
    return { outcome: answered ? "unchanged" : "failed" };
  }

  async status(account: AccountRef): Promise<AccountStatus> {
    return statusFromHealth(await this.health(account));
  }

  binding(account: AccountRef): AccountBinding {
    return { via: "kiro-root", rootDir: account.dir };
  }

  /** The account's own list, as `kiro-cli chat --list-models` names it; the last one read when this read fails. */
  async discoverModels(account: AccountRef): Promise<KiroModel[]> {
    await this.readModels(account);
    return this.models(account.accountId);
  }

  /** A fresh catalog read reports failures even while the last known list still serves. */
  async readModels(account: AccountRef): Promise<CatalogReadResult> {
    try {
      const listed = parseModels(
        await this.runCommand(["chat", "--list-models", "--format", "json"], account.dir, {
          timeoutMs: CATALOG_READ_CEILING_MS,
        }),
      );
      if (!listed.length) return { status: "failed", reason: "empty" };
      this.lists.set(account.accountId, listed);
      return { status: "ok", models: [...listed] };
    } catch (error) {
      if (isUnsigned(error)) return { status: "failed", reason: "signed_out" };
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT")
        return { status: "failed", reason: "no_client" };
      return { status: "failed", reason: "error" };
    }
  }

  models(accountId: string): KiroModel[] {
    return [...(this.lists.get(accountId) ?? [])];
  }

  forget(accountId: string): void {
    this.lists.delete(accountId);
  }

  /**
   * How this account signs in: an AWS Builder ID, or an organization's IAM
   * Identity Center, whose start URL and region start from another Kiro
   * account's that signs in there.
   */
  private async askSignIn(request: AccountLoginRequest): Promise<KiroSignIn> {
    const { bridge } = request;
    const ask = (prompt: {
      kind: "select" | "text";
      message: string;
      placeholder?: string;
      value?: string;
      options?: { id: string; label: string }[];
    }) =>
      bridge.prompt({
        promptId: randomUUID(),
        providerId: request.providerId,
        accountId: request.accountId,
        ...prompt,
      });
    const how = await ask({
      kind: "select",
      message: m.kiroSignInHow(),
      options: [
        // i18n-exempt: AWS's names for its two sign-ins
        { id: "free", label: "AWS Builder ID" },
        // i18n-exempt: AWS's names for its two sign-ins
        { id: "pro", label: "IAM Identity Center" },
      ],
    });
    if (how === "free") return { license: "free" };
    if (how !== "pro") throw new Error(m.kiroSignInChoose());
    const known = await this.knownIdentityCenter(request.relatedAccounts ?? []);
    const startUrl = (
      await ask({
        kind: "text",
        message: m.kiroSignInStartUrl(),
        // i18n-exempt: an address's shape
        placeholder: "https://d-0000000000.awsapps.com/start",
        ...(known?.startUrl ? { value: known.startUrl } : {}),
      })
    ).trim();
    if (!isHttpsAddress(startUrl)) throw new Error(m.kiroSignInStartUrlInvalid());
    const region = (
      await ask({
        kind: "text",
        message: m.kiroSignInRegion(),
        // i18n-exempt: an AWS region's name
        placeholder: "us-east-1",
        ...(known?.region ? { value: known.region } : {}),
      })
    )
      .trim()
      .toLowerCase();
    if (!REGION.test(region)) throw new Error(m.kiroSignInRegionInvalid());
    return { license: "pro", startUrl, region };
  }

  private async knownIdentityCenter(
    related: readonly AccountRef[],
  ): Promise<KiroWhoami | undefined> {
    for (const account of related) {
      if (account.providerId !== KIRO_PROVIDER_ID) continue;
      const whoami = await this.runCommand(["whoami", "--format", "json"], account.dir).then(
        parseWhoami,
        () => undefined,
      );
      if (whoami?.startUrl && whoami.region) return whoami;
    }
    return undefined;
  }

  private run(args: readonly string[], root: string, run: KiroRun = {}): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        this.command,
        [...args],
        {
          env: { ...this.env(), XDG_DATA_HOME: root },
          maxBuffer: 256 * 1024,
          ...(run.timeoutMs !== undefined ? { timeout: run.timeoutMs } : {}),
          ...(run.signal ? { signal: run.signal } : {}),
        },
        (error, stdout, stderr) =>
          error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout),
      );
      // A sign-in waits on the person; nothing is typed into it.
      child.stdin?.end();
      if (run.onStdout)
        child.stdout?.on("data", (chunk: Buffer | string) => run.onStdout?.(String(chunk)));
    });
  }
}

function loginArgs(signIn: KiroSignIn): string[] {
  const args = ["login", "--use-device-flow", "--license", signIn.license];
  return signIn.license === "pro"
    ? [...args, "--identity-provider", signIn.startUrl, "--region", signIn.region]
    : args;
}

/** The code and page kiro-cli 3.10.2 prints for a device sign-in: `Code: ABCD-EFGH`, then `Open this URL: https://...`. */
function deviceCode(output: string): { userCode: string; url: string } | undefined {
  const userCode = output.match(/Code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\b/)?.[1];
  const url = output.match(/Open this URL:\s*(https:\/\/\S+)/)?.[1];
  return userCode && url ? { userCode, url } : undefined;
}

function isHttpsAddress(text: string): boolean {
  try {
    return new URL(text).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * `whoami --format json` prints its JSON on the first line, then the
 * profile in words; a signed-out folder prints `{"account":null}` and exits 1.
 */
function parseWhoami(output: string): KiroWhoami {
  const value = firstJson(output);
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    ...(typeof record.email === "string" ? { identity: { label: record.email } } : {}),
    ...(typeof record.startUrl === "string" ? { startUrl: record.startUrl } : {}),
    ...(typeof record.region === "string" ? { region: record.region } : {}),
  };
}

/** `chat --list-models --format json`: `{"models":[{"model_id","model_name",...}],"default_model"}`. */
function parseModels(output: string): KiroModel[] {
  const value = firstJson(output);
  const listed =
    value && typeof value === "object" ? (value as { models?: unknown }).models : undefined;
  if (!Array.isArray(listed)) throw new Error("Kiro returned no model list.");
  return listed.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const { model_id: id, model_name: name } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !id) return [];
    return [{ id, ...(typeof name === "string" && name !== id ? { name } : {}) }];
  });
}

function firstJson(output: string): unknown {
  const line = output.split("\n").find((text) => text.trim().startsWith("{"));
  if (line === undefined) throw new Error("Kiro returned an invalid response.");
  return JSON.parse(line);
}

/** A signed-out folder: `whoami` prints `{"account":null}`, or kiro-cli says it is not logged in. */
function isUnsigned(error: unknown): boolean {
  const { stdout, stderr, message } = (error ?? {}) as {
    stdout?: unknown;
    stderr?: unknown;
    message?: unknown;
  };
  if (typeof stdout === "string") {
    try {
      const value = firstJson(stdout);
      if (value && typeof value === "object" && (value as { account?: unknown }).account === null)
        return true;
    } catch {}
  }
  return [stderr, message].some((text) => typeof text === "string" && /not logged in/i.test(text));
}
