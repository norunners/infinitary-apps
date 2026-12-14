import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeLock } from "../standby/sealedSecrets";
import type { ApprovalDevice } from "./authority";
import { openApprovers, sealApprovers } from "./carriedApprovers";

// Intent: part 2 of INF-7294's approved plan, from the captain's "can we truly
// not move secrets? that's a huge pain if the user needs to manually move
// them": the approving devices a move carries reach only the first mate that
// opened that move's archive with the lock the captain confirmed at Move now
// (docs/devices.md, "Approving devices in a move"). A copy's lock, another
// archive or a changed byte opens none.
describe("the approving devices a move carries", () => {
  const files = () => ({ archive: randomBytes(4096), key: randomBytes(32) });
  const phone: ApprovalDevice = {
    device: "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35",
    label: "Pocket phone",
    generation: 2,
    publicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64"),
  };
  const mac: ApprovalDevice = {
    ...phone,
    device: "old-mac",
    label: "MacBook Pro",
    generation: 1,
    paired: "old-home",
  };

  it("opens only with the move's own archive and lock", () => {
    const moved = files();
    const lock = makeLock().publicKey;
    const sealed = sealApprovers(moved, lock, [phone, mac]);
    expect(openApprovers(moved, sealed, lock)).toEqual([phone, mac]);
    expect(openApprovers(moved, sealed, makeLock().publicKey)).toBeUndefined();
    expect(openApprovers({ ...files(), key: moved.key }, sealed, lock)).toBeUndefined();
    expect(openApprovers({ ...moved, key: randomBytes(32) }, sealed, lock)).toBeUndefined();
    const changed = Buffer.from(sealed, "base64");
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    expect(openApprovers(moved, changed.toString("base64"), lock)).toBeUndefined();
  });

  // Outside request #372, part B of its approved plan: a phone set up while
  // the home could not confirm records the computer that confirmed it
  // (docs/secrets.md, "Setting up from a computer that controls it"), and a
  // move still carries it, in the format every destination opens.
  it("carries a device a controlling computer confirmed, without that computer's name", () => {
    const moved = files();
    const lock = makeLock().publicKey;
    const confirmed = { ...phone, paired: "planning-phone", confirmedOn: "work-laptop" };
    const sealed = sealApprovers(moved, lock, [confirmed, mac]);
    expect(openApprovers(moved, sealed, lock)).toEqual([
      { ...phone, paired: "planning-phone" },
      mac,
    ]);
  });
});
