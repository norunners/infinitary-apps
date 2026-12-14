import { type DeviceView, deviceViewSchema } from "@shared/devices";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// A phone's own Tailscale (`phone-tailscale`; docs/devices.md, "Who is on
// Tailscale"): a view from before reads a device strictly, so it is never
// answered or pushed a phone's `phoneTailscale`; a view naming the change reads it.
it("leaves a phone's own Tailscale out of the list for a view without the change", async () => {
  const iphone: DeviceView = {
    id: "iphone",
    kind: "mac",
    name: "iPhone",
    system: "ios",
    phoneTailscale: { inApp: false, privateNetwork: true },
    pairedAt: 1_000,
    inReach: true,
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:list") return [iphone];
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["phone-tailscale"] });
  const olderList = z.array(deviceViewSchema.omit({ phoneTailscale: true }));
  const { phoneTailscale: _said, ...without } = iphone;
  expect(olderList.parse(await older.invoke("inf:devices:list", []))).toEqual([without]);
  expect(await current.invoke("inf:devices:list", [])).toEqual([iphone]);
  at.events.emit("inf:devices", [iphone]);
  const pushed = await older.push((push) => push.channel === "inf:devices");
  expect(olderList.parse(pushed.payload)).toEqual([without]);
  expect((await current.push((push) => push.channel === "inf:devices")).payload).toEqual([iphone]);
  await older.close();
  await current.close();
});
