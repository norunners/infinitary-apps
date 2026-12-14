import { someRemoteAllowed } from "@shared/remoteAccess";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { resolveTailscaleBinary } from "./binary";
import { TailscaleService } from "./tailscaleService";

/**
 * Built-in Tailscale at the home, for phones away and computers that run work
 * (src/shared/remoteAccess.ts), following the administrator's remote-access policy.
 */
export function startHomeTailscale({
  policy,
  paths,
  host,
  devices,
  computerName,
  emit,
}: {
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  paths: Pick<AppPaths, "userData">;
  host: Pick<HostCapabilities, "app">;
  devices: Pick<HomeDevices["pairing"], "port" | "offerTailscale" | "notifyAddressesChanged">;
  computerName: () => string;
  emit: CoreEventSink;
}) {
  const remoteAccessDisabled = () =>
    !someRemoteAllowed(policy.current().effective, ["phones", "work-computers"]);
  const tailscale = new TailscaleService({
    remoteAccessDisabled,
    userDataDir: paths.userData,
    binaryPath: resolveTailscaleBinary(host.app),
    listenPort: devices.port,
    role: "home",
    computerName,
  });
  devices.offerTailscale(() => tailscale.targets(devices.port));
  tailscale.subscribe((status) => {
    emit("inf:devices:tailscale", status);
    devices.notifyAddressesChanged();
  });
  void tailscale.start();
  let wasRemoteOff = remoteAccessDisabled();
  const stopTailscalePolicy = policy.subscribe(() => {
    const off = remoteAccessDisabled();
    if (wasRemoteOff === off) return;
    wasRemoteOff = off;
    void tailscale.policyChanged();
  });
  return { tailscale, stopTailscalePolicy };
}
