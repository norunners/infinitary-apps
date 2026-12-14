import { X509Certificate } from "node:crypto";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { DeviceAbility } from "@shared/deviceAbilities";
import { type DeviceKind, parsePairingLink } from "@shared/devices";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

/**
 * Each computer's two switches, Can control your first mate and Can take
 * work (docs/devices.md, "What a computer can do" and "The saved list"),
 * as the first mate's computer keeps them: the captain's ask that a computer
 * can be added to run work only (outside request #341), checked by a bounded
 * loop over every kind, every switch state it can reach and every one-switch
 * change, on the real `DevicePairing` and its files.
 *
 * The rules, written from the ask before the code:
 * 1. A computer whose Can control is off is never admitted as a controller,
 *    by this app or by an older app reading the same list.
 * 2. Reading the files back after any write, or a write cut short in either
 *    order, or with the switches file lost, never gives a computer a switch
 *    wider than both what was there before and what was being written.
 * 3. A computer's last ability turns off only by removing it.
 */

type Choice = { control: boolean; work: boolean };

/** Which parts each kind has, typed from docs/devices.md, "Kinds". */
const PARTS: Record<DeviceKind, Choice> = {
  mac: { control: true, work: true },
  work: { control: false, work: true },
  view: { control: true, work: false },
};
const KINDS: DeviceKind[] = ["mac", "work", "view"];
const ABILITIES: DeviceAbility[] = ["control", "work"];
const STATES: Choice[] = [
  { control: true, work: true },
  { control: false, work: true },
  { control: true, work: false },
  { control: false, work: false },
];

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function pairingIn(dir: string): DevicePairing {
  const pairing = new DevicePairing({
    dir,
    onProblem: () => {},
    interfaces: () => ({}),
    ownUid: 501,
  });
  made.push(pairing);
  return pairing;
}

/** Joins a device of `kind`, as Settings → Devices' invite does. */
function joinDevice(pairing: DevicePairing, kind: DeviceKind): string {
  const key = createKeyIdentity("Firstmate device");
  const outcome = pairing.claim(
    {
      code: parsePairingLink(pairing.invite({ kind }).link).code,
      kind,
      name: `A ${kind}`,
      ...(kind === "view" ? {} : { user: { name: "builder", uid: 502 } }),
    },
    {
      headers: {},
      socket: {
        remoteAddress: "192.168.1.30",
        getPeerX509Certificate: () => new X509Certificate(key.cert),
      },
    } as unknown as IncomingMessage,
  );
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.grant.deviceId;
}

const read = (pairing: DevicePairing, id: string): Choice => ({
  control: pairing.controls(id),
  work: pairing.takesWork(id),
});

const savedKind = (dir: string, id: string): DeviceKind =>
  (
    JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")) as {
      devices: { id: string; kind: DeviceKind }[];
    }
  ).devices.find((device) => device.id === id)?.kind as DeviceKind;

/** Turns switches one at a time until the device reads `target`, or throws. */
function reach(pairing: DevicePairing, id: string, target: Choice): void {
  for (const ability of ABILITIES)
    if (!target[ability]) expect(pairing.setAbility(id, ability, false)).toEqual({ ok: true });
  expect(read(pairing, id)).toEqual(target);
}

const within = (inner: Choice, outer: Choice) =>
  (!inner.control || outer.control) && (!inner.work || outer.work);
const both = (a: Choice, b: Choice): Choice => ({
  control: a.control && b.control,
  work: a.work && b.work,
});

/** The states a device of `kind` can stand in: its parts, never with nothing left. */
const reachable = (kind: DeviceKind) =>
  STATES.filter(
    (state) =>
      within(state, PARTS[kind]) &&
      (state.control || state.work) &&
      // A switch the device has starts on; only the captain turns one off.
      (kind === "mac" ||
        (state.control === PARTS[kind].control && state.work === PARTS[kind].work)),
  );

describe("a computer's two switches, every kind and every one-switch change (bounded)", () => {
  it("never lets a computer control, here or in an older app, while its Can control is off", () => {
    let cases = 0;
    for (const kind of KINDS)
      for (const state of reachable(kind)) {
        const dir = join(scratchDir("pairing-abilities-"), "devices");
        const pairing = pairingIn(dir);
        const id = joinDevice(pairing, kind);
        reach(pairing, id, state);
        // This app's own reading, then what an older app reads: the list's kind alone.
        expect(pairing.controls(id)).toBe(state.control);
        const older = savedKind(dir, id);
        if (!state.control) expect(PARTS[older].control).toBe(false);
        if (state.control && !state.work) expect(PARTS[older].work).toBe(false);
        expect(within(PARTS[older], state)).toBe(true);
        cases += 1;
      }
    // mac: three states; work and view: one each.
    expect(cases).toBe(5);
  });

  it("reads back no switch wider than before or after, for every write, cut-short order and lost file", () => {
    let cases = 0;
    for (const kind of KINDS)
      for (const before of reachable(kind))
        for (const ability of ABILITIES)
          for (const on of [true, false]) {
            const dir = join(scratchDir("pairing-abilities-"), "devices");
            const pairing = pairingIn(dir);
            const id = joinDevice(pairing, kind);
            reach(pairing, id, before);
            const listBefore = readFileSync(join(dir, "devices.json"), "utf8");
            const switchesPath = join(dir, "abilities.json");
            const switchesBefore = existsSync(switchesPath)
              ? readFileSync(switchesPath, "utf8")
              : null;
            const answer = pairing.setAbility(id, ability, on);
            const after = answer.ok ? { ...before, [ability]: on } : before;
            expect(read(pairing, id)).toEqual(after);
            const listAfter = readFileSync(join(dir, "devices.json"), "utf8");
            const switchesAfter = existsSync(switchesPath)
              ? readFileSync(switchesPath, "utf8")
              : null;
            pairing.dispose();

            // Each pair of files a restart can find: both written, either cut
            // short, neither, and the switches file lost beside either list.
            const disks: { list: string; switches: string | null; most: Choice }[] = [
              { list: listAfter, switches: switchesAfter, most: after },
              { list: listBefore, switches: switchesBefore, most: before },
              { list: listBefore, switches: switchesAfter, most: both(before, after) },
              { list: listAfter, switches: switchesBefore, most: both(before, after) },
              { list: listBefore, switches: null, most: before },
              { list: listAfter, switches: null, most: after },
            ];
            for (const disk of disks) {
              const copy = join(scratchDir("pairing-abilities-read-"), "devices");
              cpSync(dir, copy, { recursive: true });
              writeFileSync(join(copy, "devices.json"), disk.list);
              if (disk.switches === null) rmSync(join(copy, "abilities.json"), { force: true });
              else writeFileSync(join(copy, "abilities.json"), disk.switches);
              const restarted = pairingIn(copy);
              const back = read(restarted, id);
              expect(within(back, disk.most), JSON.stringify({ kind, before, ability, on })).toBe(
                true,
              );
              // Whole writes read back exactly.
              if (disk.list === listAfter && disk.switches === switchesAfter)
                expect(back).toEqual(after);
              if (disk.list === listBefore && disk.switches === switchesBefore)
                expect(back).toEqual(before);
              // What it settled on reads the same after one more restart.
              restarted.dispose();
              expect(read(pairingIn(copy), id)).toEqual(back);
              cases += 1;
            }
          }
    // (3 mac states + 1 work + 1 view) × 2 switches × on/off × 6 disks.
    expect(cases).toBe(5 * 2 * 2 * 6);
  });

  it("turns off a computer's last ability only by removing it", () => {
    let refusedLast = 0;
    for (const kind of KINDS)
      for (const before of reachable(kind))
        for (const ability of ABILITIES) {
          const dir = join(scratchDir("pairing-abilities-"), "devices");
          const pairing = pairingIn(dir);
          const id = joinDevice(pairing, kind);
          reach(pairing, id, before);
          const answer = pairing.setAbility(id, ability, false);
          const left = read(pairing, id);
          expect(left.control || left.work).toBe(true);
          const wasLast = before[ability] && !before[ability === "control" ? "work" : "control"];
          if (wasLast) {
            expect(answer).toEqual({ ok: false, refused: "last" });
            expect(left).toEqual(before);
            refusedLast += 1;
          }
          // Turning on a part the device lacks is refused as fixed.
          if (!PARTS[kind][ability])
            expect(pairing.setAbility(id, ability, true)).toEqual({ ok: false, refused: "fixed" });
        }
    // mac with one switch left (two states), a work computer, a view.
    expect(refusedLast).toBe(4);
  });

  // #341 plan: "A listed computer keeps at least one of control, take work or
  // can run. Turning off the last one asks to remove it."
  it("lets a computer that keeps a copy turn off its last other switch", () => {
    const dir = join(scratchDir("pairing-abilities-"), "devices");
    const pairing = pairingIn(dir);
    const id = joinDevice(pairing, "work");
    writeFileSync(
      join(dir, "standbys.json"),
      `${JSON.stringify({ version: 1, standbys: [{ deviceId: id, copyAt: null }], dropping: [] })}\n`,
    );
    expect(pairing.setAbility(id, "work", false)).toEqual({ ok: true });
    expect(read(pairing, id)).toEqual({ control: false, work: false });
  });
});

describe("updating keeps every computer as it was", () => {
  it("reads a list written before the switches with every part on, and writes no switches file", () => {
    const dir = join(scratchDir("pairing-abilities-"), "devices");
    const pairing = pairingIn(dir);
    const ids = KINDS.map((kind) => joinDevice(pairing, kind));
    pairing.dispose();
    expect(existsSync(join(dir, "abilities.json"))).toBe(false);
    const restarted = pairingIn(dir);
    KINDS.forEach((kind, at) => {
      expect(read(restarted, ids[at] as string)).toEqual(PARTS[kind]);
    });
    expect(existsSync(join(dir, "abilities.json"))).toBe(false);
  });
});
