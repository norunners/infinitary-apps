import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CUSTOM_API_PROVIDER_PREFIX, isCustomApiProvider } from "@shared/customApi";
import type {
  CustomFileConnection,
  CustomFileDefinition,
  CustomHomeDefinition,
} from "@shared/customApiFile";
import type { AccountRef, AccountStatus } from "../accounts/accountBackend";
import type { AccountRecord } from "./accountRecord";
import type { PiAccountBackend } from "./piAccountBackend";

/**
 * What the custom-connection owner reads of the vault it lives in: the vault
 * keeps the registry, the stores and the status and runtime reads, so each is
 * a closure over it, never a copy.
 */
export type AccountVaultCustomHost = {
  registry(): { accounts: AccountRecord[] };
  readonly accountsDir: string;
  /** Who hears a connection's allowance reader change; shared with `onAllowanceReaderChange`. */
  readonly readerListeners: ReadonlySet<(accountId: string) => void>;
  liveAccounts(): AccountRecord[];
  requireAccount(accountId: string): AccountRecord;
  refFor(account: AccountRecord): AccountRef;
  saveRegistry(): void;
  status(accountId: string, options?: { refresh?: boolean }): Promise<AccountStatus>;
  runtimeFor(accountId: string): Promise<unknown>;
  removeStoreDir(providerId: string, accountId: string): void;
  holdSeat(accountId: string): Promise<() => void> | undefined;
};

/**
 * The AccountVault's custom-connection saves and file-followed checks: one
 * owner for the three maps a connection file's edits queue their checks in.
 * Every other custom call stays a one-line pass-through on the vault.
 */
export class AccountVaultCustom {
  /** Each connection's checks a connection file edit asked for, in order. */
  private readonly fileChecks = new Map<string, Promise<void>>();
  /** The models file edits cost a check, kept until a check of them runs to its end. */
  private readonly fileChecksOwed = new Map<string, Set<string>>();
  /** What the first mate's computer last sent, on a computer that runs work (`applyCustomHome`). */
  private homeDefinitions: CustomHomeDefinition[] | undefined;

  constructor(
    private readonly custom: PiAccountBackend["custom"],
    private readonly host: AccountVaultCustomHost,
  ) {}

  /**
   * A saved connection's one fresh check (`CustomApiAccountOwner.recheck`).
   * Warm-up skipped the runtime while its checks did not count, so the
   * connection that comes back fully checked gets it here, as a checked
   * replacement does, and its models are offered again.
   */
  async customRecheck(accountId: string, only?: readonly string[]) {
    const account = this.host.requireAccount(accountId);
    if (!isCustomApiProvider(account.providerId))
      throw new Error("Only a custom connection has saved checks.");
    const view = await this.custom.recheck(accountId, only);
    if (account.enabled && this.custom.checked(accountId)) await this.host.runtimeFor(accountId);
    return { ...view, label: account.label };
  }
  /**
   * The connection file's newest good reading, applied to each connection
   * approved from it (`CustomApiAccountOwner.applyDefinition`), whose name
   * follows the file's; null, with no file chosen, ends every hold a file
   * made. Answers the fresh checks the reading asked for, each in the background.
   */
  applyCustomFile(connections: CustomFileConnection[] | null): Promise<void>[] {
    return this.applyFollowed("file", connections);
  }

  /**
   * On a computer that runs work: what the first mate's computer last sent of
   * its connections this computer approved one from, whole, so one left out
   * is gone there. Kept for `reapplyCustomHome`; answers as `applyCustomFile`.
   */
  applyCustomHome(definitions: CustomHomeDefinition[]): Promise<void>[] {
    this.homeDefinitions = definitions;
    return this.applyFollowed("home", definitions);
  }

  /**
   * Applies what the home last sent again, such as once a connection from it
   * is saved. A connection that send does not name is left as it is: one
   * just approved from the home's may be newer than that send, and the
   * home's next send says whether it is gone.
   */
  reapplyCustomHome(): Promise<void>[] {
    return this.homeDefinitions ? this.applyFollowed("home", this.homeDefinitions, true) : [];
  }

  private applyFollowed(
    kind: "file" | "home",
    entries: readonly { name: string; definition?: CustomFileDefinition }[] | null,
    onlyNamed = false,
  ): Promise<void>[] {
    const checks: Promise<void>[] = [];
    let renamed = false;
    for (const account of this.host.liveAccounts()) {
      if (!isCustomApiProvider(account.providerId)) continue;
      const source = this.custom.source(account.id);
      if (source?.kind !== kind) continue;
      if (entries === null) {
        this.custom.releaseFile(account.id);
        continue;
      }
      const entry = entries.find((each) => each.name === source.name);
      if (onlyNamed && !entry) continue;
      const definition = entry?.definition;
      const { applied, recheck } = this.custom.applyDefinition(account.id, definition);
      if (applied && definition && account.label !== definition.label) {
        account.label = definition.label;
        renamed = true;
      }
      // A check this reading cancelled, by writing a newer record, runs again too.
      if (recheck.length || this.fileChecksOwed.get(account.id)?.size)
        checks.push(this.fileCheck(account.id, recheck));
      else if (applied && account.enabled && this.custom.checked(account.id))
        void this.host.runtimeFor(account.id).catch(() => undefined);
    }
    if (renamed) this.host.saveRegistry();
    return checks;
  }

  /** One connection's checks after a file edit, run one after another however often it changes. */
  private fileCheck(accountId: string, models: readonly string[]): Promise<void> {
    const owed = this.fileChecksOwed.get(accountId) ?? new Set();
    for (const model of models) owed.add(model);
    this.fileChecksOwed.set(accountId, owed);
    const next = (this.fileChecks.get(accountId) ?? Promise.resolve()).then(async () => {
      const due = [...owed];
      if (!due.length) return;
      try {
        await this.customRecheck(accountId, due);
        // A failed model stays unchecked, as its line in Settings says.
        for (const model of due) owed.delete(model);
      } catch {
        // Cancelled by a newer reading or closed: the next check takes these too.
      }
    });
    this.fileChecks.set(accountId, next);
    void next.then(() => {
      if (this.fileChecks.get(accountId) === next) this.fileChecks.delete(accountId);
    });
    return next;
  }
  async customSave(draftId: string, paused: boolean): Promise<AccountRecord> {
    const replacementId = this.custom.draftReplacement(draftId);
    if (replacementId) {
      const account = this.host.requireAccount(replacementId);
      const release = await this.host.holdSeat(account.id);
      const label = this.custom.draftLabel(draftId);
      try {
        const reader = this.custom.allowanceReader(account.id);
        await this.custom.save(draftId, this.host.refFor(account), paused);
        account.label = label;
        this.host.saveRegistry();
        if (this.custom.allowanceReader(account.id) !== reader)
          for (const listener of this.host.readerListeners)
            queueMicrotask(() => listener(account.id));
        await this.host.status(account.id, { refresh: true });
        // Warm-up skipped the runtime while the models were unchecked; the
        // checked replacement is what makes them offered.
        if (account.enabled && !paused) await this.host.runtimeFor(account.id);
        return account;
      } finally {
        release?.();
      }
    }
    const id = `acct_${randomBytes(8).toString("hex")}`;
    const providerId = `${CUSTOM_API_PROVIDER_PREFIX}${randomBytes(8).toString("hex")}`;
    const label = this.custom.draftLabel(draftId);
    const account: AccountRecord = {
      id,
      providerId,
      label,
      kind: "api_key",
      enabled: !paused,
      createdAt: Date.now(),
    };
    const ref = this.host.refFor(account);
    mkdirSync(ref.dir, { recursive: true, mode: 0o700 });
    chmodSync(join(this.host.accountsDir, providerId), 0o700);
    chmodSync(ref.dir, 0o700);
    try {
      await this.custom.save(draftId, ref, paused);
      this.host.registry().accounts.push(account);
      this.host.saveRegistry();
      if (this.custom.allowanceReader(id))
        for (const listener of this.host.readerListeners) queueMicrotask(() => listener(id));
      await this.host.status(id, { refresh: true });
      if (!paused) await this.host.runtimeFor(id);
      return { ...account };
    } catch (error) {
      this.host.registry().accounts = this.host
        .registry()
        .accounts.filter((entry) => entry.id !== id);
      this.host.saveRegistry();
      await this.custom.forget(id);
      this.host.removeStoreDir(providerId, id);
      throw error;
    }
  }
}
