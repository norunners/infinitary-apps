import type { BrowserContext, ElectronApplication, Page } from "@playwright/test";

const COLLECTED = "Resulting promise was garbage collected";

/**
 * Runs a read in the app's main process, again each time Playwright reports
 * "Resulting promise was garbage collected", until it is answered.
 * Playwright's patch keeps every main-process answer (docs/e2e-contracts.md,
 * "A probe in the main process"), so the retry runs only on a Playwright copy
 * the patch did not reach, where a garbage collection while the main process
 * is busy (the launch's work, the model catalog rebuilding) frees the answer
 * before Playwright reads it. The read has run by then, so only a read that
 * gives the same answer when run again belongs here - a step with a side
 * effect is split so each part is one.
 *
 * Every lost answer waits for a collection in the main process, so the reads
 * keep pace with its work and the first one after the work drains is
 * answered, however long a slow first launch keeps it busy: hosted Linux
 * lost twenty in a row (journeys run 39464859977). A main process whose work
 * never drains fails at this read when the caller's own timeout runs out.
 */
export async function readInMain<T>(read: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes(COLLECTED)) throw error;
    }
  }
}

/**
 * Returns once the main process has answered `rounds` evaluations in a row.
 * Each answer comes only once the main-process turn running when its
 * evaluation arrived has ended, so the turns already running when it starts,
 * such as handling an input the spec just sent, have ended. On a Playwright
 * copy without the patch that keeps every answer, a lost answer restarts the
 * count.
 */
export async function mainProcessSettled(app: ElectronApplication, rounds = 5): Promise<void> {
  let answered = 0;
  for (let attempt = 0; answered < rounds && attempt < 200; attempt++) {
    try {
      await app.evaluate(() => true);
      answered++;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes(COLLECTED)) throw error;
      answered = 0;
    }
  }
}

const launchedApps = new WeakMap<BrowserContext, ElectronApplication>();

/**
 * Remembers which app a launch started, so a helper handed only a page can
 * read that page's main process (`appOf`). The launcher calls it once per app.
 */
export function rememberApp(app: ElectronApplication): void {
  launchedApps.set(app.context(), app);
}

export function appOf(page: Page): ElectronApplication | undefined {
  return launchedApps.get(page.context());
}
