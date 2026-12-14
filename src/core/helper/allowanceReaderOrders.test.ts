import type { DeviceView } from "@shared/devices";
import { afterEach, describe, expect, it } from "vitest";
import { LISTED, ownStore } from "../../../tests/helpers/computerContract";
import { DeviceOutOfReachError } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { DeviceSignIns } from "../devices/deviceSignIns";
import type { HeldForges } from "./forges";
import { SignInHost } from "./signIns";

/**
 * The reader-claude-access part of the approved hub allowance plan: the
 * allowance reader of a computer's own Claude account is saved and checked
 * there, from Settings at its home, and the order that carries the command
 * there refuses one that is not a command before that computer's vault
 * sees it. Saving and Check now on both adapters are the computer port
 * suite's (tests/helpers/computerContract.ts). Real parts: the home's
 * `DeviceSignIns`, the computer's `SignInHost` and its account vault.
 * Stand-ins: the link between the two, called directly, and the reader's
 * run, whose behavior allowanceReader.integration.test.ts owns.
 */

const MINI: DeviceView = { id: "mini", kind: "work", name: "Mac mini", pairedAt: 1 };
const NO_FORGES = { signIns: [], hosts: [] };

const closes: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});

async function world() {
  const { vault, accounts } = await ownStore("infinitary-allowance-reader-orders-");
  let signIns: DeviceSignIns | undefined;
  const host = new SignInHost({
    accounts: {
      vault,
      providers: () => [],
      allowance: () => null,
      readAllowance: async () => null,
      setKeepGoingOnCredits: (accountId, on) => vault.setKeepGoingOnCredits(accountId, on),
      noteCutOff: () => {},
      recordClaudeRateLimit: () => {},
      checkReader: async () => ({ ok: false, reason: "reader_failed" }),
      setAllowanceReader: (accountId, command) => vault.setAllowanceReader(accountId, command),
      accountList: LISTED,
      close: () => {},
    },
    forges: { view: () => NO_FORGES, cancel: () => {} } as unknown as HeldForges,
    tell: async (channel, args) => {
      if (!signIns) throw new DeviceOutOfReachError();
      const [said] = args as [never];
      return channel === "inf:work:sign-ins" ? signIns.changed(MINI.id, said) : { ok: true };
    },
    log: () => {},
    homeChanges: () => CONTRACT_CHANGES.names,
  });
  signIns = new DeviceSignIns({
    devices: () => [MINI],
    work: {
      ask: (_deviceId, channel, args) => host.answer(channel, args),
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({
        contract: "16.0.0",
        takesWork: true,
        changes: [...CONTRACT_CHANGES.names],
      }),
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  const there = signIns;
  closes.push(async () => {
    there.dispose();
    await host.close();
  });
  await there.refresh(MINI.id);
  return { vault, accounts, signIns: there };
}

describe("an allowance reader on a computer that runs work", () => {
  it("saves the command trimmed, and refuses one that is empty or holds a NUL before that computer's vault sees it", async () => {
    const w = await world();
    await w.signIns.setAllowanceReader(MINI.id, w.accounts.claude, "  hub-usage --json  ");
    expect(w.vault.allowanceReader(w.accounts.claude)).toBe("hub-usage --json");
    await w.signIns.setAllowanceReader(MINI.id, w.accounts.claude, null);
    for (const command of ["   ", "hub\0usage"])
      await expect(
        w.signIns.setAllowanceReader(MINI.id, w.accounts.claude, command),
      ).rejects.toThrow();
    expect(w.vault.allowanceReader(w.accounts.claude)).toBeUndefined();
  });
});
