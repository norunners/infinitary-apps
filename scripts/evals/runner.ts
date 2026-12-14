/** Developer-only runner. Account access is metadata plus the production session bindings. */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { Value } from "typebox/value";
import { hostEnv } from "../../src/core/hostEnv.ts";
import { INFINITARY_ENTRYPOINT } from "../../src/core/claude/claudeCli.ts";
import { defaultClaudeConfigDir } from "../../src/core/claude/claudeQuota.ts";
import { createClaudeSessionFactory } from "../../src/core/claude/session.ts";
import { encodeClaudeProjectDir } from "../../src/core/claude/claudeTranscript.ts";
import { appPathsFor } from "../../src/core/paths.ts";
import { ClaudeAuthBackend } from "../../src/core/claude/claudeAuth.ts";
import { AccountVault } from "../../src/core/pi/accountVault.ts";
import { claudeStoreDirOf } from "../../src/core/quota/homeQuota.ts";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers.ts";
import { ANTIGRAVITY_PROVIDER_ID } from "../../src/shared/antigravity.ts";
import { AntigravityAuthBackend } from "../../src/core/antigravity/antigravityAuth.ts";
import { resolveAgyExecutable } from "../../src/core/antigravity/agyExecutable.ts";
import { createAntigravitySessionFactory } from "../../src/core/antigravity/session.ts";
import { PiAccountBackend } from "../../src/core/pi/piAccountBackend.ts";
import { toolsFingerprint } from "../../src/core/pi/piResources.ts";
import { createPiSessionFactory } from "../../src/core/pi/session.ts";
import { TICK_PERIOD_MS, Ticker } from "../../src/core/orchestrator/ticker.ts";
import { BoundsWatcher } from "../../src/core/session/bounds.ts";
import { FIRSTMATE_MAX_OUTPUT_TOKENS } from "../../src/core/orchestrator/seat.ts";
import type {
  ModelSession,
  SessionBinding,
  SessionFactory,
  SessionImage,
} from "../../src/core/session/session.ts";
import type { BoundTool, ToolOutput } from "../../src/core/session/tools.ts";
import { readSession } from "../../src/core/storage/sessionReader.ts";
import { defaultUserDataDir } from "../dispatch-corpus/userData.ts";
import {
  approvalCases,
  type ApprovalCase,
  type EvalCall,
  type EvalRun,
} from "./approvalHandoff.ts";
import { type ReachedTool, reachedToolsOf, shellCallOf } from "./commandShell.ts";
import { approvalHost, refuseOverlap } from "./host.ts";
import {
  armMismatch,
  commandHelpBytes,
  firstUseReads,
  inToolArm,
  servedInArm,
  type ToolArm,
} from "./toolArm.ts";
import { sumUsage, type TokenUsage, tokenUsage, turnUsage } from "./usage.ts";

export const hash = (value: unknown): string =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");
export type Role = "firstmate" | "builder";
export type AccountModel = {
  accountId: string;
  accountLabel: string;
  provider: string;
  model: string;
  backend: "pi" | "claude" | "antigravity";
};
export type Limits = {
  calls: number;
  inputTokens: number;
  firstmateCalls: number;
  builderCalls: number;
  requestMs: number;
  caseMs: number;
  outputTokens: number;
  retries: number;
  /** How many more times a case whose turn ended on a provider failure runs, within the ceilings. */
  providerReruns: number;
  toolResultBytes: number;
  /** A whole-task sheet's own per-case limits (`WorkspaceLimits`). */
  workspace?: WorkspaceLimits;
};
/**
 * A whole task run in a working copy of its own (docs/account-evaluation.md, "Whole tasks in a
 * working copy"): each case may make up to `requests` requests and spend up to `inputTokens` input
 * tokens, counted from what its client reports, within `caseMs`. A case past either cap, or at its
 * first accepted story, ends and the sheet goes on.
 */
export type WorkspaceLimits = { requests: number; inputTokens: number; caseMs: number };
export const WORKSPACE_MAX: WorkspaceLimits = {
  requests: 50,
  inputTokens: 6_000_000,
  caseMs: 3 * 60 * 60_000,
};
/** The runner's own caps on a sheet's call and input-token ceilings, whatever a module sets. */
const RUN_CALLS_MAX = 2_000;
const RUN_INPUT_TOKENS_MAX = 500_000_000;
export const LIMITS: Limits = {
  calls: 80,
  // Reservations count UTF-8 bytes as tokens (`reservation`), far above what a run reads.
  // Approval handoff's full 62-call plan reserves about 11.5M at its 2026-10-03 prompt sizes.
  inputTokens: 12_000_000,
  firstmateCalls: 6,
  builderCalls: 4,
  requestMs: 300_000,
  caseMs: 600_000,
  outputTokens: FIRSTMATE_MAX_OUTPUT_TOKENS,
  retries: 0,
  providerReruns: 2,
  toolResultBytes: 16_384,
};
export type Sheet = {
  runId: string;
  outputDirectory: string;
  version: string;
  sourceHash: string;
  module: string;
  /** How the evaluated crewmates reach the app's tools (docs/account-evaluation.md, "Tools or commands"). */
  arm: ToolArm;
  roles: Record<Role, AccountModel>;
  limits: Limits;
  /**
   * Room beside the ceilings for `limits.providerReruns` reruns of the sheet's largest case, which
   * only a case whose turn ended on a provider failure spends.
   */
  rerunRoom: { calls: number; inputTokens: number };
  cases: {
    id: string;
    role: Role;
    promptSha: string;
    instructionsSha: string;
    toolsSha: string;
    turnSha: string;
    /** What the case sends before its first reply; `inputTokens` is reserved from it. */
    promptBytes: number;
    /** The case's own call allowance, fixed before approval, its first-use help reads included. */
    calls: number;
    /** The help reads at its commands' first use its allowance carries (`firstUseReads`), when any. */
    firstUseReads?: number;
    /**
     * The bytes of every help its task commands print (`commandHelpBytes`), when any: each request's
     * tool-result allowance carries them on top of the module's, so a help read is served whole.
     */
    helpBytes?: number;
    inputTokens: number;
  }[];
  maximumCalls: number;
  maximumInputTokens: number;
};
export type EvalHost = Awaited<ReturnType<typeof approvalHost>>;
/** What a whole-task module's host adds: its working copy, made only for a live run, and its end. */
export type WorkspaceHost = EvalHost & {
  /** Make the case's working copy and scratch home; the dry run that writes the sheet never does. */
  prepare?: () => Promise<void>;
  /** Whether the case reached the point it ends at (its first accepted story). */
  finished?: () => boolean;
  /** The captain's pictures that ride with the brief, as they rode with the real task's. */
  promptImages?: SessionImage[];
  /** Keep what the score reads in `keep`, then delete the working copy and scratch home. */
  cleanup?: (keep: string) => Promise<void>;
  /**
   * The next message the case's own session takes after its turn ended, such as the production
   * words a captain's click or reply delivers, or none to end the case. Asked at most
   * `FOLLOW_UPS` times, each on the same session, as a running crewmate takes them.
   */
  followUp?: () => Promise<string | undefined>;
};
/** How many follow-up messages one case's session may take after its first turn. */
export const FOLLOW_UPS = 3;
export type EvaluationModule = {
  name: string;
  cases: ApprovalCase[];
  host: typeof approvalHost;
  /** Reserve enough room for full native task reads; included in the approved sheet. */
  toolResultBytes?: number;
  /** Longer filing turns retain the same global call/input ceilings. */
  firstmateCalls?: number;
  /** Longer working turns retain the same global call/input ceilings. */
  builderCalls?: number;
  /**
   * A module whose round runs many cases on one sheet raises the run's call and input-token
   * ceilings; the sheet states both before the captain approves it.
   */
  runCalls?: number;
  runInputTokens?: number;
  /**
   * Every case takes its whole allowance (`wholeAllowanceLimits`): where the full plan passes
   * either ceiling, the ceiling rises to it instead of a case giving up calls, so a prompt that
   * grows never shortens a case below what its module states.
   */
  wholeAllowances?: boolean;
  /** A module whose cases must not run again on a provider failure sets 0; at most 2. */
  providerReruns?: number;
  /** Whole-task cases: coding tools in a working copy, under these limits instead of byte reservations. */
  workspace?: WorkspaceLimits;
};
export const approvalEvaluation: EvaluationModule = {
  name: "approval-handoff",
  cases: approvalCases,
  host: approvalHost,
};
export type Options = {
  out: string;
  version: string;
  sourceHash: string;
  roles: Record<Role, AccountModel>;
  userData?: string;
  approvedHash?: string;
  live?: boolean;
  claudeCrewTurn?: boolean;
  /** Tools unless named: the arm every case's host is prepared in. */
  arm?: ToolArm;
};
export type Deps = {
  module?: EvaluationModule;
  factory?: (
    role: AccountModel,
    dir: string,
    clock: Ticker,
    /** A Claude role's account folder (`claudeRoleFolders`), where its sessions open. */
    folder?: string,
  ) => Promise<{ factory: SessionFactory; binding: SessionBinding }>;
  registryHash?: () => string;
  scratch?: () => string;
  /** Whether the run still runs under the Claude crewmate's client (`claudeCrewClient`). */
  crewClient?: () => boolean;
  /** The Claude folder that client runs in (`claudeCrewFolder`). */
  crewFolder?: string;
};

function processParents(): Map<number, number> {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid="], {
    env: hostEnv(),
    encoding: "utf8",
  });
  const parents = new Map<number, number>();
  for (const line of table.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(ppid)) parents.set(pid!, ppid!);
  }
  return parents;
}

/**
 * Whether this run still runs under the Claude crewmate's client it was started from. The running
 * app holds the machine's Claude store for that client's whole life, so the evaluation's own Claude
 * clients never race the app's renewal over a single-use refresh token. The client names itself to
 * every command it runs (`CLAUDE_PID`), and the app labels every client it starts with its own
 * entrypoint (`INFINITARY_ENTRYPOINT`), unlike a person's terminal session or another program's
 * SDK client; a Pi crewmate's shell carries neither. A process whose parent ends is adopted by
 * another, so a run detached from the client (`nohup`, `setsid`, a shell that exited) or outliving
 * it no longer finds the client among its ancestors. A process table that cannot be read holds
 * nothing.
 */
export function claudeCrewClient(
  env: NodeJS.ProcessEnv = process.env,
  parents: () => Map<number, number> = processParents,
): () => boolean {
  const client = Number(env.CLAUDE_PID);
  if (
    env.CLAUDE_CODE_ENTRYPOINT !== INFINITARY_ENTRYPOINT ||
    !Number.isInteger(client) ||
    client <= 1
  )
    return () => false;
  return () => {
    try {
      const table = parents();
      const seen = new Set<number>();
      for (let at = table.get(process.pid); at !== undefined && !seen.has(at); at = table.get(at)) {
        if (at === client) return true;
        seen.add(at);
      }
    } catch {}
    return false;
  };
}
/**
 * The Claude folder the crewmate's client runs in: the account folder the app names to it, or the
 * Terminal's `~/.claude`, which the app names by leaving the variable unset (`claudeEnvFor`).
 */
export function claudeCrewFolder(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || defaultClaudeConfigDir(env);
}
/**
 * The named account's Claude folder: its own, or the Terminal's `~/.claude` for an account connected
 * before accounts had folders (`claudeStoreDirOf`), so the allowance spent is the account's the
 * captain approved on the sheet. The running app leases only the folder of the crewmate's client, for
 * that client's life, so an account whose folder is any other is refused: there the app's own renewal
 * could run beside the evaluation's clients over a single-use refresh token.
 */
function leasedClaudeFolder(
  vault: AccountVault,
  named: Pick<AccountModel, "accountId" | "provider">,
  crewFolder: string,
): string {
  const account = vault.get(named.accountId);
  if (!account || !account.enabled || account.providerId !== named.provider || account.cutOff)
    throw new Error("Account no longer matches the approved run sheet");
  const folder = claudeStoreDirOf(vault, named.accountId);
  if (folder === undefined || resolve(folder) !== resolve(crewFolder))
    throw new Error("A live Claude run must name the account the Claude crewmate's client runs on");
  return folder;
}
/** The folder each Claude role opens its sessions in (`leasedClaudeFolder`). */
export function claudeRoleFolders(
  userData: string,
  roles: Record<Role, AccountModel>,
  crewFolder: string,
): Partial<Record<Role, string>> {
  const vault = evaluationVault(userData);
  const folders: Partial<Record<Role, string>> = {};
  for (const role of ["firstmate", "builder"] as const) {
    const named = roles[role];
    if (named.backend !== "claude") continue;
    folders[role] = leasedClaudeFolder(vault, named, crewFolder);
  }
  return folders;
}
/** What ends only a whole-task case, never its sheet: its own limits and the calls it may not make. */
const CASE_CUTS = new Set([
  "tool refusal or failure",
  "model call limit",
  "case call limit",
  "input token limit",
]);
/**
 * The provider's own failures, which a case runs again on: a failed turn the runner did not cut, and
 * a turn whose request the provider refused before it began, as Claude's client reports a 503.
 */
const PROVIDER_STOPS = new Set(["provider failure", "no observed model request"]);
/** Why a live Claude run stopped once it no longer ran under the crewmate's client. */
export const CLIENT_ENDED = "Claude crewmate client ended";

const credentialPattern =
  /(?<![A-Za-z0-9])Bearer\s+[^\s"',}]+|(?:access_token|refresh_token)["']?\s*[:=]\s*["']?[^\s"',}]+|(?<![A-Za-z0-9])Bearer|access_token|refresh_token/gi;
/** Key and token prefixes count only where a word starts, in their real case: "task-card" is not a key. */
const keyPattern = /(?<![A-Za-z0-9])(?:sk-|eyJ)[A-Za-z0-9._-]*/g;
const redact = (text: string): string =>
  text.replace(credentialPattern, "[redacted]").replace(keyPattern, "[redacted]");
/**
 * Only declared artifact fields reach this writer. Unexpected credential-looking text is removed, never logged.
 * Strings are redacted before serialization, where an escape such as `\n` cannot hide a word's start; a key that
 * needed redaction takes its value with it.
 */
export function artifact(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, item: unknown) => {
      if (typeof item === "string") return redact(item);
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      return Object.fromEntries(
        Object.entries(item).map(([key, field]) => {
          const safe = redact(key);
          return [safe, safe === key ? field : "[redacted]"];
        }),
      );
    },
    2,
  );
}
function write(out: string, name: string, value: unknown): void {
  writeFileSync(join(out, name), artifact(value));
}
/**
 * Whether `request` asked for tools and every one of them ran, so the next request was all the
 * turn still needed. A provider that failed that request ran none of them.
 */
function toolsAllRan(frames: readonly unknown[], request: number): boolean {
  const own = (frames as { type: string; callId?: string; request: number }[]).filter(
    (frame) => frame.request === request,
  );
  const started = own.filter((frame) => frame.type === "tool_start").map((frame) => frame.callId);
  const ended = new Set(own.filter((frame) => frame.type === "tool_end").map((frame) => frame.callId));
  return started.length > 0 && started.every((id) => ended.has(id));
}
/** `binding` names a Claude account's folder, never a credential. */
export function readOnlyVault<V extends object>(vault: V): V {
  return new Proxy(vault, {
    get(target, property) {
      if (!["list", "get", "runtimeFor", "binding"].includes(String(property)))
        throw new Error("Evaluation cannot change account metadata");
      const method = Reflect.get(target, property);
      return typeof method === "function" ? method.bind(target) : method;
    },
  });
}
/**
 * The account store read-only, with the Claude backend production binds through, so a Claude
 * account resolves to its own folder (docs/claude-client.md, "Each Claude account's own folder").
 */
function evaluationVault(userData: string): AccountVault {
  const paths = appPathsFor(userData);
  return readOnlyVault(
    AccountVault.create(paths, {
      pi: new PiAccountBackend({ modelsPath: paths.modelsPath }),
      backends: [new ClaudeAuthBackend(), new AntigravityAuthBackend()],
    }),
  );
}
export function accountModels(
  userData: string,
  firstmate?: { accountId: string; provider: string; model: string },
  builder?: { accountId: string; provider: string; model: string },
): Record<Role, AccountModel> {
  const vault = evaluationVault(userData);
  if (!firstmate) {
    // No app migrations, PRAGMAs, or writes: exactly the two permitted settings rows.
    const db = new Database(join(userData, "firstmate.db"), {
      readonly: true,
      fileMustExist: true,
    });
    try {
      const rows = db
        .prepare(
          "SELECT key, value FROM settings WHERE key IN ('firstmate-model', 'firstmate-account')",
        )
        .all() as { key: string; value: string }[];
      const settings = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value)]));
      const model = settings["firstmate-model"];
      if (!model?.provider || !model?.id || typeof settings["firstmate-account"] !== "string")
        throw new Error("Name Firstmate's model and account explicitly");
      firstmate = {
        accountId: settings["firstmate-account"],
        provider: model.provider,
        model: model.id,
      };
    } finally {
      db.close();
    }
  }
  if (!builder) throw new Error("Name the builder's model and account explicitly");
  const choose = (ref: { accountId: string; provider: string; model: string }): AccountModel => {
    const account = vault.get(ref.accountId);
    if (!account || !account.enabled || account.providerId !== ref.provider)
      throw new Error("Account is missing, disabled, or belongs to another provider");
    if (account.cutOff) throw new Error("Account has a standing cut-off; run refused");
    return {
      ...ref,
      accountLabel: account.label,
      backend:
        ref.provider === CLAUDE_PROVIDER_ID
          ? "claude"
          : ref.provider === ANTIGRAVITY_PROVIDER_ID
            ? "antigravity"
            : "pi",
    };
  };
  return { firstmate: choose(firstmate), builder: choose(builder) };
}

const fingerprint = toolsFingerprint;
export function normalizedTurn(host: EvalHost): string {
  let turn = host.prompt;
  for (const [alias, id] of Object.entries(host.ids)) turn = turn.replaceAll(id, alias);
  return turn;
}

/**
 * Whether the run can still hold the whole allowance of a case run again and of every case after
 * it: calls already made and input tokens already reserved, plus each of those cases' plan.
 */
export function rerunFits(
  callsUsed: number,
  tokensReserved: number,
  remaining: readonly { calls: number; inputTokens: number }[],
  limits: Pick<Limits, "calls" | "inputTokens">,
): boolean {
  return (
    callsUsed + remaining.reduce((sum, row) => sum + row.calls, 0) <= limits.calls &&
    tokensReserved + remaining.reduce((sum, row) => sum + row.inputTokens, 0) <= limits.inputTokens
  );
}

/** UTF-8 bytes are a deliberately conservative token ceiling for a case's first request. */
export function promptBytes(host: EvalHost): number {
  return Buffer.byteLength(
    host.spec.instructions.base +
      (host.spec.instructions.served?.text ?? "") +
      host.prompt +
      JSON.stringify(
        host.spec.tools.map(({ name, description, parameters }) => ({
          name,
          description,
          parameters,
        })),
      ),
  );
}
/** The last line of an answer cut to a budget too small for `boundedToolText`'s whole line. */
export const SHORT_CUT_LINE = "\n[cut]";
/**
 * A tool's answer within `bytes` of UTF-8, what is left of its request's tool-result allowance: whole
 * when it fits, else the part that fits and a last line saying how much of it was shown, so a cut
 * answer never reads as whole. The line counts against `bytes`, which the approved reservation
 * holds: a budget too small for it ends on `SHORT_CUT_LINE`, and one too small for that on nothing.
 */
export function boundedToolText(text: string, bytes: number): string {
  const total = Buffer.byteLength(text);
  if (total <= bytes) return text;
  const whole = (shown: number) =>
    `\n[The evaluation cut this answer at its per-request limit: ${shown} of ${total} bytes shown.]`;
  // The whole line naming `total` as the bytes shown is the longest that line can be.
  const cut =
    Buffer.byteLength(whole(total)) <= bytes
      ? whole
      : Buffer.byteLength(SHORT_CUT_LINE) <= bytes
        ? () => SHORT_CUT_LINE
        : () => "";
  let room = bytes - Buffer.byteLength(cut(total));
  let kept = "";
  for (const character of text) {
    const size = Buffer.byteLength(character);
    if (size > room) break;
    kept += character;
    room -= size;
  }
  return `${kept}${cut(Buffer.byteLength(kept))}`;
}
/**
 * A picture's share of a request's tool-result allowance, counted in the tokens Claude bills for
 * it (width x height / 750), since the reservation counts one byte as one token. A picture that is
 * not a PNG counts its whole encoded size.
 */
export function imageCost(image: { data: string; mimeType: string }): number {
  const bytes = Buffer.from(image.data, "base64");
  return image.mimeType === "image/png" && bytes.length >= 24
    ? Math.ceil((bytes.readUInt32BE(16) * bytes.readUInt32BE(20)) / 750)
    : bytes.length;
}
/**
 * A whole case's input for `calls` requests, including the output and tool results each adds; a
 * commands case's requests each also carry its whole help (`helpBytes`, the sheet row's).
 */
export function reservation(bytes: number, calls: number, limits: Limits = LIMITS, helpBytes = 0): number {
  return (
    calls * bytes +
    ((limits.outputTokens * 4 + limits.toolResultBytes + helpBytes) * calls * (calls - 1)) / 2
  );
}
/**
 * Every case's call allowance, fixed on the sheet before approval. Each starts at its role's
 * limit; while the plan passes the run's call or input-token ceiling, the largest allowance
 * (the later case on a tie) gives up one call. The run reserves exactly this plan, so an
 * earlier case can never shorten a later one.
 */
export function planAllowances(
  cases: readonly { role: Role; bytes: number; maxCalls?: number }[],
  limits: Limits = LIMITS,
): { calls: number; inputTokens: number }[] {
  const calls = cases.map((test) => {
    const roleLimit = test.role === "builder" ? limits.builderCalls : limits.firstmateCalls;
    if (test.maxCalls === undefined) return roleLimit;
    if (!Number.isSafeInteger(test.maxCalls) || test.maxCalls < 1 || test.maxCalls > roleLimit)
      throw new Error("Invalid case request allowance");
    return test.maxCalls;
  });
  const over = () =>
    calls.reduce((sum, n) => sum + n, 0) > limits.calls ||
    cases.reduce((sum, test, i) => sum + reservation(test.bytes, calls[i]!, limits), 0) >
      limits.inputTokens;
  while (over()) {
    const largest = Math.max(...calls);
    if (largest === 0) break;
    calls[calls.lastIndexOf(largest)]!--;
  }
  return cases.map((test, i) => ({
    calls: calls[i]!,
    inputTokens: reservation(test.bytes, calls[i]!, limits),
  }));
}
/**
 * The ceilings that hold every case's whole allowance (its own `maxCalls`, else its role's limit):
 * each ceiling the full plan passes rises to exactly that plan's sum, and one it fits stays as the
 * module set it. A plan past the runner's own caps is refused rather than shortened.
 */
export function wholeAllowanceLimits(
  cases: readonly { role: Role; bytes: number; maxCalls?: number }[],
  limits: Limits,
): Limits {
  const calls = cases.map((test) =>
    test.maxCalls ?? (test.role === "builder" ? limits.builderCalls : limits.firstmateCalls),
  );
  const raised = {
    ...limits,
    calls: Math.max(limits.calls, calls.reduce((sum, n) => sum + n, 0)),
    inputTokens: Math.max(
      limits.inputTokens,
      cases.reduce((sum, test, i) => sum + reservation(test.bytes, calls[i]!, limits), 0),
    ),
  };
  if (raised.calls > RUN_CALLS_MAX || raised.inputTokens > RUN_INPUT_TOKENS_MAX)
    throw new Error(
      `Every case's whole allowance needs ${raised.calls} calls and ${raised.inputTokens} input tokens, past the runner's ${RUN_CALLS_MAX} and ${RUN_INPUT_TOKENS_MAX}: run fewer cases on the sheet`,
    );
  return raised;
}
/**
 * A whole-task sheet's plan: every case may make its full request allowance and spend its full input
 * cap, counted from usage, never reserved from prompt bytes. A sheet past the run's ceilings is
 * refused rather than shortened, so the limits the captain approves are each case's exactly.
 */
export function workspacePlan(cases: number, limits: Limits): { calls: number; inputTokens: number }[] {
  const workspace = limits.workspace!;
  if (cases * workspace.requests > limits.calls || cases * workspace.inputTokens > limits.inputTokens)
    throw new Error("A whole-task sheet must fit the run's call and input-token ceilings");
  return Array.from({ length: cases }, () => ({
    calls: workspace.requests,
    inputTokens: workspace.inputTokens,
  }));
}
/** Every input-side token a reported request read: fresh, cache read and cache write. */
export function inputSpent(rows: readonly TokenUsage[]): { spent: number; last: number } {
  const totals = rows.map((row) => (row.input ?? 0) + (row.cacheRead ?? 0) + (row.cacheWrite ?? 0));
  return { spent: totals.reduce((sum, n) => sum + n, 0), last: totals.at(-1) ?? 0 };
}
/**
 * A whole-task client's environment: the host's, without the variables of the crewmate's own client
 * that runs the evaluation (its task channel, shell prefix, session and sign-in folders), which
 * would otherwise reach the evaluated builder's commands. Production sets the client's own.
 */
export function workspaceClaudeEnv(base: NodeJS.ProcessEnv = hostEnv()): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(base).filter(([key]) => !/^(CLAUDE|INFINITARY_)/.test(key)),
  );
  return { ...env, CLAUDE_CODE_MAX_RETRIES: String(LIMITS.retries) };
}
export function evaluationLimits(evaluation: EvaluationModule): Limits {
  return {
    ...LIMITS,
    ...(evaluation.workspace ? { workspace: evaluation.workspace } : {}),
    calls: evaluation.runCalls ?? LIMITS.calls,
    inputTokens: evaluation.runInputTokens ?? LIMITS.inputTokens,
    toolResultBytes: evaluation.toolResultBytes ?? LIMITS.toolResultBytes,
    firstmateCalls: evaluation.firstmateCalls ?? LIMITS.firstmateCalls,
    builderCalls: evaluation.builderCalls ?? LIMITS.builderCalls,
    providerReruns: evaluation.providerReruns ?? LIMITS.providerReruns,
  };
}

/**
 * One case's isolated host, prepared in the run's arm. A seat that does not serve its arm (a module
 * whose host ignores it) is refused before any model is called.
 */
export async function prepareHost(
  evaluation: EvaluationModule,
  test: ApprovalCase,
  dir: string,
  options: Options,
  protectedDirs: readonly string[],
): Promise<EvalHost & { firstUseReads: number; helpBytes: number }> {
  const arm = options.arm ?? "tools";
  const host = await inToolArm(arm, () =>
    evaluation.host(
      test,
      dir,
      { provider: options.roles[test.role].provider, id: options.roles[test.role].model },
      protectedDirs,
    ),
  );
  const served = servedInArm(arm, test.role, host);
  const mismatch = armMismatch(arm, test.role, served.spec.tools, served.fenced);
  if (mismatch) {
    await host.close();
    throw new Error(mismatch);
  }
  return Object.assign(served, {
    firstUseReads: firstUseReads(arm, test.role, host),
    helpBytes: await commandHelpBytes(arm, test.role, host, served),
  });
}

export async function runEvaluation(
  options: Options,
  deps: Deps = {},
): Promise<{ sheet: Sheet; sheetHash: string; responses?: Record<string, EvalRun> }> {
  const evaluation = deps.module ?? approvalEvaluation;
  let limits = evaluationLimits(evaluation);
  if (
    !Number.isSafeInteger(limits.toolResultBytes) ||
    limits.toolResultBytes < 1 ||
    limits.toolResultBytes > 1_048_576
  )
    throw new Error("Invalid tool-result reservation");
  if (
    !Number.isSafeInteger(limits.firstmateCalls) ||
    limits.firstmateCalls < 1 ||
    limits.firstmateCalls > 12
  )
    throw new Error("Invalid first mate call allowance");
  if (
    !Number.isSafeInteger(limits.builderCalls) ||
    limits.builderCalls < 1 ||
    // A builder that looks at each picture it captures, as the picture evaluation's do, needs more
    // requests than one that only reads and reports.
    limits.builderCalls > 16
  )
    throw new Error("Invalid builder call allowance");
  if (
    !Number.isSafeInteger(limits.providerReruns) ||
    limits.providerReruns < 0 ||
    limits.providerReruns > LIMITS.providerReruns
  )
    throw new Error("Invalid provider rerun count");
  if (!Number.isSafeInteger(limits.calls) || limits.calls < 1 || limits.calls > RUN_CALLS_MAX)
    throw new Error("Invalid run call ceiling");
  if (
    limits.workspace &&
    (["requests", "inputTokens", "caseMs"] as const).some(
      (key) =>
        !Number.isSafeInteger(limits.workspace![key]) ||
        limits.workspace![key] < 1 ||
        limits.workspace![key] > WORKSPACE_MAX[key],
    )
  )
    throw new Error("Invalid whole-task case limits");
  if (
    !Number.isSafeInteger(limits.inputTokens) ||
    limits.inputTokens < 1 ||
    limits.inputTokens > RUN_INPUT_TOKENS_MAX
  )
    throw new Error("Invalid run input-token ceiling");
  const ids = evaluation.cases.map((test) => test.id);
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
  )
    throw new Error("Evaluation cases need unique, safe artifact ids");
  const userData = resolve(options.userData ?? defaultUserDataDir());
  const release = resolve(defaultUserDataDir());
  const protectedDirs = [release, `${release}-dev`, userData];
  const out = resolve(options.out);
  refuseOverlap(out, protectedDirs);
  const saved =
    options.live && existsSync(join(out, "run-sheet.json"))
      ? (JSON.parse(readFileSync(join(out, "run-sheet.json"), "utf8")) as Sheet & {
          sheetHash?: string;
        })
      : undefined;
  // Reject already-invalid admission before rebuilding every isolated host. This only
  // refuses: a matching saved hash still needs the fresh fingerprints measured below.
  if (
    options.live &&
    (!saved ||
      !options.approvedHash ||
      (saved.sheetHash !== undefined && options.approvedHash !== saved.sheetHash) ||
      saved.version !== options.version ||
      saved.sourceHash !== options.sourceHash)
  )
    throw new Error("Live evaluation requires the exact approved run-sheet hash");
  const scratch = deps.scratch ?? (() => mkdtempSync(join(tmpdir(), "fm-model-eval-")));
  const measured: Omit<Sheet["cases"][number], "calls" | "inputTokens">[] = [];
  for (const test of evaluation.cases) {
    const dir = scratch();
    let host: Awaited<ReturnType<typeof prepareHost>> | undefined;
    try {
      host = await prepareHost(evaluation, test, dir, options, protectedDirs);
      measured.push({
        id: test.id,
        role: test.role,
        promptSha: hash(host.spec.instructions.base),
        instructionsSha: hash(host.spec.instructions),
        toolsSha: fingerprint(host.spec.tools),
        turnSha: hash(normalizedTurn(host)),
        promptBytes: promptBytes(host),
        ...(host.firstUseReads ? { firstUseReads: host.firstUseReads } : {}),
        ...(host.helpBytes ? { helpBytes: host.helpBytes } : {}),
      });
    } finally {
      await host?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const planned = measured.map((row, index) => ({
    role: row.role,
    bytes: row.promptBytes,
    maxCalls: evaluation.cases[index]!.maxCalls,
  }));
  if (evaluation.wholeAllowances && !limits.workspace) limits = wholeAllowanceLimits(planned, limits);
  const plan = limits.workspace
    ? workspacePlan(measured.length, limits)
    : planAllowances(planned, limits);
  // First-use help reads and whole help are added after the plan, and the run's ceilings grow by
  // them, so the ceilings' reduction never takes them back from a commands case.
  const prepared: Sheet["cases"] = measured.map((row, i) => {
    const reads = row.firstUseReads ?? 0;
    if ((!reads && !row.helpBytes) || limits.workspace) return { ...row, ...plan[i]! };
    const calls = plan[i]!.calls + reads;
    return { ...row, calls, inputTokens: reservation(row.promptBytes, calls, limits, row.helpBytes) };
  });
  const addedCalls = prepared.reduce((sum, row, i) => sum + row.calls - plan[i]!.calls, 0);
  const addedTokens = prepared.reduce((sum, row, i) => sum + row.inputTokens - plan[i]!.inputTokens, 0);
  if (addedCalls > 0 || addedTokens > 0)
    limits = { ...limits, calls: limits.calls + addedCalls, inputTokens: limits.inputTokens + addedTokens };
  const sheet: Sheet = {
    runId: saved?.runId ?? randomUUID(),
    outputDirectory: out,
    version: options.version,
    sourceHash: options.sourceHash,
    module: evaluation.name,
    arm: options.arm ?? "tools",
    roles: options.roles,
    limits,
    rerunRoom: {
      calls: limits.providerReruns * Math.max(0, ...prepared.map((row) => row.calls)),
      inputTokens: limits.providerReruns * Math.max(0, ...prepared.map((row) => row.inputTokens)),
    },
    cases: prepared,
    maximumCalls: prepared.reduce((sum, row) => sum + row.calls, 0),
    maximumInputTokens: prepared.reduce((sum, row) => sum + row.inputTokens, 0),
  };
  const sheetHash = hash(sheet);
  if (options.live && (!saved || !options.approvedHash || options.approvedHash !== sheetHash))
    throw new Error("Live evaluation requires the exact approved run-sheet hash");
  const claude = Object.values(options.roles).some((role) => role.backend === "claude");
  const underClient = deps.crewClient ?? claudeCrewClient();
  if (options.live && claude && (!options.claudeCrewTurn || !underClient()))
    throw new Error("Claude live evaluation must run under the Claude crewmate's own client");
  const folders =
    options.live && claude
      ? claudeRoleFolders(userData, options.roles, deps.crewFolder ?? claudeCrewFolder())
      : {};
  mkdirSync(out, { recursive: true });
  if (existsSync(join(out, "run-started.json")))
    throw new Error(
      "This run sheet was already used here; request a new approval before another run",
    );
  write(out, "run-sheet.json", { ...sheet, sheetHash });
  if (!options.live) return { sheet, sheetHash };
  // One approved sheet is one run; do not silently spend it again on the same output folder.
  // The pid lets the crewmate hold its turn until this process exits.
  write(out, "run-started.json", { sheetHash, pid: process.pid });
  const registryPath = join(userData, "accounts", "registry.json");
  const registryHash = deps.registryHash ?? (() => hash(readFileSync(registryPath, "utf8")));
  const before = registryHash();
  const responses: Record<string, EvalRun> = {};
  const caseUsages: TokenUsage[] = [];
  let callsUsed = 0;
  let tokensReserved = 0;
  const ceilings = {
    calls: limits.calls + sheet.rerunRoom.calls,
    inputTokens: limits.inputTokens + sheet.rerunRoom.inputTokens,
  };
  let stop: string | undefined;
  let clientEnded = false;
  let cutOpenCase: (() => void) | undefined;
  /** A Claude run that no longer runs under the crewmate's client cuts its open case and opens no other. */
  const checkClient = () => {
    if (!claude || stop || underClient()) return;
    clientEnded = true;
    stop = CLIENT_ENDED;
    cutOpenCase?.();
  };
  const clock = new Ticker();
  const watcher = new BoundsWatcher(clock);
  clock.register("claude-crew-client", TICK_PERIOD_MS, checkClient);
  clock.start();
  try {
    for (const [index, test] of evaluation.cases.entries()) {
      for (let attempt = 0; ; attempt++) {
        const dir = scratch();
        let host: EvalHost | undefined;
        let session: ModelSession | undefined;
        let unsubscribe: (() => void) | undefined;
        const calls: EvalCall[] = [];
        const results: {
          name: string;
          text: string;
          servedText: string;
          result: string;
          shell?: NonNullable<ReturnType<typeof shellCallOf>>;
          servedImages?: number;
        }[] = [];
        const frames: unknown[] = [];
        const turnUsages: TokenUsage[] = [];
        // Claude's client and Antigravity's program each report a turn's usage when it ends;
        // Antigravity's record keeps none of its own.
        const usageSource = options.roles[test.role].backend === "pi" ? "native" : "turn_end";
        const followUps: string[] = [];
        let caseUsage = sumUsage([]);
        checkClient();
        let bounded = stop;
        cutOpenCase = () => {
          bounded ??= CLIENT_ENDED;
          void session
            ?.abort("Evaluation stopped: it no longer runs under the Claude crewmate's client")
            .catch(() => {});
        };
        // A whole-task case ends at its first accepted story, normally; its own caps end only it.
        const workspace = limits.workspace;
        let endedAtStory = false;
        let spentInput: number | undefined;
        // A case that used its whole allowance is that case's miss, never a reason to leave the
        // sheet's later cases unrun: each holds its own reservation, so they can still be read.
        const cut = (reason: string) => {
          bounded = reason;
          if (reason === "case call limit" || (workspace && CASE_CUTS.has(reason))) return;
          stop = reason;
        };
        /**
         * Stop a whole-task case before a request would take it past its input cap: what its client
         * reported so far, plus the last request's size, which the next one at least repeats.
         */
        const checkInput = async (open: ModelSession, cap: number) => {
          try {
            const path = await open.recordPath({ refresh: true });
            if (!path || !existsSync(path)) return;
            const rows = readSession(path)
              .entries.filter((entry) => entry.type === "message")
              .map((entry) => entry.message as Record<string, unknown>)
              .filter((message) => message.role === "assistant")
              .map((message) => tokenUsage(message.usage));
            const { spent, last } = inputSpent(rows);
            spentInput = spent;
            if (spent + last > cap && !bounded && !endedAtStory) {
              cut("input token limit");
              void open.abort("Evaluation input token limit reached").catch(() => {});
            }
          } catch {}
        };
        let requestCount = 0;
        // Every request the client began, the one the call limit refuses included: each spent usage.
        let requestsBegun = 0;
        let resultBytesLeft = limits.toolResultBytes;
        let requestResultBytes = limits.toolResultBytes;
        const started = Date.now();
        try {
          host = await prepareHost(evaluation, test, dir, options, protectedDirs);
          const intended = prepared.find((row) => row.id === test.id)!;
          if (
            hash(host.spec.instructions.base) !== intended.promptSha ||
            hash(host.spec.instructions) !== intended.instructionsSha ||
            fingerprint(host.spec.tools) !== intended.toolsSha ||
            hash(normalizedTurn(host)) !== intended.turnSha
          )
            throw new Error("Host changed after run sheet approval");
          if (!bounded) await (host as WorkspaceHost).prepare?.();
          // The approved plan already fits the ceilings: reserve this case's whole allowance
          // (including the growing output/tool context) BEFORE a provider can start.
          const maxTurns = intended.calls;
          const reserve = intended.inputTokens;
          requestResultBytes = limits.toolResultBytes + (intended.helpBytes ?? 0);
          resultBytesLeft = requestResultBytes;
          if (!bounded && maxTurns === 0) bounded = "run budget";
          if (!bounded) {
            // Until the client reports usage, an attempted case has unknown consumption.
            caseUsage = tokenUsage(undefined);
            tokensReserved += reserve;
            const role = options.roles[test.role];
            const folder = folders[test.role];
            const connect = deps.factory
              ? await deps.factory(role, dir, clock, folder)
              : await productionFactory(
                  role,
                  userData,
                  dir,
                  clock,
                  folder,
                  workspace ? workspaceClaudeEnv : evaluationClaudeEnv,
                  options.version,
                );
            const executeHost = host;
            const tools = host.spec.tools.map(
              (tool): BoundTool => ({
                ...tool,
                run: async (args) => {
                  let result: EvalCall["result"] = "success";
                  let text = "";
                  let images: ToolOutput["images"];
                  let hostText: string | undefined;
                  // The app tool a stand-in shell call reached, which the call is recorded and
                  // scored as (docs/account-evaluation.md, "Tools or commands").
                  let called = { name: tool.name as string, args: args as unknown };
                  let shell: ReturnType<typeof shellCallOf>;
                  // Each tool a stand-in line reached, in order, with its own result: a line may
                  // run several task commands.
                  let reached: ReachedTool[] = [];
                  let reachedResults: EvalCall["result"][] = [];
                  let appRefused = false;
                  // The app's tools refuse a call by throwing, as the card tool refuses a card
                  // (`CardRefusedError`), and each runtime hands the message back to the model as an
                  // error result for it to answer. Only the evaluation's own refusals, its effect
                  // verdicts included, and its own failures cut the turn.
                  let refusedByApp = false;
                  try {
                    if (bounded) {
                      result = "refused";
                      text = "Evaluation has stopped";
                    } else if (!Value.Check(tool.parameters, args)) {
                      result = "invalid";
                      text = "Invalid tool parameters";
                      // A whole task answers a malformed call as its client would, and goes on.
                      if (workspace) {
                        text = `Invalid tool parameters: ${[...Value.Errors(tool.parameters, args)]
                          .slice(0, 5)
                          .map((error) => `${error.instancePath || "/"} ${error.message}`)
                          .join("; ")}`;
                        refusedByApp = true;
                      }
                    } else if (
                      tool.name === "settle_task" &&
                      !isFictionalAnswerClose(args)
                    ) {
                      result = "refused";
                      text = "Evaluation never merges, discards or releases tasks";
                    } else {
                      let answer: ToolOutput | undefined;
                      try {
                        answer = await tool.run(args);
                        hostText = answer.text;
                      } catch (error) {
                        hostText = error instanceof Error ? error.message : String(error);
                        refusedByApp = true;
                      }
                      text = boundedToolText(hostText, resultBytesLeft);
                      resultBytesLeft = Math.max(0, resultBytesLeft - Buffer.byteLength(text));
                      // A tool's pictures reach the model as the app serves them, while they fit.
                      images = answer?.images?.filter((image) => {
                        const cost = imageCost(image);
                        if (cost > resultBytesLeft) return false;
                        resultBytesLeft -= cost;
                        return true;
                      });
                      shell = shellCallOf(answer);
                      reached = reachedToolsOf(answer);
                      if (reached.length === 1) called = { name: reached[0]!.tool, args: reached[0]!.params };
                      appRefused = reached.some((call) => call.refusal !== undefined);
                      // The throwaway host verifies typed effects, never parses refusal prose.
                      if (!shell)
                        result = answer ? executeHost.effect(tool.name, args, answer) : "refused";
                      // A command whose tool refused answers in the shell, exit 1, as the
                      // app's refusal of a tool call is answered: the case goes on.
                      else if (reached.length) {
                        for (const call of reached)
                          reachedResults.push(
                            call.output ? executeHost.effect(call.tool, call.params, call.output) : "refused",
                          );
                        result = reachedResults.find((each) => each !== "success") ?? "success";
                      }
                      // A help read or a home view only reads; a line the bridge refused before
                      // reaching any tool is answered in the shell with the bridge's own help.
                      else result = shell.kind === "help" || shell.kind === "home" ? "success" : "invalid";
                    }
                  } catch {
                    result = "failed";
                    text = "Tool execution failed";
                    refusedByApp = false;
                  }
                  // A stand-in call that reached no tool is no app call: only its result is kept.
                  // A line's tools are each an app call; one whose result the failure above cut
                  // short is recorded as failed.
                  if (!shell)
                    calls.push({
                      name: called.name,
                      args: executeHost.normalize(called.args) as Record<string, unknown>,
                      result,
                      request: requestCount,
                    });
                  else
                    for (const [i, call] of reached.entries())
                      calls.push({
                        name: call.tool,
                        args: executeHost.normalize(call.params) as Record<string, unknown>,
                        result: result === "failed" ? "failed" : (reachedResults[i] ?? "failed"),
                        request: requestCount,
                      });
                  results.push({
                    name: called.name,
                    text: hostText ?? text,
                    servedText: text,
                    result,
                    ...(shell ? { shell } : {}),
                    ...(images?.length ? { servedImages: images.length } : {}),
                  });
                  if (refusedByApp) throw new Error(text);
                  // A line the shell answered without running a tool, or whose tool refused, ends
                  // nothing: the crewmate reads the answer and goes on, as in its own shell.
                  const answeredInShell = shell !== undefined && (shell.kind !== "call" || appRefused);
                  if (result !== "success" && !answeredInShell) {
                    cut("tool refusal or failure");
                    void session
                      ?.abort("Evaluation stopped on a tool refusal or failure")
                      .catch(() => {});
                  } else if (!bounded && (executeHost as WorkspaceHost).finished?.()) {
                    endedAtStory = true;
                    void session?.abort("Evaluation case reached its first accepted story").catch(() => {});
                  }
                  return images?.length ? { text, images } : { text };
                },
              }),
            );
            session = await watcher.factory(connect.factory).open({
              ...host.spec,
              binding: connect.binding,
              model: {
                provider: options.roles[test.role].provider,
                id: options.roles[test.role].model,
              },
              tools,
              bounds: {
                watched: {
                  requestTimeoutMs: LIMITS.requestMs,
                  turnTimeoutMs: workspace?.caseMs ?? LIMITS.caseMs,
                },
                request: {
                  ...host.spec.bounds?.request,
                  maxOutputTokens: LIMITS.outputTokens,
                  maxModelTurns: maxTurns,
                  retries: LIMITS.retries,
                },
              },
            });
            unsubscribe = session.subscribe((event) => {
              if (event.type === "turn_end") turnUsages.push(turnUsage(event.usage));
              if (event.type === "request_started") {
                requestsBegun++;
                if (callsUsed >= ceilings.calls || requestCount >= maxTurns) {
                  // Pi's own cap aborts after its last allowed turn ends, so its next request can
                  // still begin: past the case's allowance, that is the case's call limit.
                  if (callsUsed >= ceilings.calls) {
                    stop = "model call limit";
                    cut("model call limit");
                  } else cut(workspace ? "model call limit" : "case call limit");
                  void session?.abort("Evaluation model call limit reached").catch(() => {});
                  return;
                }
                callsUsed++;
                requestCount++;
                resultBytesLeft = requestResultBytes;
                checkClient();
                if (workspace && session) void checkInput(session, workspace.inputTokens);
              }
              // A turn the runner cut itself reports the cut as its failure; keep the runner's reason.
              // A turn the client stopped at the case's allowance, once its last request's tools ran,
              // never starts the request the runner would cut, and neither Claude's `maxTurns` nor Pi's
              // `maxModelTurns` stop carries a typed cut-off: it is the case's call limit all the same.
              if (event.type === "turn_failed" && !bounded && !endedAtStory)
                cut(
                  event.cutOff?.class ??
                    (requestCount >= maxTurns && toolsAllRan(frames, requestCount)
                      ? "case call limit"
                      : "provider failure"),
                );
              // The artifact has only events, not environment, config, auth, or headers.
              if (
                [
                  "assistant_delta",
                  "thinking_delta",
                  "turn_end",
                  "turn_closed",
                  "request_started",
                  "tool_start",
                  "tool_end",
                ].includes(event.type)
              )
                frames.push({ ...event, request: requestCount, ...(workspace ? { at: Date.now() } : {}) });
            });
            const images = (host as WorkspaceHost).promptImages;
            if (!clientEnded) await session.prompt(host.prompt, images?.length ? images : undefined);
            const followUp = (host as WorkspaceHost).followUp;
            for (let n = 0; followUp && n < FOLLOW_UPS && !bounded && !clientEnded && !endedAtStory; n++) {
              // A turn's usage arrives when it ends: a case already past its input cap takes no more.
              if (workspace && inputSpent(turnUsages).spent >= workspace.inputTokens) {
                cut("input token limit");
                break;
              }
              const next = await followUp();
              if (next === undefined) break;
              followUps.push(next);
              await session.prompt(next);
            }
            if (requestCount === 0) bounded = "no observed model request";
            if (
              !endedAtStory &&
              requestCount >= maxTurns &&
              !frames.some((frame) => (frame as { type: string }).type === "turn_closed")
            )
              cut("case call limit");
            // Whatever else the cut turn shows, the client's end is why it stopped.
            if (clientEnded) bounded = CLIENT_ENDED;
            tokensReserved -= Math.max(
              0,
              reserve - reservation(intended.promptBytes, requestCount, limits, intended.helpBytes),
            );
            await session.detach();
            session.dispose();
            await session.closed();
          }
          if (bounded) cut(bounded);
          responses[test.id] = {
            endedNormally: !bounded,
            calls,
            state: host.state(),
            review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
          };
          const record = session?.recordPath();
          let nativeRequest = 0;
          const native =
            record && existsSync(record)
              ? readSession(record)
                  .entries.filter((entry) => entry.type === "message")
                  .map((entry) => {
                    const message = entry.message as Record<string, unknown>;
                    return {
                      request: message.role === "assistant" ? ++nativeRequest : nativeRequest,
                      role: message.role,
                      content: message.content,
                      model: message.model,
                      provider: message.provider,
                      usage:
                        message.role === "assistant"
                          ? {
                              ...(message.usage as Record<string, unknown> | undefined),
                              ...tokenUsage(message.usage),
                            }
                          : null,
                      stopReason: message.stopReason,
                    };
                  })
              : [];
          if (session) {
            const assistantUsage = native.flatMap((response) =>
              response.role === "assistant" ? [tokenUsage(response.usage)] : [],
            );
            // Never add the transcript to turn totals: they describe overlapping calls.
            // Claude's turn totals also include its client's own side calls, but count a request
            // only once its answer finished: one cut mid-answer has no stop reason here, and is
            // missing from them, so they are a smaller number than was spent.
            const finished = native.filter(
              (message) =>
                message.role === "assistant" &&
                typeof message.stopReason === "string" &&
                message.stopReason !== "error",
            ).length;
            const rows = usageSource === "turn_end" ? turnUsages : assistantUsage;
            const turnsSent = (session && requestsBegun > 0 ? 1 : 0) + followUps.length;
            const uncounted =
              options.roles[test.role].backend === "antigravity"
                ? turnUsages.length < turnsSent
                : usageSource === "turn_end"
                  ? finished < requestsBegun
                  : nativeRequest < requestCount;
            caseUsage = sumUsage([
              ...rows,
              ...(!rows.length || uncounted ? [tokenUsage(undefined)] : []),
            ]);
          }
          const served = native
            .filter((message) => message.role === "assistant" && message.model)
            .at(-1);
          if (!bounded && !served) {
            bounded = "missing served-model evidence";
            stop = bounded;
            responses[test.id]!.endedNormally = false;
          }
          write(out, `${test.id}.json`, {
            backend: options.roles[test.role].backend,
            accountLabel: options.roles[test.role].accountLabel,
            requestedModel: options.roles[test.role].model,
            servedModel: served ? { provider: served.provider, id: served.model } : undefined,
            ...intended,
            approvedTurnSha: intended.turnSha,
            turnSha: hash(host.prompt),
            userTurn: host.prompt,
            ...(followUps.length ? { followUps } : {}),
            ...agyToolCallsOf(dir),
            frames,
            native,
            usageTotals: caseUsage,
            usageSource,
            results,
            state: responses[test.id]!.state,
            starts: host.starts,
            ending: bounded ? "bounded" : "normal",
            reason: bounded,
            ...(workspace ? { endedAtStory, inputSpent: spentInput ?? null } : {}),
            requests: requestCount,
            wallMs: Date.now() - started,
          });
        } catch {
          stop = "infrastructure failure";
          if (host)
            responses[test.id] = {
              endedNormally: false,
              calls,
              state: host.state(),
              review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
            };
          write(out, `${test.id}.json`, {
            id: test.id,
            role: test.role,
            backend: options.roles[test.role].backend,
            accountLabel: options.roles[test.role].accountLabel,
            requestedModel: options.roles[test.role].model,
            frames,
            calls,
            results,
            state: host?.state(),
            turnSha: host ? hash(host.prompt) : undefined,
            userTurn: host?.prompt,
            ending: "bounded",
            reason: stop,
            usageTotals: caseUsage,
            usageSource,
            requests: requestCount,
            wallMs: Date.now() - started,
          });
        } finally {
          caseUsages.push(caseUsage);
          cutOpenCase = undefined;
          unsubscribe?.();
          session?.dispose();
          await session?.closed();
          if (workspace && host) {
            // The client's own transcript of the evaluated session, already copied into the case file.
            const folder = folders[test.role];
            if (folder)
              rmSync(join(folder, "projects", encodeClaudeProjectDir(host.spec.cwd)), {
                recursive: true,
                force: true,
              });
            await (host as WorkspaceHost).cleanup?.(join(out, test.id));
          }
          await host?.close();
          rmSync(dir, { recursive: true, force: true });
        }
        // A provider failure is the provider's, not the model's: the case runs again on a fresh
        // host while its whole allowance, beside every unrun case's, still fits the ceilings with
        // the sheet's rerun room, and the failed attempt's file stays beside the rerun's.
        if (
          !PROVIDER_STOPS.has(stop ?? "") ||
          clientEnded ||
          attempt >= limits.providerReruns ||
          !rerunFits(callsUsed, tokensReserved, prepared.slice(index), ceilings)
        )
          break;
        const kept = `${test.id}.provider-failure-${attempt + 1}`;
        renameSync(join(out, `${test.id}.json`), join(out, `${kept}.json`));
        if (existsSync(join(out, test.id))) renameSync(join(out, test.id), join(out, kept));
        stop = undefined;
      }
    }
  } finally {
    clock.stop();
    const after = registryHash();
    write(out, "registry-check.json", { before, after, unchanged: before === after });

    if (before !== after)
      for (const response of Object.values(responses)) response.endedNormally = false;
    write(out, "responses.json", responses);
    write(out, "usage.json", {
      callsUsed,
      inputTokensReserved: tokensReserved,
      usageTotals: sumUsage(caseUsages),
      stop,
    });
  }
  if (before !== registryHash())
    throw new Error(
      "Account registry changed during evaluation; inspect concurrent activity, do not restore it",
    );
  return { sheet, sheetHash, responses };
}

/**
 * The Claude account's folder, for a run that drives the client directly (the refusal replay), only
 * where the crewmate's client runs (`leasedClaudeFolder`).
 */
export function claudeAccountFolder(userData: string, accountId: string, crewFolder: string): string {
  return leasedClaudeFolder(
    evaluationVault(userData),
    { accountId, provider: CLAUDE_PROVIDER_ID },
    crewFolder,
  );
}

export function evaluationClaudeEnv(base: NodeJS.ProcessEnv = hostEnv()): NodeJS.ProcessEnv {
  return { ...base, CLAUDE_CODE_MAX_RETRIES: String(LIMITS.retries) };
}

/** A Claude role's production sessions, opened in its account's folder (`claudeRoleFolders`). */
export function claudeConnection(
  role: AccountModel,
  folder: string,
  clock: Ticker,
  env: () => NodeJS.ProcessEnv = evaluationClaudeEnv,
): { factory: SessionFactory; binding: SessionBinding } {
  return {
    factory: createClaudeSessionFactory({ configDir: folder, clock, env }),
    binding: { backend: "claude", accountId: role.accountId },
  };
}

/** The tool calls Antigravity's program announced in a case (`agyTap.ts`), in a case's scratch folder. */
export const AGY_TOOL_CALLS = "agy-tool-calls.jsonl";
/** What `agyTap.ts` keeps of each announced call: never its arguments or answer. */
export type AgyToolCall = { title?: string; kind?: string; name?: string; server?: string };

/** The program as shipped, `agy acp`, run through the tap that keeps each announced tool call. */
export function agyTapLaunch(
  env: NodeJS.ProcessEnv,
  log: string,
): { command: string; args: string[] } | undefined {
  const program = resolveAgyExecutable(env);
  if (!program) return undefined;
  return {
    command: process.execPath,
    args: [fileURLToPath(new URL("./agyTap.ts", import.meta.url)), log, program, "acp"],
  };
}

/** The case's announced tool calls, for its case file; nothing for a case that ran no program. */
export function agyToolCallsOf(dir: string): { agyToolCalls?: AgyToolCall[] } {
  const path = join(dir, AGY_TOOL_CALLS);
  if (!existsSync(path)) return {};
  return {
    agyToolCalls: readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as AgyToolCall];
        } catch {
          return [];
        }
      }),
  };
}

async function productionFactory(
  role: AccountModel,
  userData: string,
  dir: string,
  clock: Ticker,
  folder: string | undefined,
  env: () => NodeJS.ProcessEnv,
  version: string,
): Promise<{ factory: SessionFactory; binding: SessionBinding }> {
  const vault = evaluationVault(userData);
  const account = vault.get(role.accountId);
  if (!account || !account.enabled || account.providerId !== role.provider || account.cutOff)
    throw new Error("Account no longer matches the approved run sheet");
  if (role.backend === "claude") {
    if (folder === undefined) throw new Error("A Claude role opens only in its account's folder");
    // The client keeps its own scratch, which it never removes, in /tmp/claude-<uid> unless
    // CLAUDE_CODE_TMPDIR names a folder; this one goes with the case's folder.
    const clientTmp = join(dir, "claude-code-tmp");
    return claudeConnection(role, folder, clock, () => ({ ...env(), CLAUDE_CODE_TMPDIR: clientTmp }));
  }
  if (role.backend === "antigravity") {
    const binding = vault.binding(role.accountId);
    return {
      factory: createAntigravitySessionFactory({
        clientVersion: version,
        launch: (launchEnv) => agyTapLaunch(launchEnv, join(dir, AGY_TOOL_CALLS)),
        accountFolder: () => (binding.via === "antigravity-folder" ? binding.geminiDir : undefined),
      }),
      binding: { backend: "antigravity", accountId: role.accountId },
    };
  }
  return {
    factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
    binding: {
      backend: "pi",
      accountId: role.accountId,
      runtime: await vault.runtimeFor(role.accountId),
    } as SessionBinding,
  };
}

/** The one close an evaluation runs: a done close of a fictional answer, on no words of the captain's. */
function isFictionalAnswerClose(args: unknown): boolean {
  const { mode, why, captain_words } = args as { mode?: string; why?: string; captain_words?: string };
  return mode === "done" && why === "answered" && captain_words === undefined;
}
