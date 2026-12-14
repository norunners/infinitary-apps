import type { CoreServices } from "@core/coreServices";
import { NETWORK_KINDS, remoteAllowed, someRemoteAllowed } from "@shared/remoteAccess";

export function followHomeNetwork(
  services: Pick<CoreServices, "policy" | "devices" | "sshConnections" | "resetFarewells">,
): () => Promise<void> {
  // It listens where this Mac is now, and Devices says it, as the network
  // moves (docs/devices.md).
  // Each part follows only while the organization's policy leaves its kind
  // open: the network for any device that reaches this computer over one,
  // and Remote Login for the computers that run its work.
  let stopNetwork: (() => void) | undefined;
  let stopSsh: (() => Promise<void>) | undefined;
  const stopCurrent = () => {
    stopNetwork?.();
    stopNetwork = undefined;
    const stop = stopSsh;
    stopSsh = undefined;
    return stop?.() ?? Promise.resolve();
  };
  const followRemote = () => {
    const effective = services.policy.current().effective;
    if (!someRemoteAllowed(effective, NETWORK_KINDS)) {
      stopNetwork?.();
      stopNetwork = undefined;
    } else stopNetwork ??= services.devices.followNetwork();
    if (!remoteAllowed(effective, "work-computers")) {
      const stop = stopSsh;
      stopSsh = undefined;
      void stop?.();
    } else if (!stopSsh) {
      const stopConnections = services.sshConnections.start();
      const stopFarewells = services.resetFarewells.start();
      stopSsh = () => {
        stopFarewells();
        return stopConnections();
      };
    }
  };
  const stopFollowingPolicy = services.policy.subscribe(followRemote);
  followRemote();
  return () => {
    stopFollowingPolicy();
    return stopCurrent();
  };
}

/**
 * Closes a home in order - its connection, then its SSH connections, through
 * which devices hear it quit, then its core - running every step even when an
 * earlier one fails, and rejecting with the first failure once all have run.
 */
export async function closeHome(mode: {
  connection: { close: () => Promise<void> };
  stopSsh: () => Promise<void>;
  core: { dispose: () => Promise<void> };
}): Promise<void> {
  let failed: { error: unknown } | undefined;
  for (const step of [
    () => mode.connection.close(),
    () => mode.stopSsh(),
    () => mode.core.dispose(),
  ]) {
    try {
      await step();
    } catch (error) {
      failed ??= { error };
    }
  }
  if (failed) throw failed.error;
}
