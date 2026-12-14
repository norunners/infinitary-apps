import type { DeviceView } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { ANNOUNCE_SERVICE, announcedFor, dnsSdAnnounceArgs, HomeAnnouncement } from "./announce";
import { avahiAnnounceArgs } from "./avahi";
import type { DnsSdRun } from "./dnsSd";

/**
 * INF-64 piece 1: while a phone is on the list, this Mac announces itself
 * over Bonjour so the phone can find it again (docs/devices.md, "Announcing
 * to devices"); INF-95: so does a Linux home, with Avahi; INF-4207 piece 1:
 * so it does for a computer that dials it at an address. Against a stand-in
 * for dns-sd or avahi-publish in memory; never the system's own.
 */

const device = (
  kind: DeviceView["kind"],
  system?: DeviceView["system"],
  onThisMac = false,
): DeviceView =>
  ({
    id: kind + (system ?? "") + (onThisMac ? "-here" : ""),
    kind,
    name: "X",
    pairedAt: 1,
    onThisMac,
    ...(system ? { system } : {}),
  }) as DeviceView;

/** Another user on this Mac, or a second app here: it dials loopback, never an address. */
const here = (kind: DeviceView["kind"]) => device(kind, "macos", true);

function announcer(
  args: (name: string, port: number) => readonly string[] = dnsSdAnnounceArgs,
  name = "Kun’s Mac mini",
) {
  const started: string[][] = [];
  const stopped: number[] = [];
  const run: DnsSdRun = (args) => {
    started.push([...args]);
    const at = started.length - 1;
    return { stop: () => stopped.push(at) };
  };
  const announcement = new HomeAnnouncement({
    run,
    args,
    name: async () => name,
    port: 47623,
  });
  return { announcement, started, stopped };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("announcing to a phone", () => {
  // INF-64 piece 2: Nearby must find the first phone's Mac before that phone is paired.
  it("announces while a direct invitation is open, then stops unless a phone joined", async () => {
    const { announcement, started, stopped } = announcer();
    announcement.devicesChanged([], true);
    await settle();
    expect(started).toHaveLength(1);
    announcement.devicesChanged([], false);
    expect(stopped).toEqual([0]);
    announcement.devicesChanged([], true);
    await settle();
    announcement.devicesChanged([device("view", "ios")], false);
    expect(started).toHaveLength(2);
    expect(stopped).toEqual([0]);
    announcement.devicesChanged([], false);
    expect(stopped).toEqual([0, 1]);
    announcement.dispose();
  });

  it("announces under this Mac's name at the connection's port while a phone is on the list, and once", async () => {
    const { announcement, started } = announcer();
    announcement.devicesChanged([here("work")]);
    await settle();
    expect(started).toEqual([]);
    announcement.devicesChanged([here("work"), device("view", "ios")]);
    announcement.devicesChanged([device("view", "ios"), device("view", "ios")]);
    await settle();
    expect(started).toEqual([["-R", "Kun’s Mac mini", ANNOUNCE_SERVICE, "local.", "47623"]]);
  });

  // INF-95: a Linux home announces the same service with Avahi, so a phone paired to it finds it again.
  it("asks a Linux home's avahi-publish for the same service under its name at the connection's port", async () => {
    const { announcement, started } = announcer(avahiAnnounceArgs, "studio");
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    expect(started).toEqual([["--no-fail", "--service", "studio", ANNOUNCE_SERVICE, "47623"]]);
    announcement.dispose();
  });

  it("stops once the last phone is gone, and again announces when a phone joins", async () => {
    const { announcement, started, stopped } = announcer();
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    announcement.devicesChanged([device("view", "ios")]);
    expect(stopped).toEqual([]);
    announcement.devicesChanged([here("mac")]);
    expect(stopped).toEqual([0]);
    expect(announcement.announcing).toBe(false);
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    expect(started).toHaveLength(2);
    announcement.dispose();
    expect(stopped).toEqual([0, 1]);
  });

  // INF-4207 piece 1: a Mac's window and a computer that runs work find their home by
  // its announcement after its address moved, so it is made for them too.
  it("announces for a computer that dials this one at an address, never for one here or on this computer's own SSH", async () => {
    const { announcement, started, stopped } = announcer();
    const onSsh = new Set(["work-ssh"]);
    const sshComputer = { ...device("work", "macos"), id: "work-ssh" };
    announcement.devicesChanged([here("work"), here("view"), sshComputer], false, onSsh);
    await settle();
    expect(started).toEqual([]);
    announcement.devicesChanged([here("work"), sshComputer, device("work", "linux")], false, onSsh);
    await settle();
    expect(started).toEqual([["-R", "Kun’s Mac mini", ANNOUNCE_SERVICE, "local.", "47623"]]);
    announcement.devicesChanged([here("work"), device("mac", "macos")], false, onSsh);
    await settle();
    expect(started).toHaveLength(1);
    expect(stopped).toEqual([]);
    announcement.devicesChanged([here("work"), sshComputer], false, onSsh);
    expect(stopped).toEqual([0]);
    announcement.dispose();
  });

  it("starts nothing when the phone left before the name was read, and nothing where dns-sd is missing", async () => {
    const { announcement, started } = announcer();
    announcement.devicesChanged([device("view", "ios")]);
    announcement.devicesChanged([]);
    await settle();
    expect(started).toEqual([]);
    const none = new HomeAnnouncement({
      run: null,
      args: dnsSdAnnounceArgs,
      name: async () => "x",
      port: 1,
    });
    none.devicesChanged([device("view", "ios")]);
    expect(none.announcing).toBe(false);
  });

  it("announces again, later each time, after a run ended by itself while a phone is listed", async () => {
    const ends: Array<() => void> = [];
    const waits: number[] = [];
    const fires: Array<() => void> = [];
    let starts = 0;
    const run: DnsSdRun = (_args, heard) => {
      starts += 1;
      ends.push(() => heard.ended(false));
      return { stop: () => {} };
    };
    const announcement = new HomeAnnouncement({
      run,
      args: dnsSdAnnounceArgs,
      name: async () => "Mini",
      port: 1,
      later: (ms, fire) => {
        waits.push(ms);
        fires.push(fire);
        return () => {};
      },
    });
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    ends[0]?.();
    expect(announcement.announcing).toBe(false);
    fires[0]?.();
    await settle();
    expect(starts).toBe(2);
    ends[1]?.();
    expect(waits).toEqual([5_000, 10_000]);
    // The phone left while it waited: nothing starts.
    announcement.devicesChanged([]);
    fires[1]?.();
    await settle();
    expect(starts).toBe(2);
  });

  it("is final once disposed: a later change on the list starts nothing", async () => {
    const { announcement, started, stopped } = announcer();
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    announcement.dispose();
    expect(stopped).toEqual([0]);
    announcement.devicesChanged([device("view", "ios")]);
    await settle();
    expect(started).toHaveLength(1);
    expect(announcement.announcing).toBe(false);
  });
});

// The approved remote allow list (docs/managed-policy.md, "Remote access by
// kind"): the announcement goes on for each paired device whose own kind the
// organization still allows over the network, and stops for the rest.
describe("the announcement under an organization's list", () => {
  const allowing =
    (...kinds: string[]) =>
    (kind: string) =>
      kinds.includes(kind);
  const phone = device("view", "ios");
  const window = device("view", "macos");
  const work = device("work", "macos");
  const paired = [phone, window, work, here("work")];

  it("keeps announcing for a phone while only phones are allowed", () => {
    expect(announcedFor(paired, allowing("phones"))).toEqual([phone]);
  });

  it("keeps announcing for a window while only windows are allowed", () => {
    expect(announcedFor(paired, allowing("computer-windows"))).toEqual([window]);
  });

  it("announces for no one while only other users here are allowed, who never dial an address", () => {
    expect(announcedFor(paired, allowing("this-computer-users"))).toEqual([]);
  });
});
