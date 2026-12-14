import { X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { createConnection, createServer as createNetServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { CONNECTION_PATH, FETCH_APP_PATH, PAIR_PATH } from "@shared/connection";
import { parsePairingLink } from "@shared/devices";
import type { TailscaleCaller } from "@shared/tailscale";
import { afterEach, describe, expect, it } from "vitest";
import { startConnection } from "../connection/connection";
import { createKeyIdentity } from "../devices/identity";
import { DevicePairing } from "../devices/pairing";
import { ResetFarewells } from "../devices/resetFarewells";
import { CoreEventBus } from "../events";
import { tagTailscaleCaller } from "./callerTag";

/**
 * Bounded machine check (INF-9620 part 1):
 * Rule: A connection arriving through the built-in Tailscale device is admitted
 * by the home if and only if a direct connection presenting the same TLS client
 * certificate, request headers, path, and pairing state would be admitted.
 *
 * Exhaustively checks all 3 x 3 x 4 x 2 x 3 = 216 combinations of:
 *   - pairing state: paired, unpaired, removed
 *   - client TLS cert: matching, mismatched, absent
 *   - request path: /connection, /pair, /firstmate, /other
 *   - Origin header: absent, present
 *   - Tailscale caller identity: matching, spoofed, empty
 */

const PAIRING_STATES = ["paired", "unpaired", "removed"] as const;
const CLIENT_CERTS = ["matching", "mismatched", "absent"] as const;
const PATHS = [CONNECTION_PATH, PAIR_PATH, FETCH_APP_PATH, "/other"] as const;
const ORIGINS = [undefined, "https://evil.example"] as const;
const CALLERS: readonly { label: string; caller: TailscaleCaller }[] = [
  {
    label: "matching",
    caller: { nodeName: "alex-mac", loginName: "alex@example.com", tailscaleIP: "100.64.0.10" },
  },
  {
    label: "spoofed",
    caller: { nodeName: "intruder-pc", loginName: "evil@example.com", tailscaleIP: "100.64.0.99" },
  },
  { label: "empty", caller: {} },
];

type ProbeResult = { status: number; upgraded: boolean };

function probeHttp(
  openSocket: () => Promise<Socket>,
  opts: {
    path: string;
    cert?: { key: string; cert: string };
    origin?: string;
  },
): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    void openSocket().then((raw) => {
      const tlsSock = tlsConnect({
        socket: raw,
        rejectUnauthorized: false,
        minVersion: "TLSv1.3",
        ...(opts.cert ? { key: opts.cert.key, cert: opts.cert.cert } : {}),
      });
      const isWs = opts.path === CONNECTION_PATH;
      const req = httpsRequest({
        createConnection: () => tlsSock,
        method: opts.path === PAIR_PATH || opts.path === FETCH_APP_PATH ? "POST" : "GET",
        path: opts.path,
        headers: {
          Host: "home",
          ...(isWs
            ? {
                Connection: "Upgrade",
                Upgrade: "websocket",
                "Sec-WebSocket-Version": "13",
                "Sec-WebSocket-Key": Buffer.from("0123456789abcdef").toString("base64"),
              }
            : { "Content-Type": "application/json" }),
          ...(opts.origin ? { Origin: opts.origin } : {}),
        },
      });
      req.once("upgrade", (_res, sock) => {
        sock.destroy();
        resolve({ status: 101, upgraded: true });
      });
      req.once("response", (res) => {
        res.resume();
        res.once("end", () => {
          resolve({ status: res.statusCode ?? 0, upgraded: false });
        });
      });
      req.once("error", (err) => {
        tlsSock.destroy();
        reject(err);
      });
      if (opts.path === PAIR_PATH || opts.path === FETCH_APP_PATH) {
        req.end(JSON.stringify({}));
      } else {
        req.end();
      }
    }, reject);
  });
}

describe("built-in Tailscale admission equivalence (bounded check)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  it("matches direct admission across all 216 state/cert/path/origin/caller combinations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-equiv-"));
    dirs.push(dir);

    const pairedKey = createKeyIdentity("paired-device");
    const otherKey = createKeyIdentity("other-device");

    const pairing = new DevicePairing({
      dir: join(dir, "devices"),
      port: 47623,
      interfaces: () => ({}),
      onProblem: () => {},
    });

    // Keep one anchor device paired so the listener stays active during unpaired/removed cases.
    const anchorKey = createKeyIdentity("anchor-device");

    const events = new CoreEventBus();
    const connection = startConnection({
      dispatch: (async () => ({ ok: true })) as never,
      events,
      devices: pairing,
      port: 0,
      address: () => [],
      onProblem: () => {},
    });

    // Create a local loopback TCP pair helper to feed raw sockets into acceptSocket().
    const forwardRelay = createNetServer();
    let nextCaller: TailscaleCaller = {};
    forwardRelay.on("connection", (serverSide) => {
      tagTailscaleCaller(serverSide, nextCaller);
      connection.acceptSocket?.(serverSide);
    });
    const relayPort = await new Promise<number>((resolve, reject) => {
      forwardRelay.once("error", reject);
      forwardRelay.listen(0, "127.0.0.1", () => {
        const addr = forwardRelay.address();
        if (!addr || typeof addr === "string") reject(new Error("no port"));
        else resolve(addr.port);
      });
    });

    try {
      // Pair anchor device over direct loopback TLS so devices.any() stays true.
      const openLink = pairing.invite({ kind: "mac" });
      await connection.settled();
      const listenAddr = connection.listening()[0];
      expect(listenAddr).toBeDefined();
      const [host, portStr] = (listenAddr ?? "").split(":");
      const directPort = Number(portStr);

      const pairOverTls = async (cert: { key: string; cert: string }, code: string, name: string) =>
        new Promise<string>((resolve, reject) => {
          const tlsSock = tlsConnect({
            host,
            port: directPort,
            rejectUnauthorized: false,
            minVersion: "TLSv1.3",
            key: cert.key,
            cert: cert.cert,
          });
          const req = httpsRequest({
            createConnection: () => tlsSock,
            method: "POST",
            path: PAIR_PATH,
            headers: { Host: "home", "Content-Type": "application/json" },
          });
          req.once("response", (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.once("end", () => {
              const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                deviceId?: string;
              };
              if (res.statusCode === 201 && parsed.deviceId) resolve(parsed.deviceId);
              else reject(new Error(`pair failed: ${res.statusCode}`));
            });
          });
          req.once("error", reject);
          req.end(JSON.stringify({ code, kind: "mac", name, system: "ios" }));
        });

      await pairOverTls(anchorKey, parsePairingLink(openLink.link).code, "Anchor");

      const openDirect = () =>
        new Promise<Socket>((resolve, reject) => {
          const s = createConnection({ host, port: directPort });
          s.once("connect", () => resolve(s));
          s.once("error", reject);
        });
      const openTailscale = (caller: TailscaleCaller) =>
        new Promise<Socket>((resolve, reject) => {
          nextCaller = caller;
          const s = createConnection({ host: "127.0.0.1", port: relayPort });
          s.once("connect", () => resolve(s));
          s.once("error", reject);
        });

      let checked = 0;
      let subjectDeviceId: string | null = null;

      for (const pairingState of PAIRING_STATES) {
        if (pairingState === "paired") {
          const inv = pairing.invite({ kind: "mac" });
          subjectDeviceId = await pairOverTls(
            pairedKey,
            parsePairingLink(inv.link).code,
            "Subject",
          );
        } else if (pairingState === "removed") {
          if (subjectDeviceId) {
            pairing.remove(subjectDeviceId);
            subjectDeviceId = null;
          }
        } else {
          // unpaired: ensure subject is not paired
          if (subjectDeviceId) {
            pairing.remove(subjectDeviceId);
            subjectDeviceId = null;
          }
        }
        await connection.settled();

        for (const certKind of CLIENT_CERTS) {
          const cert =
            certKind === "matching" ? pairedKey : certKind === "mismatched" ? otherKey : undefined;

          for (const path of PATHS) {
            for (const origin of ORIGINS) {
              const direct = await probeHttp(openDirect, { path, cert, origin });

              for (const { caller } of CALLERS) {
                const viaTs = await probeHttp(() => openTailscale(caller), { path, cert, origin });
                expect(viaTs).toEqual(direct);
                checked += 1;
              }
            }
          }
        }
      }

      expect(checked).toBe(216);

      // When nothing is paired and no link is open, acceptSocket refuses and destroys the socket.
      for (const dev of pairing.list()) {
        pairing.remove(dev.id);
      }
      await connection.settled();
      expect(connection.listening()).toEqual([]);

      const refused = await new Promise<boolean>((resolve) => {
        const s = createConnection({ host: "127.0.0.1", port: relayPort });
        s.once("close", () => resolve(true));
        s.once("error", () => resolve(true));
      });
      expect(refused).toBe(true);
    } finally {
      forwardRelay.close();
      await connection.close();
    }
  });

  it("treats forwarded Tailscale sockets as non-loopback for /pair, reachedAt, and ResetFarewells", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-equiv-"));
    dirs.push(dir);
    const ownUid = 501;
    const pairing = new DevicePairing({
      dir: join(dir, "devices"),
      port: 0,
      ownUid,
      interfaces: () => ({
        lo0: [
          {
            address: "127.0.0.1",
            netmask: "255.0.0.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: true,
            cidr: "127.0.0.1/8",
          },
        ],
      }),
    });
    pairing.offerTailscale(() => ["100.64.0.10:47623", "infinitary-home.tail1234.ts.net:47623"]);
    const farewells = new ResetFarewells({
      dataDir: join(dir, "home"),
      said: () => {},
    });
    const devices = farewells.answering(pairing);
    const events = new CoreEventBus();
    const connection = startConnection({
      devices,
      events,
      port: 0,
      dispatch: (async () => ({})) as unknown as Parameters<typeof startConnection>[0]["dispatch"],
    });

    let nextCaller: TailscaleCaller = {
      nodeName: "remote-mac",
      tailscaleIP: "100.64.0.77",
    };
    const forwardRelay = createNetServer((socket) => {
      tagTailscaleCaller(socket, nextCaller);
      connection.acceptSocket?.(socket);
    });
    await new Promise<void>((resolve) => forwardRelay.listen(0, "127.0.0.1", resolve));
    const relayPort = (forwardRelay.address() as { port: number }).port;

    try {
      // Pair a computer with the SAME uid as this Mac through the forwarded loopback channel.
      // Because it arrived via the built-in Tailscale channel, it is never "onThisMac",
      // so it is saved as kind "mac" (not refused as "same-user" and not downgraded to local).
      const inv = pairing.invite({ kind: "mac" });
      const remoteKey = createKeyIdentity("Remote Mac");
      const pairOutcome = await new Promise<{ status: number; body: Record<string, unknown> }>(
        (resolve, reject) => {
          const raw = createConnection({ host: "127.0.0.1", port: relayPort });
          const tlsSock = tlsConnect({
            socket: raw,
            rejectUnauthorized: false,
            minVersion: "TLSv1.3",
            key: remoteKey.key,
            cert: remoteKey.cert,
          });
          const req = httpsRequest({
            createConnection: () => tlsSock,
            method: "POST",
            path: PAIR_PATH,
            headers: { Host: "home", "Content-Type": "application/json" },
          });
          req.once("response", (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.once("end", () => {
              resolve({
                status: res.statusCode ?? 0,
                body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
              });
            });
          });
          req.once("error", reject);
          req.end(
            JSON.stringify({
              code: parsePairingLink(inv.link).code,
              kind: "mac",
              name: "Remote Studio",
              window: true,
              user: { uid: ownUid, name: "owner" },
            }),
          );
        },
      );

      expect(pairOutcome.status).toBe(201);
      expect(pairOutcome.body.kind).toBe("mac");
      const deviceId = pairOutcome.body.deviceId as string;
      expect(pairing.onThisMac(deviceId)).toBe(false);
      // reachedAt must record the home's own Tailscale address, never the caller's IP (100.64.0.77),
      // so Devices does not falsely report addressChanged while listening on a non-loopback LAN address too.
      expect(
        pairing.addressChanged(deviceId, [...connection.listening(), "192.168.1.10:47623"]),
      ).toBe(false);

      // Direct socket from a non-loopback address behaves identically in claim() vs Tailscale-forwarded.
      const nonLoopbackKey = createKeyIdentity("Direct Non-Loopback Mac");
      const directInv = pairing.invite({ kind: "mac" });
      const directOutcome = pairing.claim(
        {
          code: parsePairingLink(directInv.link).code,
          kind: "mac",
          name: "Direct Mac",
          window: true,
          user: { uid: ownUid, name: "owner" },
        },
        {
          socket: {
            remoteAddress: "192.168.1.40",
            localAddress: "192.168.1.10",
            localPort: 47623,
            getPeerX509Certificate: () => new X509Certificate(nonLoopbackKey.cert),
          },
        } as unknown as Parameters<DevicePairing["claim"]>[1],
      );
      expect(directOutcome.ok).toBe(true);
      if (directOutcome.ok) {
        expect(directOutcome.grant.kind).toBe("mac");
        expect(pairing.onThisMac(directOutcome.grant.deviceId)).toBe(false);
      }

      // ResetFarewells through KeyFront learns by caller Tailscale IP (100.64.0.77), never 127.0.0.1.
      // Simulate a reset where the removed computer expects the previous home's key.
      const oldHome = createKeyIdentity("Old Home Before Reset");
      const awayRemoval = pairing.resetRemoval([deviceId], Date.now());
      expect(awayRemoval).not.toBeNull();
      pairing.remove(deviceId);
      farewells.add(awayRemoval ? { ...awayRemoval, home: oldHome } : null);
      await connection.settled();
      nextCaller = { nodeName: "remote-mac", tailscaleIP: "100.64.0.77" };
      const refusedConn = await probeHttp(
        () =>
          new Promise<Socket>((resolve, reject) => {
            const s = createConnection({ host: "127.0.0.1", port: relayPort });
            s.once("connect", () => resolve(s));
            s.once("error", reject);
          }),
        { path: CONNECTION_PATH, cert: remoteKey },
      );
      expect(refusedConn).toEqual({ status: 401, upgraded: false });
      expect(farewells.identityFor("100.64.0.77")?.cert).toBe(oldHome.cert);
      expect(farewells.identityFor("127.0.0.1")).toBeUndefined();
    } finally {
      forwardRelay.close();
      await connection.close();
    }
  });
});
