import { rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { join } from "node:path";
import { SPELLINGS } from "@shared/codeNames";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { ANOTHER_USER, home } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { claimLink } from "../devices/dial";
import { createManagedPolicy } from "../policy/managedPolicy";

// The approved remote allow list (docs/connection.md, "Who gets in"): a
// connection of a kind the organization's list leaves out is refused, and an
// open one is closed as soon as the list drops its kind.

async function policyAt() {
  const source = scratchDir("remote-kinds-");
  const file = join(source, "managed-policy.json");
  const policy = await createManagedPolicy({ standIns: { policyDir: source } });
  const allow = async (kinds: readonly string[] | null) => {
    if (kinds === null) rmSync(file, { force: true });
    else writeFileSync(file, JSON.stringify({ allowRemoteAccess: kinds }));
    await policy.refresh();
  };
  return { policy, allow };
}

it("closes another computer's window when the list drops windows, and keeps its work", async () => {
  const { policy, allow } = await policyAt();
  const at = await home({
    policy,
    localDoor: scratchDir("remote-kinds-local-"),
    pairing: { joinsFromAnotherMac: true },
  });
  try {
    const { link } = at.pairing.invite({ kind: "mac", at: at.at });
    await at.connection.settled();
    const mac = await claimLink(link, { kind: "mac", name: "Mini", user: ANOTHER_USER });
    const window = await connectClient(mac, { as: "view" });
    const work = await connectClient(mac, { as: "work" });
    await allow(["work-computers"]);
    expect(await window.closed).toBe(1006);
    // Its work still gets in on a fresh connection.
    await connectClient(mac, { as: "work" }).then((again) => again.close());
    // A window's hello on a fresh connection is closed at its welcome.
    const late = await connectClient(mac, { hello: false });
    late.sendRaw(
      JSON.stringify({
        t: "hello",
        protocolVersion: PROTOCOL_VERSION,
        as: "view",
        spellings: SPELLINGS,
      }),
    );
    expect(await late.closed).toBe(1006);
    await allow(["computer-windows"]);
    expect(await work.closed).toBe(1006);
    await at.connection.settled();
    const back = await connectClient(mac, { as: "view" });
    await back.close();
  } finally {
    policy.stop();
  }
});

it("closes a phone at its welcome while the list leaves phones out", async () => {
  const { policy, allow } = await policyAt();
  const at = await home({ policy, localDoor: scratchDir("remote-kinds-local-") });
  try {
    const { link } = at.pairing.invite({ kind: "view", at: at.at });
    await at.connection.settled();
    const phone = await claimLink(link, { kind: "view", name: "Test iPhone", system: "ios" });
    await allow(["computer-windows", "work-computers", "this-computer-users"]);
    const late = await connectClient(phone, { hello: false });
    late.sendRaw(
      JSON.stringify({
        t: "hello",
        protocolVersion: PROTOCOL_VERSION,
        as: "view",
        system: "ios",
        spellings: SPELLINGS,
      }),
    );
    expect(await late.closed).toBe(1006);
  } finally {
    policy.stop();
  }
});

it("knows a phone by its hello's system where its pairing kept none, and closes it while phones are left out", async () => {
  const { policy, allow } = await policyAt();
  const at = await home({ policy, localDoor: scratchDir("remote-kinds-local-") });
  try {
    const { link } = at.pairing.invite({ kind: "view", at: at.at });
    await at.connection.settled();
    // Paired before systems were kept: its pairing names no system.
    const phone = await claimLink(link, { kind: "view", name: "Test iPhone" });
    await allow(["computer-windows", "work-computers", "this-computer-users"]);
    const late = await connectClient(phone, { hello: false });
    late.sendRaw(
      JSON.stringify({
        t: "hello",
        protocolVersion: PROTOCOL_VERSION,
        as: "view",
        system: "ios",
        spellings: SPELLINGS,
      }),
    );
    expect(await late.closed).toBe(1006);
  } finally {
    policy.stop();
  }
});

it("listens on loopback alone for other users on this computer, and takes no Tailscale forward", async () => {
  const { policy, allow } = await policyAt();
  await allow(["this-computer-users"]);
  // An address no computer holds: listening on it would fail the whole run.
  const at = await home({
    policy,
    address: () => ["127.0.0.1", "192.0.2.10"],
    localDoor: scratchDir("remote-kinds-local-"),
  });
  try {
    const user = await at.join("work", "Builder");
    const work = await connectClient(user, { as: "work" });
    expect(at.connection.listening()).toEqual([`127.0.0.1:${at.port}`]);
    const forwarded = new Socket();
    expect(at.connection.acceptSocket?.(forwarded)).toBe(false);
    expect(forwarded.destroyed).toBe(true);
    await allow(["phones"]);
    expect(await work.closed).toBe(1006);
  } finally {
    policy.stop();
  }
});
