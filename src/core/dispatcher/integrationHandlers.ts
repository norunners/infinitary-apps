import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import type { CoreServices } from "../coreServices";
import { SIGN_IN_RETURN_WORDS, type SignInReturns } from "../signInReturns";

type IntegrationHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:integrations:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** The core dispatcher validates requests and authority before these calls. */
export function integrationHandlers(
  services: Pick<CoreServices, "integrations" | "integrationInbox">,
  signInReturns: SignInReturns | undefined,
  say: (text: string) => void,
): IntegrationHandlers {
  return {
    // Integrations (docs/integrations.md): Settings and app_change alike.
    "inf:integrations:list": () => services.integrations.view(),
    "inf:integrations:add": (server, how) =>
      services.integrations.add("mcp", server, how?.signIn === true, how?.attempt, how?.app),
    "inf:integrations:sign-in-again": (id) => services.integrations.signInAgain(id),
    "inf:integrations:sign-in-page": (only) => services.integrations.openSignInPage(only?.attempt),
    "inf:integrations:sign-in": async (kind, consent) => {
      const signedIn = await services.integrations.signIn(kind, consent);
      // Adding the inbox turns its rule on with it (docs/integrations.md, "The inbox").
      if (kind === "inbox") services.integrationInbox.added(say);
      return signedIn;
    },
    // What a browser on the computer the person is at brought back to a
    // sign-in waiting here (docs/view.md, "A sign-in that returns to the
    // first mate's computer").
    "inf:integrations:sign-in-return": ({ id, address }) => {
      if (!signInReturns) throw new Error(SIGN_IN_RETURN_WORDS.gone);
      return signInReturns.deliver(id, address);
    },
    "inf:integrations:sign-in-cancel": (only) => {
      services.integrations.cancelSignIn(only?.attempt);
      return services.integrations.view();
    },
    "inf:integrations:inbox-link": () => {
      services.integrationInbox.link();
      return services.integrations.changed();
    },
    "inf:integrations:configure": (id, patch) =>
      "runs" in patch
        ? services.integrations.editRuns(id, patch.runs, patch.expected)
        : services.integrations.configure(id, patch),
    "inf:integrations:rule": (id, action, allowed, expected) =>
      services.integrations.setRule(id, action, allowed, expected),
    "inf:integrations:places": () => services.integrations.places(),
    "inf:integrations:forget-place": (id, action, scope) =>
      services.integrations.forgetPlace(id, action, scope),
    "inf:integrations:remove": (id) => services.integrations.remove(id),
    "inf:integrations:check": (id) => services.integrations.check(id),
    "inf:integrations:secret": (id, slot, value) =>
      services.integrations.setSecret(id, slot, value),
    "inf:integrations:client": (kind, file) => services.integrations.keepClient(kind, file),
  };
}
