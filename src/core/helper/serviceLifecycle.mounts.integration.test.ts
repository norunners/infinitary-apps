import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { execWords } from "../../../tests/helpers/unitExecStart";
import { shellWord } from "../devices/shellWord";
import { agentUnit } from "./serviceLifecycle";

// #775: a Linux unit's run is an AppImage whose FUSE server systemd ends with the run's group, before
// it took its mount down; after every end the unit lets go of the mounts nothing serves.
describe("what a Linux unit does once its run has ended", () => {
  const uid = process.getuid?.() ?? 1000;
  const app = "infinitary-0.8.19-alpha.180-linux-arm64.AppImage";
  const dead = "/tmp/.mount_infiniKq3Lb2";
  const live = "/tmp/.mount_infiniZ0pW7d";
  const theirs = "/tmp/.mount_infiniR8sTn1";
  const sshfs = "/home/lab/far";
  // /proc/self/mounts as a Linux computer lists it: this user's dead and live AppImage mounts,
  // another user's whose number starts with this one's, and another FUSE file system nothing serves.
  const mounts = [
    "proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0",
    `tmpfs /run/user/${uid} tmpfs rw,nosuid,nodev,relatime,size=400712k,nr_inodes=100178,mode=700,uid=${uid},gid=${uid} 0 0`,
    `${app} ${dead} fuse.${app} ro,nosuid,nodev,relatime,user_id=${uid},group_id=${uid} 0 0`,
    `${app} ${live} fuse.${app} ro,nosuid,nodev,relatime,user_id=${uid},group_id=${uid} 0 0`,
    `${app} ${theirs} fuse.${app} ro,nosuid,nodev,relatime,user_id=${uid}1,group_id=${uid}1 0 0`,
    `lab@far:/srv ${sshfs} fuse.sshfs rw,nosuid,nodev,relatime,user_id=${uid},group_id=${uid} 0 0`,
    "",
  ].join("\n");

  /**
   * Runs the unit's `ExecStopPost=` as systemd would, with `cat` reading `mounts` for
   * /proc/self/mounts, `ls` answering for a mount nothing serves as Linux does, and each
   * `fusermount` named in `unmounts` writing down what it was asked.
   */
  function afterEnd(unmounts: readonly ("fusermount" | "fusermount3")[]) {
    const unit = agentUnit({
      title: "t",
      description: "d",
      launcher: { executable: `/home/lab/${app}`, args: [] },
      command: ["run"],
      keepAlive: { afterFailure: {} },
      env: {},
    });
    const dir = scratchDir("infinitary-left-mounts-");
    const bin = join(dir, "bin");
    const record = join(dir, "record");
    mkdirSync(bin);
    writeFileSync(join(dir, "mounts"), mounts);
    writeFileSync(record, "");
    const tool = (name: string, lines: readonly string[]) => {
      writeFileSync(join(bin, name), ["#!/bin/sh", ...lines, ""].join("\n"));
      chmodSync(join(bin, name), 0o755);
    };
    tool("cat", [
      `[ "$1" = /proc/self/mounts ] && exec /bin/cat ${shellWord(join(dir, "mounts"))}`,
      'exec /bin/cat "$@"',
    ]);
    tool("ls", [
      `case "$2" in ${[dead, theirs, sshfs].map(shellWord).join("|")})`,
      `  echo "ls: cannot access '$2': Transport endpoint is not connected" >&2; exit 2;;`,
      "esac",
    ]);
    for (const name of ["fusermount", "fusermount3"] as const)
      tool(
        name,
        unmounts.includes(name)
          ? [`echo "${name} $*" >> ${shellWord(record)}`]
          : [`echo "${name}: not found" >&2`, "exit 127"],
      );
    tool("rmdir", [`echo "rmdir $*" >> ${shellWord(record)}`]);
    const line = /^ExecStopPost=(.*)$/m.exec(unit)?.[1] ?? "";
    const [script = ""] = execWords(unit, "ExecStopPost");
    execFileSync("/bin/sh", ["-c", script], {
      env: { PATH: `${bin}:/usr/bin:/bin` },
    });
    return { line, said: readFileSync(record, "utf8").trim().split("\n") };
  }

  it("takes down only this user's AppImage mounts nothing serves, and removes their folders", () => {
    const { line, said } = afterEnd(["fusermount", "fusermount3"]);
    // Its own failure leaves the unit's end as it was, so a clean stop stays clean.
    expect(line.startsWith("-/bin/sh -c ")).toBe(true);
    expect(said).toEqual([`fusermount -uz -- ${dead}`, `rmdir -- ${dead}`]);
  });

  it("takes them down with fusermount3 where FUSE 3's is the only one", () => {
    expect(afterEnd(["fusermount3"]).said).toEqual([
      `fusermount3 -uz -- ${dead}`,
      `rmdir -- ${dead}`,
    ]);
  });
});
