import { SECRETS_RECOVERY_WORDS } from "@shared/secrets";
import type { HostSecretsRecovery } from "../host";
import type { ProtectedSecrets, RecoveryRestore } from "./protected";
import type { RecoveryFiles } from "./recoveryArchive";
import type { SecretRequests } from "./requests";

/** What recovery reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** What `SecretsSettings` lends its recovery. */
export type RecoveryHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: { recovery?: HostSecretsRecovery; changed: () => void };
  /** The protected owner, opened (and set up, with `initialize`) when it is not open yet. */
  ready: (initialize?: boolean) => Promise<Owner | undefined>;
  /** The owner open now, without opening one. */
  owner: () => Owner | undefined;
  /** Lets go of the open owner, as Unlock does, so the next read opens it again. */
  letGo: () => void;
  /** Says a line in the status line of the window that asked. */
  say: (line: string) => void;
  /** Earlier offers no longer apply once the home is replaced, and the next read reopens. */
  homeReplaced: () => void;
};

/**
 * Backup, restore and Start over (docs/secrets.md, "Recovery boundary",
 * "Starting over") and the sealed values a copy or a move carries ("Sealed
 * for each computer that keeps a copy"), for Settings' controller
 * (`SecretsSettings`): one of them runs at a time.
 */
export class SecretsRecovery {
  private choosingRecovery = false;

  constructor(private readonly host: RecoveryHost) {}

  async recoveryAction(owner: Owner, kind: "backup-recovery" | "restore-recovery"): Promise<void> {
    const files = this.host.options.recovery;
    if (!files) {
      this.host.say(SECRETS_RECOVERY_WORDS.unavailable);
      return;
    }
    if (this.choosingRecovery) {
      this.host.say(SECRETS_RECOVERY_WORDS.choosing);
      return;
    }
    // A restore activates only after this computer's own fresh confirmation, so
    // where none can be asked no file chooser opens (docs/secrets.md, "On a
    // computer that cannot confirm you").
    if (kind === "restore-recovery" && !(await owner.protected.canConfirm())) {
      this.host.say(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
      return;
    }
    this.choosingRecovery = true;
    let selected: RecoveryFiles | undefined;
    let restoring = false;
    try {
      if (kind === "backup-recovery") {
        const writer = await files.chooseSave();
        this.host.say(
          writer
            ? SECRETS_RECOVERY_WORDS.save[await owner.protected.backupRecovery(writer)]
            : SECRETS_RECOVERY_WORDS.cancelled,
        );
      } else {
        selected = await files.chooseRestore();
        if (!selected) {
          this.host.say(SECRETS_RECOVERY_WORDS.cancelled);
          return;
        }
        restoring = true;
        const result = await owner.protected.restoreRecovery(selected, () =>
          owner.requests.pauseForRecovery(),
        );
        this.host.say(SECRETS_RECOVERY_WORDS.restore[result]);
        if (result === "restored" || result === "unknown") this.host.homeReplaced();
      }
    } catch {
      this.host.say(
        kind === "restore-recovery"
          ? restoring
            ? SECRETS_RECOVERY_WORDS.restore.unknown
            : SECRETS_RECOVERY_WORDS.unreadable
          : SECRETS_RECOVERY_WORDS.save.unknown,
      );
    } finally {
      selected?.archive.fill(0);
      selected?.key.fill(0);
      this.choosingRecovery = false;
    }
  }

  /**
   * Start over where storage needs recovery (docs/secrets.md, "Starting over").
   * It stays on the home, and the owner asks the system to confirm, so no card,
   * crewmate or phone can start over by itself.
   */
  async startOver(owner: Owner): Promise<void> {
    if (this.choosingRecovery) {
      this.host.say(SECRETS_RECOVERY_WORDS.choosing);
      return;
    }
    this.choosingRecovery = true;
    try {
      // An owner that opened without its records keeps the reading it opened
      // with. Open again first, as Unlock does, so a data folder or root item
      // that came back is read now, and used rather than replaced.
      const opened = owner.protected.availability === "available";
      if (!opened && this.host.owner() === owner) this.host.letGo();
      const current = opened ? owner : await this.host.ready();
      if (!current) {
        this.host.say(SECRETS_RECOVERY_WORDS.startOver.unavailable);
        return;
      }
      // Where storage needs recovery, only this computer's own confirmation starts
      // over, so one it cannot ask is refused here rather than answered "not accepted".
      const reading = await current.protected.status();
      if (
        (reading === "lost" || reading === "tampered") &&
        !(await current.protected.canConfirm())
      ) {
        this.host.say(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
        return;
      }
      const result = await current.protected.startOver(() => current.requests.pauseForRecovery());
      this.host.say(SECRETS_RECOVERY_WORDS.startOver[result]);
      if (result === "started" || result === "unknown") this.host.homeReplaced();
    } catch {
      this.host.say(SECRETS_RECOVERY_WORDS.startOver.unknown);
    } finally {
      this.choosingRecovery = false;
    }
  }

  private async openOwner(initialize = false): Promise<Owner | undefined> {
    const owner = await this.host.ready(initialize).catch(() => undefined);
    return owner?.protected.availability === "available" ? owner : undefined;
  }

  async sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    return (await this.openOwner())?.protected.sealedState();
  }

  /** The values sealed for the copies (`ProtectedSecrets.sealForStandbys`); no card asks. */
  async sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T) {
    return (await this.openOwner())?.protected.sealForStandbys(seal) ?? "unavailable";
  }

  /** The owner's side of a move's Secrets (`ProtectedSecrets.confirmMove`, `sealForMove`). */
  async moveOwner(): Promise<import("./protected").MoveOwner | undefined> {
    return (await this.openOwner())?.protected;
  }

  /** Takes a copy's or a move's sealed values as a restore would, where none are kept here or by choice. */
  async adoptStandby(
    files: import("./carriedApprovers").StandbyFiles,
    replaceOwn = false,
  ): Promise<RecoveryRestore | "kept-own"> {
    const owner = this.choosingRecovery ? undefined : await this.openOwner(true);
    const state = await owner?.protected.sealedState();
    if (!owner || !state) return "unavailable";
    if (state.revisions.length > 0 && !replaceOwn) return "kept-own";
    this.choosingRecovery = true;
    try {
      const result = await owner.protected.adoptStandby(
        files,
        () => owner.requests.pauseForRecovery(),
        replaceOwn,
      );
      if (result === "restored" || result === "unknown") this.host.homeReplaced();
      this.host.options.changed();
      return result;
    } finally {
      this.choosingRecovery = false;
    }
  }
}
