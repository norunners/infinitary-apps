import { join } from "node:path";
import { CONTRACT_CHANGES } from "@core/connection/contractChanges";
import { claimLink } from "@core/devices/dial";
import { FirstMates, PRIMARY } from "@core/devices/firstMates";
import { createKeyIdentity } from "@core/devices/identity";
import { JoinedHome } from "@core/devices/joinedHome";
import { lockFolder } from "@core/helper/lock";
import { readTakeOverAsk, writeHomeReach } from "@core/standby/takeOver";
import type { CardDraft } from "@shared/cardDrafts";
import type { Card } from "@shared/cards";
import { deviceGrantSchema } from "@shared/devices";
import { type FirstMatesView, OWN_FIRST_MATE } from "@shared/firstMates";
import { HOME_UPDATE_STATUS } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import { PROTOCOL_VERSION } from "@shared/ipc";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SHELL_PREFERENCES,
  type ShellPreferences,
} from "@shared/preferences";
import type { StandbyViews } from "@shared/standby";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../tests/helpers/disposableCustody";
import { ownCards } from "../../tests/helpers/firstMatesOwnWords";
import { keptCopy } from "../../tests/helpers/keptCopy";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, shown, stopEachTest } from "../../tests/helpers/shellStandIns";
import { viewShell as shell } from "../../tests/helpers/viewShell";
import type { ShellOptions } from "./shell";
import { VIEW_TAKE_OVER_WORDS } from "./view/viewTakeOver";

/**
 * Several first mates kept on one computer (docs/view.md, "Several first
 * mates"): the shell against real other Macs - the real connection and
 * pairing over stand-in cores - showing one first mate at a time while every
 * other kept one keeps a background link, its own core never stopping, and
 * Leave acting on one. The app as a view of one other Mac is shell.test.ts.
 */

stopEachTest();

describe("several first mates on one computer", () => {
  /** A first mate here that was used, so a join keeps it instead of starting over as a view. */
  function used(work?: ShellOptions["work"]) {
    const air = shell(undefined, work);
    // The stand-in core's own answers, but for a first mate that already did something.
    air.own.dispatch.mockImplementation(async (channel) =>
      channel === "inf:app:first-run"
        ? { gateOpen: true, firstTurnAt: Date.UTC(2026, 10, 2), untouched: false }
        : { ownCore: channel },
    );
    return air;
  }

  it("joins another first mate beside its own, which keeps running, and switches between them", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const air = used();
    await air.shell.start();
    await expect(air.shell.join(await pro.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.view().contact === "in-reach");
    // Its own core keeps running, and the other first mate lists it as a computer that only controls.
    expect(air.own.dispose).not.toHaveBeenCalled();
    expect(air.shell.core()).toBe(air.own.core);
    expect(pro.pairing.list().map(({ name, kind }) => ({ name, kind }))).toEqual([
      { name: "MacBook Air", kind: "view" },
    ]);
    const kept = air.shell.firstMatesView();
    const id = kept.shown;
    expect(kept.rows).toEqual([
      expect.objectContaining({ id: OWN_FIRST_MATE, name: "MacBook Air", own: true }),
      expect.objectContaining({
        id,
        name: "MacBook Pro",
        reach: "shown",
        runsWork: false,
        listedAsWork: false,
      }),
    ]);
    expect(await air.shell.dispatch("inf:app:healthcheck", [])).toMatchObject({
      platform: "other-os",
    });
    // The window shows that one alone: its own first mate's pushes about its work stay out of it.
    const ownDeck = ownCards();
    const ownDraft: CardDraft = {
      cardId: ownDeck[0]?.id ?? "",
      revision: 1,
      answers: [],
      words: "Update it tonight",
      notes: [],
    };
    // This computer keeps no standby copy of its own first mate yet.
    const ownStandbys: StandbyViews = { standbys: [] };
    air.own.core.events.emit("inf:cards", ownDeck);
    air.own.core.events.emit("inf:cards:draft", ownDraft);
    air.own.core.events.emit("inf:standby:views", ownStandbys);
    expect(
      air.pushes.filter(
        ({ payload }) => payload === ownDeck || payload === ownDraft || payload === ownStandbys,
      ),
    ).toEqual([]);

    // Its own first mate's cards are notifications while another is shown; a click shows it.
    air.window.focused = true;
    expect(air.shell.ownNotifications.focused()).toBe(false);
    air.shell.ownNotifications.show({ title: "Own card", body: "Ready", cardId: "c1" });
    const posted = air.notified.at(-1) as { opening?: () => Promise<boolean> };
    await expect(posted.opening?.()).resolves.toBe(true);
    expect(air.shell.thisMac()).toMatchObject({ role: "home" });
    expect(await air.shell.dispatch("inf:app:healthcheck", [])).toEqual({
      ownCore: "inf:app:healthcheck",
    });
    expect(air.shell.ownNotifications.focused()).toBe(true);
    // Shown again, its own pushes reach the window.
    air.own.core.events.emit("inf:cards", ownDeck);
    expect(air.pushes.at(-1)).toEqual({ channel: "inf:cards", payload: ownDeck });

    await expect(air.shell.show(id)).resolves.toBe(true);
    await air.until(() => air.view().contact === "in-reach");
    expect(air.own.dispose).not.toHaveBeenCalled();
    // The window opens on the first mate it showed last.
    const again = shell(air.joined.folder());
    await again.shell.start();
    expect(again.shell.firstMatesView().shown).toBe(id);
  });

  // INF-9845, from review INF-9815's S3: beside its own first mate, the window lists that first
  // mate's own styles and themes, but Remove went to the shown one, and that one's look reached it.
  it("keeps the window's own list, Remove and look with its own first mate while another is shown", async () => {
    const pro = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    // MacBook Pro's link keeps a look of its own, started from MacBook Pro's (Light, 125%).
    await air.until(() => air.pushes.some((push) => push.channel === "inf:shell:preferences"));
    const removal = { kind: "theme", id: "own-moss" } as const;
    expect(await air.shell.dispatch("inf:settings:own-list:remove", [removal])).toEqual({
      ownCore: "inf:settings:own-list:remove",
    });
    expect(await air.shell.dispatch("inf:settings:own-list:get", [])).toEqual({
      ownCore: "inf:settings:own-list:get",
    });
    expect(pro.asked).not.toContain("inf:settings:own-list:remove");
    air.own.core.events.emit("inf:shell:preferences", DEFAULT_SHELL_PREFERENCES);
    const own = air.own.core.services.preferences.get().appearance;
    const looks = air.pushes.filter((push) => push.channel === "inf:shell:preferences");
    expect(looks.map((push) => (push.payload as ShellPreferences).appearance)).toEqual(
      looks.map(() => own),
    );
    expect(await air.shell.dispatch("inf:shell:preferences", [])).toEqual(
      air.shell.preferences.get(),
    );
  });

  it("says whether a join keeps the others, as the join then does: not at an untouched first launch, and once its own first mate was used", async () => {
    const fresh = shell();
    await fresh.shell.start();
    await expect(fresh.shell.readFirstMates()).resolves.toMatchObject({ keeps: false });
    const air = used();
    await air.shell.start();
    await expect(air.shell.readFirstMates()).resolves.toMatchObject({ keeps: true });
  });

  it("leaves one first mate and keeps every other's grant, showing the one shown before", async () => {
    const pro = await otherMac();
    const studio = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    const proId = air.shell.firstMatesView().shown;
    await air.shell.join(await studio.link("mac"));
    await air.until(() => air.shell.firstMatesView().shown !== proId);
    await air.until(() => air.view().contact === "in-reach");
    const proGrant = air.shell.firstMatesView().rows.find((row) => row.id === proId);
    expect(proGrant).toBeDefined();

    await air.shell.leave();
    expect(studio.pairing.list()).toEqual([]);
    expect(pro.pairing.list().map((device) => device.name)).toEqual(["MacBook Air"]);
    expect(air.shell.firstMatesView()).toMatchObject({
      shown: proId,
      rows: [{ id: OWN_FIRST_MATE }, { id: proId }],
    });
    await air.until(() => air.view().contact === "in-reach");
    expect(air.own.dispose).not.toHaveBeenCalled();

    // Leaving the last one shows its own again, with no first launch.
    await air.shell.leave();
    expect(pro.pairing.list()).toEqual([]);
    expect(air.shell.thisMac()).toMatchObject({ role: "home", left: null });
    expect(air.shell.firstMatesView().rows).toEqual([
      expect.objectContaining({ id: OWN_FIRST_MATE }),
    ]);
    expect(air.own.dispose).not.toHaveBeenCalled();
  });

  it("joins a first mate from before that refuses to hear it only controls as before, and sets no work up here", async () => {
    // From another Mac, where a link for a Mac joins as one that runs work too.
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const claim = pro.pairing.claim.bind(pro.pairing);
    const heard: unknown[] = [];
    // An older first mate's strict request knows no `controls`.
    pro.pairing.claim = (body, on) => {
      heard.push(body);
      return typeof body === "object" && body !== null && "controls" in body
        ? {
            ok: false,
            refused: "malformed",
            reason: "That request is not one this first mate reads.",
          }
        : claim(body, on);
    };
    // This computer could run work: the background that would start it, and the work folder.
    const dataDir = join(scratchDir("infinitary-shell-work-"), "work");
    // The run the background starts takes the work folder, as a real one does.
    const background = vi.fn(async () => {
      lockFolder(dataDir);
      return "running" as const;
    });
    const air = used({ dataDir, background });
    await air.shell.start();
    await expect(air.shell.join(await pro.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.view().contact === "in-reach");
    expect(heard).toEqual([
      expect.objectContaining({ controls: true }),
      expect.not.objectContaining({ controls: true }),
    ]);
    expect(pro.pairing.list().map(({ kind }) => kind)).toEqual(["mac"]);
    const row = air.shell.firstMatesView().rows.find((each) => !each.own);
    expect(row).toMatchObject({ runsWork: false, listedAsWork: true });
    expect(air.own.dispose).not.toHaveBeenCalled();
    // Its work is never set up here: nothing starts it, and the work folder keeps no grant.
    await air.shell.checkWork();
    expect(background).not.toHaveBeenCalled();
    expect(new JoinedHome(dataDir).read()).toBeNull();
  });

  // The plan's piece 2, "Hear every kept first mate's cards on a computer": "a background link to
  // each kept first mate not shown. Each says its window is not in front, and says truthfully
  // whether someone is here." and "showing a connected one needs no new dial".
  it("keeps a link to the first mate not shown, from the start, which hears the window is not in front and whether someone is here, and shows it with no new dial", async () => {
    const pro = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    const proId = air.shell.firstMatesView().shown;
    // Shown, it hears the window come to the front, and someone here with it (a computer that cannot tell).
    air.shell.windowFront(true);
    await air.until(() => pro.lastSaid("inf:window:front") === true);
    await air.until(() => pro.lastSaid("inf:window:someone-here") === true);
    const dials = air.sockets.length;

    await air.shell.show(OWN_FIRST_MATE);
    // In the background its link stays open, and it hears the window is not its own.
    await air.until(() => pro.lastSaid("inf:window:front") === false);
    expect(air.sockets).toHaveLength(dials);
    expect(air.shell.firstMatesView().rows.find((row) => row.id === proId)?.reach).toBe("answers");
    const fronts = pro.windowSaid.filter(({ channel }) => channel === "inf:window:front").length;
    // The window coming to the front again is this computer's own first mate's: the other hears nothing of it.
    air.shell.windowFront(false);
    air.shell.windowFront(true);
    await air.until(
      () =>
        pro.windowSaid.filter(({ channel }) => channel === "inf:window:someone-here").at(-1)
          ?.said === true &&
        pro.windowSaid.filter(({ channel }) => channel === "inf:window:someone-here").length >= 3,
    );
    expect(pro.windowSaid.filter(({ channel }) => channel === "inf:window:front")).toHaveLength(
      fronts,
    );
    // Whether someone is here, it hears each change of, shown or not.
    air.shell.windowFront(false);
    await air.until(() => pro.lastSaid("inf:window:someone-here") === false);
    air.shell.windowFront(true);
    await air.until(() => pro.lastSaid("inf:window:someone-here") === true);
    expect(pro.lastSaid("inf:window:front")).toBe(false);

    // Shown again over the link already open: no new dial, and it hears the window is in front.
    await air.shell.show(proId);
    await air.until(() => pro.lastSaid("inf:window:front") === true);
    expect(air.sockets).toHaveLength(dials);
    expect(air.view()).toMatchObject({ contact: "in-reach", name: "MacBook Pro" });

    // At the app's next start, showing its own first mate, it opens the link to it unshown.
    await air.shell.show(OWN_FIRST_MATE);
    await air.shell.dispose();
    const again = shell(air.joined.folder());
    await again.shell.start();
    expect(again.shell.firstMatesView().shown).toBe(OWN_FIRST_MATE);
    await again.until(
      () => again.shell.firstMatesView().rows.find((row) => row.id === proId)?.reach === "answers",
    );
    expect(again.sockets).toHaveLength(1);
  });

  // Formal verification, bounded check, of the plan's piece 2: "a background link to each kept
  // first mate not shown. Each says its window is not in front". Rule: after any order of the
  // window coming to the front or leaving it and switches between the first mates kept, each
  // kept first mate's last word heard is that the window is in front exactly when it is the one
  // shown and the window is in front. Every order of four such steps, checked after each step,
  // so every shorter order is checked too, on the real shell and links over stand-in connections,
  // from both kinds of computer: one hosting its own first mate (five steps, 625 orders) and one
  // with none, whose top entry is a kept first mate (four steps, 256 orders).
  it("tells only the shown first mate the window is in front, after every order of up to four front changes and switches", async () => {
    type Step = "front" | "back" | typeof OWN_FIRST_MATE | "pro" | "studio";
    const ordersOf = (steps: readonly Step[]) => {
      const orders: Step[][] = [[]];
      for (let depth = 0; depth < 4; depth++)
        orders.splice(
          0,
          orders.length,
          ...orders.flatMap((order) => steps.map((step) => [...order, step])),
        );
      return orders;
    };
    const starts = [
      { own: true, orders: ordersOf(["front", "back", OWN_FIRST_MATE, "pro", "studio"]) },
      { own: false, orders: ordersOf(["front", "back", "pro", "studio"]) },
    ];
    expect(starts.map(({ orders }) => orders.length)).toEqual([625, 256]);
    // Grants as a pairing claim saves them, each from a home of its own, never dialed here.
    const device = createKeyIdentity("MacBook Air");
    const grant = (deviceId: string, n: number) =>
      deviceGrantSchema.parse({
        at: `192.168.1.${10 + n}:47615`,
        homeKey: createKeyIdentity(`Home ${n}`).pin,
        deviceId,
        kind: "view",
        key: device.key,
        cert: device.cert,
      });
    const grants = { pro: grant("pro", 1), studio: grant("studio", 2) };
    for (const { own, orders } of starts)
      for (const order of orders) {
        // What each kept first mate heard of the window's front, by its device's id on that first mate.
        const heardFront = new Map<string, boolean>();
        const dir = join(scratchDir("infinitary-shell-front-"), "joined");
        const list = new FirstMates(dir);
        // With none of its own, MacBook Pro is the top entry, as a first launch's join left it.
        if (!own) list.joinAsTop(grants.pro, 1, "MacBook Pro");
        const pro = own ? list.add(grants.pro, 1, "MacBook Pro") : PRIMARY;
        const ids = { pro, studio: list.add(grants.studio, 2, "Studio") };
        const first = own ? OWN_FIRST_MATE : pro;
        list.show(first, 3);
        const air = shell(dir, undefined, {
          view: {
            link: (options) => ({
              start: () => {},
              state: () => ({
                contact: "in-reach",
                access: "full",
                homeVersion: PROTOCOL_VERSION,
                homeChanges: [...CONTRACT_CHANGES.names],
                name: null,
                takesWork: null,
                onHomeMac: null,
                heardAt: null,
                removed: false,
              }),
              invoke: (async (channel: string, args: unknown[]) => {
                if (channel === "inf:window:front")
                  heardFront.set(options.grant.deviceId, args[0] === true);
                if (channel === "inf:cards:list") return [];
                return { ok: true };
              }) as never,
              leave: async () => true,
              close: () => {},
            }),
          },
        });
        await air.shell.start();
        expect(air.shell.firstMatesView().shown).toBe(first);
        let inFront = false;
        let shownNow: string = first;
        for (const step of order) {
          if (step === "front" || step === "back") {
            inFront = step === "front";
            air.shell.windowFront(inFront);
          } else {
            shownNow = step === OWN_FIRST_MATE ? step : ids[step];
            await air.shell.show(shownNow);
          }
          for (const [name, id] of Object.entries(ids))
            expect(
              heardFront.get(name) ?? false,
              `${own ? "own" : "none"}: ${order.join(" ")}: ${name} after ${step}`,
            ).toBe(id === shownNow && inFront);
        }
        await air.shell.dispose();
      }
  }, 120_000);

  // The plan's piece 2: "Reach marks come from the live links".
  it("reads whether a first mate not shown answers from its live link", async () => {
    const pro = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    const proId = air.shell.firstMatesView().shown;
    await air.shell.show(OWN_FIRST_MATE);
    const reach = () => air.shell.firstMatesView().rows.find((row) => row.id === proId)?.reach;
    await air.until(() => reach() === "answers");
    await pro.quit();
    await air.until(() => reach() === "not-answering");
    // Each change reaches the window's list as a push.
    expect(
      air.pushes
        .filter(({ channel }) => channel === "inf:devices:first-mates")
        .map(
          ({ payload }) => (payload as FirstMatesView).rows.find((row) => row.id === proId)?.reach,
        )
        .at(-1),
    ).toBe("not-answering");
    pro.restart();
    await air.until(() => reach() === "answers");
  });

  // The approved plan for outside request #341: "With several first mates, the list shows
  // 'MacBook Pro · this computer takes work for it · cannot control it', with no way to switch to it."
  it("reads a first mate not shown that turned off this computer's control as one it cannot control", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    const held = await claimLink(await pro.link("mac"), {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: "sam", uid: 501 },
    });
    const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
    new JoinedHome(joinedDir).join(held, Date.now());
    const air = shell(joinedDir);
    await air.shell.start();
    await air.until(() => air.view().contact === "in-reach");
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    const reach = () => air.shell.firstMatesView().rows.find((row) => row.id === PRIMARY)?.reach;
    await air.until(() => reach() === "answers");

    expect(pro.pairing.setAbility(held.deviceId, "control", false)).toEqual({ ok: true });
    await air.until(() => reach() === "cannot-control");
    expect(
      air.pushes
        .filter(({ channel }) => channel === "inf:devices:first-mates")
        .map(
          ({ payload }) =>
            (payload as FirstMatesView).rows.find((row) => row.id === PRIMARY)?.reach,
        )
        .at(-1),
    ).toBe("cannot-control");
    // Studio stays shown, and MacBook Pro keeps this computer on its list.
    expect(air.shell.firstMatesView().shown).not.toBe(PRIMARY);
    expect(pro.pairing.list().map((device) => device.id)).toContain(held.deviceId);
  });

  // The captain's choice on INF-9963's review (F17): "Offer Take over on that row, without
  // switching". The first mate this computer runs work for cut its control while another is
  // shown; once its computer is out of reach, its row offers Take over, which goes through its
  // own link with the window left on the other first mate.
  it("offers Take over on the row of a first mate not shown that cut this computer's control", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    const held = await claimLink(await pro.link("mac"), {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: "sam", uid: 501 },
    });
    const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
    new JoinedHome(joinedDir).join(held, Date.now());
    const workDir = keptCopy();
    const air = shell(
      joinedDir,
      { dataDir: workDir },
      {
        // Off a Windows PC, Take over confirms with the approver's Touch ID or password, never
        // this computer's own confirmation (docs/devices.md, "Taking over").
        approver: () => ({
          custody: disposableCustody(),
          authentication: { available: async () => true, confirm: async () => true },
        }),
      },
    );
    await air.shell.start();
    await air.until(() => air.view().contact === "in-reach");
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    const studioId = air.shell.firstMatesView().shown;
    const row = () => air.shell.firstMatesView().rows.find((each) => each.id === PRIMARY);
    await air.until(() => row()?.reach === "answers");
    expect(pro.pairing.setAbility(held.deviceId, "control", false)).toEqual({ ok: true });
    await air.until(() => row()?.reach === "cannot-control");
    // In reach as this computer's work says, the row offers nothing.
    writeHomeReach(workDir, true);
    expect(row()?.takeOver).toBeUndefined();

    writeHomeReach(workDir, false);
    await air.until(() => row()?.takeOver?.ready === true);
    expect(row()?.takeOver?.copyAt).toBe(1_700_000_000_000);
    // The push carries it, so the switcher and Settings show it without a read.
    await air.until(
      () =>
        air.pushes
          .filter(({ channel }) => channel === "inf:devices:first-mates")
          .map(({ payload }) => (payload as FirstMatesView).rows.find((r) => r.id === PRIMARY))
          .at(-1)?.takeOver?.ready === true,
    );
    // The shown first mate's row and any other refuse; the cut one's asks this computer's work.
    expect(air.shell.firstMatesView().rows.find((each) => each.id === studioId)?.takeOver).toBe(
      undefined,
    );
    await expect(air.shell.takeOver(studioId)).resolves.toMatchObject({ ok: false });
    const click = air.shell.takeOver(PRIMARY);
    await air.until(() => readTakeOverAsk(workDir) !== null);
    expect(air.shell.firstMatesView().shown).toBe(studioId);
    await air.shell.dispose();
    await expect(click).resolves.toEqual({ ok: false, text: VIEW_TAKE_OVER_WORDS.stoppedWaiting });
  });

  // The review of INF-9962 (F16), from docs/devices.md, "Taking over": the row of the first mate
  // this computer runs work for hides Switch once its work hears Can control is off, so it offers
  // Take over while that computer is out of reach, though the window's own link lost it before
  // it ever heard the refusal.
  it("offers Take over on the row its work says it cannot control, whose link never heard the refusal", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    const held = await claimLink(await pro.link("mac"), {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: "sam", uid: 501 },
    });
    const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
    new JoinedHome(joinedDir).join(held, Date.now());
    const workDir = keptCopy();
    const work = new JoinedHome(workDir);
    work.join(held, Date.now());
    const air = shell(
      joinedDir,
      { dataDir: workDir },
      {
        approver: () => ({
          custody: disposableCustody(),
          authentication: { available: async () => true, confirm: async () => true },
        }),
      },
    );
    await air.shell.start();
    await air.until(() => air.view().contact === "in-reach");
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    const row = () => air.shell.firstMatesView().rows.find((each) => each.id === PRIMARY);
    await pro.quit();
    await air.until(() => row()?.reach === "not-answering");
    expect(row()?.takeOver).toBeUndefined();

    work.ownAbilities({ control: false, work: true });
    expect(row()).toMatchObject({ reach: "cannot-control", takeOver: { ready: true } });
    const click = air.shell.takeOver(PRIMARY);
    await air.until(() => readTakeOverAsk(workDir) !== null);
    await air.shell.dispose();
    await expect(click).resolves.toEqual({ ok: false, text: VIEW_TAKE_OVER_WORDS.stoppedWaiting });
  });

  // The captain's choice on INF-9801's review (F10): Update app pressed on this computer's row
  // there works for a first mate not shown, catching up to its version.
  it("catches up to a first mate not shown when Update app is pressed on this computer's row there", async () => {
    const pro = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    await air.shell.show(OWN_FIRST_MATE);
    const asks = () => pro.asked.filter((channel) => channel === HOME_UPDATE_STATUS).length;
    const before = asks();
    const [device] = pro.pairing.list();
    expect(pro.updateApp(device?.id ?? "")).toBe(true);
    await air.until(() => asks() > before);
  });

  // The captain's choice on INF-10132's review (F17): the Tailscale switch and Sign out on this
  // computer's row there work for a first mate not shown; every other ask of the window waits.
  it("switches this computer's Tailscale for a first mate not shown, and answers no other window ask there", async () => {
    const pro = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    await air.shell.show(OWN_FIRST_MATE);
    const [device] = pro.pairing.list();
    const deviceId = device?.id ?? "";
    expect(pro.askWindow("reminders", deviceId, "inf:keyboard:reminders")).toBe(true);
    expect(
      pro.askWindow("off", deviceId, "inf:devices:local-tailscale:set", [{ enabled: false }]),
    ).toBe(true);
    await air.until(() => pro.windowAnswers.length > 0);
    expect(air.own.tailscale.setEnabled).toHaveBeenCalledWith(false);
    // Frames arrive in order, so the reminder's ask, sent first, would have been answered by now.
    expect(pro.windowAnswers).toEqual([
      { id: "off", answer: { ok: true, result: expect.objectContaining({ enabled: false }) } },
    ]);
  });

  // The plan's piece 2: "Its cards post here under that first mate's own Notifications switch,
  // its name as the subtitle while more than one is kept. A click shows that first mate, then
  // opens its card at the front."
  it("posts the first mate not shown's new card here under its own switch, named, and a click shows it", async () => {
    const pro = await otherMac();
    const old = shown("old", { title: "Already there" });
    pro.show([old]);
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    // Its cards read at the start are old news until that read was answered.
    await air.until(() => pro.asked.includes("inf:cards:list"));
    await air.shell.dispatch("inf:app:healthcheck", []);
    const proId = air.shell.firstMatesView().shown;
    await air.shell.show(OWN_FIRST_MATE);
    // The window is in front, showing this computer's own first mate.
    air.window.focused = true;
    const restarts = air.restartWindows.mock.calls.length;

    pro.show([old, shown("report", { title: "Tests fixed", body: "<p>All green.</p>" })]);
    await air.until(() => air.notified.length === 1);
    expect(air.notified[0]).toMatchObject({
      title: m.uiCardKindNote(),
      subtitle: "MacBook Pro",
      body: "Tests fixed\nAll green.",
      cardId: "report",
    });
    // Nothing of its stage reaches the window, which shows another first mate.
    expect(
      air.pushes.filter(
        ({ channel, payload }) =>
          channel === "inf:cards" &&
          Array.isArray(payload) &&
          payload.some((card: Card) => card.id === "report"),
      ),
    ).toEqual([]);

    // Its switch off, it posts nothing here.
    pro.stage.notifications = false;
    pro.show([...pro.stage.cards, shown("quiet", { title: "Not now" })]);
    await air.until(
      () => pro.asked.filter((asked) => asked === "inf:settings:notifications:get").length >= 2,
    );
    await air.shell.dispatch("inf:app:healthcheck", []);
    expect(air.notified).toHaveLength(1);

    // A click shows that first mate, and the windows start over to take its card.
    const posted = air.notified[0] as { opening?: () => Promise<boolean> };
    await expect(posted.opening?.()).resolves.toBe(true);
    expect(air.shell.firstMatesView().shown).toBe(proId);
    expect(air.restartWindows.mock.calls.length).toBeGreaterThan(restarts);
    expect(air.view()).toMatchObject({ name: "MacBook Pro" });
  });

  // The plan's piece 2: "A removal heard on a background link forgets that one alone."
  it("forgets a first mate not shown that removed this computer, and keeps every other", async () => {
    const pro = await otherMac();
    const studio = await otherMac();
    const air = used();
    await air.shell.start();
    await air.shell.join(await pro.link("mac"));
    await air.until(() => air.view().contact === "in-reach");
    const proId = air.shell.firstMatesView().shown;
    await air.shell.join(await studio.link("mac"));
    await air.until(() => air.shell.firstMatesView().shown !== proId);
    await air.until(() => air.view().contact === "in-reach");
    const studioId = air.shell.firstMatesView().shown;
    const studioGrant = air.shell.firstMates.store(studioId).read();
    await air.until(
      () => air.shell.firstMatesView().rows.find((row) => row.id === proId)?.reach === "answers",
    );
    const restarts = air.restartWindows.mock.calls.length;

    // MacBook Pro takes this computer off its list while the window shows Studio.
    const [device] = pro.pairing.list();
    expect(device).toBeDefined();
    pro.pairing.remove(device?.id ?? "");
    await air.until(() => air.shell.firstMatesView().rows.every((row) => row.id !== proId));
    expect(air.shell.firstMatesView()).toMatchObject({
      shown: studioId,
      rows: [{ id: OWN_FIRST_MATE }, { id: studioId }],
    });
    // Studio's grant and link stay as they were, and the window did not start over.
    expect(air.shell.firstMates.store(studioId).read()).toEqual(studioGrant);
    expect(air.view()).toMatchObject({ contact: "in-reach" });
    expect(air.restartWindows.mock.calls.length).toBe(restarts);
    expect(studio.pairing.list().map((each) => each.name)).toEqual(["MacBook Air"]);
  });

  // The plan's piece 2 on a computer with no first mate of its own that keeps two: "One look on
  // this computer for every first mate", the window's front for the shown one alone, "a click
  // shows that first mate, then opens its card", and a removal heard on a background link.
  it("keeps one look and hears both first mates on a computer with none of its own, and carries the top entry on in the background", async () => {
    const sam = { name: "sam", uid: 501 };
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    // Its window joined MacBook Pro as one entry and its work as another, as an older version could leave it.
    const held = await claimLink(await pro.link("mac"), {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: sam,
    });
    const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
    new JoinedHome(joinedDir).join(held, Date.now());
    const dataDir = join(scratchDir("infinitary-shell-work-"), "work");
    const works = await claimLink(await pro.link("mac"), {
      kind: "mac",
      name: "MacBook Air",
      user: sam,
    });
    new JoinedHome(dataDir).join(works, Date.now());
    const air = shell(joinedDir, { dataDir });
    await air.shell.start();
    await air.until(() => air.view().contact === "in-reach");
    // Its cards read at the start are old news; a card is news only once that read was answered,
    // which a dispatch asked after it on the same connection waits for.
    await air.until(() => pro.asked.includes("inf:cards:list"));
    await air.shell.dispatch("inf:app:healthcheck", []);
    // MacBook Pro's first mate answers with a card while the window is not focused: it posts.
    pro.show([shown("plan", { title: "Plan ready" })]);
    await air.until(() => air.notified.length === 1);
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    await air.until(() => air.view().contact === "in-reach");
    const studioId = air.shell.firstMatesView().shown;
    expect(air.startCore).not.toHaveBeenCalled();

    // One look: a change made while Studio is shown is the look MacBook Pro's first mate shows with.
    const layout = { ...DEFAULT_LAYOUT, collapsedPanels: { tasks: true } };
    await air.shell.dispatch("inf:settings:layout:set", [layout]);
    // Only the shown first mate hears the window is in front.
    air.shell.windowFront(true);
    await air.until(() => studio.lastSaid("inf:window:front") === true);
    expect(pro.lastSaid("inf:window:front") ?? false).toBe(false);

    // The card MacBook Pro posted while it was shown: its click, after the switch, shows it.
    const posted = air.notified[0] as { opening?: () => Promise<boolean> };
    await expect(posted.opening?.()).resolves.toBe(true);
    expect(air.shell.firstMatesView().shown).toBe(PRIMARY);
    await air.until(() => pro.lastSaid("inf:window:front") === true);
    expect(studio.lastSaid("inf:window:front")).toBe(false);
    expect(await air.shell.dispatch("inf:settings:layout:get", [])).toEqual(layout);

    // Shown Studio again, MacBook Pro takes off the entry the window held: its link carries on
    // as the entry its work keeps, in the background, with no start-over and Studio still shown.
    await air.shell.show(studioId);
    await air.until(
      () => air.shell.firstMatesView().rows.find((row) => row.id === PRIMARY)?.reach === "answers",
    );
    const restarts = air.restartWindows.mock.calls.length;
    pro.pairing.remove(held.deviceId);
    await air.until(() => air.joined.read()?.grant.deviceId === works.deviceId);
    await air.until(
      () => air.shell.firstMatesView().rows.find((row) => row.id === PRIMARY)?.reach === "answers",
    );
    expect(air.shell.firstMatesView().shown).toBe(studioId);
    expect(air.restartWindows.mock.calls.length).toBe(restarts);
    expect(air.joined.left()).toBeNull();
    expect(await air.shell.dispatch("inf:settings:layout:get", [])).toEqual(layout);
  });
});
