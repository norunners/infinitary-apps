import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity, type KeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

/**
 * The approved remote allow list (docs/managed-policy.md, "Remote access by
 * kind"): pairing refuses a link, a claim and a connection of a kind the
 * organization leaves out, and a device's switch of that kind reads fixed off.
 */

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function pairingAt(remoteAllows: (kind: string) => boolean) {
  let now = 5_000_000;
  const pairing = new DevicePairing({
    dir: join(scratchDir("infinitary-pairing-kinds-"), "devices"),
    now: () => now++,
    schedule: () => () => {},
    onProblem: () => {},
    interfaces: () => ({}),
    ownUid: 501,
    remoteAllows,
  });
  made.push(pairing);
  return { pairing };
}

/** A request on a TLS socket where the device showed `device`'s key, from another computer's address. */
const shown = (device: KeyIdentity) =>
  ({
    headers: {},
    socket: {
      remoteAddress: "192.168.1.30",
      getPeerX509Certificate: () => new X509Certificate(device.cert),
    },
  }) as unknown as IncomingMessage;

const claimMac = (pairing: DevicePairing, link: string, device: KeyIdentity) =>
  pairing.claim(
    {
      code: parsePairingLink(link).code,
      kind: "mac",
      name: "Studio Mac",
      user: { name: "builder", uid: 502 },
    },
    shown(device),
  );

describe("remote access by kind", () => {
  const allowing = (...kinds: string[]) => {
    const open = new Set(kinds);
    return { open, remoteAllows: (kind: string) => open.has(kind) };
  };

  it("refuses a link for another user here or another computer while only phones are allowed", () => {
    const { remoteAllows } = allowing("phones");
    const { pairing } = pairingAt(remoteAllows);
    expect(() => pairing.invite({ kind: "work" })).toThrow(
      "Your organization does not allow this kind of remote connection on this computer.",
    );
    // A computer's link, which no phone needs: a phone has a link of its own.
    expect(() => pairing.invite({ kind: "mac" })).toThrow(
      "Your organization does not allow this kind of remote connection on this computer.",
    );
    expect(pairing.phoneMayJoin()).toBe(false);
    pairing.invite({ kind: "mac", phone: true });
    expect(pairing.phoneMayJoin()).toBe(true);
  });

  it("admits another computer only while its window or its work is allowed, and fixes the closed switch", () => {
    const { open, remoteAllows } = allowing("computer-windows", "work-computers");
    const { pairing } = pairingAt(remoteAllows);
    const device = createKeyIdentity("Firstmate device");
    const { link } = pairing.invite({ kind: "mac" });
    const claimed = claimMac(pairing, link, device);
    expect(claimed).toMatchObject({ ok: true });
    const id = claimed.ok ? claimed.grant.deviceId : "";
    expect(pairing.admit(shown(device))).toMatchObject({ id });

    open.delete("computer-windows");
    expect(pairing.admit(shown(device))).toMatchObject({ id });
    expect(pairing.list()[0]?.abilities).toEqual({
      control: { on: false, fixed: "policy" },
      work: { on: true },
    });
    expect(pairing.setAbility(id, "control", true)).toEqual({ ok: false, refused: "fixed" });

    open.clear();
    open.add("phones");
    expect(pairing.admit(shown(device))).toBeNull();
    // Still listed: lifting the list lets it back in with its switches as they were.
    open.add("computer-windows");
    open.add("work-computers");
    expect(pairing.admit(shown(device))).toMatchObject({ id });
    expect(pairing.list()[0]?.abilities).toEqual({ control: { on: true }, work: { on: true } });
  });

  it("refuses a phone's claim while phones are left out", () => {
    const { remoteAllows } = allowing("computer-windows", "work-computers");
    const { pairing } = pairingAt(remoteAllows);
    const { link } = pairing.invite({ kind: "view" });
    const phone = pairing.claim(
      { code: parsePairingLink(link).code, kind: "view", name: "Test iPhone", system: "ios" },
      shown(createKeyIdentity("Firstmate device")),
    );
    expect(phone).toMatchObject({ ok: false, refused: "unknown" });
    expect(pairing.list()).toEqual([]);
  });
});
