import { describe, expect, it } from "vitest";
import { envForReplacedAppImage, relaunchInstalledCopy } from "./appImageRestart";

// #697: an AppImage update must start the replaced file from this process,
// after this process has ended, and without the old mount in its environment.
// Electron's relaunch helper starts the file with no_new_privs, so its
// setuid fusermount cannot mount it.

/** The Linux default search path, the one a program uses when none is set. */
const LINUX_DEFAULT_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

describe("a replaced AppImage starts without the old mount", () => {
  it("drops the old runtime names and the old mount's search paths", () => {
    const mount = "/tmp/.mount_abc";
    const next = envForReplacedAppImage(
      {
        APPDIR: mount,
        APPIMAGE: "/tmp/old.AppImage",
        ARGV0: "old",
        OWD: mount,
        PATH: `${mount}/usr/bin:/usr/bin`,
        LD_LIBRARY_PATH: `${mount}/usr/lib:/usr/lib`,
        // What electron-builder's AppRun sets, run twice: once by the first
        // copy, once by an earlier in-place update.
        XDG_DATA_DIRS: `${mount}/usr/share/:/usr/share/gnome:/usr/local/share/:/usr/share/:/usr/share/gnome:/usr/local/share/:/usr/share/`,
        GSETTINGS_SCHEMA_DIR: `${mount}/usr/share/glib-2.0/schemas`,
        DISPLAY: ":0",
        HOME: "/home/person",
      },
      mount,
    );
    expect(next.APPDIR).toBeUndefined();
    expect(next.APPIMAGE).toBeUndefined();
    expect(next.ARGV0).toBeUndefined();
    expect(next.OWD).toBeUndefined();
    expect(next.PATH).toBe("/usr/bin");
    expect(next.LD_LIBRARY_PATH).toBe("/usr/lib");
    expect(next.XDG_DATA_DIRS).toBe("/usr/share/gnome:/usr/local/share/:/usr/share/");
    expect(next.GSETTINGS_SCHEMA_DIR).toBeUndefined();
    expect(next.DISPLAY).toBe(":0");
    expect(next.HOME).toBe("/home/person");
  });

  it("keeps a sibling whose name only starts with the mount's name", () => {
    const next = envForReplacedAppImage(
      { PATH: "/tmp/.mount_abc2/bin:/usr/bin", APPDIR: "/tmp/.mount_abc" },
      "/tmp/.mount_abc",
    );
    expect(next.PATH).toBe("/tmp/.mount_abc2/bin:/usr/bin");
  });

  it("uses the Linux default path when the old mount was the whole path", () => {
    const next = envForReplacedAppImage(
      { PATH: "/tmp/.mount_abc/usr/bin", LD_LIBRARY_PATH: "/tmp/.mount_abc/usr/lib" },
      "/tmp/.mount_abc",
    );
    expect(next.PATH).toBe(LINUX_DEFAULT_PATH);
    expect(next.LD_LIBRARY_PATH).toBeUndefined();
  });

  // Every mount shape against every pair of other entries, before and after
  // the mount's own entry. The expected list is built from the inputs: the
  // other entries in order, empty and repeated ones dropped.
  it("never leaves the old mount in any search path it starts with", () => {
    const mounts = ["/tmp/.mount_abc", "/opt/old", "/tmp/.mount_abc/"];
    const others = ["", "/usr/bin", "/home/person/bin", "/tmp/.mount_abc2/bin", "relative"];
    for (const mount of mounts) {
      const root = mount.replace(/\/+$/, "");
      for (const before of others) {
        for (const after of others) {
          const value = [before, `${root}/usr/bin`, root, after].join(":");
          const expected = [before, after].filter((entry, i, all) => {
            return entry !== "" && all.indexOf(entry) === i;
          });
          const started = envForReplacedAppImage(
            {
              APPDIR: mount,
              PATH: value,
              LD_LIBRARY_PATH: value,
              XDG_DATA_DIRS: value,
              GSETTINGS_SCHEMA_DIR: value,
            },
            mount,
          );
          const label = `${mount} in ${value}`;
          expect(started.PATH, label).toBe(
            expected.length > 0 ? expected.join(":") : LINUX_DEFAULT_PATH,
          );
          for (const key of ["LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
            expect(started[key], `${key}: ${label}`).toBe(
              expected.length > 0 ? expected.join(":") : undefined,
            );
          }
        }
      }
    }
  });
});

describe("an AppImage restart does not use Electron's relaunch helper", () => {
  it("starts the file itself on Linux and leaves Electron's relaunch uncalled", () => {
    const seen: string[] = [];
    const choice = relaunchInstalledCopy({
      platform: "linux",
      isolated: false,
      execPath: "/bin/sh",
      args: ["-c", "true"],
      env: { PATH: "/usr/bin:/bin" },
      pid: 1,
      electronRelaunch: () => seen.push("electron"),
      spawnImpl: ((command: string) => {
        seen.push(command);
        return { on: () => {}, unref: () => {} };
      }) as never,
    });
    expect(choice).toBe("appimage");
    expect(seen).toEqual(["/usr/bin/env"]);
  });

  it("uses Electron's relaunch when the copy is not an AppImage", () => {
    const seen: string[] = [];
    const choice = relaunchInstalledCopy({
      platform: "linux",
      isolated: false,
      args: [],
      env: {},
      pid: 1,
      electronRelaunch: () => seen.push("electron"),
    });
    expect(choice).toBe("electron");
    expect(seen).toEqual(["electron"]);
  });

  it("starts nothing from an isolated run", () => {
    const seen: string[] = [];
    const choice = relaunchInstalledCopy({
      platform: "linux",
      isolated: true,
      execPath: "/tmp/app.AppImage",
      args: [],
      env: {},
      pid: 1,
      electronRelaunch: () => seen.push("electron"),
    });
    expect(choice).toBe("held");
    expect(seen).toEqual([]);
  });
});
