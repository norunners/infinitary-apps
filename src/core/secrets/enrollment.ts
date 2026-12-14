import type { SecretEnrollInput } from "@shared/secrets";
import { escapeCardText } from "../orchestrator/cardText";
import { approvalCode } from "./approvals";
import type { ApprovalDevice } from "./authority";

/** Asked devices that keep no key yet and what they need first (`SecretEnrollInput.cannot`), for their row. */
export class ApproverNeeds {
  private readonly needs = new Map<string, "windows-hello">();

  /** The row's need for one asked device, spread into its entry. */
  of(paired: string) {
    const needs = this.needs.get(paired);
    return needs ? { needs } : {};
  }

  /**
   * Takes one enrollment offer from a paired device: an asked device that can
   * keep no key yet records what it needs, and a key clears it. True when its
   * row changed.
   */
  heard(paired: string, input: SecretEnrollInput, asked: boolean): boolean {
    if (input.key !== undefined) return this.needs.delete(paired);
    if (!asked || !input.cannot || input.cannot === this.needs.get(paired)) return false;
    this.needs.set(paired, input.cannot);
    return true;
  }

  delete(paired: string): void {
    this.needs.delete(paired);
  }
}

/**
 * The code card's words for a device offering its approval key; `current` is
 * the device it replaces, if any, and `confirm` says where the person confirms.
 */
export function enrollCardBody(
  input: SecretEnrollInput,
  key: string,
  confirm: string,
  current?: ApprovalDevice,
) {
  const label = escapeCardText(input.label);
  return `<p>${label} asks to approve Secrets uses from where it is.</p>
        <p>Check that this code matches the one Infinitary shows on ${label}:</p>
        <p><code class="inf-mono" style="font-size:14px">${approvalCode(key)}</code></p>
        <p>If the codes differ, choose Not now.</p>
        <p>Each Allow from ${label} needs its own Windows Hello, Face ID, Touch ID, passcode or password, for that one use. It never receives a secret, and your saved decisions still apply.</p>
        ${current && current.publicKey !== key ? `<p>This replaces the approvals ${escapeCardText(current.label)} could give before.</p>` : ""}
        <p>${escapeCardText(confirm)}</p>`;
}
