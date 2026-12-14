import { type BrowserRules, headersFor, NO_BROWSER_RULES, pageRefusal } from "@shared/browserRules";
import { HERE } from "@shared/deviceNames";
import type { TaskBrowserBlock } from "@shared/taskBrowser";
import { isPublicAddress, literalAddress } from "./addresses";

/**
 * Where a task browser may go (docs/task-browser.md, "Where a page may go").
 *
 * A task's browser reaches public websites over https, and the pages a
 * project serves on this Mac: an address on loopback (`localhost`,
 * `*.localhost`, `127.0.0.0/8`, `[::1]`) that the crewmate itself opened
 * with `infinitary-browser-axi open`. Opening one registers its origin for the task,
 * so the page's own requests to it go through. A page's own top-level move to
 * another local service also goes through, and then only a page at that
 * service reaches it (`decidePageRequest`). Everything else is refused before
 * it leaves: another local service by any other way, an address on a private
 * network, a public website over plain http, a file, an app scheme. The crewmate's
 * own shell is not fenced by this; the page is, so a hostile page cannot
 * reach the rest of this Mac or its network through the task's browser.
 *
 * This is the address as written. A public name can still resolve to a
 * private address, so every connection to the internet also goes through
 * the connection guard (`connectionGuard.ts`), which resolves the name
 * itself and connects only to the public address it checked.
 *
 * A name on the captain's private sites list (`listed`, docs/task-browser.md,
 * "Private sites") is opened over https or http, by the crewmate and by any
 * page, as an ordinary browser allows; the guard still checks where it
 * leads. An address written out stays refused, listed or not.
 *
 * An organization's rules (`rules`, docs/task-browser.md, "An
 * organization's rules") come first: an address its lists keep a page or
 * frame from, or a site two of its header rules disagree on, is refused
 * whatever else would let it through, this computer's own pages and the
 * private sites included.
 *
 * Pure: every caller hands in the task's registered origins.
 */

/** Schemes a page may use for content it makes itself; never a request off the page. */
const PAGE_LOCAL_SCHEMES = new Set(["data:", "blob:", "about:"]);

const WEB_SCHEMES = new Set(["http:", "https:", "ws:", "wss:"]);

/**
 * The schemes a browser loads, or refuses, itself (docs/task-browser.md,
 * "Where a page may go"). A move to an address of any other scheme is one
 * the browser would hand to another app on its computer, which a task
 * browser never does; in Chrome its question about that app stops the page
 * taking input until someone answers it in Chrome's own window.
 */
export const BROWSER_SCHEMES: readonly string[] = [
  "http",
  "https",
  "ws",
  "wss",
  "data",
  "blob",
  "about",
  "javascript",
  "filesystem",
  "file",
  "chrome",
  "chrome-error",
  "chrome-untrusted",
  "devtools",
  "view-source",
];

/** Whether an address names a scheme only another app on the computer could open, such as `msauth:` or `dict:`. */
export function opensAnotherApp(address: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(address)?.[1]?.toLowerCase();
  return scheme !== undefined && !BROWSER_SCHEMES.includes(scheme);
}

/** The secure twin of a scheme shares its default port's role, not its number. */
const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "ws:": "80",
  "https:": "443",
  "wss:": "443",
};

/** Whether a hostname, as `URL` parses it, names this Mac's loopback. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "[::1]") return true;
  const octets = host.split(".");
  if (octets.length !== 4 || !octets.every((part) => /^\d{1,3}$/.test(part))) return false;
  return octets[0] === "127" && octets.every((part) => Number(part) <= 255);
}

/**
 * The origin key a registration and a request share: host and port, with
 * `ws` folded onto `http` and `wss` onto `https` (a dev server's live
 * reload rides a socket on its own port).
 */
export function originKey(url: URL): string {
  const scheme =
    url.protocol === "ws:" ? "http:" : url.protocol === "wss:" ? "https:" : url.protocol;
  const port = url.port || DEFAULT_PORTS[url.protocol] || "";
  return `${scheme}//${url.hostname.toLowerCase()}:${port}`;
}

function parse(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/** Whether a name is on the captain's private sites list; none is when absent. */
export type ListedSite = (hostname: string) => boolean;

/**
 * Why an address was not opened: in words a crewmate's answer carries, and
 * as a kind the captain's own words are chosen by (`captainAddress`):
 * `address` not a web address, `scheme` not over http or https, `listener`
 * where a server listens, `private` an address on a network, `insecure` a
 * website over plain http, `policy` an address the organization's rules
 * keep this browser from.
 */
export type OpenRefusal = {
  ok: false;
  reason: string;
  kind: "address" | "scheme" | "listener" | "private" | "insecure" | "policy";
};

/**
 * The organization's refusal of a page at an address, in the crewmate's
 * words, or nothing when its rules let a page open there. It names the
 * policy key, so the crewmate can say in its report what stopped it.
 */
function policyRefusal(url: URL, rules: BrowserRules): OpenRefusal | undefined {
  const shown = `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  const after =
    // i18n-exempt: served only to the crewmate's model
    "Do not try to reach it another way; if the task needs it, say so in your report, naming the address.";
  const clash = headersFor(rules, url);
  if ("clash" in clash) {
    return {
      ok: false,
      kind: "policy",
      // i18n-exempt: served only to the crewmate's model
      reason: `Your organization's browserRequestHeaders policy gives ${url.host} two values for the header ${clash.clash}, so this browser opens nothing there until its administrator fixes the policy. ${after}`,
    };
  }
  switch (pageRefusal(rules, url)) {
    case "blocked":
      return {
        ok: false,
        kind: "policy",
        // i18n-exempt: served only to the crewmate's model
        reason: `Your organization blocks ${shown} in this browser (its browserBlockedUrls policy), so it was not opened. ${after}`,
      };
    case "not-allowed":
      return {
        ok: false,
        kind: "policy",
        // i18n-exempt: served only to the crewmate's model
        reason: `Your organization lets this browser open only the addresses its browserAllowedUrls policy lists, and ${shown} is not one, so it was not opened. ${after}`,
      };
    case undefined:
      return undefined;
  }
}

/**
 * Check an address the crewmate asked to open: a public website over
 * https, or a page on this Mac's loopback over http or https, whose origin
 * the caller registers. Anything else is refused with the reason in plain
 * words.
 */
export function checkOpenable(
  value: string,
  listed: ListedSite = () => false,
  rules: BrowserRules = NO_BROWSER_RULES,
): { ok: true; url: URL; origin?: string } | OpenRefusal {
  const url = parse(value.trim());
  if (!url) {
    return {
      ok: false,
      kind: "address",
      reason: `"${value}" is not a web address. Give the full address, such as https://example.com/ or http://localhost:5173/.`,
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return {
      ok: false,
      kind: "scheme",
      reason: `This browser opens web pages over http or https; ${url.protocol} addresses are not opened.`,
    };
  }
  const refused = policyRefusal(url, rules);
  if (refused) return refused;
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") {
    return {
      ok: false,
      kind: "listener",
      reason: `${url.hostname} is where a server listens, not an address to open. Open http://localhost:${url.port || DEFAULT_PORTS[url.protocol]}/ instead.`,
    };
  }
  if (isLoopbackHost(url.hostname)) return { ok: true, url, origin: originKey(url) };
  const literal = literalAddress(url.hostname);
  if (literal !== undefined && !isPublicAddress(literal)) {
    return {
      ok: false,
      kind: "private",
      reason: `${url.hostname} is an address on a private network or kept for special use. This browser opens public websites and the pages a project serves on ${HERE.this} (localhost, 127.0.0.1 or a name ending in .localhost), and a private site the captain allowed by its name, never an address on a network.`,
    };
  }
  if (literal === undefined && listed(url.hostname)) return { ok: true, url };
  if (url.protocol === "http:") {
    const secure = new URL(url.href);
    secure.protocol = "https:";
    return {
      ok: false,
      kind: "insecure",
      reason: `This browser opens a site over plain http only when it is a private site the captain allowed. Open ${secure.href} instead; if the task needs ${url.hostname} over http on an office, home or VPN network, ask the first mate in your report (needs_firstmate), naming ${url.hostname}.`,
    };
  }
  return { ok: true, url };
}

/** What the captain typed that is not an address to open, or the refusal of one that is. */
export type CaptainAddressRefusal = {
  ok: false;
  /** `http-locked`: the organization turned Open over http off (`disableBrowserHttpOverride`). */
  kind: "words" | "http-locked" | Exclude<OpenRefusal["kind"], "address" | "scheme" | "insecure">;
  /** The host the refusal names, never the rest of the address, which may carry a sign-in's code. */
  host?: string;
};

/**
 * Read an address the captain typed into the task browser's own address
 * field while holding it (docs/task-browser.md, "Typing an address"), and
 * judge it by the crew's own open check with the private sites list.
 *
 * Read as a person's browser reads it: a name on this Mac (`localhost:5173`,
 * `127.0.0.1:8080/app`) gets http, a name with a dot or a listed private
 * site's name gets https, and a public website written with http is tried
 * over https, since the open check refuses plain http there. Words that are
 * not an address, an address of another scheme (`javascript:`, `file:`)
 * and anything with a space are `words`: no search service ever sees them.
 *
 * The open check's `origin` comes back for a page on this Mac, which the
 * caller lets only that page reach (`reached`), never every later page.
 * `upgraded` marks a public site the reading chose https for, written with
 * http or with no scheme: when https does not answer there, the captain may
 * open it over http (`captainHttp`).
 */
export function captainAddress(
  typed: string,
  listed: ListedSite = () => false,
  rules: BrowserRules = NO_BROWSER_RULES,
): { ok: true; url: URL; origin?: string; upgraded?: true } | CaptainAddressRefusal {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return { ok: false, kind: "words" };
  // A scheme is letters before a colon that a port's digits do not follow.
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d)/i.exec(text)?.[1]?.toLowerCase();
  let written: string;
  if (scheme !== undefined) {
    if (scheme !== "http" && scheme !== "https") return { ok: false, kind: "words" };
    written = text;
  } else {
    const authority = text.split(/[/?#]/, 1)[0] ?? "";
    const parsed = parse(`http://${authority}`);
    if (!parsed || !authority) return { ok: false, kind: "words" };
    const host = parsed.hostname;
    const named = host.includes(".") || host.startsWith("[") || listed(host);
    if (isLoopbackHost(host)) written = `http://${text}`;
    else if (named) written = `https://${text}`;
    else return { ok: false, kind: "words" };
  }
  const url = parse(written);
  if (!url || !url.hostname) return { ok: false, kind: "words" };
  let upgraded = false;
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    const literal = literalAddress(url.hostname);
    const publicSite = literal === undefined ? !listed(url.hostname) : isPublicAddress(literal);
    if (publicSite) {
      url.protocol = "https:";
      upgraded = true;
    }
  } else if (scheme === undefined && url.protocol === "https:") {
    const literal = literalAddress(url.hostname);
    upgraded = literal === undefined ? !listed(url.hostname) : isPublicAddress(literal);
  }
  const check = checkOpenable(url.href, listed, rules);
  if (check.ok) return upgraded ? { ...check, upgraded: true } : check;
  if (check.kind === "private" || check.kind === "listener" || check.kind === "policy") {
    return { ok: false, kind: check.kind, host: url.hostname };
  }
  return { ok: false, kind: "words" };
}

/**
 * Read an address the captain asked to open over plain http with Open over
 * http (docs/task-browser.md, "Open over http"): what they typed whose
 * https did not answer, or the plain-http address a page they hold rests on.
 * It is read as `captainAddress` reads it, then taken back to http. `origin`
 * is the http origin the caller allows for this browser until Return
 * control: a public website's, by name or written-out public address. A
 * listed private site's name is opened over http already and needs no
 * allowance; a page on this Mac is opened as a typed address is, and an
 * address on a private network stays refused.
 */
export function captainHttp(
  typed: string,
  listed: ListedSite = () => false,
  rules: BrowserRules = NO_BROWSER_RULES,
): { ok: true; url: URL; origin?: string; reach?: string } | CaptainAddressRefusal {
  const read = captainAddress(typed, listed, rules);
  if (!read.ok) return read;
  if (isLoopbackHost(read.url.hostname)) {
    return { ok: true, url: read.url, ...(read.origin ? { reach: read.origin } : {}) };
  }
  const url = new URL(read.url.href);
  url.protocol = "http:";
  if (policyRefusal(url, rules)) return { ok: false, kind: "policy", host: url.hostname };
  const literal = literalAddress(url.hostname);
  if (literal === undefined && listed(url.hostname)) return { ok: true, url };
  // The organization locked Open over http: a public website stays https only.
  if (rules.httpLocked) return { ok: false, kind: "http-locked", host: url.hostname };
  return { ok: true, url, origin: originKey(url) };
}

/**
 * Why a request a task page made was refused: `local`, another service on
 * this Mac the crewmate did not open; `private`, an address on a private
 * network or kept for special use (the connection guard refuses a name
 * that leads to one with the same kind); `insecure`, a public website over
 * plain http or ws; `scheme`, not a web address at all; `policy`, a page
 * or frame the organization's rules keep the browser from, or a site two of
 * its header rules disagree on.
 */
export type BlockKind = "local" | "private" | "insecure" | "scheme" | "policy";

export type RequestDecision =
  | { allowed: true }
  | {
      allowed: false;
      /** The host the request named, for the blocked summary; the scheme when it named none. */
      host: string;
      kind: BlockKind;
    };

/**
 * Decide one request a task page made, top level or not: content the page
 * makes itself goes through, a request to an origin the crewmate opened
 * goes through, a public website over https or wss, or a listed private
 * site over any of the four, goes on to the connection guard, and
 * everything else is refused.
 */
export function decideRequest(
  value: string,
  origins: ReadonlySet<string>,
  listed: ListedSite = () => false,
): RequestDecision {
  const url = parse(value);
  if (!url) return { allowed: false, host: "an unreadable address", kind: "scheme" };
  if (PAGE_LOCAL_SCHEMES.has(url.protocol)) return { allowed: true };
  if (!WEB_SCHEMES.has(url.protocol)) {
    return { allowed: false, host: url.protocol.replace(/:$/, ""), kind: "scheme" };
  }
  if (isLoopbackHost(url.hostname)) {
    return origins.has(originKey(url))
      ? { allowed: true }
      : { allowed: false, host: url.host, kind: "local" };
  }
  const literal = literalAddress(url.hostname);
  if (literal !== undefined && !isPublicAddress(literal)) {
    return { allowed: false, host: url.hostname, kind: "private" };
  }
  if (literal === undefined && listed(url.hostname)) return { allowed: true };
  if (url.protocol === "http:" || url.protocol === "ws:") {
    return { allowed: false, host: url.hostname, kind: "insecure" };
  }
  return { allowed: true };
}

/** One request a task page made, as its engine reports it. */
export type PageRequest = {
  url: string;
  /** Whether it loads a page's own top-level document: a link, a redirect, a typed address. */
  topLevel: boolean;
  /** Whether it loads a frame's document inside a page, which the organization's lists judge as they judge a page. */
  frame?: boolean;
  /** The address of the document that asked, or of its page, as the engine knows it. */
  page?: string;
};

/**
 * Decide one request a task page made (docs/task-browser.md, "Where a page
 * may go"), as `decideRequest` does, with one more way to another server
 * on this Mac: a page's own top-level move to it, such as a sign-in's
 * return to a program, goes through, and `reach` names its origin for the
 * caller to keep in `reached`. Then that page's own requests to the same
 * origin go through too, while a request from any other page to it - a
 * website's hidden request to this Mac - stays refused.
 */
export function decidePageRequest(
  request: PageRequest,
  origins: ReadonlySet<string>,
  reached: ReadonlySet<string>,
  listed: ListedSite = () => false,
  insecure: ReadonlySet<string> = new Set(),
  rules: BrowserRules = NO_BROWSER_RULES,
): RequestDecision | { allowed: true; reach: string } {
  const refused = refusedByPolicy(request, rules);
  if (refused) return refused;
  const decision = decideRequest(request.url, origins, listed);
  if (decision.allowed) return decision;
  if (decision.kind === "insecure") return allowedOverHttp(request, insecure) ?? decision;
  if (decision.kind !== "local") return decision;
  const url = parse(request.url);
  if (!url) return decision;
  const key = originKey(url);
  if (request.topLevel && (url.protocol === "http:" || url.protocol === "https:")) {
    return { allowed: true, reach: key };
  }
  const page = request.page ? parse(request.page) : undefined;
  if (page && reached.has(key) && isLoopbackHost(page.hostname) && originKey(page) === key) {
    return { allowed: true };
  }
  return decision;
}

/**
 * The organization's refusal of one request a page made: a page's or a
 * frame's own document at an address its lists keep the browser from (the
 * captain's answer "pages-only", as Chrome's own URLBlocklist judges
 * them), or any request to a site two of its header rules disagree on,
 * which is sent with neither value.
 */
function refusedByPolicy(request: PageRequest, rules: BrowserRules): RequestDecision | undefined {
  const url = parse(request.url);
  if (!url) return undefined;
  const clash = "clash" in headersFor(rules, url);
  if (!clash && !((request.topLevel || request.frame) && pageRefusal(rules, url))) return undefined;
  return { allowed: false, host: url.host, kind: "policy" };
}

/**
 * The headers the organization adds to one request a page makes
 * (`browserRequestHeaders`), for the engine to send with it; none for a
 * site two rules disagree on, whose requests `decidePageRequest` refuses.
 */
export function headersOf(
  rules: BrowserRules,
  value: string,
): readonly { name: string; value: string }[] {
  const url = parse(value);
  if (!url) return [];
  const added = headersFor(rules, url);
  return "headers" in added ? added.headers : [];
}

/**
 * A plain http or ws request to an origin the captain allowed with Open
 * over http (docs/task-browser.md, "Open over http"): a page's own move
 * there, or a request from a page at that origin for its own parts, goes
 * through. Any other page's request to it, and the page's own to another
 * plain-http origin, keeps today's refusal.
 */
function allowedOverHttp(
  request: PageRequest,
  insecure: ReadonlySet<string>,
): { allowed: true } | undefined {
  if (insecure.size === 0) return undefined;
  const url = parse(request.url);
  if (!url) return undefined;
  const key = originKey(url);
  if (!insecure.has(key)) return undefined;
  if (request.topLevel && url.protocol === "http:") return { allowed: true };
  const page = request.page ? parse(request.page) : undefined;
  return page && page.protocol === "http:" && originKey(page) === key
    ? { allowed: true }
    : undefined;
}

/** Why a page's own address is refused: a kind the view names, or the organization's rules. */
export type PageBlockKind = TaskBrowserBlock | "policy";

/**
 * Why a page's own address is one its browser refuses, so the page shows
 * the browser engine's own refusal (docs/task-browser.md, "A page on a
 * refused address"): the address's host and port and its scheme's origin,
 * never its path or query, which may carry a sign-in's code. Nothing for an
 * address the browser reaches, or one that is not a web address, since no
 * page commits there.
 */
export function pageBlock(
  value: string,
  origins: ReadonlySet<string>,
  listed: ListedSite = () => false,
  insecure: ReadonlySet<string> = new Set(),
  rules: BrowserRules = NO_BROWSER_RULES,
): { kind: PageBlockKind; host: string; origin: string } | undefined {
  const url = parse(value);
  if (url && refusedByPolicy({ url: value, topLevel: true }, rules)) {
    return { kind: "policy", host: url.host, origin: `${url.protocol}//${url.host}/` };
  }
  const decision = decideRequest(value, origins, listed);
  if (decision.allowed || decision.kind === "scheme") return undefined;
  if (!url) return undefined;
  if (decision.kind === "insecure" && url.protocol === "http:" && insecure.has(originKey(url))) {
    return undefined;
  }
  return { kind: decision.kind, host: url.host, origin: `${url.protocol}//${url.host}/` };
}
