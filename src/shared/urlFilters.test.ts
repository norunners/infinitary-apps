import { describe, expect, it } from "vitest";
import { entriesMeet, listMatches, parseUrlFilter } from "./urlFilters";

/**
 * The address lists an administrator writes for the crew's browser read as
 * Chrome's URLBlocklist reads them (the approved plan's part "browser-native
 * rules"), so a list kept for Chrome is pasted as it is. Each case below is
 * one of the examples Chrome's own policy page gives for that format
 * (https://chromeenterprise.google/policies/#URLBlocklist, "Format of URL
 * patterns", https://support.google.com/chrome/a/answer/9942583), with what
 * that page says it covers.
 */
const matches = (entry: string, address: string) => listMatches([entry], new URL(address));

describe("an address list reads as Chrome's URLBlocklist examples say", () => {
  it("example.com covers the host, every name under it, every scheme and path", () => {
    expect(matches("example.com", "https://example.com/")).toBe(true);
    expect(matches("example.com", "http://example.com/a/b?c=d")).toBe(true);
    expect(matches("example.com", "https://sub.example.com/")).toBe(true);
    expect(matches("example.com", "wss://example.com/socket")).toBe(true);
    expect(matches("example.com", "https://notexample.com/")).toBe(false);
    expect(matches("example.com", "https://example.com.evil.test/")).toBe(false);
  });

  it("http://example.com covers only its scheme", () => {
    expect(matches("http://example.com", "http://example.com/")).toBe(true);
    expect(matches("http://example.com", "http://www.example.com/")).toBe(true);
    expect(matches("http://example.com", "https://example.com/")).toBe(false);
  });

  it("https://* covers every https address and nothing else", () => {
    expect(matches("https://*", "https://anything.test/")).toBe(true);
    expect(matches("https:*", "https://anything.test/")).toBe(true);
    expect(matches("https://*", "http://anything.test/")).toBe(false);
  });

  it("mail.example.com covers it and names under it, not the parent", () => {
    expect(matches("mail.example.com", "https://mail.example.com/")).toBe(true);
    expect(matches("mail.example.com", "https://eu.mail.example.com/")).toBe(true);
    expect(matches("mail.example.com", "https://example.com/")).toBe(false);
    expect(matches("mail.example.com", "https://www.example.com/")).toBe(false);
  });

  it("a leading dot covers only that host", () => {
    expect(matches(".example.com", "https://example.com/")).toBe(true);
    expect(matches(".example.com", "https://www.example.com/")).toBe(false);
    expect(matches(".www.example.com", "https://www.example.com/")).toBe(true);
    expect(matches(".www.example.com", "https://a.www.example.com/")).toBe(false);
  });

  it("* covers every address", () => {
    expect(matches("*", "https://example.com/")).toBe(true);
    expect(matches("*", "http://192.0.2.7:8080/x")).toBe(true);
  });

  it("*:8080 covers every address on that port, a scheme's own port counting", () => {
    expect(matches("*:8080", "http://example.com:8080/")).toBe(true);
    expect(matches("*:8080", "https://example.com/")).toBe(false);
    expect(matches("example.com:443", "https://example.com/")).toBe(true);
    expect(matches("example.com:443", "http://example.com/")).toBe(false);
  });

  it("example.com/stuff covers that path and below, on the host and names under it", () => {
    expect(matches("example.com/stuff", "https://example.com/stuff")).toBe(true);
    expect(matches("example.com/stuff", "https://example.com/stuff/more")).toBe(true);
    expect(matches("example.com/stuff", "https://www.example.com/stuff")).toBe(true);
    expect(matches("example.com/stuff", "https://example.com/other")).toBe(false);
    // A path is compared as written; the host is not.
    expect(matches("example.com/stuff", "https://example.com/Stuff")).toBe(false);
    expect(matches("EXAMPLE.com/stuff", "https://example.com/stuff")).toBe(true);
  });

  it("192.0.2.1 covers only that address", () => {
    expect(matches("192.0.2.1", "http://192.0.2.1/")).toBe(true);
    expect(matches("192.0.2.1", "http://192.0.2.10/")).toBe(false);
    expect(matches("192.0.2.1", "http://1.192.0.2.1.example/")).toBe(false);
  });

  it("an international name matches as the browser sends it", () => {
    expect(matches("bücher.example", "https://xn--bcher-kva.example/")).toBe(true);
  });
});

describe("an entry Chrome would not match is read as matching nothing", () => {
  // Chrome keeps *.example.com as a host no name has, and does not filter
  // file: or data: addresses from these lists; a query is left to a later version.
  it.each([
    "*.example.com",
    "example.com/a?b=c",
    "file:///etc",
    "data:text/html,x",
    "example.com:0",
    "example.com:99999",
    "",
  ])("%s", (entry) => {
    expect(parseUrlFilter(entry)).toBeUndefined();
    expect(matches(entry, "https://example.com/a")).toBe(false);
  });
});

describe("where two entries' addresses meet", () => {
  it("is the narrower entry when one covers the other", () => {
    expect(entriesMeet("example.com", "mail.example.com")).toEqual(["mail.example.com"]);
    expect(entriesMeet("example.com/a/b", "example.com/a")).toEqual(["example.com/a/b"]);
    expect(entriesMeet("*", "slack.com")).toEqual(["slack.com"]);
    expect(entriesMeet(".example.com", "example.com")).toEqual([".example.com"]);
  });

  it("is both entries when neither covers the other", () => {
    expect(entriesMeet("https://example.com", "example.com/a")).toEqual([
      "https://example.com",
      "example.com/a",
    ]);
  });

  it("is nothing where no address falls under both", () => {
    expect(entriesMeet(".example.com", "mail.example.com")).toEqual([]);
    expect(entriesMeet("example.com/a", "example.com/b")).toEqual([]);
    expect(entriesMeet("http://example.com", "https://example.com")).toEqual([]);
    expect(entriesMeet("*.example.com", "example.com")).toEqual([]);
  });
});
