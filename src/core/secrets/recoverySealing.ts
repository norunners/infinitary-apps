import type { FreshAuthentication, LocalApprovals } from "./approvals";
import type { ProtectedAuthority } from "./authority";
import type { MoveSeal } from "./carriedApprovers";
import type { UseJournal } from "./journal";
import {
  clearRecovery,
  type RecoveryContents,
  type RecoveryFiles,
  sealRecovery,
} from "./recoveryArchive";
import type { SecretVault } from "./vault";

export type RecoverySave = "saved" | "partial" | "cancelled" | "unavailable";
export type RecoveryBackup = RecoverySave | "refused" | "unknown";

type Ready = {
  vault: SecretVault;
  authority: ProtectedAuthority;
  journal: UseJournal;
  local: LocalApprovals;
};

/**
 * The values this home seals into a recovery archive (docs/secrets.md,
 * "Recovery boundary"): the captain's backup, the copy each computer that
 * keeps one holds, and a move's, with the one pass a confirmation at Move now
 * gives. The protected owner (`protected.ts`) keeps custody and runs each seal
 * in turn with its other writes.
 */
export class RecoverySealing {
  /**
   * The one pass a fresh confirmation at Move now gives (docs/devices.md,
   * "Secrets in a move"): the move and the lock it may seal to, held only
   * here and spent by the first seal that asks, whatever it names.
   */
  private movePass:
    | { move: string; lock: { device: string; key: string; pq?: string } }
    | undefined;

  constructor(
    private readonly ready: Ready | undefined,
    private readonly host: {
      now: () => number;
      authentication: FreshAuthentication | undefined;
      /** Whether the owner is recovering or retired: nothing is sealed then. */
      stopped: () => boolean;
      current: () => Promise<boolean>;
      change: <T>(write: () => Promise<T>) => Promise<T>;
      canConfirm: () => Promise<boolean>;
    },
  ) {}

  /**
   * Trusted native recovery writer only. Its destinations are chosen before this
   * call; no archive, key or decoded value is returned through a general API.
   * Fresh confirmation covers one export, not later uses or a reusable grant.
   */
  async backupRecovery(
    write: (files: RecoveryFiles) => Promise<RecoverySave>,
  ): Promise<RecoveryBackup> {
    return this.host.change(async () => {
      const ready = this.ready;
      if (!ready || !(await this.host.current())) return "unavailable";
      let confirmed = false;
      try {
        confirmed =
          (await this.host.authentication?.confirm(
            "Save an encrypted Secrets recovery archive and its separate recovery key.",
          )) === true;
      } catch {
        // Failed or cancelled native confirmation authorizes no export.
      }
      if (!confirmed) return "refused";
      if (!(await this.host.current())) return "unavailable";
      const contents = await this.recoveryContents(ready);
      if (!contents) return "unavailable";
      let files: RecoveryFiles | undefined;
      try {
        if (!(await this.host.current())) return "unavailable";
        files = sealRecovery(contents);
        try {
          return await write(files);
        } catch {
          // A writer may have saved either file before its response failed.
          return "unknown";
        }
      } catch {
        return "unavailable";
      } finally {
        clearRecovery(contents);
        files?.archive.fill(0);
        files?.key.fill(0);
      }
    });
  }

  /**
   * Every value with its metadata and this home's history, as a recovery
   * archive holds them; undefined when a value cannot be read whole now. The
   * caller clears it (`clearRecovery`).
   */
  private async recoveryContents(ready: Ready): Promise<RecoveryContents | undefined> {
    const contents: RecoveryContents = {
      format: 1,
      createdAt: this.host.now(),
      sourceHome: ready.authority.authority.home,
      values: [],
      // A build that predates runs elsewhere, brings, copies or counted lines
      // reads an archive strictly, so the computer a use ran on, the tool a
      // bring read, the mark of a copy and each counted line stay with this
      // home's own history.
      history: structuredClone(ready.journal.history())
        .filter((item) => !item.counted)
        .map(({ computer: _, brought: __, copied: ___, ...item }) => item),
    };
    try {
      const entries = await ready.vault.recoveryEntries();
      if (!entries) throw new Error("Secrets could not be listed.");
      for (const entry of entries) {
        const opened = await ready.vault.open(entry.ref);
        try {
          if (!opened || opened.entry.revision !== entry.revision)
            throw new Error("A secret changed while it was read.");
          contents.values.push({
            ref: entry.ref,
            label: entry.label,
            discoverable: entry.discoverable,
            ...(entry.environment !== undefined ? { environment: entry.environment } : {}),
            ...(entry.forProgram ? { forProgram: true as const } : {}),
            ...(entry.consumer ? { consumer: entry.consumer } : {}),
            value: opened.value.toString("base64"),
          });
        } finally {
          opened?.value.fill(0);
        }
      }
      return contents;
    } catch {
      clearRecovery(contents);
      return undefined;
    }
  }

  /**
   * What the values are now, without opening one (docs/devices.md, "Secrets
   * on a computer that keeps a copy"): this home and each record's opaque
   * revision, so the sealed copy is made again only when one changed.
   */
  async sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    const ready = this.ready;
    if (!ready || this.host.stopped()) return undefined;
    const entries = await ready.vault.recoveryEntries().catch(() => undefined);
    if (!entries) return undefined;
    return {
      home: ready.authority.authority.home,
      revisions: entries.map((entry) => `${entry.ref}:${entry.revision}`).sort(),
    };
  }

  /**
   * The values sealed for the computers that keep a copy (docs/devices.md,
   * "Secrets on a computer that keeps a copy"): a recovery archive under a
   * fresh key, handed with this home's id to `seal`, which seals that key to
   * each computer's own lock and keeps only what it returns. The captain
   * confirmed each lock on its own computer; no confirmation is asked here,
   * and the archive and key are cleared once `seal` returns.
   */
  sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T): Promise<T | "unavailable"> {
    return this.host.change(async () => {
      const ready = this.ready;
      if (!ready || !(await this.host.current())) return "unavailable";
      const contents = await this.recoveryContents(ready);
      if (!contents) return "unavailable";
      let files: RecoveryFiles | undefined;
      try {
        if (!(await this.host.current())) return "unavailable";
        files = sealRecovery(contents);
        return seal(files, ready.authority.authority.home);
      } catch {
        return "unavailable";
      } finally {
        clearRecovery(contents);
        files?.archive.fill(0);
        files?.key.fill(0);
      }
    });
  }

  /**
   * The captain's fresh confirmation, on this computer, that the Secrets go
   * with the first mate's move to another computer (docs/devices.md,
   * "Secrets in a move"). A yes gives one pass, bound to the move and the
   * destination's lock, which `sealForMove` spends; a later ask replaces it.
   */
  async confirmMove(
    move: string,
    lock: { device: string; key: string; pq?: string },
    reason: string,
  ): Promise<"confirmed" | "refused" | "unavailable"> {
    this.movePass = undefined;
    if (!this.ready || this.host.stopped()) return "unavailable";
    if (!(await this.ready.local.available())) return "unavailable";
    // No way to confirm here is no answer at all, never the captain's no.
    if (!(await this.host.canConfirm())) return "unavailable";
    let confirmed = false;
    try {
      confirmed = (await this.host.authentication?.confirm(reason)) === true;
    } catch {
      /* A failed or cancelled confirmation gives no pass. */
    }
    if (!confirmed) return "refused";
    this.movePass = {
      move,
      lock: { device: lock.device, key: lock.key, ...(lock.pq ? { pq: lock.pq } : {}) },
    };
    return "confirmed";
  }

  /** A move that did not happen: its pass, if unspent, ends with it. */
  endMove(move: string): void {
    if (this.movePass?.move === move) this.movePass = undefined;
  }

  /**
   * The values sealed for a move (docs/devices.md, "Secrets in a move"):
   * spends the pass `confirmMove` gave, and only for its own move, handing
   * `seal` the archive under a fresh key and the one lock the captain
   * confirmed, as `sealForStandbys` hands the copies' archive, with the
   * approving devices this home holds now, which the move may carry
   * ("Approving devices in a move"). No file or caller names that lock.
   */
  sealForMove<T>(move: string, seal: MoveSeal<T>): Promise<T | "unavailable"> {
    const pass = this.movePass;
    this.movePass = undefined;
    if (!pass || pass.move !== move) return Promise.resolve("unavailable");
    return this.sealForStandbys((files, home) =>
      seal(files, home, pass.lock, this.ready?.authority.authority.devices ?? []),
    );
  }
}
