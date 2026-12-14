import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

const outcomes = { success: 0, failure: 42, stall: 124 } as const;
const names = Object.keys(outcomes) as (keyof typeof outcomes)[];

// INF-11501: after a stalled package download, allow one fresh attempt, not an unbounded wait.
it.for(names.flatMap((first) => names.map((second) => [first, second] as const)))(
  "bounds the package command when its first outcome is %s and the next would be %s",
  ([first, second]) => {
    const marker = join(scratchDir("inf-package-attempt-"), "first-attempt");
    const result = spawnSync(
      "bash",
      [
        "scripts/package-check-attempts.sh",
        "0.5s",
        "bash",
        "-c",
        `if [[ -f "$1" ]]; then
           echo 'attempt 2'
           outcome="$3"
         else
           echo 'attempt 1'
           touch "$1"
           outcome="$2"
         fi
         case "$outcome" in
           success) exit 0 ;;
           failure) exit 42 ;;
           stall) exec sleep 2 ;;
         esac`,
        "package-attempt",
        marker,
        first,
        second,
      ],
      { encoding: "utf8", env: hostEnv(), timeout: 4000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.stdout.trim().split("\n")).toEqual(
      first === "success" ? ["attempt 1"] : ["attempt 1", "attempt 2"],
    );
    expect(result.status).toBe(first === "success" ? 0 : outcomes[second]);
  },
);

// Alpha.178's openSUSE Tumbleweed check: download.opensuse.org sent a file
// repo-oss's index named on to a mirror that answered 404, and the retry two
// seconds later met the same mirror. A zypper retry reads openSUSE's files from
// the host that serves them itself.
it("retries a failed zypper call from the host that serves openSUSE's files itself", () => {
  const root = scratchDir("inf-package-attempt-zypper-");
  const bin = join(root, "bin");
  const repos = join(root, "etc", "zypp", "repos.d");
  const service = join(root, "usr", "share", "zypp", "local", "service", "openSUSE", "repo");
  const readings = join(root, "readings");
  mkdirSync(bin);
  mkdirSync(repos, { recursive: true });
  mkdirSync(service, { recursive: true });
  // As opensuse/tumbleweed:latest ships them, and as opensuse/leap:16.0 ships
  // its openSUSE service's index and the repo-oss file the service writes from it.
  const leapOss = (host: string) =>
    `http://${host}/distribution/leap/\${releasever}/repo/oss/$basearch`;
  writeFileSync(
    join(repos, "repo-oss.repo"),
    "[repo-oss]\nname=openSUSE-Tumbleweed-Oss\nenabled=1\nautorefresh=1\nbaseurl=http://download.opensuse.org/tumbleweed/repo/oss/\n",
  );
  writeFileSync(
    join(repos, "repo-openh264.repo"),
    "[repo-openh264]\nname=Open H.264 Codec (openSUSE Tumbleweed)\nenabled=1\nautorefresh=1\nbaseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed\n",
  );
  writeFileSync(
    join(repos, "openSUSE:repo-oss.repo"),
    `[openSUSE:repo-oss]\nenabled=1\nautorefresh=1\nbaseurl=${leapOss("cdn.opensuse.org")}\ngpgkey=${leapOss("cdn.opensuse.org")}/repodata/repomd.xml.key\nservice=openSUSE\n`,
  );
  writeFileSync(
    join(service, "repoindex.xml"),
    [
      '<repoindex ttl="0"',
      '    disturl="http://cdn.opensuse.org"',
      '    distsub="leap"',
      `    distver="\${releasever}"`,
      '    debugenable="false"',
      '    sourceenable="false">',
      '<repo url="%{disturl}/distribution/leap/%{distver}/repo/oss/$basearch"',
      '    gpgkey="%{disturl}/distribution/leap/%{distver}/repo/oss/$basearch/repodata/repomd.xml.key"',
      '    alias="repo-oss"',
      '    name="%{alias} (%{distver})"',
      '    enabled="true"',
      '    autorefresh="true"/>',
      "</repoindex>",
      "",
    ].join("\n"),
  );
  // A stand-in zypper that notes the addresses each attempt reads, failing
  // the first as zypper does when a repository's metadata cannot be fetched.
  writeFileSync(
    join(bin, "zypper"),
    [
      "#!/bin/bash",
      'echo "attempt" >> "$READINGS"',
      'repos="$PACKAGE_CHECK_ROOT/etc/zypp/repos.d"',
      'grep -h "^baseurl=\\|^gpgkey=" "$repos"/*.repo | LC_ALL=C sort >> "$READINGS"',
      'grep -ho "disturl=.*" "$PACKAGE_CHECK_ROOT"/usr/share/zypp/local/service/*/repo/*.xml >> "$READINGS"',
      '[[ "$(grep -c "^attempt" "$READINGS")" -gt 1 ]] || exit 4',
    ].join("\n"),
    { mode: 0o755 },
  );
  const result = spawnSync(
    "bash",
    ["scripts/package-check-attempts.sh", "5s", "zypper", "--non-interactive", "refresh"],
    {
      encoding: "utf8",
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        READINGS: readings,
        PACKAGE_CHECK_ROOT: root,
      },
      timeout: 4000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(readFileSync(readings, "utf8").trim().split("\n")).toEqual([
    "attempt",
    `baseurl=${leapOss("cdn.opensuse.org")}`,
    "baseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed",
    "baseurl=http://download.opensuse.org/tumbleweed/repo/oss/",
    `gpgkey=${leapOss("cdn.opensuse.org")}/repodata/repomd.xml.key`,
    'disturl="http://cdn.opensuse.org"',
    "attempt",
    "baseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed",
    `baseurl=${leapOss("downloadcontent.opensuse.org")}`,
    "baseurl=http://downloadcontent.opensuse.org/tumbleweed/repo/oss/",
    `gpgkey=${leapOss("downloadcontent.opensuse.org")}/repodata/repomd.xml.key`,
    'disturl="http://downloadcontent.opensuse.org"',
  ]);
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("retrying once from downloadcontent.opensuse.org");
});

// Alpha run 188's Arch ARM64 check: pacman -U ran past its limit on a slow
// Arch Linux ARM mirror, and the retry answered "unable to lock database" at
// once, since the limit's SIGTERM ends pacman with its database lock still
// taken. A pacman retry after the limit takes the lock the ended attempt left.
it("retries a pacman call the limit ended past the database lock it left", () => {
  const root = scratchDir("inf-package-attempt-pacman-");
  const bin = join(root, "bin");
  const lock = join(root, "var", "lib", "pacman", "db.lck");
  const readings = join(root, "readings");
  mkdirSync(bin);
  mkdirSync(join(root, "var", "lib", "pacman"), { recursive: true });
  // A stand-in pacman that takes its database lock as pacman does, refusing
  // when the lock file is already there, and removes it only when it ends on
  // its own: the first attempt stalls, as on a slow mirror, until the limit
  // ends it.
  writeFileSync(
    join(bin, "pacman"),
    [
      "#!/bin/bash",
      'lock="$PACKAGE_CHECK_ROOT/var/lib/pacman/db.lck"',
      'if ! (set -o noclobber; : > "$lock") 2>/dev/null; then',
      '  echo "error: failed to init transaction (unable to lock database)" >&2',
      "  exit 1",
      "fi",
      'echo "attempt" >> "$READINGS"',
      '[[ "$(grep -c "^attempt" "$READINGS")" -gt 1 ]] || exec sleep 5',
      'rm "$lock"',
    ].join("\n"),
    { mode: 0o755 },
  );
  const result = spawnSync(
    "bash",
    [
      "scripts/package-check-attempts.sh",
      "0.5s",
      "pacman",
      "-U",
      "--noconfirm",
      "/tmp/build/infinitary-bin.pkg.tar.zst",
    ],
    {
      encoding: "utf8",
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        READINGS: readings,
        PACKAGE_CHECK_ROOT: root,
      },
      timeout: 4000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.stderr).not.toContain("unable to lock database");
  expect(readFileSync(readings, "utf8").trim().split("\n")).toEqual(["attempt", "attempt"]);
  expect(result.status).toBe(0);
  expect(existsSync(lock)).toBe(false);
});

// The same check's mirror: mirror.archlinuxarm.org sent most of GitHub's
// hosted runners' requests to one mirror serving a few hundred kB/s while the
// others it lists served 10 MB/s, and pacman moves on only when a mirror
// fails. A pacman retry after the limit reads first from the listed mirror
// that downloads the extra database fastest.
it("retries a pacman call the limit ended from the fastest listed mirror", async () => {
  const database = Buffer.alloc(64 * 1024, 1);
  const servers: Server[] = [];
  const serve = async (answer: (response: ServerResponse) => void) => {
    const server = createServer((request, response) => {
      if (!request.url?.endsWith("/extra/extra.db")) {
        response.writeHead(404).end();
        return;
      }
      answer(response);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  try {
    // A mirror serving 64 KiB a second, one serving the whole database at
    // once, and a forwarder that sends every request on to the slow one.
    const slow = await serve((response) => {
      response.writeHead(200);
      let sent = 0;
      const timer = setInterval(() => {
        response.write(database.subarray(sent, sent + 8 * 1024));
        sent += 8 * 1024;
        if (sent >= database.length) {
          clearInterval(timer);
          response.end();
        }
      }, 125);
    });
    const fast = await serve((response) => response.writeHead(200).end(database));
    const forwarder = await serve((response) =>
      response.writeHead(302, { location: `${slow}/aarch64/extra/extra.db` }).end(),
    );
    const root = scratchDir("inf-package-attempt-mirror-");
    const bin = join(root, "bin");
    const readings = join(root, "readings");
    mkdirSync(bin);
    mkdirSync(join(root, "etc", "pacman.d"), { recursive: true });
    // In the shape menci/archlinuxarm ships: the forwarder, then each mirror.
    const listed = [forwarder, slow, fast].map((host) => `${host}/$arch/$repo`);
    writeFileSync(
      join(root, "etc", "pacman.d", "mirrorlist"),
      `## Geo-IP based mirror selection and load balancing\nServer = ${listed[0]}\n\n### Mirrors by country\nServer = ${listed[1]}\nServer = ${listed[2]}\n`,
    );
    // A stand-in pacman that notes the mirror it would read first, and stalls
    // on its first attempt as on a slow mirror.
    writeFileSync(
      join(bin, "pacman"),
      [
        "#!/bin/bash",
        'grep -m 1 "^Server = " "$PACKAGE_CHECK_ROOT/etc/pacman.d/mirrorlist" >> "$READINGS"',
        '[[ "$(wc -l < "$READINGS")" -gt 1 ]] || exec sleep 5',
      ].join("\n"),
      { mode: 0o755 },
    );
    const child = spawn(
      "bash",
      [
        "scripts/package-check-attempts.sh",
        "0.5s",
        "pacman",
        "-Syu",
        "--noconfirm",
        "--needed",
        "base-devel",
      ],
      {
        env: {
          ...hostEnv(),
          PATH: `${bin}:${hostEnv().PATH}`,
          READINGS: readings,
          PACKAGE_CHECK_ROOT: root,
        },
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(readFileSync(readings, "utf8").trim().split("\n")).toEqual([
      `Server = ${listed[0]}`,
      `Server = ${listed[2]}`,
    ]);
    expect(status).toBe(0);
    expect(stderr).toContain(`retrying once from ${listed[2]}`);
  } finally {
    for (const server of servers) server.closeAllConnections();
    await Promise.all(
      servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
  }
}, 15_000);
