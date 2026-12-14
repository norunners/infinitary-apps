import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  FILES_PER_ORDER,
  HOME_ABANDON_ORDER,
  HOME_ARRIVE_ORDER,
  HOME_MOVE_MANIFEST_LINES,
  HOME_MOVE_ORDERS_IN_FLIGHT,
  HOME_MOVE_STEPS,
  HOME_PACK_ORDER,
  HOME_PROGRAMS_ORDER,
  HOME_REACH_ORDER,
  type HomeMoveOrderChannel,
  type HomeMoveProgress,
  moveShare,
  type RecordFile,
} from "@shared/homeMove";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { moveOutOfReach } from "@shared/recordBar";
import { describe, expect, it, vi } from "vitest";
import { setup as cardServiceSetup } from "../../../tests/helpers/cardServiceHarness";
import {
  destination,
  filesUnder,
  finished,
  move,
  oldHome,
  ownRecord,
  sh,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError } from "../connection/connection";
import type { CoreServices } from "../coreServices";
import { readHomeNumber } from "../devices/homeNumber";
import { DevicePairing } from "../devices/pairing";
import type { CoreEventSink } from "../events";
import { openDatabase } from "../storage/db";
import { TaskService } from "../tasks/taskService";
import { HOME_ARRIVING_DIR } from "./arriving";
import { leaveBehind } from "./leaveBehind";
import { START_HERE_OFFER_MS } from "./outgoing";
import { PACK_BYTES, packBytes, readLines, readManifest } from "./packs";
import { movePending } from "./pendingMove";
import { MOVED_AWAY_DIR, restoreAside, setAsideRecord } from "./record";
import {
  askSignInsAgain,
  keepSignInsToAsk,
  SIGN_IN_AGAIN_CARD,
  SIGN_IN_AGAIN_FILE,
  type SignInToAsk,
} from "./signInAgain";
import { askSignInsAgainAt } from "./wiring";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite backups and files crossing between two folders: five times
// the slowest test's fastest measured run (1.3 s), rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

describe("moving the first mate to a computer that runs work", () => {
  it("carries the whole record with the next home number, keeps each task's key, and clones each project with its branches", async () => {
    const old = oldHome();
    const to = destination();
    const { outgoing, progress, handOvers, held } = move(old, to);

    // Nothing signed in here crosses: beside where the devices go first, the only line says the captain signs in again there.
    expect((await outgoing.ready("mini")).gaps).toEqual([
      {
        id: "reached",
        level: "notes",
        text: HOME_MOVE_WORDS.reached("Mac mini", "192.168.1.30:47213"),
      },
      { id: "sign-ins", level: "notes", text: HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude"]) },
    ]);
    expect(await outgoing.start("mini")).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.started("Mac mini"),
    });
    expect(await finished(progress)).toMatchObject({ stage: "moved" });

    // The old home stopped acting before the last copy, and hands over the grant of a computer that controls and runs work.
    expect(held).toEqual([HOME_MOVE_WORDS.holding("Mac mini")]);
    expect(handOvers).toEqual([
      expect.objectContaining({
        homeNumber: 2,
        name: "Mac mini",
        grant: expect.objectContaining({
          at: "192.168.1.30:47213",
          homeKey: "pin-of-the-home",
          kind: "mac",
        }),
      }),
    ]);
    expect(readHomeNumber(join(to.homeData, "devices"))).toBe(2);
    const db = openDatabase(to.homeData);
    const landed = new TaskService({ db, now: () => 5_000 }).get("task-1");
    const repo = db.prepare("SELECT path FROM repos WHERE id = 'r1'").get() as { path: string };
    db.close();
    expect(landed?.key).toBe(old.key);
    expect(
      readFileSync(join(to.homeData, "crewmates", "task-1", "sessions", "one.jsonl"), "utf8"),
    ).toBe('{"a":1}\n');
    expect(repo.path).toBe(join(to.homeData, "fleet", "website"));
    expect(sh(repo.path, "branch", "--format=%(refname:short)", "--all")).toContain("fm/task-1");
    expect(sh(repo.path, "remote", "get-url", "origin")).toBe(
      "https://example.com/acme/website.git",
    );
    expect(to.started).toEqual([to.homeData]);
    expect(existsSync(join(to.homeData, "work", HOME_ARRIVING_DIR))).toBe(true);
  });

  it("carries no way back and no takeover: the new home lists the old one once, as the Mac it joins as", async () => {
    const old = oldHome();
    rmSync(join(old.userData, "devices", "devices.json"));
    const pairingAt = (dir: string) =>
      new DevicePairing({ dir, onProblem: () => {}, interfaces: () => ({}), ownUid: 501 });
    const pairing = pairingAt(join(old.userData, "devices"));
    // The old home kept copies, so it made its way back; it was itself made by a takeover.
    const wayBack = pairing.returningIdentity("MacBook Pro");
    expect(wayBack).not.toBeNull();
    writeFileSync(
      join(old.userData, "devices", "take-over.json"),
      `${JSON.stringify({ version: 1, id: "0b8f6c2e-4a1d-4e3b-9c7f-5d2a1e8b6c4f", at: 1, homeNumber: 1, deviceId: "studio", name: "Mac Studio", stream: null, seq: 0 })}\n`,
    );
    const to = destination();
    const movedHomes: string[] = [];
    const { outgoing, progress } = move(old, to, {
      addMovedHome: (name, destinationId) => {
        const made = pairing.addMovedHome(name, destinationId);
        movedHomes.push(made.deviceId);
        return made;
      },
      removeMovedHome: (deviceId) => pairing.removeMovedHome(deviceId),
    });
    pairing.dispose();
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });

    const devices = join(to.homeData, "devices");
    expect(existsSync(join(devices, "take-over.json"))).toBe(false);
    expect(existsSync(join(devices, "returning-key.json"))).toBe(false);
    const arrived = pairingAt(devices);
    expect(arrived.takeOver()).toBeNull();
    expect(arrived.list().map((device) => device.id)).toEqual(movedHomes);
    expect(existsSync(join(devices, "returning.json"))).toBe(false);
    arrived.dispose();
  });

  // #341, part 3: "The computer the first mate left keeps Can run on", and
  // turning Can control off on the computer that runs it moves it with that switch off.
  it.each([
    { leave: { control: true, run: true }, copy: true, control: true },
    { leave: { control: false, run: true }, copy: true, control: false },
    { leave: { control: true, run: false }, copy: false, control: true },
  ])(
    "leaves the old home with Can run $copy and Can control $control for $leave",
    async ({ leave, copy, control }) => {
      const old = oldHome();
      rmSync(join(old.userData, "devices", "devices.json"));
      const pairingAt = (dir: string) =>
        new DevicePairing({ dir, onProblem: () => {}, interfaces: () => ({}), ownUid: 501 });
      const pairing = pairingAt(join(old.userData, "devices"));
      const to = destination();
      let movedHome = "";
      const logged: string[] = [];
      const { outgoing, progress } = move(old, to, {
        addMovedHome: (name, destinationId) => {
          const made = pairing.addMovedHome(name, destinationId);
          movedHome = made.deviceId;
          return made;
        },
        removeMovedHome: (deviceId) => pairing.removeMovedHome(deviceId),
        leaveBehind: (deviceId, kept) =>
          leaveBehind(old.userData, pairing, deviceId, kept, (line) => logged.push(line)),
      });
      expect((await outgoing.start("mini", leave)).ok).toBe(true);
      expect(await finished(progress)).toMatchObject({ stage: "moved" });
      pairing.dispose();

      const list = join(to.homeData, "devices", "standbys.json");
      const named = existsSync(list)
        ? (JSON.parse(readFileSync(list, "utf8")) as { standbys: { deviceId: string }[] }).standbys
        : [];
      expect(named.some((each) => each.deviceId === movedHome)).toBe(copy);
      const arrived = pairingAt(join(to.homeData, "devices"));
      expect(arrived.list().find((device) => device.id === movedHome)?.abilities).toMatchObject({
        control: { on: control },
        work: { on: true },
      });
      arrived.dispose();
      expect(logged).toEqual([]);
    },
  );

  // Review of #341 part 3: a refused Can control off is heard, not dropped.
  it("logs a refused Can control off for the computer the move left", () => {
    const old = oldHome();
    const logged: string[] = [];
    leaveBehind(
      old.userData,
      { setAbility: () => ({ ok: false, refused: "unreadable" }) },
      "left",
      { control: false, run: false },
      (line) => logged.push(line),
    );
    expect(logged).toEqual(["Can control stayed on for the computer the move left: unreadable"]);
  });

  it("asks the commit again when the connection goes mid-arrive, and the destination answers the arrive it is running, starting one first mate", async () => {
    const old = oldHome();
    const to = destination();
    let releaseStart = () => {};
    const starting = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const slow = to.incomingAt(async () => {
      await starting;
      to.started.push(to.homeData);
      return true;
    });
    const arrives: string[] = [];
    let dropped: unknown;
    const { outgoing, progress, handOvers } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        const answer = slow.answer(channel as HomeMoveOrderChannel, sent);
        if (channel === "inf:home:arrive" && arrives.push(channel) === 1) {
          // The connection goes while the destination still puts the record in place.
          answer.catch(() => {});
          await vi.waitFor(() => expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true));
          // An abandon now is refused: the first mate is being put in place there.
          dropped = await slow.answer("inf:home:abandon", [{ move: sent[0].move }]);
          setTimeout(releaseStart, 50);
          throw new DeviceOutOfReachError();
        }
        return JSON.parse(JSON.stringify(await answer));
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(dropped).toEqual({ dropped: false });
    expect(progress.map((step) => step.text)).toContain(HOME_MOVE_WORDS.waitingFor("Mac mini"));
    expect(arrives).toHaveLength(2);
    expect(to.started).toHaveLength(1);
    // The old home never starts again beside the new one.
    expect(handOvers).toEqual([expect.objectContaining({ homeNumber: 2 })]);
  });

  it("copies no sign-in, and the new home asks once for each one the old home had until it is signed in there", async () => {
    const old = oldHome();
    const to = destination();
    const { outgoing, progress } = move(old, to, {
      forges: () => [{ host: "github.com", name: "GitHub" }],
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const asked: string[] = [];
    const cleared: string[] = [];
    const cards = {
      ask: (id: string, signIn: SignInToAsk, from: string) =>
        asked.push(`${id} ${signIn.name} from ${from}`),
      clear: (id: string) => cleared.push(id),
    };
    const signedIn = { providers: [] as string[], forges: [] as string[] };
    const here = { providers: () => signedIn.providers, forges: () => signedIn.forges };
    askSignInsAgain(to.homeData, here, cards);
    expect(asked).toEqual([
      `${SIGN_IN_AGAIN_CARD}provider-claude Claude from MacBook Pro`,
      `${SIGN_IN_AGAIN_CARD}forge-github.com GitHub from MacBook Pro`,
    ]);
    // Asked once: a card put away is not raised again.
    askSignInsAgain(to.homeData, here, cards);
    expect(asked).toHaveLength(2);
    signedIn.providers.push("claude");
    signedIn.forges.push("github.com");
    askSignInsAgain(to.homeData, here, cards);
    expect(cleared).toEqual([
      `${SIGN_IN_AGAIN_CARD}provider-claude`,
      `${SIGN_IN_AGAIN_CARD}forge-github.com`,
    ]);
    expect(existsSync(join(to.homeData, SIGN_IN_AGAIN_FILE))).toBe(false);
  });

  it("sets the destination's own first mate's record aside and deletes nothing", async () => {
    const old = oldHome();
    const to = destination();
    ownRecord(to);
    const { outgoing, progress } = move(old, to);
    expect((await outgoing.ready("mini")).gaps.map((gap) => gap.id)).toEqual([
      "reached",
      "own-record",
      "sign-ins",
    ]);
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const aside = join(to.homeData, MOVED_AWAY_DIR);
    const [moveId] = execFileSync("ls", [aside], { encoding: "utf8" }).trim().split("\n");
    expect(readFileSync(join(aside, moveId ?? "", "firstmate.db"), "utf8")).toBe(
      "the mini's own record",
    );
  });

  it("names each gap on the destination before the click, and refuses to start while one blocks", async () => {
    const old = oldHome();
    const to = destination();
    const { outgoing, orders } = move(old, to, {
      appVersion: "0.8.0-alpha.599",
      providers: () => [
        { id: "claude", name: "Claude" },
        { id: "openai-codex", name: "Codex" },
      ],
      forges: () => [{ host: "github.com", name: "GitHub" }],
      sshComputers: () => [{ id: "studio", name: "Mac Studio" }],
      secretsKept: () => true,
      integrationsSignedIn: () => [{ name: "Slack" }],
      dictationOn: () => true,
      localTasks: async () => [
        {
          id: "task-1",
          handle: 'INF-1 "Fix the footer"',
          movable: false,
          refusal: "Fix the footer is waiting on its checks.",
        },
      ],
    });
    writeFileSync(join(old.project, "draft.md"), "not committed\n");
    const ready = await outgoing.ready("mini");
    expect(ready.gaps.map((gap) => [gap.id, gap.level])).toEqual([
      ["version", "blocks"],
      ["task-task-1", "blocks"],
      ["reached", "notes"],
      ["sign-ins", "notes"],
      ["ssh-studio", "notes"],
      ["secrets", "notes"],
      ["integrations", "notes"],
      ["uncommitted-r1", "notes"],
      ["dictation", "notes"],
    ]);
    expect(ready.gaps.find((gap) => gap.id === "integrations")?.text).toBe(
      HOME_MOVE_WORDS.integrations("Mac mini", ["Slack"]),
    );
    expect(ready.gaps.find((gap) => gap.id === "uncommitted-r1")?.text).toBe(
      HOME_MOVE_WORDS.uncommitted(old.project),
    );
    expect(ready.gaps.find((gap) => gap.id === "dictation")?.text).toBe(
      HOME_MOVE_WORDS.dictation("Mac mini"),
    );
    expect(ready.gaps.find((gap) => gap.id === "sign-ins")?.text).toBe(
      HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub"]),
    );
    expect(ready.gaps.find((gap) => gap.id === "ssh-studio")?.text).toBe(
      HOME_MOVE_WORDS.overSsh("Mac Studio", "Mac mini"),
    );
    expect(await outgoing.start("mini")).toEqual({
      ok: false,
      text: HOME_MOVE_WORDS.version("Mac mini", VERSION, "0.8.0-alpha.599"),
    });
    // It only read that computer: what it says of itself, and whether its addresses answer.
    expect(
      orders.filter((order) => order !== "inf:home:ready" && order !== HOME_REACH_ORDER),
    ).toEqual([]);
  });

  it("names a host's own sign-in once: GitHub's integration row is not signed in here only as well", async () => {
    const old = oldHome();
    const to = destination();
    // GitHub's integration row is the github.com sign-in, and the move's sign-ins note names it.
    const github = { name: "GitHub", forgeHost: "github.com" };
    const { outgoing } = move(old, to, {
      providers: () => [],
      forges: () => [{ host: "github.com", name: "GitHub" }],
      integrationsSignedIn: () => [github, { name: "Slack" }],
    });
    const ready = await outgoing.ready("mini");
    expect(ready.gaps.find((gap) => gap.id === "sign-ins")?.text).toBe(
      HOME_MOVE_WORDS.signInAgain("Mac mini", ["GitHub"]),
    );
    expect(ready.gaps.find((gap) => gap.id === "integrations")?.text).toBe(
      HOME_MOVE_WORDS.integrations("Mac mini", ["Slack"]),
    );
    expect(ready.gaps.filter((gap) => gap.text.includes("GitHub"))).toHaveLength(1);
    // With no other integration, the list has no line on integrations at all.
    const alone = move(old, to, {
      providers: () => [],
      forges: () => [{ host: "github.com", name: "GitHub" }],
      integrationsSignedIn: () => [github],
    });
    const gaps = (await alone.outgoing.ready("mini")).gaps;
    expect(gaps.map((gap) => gap.id)).not.toContain("integrations");
    expect(gaps.filter((gap) => gap.text.includes("GitHub"))).toHaveLength(1);
  });

  // INF-13042: the destination's work service hands its own sign-ins to the first mate arriving
  // there, so the Ready list names only the sign-ins the destination lacks.
  it("names only the sign-ins the destination does not hold itself", async () => {
    const old = oldHome();
    const to = destination();
    const signedIn = {
      providers: () => [
        { id: "claude", name: "Claude" },
        { id: "openai-codex", name: "Codex" },
      ],
      forges: () => [
        { host: "github.com", name: "GitHub" },
        { host: "gitlab.com", name: "GitLab" },
      ],
    };
    const some = move(old, to, {
      ...signedIn,
      signInsThere: async () => ({ providers: ["claude"], forges: ["github.com"] }),
    });
    expect(
      (await some.outgoing.ready("mini")).gaps.find((gap) => gap.id === "sign-ins")?.text,
    ).toBe(HOME_MOVE_WORDS.signInAgain("Mac mini", ["Codex", "GitLab"]));
    const all = move(old, to, {
      ...signedIn,
      signInsThere: async () => ({
        providers: ["claude", "openai-codex"],
        forges: ["github.com", "gitlab.com"],
      }),
    });
    expect((await all.outgoing.ready("mini")).gaps.map((gap) => gap.id)).not.toContain("sign-ins");
    // A destination that cannot say what it holds is asked for every sign-in, as before.
    const unknown = move(old, to, { ...signedIn, signInsThere: async () => null });
    expect(
      (await unknown.outgoing.ready("mini")).gaps.find((gap) => gap.id === "sign-ins")?.text,
    ).toBe(HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub", "GitLab"]));
  });

  it("blocks the move to a computer that cannot take it now, and asks it nothing", async () => {
    const old = oldHome();
    const to = destination();
    // In reach on a version that does not speak the move, or out of reach altogether.
    const silent = move(old, to, { speaksMove: () => false });
    expect((await silent.outgoing.ready("mini")).gaps).toEqual([
      { id: "out-of-reach", level: "blocks", text: HOME_MOVE_WORDS.outOfReach("Mac mini") },
    ]);
    expect(await silent.outgoing.start("mini")).toEqual({
      ok: false,
      text: HOME_MOVE_WORDS.outOfReach("Mac mini"),
    });
    expect(silent.orders).toEqual([]);
    expect(silent.held).toEqual([]);
    // It went out of reach between the offer and the click: the Ready list's own ask fails.
    const gone = move(old, to, {
      ask: async () => {
        throw new DeviceOutOfReachError();
      },
    });
    expect(await gone.outgoing.start("mini")).toEqual({
      ok: false,
      text: HOME_MOVE_WORDS.outOfReach("Mac mini"),
    });
    expect(gone.held).toEqual([]);
    expect(to.started).toEqual([]);
  });

  it("leaves every sign-in file on the old home, and the new home asks nothing for a sign-in it already has", async () => {
    const old = oldHome();
    const to = destination();
    // The old home's sign-ins as their owners keep them: Pi's store, an account's own, and a host's.
    const signInFiles = [
      join("auth", "auth.json"),
      join("accounts", "claude", "acct-1", "auth.json"),
      join("forges", "github.com", "token.json"),
    ];
    for (const file of signInFiles) {
      mkdirSync(join(old.userData, file, ".."), { recursive: true });
      writeFileSync(join(old.userData, file), '{"secret":"sign-in-of-the-old-home"}\n');
    }
    const { outgoing, progress } = move(old, to, {
      forges: () => [{ host: "github.com", name: "GitHub" }],
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const landed = filesUnder(to.homeData);
    for (const root of ["auth", "accounts", "forges"])
      expect(landed.filter((file) => file.startsWith(`./${root}/`))).toEqual([]);
    expect(
      landed.some((file) =>
        readFileSync(join(to.homeData, file)).includes("sign-in-of-the-old-home"),
      ),
    ).toBe(false);
    // Claude is signed in on the new home before its first ask: only GitHub's card goes up.
    const asked: string[] = [];
    askSignInsAgain(
      to.homeData,
      { providers: () => ["claude"], forges: () => [] },
      { ask: (id) => asked.push(id), clear: () => {} },
    );
    expect(asked).toEqual([`${SIGN_IN_AGAIN_CARD}forge-github.com`]);
  });

  it("restarts the first mate here, with nothing lost, once the destination undid an arrive that failed after the stop", async () => {
    const old = oldHome();
    const to = destination(async () => {
      throw new Error("The disk there is full.");
    });
    ownRecord(to);
    const before = filesUnder(to.homeData);
    const { outgoing, progress, handOvers, held, orders } = move(old, to);
    await outgoing.start("mini");
    expect(await finished(progress)).toEqual(
      expect.objectContaining({
        stage: "failed",
        text: HOME_MOVE_WORDS.failedAfterStop(
          "Mac mini",
          "This computer could not start the first mate.",
        ),
      }),
    );
    expect(held).toEqual([HOME_MOVE_WORDS.holding("Mac mini")]);
    expect(handOvers).toEqual([null]);
    expect(existsSync(join(old.userData, "firstmate.db"))).toBe(true);
    // The old home started again only after the destination said it dropped the move.
    expect(orders.slice(-2)).toEqual(["inf:home:arrive", "inf:home:abandon"]);
    expect(filesUnder(to.homeData)).toEqual(before);
    expect(readFileSync(join(to.homeData, "firstmate.db"), "utf8")).toBe("the mini's own record");
    expect(existsSync(join(to.homeData, "fleet", "website"))).toBe(false);
    expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR))).toEqual([]);
  });

  it("undoes an arrive a restart cut short, where the first mate does not start, when the old home asks again, and then lets it go", async () => {
    const old = oldHome();
    // The destination stops while it starts the first mate: its arrive never answers.
    const to = destination(() => new Promise<boolean>(() => {}));
    ownRecord(to);
    const before = filesUnder(to.homeData);
    let order: unknown;
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        if (channel === "inf:home:arrive") {
          order = sent;
          void to.incoming.answer(channel, sent);
          // It stops as it starts the first mate, its record already in place; its connection goes with it.
          await vi.waitFor(() =>
            expect(existsSync(join(to.homeData, "devices", "home-number.json"))).toBe(true),
          );
          throw new DeviceOutOfReachError();
        }
        return JSON.parse(
          JSON.stringify(await to.incoming.answer(channel as HomeMoveOrderChannel, sent)),
        );
      },
    });
    await outgoing.start("mini");
    await vi.waitFor(() => {
      expect(order).toBeDefined();
      expect(existsSync(join(to.homeData, "devices", "home-number.json"))).toBe(true);
    });
    // The work mode there starts again, with nothing in memory of the arrive, and cannot start the first mate.
    const restarted = to.incomingAt(async () => false);
    await expect(restarted.answer("inf:home:arrive", order)).rejects.toThrow(
      "The move was cut short here and is undone.",
    );
    // The record is as it was; the move's own files wait in the work folder until it is let go.
    expect(
      filesUnder(to.homeData).filter((path) => !path.startsWith(`./work/${HOME_ARRIVING_DIR}/`)),
    ).toEqual(before);
    expect(to.started).toEqual([]);
    const [{ move: moveId }] = order as [{ move: string }];
    expect(await restarted.answer("inf:home:abandon", [{ move: moveId }])).toEqual({
      dropped: true,
    });
    expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR, moveId))).toEqual([]);
    expect(progress.at(-1)?.stage).toBe("arriving");
  });

  it("keeps a move a restart cut short while the first mate started, since it may run on the placed record, and refuses its abandon", async () => {
    const old = oldHome();
    // The destination stops while it starts the first mate: its arrive never answers.
    const to = destination(() => new Promise<boolean>(() => {}));
    let order: unknown;
    const { outgoing, progress, handOvers } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        if (channel === "inf:home:arrive" && order === undefined) {
          order = sent;
          void to.incoming.answer(channel, sent);
          await vi.waitFor(() =>
            expect(existsSync(join(to.homeData, "devices", "home-number.json"))).toBe(true),
          );
          // The work mode there starts again; the first mate it starts now answers.
          to.incoming = to.incomingAt(async () => {
            to.started.push(to.homeData);
            return true;
          });
          throw new DeviceOutOfReachError();
        }
        return JSON.parse(
          JSON.stringify(await to.incoming.answer(channel as HomeMoveOrderChannel, sent)),
        );
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(handOvers).toEqual([expect.objectContaining({ homeNumber: 2 })]);
    expect(to.started).toEqual([to.homeData]);
    expect(readHomeNumber(join(to.homeData, "devices"))).toBe(2);
    expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true);
    const [{ move: moveId }] = order as [{ move: string }];
    expect(await to.incoming.answer("inf:home:abandon", [{ move: moveId }])).toEqual({
      dropped: false,
    });
  });

  it("settles an arrive a restart cut short once, however many abandons and arrives the old home asks meanwhile", async () => {
    const old = oldHome();
    // The destination stops while it starts the first mate: its arrive never answers.
    const to = destination(() => new Promise<boolean>(() => {}));
    let order: [{ move: string; homeNumber: number; manifestSha256: string }] | undefined;
    const { outgoing } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        if (channel === "inf:home:arrive") {
          order = sent;
          void to.incoming.answer(channel, sent);
          // The old home quits here; the test asks its orders itself.
          return new Promise(() => {});
        }
        return JSON.parse(
          JSON.stringify(await to.incoming.answer(channel as HomeMoveOrderChannel, sent)),
        );
      },
    });
    await outgoing.start("mini");
    await vi.waitFor(() =>
      expect(existsSync(join(to.homeData, "devices", "home-number.json"))).toBe(true),
    );
    // The work mode there starts again; starting the first mate takes a moment.
    let starts = 0;
    let letStart: (started: boolean) => void = () => {};
    to.incoming = to.incomingAt(() => {
      starts++;
      return new Promise<boolean>((resolve) => {
        letStart = resolve;
      });
    });
    const [{ move: moveId }] = order as NonNullable<typeof order>;
    const abandons = [
      to.incoming.answer("inf:home:abandon", [{ move: moveId }]),
      to.incoming.answer("inf:home:abandon", [{ move: moveId }]),
    ];
    const arrive = to.incoming.answer("inf:home:arrive", order as NonNullable<typeof order>);
    await vi.waitFor(() => expect(starts).toBe(1));
    letStart(true);
    expect(await Promise.all(abandons)).toEqual([{ dropped: false }, { dropped: false }]);
    expect(await arrive).toMatchObject({ addresses: ["192.168.1.30:47213"] });
    expect(starts).toBe(1);
    expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true);
  });

  it("keeps the first mate stopped across a restart of the old home, and asks the destination again from its mark", async () => {
    const old = oldHome();
    const to = destination();
    const first = move(old, to, {
      ask: async (_id, channel, args) => {
        const answer = await to.incoming.answer(
          channel as HomeMoveOrderChannel,
          JSON.parse(JSON.stringify(args)),
        );
        // The old home quits before the destination's answer reaches it.
        if (channel === "inf:home:arrive") return new Promise(() => {});
        return JSON.parse(JSON.stringify(answer));
      },
    });
    await first.outgoing.start("mini");
    await vi.waitFor(() => expect(to.started).toHaveLength(1));
    expect(movePending(join(old.userData, "home-moving"))).toBe(true);
    expect(first.handOvers).toEqual([]);
    // The old home cannot ask for the committed arrival while managed access is off.
    let restricted = AbortSignal.abort(new Error(REMOTE_ACCESS_DISABLED));
    let attempts = 0;
    const second = move(old, to, {
      remoteAccessSignal: () => restricted,
      inReach: () => !restricted.aborted,
      ask: async (_id, channel, args) => {
        attempts++;
        if (restricted.aborted) throw new DeviceOutOfReachError();
        return to.incoming.answer(channel as HomeMoveOrderChannel, args);
      },
    });
    expect(await second.outgoing.resume()).toBe(true);
    expect(attempts).toBe(1);
    expect(second.handOvers).toEqual([]);
    restricted = new AbortController().signal;
    expect(second.outgoing.startHere().ok).toBe(false);
    expect(await finished(second.progress)).toMatchObject({ stage: "moved" });
    expect(second.held).toEqual([HOME_MOVE_WORDS.holding("Mac mini")]);
    expect(second.handOvers).toEqual([expect.objectContaining({ homeNumber: 2 })]);
    expect(to.started).toHaveLength(1);
    expect(await move(oldHome(), destination()).outgoing.resume()).toBe(false);
  });

  it("keeps asking the abandon when the destination refuses it, and starts the first mate here only once it dropped the move", async () => {
    const old = oldHome();
    const to = destination(async () => false);
    let refusals = 0;
    const { outgoing, progress, handOvers } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === "inf:home:abandon" && refusals++ === 0)
          throw new Error("A folder there is in use.");
        return JSON.parse(
          JSON.stringify(
            await to.incoming.answer(
              channel as HomeMoveOrderChannel,
              JSON.parse(JSON.stringify(args)),
            ),
          ),
        );
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "failed" });
    expect(progress.map((step) => step.text)).toContain(
      HOME_MOVE_WORDS.notDropped("Mac mini", "A folder there is in use."),
    );
    expect(handOvers).toEqual([null]);
    expect(movePending(join(old.userData, "home-moving"))).toBe(false);
  }, 15_000);

  it("offers to start the first mate here again only once the destination stayed out of reach a while, and then the old home takes the higher home number and stops asking", async () => {
    const old = oldHome();
    const to = destination();
    let clock = 1_000_000;
    let arrives = 0;
    let back = false;
    const raised: number[] = [];
    const removed: string[] = [];
    const { outgoing, progress, handOvers } = move(old, to, {
      now: () => clock,
      inReach: () => back,
      raiseHomeNumber: (homeNumber) => raised.push(homeNumber),
      removeMovedHome: (deviceId) => removed.push(deviceId),
      ask: async (_id, channel, args) => {
        // The destination goes dark for good once the old home stopped.
        if (channel === "inf:home:arrive") {
          arrives++;
          throw new DeviceOutOfReachError();
        }
        return JSON.parse(
          JSON.stringify(
            await to.incoming.answer(
              channel as HomeMoveOrderChannel,
              JSON.parse(JSON.stringify(args)),
            ),
          ),
        );
      },
    });
    await outgoing.start("mini");
    await vi.waitFor(() => expect(arrives).toBe(1));
    // Too soon: the old home keeps asking and offers nothing.
    expect(progress.some((step) => step.startHere)).toBe(false);
    expect(outgoing.startHere()).toEqual({
      ok: false,
      text: HOME_MOVE_WORDS.stillAsking("Mac mini"),
    });
    clock += START_HERE_OFFER_MS;
    await vi.waitFor(() => expect(progress.at(-1)).toMatchObject({ startHere: true }), {
      timeout: 5_000,
    });
    // The destination comes back for a moment: the offer goes and Start here is refused.
    back = true;
    await vi.waitFor(() => expect(progress.at(-1)?.startHere).toBeUndefined(), { timeout: 5_000 });
    expect(outgoing.startHere().ok).toBe(false);
    // Out of reach again, the wait starts over.
    back = false;
    const asked = arrives;
    await vi.waitFor(() => expect(arrives).toBeGreaterThan(asked), { timeout: 5_000 });
    expect(outgoing.startHere().ok).toBe(false);
    clock += START_HERE_OFFER_MS;
    await vi.waitFor(() => expect(progress.at(-1)).toMatchObject({ startHere: true }), {
      timeout: 5_000,
    });
    expect(outgoing.startHere()).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.startedHere("Mac mini"),
    });
    // One above the number the destination would take, so devices refuse it if it comes back.
    expect(raised).toEqual([3]);
    expect(removed).toEqual(["old-home"]);
    expect(movePending(join(old.userData, "home-moving"))).toBe(false);
    expect(handOvers).toEqual([null]);
    expect(progress.at(-1)).toMatchObject({
      stage: "failed",
      text: HOME_MOVE_WORDS.startedHere("Mac mini"),
    });
    const last = arrives;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(arrives).toBe(last);
    expect(handOvers).toEqual([null]);
    expect(outgoing.startHere().ok).toBe(false);
  }, 30_000);

  it("puts back what a move set aside even where something was made again since, setting that aside in turn", () => {
    const to = destination();
    ownRecord(to);
    setAsideRecord(to.homeData, "m1", ["joined"]);
    writeFileSync(join(to.homeData, "firstmate.db"), "made since");
    restoreAside(to.homeData, "m1", ["joined"]);
    expect(readFileSync(join(to.homeData, "firstmate.db"), "utf8")).toBe("the mini's own record");
    expect(readFileSync(join(to.homeData, "joined", "grant.json"), "utf8")).toBe(
      "the mini's own grant",
    );
    expect(filesUnder(join(to.homeData, MOVED_AWAY_DIR, "m1"))).toEqual([
      "./made-since/firstmate.db",
    ]);
  });

  it("finishes placing a home locally when managed policy closes remote access during launch", async () => {
    const old = oldHome();
    const policy = new AbortController();
    const to = destination(
      async (signal) => {
        policy.abort(new Error(REMOTE_ACCESS_DISABLED));
        signal?.throwIfAborted();
        return true;
      },
      undefined,
      () => policy.signal,
    );
    const { outgoing, progress } = move(old, to);
    expect(await outgoing.start("mini")).toMatchObject({ ok: true });
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(readHomeNumber(join(to.homeData, "devices"))).toBe(2);
    expect(() => to.incoming.answer(HOME_REACH_ORDER, [])).toThrow(REMOTE_ACCESS_DISABLED);
  });

  it("refuses an abandon once the first mate arrived, so the old home never starts beside it", async () => {
    const old = oldHome();
    const to = destination();
    let moveId = "";
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        const sent = JSON.parse(JSON.stringify(args));
        if (channel === "inf:home:arrive") moveId = sent[0].move;
        return JSON.parse(
          JSON.stringify(await to.incoming.answer(channel as HomeMoveOrderChannel, sent)),
        );
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(await to.incoming.answer("inf:home:abandon", [{ move: moveId }])).toEqual({
      dropped: false,
    });
    expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true);
  });

  it("carries the local-only repository of tasks with no project, setting the destination's own aside", async () => {
    const old = oldHome();
    const own = join(old.userData, "default-workspace");
    mkdirSync(own, { recursive: true });
    sh(own, "init", "-q", "-b", "main");
    sh(own, "config", "user.email", "test@example.com");
    sh(own, "config", "user.name", "Test");
    writeFileSync(join(own, "notes.md"), "notes\n");
    sh(own, "add", ".");
    sh(own, "commit", "-q", "-m", "notes");
    sh(own, "branch", "fm/task-2");
    const to = destination();
    mkdirSync(join(to.homeData, "default-workspace"), { recursive: true });
    writeFileSync(join(to.homeData, "default-workspace", "mine.md"), "the mini's own\n");
    const { outgoing, progress } = move(old, to, {
      projects: () => [
        { id: "r1", path: old.project },
        { id: "default-workspace", path: own },
      ],
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const landed = join(to.homeData, "default-workspace");
    expect(sh(landed, "branch", "--format=%(refname:short)")).toContain("fm/task-2");
    const [moveId] = execFileSync("ls", [join(to.homeData, MOVED_AWAY_DIR)], { encoding: "utf8" })
      .trim()
      .split("\n");
    expect(
      readFileSync(
        join(to.homeData, MOVED_AWAY_DIR, moveId ?? "", "default-workspace", "mine.md"),
        "utf8",
      ),
    ).toBe("the mini's own\n");
  });

  it("stops before the stop when a project with commits cannot be bundled, never cloning it empty", async () => {
    const old = oldHome();
    // A branch that names a commit the repository does not hold.
    writeFileSync(join(old.project, ".git", "refs", "heads", "broken"), `${"1".repeat(40)}\n`);
    const to = destination();
    const { outgoing, progress, held } = move(old, to);
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "failed" });
    expect(progress.at(-1)?.text).toContain(HOME_MOVE_WORDS.failed("Mac mini", ""));
    expect(held).toEqual([]);
    expect(existsSync(join(to.homeData, "fleet", "website"))).toBe(false);
  });

  it("stops with the task's own reason when a task asked to move waits on a problem", async () => {
    const old = oldHome();
    const to = destination();
    const asked: string[] = [];
    const handle = 'INF-1 "Fix the footer"';
    const { outgoing, progress, held } = move(old, to, {
      localTasks: async () => [
        asked.length
          ? {
              id: "task-1",
              handle,
              movable: false,
              refusal: `${handle} is moving.`,
              moving: {
                to: "mini",
                problem: `${handle} cannot move: its work could not be packed.`,
              },
            }
          : { id: "task-1", handle, movable: true },
      ],
      moveTask: async (id) => {
        asked.push(id);
        return { ok: true, text: "" };
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({
      stage: "failed",
      text: HOME_MOVE_WORDS.failed(
        "Mac mini",
        HOME_MOVE_WORDS.taskStays(`${handle} cannot move: its work could not be packed.`),
      ),
    });
    expect(held).toEqual([]);
  });

  // INF-7295's plan, the captain's "why do we have tasks that can't be read?":
  // a destination that stops answering while each task is read against it is
  // that computer's one line, never a reason a task cannot move.
  it("names a destination that stopped answering once, as its own line, and never a task", async () => {
    const old = oldHome();
    const refusal = (key: string) =>
      `${key} "Fix the footer" cannot move: Infinitary could not read what Mac mini runs.`;
    const { outgoing } = move(old, destination(), {
      localTasks: async () => [
        {
          id: "task-1",
          handle: 'INF-1 "Fix the footer"',
          movable: false,
          refusal: refusal("INF-1"),
          unanswered: true,
        },
        {
          id: "task-2",
          handle: 'INF-2 "Fix the footer"',
          movable: false,
          refusal: refusal("INF-2"),
          unanswered: true,
        },
      ],
    });
    const stopped = {
      id: "stopped-answering",
      level: "blocks",
      text: "Mac mini stopped answering while Infinitary checked it. Try again in a moment.",
    };
    const gaps = (await outgoing.ready("mini")).gaps;
    expect(gaps.filter((gap) => gap.level === "blocks")).toEqual([stopped]);
    expect(await outgoing.start("mini")).toEqual({ ok: false, text: stopped.text });
  });

  it("fails a move whose destination stops answering as the tasks step reads it, before the first mate stops", async () => {
    const old = oldHome();
    const handle = 'INF-1 "Fix the footer"';
    let reads = 0;
    const { outgoing, progress, held } = move(old, destination(), {
      // The Ready list inside the click reads the task as movable; the tasks step finds the computer gone.
      localTasks: async () => [
        ++reads === 1
          ? { id: "task-1", handle, movable: true }
          : {
              id: "task-1",
              handle,
              movable: false,
              refusal: `${handle} cannot move: ${moveOutOfReach("Mac mini")}`,
              unanswered: true,
            },
      ],
    });
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({
      stage: "failed",
      text: HOME_MOVE_WORDS.failed(
        "Mac mini",
        "Mac mini stopped answering while Infinitary checked it. Try again in a moment.",
      ),
    });
    expect(held).toEqual([]);
  });

  it("says its first step as the click is accepted, before anything crosses", async () => {
    const old = oldHome();
    const to = destination();
    const { outgoing, progress, orders } = move(old, to);
    expect(await outgoing.start("mini")).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.started("Mac mini"),
    });
    // The Ready list shows this step from the click on, however long the project and the record take to cross.
    expect(orders).not.toContain(HOME_PACK_ORDER);
    expect(progress).toEqual([
      {
        deviceId: "mini",
        name: "Mac mini",
        stage: "copying",
        text: HOME_MOVE_WORDS.started("Mac mini"),
        // The move panel shows from this push: the first step runs, nothing has filled.
        move: expect.objectContaining({
          steps: HOME_MOVE_STEPS.map((id) =>
            expect.objectContaining({ id, state: id === "tasks" ? "now" : "next", fill: 0 }),
          ),
        }),
      },
    ]);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
  });

  // INF-12996: the window kept "Moving one started task to Mac mini first. 2/3"
  // through minutes of bundling projects and listing the record, and read as stuck.
  it("says what the move does at each step: the started tasks moved so far, each project, the record's listing with its count, then the copy before its first order", async () => {
    const old = oldHome();
    const second = join(old.homeDir, "code", "notes");
    mkdirSync(second, { recursive: true });
    sh(second, "init", "-q", "-b", "main");
    sh(
      second,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "first",
    );
    const to = destination();
    // Three started tasks move first; two of them are there by the next look, the last by the one after.
    const tasks = ["task-a", "task-b", "task-c"];
    const asked = new Set<string>();
    let looks = 0;
    // A clock a second on at each read, so the record's walk says its count at every file it lists.
    let clock = 0;
    const lastBefore: Record<string, HomeMoveProgress | undefined> = {};
    const nowAt: Record<string, HomeMoveProgress | null> = {};
    const { outgoing, progress } = move(old, to, {
      localTasks: async () => {
        if (asked.size < tasks.length)
          return tasks.map((id) => ({ id, handle: id, movable: true }));
        looks += 1;
        return (looks === 1 ? tasks.slice(2) : []).map((id) => ({
          id,
          handle: id,
          movable: false,
          moving: { to: "mini" },
        }));
      },
      moveTask: async (id) => {
        asked.add(id);
        return { ok: true, text: "" };
      },
      projects: () => [
        { id: "r1", path: old.project },
        { id: "r2", path: second },
      ],
      now: () => (clock += 1_000),
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) {
          const [order] = args as [{ files?: RecordFile[]; piece?: { path: string } }];
          const what = order.piece?.path.startsWith("projects/") ? order.piece.path : "record";
          if (!(what in lastBefore)) lastBefore[what] = progress.at(-1);
          // A Devices tab opened now reads the push it would have heard last.
          if (!(what in nowAt)) nowAt[what] = outgoing.now();
        }
        const answer = await to.incoming.answer(
          channel as HomeMoveOrderChannel,
          JSON.parse(JSON.stringify(args)),
        );
        return JSON.parse(JSON.stringify(answer));
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });

    // Before the stop, each line once, in the order the move does it.
    const beforeStop = progress.slice(
      0,
      progress.findIndex((step) => step.stage === "stopping"),
    );
    const lines = beforeStop.map((step) => step.text).filter((text, n, all) => text !== all[n - 1]);
    const listed = lines.filter((text) => text.startsWith("Listing"));
    expect(lines.slice(0, 5)).toEqual([
      HOME_MOVE_WORDS.started("Mac mini"),
      HOME_MOVE_WORDS.tasks(0, 3, "Mac mini"),
      HOME_MOVE_WORDS.tasks(2, 3, "Mac mini"),
      HOME_MOVE_WORDS.projects(1, 2, "Mac mini"),
      HOME_MOVE_WORDS.projects(2, 2, "Mac mini"),
    ]);
    expect(lines.slice(5, 5 + listed.length)).toEqual(listed);
    expect(listed[0]).toBe(HOME_MOVE_WORDS.listing("Mac mini"));
    expect(listed.length).toBeGreaterThan(2);
    expect(listed.at(-1)).toBe(HOME_MOVE_WORDS.listing("Mac mini", listed.length - 1));
    expect(lines.slice(5 + listed.length)).toEqual([HOME_MOVE_WORDS.copying("Mac mini")]);
    expect(lines[2]).toBe("Moving started tasks to Mac mini first: 2 of 3 moved so far.");
    // The tasks' count is in their words: only the copy carries a count the window draws beside it.
    for (const step of beforeStop)
      if (step.done !== undefined) expect(step.text).toBe(HOME_MOVE_WORDS.copying("Mac mini"));

    // Each project's line stands while its bundle crosses, and the copy's line before the record's first order.
    expect(lastBefore["projects/0.bundle"]?.text).toBe(HOME_MOVE_WORDS.projects(1, 2, "Mac mini"));
    expect(lastBefore["projects/1.bundle"]?.text).toBe(HOME_MOVE_WORDS.projects(2, 2, "Mac mini"));
    expect(lastBefore.record).toMatchObject({
      stage: "copying",
      text: HOME_MOVE_WORDS.copying("Mac mini"),
      done: 0,
    });

    // The last copy at the stop lists and counts the same way, past Cancel.
    const atStop = progress.slice(progress.findIndex((step) => step.stage === "stopping"));
    expect(atStop.map((step) => step.text)).toContain(HOME_MOVE_WORDS.listing("Mac mini"));
    expect(atStop.find((step) => step.text === HOME_MOVE_WORDS.copying("Mac mini"))).toMatchObject({
      stage: "stopping",
      done: 0,
    });

    // The steps beside each line (the captain: the window "showed 2/3 "moving
    // first task" for a long time when it was not doing that"): every push
    // carries them, and once a later step runs, every earlier one reads done.
    const state = (push: HomeMoveProgress, id: string) =>
      push.move?.steps.find((step) => step.id === id)?.state;
    for (const push of progress)
      expect(push.move?.steps.map((step) => step.id)).toEqual(HOME_MOVE_STEPS);
    for (const push of progress.filter((each) => each.text.startsWith("Packing")))
      expect([state(push, "tasks"), state(push, "projects")]).toEqual(["done", "now"]);
    for (const push of progress.filter(
      (each) => each.stage === "copying" && each.done !== undefined,
    ))
      expect(["tasks", "projects", "list"].map((id) => state(push, id))).toEqual([
        "done",
        "done",
        "done",
      ]);
    expect(lastBefore.record?.move?.steps.find((step) => step.id === "tasks")).toMatchObject({
      state: "done",
      done: 3,
      total: 3,
    });
    // The whole move's share never goes down, and is whole only once the first mate runs there.
    const shares = progress.map((push) => moveShare(push.move?.steps ?? []));
    for (let n = 1; n < shares.length; n++)
      expect(shares[n]).toBeGreaterThanOrEqual(shares[n - 1] ?? 0);
    expect(shares.indexOf(1)).toBe(progress.length - 1);
    expect(progress.at(-1)?.stage).toBe("moved");
    expect(nowAt.record).toEqual(lastBefore.record);
    expect(nowAt["projects/1.bundle"]).toEqual(lastBefore["projects/1.bundle"]);
  });

  it("refuses a second click while the first one's Ready list is still read", async () => {
    const old = oldHome();
    const to = destination();
    const { outgoing, progress } = move(old, to);
    const [first, second] = await Promise.all([outgoing.start("mini"), outgoing.start("mini")]);
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, text: HOME_MOVE_WORDS.alreadyMoving });
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
  });

  it("stops a move cancelled before the stop, and the first mate never stops", async () => {
    const old = oldHome();
    const to = destination();
    const cancelled: string[] = [];
    const { outgoing, progress, held } = move(old, to, {
      // The task is still crossing when the captain cancels.
      localTasks: async () => [
        { id: "task-1", handle: 'INF-1 "Fix the footer"', movable: true, moving: { to: "mini" } },
      ],
      cancelTask: (id) => cancelled.push(id),
    });
    await outgoing.start("mini");
    await vi.waitFor(() => expect(progress.at(-1)?.stage).toBe("tasks"));
    expect(outgoing.cancel()).toEqual({ ok: true, text: HOME_MOVE_WORDS.cancelling });
    expect(await finished(progress)).toMatchObject({
      stage: "cancelled",
      text: HOME_MOVE_WORDS.cancelled,
    });
    expect(held).toEqual([]);
    expect(cancelled).toEqual(["task-1"]);
    expect(outgoing.moving()).toBe(false);
  });

  it("stops a project part-way across when the move is cancelled, sending none of its later pieces", async () => {
    const old = oldHome();
    // A project whose bundle takes three pieces: a committed nine-megabyte file that does not compress, such as a photo.
    writeFileSync(join(old.project, "photo.jpg"), randomBytes(9 * 1024 * 1024));
    sh(old.project, "add", ".");
    sh(old.project, "commit", "-q", "-m", "photo");
    const to = destination();
    const pieces: { path: string; offset: number }[] = [];
    const answers: { ok: boolean; text: string }[] = [];
    let cancel = () => ({ ok: false, text: "" });
    const { outgoing, progress, held } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) {
          const [{ piece }] = args as [{ piece?: { path: string; offset: number } }];
          if (piece) pieces.push({ path: piece.path, offset: piece.offset });
          if (pieces.length === 1) answers.push(cancel());
        }
        const answer = await to.incoming.answer(
          channel as HomeMoveOrderChannel,
          JSON.parse(JSON.stringify(args)),
        );
        return JSON.parse(JSON.stringify(answer));
      },
    });
    cancel = () => outgoing.cancel();
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({
      stage: "cancelled",
      text: HOME_MOVE_WORDS.cancelled,
    });
    expect(answers).toEqual([{ ok: true, text: HOME_MOVE_WORDS.cancelling }]);
    expect(pieces).toEqual([{ path: "projects/0.bundle", offset: 0 }]);
    expect(held).toEqual([]);
    expect(outgoing.moving()).toBe(false);
    await vi.waitFor(() =>
      expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR))).toEqual([]),
    );
  });

  // A record file written after the stop's list was made (INF-9142's reproduction):
  // the list says one size, the bytes that cross hold more.
  it("moves a conversation that grew after the stop's list was made, carrying the bytes that crossed", async () => {
    const old = oldHome();
    mkdirSync(join(old.userData, "knowledge"), { recursive: true });
    // Nine files of a whole piece each, listed before the conversation: each
    // crosses in pieces as an order of its own, and the stop holds eight of
    // them on their way, so the conversation is read only once one is answered.
    const big = (n: number, fill: string) =>
      writeFileSync(join(old.userData, "knowledge", `big-${n}.md`), fill.repeat(PACK_BYTES));
    for (let n = 1; n <= 9; n++) big(n, "a");
    const growing = join(old.userData, "crewmates", "task-1", "sessions", "growing.jsonl");
    writeFileSync(growing, '{"turn":1}\n');
    const to = destination();
    let stopped = false;
    let grewWith = 0;
    const held: (() => void)[] = [];
    const { outgoing, progress, handOvers } = move(old, to, {
      // The stop changes every one of them, so each crosses again and the list holds the conversation's size at the stop.
      quiesce: async () => {
        for (let n = 1; n <= 9; n++) big(n, "b");
        writeFileSync(growing, '{"turn":1}\n{"turn":2}\n');
        stopped = true;
      },
      ask: async (_id, channel, args) => {
        const piece =
          channel === HOME_PACK_ORDER
            ? (args as [{ piece?: { path: string; offset: number } }])[0].piece
            : undefined;
        if (stopped && piece?.path.startsWith("knowledge/big-")) {
          if (piece.offset === 0 && grewWith === 0) {
            await new Promise<void>((release) => {
              held.push(release);
              if (held.length < HOME_MOVE_ORDERS_IN_FLIGHT) return;
              // Eight on their way: the conversation, listed after the ninth, is not read yet.
              writeFileSync(growing, '{"turn":1}\n{"turn":2}\n{"turn":3}\n');
              grewWith = held.length;
              for (const each of held) each();
            });
          }
        }
        const answer = await to.incoming.answer(
          channel as HomeMoveOrderChannel,
          JSON.parse(JSON.stringify(args)),
        );
        return JSON.parse(JSON.stringify(answer));
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(grewWith).toBe(8);
    expect(handOvers).toEqual([expect.objectContaining({ name: "Mac mini" })]);
    expect(to.started).toEqual([to.homeData]);
    expect(
      readFileSync(join(to.homeData, "crewmates", "task-1", "sessions", "growing.jsonl"), "utf8"),
    ).toBe('{"turn":1}\n{"turn":2}\n{"turn":3}\n');
    expect(readFileSync(join(to.homeData, "knowledge", "big-9.md"), "utf8")).toBe(
      "b".repeat(PACK_BYTES),
    );
  });

  it("raises the new home's real sign-in cards only for what is missing, counting a host sign-in it cannot read now as present", () => {
    const to = destination();
    keepSignInsToAsk(to.homeData, "MacBook Pro", {
      providers: [{ id: "claude", name: "Claude" }],
      forges: [
        { host: "github.com", name: "GitHub" },
        { host: "gitlab.com", name: "GitLab" },
        { host: "codeberg.org", name: "Codeberg" },
      ],
    });
    const cards = cardServiceSetup().make();
    const accounts: { providerId: string }[] = [];
    const sinks: CoreEventSink[] = [];
    const services = {
      paths: { userData: to.homeData },
      supervisor: { cards },
      vault: { list: () => accounts },
      forges: {
        view: () => ({
          signIns: [
            // A saved sign-in reads unknown at start and unavailable offline; only the host's refusal is absent.
            { host: "github.com", state: "unknown" },
            { host: "gitlab.com", state: "unavailable" },
            { host: "codeberg.org", state: "needs_reauth" },
          ],
        }),
      },
    } as unknown as CoreServices;
    askSignInsAgainAt(services, (sink) => {
      sinks.push(sink);
      return () => {};
    });
    const up = () =>
      [
        `${SIGN_IN_AGAIN_CARD}provider-claude`,
        `${SIGN_IN_AGAIN_CARD}forge-github.com`,
        `${SIGN_IN_AGAIN_CARD}forge-gitlab.com`,
        `${SIGN_IN_AGAIN_CARD}forge-codeberg.org`,
      ].filter((id) => cards.get(id) !== undefined);
    expect(up()).toEqual([
      `${SIGN_IN_AGAIN_CARD}provider-claude`,
      `${SIGN_IN_AGAIN_CARD}forge-codeberg.org`,
    ]);
    expect(cards.get(`${SIGN_IN_AGAIN_CARD}provider-claude`)).toMatchObject({
      author: "host",
      title: expect.stringContaining("Claude"),
    });
    // It lands with Claude's new account's sign-in started (INF-8749's spec).
    expect(cards.get(`${SIGN_IN_AGAIN_CARD}provider-claude`)?.actions.map((a) => a.effect)).toEqual(
      [{ kind: "open", target: "subscriptions", addAccount: "claude" }],
    );
    // Claude is signed in there: the next quota push takes its card down, and Codeberg's stays.
    accounts.push({ providerId: "claude" });
    for (const sink of sinks) sink("inf:quota", {} as never);
    expect(up()).toEqual([`${SIGN_IN_AGAIN_CARD}forge-codeberg.org`]);
  });
});

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** A pack order of these files as the old home sends one. */
async function packOf(
  move: string,
  files: { path: string; bytes: Buffer }[],
  listed?: RecordFile[],
) {
  const raw = Buffer.concat(files.map((file) => file.bytes));
  return {
    move,
    files:
      listed ??
      files.map((file) => ({
        path: file.path,
        size: file.bytes.length,
        sha256: sha256(file.bytes),
      })),
    ...(await packBytes(raw)),
  };
}

/** The same seeded sequence on every run, so a failing case names its seed and comes back. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The record-packs part of INF-9988's plan: a record of 1.39 million small
// files took 12.7 hours to reach 88%, one file per round trip.
describe("the record crossing in packs", () => {
  it("sends many small files to an order, each landing whole, with eight orders at most on their way and progress said once per order", async () => {
    const old = oldHome();
    // Evidence files of a crewmate as a record holds them: a thousand of 40 KB, and five thousand short ones.
    const evidence = join(old.userData, "crewmates", "task-1", "evidence");
    mkdirSync(evidence, { recursive: true });
    const written = new Map<string, Buffer>();
    for (let n = 0; n < 1000; n++)
      written.set(`report-${n}.txt`, Buffer.from(`line ${n} of the run's log\n`.repeat(1600)));
    for (let n = 0; n < 5000; n++) written.set(`note-${n}.json`, Buffer.from(`{"n":${n}}\n`));
    for (const [name, bytes] of written) writeFileSync(join(evidence, name), bytes);
    const to = destination();
    const packs: { files: number; bytes: number; deflated: boolean }[] = [];
    let onTheirWay = 0;
    let most = 0;
    let released = false;
    const held: (() => void)[] = [];
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) {
          const [order] = args as [{ files?: RecordFile[]; deflated: boolean }];
          if (order.files)
            packs.push({
              files: order.files.length,
              bytes: order.files.reduce((sum, file) => sum + file.size, 0),
              deflated: order.deflated,
            });
          onTheirWay += 1;
          most = Math.max(most, onTheirWay);
          // The first orders are held on their way until no more would start.
          if (order.files && !released)
            await new Promise<void>((release) => {
              held.push(release);
              if (onTheirWay < HOME_MOVE_ORDERS_IN_FLIGHT) return;
              released = true;
              setTimeout(() => {
                for (const each of held) each();
              }, 50);
            });
        }
        try {
          const answer = await to.incoming.answer(
            channel as HomeMoveOrderChannel,
            JSON.parse(JSON.stringify(args)),
          );
          return JSON.parse(JSON.stringify(answer));
        } finally {
          if (channel === HOME_PACK_ORDER) onTheirWay -= 1;
        }
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const differing = [...written].filter(
      ([name, bytes]) =>
        !readFileSync(join(to.homeData, "crewmates", "task-1", "evidence", name)).equals(bytes),
    );
    expect(differing.map(([name]) => name)).toEqual([]);
    // 40 MB and 5,000 more files cross in a few dozen orders, never 6,000.
    const recordBytes = [...written.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    const firstPass =
      Math.ceil(recordBytes / PACK_BYTES) + Math.ceil(written.size / FILES_PER_ORDER);
    expect(packs.length).toBeLessThanOrEqual(2 * firstPass + 2);
    for (const pack of packs) {
      expect(pack.files).toBeLessThanOrEqual(FILES_PER_ORDER);
      expect(pack.bytes).toBeLessThanOrEqual(PACK_BYTES);
    }
    expect(packs.some((pack) => pack.files === FILES_PER_ORDER)).toBe(true);
    // Text compresses: each pack of it crossed deflated.
    expect(packs.every((pack) => pack.deflated)).toBe(true);
    expect(most).toBe(HOME_MOVE_ORDERS_IN_FLIGHT);
    const counted = progress.filter((step) => step.done !== undefined);
    expect(counted.length).toBeLessThanOrEqual(packs.length + 2 * 2);
  });

  it("keeps nothing of a pack whose bytes did not arrive whole, and its arrive refuses a file it never kept whole", async () => {
    const to = destination();
    const move = randomUUID();
    const files = join(to.homeData, "work", HOME_ARRIVING_DIR, move, "files");
    const notes = { path: "knowledge/notes.md", bytes: Buffer.from("# Notes\n") };
    const turns = { path: "crewmates/task-1/sessions/one.jsonl", bytes: Buffer.from('{"a":1}\n') };
    const damaged = await packOf(
      move,
      [notes, turns],
      [
        { path: notes.path, size: notes.bytes.length, sha256: sha256(notes.bytes) },
        { path: turns.path, size: turns.bytes.length, sha256: sha256(Buffer.from('{"a":2}\n')) },
      ],
    );
    await expect(to.incoming.answer(HOME_PACK_ORDER, [damaged])).rejects.toThrow(
      `${turns.path} did not arrive whole.`,
    );
    expect(filesUnder(files)).toEqual([]);
    // Bytes that inflate past one order are refused before they are held.
    const swollen = {
      move,
      files: [{ path: notes.path, size: 0, sha256: sha256(Buffer.alloc(0)) }],
      deflated: true,
      data: deflateSync(Buffer.alloc(PACK_BYTES + 1)).toString("base64"),
    };
    await expect(to.incoming.answer(HOME_PACK_ORDER, [swollen])).rejects.toThrow(
      "The move's bytes did not arrive whole.",
    );
    expect(await to.incoming.answer(HOME_PACK_ORDER, [await packOf(move, [notes, turns])])).toEqual(
      {
        kept: 2,
      },
    );
    // The conversation is sent again and cut short at its old length: its bytes
    // on disk changed, so the note kept of it no longer counts.
    const resent = Buffer.from('{"a":9}\n');
    expect(resent.length).toBe(turns.bytes.length);
    await to.incoming.answer(HOME_PACK_ORDER, [
      {
        move,
        piece: { path: turns.path, size: PACK_BYTES + 1, offset: 0 },
        ...(await packBytes(resent)),
      },
    ]);
    const manifest = [
      JSON.stringify({
        version: 1,
        projects: [],
        from: { userData: "/old", homeDir: "/home" },
        name: "MacBook Pro",
      }),
      JSON.stringify({ path: notes.path, size: notes.bytes.length, sha256: sha256(notes.bytes) }),
      JSON.stringify({ path: turns.path, size: turns.bytes.length, sha256: sha256(turns.bytes) }),
    ].join("\n");
    writeFileSync(join(files, HOME_MOVE_MANIFEST_LINES), `${manifest}\n`);
    await expect(
      to.incoming.answer(HOME_ARRIVE_ORDER, [
        { move, homeNumber: 2, manifestSha256: sha256(Buffer.from(`${manifest}\n`)) },
      ]),
    ).rejects.toThrow(`${turns.path} did not arrive whole.`);
    expect(to.started).toEqual([]);
  });

  it("reads back a manifest's lines whole when a character of several bytes falls across a megabyte read, and leaves no file open", () => {
    const folder = destination().homeData;
    const file = join(folder, "lines.jsonl");
    // The first line ends so that the "é" of the second begins one byte before the first megabyte ends.
    const second = '{"path":"knowledge/café.md"}';
    const first = "m".repeat(1024 * 1024 - 1 - 1 - second.indexOf("é"));
    writeFileSync(file, `${first}\n${second}\n`);
    expect(readFileSync(file).indexOf(Buffer.from("é"))).toBe(1024 * 1024 - 1);
    expect([...readLines(file)]).toEqual([first, second]);
    // Reading only a manifest's head closes it, so its folder may go after.
    const lines = join(folder, HOME_MOVE_MANIFEST_LINES);
    const head = {
      version: 1,
      projects: [],
      from: { userData: "/old", homeDir: "/home" },
      name: "MacBook Pro",
    };
    writeFileSync(
      lines,
      `${JSON.stringify(head)}\n${JSON.stringify({ path: "knowledge/café.md", size: 5, sha256: sha256(Buffer.from("café")) })}\n`,
    );
    const open = () => readdirSync("/dev/fd").length;
    const before = open();
    for (let n = 0; n < 5; n++)
      expect(readManifest(lines, join(folder, "absent.json"))?.head.name).toBe("MacBook Pro");
    // An earlier test's database may close as it is collected meanwhile; a leak still adds five.
    expect(open()).toBeLessThanOrEqual(before);
  });

  it("lets the packs on their way end before the destination's folder goes when the move is cancelled during the record copy", async () => {
    const old = oldHome();
    // Forty files of a quarter order each: more packs than may be on their way at once.
    const evidence = join(old.userData, "crewmates", "task-1", "evidence");
    mkdirSync(evidence, { recursive: true });
    for (let n = 0; n < 40; n++)
      writeFileSync(join(evidence, `run-${n}.log`), randomBytes(PACK_BYTES / 4 - 1));
    const to = destination();
    const arriving = join(to.homeData, "work", HOME_ARRIVING_DIR);
    let onTheirWay = 0;
    let cancelled = false;
    let startedAfter = 0;
    let unanswered = 0;
    const abandonedWith: number[] = [];
    const held: (() => void)[] = [];
    let everHeld = 0;
    const releaseRest = () => {
      for (const each of held.splice(0)) each();
    };
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === HOME_ABANDON_ORDER) {
          abandonedWith.push(unanswered);
          releaseRest();
        }
        const pack = channel === HOME_PACK_ORDER && !!(args as [{ files?: RecordFile[] }])[0].files;
        if (pack) unanswered += 1;
        if (pack) {
          if (cancelled) startedAfter += 1;
          onTheirWay += 1;
          await new Promise<void>((release) => {
            held.push(release);
            everHeld += 1;
            if (onTheirWay < HOME_MOVE_ORDERS_IN_FLIGHT) return;
            cancelled = true;
            outgoing.cancel();
            // One pack is answered at once, which frees a place; the rest stay on
            // their way a while, or until the destination is told to drop the move.
            held.shift()?.();
            setTimeout(releaseRest, 300);
          });
        }
        try {
          const answer = await to.incoming.answer(
            channel as HomeMoveOrderChannel,
            JSON.parse(JSON.stringify(args)),
          );
          return JSON.parse(JSON.stringify(answer));
        } finally {
          if (pack) unanswered -= 1;
        }
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "cancelled" });
    expect(everHeld).toBe(HOME_MOVE_ORDERS_IN_FLIGHT);
    expect(startedAfter).toBe(0);
    // The destination is told to drop the move only once every pack on its way was answered.
    await vi.waitFor(() => expect(abandonedWith.length).toBeGreaterThan(0));
    expect(abandonedWith).toEqual(abandonedWith.map(() => 0));
    await vi.waitFor(() => expect(filesUnder(arriving)).toEqual([]));
    // Nothing lands later either.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(filesUnder(arriving)).toEqual([]);
  });

  // Formal verification, property test: reading back a pack gives exactly the
  // bytes that were packed, and a pack with any byte changed keeps nothing.
  it("keeps exactly the bytes each file of a pack names, and nothing of a pack with any byte changed", async () => {
    const seed = 9988;
    const random = seeded(seed);
    const pick = (n: number) => Math.floor(random() * n);
    const to = destination();
    for (let index = 0; index < 150; index++) {
      const move = randomUUID();
      const count = 1 + pick(24);
      const files: { path: string; bytes: Buffer }[] = [];
      let total = 0;
      for (let n = 0; n < count; n++) {
        // Empty, one byte, a short line, or up to 200 KB; text that compresses, or bytes that do not.
        const size = [0, 1, 1 + pick(2_000), pick(200_000)][pick(4)] as number;
        if (total + size > PACK_BYTES) break;
        total += size;
        const bytes =
          random() < 0.5
            ? randomBytes(size)
            : Buffer.from(`{"turn":${n},"text":"the footer"}\n`.repeat(1 + size / 16)).subarray(
                0,
                size,
              );
        files.push({ path: `crewmates/task-${pick(4)}/evidence/${n}-${pick(1e6)}.bin`, bytes });
      }
      expect(await to.incoming.answer(HOME_PACK_ORDER, [await packOf(move, files)])).toEqual({
        kept: files.length,
      });
      const kept = join(to.homeData, "work", HOME_ARRIVING_DIR, move, "files");
      const differing = files.filter(
        (file) => !readFileSync(join(kept, ...file.path.split("/"))).equals(file.bytes),
      );
      expect(
        differing.map((file) => file.path),
        `seed ${seed} case ${index}`,
      ).toEqual([]);
      if (total === 0) continue;
      const other = randomUUID();
      const listed = files.map((file) => ({
        path: file.path,
        size: file.bytes.length,
        sha256: sha256(file.bytes),
      }));
      const raw = Buffer.concat(files.map((file) => file.bytes));
      const at = pick(raw.length);
      raw[at] = (raw[at] as number) ^ (1 + pick(255));
      const changed = { move: other, files: listed, ...(await packBytes(raw)) };
      await expect(
        to.incoming.answer(HOME_PACK_ORDER, [changed]),
        `seed ${seed} case ${index} byte ${at}`,
      ).rejects.toThrow("did not arrive whole");
      expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR, other, "files"))).toEqual([]);
    }
  });
});

// Intent: INF-13018 Fix 3. After a move, two local servers started a Node the new
// computer did not have, and the Ready list said nothing; it now asks that computer.

describe("the Ready list's local server programs", () => {
  /** A folder holding one program the destination has, as nvm keeps one Node. */
  function installed() {
    const bin = join(scratchDir("infinitary-move-programs-"), "v24.13.1", "bin");
    mkdirSync(bin, { recursive: true });
    const node = join(bin, "node");
    writeFileSync(node, "#!/bin/sh\n");
    chmodSync(node, 0o755);
    return { bin, node, absent: join(bin, "..", "..", "v24.14.1", "bin", "node") };
  }

  it("names each server whose program that computer does not have, by path or on the command's own search path", async () => {
    const { bin, node, absent } = installed();
    const servers = [
      { name: "Umami growth", program: absent },
      { name: "Cloudflare traffic", program: node },
      { name: "Notes", program: "node", path: bin },
      { name: "Linear tools", program: "linear-mcp", path: bin },
    ];
    const { outgoing, orders } = move(oldHome(), destination(), {
      providers: () => [],
      speaksPrograms: () => true,
      localServers: () => servers,
    });
    const gaps = (await outgoing.ready("mini")).gaps.filter((gap) => gap.id.startsWith("program-"));
    expect(gaps).toEqual([
      {
        id: "program-0",
        level: "notes",
        tone: "warn",
        text: HOME_MOVE_WORDS.programMissing("Umami growth", absent, "Mac mini"),
      },
      {
        id: "program-3",
        level: "notes",
        tone: "warn",
        text: HOME_MOVE_WORDS.programMissing("Linear tools", "linear-mcp", "Mac mini"),
      },
    ]);
    expect(orders).toContain(HOME_PROGRAMS_ORDER);
  });

  it("asks a computer without the change nothing, and blocks no move", async () => {
    const { absent } = installed();
    const older = move(oldHome(), destination(), {
      providers: () => [],
      speaksPrograms: () => false,
      localServers: () => [{ name: "Umami growth", program: absent }],
    });
    const ready = await older.outgoing.ready("mini");
    expect(older.orders).not.toContain(HOME_PROGRAMS_ORDER);
    expect(ready.gaps.map((gap) => gap.id)).not.toContain("program-0");
    expect(ready.gaps.filter((gap) => gap.level === "blocks")).toEqual([]);
  });
});
