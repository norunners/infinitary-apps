import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../core/hostEnv";
import type { CustodyRead, CustodyWrite, SecretCustody } from "../../core/secrets/custody";
import { ProtectedSecrets } from "../../core/secrets/protected";
import { SecretRequests } from "../../core/secrets/requests";

/**
 * Secrets custody on a REAL Linux Secret Service (a probe, docs/test-cohorts.md).
 *
 * Intent: INF-1105 - prove native custody on Linux before production Secrets
 * access (docs/secrets.md, "Native custody"). Each test starts its own
 * session bus and gnome-keyring under a scratch HOME, unlocked with an
 * invented password sent on its standard input, and drives the app's
 * libsecret binding from a child process on that bus. Nothing reaches the
 * person's own session. It runs where gnome-keyring is installed; on a
 * throwaway GitHub-hosted runner, which has none, it installs gnome-keyring
 * itself first, and there it never skips.
 */
const ADAPTER = join(import.meta.dirname, "linuxSecretCustody.ts");
const APT_INSTALL = join(import.meta.dirname, "..", "..", "..", "scripts", "apt-install.sh");
const KEYRING_PASSWORD = "infinitary-scratch-keyring";

function installed(command: string): boolean {
  try {
    execFileSync("/bin/sh", ["-c", `command -v ${command}`], { env: hostEnv(), stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const PACKAGES = ["gnome-keyring", "dbus-daemon", "libsecret-1-0", "libglib2.0-bin"];
const onLinux = process.platform === "linux";
const daemons = () => installed("gnome-keyring-daemon") && installed("dbus-daemon");
// A machine GitHub makes for one job and throws away: the probe may install there.
const throwaway =
  process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_ENVIRONMENT === "github-hosted";
const runs = onLinux && (throwaway || daemons());

/** The custody child: answers one JSON line per request, on the bus its environment names. */
const CHILD = `
import { createInterface } from "node:readline";
const { createLinuxSecretCustody, loadLibsecretApi } = await import(process.argv[2]);
const custody = createLinuxSecretCustody(loadLibsecretApi(), { store: process.argv[3] });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, op, slot, bytes, create } = JSON.parse(line);
  const result =
    op === "read" ? await custody.read(slot)
    : op === "write" ? await custody.write(slot, Buffer.from(bytes, "base64"))
    : op === "setup" ? (await custody.setup()) ?? "ready"
    : op === "offered" ? await custody.keyringPassword.offered()
    : await custody.keyringPassword.open(Buffer.from(bytes, "base64"), create);
  const shown = typeof result === "object" && result.kind === "value"
    ? { kind: "value", bytes: result.bytes.toString("base64") }
    : result;
  process.stdout.write(JSON.stringify({ id, result: shown }) + "\\n");
}
`;

/** A custody answer as the child sends it: a value travels as base64 text. */
type Wire = Exclude<CustodyRead, { kind: "value" }> | { kind: "value"; bytes: string };

/** GNOME Keyring's password methods and the setup reading, as the child answers them. */
type KeyringSide = {
  lacking: () => Promise<string>;
  offered: () => Promise<boolean>;
  open: (password: string, create: boolean) => Promise<string>;
};

type Session = {
  home: string;
  env: NodeJS.ProcessEnv;
  custody: (store: string) => SecretCustody & KeyringSide;
  restartKeyring: () => Promise<void>;
};

const children: ChildProcess[] = [];
let sessionHome = "";

/** Every process still running with this scratch HOME: the bus, the keyring, the children. */
function sessionProcesses(home: string): number[] {
  const marker = `HOME=${home}\0`;
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/environ`, "utf8").includes(marker);
      } catch {
        return false;
      }
    })
    .map(Number);
}

afterEach(async () => {
  for (const child of children.splice(0)) child.stdin?.end();
  if (!sessionHome) return;
  const home = sessionHome;
  sessionHome = "";
  for (const pid of sessionProcesses(home)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  await expect.poll(() => sessionProcesses(home)).toEqual([]);
});

/**
 * A scratch HOME, and with `bus` a private session bus and gnome-keyring on
 * it: its login keyring made and unlocked, or with `empty` no keyring at all,
 * as a server's first start leaves it.
 */
async function session(bus: boolean, empty = false): Promise<Session> {
  const root = realpathSync(scratchDir("secrets-secret-service-"));
  const home = join(root, "home");
  const runtime = join(root, "run");
  mkdirSync(home, { recursive: true });
  mkdirSync(runtime, { mode: 0o700 });
  sessionHome = home;
  const env: NodeJS.ProcessEnv = {
    PATH: hostEnv().PATH,
    HOME: home,
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_RUNTIME_DIR: runtime,
    LANG: "C.UTF-8",
  };
  if (bus) {
    const daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1"], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const lines = createInterface({ input: daemon.stdout });
    const [address] = await new Promise<string[]>((resolve) =>
      lines.once("line", (line) => resolve([line.trim()])),
    );
    env.DBUS_SESSION_BUS_ADDRESS = address;
    // It answers once its Secret Service is on the bus and, with a password
    // on its standard input, the login keyring is unlocked.
    const keyring = spawn(
      "gnome-keyring-daemon",
      [empty ? "--daemonize" : "--unlock", "--components=secrets"],
      { env, stdio: ["pipe", "ignore", "inherit"] },
    );
    keyring.stdin.end(empty ? "" : KEYRING_PASSWORD);
    expect(await new Promise((resolve) => keyring.once("exit", resolve))).toBe(0);
  }
  const script = join(root, "custody-child.mjs");
  writeFileSync(script, CHILD);
  return {
    home,
    env,
    restartKeyring: async () => {
      // Only processes whose HOME is this test's fixture can be stopped.
      const keepers = sessionProcesses(home).filter(
        (pid) =>
          readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0]?.split("/").at(-1) ===
          "gnome-keyring-daemon",
      );
      expect(keepers.length).toBeGreaterThan(0);
      for (const pid of keepers) process.kill(pid, "SIGTERM");
      await expect
        .poll(() => sessionProcesses(home).filter((pid) => keepers.includes(pid)))
        .toEqual([]);
      const keyring = spawn("gnome-keyring-daemon", ["--unlock", "--components=secrets"], {
        env,
        stdio: ["pipe", "ignore", "inherit"],
      });
      keyring.stdin.end(KEYRING_PASSWORD);
      expect(await new Promise((resolve) => keyring.once("exit", resolve))).toBe(0);
    },
    custody: (store) => {
      const child = spawn(process.execPath, [script, pathToFileURL(ADAPTER).href, store], {
        env,
        stdio: ["pipe", "pipe", "inherit"],
      });
      children.push(child);
      const waiting = new Map<number, (result: unknown) => void>();
      createInterface({ input: child.stdout }).on("line", (line) => {
        const { id, result } = JSON.parse(line);
        waiting.get(id)?.(result);
        waiting.delete(id);
      });
      let next = 0;
      const ask = (request: object) =>
        new Promise<unknown>((resolve) => {
          next += 1;
          waiting.set(next, resolve);
          child.stdin.write(`${JSON.stringify({ id: next, ...request })}\n`);
        });
      return {
        read: async (slot) => {
          const result = (await ask({ op: "read", slot })) as Wire;
          return result.kind === "value"
            ? { kind: "value", bytes: Buffer.from(result.bytes, "base64") }
            : result;
        },
        write: async (slot, bytes) =>
          (await ask({ op: "write", slot, bytes: bytes.toString("base64") })) as CustodyWrite,
        lacking: async () => (await ask({ op: "setup" })) as string,
        offered: async () => (await ask({ op: "offered" })) as boolean,
        open: async (password, create) =>
          (await ask({
            op: "open",
            bytes: Buffer.from(password).toString("base64"),
            create,
          })) as string,
      };
    },
  };
}

/** The store's own prompt process, which no password path may start. */
function prompters(home: string): number[] {
  return sessionProcesses(home).filter((pid) =>
    readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0]?.endsWith("gcr-prompter"),
  );
}

function filesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

/**
 * The default keyring as the Secret Service itself reports it over gdbus,
 * a reading independent of the app's libsecret binding.
 */
function secretService(env: NodeJS.ProcessEnv) {
  const dbus = (path: string, method: string, ...args: string[]) =>
    execFileSync(
      "gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.secrets",
        "--object-path",
        path,
        "--method",
        method,
        ...args,
      ],
      { env, encoding: "utf8" },
    ).trim();
  const alias = dbus(
    "/org/freedesktop/secrets",
    "org.freedesktop.Secret.Service.ReadAlias",
    "default",
  );
  const collection = alias.match(/'([^']+)'/)?.[1];
  if (!collection || collection === "/") throw new Error("The fixture has no default collection.");
  const locked = () =>
    dbus(
      collection,
      "org.freedesktop.DBus.Properties.Get",
      "org.freedesktop.Secret.Collection",
      "Locked",
    );
  const lock = () =>
    dbus("/org/freedesktop/secrets", "org.freedesktop.Secret.Service.Lock", `['${collection}']`);
  return { locked, lock };
}

/** The package install while it runs: its helper, and its end as status and signal. */
let installing:
  | { child: ChildProcess; ended: Promise<[number | null, NodeJS.Signals | null]> }
  | undefined;

describe.skipIf(!runs)("Linux Secret Service custody", () => {
  // Every install on a runner machine goes through scripts/apt-install.sh
  // (docs/testing.md, "The runner's automatic updates"), which ends a list
  // refresh that stalls on a slow mirror and starts it again. The hook awaits
  // it as a child, never synchronously: a synchronous child holds the
  // worker's event loop, so the hook's limit can never fire, and a stalled
  // refresh holds a whole CI test group until the job's own limit, with no
  // failed test file to name. Its output comes through pipes, so a
  // process the hook leaves behind never holds the job's own output open.
  beforeAll(async () => {
    if (daemons() || !throwaway) return;
    const child = spawn(APT_INSTALL, ["--no-install-recommends", ...PACKAGES], {
      env: hostEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    const ended = new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve([code, signal]));
    });
    installing = { child, ended };
    const [code, signal] = await ended;
    installing = undefined;
    if (code !== 0)
      throw new Error(
        `scripts/apt-install.sh ended with ${signal ?? `status ${code}`} before installing ${PACKAGES.join(", ")}; its lines above say why`,
      );
  }, 450_000);

  // The install's limit passed while it still ran: end its process group,
  // apt under it included. apt runs as root under sudo, so only root may
  // signal it; the wait for the helper's end is what shows the group ended.
  afterAll(async () => {
    const running = installing;
    installing = undefined;
    if (!running) return;
    spawnSync("sudo", ["-n", "kill", "-TERM", "--", `-${running.child.pid}`], {
      env: hostEnv(),
      stdio: "inherit",
    });
    await running.ended;
  });

  it("keeps each slot in the unlocked login keyring, encrypted at rest, and serves a protected owner", async () => {
    expect(daemons()).toBe(true);
    const { home, custody } = await session(true);
    const store = custody("infinitary-probe");
    const root = Buffer.alloc(32, 5);
    expect(await store.read("root")).toEqual({ kind: "absent" });
    expect(await store.write("root", root)).toBe("stored");
    expect(await store.read("root")).toEqual({ kind: "value", bytes: root });
    const head = Buffer.from(JSON.stringify({ revision: 1, digest: "0".repeat(64) }));
    const next = Buffer.from(JSON.stringify({ revision: 2, digest: "1".repeat(64) }));
    expect(await store.write("authority-head", head)).toBe("stored");
    expect(await store.write("authority-head", next)).toBe("stored");
    expect(await store.read("authority-head")).toEqual({ kind: "value", bytes: next });
    // Another flavor's store shares the keyring and none of its items.
    expect(await custody("infinitary-dev-probe").read("root")).toEqual({ kind: "absent" });

    const dir = join(home, "owner");
    const owned = custody("infinitary-owner-probe");
    const opened = await ProtectedSecrets.open({
      dir,
      custody: owned,
      environment: () => hostEnv(),
      initialize: true,
    });
    expect(opened.availability).toBe("available");
    await opened.putSecret("staging-deploy", "Staging deploy token", Buffer.from("invented"), {
      discoverable: true,
    });
    const reopened = await ProtectedSecrets.open({
      dir,
      custody: owned,
      environment: () => hostEnv(),
    });
    expect(reopened.availability).toBe("available");
    expect((await reopened.list()).map((secret) => secret.ref)).toEqual(["staging-deploy"]);

    // The keyring file is gnome-keyring's own, encrypted with the session password.
    const keyrings = filesUnder(join(home, ".local", "share", "keyrings"));
    expect(keyrings.some((file) => file.endsWith("login.keyring"))).toBe(true);
    for (const file of filesUnder(home))
      expect(readFileSync(file).includes(root.toString("base64"))).toBe(false);
  });

  // Intent: INF-1109's explicit no-implicit-unlock instruction, and the live
  // proof's stale-session defect after the private keeper restarts. A real
  // Get Locked reading owns the state assertion, independent of our adapter.
  it("leaves locked native items locked and reads them again after the private keeper restarts", async () => {
    const { env, custody, restartKeyring } = await session(true);
    const store = custody("infinitary-locked-probe");
    const root = Buffer.alloc(32, 5);
    expect(await store.write("root", root)).toBe("stored");
    const { locked, lock } = secretService(env);
    expect(locked()).toBe("(<false>,)");
    lock();
    expect(locked()).toBe("(<true>,)");
    expect(await store.read("root")).toEqual({ kind: "locked" });
    expect(await store.write("root", Buffer.alloc(32, 9))).toBe("locked");
    expect(locked()).toBe("(<true>,)");
    await restartKeyring();
    expect(locked()).toBe("(<false>,)");
    expect(await store.read("root")).toEqual({ kind: "value", bytes: root });
  });

  // Intent: INF-10161 - a home with no screen opens or makes GNOME Keyring's
  // login keyring with a password typed in a window elsewhere, through the
  // keyring's own password methods and never a prompt, and a wrong password
  // leaves it locked (docs/secrets.md, "Opening GNOME Keyring with its password").
  it("unlocks a locked login keyring with its password and leaves it locked on a wrong one", async () => {
    const { env, home, custody } = await session(true);
    const store = custody("infinitary-password-probe");
    const root = Buffer.alloc(32, 7);
    expect(await store.write("root", root)).toBe("stored");
    const keyring = secretService(env);
    keyring.lock();
    expect(keyring.locked()).toBe("(<true>,)");
    expect(await store.offered()).toBe(true);
    expect(await store.open("not-the-keyring-password", false)).toBe("still-locked");
    expect(keyring.locked()).toBe("(<true>,)");
    expect(await store.read("root")).toEqual({ kind: "locked" });
    expect(await store.open(KEYRING_PASSWORD, false)).toBe("unlocked");
    expect(keyring.locked()).toBe("(<false>,)");
    expect(await store.read("root")).toEqual({ kind: "value", bytes: root });
    expect(prompters(home)).toEqual([]);
  });

  it("makes the default login keyring with a typed password where the store has none", async () => {
    const { env, home, custody } = await session(true, true);
    const store = custody("infinitary-password-probe");
    expect(await store.lacking()).toBe("no-keyring");
    expect(await store.offered()).toBe(true);
    // An unlock with no keyring to open says the store changed, and makes nothing.
    expect(await store.open("typed-on-another-computer", false)).toBe("changed");
    expect(await store.open("typed-on-another-computer", true)).toBe("unlocked");
    expect(await store.lacking()).toBe("ready");
    const keyring = secretService(env);
    expect(keyring.locked()).toBe("(<false>,)");
    const root = Buffer.alloc(32, 3);
    expect(await store.write("root", root)).toBe("stored");
    // A second create on a store that has its keyring now makes nothing.
    expect(await store.open("typed-on-another-computer", true)).toBe("changed");
    // The typed password is the new keyring's own: it opens it after a lock.
    keyring.lock();
    expect(await store.open(KEYRING_PASSWORD, false)).toBe("still-locked");
    expect(await store.open("typed-on-another-computer", false)).toBe("unlocked");
    expect(await store.read("root")).toEqual({ kind: "value", bytes: root });
    expect(filesUnder(join(home, ".local", "share", "keyrings")).length).toBeGreaterThan(0);
    expect(prompters(home)).toEqual([]);
    for (const file of filesUnder(home))
      expect(readFileSync(file).includes("typed-on-another-computer")).toBe(false);
  });

  it("refuses with no session bus, and writes nothing anywhere instead", async () => {
    expect(daemons()).toBe(true);
    const { home, custody } = await session(false);
    const store = custody("infinitary-probe");
    expect(await store.read("root")).toEqual({ kind: "unavailable" });
    expect(await store.write("root", Buffer.alloc(32, 5))).toBe("unavailable");
    expect(filesUnder(join(home, ".local", "share", "keyrings"))).toEqual([]);
    for (const file of filesUnder(home))
      expect(readFileSync(file).includes(Buffer.alloc(32, 5).toString("base64"))).toBe(false);

    const refusing = await ProtectedSecrets.open({
      dir: join(home, "owner"),
      custody: store,
      environment: () => hostEnv(),
      initialize: true,
    });
    expect(refusing.availability).toBe("unavailable");
    const project = scratchDir("secrets-secret-service-project-");
    writeFileSync(join(project, "deploy.sh"), "#!/bin/sh\nexit 0\n");
    const receipt = await new SecretRequests(refusing).inject({
      id: "deploy",
      reason: "Deploy staging",
      env: { TOKEN: "staging-deploy" },
      argv: ["/bin/sh", "deploy.sh"],
      cwd: project,
    });
    expect(receipt.state).toBe("unavailable");
  });
});
