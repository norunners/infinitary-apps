import { EventEmitter } from "node:events";
import type { FSWatcher } from "node:fs";
import { join } from "node:path";
import {
  type FolderWatch,
  readTakeOverAsk,
  TakeOverHere,
  writeHomeReach,
} from "@core/standby/takeOver";
import { TAKE_OVER_WORDS } from "@core/standby/words";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keptCopy } from "../../../tests/helpers/keptCopy";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  createWindowsFreshAuthentication,
  HELLO_AVAILABILITY,
} from "../host/windowsFreshAuthentication";
import {
  VIEW_TAKE_OVER_WORDS,
  VIEW_TAKE_OVER_WORDS_WINDOWS,
  ViewTakeOver,
  viewTakeOverWords,
} from "./viewTakeOver";

// A folder watch that misses every change, as the system's watch may.
const missesEveryChange: FolderWatch = () => {
  const watcher = new EventEmitter() as FSWatcher;
  watcher.close = () => {};
  return watcher;
};

/**
 * The window's Take over click (docs/devices.md, "Taking over"): a Mac
 * whose work keeps a whole copy and heard what taking over needs, with its
 * Touch ID confirming, and its work never answering the ask.
 */

const views: { dispose: () => void }[] = [];
afterEach(() => {
  for (const each of views.splice(0)) each.dispose();
});

describe("the window's Take over", () => {
  it("ends the click's wait when the window stops waiting, with no answer from the work", async () => {
    const workDir = keptCopy();
    const view = new ViewTakeOver({
      workDir,
      deviceId: "studio",
      authentication: () => ({ available: async () => true, confirm: async () => true }),
      started: () => {},
      changed: () => {},
    });
    views.push(view);
    const click = view.takeOver("lost", "MacBook Pro");
    await vi.waitFor(() => expect(readTakeOverAsk(workDir)).not.toBeNull());
    view.dispose();
    await expect(click).resolves.toEqual({
      ok: false,
      text: VIEW_TAKE_OVER_WORDS.stoppedWaiting,
    });
  });

  it("the work takes up the ask, and the window hears its answer, when the folder's watch reports neither", async () => {
    const workDir = keptCopy();
    // The home still answers this Mac's work, so the work refuses at once.
    const work = new TakeOverHere({
      workDir,
      own: async () => ({ deviceId: "studio", name: "Mac Studio" }),
      homeNumber: () => 1,
      inReach: () => true,
      firstMateHere: async () => false,
      arrive: async () => ({ addresses: [] }),
      filesOf: (move) => join(scratchDir("infinitary-view-take-over-files-"), move),
      started: () => {},
      log: () => {},
      watch: missesEveryChange,
      lookMs: 10,
    });
    views.push(work);
    work.start();
    const view = new ViewTakeOver({
      workDir,
      deviceId: "studio",
      authentication: () => ({ available: async () => true, confirm: async () => true }),
      started: () => {},
      changed: () => {},
      watch: missesEveryChange,
      lookMs: 10,
    });
    views.push(view);
    await expect(view.takeOver("lost", "MacBook Pro")).resolves.toEqual({
      ok: false,
      text: TAKE_OVER_WORDS.homeInReach("MacBook Pro"),
    });
  });
});

/**
 * A computer whose Can control is off still takes over while the computer
 * that runs the first mate is out of reach (#341's plan, part 3: "Take over
 * stays where it is ... This holds also when that computer cannot
 * control."). Its window is cut, so its own contact says nothing; it offers
 * Take over only once its work says the home is out of its reach.
 */
describe("the window's Take over while Can control is off", () => {
  it("offers Take over only once the work says the home is out of reach, and hears it change", async () => {
    const workDir = keptCopy();
    const changed = vi.fn();
    const view = new ViewTakeOver({
      workDir,
      deviceId: "studio",
      authentication: () => ({ available: async () => true, confirm: async () => true }),
      started: () => {},
      changed,
      watch: missesEveryChange,
      lookMs: 10,
    });
    views.push(view);
    view.watchReach();
    // The work has not said yet: a cut window cannot tell, so it offers nothing.
    expect(view.offer("lost", true)).toBeUndefined();
    writeHomeReach(workDir, true);
    expect(view.offer("lost", true)).toBeUndefined();
    writeHomeReach(workDir, false);
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(view.offer("lost", true)?.ready).toBe(true);
    // A window that can control reads its own contact, as before.
    expect(view.offer("in-reach")).toBeUndefined();
  });
});

/**
 * Take over on a Windows PC that keeps a copy (INF-4260's plan, piece 11),
 * from the captain's answer: "With Windows Hello on that PC, or your Windows
 * password when Hello is off." The PC's own confirmation, with Windows'
 * calls stood in: no test asks the real Windows Hello or password.
 */
describe("the window's Take over on a Windows PC", () => {
  function windows(answers: { hello: number; verified: boolean; password: boolean }) {
    const asked: string[] = [];
    const authentication = createWindowsFreshAuthentication(
      {},
      {
        helloAvailability: async () => answers.hello,
        helloVerify: async (reason) => {
          asked.push(`hello: ${reason}`);
          return answers.verified ? 0 : 3;
        },
        passwordConfirm: async (reason) => {
          asked.push(`password: ${reason}`);
          return answers.password;
        },
      },
    );
    return { asked, authentication };
  }

  it("confirms with Windows Hello where it is set up, then asks the PC's work", async () => {
    const workDir = keptCopy();
    const { asked, authentication } = windows({
      hello: HELLO_AVAILABILITY.available,
      verified: true,
      password: false,
    });
    const view = new ViewTakeOver({
      workDir,
      deviceId: "pc",
      authentication: () => authentication,
      words: viewTakeOverWords("win32"),
      started: () => {},
      changed: () => {},
    });
    views.push(view);
    const click = view.takeOver("lost", "MacBook Pro");
    await vi.waitFor(() => expect(readTakeOverAsk(workDir)).not.toBeNull());
    expect(asked).toEqual([`hello: ${VIEW_TAKE_OVER_WORDS_WINDOWS.reason("MacBook Pro")}`]);
    view.dispose();
    await click;
  });

  it("asks the Windows password where Hello is off, and takes nothing over when it is not given", async () => {
    const workDir = keptCopy();
    const { asked, authentication } = windows({
      hello: HELLO_AVAILABILITY.notConfiguredForUser,
      verified: false,
      password: false,
    });
    const view = new ViewTakeOver({
      workDir,
      deviceId: "pc",
      authentication: () => authentication,
      words: viewTakeOverWords("win32"),
      started: () => {},
      changed: () => {},
    });
    views.push(view);
    await expect(view.takeOver("lost", "MacBook Pro")).resolves.toEqual({
      ok: false,
      text: VIEW_TAKE_OVER_WORDS_WINDOWS.notConfirmed,
    });
    expect(asked).toEqual([`password: ${VIEW_TAKE_OVER_WORDS_WINDOWS.reason("MacBook Pro")}`]);
    expect(readTakeOverAsk(workDir)).toBeNull();
  });

  it("says in the PC's own words that it cannot confirm, where it has no way to", async () => {
    const view = new ViewTakeOver({
      workDir: keptCopy(),
      deviceId: "pc",
      authentication: () => undefined,
      words: viewTakeOverWords("win32"),
      started: () => {},
      changed: () => {},
    });
    views.push(view);
    await expect(view.takeOver("lost", "MacBook Pro")).resolves.toEqual({
      ok: false,
      text: VIEW_TAKE_OVER_WORDS_WINDOWS.noConfirm,
    });
  });
});
