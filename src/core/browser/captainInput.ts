import * as m from "@shared/i18n/messages.generated";
import {
  addressRefusalWords,
  type TaskBrowserInput,
  type TaskBrowserInputResult,
} from "@shared/taskBrowser";
import { FORM_RESEND } from "../host";
import { type Browser, type BrowsersCore, loadOwn } from "./browserRecord";
import { captainAddress, captainHttp } from "./destinations";

/**
 * The captain's Reload on a page that answers a form (docs/task-browser.md,
 * "A final submission"): the browser never sends a form twice.
 */
export const FORM_RESEND_CAPTAIN_WORDS =
  "This page is the answer to a form that was sent, so reloading it would send the form again. The browser never sends a form twice: use the site's own links to see what became of it.";

/** Both engines' name for a load a newer move replaced before it finished. */
const LOAD_ABORTED = "ERR_ABORTED";

const NOT_YOURS: TaskBrowserInputResult = {
  ok: false,
  text: "You do not have control of this browser.",
};

/**
 * The captain's own input while they hold a task's browser
 * (docs/task-browser.md, "Taking control"): sent to the page as it came and
 * recorded nowhere - no line, no fact, no notice. Refused in words while
 * they do not hold it.
 */
export class CaptainInput {
  constructor(private readonly core: BrowsersCore) {}

  async input(taskId: string, input: TaskBrowserInput): Promise<TaskBrowserInputResult> {
    const browser = this.core.browsers.get(taskId);
    if (browser?.control !== "captain") return NOT_YOURS;
    try {
      if (input.kind === "page") {
        const entry = browser.pages[input.page - 1];
        if (!entry) return { ok: false, text: "That page is no longer open." };
        this.core.select(taskId, browser, entry);
        return { ok: true };
      }
      if (input.kind === "open") return await this.open(taskId, browser, input.url);
      if (input.kind === "http") return await this.openHttp(taskId, browser, input.url);
      const page = browser.current.page;
      if (input.kind === "go") {
        const outcome = await (input.go === "reload" ? page.reload() : page.history(input.go));
        if (!outcome.ok && outcome.code === FORM_RESEND) {
          return { ok: false, text: FORM_RESEND_CAPTAIN_WORDS };
        }
      } else {
        // A window on another computer gets back what the page copied here.
        return { ok: true, ...(await page.input(input, { carry: browser.here === false })) };
      }
      return { ok: true };
    } catch {
      return { ok: false, text: "The page did not take that." };
    }
  }

  /**
   * An address the captain typed (docs/task-browser.md, "Typing an address"),
   * read and judged by `captainAddress` with the private sites list as it
   * stands now, and opened in the current page. A page on this computer joins
   * `reached`, so only a page at that origin reaches it, as a page's own move
   * there would; it never joins `origins`, which every later page reaches.
   */
  private async open(
    taskId: string,
    browser: Browser,
    typed: string,
  ): Promise<TaskBrowserInputResult> {
    await this.core.readSites(taskId);
    const read = captainAddress(typed, (host) => this.core.listed(host), this.core.rules());
    if (!read.ok) return { ok: false, text: addressRefusalWords(read) };
    // Reading the list waited: the captain may have handed the page back meanwhile.
    if (browser.control !== "captain") return NOT_YOURS;
    if (read.origin) browser.reached.add(read.origin);
    browser.heldPrivate.delete(read.url.hostname);
    const outcome = await loadOwn(browser.current, browser.current.page.load(read.url.href));
    if (browser.heldPrivate.has(read.url.hostname)) return privateName(read.url);
    // A public site the reading sent to https that did not answer there may be
    // offered over http; a load another move cut short (`ERR_ABORTED`), such as
    // the page's own script sending it on, is no sign that https went unanswered.
    if (
      !outcome.ok &&
      outcome.code !== LOAD_ABORTED &&
      read.upgraded &&
      browser.control === "captain"
    ) {
      // The organization removed Open over http: the words say so, and nothing offers it.
      if (this.core.rules().httpLocked)
        return { ok: false, text: m.cardBrowserAddressHttpLocked({ site: read.url.host }) };
      return { ok: false, text: m.cardBrowserAddressNoHttps({ site: read.url.host }), http: true };
    }
    return { ok: true };
  }

  /**
   * The captain's Open over http (docs/task-browser.md, "Open over http"):
   * the address read again by `captainHttp`, its public website's http
   * origin allowed in this browser until Return control or a stop, and
   * opened in the current page. Recorded nowhere, as every input of theirs.
   */
  private async openHttp(
    taskId: string,
    browser: Browser,
    typed: string,
  ): Promise<TaskBrowserInputResult> {
    await this.core.readSites(taskId);
    const read = captainHttp(typed, (host) => this.core.listed(host), this.core.rules());
    if (!read.ok) return { ok: false, text: addressRefusalWords(read) };
    if (browser.control !== "captain") return NOT_YOURS;
    if (read.origin) browser.insecure.add(read.origin);
    if (read.reach) browser.reached.add(read.reach);
    browser.heldPrivate.delete(read.url.hostname);
    await loadOwn(browser.current, browser.current.page.load(read.url.href));
    // The guard answers plain http for such a name with a refusal the engine may show as a page.
    if (browser.heldPrivate.has(read.url.hostname)) return privateName(read.url);
    return { ok: true };
  }
}

/**
 * A name the guard refused while the captain loaded it leads only to a
 * private network: the words point to Settings, never to https or http.
 */
function privateName(url: URL): TaskBrowserInputResult {
  return { ok: false, text: addressRefusalWords({ kind: "private", host: url.host }) };
}
