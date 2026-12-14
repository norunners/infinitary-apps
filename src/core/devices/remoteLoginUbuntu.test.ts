import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { deviceLabel } from "@shared/devices";
import {
  LOCAL_YES_NO_RUN,
  LOCAL_YES_REFUSED,
  LOCAL_YES_WAITING,
  remoteLoginWords,
  type WorkOutcome,
} from "@shared/remoteLogin";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  addChecked,
  closeEach,
  connectionCuts,
  home,
  otherUser,
  server,
  THEIR_UID,
} from "../../../tests/helpers/remoteLoginHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SSH_SERVER_AVAILABLE } from "../../../tests/helpers/sshServer";
import { standInFirstmate, standInProgram } from "../../../tests/helpers/standInFirstmate";
import { writeInstalled } from "../helper/background";
import { BUILDS_FILE } from "../update/releaseBuilds";
import { publicTagFor } from "../update/updateChannels";
import { claimLink } from "./dial";
import { FarBuilds } from "./farBuilds";
import { JoinedHome } from "./joinedHome";
import { PublishedBuilds, publishedAssetName, standInTapFetch } from "./publishedBuilds";
import { sendBounded } from "./remoteLoginUbuntu";
import { shellWord } from "./shellWord";
import { UBUNTU_PACKAGE_BIN } from "./ubuntuPackage";

/**
 * Adding an Ubuntu computer by its address (docs/devices.md, "Adding a
 * computer by its address"), with and without systemd, over a real SSH
 * server (`tests/helpers/remoteLoginHome.ts`).
 */

// Real processes: sshd, ssh, tar, curl and openssl (Mac slowest per-case
// fastest 2.1 s, docs/test-cohorts.md "Budgets").
vi.setConfig({ testTimeout: 15_000 });

afterEach(closeEach);

// The size root's step reads is the size sent: a file that grew or shrank
// after its size was read never sends more, and says when it sent less.
describe("sending the package's bytes", () => {
  it.each([
    ["grew", 10, 10],
    ["shrank", 30, 20],
  ] as const)("sends no more than the size named when the file %s", async (_, size, sent) => {
    const path = join(scratchDir("infinitary-send-bounded-"), "infinitary.deb");
    writeFileSync(path, Buffer.alloc(20, 7));
    const file = await open(path);
    const sink = new PassThrough();
    const received: Buffer[] = [];
    sink.on("data", (chunk: Buffer) => received.push(chunk));
    try {
      expect(await sendBounded(file, size, sink, () => {})).toBe(sent);
    } finally {
      await file.close();
    }
    expect(Buffer.concat(received).length).toBe(sent);
  });
});

describe.runIf(SSH_SERVER_AVAILABLE)("adding an Ubuntu computer by its address", () => {
  /** What `loginctl` says where systemd is not PID 1, as on INF-1194's Ubuntu 24.04 container. */
  const NO_SYSTEMD = [
    "System has not been booted with systemd as init system (PID 1). Can't operate.",
    "Failed to connect to bus: Host is down",
  ];

  /**
   * An Ubuntu 24.04 computer on x64 with no Infinitary, whose account may
   * install with no password: a folder first on its search path with its
   * `uname`, `dpkg-query`, `sudo` (which runs what it is given as this user,
   * as root would), `apt-get` and `loginctl`, each writing down what it was
   * asked, and its `/etc/os-release`. Where systemd does not run, `loginctl`
   * says so and fails. The package's program is the stand-in Firstmate.
   */
  function ubuntu(record: string, linger: "on" | "no-systemd", arch = "x86_64") {
    const bin = scratchDir("infinitary-ubuntu-bin-");
    const tool = (name: string, lines: readonly string[]) =>
      writeFileSync(join(bin, name), ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
    const asked = (name: string) => shellWord(join(record, name));
    tool("uname", [
      `case "$1" in -m) echo ${shellWord(arch)};; -n) echo ubuntu-box;; *) echo Linux;; esac`,
    ]);
    tool("dpkg-query", ["exit 1"]);
    tool("sudo", [
      `printf '%s\\n' "$*" >> ${asked("sudo")}`,
      'if [ "$1 $2" = "-n true" ]; then exit 0; fi',
      'while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done',
      "shift",
      'SUDO_USER="$(id -un)"; export SUDO_USER',
      'exec "$@"',
    ]);
    tool("apt-get", [
      `printf '%s\\n' "$*" >> ${asked("apt-get")}`,
      'for f in "$@"; do deb="$f"; done',
      `cp "$deb" ${asked("installed.deb")}`,
    ]);
    tool("loginctl", [
      `printf '%s\\n' "$*" >> ${asked("loginctl")}`,
      ...(linger === "no-systemd"
        ? [...NO_SYSTEMD.map((line) => `echo ${shellWord(line)} >&2`), "exit 1"]
        : []),
    ]);
    // macOS's own sha256sum checks no list quietly, as root's install does.
    if (process.platform === "darwin")
      tool("sha256sum", [
        'if [ "$1" = -c ]; then exec shasum -a 256 -c -s; fi',
        'exec shasum -a 256 "$@"',
      ]);
    const osRelease = join(bin, "os-release");
    writeFileSync(osRelease, 'ID=ubuntu\nVERSION_ID="24.04"\n');
    return {
      bin,
      path: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
      sudo: join(bin, "sudo"),
      osRelease,
    };
  }

  /** A stand-in tap whose release at `version` publishes Ubuntu packages by chip. */
  function debRelease(deb: Buffer | { x64?: Buffer; arm64?: Buffer }, version: string): string {
    const dir = scratchDir("infinitary-ubuntu-release-");
    const tag = publicTagFor(version);
    if (!tag) throw new Error("The fixture version is not publishable.");
    mkdirSync(join(dir, tag));
    writeFileSync(join(dir, BUILDS_FILE), JSON.stringify({ schemaVersion: 1, channels: {} }));
    const byChip = Buffer.isBuffer(deb) ? { x64: deb } : deb;
    for (const chip of ["x64", "arm64"] as const) {
      const bytes = byChip[chip];
      if (!bytes) continue;
      const asset = publishedAssetName(version, { system: "linux", chip, kind: "deb" });
      if (!asset) throw new Error("The fixture version is not publishable.");
      writeFileSync(join(dir, tag, asset), bytes);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      writeFileSync(join(dir, tag, `${asset}.sha256`), `${sha256}  ${asset}\n`);
    }
    return dir;
  }

  /**
   * A fresh Ubuntu worker already joined to a home, whose system package is
   * at 0.12.0 while the home's release is 0.13.0. Its address check is not
   * answered until `confirm` answers it, after which each update goes
   * straight to the package route.
   */
  async function joinedWorker(
    label: string,
    arch: "x86_64" | "aarch64" = "x86_64",
    ask: {
      answer?: WorkOutcome;
      /** The question before the install says it was reached, then waits, at most ten seconds, for `release`. */
      hangs?: boolean;
    } = {},
  ) {
    const sshd = await server();
    const them = otherUser();
    const record = scratchDir(`infinitary-ubuntu-${label}-record-`);
    const standIn = standInProgram(
      standInFirstmate(join(record, "started"), THEIR_UID, {
        joined: "at-login",
        updated: "running",
        ...(ask.answer ? { askAnswer: ask.answer } : {}),
      }),
    );
    const askReached = join(record, "ask-reached");
    const release = join(record, "release");
    const askDone = join(record, "ask-done");
    const program = ask.hangs
      ? join(scratchDir(`infinitary-ubuntu-${label}-wrap-`), "program")
      : standIn;
    if (ask.hangs) {
      onTestFinished(() => writeFileSync(release, ""));
      writeFileSync(
        program,
        [
          "#!/bin/sh",
          'if [ "$1 $2" = "work update" ] && [ "${*#*--ask}" != "$*" ]; then',
          `  printf ran > ${shellWord(askReached)}`,
          "  i=0",
          `  while [ ! -e ${shellWord(release)} ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done`,
          `  printf done > ${shellWord(askDone)}`,
          "  exit 0",
          "fi",
          `exec ${shellWord(standIn)} "$@"`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
    }
    const there = ubuntu(record, "on", arch);
    writeFileSync(join(there.bin, "dpkg-query"), "#!/bin/sh\necho 0.12.0\n");
    const debX64 = randomBytes(64_000);
    const debArm64 = randomBytes(64_000);
    const deb = arch === "aarch64" ? debArm64 : debX64;
    const builds = new FarBuilds({
      own: () => null,
      chip: "arm64",
      published: new PublishedBuilds({
        version: "0.13.0",
        dir: scratchDir(`infinitary-ubuntu-${label}-builds-`),
        fetchImpl: standInTapFetch(debRelease({ x64: debX64, arm64: debArm64 }, "0.13.0")),
      }),
    });
    const ssh = sshd.ssh({
      remote: { ...them.env, PATH: there.path },
      programs: {
        "/etc/os-release": there.osRelease,
        [UBUNTU_PACKAGE_BIN]: program,
        [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
        [`${shellWord("sudo")} ${shellWord("-S")}`]: `${shellWord(there.sudo)} ${shellWord("-S")}`,
      },
    });
    // How many times the whole package was sent there, as this Mac's copy count says.
    let wholeSent = 0;
    // Whether the package had arrived and was installed, and the program started there, as this
    // Mac's connection there ended.
    const { connections, cuts } = connectionCuts(() =>
      JSON.stringify({
        wholeSent,
        installed: readdirSync(record).includes("installed.deb"),
        started: existsSync(join(record, "started"))
          ? readFileSync(join(record, "started"), "utf8")
          : "",
      }),
    );
    const at = await home({
      ssh,
      bundle: null,
      builds,
      connections,
      hears: (event) => {
        if (event.copy?.sent === deb.length) wholeSent++;
      },
    });
    const { link } = at.pairing.invite({ kind: "work", at: `127.0.0.1:${at.port}` });
    await at.settled();
    const grant = await claimLink(link, {
      kind: "work",
      name: "Ubuntu worker",
      user: { name: "builder", uid: THEIR_UID },
    });
    const joined = new JoinedHome(them.work, () => {});
    joined.join(grant, Date.now());
    // Its crew's work is saved there before the package is sent and installed.
    const installedWhenSaved: boolean[] = [];
    const pause = vi.fn(async () => {
      installedWhenSaved.push(readdirSync(record).includes("installed.deb"));
    });
    const options = { address: sshd.address, pause };
    const confirm = async () => {
      const check = await at.remote.update(grant.deviceId, options);
      if (!("asks" in check) || check.asks !== "confirm")
        throw new Error("Expected the address check before installing.");
      return { ...options, confirm: check.line };
    };
    const caughtUp = new Error("It runs this Mac's version now.");
    /** Brought to this Mac's version once `now` holds, as by an install by hand there. */
    const caughtUpOnce = (now: () => boolean) => () => {
      if (now()) throw caughtUp;
    };
    const refusedSince = (heard: number) =>
      at.said.slice(heard).filter((event) => event.stage === "refused");
    const named = at.pairing.list()[0] ?? { name: "Ubuntu worker" };
    return {
      askReached,
      /** Lets a hanging question go, and waits for its program there to end. */
      releaseAsk: async () => {
        writeFileSync(release, "");
        await expect.poll(() => existsSync(askDone), { timeout: 10_000 }).toBe(true);
      },
      cuts,
      wholeSent: () => wholeSent,
      sshd,
      them,
      record,
      there,
      deb,
      builds,
      at,
      grant,
      joined,
      installedWhenSaved,
      pause,
      options,
      confirm,
      caughtUp,
      caughtUpOnce,
      refusedSince,
      named,
    };
  }

  /**
   * Every folder made there is written down, root's staging one included, and
   * the account's own cache, with an earlier staged folder of its own, is
   * read before and after, so a check can show it was never touched.
   */
  function watchStaging(worker: Awaited<ReturnType<typeof joinedWorker>>) {
    const made = join(scratchDir("infinitary-ubuntu-made-"), "made");
    writeFileSync(made, "");
    writeFileSync(
      join(worker.there.bin, "mktemp"),
      `#!/bin/sh\nd="$(/usr/bin/mktemp "$@")" || exit 1\nprintf '%s\\n' "$d" >> ${shellWord(made)}\nprintf '%s\\n' "$d"\n`,
      { mode: 0o755 },
    );
    const stagingFolders = () =>
      readFileSync(made, "utf8")
        .split("\n")
        .filter((dir) => dir.includes("infinitary-stage-"));
    const stagedNow = () => stagingFolders().some((dir) => existsSync(join(dir, "infinitary.deb")));
    const cache = join(worker.them.home, ".cache");
    mkdirSync(join(cache, "firstmate-earlier"), { recursive: true });
    writeFileSync(join(cache, "firstmate-earlier", "infinitary.deb"), "another installer");
    writeFileSync(join(cache, "notes"), "kept");
    const cacheNow = () =>
      readdirSync(cache, { recursive: true, encoding: "utf8" })
        .sort()
        .map((name) =>
          name.endsWith(".deb") || name === "notes"
            ? `${name}: ${readFileSync(join(cache, name), "utf8")}`
            : name,
        );
    return {
      made,
      stagingFolders,
      stagedNow,
      cacheNow,
      cacheBefore: cacheNow(),
      forget: () => writeFileSync(made, ""),
    };
  }

  /** sudo's prompt as the real one writes it from `-p`, with `%%` as `%`. */
  const SUDO_PROMPT = `printf '%s' "$(printf '%s' "$3" | sed 's/%%/%/g')" >&2`;

  it("updates an already joined Ubuntu worker in place after checking its address and identity", async () => {
    const worker = await joinedWorker("update");
    const { sshd, them, record, deb, at, grant, joined, installedWhenSaved, pause, options, cuts } =
      worker;
    const { confirm, caughtUp, wholeSent } = worker;
    // One brought to this Mac's version meanwhile is asked nothing and refused nothing.
    const stillNeeded = () => {
      throw caughtUp;
    };
    await expect(at.remote.update(grant.deviceId, { ...options, stillNeeded })).rejects.toBe(
      caughtUp,
    );
    const confirmed = await confirm();
    expect(pause).not.toHaveBeenCalled();
    expect(readdirSync(record)).toEqual([]);
    joined.join({ ...grant, deviceId: "other-worker" }, Date.now());
    const heard = at.said.length;
    await expect(at.remote.update(grant.deviceId, { ...confirmed, stillNeeded })).rejects.toBe(
      caughtUp,
    );
    expect(at.said.slice(heard).filter((event) => event.stage === "refused")).toEqual([]);
    await expect(at.remote.update(grant.deviceId, confirmed)).rejects.toMatchObject({
      refusal: "another-computer",
    });
    expect(pause).not.toHaveBeenCalled();
    expect(readdirSync(record)).not.toContain("installed.deb");
    joined.join(grant, Date.now());
    writeInstalled(them.work, { app: join(them.work, "Infinitary.AppImage"), service: null });
    await expect(at.remote.update(grant.deviceId, confirmed)).rejects.toMatchObject({
      lines: expect.arrayContaining([expect.stringContaining("does not reach the Ubuntu package")]),
    });
    expect(readdirSync(record)).not.toContain("installed.deb");
    writeInstalled(them.work, { app: null, service: null });
    const sentBefore = wholeSent();
    expect(await at.remote.update(grant.deviceId, confirmed)).toMatchObject({ id: grant.deviceId });
    expect(installedWhenSaved).toEqual([false]);
    // The save there is asked again over the connection while the package moves, so it ends only
    // once the package arrived; the package replaces the program the controller there runs from,
    // so it ends before the install.
    const atCut = JSON.parse(cuts.at(-1) ?? "{}") as {
      wholeSent?: number;
      installed?: boolean;
      started?: string;
    };
    expect(atCut.wholeSent).toBe(sentBefore + 1);
    expect(atCut.installed).toBe(false);
    expect(atCut.started ?? "").not.toContain("work update --from-home");
    expect(readFileSync(join(record, "installed.deb"))).toEqual(deb);
    expect(readFileSync(join(record, "started"), "utf8")).toContain("work update --from-home");
    expect(joined.read()?.grant).toEqual(grant);
    expect(at.pairing.list()).toEqual([expect.objectContaining({ id: grant.deviceId })]);
    expect(at.pairing.list()[0]?.remoteLogin).toBeUndefined();
    expect(at.pairing.list()[0]?.packageUpdateAt).toBe(sshd.address);
  });

  // A yes on that computer (docs/managed-policy.md, "A yes on this computer";
  // INF-10846's approved plan: another device drives no update there until the
  // person there says yes): the home asks before it saves or installs anything,
  // and says why it stopped.
  it.each([
    [LOCAL_YES_WAITING, "waiting"],
    [LOCAL_YES_REFUSED, "refused"],
    [LOCAL_YES_NO_RUN, "no-run"],
  ] as const)(
    "installs nothing on an Ubuntu worker whose person has not allowed the update (%s)",
    async (reason, state) => {
      const worker = await joinedWorker(`yes-${state}`, "x86_64", {
        answer: { firstmate: "refused", reason },
      });
      const { at, grant, record, pause } = worker;
      const confirmed = await worker.confirm();
      const heard = at.said.length;
      const refused = await at.remote
        .update(grant.deviceId, confirmed)
        .catch((error: unknown) => error);
      const said = remoteLoginWords.localYes(deviceLabel(worker.named), state);
      expect(refused).toMatchObject({ refusal: "failed", lines: said });
      expect(worker.refusedSince(heard).map((event) => event.text)).toEqual(said);
      expect(readFileSync(join(record, "started.asked"), "utf8")).toContain(
        `work update --from-home --home`,
      );
      expect(pause).not.toHaveBeenCalled();
      expect(readdirSync(record)).not.toContain("installed.deb");
      expect(existsSync(join(record, "started"))).toBe(false);
    },
  );

  // A question that was never answered is no yes: a connection lost while it
  // is asked installs nothing (INF-10846's approved plan).
  it("installs nothing on an Ubuntu worker when the connection is lost while its person is asked", async () => {
    const worker = await joinedWorker("yes-lost", "x86_64", { hangs: true });
    const { at, grant, record, pause, sshd } = worker;
    const confirmed = await worker.confirm();
    const updating = at.remote.update(grant.deviceId, confirmed).catch((error: unknown) => error);
    await expect.poll(() => existsSync(worker.askReached), { timeout: 10_000 }).toBe(true);
    sshd.drop();
    expect(await updating).toMatchObject({ refusal: "out-of-reach" });
    expect(pause).not.toHaveBeenCalled();
    expect(readdirSync(record)).not.toContain("installed.deb");
    expect(existsSync(join(record, "started"))).toBe(false);
    await worker.releaseAsk();
  });

  it("sends nothing to a joined Ubuntu worker brought to this Mac's version while its package was looked up or before it arrived whole", async () => {
    const worker = await joinedWorker("caught-up-early");
    const { at, grant, record, there, caughtUp, caughtUpOnce, refusedSince } = worker;
    const confirmed = await worker.confirm();
    const staging = watchStaging(worker);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => warned.mockRestore());
    const sinceThisPause = (paused: number) => () => worker.pause.mock.calls.length > paused;
    const sendingSince = (heard: number) =>
      at.said.slice(heard).filter((event) => event.copy?.state === "sending");
    // Brought there after its pause, while its package was looked up: the
    // lookup's own refusal is not said.
    const lookup = vi.spyOn(worker.builds, "for").mockResolvedValueOnce({ refusal: "no-build" });
    let heardNow = at.said.length;
    const afterPause = caughtUpOnce(sinceThisPause(worker.pause.mock.calls.length));
    await expect(
      at.remote.update(grant.deviceId, { ...confirmed, stillNeeded: afterPause }),
    ).rejects.toBe(caughtUp);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(refusedSince(heardNow)).toEqual([]);
    // Brought there while its package was looked up: nothing is sent.
    heardNow = at.said.length;
    const lookedUp = caughtUpOnce(sinceThisPause(worker.pause.mock.calls.length));
    await expect(
      at.remote.update(grant.deviceId, { ...confirmed, stillNeeded: lookedUp }),
    ).rejects.toBe(caughtUp);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(sendingSince(heardNow)).toEqual([]);
    expect(staging.stagingFolders()).toEqual([]);
    // Brought there while sudo let root's step run: nothing is sent, and root's
    // step removes its empty folder.
    heardNow = at.said.length;
    await expect(
      at.remote.update(grant.deviceId, {
        ...confirmed,
        stillNeeded: caughtUpOnce(() => staging.stagingFolders().length > 0),
      }),
    ).rejects.toBe(caughtUp);
    expect(sendingSince(heardNow)).toEqual([]);
    await expect.poll(() => staging.stagingFolders().filter((dir) => existsSync(dir))).toEqual([]);
    staging.forget();
    // Brought there while its package did not arrive whole: nothing was
    // installed, so the failure is not said.
    const headFailed = join(record, "head-failed");
    writeFileSync(
      join(there.bin, "head"),
      `#!/bin/sh\nif [ "$1" = -c ]; then touch ${shellWord(headFailed)}; exit 1; fi\nexec /usr/bin/head "$@"\n`,
      { mode: 0o755 },
    );
    heardNow = at.said.length;
    await expect(
      at.remote.update(grant.deviceId, {
        ...confirmed,
        stillNeeded: caughtUpOnce(() => existsSync(headFailed)),
      }),
    ).rejects.toBe(caughtUp);
    expect(refusedSince(heardNow)).toEqual([]);
    expect(readdirSync(record)).not.toContain("installed.deb");
    expect(staging.cacheNow()).toEqual(staging.cacheBefore);
    expect(warned).not.toHaveBeenCalled();
    expect(worker.installedWhenSaved).toEqual([false, false, false, false]);
  });

  it("installs nothing on a joined Ubuntu worker brought to this Mac's version once its package arrived, and logs a staging folder root could not remove", async () => {
    const worker = await joinedWorker("caught-up-staged");
    const { at, grant, record, there, caughtUp, caughtUpOnce } = worker;
    const confirmed = await worker.confirm();
    const staging = watchStaging(worker);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => warned.mockRestore());
    // Brought there once its package arrived: it installs nothing, its end
    // waits for no cleanup, and root's step removes its staging folder after.
    const held = join(record, "rm-held");
    const release = join(record, "rm-release");
    writeFileSync(
      join(there.bin, "rm"),
      `#!/bin/sh\ntouch ${shellWord(held)}\nn=0\nwhile [ ! -e ${shellWord(release)} ] && [ "$n" -lt 200 ]; do sleep 0.05; n=$((n + 1)); done\nexec /bin/rm "$@"\n`,
      { mode: 0o755 },
    );
    // A failed check below still lets the held cleanup go.
    onTestFinished(() => writeFileSync(release, ""));
    await expect(
      at.remote.update(grant.deviceId, {
        ...confirmed,
        stillNeeded: caughtUpOnce(staging.stagedNow),
      }),
    ).rejects.toBe(caughtUp);
    expect(readdirSync(record)).not.toContain("installed.deb");
    expect(existsSync(release)).toBe(false);
    await expect.poll(() => existsSync(held)).toBe(true);
    expect(staging.stagedNow()).toBe(true);
    writeFileSync(release, "");
    await expect.poll(() => staging.stagingFolders().filter((dir) => existsSync(dir))).toEqual([]);
    expect(staging.cacheNow()).toEqual(staging.cacheBefore);
    rmSync(join(there.bin, "rm"));
    rmSync(held);
    rmSync(release);
    staging.forget();
    // A staging folder root's step could not remove is logged, after the update let go.
    writeFileSync(join(there.bin, "rm"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    // The folder left behind is removed here, even after a failed check below.
    onTestFinished(() => {
      for (const dir of staging.stagingFolders()) rmSync(dir, { recursive: true, force: true });
    });
    await expect(
      at.remote.update(grant.deviceId, {
        ...confirmed,
        stillNeeded: caughtUpOnce(staging.stagedNow),
      }),
    ).rejects.toBe(caughtUp);
    const couldNot = `[devices] could not confirm the package sent to ${deviceLabel(worker.named)} was removed.`;
    await expect.poll(() => warned.mock.calls.map((call) => String(call[0]))).toEqual([couldNot]);
    expect(staging.cacheNow()).toEqual(staging.cacheBefore);
    expect(worker.installedWhenSaved).toEqual([false, false]);
  });

  it("neither says nor asks again for a wrong password once a joined Ubuntu worker runs this Mac's version, and installs with one taken at sudo's first prompt", async () => {
    const worker = await joinedWorker("password");
    const { at, grant, record, there, deb, caughtUp, caughtUpOnce, refusedSince } = worker;
    const confirmed = await worker.confirm();
    const staging = watchStaging(worker);
    // Brought there once sudo refused its password: nothing was sent or
    // installed, so no wrong password is said or asked again. sudo asks again
    // on its input, as the real one does, here in another language, and is
    // given nothing more.
    const rejected = join(record, "sudo-rejected");
    writeFileSync(
      there.sudo,
      [
        "#!/bin/sh",
        'if [ "$1 $2" = "-n true" ]; then echo "sudo: a password is required" >&2; exit 1; fi',
        "n=0",
        `while [ "$n" -lt 3 ]; do ${SUDO_PROMPT}; IFS= read -r _ || break; printf 'tried\\n' >> ${shellWord(rejected)}; echo "Désolé, essayez de nouveau." >&2; n=$((n + 1)); done`,
        'echo "sudo: $n saisies de mots de passe incorrectes" >&2',
        "exit 1",
        "",
      ].join("\n"),
    );
    const question = await at.remote.update(grant.deviceId, {
      ...confirmed,
      stillNeeded: caughtUpOnce(() => existsSync(rejected)),
    });
    expect(question).toMatchObject({ asks: "password", for: "update" });
    const heardNow = at.said.length;
    await expect(
      at.remote.update(grant.deviceId, {
        ...confirmed,
        password: "not-the-password",
        stillNeeded: caughtUpOnce(() => existsSync(rejected)),
      }),
    ).rejects.toBe(caughtUp);
    expect(readFileSync(rejected, "utf8")).toBe("tried\n");
    expect(refusedSince(heardNow)).toEqual([]);
    expect(staging.stagingFolders()).toEqual([]);
    expect(staging.cacheNow()).toEqual(staging.cacheBefore);
    // A password sudo takes at its first prompt, with SSH's own notes beside
    // it, installs: one prompt is never read as sudo asking again.
    const typed = join(record, "typed");
    writeFileSync(
      there.sudo,
      [
        "#!/bin/sh",
        'if [ "$1 $2" = "-n true" ]; then echo "sudo: a password is required" >&2; exit 1; fi',
        SUDO_PROMPT,
        `IFS= read -r p; printf '%s\\n' "$p" >> ${shellWord(typed)}`,
        'while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done',
        "shift",
        'SUDO_USER="$(id -un)"; export SUDO_USER',
        'exec "$@"',
        "",
      ].join("\n"),
    );
    expect(
      await at.remote.update(grant.deviceId, { ...confirmed, password: "the-password" }),
    ).toMatchObject({ id: grant.deviceId });
    expect(readFileSync(typed, "utf8")).toBe("the-password\n");
    expect(readFileSync(join(record, "installed.deb"))).toEqual(deb);
    expect(worker.installedWhenSaved).toEqual([false, false]);
  });

  it("says what the installer answered on a joined Ubuntu worker brought to this Mac's version once it ran, and that its work stops at logout", async () => {
    const worker = await joinedWorker("installer-ran");
    const { at, grant, record, there, caughtUp, caughtUpOnce, refusedSince } = worker;
    const confirmed = await worker.confirm();
    // Brought there once its installer ran: what the installer answered is said.
    const aptGet = readFileSync(join(there.bin, "apt-get"));
    writeFileSync(
      join(there.bin, "apt-get"),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shellWord(join(record, "apt-get"))}\nexit 1\n`,
    );
    const installerRan = caughtUpOnce(() => existsSync(join(record, "apt-get")));
    let heardNow = at.said.length;
    const failed = await at.remote
      .update(grant.deviceId, { ...confirmed, stillNeeded: installerRan })
      .catch((error: unknown) => error);
    expect(failed).toMatchObject({ refusal: "failed", lines: expect.any(Array) });
    const failedLines = (failed as { lines: string[] }).lines;
    expect(refusedSince(heardNow).map((event) => event.text)).toEqual(failedLines);
    writeFileSync(join(there.bin, "apt-get"), aptGet);
    rmSync(join(record, "apt-get"));
    // Brought there once its install could not keep its work running after
    // logout: that is still said, with nothing restarted there.
    writeFileSync(join(there.bin, "loginctl"), "#!/bin/sh\nexit 1\n");
    heardNow = at.said.length;
    const installed = caughtUpOnce(() => existsSync(join(record, "installed.deb")));
    await expect(
      at.remote.update(grant.deviceId, { ...confirmed, stillNeeded: installed }),
    ).rejects.toBe(caughtUp);
    expect(at.said.slice(heardNow).map((event) => event.text)).toEqual(
      expect.arrayContaining(remoteLoginWords.afterLogout(worker.named, "builder")),
    );
    expect(existsSync(join(record, "started"))).toBe(false);
    expect(worker.installedWhenSaved).toEqual([false, false]);
  });

  it("gives the send and the install each the time limit", { timeout: 40_000 }, async () => {
    const sshd = await server();
    const them = otherUser();
    const record = scratchDir("infinitary-ubuntu-limits-record-");
    const program = standInProgram(standInFirstmate(join(record, "started"), THEIR_UID));
    const there = ubuntu(record, "on");
    writeFileSync(join(there.bin, "dpkg-query"), "#!/bin/sh\necho 0.12.0\n");
    // Root's receive of the package, and the installer, each take as long as their file says.
    const sendFor = join(record, "send-seconds");
    const installFor = join(record, "install-seconds");
    writeFileSync(
      join(there.bin, "head"),
      `#!/bin/sh\nif [ "$1" = -c ]; then sleep "$(cat ${shellWord(sendFor)})"; fi\nexec /usr/bin/head "$@"\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(there.bin, "apt-get"),
      `#!/bin/sh\nsleep "$(cat ${shellWord(installFor)})"\nprintf ran > ${shellWord(join(record, "apt-ran"))}\n`,
      { mode: 0o755 },
    );
    const deb = randomBytes(64_000);
    const builds = new FarBuilds({
      own: () => null,
      chip: "arm64",
      published: new PublishedBuilds({
        version: "0.13.0",
        dir: scratchDir("infinitary-ubuntu-limits-builds-"),
        fetchImpl: standInTapFetch(debRelease(deb, "0.13.0")),
      }),
    });
    const ssh = sshd.ssh({
      remote: { ...them.env, PATH: there.path },
      programs: {
        "/etc/os-release": there.osRelease,
        [UBUNTU_PACKAGE_BIN]: program,
        [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
      },
    });
    const at = await home({ ssh, bundle: null, builds, sendTimeoutMs: 3_000 });
    const { link } = at.pairing.invite({ kind: "work", at: `127.0.0.1:${at.port}` });
    await at.settled();
    const grant = await claimLink(link, {
      kind: "work",
      name: "Ubuntu worker",
      user: { name: "builder", uid: THEIR_UID },
    });
    new JoinedHome(them.work, () => {}).join(grant, Date.now());
    const options = { address: sshd.address, pause: async () => {} };
    const check = await at.remote.update(grant.deviceId, options);
    if (!("asks" in check) || check.asks !== "confirm")
      throw new Error("Expected the address check before installing.");
    const confirmed = { ...options, confirm: check.line };
    // A send past the limit stops before the installer starts: nothing may have changed there.
    writeFileSync(sendFor, "4");
    writeFileSync(installFor, "0");
    const stopped = await at.remote
      .update(grant.deviceId, confirmed)
      .catch((error: unknown) => error);
    expect(stopped).toMatchObject({ lines: expect.any(Array) });
    expect(stopped).not.toMatchObject({ uncertain: true });
    expect(existsSync(join(record, "apt-ran"))).toBe(false);
    // A send and an install each within the limit, together past it, finish.
    writeFileSync(sendFor, "2");
    writeFileSync(installFor, "2");
    expect(await at.remote.update(grant.deviceId, confirmed)).toMatchObject({ id: grant.deviceId });
    expect(existsSync(join(record, "apt-ran"))).toBe(true);
  });

  it("says an update whose installer ran past the time limit may already have installed it, never that nothing changed", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = scratchDir("infinitary-ubuntu-slow-record-");
    const program = standInProgram(standInFirstmate(join(record, "started"), THEIR_UID));
    const there = ubuntu(record, "on");
    writeFileSync(join(there.bin, "dpkg-query"), "#!/bin/sh\necho 0.12.0\n");
    // The installer outlasts the time limit there.
    writeFileSync(join(there.bin, "apt-get"), "#!/bin/sh\nsleep 4\n", { mode: 0o755 });
    const deb = randomBytes(64_000);
    const builds = new FarBuilds({
      own: () => null,
      chip: "arm64",
      published: new PublishedBuilds({
        version: "0.13.0",
        dir: scratchDir("infinitary-ubuntu-slow-builds-"),
        fetchImpl: standInTapFetch(debRelease(deb, "0.13.0")),
      }),
    });
    const ssh = sshd.ssh({
      remote: { ...them.env, PATH: there.path },
      programs: {
        "/etc/os-release": there.osRelease,
        [UBUNTU_PACKAGE_BIN]: program,
        [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
      },
    });
    const at = await home({ ssh, bundle: null, builds, sendTimeoutMs: 1_500 });
    const { link } = at.pairing.invite({ kind: "work", at: `127.0.0.1:${at.port}` });
    await at.settled();
    const grant = await claimLink(link, {
      kind: "work",
      name: "Ubuntu worker",
      user: { name: "builder", uid: THEIR_UID },
    });
    new JoinedHome(them.work, () => {}).join(grant, Date.now());
    const options = { address: sshd.address, pause: async () => {} };
    const check = await at.remote.update(grant.deviceId, options);
    if (!("asks" in check) || check.asks !== "confirm")
      throw new Error("Expected the address check before installing.");
    const [worker] = at.pairing.list();
    if (!worker) throw new Error("Expected the worker on the list.");
    await expect(
      at.remote.update(grant.deviceId, { ...options, confirm: check.line }),
    ).rejects.toMatchObject({
      refusal: "failed",
      uncertain: true,
      lines: remoteLoginWords.uncertain(deviceLabel(worker)),
    });
  });

  // The connection drops while the installer runs, before it says it installed, while root
  // still holds its folders; or while the work starts again after a confirmed install, once
  // root has removed them.
  it.each([
    ["while its installer runs, and logs root's removal as unconfirmed", "apt-get", 1],
    [
      "while it starts again after a confirmed install, and logs nothing of root's removal",
      "work-update",
      0,
    ],
  ] as const)(
    "says an update whose connection was lost %s may already have updated it",
    async (_, during, unconfirmed) => {
      const sshd = await server();
      const them = otherUser();
      const record = scratchDir("infinitary-ubuntu-lost-record-");
      const started = standInProgram(standInFirstmate(join(record, "started"), THEIR_UID));
      const there = ubuntu(record, "on");
      writeFileSync(join(there.bin, "dpkg-query"), "#!/bin/sh\necho 0.12.0\n");
      // Root's folders are made under this test's own scratch folder, not the system's.
      const folders = scratchDir("infinitary-ubuntu-lost-folders-");
      writeFileSync(
        join(there.bin, "mktemp"),
        `#!/bin/sh\nfor last in "$@"; do :; done\nexec /usr/bin/mktemp -d ${shellWord(folders)}/"$(basename "$last")"\n`,
        { mode: 0o755 },
      );
      // What runs when the connection drops says so, then waits, at most ten seconds, to be let go.
      const reached = join(record, "reached");
      const release = join(record, "release");
      onTestFinished(() => writeFileSync(release, ""));
      const waits = [
        `printf ran > ${shellWord(reached)}`,
        "i=0",
        `while [ ! -e ${shellWord(release)} ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done`,
      ];
      if (during === "apt-get")
        writeFileSync(join(there.bin, "apt-get"), ["#!/bin/sh", ...waits, ""].join("\n"), {
          mode: 0o755,
        });
      const program = join(record, "program");
      writeFileSync(
        program,
        [
          "#!/bin/sh",
          ...(during === "work-update"
            ? // The update's own start, after its install; its question before the install answers at once.
              [
                'if [ "$1 $2" = "work update" ] && [ "${*#*--ask}" = "$*" ]; then',
                ...waits,
                "  exit 0",
                "fi",
              ]
            : []),
          `exec ${shellWord(started)} "$@"`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      const deb = randomBytes(64_000);
      const builds = new FarBuilds({
        own: () => null,
        chip: "arm64",
        published: new PublishedBuilds({
          version: "0.13.0",
          dir: scratchDir("infinitary-ubuntu-lost-builds-"),
          fetchImpl: standInTapFetch(debRelease(deb, "0.13.0")),
        }),
      });
      const ssh = sshd.ssh({
        remote: { ...them.env, PATH: there.path },
        programs: {
          "/etc/os-release": there.osRelease,
          [UBUNTU_PACKAGE_BIN]: shellWord(program),
          [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
        },
      });
      const at = await home({ ssh, bundle: null, builds });
      const { link } = at.pairing.invite({ kind: "work", at: `127.0.0.1:${at.port}` });
      await at.settled();
      const grant = await claimLink(link, {
        kind: "work",
        name: "Ubuntu worker",
        user: { name: "builder", uid: THEIR_UID },
      });
      new JoinedHome(them.work, () => {}).join(grant, Date.now());
      const options = { address: sshd.address, pause: async () => {} };
      const check = await at.remote.update(grant.deviceId, options);
      if (!("asks" in check) || check.asks !== "confirm")
        throw new Error("Expected the address check before installing.");
      const [worker] = at.pairing.list();
      if (!worker) throw new Error("Expected the worker on the list.");
      const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
      onTestFinished(() => warned.mockRestore());
      const updating = at.remote
        .update(grant.deviceId, { ...options, confirm: check.line })
        .catch((error: unknown) => error);
      await expect.poll(() => existsSync(reached), { timeout: 10_000 }).toBe(true);
      // Root's folders while it installs; both gone once it is done.
      expect(readdirSync(folders).map((name) => name.replace(/-[^-]+$/, ""))).toEqual(
        during === "apt-get" ? ["infinitary-install", "infinitary-stage"] : [],
      );
      sshd.drop();
      expect(await updating).toMatchObject({
        refusal: "failed",
        uncertain: true,
        lines: remoteLoginWords.uncertain(deviceLabel(worker)),
      });
      writeFileSync(release, "");
      const said = `[devices] could not confirm the package sent to ${deviceLabel(worker)} was removed.`;
      if (unconfirmed) await vi.waitFor(() => expect(warned).toHaveBeenCalledWith(said));
      expect(warned).toHaveBeenCalledTimes(unconfirmed);
    },
  );

  // INF-1240, from INF-1194's live run: on Ubuntu 24.04 with no systemd running, apt had
  // installed the package when linger failed, and the add said nothing changed there.
  it.each(["on", "no-systemd"] as const)(
    "installs the package, joins and updates with linger %s, naming the one sudo line only where linger could not be turned on",
    async (linger) => {
      const sshd = await server();
      const them = otherUser();
      const record = scratchDir("infinitary-ubuntu-record-");
      const program = standInProgram(standInFirstmate(join(record, "started"), THEIR_UID));
      const there = ubuntu(record, linger);
      const deb = randomBytes(64_000);
      const builds = new FarBuilds({
        own: () => null,
        chip: "arm64",
        published: new PublishedBuilds({
          version: "0.13.0",
          dir: join(scratchDir("infinitary-ubuntu-home-builds-"), "builds"),
          fetchImpl: standInTapFetch(debRelease(deb, "0.13.0")),
        }),
      });
      const ssh = sshd.ssh({
        remote: { ...them.env, PATH: there.path },
        programs: {
          "/etc/os-release": there.osRelease,
          [UBUNTU_PACKAGE_BIN]: program,
          // Root's step names sudo first, so the stand-in runs it on any shell, never the real one.
          [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
        },
      });
      const at = await home({ ssh, bundle: null, builds });
      // The account's cache, if it has one, is left as it was.
      const cache = join(them.home, ".cache");
      const cacheNow = () =>
        existsSync(cache)
          ? readdirSync(cache, { recursive: true, encoding: "utf8" })
              .sort()
              .map((name) =>
                statSync(join(cache, name)).isDirectory()
                  ? `${name}/`
                  : `${name}: ${readFileSync(join(cache, name), "utf8")}`,
              )
          : null;
      const cacheBefore = cacheNow();

      const device = await addChecked(at.remote, sshd.address);

      expect(device).toMatchObject({ kind: "work", remoteLogin: sshd.address });
      expect(at.pairing.list()).toEqual([expect.objectContaining({ id: device.id })]);
      // apt installed the package the release published, and nothing of it is left in the account's cache.
      expect(readFileSync(join(record, "installed.deb"))).toEqual(deb);
      expect(cacheNow()).toEqual(cacheBefore);
      expect(readFileSync(join(record, "loginctl"), "utf8")).toContain("enable-linger");
      // The package's own program joined on the captain's yes here, asking nothing there,
      // and starts at the next login there.
      expect(readFileSync(join(record, "started"), "utf8")).toMatch(
        /^started: work join --from-home --agreed$/m,
      );
      const sudoLine =
        linger === "on" ? [] : remoteLoginWords.afterLogout(device, device.user ?? "");
      const lastSaid = (first: string) =>
        at.said
          .slice(at.said.findIndex((event) => event.text === first))
          .map((event) => [event.stage, event.tone, event.text]);
      expect(lastSaid(remoteLoginWords.atLogin(device))).toEqual([
        ["done", "info", remoteLoginWords.atLogin(device)],
        ...sudoLine.map((line) => ["done", "warn", line]),
      ]);
      at.said.splice(0);

      // An update installs the package again, and says the same of linger.
      await at.remote.update(device.id);
      expect(readFileSync(join(record, "apt-get"), "utf8").trim().split("\n")).toHaveLength(2);
      expect(cacheNow()).toEqual(cacheBefore);
      expect(lastSaid(remoteLoginWords.updated(device, "running"))).toEqual([
        ["done", "info", remoteLoginWords.updated(device, "running")],
        ...sudoLine.map((line) => ["done", "warn", line]),
      ]);
    },
  );

  // INF-9050 part 3 (arm64-devices): adding and updating Ubuntu over SSH picks the computer's chip.
  it.each([
    { arch: "x86_64" as const, chip: "x64" as const },
    { arch: "aarch64" as const, chip: "arm64" as const },
  ])(
    "picks the $chip Ubuntu package when adding and updating Linux $arch over SSH",
    async ({ arch, chip }) => {
      const sshd = await server();
      const them = otherUser();
      const record = scratchDir(`infinitary-ubuntu-${chip}-record-`);
      const program = standInProgram(standInFirstmate(join(record, "started"), THEIR_UID));
      const there = ubuntu(record, "on", arch);
      const debX64 = Buffer.from("x64-ubuntu-deb-payload".repeat(3000));
      const debArm64 = Buffer.from("arm64-ubuntu-deb-payload".repeat(3000));
      const expected = chip === "arm64" ? debArm64 : debX64;
      const builds = new FarBuilds({
        own: () => null,
        chip: "arm64",
        published: new PublishedBuilds({
          version: "0.13.0",
          dir: join(scratchDir(`infinitary-ubuntu-${chip}-builds-`), "builds"),
          fetchImpl: standInTapFetch(debRelease({ x64: debX64, arm64: debArm64 }, "0.13.0")),
        }),
      });
      const ssh = sshd.ssh({
        remote: { ...them.env, PATH: there.path },
        programs: {
          "/etc/os-release": there.osRelease,
          [UBUNTU_PACKAGE_BIN]: program,
          [`${shellWord("sudo")} ${shellWord("-n")}`]: `${shellWord(there.sudo)} ${shellWord("-n")}`,
        },
      });
      const at = await home({ ssh, bundle: null, builds });
      const device = await addChecked(at.remote, sshd.address);
      expect(readFileSync(join(record, "installed.deb"))).toEqual(expected);

      // Remove the add's file so the update assertion reads what the update installed.
      rmSync(join(record, "installed.deb"));
      at.pairing.noteSystem(device.id, { system: "linux", chip });
      await at.remote.update(device.id);
      expect(readFileSync(join(record, "installed.deb"))).toEqual(expected);
    },
  );

  it("updates a joined arm64 Ubuntu worker over its one-time package address with the arm64 deb", async () => {
    const { at, grant, record, deb, confirm } = await joinedWorker("arm64-onetime", "aarch64");
    const confirmed = await confirm();
    await at.remote.update(grant.deviceId, confirmed);
    expect(readFileSync(join(record, "installed.deb"))).toEqual(deb);
  });
});
