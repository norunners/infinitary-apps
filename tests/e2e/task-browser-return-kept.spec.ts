import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import { RETURNED_NOTICE } from "../../src/core/browser/browserControl";
import { BROWSER_RETURNED_OPENING } from "../../src/core/orchestrator/captainWakes";
import { RETURN_CONTROL_LABEL, TAKE_CONTROL_LABEL } from "../../src/shared/taskBrowser";
import { browserShellMessages } from "./browserScript";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { isTaskRequest, providerMessages } from "./providerRequest";
import { expandDock, expectRecordBody, pressRow, recordCard, taskFact } from "./rails";
import {
  RETURN_KEPT_ASKED,
  RETURN_KEPT_BACK,
  RETURN_KEPT_MARKER,
  returnAfterKept,
} from "./scenarios/returnAfterKept";
import { closeSite, browserView as view } from "./taskBrowser";

// Outside issue #743: after Return control the view said control was back,
// while the crewmate's first browser command still refused that the captain
// held it. The refusal was a command's answer kept past the shell's limit
// while Take control reopened a slow sign-in page.

/** Longer than a Pi shell's window (3 s less a 0.75 s margin), so the command's answer is kept. */
const SIGN_IN_PAGE_MS = 5000;

let launched: LaunchedApp;

test.beforeAll(async () => {
  launched = await launchApp({ withMockProvider: true, scenarios: [returnAfterKept] });
});

test.afterAll(async () => {
  await launched.close();
});

test("a command kept while the captain took control looks afresh once he returns it", async () => {
  test.setTimeout(180_000);
  const { page } = launched;
  const mock = launched.mockProvider;
  if (!mock) throw new Error("no stand-in model");
  let loads = 0;
  const site = createServer((request, response) => {
    const load = request.url === "/" ? ++loads : loads;
    const send = () => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><html><head><title>Sign in</title></head><body><h1>Sign in</h1><label>Code <input></label></body></html>",
      );
    };
    // From its second load on, the sign-in page is slow: the reopen in the kept profile at Take control.
    if (request.url === "/" && load >= 2) setTimeout(send, SIGN_IN_PAGE_MS);
    else send();
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const title = `${RETURN_KEPT_MARKER}${url}`;
  const detail = async (): Promise<TaskDetail | null> =>
    page.evaluate(async (wanted) => {
      const row = (await window.infinitary.tasks.board()).tasks.find(
        (task) => task.title === wanted,
      );
      return row ? window.infinitary.tasks.detail(row.id) : null;
    }, title);
  const heard = () =>
    browserShellMessages(
      providerMessages(
        mock
          .requestBodies()
          .filter((body) => isTaskRequest(body, title))
          .at(-1) ?? "{}",
      ),
    ).readings;
  try {
    await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await promptInput(page).press("Enter");
    // The crewmate asked for the sign-in, and its snapshot waits for the spec.
    await expect.poll(() => mock.heldThreadAnswers(), { timeout: 90_000 }).toBeGreaterThan(0);
    const task = (await detail()) as TaskDetail;
    await expandDock(page, "now");
    await pressRow(page, task.key);
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await expectRecordBody(page);
    await taskFact(recordCard(page), "browser").locator("[data-browser-open]").click();
    await expect(view(page, task.id)).toHaveAttribute("data-browser-state", "waiting", {
      timeout: 30_000,
    });

    // The snapshot reaches the browser while Take control reopens the slow sign-in page.
    await view(page, task.id)
      .locator("[data-browser-chrome]")
      .getByRole("button", { name: TAKE_CONTROL_LABEL })
      .click();
    mock.releaseThreadAnswer();
    await expect(view(page, task.id)).toHaveAttribute("data-browser-state", "captain", {
      timeout: 60_000,
    });
    await expect
      .poll(async () => (await detail())?.outcome ?? "", { timeout: 90_000 })
      .toContain(RETURN_KEPT_ASKED);
    // The shell's window ended before the snapshot ran, so its refusal was kept.
    expect(
      heard().some(
        (message) => message.role === "tool" && /^running: snapshot$/m.test(message.text),
      ),
    ).toBe(true);

    await view(page, task.id)
      .locator("[data-browser-chrome]")
      .getByRole("button", { name: RETURN_CONTROL_LABEL })
      .click();
    await expect
      .poll(async () => (await detail())?.outcome ?? "", { timeout: 120_000 })
      .toContain(RETURN_KEPT_BACK);
    const messages = heard();
    const wake = messages.findIndex(
      (message) => message.role === "user" && message.text.includes(BROWSER_RETURNED_OPENING),
    );
    expect(wake).toBeGreaterThan(-1);
    const first = messages.slice(wake).find((message) => message.role === "tool")?.text ?? "";
    // The bare command, as the wake asks: the page as it is now, never the kept refusal.
    expect(first).not.toMatch(/^error: /m);
    expect(first).toContain("title: Sign in");
    expect(first).toContain(RETURNED_NOTICE);
  } finally {
    await closeSite(site);
  }
});
