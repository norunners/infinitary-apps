import { describe, expect, it } from "vitest";
import { cardBodyHtml } from "./cardBodyMarkup";
import { shellChannels } from "./channels/shell";
import {
  FRAME_LINK_HREF_MAX,
  isSafeCardHref,
  OPEN_EXTERNAL_HREF_MAX,
  splitCardBodyUrls,
  trimTrailingUrlPunctuation,
} from "./linkify";
import { FRAME_BRIDGE_VERSION, frameMessageSchema } from "./plugins/bridge";

describe("trimTrailingUrlPunctuation", () => {
  it("strips sentence punctuation", () => {
    expect(trimTrailingUrlPunctuation("https://example.com.")).toEqual({
      url: "https://example.com",
      trailing: ".",
    });
    expect(trimTrailingUrlPunctuation("https://example.com/path,")).toEqual({
      url: "https://example.com/path",
      trailing: ",",
    });
  });

  it("keeps balanced parentheses inside the path", () => {
    expect(trimTrailingUrlPunctuation("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual({
      url: "https://en.wikipedia.org/wiki/Foo_(bar)",
      trailing: "",
    });
  });

  it("strips an unmatched closing paren", () => {
    expect(trimTrailingUrlPunctuation("https://example.com)")).toEqual({
      url: "https://example.com",
      trailing: ")",
    });
  });
});

describe("splitCardBodyUrls", () => {
  it("splits a url from surrounding text", () => {
    expect(splitCardBodyUrls("See https://example.com for details.")).toEqual([
      { type: "text", value: "See " },
      { type: "url", value: "https://example.com" },
      { type: "text", value: " for details." },
    ]);
  });

  it("keeps newlines so pre-wrap still works", () => {
    expect(splitCardBodyUrls("one\nhttps://example.com\ntwo")).toEqual([
      { type: "text", value: "one\n" },
      { type: "url", value: "https://example.com" },
      { type: "text", value: "\ntwo" },
    ]);
  });

  it("finds multiple urls", () => {
    expect(splitCardBodyUrls("https://a.example/x and http://localhost:5173/y")).toEqual([
      { type: "url", value: "https://a.example/x" },
      { type: "text", value: " and " },
      { type: "url", value: "http://localhost:5173/y" },
    ]);
  });

  it("leaves trailing punctuation on the surrounding text", () => {
    expect(splitCardBodyUrls("PR is up: https://github.com/acme/repo.")).toEqual([
      { type: "text", value: "PR is up: " },
      { type: "url", value: "https://github.com/acme/repo" },
      { type: "text", value: "." },
    ]);
  });

  // INF-7046's review: a Chinese or Japanese card writes its punctuation right after an address.
  it("ends an address at full-width and CJK punctuation", () => {
    expect(
      splitCardBodyUrls(
        "打开 https://openrouter.ai/settings/keys。然后登录（https://openrouter.ai/docs）",
      ),
    ).toEqual([
      { type: "text", value: "打开 " },
      { type: "url", value: "https://openrouter.ai/settings/keys" },
      { type: "text", value: "。然后登录（" },
      { type: "url", value: "https://openrouter.ai/docs" },
      { type: "text", value: "）" },
    ]);
  });

  it("does not treat non-http schemes as urls", () => {
    const body = "js javascript:alert(1) file file:///etc/passwd ftp ftp://example.com";
    expect(splitCardBodyUrls(body)).toEqual([{ type: "text", value: body }]);
  });

  it("does not treat a bare host as a url", () => {
    expect(splitCardBodyUrls("visit example.com later")).toEqual([
      { type: "text", value: "visit example.com later" },
    ]);
  });
});

describe("isSafeCardHref", () => {
  it("allows https and http loopback", () => {
    expect(isSafeCardHref("https://example.com")).toBe(true);
    expect(isSafeCardHref("http://localhost:5173/x")).toBe(true);
  });

  it("allows http genuine localhost subdomains, single-level and nested", () => {
    expect(isSafeCardHref("http://app.localhost:1355/x?y=1")).toBe(true);
    expect(isSafeCardHref("http://task-c5db2568.soapbox.localhost:1355/reports/probe")).toBe(true);
    expect(isSafeCardHref("http://APP.LOCALHOST/")).toBe(true);
    expect(isSafeCardHref("https://app.localhost/")).toBe(true);
  });

  it("rejects localhost lookalikes and bare or missing-scheme addresses", () => {
    expect(isSafeCardHref("http://localhost.example.com/")).toBe(false);
    expect(isSafeCardHref("http://evillocalhost/")).toBe(false);
    expect(isSafeCardHref("http://evil-localhost:1355/")).toBe(false);
    expect(isSafeCardHref("http://foo.localhost.evil.com/")).toBe(false);
    expect(isSafeCardHref("http://app.localhost@evil.com/")).toBe(false);
    expect(isSafeCardHref("app.localhost:1355/x")).toBe(false);
    expect(isSafeCardHref("//app.localhost/x")).toBe(false);
  });

  it("rejects public http and non-http schemes", () => {
    expect(isSafeCardHref("http://example.com")).toBe(false);
    expect(isSafeCardHref("javascript:alert(1)")).toBe(false);
    expect(isSafeCardHref("file:///etc/passwd")).toBe(false);
  });
});

/** An https address of exactly `total` characters, or a non-address when `total` is shorter than the scheme and host. */
function addressOf(total: number): string {
  const head = "https://e.test/";
  return total < head.length ? "x".repeat(total) : head + "a".repeat(total - head.length);
}

describe("an address longer than its path can open stays words (issue #699)", () => {
  // The caps are the ones the report names, not numbers read back from a helper the code under test computed.
  const bodyCap = 2_048;
  const threadCap = 4_096;

  it("pins the path caps to the bridge and the open-external channel", () => {
    expect(FRAME_LINK_HREF_MAX).toBe(bodyCap);
    expect(OPEN_EXTERNAL_HREF_MAX).toBe(threadCap);
  });

  it("links an https address only within the cap of the path that would open it, for every length up to one past the thread cap", () => {
    const head = "https://e.test/";
    for (let length = head.length; length <= threadCap + 1; length += 1) {
      const address = addressOf(length);
      const thread = splitCardBodyUrls(address);
      const body = splitCardBodyUrls(address, FRAME_LINK_HREF_MAX);
      const threadLinked = length <= threadCap;
      const bodyLinked = length <= bodyCap;
      expect(
        thread.some((part) => part.type === "url"),
        `thread ${length}`,
      ).toBe(threadLinked);
      expect(
        body.some((part) => part.type === "url"),
        `body ${length}`,
      ).toBe(bodyLinked);
      if (threadLinked) expect(thread).toEqual([{ type: "url", value: address }]);
      else expect(thread).toEqual([{ type: "text", value: address }]);
      const link = frameMessageSchema.safeParse({
        fm: FRAME_BRIDGE_VERSION,
        type: "link",
        href: address,
      }).success;
      expect(link, `bridge ${length}`).toBe(length <= bodyCap);
      const open = shellChannels["inf:app:open-external"].request.safeParse([address]).success;
      expect(open, `opener ${length}`).toBe(length <= threadCap);
    }
  });

  it("leaves a plain-text card body unlinked past the bridge cap, and linked at the cap", () => {
    const atCap = addressOf(bodyCap);
    const past = addressOf(bodyCap + 1);
    expect(cardBodyHtml(atCap)).toContain(`<a href="${atCap}">`);
    expect(cardBodyHtml(past)).not.toContain("<a ");
    expect(cardBodyHtml(`See ${past} here.`)).toContain(past);
  });
});
