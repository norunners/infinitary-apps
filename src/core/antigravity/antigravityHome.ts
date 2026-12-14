import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import type { ModelCheckOutcome } from "@shared/modelCheck";
import type { QuotaSnapshotView } from "@shared/quota";
import type { AntigravityMoved } from "@shared/signIns";
import type { ServedModels } from "../models/servedModels";
import type { AccountVault } from "../pi/accountVault";
import type { PushedQuotaStore } from "../quota/pushedQuota";
import type { QuotaService } from "../quota/quotaService";
import type { SessionFactory } from "../session/session";
import type { OfferedModel } from "./acpReading";
import { type AgyProgram, AntigravityAuthBackend, type OfferCheck } from "./antigravityAuth";
import { ANTIGRAVITY_READ_HOME } from "./antigravityFolder";
import { AntigravityOffers } from "./antigravityModels";
import type { AgyLaunch, AntigravitySessionDeps } from "./antigravitySession";
import {
  type AntigravityAccount,
  AntigravityAllowance,
  antigravityAccounts,
  type UsageRead,
} from "./antigravityUsage";
import { type AntigravitySettled, settleAntigravityAccounts } from "./oneAccount";
import { createAntigravitySessionFactory } from "./session";

/**
 * How long an account's offers stay fresh enough that opening Subscriptions
 * checks them no sooner (INF-8664's approved plan, part 1).
 */
export const OFFERS_FRESH_MS = 10 * 60_000;

/**
 * This computer's Google AI plan through the installed Antigravity
 * (docs/antigravity-client.md): the program signs in and holds the sign-in
 * (`backend`), its sessions name the models it offers (`offers`, kept for
 * the served list), and its allowance is read every five minutes while
 * work runs and on the person's press (`sessions`, `press`, `opened`; "The
 * allowance"). `connect` wires the allowance once the quota service exists.
 * The background offer check (`checkOffers`) asks the program what it
 * offers the active account with no conversation ("The model list").
 */
export class AntigravityHome {
  readonly offers: AntigravityOffers;
  /** A sign-in check that opened a session hands over its models, as a session does. */
  readonly backend: AntigravityAuthBackend;
  private allowance: AntigravityAllowance | undefined;
  private quota:
    | {
        latest: () => QuotaSnapshotView | undefined;
        refresh: Pick<QuotaService, "refresh">["refresh"];
      }
    | undefined;
  private noteCutOff: ((accountId: string, cutOff: CutOff) => void) | undefined;
  private vault:
    | Pick<
        AccountVault,
        "list" | "get" | "cutOff" | "health" | "binding" | "pinnedAccount" | "onCutOffChange"
      >
    | undefined;
  private stopCutOffWatch: (() => void) | undefined;
  private served: Pick<ServedModels, "refresh"> | undefined;
  /** The vault's folder of account folders, each account's at `<provider>/<account id>`. */
  private accountsDir: string | undefined;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  /** When each account's last background check started, forgotten when the account signs in. */
  private readonly checkedAt = new Map<string, number>();
  /** The last failure logged for each account, so a failure logs once until its reason changes. */
  private readonly loggedFailure = new Map<string, string>();
  /** The pass of background checks running now; a trigger meanwhile joins it. */
  private checks: Promise<void> | undefined;
  /** This start's move onto one account (`settleAntigravityAccounts`), begun in `connect`. */
  private settling: Promise<AntigravitySettled | undefined> = Promise.resolve(undefined);
  /** What that move did, once it ended with something moved. */
  private movedNow: AntigravityMoved | undefined;

  /**
   * Stand-ins for the program a test plays: its conversations, its usage
   * report, the program the sign-in and the offer check start, and the clock.
   */
  constructor(
    private readonly standIns: {
      launch?: AgyLaunch;
      home?: AntigravitySessionDeps["home"];
      readUsage?: (account?: AntigravityAccount) => Promise<UsageRead>;
      program?: AgyProgram;
      checkTimeoutMs?: number;
      now?: () => number;
      log?: (line: string) => void;
    } = {},
    options: { clientVersion?: string } = {},
  ) {
    this.now = standIns.now ?? Date.now;
    this.log = standIns.log ?? ((line) => console.warn(`[antigravity-offers] ${line}`));
    this.offers = new AntigravityOffers(this.now);
    this.backend = new AntigravityAuthBackend({
      ...(options.clientVersion ? { clientVersion: options.clientVersion } : {}),
      ...(standIns.program ? { program: standIns.program } : {}),
      ...(standIns.checkTimeoutMs !== undefined ? { checkTimeoutMs: standIns.checkTimeoutMs } : {}),
      onOffered: (accountId, models) => {
        this.offers.note(accountId, models);
      },
      // A check that failed before the sign-in says nothing about the new one,
      // so the next opening of Settings checks again unless the sign-in's own
      // read heard the offers (#808).
      onSignedIn: (accountId) => {
        this.checkedAt.delete(accountId);
      },
    });
  }

  connect(
    vault: AccountVault,
    pushed: Pick<PushedQuotaStore, "record">,
    quota: {
      latest: () => QuotaSnapshotView | undefined;
      refresh: Pick<QuotaService, "refresh">["refresh"];
    },
    noteCutOff: (accountId: string, cutOff: CutOff) => void,
    offers: { served: Pick<ServedModels, "refresh">; accountsDir: string },
  ): void {
    this.vault = vault;
    this.served = offers.served;
    this.accountsDir = offers.accountsDir;
    // Before any allowance read or offer check below can start: those wait for it.
    this.settling = settleAntigravityAccounts(vault, offers.accountsDir).catch((caught) => {
      this.log(
        // i18n-exempt: a log line, never shown to a person
        `one-account move failed: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
      return undefined;
    });
    void this.settling.then((settled) => {
      if (settled)
        this.movedNow = { label: settled.label, removed: settled.removed, at: Date.now() };
    });
    this.quota = quota;
    this.noteCutOff = noteCutOff;
    this.allowance = new AntigravityAllowance({
      accounts: antigravityAccounts(
        () => vault.list(),
        (accountId) => vault.cutOff(accountId)?.class === "signed_out",
        (accountId) => this.folderOf(accountId),
        (accountId) =>
          join(offers.accountsDir, ANTIGRAVITY_PROVIDER_ID, accountId, ANTIGRAVITY_READ_HOME),
      ),
      activeAccountId: () => vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID),
      record: (accountId, window) => pushed.record(accountId, window),
      onReading: (accountId, windows) => {
        let lowest: number | undefined;
        for (const window of windows) {
          if (window.utilization === undefined) continue;
          const left = Math.max(0, Math.min(100, 100 * (1 - window.utilization)));
          if (lowest === undefined || left < lowest) lowest = left;
        }
        if (lowest !== undefined) vault.noteReading(accountId, lowest);
      },
      onWorkingRead: () => void quota.refresh("pushed"),
      onSignedOut: (accountId) => noteCutOff(accountId, { class: "signed_out" }),
      ...(this.standIns.readUsage ? { read: this.standIns.readUsage } : {}),
    });
    this.stopCutOffWatch?.();
    this.stopCutOffWatch = vault.onCutOffChange((accountId) => {
      if (vault.get(accountId)?.providerId !== ANTIGRAVITY_PROVIDER_ID) return;
      if (vault.cutOff(accountId)?.class === "no_headroom") {
        if (vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID) === accountId) {
          void this.allowance?.onActiveRunOut(accountId);
        }
      } else {
        this.allowance?.clearRunOut(accountId);
      }
    });
  }

  /**
   * The crewmates' session factory: a changed offer re-reads that account's
   * list, and each turn's start and end pace the allowance's working reads.
   */
  sessions(clientVersion: string, served: Pick<ServedModels, "refresh">): SessionFactory {
    return createAntigravitySessionFactory({
      clientVersion,
      accountFolder: (accountId) => this.folderOf(accountId),
      ...(this.standIns.launch ? { launch: this.standIns.launch } : {}),
      ...(this.standIns.home ? { home: this.standIns.home } : {}),
      log: (line) => console.warn(`[antigravity-session] ${line}`),
      onOffered: (accountId: string, models: readonly OfferedModel[]) => {
        if (this.offers.note(accountId, models)) void served.refresh(accountId);
      },
      onTurn: (running) => this.allowance?.onTurn(running),
      onCutOff: (accountId, cutOff) => this.noteCutOff?.(accountId, cutOff),
    });
  }

  /**
   * Recheck allowance, opening Subscriptions, or a finished sign-in: read
   * every enabled signed-in Antigravity account sequentially, active first.
   * True when at least one new reading was kept.
   */
  async press(): Promise<boolean> {
    await this.settling;
    return (await this.allowance?.onPress()) ?? false;
  }

  /**
   * What this start's move onto one Antigravity account did, once it ends
   * (`settleAntigravityAccounts`): nothing when there was nothing to move.
   */
  settled(): Promise<AntigravitySettled | undefined> {
    return this.settling;
  }

  /** What this start's move did, as the computer's sign-ins report says it; absent until it moved something. */
  moved(): AntigravityMoved | undefined {
    return this.movedNow;
  }

  /**
   * The person opened Subscriptions: read, and answer the snapshot that
   * shows it. Offers older than `OFFERS_FRESH_MS` are checked again
   * meanwhile, never awaited: a changed list reaches the open view through
   * the settled read's push.
   */
  async opened(): Promise<QuotaSnapshotView | undefined> {
    void this.checkOffers({ staleOnly: true });
    if (!(await this.press())) return this.quota?.latest();
    return this.quota?.refresh("pushed");
  }

  /**
   * Asks the program what it offers the active Antigravity account, with no
   * conversation (`AntigravityAuthBackend.checkOffers`). Inactive accounts are
   * left alone until the person presses Check for new models (`checkAccount`).
   * A paused account and one a session found signed out are left alone.
   * A changed list re-reads that account's served models; a new plan tier
   * re-reads its row. Any other answer keeps the offers in hand and logs
   * once until its reason changes. With `staleOnly`, an account whose offers
   * or last check since its last sign-in are inside `OFFERS_FRESH_MS` is
   * skipped. Never rejects.
   */
  checkOffers(options: { staleOnly?: boolean } = {}): Promise<void> {
    if (this.checks) return this.checks;
    const pass = this.runChecks(options.staleOnly === true).finally(() => {
      this.checks = undefined;
    });
    this.checks = pass;
    return pass;
  }

  /**
   * The person's Check for new models on one Antigravity account's row
   * (docs/antigravity-client.md, "The model list"): the background check,
   * run now for that account alone, answering how it ended. It waits for a
   * pass already running, so one account is still checked at a time. A
   * paused account, one that is gone and one a session found signed out
   * are left alone, as a pass leaves them. Never rejects.
   */
  async checkAccount(accountId: string): Promise<ModelCheckOutcome> {
    await this.settling;
    while (this.checks) await this.checks;
    let outcome: ModelCheckOutcome = "none";
    const pass = this.checkOne(accountId)
      .then((checked) => {
        outcome = checkOutcome(checked);
      })
      .finally(() => {
        this.checks = undefined;
      });
    this.checks = pass;
    await pass;
    return outcome;
  }

  /**
   * Check for new models on any account's row: an Antigravity account's list
   * is what its program offers, so its check is the offer check above; every
   * other account goes to `otherwise`, the account store's model-list read.
   */
  checkModels(
    accountId: string,
    otherwise: (accountId: string) => Promise<ModelCheckOutcome>,
  ): Promise<ModelCheckOutcome> {
    return this.vault?.get(accountId)?.providerId === ANTIGRAVITY_PROVIDER_ID
      ? this.checkAccount(accountId)
      : otherwise(accountId);
  }

  private async runChecks(staleOnly: boolean): Promise<void> {
    await this.settling;
    const activeId = this.vault?.pinnedAccount(ANTIGRAVITY_PROVIDER_ID);
    if (!activeId) return;
    if (staleOnly && this.fresh(activeId)) return;
    await this.checkOne(activeId);
  }

  /** One account's check, or `left` when the account is not one to check now. */
  private async checkOne(id: string): Promise<OfferCheck | "left"> {
    const vault = this.vault;
    const accountsDir = this.accountsDir;
    if (!vault || !accountsDir) return "left";
    // Read again before each check: an earlier one may have taken seconds.
    const account = vault.get(id);
    if (account?.providerId !== ANTIGRAVITY_PROVIDER_ID || !account.enabled) return "left";
    if (vault.cutOff(id)?.class === "signed_out") return { outcome: "failed", why: "signed-out" };
    const ref = {
      providerId: ANTIGRAVITY_PROVIDER_ID,
      accountId: id,
      dir: join(accountsDir, ANTIGRAVITY_PROVIDER_ID, id),
    };
    this.checkedAt.set(id, this.now());
    let checked: OfferCheck;
    try {
      checked = await this.backend.checkOffers(ref);
    } catch (caught) {
      this.logFailure(id, `other: ${caught instanceof Error ? caught.message : String(caught)}`);
      return { outcome: "failed", why: "other" };
    }
    if (checked.outcome === "skipped") return checked;
    if (checked.outcome === "failed") {
      this.logFailure(id, checked.why);
      return checked;
    }
    this.loggedFailure.delete(id);
    if (this.offers.note(id, checked.offered)) await this.served?.refresh(id).catch(() => {});
    if (checked.tierChanged) await vault.health(id, { refresh: true }).catch(() => {});
    return checked;
  }

  private folderOf(accountId: string): string | undefined {
    try {
      const binding = this.vault?.binding(accountId);
      return binding?.via === "antigravity-folder" ? binding.geminiDir : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Whether an account's offers, or its last check since it signed in, are
   * too recent to check again on opening.
   */
  private fresh(accountId: string): boolean {
    const last = Math.max(this.offers.heardAt(accountId) ?? 0, this.checkedAt.get(accountId) ?? 0);
    return last > 0 && this.now() - last < OFFERS_FRESH_MS;
  }

  private logFailure(accountId: string, why: string): void {
    if (this.loggedFailure.get(accountId) === why) return;
    this.loggedFailure.set(accountId, why);
    // i18n-exempt: a log line for developers
    this.log(`${accountId}: the offer check kept the offers in hand (${why})`);
  }
}

/** How an offer check reads on the row that asked for it. */
function checkOutcome(checked: OfferCheck | "left"): ModelCheckOutcome {
  if (checked === "left") return "none";
  if (checked.outcome === "opened") return "checked";
  if (checked.outcome === "skipped") return checked.why === "missing" ? "missing" : "busy";
  return checked.why === "signed-out"
    ? "signed-out"
    : checked.why === "timed-out"
      ? "timed-out"
      : "failed";
}
