import type { ShellPreferencesService } from "../preferences/shellPreferences";
import type { StandIns } from "../standIns";
import type { SettingsStore } from "../storage/settingsStore";
import { LaunchWatch } from "./safeMode";

/**
 * The home's launch watch (docs/personal-panels.md, "Hardening (Step 5)"),
 * begun once at boot: whether this launch starts with the captain's own
 * panels off.
 */
export function watchHomeLaunch({
  settings,
  standIns,
  preferences,
}: {
  settings: Pick<SettingsStore, "getLaunchRecord" | "setLaunchRecord">;
  standIns: Pick<StandIns, "earlyLaunchMs">;
  preferences: Pick<ShellPreferencesService, "get" | "setPersonalPanels">;
}): { launchWatch: LaunchWatch; enteredSafeMode: boolean; personalPanelsEnabled: boolean } {
  // Safe-mode boot (talk-to-personalize Step 5): before anything a personal
  // panel could reach, decide whether the last two launches survived. Two
  // that did not come up with the captain's own panels off, with the reason
  // recorded so the app can say why rather than losing them silently.
  //
  // Dev/e2e may widen the window a launch has to survive, so the crash-loop
  // fixture kills the app on a signal rather than racing a slow boot; a
  // packaged build always uses the design's.
  const launchWatch = new LaunchWatch({
    read: () => settings.getLaunchRecord(),
    write: (record) => settings.setLaunchRecord(record),
    ...(standIns.earlyLaunchMs !== undefined ? { earlyLaunchMs: standIns.earlyLaunchMs } : {}),
  });
  const launch = launchWatch.begin();
  const enteredSafeMode = launch.safeMode && preferences.get().panels.enabled;
  if (enteredSafeMode) preferences.setPersonalPanels(false, "safe-mode");
  const personalPanelsEnabled = preferences.get().panels.enabled;
  return { launchWatch, enteredSafeMode, personalPanelsEnabled };
}
