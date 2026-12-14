import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity, type KeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function pairingAt() {
  const pairing = new DevicePairing({
    dir: join(scratchDir("infinitary-pairing-phone-tailscale-"), "devices"),
    onProblem: () => {},
    interfaces: () => ({}),
    ownUid: 501,
  });
  made.push(pairing);
  return { pairing };
}

/** A request on a TLS socket where the device showed `device`'s key, from another computer on the network. */
const shown = (device: KeyIdentity) =>
  ({
    headers: {},
    socket: {
      remoteAddress: "192.168.1.30",
      getPeerX509Certificate: () => new X509Certificate(device.cert),
    },
  }) as unknown as IncomingMessage;

const claimWith = (pairing: DevicePairing, link: string, kind: string, name: string) =>
  pairing.claim(
    {
      code: parsePairingLink(link).code,
      kind,
      name,
      user: { name: "builder", uid: 502 },
    },
    shown(createKeyIdentity(name)),
  );

// The approved Tailscale marks plan's phone part: a phone says whether it is
// on Tailscale, and Your devices reads it on that phone's entry; only a
// paired phone says it, and it goes with the phone (docs/devices.md, "Who is
// on Tailscale").
it("keeps what a phone says of its own Tailscale on its entry, only for a phone, until it is removed", () => {
  const { pairing } = pairingAt();
  const phone = pairing.claim(
    {
      code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
      kind: "mac",
      name: "Kun's iPhone",
      system: "ios",
    },
    shown(createKeyIdentity("Phone")),
  );
  const mac = claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Laptop");
  if (!phone.ok || !mac.ok) throw new Error("both join");
  const entry = () => pairing.list().find((device) => device.id === phone.grant.deviceId);
  let told = 0;
  pairing.subscribe(() => told++);
  expect(entry()?.phoneTailscale).toBeUndefined();

  pairing.setPhoneTailscale(phone.grant.deviceId, { inApp: false, privateNetwork: false });
  expect(entry()?.phoneTailscale).toEqual({ inApp: false, privateNetwork: false });
  expect(told).toBe(1);
  // The same word again tells nobody; a new one does.
  pairing.setPhoneTailscale(phone.grant.deviceId, { inApp: false, privateNetwork: false });
  expect(told).toBe(1);
  pairing.setPhoneTailscale(phone.grant.deviceId, { inApp: true, privateNetwork: false });
  expect(entry()?.phoneTailscale).toEqual({ inApp: true, privateNetwork: false });
  expect(told).toBe(2);

  expect(() =>
    pairing.setPhoneTailscale(mac.grant.deviceId, { inApp: true, privateNetwork: true }),
  ).toThrow("Only a paired phone says its own Tailscale.");
  expect(pairing.list().find((device) => device.id === mac.grant.deviceId)?.phoneTailscale).toBe(
    undefined,
  );
  expect(() =>
    pairing.setPhoneTailscale("not-on-the-list", { inApp: true, privateNetwork: true }),
  ).toThrow("No device with that id is on the list.");

  pairing.remove(phone.grant.deviceId);
  const back = pairing.claim(
    {
      code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
      kind: "mac",
      name: "Kun's iPhone",
      system: "ios",
    },
    shown(createKeyIdentity("Phone again")),
  );
  if (!back.ok) throw new Error("joins again");
  expect(pairing.list().every((device) => device.phoneTailscale === undefined)).toBe(true);
});
