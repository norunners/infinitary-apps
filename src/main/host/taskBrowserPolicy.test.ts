import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { TaskBrowsers } from "@core/browser/taskBrowsers";
import { ComputerBrowsers } from "@core/helper/browsers";
import type { HostBrowserOpen } from "@core/host";
import { createManagedPolicy } from "@core/policy/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage } from "../../../tests/helpers/taskBrowserStandIn";
import { openInEngine } from "./engineChoice";

const site = "http://localhost:5173/";
const disabledWords =
  "Your organization disabled task browsers with the disableBrowser policy. Integrations, files, stops and Secrets remain available where granted. Links the captain clicks and their sign-ins still open in the default browser.";

const engines = ["built-in", "chrome", "edge"] as const;

describe("the enterprise controls plan: neither task computer can loosen disableBrowser", () => {
  it("allows a task page only when both policies allow it, regardless of engine", async () => {
    for (const engine of engines) {
      for (const home of [false, true]) {
        for (const worker of [false, true]) {
          const installed = vi.fn(async (input: HostBrowserOpen) => new FakePage(input));
          const builtIn = vi.fn(async (input: HostBrowserOpen) => new FakePage(input));
          const dir = scratchDir("infinitary-policy-browser-");
          const policyFile = join(dir, "managed-policy.json");
          const policy = await createManagedPolicy({ standIns: { policyDir: dir } });
          const computer = await ComputerBrowsers.open({
            host: {
              open: (input) =>
                openInEngine(input, {
                  installed: engine === "built-in" ? [] : [{ kind: engine, open: installed }],
                  builtIn,
                  declined: () => undefined,
                  log: () => undefined,
                }),
            },
            policy,
            version: "9.9.9-test",
            binDir: join(dir, "bin"),
            keysDir: join(dir, "keys"),
            evidenceDir: () => dir,
            spawner: {
              spawn: () => {
                throw new Error("This check starts no program.");
              },
            },
            // A current home whose own policy leaves the built-in engine on (docs/managed-policy.md).
            tell: async (channel) =>
              channel === "inf:work:private-sites"
                ? { sites: [] }
                : channel === "inf:work:browser-policy"
                  ? { installedOnly: false }
                  : undefined,
            homeChanges: () => ["managed-browser-engine"],
            ask: async () => undefined,
            log: () => {},
          });
          try {
            const command = computer.grant("task", { browser: true }).browser;
            expect(command).toBeDefined();
            writeFileSync(policyFile, JSON.stringify({ disableBrowser: worker }));
            await policy.refresh();
            expect(await computer.answer("inf:task-browser:policy", [{ disabled: home }])).toEqual({
              ok: true,
            });
            const result = await command?.navigate({ url: site });
            if (home || worker) {
              expect(result).toEqual({ text: disabledWords, refused: "refused" });
              expect(installed).not.toHaveBeenCalled();
              expect(builtIn).not.toHaveBeenCalled();
              writeFileSync(policyFile, '{"disableBrowser":false}');
              await policy.refresh();
              await computer.answer("inf:task-browser:policy", [{ disabled: false }]);
              await command?.navigate({ url: site });
            }
            const [expected, other] =
              engine === "built-in" ? [builtIn, installed] : [installed, builtIn];
            expect(expected).toHaveBeenCalledOnce();
            expect(other).not.toHaveBeenCalled();
            expect(await computer.answer("inf:task-browser:facts", [])).toMatchObject({
              facts: [{ task: "task", fact: { state: "open", url: site } }],
            });
          } finally {
            computer.closeAll();
            policy.stop();
          }
        }
      }
    }
  });

  it("discards an engine launch that straddles a policy change, even if policy is cleared again", async () => {
    const requested = deferred<HostBrowserOpen>();
    const opened = deferred<FakePage>();
    let disabled = false;
    const browsers = new TaskBrowsers({
      host: {
        open: (input) => {
          requested.resolve(input);
          return opened.promise;
        },
      },
      disabled: () => disabled,
      evidenceDir: () => scratchDir("infinitary-policy-browser-"),
    });
    try {
      const navigation = browsers.forTask("task").navigate({ url: site });
      const page = new FakePage(await requested.promise);
      disabled = true;
      browsers.policyChanged();
      disabled = false;
      browsers.policyChanged();
      opened.resolve(page);
      await navigation;
      expect(page.closed).toBe(true);
      expect(page.effects).not.toContain(`load ${site}`);
      expect(browsers.fact("task")).toBeUndefined();
    } finally {
      browsers.closeAll();
    }
  });

  it("closes the held browser, returns control once and refuses a previously granted command", async () => {
    let disabled = false;
    let page: FakePage | undefined;
    const returned = vi.fn();
    const browsers = new TaskBrowsers({
      host: { open: async (input) => (page = new FakePage(input)) },
      disabled: () => disabled,
      evidenceDir: () => scratchDir("infinitary-policy-browser-"),
      onReturned: returned,
    });
    try {
      const command = browsers.forTask("task");
      await command.navigate({ url: site });
      expect(await browsers.takeControl("task")).toEqual({ ok: true });
      disabled = true;
      browsers.policyChanged();
      expect(page?.closed).toBe(true);
      expect(browsers.fact("task")).toBeUndefined();
      expect(browsers.withCaptain("task")).toBe(false);
      expect(returned).toHaveBeenCalledExactlyOnceWith(
        "task",
        expect.objectContaining({
          site: "localhost:5173",
          cancelled: expect.objectContaining({ generation: 1 }),
        }),
      );
      expect(await command.pages()).toEqual({ text: disabledWords, refused: "refused" });
    } finally {
      browsers.closeAll();
    }
  });
});

it("the enterprise controls plan closes a project server that finishes after policy revoked its page", async () => {
  const dir = scratchDir("infinitary-policy-project-");
  const serving = deferred<void>();
  const ready = deferred<{ origin: string; folder: string; close: () => void }>();
  let disabled = false;
  const browsers = new TaskBrowsers({
    host: { open: async (input) => new FakePage(input) },
    disabled: () => disabled,
    evidenceDir: () => dir,
    serve: () => {
      serving.resolve();
      return ready.promise;
    },
  });
  try {
    await browsers.forTask("website-review").navigate({ url: site });
    const open = browsers.openPage("website-review", { folder: dir, path: "index.html" });
    await serving.promise;
    disabled = true;
    browsers.policyChanged();
    const close = vi.fn();
    ready.resolve({ origin: "http://127.0.0.1:5174", folder: dir, close });
    expect(await open).toEqual({
      ok: false,
      text: "Off. The crew opens no web page in a browser of its own.",
    });
    expect(close).toHaveBeenCalledOnce();
  } finally {
    browsers.closeAll();
  }
});

it("the enterprise controls plan cannot publish a reopen after its task closes", async () => {
  const requested = deferred<HostBrowserOpen>();
  const opened = deferred<FakePage>();
  let reopening = false;
  const browsers = new TaskBrowsers({
    host: {
      open: async (input) => {
        if (!reopening) return new FakePage(input);
        requested.resolve(input);
        return opened.promise;
      },
    },
    evidenceDir: () => scratchDir("infinitary-policy-reopen-"),
  });
  try {
    await browsers.forTask("website-review").navigate({ url: site });
    expect(browsers.stopByCaptain("website-review")).toEqual({ ok: true });
    reopening = true;
    const reopen = browsers.reopen("website-review");
    const page = new FakePage(await requested.promise);
    browsers.closeTask("website-review");
    opened.resolve(page);
    expect(await reopen).toEqual({ ok: false, text: "This task has no browser to open again." });
    expect(page.closed).toBe(true);
    expect(page.effects).not.toContain(`load ${site}`);
    expect(browsers.fact("website-review")).toMatchObject({
      state: "stopped",
      stopped: "task-closed",
    });
  } finally {
    browsers.closeAll();
  }
});
