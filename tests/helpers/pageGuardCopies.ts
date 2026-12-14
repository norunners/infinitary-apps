import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { chromiumLaunchOptions } from "./browserChromiumTemp";
import type { GuardCopyCase, GuardCopyReading } from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageProtocol.ts)
 * in a real Chromium page, installed as the host installs it: a binding and
 * a script every document runs before its own. Each case clicks a site's
 * copy button, which sets up a selection, runs the page's copy or cut command
 * and may remove what it selected, while the page's own copy handler does
 * what the case says. A reading gives what the guard told the host and the
 * words on Chromium's own clipboard after the click, which started from
 * `held`. The page runs in a browser of its own, so no other test page's copy
 * reaches its clipboard, and the headless browser's clipboard is its own, never
 * the computer's.
 */
export async function pageGuardCopies(
  context: BrowserCommandContext,
  held: string,
  cases: GuardCopyCase[],
): Promise<GuardCopyReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageProtocol")
  >(join(context.project.config.root, "src/main/host/pageProtocol.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(chromiumLaunchOptions({ headless: true }));
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: COPY_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const told: string[] = [];
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name === binding) told.push(event.payload);
    });
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    // Before the guard, which replaces the clipboard's own calls with ones that ask the host.
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: KEEP_CLIPBOARD,
      runImmediately: true,
    });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, `a${randomUUID().replaceAll("-", "")}`),
      runImmediately: true,
    });
    const readings: GuardCopyReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      await page.evaluate(
        ([words, chosen]) => {
          const own = (globalThis as unknown as { keptClipboard: KeptClipboard }).keptClipboard;
          (globalThis as unknown as { copyCase: GuardCopyCase }).copyCase = chosen;
          return own.write.call(navigator.clipboard, words);
        },
        [held, each] as const,
      );
      told.length = 0;
      await page.click("#copy");
      // Ends once the guard told how a copy it told of ended, or told of none.
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
      await session.send("Runtime.evaluate", { expression: "0" });
      const after = await page.evaluate(() => {
        const own = (globalThis as unknown as { keptClipboard: KeptClipboard }).keptClipboard;
        return own.read.call(navigator.clipboard);
      });
      readings.push({ case: each, told: [...told], after });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

type KeptClipboard = {
  read: (this: Clipboard) => Promise<string>;
  write: (this: Clipboard, words: string) => Promise<void>;
};

const SITE_ORIGIN = "https://guard.example";

// The first document, before the site's, is not a secure context and has no Clipboard.
const KEEP_CLIPBOARD = `if (globalThis.Clipboard) Object.defineProperty(globalThis, "keptClipboard", {
  value: { read: Clipboard.prototype.readText, write: Clipboard.prototype.writeText },
});`;

/**
 * A site with words on the page, in a field, in a field that cannot be
 * edited and in a region that can, and a copy button that does what the
 * page's `copyCase` says.
 */
const COPY_PAGE = `<!doctype html>
<meta charset="utf-8">
<p id="page">words on the page</p>
<textarea id="field">words in a field</textarea>
<input id="readonly" readonly value="words that stay">
<div id="editable" contenteditable="true">words that may be edited</div>
<button id="copy">Copy</button>
<script>
  const selectAll = (element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  };
  const select = {
    none: () => { document.activeElement.blur(); getSelection().removeAllRanges(); return null; },
    page: () => { const p = document.getElementById("page"); selectAll(p); return p; },
    field: () => { const f = document.getElementById("field"); f.focus(); f.select(); return f; },
    readonly: () => { const f = document.getElementById("readonly"); f.focus(); f.select(); return f; },
    editable: () => { const e = document.getElementById("editable"); e.focus(); selectAll(e); return e; },
  };
  document.getElementById("copy").addEventListener("click", () => {
    const chosen = globalThis.copyCase;
    const selected = select[chosen.selection]();
    if (chosen.command === "script copy") {
      document.dispatchEvent(new ClipboardEvent("copy", {
        bubbles: true, cancelable: true, clipboardData: new DataTransfer(),
      }));
    } else {
      document.execCommand(chosen.command);
    }
    if (chosen.afterwards === "removed" && selected) selected.remove();
  });
  for (const type of ["copy", "cut"]) {
    document.addEventListener(type, (event) => {
      const handler = globalThis.copyCase.handler;
      const data = event.clipboardData;
      if (handler === "own words") {
        event.preventDefault();
        data.setData("text/plain", "the site's own words");
      } else if (handler === "own words cleared") {
        event.preventDefault();
        data.setData("text/plain", "the site's own words");
        data.clearData();
      } else if (handler === "own words as an item") {
        event.preventDefault();
        data.items.add("the site's own words", "text/plain");
      } else if (handler === "nothing set") {
        event.preventDefault();
      } else if (handler === "own words not cancelled") {
        data.setData("text/plain", "the site's own words");
      }
    });
  }
</script>`;
