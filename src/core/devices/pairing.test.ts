import { existsSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import {
  deviceRunsWork,
  grantRoutes,
  PAIRING_LINK_ALSO_MAX,
  parsePairingLink,
} from "@shared/devices";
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
import type { DevicePairing } from "./pairing";

/**
 * Pairing invitations, claims and finding the home again (docs/devices.md).
 * The saved-device cases are in pairingRecords.test.ts. The whole
 * join over TLS is src/core/connection/connection.test.ts.
 */

describe("device pairing", () => {
  const pairingAt = pairingFixture();

  // INF-64 piece 2: first-phone discovery must track the actual invitation's lifetime.
  it("offers phone discovery only for unspent direct invitations, until Stop or expiry", () => {
    const { pairing, clock } = pairingAt();
    const seen: boolean[] = [];
    const off = pairing.subscribe(() => seen.push(pairing.phoneMayJoin()));
    expect(pairing.phoneMayJoin()).toBe(false);
    const work = pairing.invite({ kind: "work" });
    expect(pairing.phoneMayJoin()).toBe(false);
    pairing.stop(work.id);
    const remote = pairing.invite({ kind: "mac" }, { via: "ssh", remoteLogin: "test-mac.local" });
    expect(pairing.phoneMayJoin()).toBe(false);
    pairing.stop(remote.id);
    const direct = pairing.invite({ kind: "mac" });
    expect(seen.at(-1)).toBe(true);
    pairing.stop(direct.id);
    expect(seen.at(-1)).toBe(false);
    const view = pairing.invite({ kind: "view" });
    expect(seen.at(-1)).toBe(true);
    claimWith(pairing, view.link);
    expect(seen.at(-1)).toBe(false);
    pairing.invite({ kind: "mac" });
    clock.advance(10 * 60 * 1000);
    expect(seen.at(-1)).toBe(false);
    off();
  });

  it("makes a link that names this home's key, loopback by default, good for ten minutes", () => {
    const { pairing, clock } = pairingAt();
    expect(pairing.any()).toBe(false);
    const invite = pairing.invite({ kind: "view" });
    expect(invite).toMatchObject({ kind: "view", expiresAt: clock.now() + 10 * 60 * 1000 });
    expect(parsePairingLink(invite.link)).toMatchObject({
      kind: "view",
      at: `127.0.0.1:${CONNECTION_PORT}`,
      key: pairing.identity().pin,
    });
    expect(
      parsePairingLink(pairing.invite({ kind: "work", at: "mac.tail.ts.net:9" }).link),
    ).toMatchObject({ kind: "work", at: "mac.tail.ts.net:9" });
    expect(pairing.any()).toBe(true);
  });

  it("tells its listeners when a link opens and when it expires", () => {
    const { pairing, clock } = pairingAt();
    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });
    pairing.invite({ kind: "view" });
    expect(heard).toBe(1);
    clock.advance(10 * 60 * 1000 - 1);
    expect(pairing.any()).toBe(true);
    clock.advance(1);
    expect(heard).toBe(2);
    expect(pairing.any()).toBe(false);
  });

  it("spends a link on its first use and refuses it after, or once it expires", () => {
    const { pairing, clock } = pairingAt();
    const first = pairing.invite({ kind: "view" }).link;
    const outcome = claimWith(pairing, first);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.grant).toMatchObject({ kind: "view" });
    expect(claimWith(pairing, first)).toMatchObject({ ok: false, refused: "used" });

    const late = pairing.invite({ kind: "view" }).link;
    clock.advance(10 * 60 * 1000);
    expect(claimWith(pairing, late)).toMatchObject({ ok: false, refused: "expired" });
    expect(
      pairing.claim(
        { code: "C".repeat(43), kind: "view", name: "Studio Mac" },
        shown(createKeyIdentity("x")),
      ),
    ).toMatchObject({ ok: false, refused: "unknown" });
    expect(pairing.list()).toHaveLength(1);
  });

  it("spends a link only when used well: right kind, a key of the device's own, a body it reads", () => {
    const { pairing } = pairingAt();
    const link = pairing.invite({ kind: "work" }).link;
    expect(claimWith(pairing, link, "view")).toMatchObject({ ok: false, refused: "kind" });
    expect(claimWith(pairing, link, "work", "Mini", null)).toMatchObject({
      ok: false,
      refused: "unproven",
    });
    for (const body of [
      undefined,
      "text",
      { code: parsePairingLink(link).code, kind: "work" },
      { code: parsePairingLink(link).code, kind: "work", name: "a‮b" },
      { code: parsePairingLink(link).code, kind: "work", name: "x".repeat(65) },
      { code: parsePairingLink(link).code, kind: "work", name: "Mini", extra: true },
      // A computer that runs work must say the macOS user it runs as.
      { code: parsePairingLink(link).code, kind: "work", name: "Mini" },
      { code: parsePairingLink(link).code, kind: "work", name: "Mini", user: { name: "x" } },
      {
        code: parsePairingLink(link).code,
        kind: "work",
        name: "Mini",
        // A name may hold a space inside it, as Windows' do, never at its ends.
        user: { name: "a b ", uid: 502 },
      },
    ])
      expect(pairing.claim(body, shown(createKeyIdentity("x")))).toMatchObject({
        ok: false,
        refused: "malformed",
      });
    expect(claimWith(pairing, link, "work", "  Mini  ")).toMatchObject({
      ok: true,
      grant: { kind: "work" },
    });
    expect(pairing.list().map(({ name, kind, user }) => ({ name, kind, user }))).toEqual([
      { name: "Mini", kind: "work", user: "builder" },
    ]);
  });

  it("refuses work run as the home's own user on this Mac, and keeps the link for another user", () => {
    const interfaces = () => ({ en0: [iface("192.168.1.20")] });
    const { pairing } = pairingAt(undefined, undefined, { interfaces });
    const link = pairing.invite({ kind: "work" }).link;
    const asHome = { name: "sam", uid: HOME_UID };
    // From this Mac, by loopback or by its own address, as the home's own user.
    for (const from of ["127.0.0.1", "::ffff:127.0.0.1", "::1", "192.168.1.20"])
      expect(
        claimWith(pairing, link, "work", "MacBook Pro", undefined, { user: asHome, from }),
        from,
      ).toMatchObject({ ok: false, refused: "same-user" });
    expect(pairing.list()).toEqual([]);
    // The link was not spent: another user on this Mac joins with it.
    expect(
      claimWith(pairing, link, "work", "MacBook Pro", undefined, { from: "127.0.0.1" }),
    ).toMatchObject({ ok: true, grant: { kind: "work" } });
    expect(pairing.list()).toEqual([
      expect.objectContaining({ kind: "work", user: "builder", onThisMac: true }),
    ]);
  });

  // INF-4260's plan, piece 10 (the captain: "Yes, as part of piece 10"): a
  // second Windows account on the home's own PC runs its work, and the home's
  // own account, which Windows names by its identifier, is refused.
  it("refuses work run as the home's own Windows account on this PC, and lets another account join", () => {
    const own = "S-1-5-21-1004336348-1177238915-682003330-1001";
    let read: string | null | undefined;
    const { pairing } = pairingAt(undefined, undefined, { ownSid: () => read });
    const link = pairing.invite({ kind: "work" }).link;
    const here = { from: "127.0.0.1" } as const;
    const asHome = { user: { name: "Kun Chen", sid: own }, ...here };
    const another = { user: { name: "builder", sid: own.replace(/1001$/, "1002") }, ...here };
    // Before the home read its own, no account is let in: it might be the home's.
    expect(claimWith(pairing, link, "work", "PC", undefined, another)).toMatchObject({
      ok: false,
      refused: "same-user",
    });
    read = own;
    expect(claimWith(pairing, link, "work", "PC", undefined, asHome)).toMatchObject({
      ok: false,
      refused: "same-user",
    });
    expect(claimWith(pairing, link, "work", "PC", undefined, another)).toMatchObject({
      ok: true,
      grant: { kind: "work" },
    });
    expect(pairing.list()).toEqual([
      expect.objectContaining({ kind: "work", user: "builder", onThisMac: true }),
    ]);
  });

  it("joins another Mac as a Mac, by its window or its work, and a link for a Mac used on this Mac as a second app or another user", () => {
    const told: { name: string; window: boolean }[] = [];
    const { pairing } = pairingAt(undefined, undefined, {
      onJoined: (device, _found, _again, window) => told.push({ name: device.name, window }),
    });
    const asHome = { name: "sam", uid: HOME_UID };
    // From another Mac, at its first launch or by its work mode, as any user:
    // a Mac, which both controls and runs work.
    expect(
      claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Air", undefined, {
        window: true,
        user: asHome,
      }),
    ).toMatchObject({ ok: true, grant: { kind: "mac" } });
    expect(claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Mini")).toMatchObject({
      ok: true,
      grant: { kind: "mac" },
    });
    // On this Mac: Firstmate at a second app's first launch only controls,
    // whoever runs it; its work mode as another user only runs work, and as
    // the home's own user is refused, keeping the link.
    const here = { from: "127.0.0.1" } as const;
    expect(
      claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Second app", undefined, {
        ...here,
        window: true,
        user: asHome,
      }),
    ).toMatchObject({ ok: true, grant: { kind: "view" } });
    const link = pairing.invite({ kind: "mac" }).link;
    expect(
      claimWith(pairing, link, "mac", "MacBook Pro", undefined, { ...here, user: asHome }),
    ).toMatchObject({ ok: false, refused: "same-user" });
    expect(claimWith(pairing, link, "mac", "MacBook Pro", undefined, here)).toMatchObject({
      ok: true,
      grant: { kind: "work" },
    });
    expect(pairing.list().map(({ name, kind, user }) => ({ name, kind, user }))).toEqual([
      { name: "Air", kind: "mac", user: "sam" },
      { name: "Mini", kind: "mac", user: "builder" },
      { name: "Second app", kind: "view", user: undefined },
      { name: "MacBook Pro", kind: "work", user: "builder" },
    ]);
    // The home hears which joined from its own first launch, with its window.
    expect(told).toEqual([
      { name: "Air", window: true },
      { name: "Mini", window: false },
      { name: "Second app", window: true },
      { name: "MacBook Pro", window: false },
    ]);
    // A Mac says its user; Firstmate at its first launch takes no link for another user.
    expect(
      pairing.claim(
        {
          code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
          kind: "mac",
          name: "X",
        },
        shown(createKeyIdentity("Firstmate device")),
      ),
    ).toMatchObject({ ok: false, refused: "malformed" });
    expect(
      claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "X", undefined, {
        window: true,
      }),
    ).toMatchObject({ ok: false, refused: "kind" });
  });

  // The several first mates plan (docs/devices.md, "A computer that only
  // controls"): a computer that hosts its own first mate or runs work for
  // another joins with a link made for a Mac as one that only controls.
  it("joins a computer that says it only controls as one, and refuses a field it does not know before spending the link", () => {
    const { pairing } = pairingAt();
    const link = pairing.invite({ kind: "mac" }).link;
    const body = {
      code: parsePairingLink(link).code,
      kind: "mac",
      name: "Mac mini",
      user: { name: "sam", uid: HOME_UID },
      window: true,
    };
    const device = createKeyIdentity("Firstmate device");
    // An older home knows no `controls`: its strict request refuses a field it does not
    // know, as this one refuses one it does not, and the link stays for the join as before.
    expect(pairing.claim({ ...body, later: true }, shown(device))).toMatchObject({
      ok: false,
      refused: "malformed",
    });
    expect(pairing.claim({ ...body, controls: true }, shown(device))).toMatchObject({
      ok: true,
      grant: { kind: "view" },
    });
    expect(pairing.list()).toEqual([expect.objectContaining({ name: "Mac mini", kind: "view" })]);
    // Without it, the same kind of link joins as a Mac, which runs work too.
    expect(
      claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Air", undefined, {
        window: true,
      }),
    ).toMatchObject({ ok: true, grant: { kind: "mac" } });
  });

  // INF-4260 piece 9: a Windows PC joins with its window and says its security
  // identifier in place of a user number. Piece 10: it then runs work too, as
  // a Mac that joined by its window does ("A PC joined as a window can also
  // run work, with no new link").
  it("joins a Windows PC's window as a computer that controls and runs work, by its identifier and a name with a space", () => {
    const { pairing } = pairingAt();
    const windowsClaim = (user: unknown) =>
      pairing.claim(
        {
          code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
          kind: "mac",
          name: "DESKTOP-7QK2M1",
          user,
          window: true,
          system: "windows",
        },
        shown(createKeyIdentity("Firstmate device")),
      );
    const kunChen = { name: "Kun Chen", sid: "S-1-5-21-3623811015-3361044348-30300820-1001" };
    expect(windowsClaim(kunChen)).toMatchObject({ ok: true, grant: { kind: "mac" } });
    expect(pairing.list()).toEqual([
      expect.objectContaining({ name: "DESKTOP-7QK2M1", kind: "mac", system: "windows" }),
    ]);
    // The number Node gives a Windows user, -1, is no identity.
    expect(windowsClaim({ name: "Kun Chen", uid: -1 })).toMatchObject({
      ok: false,
      refused: "malformed",
    });
  });

  // INF-64 piece 1: a phone joins as a view whichever link it used, so it is never under Runs on.
  it("joins a phone as a view by a link for a Mac or an older view, never as a computer that runs work", () => {
    const { pairing } = pairingAt();
    const phoneClaim = (
      link: string,
      kind: string,
      name: string,
      device = createKeyIdentity("Phone"),
    ) =>
      pairing.claim(
        { code: parsePairingLink(link).code, kind, name, system: "ios" },
        shown(device),
      );
    // Dialing from another address, as a phone on Wi-Fi does, and no user to say.
    expect(phoneClaim(pairing.invite({ kind: "mac" }).link, "mac", "Kun's iPhone")).toMatchObject({
      ok: true,
      grant: { kind: "view" },
    });
    // An older home's link for a view joins it the same way.
    expect(phoneClaim(pairing.invite({ kind: "view" }).link, "view", "iPad")).toMatchObject({
      ok: true,
      grant: { kind: "view" },
    });
    // The link for another user here is not for a phone, and stays open.
    const work = pairing.invite({ kind: "work" }).link;
    expect(phoneClaim(work, "work", "Nope")).toMatchObject({ ok: false, refused: "kind" });
    const listed = pairing.list();
    expect(listed.map(({ name, kind, system }) => ({ name, kind, system }))).toEqual([
      { name: "Kun's iPhone", kind: "view", system: "ios" },
      { name: "iPad", kind: "view", system: "ios" },
    ]);
    // So nothing a project could run on is on the list.
    expect(listed.some((device) => deviceRunsWork(device.kind))).toBe(false);
    // The same key joining twice is one entry, as for any device.
    const phone = createKeyIdentity("Phone");
    expect(phoneClaim(pairing.invite({ kind: "mac" }).link, "mac", "A", phone)).toMatchObject({
      ok: true,
    });
    expect(phoneClaim(pairing.invite({ kind: "mac" }).link, "mac", "A", phone)).toMatchObject({
      ok: false,
      refused: "paired",
    });
  });

  it("lets a phone find this Mac again with a link for a Mac, keeping it a view", () => {
    const { pairing } = pairingAt();
    const phone = createKeyIdentity("Phone");
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "iPhone",
        system: "ios",
      },
      shown(phone),
    );
    expect(joined).toMatchObject({ ok: true, grant: { kind: "view" } });
    const again = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "iPhone",
        system: "ios",
        again: true,
      },
      shown(phone),
    );
    expect(again).toMatchObject({ ok: true, grant: { kind: "view" } });
    expect(pairing.list()).toEqual([expect.objectContaining({ kind: "view", system: "ios" })]);
    // A view that never said it is a phone still cannot use a link for a Mac to find it again.
    const air = createKeyIdentity("Infinitary device");
    claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Air", air);
    expect(
      pairing.claim(
        {
          code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
          kind: "mac",
          name: "Air",
          user: BUILDER,
          again: true,
        },
        shown(air),
      ),
    ).toMatchObject({ ok: false, refused: "kind" });
  });

  it("hands Leave from a Mac that runs work to Remove, so its work comes first, and still says it left", () => {
    const left: string[] = [];
    const handed: string[] = [];
    const { pairing } = pairingAt(undefined, undefined, {
      onLeft: (device) => left.push(device.name),
      leaveWithWork: (device) => {
        handed.push(device.name);
        return true;
      },
    });
    const air = claimWith(pairing, pairing.invite({ kind: "mac" }).link, "mac", "Air");
    const view = claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Old Air");
    if (!air.ok || !view.ok) throw new Error("did not join");
    pairing.leave(air.grant.deviceId);
    // Remove's to finish: it stays on the list until its work is here.
    expect(handed).toEqual(["Air"]);
    expect(pairing.list().map((device) => device.name)).toEqual(["Air", "Old Air"]);
    // One that only controls is off the list at once.
    pairing.leave(view.grant.deviceId);
    expect(handed).toEqual(["Air"]);
    expect(pairing.list().map((device) => device.name)).toEqual(["Air"]);
    expect(left).toEqual(["Air", "Old Air"]);
  });

  it("keeps the kind of a computer that finds this Mac again with a link for a Mac", () => {
    const { pairing } = pairingAt();
    const mini = createKeyIdentity("Firstmate device");
    const joined = claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "Mini", mini);
    expect(joined).toMatchObject({ ok: true, grant: { kind: "work" } });
    const again = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "Mini",
        user: BUILDER,
        again: true,
      },
      shown(mini),
    );
    // A Mac added before a Mac could do both gains nothing until it is added again.
    expect(again).toMatchObject({ ok: true, grant: { kind: "work" } });
    expect(pairing.list()).toEqual([expect.objectContaining({ name: "Mini", kind: "work" })]);
    // One that only controls never finds this Mac with a link for one that runs work.
    const air = createKeyIdentity("Firstmate device");
    claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Air", air);
    expect(
      pairing.claim(
        {
          code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
          kind: "mac",
          name: "Air",
          user: BUILDER,
          again: true,
        },
        shown(air),
      ),
    ).toMatchObject({ ok: false, refused: "kind" });
  });

  it("lets another Mac run work as any user, and a view on this Mac as the home's own", () => {
    const { pairing } = pairingAt();
    const sameNumber = { name: "sam", uid: HOME_UID };
    expect(
      claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "Mini", undefined, {
        user: sameNumber,
      }),
    ).toMatchObject({ ok: true });
    expect(
      claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "Second app", undefined, {
        from: "127.0.0.1",
      }),
    ).toMatchObject({ ok: true });
    expect(pairing.list().map(({ name, user, onThisMac }) => ({ name, user, onThisMac }))).toEqual([
      { name: "Mini", user: "sam", onThisMac: false },
      { name: "Second app", user: undefined, onThisMac: true },
    ]);
  });

  it("closes an open link with Stop it, and leaves a used one as it was", () => {
    const { pairing } = pairingAt();
    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });
    const open = pairing.invite({ kind: "view" });
    pairing.stop(open.id);
    expect(heard).toBe(2);
    expect(pairing.any()).toBe(false);
    expect(claimWith(pairing, open.link)).toMatchObject({ ok: false, refused: "unknown" });

    const used = pairing.invite({ kind: "view" });
    expect(claimWith(pairing, used.link)).toMatchObject({ ok: true });
    pairing.stop(used.id);
    pairing.stop("no-such-link");
    expect(claimWith(pairing, used.link)).toMatchObject({ ok: false, refused: "used" });
    expect(pairing.list()).toHaveLength(1);
  });

  it("says who joined once the list holds it, and nothing of the link", () => {
    const joined: { name: string; listed: number }[] = [];
    const { pairing } = pairingAt(undefined, undefined, {
      onJoined: (device) => {
        expect(device).not.toHaveProperty("keyPin");
        joined.push({ name: device.name, listed: pairing.list().length });
      },
    });
    const link = pairing.invite({ kind: "view" }).link;
    expect(claimWith(pairing, link, "view", "MacBook Air")).toMatchObject({ ok: true });
    expect(claimWith(pairing, link, "view", "MacBook Air")).toMatchObject({ ok: false });
    expect(joined).toEqual([{ name: "MacBook Air", listed: 1 }]);
  });

  // INF-1156 accepted option A: phone-only preference, with every local fallback retained.
  it("prefers private addresses only for phone invitations and falls back locally", () => {
    let interfaces = { en0: [iface("192.168.1.20")], utun4: [iface("100.101.7.3")] };
    const { pairing } = pairingAt(undefined, undefined, { interfaces: () => interfaces });
    pairing.noteNetworkName("test-mac.local");
    const phone = parsePairingLink(pairing.invite({ kind: "mac", phone: true }).link);
    expect(phone.at).toBe(`100.101.7.3:${CONNECTION_PORT}`);
    expect(phone.also).toEqual([
      `test-mac.local:${CONNECTION_PORT}`,
      `192.168.1.20:${CONNECTION_PORT}`,
    ]);
    expect(parsePairingLink(pairing.invite({ kind: "mac" }).link).at).toBe(
      `test-mac.local:${CONNECTION_PORT}`,
    );
    expect(
      parsePairingLink(pairing.invite({ kind: "work", command: "another-user", phone: true }).link)
        .at,
    ).toBe(`127.0.0.1:${CONNECTION_PORT}`);
    interfaces = { en0: [iface("192.168.1.20")], utun4: [] };
    expect(parsePairingLink(pairing.invite({ kind: "mac", phone: true }).link)).toMatchObject({
      at: `test-mac.local:${CONNECTION_PORT}`,
      also: [`192.168.1.20:${CONNECTION_PORT}`],
    });
  });

  // INF-1909: a Mac with nine private addresses and a local name showed "Too big: expected array
  // to have <=8 items" on "also" instead of a phone code. A link carries what its readers take,
  // in preference order; the rest reach the device in its welcome.
  it("makes a link on a Mac with more addresses than a link carries", () => {
    const en0 = Array.from({ length: 9 }, (_, n) => iface(`10.254.253.${20 + n}`));
    const { pairing } = pairingAt(undefined, undefined, { interfaces: () => ({ en0 }) });
    pairing.noteNetworkName("test-mac.local");
    for (const phone of [true, false]) {
      const offered = pairing.offerTargets(phone);
      expect(offered).toHaveLength(10);
      const link = parsePairingLink(
        pairing.invite({ kind: "mac", ...(phone ? { phone } : {}) }).link,
      );
      expect([link.at, ...(link.also ?? [])]).toEqual(offered.slice(0, 1 + PAIRING_LINK_ALSO_MAX));
    }
  });

  it("offers each copy's first address in the welcome where a grant keeps it, however many addresses the home has", () => {
    // A home on several networks at once, its local name told, with three computers keeping a copy.
    const { pairing } = pairingAt(undefined, undefined, {
      interfaces: () => ({
        en0: [iface("192.168.1.20")],
        en1: [iface("192.168.2.20")],
        en7: [iface("10.0.4.20")],
        en8: [iface("10.0.5.20")],
        en9: [iface("172.16.0.20")],
        bridge0: [iface("192.168.64.1")],
        utun4: [iface("100.101.7.3")],
        utun5: [iface("100.64.9.9")],
      }),
    });
    pairing.noteNetworkName("kuns-macbook-pro.local");
    const copies = [
      ["192.168.1.31:47213", "mac-mini.local:47213"],
      ["192.168.1.32:47213"],
      ["100.101.7.40:47213", "192.168.1.33:47213"],
    ];
    pairing.offerCopies(() => copies);
    const offered = pairing.welcomeTargets();
    // A device that reached the home at its local name keeps that one and as many more as a link carries.
    const answered = pairing.offerTargets()[0] as string;
    expect(answered).toBe(`kuns-macbook-pro.local:${CONNECTION_PORT}`);
    const routes = grantRoutes({ at: answered }, answered, offered);
    for (const copy of copies) expect(routes?.also).toContain(copy[0]);
    expect(routes?.also).toHaveLength(PAIRING_LINK_ALSO_MAX);
    for (const at of [...copies.flat(), ...pairing.offerTargets()]) expect(offered).toContain(at);
  });

  it("sends a link every address this Mac has, and no longer keeps a chosen one", () => {
    let interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = {
      lo0: [iface("127.0.0.1", true)],
      bridge100: [iface("192.168.64.1")],
      en0: [iface("192.168.1.20"), { ...iface("fe80::1"), family: "IPv6", scopeid: 4 }],
      utun4: [iface("100.101.7.3")],
      en5: [iface("8.8.4.4")],
    };
    const { pairing, dir, clock } = pairingAt(undefined, undefined, {
      interfaces: () => interfaces,
    });
    expect(pairing.addresses()).toEqual({
      addresses: [
        { address: "192.168.1.20", network: "local" },
        { address: "192.168.64.1", network: "local" },
        { address: "100.101.7.3", network: "private" },
      ],
      chosen: null,
      current: "192.168.1.20",
    });
    const carried = parsePairingLink(pairing.invite({ kind: "view" }).link);
    expect(carried.at).toBe(`192.168.1.20:${CONNECTION_PORT}`);
    expect(carried.also).toEqual([
      `192.168.64.1:${CONNECTION_PORT}`,
      `100.101.7.3:${CONNECTION_PORT}`,
    ]);
    pairing.noteNetworkName("kuns-macbook-pro.local");
    const named = parsePairingLink(pairing.invite({ kind: "view" }).link);
    expect(named.at).toBe(`kuns-macbook-pro.local:${CONNECTION_PORT}`);
    expect(named.also?.[0]).toBe(`192.168.1.20:${CONNECTION_PORT}`);

    let heard = 0;
    pairing.subscribe(() => {
      heard += 1;
    });
    // The request still answers, and still refuses an address that is not this Mac's, and changes nothing.
    expect(pairing.setAddress("100.101.7.3").current).toBe("192.168.1.20");
    expect(heard).toBe(0);
    expect(pairing.address()).toBe("192.168.1.20");
    expect(existsSync(join(dir, "address.json"))).toBe(false);
    expect(() => pairing.setAddress("8.8.4.4")).toThrow("not one of this computer's own addresses");
    expect(() => pairing.setAddress("10.9.9.9")).toThrow(
      "not one of this computer's own addresses",
    );

    // A restart reads no saved choice. The first address is the one in use.
    const again = pairingAt(dir, clock, { interfaces: () => interfaces }).pairing;
    expect(again.addresses()).toMatchObject({ chosen: null, current: "192.168.1.20" });
    interfaces = { en0: [iface("192.168.1.20")] };
    expect(again.addresses()).toMatchObject({ chosen: null, current: "192.168.1.20" });
    expect(again.setAddress(null)).toMatchObject({ chosen: null, current: "192.168.1.20" });
    interfaces = {};
    expect(again.addresses()).toEqual({ addresses: [], chosen: null, current: null });
    expect(parsePairingLink(again.invite({ kind: "view" }).link).at).toBe(
      `127.0.0.1:${CONNECTION_PORT}`,
    );
  });

  it("follows this Mac's network, and tells its listeners once a move has held", () => {
    let interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = { en0: [iface("192.168.65.2")] };
    const { pairing, clock } = pairingAt(undefined, undefined, { interfaces: () => interfaces });
    const heard: (string | null)[] = [];
    pairing.subscribe(() => heard.push(pairing.addresses().current));
    const look = () => clock.advance(5_000);
    const stop = pairing.followNetwork();
    look();
    look();
    expect(heard).toEqual([]);

    // This Mac moves to another network: told once two looks agree, and only once.
    interfaces = { en0: [iface("192.168.65.77")] };
    look();
    expect(heard).toEqual([]);
    look();
    expect(heard).toEqual(["192.168.65.77"]);
    expect(parsePairingLink(pairing.invite({ kind: "view" }).link).at).toBe(
      `192.168.65.77:${CONNECTION_PORT}`,
    );
    heard.length = 0;
    look();
    look();
    expect(heard).toEqual([]);

    // A moment off the network while it changes Wi-Fi is no change.
    interfaces = {};
    look();
    interfaces = { en0: [iface("192.168.65.77")] };
    look();
    look();
    expect(heard).toEqual([]);
    // Off it for longer, it is told: a link then names loopback.
    interfaces = {};
    look();
    look();
    expect(heard).toEqual([null]);

    // A new address beside the one in use is told too, so Devices can offer it;
    // the captain's choice of it is told once, by the choice.
    interfaces = { en0: [iface("192.168.65.77")], utun4: [iface("100.101.7.3")] };
    look();
    look();
    pairing.setAddress("100.101.7.3");
    look();
    look();
    expect(heard).toEqual([null, "192.168.65.77"]);

    // Following again replaces the look; stopped, or disposed, nothing looks.
    pairing.followNetwork();
    expect(clock.pending()).toBe(2);
    stop();
    expect(clock.pending()).toBe(2);
    pairing.dispose();
    expect(clock.pending()).toBe(0);
  });

  it("sends the command for another user on this Mac to loopback, whatever this Mac's address", () => {
    const { pairing } = pairingAt(undefined, undefined, {
      interfaces: () => ({ en0: [iface("192.168.1.20")] }),
    });
    const at = (request: Parameters<DevicePairing["invite"]>[0]) =>
      parsePairingLink(pairing.invite(request).link).at;
    // That user dials from this Mac itself, where loopback answers on every network.
    expect(at({ kind: "work", command: "another-user" })).toBe(`127.0.0.1:${CONNECTION_PORT}`);
    // Another Mac, a Mac reached over Remote Login and a view dial this Mac's address.
    expect(at({ kind: "work", command: "another-mac" })).toBe(`192.168.1.20:${CONNECTION_PORT}`);
    expect(at({ kind: "work" })).toBe(`192.168.1.20:${CONNECTION_PORT}`);
    expect(at({ kind: "view" })).toBe(`192.168.1.20:${CONNECTION_PORT}`);
  });

  it("lets a command read an open work link to get Firstmate, without spending it", () => {
    const { pairing, clock } = pairingAt();
    const work = pairing.invite({ kind: "work" });
    const code = parsePairingLink(work.link).code;
    expect(pairing.opened({ code })).toBeNull();
    expect(pairing.opened({ code })).toBeNull();
    expect(
      pairing.opened({ code: parsePairingLink(pairing.invite({ kind: "view" }).link).code }),
    ).toBe("kind");
    expect(pairing.opened({ code: "C".repeat(43) })).toBe("unknown");
    expect(pairing.opened({ code: 7 })).toBe("malformed");
    // Read twice, it still joins once.
    expect(claimWith(pairing, work.link, "work", "Mac mini")).toMatchObject({ ok: true });
    expect(pairing.opened({ code })).toBe("used");
    const late = pairing.invite({ kind: "work" });
    clock.advance(10 * 60 * 1000);
    expect(pairing.opened({ code: parsePairingLink(late.link).code })).toBe("expired");
  });

  it("lets a computer that runs work on its list get Firstmate by its own key to update, and nobody else", () => {
    const { pairing } = pairingAt();
    const mini = createKeyIdentity("Firstmate device");
    expect(
      claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "Mac mini", mini),
    ).toMatchObject({ ok: true });
    const air = createKeyIdentity("Firstmate device");
    expect(
      claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "MacBook Air", air),
    ).toMatchObject({ ok: true });
    expect(pairing.opened({}, shown(mini))).toBeNull();
    // A Mac that controls this Firstmate runs no work to update.
    expect(pairing.opened({}, shown(air))).toBe("kind");
    expect(pairing.opened({}, shown(createKeyIdentity("Firstmate device")))).toBe("unknown");
    expect(pairing.opened({}, shown(null))).toBe("unknown");
    expect(pairing.opened({})).toBe("unknown");
    const [listed] = pairing.list().filter((device) => device.kind === "work");
    pairing.remove(listed?.id ?? "");
    expect(pairing.opened({}, shown(mini))).toBe("unknown");
  });

  it("lets a device on the list find this Mac again with a new link, as it was, and tells a removed one so", () => {
    const told: { name: string; again: boolean }[] = [];
    const { pairing, dir, clock } = pairingAt(undefined, undefined, {
      onJoined: (device, _found, again) => told.push({ name: device.name, again }),
    });
    const key = createKeyIdentity("Firstmate device");
    const findAgain = (link: string, device: KeyIdentity) =>
      pairing.claim(
        {
          code: parsePairingLink(link).code,
          kind: "work",
          name: "Mac mini",
          user: BUILDER,
          again: true,
        },
        shown(device),
      );
    const joined = claimWith(
      pairing,
      pairing.invite({ kind: "work" }).link,
      "work",
      "Mac mini",
      key,
    );
    if (!joined.ok) throw new Error(joined.reason);
    const [listed] = pairing.list();
    clock.advance(60 * 60 * 1000);

    // The same key, asking again: the link is spent and the entry stays as it was.
    const link = pairing.invite({ kind: "work" }).link;
    expect(findAgain(link, key)).toEqual({ ok: true, grant: joined.grant });
    expect(pairing.list()).toEqual([listed]);
    expect(claimWith(pairing, link, "work")).toMatchObject({ ok: false, refused: "used" });
    expect(told).toEqual([
      { name: "Mac mini", again: false },
      { name: "Mac mini", again: true },
    ]);
    // Without asking again, a key on the list is still one entry.
    expect(
      claimWith(pairing, pairing.invite({ kind: "work" }).link, "work", "Mac mini", key),
    ).toMatchObject({
      ok: false,
      refused: "paired",
    });

    // Removed while out of reach: the key hears it, the link stays open, and
    // the home stops listening for it.
    pairing.remove(joined.grant.deviceId, { farewell: true });
    expect(pairingAt(dir, clock).pairing.any()).toBe(true);
    const next = pairing.invite({ kind: "work" }).link;
    expect(findAgain(next, key)).toMatchObject({ ok: false, refused: "removed" });
    expect(pairingAt(dir, clock).pairing.any()).toBe(false);
    expect(pairing.list()).toEqual([]);
    const anew = claimWith(pairing, next, "work", "Mac mini");
    expect(anew).toMatchObject({ ok: true });
    expect(told.at(-1)).toEqual({ name: "Mac mini", again: false });
    // A key that was never on the list hears the same.
    expect(
      findAgain(pairing.invite({ kind: "work" }).link, createKeyIdentity("Firstmate device")),
    ).toMatchObject({ ok: false, refused: "removed" });
  });
});
