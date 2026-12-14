import type { DeviceView } from "@shared/devices";
import {
  COMPUTER_TAILNET_CHANGE,
  DEFAULT_TAILSCALE_STATUS,
  type DeviceTailscale,
  type TailscaleStatus,
} from "@shared/tailscale";
import { describe, expect, it, vi } from "vitest";
import { DeviceTailscaleHub } from "./deviceTailscale";

function makeDevice(overrides: Partial<DeviceView> & { id: string; name: string }): DeviceView {
  return {
    kind: "work",
    inReach: true,
    pairedAt: 1,
    lastSeenAt: 1,
    ...overrides,
  } as DeviceView;
}

const RUNNING: TailscaleStatus = {
  enabled: true,
  state: "running",
  available: true,
  dnsName: "infinitary-mini.tail.ts.net",
  ips: ["100.64.0.10"],
};

const NEEDS_LOGIN: TailscaleStatus = {
  enabled: true,
  state: "needs-login",
  available: true,
  authUrl: "https://login.tailscale.com/a/abc123",
  ips: [],
};

const OFF: TailscaleStatus = {
  enabled: false,
  state: "off",
  available: true,
  ips: [],
};

const VERSION_WITH_TAILNET = {
  app: "1.0.0",
  contract: "16.0.0",
  takesWork: true,
  changes: [COMPUTER_TAILNET_CHANGE],
};

const VERSION_WITHOUT_TAILNET = {
  app: "0.9.0",
  contract: "16.0.0",
  takesWork: true,
  changes: [],
};

describe("DeviceTailscaleHub", () => {
  it("controls a headless work computer via work orders and emits live status updates", async () => {
    const devices: DeviceView[] = [makeDevice({ id: "work-1", name: "Linux Box", kind: "work" })];
    const emitted: DeviceTailscale[][] = [];
    const workAsk = vi.fn(async (_id: string, channel: string, args: unknown) => {
      if (channel === "inf:tailscale:set" && (args as [{ enabled: boolean }])[0].enabled) {
        return NEEDS_LOGIN;
      }
      return OFF;
    });
    const viewAsk = vi.fn();

    const hub = new DeviceTailscaleHub({
      devices: () => devices,
      work: {
        ask: workAsk,
        inReach: (id) => id === "work-1",
        version: (id) => (id === "work-1" ? VERSION_WITH_TAILNET : undefined),
        viewSupports: () => false,
      },
      hasView: () => false,
      viewWindows: { ask: viewAsk },
      emit: (_channel, payload) => emitted.push(payload as DeviceTailscale[]),
    });

    const started = await hub.setEnabled("work-1", true);
    expect(started).toEqual(NEEDS_LOGIN);
    expect(workAsk).toHaveBeenCalledWith("work-1", "inf:tailscale:set", [{ enabled: true }]);
    expect(viewAsk).not.toHaveBeenCalled();
    expect(hub.list()).toEqual([{ deviceId: "work-1", status: NEEDS_LOGIN }]);

    // Remote work computer finishes browser sign-in and pushes live status.
    hub.reportedFromWork("work-1", RUNNING);
    expect(hub.list()).toEqual([{ deviceId: "work-1", status: RUNNING }]);
    expect(emitted.at(-1)).toEqual([{ deviceId: "work-1", status: RUNNING }]);

    // A computer on the Tailscale app says so beside its status, and says so no longer once it leaves.
    hub.reportedFromWork("work-1", OFF, { privateNetwork: true });
    expect(hub.list()).toEqual([{ deviceId: "work-1", status: OFF, privateNetwork: true }]);
    hub.reportedFromWork("work-1", RUNNING, { privateNetwork: false });
    expect(hub.list()).toEqual([{ deviceId: "work-1", status: RUNNING }]);
    hub.reportedFromWork("work-1", RUNNING, { privateNetwork: true });
    hub.reportedFromWork("work-1", RUNNING);
    expect(hub.list()).toEqual([{ deviceId: "work-1", status: RUNNING }]);

    // Remote logout routes through work orders.
    const loggedOut = await hub.logout("work-1");
    expect(loggedOut).toEqual(OFF);
    expect(workAsk).toHaveBeenCalledWith("work-1", "inf:tailscale:logout", []);
  });

  it("prefers a capable controlling window, drops its status on disconnect, and refreshes from the work helper", async () => {
    const devices: DeviceView[] = [
      makeDevice({ id: "mac-1", name: "Studio", kind: "mac" }),
      makeDevice({ id: "view-1", name: "Air", kind: "view" }),
    ];
    let macWindowOpen = true;
    const workAsk = vi.fn(async (_id: string, channel: string) => {
      if (channel === "inf:tailscale:status") return NEEDS_LOGIN;
      return OFF;
    });
    const viewAsk = vi.fn(async (target: { deviceId: string }, channel: string) => {
      if (channel === "inf:devices:local-tailscale:set") {
        return { result: target.deviceId === "mac-1" ? RUNNING : NEEDS_LOGIN };
      }
      return { result: OFF };
    });

    const hub = new DeviceTailscaleHub({
      devices: () => devices,
      work: {
        ask: workAsk,
        inReach: (id) => id === "mac-1",
        version: (id) => (id === "mac-1" ? VERSION_WITH_TAILNET : undefined),
        viewSupports: (id, change) =>
          change === COMPUTER_TAILNET_CHANGE &&
          (id === "view-1" || (id === "mac-1" && macWindowOpen)),
      },
      hasView: (id) => id === "view-1" || (id === "mac-1" && macWindowOpen),
      viewWindows: { ask: viewAsk },
      emit: () => undefined,
    });

    // View-only computer routes through ViewWindows.
    expect(await hub.setEnabled("view-1", true)).toEqual(NEEDS_LOGIN);
    expect(viewAsk).toHaveBeenCalledWith(
      { deviceId: "view-1", name: "Air" },
      "inf:devices:local-tailscale:set",
      [{ enabled: true }],
    );

    // Dual-role Mac with window open prefers ViewWindows and ignores passive work report.
    expect(await hub.setEnabled("mac-1", true)).toEqual(RUNNING);
    expect(workAsk).not.toHaveBeenCalled();
    hub.reportedFromWork("mac-1", OFF);
    expect(hub.list().find((entry) => entry.deviceId === "mac-1")?.status).toEqual(RUNNING);

    // When the Mac's window disconnects, drop stale window status and ask the work helper inf:tailscale:status.
    // The Mac's own Tailscale app address stays: it belongs to the computer, not its window.
    hub.reportedFromView("mac-1", RUNNING, { privateNetwork: true });
    macWindowOpen = false;
    hub.devicesChanged();
    await vi.waitFor(() => {
      expect(workAsk).toHaveBeenCalledWith("mac-1", "inf:tailscale:status", []);
    });
    expect(hub.list().find((entry) => entry.deviceId === "mac-1")).toEqual({
      deviceId: "mac-1",
      status: NEEDS_LOGIN,
      privateNetwork: true,
    });

    // Subsequent remote logout routes through the work connection.
    expect(await hub.logout("mac-1")).toEqual(OFF);
    expect(workAsk).toHaveBeenCalledWith("mac-1", "inf:tailscale:logout", []);
  });

  it("gates routes on computer-tailnet capability, reports older devices unavailable, refuses phones/offline, and prunes removed devices", async () => {
    let devices: DeviceView[] = [
      makeDevice({ id: "mac-old-window", name: "Mixed Mac", kind: "mac" }),
      makeDevice({ id: "old-work", name: "Old Box", kind: "work" }),
      makeDevice({ id: "phone-1", name: "iPhone", kind: "view", system: "ios" }),
      makeDevice({ id: "offline-1", name: "Offline Box", kind: "work", inReach: false }),
    ];
    const workAsk = vi.fn(async () => RUNNING);
    const viewAsk = vi.fn();

    const hub = new DeviceTailscaleHub({
      devices: () => devices,
      work: {
        ask: workAsk,
        inReach: (id) => id === "mac-old-window" || id === "old-work",
        version: (id) =>
          id === "mac-old-window"
            ? VERSION_WITH_TAILNET
            : id === "old-work"
              ? VERSION_WITHOUT_TAILNET
              : undefined,
        viewSupports: () => false,
      },
      hasView: (id) => id === "mac-old-window",
      viewWindows: { ask: viewAsk },
      emit: () => undefined,
    });

    // Older window without computer-tailnet is skipped without calling viewWindows.ask; capable work helper handles it.
    expect(await hub.setEnabled("mac-old-window", true)).toEqual(RUNNING);
    expect(viewAsk).not.toHaveBeenCalled();
    expect(workAsk).toHaveBeenCalledWith("mac-old-window", "inf:tailscale:set", [
      { enabled: true },
    ]);

    // Older work computer without computer-tailnet is listed as unavailable with needsUpdate and refuses toggles cleanly.
    expect(hub.list().find((entry) => entry.deviceId === "old-work")).toEqual({
      deviceId: "old-work",
      status: {
        ...DEFAULT_TAILSCALE_STATUS,
        available: false,
      },
      needsUpdate: true,
    });
    await expect(hub.setEnabled("old-work", true)).rejects.toThrow(/update/i);

    await expect(hub.setEnabled("phone-1", true)).rejects.toThrow(/phones/i);
    await expect(hub.setEnabled("offline-1", true)).rejects.toThrow(/not connected/i);
    await expect(hub.setEnabled("missing", true)).rejects.toThrow(/no longer paired/i);

    // Removing the devices prunes their statuses.
    devices = [];
    hub.devicesChanged();
    expect(hub.list()).toEqual([]);
  });
});
