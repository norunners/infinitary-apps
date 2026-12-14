import type { DeviceGrant } from "@shared/devices";
import { expect, it } from "vitest";
import { withWindowKept } from "./run";

// Outside request #386 (INF-10489's approved plan, part reach-another-address):
// an address this computer's window reached the first mate at, kept in the
// work's grant too, reaches a work that is already running at its next try.
const running: DeviceGrant = {
  at: "192.168.1.20:47623",
  also: ["100.101.7.3:47623"],
  homeKey: "home-pin",
  deviceId: "mini",
  kind: "mac",
  key: "key",
  cert: "cert",
};

it("tries an address the folder's grant kept since the run started, after the run's own first", () => {
  const kept = { ...running, at: "10.0.0.5:47623", also: [running.at, ...(running.also ?? [])] };
  expect(withWindowKept(running, kept)).toEqual({
    ...running,
    also: ["10.0.0.5:47623", "100.101.7.3:47623"],
  });
});

it("dials as before when the folder's grant is for another home or device, or keeps nothing new", () => {
  const kept = { ...running, at: "10.0.0.5:47623" };
  expect(withWindowKept(running, { ...kept, homeKey: "another-pin" })).toBe(running);
  expect(withWindowKept(running, { ...kept, deviceId: "another" })).toBe(running);
  expect(withWindowKept(running, running)).toBe(running);
  expect(withWindowKept(running, undefined)).toBe(running);
});
