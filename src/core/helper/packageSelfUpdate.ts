import { dirname } from "node:path";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { isAlphaVersion } from "@shared/semver";
import type { UpdateChannel } from "@shared/update";
import { lockedChannel } from "../update/channelLock";
import type { RootUpdater } from "../update/rootUpdater";
import { resolveUpdateChannel } from "../update/updateChannels";
import { rememberUpdateChannel } from "../update/updateDownload";

/**
 * A joined deb or rpm work computer whose package's own updater runs with
 * no password (docs/linux-packages.md, "Updates with no password"): it
 * installs only its home's version, the one the captain clicked to install
 * there, never a version of its own choosing (docs/devices.md, "Updating by
 * itself").
 */
export function packageSelfUpdate(options: {
  rootUpdater: RootUpdater | undefined;
  /** The run's `work` folder, inside the app's data folder. */
  dataDir: string;
  appVersion: string | undefined;
  packaged: boolean;
  /** The home's own version, from its newest welcome; none from an older home. */
  homeApp: () => string | null | undefined;
  policy: () => Promise<{ current: () => ManagedPolicy }>;
}) {
  const { rootUpdater } = options;
  const appData = dirname(options.dataDir);
  // The channel this computer's app chose, kept across the versions it follows.
  const ownChannel = (): UpdateChannel =>
    resolveUpdateChannel(
      appData,
      options.appVersion ?? "0.0.0",
      options.packaged ? process.resourcesPath : undefined,
    );
  return {
    updatesItself: async (): Promise<boolean> =>
      !!rootUpdater && (await rootUpdater.allowed().catch(() => false)),
    /** Installs the home's version, or throws why not. */
    install: async (): Promise<void> => {
      const version = options.homeApp();
      const channel: UpdateChannel = version && isAlphaVersion(version) ? "alpha" : "stable";
      const locked = lockedChannel((await options.policy()).current())?.channel;
      if (!rootUpdater || !version || (locked === "stable" && channel === "alpha"))
        throw new Error(
          "This computer installs only its home's version, which its home did not say or its policy keeps from it.",
        );
      const own = ownChannel();
      await rootUpdater.run(channel, version);
      // The new version reads this computer's own channel, as an install from the app remembers it.
      await rememberUpdateChannel(appData, own, version);
    },
  };
}
