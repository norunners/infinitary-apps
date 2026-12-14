import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type LookupFunction, type Server } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SSH_SERVER_AVAILABLE, startSshServer } from "../../../tests/helpers/sshServer";

// The key read dials the port itself everywhere but on a Mac, so a test reads it as Linux does
// unless it names the system the read runs on.
const on = vi.hoisted(() => ({
  platform: "linux",
  keyscan: null as string | null,
  lookup: null as LookupFunction | null,
}));
vi.mock("../platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform")>()),
  hostPlatform: () => on.platform,
}));
vi.mock("./ssh", async (importOriginal) => {
  const ssh = await importOriginal<typeof import("./ssh")>();
  return {
    ...ssh,
    // The system the read runs on is pretended, the programs are this computer's own.
    systemSshTool: (name: Parameters<typeof ssh.systemSshTool>[0]) =>
      name === "ssh-keyscan" && on.keyscan ? on.keyscan : ssh.systemSshTool(name, process.platform),
  };
});

// The port probe's name lookup, through Node's own lookup option, so a test can make it slow.
vi.mock("node:net", async (importOriginal) => {
  const net = await importOriginal<typeof import("node:net")>();
  return {
    ...net,
    createConnection: (options: import("node:net").NetConnectOpts) =>
      net.createConnection(on.lookup ? { ...options, lookup: on.lookup } : options),
  };
});

const { readOwnHostKey } = await import("./hostKey");

const servers: Server[] = [];
const sshServers: { stop: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(sshServers.splice(0).map((server) => server.stop()));
  vi.useRealTimers();
  for (const server of servers.splice(0)) server.close();
  on.platform = "linux";
  on.keyscan = null;
  on.lookup = null;
});

/** A port on this computer's loopback where something takes the connection and closes it, sending no SSH key. */
async function notSsh(): Promise<number> {
  const server = createServer((socket) => {
    // The read closes its end once it has its answer, which can reset this side mid-write.
    socket.on("error", () => {});
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const at = server.address();
  if (!at || typeof at === "string") throw new Error("no port");
  return at.port;
}

/** An ssh-keyscan that reads no key and says nothing, so the read asks the port itself. */
function keyscanReadingNoKey(): string {
  const keyscan = join(scratchDir("infinitary-keyscan-"), "ssh-keyscan");
  writeFileSync(keyscan, "#!/bin/sh\nexit 1\n");
  chmodSync(keyscan, 0o755);
  return keyscan;
}

/** A name lookup that answers only after the port probe's three seconds have passed. */
function slowLookup(answer: { address: string } | { code: string }): LookupFunction {
  return (hostname, _options, callback) => {
    setTimeout(() => {
      if ("address" in answer) callback(null, answer.address, 4);
      else
        callback(
          Object.assign(new Error(`getaddrinfo ${answer.code} ${hostname}`), {
            code: answer.code,
          }),
          "",
          4,
        );
    }, 3_500);
  };
}

// INF-6043's change 5: "Could not reach" names the step and port that failed. A Windows
// user's add stopped at the key read with something at port 22 that sent no key.
describe("reading a computer's SSH key", () => {
  it("says the port it read at and that something answered there with no SSH key", async () => {
    const port = await notSsh();
    expect(await readOwnHostKey("127.0.0.1", port)).toEqual({
      refusal: "unreachable",
      reach: { step: "key", port, answered: true },
    });
  });
  // INF-6336: on GitHub's macOS 15 Mac, a Mac's ssh-keyscan read a refused port and said nothing,
  // since its wait can report the refusal as a hang-up, which it ends on without a word
  // (OpenSSH 9.9's ssh-keyscan.c, conloop). The add then said the Mac could not be reached
  // instead of that Remote Login is off there.
  it.skipIf(process.platform === "win32")(
    "on a Mac, says Remote Login is off at a refused port even when ssh-keyscan says nothing",
    async () => {
      on.platform = "darwin";
      on.keyscan = join(scratchDir("infinitary-keyscan-"), "ssh-keyscan");
      writeFileSync(on.keyscan, "#!/bin/sh\nexit 1\n");
      chmodSync(on.keyscan, 0o755);
      expect(await readOwnHostKey("127.0.0.1", await claimedPort())).toEqual({
        refusal: "remote-login-off",
      });
    },
  );

  // A runner's slow lookup of sam@no-such-mac.invalid outlasted the probe's three seconds,
  // which also counted the lookup, so the add said nothing answered at the port. The first two
  // wait out those three seconds on the real clock.
  it.skipIf(process.platform === "win32")(
    "says it could not read the key, not that nothing answered, when the name is slow to find no address",
    { timeout: 15_000 },
    async () => {
      on.keyscan = keyscanReadingNoKey();
      on.lookup = slowLookup({ code: "ENOTFOUND" });
      expect(await readOwnHostKey("no-such-mac.invalid", 22399)).toEqual({
        refusal: "unreachable",
        reach: { step: "key", port: 22399 },
      });
    },
  );
  it.skipIf(process.platform === "win32")(
    "still waits at the port once a slow name lookup finds its address",
    { timeout: 15_000 },
    async () => {
      const port = await notSsh();
      on.keyscan = keyscanReadingNoKey();
      on.lookup = slowLookup({ address: "127.0.0.1" });
      expect(await readOwnHostKey("slow-to-find.example", port)).toEqual({
        refusal: "unreachable",
        reach: { step: "key", port, answered: true },
      });
    },
  );
  it.skipIf(process.platform === "win32")(
    "ends a name lookup that never answers by its own wait, saying nothing of the port",
    async () => {
      on.keyscan = keyscanReadingNoKey();
      let asked!: () => void;
      const lookedUp = new Promise<void>((resolve) => {
        asked = resolve;
      });
      on.lookup = () => asked();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const read = readOwnHostKey("never-answers.example", 22399);
      await lookedUp;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await read).toEqual({ refusal: "unreachable", reach: { step: "key", port: 22399 } });
    },
  );

  // Outside issue #735: a Windows PC joining a Mac by its address over a network said
  // "Something answered ... but sent no SSH key". Windows' ssh-keyscan.exe 9.5 sleeps its whole
  // -T 15 wait whenever the connect is not done at its first look, then stops at the key
  // exchange an OpenSSH 8.5+ server picks, just after the read's own 15-second stop (INF-12074).
  it.runIf(SSH_SERVER_AVAILABLE)(
    "on Windows, reads the key with the system ssh and never waits on ssh-keyscan",
    { timeout: 30_000 },
    async () => {
      on.platform = "win32";
      on.keyscan = join(scratchDir("infinitary-keyscan-"), "ssh-keyscan");
      writeFileSync(
        on.keyscan,
        "#!/bin/sh\nsleep 16\necho 'choose_kex: unsupported KEX method sntrup761x25519-sha512@openssh.com' >&2\nexit 255\n",
      );
      chmodSync(on.keyscan, 0o755);
      const server = await startSshServer();
      sshServers.push(server);
      // The server's own key, as the person's known hosts would hold it.
      server.knownHosts("known");
      const [, type, publicKey] = readFileSync(server.knownHostsFile, "utf8").trim().split(/\s+/);
      const started = Date.now();
      expect(await readOwnHostKey("127.0.0.1", server.port)).toMatchObject({ type, publicKey });
      expect(Date.now() - started).toBeLessThan(15_000);
    },
  );
  // The refusal words stay those the port probe gives: the system ssh alone tells neither case.
  it("on Windows, still says something answered with no key, and SSH off at a refused port", async () => {
    on.platform = "win32";
    const port = await notSsh();
    expect(await readOwnHostKey("127.0.0.1", port)).toEqual({
      refusal: "unreachable",
      reach: { step: "key", port, answered: true },
    });
    expect(await readOwnHostKey("127.0.0.1", await claimedPort())).toEqual({
      refusal: "remote-login-off",
    });
  });
});
