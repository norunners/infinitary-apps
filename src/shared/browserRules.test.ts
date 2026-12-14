import { describe, expect, it } from "vitest";
import {
  type BrowserRules,
  headerClashes,
  headerRuleOf,
  headerRuleText,
  headersFor,
  NO_BROWSER_RULES,
  pageRefusal,
} from "./browserRules";

/**
 * The organization's rules for the crew's browser, from the approved plan's
 * part "browser-native rules": blocked beats allowed, an allowed list keeps
 * pages to what it names, and a header two rules give different values on
 * one site refuses that site rather than send either. The headers are the
 * ones Microsoft Entra's tenant restrictions v2 and Google Workspace's
 * consumer-account block document (docs/managed-policy.md, "The crew's
 * browser").
 */
const rules = (over: Partial<BrowserRules>): BrowserRules => ({ ...NO_BROWSER_RULES, ...over });
const at = (address: string) => new URL(address);

const ENTRA = {
  urls: ["login.microsoftonline.com", "login.microsoft.com", "login.windows.net"],
  name: "sec-Restrict-Tenant-Access-Policy",
  value: "72f988bf-86f1-41af-91ab-2d7cd011db47:4f1d9c1e-5a1c-4a3f-9d5e-0c1a2b3c4d5e",
};
const GOOGLE = {
  urls: ["google.com"],
  name: "X-GoogApps-Allowed-Domains",
  value: "example.com,example.org",
};

describe("a page refused by the organization's lists", () => {
  it("is blocked where a blocked list names it, even inside the allowed list", () => {
    const both = rules({ blocked: ["example.com/admin"], allowed: ["example.com"] });
    expect(pageRefusal(both, at("https://example.com/admin/users"))).toBe("blocked");
    expect(pageRefusal(both, at("https://example.com/docs"))).toBeUndefined();
  });

  it("is not allowed outside an allowed list, and an empty one opens nothing", () => {
    const only = rules({ allowed: ["docs.example.com"] });
    expect(pageRefusal(only, at("https://docs.example.com/a"))).toBeUndefined();
    expect(pageRefusal(only, at("https://example.com/"))).toBe("not-allowed");
    expect(pageRefusal(rules({ allowed: [] }), at("https://example.com/"))).toBe("not-allowed");
  });

  it("leaves addresses that are not on the web to the browser", () => {
    const everything = rules({ blocked: ["*"] });
    expect(pageRefusal(everything, at("about:blank"))).toBeUndefined();
    expect(pageRefusal(everything, at("data:text/html,x"))).toBeUndefined();
    expect(pageRefusal(everything, at("https://example.com/"))).toBe("blocked");
  });
});

describe("the headers the organization adds", () => {
  const signIns = rules({ headers: [ENTRA, GOOGLE] });

  it("go to the sites their rule names, and nowhere else", () => {
    expect(headersFor(signIns, at("https://login.microsoftonline.com/common/oauth2"))).toEqual({
      headers: [{ name: ENTRA.name, value: ENTRA.value }],
    });
    expect(headersFor(signIns, at("https://accounts.google.com/signin"))).toEqual({
      headers: [{ name: GOOGLE.name, value: GOOGLE.value }],
    });
    expect(headersFor(signIns, at("https://example.com/"))).toEqual({ headers: [] });
  });

  it("the same header with the same value from two rules goes once", () => {
    const twice = rules({ headers: [GOOGLE, { ...GOOGLE, urls: ["accounts.google.com"] }] });
    expect(headersFor(twice, at("https://accounts.google.com/"))).toEqual({
      headers: [{ name: GOOGLE.name, value: GOOGLE.value }],
    });
  });

  it("two values for one header on one site are a clash, in any case of its name", () => {
    const clash = rules({
      headers: [GOOGLE, { ...GOOGLE, name: "x-googapps-allowed-domains", value: "other.test" }],
    });
    expect(headersFor(clash, at("https://mail.google.com/"))).toEqual({
      clash: "x-googapps-allowed-domains",
    });
    expect(headerClashes(clash.headers)).toEqual([{ name: GOOGLE.name, urls: ["google.com"] }]);
  });

  it("a clash names only the sites where both rules reach", () => {
    const narrower = [GOOGLE, { ...GOOGLE, urls: ["accounts.google.com"], value: "other.test" }];
    expect(headerClashes(narrower)).toEqual([{ name: GOOGLE.name, urls: ["accounts.google.com"] }]);
    expect(headersFor(rules({ headers: narrower }), at("https://mail.google.com/"))).toEqual({
      headers: [{ name: GOOGLE.name, value: GOOGLE.value }],
    });
  });

  it("two values on sites that never meet are no clash", () => {
    const apart = [
      { ...GOOGLE, urls: [".google.com"] },
      { ...GOOGLE, urls: ["mail.google.com"], value: "other.test" },
    ];
    expect(headerClashes(apart)).toEqual([]);
  });
});

describe("a header rule read from a policy item", () => {
  it("reads back what was written", () => {
    expect(headerRuleOf(headerRuleText(ENTRA))).toEqual(ENTRA);
  });

  it.each([
    ["a header the browser owns", { ...GOOGLE, name: "Cookie" }],
    ["a host header", { ...GOOGLE, name: "host" }],
    ["a name that is not a token", { ...GOOGLE, name: "X Bad" }],
    ["a value that starts another header", { ...GOOGLE, value: "a\r\nX-Other: b" }],
    ["no sites", { ...GOOGLE, urls: [] }],
    ["another field", { ...GOOGLE, extra: true }],
  ])("refuses %s", (_, rule) => {
    expect(headerRuleOf(JSON.stringify(rule))).toBeUndefined();
  });
});
