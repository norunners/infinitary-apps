import type { Socket } from "node:net";
import type { DeviceGrant } from "@shared/devices";
import { expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { DialStoppedError, dialHome } from "./dial";
import { createKeyIdentity } from "./identity";

// Outside request #386 (INF-10489's approved plan, part reach-another-address),
// and the captain's choice on its review: a window given another address cuts
// its running dial short at whatever step it is on, the local-network search
// and the Tailscale dial included, so it dials the new address at once.

async function grantNothingAnswers(also: string[] = []): Promise<DeviceGrant> {
  const own = createKeyIdentity("Firstmate device");
  return {
    // A claimed port nobody listens on: refused at once.
    at: `127.0.0.1:${await claimedPort()}`,
    also,
    homeKey: "h".repeat(43),
    deviceId: "air",
    kind: "view",
    key: own.key,
    cert: own.cert,
  };
}

it("stops while it listens for the home on the local network", async () => {
  const stop = new AbortController();
  let listening = false;
  const dialing = dialHome(await grantNothingAnswers(), {
    signal: stop.signal,
    find: () => {
      listening = true;
      return new Promise(() => {});
    },
  });
  await vi.waitFor(() => expect(listening).toBe(true));
  stop.abort();
  await expect(dialing).rejects.toBeInstanceOf(DialStoppedError);
});

it("stops while it dials over Tailscale, and closes a connection that opens after", async () => {
  const stop = new AbortController();
  let opened: ((socket: Socket) => void) | undefined;
  const late = { destroy: vi.fn() } as unknown as Socket;
  const dialing = dialHome(await grantNothingAnswers(["100.101.7.3:47623"]), {
    signal: stop.signal,
    // The direct dial to the Tailscale address gives up at once, as off the tailnet.
    timeoutMs: 100,
    dialTailscale: () =>
      new Promise<Socket>((open) => {
        opened = open;
      }),
  });
  await vi.waitFor(() => expect(opened).toBeDefined());
  stop.abort();
  await expect(dialing).rejects.toBeInstanceOf(DialStoppedError);
  opened?.(late);
  await vi.waitFor(() => expect(late.destroy).toHaveBeenCalledOnce());
});
