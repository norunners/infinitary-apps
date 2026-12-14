import { existsSync } from "node:fs";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { policyOf } from "@shared/managedPolicy";
import { browserOrders } from "@shared/workBrowsers";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage } from "../../../tests/helpers/taskBrowserStandIn";
import { AXI_KEY_ENV } from "../axi/channel";
import { DeviceOutOfReachError, type WorkDeviceContact } from "../connection/connection";
import { ComputerBrowsers } from "../helper/browsers";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { SaidPolicies } from "../policy/computerPolicies";
import { NotOpenThere } from "./crewMachines";
import { PlacedBrowsers } from "./placedBrowsers";
import { PlacedLedger } from "./placedLedger";
import { openWithBrowserPolicy, readyPlacedPrompt } from "./placedSpecs";

it("the enterprise controls plan revokes a legacy shell even when its task has not reported a page", async () => {
  const dir = scratchDir("infinitary-legacy-browser-policy-");
  const worker = await ComputerBrowsers.open({
    host: { open: async (input) => new FakePage(input) },
    spawner: {
      spawn: () => {
        throw new Error("This check starts no program.");
      },
    },
    version: "9.9.9-test",
    binDir: join(dir, "bin"),
    keysDir: join(dir, "keys"),
    evidenceDir: () => dir,
    tell: async () => undefined,
    ask: async () => undefined,
    // The home below lists no changes: it has no browser keys, so this computer's own policy alone holds.
    homeChanges: () => [],
    log: () => {},
  });
  try {
    const task = "website-review";
    const shell = worker.grant(task, { browser: true }).shell;
    expect(existsSync(shell.env[AXI_KEY_ENV] ?? "")).toBe(true);
    const revoked = deferred<void>();
    const orders: string[] = [];
    let disabled = false;
    let connected = false;
    let failedInReach = false;
    let hear: ((contact: WorkDeviceContact) => void) | undefined;
    const retrying = deferred<void>();
    const cancelled = deferred<void>();
    const onReturned = vi.fn(() => cancelled.resolve());
    const home = new PlacedBrowsers({
      devices: {
        version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: [] }),
        ask: async (_device, channel, args) => {
          if (!connected) throw new DeviceOutOfReachError();
          if (channel === "inf:task-browser:close" && !failedInReach) {
            failedInReach = true;
            throw new Error("The first close acknowledgment was lost.");
          }
          orders.push(channel);
          const result = await worker.answer(channel, args);
          if (channel === "inf:task-browser:stop") revoked.resolve();
          return result;
        },
        onWorkDevice: (listen) => {
          hear = listen;
          return () => {
            hear = undefined;
          };
        },
      },
      computerDisabled: () => disabled,
      activeTasks: () => [task],
      computers: () => ["work-computer"],
      deviceOf: () => "work-computer",
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned,
      log: () => retrying.resolve(),
    });
    disabled = true;
    home.policyChanged("work-computer");
    expect(existsSync(shell.env[AXI_KEY_ENV] ?? "")).toBe(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      connected = true;
      hear?.({ deviceId: "work-computer", contact: "in-reach" });
      await retrying.promise;
      expect(existsSync(shell.env[AXI_KEY_ENV] ?? "")).toBe(true);
      await vi.advanceTimersToNextTimerAsync();
      await revoked.promise;
      expect(existsSync(shell.env[AXI_KEY_ENV] ?? "")).toBe(false);
      expect(
        orders.filter((channel) => channel.endsWith(":close") || channel.endsWith(":stop")),
      ).toEqual(["inf:task-browser:close", "inf:task-browser:stop"]);

      const late = worker.grant(task, { browser: true });
      expect(existsSync(late.shell.env[AXI_KEY_ENV] ?? "")).toBe(true);
      await late.browser?.navigate({ url: "http://localhost:5173/" });
      expect(await worker.answer("inf:task-browser:take", [{ task }])).toEqual({ ok: true });
      const facts = browserOrders["inf:task-browser:facts"].response.parse(
        await worker.answer("inf:task-browser:facts", []),
      ).facts;
      const held = facts.find((entry) => entry.task === task)?.fact;
      expect(held).toMatchObject({ state: "open", control: "captain" });
      if (held?.state !== "open") throw new Error("The worker did not hold its task browser.");
      hear?.({ deviceId: "work-computer", contact: "gone" });
      hear?.({ deviceId: "work-computer", contact: "in-reach" });
      await cancelled.promise;
      expect(existsSync(late.shell.env[AXI_KEY_ENV] ?? "")).toBe(false);
      expect(onReturned).toHaveBeenCalledExactlyOnceWith(
        task,
        expect.objectContaining({
          site: "localhost:5173",
          cancelled: { session: held.session, generation: held.generation },
        }),
      );
      expect(home.legacyRefreshRequired("work-computer", task)).toBeUndefined();
      disabled = false;
      await expect(home.beforeWork("work-computer", task)).resolves.toBeUndefined();
      expect(home.legacyRefreshRequired("work-computer", task)).toBeTypeOf("string");
    } finally {
      home.dispose();
      vi.useRealTimers();
    }
  } finally {
    worker.closeAll();
  }
});

it("holds a new legacy browser grant until a report without discarding the current browserless shell", async () => {
  const task = "website-review";
  const device = "work-computer";
  const said = new SaidPolicies();
  const orders: string[] = [];
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  const home = new PlacedBrowsers({
    devices: {
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: ["managed-policy"] }),
      ask: async (_device, channel) => {
        orders.push(channel);
        return channel === "inf:task-browser:facts" ? { facts: [] } : { ok: true };
      },
      onWorkDevice: (listen) => {
        contact = listen;
        return () => {};
      },
    },
    computerDisabled: () => said.of(device)?.effective.disableBrowser,
    browserPolicyReported: () => said.reportedInContact(device),
    activeTasks: () => [task],
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
  });
  const stop = said.subscribe((id) => home.policyChanged(id));
  const restrictive = policyOf([
    {
      kind: "file",
      state: "read",
      location: "/etc/infinitary/managed-policy.json",
      values: { disableBrowser: true, disableRemoteAccess: true },
      unknownKeys: [],
      unknownValues: [],
    },
  ]);
  try {
    contact?.({ deviceId: device, contact: "in-reach" });
    const granted = vi.fn();
    const pending = home.beforeWork(device, task, false, true).then(granted);
    await home.beforeWork(device, task, true);
    await home.afterOpen(device, task, true);
    await home.beforeWork(device, task);
    expect(granted).not.toHaveBeenCalled();
    expect(orders).toEqual(["inf:task-browser:facts"]);

    said.heard(device, restrictive);
    await expect(pending).rejects.toThrow("disableBrowser");
    await expect(home.beforeWork(device, task, false, true)).rejects.toThrow("disableBrowser");
    await expect(home.beforeWork(device, task)).resolves.toBeUndefined();
    expect(orders).toEqual(["inf:task-browser:facts"]);
    contact?.({ deviceId: device, contact: "gone" });
    said.disconnected(device);
    expect(said.of(device)).toEqual(restrictive);
    expect(said.reportedInContact(device)).toBe(false);
    contact?.({ deviceId: device, contact: "in-reach" });
    said.heard(device, restrictive);
    expect(said.reportedInContact(device)).toBe(true);
    said.heard(device, policyOf([]));
    await home.beforeWork(device, task, false, true);
    home.openingBrowser(task);
    said.heard(device, restrictive);
    await home.afterOpen(device, task);
    await expect(home.beforeWork(device, task)).rejects.toThrow("disableBrowser");
    expect(orders).toContain("inf:task-browser:close");
  } finally {
    stop();
    home.dispose();
  }
});

it("keeps a possibly revoked legacy key across restart when the close reply is lost", async () => {
  const dir = scratchDir("infinitary-browser-revocation-");
  const device = "work-computer";
  const task = "website-review";
  const cancelled = vi.fn();
  let disabled = true;
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  const options = {
    devices: {
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: [] }),
      ask: async (_id: string, channel: string) => {
        if (channel === "inf:task-browser:facts") return { facts: [] };
        throw new Error("The worker closed the browser, but its reply was lost.");
      },
      onWorkDevice: (listen: (event: WorkDeviceContact) => void) => {
        contact = listen;
        return () => {};
      },
    },
    legacyGrant: () => new PlacedLedger(dir),
    cancelSavedHandoffs: cancelled,
    activeTasks: () => [task],
    homeDisabled: () => disabled,
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
    log: () => {},
  };
  const before = new PlacedBrowsers(options);
  await before.afterOpen(device, task);
  before.dispose();
  disabled = false;
  const after = new PlacedBrowsers(options);
  try {
    const revocation = after.legacyRefreshRequired(device, task);
    expect(revocation).toBeTypeOf("string");
    if (!revocation) throw new Error("The legacy key was not marked for replacement.");
    expect(cancelled).not.toHaveBeenCalled();
    contact?.({ deviceId: device, contact: "in-reach" });
    await after.beforeWork(device, task);
    expect(cancelled).toHaveBeenCalledExactlyOnceWith(task, undefined);
    after.legacyRefreshed(device, task, revocation);
    expect(new PlacedLedger(dir).browserRevocation()).toBeUndefined();
  } finally {
    after.dispose();
  }
});

it("does not release placed work on a previous acknowledgement of the same setting", async () => {
  const device = "work-computer";
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  const lost = deferred<void>();
  let sent = 0;
  const browsers = new PlacedBrowsers({
    devices: {
      version: () => ({
        contract: PROTOCOL_VERSION,
        takesWork: true,
        changes: ["task-browser-policy"],
      }),
      ask: async (_id, channel) => {
        if (channel === "inf:task-browser:facts") return { facts: [] };
        if (++sent === 2) throw new Error("The repeated policy acknowledgement was lost.");
        return { ok: true };
      },
      onWorkDevice: (listen) => {
        contact = listen;
        return () => {};
      },
    },
    computers: () => [device],
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
    log: () => lost.resolve(),
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    contact?.({ deviceId: device, contact: "in-reach" });
    await browsers.beforeWork(device);
    browsers.policyChanged();
    await lost.promise;
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toBe(2);
    const released = vi.fn();
    const pending = browsers.beforeWork(device).then(released);
    await vi.advanceTimersByTimeAsync(0);
    expect(released).not.toHaveBeenCalled();
    await vi.advanceTimersToNextTimerAsync();
    await pending;
    expect(sent).toBe(3);
  } finally {
    browsers.dispose();
    vi.useRealTimers();
  }
});

it("waits to reopen a placed page and refreshes private sites when a permissive report arrives", async () => {
  const device = "work-computer";
  const task = "website-review";
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  let report = false;
  let sites = ["files.example.com"];
  const orders: Array<{ channel: string; args: unknown }> = [];
  const browsers = new PlacedBrowsers({
    devices: {
      version: () => ({
        contract: PROTOCOL_VERSION,
        takesWork: true,
        changes: ["managed-policy", "kept-sign-ins"],
      }),
      ask: async (_id, channel, args) => {
        orders.push({ channel, args });
        if (channel === "inf:task-browser:facts")
          return {
            facts: [
              {
                task,
                fact: {
                  state: "open",
                  session: "worker-run",
                  generation: 1,
                  site: "files.example.com",
                  url: "https://files.example.com/",
                  title: "Shared files",
                  since: 10,
                },
              },
            ],
          };
        return { ok: true };
      },
      onWorkDevice: (listen) => {
        contact = listen;
        return () => {};
      },
    },
    browserPolicyReported: () => report,
    privateSites: { list: () => sites },
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
  });
  try {
    contact?.({ deviceId: device, contact: "in-reach" });
    const reopen = browsers.reopen(task);
    await expect.poll(() => browsers.fact(task)?.state).toBe("open");
    expect(orders.map(({ channel }) => channel)).toEqual(["inf:task-browser:facts"]);
    const handle = { session: "worker-run", generation: 1 };
    const take = browsers.takeControl(task, handle);
    const back = browsers.returnControl(task, handle, { site: "example.com", automatic: true });
    await expect(browsers.stopByCaptain(task)).resolves.toEqual({ ok: true });
    expect(orders.map(({ channel }) => channel)).toEqual([
      "inf:task-browser:facts",
      "inf:task-browser:stop",
    ]);
    sites = [];
    report = true;
    browsers.policyChanged(device);
    await expect(reopen).resolves.toEqual({ ok: true });
    expect(orders.slice(1)).toContainEqual({
      channel: "inf:task-browser:private-sites",
      args: [{ sites: [] }],
    });
    await expect(take).resolves.toEqual({ ok: true });
    await expect(back).resolves.toEqual({ ok: true });
    expect(orders).toContainEqual({
      channel: "inf:task-browser:return",
      args: [{ task, handle, rule: { site: "example.com", automatic: true } }],
    });
  } finally {
    browsers.dispose();
  }
});

it("keeps an accepted browserless shell through keyless reattach and home restart", async () => {
  const dir = scratchDir("infinitary-browserless-resume-");
  const device = "work-computer";
  const task = "footer-review";
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  const closes: string[] = [];
  let disabled = false;
  const options = {
    devices: {
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: [] }),
      ask: async (_device: string, channel: string) => {
        if (channel === "inf:task-browser:facts") return { facts: [] };
        closes.push(channel);
        return { ok: true };
      },
      onWorkDevice: (listen: (event: WorkDeviceContact) => void) => {
        contact = listen;
        return () => {};
      },
    },
    activeTasks: () => [task],
    legacyGrant: () => new PlacedLedger(dir),
    homeDisabled: () => disabled,
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
  };
  const old = new PlacedBrowsers(options);
  await old.afterOpen(device, task, true);
  await old.afterOpen(device, task, false);
  old.dispose();
  disabled = true;
  const home = new PlacedBrowsers(options);
  try {
    contact?.({ deviceId: device, contact: "in-reach" });
    await home.beforeWork(device, task);
    expect(closes).toEqual([]);
  } finally {
    home.dispose();
  }
});

it("parks a prompt if a second legacy revocation arrives during the final policy wait", async () => {
  let revocation: string | undefined = "first-revocation";
  const sending = vi.fn();
  const wait = deferred<void>();
  const waiting = deferred<void>();
  const prepared = readyPlacedPrompt({
    browser: {
      heardFact: () => {},
      heardFrame: () => {},
      heardEvent: () => {},
      legacyRefreshRequired: () => revocation,
      beforeWork: async () => {
        if (revocation) return;
        waiting.resolve();
        await wait.promise;
      },
    },
    device: "work-computer",
    task: "footer-review",
    eligible: false,
    placed: () => undefined,
    replace: async ({ revocation: replaced }) => {
      expect(replaced).toBe("first-revocation");
      revocation = undefined;
      return true;
    },
  }).then(sending);
  await waiting.promise;
  revocation = "second-revocation";
  wait.resolve();
  await expect(prepared).rejects.toBeInstanceOf(NotOpenThere);
  expect(sending).not.toHaveBeenCalled();
});

it("settles an old handoff on a confirmed engine-less worker without forgiving the revoked key", async () => {
  const device = "work-computer";
  const task = "website-review";
  const ledger = new PlacedLedger(scratchDir("infinitary-engine-loss-"));
  ledger.keepBrowserRevocation({ device, token: "close-order", pageUnknown: true });
  const cancel = vi.fn();
  const ask = vi.fn();
  const browsers = new PlacedBrowsers({
    devices: { version: () => undefined, ask, onWorkDevice: () => () => {} },
    browserCapability: () => false,
    homeDisabled: () => true,
    legacyGrant: () => ledger,
    cancelSavedHandoffs: cancel,
    deviceOf: () => device,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
  });
  try {
    await browsers.beforeWork(device, task);
    expect(ask).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(task, undefined);
    expect(browsers.legacyRefreshRequired(device, task)).toBe("close-order");
    browsers.legacyRefreshed(device, task, "close-order");
    expect(ledger.browserRevocation()).toBeUndefined();
  } finally {
    browsers.dispose();
  }
});

it.each([false, true])(
  "releases only moved work during a policy wait (enforcing: %s)",
  async (modern) => {
    const device = "work-computer";
    const task = "footer-review";
    const other = "header-review";
    let placed = device;
    let reported = false;
    let contact: ((event: WorkDeviceContact) => void) | undefined;
    let checkPlacement: ((taskId?: string) => void) | undefined;
    const acknowledgement = deferred<void>();
    const issued = deferred<void>();
    const ask = vi.fn(async (_id, channel) => {
      if (channel === "inf:task-browser:facts") return { facts: [] };
      if (channel === "inf:task-browser:policy") {
        issued.resolve();
        await acknowledgement.promise;
      }
      return { ok: true };
    });
    const browsers = new PlacedBrowsers({
      devices: {
        version: () => ({
          contract: PROTOCOL_VERSION,
          takesWork: true,
          changes: modern ? ["task-browser-policy"] : ["managed-policy"],
        }),
        ask,
        onWorkDevice: (listen) => {
          contact = listen;
          return () => {};
        },
      },
      browserPolicyReported: () => reported,
      onTaskPlacementChange: (check) => {
        checkPlacement = check;
        return () => {};
      },
      deviceOf: (id) => (id === task ? placed : device),
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      contact?.({ deviceId: device, contact: "in-reach" });
      if (modern) await issued.promise;
      else await vi.advanceTimersByTimeAsync(0);
      const staying = vi.fn();
      const otherOrder = browsers.beforeWork(device, other).then(staying, () => undefined);
      const failed = vi.fn();
      const returned = vi.fn();
      void browsers.beforeWork(device, task).catch(failed);
      void browsers.reopen(task).then(returned);
      placed = "replacement-computer";
      checkPlacement?.(task);
      await vi.advanceTimersByTimeAsync(0);
      expect(failed).toHaveBeenCalledExactlyOnceWith(expect.any(NotOpenThere));
      expect(returned).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ok: false }));
      expect(ask.mock.calls.map(([, channel]) => channel)).not.toContain("inf:task-browser:reopen");
      expect(staying).not.toHaveBeenCalled();
      reported = true;
      browsers.policyChanged(device);
      acknowledgement.resolve();
      await otherOrder;
      expect(staying).toHaveBeenCalledOnce();
    } finally {
      acknowledgement.resolve();
      browsers.dispose();
      vi.useRealTimers();
    }
  },
);

it("does not treat an ordinary open's held state as a newly issued browserless shell", async () => {
  const device = "work-computer";
  const task = "footer-review";
  const afterOpen = vi.fn();
  const browser = { heardFact: () => {}, heardFrame: () => {}, heardEvent: () => {}, afterOpen };
  const spec = {
    binding: { backend: "pi" as const },
    thinking: { level: "off" as const },
    instructions: "Review the footer.",
    tools: ["report"],
    stops: true,
  };
  const held = {
    sessionId: "footer-conversation",
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    streaming: true,
  };
  await expect(
    openWithBrowserPolicy(device, task, spec, browser, async () => ({ state: held })),
  ).resolves.toEqual({ state: held });
  expect(afterOpen).toHaveBeenCalledExactlyOnceWith(device, task, false, undefined);
  const issued = { ...held, sessionId: "replacement-conversation", streaming: false };
  await expect(
    openWithBrowserPolicy(device, task, { ...spec, fresh: true }, browser, async () => ({
      state: issued,
    })),
  ).resolves.toEqual({ state: issued });
  expect(afterOpen).toHaveBeenLastCalledWith(device, task, true, undefined);
});
