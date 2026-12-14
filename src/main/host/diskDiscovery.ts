import { hostEnv } from "@core/hostEnv";
import { DiscoveryProbes, type DiskDiscovery, threadDiscovery } from "@core/placed/diskVolumes";
import { utilityProcess } from "electron";

/**
 * One killable process reads every path the reader has not placed on a volume yet; folders that
 * each answered before are read again on a thread, so a recheck at rest starts no process.
 */
export function diskDiscovery(entry: string): DiskDiscovery {
  const discover = new DiscoveryProbes((paths, message, exited) => {
    const probe = utilityProcess.fork(entry, [], {
      // i18n-exempt: System process name, not app interface text.
      serviceName: "Infinitary Disk Discovery",
      stdio: "ignore",
      env: hostEnv(),
    });
    probe.on("message", message);
    probe.once("exit", exited);
    probe.once("spawn", () => probe.postMessage(paths));
    return () => probe.kill();
  }).discover;
  return Object.assign(discover, { recheck: threadDiscovery() });
}
