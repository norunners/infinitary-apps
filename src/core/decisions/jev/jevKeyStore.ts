import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DecisionModelId } from "@shared/decisions";

/**
 * A native decision model's key in its own file: `userData/decisions/<id>/key`,
 * a 0700 directory holding one 0600 file. Secrets keeps the key wherever this
 * run has Secrets (`decisionKeys.ts`); this file holds it only in a run
 * without Secrets, and is where an earlier version kept it, which the key
 * owner moves into Secrets and then removes.
 *
 * The rule the class keeps: the key is entered only in Settings and read
 * only by the key owner, to place it in a request header or to move it into
 * Secrets - never from `TYPESAFE_API_KEY`, never from any ambient config, the
 * same rule that keeps the app out of `~/.pi` - and no view, IPC response or
 * event carries it.
 */
export class DecisionKeyStore {
  constructor(private readonly userData: string) {}

  private dirFor(id: DecisionModelId): string {
    return join(this.userData, "decisions", id);
  }

  private fileFor(id: DecisionModelId): string {
    return join(this.dirFor(id), "key");
  }

  /** Whether a key is stored at all: the one answer about the key that may leave the key owner. */
  has(id: DecisionModelId): boolean {
    return existsSync(this.fileFor(id));
  }

  /**
   * The stored key, for the key owner alone, which places it in a header or
   * moves it into Secrets. It is deliberately not exported through any view,
   * IPC response or event.
   */
  read(id: DecisionModelId): string | undefined {
    try {
      const key = readFileSync(this.fileFor(id), "utf8").trim();
      return key.length > 0 ? key : undefined;
    } catch {
      return undefined;
    }
  }

  set(id: DecisionModelId, key: string): void {
    const trimmed = key.trim();
    if (!trimmed) throw new Error("a decision model's key cannot be empty");
    const dir = this.dirFor(id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // `recursive` does not re-apply the mode to a directory that already
    // existed, so the permission is asserted rather than assumed.
    chmodSync(dir, 0o700);
    const file = this.fileFor(id);
    writeFileSync(file, trimmed, { mode: 0o600 });
    chmodSync(file, 0o600);
  }

  /** "Remove Jev": the key and its directory go; the D-13 purge does not touch them. */
  remove(id: DecisionModelId): void {
    rmSync(this.dirFor(id), { recursive: true, force: true });
  }
}
