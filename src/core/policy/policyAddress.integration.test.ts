import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { OWN_IDENTITY } from "@shared/codeNames";
import * as m from "@shared/i18n/messages.generated";
import {
  type ManagedPolicy,
  NO_POLICY,
  REMOTE_ACCESS_DISABLED_REASON,
} from "@shared/managedPolicy";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type CollectorTls, collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import {
  namePolicyAddress,
  type PolicyServer,
  policyServer,
  type SigningKey,
  signedAnswer,
  signingKey,
} from "../../../tests/helpers/policyAddressStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "../devices/identity";
import { JoinedHome } from "../devices/joinedHome";
import { runCli } from "../helper/cli";
import { lockFolder } from "../helper/lock";
import { helperWords } from "../helper/words";
import { useSystemRootsForTests } from "../trustedRoots";
import { laterChannelPolicy, lockedChannel } from "../update/channelLock";
import { createManagedPolicy, keepsStableNow, type ManagedPolicyOwner } from "./managedPolicy";
import { POLICY_ADDRESS_FOLDER } from "./policyAddress";
import { policyForHome } from "./reportPolicy";

/**
 * The approved policy address plan (docs/managed-policy.md, "A policy
 * address"): an administrator names an HTTPS address and pins its signing
 * keys in a source on the computer; each computer reads it with no cookie
 * or identity, its version as the User-Agent, its own trusted list and
 * redirects refused; it accepts a copy only when a
 * pinned key signed it, its serial is not below the last one accepted and it
 * has not expired, keeps the last good copy in the app's data, and otherwise
 * names the address as unreadable, which turns every switch on and locks
 * the update channel at Stable.
 *
 * The address is a real local HTTPS server on certificates OpenSSL made for
 * the run, under an authority only this test's trusted list holds, and the
 * keys are Ed25519 keys made for the run.
 */

let tls: CollectorTls;
beforeAll(() => {
  tls = collectorTlsFixture(scratchDir("infinitary-policy-address-tls-"));
}, 15_000);
beforeEach(() => {
  useSystemRootsForTests(() => [tls.ca]);
});

const servers: PolicyServer[] = [];
const owners: ManagedPolicyOwner[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const owner of owners.splice(0)) owner.stop();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  useSystemRootsForTests();
});

const VERSION = "Infinitary/0.8.17-alpha.148";

async function address(): Promise<PolicyServer> {
  const server = await policyServer(tls);
  servers.push(server);
  return server;
}

/**
 * The server answers this signed policy, with an ETag a server could use to
 * tell computers apart if they sent it back.
 */
function serves(server: PolicyServer, key: SigningKey, policy: Record<string, unknown>): void {
  const body = signedAnswer(key, policy);
  server.answer((_, response) => {
    response.setHeader("etag", `"computer-tag-${policy.serial}"`);
    response.setHeader("content-type", "application/json");
    response.end(body);
  });
}

type World = { policyDir: string; kept: string; now?: () => number };

function world(): World {
  return { policyDir: scratchDir("infinitary-policy-dir-"), kept: scratchDir("policy-kept-") };
}

async function start(at: World): Promise<ManagedPolicyOwner> {
  const owner = await createManagedPolicy({
    standIns: { policyDir: at.policyDir },
    address: { folder: at.kept, userAgent: VERSION, ...(at.now ? { now: at.now } : {}) },
  });
  owners.push(owner);
  return owner;
}

const ALL_ON = {
  disableBrowser: true,
  disableRemoteAccess: true,
  restrictLoopbackMcp: true,
  disableDiagnostics: true,
  disableUsageConnection: true,
  disablePersonalResources: true,
  disableClaudePluginSkills: true,
  disableRepositorySkills: true,
  disableBuiltInBrowserEngine: true,
  // An unreadable address allows no kind of remote connection (docs/managed-policy.md).
  allowRemoteAccess: [],
  requireLocalApproval: true,
  // INF-11292's plan, part organization-hooks: an unreadable address keeps only the organization's hooks and adds none.
  allowManagedHooksOnly: true,
  hooks: {},
  // An unreadable address leaves only the ask approval mode and adds no review rule.
  allowedApprovalModes: [],
  autoReview: { environment: [], allow: [], soft_deny: [], hard_deny: [] },
  updateChannel: "stable",
  runbooks: {},
  // An unreadable source counts as an empty MCP allowlist, kept as one list every server must match.
  allowedMcpServers: [[]],
  deniedMcpTools: [],
  // An unreadable address lets the crew's browser open no site (docs/managed-policy.md).
  browserAllowedUrls: [],
  browserBlockedUrls: [],
  browserRequestHeaders: [],
  disableBrowserDownloads: true,
  disableBrowserHttpOverride: true,
};

/** The one address source of a policy. */
function theAddress(policy: ManagedPolicy) {
  expect(policy.addresses).toHaveLength(1);
  return policy.addresses?.[0];
}

describe("a policy address", () => {
  it("applies a copy a pinned key signed, read with no identity and never sending back the server's ETag", async () => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 7, disableBrowser: true });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    const owner = await start(at);

    const policy = owner.current();
    expect(theAddress(policy)).toMatchObject({
      kind: "address",
      location: server.url,
      state: "read",
      values: { disableBrowser: true },
      serial: 7,
    });
    expect(theAddress(policy)?.answeredAt).toEqual(expect.any(String));
    expect(policy.effective.disableBrowser).toBe(true);
    expect(policy.effective.disableRemoteAccess).toBe(false);

    const [first] = server.seen;
    expect(first?.method).toBe("GET");
    expect(first?.headers["user-agent"]).toBe(VERSION);
    expect(first?.headers.cookie).toBeUndefined();
    expect(first?.headers.authorization).toBeUndefined();
    expect(first?.headers["if-none-match"]).toBeUndefined();

    await owner.readAddresses();
    expect(server.seen).toHaveLength(2);
    expect(server.seen[1]?.headers["if-none-match"]).toBeUndefined();
    expect(theAddress(owner.current())).toMatchObject({ state: "read", serial: 7 });
    expect(owner.current().effective.disableBrowser).toBe(true);
  });

  it.each([
    ["a copy no pinned key signed", "signature"],
    ["a copy with a serial below the one accepted", "older-serial"],
    ["a copy past its expiry", "expired"],
    ["a redirect", "redirect"],
  ] as const)("refuses %s and turns every switch on, naming why", async (_, problem) => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 5 });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    const owner = await start(at);
    expect(theAddress(owner.current())?.state).toBe("read");
    expect(owner.current().effective).toEqual(allOff());

    if (problem === "signature") serves(server, signingKey(), { serial: 6 });
    if (problem === "older-serial") serves(server, key, { serial: 4 });
    if (problem === "expired")
      serves(server, key, { serial: 6, expires: new Date(Date.now() - 1000).toISOString() });
    if (problem === "redirect")
      server.answer((_, response) => {
        response.statusCode = 302;
        response.setHeader("location", "https://127.0.0.1/elsewhere.json");
        response.end();
      });
    await owner.readAddresses();

    expect(theAddress(owner.current())).toMatchObject({ state: "unreadable", problem, serial: 5 });
    expect(owner.current().effective).toEqual(ALL_ON);
  });

  it("applies the kept copy at once at the next start while the address gives no answer", async () => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 3, disableRemoteAccess: true });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    (await start(at)).stop();
    await server.close();

    const began = Date.now();
    const owner = await start(at);
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(theAddress(owner.current())).toMatchObject({ state: "read", serial: 3 });
    expect(owner.current().effective.disableRemoteAccess).toBe(true);
    expect(owner.current().effective.disableBrowser).toBe(false);
  });

  it("does not apply a kept copy no pinned key signed, one edited in place, or one that expired", async () => {
    const server = await address();
    const key = signingKey();
    let clock = Date.parse("2026-12-09T17:00:00Z");
    serves(server, key, { serial: 3, expires: "2026-12-09T18:00:00Z" });
    const at = { ...world(), now: () => clock };
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    const first = await start(at);
    expect(theAddress(first.current())).toMatchObject({ state: "read", serial: 3 });
    first.stop();
    expect(readdirSync(at.kept)).toHaveLength(1);
    await server.close();

    clock = Date.parse("2026-12-09T18:00:01Z");
    const expired = await start(at);
    expect(theAddress(expired.current())).toMatchObject({
      state: "unreadable",
      problem: "expired",
      serial: 3,
    });
    expect(expired.current().effective).toEqual(ALL_ON);
    expired.stop();
    clock = Date.parse("2026-12-09T17:30:00Z");

    const other = world();
    other.kept = at.kept;
    other.now = at.now;
    namePolicyAddress(other.policyDir, server.url, [signingKey().publicKey]);
    const rotated = await start(other);
    expect(theAddress(rotated.current())).toMatchObject({
      state: "unreadable",
      problem: "no-copy",
    });
    rotated.stop();

    const [file] = readdirSync(at.kept);
    const kept = JSON.parse(readFileSync(join(at.kept, file as string), "utf8"));
    writeFileSync(
      join(at.kept, file as string),
      JSON.stringify({ ...kept, policy: Buffer.from('{"serial":99}').toString("base64") }),
    );
    const tampered = await start(at);
    expect(theAddress(tampered.current())).toMatchObject({
      state: "unreadable",
      problem: "no-copy",
    });
    expect(tampered.current().effective).toEqual(ALL_ON);
  });

  it("turns every switch on at its expiry without another read", async () => {
    const server = await address();
    const key = signingKey();
    let clock = Date.parse("2026-12-09T17:00:00Z");
    serves(server, key, { serial: 1, expires: "2026-12-09T17:30:00Z" });
    const at = { ...world(), now: () => clock };
    namePolicyAddress(at.policyDir, server.url, [key.publicKey], { policyRefreshMinutes: 1440 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const owner = await start(at);
    expect(theAddress(owner.current())?.state).toBe("read");
    const changed = new Promise<ManagedPolicy>((resolve) => owner.subscribe(resolve));
    clock = Date.parse("2026-12-09T17:30:00.001Z");
    await vi.advanceTimersByTimeAsync(30 * 60_000 + 1);
    const next = await changed;
    expect(server.seen).toHaveLength(1);
    expect(theAddress(next)).toMatchObject({ state: "unreadable", problem: "expired" });
    expect(next.effective).toEqual(ALL_ON);
  });

  it("starts after ten seconds with no copy, unreadable, and applies the answer when it comes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const key = signingKey();
    const at = world();
    const url = "https://policy.example.test/infinitary.json";
    namePolicyAddress(at.policyDir, url, [key.publicKey]);
    let answer: ((body: string) => void) | undefined;
    const starting = createManagedPolicy({
      standIns: { policyDir: at.policyDir },
      address: {
        folder: at.kept,
        userAgent: VERSION,
        fetch: () =>
          new Promise((resolve) => {
            answer = (body) => resolve({ kind: "copy", body });
          }),
      },
    });
    let started: ManagedPolicyOwner | undefined;
    void starting.then((owner) => {
      started = owner;
    });
    // The ten seconds start once the read is asked for.
    await vi.waitFor(() => expect(answer).toBeDefined());
    await vi.advanceTimersByTimeAsync(9_000);
    expect(started).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    const owner = await starting;
    owners.push(owner);
    expect(theAddress(owner.current())).toMatchObject({ state: "unreadable", problem: "no-copy" });
    expect(owner.current().effective).toEqual(ALL_ON);

    const changed = new Promise<ManagedPolicy>((resolve) => owner.subscribe(resolve));
    answer?.(signedAnswer(key, { serial: 1, disableBrowser: true }));
    const next = await changed;
    expect(theAddress(next)).toMatchObject({ state: "read", serial: 1 });
    expect(next.effective).toEqual({ ...allOff(), disableBrowser: true });
  });

  it("reaches a home that does not read addresses as switches that still count it", async () => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 2, disableBrowser: true });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    const owner = await start(at);
    const older = policyForHome([], owner.current());
    expect(older.addresses).toBeUndefined();
    expect(older.effective.disableBrowser).toBe(true);
    expect(policyForHome(["managed-policy-lists"], owner.current()).addresses).toHaveLength(1);
  });
});

async function workCommand(args: readonly string[], dataDir: string, policyDir: string) {
  const stdout = new PassThrough();
  let text = "";
  stdout.setEncoding("utf8").on("data", (chunk: string) => {
    text += chunk;
  });
  const code = await runCli(args, {
    version: VERSION.slice("Infinitary/".length),
    place: {
      packaged: false,
      flavor: "dev",
      spelling: OWN_IDENTITY,
      dataDir,
      folderSpelling: OWN_IDENTITY,
      move: null,
      retired: false,
    },
    launcher: { executable: process.execPath, args: [] },
    serviceManager: null,
    backgroundEnv: {},
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
    stdin: new PassThrough(),
    stdout,
    stopSignal: () => new Promise(() => {}),
  });
  return { code, text };
}

// docs/managed-policy.md, "How it is read": short-lived work commands only read the cache.
it.each([
  ["join", "the-home-link"],
  ["join", "--from-home"],
  ["connect", "--from-home"],
  ["update", "--from-home"],
  ["restart", "--from-home"],
  ["remove", "--from-home"],
] as const)(
  "reads the signed policy without keeping a copy for work %s %s",
  async (command, arg) => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 1, disableRemoteAccess: true });
    const dataDir = scratchDir("infinitary-command-policy-work-");
    const { policyDir } = world();
    namePolicyAddress(policyDir, server.url, [key.publicKey]);
    const { code, text } = await workCommand([command, arg], dataDir, policyDir);
    expect(code).toBe(1);
    expect(text).toContain(
      arg === "--from-home" ? REMOTE_ACCESS_DISABLED_REASON : m.settingsPolicyRemoteOff(),
    );
    expect(server.seen.map(({ headers }) => headers["user-agent"])).toEqual([VERSION]);
    expect(existsSync(join(dataDir, POLICY_ADDRESS_FOLDER))).toBe(false);
  },
);

// docs/managed-policy.md, "How it is read": only the work run holding the folder can write its cache.
it("does not write a signed copy when the work folder is already held", async () => {
  const server = await address();
  const key = signingKey();
  const dataDir = scratchDir("infinitary-busy-policy-work-");
  const { policyDir } = world();
  const kept = join(dataDir, POLICY_ADDRESS_FOLDER);
  namePolicyAddress(policyDir, server.url, [key.publicKey]);
  const identity = createKeyIdentity("Work computer");
  new JoinedHome(dataDir).join(
    {
      at: "127.0.0.1:47213",
      homeKey: identity.pin,
      deviceId: "work",
      kind: "work",
      key: identity.key,
      cert: identity.cert,
      onHomeMac: false,
    },
    1_000,
  );

  const release = lockFolder(dataDir);
  try {
    serves(server, key, { serial: 1 });
    const { code, text } = await workCommand(["run"], dataDir, policyDir);
    expect(code).toBe(1);
    expect(text).toContain(helperWords.busy[0]);
    expect(server.seen).toHaveLength(1);
    expect(existsSync(kept)).toBe(false);
  } finally {
    release();
  }
});

it("keeps answers between acquiring and releasing policy cache custody", async () => {
  const server = await address();
  const key = signingKey();
  const at = world();
  namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
  serves(server, key, { serial: 1 });
  const owner = await createManagedPolicy({
    standIns: { policyDir: at.policyDir },
    address: { folder: at.kept, userAgent: VERSION, loadOnly: true },
  });
  owners.push(owner);
  expect(theAddress(owner.current())?.serial).toBe(1);
  expect(readdirSync(at.kept)).toEqual([]);

  serves(server, key, { serial: 2 });
  owner.startKeepingAddressCopies();
  await owner.readAddresses();
  const files = readdirSync(at.kept);
  expect(files).toHaveLength(1);
  const path = join(at.kept, files[0] as string);
  expect(JSON.parse(readFileSync(path, "utf8")).policy).toBe(
    Buffer.from('{"serial":2}').toString("base64"),
  );

  await owner.stopKeepingAddressCopies();
  serves(server, key, { serial: 3 });
  await owner.readAddresses();
  expect(theAddress(owner.current())?.serial).toBe(3);
  expect(JSON.parse(readFileSync(path, "utf8")).policy).toBe(
    Buffer.from('{"serial":2}').toString("base64"),
  );
});

/**
 * docs/managed-policy.md, "The update channel": a computer that runs work
 * checks its own Stable lock again when an update arrives, for a home that
 * did not, and a policy address counts there as one more source.
 */
describe("a computer's own Stable lock, checked as an update arrives", () => {
  it("counts a lock only a policy address sets, and an address that cannot be read, writing no copy", async () => {
    const server = await address();
    const key = signingKey();
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    const check = () =>
      keepsStableNow({
        standIns: { policyDir: at.policyDir },
        userAgent: VERSION,
        folder: at.kept,
      });

    serves(server, key, { serial: 1, updateChannel: "stable" });
    expect(await check()).toBe(true);
    serves(server, key, { serial: 2, updateChannel: "alpha" });
    expect(await check()).toBe(false);
    serves(server, key, { serial: 3 });
    expect(await check()).toBe(false);
    server.answer((_, response) => {
      response.statusCode = 302;
      response.setHeader("location", "https://127.0.0.1/elsewhere.json");
      response.end();
    });
    expect(await check()).toBe(true);

    expect(server.seen.map((seen) => seen.headers["user-agent"])).toEqual(Array(4).fill(VERSION));
    expect(readdirSync(at.kept)).toEqual([]);
  });

  it("applies the copy the long-running reader keeps while the address gives no answer, and leaves it as it was", async () => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 5, updateChannel: "alpha" });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    (await start(at)).stop();
    const files = readdirSync(at.kept);
    expect(files).toHaveLength(1);
    const path = join(at.kept, files[0] as string);
    const kept = readFileSync(path, "utf8");
    await server.close();

    expect(
      await keepsStableNow({
        standIns: { policyDir: at.policyDir },
        userAgent: VERSION,
        folder: at.kept,
      }),
    ).toBe(false);
    expect(readdirSync(at.kept)).toEqual(files);
    expect(readFileSync(path, "utf8")).toBe(kept);
  });

  it("locks an app open on another computer at Stable from the address alone, naming it as the source", async () => {
    const server = await address();
    const key = signingKey();
    serves(server, key, { serial: 1, updateChannel: "stable" });
    const at = world();
    namePolicyAddress(at.policyDir, server.url, [key.publicKey]);
    // As the view's main process builds it: an owner still being read.
    const reading = start(at);
    const policy = laterChannelPolicy(reading);
    await policy.ready;
    expect(lockedChannel(policy.current())).toEqual({
      channel: "stable",
      lock: { sources: [{ kind: "address", location: server.url }] },
    });
  });
});

function allOff() {
  return { ...NO_POLICY };
}
