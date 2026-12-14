import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { deferred } from "../../../tests/helpers/deferred";
import { piStubRuntime } from "../../../tests/helpers/piStubRuntime";
import {
  api,
  CODEX_MEDIUM_STARTER,
  computerAccount,
  gate,
  model,
  placedWorldHooks,
  said,
  THIS_MAC_ON_NEWER_CODEX,
  world,
} from "../../../tests/helpers/placedWorld";
import type { WorkDeviceContact } from "../connection/connection";
import { changesWithout } from "../connection/contractChanges";
import { NotOpenThere } from "./crewMachines";
import { PlacedBrowsers } from "./placedBrowsers";

placedWorldHooks({ now: Date.now, reset: () => {} });

it("the enterprise controls plan waits for the latest policy acknowledgement before dispatching work", async () => {
  let browsers: PlacedBrowsers | undefined;
  const at = await world(undefined, { browsers: () => browsers });
  const devices = at.home().devices;
  const waitingForPolicy = deferred<void>();
  const permissiveAck = deferred<void>();
  const retrySent = deferred<void>();
  const strictAck = deferred<void>();
  const trace: string[] = [];
  let disabled = false;
  let strictAttempts = 0;
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  const ask = devices.ask.bind(devices);
  const orders = vi.spyOn(devices, "ask").mockImplementation(async (id, channel, args, signal) => {
    if (channel === "inf:session:open") trace.push("open dispatched");
    if (channel !== "inf:task-browser:policy") return ask(id, channel, args, signal);
    if (JSON.stringify(args) === '[{"disabled":false}]') {
      trace.push("permissive order");
      await permissiveAck.promise;
      const result = await ask(id, channel, args, signal);
      trace.push("permissive acknowledgement");
      return result;
    }
    expect(args).toEqual([{ disabled: true }]);
    if (++strictAttempts === 1) {
      trace.push("strict reply lost");
      await ask(id, channel, args, signal);
      throw new Error("The worker applied its policy, but the acknowledgement was lost.");
    }
    trace.push("strict retry");
    retrySent.resolve();
    await strictAck.promise;
    const result = await ask(id, channel, args, signal);
    trace.push("strict acknowledgement");
    return result;
  });
  browsers = new PlacedBrowsers({
    devices: {
      version: (id) => devices.version(id),
      ask: (id, channel, args) => devices.ask(id, channel, args),
      onWorkDevice: (listen) => {
        contact = listen;
        return () => {};
      },
    },
    homeDisabled: () => disabled,
    computers: () => [at.deviceId],
    deviceOf: () => at.deviceId,
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
    log: () => {},
  });
  const beforeWork = browsers.beforeWork.bind(browsers);
  vi.spyOn(browsers, "beforeWork").mockImplementation((...args) => {
    waitingForPolicy.resolve();
    return beforeWork(...args);
  });
  contact?.({ deviceId: at.deviceId, contact: "in-reach" });
  model([{ text: "The footer is ready." }]);
  const start = at.start("footer-review");
  try {
    await Promise.race([waitingForPolicy.promise, start]);
    expect(trace).toEqual(["permissive order"]);
    disabled = true;
    browsers.policyChanged();
    permissiveAck.resolve();
    await Promise.race([retrySent.promise, start]);
    expect(trace).toEqual([
      "permissive order",
      "permissive acknowledgement",
      "strict reply lost",
      "strict retry",
    ]);
  } finally {
    permissiveAck.resolve();
    strictAck.resolve();
    await start;
    browsers.dispose();
    orders.mockRestore();
  }
  expect(trace).toEqual([
    "permissive order",
    "permissive acknowledgement",
    "strict reply lost",
    "strict retry",
    "strict acknowledgement",
    "open dispatched",
  ]);
}, 10_000);

it.each([
  { reply: "confirmed", sends: true },
  { reply: "malformed", sends: false },
])(
  "routes a revoked legacy shell and handles a $reply replacement before prompting",
  async ({ sends }) => {
    let revoked = false;
    const trace: string[] = [];
    const at = await world(undefined, {
      browsers: () => ({
        heardFact: () => {},
        heardFrame: () => {},
        heardEvent: () => {},
        legacyRefreshRequired: () => (revoked ? "legacy-revocation" : undefined),
        legacyRefreshed: () => {
          trace.push("replacement accepted");
          revoked = false;
        },
      }),
    });
    const task = "footer-review";
    model([{ text: "The footer is ready." }, { text: "The header is ready too." }]);
    await at.start(task);
    const home = at.home();
    await expect.poll(() => home.tasks.get(task)?.activity).toBe("idle");
    const route = home.supervisor.reopenModel.bind(home.supervisor);
    vi.spyOn(home.supervisor, "reopenModel").mockImplementation((...args) => {
      trace.push("routed");
      return route(...args);
    });
    const ask = home.devices.ask.bind(home.devices);
    const replacement = deferred<void>();
    vi.spyOn(home.devices, "ask").mockImplementation(async (id, channel, args, signal) => {
      if (channel === "inf:session:open") {
        expect(args).toEqual([
          expect.objectContaining({ task, spec: expect.objectContaining({ fresh: true }) }),
        ]);
        trace.push("replacement dispatched");
        const result = await ask(id, channel, args, signal);
        replacement.resolve();
        return sends ? result : {};
      }
      if (channel === "inf:session:prompt") trace.push("prompt dispatched");
      return ask(id, channel, args, signal);
    });
    revoked = true;
    const message = "Check the header too.";
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(task, message, "captain");
    await replacement.promise;
    if (sends) {
      await expect.poll(() => trace.includes("prompt dispatched"), { timeout: 3000 }).toBe(true);
      expect(trace).toEqual([
        "routed",
        "replacement dispatched",
        "replacement accepted",
        "prompt dispatched",
      ]);
      expect(revoked).toBe(false);
    } else {
      const parked = () => home.inbox.allFor(task).find((row) => row.text === message);
      await expect.poll(parked).toBeDefined();
      expect(parked()).toMatchObject({ deliveredAt: null, attempts: 0 });
      await expect.poll(() => home.tasks.get(task)?.activity).toBe("idle");
      expect(home.placed.refusedHeld(task)).toBe(true);
      expect(trace).not.toContain("prompt dispatched");
      expect(api.requests).toHaveLength(requests);
      expect(home.tasks.timeline(task).map(({ kind }) => kind)).not.toContain("turn_failed");
    }
  },
  10_000,
);

let axiEntry: string;
beforeAll(async () => {
  axiEntry = await bundleAxiProcess();
}, 60_000);

it("routes a cold resume to a new shell before delivering its first prompt", async () => {
  const task = "footer-review";
  let at: Awaited<ReturnType<typeof world>>;
  const grants = () => at.home().placed.legacyBrowserGrant(task);
  const modelRef = { provider: "openai-codex", id: CODEX_MEDIUM_STARTER };
  const accountId = "acct_codex_starter";
  at = await world(undefined, {
    routing: THIS_MAC_ON_NEWER_CODEX,
    signedInTo: [computerAccount(accountId, modelRef.provider)],
    served: [{ accountId, models: [{ ...modelRef, name: modelRef.id }] }],
    runtime: await piStubRuntime(api.url, modelRef),
    taskChannel: axiEntry,
    taskBrowserOrders: true,
    leftovers: true,
    jobs: true,
    changes: changesWithout("task-browser-policy") ?? [],
    browsers: () => ({
      heardFact: () => {},
      heardFrame: () => {},
      heardEvent: () => {},
      legacyRefreshRequired: () => grants().browserRevocation()?.token,
      legacyRefreshed: (_device, _task, token) => {
        if (grants().browserRevocation()?.token === token)
          grants().keepBrowserRevocation(undefined);
      },
    }),
  });
  model([{ text: "The footer is ready." }]);
  await at.start(task);
  await expect.poll(() => at.home().tasks.get(task)?.activity).toBe("idle");
  const keys = () =>
    readdirSync(join(at.dataDir, "task-channel")).filter((file) => file.endsWith(".key"));
  const old = keys();
  expect(old).toHaveLength(1);
  grants().keepBrowserRevocation({ device: at.deviceId, token: "legacy-revocation" });
  await at.home().devices.ask(at.deviceId, "inf:task-browser:close", [{ task }]);
  expect(keys()).toEqual([]);
  const orders: Array<{ fresh?: true; reattach?: true }> = [];
  await at.restartHome(undefined, (home) => {
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (id, channel, args, options) => {
      if (channel === "inf:session:open") {
        const [{ spec }] = args as [{ spec: { fresh?: true; reattach?: true } }];
        orders.push({
          ...(spec.fresh ? { fresh: true } : {}),
          ...(spec.reattach ? { reattach: true } : {}),
        });
      }
      return ask(id, channel, args, options);
    });
  });
  await at.inReach(task);
  const { session } = await at.home().supervisor.sessions.resumeTask(task);
  if (!session) throw new Error("The home did not accept the replacement conversation.");
  expect(grants().browserRevocation()?.token).toBe("legacy-revocation");
  await expect(session.steer("Also check the heading.")).rejects.toBeInstanceOf(NotOpenThere);
  expect(grants().browserRevocation()?.token).toBe("legacy-revocation");
  model([
    {
      tools: [
        {
          name: "bash",
          args: {
            command: "infinitary-stops-axi add --label 'Close header preview' true",
            description: "Register the preview stop",
          },
        },
      ],
    },
    { text: "The header is ready." },
  ]);
  const requests = api.requests.length;
  await session.prompt("Check the header too.");
  await expect.poll(() => api.requests.length).toBe(requests + 2);
  expect(said(api.requests.at(-1))).toContain("exit 0");
  expect(orders).toEqual([{ fresh: true }]);
  expect(keys()).toHaveLength(1);
  expect(keys()).not.toEqual(old);
  expect(grants().browserRevocation()).toBeUndefined();
}, 20_000);

it("starts a prepared copy on a restricted legacy worker and replaces a key closed before the open reply without losing guidance on lift", async () => {
  const task = "footer-review";
  let browsers: PlacedBrowsers | undefined;
  const at = await world(undefined, {
    taskChannel: axiEntry,
    taskBrowserOrders: true,
    leftovers: true,
    jobs: true,
    changes: changesWithout("task-browser-policy") ?? [],
    browsers: () => browsers,
  });
  const home = at.home();
  const devices = home.devices;
  const ask = devices.ask.bind(devices);
  const grants = home.placed.legacyBrowserGrant(task);
  const keys = () =>
    readdirSync(join(at.dataDir, "task-channel")).filter((name) => name.endsWith(".key"));
  const trace: string[] = [];
  let firstKey: string[] = [];
  let reconnecting = false;
  let contact: ((event: WorkDeviceContact) => void) | undefined;
  let opens = 0;
  let disabled = true;
  const finalResponse = gate();
  const guidance = "Check the footer link too.";
  const delivered = vi.fn();
  const copyRoster = deferred<void>();
  const revoked = deferred<void>();
  browsers = new PlacedBrowsers({
    devices: {
      version: (id) => devices.version(id),
      ask: (id, channel, args) => devices.ask(id, channel, args),
      onWorkDevice: (listen) => {
        contact = listen;
        return () => {};
      },
    },
    homeDisabled: () => disabled,
    browserPolicyReported: () => true,
    legacyGrant: () => grants,
    deviceOf: (id) => home.tasks.get(id)?.deviceId,
    activeTasks: () => [task],
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
  });
  const orders = vi.spyOn(devices, "ask").mockImplementation(async (id, channel, args, signal) => {
    const result = await ask(id, channel, args, signal);
    if (channel === "inf:working-copy:prepare" && !reconnecting) {
      reconnecting = true;
      await at.restartComputer();
      await copyRoster.promise;
      await at.inReach(task);
      return result;
    }
    if (channel === "inf:session:roster" && reconnecting) {
      expect(result).toMatchObject({
        tasks: expect.arrayContaining([
          { task, open: false, closed: false, seq: 0, workingCopy: true },
        ]),
      });
      trace.push("copy-only roster");
      copyRoster.resolve();
    }
    if (channel === "inf:session:open") {
      expect(args).toMatchObject([{ task, spec: { fresh: true, stops: true } }]);
      expect(args).not.toMatchObject([{ spec: { browser: true } }]);
      if (++opens === 1) {
        firstKey = keys();
        expect(firstKey).toHaveLength(1);
        trace.push("first key issued");
        contact?.({ deviceId: at.deviceId, contact: "in-reach" });
        await revoked.promise;
        trace.push("first open reply");
      } else {
        expect(keys()).toHaveLength(1);
        expect(keys()).not.toEqual(firstKey);
        trace.push("replacement reply");
      }
    }
    if (channel === "inf:task-browser:close") {
      expect(keys()).toEqual([]);
      trace.push("first key revoked");
      revoked.resolve();
    }
    if (channel === "inf:session:prompt") trace.push("prompt answered");
    if (channel === "inf:session:steer") {
      expect(args).toMatchObject([{ task, text: guidance }]);
      delivered(result);
    }
    return result;
  });
  try {
    const requests = api.requests.length;
    model([
      {
        tools: [
          {
            name: "bash",
            args: {
              command: "infinitary-stops-axi add --label 'Close footer preview' true",
              description: "Register the preview stop",
            },
          },
        ],
      },
      { text: "The footer is ready.", held: finalResponse.held },
    ]);
    await at.start(task);
    await expect.poll(() => api.requests.length).toBe(requests + 2);
    expect(said(api.requests.at(-1))).toContain("exit 0");
    expect(trace).toEqual([
      "copy-only roster",
      "first key issued",
      "first key revoked",
      "first open reply",
      "replacement reply",
      "prompt answered",
    ]);
    expect(grants.browserlessGrant()).toBe(at.deviceId);
    expect(grants.browserRevocation()).toBeUndefined();
    const replacementKey = keys();
    disabled = false;
    browsers.policyChanged(at.deviceId);
    const sending = home.supervisor.steer.steerCrewmate(task, guidance, "captain");
    void sending.catch(() => undefined);
    await expect.poll(() => delivered.mock.calls).toEqual([[{ delivered: true }]]);
    await sending;
    expect(keys()).toEqual(replacementKey);
    expect(opens).toBe(2);
  } finally {
    finalResponse.open();
    orders.mockRestore();
    browsers.dispose();
  }
}, 20_000);
