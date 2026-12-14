import { rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { answersAt, home } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createManagedPolicy } from "../policy/managedPolicy";

// The approved enterprise policy (docs/connection.md): no device listener,
// including VPN routes; the local door remains and old device sockets stop.
it("keeps only the local TLS door while policy is active, before and after pairing", async () => {
  const source = scratchDir("remote-policy-");
  const file = join(source, "managed-policy.json");
  const block = () => writeFileSync(file, '{"disableRemoteAccess":true}');
  block();
  const policy = await createManagedPolicy({ standIns: { policyDir: source } });
  const addresses = vi.fn(() => ["192.168.1.20", "100.64.0.20"]);
  const at = await home({ policy, address: addresses, localDoor: scratchDir("remote-local-") });
  try {
    at.link();
    await at.connection.settled();
    expect(addresses).not.toHaveBeenCalled();
    expect(at.connection.listening()).toEqual([]);
    expect(await answersAt(at.port)).toBe(false);
    const local = at.connection.localDoor();
    expect(await answersAt(Number(local?.split(":")[1]))).toBe(true);
    const forwarded = new Socket();
    expect(at.connection.acceptSocket?.(forwarded)).toBe(false);
    expect(forwarded.destroyed).toBe(true);
  } finally {
    policy.stop();
  }
});

it("closes an already active device socket and restores its listener when policy lifts", async () => {
  const source = scratchDir("remote-policy-");
  const file = join(source, "managed-policy.json");
  const policy = await createManagedPolicy({ standIns: { policyDir: source } });
  const at = await home({ policy, localDoor: scratchDir("remote-local-") });
  try {
    const device = await at.join();
    const client = await connectClient(device);
    const local = at.connection.localDoor();
    expect(await answersAt(at.port)).toBe(true);
    writeFileSync(file, '{"disableRemoteAccess":true}');
    await policy.refresh();
    expect(await client.closed).toBe(1006);
    expect(await answersAt(at.port)).toBe(false);
    expect(at.connection.localDoor()).toBe(local);
    rmSync(file);
    await policy.refresh();
    await at.connection.settled();
    const back = await connectClient(device);
    await back.close();
  } finally {
    policy.stop();
  }
});
