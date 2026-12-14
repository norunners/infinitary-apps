import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type StandInTailscaleConfig = {
  /** Initial backendState emitted after start ("NeedsLogin" | "Running"). */
  initialState?: "NeedsLogin" | "Running";
  authUrl?: string;
  account?: string;
  tailnet?: string;
  dnsName?: string;
  tailscaleIPs?: string[];
  keyExpiry?: string;
  magicDnsEnabled?: boolean;
  httpsEnabled?: boolean;
  certDomains?: string[];
  /** Optional TCP port on 127.0.0.1 where the stand-in listens to simulate incoming Tailscale peer connections. */
  peerListenFile?: string;
  /** Caller metadata attached to every simulated incoming peer connection. */
  caller?: {
    nodeName?: string;
    dnsName?: string;
    loginName?: string;
    displayName?: string;
    tailscaleIP?: string;
  };
  /** Optional file path; once created (or when signInAfterMs elapses), stand-in transitions from NeedsLogin to Running. */
  signInTriggerFile?: string;
  signInAfterMs?: number;
  /** Optional target redirect map for outgoing dial proxy: target -> "127.0.0.1:port". */
  dialMap?: Record<string, string>;
  /** Optional file path where the stand-in writes its own process PID on startup. */
  pidFile?: string;
  /**
   * Where a listen asked through the dial proxy is heard, as the helper's
   * `listen` request listens on the tailnet: port -> "127.0.0.1:port" this
   * stand-in binds for it. A port not named is refused.
   */
  listenMap?: Record<string, string>;
};

/**
 * Writes an executable Node script that speaks the exact `infinitary-tailscale`
 * stdin/stdout JSON-lines and loopback TCP byte-forwarding protocol, for unit
 * and Playwright e2e tests (`INFINITARY_TAILSCALE_BIN`).
 */
export function writeTailscaleStandIn(dir: string, config: StandInTailscaleConfig = {}): string {
  mkdirSync(dir, { recursive: true });
  const scriptPath = join(dir, "infinitary-tailscale-standin.mjs");
  const cfgJson = JSON.stringify({
    initialState: config.initialState ?? "Running",
    authUrl: config.authUrl ?? "https://login.tailscale.com/a/standin-auth",
    account: config.account ?? "alex@example.com",
    tailnet: config.tailnet ?? "example.com",
    dnsName: config.dnsName ?? "infinitary-studio.tail1234.ts.net",
    tailscaleIPs: config.tailscaleIPs ?? ["100.64.0.42"],
    keyExpiry: config.keyExpiry ?? "2027-06-15T00:00:00Z",
    magicDnsEnabled: config.magicDnsEnabled ?? true,
    httpsEnabled: config.httpsEnabled ?? true,
    certDomains: config.certDomains ?? ["infinitary-studio.tail1234.ts.net"],
    peerListenFile: config.peerListenFile ?? "",
    caller: config.caller ?? {
      nodeName: "alex-iphone",
      dnsName: "alex-iphone.tail1234.ts.net",
      loginName: "alex@example.com",
      displayName: "Alex",
      tailscaleIP: "100.64.0.99",
    },
    signInTriggerFile: config.signInTriggerFile ?? "",
    signInAfterMs: config.signInAfterMs ?? 0,
    dialMap: config.dialMap ?? {},
    pidFile: config.pidFile ?? "",
    listenMap: config.listenMap ?? {},
  });

  const source = `#!${process.execPath}
import { existsSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { createInterface } from "node:readline";

const cfg = ${cfgJson};
if (cfg.pidFile) {
  writeFileSync(cfg.pidFile, String(process.pid), "utf8");
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

let state = cfg.initialState;
let hostname = "infinitary-computer";
let token = "";
let forwardAddr = "";
let dialServer = null;
let peerServer = null;
let pollTimer = null;

function statusEvent() {
  const running = state === "Running";
  return {
    event: "status",
    backendState: state,
    ...(state === "NeedsLogin" ? { authUrl: cfg.authUrl } : {}),
    ...(running ? {
      tailnet: cfg.tailnet,
      account: cfg.account,
      selfName: hostname,
      dnsName: cfg.dnsName,
      tailscaleIPs: cfg.tailscaleIPs,
      keyExpiry: cfg.keyExpiry,
      magicDnsEnabled: cfg.magicDnsEnabled,
      httpsEnabled: cfg.httpsEnabled,
      certDomains: cfg.httpsEnabled ? cfg.certDomains : [],
    } : {}),
  };
}

// A listen held open by its proxy connection, as the helper's own: each
// connection heard is forwarded to the asker's loopback channel with its token.
function listenFor(control, req) {
  const at = cfg.listenMap[String(req.listen)];
  if (!at) {
    control.end(JSON.stringify({ ok: false, error: "listen not mapped" }) + "\\n");
    return;
  }
  const server = createServer((peerSock) => {
    const [fHost, fPortStr] = req.forwardAddr.split(":");
    const fwd = createConnection({ host: fHost, port: Number(fPortStr) });
    fwd.once("connect", () => {
      fwd.write(JSON.stringify({ token: req.token, caller: cfg.caller }) + "\\n");
      peerSock.pipe(fwd);
      fwd.pipe(peerSock);
    });
    fwd.once("error", () => peerSock.destroy());
    peerSock.once("error", () => fwd.destroy());
  });
  server.once("error", (err) => {
    control.end(JSON.stringify({ ok: false, error: err.message }) + "\\n");
  });
  const lastColon = at.lastIndexOf(":");
  server.listen(Number(at.slice(lastColon + 1)), at.slice(0, lastColon), () => {
    control.write(JSON.stringify({ ok: true, tailscaleIPs: cfg.tailscaleIPs, dnsName: cfg.dnsName }) + "\\n");
  });
  const stop = () => { try { server.close(); } catch {} };
  control.on("data", () => {});
  control.once("close", stop);
  control.once("error", stop);
}

function startServers(cmd) {
  hostname = cmd.hostname || hostname;
  token = cmd.token || "";
  forwardAddr = cmd.forwardAddr || "";

  dialServer = createServer((localSock) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl === -1) return;
      localSock.off("data", onData);
      const line = buf.subarray(0, nl).toString("utf8");
      const rest = buf.subarray(nl + 1);
      let req;
      try { req = JSON.parse(line); } catch { localSock.destroy(); return; }
      if (req.token !== token) { localSock.destroy(); return; }
      if (req.listen) { listenFor(localSock, req); return; }
      const mapped = cfg.dialMap[req.target] || req.target;
      const lastColon = mapped.lastIndexOf(":");
      const host = mapped.slice(0, lastColon);
      const port = Number(mapped.slice(lastColon + 1));
      const upstream = createConnection({ host, port });
      upstream.once("connect", () => {
        localSock.write(JSON.stringify({ ok: true }) + "\\n");
        if (rest.length > 0) upstream.write(rest);
        localSock.pipe(upstream);
        upstream.pipe(localSock);
      });
      upstream.once("error", (err) => {
        localSock.write(JSON.stringify({ ok: false, error: err.message }) + "\\n");
        localSock.end();
      });
      localSock.once("error", () => upstream.destroy());
    };
    localSock.on("data", onData);
  });

  dialServer.listen(0, "127.0.0.1", () => {
    const addr = dialServer.address();
    emit({ event: "ready", id: cmd.id, dialAddr: "127.0.0.1:" + addr.port });
    emit(statusEvent());

    if (cfg.peerListenFile && forwardAddr) {
      peerServer = createServer((peerSock) => {
        const [fHost, fPortStr] = forwardAddr.split(":");
        const fwd = createConnection({ host: fHost, port: Number(fPortStr) });
        fwd.once("connect", () => {
          fwd.write(JSON.stringify({ token, caller: cfg.caller }) + "\\n");
          peerSock.pipe(fwd);
          fwd.pipe(peerSock);
        });
        fwd.once("error", () => peerSock.destroy());
        peerSock.once("error", () => fwd.destroy());
      });
      peerServer.listen(0, "127.0.0.1", () => {
        const pAddr = peerServer.address();
        writeFileSync(cfg.peerListenFile, "127.0.0.1:" + pAddr.port, "utf8");
      });
    }

    if (state === "NeedsLogin") {
      if (cfg.signInTriggerFile) {
        pollTimer = setInterval(() => {
          if (existsSync(cfg.signInTriggerFile)) {
            clearInterval(pollTimer);
            pollTimer = null;
            state = "Running";
            emit(statusEvent());
          }
        }, 50);
      } else if (cfg.signInAfterMs > 0) {
        pollTimer = setTimeout(() => {
          state = "Running";
          emit(statusEvent());
        }, cfg.signInAfterMs);
      }
    }
  });
}

function shutdown() {
  if (pollTimer) { clearInterval(pollTimer); clearTimeout(pollTimer); }
  try { dialServer?.close(); } catch {}
  try { peerServer?.close(); } catch {}
  process.exit(0);
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let cmd;
  try { cmd = JSON.parse(line); } catch { return; }
  if (cmd.cmd === "start") startServers(cmd);
  else if (cmd.cmd === "status") emit(statusEvent());
  else if (cmd.cmd === "cert") {
    if (!cfg.httpsEnabled) {
      emit({ event: "cert", id: cmd.id, error: "HTTPS certificates are not enabled" });
    } else {
      emit({
        event: "cert",
        id: cmd.id,
        domain: cmd.domain || cfg.certDomains[0] || cfg.dnsName,
        certPem: "-----BEGIN CERTIFICATE-----\\nSTANDIN\\n-----END CERTIFICATE-----\\n",
        keyPem: "-----BEGIN PRIVATE KEY-----\\nSTANDIN\\n-----END PRIVATE KEY-----\\n",
      });
    }
  } else if (cmd.cmd === "logout") {
    state = "NeedsLogin";
    emit({ event: "logout", id: cmd.id, ok: true });
    emit(statusEvent());
  } else if (cmd.cmd === "stop") {
    shutdown();
  }
});
rl.on("close", shutdown);
`;

  writeFileSync(scriptPath, source, "utf8");
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}
