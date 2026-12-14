import type { HostEngineRefused, InstalledBrowser } from "@core/host";
import * as m from "@shared/i18n/messages.generated";

/**
 * Why a task browser did not open under the managed key
 * `disableBuiltInBrowserEngine` (docs/task-browser.md, "Installed browser
 * engines"), said as the organization's: to its crewmate in its tool
 * answer, and to the captain in the browser view.
 */

// i18n-exempt: product names, the same in every language
const NAMES: Record<InstalledBrowser, string> = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
};

/** The installed browser a refusal names; Chrome when the computer tried none, as it tries Chrome first. */
const nameOf = (refused: HostEngineRefused): string => NAMES[refused.browser ?? "chrome"];

/** The crewmate's tool answer, served only to a model. */
export function crewmateEngineRefusal(refused: HostEngineRefused): string {
  const browser = nameOf(refused);
  // i18n-exempt: the crewmate's tool answer, served only to a model
  const why = {
    "not-installed": "the computer that runs this task has neither installed",
    "too-old": `${browser} on the computer that runs this task is too old to drive`,
    "would-not-start": `${browser} on the computer that runs this task did not start`,
    "debugging-off": `the organization's own policy for ${browser} turns off the remote debugging this browser is driven through (RemoteDebuggingAllowed)`,
    "extension-missing": `the extension ${refused.extension ?? ""} that the organization's policy installs in ${browser} did not start in time`,
  }[refused.reason];
  // i18n-exempt: the crewmate's tool answer, served only to a model
  return `No browser opened: your organization lets this task's browser open only in an installed Chrome or Edge (its managed policy disableBuiltInBrowserEngine), and ${why}. Only the organization's administrator can change this; tell the captain if the task needs a browser.`;
}

/** The captain's words in the browser view. */
export function captainEngineRefusal(refused: HostEngineRefused): string {
  const browser = nameOf(refused);
  switch (refused.reason) {
    case "not-installed":
      return m.cardBrowserEngineNotInstalled();
    case "too-old":
      return m.cardBrowserEngineTooOld({ browser });
    case "would-not-start":
      return m.cardBrowserEngineWouldNotStart({ browser });
    case "debugging-off":
      return m.cardBrowserEngineDebuggingOff({ browser });
    case "extension-missing":
      return m.cardBrowserEngineExtensionMissing({ browser, extension: refused.extension ?? "" });
  }
}
