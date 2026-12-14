import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_CHANGES } from "@core/connection/contractChanges";
import { createKeyIdentity } from "@core/devices/identity";
import { createManagedPolicy, type ManagedPolicyOwner } from "@core/policy/managedPolicy";
import { deviceGrantSchema } from "@shared/devices";
import { OWN_FIRST_MATE } from "@shared/firstMates";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { describe, expect, it, vi } from "vitest";
import { besideShell, commandRun } from "../../tests/helpers/besideShell";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, shown, stopEachTest } from "../../tests/helpers/shellStandIns";
import { viewShell as shell } from "../../tests/helpers/viewShell";

/**
 * Several first mates kept on a computer whose window opens beside a
 * command's first mate (docs/view.md, "Several first mates"; docs/run.md,
 * "The window opened beside it"): an installed Mac app usually opens that
 * way, and the window keeps a link to each other kept first mate and
 * switches as a window running its own first mate does (shell.firstMates.test.ts).
 * Outside report #886: after an update, the other first mate's row read
 * Checking forever, Switch did nothing and nothing removed the row.
 */

stopEachTest();

const WAIT = { timeout: 10_000, interval: 20 };

describe("several first mates beside a command's first mate", () => {
  /** A list of this computer's own first mate plus MacBook Pro's, made in a window running its own. */
  async function keptList() {
    const pro = await otherMac();
    const air = shell();
    // A first mate here that was used, so the join keeps it.
    air.own.dispatch.mockImplementation(async (channel) =>
      channel === "inf:app:first-run"
        ? { gateOpen: true, firstTurnAt: Date.UTC(2026, 10, 2), untouched: false }
        : { ownCore: channel },
    );
    await air.shell.start();
    await expect(air.shell.join(await pro.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.view().contact === "in-reach");
    const proId = air.shell.firstMatesView().shown;
    await air.shell.show(OWN_FIRST_MATE);
    await air.shell.dispose();
    return { pro, proId, folder: air.joined.folder() };
  }

  /** The window opened beside a command, reading the list the earlier window saved. */
  async function besideWith(folder: string, policy?: ManagedPolicyOwner) {
    const command = commandRun();
    await command.open().settled();
    const at = besideShell(command.doorDir, { policy });
    cpSync(folder, at.shell.firstMates.primary().folder(), { recursive: true });
    await at.start();
    return { command, at };
  }

  it("keeps a link to the other first mate, switches to it and back, and the command's keeps running", async () => {
    const { pro, proId, folder } = await keptList();
    const { command, at } = await besideWith(folder);
    const reachOf = (id: string) => at.shell.firstMatesView().rows.find((r) => r.id === id)?.reach;
    await vi.waitFor(() => expect(reachOf(proId)).toBe("answers"), WAIT);
    // Its link tells MacBook Pro this window is not in front, as every link in the background does.
    expect(pro.lastSaid("inf:window:front")).toBe(false);

    await expect(at.shell.showFirstMate(proId)).resolves.toEqual({ shown: true });
    expect(at.shell.firstMatesView()).toMatchObject({ shown: proId });
    await vi.waitFor(
      () => expect(at.shell.thisMac()).toMatchObject({ role: "view", contact: "in-reach" }),
      WAIT,
    );
    expect(await at.shell.dispatch("inf:app:healthcheck", [])).toMatchObject({
      platform: "other-os",
    });
    expect(at.shell.controlsAnother()).toBe(true);
    expect(at.shell.resettable()).toBe(false);
    // The command's first mate keeps running, and its pushes about its work stay out of the window.
    expect(at.starter.stops).toBe(0);
    const ownDeck = [shown("own-card")];
    command.run.core.events.emit("inf:cards", ownDeck);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(at.pushes.filter(({ payload }) => payload === ownDeck)).toEqual([]);
    expect(at.shell.ownNotifications.focused()).toBe(false);

    await expect(at.shell.show(OWN_FIRST_MATE)).resolves.toBe(true);
    expect(at.shell.thisMac()).toMatchObject({ role: "home", byCommand: true });
    expect(await at.shell.dispatch("inf:app:healthcheck", [])).toEqual({
      run: "inf:app:healthcheck",
    });
    await vi.waitFor(() => expect(reachOf(proId)).toBe("answers"), WAIT);
  }, 30_000);

  // The approved enterprise policy leaves this computer's own window available.
  it("returns a beside window to its own first mate when remote access is disabled", async () => {
    const { proId, folder } = await keptList();
    const directory = scratchDir("beside-remote-policy-");
    const policy = await createManagedPolicy({ standIns: { policyDir: directory } });
    try {
      const { at } = await besideWith(folder, policy);
      await expect(at.shell.showFirstMate(proId)).resolves.toEqual({ shown: true });
      await vi.waitFor(
        () => expect(at.shell.thisMac()).toMatchObject({ role: "view", contact: "in-reach" }),
        WAIT,
      );

      writeFileSync(join(directory, "managed-policy.json"), '{"disableRemoteAccess":true}');
      await policy.refresh();
      expect(at.shell.firstMatesView().shown).toBe(OWN_FIRST_MATE);
      expect(at.shell.thisMac()).toMatchObject({ role: "home", byCommand: true });
      await expect(at.shell.dispatch("inf:app:healthcheck", [])).resolves.toEqual({
        run: "inf:app:healthcheck",
      });
      await expect(at.shell.showFirstMate(proId)).resolves.toEqual({
        shown: false,
        refused: "remote-access-disabled",
      });
      expect(at.starter.stops).toBe(0);
    } finally {
      policy.stop();
    }
  }, 30_000);

  it("opens on the first mate it showed last", async () => {
    const { proId, folder } = await keptList();
    const first = await besideWith(folder);
    await first.at.shell.show(proId);
    await first.at.shell.dispose();
    const again = await besideWith(first.at.shell.firstMates.primary().folder());
    expect(again.at.shell.firstMatesView().shown).toBe(proId);
  }, 30_000);

  it("leaves a first mate it does not show, telling its computer", async () => {
    const { pro, proId, folder } = await keptList();
    const { at } = await besideWith(folder);
    await vi.waitFor(
      () =>
        expect(at.shell.firstMatesView().rows.find((r) => r.id === proId)?.reach).toBe("answers"),
      WAIT,
    );
    expect(pro.pairing.list()).toHaveLength(1);

    await expect(at.shell.leave(proId)).resolves.toBe(true);
    expect(at.shell.firstMatesView().rows.map((r) => r.id)).toEqual([OWN_FIRST_MATE]);
    expect(pro.pairing.list()).toEqual([]);
    // Showing it now is refused, saying why.
    await expect(at.shell.showFirstMate(proId)).resolves.toEqual({
      shown: false,
      refused: "not-kept",
    });
  }, 30_000);

  // Formal verification, bounded check. Rule (docs/view.md, "The links in the background": "Only
  // the shown link is told the window is in front"), now that the window beside a command shows
  // others: after any order of the window coming to the front or leaving it and switches between
  // the command's first mate and another kept one, each first mate's last word heard is that the
  // window is in front exactly when it is the one shown and the window is in front. Every order
  // of four such steps (256 orders), checked after each step, so every shorter order is checked
  // too, on the real shell and the command's real local door; the other first mate's link is a
  // stand-in connection, never dialed.
  it("tells only the shown first mate the window is in front, the command's included, after every order of up to four front changes and switches", async () => {
    type Step = "front" | "back" | typeof OWN_FIRST_MATE | "pro";
    const steps: Step[] = ["front", "back", OWN_FIRST_MATE, "pro"];
    let orders: Step[][] = [[]];
    for (let depth = 0; depth < 4; depth++)
      orders = orders.flatMap((order) => steps.map((step) => [...order, step]));
    expect(orders).toHaveLength(256);
    const device = createKeyIdentity("MacBook Air");
    const grant = deviceGrantSchema.parse({
      at: "192.168.1.11:47615",
      homeKey: createKeyIdentity("Home 1").pin,
      deviceId: "pro",
      kind: "view",
      key: device.key,
      cert: device.cert,
    });
    for (const order of orders) {
      let proHeard: boolean | undefined;
      const command = commandRun();
      await command.open().settled();
      const at = besideShell(command.doorDir, {
        view: {
          link: () => ({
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
              if (channel === "inf:window:front") proHeard = args[0] === true;
              if (channel === "inf:cards:list") return [];
              return { ok: true };
            }) as never,
            leave: async () => true,
            close: () => {},
          }),
        },
      });
      const pro = at.shell.firstMates.add(grant, 1, "MacBook Pro");
      at.shell.firstMates.show(OWN_FIRST_MATE, 2);
      await at.start();
      const commandSaid = () => command.asked("inf:window:front") as unknown[][];
      let said = commandSaid().length;
      let inFront = false;
      let shownNow: string = OWN_FIRST_MATE;
      for (const step of order) {
        const where = `${order.join(" ")}: after ${step}`;
        if (step === "front" || step === "back") {
          inFront = step === "front";
          at.shell.windowFront(inFront);
          said += 1;
        } else {
          const next = step === OWN_FIRST_MATE ? step : pro;
          if (next !== shownNow) said += 1;
          shownNow = next;
          await expect(at.shell.show(shownNow)).resolves.toBe(true);
        }
        // Each front change and switch tells the command's first mate once; it hears them in order.
        await vi.waitFor(() => expect(commandSaid(), where).toHaveLength(said), WAIT);
        expect(commandSaid().at(-1)?.[0] ?? false, `${where}: command`).toBe(
          shownNow === OWN_FIRST_MATE && inFront,
        );
        expect(proHeard ?? false, `${where}: pro`).toBe(shownNow === pro && inFront);
      }
      await at.shell.dispose();
      await command.stop();
    }
  }, 240_000);
});
