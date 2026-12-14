import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { deviceKindSchema, parsePairingLink } from "@shared/devices";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity, type KeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

function shown(key: KeyIdentity | null): IncomingMessage {
  return {
    headers: {},
    socket: {
      remoteAddress: "192.168.1.30",
      getPeerX509Certificate: () => (key ? new X509Certificate(key.cert) : undefined),
    },
  } as unknown as IncomingMessage;
}

// The approved enterprise policy (docs/devices.md): while remote access is
// off, admission refuses every device, including ones the home already paired.
it("suspends admission for every enrolled kind without changing the saved list", () => {
  let restricted = false;
  const pairing = new DevicePairing({
    dir: scratchDir("policy-admission-"),
    remoteAccessDisabled: () => restricted,
    interfaces: () => ({}),
  });
  try {
    const enrolled = deviceKindSchema.options.map((kind) => {
      const key = createKeyIdentity(`Studio ${kind}`);
      const { code } = parsePairingLink(pairing.invite({ kind }).link);
      const outcome = pairing.claim(
        { code, kind, name: `Studio ${kind}`, user: { name: "builder", uid: 502 } },
        shown(key),
      );
      if (!outcome.ok) throw new Error(outcome.reason);
      return { key, id: outcome.grant.deviceId, kind };
    });
    const left = pairing.invite({ kind: "mac" });
    const waiting = {
      code: parsePairingLink(left.link).code,
      kind: "mac",
      name: "Office Mac",
      user: { name: "builder", uid: 502 },
    };
    const notEnrolled = createKeyIdentity("Office Mac");
    restricted = true;
    for (const { key, kind } of enrolled) {
      expect(pairing.admit(shown(key)), kind).toBeNull();
      expect(() => pairing.invite({ kind })).toThrow("Your organization turned off remote access");
    }
    for (const key of [notEnrolled, null]) expect(pairing.admit(shown(key))).toBeNull();
    expect(pairing.claim(waiting, shown(notEnrolled))).toMatchObject({ ok: false });
    expect(
      pairing
        .list()
        .map(({ id }) => id)
        .sort(),
    ).toEqual(enrolled.map(({ id }) => id).sort());
    restricted = false;
    for (const { id, key } of enrolled) expect(pairing.admit(shown(key))?.id).toBe(id);
    expect(pairing.claim(waiting, shown(notEnrolled))).toMatchObject({ ok: true });
  } finally {
    pairing.dispose();
  }
});
