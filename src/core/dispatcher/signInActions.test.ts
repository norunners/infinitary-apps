import type { AccountView } from "@shared/accounts";
import type { CustomApiView } from "@shared/customApi";
import type { DeviceView } from "@shared/devices";
import type { ForgesView } from "@shared/forges";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { UNMANAGED } from "@shared/managedPolicy";
import type { ComputerSignIns, DeviceSignInEvent } from "@shared/signIns";
import { describe, expect, it, vi } from "vitest";
import { computerPortOf } from "../computers/computers";
import type { CoreServices } from "../coreServices";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { createCoreDispatcher } from "../dispatcher";
import { SignInHost } from "../helper/signIns";
import { signInActionHandlers } from "./signInActions";

const MINI: DeviceView = { id: "mini", kind: "work", name: "Mac mini", pairedAt: 1 };

const MINI_ACCOUNT: AccountView = {
  id: "acct-mini-1",
  providerId: "openai-codex",
  kind: "subscription_oauth",
  label: "Work Codex",
  enabled: true,
  pinned: false,
  connected: true,
  createdAt: 1,
};

const MINI_SIGN_INS: ComputerSignIns = {
  providers: [],
  accounts: [MINI_ACCOUNT],
  quota: null,
  forges: {
    signIns: [
      {
        host: "github.com",
        name: "GitHub",
        login: "octocat",
        state: "ok",
        since: 1,
      },
    ],
    hosts: [{ host: "github.com", name: "GitHub" }],
    servers: [{ kind: "gitlab", name: "GitLab", browser: true }],
    githubCli: true,
  },
  custom: [],
  served: [],
};

const CUSTOM_VIEW: CustomApiView = {
  accountId: "custom-1",
  label: "Acme",
  baseUrl: "https://api.acme.example/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [],
};

const HOME_FORGES: ForgesView = {
  signIns: [],
  hosts: [{ host: "github.com", name: "GitHub" }],
  servers: [],
  flow: null,
  ended: null,
  githubCli: false,
};

function makeDeviceSignIns(changes: string[], inReach = true, reportsVersion = true) {
  const asked: Array<{ deviceId: string; channel: string; args: unknown[] }> = [];
  const events: DeviceSignInEvent[] = [];
  const signIns = new DeviceSignIns({
    devices: () => [MINI],
    work: {
      ask: async (deviceId, channel, args) => {
        asked.push({ deviceId, channel, args: args as unknown[] });
        if (channel === "inf:sign-ins:list") return MINI_SIGN_INS;
        if (channel === "inf:sign-ins:forge-cli") return { ok: true, host: "github.com" };
        if (channel === "inf:sign-ins:forge-key") return { ok: true, host: "gitlab.com" };
        if (channel === "inf:sign-ins:custom-profiles") return [];
        if (channel === "inf:sign-ins:custom-address")
          return { destination: "https://api.acme.example/v1", network: "public" };
        if (channel === "inf:sign-ins:custom-review")
          return { destination: "https://api.acme.example/v1", certificates: [] };
        if (channel === "inf:sign-ins:custom-connect") return { view: CUSTOM_VIEW, listed: [] };
        if (channel === "inf:sign-ins:custom-check") return CUSTOM_VIEW;
        if (channel === "inf:sign-ins:custom-discover") return [];
        if (channel === "inf:sign-ins:custom-cancel") return { ok: true };
        if (channel === "inf:sign-ins:custom-save") return CUSTOM_VIEW;
        if (channel === "inf:sign-ins:custom-recheck") return CUSTOM_VIEW;
        return { ok: true };
      },
      onWorkDevice: () => () => {},
      inReach: () => inReach,
      // Like the home's own reading, a computer with no connection up reports no version.
      version: () =>
        reportsVersion ? { contract: PROTOCOL_VERSION, takesWork: true, changes } : undefined,
    },
    emit: (channel, payload) => {
      if (channel === "inf:devices:sign-in") events.push(payload as DeviceSignInEvent);
    },
    broadcastEvent: () => {},
  });
  return { signIns, asked, events };
}

function makeServices(deviceSignIns: DeviceSignIns, homeAccounts = [MINI_ACCOUNT]) {
  const homeCalls: string[] = [];
  const vault = {
    customProfiles: () => {
      homeCalls.push("home:custom:profiles");
      return [];
    },
    customReview: () => {
      homeCalls.push("home:custom:review");
      return { destination: "https://home.example/v1", certificates: [] };
    },
    customAddress: () => {
      homeCalls.push("home:custom:address");
      return { destination: "https://home.example/v1", network: "public" };
    },
    customConnect: () => {
      homeCalls.push("home:custom:connect");
      return { view: CUSTOM_VIEW, listed: [] };
    },
    customCheck: () => {
      homeCalls.push("home:custom:check");
      return CUSTOM_VIEW;
    },
    customDiscover: () => {
      homeCalls.push("home:custom:discover");
      return [];
    },
    customCancel: () => {
      homeCalls.push("home:custom:cancel");
    },
    customReplacement: () => null,
    customSave: async () => {
      homeCalls.push("home:custom:save");
      return { id: CUSTOM_VIEW.accountId };
    },
    customViews: () => [CUSTOM_VIEW],
    customRecheck: async () => {
      homeCalls.push("home:custom:recheck");
      return CUSTOM_VIEW;
    },
    add: async () => {
      homeCalls.push("home:accounts:add");
      return { id: MINI_ACCOUNT.id };
    },
    signIn: async () => {
      homeCalls.push("home:accounts:sign-in");
    },
    views: async () => homeAccounts,
  };
  const forges = {
    view: () => HOME_FORGES,
    signIn: () => {
      homeCalls.push("home:forges:sign-in");
      return {
        host: "github.com",
        userCode: "ABCD",
        verificationUri: "https://github.com/login/device",
        expiresAt: 1,
      };
    },
    signInWithBrowser: () => {
      homeCalls.push("home:forges:sign-in-browser");
      return {
        host: "gitlab.com",
        userCode: "EFGH",
        verificationUri: "https://gitlab.com/oauth",
        expiresAt: 1,
      };
    },
    signInWithKey: async () => {
      homeCalls.push("home:forges:sign-in-key");
      return { ok: true as const, host: "gitlab.com" };
    },
    signInWithCli: async () => {
      homeCalls.push("home:forges:sign-in-cli");
      return { ok: true as const, host: "github.com" };
    },
    cancel: () => {
      homeCalls.push("home:forges:cancel");
    },
    setCommitIdentity: () => {
      homeCalls.push("home:forges:commit-identity");
    },
    signOut: () => {
      homeCalls.push("home:forges:sign-out");
    },
  };
  const services = {
    deviceSignIns,
    vault,
    forges,
    slots: { reconcile: () => {} },
    firstRun: { reconcile: () => {} },
    servedModels: { refresh: async () => {} },
    claudeSignInEnded: () => {},
    redeemSavedReset: async () => ({ status: "redeemed" }),
    setUseSavedResets: async () => {},
    supervisor: { sessions: { accountHasActiveTurns: () => false } },
    firstmate: { boundAccount: () => null, isBusy: () => false },
    settings: { getFirstmateAccount: () => null },
    computerPort: computerPortOf(
      {
        providers: () => [],
        forges,
        vault: vault as never,
        homeQuota: {
          quota: { latest: () => undefined },
          setKeepGoingOnCredits: () => {},
          setAllowanceReader: async () => {},
          checkReader: async () => ({ ok: true, windows: [] }),
          refusedForLimit: () => [],
        },
        upkeep: {
          served: {
            forget: () => {},
            refresh: () => {},
            read: () => undefined,
            reads: () => false,
            speeds: () => undefined,
            speedExpiresAt: () => undefined,
          },
          settings: {
            getRoutingSettings: () => ({ pins: [] }) as never,
            setRoutingSettings: () => {},
            getFirstmateAccount: () => null,
            setFirstmateAccount: () => {},
          },
          slots: { forgetProvider: () => {}, reconcile: () => {} },
          firstmate: {
            disconnectAccount: async () => {},
            boundAccount: () => null,
            isBusy: () => false,
          },
          sessions: { disconnectAccount: async () => {}, accountHasActiveTurns: () => false },
          emit: () => {},
        },
        firstRun: () => ({ reconcile: () => {} }),
        now: () => 1,
        copies: {} as never,
        policy: { current: () => UNMANAGED },
      },
      {
        signIns: deviceSignIns,
        policies: { of: () => null },
        reachOf: () => "in-reach",
        versions: { version: () => undefined },
        copies: { copiesOn: () => ({}) as never },
      },
    ),
    broadcastEvent: () => {},
  } as unknown as CoreServices;
  return { services, homeCalls };
}

describe("unified sign-in channels", () => {
  it("routes inf:accounts:*, inf:forges:* and custom actions to the home or target computer", async () => {
    const { signIns, asked } = makeDeviceSignIns([
      "computer-forge-servers",
      "computer-sign-in-enterprise-host",
      "forge-commit-identity",
    ]);
    await signIns.refresh("mini");
    asked.length = 0;

    const { services, homeCalls } = makeServices(signIns);
    const handlers = signInActionHandlers(services, {
      stoppable: (run) =>
        run({
          prompt: async () => "",
          notify: () => {},
          openExternal: async () => {},
          signal: new AbortController().signal,
        }),
      reapplyCustomFile: () => {},
    });

    try {
      // Home path (no deviceId)
      await handlers["inf:accounts:custom:profiles"]();
      await handlers["inf:accounts:custom:address"]("https://home.example/v1");
      await handlers["inf:accounts:custom:review"]("https://home.example/v1", "public");
      await handlers["inf:accounts:custom:cancel"]("d1");
      await handlers["inf:forges:sign-in"]("github.com");
      await handlers["inf:forges:cancel"]();
      await handlers["inf:forges:commit-identity"]("github.com", null, "a".repeat(64));
      expect(homeCalls).toEqual([
        "home:custom:profiles",
        "home:custom:address",
        "home:custom:review",
        "home:custom:cancel",
        "home:forges:sign-in",
        "home:forges:cancel",
        "home:forges:commit-identity",
      ]);
      homeCalls.length = 0;

      // Work computer path (deviceId supplied)
      await handlers["inf:accounts:custom:profiles"]("mini");
      await handlers["inf:accounts:custom:address"]("https://api.acme.example/v1", "mini");
      await handlers["inf:accounts:custom:review"](
        "https://api.acme.example/v1",
        "public",
        null,
        "mini",
      );
      await handlers["inf:accounts:custom:check"]("d1", "m1", "mini");
      await handlers["inf:accounts:custom:discover"]("d1", "mini");
      await handlers["inf:accounts:custom:cancel"]("d1", "mini");
      await handlers["inf:accounts:custom:save"]("d1", false, "mini");
      await handlers["inf:accounts:custom:recheck"]("custom-1", "mini");

      const added = await handlers["inf:accounts:add"]("openai-codex", "oauth", {
        deviceId: "mini",
      });
      expect("signInId" in added).toBe(true);

      const reauthed = await handlers["inf:accounts:sign-in"]("acct-mini-1", { deviceId: "mini" });
      expect("signInId" in reauthed).toBe(true);

      const forgeStarted = await handlers["inf:forges:sign-in"]("github.com", "mini");
      expect("signInId" in forgeStarted).toBe(true);

      const forgeBrowser = await handlers["inf:forges:sign-in-browser"](
        { kind: "gitlab", address: "gitlab.com", applicationId: "app-1" },
        "mini",
      );
      expect("signInId" in forgeBrowser).toBe(true);

      await handlers["inf:forges:sign-in-key"](
        { kind: "gitlab", address: "gitlab.com", key: "tok-1" },
        "mini",
      );
      await handlers["inf:forges:sign-in-cli"]("github.com", "mini");
      await handlers["inf:forges:cancel"]("mini");
      await handlers["inf:forges:commit-identity"](
        "github.com",
        { name: "Mini Example", email: "mini@example.invalid" },
        "b".repeat(64),
        "mini",
      );
      await handlers["inf:forges:sign-out"]("github.com", "mini");

      const channels = asked.map((call) => call.channel);
      expect(channels).toContain("inf:sign-ins:custom-profiles");
      expect(channels).toContain("inf:sign-ins:custom-address");
      expect(channels).toContain("inf:sign-ins:custom-review");
      expect(channels).toContain("inf:sign-ins:custom-check");
      expect(channels).toContain("inf:sign-ins:custom-discover");
      expect(channels).toContain("inf:sign-ins:custom-cancel");
      expect(channels).toContain("inf:sign-ins:custom-save");
      expect(channels).toContain("inf:sign-ins:custom-recheck");
      expect(channels).toContain("inf:sign-ins:start");
      expect(channels).toContain("inf:sign-ins:forge");
      expect(channels).toContain("inf:sign-ins:forge-browser");
      expect(channels).toContain("inf:sign-ins:forge-key");
      expect(channels).toContain("inf:sign-ins:forge-cli");
      expect(channels).toContain("inf:sign-ins:cancel");
      expect(asked).toContainEqual({
        deviceId: "mini",
        channel: "inf:sign-ins:commit-identity",
        args: [
          "github.com",
          { name: "Mini Example", email: "mini@example.invalid" },
          "b".repeat(64),
        ],
      });
      expect(channels).toContain("inf:sign-ins:forge-out");
      expect(homeCalls).toEqual([]);

      const enterpriseAdd = await handlers["inf:accounts:add"]("github-copilot", "oauth", {
        deviceId: "mini",
        enterpriseHost: "acme.ghe.com",
      });
      expect("signInId" in enterpriseAdd).toBe(true);
      const enterpriseOrder = asked.find(
        (call) =>
          call.channel === "inf:sign-ins:start" &&
          (call.args[0] as { enterpriseHost?: string } | undefined)?.enterpriseHost ===
            "acme.ghe.com",
      );
      expect(enterpriseOrder).toBeDefined();
      expect(homeCalls).toEqual([]);

      await expect(
        handlers["inf:accounts:sign-in"]("unknown-account", { deviceId: "mini" }),
      ).rejects.toThrow("Mac mini has no account with that id");
      expect(homeCalls).toEqual([]);
    } finally {
      signIns.dispose();
    }
  });

  it.each([true, false])(
    "INF-8793: a new account on a paired computer asks where to use it when a home account is connected: %s",
    async (connected) => {
      const { signIns, events } = makeDeviceSignIns(["account-use-on"]);
      const { services } = makeServices(signIns, [
        { ...MINI_ACCOUNT, id: "acct-home", label: "Studio Codex", connected },
      ]);
      const handlers = signInActionHandlers(services, {
        stoppable: () => {
          throw new Error("Remote sign-in cannot use a home auth prompt");
        },
        reapplyCustomFile: () => {},
      });
      try {
        signIns.changed(MINI.id, { ...MINI_SIGN_INS, accounts: [] });
        const started = await handlers["inf:accounts:add"]("openai-codex", "oauth", {
          deviceId: MINI.id,
        });
        if (!("signInId" in started)) throw new Error("Expected a paired sign-in");
        const step = { kind: "ended", outcome: "signed-in", accountId: MINI_ACCOUNT.id } as const;
        signIns.step(MINI.id, { signInId: started.signInId, step });
        const ended = events.at(-1);
        expect(ended).toMatchObject({ signInId: started.signInId, deviceId: MINI.id, step });
        if (connected) expect(ended).toHaveProperty("askUseOn", true);
        else expect(ended).not.toHaveProperty("askUseOn");
      } finally {
        signIns.dispose();
      }
    },
  );

  it("refuses actions for an out-of-reach computer without mutating home state", async () => {
    const { signIns } = makeDeviceSignIns([], false);
    const { services, homeCalls } = makeServices(signIns);
    const handlers = signInActionHandlers(services, {
      stoppable: (run) =>
        run({
          prompt: async () => "",
          notify: () => {},
          openExternal: async () => {},
          signal: new AbortController().signal,
        }),
      reapplyCustomFile: () => {},
    });
    try {
      await expect(
        handlers["inf:accounts:add"]("openai-codex", "oauth", { deviceId: "mini" }),
      ).rejects.toThrow("Mac mini is out of reach");
      await expect(handlers["inf:accounts:custom:profiles"]("mini")).rejects.toThrow(
        "Mac mini is out of reach",
      );
      expect(homeCalls).toEqual([]);
    } finally {
      signIns.dispose();
    }
  });

  it("carries Copilot Enterprise host on inf:sign-ins:start when supported and refuses in words without the change", async () => {
    const older = makeDeviceSignIns([]);
    const newer = makeDeviceSignIns(["computer-sign-in-enterprise-host"]);
    try {
      await expect(
        older.signIns.start("mini", "github-copilot", "oauth", undefined, "acme.ghe.com"),
      ).rejects.toThrow("Update Infinitary on Mac mini to sign in with GitHub Enterprise there.");
      expect(older.asked).toHaveLength(0);

      const started = await newer.signIns.start(
        "mini",
        "github-copilot",
        "oauth",
        undefined,
        "acme.ghe.com",
      );
      expect(started.signInId).toBeTruthy();
      expect(newer.asked).toHaveLength(1);
      expect(newer.asked[0]?.channel).toBe("inf:sign-ins:start");
      expect(newer.asked[0]?.args[0]).toMatchObject({
        providerId: "github-copilot",
        type: "oauth",
        enterpriseHost: "acme.ghe.com",
      });
    } finally {
      older.signIns.dispose();
      newer.signIns.dispose();
    }
  });

  it("passes enterpriseHost from inf:sign-ins:start into AccountVault.add on the work computer", async () => {
    const add = vi.fn(async () => ({ id: "acct-ghe" }));
    const tell = vi.fn(async () => {});
    const host = new SignInHost({
      accounts: {
        vault: { add } as never,
        providers: () => [],
        allowance: () => null,
        readAllowance: async () => null,
        setKeepGoingOnCredits: () => {},
        noteCutOff: () => {},
        close: async () => {},
      } as never,
      forges: {
        view: () => HOME_FORGES,
        start: () => {},
        startBrowser: () => {},
        signInWithKey: async () => ({ ok: true, host: "github.com", login: "octocat" }),
        signInWithCli: async () => ({ ok: true, host: "github.com", login: "octocat" }),
        signOut: () => {},
        cancel: () => {},
      } as never,
      tell,
      log: () => {},
    });

    await host.answer("inf:sign-ins:start", [
      {
        signInId: "si-ghe-1",
        providerId: "github-copilot",
        type: "oauth",
        enterpriseHost: "acme.ghe.com",
      },
    ]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add).toHaveBeenCalledWith("github-copilot", "oauth", expect.anything(), {
      enterpriseHost: "acme.ghe.com",
    });
  });

  // Approved work-computer plan, part 2: a work computer's row signs in with
  // another Google account there, refused in words by a computer without the change.
  it("carries Sign in with another account to that computer's inf:sign-ins:start only when it lists the change", async () => {
    const stoppable = {
      stoppable: <T>(run: (bridge: never) => Promise<T>) => run({} as never),
      reapplyCustomFile: () => {},
    };
    const older = makeDeviceSignIns(["computer-sign-in-enterprise-host"]);
    const newer = makeDeviceSignIns(["computer-sign-in-another"]);
    try {
      await older.signIns.refresh("mini");
      await newer.signIns.refresh("mini");
      older.asked.length = 0;
      newer.asked.length = 0;
      const olderHandlers = signInActionHandlers(makeServices(older.signIns).services, stoppable);
      const newerHandlers = signInActionHandlers(makeServices(newer.signIns).services, stoppable);

      await expect(
        olderHandlers["inf:accounts:sign-in"]("acct-mini-1", { another: true, deviceId: "mini" }),
      ).rejects.toThrow(
        "Update Infinitary on Mac mini to sign in with another Google account there.",
      );
      expect(older.asked).toHaveLength(0);

      const again = await newerHandlers["inf:accounts:sign-in"]("acct-mini-1", {
        deviceId: "mini",
      });
      expect("signInId" in again).toBe(true);
      expect(newer.asked[0]?.args[0]).not.toHaveProperty("another");
      const another = await newerHandlers["inf:accounts:sign-in"]("acct-mini-1", {
        another: true,
        deviceId: "mini",
      });
      expect("signInId" in another).toBe(true);
      const starts = newer.asked.filter((call) => call.channel === "inf:sign-ins:start");
      expect(starts).toHaveLength(2);
      expect(starts[1]?.args[0]).toMatchObject({
        providerId: "openai-codex",
        accountId: "acct-mini-1",
        another: true,
      });
    } finally {
      older.signIns.dispose();
      newer.signIns.dispose();
    }
  });

  // Review of the approved work-computer plan, part 2: an out-of-reach computer's
  // version is unknown, so a sign-in that needs a change there says it is out of reach.
  it("says an out-of-reach computer is out of reach for a sign-in that needs a change there", async () => {
    const offline = makeDeviceSignIns([], false, false);
    try {
      await expect(
        offline.signIns.start(
          "mini",
          "google-antigravity",
          "oauth",
          "acct-mini-1",
          undefined,
          false,
          true,
        ),
      ).rejects.toThrow("Mac mini is out of reach, so no sign-in started.");
      await expect(
        offline.signIns.start("mini", "github-copilot", "oauth", undefined, "acme.ghe.com"),
      ).rejects.toThrow("Mac mini is out of reach, so no sign-in started.");
      expect(offline.asked).toHaveLength(0);
    } finally {
      offline.signIns.dispose();
    }
  });

  it("signs a work computer's own Antigravity account in with another account when inf:sign-ins:start says so", async () => {
    const signIn = vi.fn(async (_accountId: string, _bridge: unknown, _another?: boolean) => {});
    const host = new SignInHost({
      accounts: {
        vault: {
          get: () => ({ id: "acct-agy", providerId: "google-antigravity" }),
          signIn,
        } as never,
        providers: () => [],
        allowance: () => null,
        readAllowance: async () => null,
        setKeepGoingOnCredits: () => {},
        noteCutOff: () => {},
        close: async () => {},
      } as never,
      forges: { view: () => HOME_FORGES } as never,
      homeChanges: () => ["antigravity-on-computers", "computer-sign-in-another"],
      tell: vi.fn(async () => {}),
      log: () => {},
    });

    await host.answer("inf:sign-ins:start", [
      {
        signInId: "si-agy-1",
        providerId: "google-antigravity",
        type: "oauth",
        accountId: "acct-agy",
      },
    ]);
    await host.answer("inf:sign-ins:start", [
      {
        signInId: "si-agy-2",
        providerId: "google-antigravity",
        type: "oauth",
        accountId: "acct-agy",
        another: true,
      },
    ]);
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(signIn.mock.calls.map((call) => [call[0], call[2]])).toEqual([
      ["acct-agy", false],
      ["acct-agy", true],
    ]);
  });

  it("routes all 18 inf:devices:* aliases through CoreDispatcher to the unified handlers", async () => {
    const { signIns, asked } = makeDeviceSignIns(["computer-forge-servers"]);
    await signIns.refresh("mini");
    asked.length = 0;

    const { services } = makeServices(signIns);
    const dispatch = createCoreDispatcher({
      services,
      host: {
        app: { version: "1.0.0", platform: "darwin" },
        openExternal: async () => {},
      } as never,
      emit: () => {},
    });

    try {
      const started = await dispatch("inf:devices:sign-in", ["mini", "openai-codex", "oauth"]);
      expect(started.signInId).toBeTruthy();
      signIns.step("mini", {
        signInId: started.signInId,
        step: {
          kind: "prompt",
          prompt: { promptId: "p1", providerId: "openai-codex", message: "Code", kind: "text" },
        },
      });
      await expect(
        dispatch("inf:devices:sign-in:answer", [started.signInId, "p1", "1234"]),
      ).resolves.toEqual({ ok: true });
      await expect(dispatch("inf:devices:sign-in:cancel", [started.signInId])).resolves.toEqual({
        ok: true,
      });
      await expect(dispatch("inf:devices:sign-out", ["mini", "acct-mini-1"])).resolves.toEqual({
        ok: true,
      });

      const forgeStarted = await dispatch("inf:devices:forge-sign-in", ["mini", "github.com"]);
      expect(forgeStarted.signInId).toBeTruthy();
      await expect(
        dispatch("inf:devices:forge-sign-in-cli", ["mini", "github.com"]),
      ).resolves.toEqual({
        ok: true,
        host: "github.com",
      });
      await expect(
        dispatch("inf:devices:forge-sign-in-key", [
          "mini",
          { kind: "gitlab", address: "gitlab.com", key: "tok-1" },
        ]),
      ).resolves.toEqual({ ok: true, host: "gitlab.com" });
      const browserStarted = await dispatch("inf:devices:forge-sign-in-browser", [
        "mini",
        { kind: "gitlab", address: "gitlab.com", applicationId: "gitlab_app_1234567890" },
      ]);
      expect(browserStarted.signInId).toBeTruthy();
      await expect(dispatch("inf:devices:forge-sign-out", ["mini", "github.com"])).resolves.toEqual(
        {
          ok: true,
        },
      );

      await expect(
        dispatch("inf:devices:custom:address", ["mini", "https://api.acme.example/v1"]),
      ).resolves.toMatchObject({ destination: "https://api.acme.example/v1" });
      await expect(dispatch("inf:devices:custom:profiles", ["mini"])).resolves.toEqual([]);
      await expect(
        dispatch("inf:devices:custom:review", ["mini", "https://api.acme.example/v1", "public"]),
      ).resolves.toMatchObject({ destination: "https://api.acme.example/v1" });
      await expect(
        dispatch("inf:devices:custom:connect", [
          "mini",
          {
            label: "Acme",
            protocol: "openai-completions",
            baseUrl: "https://api.acme.example/v1",
            key: "",
            noKey: true,
            headers: [],
            approvedDestination: "https://api.acme.example/v1",
            unencryptedLocalApproved: false,
            allowStorageDefault: false,
            storageApproved: false,
            models: [],
          },
        ]),
      ).resolves.toMatchObject({ view: CUSTOM_VIEW });
      await expect(dispatch("inf:devices:custom:check", ["mini", "d1", "m1"])).resolves.toEqual(
        CUSTOM_VIEW,
      );
      await expect(dispatch("inf:devices:custom:discover", ["mini", "d1"])).resolves.toEqual([]);
      await expect(dispatch("inf:devices:custom:cancel", ["mini", "d1"])).resolves.toEqual({
        ok: true,
      });
      await expect(dispatch("inf:devices:custom:save", ["mini", "d1", false])).resolves.toEqual(
        CUSTOM_VIEW,
      );
      await expect(dispatch("inf:devices:custom:recheck", ["mini", "custom-1"])).resolves.toEqual(
        CUSTOM_VIEW,
      );

      const channels = asked.map((call) => call.channel);
      for (const expected of [
        "inf:sign-ins:start",
        "inf:sign-ins:answer",
        "inf:sign-ins:cancel",
        "inf:sign-ins:remove",
        "inf:sign-ins:forge",
        "inf:sign-ins:forge-cli",
        "inf:sign-ins:forge-key",
        "inf:sign-ins:forge-browser",
        "inf:sign-ins:forge-out",
        "inf:sign-ins:custom-address",
        "inf:sign-ins:custom-profiles",
        "inf:sign-ins:custom-review",
        "inf:sign-ins:custom-connect",
        "inf:sign-ins:custom-check",
        "inf:sign-ins:custom-discover",
        "inf:sign-ins:custom-cancel",
        "inf:sign-ins:custom-save",
        "inf:sign-ins:custom-recheck",
      ]) {
        expect(channels).toContain(expected);
      }
    } finally {
      signIns.dispose();
    }
  });
});
