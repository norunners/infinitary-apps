import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID, keepsOneAccount } from "@shared/providers";
import type { AccountLoginRequest, AccountRef } from "../accounts/accountBackend";

/**
 * The providers whose sign-in runs their vendor's own program on this
 * computer, by the name their words use: Claude Code, and the installed
 * Antigravity (docs/antigravity-client.md). Each keeps each account's login
 * in a folder of its own (`docs/claude-client.md`, `docs/antigravity-client.md`)
 * and runs one sign-in at a time.
 */
// i18n-exempt: product names, and the start of an Error the sign-in throws, as main's Claude one
const MACHINE_LOGINS: Readonly<Record<string, { aSignIn: string }>> = {
  [CLAUDE_PROVIDER_ID]: { aSignIn: "A Claude sign-in" },
  [ANTIGRAVITY_PROVIDER_ID]: { aSignIn: "An Antigravity sign-in" },
};

/** The one sign-in each machine-login provider may run at a time (`AccountVault`). */
export class MachineLogins {
  private readonly running = new Set<string>();

  /**
   * Refuses connecting a second account to a provider this build keeps to
   * one account on its program's own sign-in (`keepsOneAccount`): Antigravity
   * while its multi-account path is off (docs/antigravity-client.md).
   */
  refuseSecond(providerId: string, connected: number): void {
    if (keepsOneAccount(providerId) && connected > 0) {
      throw new Error(m.accountsConnectAntigravityAgySignIn({ here: HERE.this }));
    }
  }

  /** Refuses signing an account in with another of its provider's accounts where the provider keeps one. */
  refuseAnother(providerId: string): void {
    if (keepsOneAccount(providerId)) {
      throw new Error(m.accountsConnectAntigravityAgySignIn({ here: HERE.this }));
    }
  }

  /**
   * Holds the provider's one sign-in, or refuses a second while it runs.
   * Answers its release, or nothing for a provider with no machine login.
   */
  claim(providerId: string): (() => void) | undefined {
    const machine = MACHINE_LOGINS[providerId];
    if (!machine) return undefined;
    if (this.running.has(providerId)) {
      throw new Error(`${machine.aSignIn} is already in progress on ${HERE.this}.`);
    }
    this.running.add(providerId);
    return () => this.running.delete(providerId);
  }
}

/**
 * What a Claude sign-in holds its new login against: the other Claude
 * accounts, whose logins it may not repeat, and the account's own last
 * login, which its move from the terminal's login into a folder of its own
 * keeps (docs/claude-client.md).
 */
export function claudeLoginContext<A extends { id: string; providerId: string; login?: string }>(
  providerId: string,
  id: string,
  live: readonly A[],
  refFor: (account: A) => AccountRef,
): Pick<AccountLoginRequest, "relatedAccounts" | "formerLogin"> {
  if (providerId !== CLAUDE_PROVIDER_ID) return {};
  const login = live.find((account) => account.id === id)?.login;
  return {
    relatedAccounts: live
      .filter((account) => account.id !== id && account.providerId === providerId)
      .map(refFor),
    ...(login ? { formerLogin: login } : {}),
  };
}
