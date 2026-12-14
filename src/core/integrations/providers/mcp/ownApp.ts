import type { IntegrationOwnApp } from "@shared/integrations";
import type { HttpCredential } from "../../../secrets/httpBroker";
import type { McpOwnApp } from "./signIn";
import type { McpSavedSignIn } from "./store";

/**
 * Whether an app of the person's own may sign in where the page they approve
 * it on is `page` and its code and secret go to `token`: only on one host,
 * port included, read as a browser reads the address.
 */
export function oneHost(page: string, token: string): boolean {
  try {
    return new URL(page).host === new URL(token).host;
  } catch {
    return false;
  }
}

/** The fields a code's trade for keys sends (RFC 6749 §4.1.3, RFC 7636, RFC 8707). */
const EXCHANGE_FIELDS = new Set([
  "grant_type",
  "code",
  "code_verifier",
  "redirect_uri",
  "client_id",
  "resource",
]);

/** How a sign-in's client shows itself to its token or revocation address, its key from Secrets. */
export function addClient(
  signIn: McpSavedSignIn,
  form: Record<string, string>,
  credentials: Record<string, HttpCredential>,
): void {
  if (signIn.clientAuth === "client_secret_basic" && signIn.clientKey)
    credentials.client = {
      ref: signIn.clientKey,
      // i18n-exempt: the HTTP authorization scheme's own name
      delivery: { kind: "header", name: "authorization", prefix: "Basic " },
    };
  else form.client_id = signIn.clientId;
  if (signIn.clientAuth === "client_secret_post" && signIn.clientKey)
    credentials.client = {
      ref: signIn.clientKey,
      delivery: { kind: "form", name: "client_secret" },
    };
}

/** The same address however it was written; undefined for one that is not an address. */
function hrefOf(address: string): string | undefined {
  try {
    return new URL(address).href;
  } catch {
    return undefined;
  }
}

/**
 * The form a sign-in again with the person's own app sends to trade its
 * code for keys, checked field by field: only the fields such a trade
 * sends, for the app and resource `signIn` names, back to `returnTo`, and
 * only to the token address saved with `signIn`, since the kept secret goes
 * nowhere else (docs/secrets.md, "App sign-ins"); the client's own fields
 * come from `addClient`. Undefined for anything else.
 */
export function exchangeForm(
  sent: unknown,
  signIn: McpSavedSignIn,
  returnTo: string,
  to: string,
): Record<string, string> | undefined {
  const saved = hrefOf(signIn.token);
  if (!saved || hrefOf(to) !== saved) return undefined;
  if (!signIn.clientKey || !sent || typeof sent !== "object" || Array.isArray(sent))
    return undefined;
  const form: Record<string, string> = {};
  for (const [field, value] of Object.entries(sent)) {
    if (!EXCHANGE_FIELDS.has(field) || typeof value !== "string") return undefined;
    form[field] = value;
  }
  if (
    form.grant_type !== "authorization_code" ||
    !form.code ||
    form.redirect_uri !== returnTo ||
    (form.client_id !== undefined && form.client_id !== signIn.clientId) ||
    (form.resource !== undefined && form.resource !== signIn.resource)
  )
    return undefined;
  delete form.client_id;
  return form;
}

/**
 * The app a sign-in uses: the one the person typed in Settings, or, signing
 * in again, the app the sign-in it replaces used, whose secret Secrets keeps
 * and `send` adds when the code is traded for keys.
 */
export function ownAppOf(
  typed: IntegrationOwnApp | undefined,
  again: McpSavedSignIn | undefined,
  send: (again: McpSavedSignIn, token: string, form: URLSearchParams) => Promise<Response>,
): McpOwnApp | undefined {
  if (typed)
    return {
      clientId: typed.clientId.trim(),
      ...(typed.clientSecret ? { clientSecret: typed.clientSecret } : {}),
    };
  if (!again?.ownApp) return undefined;
  return {
    clientId: again.clientId,
    ...(again.clientKey && again.clientAuth !== "none"
      ? {
          kept: {
            clientAuth: again.clientAuth,
            send: (token: string, form: URLSearchParams) => send(again, token, form),
          },
        }
      : {}),
  };
}
