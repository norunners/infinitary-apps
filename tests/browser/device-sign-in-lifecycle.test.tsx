import {
  type DeviceSignInFlow,
  type DeviceSignIns,
  REMOTE_SIGN_IN_UPDATE_NOTE,
} from "@shared/signIns";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { DeviceForgeRows } from "../../src/renderer/src/settings/DeviceForgeRows";
import { ComputerAccountGroups } from "../../src/renderer/src/settings/DeviceSignIns";
import { fakeBridge } from "./bridge";
import { afterNextFrame, button, gone, shown } from "./devicesTab";

// Remote Settings must recover current prompts, codes and Cancel after a
// remount, and an older home must keep management rows without starting sign-ins.
const DEVICE: DeviceSignIns = {
  deviceId: "work",
  name: "Work computer",
  onThisMac: false,
  reach: "in-reach",
  flows: [],
  signIns: {
    providers: [
      {
        id: "openrouter",
        name: "OpenRouter",
        tier: "key",
        authTypes: ["api_key"],
        connected: false,
        billedPerToken: false,
      },
    ],
    accounts: [],
    quota: null,
    forges: { signIns: [], hosts: [{ host: "github.com", name: "GitHub" }] },
  },
};
const PROMPT = {
  promptId: "api-key",
  providerId: "openrouter",
  kind: "secret",
  message: "API key",
} as const;
const NOTICE = {
  providerId: "github.com",
  kind: "device_code",
  message: "Enter the code",
  userCode: "WDJB-MJHT",
  url: "https://github.com/login/device",
} as const;

test("remote Settings send a prompt answer once, draw a forge code and cancel the named sign-in", async () => {
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    // Each account row's Use on checklist lists the projects (docs/subscriptions-tab.md, "Use on").
    "inf:projects:list": [],
    "inf:devices:sign-ins": [DEVICE],
    "inf:accounts:add": () => ({ signInId: "key-sign-in" }),
    "inf:auth:prompt-reply": { ok: true },
    "inf:auth:cancel": { ok: true },
    "inf:forges:sign-in": () => ({ signInId: "forge-sign-in" }),
  });
  const publish = (flows: DeviceSignInFlow[]) => {
    const devices = [{ ...DEVICE, flows }];
    bridge.answer("inf:devices:sign-ins", devices);
    bridge.push("inf:devices:sign-ins", devices);
  };
  bridge.answer("inf:auth:prompt-reply", () => {
    publish([
      {
        signInId: "key-sign-in",
        deviceId: "work",
        providerId: "openrouter",
        target: "account",
        phase: "running",
      },
    ]);
    return { ok: true };
  });
  bridge.answer("inf:auth:cancel", () => {
    publish([]);
    return { ok: true };
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const render = (key: number) =>
    root.render(
      <div key={key}>
        <ComputerAccountGroups />
        <DeviceForgeRows />
      </div>,
    );
  render(0);
  try {
    let group = await shown('[data-device-sign-ins="work"]');
    await userEvent.click(
      group.querySelector('[data-connect-provider="openrouter"]') as HTMLElement,
    );
    await expect
      .poll(() => bridge.requests("inf:accounts:add"))
      .toEqual([["openrouter", "api_key", { deviceId: "work" }]]);
    publish([
      {
        signInId: "key-sign-in",
        deviceId: "work",
        providerId: "openrouter",
        target: "account",
        phase: "running",
        prompt: PROMPT,
      },
    ]);
    await shown('input[aria-label="The key for Work computer"]');
    root.render(null);
    await gone('[data-device-sign-ins="work"]');
    render(1);
    const input = await shown('input[aria-label="The key for Work computer"]');
    group = await shown('[data-device-sign-ins="work"]');
    await userEvent.fill(input, "sk-or-v1-disposable-key");
    await userEvent.click(button(group, "Send to Work computer"));
    expect(bridge.requests("inf:auth:prompt-reply")).toEqual([
      [PROMPT.promptId, "sk-or-v1-disposable-key", "key-sign-in"],
    ]);
    await gone('input[aria-label="The key for Work computer"]');
    await userEvent.click(button(group, "Cancel"));
    expect(bridge.requests("inf:auth:cancel")).toEqual([["key-sign-in"]]);
    const forge = await shown('[data-device-forge-row="work"]');
    await userEvent.click(button(forge, "Sign in"));
    await expect
      .poll(() => bridge.requests("inf:forges:sign-in"))
      .toEqual([["github.com", "work"]]);
    publish([
      {
        signInId: "forge-sign-in",
        deviceId: "work",
        providerId: "github.com",
        target: "forge",
        phase: "running",
        notice: NOTICE,
        link: NOTICE.url,
      },
    ]);
    await expect
      .poll(() => document.querySelector('[data-sign-in-step="github.com"]')?.textContent ?? "")
      .toContain(NOTICE.userCode);
    root.render(null);
    await gone('[data-sign-in-step="github.com"]');
    render(2);
    const aside = await shown('[data-sign-in-step="github.com"]');
    await expect.poll(() => aside.textContent).toContain(NOTICE.userCode);
    await userEvent.click(button(aside, "Cancel"));
    expect(bridge.requests("inf:auth:cancel")).toEqual([["key-sign-in"], ["forge-sign-in"]]);
    // No compatibility reducer: an older home cannot start a flow this view cannot recover.
    const { flows: _flows, ...older } = DEVICE;
    bridge.push("inf:devices:sign-ins", [older]);
    await expect
      .poll(() =>
        mount.querySelector('[data-connect-provider="openrouter"]')?.getAttribute("aria-disabled"),
      )
      .toBe("true");
    await expect.poll(() => mount.textContent).toContain(REMOTE_SIGN_IN_UPDATE_NOTE);
    const olderForge = await shown('[data-device-forge-row="work"]');
    expect(button(olderForge, "Sign in").getAttribute("aria-disabled")).toBe("true");
    useShellStore.setState({
      accountArrival: { group: "work", providerId: "openrouter" },
      pendingDeviceForgeSignIn: { deviceId: "work", host: "github.com" },
    });
    await afterNextFrame();
    expect(bridge.requests("inf:accounts:add")).toHaveLength(1);
    expect(bridge.requests("inf:forges:sign-in")).toHaveLength(1);
    // Once the view supports flows, the still-pending card requests can start normally.
    publish([]);
    await expect.poll(() => bridge.requests("inf:accounts:add").length).toBe(2);
    await expect.poll(() => bridge.requests("inf:forges:sign-in").length).toBe(2);
    expect(bridge.unanswered).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
    useShellStore.setState({ accountArrival: null, pendingDeviceForgeSignIn: null });
  }
});

// The approved Settings -> Integrations redesign: a card's sign-in for another
// computer starts under that computer's group's row, scrolled into view and
// marked as Subscriptions marks a landed account row.
test("a card's sign-in for another computer lands on its row in that computer's group", async () => {
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": [DEVICE],
    "inf:forges:sign-in": () => ({ signInId: "forge-sign-in" }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<DeviceForgeRows />);
  try {
    const group = await shown('[data-forge-group="work"]');
    expect(group.querySelector("[data-forge-group-label]")?.textContent).toBe(DEVICE.name);
    useShellStore.setState({ pendingDeviceForgeSignIn: { deviceId: "work", host: "github.com" } });
    await expect
      .poll(() => bridge.requests("inf:forges:sign-in"))
      .toEqual([["github.com", "work"]]);
    const block = group
      .querySelector('[data-device-forge-row="work"]')
      ?.closest("[data-forge-block]");
    await expect.poll(() => block?.getAttribute("data-setting-landed")).toBe("on");
    expect(useShellStore.getState().pendingDeviceForgeSignIn).toBeNull();
    expect(bridge.unanswered).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
    useShellStore.setState({ pendingDeviceForgeSignIn: null });
  }
});

test("an older home keeps accounts, allowance, custom connections and forge management while only sign-in starts are off", async () => {
  const now = Date.now();
  const account = {
    id: "work-account",
    providerId: "openai-codex",
    kind: "subscription_oauth",
    label: "Work",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: now,
  } as const;
  const expired = { ...account, id: "expired-account", label: "Expired", connected: false };
  const { flows: _flows, ...older } = DEVICE;
  const listed: DeviceSignIns[] = [
    {
      ...older,
      customApi: true,
      signIns: {
        ...DEVICE.signIns,
        providers: DEVICE.signIns?.providers ?? [],
        accounts: [account, expired],
        quota: {
          generatedAt: new Date(now).toISOString(),
          fetchedAt: now,
          providers: [
            {
              provider: "codex",
              label: "Codex",
              accountId: account.id,
              status: "ok",
              stale: false,
              windows: [{ id: "session", label: "5h", percentRemaining: 88 }],
            },
          ],
        },
        custom: [
          {
            accountId: "custom-work",
            label: "Local gateway",
            baseUrl: "http://localhost:1234/v1",
            mode: "local",
            protocol: "openai-completions",
            keyPresent: false,
            noKey: true,
            headers: [],
            enabled: true,
            allowStorageDefault: false,
            certificates: [],
            models: [
              {
                id: "qwen/qwen3-32b",
                context: 32768,
                output: 4096,
                checked: true,
                state: "checked",
              },
            ],
          },
        ],
        forges: {
          hosts: [{ host: "github.com", name: "GitHub" }],
          signIns: [
            { host: "github.com", name: "GitHub", login: "octocat", state: "ok", since: now },
          ],
        },
      },
    },
    { ...older, deviceId: "unsigned", name: "Unsigned computer" },
  ];
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    // Each account row's Use on checklist lists the projects (docs/subscriptions-tab.md, "Use on").
    "inf:projects:list": [],
    "inf:devices:sign-ins": listed,
    "inf:accounts:remove": { ok: true },
    "inf:forges:sign-out": {
      signIns: [],
      hosts: [],
      servers: [],
      flow: null,
      ended: null,
      githubCli: false,
    },
    "inf:accounts:add": () => ({ signInId: "must-not-start" }),
    "inf:accounts:sign-in": () => ({ signInId: "must-not-start" }),
    "inf:forges:sign-in": () => ({ signInId: "must-not-start" }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <>
      <ComputerAccountGroups />
      <DeviceForgeRows />
    </>,
  );
  try {
    const group = await shown('[data-device-sign-ins="work"]');
    expect(group.querySelectorAll("[data-account-row]")).toHaveLength(2);
    const allowance = listed[0]?.signIns?.quota?.providers[0]?.windows[0]?.percentRemaining;
    if (allowance === undefined) throw new Error("The fixture has no allowance reading");
    expect(group.textContent).toContain(`${allowance}%`);
    const expiredRow = group.querySelector('[data-account-row="expired-account"]') as HTMLElement;
    expect(button(expiredRow, "Sign in").getAttribute("aria-disabled")).toBe("true");
    button(expiredRow, "Sign in").focus();
    await userEvent.keyboard("{Enter}");
    const chip = group.querySelector('[data-connect-provider="openrouter"]') as HTMLElement;
    expect(chip.getAttribute("aria-disabled")).toBe("true");
    chip.focus();
    await userEvent.keyboard("{Enter}");
    const custom = group.querySelector('[data-custom-account="custom-work"]') as HTMLElement;
    const model = listed[0]?.signIns?.custom?.[0]?.models[0]?.id;
    if (!model) throw new Error("The fixture has no saved custom model");
    expect(custom.textContent).toContain(model);
    expect(button(custom, "Edit").disabled).toBe(false);
    expect((group.querySelector("[data-connect-custom-api]") as HTMLButtonElement).disabled).toBe(
      false,
    );
    await userEvent.click(button(custom, "Disconnect"));
    const confirm = await shown('[data-custom-account="custom-work"] .fm-custom-disconnect');
    await userEvent.click(button(confirm, "Disconnect"));
    expect(bridge.requests("inf:accounts:remove")).toEqual([["custom-work", "work"]]);
    await userEvent.click(button(group, "Work actions"));
    // Its own settings stay in the menu, off until that computer updates; Disconnect works.
    expect((await shown('[data-menu-item="rename"]')).getAttribute("aria-disabled")).toBe("true");
    await userEvent.click(await shown('[data-menu-item="disconnect"]'));
    expect(bridge.requests("inf:accounts:remove")).toEqual([
      ["custom-work", "work"],
      [account.id, "work"],
    ]);
    const signedIn = await shown('[data-device-forge-row="work"]');
    expect(signedIn.dataset.forgeState).toBe("ok");
    expect(signedIn.textContent).toContain("octocat");
    await userEvent.click(button(signedIn, "GitHub on Work computer actions"));
    await userEvent.click(await shown('[role="menuitem"]'));
    expect(bridge.requests("inf:forges:sign-out")).toEqual([["github.com", "work"]]);
    const unsigned = await shown('[data-device-forge-row="unsigned"]');
    expect(button(unsigned, "Sign in").getAttribute("aria-disabled")).toBe("true");
    button(unsigned, "Sign in").focus();
    await userEvent.keyboard("{Enter}");
    await afterNextFrame();
    expect(bridge.requests("inf:accounts:add")).toEqual([]);
    expect(bridge.requests("inf:accounts:sign-in")).toEqual([]);
    expect(bridge.requests("inf:forges:sign-in")).toEqual([]);
    expect(group.textContent).toContain(REMOTE_SIGN_IN_UPDATE_NOTE);
    expect(bridge.unanswered).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

// The Sign in on a card asking a Claude account on another computer to sign in
// once more into its own folder (claude-own-folder there) starts that account's
// sign-in on that computer, as the row's own Sign in does.
test("a card's Sign in for an account on another computer starts its sign-in there", async () => {
  const claude: DeviceSignIns = {
    ...DEVICE,
    signIns: {
      providers: [],
      accounts: [
        {
          id: "seat",
          providerId: "anthropic-claude",
          kind: "subscription_oauth",
          label: "dev@example.com",
          enabled: true,
          connected: true,
          pinned: false,
          createdAt: 1,
          claudeLogin: "terminal",
        },
      ],
      quota: null,
      forges: { signIns: [], hosts: [] },
    },
  };
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    // Each account row's Use on checklist lists the projects (docs/subscriptions-tab.md, "Use on").
    "inf:projects:list": [],
    "inf:devices:sign-ins": [claude],
    "inf:accounts:sign-in": () => ({ signInId: "claude-sign-in" }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ComputerAccountGroups />);
  try {
    await shown('[data-device-sign-ins="work"]');
    useShellStore.setState({ accountArrival: { group: "work", accountId: "seat" } });
    await expect
      .poll(() => bridge.requests("inf:accounts:sign-in"))
      .toEqual([["seat", { deviceId: "work" }]]);
    expect(useShellStore.getState().accountArrival).toBeNull();
  } finally {
    root.unmount();
    mount.remove();
  }
});

// INF-8749: a card's Sign in for an account on a computer that is not in reach
// lands on its row, says why it waits under it, and starts once when the
// computer is back while Settings stays open; a start the computer refuses
// leaves its words under the row.
test("a landed sign-in waits under its row while the computer is away, starts once when it is back, and shows a refusal there", async () => {
  const seat = {
    id: "seat",
    providerId: "openai-codex",
    kind: "subscription_oauth",
    label: "Work",
    enabled: true,
    connected: false,
    pinned: false,
    createdAt: 1,
  } as const;
  const signIns = {
    ...DEVICE.signIns,
    providers: [],
    accounts: [seat],
  } as DeviceSignIns["signIns"];
  const at = (reach: DeviceSignIns["reach"], flows: DeviceSignInFlow[] = []): DeviceSignIns[] => [
    { ...DEVICE, reach, flows, signIns },
  ];
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": at("out-of-reach"),
    "inf:accounts:sign-in": () => ({ signInId: "seat-sign-in" }),
    "inf:projects:list": [],
  });
  const publish = (devices: DeviceSignIns[]) => {
    bridge.answer("inf:devices:sign-ins", devices);
    bridge.push("inf:devices:sign-ins", devices);
  };
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ComputerAccountGroups />);
  try {
    const group = await shown('[data-device-sign-ins="work"]');
    useShellStore.setState({ accountArrival: { group: "work", accountId: "seat" } });
    const row = await shown('[data-account-row="seat"][data-arrived]');
    expect(group.contains(document.activeElement)).toBe(true);
    const away = await shown('[data-arrival-wait="away"]');
    expect(away.textContent).toContain(
      "Work computer is out of reach. Signing in starts when it is back.",
    );
    // The person pressing elsewhere takes the mark, never the kept request.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await gone("[data-arrived]");
    expect(mount.querySelector('[data-arrival-wait="away"]')).not.toBeNull();
    publish(at("connecting"));
    await expect
      .poll(() => mount.querySelector("[data-arrival-wait]")?.textContent ?? "")
      .toContain("Work computer is reconnecting. Signing in starts when it is back.");
    await afterNextFrame();
    expect(bridge.requests("inf:accounts:sign-in")).toEqual([]);
    publish(at("in-reach"));
    await expect
      .poll(() => bridge.requests("inf:accounts:sign-in"))
      .toEqual([["seat", { deviceId: "work" }]]);
    await gone("[data-arrival-wait]");
    // Back again later, it starts nothing more.
    publish(at("connecting"));
    publish(at("in-reach"));
    await afterNextFrame();
    expect(bridge.requests("inf:accounts:sign-in")).toHaveLength(1);
    // The computer refuses the start: its words stay under the row.
    publish(
      at("in-reach", [
        {
          signInId: "seat-sign-in",
          deviceId: "work",
          providerId: "openai-codex",
          accountId: "seat",
          target: "account",
          phase: "ended",
          ended: {
            kind: "ended",
            outcome: "failed",
            error: "Work computer is out of reach, so no sign-in started.",
          },
        },
      ]),
    );
    const step = await shown('[data-sign-in-step="openai-codex"]');
    expect(step.textContent).toContain("Work computer is out of reach, so no sign-in started.");
    expect(row.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bridge.unanswered).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
    useShellStore.setState({ accountArrival: null });
  }
});

test("a card's sign-in for a computer that has not reported yet waits there, starts once it reports, and is dropped when Settings closes", async () => {
  const seat = {
    id: "seat",
    providerId: "openai-codex",
    kind: "subscription_oauth",
    label: "Work",
    enabled: true,
    connected: false,
    pinned: false,
    createdAt: 1,
  } as const;
  const reported = [
    { ...DEVICE, signIns: { ...DEVICE.signIns, providers: [], accounts: [seat] } },
  ] as DeviceSignIns[];
  const unreported: DeviceSignIns[] = [{ ...DEVICE, reach: "connecting", signIns: null }];
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": unreported,
    "inf:accounts:sign-in": () => ({ signInId: "seat-sign-in" }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ComputerAccountGroups />);
  try {
    await shown('[data-device-sign-ins="work"]');
    useShellStore.setState({
      view: "settings",
      accountArrival: { group: "work", accountId: "seat" },
    });
    const wait = await shown('[data-arrival-wait="connecting"]');
    expect(wait.textContent).toContain(
      "Work computer is reconnecting. Signing in starts when it is back.",
    );
    // It takes the landing a row would: its Cancel holds focus, so the press visibly lands.
    await expect.poll(() => wait.contains(document.activeElement)).toBe(true);
    expect(bridge.requests("inf:accounts:sign-in")).toEqual([]);
    bridge.answer("inf:devices:sign-ins", reported);
    bridge.push("inf:devices:sign-ins", reported);
    await expect
      .poll(() => bridge.requests("inf:accounts:sign-in"))
      .toEqual([["seat", { deviceId: "work" }]]);
    // One still kept when Settings closes starts nothing on a later visit.
    useShellStore.setState({ accountArrival: { group: "elsewhere", accountId: "seat" } });
    useShellStore.getState().setView("home");
    expect(useShellStore.getState().accountArrival).toBeNull();
  } finally {
    root.unmount();
    mount.remove();
    useShellStore.setState({ view: "home", accountArrival: null });
  }
});

test("a computer's GitHub CLI Check now and New code show what that computer refused under the row", async () => {
  const now = Date.now();
  const devices: DeviceSignIns[] = [
    {
      ...DEVICE,
      flows: [
        {
          signInId: "codex-sign-in",
          deviceId: "work",
          providerId: "openai-codex",
          target: "account",
          phase: "ended",
          notice: { ...NOTICE, providerId: "openai-codex", expiresAt: now - 1000 },
          ended: { kind: "ended", outcome: "failed", error: "The code expired." },
        },
      ],
      signIns: {
        ...DEVICE.signIns,
        providers: [],
        forges: {
          hosts: [{ host: "github.com", name: "GitHub" }],
          signIns: [
            {
              host: "github.com",
              name: "GitHub",
              login: "octocat",
              state: "needs_reauth",
              since: now,
              way: "cli",
            },
          ],
        },
      },
    } as DeviceSignIns,
  ];
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": devices,
    "inf:forges:sign-in-cli": { ok: false, problem: "none", host: "github.com" },
    "inf:accounts:add": () => {
      throw new Error("Work computer is out of reach, so no sign-in started.");
    },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <>
      <ComputerAccountGroups />
      <DeviceForgeRows />
    </>,
  );
  try {
    await userEvent.click(button(await shown('[data-device-forge-row="work"]'), "Check now"));
    const problem = await shown('[data-device-forge-problem="work"]');
    expect(problem.textContent).toBe(
      "GitHub CLI is not signed in to github.com. Sign in to GitHub CLI, then try again.",
    );
    await userEvent.click(
      button(await shown('[data-code-expired="openai-codex"]'), "Get a new code"),
    );
    const refusal = await shown("[data-account-error]");
    expect(refusal.textContent).toContain("Work computer is out of reach, so no sign-in started.");
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("a computer's custom connection shows that computer's refused Pause under its block", async () => {
  const devices: DeviceSignIns[] = [
    {
      ...DEVICE,
      customApi: true,
      accountSettings: true,
      signIns: {
        ...DEVICE.signIns,
        providers: [],
        custom: [
          {
            accountId: "custom-work",
            label: "Local gateway",
            baseUrl: "http://localhost:1234/v1",
            mode: "local",
            protocol: "openai-completions",
            keyPresent: false,
            noKey: true,
            headers: [],
            enabled: true,
            allowStorageDefault: false,
            certificates: [],
            models: [
              {
                id: "qwen/qwen3-32b",
                context: 32768,
                output: 4096,
                checked: true,
                state: "checked",
              },
            ],
          },
        ],
      },
    } as DeviceSignIns,
  ];
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": devices,
    "inf:accounts:set-enabled": () => {
      throw new Error("Work computer is out of reach, so nothing changed there.");
    },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ComputerAccountGroups />);
  try {
    const block = await shown('[data-custom-account="custom-work"]');
    await userEvent.click(button(block, "Pause"));
    const error = await shown("[data-custom-error]");
    // The window leads with what failed (`readableRequest`), then that computer's words.
    expect(error.textContent).toBe(
      "Could not pause or resume this account: Work computer is out of reach, so nothing changed there.",
    );
  } finally {
    root.unmount();
    mount.remove();
  }
});
