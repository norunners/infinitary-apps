import { type BrowserRules, NO_BROWSER_RULES } from "@shared/browserRules";
import { listsPrivateSite } from "@shared/privateSites";
import { describe, expect, it } from "vitest";
import {
  captainAddress,
  captainHttp,
  checkOpenable,
  decidePageRequest,
  decideRequest,
  isLoopbackHost,
  originKey,
  pageBlock,
} from "./destinations";

/**
 * Where a task browser may go: the crewmate opens public websites over
 * https and pages a project serves on this Mac, and a page reaches public
 * websites over https and the local pages the crewmate opened.
 */

function registered(...urls: string[]): Set<string> {
  return new Set(urls.map((url) => originKey(new URL(url))));
}

describe("the task browser's destinations", () => {
  it("names this Mac's loopback and nothing else", () => {
    for (const host of [
      "localhost",
      "task-12.website.localhost",
      "127.0.0.1",
      "127.8.9.10",
      "[::1]",
    ]) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
    for (const host of [
      "example.com",
      "localhost.example.com",
      "10.0.0.2",
      "192.168.1.5",
      "128.0.0.1",
      "[::2]",
    ]) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });

  it("opens a project's page on this Mac, over http or https, and gives its origin", () => {
    const opened = checkOpenable(" http://localhost:5173/settings?tab=2 ");
    expect(opened).toMatchObject({ ok: true, origin: "http://localhost:5173" });
    expect(checkOpenable("https://task-12.website.localhost:1355/")).toMatchObject({ ok: true });
    expect(checkOpenable("http://127.0.0.1/")).toMatchObject({
      ok: true,
      origin: "http://127.0.0.1:80",
    });
  });

  it("opens a public website over https, with no origin to register", () => {
    const opened = checkOpenable("https://skyfare.example/flights?from=LHR");
    expect(opened).toMatchObject({ ok: true });
    expect(opened.ok && opened.origin).toBeUndefined();
    expect(checkOpenable("https://93.184.215.14/").ok).toBe(true);
  });

  it("refuses anything else in words that say why and what to do", () => {
    const plain = checkOpenable("http://skyfare.example/flights");
    expect(!plain.ok && plain.reason).toContain(
      "over plain http only when it is a private site the captain allowed",
    );
    expect(!plain.ok && plain.reason).toContain("https://skyfare.example/flights");
    for (const address of [
      "http://192.168.1.5/router",
      "https://10.0.0.2/",
      "https://169.254.169.254/latest",
      "https://168.63.129.16/",
      "https://[fe80::1]/",
      "https://[::ffff:127.0.0.1]/",
    ]) {
      const refused = checkOpenable(address);
      expect(refused.ok, address).toBe(false);
      expect(!refused.ok && refused.reason, address).toContain("private network");
    }
    const listen = checkOpenable("http://0.0.0.0:8000/");
    expect(!listen.ok && listen.reason).toContain("http://localhost:8000/");
    expect(checkOpenable("file:///etc/hosts").ok).toBe(false);
    expect(checkOpenable("localhost:5173").ok).toBe(false);
    expect(checkOpenable("not an address").ok).toBe(false);
  });

  it("lets a page reach the origins the crewmate opened, live reload included", () => {
    const origins = registered("http://localhost:5173/");
    expect(decideRequest("http://localhost:5173/src/main.tsx", origins)).toEqual({ allowed: true });
    expect(decideRequest("ws://localhost:5173/?token=1", origins)).toEqual({ allowed: true });
    for (const own of [
      "data:image/png;base64,AAAA",
      "blob:http://localhost:5173/1",
      "about:blank",
    ]) {
      expect(decideRequest(own, origins), own).toEqual({ allowed: true });
    }
  });

  it("sends a public website over https or wss on to the connection guard", () => {
    const origins = registered("http://localhost:5173/");
    for (const address of [
      "https://fonts.googleapis.com/css",
      "wss://live.skyfare.example/socket",
      "https://93.184.215.14/logo.png",
    ]) {
      expect(decideRequest(address, origins), address).toEqual({ allowed: true });
    }
  });

  it("refuses another service on this Mac, a private address, plain http and any other scheme", () => {
    const origins = registered("http://localhost:5173/");
    expect(decideRequest("http://localhost:3001/api", origins)).toEqual({
      allowed: false,
      host: "localhost:3001",
      kind: "local",
    });
    expect(decideRequest("https://localhost:5173/", origins)).toMatchObject({
      allowed: false,
      kind: "local",
    });
    expect(decideRequest("http://192.168.1.5/router", origins)).toEqual({
      allowed: false,
      host: "192.168.1.5",
      kind: "private",
    });
    expect(decideRequest("https://[fd00::1]/", origins)).toMatchObject({
      allowed: false,
      kind: "private",
    });
    expect(decideRequest("http://tracker.example/pixel", origins)).toEqual({
      allowed: false,
      host: "tracker.example",
      kind: "insecure",
    });
    expect(decideRequest("ws://live.skyfare.example/", origins)).toMatchObject({
      allowed: false,
      kind: "insecure",
    });
    expect(decideRequest("file:///etc/hosts", origins)).toMatchObject({
      allowed: false,
      host: "file",
      kind: "scheme",
    });
    expect(decideRequest("app-frame://card/1", origins)).toMatchObject({ allowed: false });
    expect(decideRequest("msauth://sign-in", origins)).toMatchObject({
      allowed: false,
      kind: "scheme",
    });
  });
  // INF-3116, answers 4 and 5: a private site the captain listed opens over
  // https or http, from the crewmate's own open and from any page.
  it("opens a listed private site over https or http, from any page, never by its address", () => {
    const listed = (host: string): boolean => listsPrivateSite([".corp.example"], host);
    expect(checkOpenable("http://wiki.corp.example/start", listed)).toMatchObject({ ok: true });
    expect(checkOpenable("https://wiki.corp.example/", listed)).toMatchObject({ ok: true });
    expect(checkOpenable("http://wiki.example.org/", listed)).toMatchObject({ ok: false });
    expect(checkOpenable("http://10.20.30.40/", listed)).toMatchObject({ ok: false });
    // Any page's request to it goes on to the guard, over each web scheme.
    const none = new Set<string>();
    for (const url of [
      "http://wiki.corp.example/api",
      "https://wiki.corp.example/api",
      "ws://chat.corp.example/live",
      "wss://chat.corp.example/live",
    ]) {
      expect(decideRequest(url, none, listed), url).toEqual({ allowed: true });
    }
    expect(decideRequest("http://tracker.example/", none, listed)).toMatchObject({
      allowed: false,
      kind: "insecure",
    });
    expect(decideRequest("http://10.20.30.40/", none, listed)).toMatchObject({
      allowed: false,
      kind: "private",
    });
  });
  // INF-5578's finding 2, then the captain's "yeah we should do that" to
  // letting a page's own move open a local address while a website's hidden
  // requests to the computer stay refused.
  it("lets a sign-in's return reach a program on this Mac, and only that page reach it again", () => {
    const none = new Set<string>();
    const callback = "http://localhost:1455/auth/callback?code=sign-in-code";
    // The sign-in's redirect is the page's own top-level move.
    const move = decidePageRequest(
      { url: callback, topLevel: true, page: "https://auth.example.com/authorize" },
      none,
      none,
    );
    expect(move).toEqual({ allowed: true, reach: "http://localhost:1455" });
    const reached = new Set(["http://localhost:1455"]);
    // The program's page loads its own parts, its live socket included.
    for (const url of ["http://localhost:1455/app.js", "ws://localhost:1455/live"]) {
      expect(
        decidePageRequest({ url, topLevel: false, page: callback }, none, reached),
        url,
      ).toEqual({ allowed: true });
    }
    // A website's hidden request to the same program, or any other, stays refused.
    for (const request of [
      { url: "http://localhost:1455/api", page: "https://evil.example/" },
      { url: "http://localhost:1455/api" },
      { url: "http://localhost:5173/", page: callback },
      { url: "http://127.0.0.1:1455/api", page: "https://evil.example/" },
    ]) {
      expect(
        decidePageRequest({ ...request, topLevel: false }, none, reached),
        request.url,
      ).toMatchObject({ allowed: false, kind: "local" });
    }
    // A local page the move never reached is not reached by its parts either.
    expect(
      decidePageRequest(
        { url: "http://localhost:1455/app.js", topLevel: false, page: callback },
        none,
        none,
      ),
    ).toMatchObject({ allowed: false, kind: "local" });
    // The move opens web pages on this Mac only, never a private network's or plain http's.
    expect(
      decidePageRequest({ url: "http://10.0.0.5/", topLevel: true }, none, none),
    ).toMatchObject({ allowed: false, kind: "private" });
    expect(
      decidePageRequest({ url: "http://example.com/", topLevel: true }, none, none),
    ).toMatchObject({ allowed: false, kind: "insecure" });
  });
});

/**
 * What the captain types in the task browser's address field while holding
 * the page (docs/task-browser.md, "Typing an address"). The captain chose a
 * browser's address bar, "words that are not an address: a line saying to
 * type a web address" with no search, and "like Chrome" for plain http, which
 * this part meets by trying a public http address over https.
 */
describe("the captain's typed address", () => {
  const opened = (typed: string, listed?: (host: string) => boolean) => {
    const read = captainAddress(typed, listed);
    return read.ok ? read.url.href : read;
  };

  it("reads a name with a dot as a website over https, and this computer's pages over http", () => {
    expect(opened("example.com")).toBe("https://example.com/");
    expect(opened("  docs.example.com/start?tab=2#top ")).toBe(
      "https://docs.example.com/start?tab=2#top",
    );
    expect(opened("localhost:5173/sign-in")).toBe("http://localhost:5173/sign-in");
    expect(opened("127.0.0.1:8080")).toBe("http://127.0.0.1:8080/");
    expect(opened("[::1]:3000/")).toBe("http://[::1]:3000/");
    expect(captainAddress("localhost:5173")).toMatchObject({ origin: "http://localhost:5173" });
  });

  it("keeps a written https address and tries a public http one over https", () => {
    expect(opened("https://mail.example.com/link?token=abc")).toBe(
      "https://mail.example.com/link?token=abc",
    );
    expect(opened("http://example.com/verify")).toBe("https://example.com/verify");
    expect(opened("HTTP://93.184.215.14/")).toBe("https://93.184.215.14/");
    expect(opened("http://localhost:5173/")).toBe("http://localhost:5173/");
  });

  it("keeps plain http for a private site the captain listed", () => {
    const listed = (host: string): boolean => listsPrivateSite([".corp.example", "intranet"], host);
    expect(opened("http://wiki.corp.example/start", listed)).toBe("http://wiki.corp.example/start");
    expect(opened("intranet/home", listed)).toBe("https://intranet/home");
  });

  it("answers words that are not an address with no search", () => {
    for (const typed of [
      "",
      "   ",
      "sign in link",
      "example",
      "mailto:someone@example.com",
      "file:///etc/hosts",
      "javascript:alert(1)",
    ]) {
      expect(captainAddress(typed), typed).toEqual({ ok: false, kind: "words" });
    }
  });

  it("refuses a private network address or a listener by naming its host alone", () => {
    expect(captainAddress("192.168.1.5/router")).toEqual({
      ok: false,
      kind: "private",
      host: "192.168.1.5",
    });
    expect(captainAddress("https://169.254.169.254/latest")).toEqual({
      ok: false,
      kind: "private",
      host: "169.254.169.254",
    });
    expect(captainAddress("http://0.0.0.0:8000/")).toEqual({
      ok: false,
      kind: "listener",
      host: "0.0.0.0",
    });
  });
});

/**
 * Intent: the captain's approved plan for Open over http (INF-8676, part 2,
 * "Like Chrome: https first, then your click opens a plain-http site").
 */
describe('Open over http (docs/task-browser.md, "Open over http")', () => {
  it("marks a public site the reading sent to https, and only that", () => {
    expect(captainAddress("example.com")).toMatchObject({ ok: true, upgraded: true });
    expect(captainAddress("http://example.com/verify")).toMatchObject({ ok: true, upgraded: true });
    expect(captainAddress("93.184.215.14")).toMatchObject({ ok: true, upgraded: true });
    for (const typed of ["https://example.com/", "localhost:5173", "http://127.0.0.1:8080/"]) {
      expect(captainAddress(typed), typed).not.toHaveProperty("upgraded");
    }
    const listed = (host: string): boolean => listsPrivateSite(["intranet"], host);
    expect(captainAddress("intranet/home", listed)).not.toHaveProperty("upgraded");
  });

  it("reads the click's address back to http and names the origin it allows", () => {
    const read = (typed: string, listed?: (host: string) => boolean) => {
      const http = captainHttp(typed, listed);
      return http.ok ? { url: http.url.href, origin: http.origin, reach: http.reach } : http;
    };
    expect(read("neverssl.com/online?x=1")).toEqual({
      url: "http://neverssl.com/online?x=1",
      origin: "http://neverssl.com:80",
      reach: undefined,
    });
    expect(read("http://example.com:8080/verify?code=1")).toEqual({
      url: "http://example.com:8080/verify?code=1",
      origin: "http://example.com:8080",
      reach: undefined,
    });
    expect(read("93.184.215.14")).toEqual({
      url: "http://93.184.215.14/",
      origin: "http://93.184.215.14:80",
      reach: undefined,
    });
    // A listed private site is opened over http already; this computer's pages are reached as typed.
    const listed = (host: string): boolean => listsPrivateSite([".corp.example"], host);
    expect(read("wiki.corp.example", listed)).toEqual({
      url: "http://wiki.corp.example/",
      origin: undefined,
      reach: undefined,
    });
    expect(read("localhost:5173")).toEqual({
      url: "http://localhost:5173/",
      origin: undefined,
      reach: "http://localhost:5173",
    });
  });

  it("never allows an address on a private network, nor words", () => {
    expect(captainHttp("http://192.168.1.1/")).toEqual({
      ok: false,
      kind: "private",
      host: "192.168.1.1",
    });
    expect(captainHttp("http://169.254.169.254/latest")).toEqual({
      ok: false,
      kind: "private",
      host: "169.254.169.254",
    });
    expect(captainHttp("my sign in link")).toEqual({ ok: false, kind: "words" });
  });

  it("lets a page move to an allowed origin and that page load its own parts, nothing else", () => {
    const allowed = new Set(["http://plain.example:80"]);
    const decide = (url: string, topLevel: boolean, page?: string) =>
      decidePageRequest(
        { url, topLevel, ...(page ? { page } : {}) },
        new Set(),
        new Set(),
        () => false,
        allowed,
      ).allowed;
    expect(decide("http://plain.example/verify", true)).toBe(true);
    expect(decide("http://plain.example/logo.png", false, "http://plain.example/verify")).toBe(
      true,
    );
    expect(decide("ws://plain.example/live", false, "http://plain.example/verify")).toBe(true);
    // Another page's hidden request to it, and its page's own to another plain-http site, stay refused.
    expect(decide("http://plain.example/logo.png", false, "https://mail.example/inbox")).toBe(
      false,
    );
    expect(decide("http://plain.example/logo.png", false)).toBe(false);
    expect(decide("http://tracker.example/pixel", false, "http://plain.example/verify")).toBe(
      false,
    );
    expect(decide("http://plain.example:8080/", true)).toBe(false);
    expect(decide("http://other.example/", true)).toBe(false);
  });

  it("leaves a page on an allowed origin unblocked, and blocks it again once the allowance goes", () => {
    const at = "http://plain.example/verify?code=1";
    expect(pageBlock(at, new Set(), () => false, new Set(["http://plain.example:80"]))).toBe(
      undefined,
    );
    expect(pageBlock(at, new Set(), () => false, new Set())).toEqual({
      kind: "insecure",
      host: "plain.example",
      origin: "http://plain.example/",
    });
  });

  it("keeps the crew's own open check as it was", () => {
    expect(checkOpenable("http://plain.example/")).toMatchObject({ ok: false, kind: "insecure" });
  });

  /**
   * Formal verification, bounded check: for every request in the grid below,
   * the allowance changes the fence's answer only for a plain http or ws
   * request to an allowed origin that is a page's own move or comes from a
   * page at that origin; every other answer equals the answer with no allowance.
   */
  it("changes no other answer, for every request, page and allowance in the grid", () => {
    const urls = [
      "http://plain.example/a",
      "ws://plain.example/live",
      "https://plain.example/a",
      "wss://plain.example/live",
      "http://plain.example:8080/a",
      "http://other.example/a",
      "http://93.184.215.14/a",
      "http://192.168.1.5/a",
      "http://localhost:5173/a",
      "http://wiki.corp.example/a",
      "file:///etc/hosts",
      "data:text/plain,hi",
    ];
    const pages = [
      undefined,
      "http://plain.example/x",
      "http://plain.example:8080/x",
      "https://plain.example/x",
      "http://other.example/x",
      "http://localhost:5173/x",
      "https://mail.example/x",
    ];
    const allowances = [
      [],
      ["http://plain.example:80"],
      ["http://plain.example:80", "http://93.184.215.14:80"],
      ["http://plain.example:8080"],
    ];
    const listed = (host: string): boolean => listsPrivateSite([".corp.example"], host);
    const origins = registered("http://localhost:5173/");
    let cases = 0;
    for (const url of urls)
      for (const page of pages)
        for (const topLevel of [true, false])
          for (const allowance of allowances) {
            cases += 1;
            const request = { url, topLevel, ...(page ? { page } : {}) };
            const before = decidePageRequest(request, origins, new Set(), listed);
            const after = decidePageRequest(
              request,
              origins,
              new Set(),
              listed,
              new Set(allowance),
            );
            const target = new URL(url);
            const key = `http://${target.hostname}:${target.port || "80"}`;
            const plain = target.protocol === "http:" || target.protocol === "ws:";
            const fromSite =
              page !== undefined &&
              new URL(page).protocol === "http:" &&
              `http://${new URL(page).hostname}:${new URL(page).port || "80"}` === key;
            const opened =
              plain &&
              !before.allowed &&
              allowance.includes(key) &&
              ((topLevel && target.protocol === "http:") || fromSite);
            expect(after, JSON.stringify({ request, allowance })).toEqual(
              opened ? { allowed: true } : before,
            );
          }
    expect(cases).toBe(urls.length * pages.length * 2 * allowances.length);
  });
});

/**
 * Intent: the approved plan's part "browser-native rules" and the captain's
 * answer "pages-only": the organization's lists refuse a crewmate's open, the
 * captain's typed address and a page's or frame's own load, naming the
 * organization; a picture or script a page loads from a blocked address
 * still loads, as Chrome's own URLBlocklist leaves it; a site two header
 * rules give different values is refused for every request; and with Open
 * over http removed, the captain's http address for a public website is
 * refused.
 */
describe("an organization's rules (docs/task-browser.md, \"An organization's rules\")", () => {
  const rules = (over: Partial<BrowserRules>): BrowserRules => ({ ...NO_BROWSER_RULES, ...over });
  const blocked = rules({ blocked: ["example.com/admin"] });

  it("refuses a crewmate's open of a blocked address, naming the organization and the key", () => {
    const refused = checkOpenable("https://example.com/admin/users", undefined, blocked);
    expect(refused).toMatchObject({ ok: false, kind: "policy" });
    expect(!refused.ok && refused.reason).toContain("Your organization blocks");
    expect(!refused.ok && refused.reason).toContain("browserBlockedUrls");
    expect(checkOpenable("https://example.com/docs", undefined, blocked)).toMatchObject({
      ok: true,
    });
  });

  it("refuses an address outside the allowed list, and a blocked one inside it", () => {
    const both = rules({ allowed: ["example.com"], blocked: ["example.com/admin"] });
    const outside = checkOpenable("https://other.test/", undefined, both);
    expect(outside).toMatchObject({ ok: false, kind: "policy" });
    expect(!outside.ok && outside.reason).toContain("browserAllowedUrls");
    expect(checkOpenable("https://example.com/admin", undefined, both)).toMatchObject({
      ok: false,
      kind: "policy",
    });
    expect(checkOpenable("https://docs.example.com/", undefined, both)).toMatchObject({ ok: true });
  });

  it("refuses the captain's typed address by its host alone", () => {
    expect(captainAddress("example.com/admin?code=secret", undefined, blocked)).toEqual({
      ok: false,
      kind: "policy",
      host: "example.com",
    });
  });

  it("judges a page's own load and a frame's, never a picture or script", () => {
    const decide = (request: { url: string; topLevel: boolean; frame?: boolean }) =>
      decidePageRequest(request, new Set(), new Set(), undefined, undefined, blocked);
    const admin = "https://example.com/admin/logo.png";
    expect(decide({ url: admin, topLevel: true })).toMatchObject({
      allowed: false,
      kind: "policy",
    });
    expect(decide({ url: admin, topLevel: false, frame: true })).toMatchObject({
      allowed: false,
      kind: "policy",
    });
    expect(decide({ url: admin, topLevel: false })).toEqual({ allowed: true });
    expect(decide({ url: "https://example.com/docs", topLevel: true })).toEqual({ allowed: true });
  });

  it("refuses every request to a site two header rules give different values", () => {
    const clash = rules({
      headers: [
        { urls: ["google.com"], name: "X-GoogApps-Allowed-Domains", value: "example.com" },
        { urls: ["accounts.google.com"], name: "X-GoogApps-Allowed-Domains", value: "other.test" },
      ],
    });
    const decide = (url: string) =>
      decidePageRequest(
        { url, topLevel: false },
        new Set(),
        new Set(),
        undefined,
        undefined,
        clash,
      );
    expect(decide("https://accounts.google.com/picture.png")).toMatchObject({
      allowed: false,
      kind: "policy",
    });
    expect(decide("https://mail.google.com/")).toEqual({ allowed: true });
    const opened = checkOpenable("https://accounts.google.com/", undefined, clash);
    expect(!opened.ok && opened.reason).toContain("two values for the header");
  });

  it("marks a page that rests on a blocked address as the organization's", () => {
    expect(
      pageBlock("https://example.com/admin", new Set(), undefined, undefined, blocked),
    ).toEqual({
      kind: "policy",
      host: "example.com",
      origin: "https://example.com/",
    });
    expect(pageBlock("https://example.com/docs", new Set(), undefined, undefined, blocked)).toBe(
      undefined,
    );
  });

  it("with Open over http removed, refuses a public website over http and nothing else", () => {
    const locked = rules({ httpLocked: true });
    expect(captainHttp("neverssl.com", undefined, locked)).toEqual({
      ok: false,
      kind: "http-locked",
      host: "neverssl.com",
    });
    expect(captainHttp("localhost:5173", undefined, locked)).toMatchObject({ ok: true });
    const listed = (host: string): boolean => listsPrivateSite([".corp.example"], host);
    expect(captainHttp("wiki.corp.example", listed, locked)).toMatchObject({ ok: true });
  });
});
