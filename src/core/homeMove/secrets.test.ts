import { createPrivateKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomeMoveOrderChannel } from "@shared/homeMove";
import { SECRET_DEVICE_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import {
  type DisposableCustody,
  disposableCustody,
} from "../../../tests/helpers/disposableCustody";
import {
  destination,
  filesUnder,
  finished,
  listensEverywhere,
  move,
  oldHome,
  ROOMY,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError } from "../connection/connection";
import { approvalCode, decisionMessage } from "../secrets/approvals";
import { readApproverKey } from "../secrets/approverKey";
import { httpSecretBroker } from "../secrets/httpBroker";
import { ProtectedSecrets } from "../secrets/protected";
import { SecretsSettings } from "../secrets/settings";
import { readStandbyHalf, readStandbyLock } from "../standby/lock";
import {
  makeHalf,
  makeLock,
  openKeyWith,
  readSealedSecrets,
  readStandbyLocks,
  SEALED_HERE_FILE,
  sealedFor,
  writeSealedSecrets,
  writeStandbyLocks,
} from "../standby/sealedSecrets";
import { StandbySecrets, type StandbySecretsOptions } from "../standby/secrets";
import { STANDBY_WORDS } from "../standby/words";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "./arriving";
import { type OutgoingHost, START_HERE_OFFER_MS } from "./outgoing";
import { moveSecretsHost } from "./secrets";
import { HOME_MOVE_WORDS } from "./words";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite backups and files crossing between two folders: five times
// the slowest test's fastest measured run (2.4 s), rounded up (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 15_000 });

// Intent: part 1 of INF-7294's approved plan, from the captain's "can we truly
// not move secrets? that's a huge pain if the user needs to manually move
// them": the Secrets cross in every move after one fresh confirmation on the
// old computer at Move now, sealed to the destination's lock and taken there
// with no restore by hand. Native custody and the confirmation are stand-ins;
// the real owner, archive, sealing, orders and record files run.
const MOVED_TOKEN = "ya29.invented-moved-token";

/** A first mate's Secrets on one computer, as Settings drives them, with a calendar broker that records what it sends. */
function secretsAt(dir: string, custody: DisposableCustody) {
  const sent: string[] = [];
  const cards: { title: string; actions: { label: string; effect?: unknown }[] }[] = [];
  const withdrawn: string[] = [];
  const confirmation = { answer: true, available: true, reasons: [] as string[] };
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: {
          available: async () => confirmation.available,
          confirm: async (reason) => {
            confirmation.reasons.push(reason);
            return confirmation.answer;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: (id) => {
      withdrawn.push(id);
    },
    changed: () => {},
    taskTitle: () => "Plan the week",
  });
  settings.registerBroker(
    httpSecretBroker({
      id: "calendar",
      label: "Google Calendar",
      resolve: () => ({
        url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
        method: "GET",
        credentials: {
          token: {
            ref: "calendar",
            delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
          },
        },
        operation: "Read planning calendar",
        read: true,
        result: "Calendar events to the integration owner",
      }),
      send: async (_url, init) => {
        sent.push(new Headers(init.headers).get("authorization") ?? "");
        return new Response(JSON.stringify({ items: [] }), {
          headers: { "content-type": "application/json" },
        });
      },
    }),
  );
  const put = (value: string) =>
    settings.put({
      ref: "calendar",
      label: "Planning calendar",
      value,
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Personal",
    });
  const use = async (id: string) => {
    const receipt = await settings.broker({
      id,
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
    const effect = cards.at(-1)?.actions.find((a) => a.label === SECRETS_WORDS.once)?.effect as
      | { kind: string; arg?: string }
      | undefined;
    if (effect?.kind !== "host" || !effect.arg) throw new Error("No Allow once on the card.");
    await settings.decide(effect.arg);
    await settings.takeBrokerResult(receipt.request);
  };
  /** Presses a card's button, as the captain's click does. */
  const press = async (title: string, label: string) => {
    const effect = cards
      .findLast((card) => card.title === title)
      ?.actions.find((a) => a.label === label)?.effect as
      | { kind: string; arg?: string }
      | undefined;
    if (effect?.kind !== "host" || !effect.arg) throw new Error(`No ${label} on ${title}.`);
    await settings.decide(effect.arg);
  };
  return { settings, sent, put, use, cards, withdrawn, press, confirmation };
}

/** The old home with one secret kept, the destination with its own lock's custody, and the move between them. */
async function secretsMove(
  overrides: Partial<OutgoingHost> = {},
  startHome?: () => Promise<boolean>,
  hybrid = false,
) {
  const old = oldHome();
  const oldSecrets = secretsAt(join(old.userData, "secrets"), disposableCustody());
  await oldSecrets.put(MOVED_TOKEN);
  const lock = disposableCustody();
  const to = destination(startHome);
  to.incoming = new IncomingHomeMove({
    homeData: to.homeData,
    arrivingDir: join(to.homeData, "work", HOME_ARRIVING_DIR),
    homeDir: to.homeDir,
    claudeDir: null,
    appVersion: VERSION,
    addresses: () => ["192.168.1.30:47213"],
    reach: listensEverywhere(() => ["192.168.1.30:47213"]),
    background: true,
    free: () => ROOMY,
    startHome: startHome ?? (async () => true),
    lock,
    log: () => {},
  });
  const moving = move(old, to, {
    secretsKept: () => true,
    secretsGoTo: () => false,
    moveSecrets: moveSecretsHost(
      old.userData,
      oldSecrets.settings,
      () => true,
      undefined,
      () => hybrid,
    ),
    ...overrides,
  });
  return { old, oldSecrets, lock, to, ...moving };
}

/** The first mate on `userData` taking the Secrets sealed to `ownLock`, out of reach of the old home. */
function takingOver(
  userData: string,
  secrets: ReturnType<typeof secretsAt>,
  ownLock: DisposableCustody,
  overrides: Partial<StandbySecretsOptions> = {},
) {
  return new StandbySecrets({
    userData,
    secrets: secrets.settings,
    ownLock,
    speaks: () => true,
    ask: async () => {
      throw new Error("out of reach");
    },
    listed: () => [],
    changed: () => {},
    log: () => {},
    ...overrides,
  });
}

// Intent: INF-8542's approved plan, "A move to another computer: the same
// Move now confirmation as today; the moved values protected once the
// destination runs the new version": a destination that lists the change
// answers its lock's ML-KEM half, and its entry is hybrid.
describe("the post-quantum half in a move", () => {
  it("asks the same one confirmation, seals the destination's entry hybrid, and the new home opens it", async () => {
    const { oldSecrets, old, lock, to, outgoing, progress } = await secretsMove(
      {},
      undefined,
      true,
    );
    const studio = makeLock();
    const studioHalf = makeHalf();
    writeStandbyLocks(old.userData, {
      locks: [{ device: "studio", key: studio.publicKey, pq: studioHalf?.publicKey, at: 1 }],
    });
    const asked = oldSecrets.confirmation.reasons.length;
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(oldSecrets.confirmation.reasons.slice(asked)).toEqual([
      HOME_MOVE_WORDS.secretsReason("Mac mini"),
    ]);
    expect(lock.writes).toEqual(["root", "post-quantum"]);
    const sealed = readSealedSecrets(to.homeData);
    expect(sealed?.keys.map((each) => [each.device, each.kem !== undefined])).toEqual([
      ["studio", true],
      ["mini", true],
    ]);
    const held = await readStandbyLock(lock);
    if (!held || held === "unavailable" || !sealed) throw new Error("The mini kept no lock.");
    expect(openKeyWith(held, sealed)).toBeUndefined();

    const newSecrets = secretsAt(join(to.homeData, "secrets"), disposableCustody());
    const taken = takingOver(to.homeData, newSecrets, lock, { pollMs: 5 });
    await taken.adopt();
    await newSecrets.use("after-hybrid-move");
    expect(newSecrets.sent).toEqual([`Bearer ${MOVED_TOKEN}`]);
    taken.dispose();
  });

  it("drops both items the destination made for a move that does not happen", async () => {
    const { oldSecrets, lock, outgoing } = await secretsMove({}, undefined, true);
    oldSecrets.confirmation.answer = false;
    expect((await outgoing.start("mini")).ok).toBe(false);
    expect(await readStandbyLock(lock)).toBeUndefined();
    expect(await readStandbyHalf(lock)).toBeUndefined();
  });

  it("seals X25519 to a destination that does not list the change, asking it for no half", async () => {
    const { lock, to, outgoing, progress } = await secretsMove();
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(lock.writes).toEqual(["root"]);
    expect(readSealedSecrets(to.homeData)?.keys[0]?.kem).toBeUndefined();
  });
});

describe("Secrets crossing in a move", () => {
  it("asks one confirmation here at Move now, seals the Secrets to the destination's lock, and the new home runs an approved use with no restore by hand", async () => {
    const { oldSecrets, lock, to, outgoing, progress, orders } = await secretsMove();
    const asked = oldSecrets.confirmation.reasons.length;

    expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text).toBe(
      HOME_MOVE_WORDS.secretsMove("Mac mini", false, "devices"),
    );
    expect(await outgoing.start("mini")).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.started("Mac mini"),
    });
    expect(await finished(progress)).toMatchObject({
      stage: "moved",
      text: HOME_MOVE_WORDS.movedSecretsWent("Mac mini"),
    });
    expect(oldSecrets.confirmation.reasons.slice(asked)).toEqual([
      HOME_MOVE_WORDS.secretsReason("Mac mini"),
    ]);
    expect(orders.filter((order) => order === "inf:home:lock")).toEqual(["inf:home:lock"]);
    // The move's lock is never one a copy is sealed to.
    expect(readStandbyLocks(to.homeData).locks).toEqual([]);
    const held = await readStandbyLock(lock);
    if (!held || held === "unavailable") throw new Error("The mini kept no lock.");
    expect(readSealedSecrets(to.homeData)?.keys.map((each) => each.device)).toEqual(["mini"]);

    // The first mate there takes them, asking nobody there.
    const newSecrets = secretsAt(join(to.homeData, "secrets"), disposableCustody());
    const taken = takingOver(to.homeData, newSecrets, lock, { pollMs: 5 });
    await taken.adopt();
    expect(newSecrets.confirmation.reasons).toEqual([]);
    await newSecrets.use("after-move");
    expect(newSecrets.sent).toEqual([`Bearer ${MOVED_TOKEN}`]);
    // The old home approved from no device, so none start there.
    expect((await newSecrets.settings.view()).devices).toEqual([]);
    taken.dispose();
  });

  it("starts no move when the confirmation here is refused, and the destination drops the lock it made for it", async () => {
    const { oldSecrets, lock, to, outgoing, progress, orders, old } = await secretsMove();
    oldSecrets.confirmation.answer = false;
    expect(await outgoing.start("mini")).toEqual({
      ok: false,
      text: HOME_MOVE_WORDS.secretsRefused,
    });
    expect(progress).toEqual([]);
    expect(orders).toEqual([
      "inf:home:ready",
      "inf:home:reach",
      "inf:home:lock",
      "inf:home:abandon",
    ]);
    expect(await readStandbyLock(lock)).toBeUndefined();
    expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR))).toEqual([]);
    expect(readSealedSecrets(old.userData)).toBeUndefined();
  });

  it("keeps a lock the destination already had when the move it was asked for does not happen", async () => {
    const { oldSecrets, lock, outgoing } = await secretsMove();
    const own = makeLock();
    await lock.write("root", Buffer.from(JSON.stringify(own)));
    oldSecrets.confirmation.answer = false;
    expect((await outgoing.start("mini")).ok).toBe(false);
    expect(await readStandbyLock(lock)).toMatchObject({ publicKey: own.publicKey });
  });

  it("takes the destination's key out of the old home's record when the move fails after the seal", async () => {
    const { old, lock, outgoing, progress } = await secretsMove({}, async () => {
      throw new Error("The disk there is full.");
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "failed" });
    expect(sealedFor(old.userData, "mini")).toBe(false);
    expect(await readStandbyLock(lock)).toBeUndefined();
  });

  it("takes the destination's key out when the captain starts the first mate here again", async () => {
    let clock = 1_000_000;
    let arrives = 0;
    const { old, outgoing, progress, to } = await secretsMove({
      now: () => clock,
      inReach: () => false,
      ask: async (_id, channel, args) => {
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
    expect(sealedFor(old.userData, "mini")).toBe(true);
    clock += START_HERE_OFFER_MS;
    await vi.waitFor(() => expect(progress.at(-1)).toMatchObject({ startHere: true }), {
      timeout: 5_000,
    });
    expect(outgoing.startHere().ok).toBe(true);
    expect(sealedFor(old.userData, "mini")).toBe(false);
  });

  it("moves as today to a computer that keeps the sealed Secrets already, asking nothing", async () => {
    const { oldSecrets, outgoing, progress, orders } = await secretsMove({
      secretsGoTo: () => true,
    });
    const asked = oldSecrets.confirmation.reasons.length;
    expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text).toBe(
      HOME_MOVE_WORDS.secretsGo("Mac mini"),
    );
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(oldSecrets.confirmation.reasons.length).toBe(asked);
    expect(orders).not.toContain("inf:home:lock");
  });

  it("asks nothing of a computer whose version does not take the Secrets, or that keeps no lock, and says why they stay", async () => {
    for (const [overrides, line, started] of [
      [
        { moveSecrets: undefined },
        HOME_MOVE_WORDS.secrets("Mac mini"),
        HOME_MOVE_WORDS.started("Mac mini"),
      ],
      [
        { speaksSecrets: false },
        HOME_MOVE_WORDS.secretsStay("Mac mini", "older"),
        HOME_MOVE_WORDS.startedSecretsStay("Mac mini"),
      ],
      [
        { lockless: true },
        HOME_MOVE_WORDS.secretsStay("Mac mini", "no-lock"),
        HOME_MOVE_WORDS.startedSecretsStay("Mac mini"),
      ],
    ] as const) {
      const moving = await secretsMove();
      if ("moveSecrets" in overrides)
        moving.outgoing = move(moving.old, moving.to, {
          secretsKept: () => true,
        }).outgoing;
      if ("speaksSecrets" in overrides)
        moving.outgoing = move(moving.old, moving.to, {
          secretsKept: () => true,
          moveSecrets: moveSecretsHost(
            moving.old.userData,
            moving.oldSecrets.settings,
            () => false,
          ),
        }).outgoing;
      if ("lockless" in overrides)
        moving.outgoing = move(moving.old, destination(), {
          secretsKept: () => true,
          moveSecrets: moveSecretsHost(moving.old.userData, moving.oldSecrets.settings, () => true),
        }).outgoing;
      const asked = moving.oldSecrets.confirmation.reasons.length;
      expect(
        (await moving.outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text,
      ).toBe(line);
      expect(await moving.outgoing.start("mini")).toEqual({ ok: true, text: started });
      expect(moving.oldSecrets.confirmation.reasons.length).toBe(asked);
      expect(await readStandbyLock(moving.lock)).toBeUndefined();
      expect(readSealedSecrets(moving.old.userData)).toBeUndefined();
    }
  });

  it("says why the Secrets stay when they are not open here or this computer cannot confirm the captain, and asks nothing", async () => {
    const closed = await secretsMove();
    closed.outgoing = move(closed.old, closed.to, {
      secretsKept: () => true,
      moveSecrets: {
        ...moveSecretsHost(closed.old.userData, closed.oldSecrets.settings, () => true),
        ready: async () => "closed",
      },
    }).outgoing;
    expect(
      (await closed.outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text,
    ).toBe(HOME_MOVE_WORDS.secretsStay("Mac mini", "closed"));
    const headless = await secretsMove();
    headless.oldSecrets.confirmation.available = false;
    expect(
      (await headless.outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text,
    ).toBe(HOME_MOVE_WORDS.secretsStay("Mac mini", "no-confirm"));
    expect(await headless.outgoing.start("mini")).toEqual({
      ok: true,
      text: HOME_MOVE_WORDS.startedSecretsStay("Mac mini"),
    });
    expect(headless.oldSecrets.confirmation.reasons).toEqual([]);
    expect(headless.orders).not.toContain("inf:home:lock");
  });

  it("says in its first and last steps that the Secrets stayed when Move now could not ask for them after the Ready list said they go", async () => {
    for (const cut of ["no-lock", "no-confirm"] as const) {
      const { oldSecrets, lock, old, outgoing, progress } = await secretsMove();
      expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text).toBe(
        HOME_MOVE_WORDS.secretsMove("Mac mini", false, "devices"),
      );
      // Between the Ready list and the click, the lock there or the way to confirm here went.
      if (cut === "no-lock") lock.state = "unavailable";
      else oldSecrets.confirmation.available = false;
      expect(await outgoing.start("mini")).toEqual({
        ok: true,
        text: HOME_MOVE_WORDS.startedSecretsStay("Mac mini"),
      });
      expect(progress[0]).toMatchObject({
        stage: "copying",
        text: HOME_MOVE_WORDS.startedSecretsStay("Mac mini"),
      });
      expect(await finished(progress)).toMatchObject({
        stage: "moved",
        text: HOME_MOVE_WORDS.movedSecretsStayed("Mac mini"),
      });
      // The move panel says so on every push, not only beside the first and last words.
      for (const push of progress) expect(push.move?.secretsStay).toBe(true);
      expect(oldSecrets.confirmation.reasons).toEqual([]);
      expect(sealedFor(old.userData, "mini")).toBe(false);
    }
  });

  it("ends the pass and drops the lock when the captain cancels after confirming, before the stop, and seals nothing", async () => {
    let moveId = "";
    const { oldSecrets, lock, old, to, outgoing, progress } = await secretsMove({
      localTasks: async () => [
        { id: "task-1", handle: 'INF-1 "Fix the footer"', movable: true, moving: { to: "mini" } },
      ],
    });
    const answer = to.incoming.answer.bind(to.incoming);
    to.incoming.answer = (channel, args) => {
      if (channel === "inf:home:lock") moveId = (args as [{ move: string }])[0].move;
      return answer(channel, args);
    };
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await readStandbyLock(lock)).toMatchObject({ publicKey: expect.any(String) });
    await vi.waitFor(() => expect(progress.at(-1)?.stage).toBe("tasks"));
    expect(outgoing.cancel().ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "cancelled" });
    await vi.waitFor(async () => expect(await readStandbyLock(lock)).toBeUndefined());
    expect(readSealedSecrets(old.userData)).toBeUndefined();
    // Read once: a seal that works spends the pass, so asking again proves nothing.
    const owner = await oldSecrets.settings.moveOwner();
    expect(moveId).not.toBe("");
    expect(await owner?.sealForMove(moveId, () => "sealed")).toBe("unavailable");
  });

  it("says on the new home what to do while its keychain keeps the Secrets sealed, and takes them once it opens", async () => {
    const { lock, to, outgoing, progress } = await secretsMove();
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const newSecrets = secretsAt(join(to.homeData, "secrets"), disposableCustody());
    const taken = takingOver(to.homeData, newSecrets, lock);
    lock.state = "locked";
    await taken.adopt();
    expect(newSecrets.cards.map((card) => card.title)).toEqual([STANDBY_WORDS.waitingTitle]);
    // A later failed try asks nothing again while the card is up.
    await taken.seal();
    expect(newSecrets.cards.map((card) => card.title)).toEqual([STANDBY_WORDS.waitingTitle]);
    // Try again while it is still locked says so once more.
    await newSecrets.press(STANDBY_WORDS.waitingTitle, STANDBY_WORDS.waitingRetry);
    await vi.waitFor(() => expect(newSecrets.cards).toHaveLength(2));
    // Unlocked, the next change of Secrets there takes them and the card goes.
    lock.state = "open";
    const before = newSecrets.withdrawn.length;
    await taken.seal();
    expect(newSecrets.withdrawn.slice(before)).toEqual(["card-secrets-standby-waiting"]);
    await newSecrets.use("after-unlock");
    expect(newSecrets.sent).toEqual([`Bearer ${MOVED_TOKEN}`]);
    taken.dispose();
  });

  it("raises no waiting card on a home that starts locked with only its own file for the copies", async () => {
    const { lock, to, outgoing, progress } = await secretsMove();
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const custody = disposableCustody();
    const newSecrets = secretsAt(join(to.homeData, "secrets"), custody);
    const standbys = (secrets: ReturnType<typeof secretsAt>) =>
      takingOver(to.homeData, secrets, lock, { listed: () => ["studio"] });
    const home = standbys(newSecrets);
    await home.adopt();
    // The new home keeps a copy on another computer: it seals its own file for it.
    writeStandbyLocks(to.homeData, {
      locks: [{ device: "studio", key: makeLock().publicKey, at: 1 }],
    });
    await home.seal();
    expect(readSealedSecrets(to.homeData)?.keys.map((each) => each.device)).toEqual(["studio"]);
    home.dispose();
    // It starts again with its keychain locked, its Secrets and its lock alike: nothing came to it, so nothing waits.
    custody.state = "locked";
    lock.state = "locked";
    const restarted = secretsAt(join(to.homeData, "secrets"), custody);
    const again = standbys(restarted);
    await again.adopt();
    expect(restarted.cards).toEqual([]);
    again.dispose();
  });

  it.each(["seal", "adopt"] as const)(
    "raises no waiting card on a locked home whose own file for the copies predates its marker, once it has run open (%s)",
    async (step) => {
      const { lock, to, outgoing, progress } = await secretsMove();
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "moved" });
      const custody = disposableCustody();
      const standbys = (secrets: ReturnType<typeof secretsAt>) =>
        takingOver(to.homeData, secrets, lock, { listed: () => ["studio"] });
      const home = standbys(secretsAt(join(to.homeData, "secrets"), custody));
      await home.adopt();
      writeStandbyLocks(to.homeData, {
        locks: [{ device: "studio", key: makeLock().publicKey, at: 1 }],
      });
      await home.seal();
      home.dispose();
      // A version before the marker sealed this file: it left no marker beside it.
      rmSync(join(to.homeData, SEALED_HERE_FILE));
      const open = standbys(secretsAt(join(to.homeData, "secrets"), custody));
      await open[step]();
      open.dispose();
      custody.state = "locked";
      lock.state = "locked";
      const restarted = secretsAt(join(to.homeData, "secrets"), custody);
      const again = standbys(restarted);
      await again.adopt();
      expect(restarted.cards).toEqual([]);
      again.dispose();
    },
  );

  it("says before the move that the first mate there asks which Secrets to use, where it keeps its own", async () => {
    const { to, outgoing } = await secretsMove();
    mkdirSync(join(to.homeData, "secrets"), { recursive: true });
    writeFileSync(join(to.homeData, "secrets", "root.json"), "the mini's own Secrets");
    expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text).toBe(
      HOME_MOVE_WORDS.secretsMove("Mac mini", true, "devices"),
    );
  });

  it("leaves a sign-in Secrets keep off the signed-in-here-only line when the Secrets go", async () => {
    const signedIn = () => [
      { name: "Google", inSecrets: true },
      { name: "Linear MCP", inSecrets: true },
      { name: "Slack" },
    ];
    const going = await secretsMove({ integrationsSignedIn: signedIn });
    expect(
      (await going.outgoing.ready("mini")).gaps.find((gap) => gap.id === "integrations")?.text,
    ).toBe(HOME_MOVE_WORDS.integrations("Mac mini", ["Slack"]));
    const staying = await secretsMove({ integrationsSignedIn: signedIn, moveSecrets: undefined });
    expect(
      (await staying.outgoing.ready("mini")).gaps.find((gap) => gap.id === "integrations")?.text,
    ).toBe(HOME_MOVE_WORDS.integrations("Mac mini", ["Google", "Linear MCP", "Slack"]));
  });
});

// Intent: part 2 of INF-7294's approved plan, from the same words: a move
// carries the approving devices, and the old computer becomes one after the
// same confirmation at Move now, while a copy's takeover starts with none.
// Keys and signatures are real P-256 ones, so the new home's verifier decides.
describe("approving devices crossing in a move", () => {
  const PHONE = "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35";
  const phoneKey = () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    return { privateKey: pair.privateKey, key };
  };
  /** A device's Allow on one waiting use, signed with `privateKey`, as a phone sends it. */
  const allow = async (
    settings: SecretsSettings,
    request: string,
    device: string,
    privateKey: KeyObject,
  ): Promise<string> => {
    const approvals = await settings.approvals(device);
    const use = (await settings.approvals(PHONE)).waiting.find((one) => one.request === request);
    if (!use || !approvals.home) throw new Error("No use waits on the new home.");
    const fields = { ...use, home: approvals.home, device, generation: 1, nonce: use.nonce ?? "" };
    const signature = sign("sha256", Buffer.from(decisionMessage(fields)), {
      key: privateKey,
      dsaEncoding: "der",
    }).toString("base64");
    const decision = { kind: "allow" as const, request: use.request, device, generation: 1 };
    return (await settings.decideRemotely({ ...decision, nonce: fields.nonce, signature })).state;
  };
  const broker = (settings: SecretsSettings, id: string) =>
    settings.broker({
      id,
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });

  // Review of #341 part 3: only computers with Can control on answer
  // requests, so a move that turns it off on the computer it leaves does not
  // name that computer among the approving devices, nor say it does.
  it("leaves the old computer out of the approving devices when the move turns its Can control off", async () => {
    const { old, oldSecrets, lock, to } = await secretsMove();
    const approver = disposableCustody();
    const { outgoing, progress } = move(old, to, {
      secretsKept: () => true,
      secretsGoTo: () => false,
      moveSecrets: moveSecretsHost(old.userData, oldSecrets.settings, () => true, approver),
    });
    const phone = phoneKey();
    await oldSecrets.settings.enroll({ device: PHONE, label: "Pocket phone", key: phone.key });
    await oldSecrets.press(
      SECRET_DEVICE_WORDS.enrollTitle("Pocket phone"),
      SECRET_DEVICE_WORDS.confirm,
    );
    const leave = { control: false, run: true };

    expect(
      (await outgoing.ready("mini", leave)).gaps.find((gap) => gap.id === "secrets")?.text,
    ).toBe(HOME_MOVE_WORDS.secretsMove("Mac mini", false, "devices"));
    expect((await outgoing.start("mini", leave)).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(await readApproverKey(approver)).toBeNull();

    const newSecrets = secretsAt(join(to.homeData, "secrets"), disposableCustody());
    const taken = takingOver(to.homeData, newSecrets, lock);
    await taken.adopt();
    expect((await newSecrets.settings.view()).devices).toEqual([
      { device: PHONE, label: "Pocket phone", generation: 1, code: approvalCode(phone.key) },
    ]);
    taken.dispose();
  });

  it("lets a phone enrolled on the old home and the old computer itself approve on the new home, and nobody else", async () => {
    const { old, oldSecrets, lock, to } = await secretsMove();
    const approver = disposableCustody();
    const { outgoing, progress } = move(old, to, {
      secretsKept: () => true,
      secretsGoTo: () => false,
      moveSecrets: moveSecretsHost(old.userData, oldSecrets.settings, () => true, approver),
    });
    const phone = phoneKey();
    await oldSecrets.settings.enroll({ device: PHONE, label: "Pocket phone", key: phone.key });
    await oldSecrets.press(
      SECRET_DEVICE_WORDS.enrollTitle("Pocket phone"),
      SECRET_DEVICE_WORDS.confirm,
    );
    const studio = makeLock();
    writeStandbyLocks(old.userData, {
      locks: [{ device: "studio", key: studio.publicKey, at: 1 }],
    });

    expect((await outgoing.ready("mini")).gaps.find((gap) => gap.id === "secrets")?.text).toBe(
      HOME_MOVE_WORDS.secretsMove("Mac mini", false, "here"),
    );
    const asked = oldSecrets.confirmation.reasons.length;
    expect((await outgoing.start("mini")).ok).toBe(true);
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(oldSecrets.confirmation.reasons.slice(asked)).toEqual([
      HOME_MOVE_WORDS.secretsReason("Mac mini"),
    ]);
    const self = await readApproverKey(approver);
    if (!self) throw new Error("This computer kept no approval key.");
    const sealed = readSealedSecrets(to.homeData);
    if (!sealed) throw new Error("The move sealed nothing.");

    const newSecrets = secretsAt(join(to.homeData, "secrets"), disposableCustody());
    const taken = takingOver(to.homeData, newSecrets, lock);
    await taken.adopt();
    const view = await newSecrets.settings.view();
    expect(view.devices).toEqual([
      { device: PHONE, label: "Pocket phone", generation: 1, code: approvalCode(phone.key) },
      {
        device: self.device,
        label: "MacBook Pro",
        generation: 1,
        code: approvalCode(self.publicKey),
        paired: "old-home",
      },
    ]);

    // Only a carried device's own signature allows a use there.
    const first = await broker(newSecrets.settings, "phone-after-move");
    expect(first.state).toBe("waiting");
    const by = (device: string, key: KeyObject) =>
      allow(newSecrets.settings, first.request, device, key);
    expect(await by(PHONE, phoneKey().privateKey)).toBe("waiting");
    expect(await by("studio-phone", phone.privateKey)).toBe("waiting");
    expect(newSecrets.sent).toEqual([]);
    expect(["executing", "completed"]).toContain(await by(PHONE, phone.privateKey));
    await vi.waitFor(() => expect(newSecrets.sent).toEqual([`Bearer ${MOVED_TOKEN}`]));
    const mac = await broker(newSecrets.settings, "mac-after-move");
    const macKey = createPrivateKey({
      key: Buffer.from(self.privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    });
    expect(["executing", "completed"]).toContain(
      await allow(newSecrets.settings, mac.request, self.device, macKey),
    );
    await vi.waitFor(() => expect(newSecrets.sent).toHaveLength(2));
    taken.dispose();

    // A copy taking over from the same sealed file starts with no approving device.
    const studioData = scratchDir("infinitary-home-move-studio-");
    writeSealedSecrets(studioData, sealed);
    const studioLock = disposableCustody();
    await studioLock.write("root", Buffer.from(JSON.stringify(studio)));
    const studioSecrets = secretsAt(join(studioData, "secrets"), disposableCustody());
    const takeover = takingOver(studioData, studioSecrets, studioLock);
    await takeover.adopt();
    expect((await studioSecrets.settings.view()).entries.map((entry) => entry.ref)).toEqual([
      "calendar",
    ]);
    expect((await studioSecrets.settings.view()).devices).toEqual([]);
    takeover.dispose();
  });
});

describe("the protected owner's pass for a move", () => {
  it("seals only for the move the captain confirmed, once", async () => {
    const custody = disposableCustody();
    const dir = scratchDir("infinitary-move-pass-");
    const owner = await ProtectedSecrets.open({
      dir,
      custody,
      initialize: true,
      environment: () => ({}),
      authentication: { available: async () => true, confirm: async () => true },
    });
    const lock = { device: "mini", key: makeLock().publicKey };
    const sealed = (move: string) => owner.sealForMove(move, (_files, _home, to) => to.device);
    expect(await sealed("move-1")).toBe("unavailable");
    expect(await owner.confirmMove("move-1", lock, "Move")).toBe("confirmed");
    expect(await sealed("move-2")).toBe("unavailable");
    expect(await sealed("move-1")).toBe("unavailable");
    expect(await owner.confirmMove("move-1", lock, "Move")).toBe("confirmed");
    expect(await sealed("move-1")).toBe("mini");
    expect(await sealed("move-1")).toBe("unavailable");
  });
});
