import { HERE } from "@shared/deviceNames";
import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { browserPolicyResult } from "../browser/browserPolicy";
import { privateSiteChannels } from "../browser/privateSites";
import type { CoreServices } from "../coreServices";

type BrowserHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:browser:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** What a task browser command answers on a core that keeps none (an installed build). */
export const NO_TASK_BROWSERS = `${HERE.This} keeps no task browsers.`;

/** The core dispatcher validates requests and authority before these calls. */
export function browserHandlers(
  services: Pick<CoreServices, "browsers" | "browserData" | "policy" | "supervisor">,
): BrowserHandlers {
  const readBrowserData = () => services.browserData ?? services.browsers;
  return {
    // Asked with nobody to show pictures to, such as the first mate's own
    // tools: there is nothing to watch for (`answerViewer` answers a viewer).
    "inf:browser:watch": () => ({ watching: false }),
    "inf:browser:unwatch": () => ({ ok: true as const }),
    "inf:browser:size": () => ({ ok: true as const }),

    // The captain's own input while they have control (docs/task-browser.md,
    // "Taking control"): refused unless he holds the browser; nothing here
    // or in the browser records it.
    "inf:browser:input": async (taskId, input) =>
      services.browsers
        ? services.browsers.captainInput(taskId, input)
        : { ok: false, text: NO_TASK_BROWSERS },

    // What the task's page names on screen, read once when the captain's Point at
    // holds its picture (docs/task-browser.md, "Pointing at a page"); nothing is recorded.
    "inf:browser:places": async (taskId) =>
      services.browsers ? services.browsers.places(taskId) : { ok: false as const },

    // The captain's own clicks in a task's browser view (docs/task-browser.md).
    "inf:browser:stop": (taskId) =>
      services.browsers?.stopByCaptain(taskId) ?? { ok: false, text: NO_TASK_BROWSERS },

    "inf:browser:reopen": async (taskId) =>
      services.browsers ? services.browsers.reopen(taskId) : { ok: false, text: NO_TASK_BROWSERS },

    "inf:browser:take": async (taskId, handle) =>
      services.browsers
        ? services.browsers.takeControl(taskId, handle)
        : { ok: false, text: NO_TASK_BROWSERS },

    "inf:browser:ask": async (taskId, handle, id, answer) =>
      services.browsers
        ? services.browsers.answerAsk(taskId, handle, id, answer)
        : { ok: false, text: NO_TASK_BROWSERS },

    // Words left in the docked request's field wait for the return's one
    // wake (docs/task-browser.md, "Asking for help"), which may come from
    // another computer after this answers; a refused return lets them go.
    "inf:browser:return": async (taskId, handle, options) => {
      if (!services.browsers) return { ok: false, text: NO_TASK_BROWSERS };
      const { words, ...rest } = options ?? {};
      const cardActions = services.supervisor.cardActions;
      cardActions.holdReturnWords(taskId, words ?? null);
      const result = await services.browsers.returnControl(taskId, handle, rest);
      if (!result.ok) cardActions.holdReturnWords(taskId, null);
      return result;
    },

    // The signed-in sites each computer keeps (docs/task-browser.md, "Signed-in sites").
    "inf:browser:sign-ins": async () =>
      readBrowserData()?.signInsView() ?? { available: false, signIns: [] },

    "inf:browser:sign-ins:automatic": async (site, id, automatic, deviceId) =>
      services.browsers
        ? services.browsers.allowAutomaticSignIn(site, id, automatic, deviceId)
        : { ok: false, text: NO_TASK_BROWSERS },

    "inf:browser:sign-ins:remove": async (site, deviceId) =>
      readBrowserData()?.removeSavedSignIn(site, deviceId) ?? { ok: false, text: NO_TASK_BROWSERS },

    "inf:browser:sign-ins:remove-all": async (deviceId) =>
      readBrowserData()?.removeAllSavedSignIns(deviceId) ?? { ok: false, text: NO_TASK_BROWSERS },
    ...privateSiteChannels(() => readBrowserData()?.privateSites, NO_TASK_BROWSERS),
    "inf:browser:private-sites:add": (site) =>
      services.policy.current().effective.disableBrowser
        ? browserPolicyResult()
        : (services.browsers?.privateSites.add(site) ?? { ok: false, text: NO_TASK_BROWSERS }),
  };
}
