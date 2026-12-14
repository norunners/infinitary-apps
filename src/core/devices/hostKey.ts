import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressParts, type RemoteLoginReach, type RemoteLoginRefusal } from "@shared/remoteLogin";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { type HostKey, preferHostKey, RSA_HOST_KEY_ALGORITHMS } from "./hostTrust";
import { type SshProgram, sshEnv, systemSshTool } from "./ssh";

/**
 * The other Mac's check line, read without signing in (docs/devices.md,
 * "Your yes on the check line"). `ssh -G` asks the captain's own SSH where
 * it would connect, so an alias still resolves, and `ssh-keyscan` reads the
 * key there, or on a Windows PC its own `ssh.exe`. An address the settings reach through a proxy (`ProxyCommand`
 * or `ProxyJump`) has no name `ssh-keyscan` can dial, so the captain's own
 * ssh reads the key through that proxy and stops at it. Neither writes SSH
 * settings, and neither offers a key or a password to that Mac. A failure
 * is a refusal, never a key to trust.
 */

/** The longest one read of the key waits, a name's lookup included. */
export const SCAN_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 3_000;
/** How long the port probe waits for the name to find an address before it says nothing of the port. */
const LOOKUP_TIMEOUT_MS = 5_000;
const KEY_TYPES = "ed25519,ecdsa-sha2-nistp256,rsa";
/** The same keys, in the same order, as SSH names their signatures. */
const PROXY_KEY_ALGORITHMS = `ssh-ed25519,ecdsa-sha2-nistp256,${RSA_HOST_KEY_ALGORITHMS}`;
/** Where the known-hosts command writes the key it was offered, named in its environment. */
const OFFERED_FILE = "INFINITARY_OFFERED_HOST_KEY";

/**
 * The key, or why it could not be read: an `unreachable` key read on a port
 * it dialed says that port, and whether anything took the connection there.
 */
export type HostKeyRead = HostKey | { refusal: RemoteLoginRefusal; reach?: RemoteLoginReach };

/**
 * The user the captain's own SSH signs in to `address` as, as its settings
 * resolve it, or null when it cannot tell; the password question names it.
 */
export function signInUser(ssh: SshProgram, address: string): Promise<string | null> {
  const typed = /^([^@]+)@/.exec(addressParts(address).address)?.[1];
  if (typed) return Promise.resolve(typed);
  return run(
    ssh.program,
    [...ssh.args, "-G", "--", address],
    SCAN_TIMEOUT_MS,
    undefined,
    ssh.remoteAccessSignal?.(),
  ).then((ran) => {
    const user = ran.code === 0 ? /^user (\S+)$/m.exec(ran.stdout)?.[1] : undefined;
    return user && user.length <= 64 ? user : null;
  });
}

export function readHostKey(ssh: SshProgram, address: string): Promise<HostKeyRead> {
  const signal = ssh.remoteAccessSignal?.();
  return resolveDestination(ssh, address).then((where) => {
    if (!where || signal?.aborted) return { refusal: "unreachable" };
    return where.proxied
      ? readThroughProxy(ssh, address, signal)
      : scan(where.host, where.port, signal);
  });
}

/**
 * This computer's own key at one of its addresses, as its first mate's
 * computer reads it there, with no sign-in (set up from your first mate's
 * computer, docs/view.md, "Joining"), or why it could not be read: nothing
 * answering on its own loopback is Remote Login off. Another address may
 * answer with another server's key, such as a private network's own SSH.
 */
export function readOwnHostKey(host = "127.0.0.1", port = 22): Promise<HostKeyRead> {
  return scan(host, port);
}

/** Where the captain's own SSH would connect, without connecting. */
export function resolveDestination(
  ssh: SshProgram,
  address: string,
): Promise<{ host: string; port: number; proxied: boolean } | null> {
  return run(
    ssh.program,
    [...ssh.args, "-G", "--", address],
    SCAN_TIMEOUT_MS,
    undefined,
    ssh.remoteAccessSignal?.(),
  ).then((ran) => {
    if (ran.code !== 0) return null;
    const host = /^hostname (.+)$/m.exec(ran.stdout)?.[1]?.trim();
    const port = Number(/^port (\d+)$/m.exec(ran.stdout)?.[1]);
    if (!host || host.startsWith("-") || !Number.isInteger(port) || port < 1 || port > 65535)
      return null;
    const proxied = /^(proxycommand|proxyjump) (?!none$)\S/m.test(ran.stdout);
    return { host: host.replace(/^\[|\]$/g, ""), port, proxied };
  });
}

/**
 * The key a Mac behind a proxy answers with, read by the captain's own ssh
 * through that proxy. No known host is read, so SSH asks the known-hosts
 * command, which writes down the key it was offered and vouches for none;
 * SSH then stops with "Host key verification failed" before it signs in to
 * that Mac. A jump host is signed in to as the settings say, as any reach
 * of that address does.
 */
function readThroughProxy(
  ssh: SshProgram,
  address: string,
  signal?: AbortSignal,
): Promise<HostKeyRead> {
  // The known-hosts command is a POSIX shell's, which a Windows PC lacks.
  if (address.startsWith("-") || hostPlatform() === "win32")
    return Promise.resolve({ refusal: "unreachable" });
  const dir = mkdtempSync(join(tmpdir(), "infinitary-host-key-"));
  const offered = join(dir, "offered");
  return run(
    ssh.program,
    [
      ...ssh.args,
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=15",
      "-o",
      "ControlMaster=no",
      "-o",
      "ControlPath=none",
      "-o",
      "UserKnownHostsFile=/dev/null",
      "-o",
      "GlobalKnownHostsFile=/dev/null",
      "-o",
      "VerifyHostKeyDNS=no",
      "-o",
      "CheckHostIP=no",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "UpdateHostKeys=no",
      "-o",
      `HostKeyAlgorithms=${PROXY_KEY_ALGORITHMS}`,
      // SSH fills in %t and %K itself, the key's type and its base64, and
      // reads the command's output as known hosts: it prints nothing.
      "-o",
      `KnownHostsCommand=/bin/sh -c 'echo "$0 $1" >> "$${OFFERED_FILE}"' %t %K`,
      "-o",
      "ForwardAgent=no",
      "-o",
      "ForwardX11=no",
      "-o",
      "ClearAllForwardings=yes",
      "-o",
      "PermitLocalCommand=no",
      "-o",
      "RequestTTY=no",
      "--",
      address,
      "true",
    ],
    SCAN_TIMEOUT_MS,
    { ...sshEnv(), [OFFERED_FILE]: offered },
    signal,
  ).then((ran) => {
    let said = "";
    try {
      said = readFileSync(offered, "utf8");
    } catch {
      // Nothing was offered.
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const keys = said
      .split("\n")
      .map((line) => parseKeyLine(`${address} ${line}`))
      .filter((key) => key !== null);
    const chosen = preferHostKey(keys);
    if (chosen) return chosen;
    if (/Connection refused/i.test(ran.stderr)) return { refusal: "remote-login-off" };
    return { refusal: "unreachable" };
  });
}

/** The keys that host offers, with no sign-in. */
function scan(host: string, port: number, signal?: AbortSignal): Promise<HostKeyRead> {
  // Windows' own ssh-keyscan.exe (Win32-OpenSSH 9.5) reads no key from any OpenSSH server from
  // 8.5 on, and over any network it first sleeps its whole -T wait, since it polls a connecting
  // socket only for reading and its poll shim wakes on a finished connect only for writing: it
  // ended just after this read's own stop, so the join refused a server that answered (#735).
  if (hostPlatform() === "win32")
    return systemSshKey(host, port, signal).then(
      ({ key }) =>
        key ?? (signal?.aborted ? { refusal: "unreachable" } : noKeyAt(host, port, signal)),
    );
  return run(
    systemSshTool("ssh-keyscan"),
    ["-T", "15", "-t", KEY_TYPES, "-p", String(port), "--", host],
    SCAN_TIMEOUT_MS,
    undefined,
    signal,
  ).then(async (ran) => {
    if (signal?.aborted) return { refusal: "unreachable" };
    const keys = ran.stdout
      .split("\n")
      .map((line) => parseKeyLine(line))
      .filter((key) => key !== null);
    const chosen = preferHostKey(keys);
    if (chosen) return chosen;
    // macOS ssh-keyscan says "Broken pipe" when nothing answers the port.
    if (/Connection refused|connect\(\) failed|Connection reset|Broken pipe/i.test(ran.stderr))
      return { refusal: "remote-login-off" };
    // A Mac never dials it itself, which its local network privacy would
    // ask. Its ssh-keyscan ends without a word when its wait reports the
    // refused connection as a hang-up rather than as something to read, as
    // on GitHub's busy macOS 15 Mac (INF-6336), so the system's own ssh asks
    // again: it names a refused connection itself, and cannot tell a silent
    // port from one that sent no key either.
    if (hostPlatform() === "darwin") {
      const read = await systemSshKey(host, port, signal);
      if (read.key) return read.key;
      if (/Connection refused/i.test(read.stderr)) return { refusal: "remote-login-off" };
      // The Mac never dials the port itself, so this says the port and no more.
      return { refusal: "unreachable", reach: { step: "key", port } };
    }
    return noKeyAt(host, port, signal);
  });
}

/**
 * Why no key came from that port, where this computer may dial it itself:
 * Linux's ssh-keyscan and Windows' ssh.exe do not tell a refused port from
 * one that answered with no key, so the port is asked once; what answers
 * there tells the rest apart.
 */
async function noKeyAt(host: string, port: number, signal?: AbortSignal): Promise<HostKeyRead> {
  const answer = await portAnswer(host, port, signal);
  if (answer === "refused") return { refusal: "remote-login-off" };
  return {
    refusal: "unreachable",
    reach: {
      step: "key",
      port,
      ...(answer === "unknown" ? {} : { answered: answer === "open" }),
    },
  };
}

/**
 * The key a server answers the system's own ssh with, and what that ssh
 * said: on a Windows PC, whose own ssh-keyscan.exe offers a key exchange it
 * cannot finish (sntrup761x25519), which every OpenSSH server from 8.5 on
 * picks, while its ssh.exe does not offer it; on a Mac, where its
 * ssh-keyscan read none, since it can end on a refused port without a word.
 * It reads no SSH settings, writes the one key it was offered to a
 * known-hosts file of its own, and offers no key and no password, so it
 * stops before it signs in; a server that lets anyone in with no key at all
 * runs only `exit`.
 */
function systemSshKey(
  host: string,
  port: number,
  signal?: AbortSignal,
): Promise<{ key: HostKey | null; stderr: string }> {
  const dir = mkdtempSync(join(tmpdir(), "infinitary-host-key-"));
  const offered = join(dir, "offered");
  const none = join(dir, "none");
  writeFileSync(none, "");
  return run(
    systemSshTool("ssh"),
    [
      "-F",
      none,
      "-T",
      "-p",
      String(port),
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=15",
      "-o",
      "ControlMaster=no",
      "-o",
      `UserKnownHostsFile=${offered}`,
      "-o",
      `GlobalKnownHostsFile=${none}`,
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      "HashKnownHosts=no",
      "-o",
      "UpdateHostKeys=no",
      "-o",
      "CheckHostIP=no",
      "-o",
      "VerifyHostKeyDNS=no",
      "-o",
      `HostKeyAlgorithms=${PROXY_KEY_ALGORITHMS}`,
      "-o",
      "PreferredAuthentications=publickey",
      "-o",
      "PubkeyAuthentication=no",
      "-o",
      "PasswordAuthentication=no",
      "-o",
      "KbdInteractiveAuthentication=no",
      "-o",
      "GSSAPIAuthentication=no",
      "-o",
      "HostbasedAuthentication=no",
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "IdentityAgent=none",
      "-o",
      "ForwardAgent=no",
      "-o",
      "ForwardX11=no",
      "-o",
      "ClearAllForwardings=yes",
      "-o",
      "PermitLocalCommand=no",
      "-o",
      "RequestTTY=no",
      "--",
      host,
      "exit",
    ],
    SCAN_TIMEOUT_MS,
    undefined,
    signal,
  ).then((ran) => {
    let said = "";
    try {
      said = readFileSync(offered, "utf8");
    } catch {
      // Nothing was offered.
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const key = preferHostKey(
      said
        .split("\n")
        .map((line) => parseKeyLine(line))
        .filter((key) => key !== null),
    );
    return { key, stderr: ran.stderr };
  });
}

/**
 * What `host` answers at `port`: `refused` when nothing listens there,
 * `open` when something took the connection, `silent` when nothing came
 * back in time or the network said it cannot be reached, `unknown` when
 * the name found no address, or none in time, which says nothing of the port.
 */
function portAnswer(
  host: string,
  port: number,
  signal?: AbortSignal,
): Promise<"refused" | "open" | "silent" | "unknown"> {
  return new Promise((resolve) => {
    const socket = createConnection({
      host,
      port,
      autoSelectFamily: false,
      ...(signal ? { signal } : {}),
    });
    let settled = false;
    const done = (answer: "refused" | "open" | "silent" | "unknown") => {
      if (settled) return;
      settled = true;
      clearTimeout(lookingUp);
      socket.destroy();
      resolve(answer);
    };
    // The lookup has a wait of its own, and the port's starts once it found an address: one
    // wait over both read a slow lookup of a name with no address as a silent port.
    const lookingUp = setTimeout(() => done("unknown"), LOOKUP_TIMEOUT_MS);
    // A refusal comes at once; anything slower is no answer, which the scan already waited out.
    const dial = () => {
      clearTimeout(lookingUp);
      if (!settled) socket.setTimeout(PROBE_TIMEOUT_MS);
    };
    // Node looks up no IP address, so no lookup event comes for one.
    if (isIP(host)) dial();
    else socket.once("lookup", (error: Error | null) => (error ? done("unknown") : dial()));
    socket.once("connect", () => done("open"));
    socket.once("timeout", () => done("silent"));
    socket.once("error", (error: NodeJS.ErrnoException) =>
      done(error.code === "ECONNREFUSED" ? "refused" : "silent"),
    );
  });
}

function parseKeyLine(line: string): { type: string; publicKey: string } | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 3 || parts[0]?.startsWith("#")) return null;
  const type = parts[1] ?? "";
  const publicKey = parts[2] ?? "";
  if (!type.startsWith("ssh-") && !type.startsWith("ecdsa-")) return null;
  return { type, publicKey };
}

function run(
  program: string,
  args: readonly string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv = hostEnv(),
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (signal?.aborted) return Promise.resolve({ code: 255, stdout: "", stderr: "" });
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    timer.unref?.();
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    child.once("error", (error) => {
      stderr += `\n${error.message}`;
      finish(255);
    });
    child.once("close", (code) => finish(code));
  });
}
