import type { AuditBody } from "@shared/auditEvents";
import { describe, expect, it } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import type { HostLoadOutcome } from "../host";

/**
 * Formal verification, bounded check. The rule, from the brief's "nothing
 * while the captain holds the browser" (docs/audit-stream.md): an event
 * goes to the audit stream exactly when the crewmate, not the captain, holds
 * the task's browser as it happens; a download is the holder's at its start.
 * Every hold phase is crossed with every way an event starts, on the real
 * TaskBrowsers over the stand-in host, each case's count typed from the rule.
 */

type Phase = "crewmate" | "taking" | "captain" | "returned";
type Source = "page opened" | "page refused" | "download" | "frame";

const PHASES: readonly Phase[] = ["crewmate", "taking", "captain", "returned"];
const SOURCES: readonly Source[] = ["page opened", "page refused", "download", "frame"];
const HOLDER: Record<Phase, string> = {
  crewmate: "the crewmate holds it",
  taking: "the captain waits for the crewmate's command",
  captain: "the captain holds it",
  returned: "the crewmate holds it again",
};

/** What the rule says each source sends from a holder that is not the captain. */
const SENDS: Record<Source, number> = {
  "page opened": 1,
  "page refused": 1,
  // Its start, then its end.
  download: 2,
  // A frame inside a page is not a page the browser opened.
  frame: 0,
};

/** A browser on the stand-in host, held as `phase` says, with every audit event kept. */
async function held(phase: Phase) {
  const heard: AuditBody[] = [];
  const h = harness({ audit: (_task, body) => heard.push(body) });
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "http://localhost:5173/" });
  heard.length = 0;
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  let finish = async () => {};
  if (phase === "taking") {
    // The crewmate's command still runs: the captain waits for it.
    const load = deferred<HostLoadOutcome>();
    page.pendingLoad = load.promise;
    const running = browser.navigate({ url: "http://localhost:5173/slow" });
    await new Promise((resolve) => setImmediate(resolve));
    const take = h.browsers.takeControl("t1", handle);
    expect(h.browsers.fact("t1")).toMatchObject({ control: "taking" });
    finish = async () => {
      page.pendingLoad = undefined;
      load.resolve({ ok: true });
      await running;
      await take;
    };
  }
  if (phase === "captain" || phase === "returned")
    expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
  if (phase === "returned")
    expect(await h.browsers.returnControl("t1", handle)).toEqual({ ok: true });
  return { heard, page, finish };
}

/** Starts one event as the engine would hear it. */
function start(page: FakePage, source: Source): void {
  switch (source) {
    case "page opened":
      page.opened.allow({ url: "https://shop.example.com/cart", topLevel: true });
      return;
    case "page refused":
      page.opened.allow({ url: "http://169.254.169.254/latest/", topLevel: true });
      return;
    case "frame":
      page.opened.allow({ url: "https://ads.example.net/frame", topLevel: false });
      return;
    case "download": {
      const target = page.opened.onDownload({
        url: "https://shop.example.com/receipt.pdf",
        name: "receipt.pdf",
        bytes: 0,
      });
      target?.done({ state: "cancelled", bytes: 0 });
      return;
    }
  }
}

describe("the audit stream and the captain's hold (bounded check)", () => {
  for (const phase of PHASES)
    for (const source of SOURCES)
      it(`${source} while ${HOLDER[phase]}`, async () => {
        const { heard, page, finish } = await held(phase);
        start(page, source);
        await finish();
        const expected = phase === "captain" ? 0 : SENDS[source];
        expect(heard).toHaveLength(expected);
      });

  // A download is read back for its hash only while something takes the stream.
  it("hears nothing while nothing takes the stream", async () => {
    const heard: AuditBody[] = [];
    const h = harness({ audit: (_task, body) => heard.push(body), auditing: () => false });
    await h.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    const page = h.pages[0] as FakePage;
    for (const source of SOURCES) start(page, source);
    expect(heard).toEqual([]);
  });

  it("keeps a download the captain started off the stream after the return", async () => {
    const heard: AuditBody[] = [];
    const h = harness({ audit: (_task, body) => heard.push(body) });
    await h.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    heard.length = 0;
    const page = h.pages[0] as FakePage;
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.takeControl("t1", handle);
    const target = page.opened.onDownload({
      url: "https://bank.example.com/1099.pdf",
      name: "1099.pdf",
      bytes: 0,
    });
    await h.browsers.returnControl("t1", handle);
    target?.done({ state: "interrupted", bytes: 0 });
    expect(heard).toEqual([]);
  });
});
