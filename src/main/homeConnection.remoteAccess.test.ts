import { randomBytes } from "node:crypto";
import { cpSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { HomeLink } from "@core/devices/homeLink";
import { SshConnections } from "@core/devices/sshConnections";
import { startCore } from "@core/index";
import { appPathsFor } from "@core/paths";
import { PhonePushes } from "@core/phonePush";
import { createManagedPolicy } from "@core/policy/managedPolicy";
import { writeTailscaleEnabledFile } from "@core/tailscale/tailscaleService";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { afterEach, expect, it, vi } from "vitest";
import { AT_FIRST_LAUNCH, fakeHost } from "../../tests/helpers/bootedCore";
import { claimedPort } from "../../tests/helpers/claimedPort";
import { ANOTHER_USER, answersAt, home } from "../../tests/helpers/connectionHome";
import { standInDnsSd } from "../../tests/helpers/dnsSdStandIn";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { forwardSocket } from "../../tests/helpers/socketForward";
import { writeTailscaleStandIn } from "../../tests/helpers/tailscaleStandIn";
import { openHomeConnection } from "./homeConnection";
import { followHomeNetwork } from "./shellHomeNetwork";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// The approved enterprise plan leaves the home listener, Tailscale, SSH and
// announcement off when a managed home boots with saved peers. The direct
// PhonePushes and HomeLink checks cover their signal guards, not their callers.
it("gates managed home startup and checks the relay and dial signal guards", async () => {
  const enrolled = await home({ pairing: { joinsFromAnotherMac: true } });
  const macLink = enrolled.link("mac");
  await enrolled.connection.settled();
  const grant = await claimLink(macLink, { ...AT_FIRST_LAUNCH, name: "Studio Mac" });
  const invite = enrolled.pairing.invite(
    { kind: "work", at: enrolled.at },
    { remoteLogin: "builder@studio.local", via: "ssh", locality: "elsewhere" },
  );
  await enrolled.connection.settled();
  const forward = await forwardSocket(enrolled.port);
  const worker = await claimLink(
    invite.link,
    { kind: "work", name: "Build worker", user: ANOTHER_USER },
    { target: { socket: forward.socket } },
  ).finally(forward.close);
  const userDataDir = scratchDir("remote-off-core-");
  cpSync(enrolled.devicesDir, appPathsFor(userDataDir).devicesDir, { recursive: true });
  await enrolled.connection.close();

  const source = scratchDir("remote-off-policy-");
  writeFileSync(join(source, "managed-policy.json"), '{"disableRemoteAccess":true}');
  const policy = await createManagedPolicy({ standIns: { policyDir: source } });
  const port = await claimedPort();
  const tailscalePid = join(userDataDir, "tailscale-pid");
  const dns = standInDnsSd([{ name: "Studio Mac", at: "studio.local" }]);
  writeTailscaleEnabledFile(userDataDir, true);
  vi.stubEnv("PI_OFFLINE", "1");
  vi.stubEnv("INFINITARY_CONNECTION_LOOPBACK_PORT", String(port));
  vi.stubEnv("INFINITARY_DNS_SD", dns);
  vi.stubEnv("INFINITARY_SSH", process.execPath);
  vi.stubEnv(
    "INFINITARY_TAILSCALE_BIN",
    writeTailscaleStandIn(userDataDir, { pidFile: tailscalePid }),
  );
  const sshStart = vi.spyOn(SshConnections.prototype, "start");
  const dial = vi.fn(async () => {
    throw new Error("Unexpected home dial");
  });
  const link = new HomeLink({ grant, dial, onState: () => {}, onPush: () => {} });
  const relay = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  const pushes = new PhonePushes({
    remoteAccessSignal: () => policy.remoteAccessSignal(),
    targets: () => [
      {
        deviceId: "office-iphone",
        registration: {
          token: "5f3c8e1a9b2d4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e",
          environment: "development",
          grant: `1797811200.${randomBytes(32).toString("base64url")}`,
          key: randomBytes(32).toString("base64url"),
        },
      },
    ],
    forget: () => {},
    fetch: relay,
    relay: "https://relay.test/v1/push",
    onProblem: (text) => {
      throw new Error(text);
    },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let connection: ReturnType<typeof openHomeConnection> | undefined;
  let stopNetwork: (() => Promise<void>) | undefined;
  try {
    core = await startCore(fakeHost(userDataDir).host, { policy });
    connection = openHomeConnection(core, () => "Home Mac", {});
    stopNetwork = followHomeNetwork(core.services);
    await connection.settled();
    link.start(policy.remoteAccessSignal());
    pushes.send({
      kind: "card",
      cardId: "card-launch-week",
      title: "Plan the launch week",
      body: "Three dates fit; pick one.",
    });
    await pushes.settled();

    expect(core.services.devices.list().map(({ id }) => id)).toEqual(
      expect.arrayContaining([grant.deviceId, worker.deviceId]),
    );
    expect(core.services.devices.sshConnections()).toEqual([
      { deviceId: worker.deviceId, address: "builder@studio.local" },
    ]);
    expect(await core.dispatch("inf:app:healthcheck", [])).toMatchObject({ ok: true });
    expect(connection.listening()).toEqual([]);
    expect(await answersAt(port)).toBe(false);
    await expect(core.services.tailscale.setEnabled(true)).rejects.toThrow(REMOTE_ACCESS_DISABLED);
    expect(core.services.tailscale.status()).toMatchObject({ state: "off" });
    expect(existsSync(tailscalePid)).toBe(false);
    expect(sshStart).not.toHaveBeenCalled();
    expect(core.services.homeAnnouncement.announcing).toBe(false);
    expect(existsSync(join(dirname(dns), "args"))).toBe(false);
    expect(relay).not.toHaveBeenCalled();
    expect(dial).not.toHaveBeenCalled();
  } finally {
    link.close(true);
    await stopNetwork?.();
    await connection?.close();
    await core?.dispose();
    policy.stop();
  }
}, 60_000);
