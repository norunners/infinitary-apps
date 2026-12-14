import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseUpdateInfo, resolveFiles } from "electron-updater/out/providers/Provider";
import { describe, expect, it } from "vitest";
import { parseBuilds } from "./releaseBuilds";
import { macFeed, type ReleaseManifest, releaseFeedFiles } from "./releaseFeeds";
import { PUBLIC_RELEASE_NAMES, releaseSource } from "./releaseSource";
import type { Publication } from "./tapPublication";
import { parseUpdateTargets } from "./updateChannels";

// INF-640: feed publication preserves immutable bytes and each channel's forward-only target.
// Real file digests stand in for artifact identity; this suite claims no signed-package verification.
const bytes = readFileSync(new URL("../../../packaging/build/icon.png", import.meta.url));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const sha512 = createHash("sha512").update(bytes).digest("base64");
function publication(
  version: string,
  options: { windows?: boolean } = {},
): { manifest: ReleaseManifest; publication: Publication } {
  const channel = version.includes("-alpha.") ? "alpha" : "stable";
  return {
    manifest: {
      schemaVersion: 1,
      version,
      sourceCommit: "affbc83e0b6ed93d40ca01e6d287823df02e7d39",
      zip: { asset: `Infinitary-${version}-universal.zip`, sha256, sha512, size: bytes.length },
      dmg: { asset: `Infinitary-${version}-mac-universal.dmg`, sha256, size: bytes.length },
      ...(options.windows && {
        windows: {
          asset: `Infinitary-${version}-windows-x64-setup.exe`,
          sha256,
          size: bytes.length,
        },
      }),
    },
    publication: {
      channel,
      version,
      assetName: `Infinitary-${version}-universal.zip`,
      sha256,
      sourceCommit: "affbc83e0b6ed93d40ca01e6d287823df02e7d39",
      linux: {
        stable: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
        alpha: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
      },
    },
  };
}
function next(
  version: string,
  files: Record<string, string> = {},
  options: { windows?: boolean } = {},
) {
  const read = (name: string) => (files[name] === undefined ? undefined : JSON.parse(files[name]));
  return releaseFeedFiles({
    ...publication(version, options),
    ...(options.windows && {
      windowsZip: { asset: `Infinitary-${version}-windows-x64.zip`, sha256 },
    }),
    currentTargets: read(PUBLIC_RELEASE_NAMES.targetsFile),
    currentBuilds: read(PUBLIC_RELEASE_NAMES.buildsFile),
    previousManifest: read(`versions/${version}.json`),
  });
}

describe("public release feeds without cask publication", () => {
  it("produces metadata the actual updater resolves to the finalized ZIP and its digest", () => {
    const { manifest } = publication("0.5.0-alpha.9");
    const feed = macFeed(manifest);
    const url = new URL("alpha-mac.yml", releaseSource.feedUrl);
    const info = parseUpdateInfo(feed, "alpha-mac.yml", url);
    const files = resolveFiles(info, new URL(releaseSource.feedUrl));
    expect(info.version).toBe(manifest.version);
    expect(files).toHaveLength(1);
    expect(files[0]?.url.href).toBe(
      `${releaseSource.downloadBase}releases/v${manifest.version}/${manifest.zip.asset}`,
    );
    expect(files[0]?.info).toMatchObject({ size: bytes.length, sha512 });
  });

  it("advances alpha alone, stable to both, then alpha alone while retaining Linux and both Mac architectures", () => {
    let files = next("0.5.0-alpha.9").files;
    expect(files["latest-mac.yml"]).toBeUndefined();
    files = { ...files, ...next("0.5.0", files).files };
    expect(JSON.parse(files["latest-mac.yml"] ?? "null").version).toBe("0.5.0");
    expect(JSON.parse(files["alpha-mac.yml"] ?? "null").version).toBe("0.5.0");
    files = { ...files, ...next("0.5.1-alpha.11", files).files };
    const targets = parseUpdateTargets(
      JSON.parse(files[PUBLIC_RELEASE_NAMES.targetsFile] ?? "null"),
      PUBLIC_RELEASE_NAMES,
    );
    expect(targets?.targets.stable?.version).toBe("0.5.0");
    expect(targets?.targets.alpha?.version).toBe("0.5.1-alpha.11");
    const builds = parseBuilds(
      JSON.parse(files[PUBLIC_RELEASE_NAMES.buildsFile] ?? "null"),
      PUBLIC_RELEASE_NAMES,
    );
    expect(builds?.channels.alpha?.systems.linux?.x64?.deb?.sha256).toBe(sha256);
    for (const chip of ["arm64", "x64"]) {
      expect(builds?.channels.alpha?.systems.macos?.[chip]?.zip?.sha256).toBe(sha256);
      expect(builds?.channels.alpha?.systems.macos?.[chip]?.dmg?.sha256).toBe(sha256);
    }
  });

  it("keeps a newer alpha when a stable is published", () => {
    const first = next("0.5.1-alpha.11").files;
    const stable = next("0.5.0", first);
    expect(stable.files["alpha-mac.yml"]).toBeUndefined();
    expect(JSON.parse(stable.files["latest-mac.yml"] ?? "null").version).toBe("0.5.0");
  });

  it("makes an identical retry inert and rejects changed installer bytes or a late older release", () => {
    const first = next("0.5.0-alpha.9").files;
    expect(next("0.5.0-alpha.9", first).files).toEqual({});
    const changed = publication("0.5.0-alpha.9");
    changed.manifest.dmg.size++;
    expect(() =>
      releaseFeedFiles({
        ...changed,
        previousManifest: JSON.parse(first["versions/0.5.0-alpha.9.json"] ?? "null"),
      }),
    ).toThrow("cannot change");
    expect(() => next("0.5.0-alpha.8", first)).toThrow("never moves backwards");
  });

  it("refuses a foreign target, inconsistent artifact record or missing Linux builds", () => {
    const first = next("0.5.0-alpha.9").files;
    const current = JSON.parse(first[PUBLIC_RELEASE_NAMES.targetsFile] ?? "null");
    current.targets.alpha.downloadUrl = "https://unrelated.example/app.zip";
    expect(() =>
      releaseFeedFiles({ ...publication("0.5.0-alpha.10"), currentTargets: current }),
    ).toThrow();
    const wrong = publication("0.5.0-alpha.10");
    wrong.manifest.version = "0.5.0-alpha.9";
    expect(() => releaseFeedFiles(wrong)).toThrow("does not describe");
    const noLinux = publication("0.5.0-alpha.10");
    delete noLinux.publication.linux;
    expect(() => releaseFeedFiles(noLinux)).toThrow("keep the Linux");
  });

  // INF-5230's piece 1: every alpha publishes the Windows installer its Windows check tested.
  // INF-6684's piece 1: every stable does too, as an experimental download.
  it("names a release's Windows installer under windows, x64, exe, for every channel it moves", () => {
    const builds = (files: Record<string, string>) =>
      parseBuilds(
        JSON.parse(files[PUBLIC_RELEASE_NAMES.buildsFile] ?? "null"),
        PUBLIC_RELEASE_NAMES,
      );
    let files = next("0.5.0-alpha.9", {}, { windows: true }).files;
    expect(builds(files)?.channels.alpha?.systems.windows).toEqual({
      x64: {
        exe: {
          url: `${releaseSource.downloadBase}releases/v0.5.0-alpha.9/Infinitary-0.5.0-alpha.9-windows-x64-setup.exe`,
          sha256,
        },
        zip: {
          url: `${releaseSource.downloadBase}releases/v0.5.0-alpha.9/Infinitary-0.5.0-alpha.9-windows-x64.zip`,
          sha256,
        },
      },
    });
    expect(builds(files)?.channels.alpha?.systems.linux?.x64?.deb?.sha256).toBe(sha256);
    // A retry with the same installer changes nothing; a different one is refused.
    expect(next("0.5.0-alpha.9", files, { windows: true }).files).toEqual({});
    expect(() => next("0.5.0-alpha.9", files)).toThrow("cannot change");
    // A stable handed to alpha names its installer on both channels.
    files = { ...files, ...next("0.5.0", files, { windows: true }).files };
    const stableWindows = {
      exe: {
        url: `${releaseSource.downloadBase}releases/v0.5.0/Infinitary-0.5.0-windows-x64-setup.exe`,
        sha256,
      },
      zip: {
        url: `${releaseSource.downloadBase}releases/v0.5.0/Infinitary-0.5.0-windows-x64.zip`,
        sha256,
      },
    };
    expect(builds(files)?.channels.stable?.systems.windows).toEqual({ x64: stableWindows });
    expect(builds(files)?.channels.alpha?.version).toBe("0.5.0");
    expect(builds(files)?.channels.alpha?.systems.windows).toEqual({ x64: stableWindows });
    files = { ...files, ...next("0.5.1-alpha.11", files, { windows: true }).files };
    expect(builds(files)?.channels.alpha?.systems.windows?.x64?.exe?.url).toContain(
      "/releases/v0.5.1-alpha.11/",
    );
    expect(builds(files)?.channels.stable?.systems.windows).toEqual({ x64: stableWindows });
    // A stable older than alpha leaves alpha, and its installer, alone.
    const newer = next("0.5.2-alpha.1", {}, { windows: true }).files;
    const kept = { ...newer, ...next("0.5.1", newer, { windows: true }).files };
    expect(builds(kept)?.channels.stable?.systems.windows?.x64?.exe?.url).toContain(
      "/releases/v0.5.1/",
    );
    expect(builds(kept)?.channels.alpha?.systems.windows?.x64?.exe?.url).toContain(
      "/releases/v0.5.2-alpha.1/",
    );
  });

  it("refuses a Windows installer under another name before any feed is written", () => {
    for (const version of ["0.5.0-alpha.9", "0.5.0"]) {
      const misnamed = publication(version, { windows: true });
      if (misnamed.manifest.windows) misnamed.manifest.windows.asset = "Infinitary-setup.exe";
      expect(
        () =>
          releaseFeedFiles({
            ...misnamed,
            windowsZip: { asset: `Infinitary-${version}-windows-x64.zip`, sha256 },
          }),
        version,
      ).toThrow("does not describe");
      const missingZip = publication(version, { windows: true });
      expect(() => releaseFeedFiles(missingZip), version).toThrow("does not describe");
    }
  });

  // INF-9050 part arm64-publish: public feeds carry linux.arm64 beside linux.x64.
  it("carries linux.arm64 builds beside linux.x64 in the public builds file", () => {
    const version = "0.8.15-alpha.1";
    const pub = publication(version, { windows: true });
    const arm64 = {
      deb: { asset: `infinitary-${version}-linux-arm64.deb`, sha256 },
      rpm: { asset: `infinitary-${version}-linux-aarch64.rpm`, sha256 },
      appimage: { asset: `infinitary-${version}-linux-arm64.AppImage`, sha256 },
      arch: { asset: `infinitary-alpha-bin-${version}-arm64.PKGBUILD`, sha256 },
      nix: { asset: `infinitary-alpha-${version}-arm64.nix`, sha256 },
    };
    pub.publication.linux = {
      alpha: {
        x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } },
        arm64,
      },
    };
    const { files } = releaseFeedFiles({
      ...pub,
      windowsZip: { asset: `Infinitary-${version}-windows-x64.zip`, sha256 },
    });
    const parsed = parseBuilds(
      JSON.parse(files[PUBLIC_RELEASE_NAMES.buildsFile] ?? "null"),
      PUBLIC_RELEASE_NAMES,
    );
    expect(parsed?.channels.alpha?.systems.linux?.arm64?.deb?.url).toBe(
      `${releaseSource.downloadBase}releases/v${version}/${arm64.deb.asset}`,
    );
    expect(parsed?.channels.alpha?.systems.linux?.arm64?.rpm?.url).toBe(
      `${releaseSource.downloadBase}releases/v${version}/${arm64.rpm.asset}`,
    );
    expect(parsed?.channels.alpha?.systems.linux?.arm64?.appimage?.url).toBe(
      `${releaseSource.downloadBase}releases/v${version}/${arm64.appimage.asset}`,
    );
    expect(parsed?.channels.alpha?.systems.linux?.arm64?.arch?.url).toBe(
      `${releaseSource.downloadBase}releases/v${version}/${arm64.arch.asset}`,
    );
    expect(parsed?.channels.alpha?.systems.linux?.arm64?.nix?.url).toBe(
      `${releaseSource.downloadBase}releases/v${version}/${arm64.nix.asset}`,
    );
  });
});
