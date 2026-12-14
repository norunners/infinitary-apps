import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import { isPhone, parsePairingLink } from "@shared/devices";
import { describe, expect, it } from "vitest";
import {
  BUILDER,
  claimWith,
  HOME_UID,
  iface,
  pairingFixture,
  shown,
} from "../../../tests/helpers/pairingFixtures";
import { createKeyIdentity, type KeyIdentity } from "./identity";

describe("device pairing", () => {
  const pairingAt = pairingFixture();

  it("reads a list saved before it recorded users and where devices joined from", () => {
    const { dir } = pairingAt();
    const device = createKeyIdentity("Firstmate device");
    const saved = {
      version: 1,
      devices: [{ id: "d1", kind: "view", name: "Air", pairedAt: 1, keyPin: device.pin }],
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "devices.json"), JSON.stringify(saved));
    const again = pairingAt(dir);
    expect(again.problems).toEqual([]);
    expect(again.pairing.list()).toEqual([
      {
        id: "d1",
        kind: "view",
        name: "Air",
        pairedAt: 1,
        abilities: { control: { on: true }, work: { on: false, fixed: "joined-before" } },
      },
    ]);
    expect(again.pairing.admit(shown(device))).toEqual({ id: "d1", kind: "view" });
  });

  it("finds whether a computer listed before that runs on this Mac from where it dials now", () => {
    const { dir } = pairingAt();
    const [builder, mini, tunneled] = ["builder", "mini", "tunneled"].map((name) =>
      createKeyIdentity(`Firstmate ${name}`),
    );
    const entry = (id: string, key: KeyIdentity | undefined) => ({
      id,
      kind: "work",
      name: id,
      pairedAt: 1,
      keyPin: key?.pin,
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "devices.json"),
      JSON.stringify({
        version: 1,
        devices: [entry("builder", builder), entry("mini", mini), entry("tunneled", tunneled)],
      }),
    );
    // One reaches this Mac only through this Mac's own SSH connection to it, which arrives on loopback.
    writeFileSync(
      join(dir, "ssh.json"),
      JSON.stringify({
        version: 1,
        devices: { tunneled: { address: "sam@studio.local", connection: "ssh" } },
      }),
    );
    const { pairing } = pairingAt(dir, undefined, {
      interfaces: () => ({ en0: [iface("192.168.1.10")] }),
    });
    expect(pairing.list().map((device) => device.onThisMac)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Not yet connected since this started, none is taken to be here.
    expect(["builder", "mini", "tunneled"].map((id) => pairing.onThisMac(id))).toEqual([
      false,
      false,
      false,
    ]);
    pairing.admit(shown(builder ?? null, "192.168.1.10"));
    pairing.admit(shown(mini ?? null, "192.168.1.30"));
    pairing.admit(shown(tunneled ?? null, "127.0.0.1"));
    expect(["builder", "mini", "tunneled"].map((id) => pairing.onThisMac(id))).toEqual([
      true,
      false,
      false,
    ]);
    // Where it dials from now: the same computer dialing from another Mac's address is not here.
    pairing.admit(shown(builder ?? null, "192.168.1.31"));
    expect(pairing.onThisMac("builder")).toBe(false);
    pairing.admit(shown(builder ?? null, "127.0.0.1"));
    expect(pairing.onThisMac("builder")).toBe(true);
    // Where a device joined from, once the list keeps it, is what counts.
    const studio = createKeyIdentity("Firstmate studio");
    const joined = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Studio",
      studio,
    );
    if (!joined.ok) throw new Error(joined.reason);
    pairing.admit(shown(studio, "127.0.0.1"));
    expect(pairing.onThisMac(joined.grant.deviceId)).toBe(false);
    expect(pairing.onThisMac("nobody")).toBe(false);
  });

  it("admits a device by the key it showed when it joined, as the kind the home set", () => {
    const { pairing } = pairingAt();
    const mini = createKeyIdentity("Firstmate device");
    const outcome = claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "Mini", mini);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { deviceId } = outcome.grant;
    // With where it joined from, which its work hears in its welcome.
    expect(pairing.admit(shown(mini))).toEqual({ id: deviceId, kind: "work", onThisMac: false });
    expect(pairing.holds(deviceId)).toBe(true);
    expect(pairing.admit(shown(null))).toBeNull();
    expect(pairing.admit(shown(createKeyIdentity("Firstmate device")))).toBeNull();
    // One entry per key: the same key cannot join twice, so Remove always cuts it off.
    expect(
      claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Mini again", mini),
    ).toMatchObject({ ok: false, refused: "paired" });
  });

  it("removes a device and tells its listeners before Remove returns", () => {
    const { pairing } = pairingAt();
    const device = createKeyIdentity("Firstmate device");
    const outcome = claimWith(
      pairing,
      pairing.invite({ kind: "view" }).link,
      "view",
      "Studio Mac",
      device,
    );
    if (!outcome.ok) throw new Error(outcome.reason);
    const { deviceId } = outcome.grant;
    const heldWhenTold: boolean[] = [];
    pairing.subscribe(() => heldWhenTold.push(pairing.holds(deviceId)));

    expect(pairing.remove(deviceId)).toMatchObject({ id: deviceId, name: "Studio Mac" });
    expect(heldWhenTold).toEqual([false]);
    expect(pairing.admit(shown(device))).toBeNull();
    expect(pairing.list()).toEqual([]);
    expect(() => pairing.remove(deviceId)).toThrow("No device with that id");
  });

  it("keeps the list and the key across a restart, private to this macOS user, with no code in it", () => {
    const { pairing, dir } = pairingAt();
    const link = pairing.invite({ kind: "view" }).link;
    const device = createKeyIdentity("Firstmate device");
    const outcome = claimWith(pairing, link, "view", "Studio Mac", device);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { pin } = pairing.identity();

    const again = pairingAt(dir).pairing;
    expect(again.list()).toEqual(pairing.list());
    expect(again.identity().pin).toBe(pin);
    expect(again.admit(shown(device))).toMatchObject({
      id: outcome.grant.deviceId,
    });
    // A restart forgets every open link.
    expect(claimWith(again, pairing.invite({ kind: "view" }).link)).toMatchObject({
      refused: "unknown",
    });

    expect(statSync(dir).mode & 0o777).toBe(0o700);
    for (const file of ["devices.json", "home-key.pem", "home-cert.pem"])
      expect(statSync(join(dir, file)).mode & 0o777, file).toBe(0o600);
    const saved = readFileSync(join(dir, "devices.json"), "utf8");
    expect(saved).toContain(device.pin);
    expect(saved).not.toContain(parsePairingLink(link).code);
  });

  it("admits nobody and changes nothing when its list cannot be read", () => {
    for (const written of ["{not json", JSON.stringify({ version: 2, devices: [] })]) {
      const { pairing, dir } = pairingAt();
      // The review of INF-5409: an empty list is no device; the first launch reads it so.
      expect(pairing.mayHoldDevices()).toBe(false);
      const device = createKeyIdentity("Firstmate device");
      const outcome = claimWith(
        pairing,
        pairing.invite({ kind: "view" }).link,
        "view",
        "Mac",
        device,
      );
      if (!outcome.ok) throw new Error(outcome.reason);
      writeFileSync(join(dir, "devices.json"), written);

      const broken = pairingAt(dir);
      expect(broken.problems).toHaveLength(1);
      expect(broken.pairing.any()).toBe(false);
      // A list that cannot be read may hold devices, so a first launch never reads it as untouched.
      expect(broken.pairing.mayHoldDevices()).toBe(true);
      expect(broken.pairing.admit(shown(device))).toBeNull();
      expect(broken.pairing.holds(outcome.grant.deviceId)).toBe(false);
      expect(() => broken.pairing.invite({ kind: "view" })).toThrow("cannot be read");
      expect(() => broken.pairing.remove(outcome.grant.deviceId)).toThrow("cannot be read");
      expect(readFileSync(join(dir, "devices.json"), "utf8")).toBe(written);
    }
  });

  it("keeps when each device was last seen, and which wait to be removed, beside the list", () => {
    const { pairing, dir, clock } = pairingAt();
    const link = pairing.invite({ kind: "work" }).link;
    const joined = claimWith(pairing, link, "work", "Mac mini");
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });
    pairing.seen(id, 7_000_000);
    pairing.seen("not-on-the-list", 7_000_000);
    pairing.removeWhenBack(id, true);
    expect(heard).toBe(1);
    expect(statSync(join(dir, "seen.json")).mode & 0o777).toBe(0o600);
    // The list an older app reads is the list it knows.
    expect(
      Object.keys(JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")).devices[0]),
    ).toEqual(["id", "kind", "name", "pairedAt", "user", "onThisMac", "keyPin"]);

    const again = pairingAt(dir, clock).pairing;
    expect(again.lastSeen(id)).toBe(7_000_000);
    expect(again.lastSeen("not-on-the-list")).toBeUndefined();
    expect(again.removingWhenBack(id)).toBe(true);
    again.removeWhenBack(id, false);
    expect(pairingAt(dir, clock).pairing.removingWhenBack(id)).toBe(false);
    again.removeWhenBack(id, true);
    again.remove(id);
    const after = pairingAt(dir, clock).pairing;
    expect(after.lastSeen(id)).toBeUndefined();
    expect(after.removingWhenBack(id)).toBe(false);
    expect(() => after.removeWhenBack(id, true)).toThrow("No device with that id");
  });

  it("keeps what each device said it is beside the list, where an older app never reads it", () => {
    const { pairing, dir, clock, problems } = pairingAt();
    const link = pairing.invite({ kind: "work" }).link;
    const joined = claimWith(pairing, link, "work", "Studio", undefined, { user: BUILDER });
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    // Before its first hello the list says nothing of what it is.
    expect(pairing.list()[0]).not.toHaveProperty("system");
    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });
    pairing.noteSystem(id, { system: "linux", chip: "x64" });
    pairing.noteSystem(id, { system: "linux", chip: "x64" });
    pairing.noteSystem("not-on-the-list", { system: "macos" });
    expect(heard).toBe(1);
    expect(pairing.list()[0]).toMatchObject({ id, system: "linux", chip: "x64" });
    expect(statSync(join(dir, "systems.json")).mode & 0o777).toBe(0o600);
    // The list an older app reads is the list it knows.
    expect(
      Object.keys(JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")).devices[0]),
    ).toEqual(["id", "kind", "name", "pairedAt", "user", "onThisMac", "keyPin"]);

    // A later hello that says only a chip keeps the system it said before.
    const again = pairingAt(dir, clock).pairing;
    expect(again.list()[0]).toMatchObject({ system: "linux", chip: "x64" });
    again.noteSystem(id, { chip: "arm64" });
    expect(pairingAt(dir, clock).pairing.list()[0]).toMatchObject({
      system: "linux",
      chip: "arm64",
    });
    again.remove(id);
    expect(JSON.parse(readFileSync(join(dir, "systems.json"), "utf8")).devices).toEqual({});
    expect(problems).toEqual([]);
  });

  // INF-9453, part fix-phone-class: whether a device is a phone is fixed by
  // the first system it declares (at pairing, or at its first hello for a
  // pre-systems device), and a later hello cannot flip it into or out of phone.
  it("keeps a paired phone a phone and a computer a computer across every system transition", () => {
    const ALL_SYSTEMS = ["ios", "macos", "linux", "windows"] as const;
    const ALL_HELLOS = [undefined, ...ALL_SYSTEMS] as const;

    // 1. Paired with an initial system: exhaustive over every initial system
    // and every 2-step hello sequence (4 * 5 * 5 = 100 cases).
    for (const initial of ALL_SYSTEMS) {
      for (const firstHello of ALL_HELLOS) {
        for (const secondHello of ALL_HELLOS) {
          const { pairing, dir, clock, problems } = pairingAt();
          const joined = pairing.claim(
            {
              code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
              kind: "mac",
              name: "Device",
              ...(initial === "ios" ? { system: initial } : { system: initial, user: BUILDER }),
            },
            shown(createKeyIdentity("Peer")),
          );
          if (!joined.ok) throw new Error(joined.reason);
          const id = joined.grant.deviceId;
          const expectedPhone = initial === "ios";

          for (const said of [firstHello, secondHello]) {
            const beforeProblems = problems.length;
            pairing.noteSystem(id, { ...(said ? { system: said } : {}), chip: "arm64" });
            const device = pairing.list().find((entry) => entry.id === id);
            expect(isPhone(device ?? {})).toBe(expectedPhone);
            expect(isPhone({ system: pairing.systemOf(id) })).toBe(expectedPhone);
            expect(device?.chip).toBe("arm64");
            const flipped = said !== undefined && (said === "ios") !== expectedPhone;
            expect(problems.length).toBe(beforeProblems + (flipped ? 1 : 0));
          }

          // Persisted across restart from disk.
          const reloaded = pairingAt(dir, clock).pairing;
          const persisted = reloaded.list().find((entry) => entry.id === id);
          expect(isPhone(persisted ?? {})).toBe(expectedPhone);
          expect(isPhone({ system: reloaded.systemOf(id) })).toBe(expectedPhone);
        }
      }
    }

    // 2. Paired before systems were kept: first hello fixes phone class across
    // every (firstHello, secondHello) pair (4 * 5 = 20 cases).
    for (const firstHello of ALL_SYSTEMS) {
      for (const secondHello of ALL_HELLOS) {
        const { pairing, dir, clock, problems } = pairingAt();
        const joined = claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Legacy");
        if (!joined.ok) throw new Error(joined.reason);
        const id = joined.grant.deviceId;
        const expectedPhone = firstHello === "ios";

        pairing.noteSystem(id, { system: firstHello });
        expect(problems).toEqual([]);
        expect(isPhone(pairing.list().find((entry) => entry.id === id) ?? {})).toBe(expectedPhone);

        pairing.noteSystem(id, secondHello ? { system: secondHello } : { chip: "arm64" });
        const flipped = secondHello !== undefined && (secondHello === "ios") !== expectedPhone;
        expect(problems).toHaveLength(flipped ? 1 : 0);

        const reloaded = pairingAt(dir, clock).pairing;
        expect(isPhone(reloaded.list().find((entry) => entry.id === id) ?? {})).toBe(expectedPhone);
        expect(isPhone({ system: reloaded.systemOf(id) })).toBe(expectedPhone);
      }
    }
  });

  // INF-4774's plan (captain's Approve and build): a phone's push registration
  // is kept beside its device entry, forgotten when the phone is removed,
  // and travels with the list across a restart.
  it("keeps where a phone's cards are pushed beside its entry, only for a phone, and forgets it with the entry", () => {
    const { pairing, dir, clock, problems } = pairingAt();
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
    const registration = {
      token: "5f3c8e1a9b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e",
      environment: "production" as const,
      // The relay's shape: an expiry in seconds, a dot, an HMAC-SHA256 in base64url.
      grant: `1797811200.${randomBytes(32).toString("base64url")}`,
      key: randomBytes(32).toString("base64url"),
    };
    expect(pairing.pushTargets()).toEqual([]);
    expect(pairing.setPush(phone.grant.deviceId, registration)).toEqual({ kept: true });
    expect(pairing.pushTargets()).toEqual([{ deviceId: phone.grant.deviceId, registration }]);
    expect(statSync(join(dir, "pushes.json")).mode & 0o777).toBe(0o600);
    expect(() => pairing.setPush(mac.grant.deviceId, registration)).toThrow(
      "Only a paired phone has its cards pushed.",
    );
    expect(() => pairing.setPush("not-on-the-list", registration)).toThrow();

    // A restart reads it again; the list an older app reads holds none of it.
    const again = pairingAt(dir, clock).pairing;
    expect(again.pushTargets()).toEqual([{ deviceId: phone.grant.deviceId, registration }]);
    const list = readFileSync(join(dir, "devices.json"), "utf8");
    for (const kept of Object.values(registration)) expect(list).not.toContain(kept);

    // The relay's word that a registration no longer works forgets only the
    // one it was sent with, not a newer grant the phone handed since.
    const renewed = {
      ...registration,
      grant: `1797897600.${randomBytes(32).toString("base64url")}`,
    };
    again.setPush(phone.grant.deviceId, renewed);
    again.forgetPush(phone.grant.deviceId, registration.grant);
    expect(again.pushTargets()).toEqual([
      { deviceId: phone.grant.deviceId, registration: renewed },
    ]);
    again.forgetPush(phone.grant.deviceId, renewed.grant);
    expect(again.pushTargets()).toEqual([]);
    // Handed again, the refused grant is not kept, and the phone hears it
    // must register anew; a new grant is kept.
    expect(again.setPush(phone.grant.deviceId, renewed)).toEqual({ kept: false });
    expect(again.pushTargets()).toEqual([]);
    expect(again.setPush(phone.grant.deviceId, registration)).toEqual({ kept: true });

    expect(again.setPush(phone.grant.deviceId, null)).toEqual({ kept: false });
    expect(again.pushTargets()).toEqual([]);
    again.setPush(phone.grant.deviceId, registration);
    again.remove(phone.grant.deviceId);
    expect(JSON.parse(readFileSync(join(dir, "pushes.json"), "utf8")).devices).toEqual({});
    expect(problems).toEqual([]);
  });

  it("keeps whether a phone takes withdrawals in a file an older app never reads, and forgets it with the registration", () => {
    const { pairing, dir, clock, problems } = pairingAt();
    const phone = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "Kun's iPhone",
        system: "ios",
      },
      shown(createKeyIdentity("Phone")),
    );
    if (!phone.ok) throw new Error("the phone joins");
    const id = phone.grant.deviceId;
    const registration = {
      token: "5f3c8e1a9b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e",
      environment: "production" as const,
      grant: `1797811200.${randomBytes(32).toString("base64url")}`,
      key: randomBytes(32).toString("base64url"),
    };
    expect(pairing.setPush(id, { ...registration, withdrawals: true })).toEqual({ kept: true });
    const first = pairing.pushTargets()[0];
    expect(first?.registration).toEqual({ ...registration, withdrawals: true });

    // pushes.json keeps the shape an older app reads, which refuses any field it does not know.
    const saved = JSON.parse(readFileSync(join(dir, "pushes.json"), "utf8"));
    expect(Object.keys(saved.devices[id]).sort()).toEqual([
      "at",
      "environment",
      "grant",
      "key",
      "token",
    ]);
    const sidecar = readFileSync(join(dir, "push-withdrawals.json"), "utf8");
    expect(JSON.parse(sidecar)).toEqual({ version: 1, devices: { [id]: saved.devices[id].at } });

    // A restart keeps it.
    clock.advance(60_000);
    const again = pairingAt(dir, clock).pairing;
    expect(again.pushTargets()[0]).toEqual(first);

    // A later registration without the flag whose sidecar write was lost
    // leaves the flag of the earlier one, which a restart does not take up,
    // even when both were handed within the same millisecond.
    again.setPush(id, { ...registration, withdrawals: true });
    const handedNow = readFileSync(join(dir, "push-withdrawals.json"), "utf8");
    again.setPush(id, registration);
    writeFileSync(join(dir, "push-withdrawals.json"), handedNow);
    const reopened = pairingAt(dir, clock).pairing;
    expect(reopened.pushTargets()[0]?.registration).toEqual(registration);
    writeFileSync(join(dir, "push-withdrawals.json"), sidecar);
    expect(pairingAt(dir, clock).pairing.pushTargets()[0]?.registration).toEqual(registration);
    // Registrations handed after a restart, at the same millisecond, are later still.
    reopened.setPush(id, { ...registration, withdrawals: true });
    const afterRestart = readFileSync(join(dir, "push-withdrawals.json"), "utf8");
    reopened.setPush(id, registration);
    writeFileSync(join(dir, "push-withdrawals.json"), afterRestart);
    expect(pairingAt(dir, clock).pairing.pushTargets()[0]?.registration).toEqual(registration);
    again.setPush(id, { ...registration, withdrawals: true });

    // A registration without the flag, null, and the relay's refusal each drop it.
    again.setPush(id, registration);
    expect(again.pushTargets()[0]?.registration).toEqual(registration);
    again.setPush(id, { ...registration, withdrawals: true });
    again.setPush(id, null);
    again.setPush(id, { ...registration, withdrawals: true });
    again.forgetPush(id, registration.grant);
    expect(JSON.parse(readFileSync(join(dir, "push-withdrawals.json"), "utf8")).devices).toEqual(
      {},
    );
    expect(problems).toEqual([]);
  });

  it("finishes a registration and a removal when which phones take withdrawals cannot be written, and tries again", () => {
    const { pairing, dir, problems } = pairingAt();
    const phone = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "Kun's iPhone",
        system: "ios",
      },
      shown(createKeyIdentity("Phone")),
    );
    if (!phone.ok) throw new Error("the phone joins");
    const id = phone.grant.deviceId;
    const registration = {
      token: "5f3c8e1a9b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e",
      environment: "production" as const,
      grant: `1797811200.${randomBytes(32).toString("base64url")}`,
      key: randomBytes(32).toString("base64url"),
    };
    // A folder where the file goes: its write fails.
    const file = join(dir, "push-withdrawals.json");
    mkdirSync(join(file, "blocking"), { recursive: true });
    expect(pairing.setPush(id, { ...registration, withdrawals: true })).toEqual({ kept: true });
    // The registration is kept; the flag is not, so the phone hears no withdrawal it was never saved to take.
    expect(pairing.pushTargets()[0]?.registration).toEqual(registration);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^could not keep whether a phone takes withdrawals: /);

    // Once it can be written, the next hand-over keeps it.
    rmSync(file, { recursive: true });
    pairing.setPush(id, { ...registration, withdrawals: true });
    expect(pairing.pushTargets()[0]?.registration).toEqual({ ...registration, withdrawals: true });

    // A phone that stops taking them stops at once, though the file cannot be
    // written; the next hand-over writes it.
    rmSync(file);
    mkdirSync(join(file, "blocking"), { recursive: true });
    pairing.setPush(id, registration);
    expect(pairing.pushTargets()[0]?.registration).toEqual(registration);
    expect(problems).toHaveLength(2);
    rmSync(file, { recursive: true });
    pairing.setPush(id, registration);
    expect(JSON.parse(readFileSync(file, "utf8")).devices).toEqual({});
    pairing.setPush(id, { ...registration, withdrawals: true });

    // A removal whose flag cannot be cleared still removes the phone.
    rmSync(file);
    mkdirSync(join(file, "blocking"), { recursive: true });
    pairing.remove(id);
    expect(pairing.list()).toEqual([]);
    expect(pairing.pushTargets()).toEqual([]);
    expect(problems).toHaveLength(3);
  });

  it("names every device a computer when what each one is cannot be read, and never writes over it", () => {
    const { pairing, dir, clock } = pairingAt();
    const joined = claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Laptop");
    if (!joined.ok) throw new Error(joined.reason);
    writeFileSync(join(dir, "systems.json"), "{ not json");
    const { pairing: again, problems } = pairingAt(dir, clock);
    expect(problems).toEqual([
      "What each device is cannot be read; Devices names each one a computer.",
    ]);
    again.noteSystem(joined.grant.deviceId, { system: "ios" });
    expect(again.list()[0]).not.toHaveProperty("system");
    expect(readFileSync(join(dir, "systems.json"), "utf8")).toBe("{ not json");
  });

  it("keeps the address a Mac was added at over Remote Login beside the list, and which device used its link", () => {
    const heard: (string | undefined)[] = [];
    const { pairing, dir, clock } = pairingAt(undefined, undefined, {
      onJoined: (device) => heard.push(device.remoteLogin),
    });
    const invite = pairing.invite({ kind: "work" }, { remoteLogin: "sam@mini.local" });
    expect(pairing.claimedBy(invite.id)).toBeUndefined();
    const joined = claimWith(pairing, invite.link, "work", "Mac mini", undefined, {
      from: "192.168.1.30",
    });
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    expect(pairing.claimedBy(invite.id)).toBe(id);
    expect(pairing.list()).toEqual([
      expect.objectContaining({ id, remoteLogin: "sam@mini.local" }),
    ]);
    // A link made any other way names no address.
    const plain = claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "iMac");
    if (!plain.ok) throw new Error(plain.reason);
    expect(pairing.list()[1]).not.toHaveProperty("remoteLogin");
    // The joined line hears where it was added.
    expect(heard).toEqual(["sam@mini.local", undefined]);
    // Beside the list, private, with how the device reaches this Mac: its own
    // dial to this Mac's address, since the link said nothing else.
    expect(statSync(join(dir, "ssh.json")).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(dir, "ssh.json"), "utf8"))).toEqual({
      version: 1,
      devices: { [id]: { address: "sam@mini.local", connection: "network" } },
    });
    expect(pairing.sshConnections()).toEqual([]);
    expect(
      Object.keys(JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")).devices[0]),
    ).toEqual(["id", "kind", "name", "pairedAt", "user", "onThisMac", "keyPin"]);
    const again = pairingAt(dir, clock).pairing;
    expect(again.list()[0]?.remoteLogin).toBe("sam@mini.local");
    expect(again.remove(id).remoteLogin).toBe("sam@mini.local");
    expect(
      pairingAt(dir, clock)
        .pairing.list()
        .map((device) => device.remoteLogin),
    ).toEqual([undefined]);
  });

  it("reads where a computer joins from off its link when the home found it over SSH, never off its socket", () => {
    const { pairing } = pairingAt();
    // Found to be another Mac, it joins with the home's own user number,
    // though a forwarded connection reaches this Mac from loopback.
    const elsewhere = pairing.invite(
      { kind: "work" },
      { remoteLogin: "sam@mini.local", locality: "elsewhere" },
    );
    const mini = claimWith(pairing, elsewhere.link, "work", "Mac mini", undefined, {
      user: { name: "sam", uid: HOME_UID },
      from: "127.0.0.1",
    });
    expect(mini).toMatchObject({ ok: true });
    // Found to be this Mac, the home's own user is refused wherever its
    // socket says it dialed from, and the link stays good for another user.
    const here = pairing.invite(
      { kind: "work" },
      { remoteLogin: "builder@this-mac.local", locality: "this-mac" },
    );
    expect(
      claimWith(pairing, here.link, "work", "This computer", undefined, {
        user: { name: "me", uid: HOME_UID },
        from: "192.168.1.30",
      }),
    ).toMatchObject({ ok: false, refused: "same-user" });
    expect(claimWith(pairing, here.link, "work", "Builder")).toMatchObject({ ok: true });
    expect(pairing.list().map(({ name, onThisMac }) => ({ name, onThisMac }))).toEqual([
      { name: "Mac mini", onThisMac: false },
      { name: "Builder", onThisMac: true },
    ]);
  });

  it("makes a link that reaches this Mac only through its own SSH connection, and keeps that with the computer", () => {
    const { pairing, dir, clock, problems } = pairingAt(undefined, undefined, {
      // This Mac has a private address; the link names loopback all the same.
      interfaces: () => ({ en0: [iface("192.168.1.20")] }),
    });
    const invite = pairing.invite(
      { kind: "work" },
      { remoteLogin: "sam@mini.local", via: "ssh", locality: "elsewhere" },
    );
    expect(parsePairingLink(invite.link)).toMatchObject({
      kind: "work",
      at: `127.0.0.1:${CONNECTION_PORT}`,
      via: "ssh",
    });
    // Only a computer that runs work, added by its address, reaches it that way.
    expect(() => pairing.invite({ kind: "work" }, { via: "ssh" })).toThrow(
      "Only a computer that runs work",
    );
    expect(() =>
      pairing.invite({ kind: "view" }, { remoteLogin: "sam@mini.local", via: "ssh" }),
    ).toThrow("Only a computer that runs work");
    const key = createKeyIdentity("Firstmate device");
    const joined = claimWith(pairing, invite.link, "work", "Mac mini", key, { from: "127.0.0.1" });
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    expect(pairing.list()).toEqual([
      expect.objectContaining({ id, remoteLogin: "sam@mini.local", onThisMac: false }),
    ]);
    expect(pairing.sshConnections()).toEqual([{ deviceId: id, address: "sam@mini.local" }]);
    expect(JSON.parse(readFileSync(join(dir, "ssh.json"), "utf8")).devices[id]).toEqual({
      address: "sam@mini.local",
      connection: "ssh",
    });
    // Its connection follows this Mac wherever it listens: a new port, or a
    // new address, is never an address it still looks for.
    pairing.admit(shown(key, "127.0.0.1", { address: "127.0.0.1", port: 47_000 }));
    expect(pairing.addressChanged(id, ["127.0.0.1:47001", "192.168.1.40:47001"])).toBe(false);
    // Kept across a restart.
    expect(pairingAt(dir, clock).pairing.sshConnections()).toEqual([
      { deviceId: id, address: "sam@mini.local" },
    ]);
    pairing.remove(id);
    expect(pairing.sshConnections()).toEqual([]);
    expect(pairingAt(dir, clock).pairing.sshConnections()).toEqual([]);
    expect(problems).toEqual([]);
  });

  it("keeps a computer on the list, out of reach, when how this Mac reaches it over SSH cannot be read", () => {
    const { pairing, dir, clock } = pairingAt();
    const invite = pairing.invite(
      { kind: "work" },
      { remoteLogin: "sam@mini.local", via: "ssh", locality: "elsewhere" },
    );
    const joined = claimWith(pairing, invite.link, "work", "Mac mini");
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    writeFileSync(join(dir, "ssh.json"), "{ not json");
    const unreadable = pairingAt(dir, clock);
    // Not reached over SSH, and never off the list or a new identity.
    expect(unreadable.pairing.sshConnections()).toEqual([]);
    expect(unreadable.pairing.holds(id)).toBe(true);
    expect(unreadable.pairing.list()).toEqual([
      expect.objectContaining({ id, name: "Mac mini", onThisMac: false }),
    ]);
    // And never written over, so a captain who mends the file finds it all there.
    const later = unreadable.pairing.invite({ kind: "work" }, { remoteLogin: "ann@studio.local" });
    expect(claimWith(unreadable.pairing, later.link, "work", "Studio")).toMatchObject({ ok: true });
    unreadable.pairing.remove(id);
    expect(readFileSync(join(dir, "ssh.json"), "utf8")).toBe("{ not json");
    expect(unreadable.problems).toEqual([
      "How this computer reaches the computers it added by their address cannot be read.",
      "How this computer reaches the computers it added by their address is kept as it was.",
    ]);
  });

  it("keeps where each device last reached this Mac, and says when this Mac's address changed since", () => {
    const { pairing, dir, clock } = pairingAt();
    const key = createKeyIdentity("Firstmate device");
    const joined = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Mac mini",
      key,
    );
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    const here = ["127.0.0.1:47000", "192.168.1.20:47000"];
    // Never in reach yet: nothing to say.
    expect(pairing.addressChanged(id, here)).toBe(false);
    // It reached this Mac where the connection listens now.
    pairing.admit(shown(key, "192.168.1.30", { address: "::ffff:192.168.1.20", port: 47_000 }));
    expect(pairing.addressChanged(id, here)).toBe(false);
    expect(statSync(join(dir, "reached.json")).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(dir, "reached.json"), "utf8"))).toEqual({
      version: 1,
      reached: { [id]: "192.168.1.20:47000" },
    });
    // The network gave this Mac another address: it still looks for the old one.
    const moved = ["127.0.0.1:47000", "192.168.1.31:47000"];
    expect(pairing.addressChanged(id, moved)).toBe(true);
    expect(pairingAt(dir, clock).pairing.addressChanged(id, moved)).toBe(true);
    // On no network nothing from another Mac reaches this one anywhere, and
    // while the connection listens nowhere there is nothing to compare.
    expect(pairing.addressChanged(id, ["127.0.0.1:47000"])).toBe(false);
    expect(pairing.addressChanged(id, [])).toBe(false);
    // Loopback is listened on whatever this Mac's address: only its port can move.
    pairing.admit(shown(key, "127.0.0.1", { address: "127.0.0.1", port: 47_000 }));
    expect(pairing.addressChanged(id, moved)).toBe(false);
    expect(pairing.addressChanged(id, ["127.0.0.1:47001"])).toBe(true);
    // Found again where this Mac is now, it looks for it there from then on.
    const found = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "work" }).link).code,
        kind: "work",
        name: "Mac mini",
        user: BUILDER,
        again: true,
      },
      shown(key, "127.0.0.1", { address: "127.0.0.1", port: 47_001 }),
    );
    expect(found).toMatchObject({ ok: true });
    expect(pairing.addressChanged(id, ["127.0.0.1:47001"])).toBe(false);
    // The list an older app reads is the list it knows; removed, it is forgotten.
    expect(
      Object.keys(JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")).devices[0]),
    ).toEqual(["id", "kind", "name", "pairedAt", "user", "onThisMac", "keyPin"]);
    pairing.remove(id);
    expect(JSON.parse(readFileSync(join(dir, "reached.json"), "utf8")).reached).toEqual({});
  });

  it("says macOS holds a computer joined from another Mac on the local network until it is first in reach", () => {
    const { pairing, dir, clock, problems } = pairingAt();
    // A computer joins from `from`, having dialed this Mac at `to`, through `link`.
    const joinAt = (
      to: string,
      from = "192.168.1.30",
      link = pairing.invite({ kind: "work" }).link,
      key = createKeyIdentity("Firstmate device"),
    ) => {
      const joined = pairing.claim(
        { code: parsePairingLink(link).code, kind: "work", name: "Mac mini", user: BUILDER },
        shown(key, from, { address: to, port: 47_000 }),
      );
      if (!joined.ok) throw new Error(joined.reason);
      return joined.grant.deviceId;
    };
    const held = joinAt("192.168.1.20");
    expect(pairing.heldOnLocalNetwork(held)).toBe(true);
    expect(pairingAt(dir, clock).pairing.heldOnLocalNetwork(held)).toBe(true);
    // A private network service's address is not the local network; this Mac's
    // own loopback is no dial macOS asks about, and another user on this Mac
    // dials it; this Mac's own SSH connection is no dial of that computer's.
    const tailnet = joinAt("100.101.7.3");
    const thisMac = joinAt("127.0.0.1", "127.0.0.1");
    const overSsh = joinAt(
      "127.0.0.1",
      "127.0.0.1",
      pairing.invite(
        { kind: "work" },
        { remoteLogin: "sam@mini.local", via: "ssh", locality: "elsewhere" },
      ).link,
    );
    for (const id of [tailnet, thisMac, overSsh])
      expect(pairing.heldOnLocalNetwork(id)).toBe(false);
    // A Mac that controls this Firstmate runs no work.
    const view = claimWith(pairing, pairing.invite({ kind: "view" }).link);
    if (!view.ok) throw new Error(view.reason);
    expect(pairing.heldOnLocalNetwork(view.grant.deviceId)).toBe(false);
    // In reach once, its work got through, and nothing holds it from then on.
    pairing.seen(held, clock.now());
    expect(pairing.heldOnLocalNetwork(held)).toBe(false);
    expect(pairingAt(dir, clock).pairing.heldOnLocalNetwork(held)).toBe(false);
    // While when each was last seen cannot be read, none reads as never in reach.
    const second = joinAt("10.0.0.20");
    expect(pairing.heldOnLocalNetwork(second)).toBe(true);
    expect(pairingAt(dir, clock).pairing.heldOnLocalNetwork(second)).toBe(true);
    writeFileSync(join(dir, "seen.json"), "{ not json");
    const unreadable = pairingAt(dir, clock);
    expect(unreadable.pairing.heldOnLocalNetwork(second)).toBe(false);
    expect(unreadable.problems).toEqual([
      "When devices were last seen cannot be read; Devices starts without it.",
    ]);
    expect(problems).toEqual([]);
  });

  it("keeps the address a computer was found again at over Remote Login", () => {
    const { pairing, dir, clock } = pairingAt();
    const key = createKeyIdentity("Firstmate device");
    const joined = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Mac mini",
      key,
    );
    if (!joined.ok) throw new Error(joined.reason);
    const id = joined.grant.deviceId;
    expect(pairing.list()[0]).not.toHaveProperty("remoteLogin");
    const invite = pairing.invite({ kind: "work" }, { remoteLogin: "sam@mini.local" });
    const found = pairing.claim(
      {
        code: parsePairingLink(invite.link).code,
        kind: "work",
        name: "Mac mini",
        user: BUILDER,
        again: true,
      },
      shown(key),
    );
    expect(found).toEqual({ ok: true, grant: joined.grant });
    expect(pairing.claimedBy(invite.id)).toBe(id);
    expect(pairingAt(dir, clock).pairing.list()).toEqual([
      expect.objectContaining({ id, remoteLogin: "sam@mini.local" }),
    ]);
  });

  it("listens for a computer removed while out of reach until it has heard it, three refusals or a month", () => {
    const { pairing, dir, clock } = pairingAt();
    const key = createKeyIdentity("Firstmate device");
    const joined = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Mac mini",
      key,
    );
    if (!joined.ok) throw new Error(joined.reason);
    clock.advance(10 * 60 * 1000);
    pairing.remove(joined.grant.deviceId, { farewell: true });
    // Nothing is paired, yet the home listens, and refuses that key.
    expect(pairing.any()).toBe(true);
    expect(pairing.admit(shown(key))).toBeNull();
    expect(pairingAt(dir, clock).pairing.any()).toBe(true);
    expect(pairing.admit(shown(key))).toBeNull();
    expect(pairing.admit(shown(key))).toBeNull();
    expect(pairing.any()).toBe(false);

    const second = createKeyIdentity("Firstmate device");
    const again = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Mac mini",
      second,
    );
    if (!again.ok) throw new Error(again.reason);
    clock.advance(10 * 60 * 1000);
    pairing.remove(again.grant.deviceId, { farewell: true });
    expect(pairing.any()).toBe(true);
    clock.advance(30 * 24 * 60 * 60 * 1000);
    expect(pairing.any()).toBe(false);
    // A removal it is told of at once keeps nothing.
    const third = claimWith(pairing, pairing.invite({ kind: "view" }).link);
    if (!third.ok) throw new Error(third.reason);
    clock.advance(10 * 60 * 1000);
    pairing.remove(third.grant.deviceId);
    expect(pairing.any()).toBe(false);
  });
});
