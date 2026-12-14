import { type ElectronApplication, expect, type Locator, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { expandDock, nowFrame, pressRow, recordCard } from "./rails";
import { expectUpdateSeen, pagerAt, shownCard, stageAtRest } from "./stack";
import { commandSearch, pressWindowKey, untilWindowCommands } from "./windowKeys";

const tide = "Tide table for Friday";
const booking = "Crane booking moved";
const fees = "Harbour fees paid";

function harbour() {
  const userDataDir = scratchDir("infinitary-pending-pager-");
  const db = openDatabase(userDataDir);
  try {
    const task = seedTask(new TaskService({ db, strict: true }), {
      id: "harbour-chart",
      title: "Check the harbour chart",
      status: "queued",
      startPolicy: "on-request",
    });
    const cards = new CardStore(db);
    for (const [index, title] of [tide, booking, fees].entries()) {
      cards.upsert({
        id: `harbour-${index}`,
        title,
        body:
          index === 0
            ? `<p>${title}.</p>`
            : `<p>${title}</p><time data-local-time datetime="2026-12-04T13:00:00Z"></time><script>const time = document.querySelector('[data-local-time]'); time.textContent = new Date(time.dateTime).toLocaleString();</script>`,
        author: "firstmate",
        meta: "firstmate",
        priority: 25,
        status: "ready",
        actions: [],
        createdAt: 1000 + index,
      });
    }
    return { userDataDir, task };
  } finally {
    db.close();
  }
}

// Delay only the real IPC reads that release a drawing, never the renderer clock.
async function holdRead(app: ElectronApplication, gate: { titles: string[] } | { taskId: string }) {
  await app.evaluate(({ ipcMain }, gate) => {
    const channel = "titles" in gate ? "inf:frames:mount" : "inf:tasks:detail";
    const handlers = (
      ipcMain as typeof ipcMain & {
        _invokeHandlers: Map<string, Parameters<typeof ipcMain.handle>[1]>;
      }
    )._invokeHandlers;
    const read = handlers.get(channel);
    if (!read) throw new Error(`Missing ${channel}`);
    const pending = new Promise<void>((resolve) => {
      Object.assign(globalThis, { releasePagerDraws: resolve });
    });
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, request) => {
      if (
        "titles" in gate
          ? request?.kind === "card" && gate.titles.includes(request.title)
          : request === gate.taskId
      )
        await pending;
      return read(event, request);
    });
  }, gate);
  return () =>
    app.evaluate(() => {
      (globalThis as typeof globalThis & { releasePagerDraws: () => void }).releasePagerDraws();
    });
}

// INF-7928, option 2: preview the destination dimly without moving the unread cues off the held note.
test("the pager previews pending destinations while unread cues follow the held drawing", async () => {
  const { userDataDir } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const next = page.getByRole("button", { name: "Next card", exact: true });
    const previous = page.getByRole("button", { name: "Previous card", exact: true });
    await shownCard(page, tide).locator("[data-card-title]").click();
    await expectUpdateSeen(page, "harbour-0");
    await previous.click();
    await expectUpdateSeen(page, "harbour-2");
    await next.click();
    await expect(shownCard(page, tide)).toHaveCSS("opacity", "1");

    const release = await holdRead(app, { titles: [booking, fees] });
    await page.reload();
    await expect(shownCard(page, tide)).toBeVisible();

    const held = page.locator('[data-stage-entry="outgoing"][data-stage-entry-id="harbour-0"]');
    const number = page.locator("[data-pager-number]");
    const after = page.locator('[data-unread-dot="after"]');
    const before = page.locator('[data-unread-dot="before"]');
    const badge = page.locator("[data-card-new]");

    await next.click();
    await expect(held).toHaveCSS("opacity", "1");
    await expect(pagerAt(page, 2, 3)).toBeVisible();
    await expect(number).toHaveText("2");
    await expect(after, "the unseen booking is still after the visible tide note").toHaveCount(1);
    await expect(badge).toHaveText("1 new");
    await expect(before).toHaveCount(0);
    await expect(number).toHaveCSS("opacity", "0.4");

    await next.click();
    await expect(held).toHaveCSS("opacity", "1");
    await expect(number).toHaveText("3");
    await expect(before).toHaveCount(0);
    await expect(number).toHaveCSS("opacity", "0.4");
    await next.click();
    await expect(number).toHaveText("1");
    await expect(held).toHaveCount(0);
    await expect(shownCard(page, tide)).toBeVisible();
    await expect(number).toHaveCSS("opacity", "1");

    await next.click();
    await expect(held).toBeVisible();
    await release();
    await expectUpdateSeen(page, "harbour-1");
    await expect(pagerAt(page, 2, 3)).toBeVisible();
    await expect(number).toHaveText("2");
    await expect(shownCard(page, booking)).toBeVisible();
    await expect(number).toHaveCSS("opacity", "1");
    await expect(after).toHaveCount(0);
    await expect(badge).toHaveCount(0);
  } finally {
    await close();
  }
});

// Observe the real outgoing animation at birth, before a slow poll could miss it.
async function observeOutgoingMove(page: Page, holdArrivalOf?: string) {
  await page.evaluate((holdId) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);
      if (
        holdId &&
        this.matches('[data-stage-entry="shown"]') &&
        this.getAttribute("data-stage-entry-id") === holdId
      ) {
        animation.pause();
        animation.currentTime = Number(animation.effect?.getComputedTiming().endTime) / 2;
      }
      if (this.getAttribute("data-stage-entry") === "outgoing" && Array.isArray(keyframes)) {
        const end = keyframes.at(-1)?.transform;
        if (typeof end === "string") {
          Object.assign(window, { pagerMove: /translateX\((-?[\d.]+)px\)$/.exec(end)?.[1] });
        }
      }
      return animation;
    };
  }, holdArrivalOf);
  return () => page.evaluate(() => (window as Window & { pagerMove?: string }).pagerMove);
}

// INF-7928 keeps New a jump: the first press excludes the drawing, not the pending arrow target.
test("New and its shortcut jump through unread destinations from the held drawing", async () => {
  const { userDataDir } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    await shownCard(page, tide).locator("[data-card-title]").click();
    await expectUpdateSeen(page, "harbour-0");
    const release = await holdRead(app, { titles: [booking, fees] });
    await page.reload();
    await untilWindowCommands(page);
    const outgoingMove = await observeOutgoingMove(page);
    const next = page.getByRole("button", { name: "Next card", exact: true });
    const badge = page.locator("[data-card-new]");
    const number = page.locator("[data-pager-number]");
    const held = page.locator('[data-stage-entry="outgoing"][data-stage-entry-id="harbour-0"]');
    await next.click();
    await expect(held).toHaveCSS("opacity", "1");
    await expect(badge).toHaveText("2 new");
    await badge.click();
    await expect(
      number,
      "New must not skip the first unread note just because an arrow selected it",
    ).toHaveText("2");
    await pressWindowKey(app, "]", ["meta", "alt", "shift"], { whileArriving: true });
    await expect(number).toHaveText("3");
    await expect(held).toHaveCSS("opacity", "1");
    await page.getByRole("button", { name: "Previous card", exact: true }).click();
    await expect(number).toHaveText("2");
    await next.click();
    await expect(number).toHaveText("3");
    await release();
    await expectUpdateSeen(page, "harbour-2");
    await expect(shownCard(page, fees)).toBeVisible();
    await expect.poll(outgoingMove).toMatch(/^-\d*[1-9]\d*$/);
  } finally {
    await close();
  }
});

// A pending unread note is still "other" until it replaces the visible one.
test("the New shortcut crossfades to the only unread pending note", async () => {
  const { userDataDir } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    const next = page.getByRole("button", { name: "Next card", exact: true });
    await shownCard(page, tide).locator("[data-card-title]").click();
    await expectUpdateSeen(page, "harbour-0");
    await page.getByRole("button", { name: "Previous card", exact: true }).click();
    await expectUpdateSeen(page, "harbour-2");
    await next.click();
    await expect(shownCard(page, tide)).toBeVisible();
    const release = await holdRead(app, { titles: [booking] });
    await page.reload();
    await untilWindowCommands(page);
    const outgoingMove = await observeOutgoingMove(page);
    await next.click();
    await expect(page.locator("[data-stage-shield]")).toHaveCount(1);
    await expect(page.locator("[data-card-new]")).toHaveText("1 new");
    await page.evaluate(() => {
      const delivered = new Promise<void>((resolve) => {
        const off = window.infinitary.keyboard.onCommand(({ command }) => {
          if (command !== "cards.next-new") return;
          off();
          resolve();
        });
      });
      Object.assign(window, { pagerNewDelivered: delivered });
    });
    await pressWindowKey(app, "]", ["meta", "alt", "shift"], { whileArriving: true });
    await page.evaluate(() => {
      const { pagerNewDelivered } = window as Window & { pagerNewDelivered?: Promise<void> };
      if (!pagerNewDelivered) throw new Error("New shortcut listener was not installed");
      return pagerNewDelivered;
    });
    await expect(page.locator("[data-stage-shield]")).toHaveCount(1);
    await release();
    await expect(shownCard(page, booking)).toBeVisible();
    await expect.poll(outgoingMove).toBe("0");
  } finally {
    await close();
  }
});

// INF-8318: a read destination does not update the shell's New pass when it draws.
test("open command search follows the visible note before arrival completes", async () => {
  const { userDataDir } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    const next = page.getByRole("button", { name: "Next card", exact: true });
    const presentation = page.locator("[data-card-presentation]");
    await shownCard(page, tide).locator("[data-card-title]").click();
    await expectUpdateSeen(page, "harbour-0");
    await page.getByRole("button", { name: "Previous card", exact: true }).click();
    await expectUpdateSeen(page, "harbour-2");
    await next.click();
    await expect(shownCard(page, tide)).toBeVisible();
    await stageAtRest(page);
    const release = await holdRead(app, { titles: [fees] });
    // Leave the booking unread without suppressing the renderer's drawn-note report.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("inf:app:healthcheck");
      ipcMain.handle("inf:app:healthcheck", () => new Promise(() => {}));
    });
    await page.reload();
    await untilWindowCommands(page);
    await next.click();
    await expect(shownCard(page, booking)).toBeVisible();
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await stageAtRest(page);
    await observeOutgoingMove(page, "harbour-2");
    await next.click();
    await expect(page.locator("[data-stage-shield]")).toHaveCount(1);
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"], { whileArriving: true });
    const newRow = search.row("cards.next-new");
    await expect(newRow).toHaveAttribute("aria-disabled", "true");
    await release();
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    // The arrival's readyCardId write would also refresh command search.
    const incoming = page.locator('[data-stage-entry="shown"][data-stage-entry-id="harbour-2"]');
    await expect
      .poll(() =>
        incoming.evaluate((el) => el.getAnimations().some((a) => a.playState === "paused")),
      )
      .toBe(true);
    await expect(newRow).not.toHaveAttribute("aria-disabled", "true");
    await incoming.evaluate((el) => {
      for (const animation of el.getAnimations()) {
        if (animation.playState === "paused") animation.play();
      }
    });
  } finally {
    await close();
  }
});

// INF-8159: a Tasks jump that replaces a pending arrow keeps its own crossfade.
test("a Tasks jump supersedes the slide of a held arrow destination", async () => {
  const { userDataDir, task } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    const release = await holdRead(app, { titles: [booking] });
    await page.reload();
    await expect(shownCard(page, tide)).toBeVisible();
    await expandDock(page, "now");
    await nowFrame(page)
      .locator('[data-now-group-header="backlog"]')
      .evaluate((el) => (el as HTMLElement).click());
    const outgoingMove = await observeOutgoingMove(page);
    await page.getByRole("button", { name: "Next card", exact: true }).click();
    await expect(page.locator("[data-pager-number]")).toHaveCSS("opacity", "0.4");
    await pressRow(page, task.key);
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await expect.poll(outgoingMove).toBe("0");
    await release();
  } finally {
    await close();
  }
});

// INF-7928 applies to shell-held entries as well as live cards.
test("paging back to a task record dims its number until its detail draws", async () => {
  const { userDataDir, task } = harbour();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await shownCard(page, tide).locator("[data-card-title]").click();
    await expectUpdateSeen(page, "harbour-0");
    await expandDock(page, "now");
    await nowFrame(page)
      .locator('[data-now-group-header="backlog"]')
      .evaluate((el) => (el as HTMLElement).click());
    await pressRow(page, task.key);
    const presentation = page.locator("[data-card-presentation]");
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await page.getByRole("button", { name: "Next card", exact: true }).click();
    await expect(shownCard(page, tide)).toBeVisible();
    // The shown slot can be measurable at opacity zero, before it has a drawing to hold.
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await expect(page.locator('[data-stage-entry="outgoing"]')).toHaveCount(0);
    const release = await holdRead(app, { taskId: task.id });
    await page.getByRole("button", { name: "Previous card", exact: true }).click();
    const held = page.locator('[data-stage-entry="outgoing"][data-stage-entry-id="harbour-0"]');
    const number = page.locator("[data-pager-number]");
    await expect(held).toHaveCSS("opacity", "1");
    await expect(number).toHaveText("1");
    await expect(number).toHaveCSS("opacity", "0.4");
    await expect(page.locator('[data-unread-dot="after"]')).toHaveCount(1);
    await release();
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await expect(number).toHaveCSS("opacity", "1");
  } finally {
    await close();
  }
});

// Issue #731: a record replaced from the Tasks rail holds the leaving drawing as
// it was shown (docs/renderer.md, "Leaving drawing"), its corner included, until
// the selected record is revealed.
test("a record held while another record gets ready keeps its corner until reveal", async () => {
  const { userDataDir, task } = harbour();
  const db = openDatabase(userDataDir);
  const reef = seedTask(new TaskService({ db, strict: true }), {
    id: "reef-survey",
    title: "Survey the reef",
    status: "queued",
    startPolicy: "on-request",
  });
  db.close();
  const { app, page, close } = await launchApp({ userDataDir });
  try {
    await expandDock(page, "now");
    await nowFrame(page)
      .locator('[data-now-group-header="backlog"]')
      .evaluate((el) => (el as HTMLElement).click());
    await pressRow(page, task.key);
    const presentation = page.locator("[data-card-presentation]");
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await stageAtRest(page);
    const shownCorner = page.locator('[data-stage-entry="shown"] [data-card-corner]');
    await expect(shownCorner.locator("[data-card-find-button]")).toHaveCount(1);
    await expect(shownCorner.locator("[data-card-size-toggle]")).toHaveCount(1);
    const asShown = await cornerLabels(shownCorner);
    await page.screenshot({ path: test.info().outputPath("evidence/shown.png") });

    const release = await holdRead(app, { taskId: reef.id });
    await page.evaluate((record) => {
      const seen: string[][] = [];
      let watching = true;
      const sample = () => {
        for (const entry of document.querySelectorAll('[data-stage-entry="outgoing"]')) {
          if (!entry.querySelector(`[data-task-record="${record}"]`)) continue;
          seen.push(
            [...entry.querySelectorAll("[data-card-corner] button")].map(
              (button) => button.getAttribute("aria-label") ?? "",
            ),
          );
        }
        if (watching) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      Object.assign(globalThis, {
        heldCorners: () => {
          watching = false;
          return seen;
        },
      });
    }, task.id);
    await pressRow(page, reef.key);
    const held = page.locator(`[data-stage-entry="outgoing"]:has([data-task-record="${task.id}"])`);
    await expect(held).toHaveCSS("opacity", "1");
    await expect(page.locator("[data-pager-number]")).toHaveCSS("opacity", "0.4");
    expect(await cornerLabels(held.locator("[data-card-corner]"))).toEqual(asShown);
    await page.screenshot({ path: test.info().outputPath("evidence/held.png") });
    await release();
    await expect(recordCard(page)).toHaveAttribute("data-task-record", reef.id);
    await expect(presentation).toHaveAttribute("data-card-revealed", "");
    await stageAtRest(page);
    const corners = await page.evaluate(() =>
      (globalThis as typeof globalThis & { heldCorners: () => string[][] }).heldCorners(),
    );
    expect(corners.length, "the held drawing was sampled").toBeGreaterThan(0);
    expect(new Set(corners.map((labels) => labels.join("|")))).toEqual(
      new Set([asShown.join("|")]),
    );
  } finally {
    await close();
  }
});

function cornerLabels(corner: Locator): Promise<string[]> {
  // The held drawing is hidden from assistive technology, so its buttons count too.
  return corner
    .getByRole("button", { includeHidden: true })
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? ""));
}
