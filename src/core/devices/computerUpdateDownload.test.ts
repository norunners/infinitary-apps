import { existsSync, readdirSync } from "node:fs";
import { WORK_DOWNLOAD_SINCE } from "@shared/contractFeatures";
import { deviceLabel } from "@shared/devices";
import { remoteLoginWords } from "@shared/remoteLogin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundle, HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { macRelease } from "../../../tests/helpers/macRelease";
import type { DeviceUpdateEvent } from "./computers";
import { RemoteLoginRefusedError } from "./remoteLogin";

// Integration budget (docs/test-cohorts.md): on a Mac, a download from a local
// HTTPS release with curl, shasum, ditto and a stand-in codesign, the slowest
// 3.7 s (a paced download, and one that stalls for its two seconds). A poll
// waits for a computer that crosses the connection and starts again, so it
// waits for the rest of the test's budget (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/**
 * A Mac a command added downloads its update itself (INF-322, the captain's
 * direction B: every work computer, its count in Devices and the feed, and
 * this Mac's own copy at once when it cannot): the home names where its
 * version is published, and the computer's own run fetches it over HTTPS
 * from a stand-in release with the Mac's own curl, checks its SHA-256,
 * unpacks it with ditto and checks its publisher - a stand-in for codesign,
 * since no stand-in app carries the release's signature - then keeps it.
 * A computer on an older contract keeps the update order alone.
 */
describe.runIf(process.platform === "darwin")(
  "a Mac a command added, on a contract that takes the download order",
  () => {
    const mini = { name: "Mac mini", user: "builder", onThisMac: false };
    const label = deviceLabel(mini);

    /** This Mac's version as its release publishes it: a real zip over local HTTPS, trusted by curl here alone. */
    async function published(paceMs = 0) {
      const release = await macRelease(bundle("the published copy"), "0.13.0", paceMs);
      stops.push(() => release.stop());
      vi.stubEnv("CURL_CA_BUNDLE", release.cert);
      stops.push(() => {
        vi.unstubAllEnvs();
      });
      const url = release.downloads[release.publicUrl] ?? "";
      return { ...release, download: { url, sha256: release.sha256 } };
    }

    /** Each line the feed said, but the counts. */
    const lines = (said: DeviceUpdateEvent[]) =>
      said
        .filter((event) => !event.copy?.download && event.copy?.state !== "sending")
        .map((event) => event.text);
    const leftovers = (dataDir: string) =>
      readdirSync(dataDir).filter((entry) => entry.startsWith("update-"));

    it("downloads this Mac's version itself, counts it in one line rewritten in place, keeps it and starts again", async () => {
      const release = await published(100);
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const verifier = release.programs["/usr/bin/codesign"];
      const before = at.start({ appVersion: "0.1.20", verifier });
      await expect
        .poll(() => at.view()?.otherVersion)
        .toMatchObject({ updateBy: "connection", downloads: true });
      // Its publisher is checked once the whole download arrived: held there,
      // the count it reaches is the release's own size.
      release.signature("hold");
      const updating = at.computers.update(at.deviceId);
      await expect.poll(() => existsSync(release.verificationReady), { timeout: 8_000 }).toBe(true);
      await expect
        .poll(() => at.said.filter((event) => event.copy?.download).at(-1)?.copy?.download)
        .toEqual({ received: release.size, total: release.size });
      release.signature("valid");
      expect(await before.ended).toBe("updated");
      expect(at.kept()).toBe("the published copy");
      at.start({ appVersion: HOME_APP });
      await updating;

      const counts = at.said.filter((event) => event.copy?.download);
      expect(counts.length).toBeGreaterThan(1);
      expect(new Set(counts.map((event) => event.run?.id)).size).toBe(1);
      for (const { text, copy } of counts)
        expect(text).toBe(
          remoteLoginWords.downloading(label, copy?.download?.received ?? 0, release.size),
        );
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        remoteLoginWords.starting(label),
        remoteLoginWords.updated(mini, "running"),
      ]);
      expect(at.said.some((event) => event.copy?.state === "sending")).toBe(false);
      expect(release.requests()).toBe(1);
      expect(leftovers(at.dataDir)).toEqual([]);
    });

    it.each([
      ["does not match its checksum", "corrupt", true],
      ["cannot be downloaded", "fail", false],
    ] as const)(
      "sends this Mac's own copy at once, counted, when the download %s",
      async (_, mode, mismatch) => {
        const release = await published();
        release.mode(mode);
        const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
        const before = at.start({
          appVersion: "0.1.20",
          verifier: release.programs["/usr/bin/codesign"],
        });
        await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
        const updating = at.computers.update(at.deviceId);
        expect(await before.ended).toBe("updated");
        expect(at.kept()).toBe("the home's own copy");
        at.start({ appVersion: HOME_APP });
        await updating;
        expect(lines(at.said)).toEqual([
          remoteLoginWords.updating(mini),
          remoteLoginWords.downloadFallback(label, mismatch),
          remoteLoginWords.starting(label),
          remoteLoginWords.updated(mini, "running"),
        ]);
        const sent = at.said.filter((event) => event.copy?.state === "sending");
        expect(sent.at(-1)?.copy?.sent).toBeGreaterThan(0);
        expect(sent.at(-1)?.text).toBe(
          remoteLoginWords.sendingRow(label, sent.at(-1)?.copy?.sent ?? 0),
        );
        expect(leftovers(at.dataDir)).toEqual([]);
      },
    );

    it("sends this Mac's own copy when what it downloaded is not the release's publisher's", async () => {
      const release = await published();
      release.signature("wrong-team");
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      const updating = at.computers.update(at.deviceId);
      expect(await before.ended).toBe("updated");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(at.kept()).toBe("the home's own copy");
      expect(release.verifications()).toHaveLength(1);
      expect(lines(at.said)).toContain(remoteLoginWords.downloadFallback(label, true));
    });

    it("stops a download with nothing moving, leaves nothing of it there, and sends this Mac's copy", async () => {
      const release = await published();
      release.mode("hang");
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
        downloadIdleSeconds: 2,
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      const updating = at.computers.update(at.deviceId);
      expect(await before.ended).toBe("updated");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(at.kept()).toBe("the home's own copy");
      expect(lines(at.said)).toContain(remoteLoginWords.downloadFallback(label, false));
      await expect.poll(() => release.active()).toBe(0);
      expect(leftovers(at.dataDir)).toEqual([]);
    });

    // INF-369 F1, the captain's choice: this computer reconnects and follows the running download until the new version is up.
    it("followed through a dropped connection, its download goes on and the home waits for its new version", async () => {
      const release = await published();
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      // Held where it checks the publisher, the whole download arrived.
      release.signature("hold");
      const updating = at.computers.update(at.deviceId);
      await expect.poll(() => existsSync(release.verificationReady)).toBe(true);
      await at.drop();
      // Its link redials at once, so it never says it was out of reach; this Mac welcomes it again.
      await expect.poll(() => at.view()?.inReach).toBe(true);
      // Asked again while it downloads, it says so, and changes nothing.
      expect(
        await at.work.ask(at.deviceId, "fm:firstmate:update-download", [release.download], {
          anyVersion: true,
        }),
      ).toEqual({ updating: true });
      release.signature("valid");
      expect(await before.ended).toBe("updated");
      expect(at.kept()).toBe("the published copy");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        remoteLoginWords.updated(mini, "running"),
      ]);
      expect(at.said.at(-2)?.copy?.download).toEqual({
        received: release.size,
        total: release.size,
      });
      expect(release.requests()).toBe(1);
      expect(leftovers(at.dataDir)).toEqual([]);
    });

    it("asked to update while a download runs there, follows that download without falling back", async () => {
      const release = await published();
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      // An earlier update whose answer this Mac never heard, as after it restarted.
      release.signature("hold");
      const earlier = at.work.ask(at.deviceId, "fm:firstmate:update-download", [release.download], {
        anyVersion: true,
      });
      await expect.poll(() => existsSync(release.verificationReady)).toBe(true);
      const updating = at.computers.update(at.deviceId);
      await expect
        .poll(() => at.said.filter((event) => event.copy?.download).at(-1)?.copy?.download)
        .toEqual({ received: release.size, total: release.size });
      release.signature("valid");
      expect(await earlier).toMatchObject({ restarts: true });
      expect(await before.ended).toBe("updated");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        remoteLoginWords.updated(mini, "running"),
      ]);
      expect(at.said.some((event) => event.copy?.state === "sending")).toBe(false);
      expect(release.requests()).toBe(1);
    });

    // INF-369 N2: a home that could not look its version up asks the update order while an earlier download still runs there.
    it.each([
      ["kept its copy, answers as that download ended", "valid", "the published copy"],
      ["ended with nothing changed, goes on with the update", "invalid", "the home's own copy"],
    ] as const)(
      "asked the update order while a download runs there, waits for it: one that %s",
      async (_, signature, kept) => {
        const release = await published();
        // This Mac's lookup answers nothing now, as offline or past its limit on a slow hotspot.
        const at = await world({ kept: true, fromAnotherMac: true });
        const before = at.start({
          appVersion: "0.1.20",
          verifier: release.programs["/usr/bin/codesign"],
        });
        await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
        release.signature("hold");
        const earlier = at.work.ask(
          at.deviceId,
          "fm:firstmate:update-download",
          [release.download],
          {
            anyVersion: true,
          },
        );
        await expect.poll(() => existsSync(release.verificationReady)).toBe(true);
        const updating = at.computers.update(at.deviceId);
        await expect.poll(() => lines(at.said)).toEqual([remoteLoginWords.updating(mini)]);
        release.signature(signature);
        await earlier;
        expect(await before.ended).toBe("updated");
        expect(at.kept()).toBe(kept);
        at.start({ appVersion: HOME_APP });
        await updating;
        expect(lines(at.said)).toEqual([
          remoteLoginWords.updating(mini),
          remoteLoginWords.starting(label),
          remoteLoginWords.updated(mini, "running"),
        ]);
      },
    );

    it("whose run stopped part way comes back with nothing changed, and is sent this Mac's copy at once", async () => {
      const release = await published();
      release.mode("hang");
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      const updating = at.computers.update(at.deviceId);
      await expect.poll(() => release.active()).toBe(1);
      await before.stop();
      await expect.poll(() => release.active()).toBe(0);
      expect(leftovers(at.dataDir)).toEqual([]);
      // Its background starts it again on its old version: nothing is under way there.
      const again = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      expect(await again.ended).toBe("updated");
      expect(at.kept()).toBe("the home's own copy");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        remoteLoginWords.downloadFallback(label, false),
        remoteLoginWords.starting(label),
        remoteLoginWords.updated(mini, "running"),
      ]);
    });

    it("not heard from again within the wait, says it may already have updated, never that nothing changed", async () => {
      const release = await published();
      release.mode("hang");
      const at = await world({
        kept: true,
        fromAnotherMac: true,
        download: release.download,
        waitMs: 300,
      });
      const before = at.start({
        appVersion: "0.1.20",
        verifier: release.programs["/usr/bin/codesign"],
      });
      await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
      // The return wait can expire before the worker's stop finishes.
      const updating = at.computers.update(at.deviceId).catch((error: unknown) => error);
      await expect.poll(() => release.active()).toBe(1);
      await before.stop();
      const refusal = await updating;
      expect(refusal).toBeInstanceOf(RemoteLoginRefusedError);
      expect(refusal).toMatchObject({ message: remoteLoginWords.uncertain(label).join(" ") });
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        ...remoteLoginWords.uncertain(label),
      ]);
      expect(at.kept()).toBe("the copy it kept");
    });

    it("on an older contract, keeps the update order alone: it is sent this Mac's copy, counted, and never told of the download", async () => {
      const release = await published();
      const [major, minor] = WORK_DOWNLOAD_SINCE.split(".").map(Number);
      const at = await world({ kept: true, fromAnotherMac: true, download: release.download });
      const before = at.start({
        appVersion: "0.1.20",
        protocolVersion: `${major}.${(minor ?? 1) - 1}.0`,
      });
      await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
      expect(at.view()?.otherVersion?.downloads).toBeUndefined();
      const updating = at.computers.update(at.deviceId);
      expect(await before.ended).toBe("updated");
      at.start({ appVersion: HOME_APP });
      await updating;
      expect(at.kept()).toBe("the home's own copy");
      expect(release.requests()).toBe(0);
      expect(lines(at.said)).toEqual([
        remoteLoginWords.updating(mini),
        remoteLoginWords.starting(label),
        remoteLoginWords.updated(mini, "running"),
      ]);
      expect(at.said.some((event) => event.copy?.state === "sending")).toBe(true);
    });
  },
);
