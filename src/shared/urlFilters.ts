/**
 * Addresses in Chrome's URLBlocklist filter format
 * (https://support.google.com/chrome/a/answer/9942583), which an
 * administrator's browser lists and header rules use
 * (docs/managed-policy.md, "The crew's browser"), so a list already kept for
 * Chrome is pasted as it is:
 *
 *   [scheme://][.]host[:port][/path]
 *
 * - a scheme, when written, must be the address's; `https://*` or `https:*`
 *   is every address of that scheme;
 * - the host matches itself and every name under it, a leading `.` only
 *   itself, an IP address only itself, and `*` every host;
 * - a port, when written, must be the address's, its scheme's default
 *   counting;
 * - a path is a prefix of the address's path, compared as written.
 *
 * Chrome's own parser keeps `*.example.com` as a host no real name has, so it
 * matches nothing there; here it is a filter this version does not read,
 * which Settings lists, as is a query (`?v=...`), a `file:` or `data:`
 * address, and anything else Chrome would refuse.
 */
export type UrlFilter = {
  scheme?: string;
  /** Lowercase; absent is `*`, every host. */
  host?: string;
  /** Whether names under `host` match too: a name written without a leading dot. */
  subdomains: boolean;
  port?: number;
  path: string;
};

const DEFAULT_PORTS: Record<string, number> = { http: 80, ws: 80, https: 443, wss: 443 };

/** A host as `URL` writes it: lowercase, its international name in ASCII, an IPv6 address in brackets. */
function hostOf(raw: string): string | undefined {
  try {
    const url = new URL(`http://${raw}/`);
    return url.hostname && url.port === "" && url.pathname === "/" ? url.hostname : undefined;
  } catch {
    return undefined;
  }
}

const isAddress = (host: string) => host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

/** One entry of a list read as a filter, or undefined when this version does not read it. */
export function parseUrlFilter(entry: string): UrlFilter | undefined {
  const text = entry.trim();
  if (!text) return undefined;
  const wildScheme = /^([a-z][a-z0-9+.-]*):(?:\/\/)?\*$/i.exec(text);
  if (wildScheme?.[1]) return { scheme: wildScheme[1].toLowerCase(), subdomains: true, path: "" };
  let rest = text;
  let scheme: string | undefined;
  const written = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (written?.[1]) {
    scheme = written[1].toLowerCase();
    rest = rest.slice(written[0].length);
  }
  if (scheme === "file" || scheme === "data") return undefined;
  // A fragment is never part of an address a browser sends.
  rest = rest.split("#", 1)[0] ?? "";
  if (rest.includes("?")) return undefined;
  const slash = rest.indexOf("/");
  let authority = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "" : rest.slice(slash);
  // A user name and password are ignored, as Chrome ignores them.
  authority = authority.slice(authority.lastIndexOf("@") + 1);
  let port: number | undefined;
  const portMatch = /:([^:\]]*)$/.exec(authority);
  if (portMatch) {
    if (!/^\d{1,5}$/.test(portMatch[1] ?? "")) return undefined;
    port = Number(portMatch[1]);
    if (port < 1 || port > 65535) return undefined;
    authority = authority.slice(0, portMatch.index);
  }
  if (authority === "*") {
    return { ...(scheme ? { scheme } : {}), subdomains: true, ...(port ? { port } : {}), path };
  }
  const exact = authority.startsWith(".");
  const name = exact ? authority.slice(1) : authority;
  if (!name || name.includes("*")) return undefined;
  const host = hostOf(name.replace(/\.$/, ""));
  if (!host) return undefined;
  return {
    ...(scheme ? { scheme } : {}),
    host,
    subdomains: !exact && !isAddress(host),
    ...(port ? { port } : {}),
    path,
  };
}

/** Whether an address, as `URL` parses it, falls under a filter. */
function filterMatches(filter: UrlFilter, url: URL): boolean {
  const scheme = url.protocol.replace(/:$/, "");
  if (filter.scheme !== undefined && filter.scheme !== scheme) return false;
  if (filter.port !== undefined) {
    const port = url.port === "" ? DEFAULT_PORTS[scheme] : Number(url.port);
    if (port !== filter.port) return false;
  }
  if (filter.host !== undefined) {
    const host = url.hostname.toLowerCase();
    const same = host === filter.host;
    if (!same && !(filter.subdomains && host.endsWith(`.${filter.host}`))) return false;
  }
  return url.pathname.startsWith(filter.path) || (filter.path === "/" && url.pathname === "");
}

/**
 * Each entry read once: a browser asks of every request it makes, and the
 * lists an administrator writes are few and short. Bounded, since entries
 * come from outside.
 */
const parsed = new Map<string, UrlFilter | null>();
const PARSED_MAX = 4096;

function filterOf(entry: string): UrlFilter | undefined {
  let filter = parsed.get(entry);
  if (filter === undefined) {
    filter = parseUrlFilter(entry) ?? null;
    if (parsed.size >= PARSED_MAX) parsed.clear();
    parsed.set(entry, filter);
  }
  return filter ?? undefined;
}

/** Whether any entry of a list, read as filters, matches an address; an entry this version does not read matches nothing. */
export function listMatches(list: readonly string[], url: URL): boolean {
  return list.some((entry) => {
    const filter = filterOf(entry);
    return filter !== undefined && filterMatches(filter, url);
  });
}

/** Whether every address under `inner` falls under `outer` too. */
function filterCovers(outer: UrlFilter, inner: UrlFilter): boolean {
  if (outer.scheme !== undefined && outer.scheme !== inner.scheme) return false;
  if (outer.port !== undefined && outer.port !== inner.port) return false;
  if (outer.host !== undefined) {
    if (inner.host === undefined) return false;
    const same = inner.host === outer.host && (outer.subdomains || !inner.subdomains);
    if (!same && !(outer.subdomains && inner.host.endsWith(`.${outer.host}`))) return false;
  }
  return inner.path.startsWith(outer.path);
}

/**
 * The entries naming where two entries' addresses meet: the narrower one
 * when one covers the other, otherwise both; none when they never meet or
 * either is an entry this version does not read.
 */
export function entriesMeet(a: string, b: string): string[] {
  const first = filterOf(a);
  const second = filterOf(b);
  if (!first || !second || !filtersOverlap(first, second)) return [];
  if (filterCovers(first, second)) return [b];
  if (filterCovers(second, first)) return [a];
  return [a, b];
}

/** Whether some address falls under both filters. */
function filtersOverlap(a: UrlFilter, b: UrlFilter): boolean {
  if (a.scheme !== undefined && b.scheme !== undefined && a.scheme !== b.scheme) return false;
  if (a.port !== undefined && b.port !== undefined && a.port !== b.port) return false;
  if (a.host !== undefined && b.host !== undefined) {
    const under = (outer: UrlFilter, inner: string) =>
      inner === outer.host || (outer.subdomains && inner.endsWith(`.${outer.host}`));
    if (!under(a, b.host) && !under(b, a.host)) return false;
  }
  return a.path.startsWith(b.path) || b.path.startsWith(a.path);
}
