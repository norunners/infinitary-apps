import { describe, expect, it } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";

/**
 * A page's move to another app (docs/task-browser.md, "Where a page may
 * go"), against the stand-in host. Outside request #743: a person who held a
 * task's browser could not finish a sign-in that opened a desktop
 * authenticator app, and nothing said why. INF-10590's plan, as the captain
 * approved it, refuses the move and tells the captain ("Refuse it and tell
 * me, as the browser promises today"), and the crewmate's first look after
 * the return names the site ("Yes, name the site and that it asked for an
 * app, nothing more"). The engines' own refusals are driven against real
 * Chrome by src/main/host/chrome/chromeEngine.integration.test.ts.
 */

const SITE = "login.example.com";
const APP = "msauth://login.example.com/approve?code=secret";

async function held() {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: `https://${SITE}/sign-in` });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
  return { ...h, browser, page, handle };
}

describe("a page's move to another app while the captain holds the browser", () => {
  it("is refused, and the captain's view names the page's site", async () => {
    const { browsers, page } = await held();
    expect(page.opened.allow({ url: APP, topLevel: true })).toBe(false);
    expect(browsers.fact("t1")).toMatchObject({ toldApp: { site: SITE } });
    expect(browsers.fact("t1")).not.toHaveProperty("told");
  });

  it("is refused as a new window too", async () => {
    const { browsers, page } = await held();
    expect(page.opened.onPopup(APP)).toBeUndefined();
    expect(browsers.fact("t1")).toMatchObject({ toldApp: { site: SITE } });
  });

  it("says nothing for an address the browser refuses itself, such as a file", async () => {
    const { browsers, page } = await held();
    expect(page.opened.allow({ url: "file:///etc/hosts", topLevel: true })).toBe(false);
    expect(browsers.fact("t1")).not.toHaveProperty("toldApp");
  });

  it("gives way to the page's next ask", async () => {
    const { browsers, page } = await held();
    page.opened.allow({ url: APP, topLevel: false });
    expect(browsers.fact("t1")).toMatchObject({ toldApp: { site: SITE } });
    void page.opened.onAsk({
      kind: "camera",
      url: `https://${SITE}`,
      ended: new Promise(() => undefined),
    });
    expect(browsers.fact("t1")).toMatchObject({ ask: { kind: "camera", site: SITE } });
    expect(browsers.fact("t1")).not.toHaveProperty("toldApp");
  });

  it("goes at Return control, and the crewmate's first look names only the site", async () => {
    const { browsers, browser, page, handle } = await held();
    page.opened.allow({ url: APP, topLevel: true });
    page.opened.onDialog("alert", "Welcome back, Sam");
    expect(await browsers.returnControl("t1", handle)).toEqual({ ok: true });
    expect(browsers.fact("t1")).not.toHaveProperty("toldApp");
    const look = (await browser.inspect({})).text;
    expect(look).toContain(
      "While the captain held this page, login.example.com asked to open another app, which this browser never opens. If the sign-in did not finish, look on the page for another way, such as a code or a password, or ask the captain on a card.",
    );
    for (const kept of ["msauth", "code=secret", "approve", "Welcome back"]) {
      expect(look).not.toContain(kept);
    }
  });

  it("is not named after a later hold in which no page asked for an app", async () => {
    const { browsers, browser, page, handle } = await held();
    page.opened.allow({ url: APP, topLevel: true });
    await browsers.returnControl("t1", handle);
    await browser.inspect({});
    expect(await browsers.takeControl("t1", handle)).toEqual({ ok: true });
    expect(browsers.fact("t1")).not.toHaveProperty("toldApp");
    await browsers.returnControl("t1", handle);
    expect((await browser.inspect({})).text).not.toContain("another app");
  });
});

describe("a page's move to another app while the crewmate drives", () => {
  it("is refused and told to the crewmate, never to the captain's view", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: `https://${SITE}/sign-in` });
    const page = pages[0] as FakePage;
    expect(page.opened.allow({ url: APP, topLevel: true })).toBe(false);
    expect(browsers.fact("t1")).not.toHaveProperty("toldApp");
    const look = (await browser.inspect({})).text;
    expect(look).toContain("Blocked what the page asked for that is not a web address: msauth");
    expect(look).not.toContain("While the captain held this page");
  });
});
