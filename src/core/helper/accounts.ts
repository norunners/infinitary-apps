import { join } from "node:path";
import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import type { CrewSpeed } from "@shared/crewSpeed";
import type { ProviderView } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import type { AntigravityMoved, LimitRefusal } from "@shared/signIns";
import { createOwnAccounts } from "../accounts/ownAccounts";
import { providerViewsOf } from "../accounts/providerViews";
import type { AntigravityHome } from "../antigravity/antigravityHome";
import { readClaudeBedrockSetup } from "../claude/claudeAccess";
import { ClaudeAuthBackend } from "../claude/claudeAuth";
import type { ClaudeRateLimit } from "../claude/claudeEvents";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { servedLists } from "../computers/signInsReport";
import { absentKeychain, type HostKeychain } from "../host";
import { KiroAccountBackend } from "../kiro/kiroAccountBackend";
import { type AccountStoreOptions, CATALOG_REFRESH_EVERY_MS } from "../models/accountStore";
import { appPathsFor } from "../paths";
import type { AccountVault } from "../pi/accountVault";
import { PiAccountBackend } from "../pi/piAccountBackend";
import { PiAuthService } from "../pi/piAuth";
import { quotaEntryForPiProvider } from "../quota/auth";
import { stampSnapshot } from "../quota/creditsSwitch";
import { createQuotaHttp, type QuotaHttp } from "../quota/http";
import { PushedQuotaStore, pushedProviderViews } from "../quota/pushedQuota";
import { mergeStaleProviders } from "../quota/quotaService";

/**
 * A computer that runs work's own sign-ins (docs/helper.md, "Its own
 * sign-ins"): an account store of its own under its data folder, the same
 * `AccountVault` the home keeps its sign-ins in, with Pi's accounts and
 * Claude on this macOS user's own login, which a code pasted back at the home
 * signs in when there is none. The login is looked for in its file and in
 * this Mac's saved passwords, where macOS keeps it, never asking, and a
 * sign-in starts only once Claude Code itself says there is none. Nothing of
 * the home's sign-ins is here, and nothing here leaves for the home but the
 * account rows and the allowance read here.
 *
 *   work/accounts/        the store: registry.json and one 0700 folder per account
 *   work/pi-base/         Pi's catalog, which says how each provider signs in
 *
 * The allowance is read here, on this computer's own clock, and renewal runs
 * only here: the home holds no store for these accounts, so it cannot renew
 * one. Claude's is read with this macOS user's own login, and never with a
 * macOS dialog: nobody may be at this screen to answer one, so a read macOS
 * would have to ask about is said at the home instead.
 */

/** How often the allowance is read while nothing asks for it. */
const ALLOWANCE_EVERY_MS = 5 * 60 * 1000;

/**
 * How often an account's own model list is read again, failed or not: once a
 * day, as this Mac's own pass. Claude's read starts its client and holds the
 * login's store while it runs, so it never rides each allowance read.
 */
const MODEL_LISTS_EVERY_MS = 24 * 60 * 60 * 1000;

export type ComputerAccounts = {
  vault: AccountVault;
  antigravitySessions?: ReturnType<AntigravityHome["sessions"]>;
  /** What this start's move onto one Antigravity account did (`AntigravityHome.moved`). */
  antigravityMoved?: () => AntigravityMoved | undefined;
  speedCapabilities?: (accountId: string, id: string) => readonly CrewSpeed[] | undefined;
  speedExpiresAt?: (accountId: string, id: string) => number | undefined;
  /** What this computer can sign in to, with why it cannot (Claude Code not installed). */
  providers: () => ProviderView[];
  /**
   * The newest reading of every account's allowance, each row with its Keep
   * going on credits switch laid over it; null before the first.
   */
  allowance: () => QuotaSnapshotView | null;
  /** Reads the allowance now; one read at a time. */
  readAllowance: (reason: string) => Promise<QuotaSnapshotView | null>;
  /**
   * Reads one account's own model list now, as after a sign-in. Settles when
   * the read does and never rejects; nothing waits on it but a test.
   */
  readModels?: (accountId: string) => Promise<void>;
  /**
   * An account's Keep going on credits switch, saved here
   * (`OwnAllowance.setKeepGoingOnCredits`) against this computer's latest
   * reading.
   */
  setKeepGoingOnCredits: (accountId: string, on: boolean) => void;
  /**
   * Records a typed cut-off a turn here met on its account
   * (`OwnAllowance.noteCutOff`), against this computer's latest reading.
   */
  noteCutOff: (accountId: string, cutOff: CutOff) => void;
  /** A Claude session's rate-limit event here (`OwnPushedWords.rateLimit`), read again when it moves a window. */
  recordClaudeRateLimit: (accountId: string, reading: ClaudeRateLimit) => void;
  /**
   * A turn here on Claude Code access failed with a 429 and no typed
   * cut-off: the account's allowance reader here is asked at once
   * (`OwnAllowance.limitRefused`), and the home hears what it read.
   */
  limitRefused?: (accountId: string) => Promise<void>;
  /** Check now in the allowance reader's sheet, run here (`OwnAllowance.checkReader`). */
  checkReader?: (command: string) => Promise<AllowanceReaderCheck>;
  /** Saves or removes an account's allowance reader here, and reads its allowance with it. */
  setAllowanceReader?: (accountId: string, command: string | undefined) => void;
  /**
   * The ids an account's own list named at its last successful read here,
   * which the home narrows this computer's list by behind its own rail
   * (`narrowServedThere`); the report keeps it only for a Codex or Grok
   * account (`signInsReport`).
   */
  accountList?: (accountId: string) => readonly string[] | undefined;
  /** Whether an account's list here is one a departure may read (`listRead`), said in its served row. */
  listRead?: (accountId: string, providerId: string) => boolean;
  /**
   * Each account a turn here was refused for its limit on while this run
   * lasts (`OwnAllowance.refusedForLimit`), said so the home's allowance line
   * names it.
   */
  refusedForLimit?: () => readonly LimitRefusal[];
  /** Stops the clock that reads the allowance and renews what is expiring. */
  close: () => void;
};

export type ComputerAccountsOptions = {
  dataDir: string;
  clientVersion?: string;
  antigravity?: ConstructorParameters<typeof AntigravityHome>[0];
  onAllowance: (snapshot: QuotaSnapshotView) => void;
  /** The allowance's requests; the providers' own endpoints unless a test stands in its own. */
  http?: QuotaHttp;
  /** A stand-in Claude client check, for tests; production looks at this Mac. */
  claude?: ConstructorParameters<typeof ClaudeAuthBackend>[0];
  /** A stand-in kiro-cli, for tests; production runs the one on this computer's search path. */
  kiro?: ConstructorParameters<typeof KiroAccountBackend>[0];
  /** A stand-in for the model list Claude's client here answers, for tests (`AccountStoreOptions.claudeList`). */
  claudeList?: AccountStoreOptions["claudeList"];
  /** Whether it runs from a packaged app; the dev and test list addresses are read only off one. */
  packaged?: boolean;
  /**
   * This Mac's saved passwords, where Claude Code keeps its login: the work
   * mode passes the app's own reader, and only ever reads without asking.
   * Without one, only the login's file is read.
   */
  keychain?: HostKeychain;
  /** Starts the clock; tests drive `readAllowance` themselves. */
  clock?: boolean;
  /** A runtime's model list settled: the home should hear which models this computer serves. */
  onModels?: () => void;
  log?: (line: string) => void;
  now?: () => number;
  /** Signs Codex out of an account's Codex home before the account is removed (`AccountVaultOptions.signOutCodex`). */
  signOutCodex?: (home: string) => Promise<void>;
};

export async function startComputerAccounts(
  options: ComputerAccountsOptions,
): Promise<ComputerAccounts> {
  const now = options.now ?? Date.now;
  const accountsDir = join(options.dataDir, "accounts");
  const baseDir = join(options.dataDir, "pi-base");
  const base = await PiAuthService.create({
    authDir: baseDir,
    authPath: join(baseDir, "auth.json"),
    modelsPath: join(baseDir, "models.json"),
  });
  const keychain = options.keychain ?? absentKeychain;
  // Each Claude account signs in into a folder of its own in this user's
  // home folder, with a code pasted back at the home, never a browser here.
  // A sign-in asks macOS nothing: the allowance read after it is the same
  // silent read as every other.
  const claude = new ClaudeAuthBackend({
    keychain,
    renewalRecord: appPathsFor(options.dataDir).claudeRenewalRecordPath,
    ...options.claude,
    pasteCode: true,
  });
  // Each Kiro account signs in into a data folder of its own in the store,
  // with the code kiro-cli prints entered at the home or anywhere else.
  const kiro = new KiroAccountBackend(options.kiro);
  const claudeDir = options.claude?.configDir ?? (() => defaultClaudeConfigDir());
  const pi = new PiAccountBackend({
    modelsPath: join(baseDir, "models.json"),
    ...(options.onModels ? { onCatalogRefreshed: options.onModels } : {}),
    bedrockClaudeSetup: () => readClaudeBedrockSetup(),
  });
  // Built as the home builds its own (`createOwnAccounts`). The model lists
  // let the home's Automatic start route among what each account here serves
  // (docs/helper.md, "Automatic starts"): Claude's client's own list, else
  // its shipped one. Codex's and Grok's own lists are judged at the home,
  // which holds the models the captain kept that the rail protects.
  //
  // Claude's allowance is read with the account's own login - its folder's,
  // or the terminal's for an account connected before accounts had folders
  // here - with one difference: nothing here ever lets macOS ask. A read it
  // would have to ask about - no permission given here yet, or the saved
  // passwords locked - is said in the row at the home, in words for a
  // computer (`KEYCHAIN_VALUE_FAILURE_THERE`), and the next read tries
  // again: with no Retry here, a refusal is never held.
  const own = createOwnAccounts({
    paths: { accountsDir },
    ...(options.clientVersion ? { clientVersion: options.clientVersion } : {}),
    ...(options.antigravity ? { antigravity: options.antigravity } : {}),
    store: {
      pi,
      backends: [claude, kiro],
      packaged: options.packaged ?? false,
      claudeConfigDir: claudeDir,
      ...(options.claudeList ? { claudeList: options.claudeList } : {}),
      http: options.http,
      rail: "home",
      ...(options.signOutCodex ? { signOutCodex: options.signOutCodex } : {}),
      ...(options.onModels ? { onSettled: options.onModels } : {}),
      ...(options.log ? { log: options.log } : {}),
    },
    claude: { access: () => claude.access(), keychain, mayAsk: false },
    now,
  });
  const {
    vault,
    served,
    refreshCatalogs,
    readAccount,
    readStale,
    health,
    allowance: sensor,
    antigravity,
  } = own;
  const providers = () => providerViewsOf(vault, base, [claude, kiro, antigravity.backend]);
  const pushed = new PushedQuotaStore();
  // What sessions here said of each account's windows, laid over every
  // reading here as the home lays its own (`OwnAllowance.pushedWords`), so
  // the reading the home hears already holds a refusal, extra usage and
  // the Keep going switch.
  const words = sensor.pushedWords(pushed);
  const fetch = sensor.reading(
    sensor.sensor({
      http: options.http ?? createQuotaHttp(),
      overlay: words.overlay,
      refusalEnded: words.refusalEnded,
      pushed: (at) =>
        pushedProviderViews(
          vault.list(ANTIGRAVITY_PROVIDER_ID).flatMap((account) => {
            const entry = quotaEntryForPiProvider(account.providerId);
            return entry
              ? [
                  {
                    accountId: account.id,
                    accountLabel: account.label,
                    quotaId: entry.quotaId,
                    providerLabel: entry.label,
                  },
                ]
              : [];
          }),
          (id) => pushed.windowsFor(id),
          at,
        ),
    }),
  );
  let latest: QuotaSnapshotView | null = null;
  // Keep going on credits (docs/quota.md), saved on this computer's own
  // accounts: laid over each reading as the home lays its own, so the home
  // routes a spent account here on credits while the switch serves.
  const stamped = (): QuotaSnapshotView | null =>
    latest && stampSnapshot(latest, (accountId) => vault.servesOnCredits(accountId));
  let reading: Promise<QuotaSnapshotView | null> | undefined;
  const readAllowance = (reason: string): Promise<QuotaSnapshotView | null> => {
    // Each account's own model list is read here when it is first seen and
    // once a day after its last try, whether that try succeeded or failed;
    // the home reads its own on its catalog pass (docs/model-lists.md,
    // "Where served comes from").
    void readStale(MODEL_LISTS_EVERY_MS);
    reading ??= fetch(reason)
      .then(({ snapshot }) => {
        latest = mergeStaleProviders(snapshot, latest ?? undefined, now());
        // Credits that answer again (a top-up) end a refusal held here; the
        // home says the feed's lines from the rows it hears.
        sensor.noteCredits(latest);
        const view = stamped() ?? latest;
        options.onAllowance(view);
        return view;
      })
      .catch((error: unknown) => {
        options.log?.(`the allowance could not be read: ${messageOf(error)}`);
        return stamped();
      })
      .finally(() => {
        reading = undefined;
      });
    return reading;
  };

  // A custom connection's allowance reader, as the home's own
  // (docs/custom-api.md, "An allowance reader"): a Save that changes it reads
  // afresh without the last reader's windows, and a turn its hub refused
  // with a 429 asks it at once.
  vault.onAllowanceReaderChange((accountId) => {
    sensor.forget(accountId);
    if (latest)
      latest = {
        ...latest,
        providers: latest.providers.filter((row) => row.accountId !== accountId),
      };
    void readAllowance("account-changed");
  });
  vault.onCustomLimitRefused((accountId) => {
    void sensor.limitRefused(accountId, stamped).then(() => readAllowance("pushed"));
  });

  const noteCutOff: ComputerAccounts["noteCutOff"] = (id, cutOff) =>
    sensor.noteCutOff(
      id,
      cutOff,
      stamped(),
      words.refusal(() => void readAllowance("pushed")),
    );
  antigravity.connect(
    vault,
    pushed,
    {
      latest: () => stamped() ?? undefined,
      refresh: async (reason) => (await readAllowance(reason)) ?? undefined,
    },
    noteCutOff,
    { served, accountsDir },
  );
  // A move is news to the home, which raises its one card about it.
  void antigravity.settled().then((settled) => {
    if (settled) options.onModels?.();
  });
  const readAntigravity = async (reason: string) => {
    if (reason !== "pushed") {
      void antigravity.checkOffers({ staleOnly: true });
      if (reason === "sign-in" || reason === "demand") await antigravity.press();
    }
    return readAllowance(reason);
  };
  let timers: NodeJS.Timeout[] = [];
  if (options.clock !== false) {
    timers = [
      setInterval(() => void readAntigravity("interval"), ALLOWANCE_EVERY_MS),
      setInterval(() => void health.tick().catch(() => undefined), 60_000),
      // As the home's own: a model published since reaches these lists too.
      setInterval(() => void refreshCatalogs(), CATALOG_REFRESH_EVERY_MS),
    ];
    for (const timer of timers) timer.unref();
  }
  await vault.warm().catch(() => undefined);
  if (vault.list().length > 0) void readAntigravity("startup");
  return {
    vault,
    antigravitySessions: antigravity.sessions(options.clientVersion ?? "0.0.0", served),
    antigravityMoved: () => antigravity.moved(),
    readModels: readAccount,
    setKeepGoingOnCredits: (accountId, on) =>
      sensor.setKeepGoingOnCredits(accountId, on, stamped()),
    noteCutOff,
    recordClaudeRateLimit: (accountId, reading) =>
      words.rateLimit(accountId, reading, () => void readAllowance("pushed")),
    limitRefused: async (accountId) => {
      await sensor.limitRefused(accountId, stamped);
      await readAllowance("pushed");
    },
    checkReader: (command) => sensor.checkReader(command),
    refusedForLimit: () => sensor.refusedForLimit(),
    setAllowanceReader: (accountId, command) => {
      vault.setAllowanceReader(accountId, command);
      sensor.forget(accountId);
      // As the home's: this account's reader runs at once and nothing
      // prompts; every other reading is taken as on an ordinary tick.
      void readAllowance("account-changed");
    },
    ...servedLists(served),
    providers,
    allowance: stamped,
    readAllowance: readAntigravity,
    close: () => {
      for (const timer of timers) clearInterval(timer);
      timers = [];
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
