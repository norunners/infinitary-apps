import type { AllowanceReaderCheck, AllowanceReaderOffers } from "@shared/allowanceReader";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import { type AccountBudget, type BudgetPeriod, budgetCounts, budgetPeriod } from "@shared/budget";
import { takesBudget } from "@shared/budgetProviders";
import { CLAUDE_ACCESS_REASON } from "@shared/claudeAccess";
import { isCustomApiProvider } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import {
  BEDROCK_PROFILE_UNAVAILABLE,
  BEDROCK_PROVIDER_ID,
  BEDROCK_SIGN_IN,
  CLAUDE_PROVIDER_ID,
  catalogEntry,
} from "@shared/providers";
import {
  type AccountSpend,
  BEDROCK_BILLED,
  type QuotaProviderView,
  type QuotaSnapshotView,
} from "@shared/quota";
import { claudeFolderOf, type OwnAccounts } from "../accounts/ownAccounts";
import { ANTIGRAVITY_MODELS } from "../antigravity/antigravityModels";
import type { ClaudeRateLimit } from "../claude/claudeEvents";
import { CLAUDE_MODELS } from "../claude/claudeModels";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import type { StepRunner } from "../freeze/passSteps";
import type { AccountVault } from "../pi/accountVault";
import type { PiAuthService } from "../pi/piAuth";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { StandIns } from "../standIns";
import type { AppDatabase } from "../storage/db";
import { UsageStore } from "../storage/usageStore";
import { type QuotaCatalogModel, quotaEntryForPiProvider } from "./auth";
import { type BudgetAccount, type BudgetCopy, budgetRow } from "./budgetRows";
import {
  buildModelsCatalog,
  effectiveFromProvider,
  heldReadingNote,
  limitingResetOf,
} from "./catalog";
import { stampSnapshot, stampSwitch } from "./creditsSwitch";
import { createFixtureRefresh } from "./fixture";
import { createQuotaHttp } from "./http";
import {
  PushedQuotaStore,
  pushedCredits,
  pushedProviderViews,
  withPushedCredits,
  withRejectedReadings,
} from "./pushedQuota";
import { type QuotaRefresh, QuotaService } from "./quotaService";

/**
 * The home's allowance wiring (docs/quota.md): the sensor that reads each
 * enabled account's allowance from that account's own store (broker phase
 * 2), the readings a session pushes, the cut-offs a session observes, and
 * the catalog routing walks. Unknown is never zero, and only a refused
 * refresh token or a 401 that survived a real renewal says sign in again.
 */
export type HomeQuota = {
  quota: QuotaService;
  /** Plan-window readings a session pushed, and the refusals among them. */
  pushed: PushedQuotaStore;
  /** Every model the quota catalog carries: provider-wide, served-aware. */
  catalogModels: () => QuotaCatalogModel[];
  /**
   * A plan-window reading a Claude client pushed - a crewmate's, the
   * classifier's or the seat's - recorded for the account's quota.
   */
  recordClaudeRateLimit: (accountId: string, reading: ClaudeRateLimit) => void;
  /** A typed cut-off a session observed, recorded on its account (`recordCutOff`). */
  noteCutOff: (accountId: string, cutOff: CutOff) => void;
  /**
   * A Claude Code access turn failed with a 429 and no typed cut-off, or a
   * custom connection's gateway answered one with a 429 its transport
   * translated: the account's allowance reader, if it has one, is asked at once
   * (`OwnAllowance.limitRefused`).
   */
  limitRefused: (accountId: string) => void;
  /**
   * Settings' Save or Remove of an allowance reader on one of this
   * computer's own accounts (docs/quota.md, "An allowance reader"): saved
   * on its registry row, and the allowance read with it at once.
   */
  setAllowanceReader: (accountId: string, command: string | null) => Promise<void>;
  /**
   * Settings' Save or Remove of a spending budget on one of the home's own
   * pay-per-use accounts (docs/quota.md, "A spending budget"): saved on its
   * registry row, and the allowance read with it at once.
   */
  setBudget: (accountId: string, budget: AccountBudget | null) => Promise<void>;
  /**
   * The budget row the last snapshot carries for one of the home's own
   * accounts, which its copies on computers that run work are routed by
   * (`withBudgetRows`).
   */
  budgetRowOf: (accountId: string) => QuotaProviderView | undefined;
  /** Check now: runs a command once here, saving nothing (`OwnAllowance.checkReader`). */
  checkReader: (command: string) => Promise<AllowanceReaderCheck>;
  /**
   * A custom connection's Save changed or removed its allowance reader
   * (docs/custom-api.md, "An allowance reader"): its last reading and row
   * are forgotten, and the allowance read at once.
   */
  readerChanged: (accountId: string) => void;
  /** The first mate's one-line allowance digest (`quotaContextLine`). */
  contextLine: () => string;
  /**
   * A changed login (the machine's Claude login switched, say): what the old
   * login was refused or read is not this account's any more, so its saved
   * refusals and last reading go and a new reading is taken now
   * (docs/quota.md "A changed login").
   */
  forgetLogin: (accountId: string) => void;
  /**
   * Keep going on credits (docs/quota.md): what a new snapshot changed for
   * an account that keeps going - its feed lines, said once - and a spent
   * allowance held after a refusal ends once credits answer again.
   */
  noteCredits: (snapshot: QuotaSnapshotView) => string[];
};

/**
 * The Claude Code config folder this Claude account's login lives in, or
 * nothing for another provider: its own folder, or the terminal's
 * `~/.claude` for an account connected before accounts had folders.
 * Locations only - never a credential. Not the vault account directory,
 * which is bookkeeping only.
 */
export function claudeStoreDirOf(vault: AccountVault, accountId: string): string | undefined {
  return claudeFolderOf(vault, accountId, defaultClaudeConfigDir);
}

/**
 * Every folder Claude sessions live in: the Terminal's, and each Claude
 * account's own (docs/claude-client.md, "Each Claude account's own folder").
 */
export function claudeLoginFoldersOf(vault: AccountVault): string[] {
  return [
    ...new Set([
      defaultClaudeConfigDir(),
      ...vault
        .list(CLAUDE_PROVIDER_ID)
        .flatMap((account) => claudeStoreDirOf(vault, account.id) ?? []),
    ]),
  ];
}

export function startHomeQuota(options: {
  standIns: Pick<StandIns, "quotaFixtureDir" | "quotaEndpoints">;
  db: AppDatabase;
  /** This computer's own sign-ins (`createOwnAccounts`), as every computer builds them. */
  own: Pick<OwnAccounts, "vault" | "served" | "allowance">;
  auth: PiAuthService;
  /** Each new snapshot, once read. */
  broadcast: (snapshot: QuotaSnapshotView) => void;
  /** The first mate's allowance reader offers, as the home keeps them (`SettingsStore.allowanceReaderOffers`). */
  allowanceReaderOffers?: () => AllowanceReaderOffers;
  /** Times what each reading sets off on landing, for the freeze recorder. */
  step?: StepRunner;
  /**
   * The copies of the home's custom connections on computers that run work,
   * whose turns the home books under their own ids there and counts against
   * the home connection's one budget.
   */
  copies?: () => readonly BudgetCopy[];
}): HomeQuota {
  const { db, own, auth } = options;
  // When each account on Claude Code access or a custom connection was last
  // refused for its limit here, for the first mate's allowance line: a fact of
  // this run only.
  const limitRefusedAt = new Map<string, number>();
  const { vault, served, allowance } = own;
  const pushedQuota = new PushedQuotaStore(db);
  const usage = new UsageStore(db);
  // The row carries the switch only while the provider has not refused the
  // account, so a refusal moves work to another account.
  const keepsGoing = (accountId: string) => vault.servesOnCredits(accountId);
  /**
   * The quota catalog's rows for a client-served provider: the shipped list
   * plus whatever a successful read added, named as the shipped list names
   * them where it does. The catalog is provider-wide on purpose - it is
   * what routing walks, so every served id must have a row.
   */
  const servedCatalogModels = (
    providerId: string,
    shipped: ReadonlyArray<{ id: string; name: string }>,
  ): { provider: string; id: string; name: string }[] => {
    const byId = new Map(shipped.map((model) => [model.id, model.name]));
    for (const account of vault.list()) {
      if (account.providerId !== providerId || !account.enabled) continue;
      for (const model of served.read(account.id)?.models ?? []) {
        if (!byId.has(model.id)) byId.set(model.id, model.name ?? model.id);
      }
    }
    return [...byId.entries()].map(([id, name]) => ({ provider: providerId, id, name }));
  };
  // A custom connection with an allowance reader reads its allowance there
  // (docs/custom-api.md, "An allowance reader"), and a reader wins over a
  // budget; any other with a spending budget is read from the usage ledger
  // (docs/quota.md, "A spending budget").
  const budgetAccounts = (): BudgetAccount[] => {
    const budgeted = vault.list().flatMap((account) => {
      const budget = account.enabled ? vault.budget(account.id) : undefined;
      if (!budget || !takesBudget(account.providerId)) return [];
      if (
        isCustomApiProvider(account.providerId) &&
        vault.allowanceReader(account.id) !== undefined
      )
        return [];
      return [{ account, budget }];
    });
    if (budgeted.length === 0) return [];
    const copies = options.copies?.() ?? [];
    const views = budgeted.some(({ account }) => isCustomApiProvider(account.providerId))
      ? vault.customViews()
      : [];
    return budgeted.map(({ account, budget }) => {
      const view = views.find((entry) => entry.accountId === account.id);
      return {
        accountId: account.id,
        providerId: account.providerId,
        providerLabel: isCustomApiProvider(account.providerId)
          ? account.label
          : (catalogEntry(account.providerId)?.name ?? account.providerId),
        label: account.label,
        budget,
        copies: copies.filter((copy) => copy.home === account.id).map((copy) => copy.accountId),
        ...(view && budgetCounts(view.models) === "free" ? { allFree: true } : {}),
      };
    });
  };
  /**
   * Each budget's row at `now`, read from the usage ledger once per period
   * asked. A budget at nothing left holds its account until the period's
   * end; any other reading ends a hold a lower one set (`noteReading`).
   */
  const budgetRows = (now: number): Map<string, QuotaProviderView> => {
    const spend = new Map<BudgetPeriod, AccountSpend[]>();
    const spendFor = (period: BudgetPeriod) => {
      let rows = spend.get(period);
      if (!rows) {
        // A month budget's period starts where `monthlySpend`'s month does, so
        // it takes that read, which adds only the records written since the last.
        rows =
          period === "month"
            ? usage.monthlySpend(now)
            : usage.spendBetween(budgetPeriod(period, now).start, now);
        spend.set(period, rows);
      }
      return rows;
    };
    const rows = new Map<string, QuotaProviderView>();
    for (const account of budgetAccounts()) {
      const row = budgetRow(account, spendFor, now);
      if (!row) continue;
      rows.set(account.accountId, row);
      const window = row.windows[0];
      const left = window?.percentRemaining;
      if (left === undefined) continue;
      if (left <= 0 && window?.resetsAtMs !== undefined)
        vault.noteCutOff(
          account.accountId,
          { class: "no_headroom", resetsAt: window.resetsAtMs },
          { leftPercent: 0 },
        );
      else if (vault.noteReading(account.accountId, left)) endRefusedReadings(account.accountId);
    }
    return rows;
  };
  // A pay-per-use account's models join the catalog only while its
  // allowance is read - a custom connection's reader, or a budget - and
  // otherwise stay models no allowance is read for (docs/routing.md).
  const readerCustomModels = (): QuotaCatalogModel[] => {
    const read = new Set([
      ...vault
        .list()
        .filter(
          (account) =>
            account.enabled &&
            isCustomApiProvider(account.providerId) &&
            vault.allowanceReader(account.id) !== undefined,
        )
        .map((account) => account.providerId),
      ...vault
        .list()
        .filter(
          (account) =>
            account.enabled &&
            takesBudget(account.providerId) &&
            vault.budget(account.id) !== undefined,
        )
        .map((account) => account.providerId),
    ]);
    if (read.size === 0) return [];
    const byKey = new Map<string, QuotaCatalogModel>();
    for (const runtime of vault.piModelRuntimes())
      for (const model of runtime.getModels())
        if (read.has(model.provider))
          byKey.set(`${model.provider}/${model.id}`, {
            provider: model.provider,
            id: model.id,
            name: model.name,
          });
    return [...byKey.values()];
  };
  // The home knows every enabled OpenRouter and Amazon Bedrock account, so
  // the catalog measures such a provider only while each has a budget
  // reading (`buildModelsCatalog`).
  const payPerUseAccounts = (provider: string): readonly string[] | undefined =>
    takesBudget(provider) && !isCustomApiProvider(provider)
      ? vault
          .list()
          .filter((account) => account.enabled && account.providerId === provider)
          .map((account) => account.id)
      : undefined;
  const catalogModels = () => {
    const shipped = auth.catalogModels(vault.piModelRuntimes());
    const listed = new Set(shipped.map((model) => `${model.provider}/${model.id}`));
    return [
      ...shipped,
      ...servedCatalogModels(CLAUDE_PROVIDER_ID, CLAUDE_MODELS),
      ...servedCatalogModels(ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_MODELS),
      // Amazon Bedrock's models are already Pi's own catalog's.
      ...readerCustomModels().filter((model) => !listed.has(`${model.provider}/${model.id}`)),
    ];
  };
  const endRefusedReadings = (accountId: string) => {
    for (const window of pushedQuota.windowsFor(accountId)) {
      if (window.status === "rejected") {
        // Ending the refusal is not a new word from the session: whether it
        // was answering on extra usage is not carried to the new time.
        const { usingOverage: _using, ...rest } = window;
        pushedQuota.record(accountId, { ...rest, status: "allowed", at: Date.now() });
      }
    }
  };
  // Dev/e2e can point the quota sensor at fixture files instead of live APIs.
  const fixtureDir = options.standIns.quotaFixtureDir;
  const quotaRefresh: QuotaRefresh = fixtureDir
    ? createFixtureRefresh(fixtureDir)
    : allowance.sensor({
        http: createQuotaHttp(),
        // Dev/e2e only, exactly like the fixture seam above: a packaged app
        // never reads it, so the real endpoints cannot be redirected in a
        // build anyone runs.
        ...(options.standIns.quotaEndpoints ? { endpoints: options.standIns.quotaEndpoints } : {}),
        models: () => catalogModels(),
        payPerUseAccounts,
        // A session's refusal is a zero window until its reset, even on a
        // sensed row: the vendor said no, and the sensor lags behind it.
        refusalEnded: endRefusedReadings,
        overlay: (view, now) => {
          if (!view.accountId) return view;
          const readings = pushedQuota.windowsFor(view.accountId);
          return stampSwitch(
            withPushedCredits(withRejectedReadings(view, readings, now), readings, now),
            keepsGoing,
          );
        },
        // Session-pushed readings still merge for any provider the HTTP
        // sensor does not cover.
        pushed: (now) => {
          const budgets = budgetRows(now);
          return [
            ...vault
              .list()
              .filter((account) => account.providerId === BEDROCK_PROVIDER_ID)
              .map((account): QuotaProviderView => {
                const signedOut = vault.cutOff(account.id)?.class === "signed_out";
                const profileUnavailable =
                  !signedOut && vault.bedrockProfileUnavailable(account.id);
                const budget =
                  signedOut || profileUnavailable ? undefined : budgets.get(account.id);
                if (budget) return { ...budget, detail: BEDROCK_BILLED };
                return {
                  provider: BEDROCK_PROVIDER_ID,
                  label: "Amazon Bedrock",
                  accountId: account.id,
                  accountLabel: account.label,
                  status: signedOut
                    ? ("auth_required" as const)
                    : profileUnavailable
                      ? ("unavailable" as const)
                      : ("not_measured" as const),
                  stale: false,
                  windows: [],
                  ...(signedOut
                    ? { reason: "vendor_rejected" }
                    : profileUnavailable
                      ? { reason: BEDROCK_PROFILE_UNAVAILABLE }
                      : {}),
                  detail: profileUnavailable
                    ? `${BEDROCK_SIGN_IN.unavailable} ${BEDROCK_BILLED}`
                    : BEDROCK_BILLED,
                };
              }),
            ...pushedProviderViews(
              vault.list().flatMap((account) => {
                const entry = quotaEntryForPiProvider(account.providerId);
                if (!entry || entry.sensed) return [];
                return [
                  {
                    accountId: account.id,
                    accountLabel: account.label,
                    quotaId: entry.quotaId,
                    providerLabel: entry.label,
                  },
                ];
              }),
              (accountId) => pushedQuota.windowsFor(accountId),
              now,
            ),
            ...[...budgets.values()].filter((row) => row.provider !== BEDROCK_PROVIDER_ID),
          ];
        },
      });
  const quota = new QuotaService({
    refresh: allowance.reading(quotaRefresh),
    db,
    // The fixture seam (dev/e2e) supplies its own catalog; only the real
    // fetcher's catalog is rebuilt when a read lands.
    ...(fixtureDir
      ? {}
      : {
          catalogFor: (snapshot: QuotaSnapshotView) =>
            buildModelsCatalog(
              catalogModels(),
              snapshot.providers,
              snapshot.generatedAt,
              undefined,
              payPerUseAccounts,
            ),
        }),
    // Every turn's usage is booked here, a computer's placed turns included,
    // so each pay-per-use row reads its month from this ledger alone.
    stamp: (snapshot) => ({
      ...stampSnapshot(snapshot, keepsGoing),
      spend: usage.monthlySpend(Date.now()),
    }),
    broadcast: options.broadcast,
    ...(options.step ? { step: options.step } : {}),
  });
  // The captain's Try again on a spent allowance ends the vault's hold and
  // the refused readings laid over its meter together, so the seat, the crew
  // and the meter never read two answers. Every other way a hold ends keeps
  // its own way with the readings: a reset ends them at their own reset, a
  // reading with more left ends them, credits serve past them, and another
  // login forgets them.
  const spentHeld = new Set(
    vault
      .list()
      .filter((account) => vault.cutOff(account.id)?.class === "no_headroom")
      .map((account) => account.id),
  );
  vault.onCutOffChange((accountId) => {
    if (vault.cutOff(accountId)?.class === "no_headroom") {
      spentHeld.add(accountId);
      return;
    }
    if (!spentHeld.delete(accountId) || !vault.goesByAnswers(accountId)) return;
    endRefusedReadings(accountId);
    void quota.refresh("pushed");
  });
  return {
    quota,
    pushed: pushedQuota,
    catalogModels,
    recordClaudeRateLimit: (accountId, pushed) => {
      if (!pushed.windowId) return;
      // The client reports a model that needs usage credits as `rejected`
      // against a plan window the API said still allows: the refusal is the
      // model's (held on it, `noteCutOff`), and the window is not laid at 0%.
      const reading: ClaudeRateLimit =
        pushed.errorCode === "credits_required" && pushed.status === "rejected"
          ? { ...pushed, status: "allowed" }
          : pushed;
      const windowId = pushed.windowId;
      const now = Date.now();
      const before = pushedQuota.windowsFor(accountId);
      const refusedBefore = before.some(
        (window) => window.windowId === windowId && window.status === "rejected",
      );
      const creditsBefore = pushedCredits(before, now)?.credits;
      pushedQuota.record(accountId, {
        windowId,
        status: reading.status,
        ...(reading.utilization !== undefined ? { utilization: reading.utilization } : {}),
        ...(reading.resetsAt !== undefined ? { resetsAt: reading.resetsAt } : {}),
        ...(reading.overageStatus !== undefined ? { overageStatus: reading.overageStatus } : {}),
        ...(reading.overageDisabledReason !== undefined
          ? { overageReason: reading.overageDisabledReason }
          : {}),
        ...(reading.usingOverage !== undefined ? { usingOverage: reading.usingOverage } : {}),
        at: now,
      });
      const creditsAfter = pushedCredits(pushedQuota.windowsFor(accountId), now)?.credits;
      // A window that just said no, or just stopped saying it, moves the
      // account's headroom now rather than at the next sensor pass; so does
      // a change in what extra usage can do.
      if (
        (reading.status === "rejected") !== refusedBefore ||
        creditsBefore?.state !== creditsAfter?.state ||
        Boolean(creditsBefore?.inUse) !== Boolean(creditsAfter?.inUse)
      )
        void quota.refresh("pushed");
    },
    noteCutOff: (accountId, cutOff) =>
      allowance.noteCutOff(accountId, cutOff, quota.latest(), {
        refuse: (id, refused) =>
          pushedQuota.record(id, {
            windowId: refused.windowId,
            status: "rejected",
            resetsAt: refused.resetsAt,
            at: refused.at,
          }),
        refresh: () => void quota.refresh("pushed"),
      }),
    limitRefused: (accountId) => {
      limitRefusedAt.set(accountId, Date.now());
      void allowance.limitRefused(accountId, () => quota.latest(), {
        refuse: () => {},
        refresh: () => void quota.refresh("pushed"),
      });
    },
    setAllowanceReader: async (accountId, command) => {
      vault.setAllowanceReader(accountId, command ?? undefined);
      allowance.forget(accountId);
      // Forced but prompting nothing: this account's reader, whose last
      // reading was just forgotten, runs at once; every other reading is
      // taken as on an ordinary tick.
      await quota.refresh("account-changed");
    },
    setBudget: async (accountId, budget) => {
      const providerId = vault.get(accountId)?.providerId;
      // A budget counts only priced replies: a custom connection needs a
      // price or Free on each model, and one all Free has nothing to count.
      if (budget && providerId && isCustomApiProvider(providerId)) {
        const view = vault.customViews().find((entry) => entry.accountId === accountId);
        const counts = view ? budgetCounts(view.models) : "counts";
        if (counts === "unpriced")
          throw new Error(
            m.settingsBudgetNeedsPrices({
              models: (view?.models ?? [])
                .filter((model) => model.unpriced)
                .map((model) => model.name ?? model.id)
                .join(", "),
            }),
          );
        if (counts === "free") throw new Error(m.settingsBudgetAllFree());
      }
      vault.setBudget(accountId, budget ?? undefined);
      quota.forgetAccount(accountId);
      await quota.refresh("account-changed");
    },
    budgetRowOf: (accountId) =>
      quota
        .latest()
        ?.providers.find((row) => row.accountId === accountId && row.budget !== undefined),
    checkReader: (command) => allowance.checkReader(command),
    readerChanged: (accountId) => {
      allowance.forget(accountId);
      quota.forgetAccount(accountId);
      void quota.refresh("account-changed");
    },
    noteCredits: (snapshot) => {
      const { lines, ended } = allowance.noteCredits(snapshot);
      // A hold that ended lets the switch serve again now.
      if (ended.length > 0) quota.restamp();
      return lines;
    },
    contextLine: () =>
      quotaContextLine(quota.latest(), {
        offers: options.allowanceReaderOffers?.() ?? {},
        limitRefusedAt: (accountId) => limitRefusedAt.get(accountId),
        customTokenConnections: customTokenConnectionsWithoutReader(vault),
      }),
    forgetLogin: (accountId) => {
      pushedQuota.forget(accountId);
      allowance.forget(accountId);
      quota.forgetAccount(accountId);
      void quota.refresh("account-changed");
    },
  };
}

/**
 * When the first mate offers an account's allowance reader, on the line that
 * shows the account: a refusal turn reaches the first mate as a bare report
 * that opens no app_state, so the catalog line alone would go unread there.
 */
// i18n-exempt: the first mate's context, read by its model, never shown as is.
export const READER_OFFER_WHEN =
  "offer a reader for it once, on a card, when this line shows it refused for its limit or the captain asks about limits, allowance or routing; once its reader offer is offered, started or declined, offer again only when the captain asks for a reader, with no button or draft inviting the ask; app_state with area intelligence lists the allowance-reader-offer action, whose line says how to offer and keep it";

/** A saved custom connection with a token command and no allowance reader. */
export type CustomTokenConnection = {
  accountId: string;
  providerId: string;
  label: string;
};

/**
 * Enabled custom connections on this computer that connect with a token
 * command and have no allowance reader yet: what `quotaContextLine` lists
 * beside Claude Code access so the first mate can offer a reader
 * (docs/quota.md, "Offering a reader").
 */
export function customTokenConnectionsWithoutReader(
  vault: Pick<AccountVault, "list" | "customViews">,
): CustomTokenConnection[] {
  const byId = new Map(
    vault
      .list()
      .filter((account) => account.enabled && isCustomApiProvider(account.providerId))
      .map((account) => [account.id, account]),
  );
  if (byId.size === 0) return [];
  let views: ReturnType<AccountVault["customViews"]>;
  try {
    views = vault.customViews();
  } catch {
    return [];
  }
  return views.flatMap((view) => {
    if (!view.accountId || !view.enabled || !view.tokenCommand || view.allowanceReader) return [];
    const account = byId.get(view.accountId);
    if (!account) return [];
    return [{ accountId: account.id, providerId: account.providerId, label: account.label }];
  });
}

/** What the allowance line adds for an account with no allowance reader. */
export type ReaderFacts = {
  offers: AllowanceReaderOffers;
  limitRefusedAt: (accountId: string) => number | undefined;
  /** Enabled custom connections on the home with a token command and no allowance reader. */
  customTokenConnections?: readonly CustomTokenConnection[];
};

/**
 * A compact one-line quota digest for the Firstmate context block: each
 * account's EFFECTIVE remaining (min across its bounding windows - never an
 * arbitrary window) plus its spend priority when measurable (higher =
 * paid allowance on track to expire unused). Each account on Claude Code
 * access or a custom connection with a token command and no allowance reader
 * follows, by its id, with its last limit refusal here and the first mate's
 * allowance reader offer (docs/quota.md, "Offering a reader"): typed facts,
 * and when to offer is the first mate's judgment.
 */
export function quotaContextLine(
  snapshot: QuotaSnapshotView | undefined,
  readers?: ReaderFacts,
  zone?: string,
): string {
  const now = Date.now();
  const providers = snapshot?.providers ?? [];
  const parts = providers
    .filter((provider) => provider.status === "ok")
    .flatMap((provider) => {
      const effective = effectiveFromProvider(provider, now);
      if (typeof effective.effectivePercentRemaining !== "number") return [];
      const subject = provider.accountLabel
        ? `${provider.provider}/${provider.accountLabel}`
        : provider.provider;
      const priority =
        typeof effective.spendPriority === "number"
          ? ` (spend priority ${effective.spendPriority.toFixed(2)})`
          : "";
      const credits = effective.onCredits ? " (keeps going on credits)" : "";
      const held =
        effective.heldReadingAt !== undefined
          ? ` (${heldReadingNote(effective.heldReadingAt, now)})`
          : "";
      const resetAt =
        effective.effectivePercentRemaining <= 0 ? limitingResetOf(provider, now) : undefined;
      const reset =
        resetAt === undefined ? "" : ` (resets ${formatServedLocalTime(resetAt, zone)})`;
      return [
        `${subject} ${Math.round(effective.effectivePercentRemaining)}%${priority}${credits}${held}${reset}`,
      ];
    });
  const formatUnread = (subject: string, id: string, detail: string) => {
    const refused = readers?.limitRefusedAt(id);
    const offer = readers?.offers[id];
    // i18n-exempt: the first mate's context, read by its model, never shown as is.
    return [
      `${subject} not measured (account ${id}: ${detail}`,
      // A time, never an age, so the line changes with the fact and not the clock.
      refused !== undefined ? `, refused for its limit at ${new Date(refused).toISOString()}` : "",
      `, reader offer ${offer ? offer.state : "none"}; ${READER_OFFER_WHEN})`,
    ].join("");
  };
  const unreadClaude = providers
    .filter(
      (provider) =>
        provider.status === "not_measured" &&
        provider.reason === CLAUDE_ACCESS_REASON &&
        provider.accountId !== undefined,
    )
    .map((provider) => {
      const id = provider.accountId as string;
      const subject = provider.accountLabel
        ? `${provider.provider}/${provider.accountLabel}`
        : provider.provider;
      // i18n-exempt: the first mate's context, read by its model, never shown as is.
      return formatUnread(subject, id, "Claude Code access with no allowance reader");
    });
  const unreadCustom = (readers?.customTokenConnections ?? []).map((connection) => {
    const subject = connection.label
      ? `${connection.providerId}/${connection.label}`
      : connection.providerId;
    return formatUnread(
      subject,
      connection.accountId,
      // i18n-exempt: the first mate's context, read by its model, never shown as is.
      "custom connection with a token command and no allowance reader",
    );
  });
  const all = [...parts, ...unreadClaude, ...unreadCustom];
  return all.length > 0 ? all.join("; ") : "unknown";
}
