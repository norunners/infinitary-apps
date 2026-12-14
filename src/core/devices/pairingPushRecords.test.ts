import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type PhonePushLetter,
  type PhonePushRegistration,
  phonePushRegistrationSchema,
} from "@shared/phonePush";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PhonePushes } from "../phonePush";
import { PairingPushRecords } from "./pairingPushRecords";

/**
 * INF-9451's accepted app change: each phone's push registration is bound to
 * the data folder and computer where the phone handed it (`push-home.json`),
 * and a home running anywhere else sends no push or withdrawal and reads no
 * letters until the phone connects and hands its registration again.
 */

const PHONE_1 = "phone-1";
const PHONE_2 = "phone-2";
const DAY = 86_400_000;

const grantUntil = (seconds: number, tag = randomBytes(32).toString("base64url")) =>
  `${seconds}.${tag}`;

function registration(overrides: Partial<PhonePushRegistration> = {}): PhonePushRegistration {
  return {
    token: randomBytes(32).toString("hex"),
    environment: "production",
    grant: grantUntil(1_797_000_000),
    key: randomBytes(32).toString("base64url"),
    ...overrides,
  };
}

function openRecords(
  dir: string,
  computer: string | null,
  clock = { now: 1_795_000_000_000 },
): {
  records: PairingPushRecords;
  problems: string[];
  file: (name: string) => Record<string, unknown>;
} {
  mkdirSync(dir, { recursive: true });
  const problems: string[] = [];
  const records = new PairingPushRecords(
    dir,
    () => clock.now,
    (name, value) => writeFileSync(join(dir, name), JSON.stringify(value)),
    (text) => problems.push(text),
    computer,
  );
  records.load();
  const file = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  return { records, problems, file };
}

describe("push registration home binding (INF-9451)", () => {
  it("sends pushes and reads letters only from the data folder and computer where the phone handed its registration", () => {
    const dirA = scratchDir("infinitary-push-home-a-");
    const dirB = scratchDir("infinitary-push-home-b-");
    const entries = [{ id: PHONE_1 }, { id: PHONE_2 }];
    const first = registration({ withdrawals: true });
    const second = registration();

    const homeA = openRecords(dirA, "computer-a");
    expect(homeA.records.set(PHONE_1, first)).toEqual({ kept: true });
    expect(homeA.records.set(PHONE_2, second)).toEqual({ kept: true });
    expect(homeA.records.targets(entries).map((target) => target.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);
    expect(homeA.records.letterBoxes(entries).map((box) => box.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);
    // pushes.json keeps its strict v1 shape for older builds.
    const savedPushes = homeA.file("pushes.json") as {
      devices: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(savedPushes.devices[PHONE_1] ?? {}).sort()).toEqual([
      "at",
      "environment",
      "grant",
      "key",
      "token",
    ]);

    // Restarting in the same folder on the same computer keeps both phones active.
    const restartedA = openRecords(dirA, "computer-a");
    expect(restartedA.records.targets(entries).map((target) => target.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);
    expect(restartedA.records.letterBoxes(entries).map((box) => box.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);

    // Opening the same folder via a symlink on the same computer still matches.
    const linkParent = scratchDir("infinitary-push-home-link-");
    mkdirSync(linkParent, { recursive: true });
    const linkToA = join(linkParent, "same-home");
    symlinkSync(dirA, linkToA);
    const viaLink = openRecords(linkToA, "computer-a");
    expect(viaLink.records.targets(entries).map((target) => target.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);
    expect(viaLink.records.letterBoxes(entries).map((box) => box.deviceId)).toEqual([
      PHONE_1,
      PHONE_2,
    ]);

    // Opening the same folder path on another computer sends nothing and reads no letters.
    const otherComputer = openRecords(dirA, "computer-b");
    expect(otherComputer.records.targets(entries)).toEqual([]);
    expect(otherComputer.records.letterBoxes(entries)).toEqual([]);
    const renew: PhonePushLetter = {
      v: 1,
      kind: "renew",
      token: randomBytes(32).toString("hex"),
      environment: "production",
      grant: grantUntil(1_798_000_000),
      at: 1_795_000_010_000,
    };
    expect(otherComputer.records.takeLetter(PHONE_1, first.key, renew)).toBe("ignored");

    // Copying the folder elsewhere on the same computer sends nothing and reads no letters.
    cpSync(dirA, dirB, { recursive: true });
    const copiedFolder = openRecords(dirB, "computer-a");
    expect(copiedFolder.records.targets(entries)).toEqual([]);
    expect(copiedFolder.records.letterBoxes(entries)).toEqual([]);
    expect(copiedFolder.records.takeLetter(PHONE_1, first.key, renew)).toBe("ignored");

    // Once phone 1 hands its registration to the copy, only phone 1 resumes there; phone 2 stays quiet.
    expect(copiedFolder.records.set(PHONE_1, first)).toEqual({ kept: true });
    expect(copiedFolder.records.targets(entries).map((target) => target.deviceId)).toEqual([
      PHONE_1,
    ]);
    expect(copiedFolder.records.letterBoxes(entries).map((box) => box.deviceId)).toEqual([PHONE_1]);
    expect(copiedFolder.records.takeLetter(PHONE_1, first.key, renew)).toBe("renewed");
    expect(copiedFolder.records.takeLetter(PHONE_2, second.key, renew)).toBe("ignored");
  });

  it("keeps the home binding after a relay refusal so only the joined home reads its letter box, and clears it on null, stop, remove, or lapse", () => {
    const dirA = scratchDir("infinitary-push-home-refuse-a-");
    const dirB = scratchDir("infinitary-push-home-refuse-b-");
    const clock = { now: 1_795_000_000_000 };
    const entries = [{ id: PHONE_1 }];
    const reg = registration({ grant: grantUntil(1_795_100_000) });

    const homeA = openRecords(dirA, "computer-a", clock);
    homeA.records.set(PHONE_1, reg);
    homeA.records.forget(PHONE_1, reg.grant);
    // Joined home still reads the letter box using the kept key.
    expect(homeA.records.targets(entries)).toEqual([]);
    expect(homeA.records.letterBoxes(entries)).toEqual([{ deviceId: PHONE_1, key: reg.key }]);

    // A copy of the folder with only the kept letter key reads nothing.
    cpSync(dirA, dirB, { recursive: true });
    const copied = openRecords(dirB, "computer-a", clock);
    expect(copied.records.letterBoxes(entries)).toEqual([]);

    // After 30 days past grant expiry, the kept key and home binding are both dropped.
    clock.now = 1_795_100_000_000 + 31 * DAY;
    expect(homeA.records.letterBoxes(entries)).toEqual([]);
    expect((homeA.file("push-home.json") as { devices: Record<string, unknown> }).devices).toEqual(
      {},
    );

    // Null, stop letter, and remove each clear push-home.json.
    const fresh = registration();
    expect(homeA.records.set(PHONE_1, fresh)).toEqual({ kept: true });
    homeA.records.set(PHONE_1, null);
    expect((homeA.file("push-home.json") as { devices: Record<string, unknown> }).devices).toEqual(
      {},
    );

    expect(homeA.records.set(PHONE_1, fresh)).toEqual({ kept: true });
    expect(
      homeA.records.takeLetter(PHONE_1, fresh.key, { v: 1, kind: "stop", at: clock.now + 1 }),
    ).toBe("stopped");
    expect((homeA.file("push-home.json") as { devices: Record<string, unknown> }).devices).toEqual(
      {},
    );

    expect(homeA.records.set(PHONE_1, fresh)).toEqual({ kept: true });
    homeA.records.remove(PHONE_1);
    expect((homeA.file("push-home.json") as { devices: Record<string, unknown> }).devices).toEqual(
      {},
    );
  });

  it("fails closed when push-home.json is missing, unreadable, unwritable, or the computer is unknown", () => {
    const dir = scratchDir("infinitary-push-home-fail-");
    const entries = [{ id: PHONE_1 }];
    const reg = registration();

    // Missing push-home.json (a folder from before this change) sends nothing until re-handed.
    const initial = openRecords(dir, "computer-a");
    initial.records.set(PHONE_1, reg);
    rmSync(join(dir, "push-home.json"));
    const legacy = openRecords(dir, "computer-a");
    expect(legacy.records.targets(entries)).toEqual([]);
    expect(legacy.records.letterBoxes(entries)).toEqual([]);
    expect(legacy.problems).toEqual([]);

    // Corrupt push-home.json logs once, is never overwritten, sends nothing, and refuses setPush.
    writeFileSync(join(dir, "push-home.json"), "{ not valid json");
    const corrupt = openRecords(dir, "computer-a");
    expect(corrupt.problems).toHaveLength(1);
    expect(corrupt.records.targets(entries)).toEqual([]);
    expect(corrupt.records.letterBoxes(entries)).toEqual([]);
    expect(() => corrupt.records.refuseWhileUnreadable()).toThrow(
      "Which home each phone's cards are pushed from cannot be read.",
    );
    corrupt.records.remove(PHONE_1);
    expect(readFileSync(join(dir, "push-home.json"), "utf8")).toBe("{ not valid json");

    // Unwritable push-home.json does not enable pushing until a later hand-over writes it.
    rmSync(join(dir, "push-home.json"));
    const blocked = openRecords(dir, "computer-a");
    mkdirSync(join(dir, "push-home.json", "blocking"), { recursive: true });
    expect(blocked.records.set(PHONE_1, reg)).toEqual({ kept: true });
    expect(blocked.records.targets(entries)).toEqual([]);
    expect(blocked.records.letterBoxes(entries)).toEqual([]);
    expect(blocked.problems).toHaveLength(1);
    rmSync(join(dir, "push-home.json"), { recursive: true });
    expect(blocked.records.set(PHONE_1, reg)).toEqual({ kept: true });
    expect(blocked.records.targets(entries)).toHaveLength(1);
    expect(blocked.records.letterBoxes(entries)).toHaveLength(1);

    // Unknown computer identity fails closed.
    const unknown = openRecords(dir, null);
    expect(unknown.records.targets(entries)).toEqual([]);
    expect(unknown.records.letterBoxes(entries)).toEqual([]);
  });

  // Formal verification (bounded check):
  // Rule: A home sends a phone push or withdrawal and reads a phone's letter box
  // only when both its data folder and its computer match the home where the phone
  // last handed that registration, and a home running anywhere else sends nothing
  // and reads no letters until the phone connects there and hands its registration again.
  it("bounded check: every combination of recorded home, running home, and registration state obeys the rule", () => {
    const dirA = scratchDir("infinitary-push-bound-a-");
    const dirB = scratchDir("infinitary-push-bound-b-");
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });
    // Obtain canonical folder strings through PairingPushRecords' own persisted home record.
    const probeA = openRecords(dirA, "comp-1");
    probeA.records.set(PHONE_1, registration());
    const canonA = (
      probeA.file("push-home.json") as { devices: Record<string, { folder: string }> }
    ).devices[PHONE_1]?.folder;
    const probeB = openRecords(dirB, "comp-1");
    probeB.records.set(PHONE_1, registration());
    const canonB = (
      probeB.file("push-home.json") as { devices: Record<string, { folder: string }> }
    ).devices[PHONE_1]?.folder;
    if (!canonA || !canonB) throw new Error("expected persisted canonical folders");

    const homes = [
      { dir: dirA, folder: canonA, computer: "comp-1" },
      { dir: dirA, folder: canonA, computer: "comp-2" },
      { dir: dirB, folder: canonB, computer: "comp-1" },
      { dir: dirB, folder: canonB, computer: "comp-2" },
    ] as const;
    const recordedOptions: (
      | { kind: "none" }
      | { kind: "corrupt" }
      | { kind: "home"; folder: string; computer: string }
    )[] = [
      { kind: "none" },
      { kind: "corrupt" },
      ...homes.map((home) => ({
        kind: "home" as const,
        folder: home.folder,
        computer: home.computer,
      })),
    ];
    const regStates = ["active", "refused-kept-key", "none"] as const;
    const entries = [{ id: PHONE_1 }];
    const baseReg = registration({ grant: grantUntil(1_796_000_000) });
    const renewLetter: PhonePushLetter = {
      v: 1,
      kind: "renew",
      token: randomBytes(32).toString("hex"),
      environment: "production",
      grant: grantUntil(1_799_000_000),
      at: 1_795_000_050_000,
    };

    let checked = 0;
    for (const running of homes) {
      for (const recorded of recordedOptions) {
        for (const state of regStates) {
          for (const name of [
            "pushes.json",
            "push-withdrawals.json",
            "push-letters.json",
            "push-home.json",
          ]) {
            rmSync(join(running.dir, name), { force: true });
          }
          if (state === "active") {
            writeFileSync(
              join(running.dir, "pushes.json"),
              JSON.stringify({ version: 1, devices: { [PHONE_1]: { ...baseReg, at: 1 } } }),
            );
          } else if (state === "refused-kept-key") {
            writeFileSync(
              join(running.dir, "push-letters.json"),
              JSON.stringify({
                version: 1,
                devices: { [PHONE_1]: { key: baseReg.key, grant: baseReg.grant } },
              }),
            );
          }
          if (recorded.kind === "corrupt") {
            writeFileSync(join(running.dir, "push-home.json"), "{ bad");
          } else if (recorded.kind === "home") {
            writeFileSync(
              join(running.dir, "push-home.json"),
              JSON.stringify({
                version: 1,
                devices: {
                  [PHONE_1]: { folder: recorded.folder, computer: recorded.computer },
                },
              }),
            );
          }

          const { records } = openRecords(running.dir, running.computer);
          const matches =
            recorded.kind === "home" &&
            recorded.folder === running.folder &&
            recorded.computer === running.computer;
          const expectTarget = matches && state === "active";
          const expectBox = matches && state !== "none";

          expect(records.targets(entries).length === 1).toBe(expectTarget);
          expect(records.letterBoxes(entries).length === 1).toBe(expectBox);
          expect(records.takeLetter(PHONE_1, baseReg.key, renewLetter)).toBe(
            expectBox ? "renewed" : "ignored",
          );
          checked += 1;
        }
      }
    }
    expect(checked).toBe(72);
  });

  // Formal verification (seeded sequence check, seed 9451):
  // Checks arbitrary sequences of hand-over, folder copy, computer switch,
  // relay refusal, renew/stop letters, null, and remove across two phones.
  it("seeded sequence check: multi-step operations across folders, computers, and phones obey the rule after every step", () => {
    const dirA = scratchDir("infinitary-push-seq-a-");
    const dirB = scratchDir("infinitary-push-seq-b-");
    const dirs = [dirA, dirB] as const;
    const computers = ["comp-1", "comp-2"] as const;
    const phones = [PHONE_1, PHONE_2] as const;
    const entries = phones.map((id) => ({ id }));

    // Deterministic xorshift32 PRNG with fixed seed 9451.
    let seed = 9451;
    const nextInt = (max: number) => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % max;
    };

    type ModelDevice = {
      state: "none" | "active" | "kept-key";
      home: { dirIndex: number; compIndex: number } | null;
      key: string | null;
      grantExpirySec: number;
      lastLetterAt: number;
    };

    const CASES = 120;
    for (let trial = 0; trial < CASES; trial += 1) {
      for (const dir of dirs) {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
      }
      const clock = { now: 1_795_000_000_000 + trial * 1000 };
      let currentDir = 0;
      let currentComp = 0;
      let grantSeq = 1;
      let letterAt = 100;
      const model: Record<typeof PHONE_1 | typeof PHONE_2, ModelDevice> = {
        [PHONE_1]: { state: "none", home: null, key: null, grantExpirySec: 0, lastLetterAt: 0 },
        [PHONE_2]: { state: "none", home: null, key: null, grantExpirySec: 0, lastLetterAt: 0 },
      };
      const dirAt = (index: number) => (index === 0 ? dirA : dirB);
      const compAt = (index: number) => (index === 0 ? computers[0] : computers[1]);
      let { records } = openRecords(dirAt(currentDir), compAt(currentComp), clock);

      const assertMatchesModel = () => {
        const expectedTargets = phones.filter((id) => {
          const d = model[id];
          return (
            d.state === "active" &&
            d.home?.dirIndex === currentDir &&
            d.home?.compIndex === currentComp
          );
        });
        const expectedBoxes = phones.filter((id) => {
          const d = model[id];
          return (
            d.state !== "none" &&
            d.home?.dirIndex === currentDir &&
            d.home?.compIndex === currentComp
          );
        });
        expect(records.targets(entries).map((t) => t.deviceId)).toEqual(expectedTargets);
        expect(records.letterBoxes(entries).map((b) => b.deviceId)).toEqual(expectedBoxes);
      };

      for (let step = 0; step < 6; step += 1) {
        const action = nextInt(7);
        const phoneId = nextInt(2) === 0 ? PHONE_1 : PHONE_2;
        const dev = model[phoneId];

        if (action === 0) {
          // Phone hands a new registration to the running home.
          const exp = 1_796_000_000 + grantSeq * 1000;
          grantSeq += 1;
          const reg = registration({ grant: grantUntil(exp) });
          expect(records.set(phoneId, reg)).toEqual({ kept: true });
          dev.state = "active";
          dev.home = { dirIndex: currentDir, compIndex: currentComp };
          dev.key = reg.key;
          dev.grantExpirySec = exp;
        } else if (action === 1) {
          // Copy current folder to the other folder (or reopen in same folder) and switch computer.
          const nextDir = nextInt(2);
          const nextComp = nextInt(2);
          if (nextDir !== currentDir) {
            rmSync(dirAt(nextDir), { recursive: true, force: true });
            cpSync(dirAt(currentDir), dirAt(nextDir), { recursive: true });
          }
          currentDir = nextDir;
          currentComp = nextComp;
          ({ records } = openRecords(dirAt(currentDir), compAt(currentComp), clock));
        } else if (action === 2) {
          // Relay refuses active grant on current home (only happens if it was an active target).
          const active = records.targets(entries).find((t) => t.deviceId === phoneId);
          if (active) {
            records.forget(phoneId, active.registration.grant);
            dev.state = "kept-key";
          }
        } else if (action === 3) {
          // Renew letter arrives for phone's key.
          if (dev.key) {
            letterAt += 10;
            const exp = dev.grantExpirySec + 5000;
            const taken = records.takeLetter(phoneId, dev.key, {
              v: 1,
              kind: "renew",
              token: randomBytes(32).toString("hex"),
              environment: "production",
              grant: grantUntil(exp),
              at: letterAt,
            });
            const matches =
              dev.state !== "none" &&
              dev.home?.dirIndex === currentDir &&
              dev.home?.compIndex === currentComp;
            expect(taken).toBe(matches ? "renewed" : "ignored");
            if (matches) {
              dev.state = "active";
              dev.grantExpirySec = exp;
              dev.lastLetterAt = letterAt;
            }
          }
        } else if (action === 4) {
          // Stop letter arrives for phone's key.
          if (dev.key) {
            letterAt += 10;
            const taken = records.takeLetter(phoneId, dev.key, {
              v: 1,
              kind: "stop",
              at: letterAt,
            });
            const matches =
              dev.state !== "none" &&
              dev.home?.dirIndex === currentDir &&
              dev.home?.compIndex === currentComp;
            expect(taken).toBe(matches ? "stopped" : "ignored");
            if (matches) {
              dev.state = "none";
              dev.home = null;
              dev.key = null;
              dev.lastLetterAt = letterAt;
            }
          }
        } else if (action === 5) {
          // Phone withdraws with null.
          records.set(phoneId, null);
          dev.state = "none";
          dev.home = null;
          dev.key = null;
        } else {
          // Home removes device.
          records.remove(phoneId);
          dev.state = "none";
          dev.home = null;
          dev.key = null;
        }
        assertMatchesModel();
      }
    }
  });
});

/**
 * The plan's builder's spec, contract change `phone-push-fcm`: an Android
 * phone's registration names service fcm with its FCM token and production;
 * one without a service is Apple's and is read exactly as before, and
 * `pushes.json` keeps the shape an older app reads.
 */
describe("an Android phone's registration (phone-push-fcm)", () => {
  /** A token FCM hands an app: an instance id, a colon and the APA91 token. */
  const fcmToken = () => `dGhpc2lzYW5pZDpB:APA91b${randomBytes(105).toString("base64url")}`;

  // Formal verification, bounded check. The rule: a registration is kept
  // only when its service is absent, apns or fcm, its token takes that
  // service's form and an fcm one names production; once kept it reads back
  // with the same address, environment, grant, key and service after a
  // restart, every request the computer posts for it names that service
  // (absent meaning apns), and pushes.json holds only Apple's, in its old shape.
  it("bounded check: every service, environment, token form and withdrawals flag is kept, read back and posted as its service", async () => {
    const tokens = [
      // Each token's forms, worked out by hand: Apple takes 32 to 100 bytes of
      // lowercase hexadecimal, FCM 64 to 512 of [A-Za-z0-9_:-].
      { name: "apple", text: "5f".repeat(100), apns: true, fcm: true },
      { name: "firebase", text: fcmToken(), apns: false, fcm: true },
      { name: "short", text: "ab".repeat(20), apns: false, fcm: false },
      { name: "wide", text: "Q".repeat(600), apns: false, fcm: false },
    ];
    const services = [undefined, "apns", "fcm", "gcm"] as const;
    let cases = 0;
    let kept = 0;
    for (const service of services)
      for (const environment of ["production", "development"] as const)
        for (const token of tokens)
          for (const withdrawals of [undefined, true] as const) {
            const label = `${service} ${environment} ${token.name} ${withdrawals}`;
            cases += 1;
            const handed = {
              ...(service ? { service } : {}),
              token: token.text,
              environment,
              grant: grantUntil(1_797_000_000),
              key: randomBytes(32).toString("base64url"),
              ...(withdrawals ? { withdrawals } : {}),
            };
            const expected =
              ((service === undefined || service === "apns") && token.apns) ||
              (service === "fcm" && token.fcm && environment === "production");
            const parsed = phonePushRegistrationSchema.safeParse(handed);
            expect(parsed.success, label).toBe(expected);
            if (!parsed.success) continue;
            kept += 1;
            const dir = scratchDir("infinitary-push-fcm-bounded-");
            const first = openRecords(dir, "computer-a");
            expect(first.records.set(PHONE_1, parsed.data)).toEqual({ kept: true });
            const restarted = openRecords(dir, "computer-a");
            const [target] = restarted.records.targets([{ id: PHONE_1 }]);
            const service_ = service ?? "apns";
            expect(
              {
                ...target?.registration,
                service: target?.registration.service ?? "apns",
              },
              label,
            ).toEqual({ ...handed, service: service_ });
            // pushes.json holds Apple's alone, in the shape an older app reads.
            const apple = restarted.file("pushes.json") as {
              devices: Record<string, Record<string, unknown>>;
            };
            if (service_ === "apns") {
              expect(Object.keys(apple.devices[PHONE_1] ?? {}).sort(), label).toEqual([
                "at",
                "environment",
                "grant",
                "key",
                "token",
              ]);
            } else {
              expect(apple.devices, label).toEqual({});
            }
            // Every request the sender posts for it names its service.
            const requests: Record<string, unknown>[] = [];
            const sender = new PhonePushes({
              targets: () => restarted.records.targets([{ id: PHONE_1 }]),
              forget: () => {},
              relay: "https://relay.test/v1/push",
              fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
                requests.push(JSON.parse(String(init?.body)));
                return new Response(null, { status: 204 });
              }) as typeof fetch,
              onProblem: () => {},
            });
            sender.send({ kind: "card", cardId: "card-1", title: "Ready", body: "Pick one." });
            await sender.settled();
            expect(requests, label).toMatchObject([
              {
                service: service_,
                token: handed.token,
                environment,
                grant: handed.grant,
              },
            ]);
            rmSync(dir, { recursive: true, force: true });
          }
    expect(cases).toBe(64);
    // Apple's forms: two services, two environments, one token, two flags;
    // FCM's: production, two tokens, two flags.
    expect(kept).toBe(8 + 4);
  });

  it("keeps an Android phone's registration out of pushes.json beside an iPhone's, through a restart and a removal", () => {
    const dir = scratchDir("infinitary-push-fcm-files-");
    const entries = [{ id: PHONE_1 }, { id: PHONE_2 }];
    const iphone = registration({ withdrawals: true });
    const android: PhonePushRegistration = {
      service: "fcm",
      token: fcmToken(),
      environment: "production",
      grant: grantUntil(1_797_000_000),
      key: randomBytes(32).toString("base64url"),
      withdrawals: true,
    };
    const home = openRecords(dir, "computer-a");
    home.records.set(PHONE_1, iphone);
    home.records.set(PHONE_2, android);
    const apple = home.file("pushes.json") as { devices: Record<string, unknown> };
    expect(Object.keys(apple.devices)).toEqual([PHONE_1]);
    const fcm = home.file("push-fcm.json") as {
      version: number;
      devices: Record<string, Record<string, unknown>>;
    };
    expect(fcm.version).toBe(1);
    expect(Object.keys(fcm.devices)).toEqual([PHONE_2]);
    expect(Object.keys(fcm.devices[PHONE_2] ?? {}).sort()).toEqual(["at", "grant", "key", "token"]);

    const again = openRecords(dir, "computer-a");
    expect(again.records.targets(entries)).toEqual([
      { deviceId: PHONE_1, registration: iphone },
      { deviceId: PHONE_2, registration: android },
    ]);
    // Removing the Android phone takes it out of the FCM file and leaves the iPhone's.
    again.records.remove(PHONE_2);
    expect(Object.keys((again.file("push-fcm.json") as { devices: object }).devices)).toEqual([]);
    expect(Object.keys((again.file("pushes.json") as { devices: object }).devices)).toEqual([
      PHONE_1,
    ]);
    expect(openRecords(dir, "computer-a").records.targets(entries)).toEqual([
      { deviceId: PHONE_1, registration: iphone },
    ]);
    // Paired again, the phone moves from Android to an iPhone under the same entry: it leaves the FCM file.
    again.records.set(PHONE_2, android);
    expect(Object.keys((again.file("push-fcm.json") as { devices: object }).devices)).toEqual([
      PHONE_2,
    ]);
    again.records.set(PHONE_2, registration());
    expect(Object.keys((again.file("push-fcm.json") as { devices: object }).devices)).toEqual([]);
    expect(Object.keys((again.file("pushes.json") as { devices: object }).devices).sort()).toEqual([
      PHONE_1,
      PHONE_2,
    ]);
    rmSync(dir, { recursive: true, force: true });
  });

  it("a folder without an Android phone writes no FCM file, and an unreadable one pushes nothing and is never written over", () => {
    const dir = scratchDir("infinitary-push-fcm-unreadable-");
    const home = openRecords(dir, "computer-a");
    home.records.set(PHONE_1, registration());
    expect(() => home.file("push-fcm.json")).toThrow();
    writeFileSync(join(dir, "push-fcm.json"), "{ not valid json");
    const broken = openRecords(dir, "computer-a");
    expect(broken.records.targets([{ id: PHONE_1 }])).toEqual([]);
    expect(() => broken.records.refuseWhileUnreadable()).toThrow();
    expect(readFileSync(join(dir, "push-fcm.json"), "utf8")).toBe("{ not valid json");
    rmSync(dir, { recursive: true, force: true });
  });

  it("renews an Android phone's registration from its letter with service fcm, and reads a letter without one as Apple's", () => {
    const dir = scratchDir("infinitary-push-fcm-letter-");
    const clock = { now: 1_795_000_000_000 };
    const home = openRecords(dir, "computer-a", clock);
    const android: PhonePushRegistration = {
      service: "fcm",
      token: fcmToken(),
      environment: "production",
      grant: grantUntil(1_797_000_000),
      key: randomBytes(32).toString("base64url"),
    };
    home.records.set(PHONE_1, android);
    const renew: PhonePushLetter = {
      v: 1,
      kind: "renew",
      service: "fcm",
      token: fcmToken(),
      environment: "production",
      grant: grantUntil(1_798_000_000),
      at: 1,
    };
    expect(home.records.takeLetter(PHONE_1, android.key, renew)).toBe("renewed");
    expect(home.records.targets([{ id: PHONE_1 }])).toEqual([
      {
        deviceId: PHONE_1,
        registration: {
          service: "fcm",
          token: renew.token,
          environment: "production",
          grant: renew.grant,
          key: android.key,
        },
      },
    ]);
    // A later letter that names no service is an iPhone's, as every letter before Android phones.
    const apple: PhonePushLetter = {
      v: 1,
      kind: "renew",
      token: "c4".repeat(32),
      environment: "development",
      grant: grantUntil(1_799_000_000),
      at: 2,
    };
    clock.now += 1;
    expect(home.records.takeLetter(PHONE_1, android.key, apple)).toBe("renewed");
    expect(home.records.targets([{ id: PHONE_1 }])[0]?.registration).toEqual({
      token: apple.token,
      environment: "development",
      grant: apple.grant,
      key: android.key,
    });
    expect(Object.keys((home.file("push-fcm.json") as { devices: object }).devices)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});
