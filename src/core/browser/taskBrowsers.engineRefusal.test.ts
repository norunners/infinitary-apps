import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { harness } from "../../../tests/helpers/taskBrowserStandIn";
import { HERE } from "../../shared/deviceNames";
import { HostEngineRefused } from "../host";
import type { ProjectServer } from "./projectServer";

/**
 * Under the organization's policy key disableBuiltInBrowserEngine the
 * browser opens only in an installed Chrome or Edge, and when none can the
 * refusal names the organization and the reason, in the crewmate's tool
 * answer and in the browser view (INF-10824's goal; docs/task-browser.md,
 * "Under the organization's policy").
 */

const URL_ASKED = "http://localhost:5173/";

/** A project folder served on one loopback port, as the real server does. */
const serve = async (folder: string): Promise<ProjectServer> => ({
  origin: "http://127.0.0.1:41000",
  folder,
  close: () => undefined,
});

describe("a browser under the organization's installed-browser policy", () => {
  it("tells the crewmate the organization allows only an installed Chrome or Edge, and none is installed", async () => {
    const { browsers, pages } = harness({
      installedOnly: () => true,
      installedRefusal: new HostEngineRefused("not-installed"),
    });
    const answer = await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(pages).toHaveLength(0);
    expect(answer.refused).toBe("refused");
    expect(answer.text).toBe(
      "No browser opened: your organization lets this task's browser open only in an installed Chrome or Edge (its managed policy disableBuiltInBrowserEngine), and the computer that runs this task has neither installed. Only the organization's administrator can change this; tell the captain if the task needs a browser.",
    );
  });

  it("names the extension the organization's Chrome policy forces when it never started", async () => {
    const { browsers } = harness({
      installedOnly: () => true,
      installedRefusal: new HostEngineRefused(
        "extension-missing",
        "chrome",
        "cjpalhdlnbpafiamejdnhcphjbkeiagm",
      ),
    });
    const answer = await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(answer.text).toContain(
      "the extension cjpalhdlnbpafiamejdnhcphjbkeiagm that the organization's policy installs in Google Chrome did not start in time",
    );
  });

  it("tells the captain why in the browser view when a project page cannot open", async () => {
    const { browsers } = harness({
      serve,
      installedOnly: () => true,
      installedRefusal: new HostEngineRefused("debugging-off", "edge"),
    });
    expect(await browsers.openPage("t1", { folder: "/work/site", path: "index.html" })).toEqual({
      ok: false,
      text: m.cardBrowserEngineDebuggingOff({ browser: "Microsoft Edge" }),
    });
  });

  it("asks only for an installed browser when the policy cannot be read", async () => {
    const { browsers, pages } = harness({
      installedOnly: async () => {
        throw new Error("the policy could not be read");
      },
    });
    await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(pages[0]?.opened.installedOnly).toBe(true);
  });

  // The captain's choice on INF-10824: the installed browser's extension
  // installer never answers the guard's sign-in, so the guard carries it
  // unsigned while the browser opens, for at most the extension wait.
  it("lets the guard carry the opening browser unsigned for at most 30 seconds, and closes that once it opened", async () => {
    const { browsers, guards, unsignedAtOpen } = harness({ installedOnly: () => true });
    await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(unsignedAtOpen).toEqual([true]);
    expect(guards[0]?.unsigned).toEqual([{ ms: 30_000, open: false }]);
  });

  it("closes the unsigned window when the installed browser is refused too", async () => {
    const { browsers, guards } = harness({
      installedOnly: () => true,
      installedRefusal: new HostEngineRefused(
        "extension-missing",
        "chrome",
        "cjpalhdlnbpafiamejdnhcphjbkeiagm",
      ),
    });
    await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(guards[0]?.unsigned).toEqual([{ ms: 30_000, open: false }]);
  });

  it("asks for any engine, with no refusal, when the policy leaves the key off", async () => {
    const { browsers, pages, guards, unsignedAtOpen } = harness({
      installedOnly: () => false,
      installedRefusal: new HostEngineRefused("not-installed"),
    });
    const answer = await browsers.forTask("t1").navigate({ url: URL_ASKED });
    expect(pages[0]?.opened.installedOnly).toBeUndefined();
    expect(unsignedAtOpen).toEqual([false]);
    expect(guards[0]?.unsigned).toEqual([]);
    expect(answer.text).not.toContain("your organization");
    expect(answer.text).not.toContain(`${HERE.This} could not open a browser`);
  });
});
