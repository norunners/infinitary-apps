import { existsSync } from "node:fs";
import { join } from "node:path";
import { type BrowserRules, NO_BROWSER_RULES } from "@shared/browserRules";
import { describe, expect, it } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";

/**
 * Intent: the approved plan's part "browser-native rules"
 * (docs/task-browser.md, "An organization's rules"): the organization's
 * rules, read as each decision is made, keep a task's browser from a blocked
 * page, add its headers, save no download with downloads off and offer no
 * Open over http with it removed, each refusal naming the organization.
 * Against the stand-in host (tests/helpers/taskBrowserStandIn.ts); the
 * engines' own part is held by the browser-rules journey and the Chrome
 * engine's integration test.
 */
function withRules(initial: Partial<BrowserRules>) {
  let rules: BrowserRules = { ...NO_BROWSER_RULES, ...initial };
  const h = harness({ rules: () => rules });
  return {
    ...h,
    set: (next: Partial<BrowserRules>) => {
      rules = { ...NO_BROWSER_RULES, ...next };
    },
  };
}

const ENTRA = {
  urls: [".login.microsoftonline.com"],
  name: "sec-Restrict-Tenant-Access-Policy",
  value: "72f988bf-86f1-41af-91ab-2d7cd011db47:4f1d9c1e-5a1c-4a3f-9d5e-0c1a2b3c4d5e",
};

describe("the organization's rules in a task's browser", () => {
  it("refuses a crewmate's open of a blocked address and names the organization", async () => {
    const h = withRules({ blocked: ["example.com/admin"] });
    const browser = h.browsers.forTask("t1");
    const refused = await browser.navigate({ url: "https://example.com/admin" });
    expect(refused.text).toContain("Your organization blocks example.com/admin");
    expect(h.pages).toHaveLength(0);
    await browser.navigate({ url: "https://example.com/docs" });
    expect((h.pages[0] as FakePage).effects).toContain("load https://example.com/docs");
  });

  it("reads the rules at each request, so a change holds at once", async () => {
    const h = withRules({});
    await h.browsers.forTask("t1").navigate({ url: "https://example.com/" });
    const page = h.pages[0] as FakePage;
    const move = { url: "https://example.com/admin", topLevel: true };
    expect(page.opened.allow(move)).toBe(true);
    h.set({ blocked: ["example.com/admin"] });
    expect(page.opened.allow(move)).toBe(false);
    // A picture from the blocked path still loads, as Chrome's own list leaves it.
    expect(page.opened.allow({ url: "https://example.com/admin/logo.png", topLevel: false })).toBe(
      true,
    );
  });

  it("marks a page that rests on a blocked address, and tells the crewmate after the captain's return", async () => {
    const h = withRules({});
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://example.com/" });
    const page = h.pages[0] as FakePage;
    h.set({ blocked: ["example.com/admin"] });
    page.current = "https://example.com/admin";
    page.opened.onNavigated("https://example.com/admin");
    expect(h.browsers.fact("t1")).toMatchObject({ state: "open", policyBlocked: true });
    expect(h.browsers.fact("t1")).not.toHaveProperty("blocked");
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.takeControl("t1", handle);
    await h.browsers.returnControl("t1", handle);
    expect((await browser.inspect({})).text).toContain(
      "an address your organization's policy keeps this browser from",
    );
  });

  it("gives the host each request's headers by its address", async () => {
    const h = withRules({ headers: [ENTRA] });
    await h.browsers.forTask("t1").navigate({ url: "https://example.com/" });
    const page = h.pages[0] as FakePage;
    expect(
      page.opened.headers?.("https://login.microsoftonline.com/common/oauth2/authorize"),
    ).toEqual([{ name: ENTRA.name, value: ENTRA.value }]);
    expect(page.opened.headers?.("https://example.com/")).toEqual([]);
  });

  it("with downloads off, saves nothing and tells the crewmate why", async () => {
    const h = withRules({ downloadsOff: true });
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://example.com/" });
    const page = h.pages[0] as FakePage;
    const offer = { url: "https://example.com/files/report.pdf", name: "report.pdf", bytes: 12 };
    expect(page.opened.onDownload(offer)).toBeUndefined();
    expect(existsSync(join(h.evidence, "t1", "downloads", "report.pdf"))).toBe(false);
    const text = (await browser.inspect({})).text;
    expect(text).toContain("report.pdf");
    expect(text).toContain("your organization turned off downloads in this browser");
  });

  it("with downloads off, the organization's collector hears the download start and end unsaved", async () => {
    // docs/audit-stream.md: each download is sent at its start and at its end.
    const events: unknown[] = [];
    const h = harness({
      rules: () => ({ ...NO_BROWSER_RULES, downloadsOff: true }),
      audit: (_task, body) => events.push(body),
    });
    await h.browsers.forTask("t1").navigate({ url: "https://example.com/" });
    const offer = { url: "https://example.com/files/report.pdf", name: "report.pdf", bytes: 12 };
    (h.pages[0] as FakePage).opened.onDownload(offer);
    const downloads = events.filter(
      (event) => (event as { name: string }).name === "browser.download",
    );
    expect(downloads).toEqual([
      { name: "browser.download", phase: "start", url: offer.url, file: "report.pdf", bytes: 12 },
      {
        name: "browser.download",
        phase: "end",
        url: offer.url,
        file: "report.pdf",
        bytes: 0,
        outcome: "not-saved",
      },
    ]);
  });

  it("holds the strictest rules when they cannot be read", async () => {
    const h = harness({
      rules: () => {
        throw new Error("the policy reader failed");
      },
    });
    const refused = await h.browsers.forTask("t1").navigate({ url: "https://example.com/" });
    expect(refused.text).toContain("Your organization blocks");
    expect(h.pages).toHaveLength(0);
  });

  it("with Open over http removed, says so on the fact and refuses the captain's http address", async () => {
    const h = withRules({ httpLocked: true });
    await h.browsers.forTask("t1").navigate({ url: "https://example.com/" });
    const page = h.pages[0] as FakePage;
    expect(h.browsers.fact("t1")).toMatchObject({ state: "open", httpLocked: true });
    const handle = { session: h.browsers.session, generation: 1 };
    expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
    // https does not answer there: no Open over http is offered.
    page.loadOutcome = { ok: false, code: "ERR_TUNNEL_CONNECTION_FAILED" };
    const locked = {
      ok: false,
      text: "neverssl.com did not answer over https, and your organization does not let task browsers open websites over plain http.",
    };
    expect(await h.browsers.captainInput("t1", { kind: "open", url: "neverssl.com" })).toEqual(
      locked,
    );
    expect(await h.browsers.captainInput("t1", { kind: "http", url: "neverssl.com" })).toEqual(
      locked,
    );
    expect(page.effects).not.toContain("load http://neverssl.com/");
  });
});
