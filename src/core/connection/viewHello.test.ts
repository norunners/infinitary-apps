import { type DeviceView, deviceViewSchema } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";
import { lookFor } from "./cardCompatibility";
import { unnumberedFor, unreadLook, viewHas } from "./viewHello";

// A view that says `android` gets the rules a phone gets
// (`ios`): it has only what its hello lists, and no unnumbered push.
describe("a view's hello that says android", () => {
  const android = { protocolVersion: "16.0.0", system: "android", changes: ["card-files"] };
  const ios = { ...android, system: "ios" };
  const mac = { protocolVersion: "16.0.0", system: "macos" };

  it("has only the changes it lists, as an iPhone does, whatever major it speaks", () => {
    expect(viewHas(android, "card-files")).toBe(true);
    expect(viewHas(android, "font-choice")).toBe(false);
    expect(viewHas(ios, "font-choice")).toBe(viewHas(android, "font-choice"));
    expect(viewHas(mac, "font-choice")).toBe(true);
  });

  it("is sent no unnumbered push, as an iPhone is not", () => {
    expect(unnumberedFor(android, "computer-readings-live")).toBe("none");
    expect(unnumberedFor(ios, "computer-readings-live")).toBe("none");
    expect(unnumberedFor(mac, "computer-readings-live")).toBe("live");
  });
});

// A view reads the device list's system word strictly, so a view whose hello
// does not list `android-system` reads `ios` for an Android phone instead.
describe("a device list sent to a view that may not know android", () => {
  const pixel = { id: "d-pixel", name: "Test Pixel", kind: "view", system: "android" };
  const mac = { id: "d-mac", name: "Studio Mac", kind: "work", system: "macos" };
  const older = { protocolVersion: "16.0.0", system: "macos", changes: ["card-files"] };
  const newer = { ...older, changes: ["card-files", "android-system"] };

  it("says ios for an android phone to a view that does not list android-system", () => {
    const unread = unreadLook(older);
    expect(unread).toContain("androidSystem");
    expect(lookFor("inf:devices", [pixel, mac], unread)).toEqual([
      { ...pixel, system: "ios" },
      mac,
    ]);
    expect(lookFor("inf:devices:push", pixel, unread)).toEqual({ ...pixel, system: "ios" });
  });

  it("leaves android as it is for a view that lists android-system", () => {
    const unread = unreadLook(newer);
    expect(unread).not.toContain("androidSystem");
    expect(lookFor("inf:devices", [pixel, mac], unread)).toEqual([pixel, mac]);
  });
});

// #430's approved plan: Size gains 80% and 90%, and a view whose hello does
// not list `smaller-sizes` reads the look's size strictly, so it hears 100 in
// their place and every other size and choice as it was. Bounded check over
// every size, on both ways the home hands a view the look.
describe("a look sent to a view that may not know sizes below 100", () => {
  const older = { protocolVersion: "16.0.0", system: "macos", changes: ["side-by-side-views"] };
  const newer = { ...older, changes: ["side-by-side-views", "smaller-sizes"] };
  const HEARD_BY_OLDER = { 80: 100, 90: 100, 100: 100, 110: 110, 125: 125, 150: 150 };

  it("sends an older view 100 for a size below 100, and a newer view the size", () => {
    for (const [size, heard] of Object.entries(HEARD_BY_OLDER).map(([a, b]) => [Number(a), b])) {
      const look = { theme: "dark", size, sideBySideViews: false };
      expect(lookFor("inf:settings:appearance:get", look, unreadLook(older)), `${size}`).toEqual({
        ...look,
        size: heard,
      });
      expect(
        lookFor("inf:shell:preferences", { appearance: look, layout: {} }, unreadLook(older)),
        `${size} pushed`,
      ).toEqual({ appearance: { ...look, size: heard }, layout: {} });
      expect(lookFor("inf:settings:appearance:get", look, unreadLook(newer)), `${size}`).toEqual(
        look,
      );
    }
  });
});

it("answers and pushes an android phone as ios to a connected view that does not list android-system", async () => {
  const pixel: DeviceView = {
    id: "pixel",
    kind: "view",
    name: "Test Pixel",
    pairedAt: 1_000,
    inReach: true,
    system: "android",
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:list") return [pixel];
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["android-system"] });
  const olderList = z.array(
    deviceViewSchema.extend({ system: z.enum(["macos", "linux", "windows", "ios"]).optional() }),
  );
  expect(olderList.parse(await older.invoke("inf:devices:list", []))).toEqual([
    { ...pixel, system: "ios" },
  ]);
  expect(await current.invoke("inf:devices:list", [])).toEqual([pixel]);
  at.events.emit("inf:devices", [pixel]);
  const pushed = await older.push((push) => push.channel === "inf:devices");
  expect(olderList.parse(pushed.payload)).toEqual([{ ...pixel, system: "ios" }]);
  expect((await current.push((push) => push.channel === "inf:devices")).payload).toEqual([pixel]);
  await older.close();
  await current.close();
});
