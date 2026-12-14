import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  HOME_ABANDON_ORDER,
  HOME_PACK_ORDER,
  HOME_REACH_ORDER,
  type HomeMoved,
  type HomeMoveOrderChannel,
  type HomeReachAnswer,
  homeMoveProgressSchema,
} from "@shared/homeMove";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  destination,
  filesUnder,
  finished,
  listensEverywhere,
  MINI_PIN,
  move,
  oldHome,
  ROOMY,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HomeKeyMismatchError } from "../devices/dial";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import type { ReachResult } from "./reach";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite backups and files crossing between two folders: five times
// the slowest test's fastest measured run (1.3 s), rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

/**
 * Outside request #386: after a move to a computer whose only offered address
 * the old Mac could not reach, the Mac's window was left with nothing. A move
 * checks the new computer answers, with the key it joined with, at an address
 * it would offer, before Move now and again before the stop.
 */
describe("the reach check before a move", () => {
  /** The destination's reach answer, and whether each address answers with its key, as a stand-in dial reads them. */
  function reaching(
    answer: HomeReachAnswer,
    answers: (address: string) => "key" | "other" | "none",
  ) {
    return {
      ask:
        (to: ReturnType<typeof destination>) =>
        async (_id: string, channel: string, args: unknown) =>
          channel === HOME_REACH_ORDER
            ? answer
            : JSON.parse(
                JSON.stringify(
                  await to.incoming.answer(
                    channel as HomeMoveOrderChannel,
                    JSON.parse(JSON.stringify(args)),
                  ),
                ),
              ),
      dial: async (address: string, pin: string) => {
        const said = answers(address);
        if (said === "other" || pin !== MINI_PIN) throw new HomeKeyMismatchError();
        if (said === "none") throw new Error("connect ECONNREFUSED");
      },
    };
  }

  it("keeps Move now off when that computer answers at none of its addresses, naming each address and why, with its firewall's command", async () => {
    const old = oldHome();
    const to = destination();
    const stand = reaching(
      {
        addresses: [
          { address: "172.31.254.77:47623", failure: "not-here" },
          { address: "10.0.0.5:47623" },
        ],
        firewall: { name: "ufw", port: 47623 },
      },
      // Nothing answers where it could not listen; another computer holds its other address.
      (address) => (address.startsWith("172.") ? "none" : "other"),
    );
    const { outgoing, orders } = move(old, to, { ask: stand.ask(to), dial: stand.dial });

    const ready = await outgoing.ready("mini");
    const line = {
      id: "reach",
      level: "blocks",
      text: `${m.devicesMoveReachNone({ computer: "Mac mini" })} ${m.devicesHomeFirewall({ computer: "Mac mini" })} To let them in, run this once in a terminal:`,
      tried: [
        {
          address: "172.31.254.77:47623",
          why: m.devicesMoveReachNotHere({ computer: "Mac mini" }),
        },
        { address: "10.0.0.5:47623", why: m.devicesMoveReachOtherKey() },
      ],
      way: "sudo ufw allow 47623/tcp",
    };
    expect(ready.gaps.filter((gap) => gap.level === "blocks")).toEqual([line]);
    expect(await outgoing.start("mini")).toEqual({ ok: false, text: line.text });
    expect(orders).not.toContain(HOME_PACK_ORDER);
  });

  // The review's question, answered by the captain: tell macOS's block on this Mac apart and say what to allow.
  it("says what to allow on this Mac when macOS kept it off the local network, and asks only when a local-network address failed", async () => {
    const old = oldHome();
    const to = destination();
    const stand = reaching(
      {
        addresses: [
          { address: "192.168.1.30:47623" },
          { address: "172.31.254.77:47623", failure: "not-here" },
        ],
      },
      () => "none",
    );
    let asked = 0;
    const { outgoing } = move(old, to, {
      ask: stand.ask(to),
      dial: stand.dial,
      localNetworkRefused: async () => {
        asked += 1;
        return true;
      },
    });
    const [line] = (await outgoing.ready("mini")).gaps.filter((gap) => gap.id === "reach");
    expect(line?.text).toBe(
      `${m.devicesMoveReachNone({ computer: "Mac mini" })} ${m.devicesMoveReachLocalNetwork({ computer: "Mac mini" })}`,
    );
    expect(asked).toBe(1);

    // Where only another computer answered, or nothing it offers is on the local network, macOS holds nothing.
    for (const [address, answers] of [
      ["192.168.1.30:47623", "other"],
      ["100.101.102.103:47623", "none"],
    ] as const) {
      const elsewhere = reaching({ addresses: [{ address }] }, () => answers);
      const { outgoing: again } = move(old, to, {
        ask: elsewhere.ask(to),
        dial: elsewhere.dial,
        localNetworkRefused: async () => {
          asked += 1;
          return true;
        },
      });
      const [said] = (await again.ready("mini")).gaps.filter((gap) => gap.id === "reach");
      expect(said?.text).toBe(m.devicesMoveReachNone({ computer: "Mac mini" }));
    }
    expect(asked).toBe(1);
  });

  it("fails the move before the stop when no address answers any more, keeping what arrived there", async () => {
    const old = oldHome();
    const to = destination();
    let reads = 0;
    const answer = { addresses: [{ address: "192.168.1.30:47213" }] };
    const stand = reaching(answer, () => "key");
    const orders: string[] = [];
    const { outgoing, progress, held, handOvers } = move(old, to, {
      speaksResume: () => true,
      ask: async (id, channel, args) => {
        orders.push(channel);
        // The click's check reaches it; by the stop its address went.
        if (channel === HOME_REACH_ORDER && ++reads > 1)
          return { addresses: [{ address: "192.168.1.30:47213", failure: "not-here" }] };
        return stand.ask(to)(id, channel, args);
      },
      dial: async (address, pin) => {
        if (reads > 1) throw new Error("connect ECONNREFUSED");
        await stand.dial(address, pin);
      },
    });
    expect((await outgoing.start("mini")).ok).toBe(true);
    const tried: Omit<ReachResult, "answered"> = {
      tried: [{ address: "192.168.1.30:47213", why: { kind: "listen", failure: "not-here" } }],
    };
    expect(await finished(progress)).toMatchObject({
      stage: "failed",
      text: HOME_MOVE_WORDS.failed("Mac mini", HOME_MOVE_WORDS.reachNoneSaid("Mac mini", tried)),
    });
    expect(HOME_MOVE_WORDS.reachNoneSaid("Mac mini", tried)).toBe(
      `${m.devicesMoveReachNone({ computer: "Mac mini" })} ${m.devicesMoveReachAt({ address: "192.168.1.30:47213", why: m.devicesMoveReachNotHere({ computer: "Mac mini" }) })}`,
    );
    // The first mate never stopped, and that computer keeps what arrived for the next move.
    expect(held).toEqual([]);
    expect(handOvers).toEqual([]);
    expect(orders).not.toContain(HOME_ABANDON_ORDER);
    expect(orders.filter((order) => order === HOME_REACH_ORDER)).toHaveLength(2);
    expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR)).length).toBeGreaterThan(0);
  });

  it("says why a move failed before the stop in words a window reads, keeping the firewall's command, however many addresses it tried", async () => {
    const old = oldHome();
    const to = destination();
    let reads = 0;
    const stand = reaching({ addresses: [{ address: "192.168.1.30:47623" }] }, () => "key");
    // Every address a computer may offer, each held by another program, behind ufw.
    const late: HomeReachAnswer = {
      addresses: Array.from({ length: 9 }, (_, index) => ({
        address: `192.168.${index + 1}.30:47623`,
        failure: "in-use" as const,
      })),
      firewall: { name: "ufw", port: 47623 },
    };
    const { outgoing, progress } = move(old, to, {
      speaksResume: () => true,
      ask: async (id, channel, args) =>
        channel === HOME_REACH_ORDER && ++reads > 1 ? late : stand.ask(to)(id, channel, args),
      dial: async (address, pin) => {
        if (reads > 1) throw new Error("connect ECONNREFUSED");
        await stand.dial(address, pin);
      },
    });
    expect((await outgoing.start("mini")).ok).toBe(true);
    const failed = await finished(progress);
    // The window's preload drops a step its schema refuses, which would leave Settings saying nothing.
    expect(homeMoveProgressSchema.safeParse(failed).success).toBe(true);
    expect(failed.stage).toBe("failed");
    expect(failed.text).toContain("sudo ufw allow 47623/tcp");
    expect(failed.text).toContain(m.devicesMoveReachNone({ computer: "Mac mini" }));
  });

  it("keeps a given address only when the destination answers there at Move now and before the stop", async () => {
    const offered = "192.168.1.30:47213";
    const given = "192.168.1.12:47624";
    const outcomes = ["other", "none", "key"] as const;
    for (const atClick of outcomes) {
      for (const beforeStop of outcomes) {
        const to = destination();
        let outcome = atClick;
        let asks = 0;
        const stand = reaching({ addresses: [{ address: offered }] }, (address) =>
          address === given ? outcome : "none",
        );
        const told: HomeMoved[] = [];
        const { outgoing, progress, handOvers, held } = move(oldHome(), to, {
          speaksAddedAddress: () => true,
          ask: async (id, channel, args) => {
            if (channel === HOME_REACH_ORDER && ++asks === 3) outcome = beforeStop;
            return stand.ask(to)(id, channel, args);
          },
          dial: stand.dial,
          tellMoved: async (moved) => {
            told.push(moved);
          },
        });
        const added = join(to.homeData, "devices", "added-addresses.json");
        const ready = await outgoing.ready("mini", undefined, given);
        expect(ready.addressCheck).toBe(
          atClick === "key" ? "reached" : atClick === "other" ? "other-key" : "no-answer",
        );
        expect(ready.gaps.some((gap) => gap.id === "reach")).toBe(atClick !== "key");
        expect(existsSync(added)).toBe(false);
        const start = await outgoing.start("mini", undefined, given);
        expect(start.ok).toBe(atClick === "key");
        if (atClick === "key")
          expect((await finished(progress)).stage).toBe(beforeStop === "key" ? "moved" : "failed");
        else
          expect(start.text).toBe(
            atClick === "other"
              ? m.settingsControllingReachOtherKey({ name: "Mac mini", address: given })
              : m.settingsControllingReachNoAnswer({ address: given }),
          );
        if (atClick === "key" && beforeStop === "key") {
          const [address] = JSON.parse(readFileSync(added, "utf8")).added;
          expect(address).toMatchObject({ address: given });
          expect(handOvers.map((handOver) => handOver?.grant.at)).toEqual([given]);
          expect(told.map(({ addresses }) => addresses)).toEqual([[given, offered]]);
        } else {
          expect(existsSync(added)).toBe(false);
          expect(handOvers).toEqual([]);
          expect(told).toEqual([]);
          expect(held).toEqual([]);
        }
      }
    }
  });

  it("keeps the no-network-address blocker when the Ready list cannot offer a check", async () => {
    const to = destination();
    to.incoming = new IncomingHomeMove({
      homeData: to.homeData,
      arrivingDir: join(to.homeData, "work", HOME_ARRIVING_DIR),
      homeDir: to.homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => [],
      reach: listensEverywhere(() => []),
      background: true,
      free: () => ROOMY,
      startHome: async () => true,
      log: () => {},
    });
    const stand = reaching({ addresses: [] }, () => "none");
    const { outgoing } = move(oldHome(), to, {
      speaksAddedAddress: () => true,
      ask: stand.ask(to),
      dial: stand.dial,
    });
    const { gaps } = await outgoing.ready("mini");
    expect(gaps.filter((gap) => gap.level === "blocks").map((gap) => gap.id)).toEqual([
      "addresses",
    ]);
  });

  it("puts the addresses that answered first in the new grant and in what every device is told", async () => {
    const old = oldHome();
    const to = destination();
    const offered = ["172.31.254.77:47623", "192.168.1.30:47623"];
    to.incoming = new IncomingHomeMove({
      homeData: to.homeData,
      arrivingDir: join(to.homeData, "work", HOME_ARRIVING_DIR),
      homeDir: to.homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => offered,
      reach: listensEverywhere(() => offered),
      background: true,
      free: () => ROOMY,
      startHome: async () => true,
      log: () => {},
    });
    const told: HomeMoved[] = [];
    const { outgoing, progress, handOvers } = move(old, to, {
      dial: async (address) => {
        if (address !== "192.168.1.30:47623") throw new Error("connect ETIMEDOUT");
      },
      tellMoved: async (moved) => {
        told.push(moved);
      },
    });
    expect((await outgoing.ready("mini")).gaps.map((gap) => gap.id)).not.toContain("reach");
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(handOvers).toEqual([
      expect.objectContaining({
        grant: expect.objectContaining({ at: "192.168.1.30:47623", also: ["172.31.254.77:47623"] }),
      }),
    ]);
    expect(told.map((moved) => moved.addresses)).toEqual([
      ["192.168.1.30:47623", "172.31.254.77:47623"],
    ]);
  });
  // Part of #386: a Linux guest reached only over its built-in Tailscale.
  it("reaches a Tailscale address through this computer's built-in Tailscale as a window would, says it answered over Tailscale, and carries it first", async () => {
    const old = oldHome();
    const to = destination();
    const tailnetAt = "100.64.0.42:47623";
    const tailnetName = "infinitary-mac-mini.tail1234.ts.net:47623";
    const offered = ["172.31.254.77:47623", tailnetAt, tailnetName];
    to.incoming = new IncomingHomeMove({
      homeData: to.homeData,
      arrivingDir: join(to.homeData, "work", HOME_ARRIVING_DIR),
      homeDir: to.homeDir,
      claudeDir: null,
      appVersion: VERSION,
      addresses: () => offered,
      reach: listensEverywhere(() => offered),
      background: true,
      free: () => ROOMY,
      startHome: async () => true,
      log: () => {},
    });
    const throughTailscale: string[] = [];
    const told: HomeMoved[] = [];
    const { outgoing, progress, handOvers } = move(old, to, {
      // Nothing answers directly: the guest's own address is behind the Windows PC.
      dial: async () => {
        throw new Error("connect ETIMEDOUT");
      },
      dialTailscale: () => async (address, pin) => {
        throughTailscale.push(address);
        if (pin !== MINI_PIN) throw new HomeKeyMismatchError();
        if (address !== tailnetAt) throw new Error("connect ECONNREFUSED");
      },
      tellMoved: async (moved) => {
        told.push(moved);
      },
    });
    const ready = await outgoing.ready("mini");
    expect(ready.gaps.filter((gap) => gap.level === "blocks")).toEqual([]);
    expect(ready.gaps.find((gap) => gap.id === "reached")?.text).toBe(
      m.devicesMoveReachedTailscale({ computer: "Mac mini", address: tailnetAt }),
    );
    // Only a Tailscale address goes through it, as a window's dial sends only those.
    expect([...new Set(throughTailscale)].sort()).toEqual([tailnetAt, tailnetName]);
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(handOvers).toEqual([
      expect.objectContaining({
        grant: expect.objectContaining({
          at: tailnetAt,
          also: ["172.31.254.77:47623", tailnetName],
        }),
      }),
    ]);
    expect(told.map((moved) => moved.addresses)).toEqual([
      [tailnetAt, "172.31.254.77:47623", tailnetName],
    ]);
  });

  it("names an address that answered directly without Tailscale, and keeps Move now off for a Tailscale address while this computer's built-in Tailscale is off or another computer answers through it", async () => {
    const old = oldHome();
    const to = destination();
    const direct = reaching({ addresses: [{ address: "192.168.1.30:47623" }] }, () => "key");
    const { outgoing } = move(old, to, { ask: direct.ask(to), dial: direct.dial });
    expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "reached")?.text).toBe(
      m.devicesMoveReached({ computer: "Mac mini", address: "192.168.1.30:47623" }),
    );

    const tailnetAt = "100.64.0.42:47623";
    const stand = reaching({ addresses: [{ address: tailnetAt }] }, () => "none");
    for (const [dialTailscale, why] of [
      [() => null, m.devicesMoveReachRefused()],
      [
        () => async () => {
          throw new HomeKeyMismatchError();
        },
        m.devicesMoveReachOtherKey(),
      ],
    ] as const) {
      const { outgoing: off } = move(old, to, {
        ask: stand.ask(to),
        dial: stand.dial,
        dialTailscale,
      });
      const gaps = (await off.ready("mini")).gaps;
      expect(gaps.map((gap) => gap.id)).not.toContain("reached");
      expect(gaps.find((gap) => gap.id === "reach")).toMatchObject({
        level: "blocks",
        tried: [{ address: tailnetAt, why }],
      });
      expect((await off.start("mini")).ok).toBe(false);
    }
  });
});

/**
 * Formal verification, bounded check (#386): Move now starts, and the stop
 * comes, only after an address answered with that computer's own key,
 * directly or through this computer's built-in Tailscale. Every case up to
 * two addresses in both checks, and up to three in the click's check, each
 * answering with that computer's key, with another key, or not at all; and
 * every case of a Tailscale address answering each of those ways directly and
 * through built-in Tailscale, on or off, in both checks, alone or beside an
 * address of its own, runs through the real `OutgoingHomeMove`; the expected
 * answer is read from the case itself.
 */
describe("Move now and the stop wait for an address that answered with that computer's key", () => {
  type Said = "key" | "other" | "none";
  const SAID: readonly Said[] = ["key", "other", "none"];
  function every(length: number): Said[][] {
    if (length === 0) return [[]];
    return every(length - 1).flatMap((rest) => SAID.map((said) => [...rest, said]));
  }
  /** How a Tailscale address answers in one check: directly, then through built-in Tailscale. */
  type Tailnet = { direct: Said; through: Said };
  const TAILNET: readonly Tailnet[] = SAID.flatMap((direct) =>
    SAID.map((through) => ({ direct, through })),
  );
  type Case = {
    click: Said[];
    stop: Said[];
    tailnet?: { click: Tailnet; stop: Tailnet; on: boolean };
  };
  const cases: Case[] = [];
  for (const length of [1, 2])
    for (const click of every(length))
      for (const stop of every(length)) cases.push({ click, stop });
  for (const click of every(3)) cases.push({ click, stop: click });
  for (const on of [true, false]) {
    for (const click of TAILNET)
      for (const stop of TAILNET) cases.push({ click: [], stop: [], tailnet: { click, stop, on } });
    for (const own of every(1))
      for (const tailnet of TAILNET)
        cases.push({ click: own, stop: own, tailnet: { click: tailnet, stop: tailnet, on } });
  }
  const TAILNET_AT = "100.64.0.42:47623";
  /** Whether a check, read from the case alone, finds an address that answered with that computer's key. */
  function answers(own: Said[], tailnet: Tailnet | undefined, on: boolean): boolean {
    if (own.includes("key")) return true;
    return tailnet !== undefined && (tailnet.direct === "key" || (on && tailnet.through === "key"));
  }

  // Five times its fastest measured run (4.5 s), rounded up (docs/test-cohorts.md).
  it(`holds for each of the ${cases.length} cases`, { timeout: 25_000 }, async () => {
    const userData = scratchDir("infinitary-home-move-reach-cases-");
    mkdirSync(join(userData, "devices"), { recursive: true });
    writeFileSync(join(userData, "devices", "devices.json"), "[]\n");
    const old = oldHome();
    const to = destination();
    const refuse = (said: Said | undefined, pin: string) => {
      if (said === "other" || pin !== MINI_PIN) throw new HomeKeyMismatchError();
      if (said === "none") throw new Error("connect ECONNREFUSED");
    };
    for (const { click, stop, tailnet } of cases) {
      const own = click.map((_, index) => `10.0.0.${index + 1}:47623`);
      const addresses = tailnet ? [...own, TAILNET_AT] : own;
      let checks = 0;
      let stopped = false;
      const now = () =>
        checks > 1
          ? { own: stop, tailnet: tailnet?.stop }
          : { own: click, tailnet: tailnet?.click };
      // A record of one file and no project, so each case is quick to copy.
      const { outgoing } = move(old, to, {
        userData,
        projects: () => [],
        providers: () => [],
        stagingDir: join(userData, "home-moving"),
        ask: async (_id, channel) => {
          if (channel === "inf:home:ready")
            return {
              appVersion: VERSION,
              freeBytes: ROOMY,
              addresses,
              ownRecord: false,
              firstMateRunning: false,
              background: true,
            };
          if (channel === HOME_REACH_ORDER) {
            checks++;
            return { addresses: addresses.map((address) => ({ address })) };
          }
          if (channel === HOME_ABANDON_ORDER) return { dropped: true };
          return { kept: 1 };
        },
        dial: async (address, pin) => {
          const { own: said, tailnet: at } = now();
          refuse(address === TAILNET_AT ? at?.direct : said[own.indexOf(address)], pin);
        },
        dialTailscale: () =>
          tailnet?.on
            ? async (address, pin) => {
                const at = now().tailnet;
                // A window's dial sends only a Tailscale address through it.
                refuse(address === TAILNET_AT ? at?.through : "none", pin);
              }
            : null,
        quiesce: async () => {
          stopped = true;
          // The stop is what this check reads: the move ends there.
          throw new Error("stopped");
        },
      });
      const started = await outgoing.start("mini");
      if (started.ok) await vi.waitFor(() => expect(outgoing.moving()).toBe(false));
      const on = tailnet?.on ?? false;
      const clickAnswers = answers(click, tailnet?.click, on);
      expect({ click, stop, tailnet, started: started.ok, stopped }).toEqual({
        click,
        stop,
        tailnet,
        started: clickAnswers,
        stopped: clickAnswers && answers(stop, tailnet?.stop, on),
      });
    }
  });
});
