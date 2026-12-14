import type { DeviceView } from "@shared/devices";
import type { AntigravityMoved } from "@shared/signIns";
import { afterEach, describe, expect, it } from "vitest";
import { LISTED, ownStore } from "../../../tests/helpers/computerContract";
import { signInsNowOf } from "../computers/deviceComputer";
import { DeviceOutOfReachError } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { DeviceSignIns } from "../devices/deviceSignIns";
import type { HeldForges } from "./forges";
import { SignInHost } from "./signIns";

/**
 * Intent: the approved Antigravity single sign-in plan's "One host card on
 * each computer whose setup changed": a computer that runs work says in its
 * sign-ins report that its start moved its saved Antigravity setup onto one
 * account, so the home's card rules read it (`SignInsNow.antigravityMoved`),
 * and a home without the change is sent none. Real parts: the home's
 * `DeviceSignIns`, the computer's `SignInHost` and its account vault.
 * Stand-ins: the link between the two, called directly, and the move itself,
 * whose behavior antigravityOneAccount.bounded.test.ts owns.
 */

const MINI: DeviceView = { id: "mini", kind: "work", name: "Mac mini", pairedAt: 1 };
const NO_FORGES = { signIns: [], hosts: [] };
const MOVED: AntigravityMoved = { label: "Personal", removed: ["acct_agy_work"], at: 1_700 };

const closes: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});

async function world(homeChanges: readonly string[]) {
  const { vault } = await ownStore("infinitary-antigravity-moved-");
  let signIns: DeviceSignIns | undefined;
  const host = new SignInHost({
    accounts: {
      vault,
      providers: () => [],
      allowance: () => null,
      readAllowance: async () => null,
      setKeepGoingOnCredits: () => {},
      noteCutOff: () => {},
      recordClaudeRateLimit: () => {},
      checkReader: async () => ({ ok: false, reason: "reader_failed" }),
      setAllowanceReader: () => {},
      accountList: LISTED,
      antigravityMoved: () => MOVED,
      close: () => {},
    },
    forges: { view: () => NO_FORGES, cancel: () => {} } as unknown as HeldForges,
    tell: async (channel, args) => {
      if (!signIns) throw new DeviceOutOfReachError();
      const [said] = args as [never];
      return channel === "inf:work:sign-ins" ? signIns.changed(MINI.id, said) : { ok: true };
    },
    log: () => {},
    homeChanges: () => homeChanges,
  });
  signIns = new DeviceSignIns({
    devices: () => [MINI],
    work: {
      ask: (_deviceId, channel, args) => host.answer(channel, args),
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({ contract: "16.0.0", takesWork: true, changes: [...homeChanges] }),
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
  return there;
}

describe("a computer that runs work telling its home its Antigravity move", () => {
  it("reaches the home's card rules from a home that lists the change", async () => {
    const signIns = await world(CONTRACT_CHANGES.names);
    const said = signIns.lastSaid(MINI.id);
    expect(said && signInsNowOf(said, 0).antigravityMoved).toEqual(MOVED);
  });

  it("is sent to no home without the change", async () => {
    const signIns = await world(
      CONTRACT_CHANGES.names.filter((name) => name !== "antigravity-moved-on-sign-ins"),
    );
    expect(signIns.lastSaid(MINI.id)?.antigravityMoved).toBeUndefined();
  });
});
