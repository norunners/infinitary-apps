import { systemSystemctl } from "@core/helper/background";
import type { Systemctl } from "@core/helper/serviceLifecycle";
import { hostEnv } from "@core/hostEnv";
import { findOnPath } from "@core/userBin";

/**
 * Whether this user's desktop session can show the secret store's prompt on
 * Linux (docs/secrets.md, "Opening GNOME Keyring with its password"), asked
 * at each Unlock and each ask card. The store's prompt is started by the
 * store, which the user's systemd starts with its own environment, so that
 * environment's DISPLAY or WAYLAND_DISPLAY is the answer. A run started at
 * login or boot can begin before the session hands its display to systemd,
 * and its unit drops WAYLAND_DISPLAY, so its own environment is not; it
 * counts only as a yes, read once at start before a run points DISPLAY at a
 * display of its own. A user manager that does not answer reads as none.
 */
export function sessionScreen(
  startedWith: NodeJS.ProcessEnv,
  systemctl: () => Systemctl | null = userSystemctl,
): () => Promise<boolean> {
  const started = Boolean(startedWith.DISPLAY || startedWith.WAYLAND_DISPLAY);
  return async () => {
    if (started) return true;
    const program = systemctl();
    if (!program) return false;
    const read = await program(["--user", "show-environment"]).catch(() => undefined);
    if (!read?.ok) return false;
    return read.output
      .split("\n")
      .some((line) => /^(DISPLAY|WAYLAND_DISPLAY)=\S/.test(line.trim()));
  };
}

function userSystemctl(): Systemctl | null {
  const found = findOnPath("systemctl", hostEnv());
  return found ? systemSystemctl(found) : null;
}
