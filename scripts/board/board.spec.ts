// The local scoreboard (docs/testing.md, "The local scoreboard"): the built
// app's launch times, its processes at rest and the model requests two typed
// messages cost, on this Mac, with the stand-in model in a throwaway home.
// It measures and prints; it grades nothing.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import type { Card } from "../../src/shared/cards";
import { settingFrom } from "../../src/shared/envSettings";
import { RUN_MARKER, RunMarkerSchema } from "../../src/main/runCommand";
import { providerMessages } from "../../tests/e2e/providerRequest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { launchClaudeSeat } from "../../tests/e2e/claudeSeat";
import { waitForFirstmateIdle } from "../../tests/e2e/crew";
import { type LaunchedApp, launchApp } from "../../tests/e2e/launch";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import {
  isReplyCheck,
  type MockProviderServer,
  startMockProvider,
} from "../../tests/e2e/mockProvider";
import { pushCards, SHOWN_ENTRY } from "../../tests/e2e/stack";
import { promptInput, TASK_PROMPT_SELECTOR } from "../../tests/e2e/prompt";
import {
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "../../tests/e2e/serviceManagerStandIn";
import { focusOn, pressKey } from "../../tests/e2e/windowKeys";
import {
  type ProcessRow,
  processTable,
  readingBetween,
  snapshot,
  totalOf,
  treeOf,
} from "./processes";
import { seedRepoProject } from "./project";
import {
  READ_FILES,
  READ_PROJECT_ID,
  READ_PROJECT_NAME,
  READ_QUESTION,
  readQuestion,
} from "./readQuestion";
import { FIRST_WORD_ASK, firstWord } from "./firstWord";
import { HELLO, hello } from "./hello";
import { type RequestReading, requestReading, requestsTotal } from "./requests";
import { threads } from "./threads";

/** Launches of each kind; the printed number is their median. */
const LAUNCHES = 5;
/** The stretch each reading at rest covers. */
const REST_MS = 60_000;
/** How long the app is left alone before a reading at rest starts. */
const SETTLE_MS = 15_000;
/** How long a typed letter may take to show before the launch reads as never. */
const LETTER_LIMIT_MS = 30_000;
/** A message's requests are over once none arrives for this long. */
const QUIET_MS = 3_000;
/** The first letter of the first message a person types. */
const LETTER = "h";

test.skip(process.platform !== "darwin", "the scoreboard reads macOS's own process figures");

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type LaunchReading = { firstFrameMs: number | null; letterMs: number | null; clicked: boolean };

/**
 * When the window's process started, on the wall clock: every launch time
 * is measured from it, so the harness's own preparation is never counted.
 */
function processStartedAt(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => Date.now() - process.uptime() * 1000);
}

/** The window's first frame, on the wall clock, from its page's own paint record. */
function firstFrameAt(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const paint =
      performance.getEntriesByName("first-paint")[0] ??
      performance.getEntriesByName("first-contentful-paint")[0];
    return paint ? performance.timeOrigin + paint.startTime : null;
  });
}

/**
 * A person types the first letter of a message as soon as the window is
 * there: the letter goes to the window as a key from the keyboard does,
 * through the main process, again every 50 ms until the message box shows
 * it. A box that is there and enabled but does not hold the keys is clicked
 * first, as a person would, and the reading says so.
 */
async function letterShownAt(
  app: ElectronApplication,
  page: Page,
): Promise<{ at: number | null; clicked: boolean }> {
  await page.evaluate(
    ({ selector, letter }) => {
      const mark = window as unknown as { boardLetter?: number };
      delete mark.boardLetter;
      document.addEventListener(
        "input",
        (event) => {
          const box = event.target as HTMLTextAreaElement;
          if (mark.boardLetter || !box.matches?.(selector) || !box.value.includes(letter)) return;
          requestAnimationFrame(() => {
            mark.boardLetter ??= performance.timeOrigin + performance.now();
          });
        },
        true,
      );
    },
    { selector: TASK_PROMPT_SELECTOR, letter: LETTER },
  );
  const box = promptInput(page);
  let clicked = false;
  const deadline = performance.now() + LETTER_LIMIT_MS;
  while (performance.now() < deadline) {
    const state = await box.evaluate(
      (field: HTMLTextAreaElement) => ({
        enabled: !field.disabled && !field.readOnly,
        focused: field.ownerDocument.activeElement === field,
      }),
      undefined,
      { timeout: 1_000 },
    );
    if (state.enabled && !state.focused && !clicked) {
      await box.click({ timeout: 1_000 }).catch(() => {});
      clicked = true;
    }
    await app.evaluate(({ BrowserWindow }, keyCode) => {
      const contents = (
        BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith("file:")) ??
        BrowserWindow.getAllWindows()[0]
      )?.webContents;
      contents?.sendInputEvent({ type: "keyDown", keyCode });
      contents?.sendInputEvent({ type: "char", keyCode });
      contents?.sendInputEvent({ type: "keyUp", keyCode });
    }, LETTER);
    await wait(50);
    const at = await page.evaluate(
      () => (window as unknown as { boardLetter?: number }).boardLetter ?? null,
    );
    if (at !== null) {
      await box.fill("");
      return { at, clicked };
    }
  }
  return { at: null, clicked };
}

async function timedLaunch(
  open: () => Promise<LaunchedApp>,
): Promise<{ launched: LaunchedApp; reading: LaunchReading }> {
  const launched = await open();
  const startedAt = await processStartedAt(launched.app);
  const frame = await firstFrameAt(launched.page);
  const letter = await letterShownAt(launched.app, launched.page);
  return {
    launched,
    reading: {
      firstFrameMs: frame === null ? null : Math.round(frame - startedAt),
      letterMs: letter.at === null ? null : Math.round(letter.at - startedAt),
      clicked: letter.clicked,
    },
  };
}

function summary(readings: readonly LaunchReading[]) {
  const frames = readings.flatMap((r) => (r.firstFrameMs === null ? [] : [r.firstFrameMs]));
  const letters = readings.flatMap((r) => (r.letterMs === null ? [] : [r.letterMs]));
  return {
    firstFrameMs: median(frames),
    letterMs: letters.length === readings.length ? median(letters) : null,
    letterNeededClick: readings.some((r) => r.clicked),
    launches: readings,
  };
}

/** The process that holds the data folder for the window: the run it started or opened beside. */
function runPid(userDataDir: string): number {
  return RunMarkerSchema.parse(JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8"))).pid;
}

/** Whether the app's page reads itself as hidden, as a covered or minimized window's does. */
async function pageHidden(app: ElectronApplication): Promise<boolean> {
  const hidden = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript("document.hidden"),
  );
  return hidden === true;
}

async function restReading(app: ElectronApplication, roots: { window: number; run: number }) {
  const processes: ProcessRow[] = treeOf([roots.window, roots.run], processTable());
  const roles = new Map([
    [roots.window, "window"],
    [roots.run, "run"],
  ]);
  const pids = processes.map((p) => p.pid);
  await wait(SETTLE_MS);
  const before = snapshot(pids);
  await wait(REST_MS);
  const after = snapshot(pids);
  const readings = readingBetween(before, after, processes, roles);
  return { pageHidden: await pageHidden(app), total: totalOf(readings), processes: readings };
}

/** A note from the first mate, as the window draws any card it is told of. */
const BOARD_CARD: Card = {
  id: "board-card",
  author: "firstmate",
  meta: "firstmate",
  priority: 50,
  title: "Nightly backup",
  body: "<p>The nightly backup finished.</p>",
  status: "ready",
  createdAt: 1,
  actions: [],
};

/**
 * The processes at rest with a card up in front of the first mate and the
 * crew, as a person reading a card has them; the card goes again after.
 */
async function behindCardReading(launched: LaunchedApp, roots: { window: number; run: number }) {
  await pushCards(launched.app, [BOARD_CARD]);
  await expect(launched.page.locator(SHOWN_ENTRY)).toBeVisible();
  try {
    return await restReading(launched.app, roots);
  } finally {
    await pushCards(launched.app, []);
    await expect(launched.page.locator(SHOWN_ENTRY)).toHaveCount(0);
  }
}

/**
 * Playwright turns on focus emulation for every page it attaches to, and
 * Chromium keeps an emulating page visible, so a minimized or covered
 * window would still read shown and keep drawing. A person's window has no
 * such session. A setting belongs to the session that sent it, so this turns
 * it off through Playwright's own session, reached through its in-process
 * objects; it throws if they change shape rather than read a hidden window
 * as shown.
 */
async function endFocusEmulation(page: Page): Promise<void> {
  type Session = { send: (method: string, params: object) => Promise<unknown> };
  const connection = (page as unknown as { _connection?: { toImpl?: (o: unknown) => unknown } })
    ._connection;
  const impl = connection?.toImpl?.(page) as
    | { delegate?: { _mainFrameSession?: { _client?: Session } } }
    | undefined;
  const session = impl?.delegate?._mainFrameSession?._client;
  if (!session) throw new Error("Playwright's page session is out of reach; focus emulation stays on.");
  await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
}

/** Puts the app's window in front, shown and focused, as a person's app is while they look at it. */
async function inFront(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.show();
    win?.focus();
    electronApp.focus({ steal: true });
  });
}

/** How long the cover may take to hide the page before the window is minimized instead. */
const COVER_WAIT_MS = 15_000;

/**
 * The cover ends itself after this long, so a board stopped before it could
 * end the cover never leaves a grey screen behind: longer than the wait for
 * it and the reading at rest it covers.
 */
const COVER_LIMIT_S = Math.ceil((COVER_WAIT_MS + SETTLE_MS + REST_MS) / 1000) + 60;

/**
 * Covers the app's window with another program's window over the whole
 * screen, as another app in front of it does; the cover is a program of its
 * own, so none of its processes is counted. macOS tells a window it is
 * covered only by an opaque window: an Electron window over it, framed or
 * not, leaves the page visible, so the cover is a plain opaque window drawn
 * through osascript.
 */
function coverWindow(): { stop: () => void } {
  const script = `ObjC.import("Cocoa");
const ns = $.NSApplication.sharedApplication;
ns.setActivationPolicy($.NSApplicationActivationPolicyRegular);
const cover = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
  $.NSScreen.mainScreen.frame, $.NSWindowStyleMaskBorderless, $.NSBackingStoreBuffered, false);
cover.opaque = true;
cover.backgroundColor = $.NSColor.grayColor;
cover.level = $.NSFloatingWindowLevel;
cover.makeKeyAndOrderFront(null);
ns.activateIgnoringOtherApps(true);
for (let s = 0; s < ${COVER_LIMIT_S}; s++) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(1));`;
  // Its errors reach the board's own, so a cover that never showed says why.
  const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  return { stop: () => child.kill() };
}

/**
 * The window's main entry for the scoreboard: Playwright's Electron loader
 * turns off Chromium's backgrounding of covered and hidden windows, and its
 * throttling of their timers, for every app it launches, so a hidden page
 * would read as shown and keep drawing. This entry takes those switches out
 * again before the app starts, as a person's launch has none of them, then
 * starts the built app (`tests/e2e/launch.ts`, `shippedChromiumEntry`, is
 * the same kind of entry). It gives the app its own version too, as
 * Electron does for an app it starts from the app's folder: started from this
 * entry, the window would read Electron's version instead, keep its compiled
 * code apart from the background run's, which reads the app's, and each would
 * remove the other's (src/main/compileCache.ts), so every launch after a run
 * started would compile all its code again.
 */
function boardEntry(): string {
  const appDir = process.cwd();
  const { version } = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as {
    version: string;
  };
  const entry = join(scratchDir("infinitary-board-entry-"), "entry.mjs");
  writeFileSync(
    entry,
    `import { app } from "electron";
for (const name of ${JSON.stringify(PLAYWRIGHT_BACKGROUND_SWITCHES)}) app.commandLine.removeSwitch(name);
app.setAppPath(${JSON.stringify(appDir)});
app.setVersion(${JSON.stringify(version)});
await import(${JSON.stringify(pathToFileURL(join(appDir, "out/main/index.js")).href)});
`,
  );
  return entry;
}

const PLAYWRIGHT_BACKGROUND_SWITCHES = [
  "disable-backgrounding-occluded-windows",
  "disable-renderer-backgrounding",
  "disable-background-timer-throttling",
];

/**
 * The first mate idle once it has drawn. With `INFINITARY_PRESENCE=system`
 * on a locked screen nobody is present, so the figures never draw
 * (docs/renderer.md, "When the figures can be seen"); there only the state
 * name, which stays current, is waited on.
 */
async function firstmateIdle(page: Page): Promise<void> {
  if (settingFrom(process.env, "PRESENCE") !== "system") {
    await waitForFirstmateIdle(page, 60_000);
    return;
  }
  await expect
    .poll(
      () =>
        page
          .getByRole("img", { name: /^First mate - /, includeHidden: true })
          .getAttribute("aria-label"),
      { timeout: 60_000 },
    )
    .toBe("First mate - idle");
}

/** The launch times, and the processes at rest with the window in front, behind a card and covered. */
async function launchAndRest() {
  const provider = await startMockProvider();
  const userDataDir = scratchDir("infinitary-board-");
  const homeDir = scratchDir("infinitary-board-home-");
  const standIns: ServiceManagerStandIn[] = [];
  const entry = boardEntry();
  const open = () => {
    const standIn = serviceManagerStandIn(homeDir);
    standIns.push(standIn);
    return () =>
      launchApp({
        userDataDir,
        homeDir,
        entry,
        reuseMockProvider: provider,
        // The keys a new profile starts on, as a person's first launch has them.
        keys: "new-profile",
        // Focus emulated in a card's frame keeps the page visible, so a
        // minimized or covered window would still draw.
        frameFocus: false,
        env: { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" },
      });
  };
  const endRun = () => standIns.at(-1)?.stopAll();
  try {
    // A first launch makes the profile and warms the disk; it is not counted.
    const warm = await open()();
    await firstmateIdle(warm.page);
    await warm.close();
    endRun();

    // Cold: no run in the background, so the window starts one.
    const cold: LaunchReading[] = [];
    for (let n = 0; n < LAUNCHES; n += 1) {
      const { launched, reading } = await timedLaunch(open());
      cold.push(reading);
      await firstmateIdle(launched.page);
      await launched.close();
      endRun();
    }

    // Relaunch: the run kept from the window before, as quitting the window leaves it.
    const kept = open();
    const first = await kept();
    await firstmateIdle(first.page);
    await first.close();
    const relaunch: LaunchReading[] = [];
    let last: LaunchedApp | undefined;
    for (let n = 0; n < LAUNCHES; n += 1) {
      const { launched, reading } = await timedLaunch(kept);
      relaunch.push(reading);
      if (n < LAUNCHES - 1) await launched.close();
      else last = launched;
    }
    if (!last) throw new Error("no relaunch to read at rest");
    try {
      await firstmateIdle(last.page);
      const roots = { window: last.app.process().pid ?? 0, run: runPid(userDataDir) };
      // In front and behind a card the window keeps Playwright's focus
      // emulation, so its message box holds the keys and draws its cursor as
      // a person's frontmost window does; on a locked Mac it would have none.
      await inFront(last.app);
      const front = await restReading(last.app, roots);
      const behindCard = await behindCardReading(last, roots);
      await endFocusEmulation(last.page);
      // A Mac whose screen is locked or asleep never tells a window it is
      // covered; there the window is minimized instead, which hides its page
      // the same way, and the reading names which it was.
      const minimizeOnly = process.env.INFINITARY_BOARD_COVER === "minimize";
      const cover = minimizeOnly ? { stop: () => undefined } : coverWindow();
      try {
        const coveredAt = performance.now();
        while (
          !minimizeOnly &&
          !(await pageHidden(last.app)) &&
          performance.now() - coveredAt < COVER_WAIT_MS
        )
          await wait(250);
        const how = (await pageHidden(last.app)) ? "covered" : "minimized";
        if (how === "minimized") {
          if (!minimizeOnly)
            console.error(`[board] the cover left the page shown for ${COVER_WAIT_MS} ms; minimizing`);
          await last.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]?.minimize(),
          );
        }
        const covered = { how, ...(await restReading(last.app, roots)) };
        return {
          launch: { cold: summary(cold), relaunch: summary(relaunch) },
          rest: { front, behindCard, covered },
        };
      } finally {
        cover.stop();
      }
    } finally {
      await last.close();
    }
  } finally {
    for (const standIn of standIns) {
      try {
        standIn.stopAll();
      } catch {
        // A stand-in already stopped has nothing left to end.
      }
    }
    await provider.close();
  }
}

/** The project the read question names, with its two files committed. */
function seedReadProject(userDataDir: string): void {
  seedRepoProject(userDataDir, { id: READ_PROJECT_ID, name: READ_PROJECT_NAME, files: READ_FILES });
}

/** Waits until no request has arrived for QUIET_MS and the first mate is idle. */
async function quiet(page: Page, provider: MockProviderServer): Promise<void> {
  let count = -1;
  await expect
    .poll(
      async () => {
        const now = provider.allRequestBodies().length;
        const settled = now === count;
        count = now;
        if (!settled) return false;
        await firstmateIdle(page);
        return provider.allRequestBodies().length === now;
      },
      { timeout: 180_000, intervals: [QUIET_MS] },
    )
    .toBe(true);
}

/** Every request one typed message caused, from its Enter until the app is quiet again. */
async function requestsFor(
  page: Page,
  provider: MockProviderServer,
  words: string,
  done: () => Promise<number | undefined> = async () => undefined,
) {
  await quiet(page, provider);
  const from = provider.allRequestBodies().length;
  const input = promptInput(page);
  await focusOn(input);
  await input.fill(words);
  await pressKey(input, "Enter");
  const answeredAt = await done();
  await quiet(page, provider);
  const readings: RequestReading[] = provider
    .allRequestBodies()
    .slice(from, answeredAt)
    .map(requestReading);
  return { total: requestsTotal(readings), requests: readings };
}

/**
 * The read question is answered once its crewmate has ended its turn; the
 * requests it caused are those until then. The first mate hears the
 * crewmate's report later, at a time of the app's own choosing, so a wake
 * after the answer is not counted.
 */
async function readAnswered(
  provider: MockProviderServer,
  finished: () => boolean,
): Promise<number> {
  const deadline = performance.now() + 180_000;
  while (performance.now() < deadline) {
    if (finished()) return provider.allRequestBodies().length;
    await wait(1_000);
  }
  const asked = provider.allRequestBodies().map((body) => requestReading(body).kind);
  throw new Error(`The read question's crewmate never finished. Requests: ${asked.join(", ")}.`);
}

/**
 * The requests a hello and the read question cost, with the first mate on
 * the seat named: Claude through its own client, or the stand-in's own
 * provider through Pi.
 */
async function messages(seat: "claude" | "pi") {
  const question = readQuestion();
  const provider = await startMockProvider({ scenarios: [hello(), question.scenario] });
  const open = (userDataDir?: string) =>
    seat === "claude"
      ? launchClaudeSeat({ mockProvider: provider, ...(userDataDir ? { userDataDir } : {}) })
      : launchApp({ reuseMockProvider: provider, ...(userDataDir ? { userDataDir } : {}) });
  try {
    // The first launch makes the profile, and the seat; the project is
    // added while the app is closed, as its one writer requires.
    const first = await open();
    const userDataDir = first.userDataDir;
    const homeDir = first.homeDir;
    await firstmateIdle(first.page);
    await first.close();
    seedReadProject(userDataDir);
    const launched =
      seat === "claude"
        ? await launchClaudeSeat({ mockProvider: provider, userDataDir, homeDir })
        : await open(userDataDir);
    try {
      const hello = await requestsFor(launched.page, provider, HELLO);
      const read = await requestsFor(launched.page, provider, READ_QUESTION, () =>
        readAnswered(provider, question.finished),
      );
      return { hello, read };
    } finally {
      await launched.close();
    }
  } finally {
    await provider.close();
  }
}

/** Typed messages the first-word part reads; the printed numbers are their medians. */
const FIRST_WORDS = 5;

type FirstWordReading = {
  enterToRequestMs: number | null;
  requestToWordMs: number | null;
  firstWordMs: number | null;
};

/**
 * Marks, on the wall clock, when Enter goes down in the message box
 * and when the first mate's first words are drawn on the reply line
 * (`data-state="writing"` with words), at the frame after the change.
 */
async function markFirstWord(page: Page): Promise<void> {
  await page.evaluate(
    ({ selector }) => {
      const mark = window as unknown as { boardEnter?: number; boardWord?: number };
      delete mark.boardEnter;
      delete mark.boardWord;
      // The wall clock the stand-in stamps each request with, which the page's own clock drifts from.
      const now = () => Date.now();
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Enter" && (event.target as Element | null)?.matches?.(selector))
            mark.boardEnter ??= now();
        },
        { capture: true, once: true },
      );
      const watch = new MutationObserver(() => {
        if (mark.boardWord || mark.boardEnter === undefined) return;
        const words = document.querySelector(
          '[data-last-turn] [data-last-turn-bubble="firstmate"][data-state="writing"] [data-last-turn-words]',
        );
        if (!words?.textContent?.trim()) return;
        watch.disconnect();
        requestAnimationFrame(() => {
          mark.boardWord ??= now();
        });
      });
      watch.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["data-state"],
      });
    },
    { selector: TASK_PROMPT_SELECTOR },
  );
}

/**
 * From a typed message's Enter to the first mate's request at the stand-in,
 * and from that request to its first words on the reply line, with the
 * first mate on the stand-in's provider through Pi. The stand-in sends the
 * first words at once and holds the rest back (`./firstWord`).
 */
async function firstWords() {
  const provider = await startMockProvider({ scenarios: [firstWord()] });
  /** When each numbered ask's first request arrived, on the wall clock. */
  const arrived = new Map<number, number>();
  const stop = provider.recordRequests((body) => {
    const at = Date.now();
    // The first mate's own request, never the reply check beside it.
    if (isReplyCheck(body) || !body.includes(FIRSTMATE_PERSONA)) return;
    const said =
      providerMessages(body)
        .filter((message) => message.role === "user")
        .at(-1)?.text ?? "";
    const n = /\((\d+)\)/.exec(said.slice(said.indexOf(FIRST_WORD_ASK)))?.[1];
    if (said.includes(FIRST_WORD_ASK) && n && !arrived.has(Number(n))) arrived.set(Number(n), at);
  });
  try {
    const launched = await launchApp({ reuseMockProvider: provider });
    try {
      const { page } = launched;
      await waitForFirstmateIdle(page, 60_000);
      const readings: FirstWordReading[] = [];
      for (let n = 1; n <= FIRST_WORDS; n += 1) {
        await quiet(page, provider);
        const input = promptInput(page);
        await focusOn(input);
        await input.fill(`${FIRST_WORD_ASK} (${n})`);
        await markFirstWord(page);
        await pressKey(input, "Enter");
        const read = () =>
          page.evaluate(() => {
            const mark = window as unknown as { boardEnter?: number; boardWord?: number };
            return { enter: mark.boardEnter ?? null, word: mark.boardWord ?? null };
          });
        await expect.poll(async () => (await read()).word, { timeout: 30_000 }).not.toBeNull();
        const marks = await read();
        const request = arrived.get(n) ?? null;
        const between = (from: number | null, to: number | null) =>
          from === null || to === null ? null : Math.round(to - from);
        readings.push({
          enterToRequestMs: between(marks.enter, request),
          requestToWordMs: between(request, marks.word),
          firstWordMs: between(marks.enter, marks.word),
        });
      }
      const middle = (pick: (r: FirstWordReading) => number | null) => {
        const values = readings.flatMap((r) => {
          const value = pick(r);
          return value === null ? [] : [value];
        });
        return values.length === readings.length ? median(values) : null;
      };
      return {
        enterToRequestMs: middle((r) => r.enterToRequestMs),
        requestToWordMs: middle((r) => r.requestToWordMs),
        firstWordMs: middle((r) => r.firstWordMs),
        messages: readings,
      };
    } finally {
      await launched.close();
    }
  } finally {
    stop();
    await provider.close();
  }
}

function machine() {
  const sysctl = (name: string) =>
    execFileSync("sysctl", ["-n", name], { encoding: "utf8" }).trim();
  return {
    model: sysctl("hw.model"),
    chip: sysctl("machdep.cpu.brand_string"),
    memoryGB: Math.round(Number(sysctl("hw.memsize")) / 1024 ** 3),
    macOS: execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
  };
}

/**
 * The parts to read, all of them unless INFINITARY_BOARD_PARTS names some,
 * comma-separated: launch (with the readings at rest), words, claude, pi, threads.
 */
const PARTS = new Set(
  (process.env.INFINITARY_BOARD_PARTS || "launch,words,claude,pi,threads").split(",").map((part) => part.trim()),
);

test("the scoreboard", async () => {
  test.setTimeout(50 * 60_000);
  const board: Record<string, unknown> = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    machine: machine(),
  };
  // Each part is printed as it finishes, so a part that fails leaves the others' numbers.
  const read = async <T>(name: string, part: () => Promise<T>): Promise<T> => {
    const result = await part();
    console.error(`[board] ${name}: ${JSON.stringify(result)}`);
    return result;
  };
  if (PARTS.has("launch")) Object.assign(board, await read("launch", launchAndRest));
  if (PARTS.has("words")) board.firstWord = await read("words", firstWords);
  const requests: Record<string, unknown> = {};
  for (const seat of ["claude", "pi"] as const)
    if (PARTS.has(seat)) requests[seat] = await read(seat, () => messages(seat));
  board.requests = requests;
  if (PARTS.has("threads"))
    board.threads = await read("threads", () =>
      threads((launched) => {
        // A launch whose window holds its run itself has no run of its own to read.
        try {
          return runPid(launched.userDataDir);
        } catch {
          return launched.app.process().pid ?? 0;
        }
      }),
    );
  const text = `${JSON.stringify(board, null, 2)}\n`;
  writeFileSync(test.info().outputPath("board.json"), text);
  if (process.env.INFINITARY_BOARD_OUT) writeFileSync(process.env.INFINITARY_BOARD_OUT, text);
});
