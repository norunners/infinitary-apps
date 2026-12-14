import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { thisDeviceSystem } from "../platform";
import { PACKAGE_TYPE_FILE } from "./linuxInstall";
import { buildDownloadUrl, buildUpdateTarget } from "./updateChannels";
import { createInstalledUpdateChecker } from "./updateChecker";

// INF-12006's approved plan, part B: every copy whose install asks no
// password follows the first mate's version (docs/view.md, "Following the
// home's version"). An AppImage open on another computer gets that exact
// version's build and installs it through its rename; a deb or an rpm,
// whose install asks a password, still answers cannot. A Homebrew copy's
// follow runs a shell, so it is homebrewFollow.test.ts.

const BUILDS = "https://builds.example.invalid/infinitary-builds.json";
const HOME_VERSION = "0.8.19-alpha.3";
const NEW_BUILD = "the home's version's AppImage";
const OLD_BUILD = "the AppImage this computer runs";
const sha256Of = (text: string) => createHash("sha256").update(text).digest("hex");

function appImageCopy(published: { sha256: string } | null) {
  const root = scratchDir("inf-appimage-follow-");
  const appImage = join(root, "Infinitary.AppImage");
  writeFileSync(appImage, OLD_BUILD);
  const userDataDir = join(root, "data");
  mkdirSync(userDataDir);
  const chip = thisDeviceSystem("linux").chip ?? process.arch;
  const url = buildDownloadUrl(HOME_VERSION, `infinitary-${HOME_VERSION}-linux-x86_64.AppImage`);
  const release = buildUpdateTarget({
    version: HOME_VERSION,
    assetName: `Infinitary-${HOME_VERSION}-universal.zip`,
    sha256: "a".repeat(64),
    sourceCommit: "c".repeat(40),
  });
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const href = String(input);
    if (href === BUILDS)
      return Response.json({
        schemaVersion: 1,
        channels: published
          ? {
              alpha: {
                version: HOME_VERSION,
                releaseUrl: release.releaseUrl,
                sourceCommit: release.sourceCommit,
                systems: { linux: { [chip]: { appimage: { url, sha256: published.sha256 } } } },
              },
            }
          : {},
      });
    if (href === url) return new Response(NEW_BUILD);
    return new Response("not here", { status: 404 });
  }) as unknown as typeof fetch;
  const relaunch = vi.fn();
  const updates = createInstalledUpdateChecker({
    app: { version: "0.8.18", packaged: false, userDataDir, platform: "linux" },
    openExternal: () => {},
    env: {
      INFINITARY_UPDATE_LINUX_PACKAGE: "appimage",
      INFINITARY_UPDATE_BUILDS_URL: BUILDS,
      APPIMAGE: appImage,
    },
    fetchImpl,
    relaunch,
  });
  return { updates, appImage, relaunch };
}

describe("an AppImage open on another computer follows the home's version", () => {
  it("gets that exact version's build, renames it into place and starts it", async () => {
    const f = appImageCopy({ sha256: sha256Of(NEW_BUILD) });
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => true)).toEqual({ ok: true });
    expect(readFileSync(f.appImage, "utf8")).toBe(NEW_BUILD);
    expect(f.relaunch).toHaveBeenCalledWith(f.appImage);
  });

  it("leaves the AppImage and starts nothing when the download does not match", async () => {
    const f = appImageCopy({ sha256: sha256Of("another build") });
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    const result = await f.updates.installFollowed?.(HOME_VERSION, () => true);
    expect(result?.ok).toBe(false);
    expect(readFileSync(f.appImage, "utf8")).toBe(OLD_BUILD);
    expect(readdirSync(dirname(f.appImage)).filter((name) => name.endsWith(".AppImage"))).toEqual([
      "Infinitary.AppImage",
    ]);
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("keeps running when someone came back while the work was saved", async () => {
    const f = appImageCopy({ sha256: sha256Of(NEW_BUILD) });
    await f.updates.follow?.(HOME_VERSION);
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => false)).toMatchObject({
      ok: false,
      later: true,
    });
    expect(readFileSync(f.appImage, "utf8")).toBe(OLD_BUILD);
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("answers unpublished for a version that published no AppImage", async () => {
    const f = appImageCopy(null);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: false, reason: "unpublished" });
    expect(f.relaunch).not.toHaveBeenCalled();
  });
});

describe("a deb or an rpm open on another computer", () => {
  it.each(["deb", "rpm"])(
    "answers cannot for a %s, whose install asks a password",
    async (kind) => {
      const resourcesDir = scratchDir("inf-linux-resources-");
      writeFileSync(join(resourcesDir, PACKAGE_TYPE_FILE), kind);
      const fetchImpl = vi.fn(async () => Response.json({}));
      const updates = createInstalledUpdateChecker({
        app: {
          version: "0.8.18",
          packaged: true,
          userDataDir: scratchDir("inf-linux-data-"),
          platform: "linux",
          resourcesDir,
        },
        openExternal: () => {},
        env: {},
        fetchImpl: fetchImpl as unknown as typeof fetch,
        relaunch: vi.fn(),
      });
      expect(await updates.follow?.(HOME_VERSION)).toEqual({ ok: false, reason: "own-window" });
      expect(updates.installFollowed).toBeUndefined();
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});
