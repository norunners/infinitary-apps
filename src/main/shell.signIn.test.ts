import { existsSync } from "node:fs";
import { join } from "node:path";
import { AddressSignIn, shellSignInTrust } from "@core/devices/addressSignIn";
import { PhoneDoor } from "@core/devices/phoneDoor";
import { PHONE_DOOR_FOLDER } from "@shared/phoneLink";
import { describe, expect, it, vi } from "vitest";
import { closeEach, doors, server } from "../../tests/helpers/remoteLoginHome";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, stopEachTest, stops } from "../../tests/helpers/shellStandIns";
import { SSH_SERVER_AVAILABLE } from "../../tests/helpers/sshServer";
import { viewShell } from "../../tests/helpers/viewShell";

/**
 * Join by its address on a computer with no first mate of its own
 * (docs/view.md, "Joining by its address"): the shell signs in over a real
 * sshd with its own sign-in store, to a real door over real pairing.
 */

// Real processes: sshd and ssh, as src/core/devices/remoteLoginLink.test.ts
// (docs/test-cohorts.md "Budgets").
vi.setConfig({ testTimeout: 15_000 });

stopEachTest();

describe.runIf(SSH_SERVER_AVAILABLE)(
  "several first mates on one computer, joined by address",
  () => {
    // The captain's answer to the review of the several first mates plan: a computer with no first
    // mate of its own joins another by its address with a sign-in store of the shell's own.
    it("joins another by its address with no first mate here, signing in with the shell's own yeses", async () => {
      stops.push(closeEach);
      const pro = await otherMac();
      const studio = await otherMac();
      // Studio's open Infinitary answers the fixed command at its door with a link of its own.
      const studioData = join(scratchDir("infinitary-shell-studio-"), "data");
      doors.push(
        await PhoneDoor.open({
          dir: join(studioData, PHONE_DOOR_FOLDER),
          invite: () => studio.pairing.invite({ kind: "mac", at: studio.at }),
          listening: async () => {},
        }),
      );
      const sshd = await server();
      const signInDir = join(scratchDir("infinitary-shell-sign-in-"), "sign-in");
      const signIn = new AddressSignIn({
        ssh: sshd.ssh({ remote: { INFINITARY_USER_DATA_DIR: studioData } }),
        trust: shellSignInTrust(signInDir, () => {}),
      });
      const air = viewShell(undefined, undefined, { signIn: () => signIn });
      await air.shell.start();
      // At an untouched first launch the join replaces its own first mate: this computer has none.
      await expect(air.shell.join(await pro.link("mac"))).resolves.toEqual({ ok: true });
      await air.until(() => air.shell.thisMac().role === "view");
      expect(air.shell.firstMatesView()).toMatchObject({ joinsByAddress: true });

      const asked = await air.shell.joinAt(sshd.address);
      if (!("asks" in asked) || asked.asks !== "confirm") throw new Error("No key line.");
      await expect(air.shell.joinAt(sshd.address, { confirm: asked.line })).resolves.toEqual({
        asks: "join",
        runsWork: false,
        alsoPrivate: false,
      });
      // The yes is kept in the shell's own folder, which no first mate here writes.
      expect(existsSync(join(signInDir, "host-trust.json"))).toBe(true);
      const proId = air.shell.firstMatesView().shown;
      await expect(air.shell.joinHeld("join")).resolves.toEqual({ ok: true });
      await air.until(() => air.shell.firstMatesView().shown !== proId);
      await air.until(() => air.view().contact === "in-reach");
      expect(studio.pairing.list().map((device) => device.name)).toEqual(["MacBook Air"]);
      // Pro stays kept beside it; the own first mate started once at launch and stopped at the first join, never again.
      expect(air.shell.firstMatesView().rows.map((row) => row.id)).toContain(proId);
      expect(air.startCore).toHaveBeenCalledTimes(1);
      expect(air.own.dispose).toHaveBeenCalledTimes(1);
      // The next ask goes straight to a link: the shell kept the yes.
      await expect(air.shell.joinAt(sshd.address)).resolves.toMatchObject({ asks: "join" });
    });
  },
);
