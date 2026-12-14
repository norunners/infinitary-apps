import { join } from "node:path";
import { KEEP_BOTH } from "@shared/firstMateRoles";
import type { HomeDialAsk } from "@shared/homeMove";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  destination,
  finished,
  MINI_PIN,
  move,
  oldHome,
  ROOMY,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { HomeDialTimeoutError, HomeKeyMismatchError } from "../devices/dial";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import { type DevicesReachHost, devicesDialAt, devicesReach } from "./devicesReach";
import { answerDial } from "./reach";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Your other devices check the new computer too (outside request #386: the
 * Mac's window was left empty after a move its home could reach but the Mac
 * could not). The captain's answer: a device that could not reach it warns
 * on the Ready list, and Move now still goes.
 */
describe("your devices check the computer the first mate moves to", () => {
  const LISTENS = ["192.168.1.30:47623", "100.64.0.9:47623"];
  const DEVICES = [
    { id: "mini", kind: "work", name: "Mac mini" },
    { id: "air", kind: "view", name: "MacBook Air" },
    { id: "linux", kind: "work", name: "Linux box" },
    // A Mac whose window and work both follow the first mate after the move.
    { id: "studio", kind: "mac", name: "Mac Studio" },
    { id: "phone", kind: "view", name: "iPhone", system: "ios" },
    // A phone whose app is older than its answer.
    { id: "ipad", kind: "view", name: "iPad", system: "ios" },
    { id: "old", kind: "work", name: "Old laptop" },
    { id: "slow", kind: "work", name: "Office PC" },
  ] as const;

  // Real git and the move's copy across both sides to its end; five times its fastest measured run (1.5 s), rounded up to a whole 5 s (docs/test-cohorts.md).
  it("names who reached it, warns of each device that reached none of its addresses, names who was not checked, and Move now still goes", {
    timeout: 10_000,
  }, async () => {
    const old = oldHome();
    const to = destination();
    // Mac mini listens at two addresses, and cannot at a third it does not hold.
    to.incoming = new IncomingHomeMove({
      homeData: to.homeData,
      arrivingDir: join(to.homeData, "work", HOME_ARRIVING_DIR),
      homeDir: to.homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => [...LISTENS, "172.31.254.77:47623"],
      reach: {
        answer: async () => ({
          addresses: [
            ...LISTENS.map((address) => ({ address })),
            { address: "172.31.254.77:47623", failure: "not-here" as const },
          ],
        }),
        close: () => {},
      },
      background: true,
      free: () => ROOMY,
      startHome: async () => true,
      log: () => {},
    });
    // What each device's own dial meets at each address.
    const meets: Record<string, (address: string) => Error | null> = {
      air: () => null,
      // The phone reaches only the second address.
      phone: (address) => (address === LISTENS[1] ? null : new Error("connect ECONNREFUSED")),
      linux: () => new HomeDialTimeoutError("no answer in 5000 ms"),
      // Its work reaches only the first address and its window only the second.
      "studio:work": (address) =>
        address === LISTENS[0] ? null : new Error("connect ECONNREFUSED"),
      "studio:window": (address) => (address === LISTENS[1] ? null : new HomeKeyMismatchError()),
    };
    const asked: { device: string; ask: HomeDialAsk }[] = [];
    const answer = (device: string, ask: HomeDialAsk) => {
      asked.push({ device, ask });
      return answerDial(ask, async (address) => {
        const met = meets[device]?.(address);
        if (met) throw met;
      });
    };
    const host: DevicesReachHost = {
      devices: () => DEVICES,
      work: {
        // Old laptop is not connected; Office PC answers nothing in time.
        speaks: (id) => ["mini", "linux", "studio", "slow"].includes(id),
        ask: (id, ask) =>
          id === "slow" ? new Promise(() => {}) : answer(id === "studio" ? "studio:work" : id, ask),
      },
      window: {
        // A phone is never asked as a window, even where this says it could be.
        speaks: (id) => ["air", "studio", "phone", "ipad"].includes(id),
        ask: (id, _name, ask) => answer(id === "studio" ? "studio:window" : id, ask),
      },
      // A phone answers once its hello lists home-move-reach-phone (task INF-10525's goal 1).
      phone: {
        speaks: (id) => id === "phone",
        ask: (id, _name, ask) => answer(id, ask),
      },
    };
    const { outgoing, progress } = move(old, to, {
      devicesReach: (deviceId, ask) => devicesReach(host, deviceId, ask, 200),
      // Mac mini can keep an address given on the Ready list.
      speaksAddedAddress: () => true,
    });

    const ready = await outgoing.ready("mini", KEEP_BOTH, undefined, { devices: true });
    expect(ready.gaps.filter((gap) => gap.id.startsWith("device"))).toEqual([
      {
        id: "devices-reached",
        level: "notes",
        text: m.devicesMoveReachDevices({
          devices: formatList(["MacBook Air", "iPhone"]),
          computer: "Mac mini",
        }),
      },
      {
        id: "device-reach-linux",
        level: "notes",
        tone: "warn",
        text: m.devicesMoveReachDeviceNone({ device: "Linux box", computer: "Mac mini" }),
        tried: LISTENS.map((address) => ({ address, why: m.devicesMoveReachNoAnswer() })),
      },
      {
        id: "device-reach-studio",
        level: "notes",
        tone: "warn",
        text: m.devicesMoveReachDeviceNone({ device: "Mac Studio", computer: "Mac mini" }),
        tried: [
          { address: LISTENS[0], why: m.devicesMoveReachOtherKey() },
          { address: LISTENS[1], why: m.devicesMoveReachRefused() },
        ],
      },
      {
        id: "devices-unchecked",
        level: "notes",
        text: m.devicesMoveReachUnchecked({
          // In the order Settings -> Devices lists them, joined as the window's language joins a list.
          devices: formatList(["iPad", "Old laptop", "Office PC"]),
          computer: "Mac mini",
        }),
      },
    ]);
    expect(ready.gaps.filter((gap) => gap.level === "blocks")).toEqual([]);
    // Each device dials only where Mac mini listens, pinned to the key Mac mini joined with; the older iPad is never asked.
    const askedDevices = ["air", "linux", "phone", "studio:window", "studio:work"].sort();
    expect(asked.map(({ device }) => device).sort()).toEqual(askedDevices);
    for (const each of asked) expect(each.ask).toEqual({ addresses: LISTENS, pin: MINI_PIN });

    // The takeover list and Look for space read the list without them, and ask no device.
    asked.length = 0;
    const plain = await outgoing.ready("mini");
    expect(plain.gaps.filter((gap) => gap.id.startsWith("device"))).toEqual([]);
    expect(asked).toEqual([]);

    // An address given on the Ready list, such as a forwarded port, goes first in their ask, as in the old home's own dial.
    asked.length = 0;
    const given = "203.0.113.5:40123";
    await outgoing.ready("mini", KEEP_BOTH, given, { devices: true });
    expect(asked.map(({ device }) => device).sort()).toEqual(askedDevices);
    for (const each of asked)
      expect(each.ask).toEqual({ addresses: [given, ...LISTENS], pin: MINI_PIN });

    // Move now goes, and asks no device again.
    asked.length = 0;
    expect((await outgoing.start("mini")).ok).toBe(true);
    // start answers before the move ends; its copy would otherwise write into
    // both homes' scratch folders after the file's cleanup removed them.
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(asked).toEqual([]);
  });

  // An answer lists at most nine addresses (homeReachAnswerSchema), and an ask carries at most nine (homeDialAskSchema).
  it("dials a given address first and once, within the nine addresses an ask carries", () => {
    const own = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `192.168.1.${n}:47623`);
    const answer = {
      addresses: [
        ...own.map((address) => ({ address })),
        { address: "172.31.254.77:47623", failure: "not-here" as const },
      ],
    };
    // A forwarded port it does not list goes first, and the ask stays at nine.
    expect(
      devicesDialAt(
        { addresses: [...answer.addresses.slice(0, 8), { address: "10.0.0.9:47623" }] },
        "203.0.113.5:40123",
      ),
    ).toEqual(["203.0.113.5:40123", ...own]);
    // An address it lists, given again, is dialed once, first; one it cannot listen at is not dialed.
    expect(devicesDialAt(answer, "192.168.1.3:47623")).toEqual([
      "192.168.1.3:47623",
      "192.168.1.1:47623",
      "192.168.1.2:47623",
      "192.168.1.4:47623",
      "192.168.1.5:47623",
      "192.168.1.6:47623",
      "192.168.1.7:47623",
      "192.168.1.8:47623",
    ]);
  });
});
