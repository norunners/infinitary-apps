import { standingCutOff } from "@shared/accounts";
import type { ComputerReach } from "@shared/devices";
import type { ComputerSignIns } from "@shared/signIns";
import { listsChange } from "../connection/contractChanges";
import type { DeviceSignIns } from "../devices/deviceSignIns";
import type { PlacedCopies } from "../placed/placedCopies";
import type { WorkDevices } from "../placed/workDevices";
import type { SaidPolicies } from "../policy/computerPolicies";
import { readerlessOf } from "../quota/readerless";
import type { AccountChange, Computer, SignInsNow } from "./computers";

export type DeviceComputerOptions = {
  signIns: DeviceSignIns;
  /** The one reach value (`reachFrom`). */
  reachOf: (deviceId: string) => ComputerReach;
  /** Its version as its hello said it, with the contract changes it listed; none before hello. */
  versions: Pick<WorkDevices, "version">;
  /** Its working copies, each step an order there. */
  copies: Pick<PlacedCopies, "copiesOn">;
  /** What each computer last said of its administrator's policy. */
  policies: Pick<SaidPolicies, "of">;
  now: () => number;
};

/**
 * A computer's accounts as they stand now, from what it last said: a
 * spent allowance's cut-off stands until its reset, as the home's own
 * vault lets one go (`AccountVault.cutOff`).
 */
export function signInsNowOf(said: ComputerSignIns, now: number): SignInsNow {
  return {
    accounts: said.accounts.map((row) => ({
      id: row.id,
      providerId: row.providerId,
      label: row.label,
      enabled: row.enabled,
      kind: row.kind,
      onTerminalLogin: row.claudeLogin === "terminal" || row.antigravityLogin === "terminal",
      onAccess: row.access !== undefined,
      spent: standingCutOff(row, now)?.class === "no_headroom",
      ...(row.organization ? { organization: row.organization } : {}),
    })),
    allowance: said.quota,
    limitRefused: said.limitRefused ?? [],
    readerless: readerlessOf(said.accounts, said.custom ?? []),
    ...(said.antigravityMoved ? { antigravityMoved: said.antigravityMoved } : {}),
  };
}

/**
 * A computer that runs work through the computer port (`./computers.ts`):
 * its sign-ins as it last said them, and each change an order sent there
 * (`DeviceSignIns`, docs/helper.md "Its own sign-ins").
 */
export function deviceComputer(options: DeviceComputerOptions, deviceId: string): Computer {
  const { signIns } = options;
  const said = async () => {
    const last = signIns.lastSaid(deviceId);
    const asOf = signIns.saidAt(deviceId);
    return last && asOf !== undefined ? { signIns: last, asOf } : null;
  };
  return {
    id: deviceId,
    place: signIns.placeOf(deviceId) ?? null,
    reach: () => options.reachOf(deviceId),
    supports: (change) => listsChange(options.versions.version(deviceId)?.changes, change),
    signIns: {
      now: () => {
        const last = signIns.lastSaid(deviceId);
        return last ? signInsNowOf(last, options.now()) : null;
      },
      said,
      fresh: async () => {
        await signIns.refresh(deviceId);
        return said();
      },
      set: async (change) => {
        await setThere(signIns, deviceId, change);
      },
      checkReader: (command) => signIns.checkAllowanceReader(deviceId, command),
      add: (providerId, type, addOptions) =>
        signIns.start(
          deviceId,
          providerId,
          type,
          undefined,
          addOptions.enterpriseHost,
          addOptions.connectedAtHome,
        ),
      signIn: (accountId, signInOptions) =>
        signIns.signInAccount(deviceId, accountId, signInOptions.another),
      answer: (promptId, value, _bridge, signInId) => {
        if (!signInId) throw new Error("That sign-in is no longer running.");
        return signIns.answer(signInId, promptId, value);
      },
      cancel: (_bridge, signInId) => {
        if (!signInId) return { ok: true as const };
        return signIns.cancel(signInId);
      },
      custom: {
        profiles: () => signIns.custom(deviceId, "inf:sign-ins:custom-profiles", []),
        review: (baseUrl, mode, pem) =>
          signIns.custom(deviceId, "inf:sign-ins:custom-review", [baseUrl, mode, pem]),
        address: (baseUrl) => signIns.custom(deviceId, "inf:sign-ins:custom-address", [baseUrl]),
        connect: (input) => signIns.custom(deviceId, "inf:sign-ins:custom-connect", [input]),
        check: (draftId, modelId) =>
          signIns.custom(deviceId, "inf:sign-ins:custom-check", [draftId, modelId]),
        discover: (draftId) => signIns.custom(deviceId, "inf:sign-ins:custom-discover", [draftId]),
        cancel: (draftId) => signIns.custom(deviceId, "inf:sign-ins:custom-cancel", [draftId]),
        save: (draftId, paused) =>
          signIns.custom(deviceId, "inf:sign-ins:custom-save", [draftId, paused]),
        recheck: (accountId) =>
          signIns.custom(deviceId, "inf:sign-ins:custom-recheck", [accountId]),
      },
      forges: {
        signIn: (host) => signIns.startForge(deviceId, host),
        signInBrowser: (input) => signIns.forgeBrowser(deviceId, input),
        signInKey: (input) => signIns.forgeWithKey(deviceId, input),
        signInCli: (address) => signIns.forgeWithCli(deviceId, address),
        cancel: async () => {
          await signIns.cancelForge(deviceId);
        },
        setCommitIdentity: (host, identity, revision) =>
          signIns.setCommitIdentity(deviceId, host, identity, revision),
        signOut: async (host) => {
          await signIns.signOutForge(deviceId, host);
        },
      },
    },
    policy: () => options.policies.of(deviceId),
    copies: options.copies.copiesOn(deviceId),
  };
}

function setThere(signIns: DeviceSignIns, deviceId: string, change: AccountChange) {
  switch (change.kind) {
    case "keep-going":
      return signIns.keepGoing(deviceId, change.accountId, change.on);
    case "allowance-reader":
      return signIns.setAllowanceReader(deviceId, change.accountId, change.command);
    case "remove":
      return signIns.signOut(deviceId, change.accountId);
    case "use-on":
      return signIns.setUseOn(deviceId, change.accountId, change.projects);
    case "allow-new-project":
      return signIns.allowNewProject(deviceId, change.accountId, change.projectId);
    case "refusal":
      return signIns.setRefusal(deviceId, change.accountId, change.refused);
    default:
      return signIns.setAccount(deviceId, change);
  }
}
