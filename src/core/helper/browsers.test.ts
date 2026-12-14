import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { browserRuleValues, type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { workRequests } from "@shared/work";
import { afterEach, describe, expect, it } from "vitest";
import { MAC_8GB, MAC_16GB } from "../../../tests/helpers/computerSizes";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage, flush } from "../../../tests/helpers/taskBrowserStandIn";
import { keptPagesIn } from "../browser/keptPages";
import type { BrowserSlotFree, PageUnanswered } from "../browser/taskBrowsers";
import { PlacedBrowsers } from "../placed/placedBrowsers";
import { ComputerBrowsers } from "./browsers";

const opened: ComputerBrowsers[] = [];

afterEach(() => {
  for (const browsers of opened.splice(0)) browsers.closeAll();
});

/** A computer's browsers as `startConversations` opens them; no page opens and no command runs here. */
async function computerBrowsers(folders: string, heldTasks: () => readonly string[]) {
  const dir = scratchDir("infinitary-computer-browsers-");
  const browsers = await ComputerBrowsers.open({
    host: {
      open: async () => {
        throw new Error("No page opens on this computer here.");
      },
    },
    // Never started: no command reaches this channel here.
    spawner: {
      spawn: () => {
        throw new Error("No command runs on this computer here.");
      },
    },
    binDir: join(dir, "bin"),
    version: "9.9.9-test",
    keysDir: join(dir, "task-channel"),
    evidenceDir: (task) => join(folders, task, "evidence"),
    taskFolder: (task) => join(folders, task),
    heldTasks,
    tell: async () => undefined,
    ask: async () => undefined,
    // An older home: it has no browser keys, so this computer's own policy alone holds.
    homeChanges: () => [],
    log: () => undefined,
  });
  opened.push(browsers);
  return browsers;
}

// #528's plan: a computer that runs work sizes its own browser limit, so an
// 8 GB one runs two and refuses the third in words.
describe("a work computer's own browser limit", () => {
  it("refuses an open past what its memory holds", async () => {
    const dir = scratchDir("infinitary-work-size-");
    const computer = await ComputerBrowsers.open({
      host: { open: async (input) => new FakePage(input) },
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(dir, "bin"),
      version: "9.9.9-test",
      keysDir: join(dir, "task-channel"),
      evidenceDir: (task) => join(dir, task, "evidence"),
      tell: async () => undefined,
      ask: async () => undefined,
      size: MAC_8GB,
      // An older home: it has no browser keys, so this computer's own policy alone holds.
      homeChanges: () => [],
      log: () => undefined,
    });
    opened.push(computer);
    for (const task of ["t1", "t2"]) {
      const answer = await computer.browsers
        .forTask(task)
        .navigate({ url: "https://example.com/" });
      expect(answer.text).toContain("Opened");
    }
    const third = await computer.browsers.forTask("t3").navigate({ url: "https://example.com/" });
    expect(third.text).toContain("Two task browsers are already open on this computer");
  });
});

// INF-5474's plan, piece 1: Try it opens a page again after the computer
// that runs its task restarts, so the home must hear that page then.
describe('a work computer after its restart (docs/task-browser.md, "After a restart")', () => {
  it("tells the home the page kept with a task it holds, though no browser spoke since the restart", async () => {
    const folders = scratchDir("infinitary-held-tasks-");
    // What the quit before the restart kept with the task.
    keptPagesIn((task) => join(folders, task)).write("t1", {
      fact: {
        state: "stopped",
        site: "localhost:5173",
        url: "http://localhost:5173/settings",
        stopped: "gone",
        quit: true,
        at: 1,
        session: "run-1",
        generation: 1,
      },
    });
    const browsers = await computerBrowsers(folders, () => ["t1", "t2"]);
    expect(await browsers.answer("inf:task-browser:facts", [])).toEqual({
      facts: [
        {
          task: "t1",
          fact: expect.objectContaining({
            state: "stopped",
            url: "http://localhost:5173/settings",
            quit: true,
          }),
          // A page this computer serves with no saved start: the home's emit_card says so.
          unstarted: true,
        },
      ],
    });
  });
});

// INF-5474's plan, piece 1, point 8: the kept page, the check and the wake
// live on the computer that runs the task, and reach the home. Here a real
// ComputerBrowsers answers a real PlacedBrowsers, with stand-in pages there.
describe('a work computer\'s kept page and outage, heard at the home (docs/task-browser.md, "On another computer")', () => {
  it("reopens the page after that computer restarts, and tells the home of the outage under one name", async () => {
    const folders = scratchDir("infinitary-work-computer-");
    const pages: FakePage[] = [];
    const told: { task: string; unanswered: PageUnanswered }[] = [];
    let computer: ComputerBrowsers | undefined;
    let inReach: ((contact: { contact: "in-reach"; deviceId: string }) => void) | undefined;
    const home = new PlacedBrowsers({
      devices: {
        ask: async (_device, channel, args) => computer?.answer(channel, args),
        onWorkDevice: (listener) => {
          inReach = listener as typeof inReach;
          return () => {};
        },
        version: () => ({
          contract: PROTOCOL_VERSION,
          takesWork: true,
          changes: ["page-unanswered"],
        }),
      },
      deviceOf: () => "work",
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      onUnanswered: (task, unanswered) => told.push({ task, unanswered }),
      log: () => {},
    });
    const start = async () => {
      const dir = scratchDir("infinitary-work-run-");
      computer = await ComputerBrowsers.open({
        host: {
          open: async (input) => {
            const page = new FakePage(input);
            pages.push(page);
            return page;
          },
        },
        spawner: {
          spawn: () => {
            throw new Error("No command runs on this computer here.");
          },
        },
        binDir: join(dir, "bin"),
        version: "9.9.9-test",
        keysDir: join(dir, "task-channel"),
        evidenceDir: (task) => join(folders, task, "evidence"),
        taskFolder: (task) => join(folders, task),
        heldTasks: () => ["t1"],
        // What reaches the home: each fact as it changes, and each event once.
        tell: async (channel, args) => {
          if (channel !== "inf:work:browser") return;
          const [{ task, fact }] = args as [{ task: string; fact: TaskBrowserFact | null }];
          home.heardFact("work", task, fact);
        },
        ask: async (channel, args) => {
          if (channel !== "inf:work:browser-event") return;
          const [{ task, event }] = args as [
            { task: string; event: Parameters<PlacedBrowsers["heardEvent"]>[2] },
          ];
          home.heardEvent("work", task, event);
        },
        homeChanges: () => ["page-unanswered"],
        log: () => {},
      });
      opened.push(computer);
      return computer;
    };
    // The task's build answers on this computer while its crewmate opens the page.
    const site = createServer((_request, response) => response.end("<title>Build</title>"));
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/settings`;
    const first = await start();
    await first.browsers.forTask("t1").navigate({ url });
    // That computer quits for an update, and the build goes with it.
    first.closeAll();
    await new Promise<void>((resolve) => site.close(() => resolve()));
    await start();
    inReach?.({ contact: "in-reach", deviceId: "work" });
    await flush();
    expect(home.fact("t1")).toMatchObject({ state: "stopped", url, quit: true });
    // The captain's Try it: the reopen order reaches that computer and opens the page there.
    expect(await home.reopen("t1")).toEqual({ ok: true });
    expect(pages.at(-1)?.effects).toContain(`load ${url}`);
    for (let i = 0; i < 20 && told.length === 0; i += 1) await flush();
    expect(told).toEqual([
      { task: "t1", unanswered: expect.objectContaining({ url, once: expect.any(String) }) },
    ]);
    expect(home.fact("t1")).toMatchObject({ state: "open", unanswered: true });
    // The captain looks again while it is still down: the same outage, the same name.
    const unwatch = home.watch("t1", () => undefined);
    for (let i = 0; i < 20 && told.length < 2; i += 1) await flush();
    unwatch();
    // A second check ran and reached the home, still under the outage's one name.
    expect(told).toHaveLength(2);
    expect(new Set(told.map((entry) => entry.unanswered.once)).size).toBe(1);
  });
});

// INF-7971: a crewmate refused at the four-browser limit on a computer that
// runs work is told its browser "opens once one of them closes", so a stop
// there wakes it from the home, which alone reaches the crewmate's lane.
describe('a work computer\'s browser stop, heard at the home (docs/task-browser.md, "What a crewmate has")', () => {
  async function refusedThere(homeChanges: string[], taskNowOn = "work") {
    const folders = scratchDir("infinitary-work-limit-");
    const dir = scratchDir("infinitary-work-limit-run-");
    const woken: { task: string; free: BrowserSlotFree }[] = [];
    const sent: string[] = [];
    const home = new PlacedBrowsers({
      devices: {
        ask: async () => undefined,
        onWorkDevice: () => () => {},
        version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: homeChanges }),
      },
      deviceOf: () => taskNowOn,
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      onSlotFree: (task, free) => woken.push({ task, free }),
      log: () => {},
    });
    const computer = await ComputerBrowsers.open({
      host: { open: async (input) => new FakePage(input) },
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(dir, "bin"),
      version: "9.9.9-test",
      keysDir: join(dir, "task-channel"),
      evidenceDir: (task) => join(folders, task, "evidence"),
      taskFolder: (task) => join(folders, task),
      heldTasks: () => ["t1", "t2", "t3", "t4", "t5"],
      tell: async () => undefined,
      ask: async (channel, args) => {
        if (channel !== "inf:work:browser-event") return;
        // What the home's request schema takes from the wire, never the sender's own object.
        const [{ task, event }] = workRequests["inf:work:browser-event"].request.parse(args);
        sent.push(event.kind);
        home.heardEvent("work", task, event);
      },
      homeChanges: () => homeChanges,
      size: MAC_16GB,
      log: () => {},
    });
    opened.push(computer);
    for (const task of ["t1", "t2", "t3", "t4"]) {
      await computer.browsers.forTask(task).navigate({ url: "https://example.com/" });
    }
    const refused = await computer.browsers.forTask("t5").navigate({ url: "https://example.com/" });
    expect(refused.text).toContain("Four task browsers are already open");
    return { computer, woken, sent };
  }

  it("wakes the refused task's crewmate once, from a home that hears it", async () => {
    const { computer, woken } = await refusedThere(["browser-slot-free"]);
    await computer.browsers.forTask("t1").close();
    for (let i = 0; i < 20 && woken.length === 0; i += 1) await flush();
    expect(woken).toEqual([
      { task: "t5", free: { once: expect.stringMatching(/^browser-slot-free:.+:t1:1$/) } },
    ]);
  });

  it("tells an older home nothing, as before", async () => {
    const { computer, woken, sent } = await refusedThere([]);
    await computer.browsers.forTask("t1").close();
    for (let i = 0; i < 20; i += 1) await flush();
    expect(sent).not.toContain("slot-free");
    expect(woken).toEqual([]);
  });

  it("wakes nobody for a task that has since moved to another computer", async () => {
    const { computer, woken, sent } = await refusedThere(["browser-slot-free"], "other");
    await computer.browsers.forTask("t1").close();
    for (let i = 0; i < 20 && !sent.includes("slot-free"); i += 1) await flush();
    expect(sent).toContain("slot-free");
    expect(woken).toEqual([]);
  });
});

// INF-10824's review, F1: docs/managed-policy.md says a home's policy reaches
// work it sends to other computers, so its disableBuiltInBrowserEngine pins
// that computer's task browsers to an installed Chrome or Edge too. F9, the
// captain's answer: while the home is out of reach its last answer, saved on
// that computer, stands, and only a home that never answered counts as on.
describe("a work computer's browser under the home's policy key (docs/task-browser.md, \"Under the organization's policy\")", () => {
  /** What the home says, changed between opens; null changes is a computer that has not heard them since its start. */
  type Home = { changes: string[] | null; key: boolean; answers: boolean };

  /** A computer that runs work beside its home; each `open` opens one task's browser there and returns what the host was asked. */
  async function computerThere(
    home: Home,
    ownKey = false,
    homeKeyFile?: string,
    homeDevice = "grant-1",
  ) {
    const folders = scratchDir("infinitary-work-engine-");
    const dir = scratchDir("infinitary-work-engine-run-");
    const placed = new PlacedBrowsers({
      devices: {
        ask: async () => undefined,
        onWorkDevice: () => () => {},
        version: () => undefined,
      },
      deviceOf: () => "work",
      nameOf: () => "Work computer",
      installedOnly: () => home.key,
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      log: () => {},
    });
    const asked: (true | undefined)[] = [];
    const computer = await ComputerBrowsers.open({
      host: {
        open: async (input) => {
          asked.push(input.installedOnly);
          return new FakePage(input);
        },
      },
      installedOnly: async () => ownKey,
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(dir, "bin"),
      version: "9.9.9-test",
      keysDir: join(dir, "task-channel"),
      evidenceDir: (task) => join(folders, task, "evidence"),
      taskFolder: (task) => join(folders, task),
      heldTasks: () => ["t1", "t2", "t3", "t4"],
      tell: async (channel, args) => {
        if (channel !== "inf:work:browser-policy") return { sites: [] };
        // HomeLink.invoke refuses at once while the home is out of reach.
        if (!home.answers) throw new Error("The home is out of reach.");
        workRequests["inf:work:browser-policy"].request.parse(args);
        return { installedOnly: placed.installedOnly() };
      },
      ask: async () => undefined,
      homeChanges: () => home.changes,
      homeKeyFile: homeKeyFile ?? join(dir, "home-browser-engine.json"),
      homeDevice,
      log: () => {},
    });
    opened.push(computer);
    let next = 0;
    return {
      open: async () => {
        const task = `t${++next}`;
        await computer.browsers.forTask(task).navigate({ url: "https://example.com/" });
        await computer.browsers.forTask(task).close();
        return asked.at(-1);
      },
      /** What a crewmate reads on opening a page, with no engine asked when it is refused. */
      go: async () =>
        (await computer.browsers.forTask("t9").navigate({ url: "https://example.com/" })).text,
    };
  }
  const NEWER = ["managed-browser-engine"];

  it("opens only in an installed browser when the home's key is on", async () => {
    const there = await computerThere({ changes: NEWER, key: true, answers: true });
    expect(await there.open()).toBe(true);
  });

  it("opens only in an installed browser when its own key is on, whatever the home says", async () => {
    const there = await computerThere({ changes: NEWER, key: false, answers: true }, true);
    expect(await there.open()).toBe(true);
  });

  it("keeps the built-in engine when neither key is on", async () => {
    const there = await computerThere({ changes: NEWER, key: false, answers: true });
    expect(await there.open()).toBeUndefined();
  });

  it("counts a home that never answered as the key on", async () => {
    const there = await computerThere({ changes: NEWER, key: false, answers: false });
    expect(await there.open()).toBe(true);
  });

  it("keeps the home's last answer while the home is out of reach", async () => {
    const home: Home = { changes: NEWER, key: false, answers: true };
    const there = await computerThere(home);
    expect(await there.open()).toBeUndefined();
    home.answers = false;
    expect(await there.open()).toBeUndefined();
    home.answers = true;
    home.key = true;
    expect(await there.open()).toBe(true);
    home.answers = false;
    home.key = false;
    expect(await there.open()).toBe(true);
  });

  it("keeps the home's last answer across a restart before the home is heard again", async () => {
    const file = join(scratchDir("infinitary-work-engine-kept-"), "home-browser-engine.json");
    const before = await computerThere({ changes: NEWER, key: false, answers: true }, false, file);
    expect(await before.open()).toBeUndefined();
    const after = await computerThere({ changes: null, key: true, answers: false }, false, file);
    expect(await after.open()).toBeUndefined();
  });

  it("keeps an older home's lack of the key across a restart before it is heard again", async () => {
    const file = join(scratchDir("infinitary-work-engine-kept-"), "home-browser-engine.json");
    const before = await computerThere({ changes: [], key: true, answers: true }, false, file);
    expect(await before.open()).toBeUndefined();
    const after = await computerThere({ changes: null, key: true, answers: false }, false, file);
    expect(await after.open()).toBeUndefined();
  });

  it("counts another home's saved answer as never heard after the computer joins a new home", async () => {
    const file = join(scratchDir("infinitary-work-engine-kept-"), "home-browser-engine.json");
    const before = await computerThere(
      { changes: NEWER, key: false, answers: true },
      false,
      file,
      "grant-1",
    );
    expect(await before.open()).toBeUndefined();
    const after = await computerThere(
      { changes: null, key: false, answers: false },
      false,
      file,
      "grant-2",
    );
    // A home never heard keeps every page from opening (docs/managed-policy.md,
    // "The crew's browser"), which holds more than its engine key alone.
    expect(await after.go()).toContain("Your organization");
  });

  it("asks an older home nothing, since it has no such key", async () => {
    const there = await computerThere({ changes: [], key: true, answers: true });
    expect(await there.open()).toBeUndefined();
  });
});

// The approved plan's part "browser-native rules", and the captain's answer
// to its review: a browser on a computer that runs work follows the
// strictest of that computer's own browser rules and its home's.
describe("a work computer's browser under its own and its home's browser rules (docs/managed-policy.md, \"The crew's browser\")", () => {
  /** What the home says; null changes is a computer that has not heard them since its start. */
  type Home = {
    changes: string[] | null;
    effective: EffectivePolicy;
    answers: boolean;
  };
  const RULES = ["managed-browser-engine", "home-browser-rules"];

  async function computerThere(home: Home, own: EffectivePolicy, homeKeyFile?: string) {
    const dir = scratchDir("infinitary-work-rules-");
    const placed = new PlacedBrowsers({
      devices: {
        ask: async () => undefined,
        onWorkDevice: () => () => {},
        version: () => undefined,
      },
      deviceOf: () => "work",
      nameOf: () => "Work computer",
      installedOnly: () => false,
      browserRules: () => browserRuleValues(home.effective),
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      log: () => {},
    });
    const computer = await ComputerBrowsers.open({
      host: { open: async (input) => new FakePage(input) },
      policy: {
        current: () => ({ sources: [], effective: own }) as never,
        subscribe: () => () => {},
      },
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(dir, "bin"),
      version: "9.9.9-test",
      keysDir: join(dir, "task-channel"),
      evidenceDir: (task) => join(dir, task, "evidence"),
      tell: async (channel, args) => {
        if (channel !== "inf:work:browser-policy") return { sites: [] };
        if (!home.answers) throw new Error("The home is out of reach.");
        workRequests["inf:work:browser-policy"].request.parse(args);
        // What the home's answer carries: its engine key, and its browser keys once it lists them.
        return {
          installedOnly: placed.installedOnly(),
          ...(home.changes?.includes("home-browser-rules") ? { rules: placed.browserRules() } : {}),
        };
      },
      ask: async () => undefined,
      homeChanges: () => home.changes,
      homeKeyFile: homeKeyFile ?? join(dir, "home-browser-engine.json"),
      homeDevice: "grant-1",
      log: () => undefined,
    });
    opened.push(computer);
    const browser = computer.browsers.forTask("t1");
    return {
      computer,
      go: async (url: string) => (await browser.navigate({ url })).text,
    };
  }

  it("refuses what its own policy blocks", async () => {
    const there = await computerThere(
      { changes: RULES, effective: NO_POLICY, answers: true },
      { ...NO_POLICY, browserBlockedUrls: ["example.com/admin"] },
    );
    expect(await there.go("https://example.com/admin")).toContain(
      "Your organization blocks example.com/admin",
    );
    expect(await there.go("https://example.com/docs")).toContain("Opened");
  });

  it("refuses what its home's policy blocks, and what its own blocks, together", async () => {
    const there = await computerThere(
      {
        changes: RULES,
        effective: { ...NO_POLICY, browserBlockedUrls: ["example.com/billing"] },
        answers: true,
      },
      { ...NO_POLICY, browserBlockedUrls: ["example.com/admin"] },
    );
    expect(await there.go("https://example.com/docs")).toContain("Opened");
    expect(await there.go("https://example.com/billing")).toContain(
      "Your organization blocks example.com/billing",
    );
    expect(await there.go("https://example.com/admin")).toContain(
      "Your organization blocks example.com/admin",
    );
  });

  it("narrows to the addresses both its own and its home's allowed lists name", async () => {
    const there = await computerThere(
      {
        changes: RULES,
        effective: { ...NO_POLICY, browserAllowedUrls: ["example.com", "example.org"] },
        answers: true,
      },
      { ...NO_POLICY, browserAllowedUrls: ["example.com", "example.net"] },
    );
    expect(await there.go("https://example.com/")).toContain("Opened");
    expect(await there.go("https://example.org/")).toContain("Your organization");
    expect(await there.go("https://example.net/")).toContain("Your organization");
  });

  it("follows its own policy alone under an older home, which has no browser keys", async () => {
    const there = await computerThere(
      {
        changes: ["managed-browser-engine"],
        effective: { ...NO_POLICY, browserBlockedUrls: ["example.com/billing"] },
        answers: true,
      },
      NO_POLICY,
    );
    expect(await there.go("https://example.com/billing")).toContain("Opened");
  });

  it("refuses every address while a home that has the keys never answered", async () => {
    const there = await computerThere(
      { changes: RULES, effective: NO_POLICY, answers: false },
      NO_POLICY,
    );
    expect(await there.go("https://example.com/docs")).toContain("Your organization");
  });

  it("keeps the home's last answer across a restart before the home is heard again", async () => {
    const file = join(scratchDir("infinitary-work-rules-kept-"), "home-browser-engine.json");
    const blocking = { ...NO_POLICY, browserBlockedUrls: ["example.com/billing"] };
    const before = await computerThere(
      { changes: RULES, effective: blocking, answers: true },
      NO_POLICY,
      file,
    );
    expect(await before.go("https://example.com/billing")).toContain("Your organization");
    const after = await computerThere(
      { changes: null, effective: NO_POLICY, answers: false },
      NO_POLICY,
      file,
    );
    expect(await after.go("https://example.com/billing")).toContain("Your organization");
    expect(await after.go("https://example.com/docs")).toContain("Opened");
  });

  it("holds a rule the home adds while a browser is open once the home says its policy changed", async () => {
    const home: Home = { changes: RULES, effective: NO_POLICY, answers: true };
    const there = await computerThere(home, NO_POLICY);
    expect(await there.go("https://example.com/")).toContain("Opened");
    expect(there.computer.browsers.fact("t1")).toMatchObject({ state: "open" });
    expect(there.computer.browsers.fact("t1")).not.toHaveProperty("httpLocked");
    home.effective = { ...NO_POLICY, disableBrowserHttpOverride: true };
    // Read off the open browser, with no new open that would ask the home on its own.
    await there.computer.answer("inf:task-browser:policy", [{ disabled: false }]);
    await flush();
    expect(there.computer.browsers.fact("t1")).toMatchObject({ state: "open", httpLocked: true });
  });
});
