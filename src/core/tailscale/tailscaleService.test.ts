import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import { isTailscaleDialTarget, tailscaleCallerLabel, tailscaleHostname } from "@shared/tailscale";
import { afterEach, describe, expect, it } from "vitest";
import { writeTailscaleStandIn } from "../../../tests/helpers/tailscaleStandIn";
import { startConnection } from "../connection/connection";
import { claimLink, dialHome } from "../devices/dial";
import { DevicePairing } from "../devices/pairing";
import { CoreEventBus } from "../events";
import { resolveTailscaleBinary } from "./binary";
import { tailscaleCallerOf } from "./callerTag";
import { createClientTailscaleDialer } from "./clientDialer";
import {
  readTailscaleEnabledFile,
  TailscaleService,
  writeTailscaleEnabledFile,
} from "./tailscaleService";

describe("built-in Tailscale helpers and service", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  it("normalizes computer hostnames and caller labels", () => {
    expect(tailscaleHostname("Alex's Mac Studio")).toBe("infinitary-alex-s-mac-studio");
    expect(tailscaleHostname("   ")).toBe("infinitary-computer");
    expect(tailscaleCallerLabel({ nodeName: "alex-iphone" })).toBe("alex-iphone");
    expect(tailscaleCallerLabel({ dnsName: "alex-ipad.tail1234.ts.net." })).toBe("alex-ipad");
    expect(tailscaleCallerLabel({ tailscaleIP: "100.64.0.99" })).toBe("100.64.0.99");
    expect(isTailscaleDialTarget("100.64.1.2:47623")).toBe(true);
    expect(isTailscaleDialTarget("infinitary-mac.tail1234.ts.net:47623")).toBe(true);
    expect(isTailscaleDialTarget("192.168.1.20:47623")).toBe(false);
  });

  it("honors INFINITARY_TAILSCALE_BIN only in unpackaged builds", () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-bin-"));
    dirs.push(dir);
    const bin = writeTailscaleStandIn(dir);
    expect(
      resolveTailscaleBinary(
        { packaged: false, resourcesDir: dir, projectRoot: dir },
        { INFINITARY_TAILSCALE_BIN: bin },
      ),
    ).toBe(bin);
    expect(
      resolveTailscaleBinary(
        { packaged: false, resourcesDir: dir, projectRoot: dir },
        { INFINITARY_TAILSCALE_BIN: "none" },
      ),
    ).toBeNull();
    expect(
      resolveTailscaleBinary(
        { packaged: true, resourcesDir: dir, projectRoot: dir },
        { INFINITARY_TAILSCALE_BIN: bin },
      ),
    ).toBeNull();
  });

  it("starts off by default, joins via stand-in, forwards caller facts, dials out, and fetches cert", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-svc-"));
    dirs.push(dir);

    // Echo server representing a remote Tailscale peer for outgoing dial().
    const echoServer = createNetServer((sock) => {
      sock.once("data", (buf) => {
        sock.end(Buffer.concat([Buffer.from("peer:"), buf]));
      });
    });
    const echoPort = await new Promise<number>((resolve, reject) => {
      echoServer.once("error", reject);
      echoServer.listen(0, "127.0.0.1", () => {
        const addr = echoServer.address();
        if (!addr || typeof addr === "string") reject(new Error("no port"));
        else resolve(addr.port);
      });
    });

    const peerListenFile = join(dir, "peer-listen.txt");
    const triggerFile = join(dir, "signed-in.flag");
    const standIn = writeTailscaleStandIn(dir, {
      initialState: "NeedsLogin",
      signInTriggerFile: triggerFile,
      peerListenFile,
      magicDnsEnabled: false,
      httpsEnabled: true,
      dialMap: { "100.64.0.77:47623": `127.0.0.1:${echoPort}` },
    });

    let persisted = false;
    const svc = new TailscaleService({
      userDataDir: join(dir, "userdata"),
      binaryPath: standIn,
      listenPort: 47623,
      computerName: () => "Studio",
      readEnabled: () => persisted,
      writeEnabled: (v) => {
        persisted = v;
      },
    });

    try {
      expect(svc.status().enabled).toBe(false);
      expect(svc.status().state).toBe("off");
      expect(svc.targets()).toEqual([]);

      const states: string[] = [];
      svc.subscribe((st) => states.push(st.state));

      await svc.setEnabled(true);
      expect(persisted).toBe(true);

      // Wait for NeedsLogin with authUrl
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for needs-login")), 5_000);
        const check = () => {
          if (svc.status().state === "needs-login" && svc.status().authUrl) {
            clearTimeout(timer);
            resolve();
          }
        };
        svc.subscribe(check);
        check();
      });

      // Trigger sign-in -> Running
      writeFileSync(triggerFile, "ok", "utf8");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for running")), 5_000);
        const check = () => {
          if (svc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        svc.subscribe(check);
        check();
      });

      const st = svc.status();
      expect(st.account).toBe("alex@example.com");
      expect(st.dnsName).toBe("infinitary-studio.tail1234.ts.net");
      expect(st.magicDnsEnabled).toBe(false);
      expect(st.httpsEnabled).toBe(true);
      expect(svc.targets(47623)).toEqual([
        "100.64.0.42:47623",
        "infinitary-studio.tail1234.ts.net:47623",
      ]);

      // Fetch HTTPS cert for INF-9492 browser door
      const cert = await svc.getCertificate();
      expect(cert.domain).toBe("infinitary-studio.tail1234.ts.net");
      expect(cert.certPem).toContain("BEGIN CERTIFICATE");

      // Outgoing dial through stand-in dial proxy
      const dialSock = await svc.dial("100.64.0.77:47623", 5_000);
      const reply = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        dialSock.on("data", (c: Buffer) => chunks.push(c));
        dialSock.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        dialSock.once("error", reject);
        dialSock.write("ping");
      });
      expect(reply).toBe("peer:ping");

      // Incoming forwarded connection delivers caller metadata and raw bytes
      const incoming = new Promise<{ caller: string | undefined; data: string }>((resolve) => {
        svc.onIncomingSocket((sock) => {
          const caller = tailscaleCallerOf(sock)?.nodeName;
          sock.once("data", (buf) => {
            sock.end();
            resolve({ caller, data: buf.toString("utf8") });
          });
        });
      });
      const peerAddr = readFileSync(peerListenFile, "utf8").trim();
      const [pHost, pPort] = peerAddr.split(":");
      const peerConn = createConnection({ host: pHost, port: Number(pPort) });
      peerConn.once("connect", () => peerConn.end("hello-home"));
      expect(await incoming).toEqual({ caller: "alex-iphone", data: "hello-home" });

      // Turn off -> stops helper and clears targets
      await svc.setEnabled(false);
      expect(persisted).toBe(false);
      expect(svc.status().state).toBe("off");
      expect(svc.targets()).toEqual([]);
    } finally {
      await svc.close();
      echoServer.close();
    }
  });

  it("refuses forwarded sockets presenting a wrong token on the loopback channel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-svc-"));
    dirs.push(dir);
    const standIn = writeTailscaleStandIn(dir, { initialState: "Running" });
    const svc = new TailscaleService({
      userDataDir: dir,
      binaryPath: standIn,
      listenPort: 47623,
      computerName: () => "Home",
      readEnabled: () => false,
      writeEnabled: () => {},
    });
    let received = 0;
    svc.onIncomingSocket(() => {
      received += 1;
    });
    try {
      await svc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for running")), 5_000);
        const check = () => {
          if (svc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        svc.subscribe(check);
        check();
      });
      const forwardServer = (
        svc as unknown as { forwardServer: { address(): { port: number } | null } | null }
      ).forwardServer;
      const port = forwardServer?.address()?.port;
      expect(port).toBeGreaterThan(0);

      const closed = await new Promise<boolean>((resolve) => {
        const s = createConnection({ host: "127.0.0.1", port: port as number });
        s.once("connect", () => {
          s.write(`${JSON.stringify({ token: "wrong-token", caller: { nodeName: "evil" } })}\n`);
        });
        s.once("close", () => resolve(true));
        s.once("error", () => resolve(true));
      });
      expect(closed).toBe(true);
      expect(received).toBe(0);
    } finally {
      await svc.close();
    }
  });

  it("signs in a controlling computer's built-in device and falls back via dialHome (reusing its proxy for work) when saved direct addresses fail", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "inf-ts-home-"));
    const clientDir = mkdtempSync(join(tmpdir(), "inf-ts-client-"));
    dirs.push(homeDir, clientDir);

    // 1. Start a real home TLS 1.3 connection server with a paired device.
    const pairing = new DevicePairing({
      dir: join(homeDir, "devices"),
      port: 0,
      interfaces: () => ({}),
    });
    pairing.offerTailscale(() => ["100.64.0.10:47623"]);
    const events = new CoreEventBus();
    const connection = startConnection({
      devices: pairing,
      events,
      port: 0,
      dispatch: (async () => ({})) as unknown as Parameters<typeof startConnection>[0]["dispatch"],
    });

    // Reserve a closed port to simulate an unreachable saved direct address.
    const deadServer = createNetServer();
    await new Promise<void>((resolve) => deadServer.listen(0, "127.0.0.1", resolve));
    const deadPort = (deadServer.address() as { port: number }).port;
    await new Promise<void>((resolve) => deadServer.close(() => resolve()));

    const triggerFile = join(clientDir, "signed-in.flag");
    let viewDialer: ReturnType<typeof createClientTailscaleDialer> | null = null;
    let workDialer: ReturnType<typeof createClientTailscaleDialer> | null = null;
    try {
      const inv = pairing.invite({ kind: "mac" });
      await connection.settled();
      const homeAddr = connection.listening()[0] as string;
      expect(homeAddr).toBeTruthy();

      const parsed = parsePairingLink(inv.link);
      expect([parsed.at, ...(parsed.also ?? [])]).toContain("100.64.0.10:47623");
      const grant = await claimLink(
        inv.link,
        { kind: "mac", name: "Controlling Mac", window: true, user: { uid: 9999, name: "other" } },
        { target: { address: homeAddr } },
      );

      // Replace the grant's direct address with the dead port while keeping the Tailscale target.
      const deadDirectGrant = {
        ...grant,
        at: `127.0.0.1:${deadPort}`,
        also: ["100.64.0.10:47623"],
      };

      // 2. Controlling computer turns on its own built-in Tailscale (starts in NeedsLogin) and signs in.
      const standIn = writeTailscaleStandIn(clientDir, {
        initialState: "NeedsLogin",
        signInTriggerFile: triggerFile,
        dialMap: { "100.64.0.10:47623": homeAddr },
      });
      viewDialer = createClientTailscaleDialer({
        userDataDir: clientDir,
        binaryPath: standIn,
        computerName: () => "Controlling Mac",
      });
      expect(viewDialer.status().enabled).toBe(false);
      await viewDialer.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for needs-login")), 5_000);
        const check = () => {
          if (viewDialer?.status().state === "needs-login" && viewDialer.status().authUrl) {
            clearTimeout(timer);
            resolve();
          }
        };
        viewDialer?.subscribe(check);
        check();
      });

      writeFileSync(triggerFile, "ok", "utf8");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for running")), 5_000);
        const check = () => {
          if (viewDialer?.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        viewDialer?.subscribe(check);
        check();
      });

      // 3. Work computer on the same machine reuses the controlling window's dial-proxy.json
      // (no binaryPath needed -> proves it does not spawn a second helper on the state folder!)
      workDialer = createClientTailscaleDialer({
        userDataDir: clientDir,
        binaryPath: null,
        computerName: () => "Controlling Mac",
        preferExistingProxy: true,
      });

      // 4. Real dialHome falls back past the dead direct address and completes pinned TLS 1.3 over Tailscale.
      let reachedAt: string | undefined;
      const ws = await dialHome(deadDirectGrant, {
        dialTailscale: workDialer.dial,
        timeoutMs: 3_000,
        reached: (at) => {
          reachedAt = at;
        },
      });
      try {
        await new Promise<void>((resolve, reject) => {
          if (ws.readyState === ws.OPEN) {
            resolve();
            return;
          }
          ws.once("open", () => resolve());
          ws.once("error", reject);
        });
        expect(reachedAt).toBe("100.64.0.10:47623");
      } finally {
        ws.on("error", () => {});
        ws.close();
      }
    } finally {
      await workDialer?.close();
      await viewDialer?.close();
      await connection.close();
    }
  });

  it("enforces one helper per state folder, preserves on/off across modes, awaits in-flight start, and never copies status/start state", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-owner-"));
    dirs.push(dir);

    // Start a tiny echo target so we can verify concurrent startIfEnabled() + dial() (F37).
    const echoServer = createNetServer((sock) => {
      sock.end("ts-ok");
    });
    await new Promise<void>((resolve) => echoServer.listen(0, "127.0.0.1", resolve));
    const echoPort = (echoServer.address() as { port: number }).port;
    const standIn = writeTailscaleStandIn(dir, {
      initialState: "Running",
      dialMap: { "100.64.0.99:47623": `127.0.0.1:${echoPort}` },
    });

    // F32 / F39: With Tailscale enabled, a missing binary immediately reports available: false
    // and state: "error" (never stuck on "starting").
    writeTailscaleEnabledFile(dir, true);
    const missing = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: null,
      computerName: () => "Studio",
    });
    expect(missing.status().enabled).toBe(true);
    expect(missing.status().available).toBe(false);
    expect(missing.status().state).toBe("error");
    await missing.close();

    // F37: A dial arriving while startIfEnabled() is in flight awaits that start instead of failing.
    const concurrentDialer = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: standIn,
      computerName: () => "Studio",
    });
    try {
      const startPromise = concurrentDialer.startIfEnabled();
      const sock = await concurrentDialer.dial("100.64.0.99:47623", 3_000);
      const reply = await new Promise<string>((resolve) => {
        let data = "";
        sock.setEncoding("utf8");
        sock.on("data", (chunk) => {
          data += chunk;
        });
        sock.on("end", () => resolve(data));
      });
      await startPromise;
      expect(reply).toBe("ts-ok");
    } finally {
      await concurrentDialer.close();
    }

    // F38: doStartHelper / start() never overwrites enabled.json back to true when the window turns it off
    // after start() passed its initial enabled check.
    writeTailscaleEnabledFile(dir, true);
    let startCalled = false;
    let flippedOff = false;
    const racingWork = new TailscaleService({
      userDataDir: dir,
      binaryPath: standIn,
      listenPort: 0,
      role: "work",
      computerName: () => "Studio",
      readEnabled: () => {
        if (startCalled && !flippedOff) {
          flippedOff = true;
          writeTailscaleEnabledFile(dir, false);
          return true;
        }
        return readTailscaleEnabledFile(dir);
      },
    });
    startCalled = true;
    await racingWork.start();
    expect(readTailscaleEnabledFile(dir)).toBe(false);
    await racingWork.close();

    // F30 / F39: Work helper starts first, then controlling window takes over the state folder.
    // Work helper's child process actually exits on takeover and never deletes the window's dial-proxy.json.
    const workPidFile = join(dir, "work-helper.pid");
    const workStandInDir = join(dir, "work-bin");
    const workStandIn = writeTailscaleStandIn(workStandInDir, {
      initialState: "Running",
      dialMap: { "100.64.0.99:47623": `127.0.0.1:${echoPort}` },
      pidFile: workPidFile,
    });
    const viewDialer = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: standIn,
      computerName: () => "Studio",
    });
    const workDialer = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: workStandIn,
      computerName: () => "Studio",
      preferExistingProxy: true,
    });
    const needsLoginDir = mkdtempSync(join(tmpdir(), "inf-ts-needslogin-"));
    dirs.push(needsLoginDir);
    const needsLoginStandIn = writeTailscaleStandIn(needsLoginDir, {
      initialState: "NeedsLogin",
    });
    const spawnedFlag = join(needsLoginDir, "work-spawned.flag");
    const sentinelBin = join(needsLoginDir, "sentinel-helper.sh");
    writeFileSync(sentinelBin, `#!/bin/sh\necho spawned > "${spawnedFlag}"\nexit 1\n`, "utf8");
    chmodSync(sentinelBin, 0o755);
    const windowNeedsLogin = createClientTailscaleDialer({
      userDataDir: needsLoginDir,
      binaryPath: needsLoginStandIn,
      computerName: () => "Studio",
    });
    const workWhileWindowOwns = createClientTailscaleDialer({
      userDataDir: needsLoginDir,
      binaryPath: sentinelBin,
      computerName: () => "Studio",
      preferExistingProxy: true,
    });
    try {
      await workDialer.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for work running")),
          5_000,
        );
        const check = () => {
          if (workDialer.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workDialer.subscribe(check);
        check();
      });

      // F39: Now viewDialer takes over the state folder; wait for workDialer's helper child PID
      // to actually exit (ESRCH), not just its in-memory status.
      const workHelperPid = Number.parseInt(readFileSync(workPidFile, "utf8").trim(), 10);
      expect(Number.isInteger(workHelperPid) && workHelperPid > 0).toBe(true);

      await viewDialer.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for view running")),
          5_000,
        );
        const check = () => {
          if (viewDialer.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        viewDialer.subscribe(check);
        check();
      });

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(new Error("timeout waiting for work helper child process to exit on takeover")),
          5_000,
        );
        const poll = setInterval(() => {
          try {
            process.kill(workHelperPid, 0);
          } catch {
            if (workDialer.status().state === "off") {
              clearInterval(poll);
              clearTimeout(timer);
              resolve();
            }
          }
        }, 50);
      });

      const proxyPath = join(dir, "tailscale", "dial-proxy.json");
      const proxyBefore = readFileSync(proxyPath, "utf8");

      // Closing workDialer after viewDialer took over must never delete viewDialer's dial-proxy.json.
      await workDialer.close();
      expect(existsSync(proxyPath)).toBe(true);
      expect(readFileSync(proxyPath, "utf8")).toBe(proxyBefore);

      // F39: While a window owns the folder (even in needs-login with no dial-proxy.json yet),
      // a work dial refuses and spawns NO second helper.
      await windowNeedsLogin.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for window needs-login")),
          5_000,
        );
        const check = () => {
          if (windowNeedsLogin.status().state === "needs-login") {
            clearTimeout(timer);
            resolve();
          }
        };
        windowNeedsLogin.subscribe(check);
        check();
      });
      await expect(workWhileWindowOwns.dial("100.64.0.10:47623", 1_000)).rejects.toThrow(
        /managed by the open app window/,
      );
      expect(existsSync(spawnedFlag)).toBe(false);

      // F35: A home TailscaleService on the same userDataDir sees enabled === true from the single store.
      const homeView = new TailscaleService({
        userDataDir: dir,
        binaryPath: standIn,
        listenPort: 0,
        role: "home",
        computerName: () => "Studio",
      });
      expect(homeView.status().enabled).toBe(true);
      await homeView.close();

      // F30: Turning off via viewDialer persists enabled: false to the single store.
      await viewDialer.setEnabled(false);
      const homeAfterOff = new TailscaleService({
        userDataDir: dir,
        binaryPath: standIn,
        listenPort: 0,
        role: "home",
        computerName: () => "Studio",
      });
      expect(homeAfterOff.status().enabled).toBe(false);
      await homeAfterOff.close();
    } finally {
      await workWhileWindowOwns.close();
      await windowNeedsLogin.close();
      await workDialer.close();
      await viewDialer.close();
      await new Promise<void>((resolve) => echoServer.close(() => resolve()));
    }
  });

  it("restarts a long-lived work helper on the next dial after Tailscale is turned off, back on, and the window closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-off-on-"));
    dirs.push(dir);
    const echoServer = createNetServer((sock) => {
      sock.end("ts-restarted");
    });
    await new Promise<void>((resolve) => echoServer.listen(0, "127.0.0.1", resolve));
    const echoPort = (echoServer.address() as { port: number }).port;
    const standIn = writeTailscaleStandIn(dir, {
      initialState: "Running",
      dialMap: { "100.64.0.99:47623": `127.0.0.1:${echoPort}` },
    });
    const workDialer = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: standIn,
      computerName: () => "Studio",
      preferExistingProxy: true,
    });
    try {
      await workDialer.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for work running")),
          5_000,
        );
        const check = () => {
          if (workDialer.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workDialer.subscribe(check);
        check();
      });

      // Window turns Tailscale off -> work helper's ownerWatch stops it and sets in-memory enabled false.
      writeTailscaleEnabledFile(dir, false);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workDialer to stop on Off")),
          5_000,
        );
        const check = () => {
          if (!workDialer.status().enabled && workDialer.status().state === "off") {
            clearTimeout(timer);
            resolve();
          }
        };
        workDialer.subscribe(check);
        check();
      });

      // Window turns Tailscale back on and closes; next dial must read enabled.json in start() and restart.
      writeTailscaleEnabledFile(dir, true);
      const sock = await workDialer.dial("100.64.0.99:47623", 3_000);
      const reply = await new Promise<string>((resolve) => {
        let data = "";
        sock.setEncoding("utf8");
        sock.on("data", (chunk) => {
          data += chunk;
        });
        sock.on("end", () => resolve(data));
      });
      expect(reply).toBe("ts-restarted");
    } finally {
      await workDialer.close();
      await new Promise<void>((resolve) => echoServer.close(() => resolve()));
    }
  });

  it("starts a yielded work helper automatically and reports running once the window owner exits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-yield-resume-"));
    dirs.push(dir);
    const windowBin = writeTailscaleStandIn(dir, { initialState: "Running" });
    const workBinDir = join(dir, "work-bin");
    mkdirSync(workBinDir, { recursive: true });
    const workSpawned = join(dir, "work-spawned.flag");
    const realWorkBin = writeTailscaleStandIn(workBinDir, {
      initialState: "Running",
    });
    const workBin = join(workBinDir, "work-wrapper.sh");
    writeFileSync(
      workBin,
      `#!/bin/sh\necho spawned > "${workSpawned}"\nexec "${realWorkBin}" "$@"\n`,
      "utf8",
    );
    chmodSync(workBin, 0o755);

    const windowSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: windowBin,
      listenPort: 0,
      role: "window",
      computerName: () => "Studio",
    });
    const workSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: workBin,
      listenPort: 0,
      role: "work",
      computerName: () => "Studio",
    });

    try {
      await windowSvc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for window running")),
          5_000,
        );
        const check = () => {
          if (windowSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        windowSvc.subscribe(check);
        check();
      });

      // Work helper starts while the window owns the folder -> yields cleanly (state "off", not stuck in "starting") and spawns nothing.
      await workSvc.start();
      expect(workSvc.status().state).toBe("off");
      expect(existsSync(workSpawned)).toBe(false);

      // Once the window owner exits while enabled.json is still true, the work helper's yield watch starts its own device.
      await windowSvc.close();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new Error(
                `timeout waiting for workSvc to resume after window exit (status=${JSON.stringify(workSvc.status())}, spawned=${existsSync(workSpawned)})`,
              ),
            ),
          5_000,
        );
        const check = () => {
          if (workSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });
      expect(existsSync(workSpawned)).toBe(true);
    } finally {
      await workSvc.close();
      await windowSvc.close();
    }
  });

  it("watches from launch when off, then starts the work helper after the window turns Tailscale on and closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-launch-off-"));
    dirs.push(dir);
    const windowBin = writeTailscaleStandIn(dir, { initialState: "Running" });
    const workBinDir = join(dir, "work-bin");
    mkdirSync(workBinDir, { recursive: true });
    const workBin = writeTailscaleStandIn(workBinDir, { initialState: "Running" });

    const workDialer = createClientTailscaleDialer({
      userDataDir: dir,
      binaryPath: workBin,
      computerName: () => "Studio",
      preferExistingProxy: true,
    });
    const windowSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: windowBin,
      listenPort: 0,
      role: "window",
      computerName: () => "Studio",
    });

    try {
      // Work helper launches while Tailscale is off.
      await workDialer.startIfEnabled();
      expect(workDialer.status().enabled).toBe(false);
      expect(workDialer.status().state).toBe("off");

      // Window turns Tailscale on, reaches running, then closes.
      await windowSvc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for window running")),
          5_000,
        );
        const check = () => {
          if (windowSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        windowSvc.subscribe(check);
        check();
      });
      await windowSvc.close();

      // Work helper's continuous watch sees enabled.json is on with no live window owner and starts its device.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workDialer to start after launch-off")),
          5_000,
        );
        const check = () => {
          if (workDialer.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workDialer.subscribe(check);
        check();
      });
      expect(workDialer.status().state).toBe("running");
    } finally {
      await workDialer.close();
      await windowSvc.close();
    }
  });

  it("keeps watching across yielded Off then On and starts the work helper when the window closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-yield-off-on-"));
    dirs.push(dir);
    const windowBin = writeTailscaleStandIn(dir, { initialState: "Running" });
    const workBinDir = join(dir, "work-bin");
    mkdirSync(workBinDir, { recursive: true });
    const workBin = writeTailscaleStandIn(workBinDir, { initialState: "Running" });

    const windowSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: windowBin,
      listenPort: 0,
      role: "window",
      computerName: () => "Studio",
    });
    const workSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: workBin,
      listenPort: 0,
      role: "work",
      computerName: () => "Studio",
    });

    try {
      await windowSvc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for window running")),
          5_000,
        );
        const check = () => {
          if (windowSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        windowSvc.subscribe(check);
        check();
      });

      // Work helper starts yielded under the live window owner.
      await workSvc.start();
      expect(workSvc.status().state).toBe("off");

      // Window turns Tailscale off (workSvc observes enabled: false), then back on, then closes.
      await windowSvc.setEnabled(false);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workSvc to observe Off")),
          5_000,
        );
        const check = () => {
          if (!workSvc.status().enabled && workSvc.status().state === "off") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });

      await windowSvc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for window running again")),
          5_000,
        );
        const check = () => {
          if (windowSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        windowSvc.subscribe(check);
        check();
      });
      await windowSvc.close();

      // Work helper's continuous watch resumes and reaches running once the window exits.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workSvc to resume after yielded Off->On")),
          5_000,
        );
        const check = () => {
          if (workSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });
      expect(workSvc.status().state).toBe("running");
    } finally {
      await workSvc.close();
      await windowSvc.close();
    }
  });

  it("resumes a work helper automatically after it owned the device, yielded to a window, and the window closed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inf-ts-takeover-resume-"));
    dirs.push(dir);
    const windowBin = writeTailscaleStandIn(dir, { initialState: "Running" });
    const workBinDir = join(dir, "work-bin");
    mkdirSync(workBinDir, { recursive: true });
    const workBin = writeTailscaleStandIn(workBinDir, { initialState: "Running" });

    const workSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: workBin,
      listenPort: 0,
      role: "work",
      computerName: () => "Studio",
    });
    const windowSvc = new TailscaleService({
      userDataDir: dir,
      binaryPath: windowBin,
      listenPort: 0,
      role: "window",
      computerName: () => "Studio",
    });

    try {
      // Work helper owns the device first.
      await workSvc.setEnabled(true);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for initial work running")),
          5_000,
        );
        const check = () => {
          if (workSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });

      // Window opens and takes ownership; work helper yields to state "off".
      await windowSvc.start();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workSvc to yield on takeover")),
          5_000,
        );
        const check = () => {
          if (workSvc.status().state === "off") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });

      // Window closes while enabled.json is still true; work helper resumes automatically.
      await windowSvc.close();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("timeout waiting for workSvc to resume after takeover exit")),
          5_000,
        );
        const check = () => {
          if (workSvc.status().state === "running") {
            clearTimeout(timer);
            resolve();
          }
        };
        workSvc.subscribe(check);
        check();
      });
      expect(workSvc.status().state).toBe("running");
    } finally {
      await workSvc.close();
      await windowSvc.close();
    }
  });
});
