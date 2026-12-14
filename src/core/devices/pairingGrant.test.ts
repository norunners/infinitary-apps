import { X509Certificate } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { AbilityChoice } from "@shared/deviceAbilities";
import { parsePairingLink } from "@shared/devices";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

/**
 * Choosing what a computer can do as it is added (docs/devices.md,
 * "Choosing what it can do"; INF-9920's spec, part 2: "the first mate's
 * computer keeps answers with the link so a join never grants more than the
 * form allowed"), on the real pairing with its files on disk.
 */

const HOME_UID = 501;
const BUILDER = { name: "builder", uid: 502 };

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function pairingAt(options: { abilitiesUnreadable?: boolean } = {}) {
  const dir = join(scratchDir("infinitary-pairing-grant-"), "devices");
  if (options.abilitiesUnreadable) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "abilities.json"), "{ not json");
  }
  let now = 5_000_000;
  const pairing = new DevicePairing({
    dir,
    now: () => now++,
    schedule: () => () => {},
    onProblem: () => {},
    interfaces: () => ({}),
    ownUid: HOME_UID,
  });
  made.push(pairing);
  return pairing;
}

const shown = (from: string) =>
  ({
    headers: {},
    socket: {
      remoteAddress: from,
      getPeerX509Certificate: () =>
        new X509Certificate(createKeyIdentity("Infinitary device").cert),
    },
  }) as unknown as IncomingMessage;

/**
 * Every way a device can use a link made for a computer, with the parts its
 * kind has, typed from docs/devices.md, "Joining" and "A computer that only
 * controls" rather than read from the code under test.
 */
const JOINS: {
  name: string;
  body: Record<string, unknown>;
  from: string;
  parts: AbilityChoice;
}[] = [
  {
    name: "Infinitary at its first launch on another Mac",
    body: { kind: "mac", user: BUILDER, window: true },
    from: "192.168.1.30",
    parts: { control: true, work: true },
  },
  {
    name: "a command's work mode on another computer",
    body: { kind: "mac", user: BUILDER },
    from: "192.168.1.30",
    parts: { control: true, work: true },
  },
  {
    name: "a Windows PC at its first launch",
    body: {
      kind: "mac",
      user: { name: "Kun Chen", sid: "S-1-5-21-3623811015-3361044348-30300820-1001" },
      window: true,
      system: "windows",
    },
    from: "192.168.1.31",
    parts: { control: true, work: true },
  },
  {
    name: "a desktop with a first mate of its own, which only controls",
    body: { kind: "mac", user: BUILDER, window: true, controls: true },
    from: "192.168.1.32",
    parts: { control: true, work: false },
  },
  {
    name: "a phone",
    body: { kind: "mac", system: "ios" },
    from: "192.168.1.33",
    parts: { control: true, work: false },
  },
  {
    name: "a second app on this computer",
    body: { kind: "mac", user: BUILDER, window: true },
    from: "127.0.0.1",
    parts: { control: true, work: false },
  },
  {
    name: "the work mode as another user on this computer",
    body: { kind: "mac", user: BUILDER },
    from: "127.0.0.1",
    parts: { control: false, work: true },
  },
];

const GRANTS: { name: string; abilities?: AbilityChoice; can?: "control" | "work" }[] = [
  { name: "both switches on" },
  { name: "only Can control on", abilities: { control: true, work: false }, can: "control" },
  { name: "only Can take work on", abilities: { control: false, work: true }, can: "work" },
];

describe("choosing what a computer can do as it is added", () => {
  // Formal verification, bounded check: every grant the form can send x every
  // way a device can use a link for a computer x the switches file readable
  // or not (42 cases), each run on the real DevicePairing.
  it("never lets a join do anything its link's form turned off", () => {
    let cases = 0;
    for (const unreadable of [false, true])
      for (const grant of GRANTS)
        for (const join of JOINS) {
          const at = `${grant.name}, ${join.name}, switches file ${unreadable ? "unreadable" : "readable"}`;
          const pairing = pairingAt({ abilitiesUnreadable: unreadable });
          const allowed = grant.abilities ?? { control: true, work: true };
          const link = pairing.invite({
            kind: "mac",
            ...(join.body.system === "ios" ? { phone: true } : {}),
            ...(grant.abilities && join.body.system !== "ios"
              ? { abilities: grant.abilities }
              : {}),
          }).link;
          // A phone's link is never made with a choice, since a phone has one part.
          const expected =
            join.body.system === "ios"
              ? join.parts
              : {
                  control: join.parts.control && allowed.control,
                  work: join.parts.work && allowed.work,
                };
          const outcome = pairing.claim(
            { code: parsePairingLink(link).code, name: "Mac mini", ...join.body },
            shown(join.from),
          );
          cases++;
          if (!expected.control && !expected.work) {
            expect(outcome, at).toMatchObject({ ok: false, refused: "kind" });
            expect(pairing.list(), at).toEqual([]);
            continue;
          }
          expect(outcome, at).toMatchObject({ ok: true });
          const [device] = pairing.list();
          expect(
            { control: device?.abilities?.control.on, work: device?.abilities?.work.on },
            at,
          ).toEqual(expected);
        }
    expect(cases).toBe(42);
  });

  it("names the one part left on in the link, and nothing when the form left both on", () => {
    const pairing = pairingAt();
    expect(parsePairingLink(pairing.invite({ kind: "mac" }).link).can).toBeUndefined();
    expect(
      parsePairingLink(
        pairing.invite({ kind: "mac", abilities: { control: true, work: true } }).link,
      ).can,
    ).toBeUndefined();
    const work = pairing.invite({
      kind: "mac",
      command: "another-mac",
      abilities: { control: false, work: true },
    });
    expect(parsePairingLink(work.link).can).toBe("work");
    expect(
      parsePairingLink(
        pairing.invite({ kind: "mac", abilities: { control: true, work: false } }).link,
      ).can,
    ).toBe("control");
  });

  it("makes no link with a choice for a phone or another user, which each have one part", () => {
    const pairing = pairingAt();
    expect(() =>
      pairing.invite({ kind: "mac", phone: true, abilities: { control: false, work: true } }),
    ).toThrow();
    expect(() =>
      pairing.invite({
        kind: "work",
        command: "another-user",
        abilities: { control: false, work: true },
      }),
    ).toThrow();
  });
});
