import {
  ALLOWANCE_READER_EMPTY,
  type AllowanceReaderCheck,
  type AllowanceReaderFailure,
} from "@shared/allowanceReader";
import type { CutOff } from "@shared/authFailure";
import { REFRESH_TOKEN_LAPSED } from "@shared/credentialHealth";
import { isCustomApiProvider } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import {
  KEYCHAIN_VALUE_FAILURE_THERE,
  type QuotaSnapshotView,
  type QuotaWindowView,
} from "@shared/quota";
import type { LimitRefusal } from "@shared/signIns";
import { AntigravityHome } from "../antigravity/antigravityHome";
import type { ClaudeAccess } from "../claude/claudeAccess";
import type { ClaudeRateLimit } from "../claude/claudeEvents";
import { claudeCredentialStamp, clearKeychainLock, readClaudeStore } from "../claude/claudeQuota";
import type { HostKeychain } from "../host";
import { KIRO_PROVIDER_ID } from "../kiro/kiroAccountBackend";
import { resolveKiroQuotaAuth } from "../kiro/kiroStore";
import {
  type AccountStore,
  type AccountStoreOptions,
  createAccountStore,
} from "../models/accountStore";
import { PlanWatch } from "../models/planWatch";
import type { AppPaths } from "../paths";
import type { AccountVault } from "../pi/accountVault";
import { type AllowanceReaderRun, runAllowanceReader } from "../quota/allowanceReader";
import { type ManagedAuth, type QuotaAccountRef, quotaEntryForPiProvider } from "../quota/auth";
import { managedFromClaudeStore } from "../quota/claudeAuthResolve";
import { CreditsWatch, stampSwitch } from "../quota/creditsSwitch";
import {
  ASK_SLACK_MS,
  CLAUDE_ASK_INTERVAL_MS,
  createQuotaFetcher,
  type QuotaFetcherOptions,
} from "../quota/fetchQuota";
import type { ProviderOutcome } from "../quota/outcome";
import { claudeAccessOutcome } from "../quota/outcome";
import {
  type PushedQuotaStore,
  pushedCredits,
  withPushedCredits,
  withRejectedReadings,
} from "../quota/pushedQuota";
import type { QuotaRefresh } from "../quota/quotaService";
import {
  lowestLeft,
  readerHold,
  recordCutOff,
  roomOf,
  type SensedRoom,
} from "../quota/spentAllowance";
import { CredentialHealthService } from "./credentialHealthService";

/**
 * A computer's own sign-ins, built once for every computer (docs/helper.md,
 * "A new feature"): the account store with its model lists, the renewal
 * that runs before a sign-in expires, and the allowance read from each
 * account's own store, with what a reading, a cut-off and Keep going on
 * credits do to the account. The home (`createServices`) and a computer
 * that runs work (`startComputerAccounts`) each call it on their own data
 * folder; what stays theirs is said by an option.
 */
export type OwnAccountsOptions = {
  paths: Pick<AppPaths, "accountsDir">;
  store: AccountStoreOptions;
  /** Its terminal folder is the store's `claudeConfigDir`, so allowance and model lists read one folder. */
  claude: Omit<OwnClaude, "configDir">;
  now?: () => number;
  antigravity?: ConstructorParameters<typeof AntigravityHome>[0];
  clientVersion?: string;
};

/** This computer's Claude Code, which an account's allowance is read through. */
export type OwnClaude = {
  /** Access an organization or the person set up for Claude Code (`ClaudeAuthBackend.access`). */
  access: () => Promise<ClaudeAccess | undefined>;
  /** The terminal's folder, where an account connected before accounts had folders keeps its login. */
  configDir: () => string;
  keychain: HostKeychain;
  /**
   * Whether a read may let macOS ask about the saved passwords. At the home
   * the person may be at the screen; on a computer that runs work nobody
   * may be (the listed reason "nobody there"), so a read never asks, a lock
   * one left is cleared first, and what macOS would have asked about is
   * said at the home in words for a computer.
   */
  mayAsk: boolean;
  /** Runs an allowance reader (`runAllowanceReader`); a test stands in its own. */
  reader?: AllowanceReaderRun;
};

export type OwnAccounts = AccountStore & {
  antigravity: AntigravityHome;
  health: CredentialHealthService;
  allowance: OwnAllowance;
};

/** What the sensor read adds where the computer has more to lay over it. */
export type SensorOptions = Pick<
  QuotaFetcherOptions,
  "http" | "endpoints" | "pushed" | "overlay" | "payPerUseAccounts"
> & {
  /** The catalog a reading is built over; a computer that runs work leaves it to the home. */
  models?: QuotaFetcherOptions["models"];
  /** A reading with more left than a refusal held: the refused readings laid over it end. */
  refusalEnded?: (accountId: string) => void;
};

export type OwnAllowance = {
  /** One sensor call per enabled sensed account, its credential from that account's own store. */
  sensor: (options: SensorOptions) => QuotaRefresh;
  /**
   * Each allowance read, the sensor's or a fixture's: a model-list read a
   * session's hold on its store deferred is tried again once it settles.
   * Never a snapshot push: a list read's own settle pushes one again, so a
   * retry started from a push would start itself.
   */
  reading: (refresh: QuotaRefresh) => QuotaRefresh;
  /** The lowest percent left in the sensor's own latest reading, before a refusal is laid over it. */
  sensedLeft: (accountId: string) => number | undefined;
  sensedRoom: (accountId: string) => SensedRoom | undefined;
  /** What was read under a login that changed is not the account's any more. */
  forget: (accountId: string) => void;
  /**
   * A typed cut-off a session met, recorded on its account (`recordCutOff`).
   * `refuse` lays a refused reading over this computer's own meter; a
   * computer that runs work has no meter of its own, so it omits it.
   */
  noteCutOff: (
    accountId: string,
    cutOff: CutOff,
    latest: QuotaSnapshotView | null | undefined,
    refusal?: OwnRefusal,
  ) => void;
  /**
   * An account's Keep going on credits switch, saved on this computer: a
   * spent allowance held after a refusal ends at once when `latest` says
   * its credits answer, since the switch was what was missing.
   */
  setKeepGoingOnCredits: (
    accountId: string,
    on: boolean,
    latest: QuotaSnapshotView | null | undefined,
  ) => void;
  /**
   * What a new snapshot changed for an account that keeps going: its feed
   * lines, said once, and the accounts whose held spent allowance ended
   * because credits answer again.
   */
  noteCredits: (snapshot: QuotaSnapshotView) => { lines: string[]; ended: string[] };
  /**
   * Check now in the allowance reader's sheet (docs/quota.md, "An
   * allowance reader"): runs a command once, here, and answers what it
   * read. Saves nothing and moves no row.
   */
  checkReader: (command: string) => Promise<AllowanceReaderCheck>;
  /**
   * A turn on Claude Code access failed with a 429 and no typed cut-off
   * (`ClaudeTurnFailure.limitRefused`), or a custom connection's gateway
   * answered a turn with a 429 its transport translated (docs/custom-api.md,
   * "An allowance reader"): with an allowance reader set, it is
   * asked at once, and a reading taken after the refusal that shows a
   * window spent with its reset ahead holds the account until that reset
   * (`readerHold`). Otherwise the turn stays an ordinary failure.
   */
  limitRefused: (
    accountId: string,
    latest: () => QuotaSnapshotView | null | undefined,
    refusal?: OwnRefusal,
  ) => Promise<void>;
  /**
   * Each account `limitRefused` heard of, with when its newest refusal came,
   * for the first mate's allowance line on every computer (docs/quota.md,
   * "Offering a reader"): a fact of this run only, kept whether or not the
   * account has a reader.
   */
  refusedForLimit: () => LimitRefusal[];
  /**
   * What sessions on this computer said of its accounts' windows, laid over
   * its own readings, on every computer alike (docs/quota.md, "Pushed
   * readings"): a window a session said refused reads spent until its
   * reset, what extra usage can do reads as the session said it, and each
   * row carries its Keep going on credits switch. `pushed` is this
   * computer's store of what sessions said.
   */
  pushedWords: (pushed: PushedWords) => OwnPushedWords;
};

/** Where a computer keeps what its sessions said of its accounts' windows. */
export type PushedWords = Pick<PushedQuotaStore, "windowsFor" | "record">;

export type OwnPushedWords = {
  /** The sensor's `overlay`: each row with what its sessions said laid over it. */
  overlay: NonNullable<SensorOptions["overlay"]>;
  /** The sensor's `refusalEnded`: a reading with more left ends the refusals laid over it. */
  refusalEnded: (accountId: string) => void;
  /**
   * A Claude session's rate-limit event on an account. A window that just
   * said no, or just stopped saying it, or a change in what extra usage can
   * do, reads the allowance again now (`refresh`) rather than at the next
   * pass. A refusal for a model that needs usage credits is the model's
   * (held on it by its cut-off), never the window's.
   */
  rateLimit: (accountId: string, reading: ClaudeRateLimit, refresh: () => void) => void;
  /** The refusal a typed cut-off lays over this computer's readings (`noteCutOff`). */
  refusal: (refresh: () => void) => OwnRefusal;
};

/** One allowance reader run, kept for the Claude ask interval. */
type ReaderRead = { command: string; at: number; started: number; check: AllowanceReaderCheck };

export function createOwnAccounts(options: OwnAccountsOptions): OwnAccounts {
  const now = options.now ?? Date.now;
  const antigravity = new AntigravityHome(options.antigravity, {
    ...(options.clientVersion ? { clientVersion: options.clientVersion } : {}),
  });
  const store = createAccountStore(options.paths, {
    ...options.store,
    backends: [...(options.store.backends ?? []), antigravity.backend],
    antigravityOffers: antigravity.offers,
    now,
  });
  const { vault } = store;
  const health = new CredentialHealthService({
    host: {
      listEnabled: () =>
        vault.list().flatMap((account) => (account.enabled ? [{ accountId: account.id }] : [])),
      health: (accountId) => vault.health(accountId, { refresh: true }),
      renew: (accountId, reason) => vault.renew(accountId, reason),
    },
    now,
  });
  return {
    ...store,
    antigravity,
    health,
    allowance: ownAllowance(
      store,
      { ...options.claude, configDir: options.store.claudeConfigDir },
      now,
    ),
  };
}

/**
 * The allowance side of `createOwnAccounts`, over a store already built;
 * a test that keeps its own vault builds it with this alone.
 */
export function ownAllowance(
  store: Pick<AccountStore, "vault" | "served" | "readAccount">,
  claude: OwnClaude,
  now: () => number = Date.now,
): OwnAllowance {
  const { vault, served } = store;
  const unread = new Map<string, ProviderOutcome>();
  const sensedLeft = new Map<string, number>();
  const sensedRoom = new Map<string, SensedRoom>();
  const plans = new PlanWatch();
  const runReader = claude.reader ?? ((command: string) => runAllowanceReader(command));
  // The last run of each account's reader, served until the Claude ask
  // interval passes, and the one run in flight: one at a time per account.
  const readerReads = new Map<string, ReaderRead>();
  const refusedAt = new Map<string, number>();
  const readerRuns = new Map<string, Promise<ReaderRead>>();
  let readerStarted = 0;
  // What a reading with more left than a held refusal ends (`SensorOptions.refusalEnded`).
  let refusalEnded: ((accountId: string) => void) | undefined;
  const sensed = (
    accountId: string,
    windows: QuotaWindowView[],
    left: number | undefined = lowestLeft(windows),
  ) => {
    if (left === undefined) sensedLeft.delete(accountId);
    else sensedLeft.set(accountId, left);
    if (left !== undefined && vault.noteReading(accountId, left)) refusalEnded?.(accountId);
    const room = roomOf(windows);
    sensedRoom.set(accountId, room);
    return room;
  };
  /**
   * The account's reader's reading: the last one while it is younger than
   * the Claude ask interval and of the same command, unless `fresh` asks
   * for a run started after this call (Recheck allowance, a refusal). A
   * reading with windows moves the account's sensed room as the sensor's
   * own does.
   */
  const readerRead = async (
    accountId: string,
    command: string,
    fresh: boolean,
  ): Promise<ReaderRead> => {
    // Runs are numbered as they start, so "started after this call" holds
    // even when the clock has not moved since a run in flight began.
    const after = fresh ? readerStarted : Number.NEGATIVE_INFINITY;
    const last = readerReads.get(accountId);
    if (
      !fresh &&
      last?.command === command &&
      now() < last.at + CLAUDE_ASK_INTERVAL_MS - ASK_SLACK_MS
    )
      return last;
    for (;;) {
      const running = readerRuns.get(accountId);
      if (!running) break;
      const read = await running;
      if (read.command === command && read.started > after) return read;
    }
    readerStarted += 1;
    const started = readerStarted;
    const at = now();
    const run = runReader(command)
      .then((check): ReaderRead => {
        const read = { command, at, started, check };
        // A reading of a command the person changed or removed meanwhile is not kept.
        if (vault.allowanceReader(accountId) === command) {
          readerReads.set(accountId, read);
          // A reader's hold follows only the windows that bound the whole
          // account (`readerHold`), so a model's own spent weekly neither
          // sets the left it is held at nor keeps it held.
          if (check.ok && check.windows.length > 0)
            sensed(accountId, check.windows, roomOf(check.windows).planLeft);
        }
        return read;
      })
      .finally(() => {
        if (readerRuns.get(accountId) === run) readerRuns.delete(accountId);
      });
    readerRuns.set(accountId, run);
    return run;
  };
  const creditsWatch = new CreditsWatch((accountId) => vault.keepsGoingOnCredits(accountId));

  // A Claude account's usage credential is the login in its own config
  // folder, read by that folder's exact Keychain name (`keychainServiceFor`),
  // and a Kiro account's the sign-in kiro-cli keeps in its own data folder.
  // Every other sensed account resolves through its Pi runtime. Infinitary
  // never mints Anthropic OAuth, and never renews a Kiro sign-in itself.
  const resolve = async (
    accountId: string,
    asked?: { allowPrompt?: boolean },
  ): Promise<ManagedAuth | undefined> => {
    // A custom connection is listed only with a reader, whose reading is its row.
    const custom = customReaderOf(vault, accountId);
    if (custom) {
      unread.set(
        accountId,
        readerOutcome(await readerRead(accountId, custom, asked?.allowPrompt === true)),
      );
      return undefined;
    }
    const kiroRoot = kiroRootOf(vault, accountId);
    if (kiroRoot !== undefined) {
      const kiro = await resolveKiroQuotaAuth(
        kiroRoot,
        () => vault.renew(accountId, "proactive"),
        now,
      );
      if (kiro.unresolved) unread.set(accountId, kiro.unresolved);
      else unread.delete(accountId);
      return kiro.managed;
    }
    const dir = claudeFolderOf(vault, accountId, claude.configDir);
    if (dir === undefined) return vault.resolveForQuota(accountId);
    // Access set up for Claude Code serves no subscription allowance, and
    // its sign-in is not the store's: the store is not read.
    const access = await claude.access();
    if (access) {
      const command = vault.allowanceReader(accountId);
      unread.set(
        accountId,
        command
          ? readerOutcome(await readerRead(accountId, command, asked?.allowPrompt === true))
          : claudeAccessOutcome(access.source),
      );
      return undefined;
    }
    if (!claude.mayAsk) clearKeychainLock(dir);
    const read = await readClaudeStore(dir, {
      keychain: claude.keychain,
      allowPrompt: claude.mayAsk ? asked?.allowPrompt : false,
      ...(claude.mayAsk ? {} : { persistLock: false }),
    });
    vault.noteCredentialRead(
      accountId,
      claudeCredentialStamp(read),
      read.state === "present" ? read.identity : undefined,
    );
    const mapped = claude.mayAsk
      ? managedFromClaudeStore(read)
      : managedFromClaudeStore(read, KEYCHAIN_VALUE_FAILURE_THERE);
    if (mapped.unresolved) unread.set(accountId, mapped.unresolved);
    else unread.delete(accountId);
    return mapped.managed;
  };

  return {
    pushedWords: (pushed) => ({
      overlay: (view, at) => {
        if (!view.accountId) return view;
        const readings = pushed.windowsFor(view.accountId);
        // The row carries the switch only while the provider has not
        // refused the account, so a refusal moves work to another account.
        return stampSwitch(
          withPushedCredits(withRejectedReadings(view, readings, at), readings, at),
          (accountId) => vault.servesOnCredits(accountId),
        );
      },
      refusalEnded: (accountId) => {
        for (const window of pushed.windowsFor(accountId)) {
          if (window.status === "rejected") {
            // Ending the refusal is not a new word from the session: whether it
            // was answering on extra usage is not carried to the new time.
            const { usingOverage: _using, ...rest } = window;
            pushed.record(accountId, { ...rest, status: "allowed", at: now() });
          }
        }
      },
      rateLimit: (accountId, said, refresh) => {
        if (!said.windowId) return;
        const reading: ClaudeRateLimit =
          said.errorCode === "credits_required" && said.status === "rejected"
            ? { ...said, status: "allowed" }
            : said;
        const windowId = said.windowId;
        const at = now();
        const before = pushed.windowsFor(accountId);
        const refusedBefore = before.some(
          (window) => window.windowId === windowId && window.status === "rejected",
        );
        const creditsBefore = pushedCredits(before, at)?.credits;
        pushed.record(accountId, {
          windowId,
          status: reading.status,
          ...(reading.utilization !== undefined ? { utilization: reading.utilization } : {}),
          ...(reading.resetsAt !== undefined ? { resetsAt: reading.resetsAt } : {}),
          ...(reading.overageStatus !== undefined ? { overageStatus: reading.overageStatus } : {}),
          ...(reading.overageDisabledReason !== undefined
            ? { overageReason: reading.overageDisabledReason }
            : {}),
          ...(reading.usingOverage !== undefined ? { usingOverage: reading.usingOverage } : {}),
          at,
        });
        const creditsAfter = pushedCredits(pushed.windowsFor(accountId), at)?.credits;
        if (
          (reading.status === "rejected") !== refusedBefore ||
          creditsBefore?.state !== creditsAfter?.state ||
          Boolean(creditsBefore?.inUse) !== Boolean(creditsAfter?.inUse)
        )
          refresh();
      },
      refusal: (refresh) => ({
        refuse: (id, refused) =>
          pushed.record(id, {
            windowId: refused.windowId,
            status: "rejected",
            resetsAt: refused.resetsAt,
            at: refused.at,
          }),
        refresh,
      }),
    }),
    sensor: (sensorOptions) => {
      refusalEnded = sensorOptions.refusalEnded;
      return createQuotaFetcher({
        auth: {
          accounts: () =>
            vault.list().flatMap((account): QuotaAccountRef[] => {
              if (!account.enabled) return [];
              if (customReaderOf(vault, account.id))
                return [
                  {
                    accountId: account.id,
                    accountLabel: account.label,
                    quotaId: account.providerId as `fm-custom-${string}`,
                    piId: account.providerId,
                    providerLabel: account.label,
                  },
                ];
              const entry = quotaEntryForPiProvider(account.providerId);
              if (!entry?.sensed) return [];
              return [
                {
                  accountId: account.id,
                  accountLabel: account.label,
                  quotaId: entry.quotaId,
                  piId: entry.piId,
                  providerLabel: entry.label,
                },
              ];
            }),
          resolve,
          // A Pi account whose refresh token the provider refused is the
          // lapsed-sign-in proof: the row says sign in again.
          unresolved: (accountId) =>
            unread.get(accountId) ??
            (vault.refreshLapsed(accountId)
              ? { status: "auth_required", windows: [], reason: REFRESH_TOKEN_LAPSED }
              : undefined),
          // The reactive 401 path. Only the computer whose store holds the
          // account renews it, here or ahead of time through `health` (spec
          // §11.2.5). It returns no secret; the credential is resolved again
          // after a rotation.
          renew: async (accountId) => {
            const outcome = await vault.renew(accountId, "vendor_rejected");
            if (outcome.outcome !== "renewed") return { outcome: outcome.outcome };
            const auth = await resolve(accountId);
            return auth
              ? { outcome: "renewed" as const, auth }
              : { outcome: "unreadable" as const };
          },
        },
        http: sensorOptions.http,
        ...(sensorOptions.endpoints ? { endpoints: sensorOptions.endpoints } : {}),
        models: sensorOptions.models ?? (() => []),
        ...(sensorOptions.pushed ? { pushed: sensorOptions.pushed } : {}),
        ...(sensorOptions.overlay ? { overlay: sensorOptions.overlay } : {}),
        ...(sensorOptions.payPerUseAccounts
          ? { payPerUseAccounts: sensorOptions.payPerUseAccounts }
          : {}),
        loginOf: (accountId) => vault.loginSync(accountId),
        acceptedMark: (accountId) => vault.acceptedMark(accountId),
        savedWait: {
          read: (accountId) => vault.quotaWait(accountId),
          write: (accountId, wait) => vault.setQuotaWait(accountId, wait),
        },
        onAccepted: (accountId, windows, plan) => {
          vault.noteAccepted(accountId);
          // A plan other than the last reading's can change what the account
          // is offered: its list is read now.
          if (plans.changed(accountId, plan)) void store.readAccount(accountId);
          // More left than when the allowance was refused: credits were
          // added, so the hold ends now.
          const room = sensed(accountId, windows);
          // More usage credits than when a credits-only model was refused: it serves again.
          vault.modelHolds.noteCreditsLeft(accountId, room.creditsLeft);
        },
        now,
      });
    },
    reading: (refresh) => async (reason) => {
      try {
        return await refresh(reason);
      } finally {
        void served.retryDeferred();
      }
    },
    sensedLeft: (accountId) => sensedLeft.get(accountId),
    sensedRoom: (accountId) => sensedRoom.get(accountId),
    forget: (accountId) => {
      sensedLeft.delete(accountId);
      sensedRoom.delete(accountId);
      readerReads.delete(accountId);
    },
    checkReader: (command) => runReader(command),
    refusedForLimit: () => [...refusedAt].map(([accountId, at]) => ({ accountId, at })),
    limitRefused: async (accountId, latest, refusal) => {
      const at = now();
      refusedAt.set(accountId, at);
      const command = vault.allowanceReader(accountId);
      if (!command) return;
      const provider = vault.get(accountId)?.providerId;
      // A custom connection's refusal is its own hub's; a Claude account's
      // counts only while it is on Claude Code access, whose hub sets it.
      if (!provider || !isCustomApiProvider(provider)) {
        if (claudeFolderOf(vault, accountId, () => "") === undefined) return;
        if (!(await claude.access())) return;
      }
      const read = await readerRead(accountId, command, true);
      const hold = readerHold(read, at, now());
      if (hold)
        recordOwnCutOff(
          {
            vault,
            sensedLeft: (id) => sensedLeft.get(id),
            sensedRoom: (id) => sensedRoom.get(id),
            ...refusal,
          },
          accountId,
          { class: "no_headroom", resetsAt: hold.resetsAt },
          latest(),
          now(),
        );
      refusal?.refresh();
    },
    noteCutOff: (accountId, cutOff, latest, refusal) =>
      recordOwnCutOff(
        {
          vault,
          sensedLeft: (id) => sensedLeft.get(id),
          sensedRoom: (id) => sensedRoom.get(id),
          ...refusal,
        },
        accountId,
        cutOff,
        latest,
        now(),
      ),
    setKeepGoingOnCredits: (accountId, on, latest) => {
      vault.setKeepGoingOnCredits(accountId, on);
      const row = latest?.providers.find((provider) => provider.accountId === accountId);
      if (on && row?.credits?.state === "available") vault.noteCreditsAvailable(accountId);
    },
    noteCredits: (snapshot) => {
      const change = creditsWatch.observe(snapshot, now());
      return {
        lines: change.lines,
        ended: change.available.filter((accountId) => vault.noteCreditsAvailable(accountId)),
      };
    },
  };
}

/** A refused reading laid over a computer's own meter until its reset, and the meter moving now. */
export type OwnRefusal = {
  refuse: (accountId: string, refused: { windowId: string; resetsAt: number; at: number }) => void;
  refresh: () => void;
};

/**
 * Records a typed cut-off a session met on its account in this computer's
 * store, by the one rule (`recordCutOff`). `sensedLeft` and `sensedRoom`
 * read the sensor's own latest reading before any refusal is laid over it.
 */
function recordOwnCutOff(
  seams: {
    vault: Pick<AccountVault, "get" | "noteCutOff" | "cutOff">;
    sensedLeft: (accountId: string) => number | undefined;
    sensedRoom: (accountId: string) => SensedRoom | undefined;
  } & Partial<OwnRefusal>,
  accountId: string,
  cutOff: CutOff,
  latest: QuotaSnapshotView | null | undefined,
  now = Date.now(),
): void {
  const { vault } = seams;
  recordCutOff(
    {
      providerOf: (id) => vault.get(id)?.providerId,
      latest: () => latest ?? undefined,
      sensedLeft: seams.sensedLeft,
      sensedRoom: seams.sensedRoom,
      hold: (id, held, seen) => vault.noteCutOff(id, held, seen),
      holding: (id) => vault.cutOff(id)?.class === "no_headroom",
      refuse: seams.refuse ?? (() => {}),
      refresh: seams.refresh ?? (() => {}),
    },
    accountId,
    cutOff,
    now,
  );
}

/**
 * The Claude Code config folder a Claude account's login lives in, or
 * nothing for another provider: its own folder, or `terminal` for an
 * account connected before accounts had folders. Locations only, never a
 * credential, and not the vault's account folder, which is bookkeeping.
 */
export function claudeFolderOf(
  vault: AccountVault,
  accountId: string,
  terminal: () => string,
): string | undefined {
  const account = vault.list().find((row) => row.id === accountId);
  if (!account || quotaEntryForPiProvider(account.providerId)?.quotaId !== "claude")
    return undefined;
  const binding = vault.binding(accountId);
  return binding.via === "own-folder" ? binding.configDir : terminal();
}

/**
 * A custom connection's allowance reader, when it is one and has one
 * (docs/custom-api.md, "An allowance reader"); nothing for any other account.
 */
function customReaderOf(vault: AccountVault, accountId: string): string | undefined {
  const providerId = vault.get(accountId)?.providerId;
  return providerId && isCustomApiProvider(providerId)
    ? vault.allowanceReader(accountId)
    : undefined;
}

/**
 * The data folder kiro-cli keeps a Kiro account's sign-in in, as its backend
 * binds it, or nothing for another provider. A location, never a credential.
 */
export function kiroRootOf(vault: AccountVault, accountId: string): string | undefined {
  if (vault.get(accountId)?.providerId !== KIRO_PROVIDER_ID) return undefined;
  const binding = vault.binding(accountId);
  return binding.via === "kiro-root" ? binding.rootDir : undefined;
}

/** The row's line when an allowance reader gave no reading this time, by why. */
const READER_FAILURE_WORDS: Record<AllowanceReaderFailure, () => string> = {
  reader_failed: m.settingsSubscriptionsReaderFailed,
  reader_timeout: m.settingsSubscriptionsReaderTimeout,
  reader_unreadable: m.settingsSubscriptionsReaderUnreadable,
};

/**
 * The row an allowance reader's run makes (docs/quota.md, "An allowance
 * reader"): its windows, read when it ran; a reading with no window is not
 * measured; a run that gave no reading is unavailable for its own reason,
 * and the last good windows stay on the row with their age
 * (`mergeStaleProviders`). Never a zero it did not read.
 */
export function readerOutcome(read: Pick<ReaderRead, "at" | "check">): ProviderOutcome {
  const { check } = read;
  if (!check.ok)
    return {
      status: "unavailable",
      windows: [],
      reason: check.reason,
      detail: READER_FAILURE_WORDS[check.reason](),
    };
  if (check.windows.length === 0)
    return {
      status: "not_measured",
      windows: [],
      reason: ALLOWANCE_READER_EMPTY,
      detail: m.settingsSubscriptionsReaderEmpty(),
    };
  return {
    status: "ok",
    windows: check.windows,
    measuredAt: read.at,
    ...(check.plan ? { plan: check.plan } : {}),
  };
}
