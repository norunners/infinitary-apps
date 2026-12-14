import { createHash } from "node:crypto";
import { makeApproverKey, readApproverKey } from "../secrets/approverKey";
import type { ApprovalDevice } from "../secrets/authority";
import { sealApprovers } from "../secrets/carriedApprovers";
import type { SecretCustody } from "../secrets/custody";
import type { RecoveryFiles } from "../secrets/recoveryArchive";
import type { SecretsSettings } from "../secrets/settings";
import {
  readSealedSecrets,
  readStandbyLocks,
  type SealedSecrets,
  sealKeyTo,
  writeSealedHere,
  writeSealedSecrets,
} from "../standby/sealedSecrets";
import type { OutgoingHost } from "./outgoing";
import { HOME_MOVE_WORDS } from "./words";

/** The protected owner's side of a move's Secrets (`ProtectedSecrets.sealForMove`). */
export type MoveSealer = {
  sealForMove: <T>(
    move: string,
    seal: (
      files: RecoveryFiles,
      home: string,
      lock: { device: string; key: string; pq?: string },
      devices: ApprovalDevice[],
    ) => T,
  ) => Promise<T | "unavailable">;
};

/**
 * What a move carries of who may approve a use (docs/devices.md, "Approving
 * devices in a move"): `self` is this computer's own approval key, which it
 * approves with once it is a window of the new home, with its name and its
 * window's device id there.
 */
export type MoveApprovers = {
  self?: { device: string; publicKey: string; label: string; paired: string };
};

/**
 * The devices a move carries: those that approve on this home now, and this
 * computer itself, at the generation its key already held there or a new
 * one. Never a saved decision.
 */
function carriedDevices(devices: ApprovalDevice[], self: MoveApprovers["self"]): ApprovalDevice[] {
  if (!self) return devices;
  const previous = devices.find((each) => each.device === self.device);
  const generation = !previous
    ? 1
    : previous.publicKey === self.publicKey
      ? previous.generation
      : previous.generation + 1;
  return [
    ...devices.filter((each) => each.device !== self.device),
    {
      device: self.device,
      label: self.label,
      generation,
      publicKey: self.publicKey,
      paired: self.paired,
    },
  ];
}

/** The sealed devices, or none when they cannot be sealed: the values go along either way. */
function sealedApprovers(
  files: RecoveryFiles,
  lock: string,
  devices: ApprovalDevice[],
  approvers: MoveApprovers,
): { approvers?: string } {
  try {
    return { approvers: sealApprovers(files, lock, carriedDevices(devices, approvers.self)) };
  } catch {
    return {};
  }
}

/**
 * What a move's sealed file says it was made of: never what the copies'
 * sealing makes (`StandbySecrets`), so a first mate started here again seals
 * the values afresh, without the move's lock, at its first chance.
 */
function moveMade(move: string): string {
  return createHash("sha256").update(`home-move:${move}`).digest("hex");
}

/**
 * Seals the Secrets for a move (docs/devices.md, "Secrets in a move"), after
 * the stop and before the record's last pass: the protected owner spends the
 * captain's pass and hands the archive's fresh key, which is sealed to the
 * one lock the captain confirmed and again to each copy's lock, in the file
 * the copies' Secrets already live in. The approving devices go beside the
 * values, sealed for that one lock. Answers whether it was written.
 */
export async function sealSecretsForMove(
  userData: string,
  owner: MoveSealer,
  move: string,
  now: number,
  approvers: MoveApprovers = {},
): Promise<boolean> {
  const locks = readStandbyLocks(userData).locks;
  const sealed = await owner.sealForMove(
    move,
    (files, home, lock, devices): SealedSecrets => ({
      format: 1,
      source: home,
      made: moveMade(move),
      at: now,
      archive: files.archive.toString("base64"),
      keys: [
        ...locks
          .filter((each) => each.device !== lock.device)
          .slice(0, 63)
          .map((each) => sealKeyTo(each, files.archive, files.key)),
        sealKeyTo(lock, files.archive, files.key),
      ],
      ...sealedApprovers(files, lock.key, devices, approvers),
    }),
  );
  if (sealed === "unavailable") return false;
  writeSealedSecrets(userData, sealed);
  writeSealedHere(userData, sealed);
  return true;
}

/**
 * A move that did not happen: the destination's key leaves the file a move
 * sealed, so the record here never again opens to that lock. The copies'
 * keys stay until the first mate here seals the values afresh.
 */
export function dropSecretsMoveKey(userData: string, move: string, deviceId: string): void {
  const sealed = readSealedSecrets(userData);
  if (!sealed || sealed.made !== moveMade(move)) return;
  const keys = sealed.keys.filter((each) => each.device !== deviceId);
  // The move's approving devices were that lock's alone, so they go with its key.
  const { approvers: _approvers, ...rest } = sealed;
  writeSealedSecrets(userData, keys.length ? { ...rest, keys } : null);
}

/**
 * The old home's side of a move's Secrets, on this run's own Secrets
 * (`OutgoingHost.moveSecrets`): `speaks` says whether the destination's
 * version takes them, and `approver` is this computer's own custody for its
 * approval key, where it can approve as a window of another computer
 * (`nativeApprover`).
 */
export function moveSecretsHost(
  userData: string,
  secrets: Pick<SecretsSettings, "shown" | "sealedState" | "moveOwner">,
  speaks: (deviceId: string) => boolean,
  approver?: SecretCustody,
  hybrid?: (deviceId: string) => boolean,
): NonNullable<OutgoingHost["moveSecrets"]> {
  return {
    speaks,
    ...(hybrid ? { hybrid } : {}),
    approvers: approver ? "here" : "devices",
    ready: async () => {
      if (!secrets.shown() || (await secrets.sealedState()) === undefined) return "closed";
      return (await (await secrets.moveOwner())?.canConfirm()) ? "ready" : "no-confirm";
    },
    confirm: async (move, lock, name) =>
      (await secrets.moveOwner())?.confirmMove(move, lock, HOME_MOVE_WORDS.secretsReason(name)) ??
      "unavailable",
    seal: async (move, self) => {
      const owner = await secrets.moveOwner();
      if (!owner) return false;
      const key = approver && self ? await ownApproverKey(approver) : undefined;
      return sealSecretsForMove(userData, owner, move, Date.now(), {
        ...(key && self ? { self: { device: key.device, publicKey: key.publicKey, ...self } } : {}),
      });
    },
    drop: (move, deviceId) => {
      void secrets
        .moveOwner()
        .then((owner) => owner?.endMove(move))
        .catch(() => {});
      dropSecretsMoveKey(userData, move, deviceId);
    },
  };
}

/**
 * This computer's own approval key, made now when it keeps none, as its
 * window would make it once asked (`MacApprover`); none when its custody
 * cannot be read or written now, and the move then carries the other
 * devices alone.
 */
async function ownApproverKey(
  custody: SecretCustody,
): Promise<{ device: string; publicKey: string } | undefined> {
  try {
    const held = await readApproverKey(custody);
    const key = held === null ? await makeApproverKey(custody) : held;
    return key ? { device: key.device, publicKey: key.publicKey } : undefined;
  } catch {
    return undefined;
  }
}
