import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishedAssetName } from "../src/core/devices/publishedBuilds";
import { parseBuilds } from "../src/core/update/releaseBuilds";
import { releaseFeedFiles } from "../src/core/update/releaseFeeds";
import { PUBLIC_RELEASE_NAMES } from "../src/core/update/releaseSource";
import { buildDownloadUrl } from "../src/core/update/updateChannels";
import { scratchDir } from "./helpers/scratchDirs";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/**
 * electron-builder's own config loader, config check and artifact-name
 * precedence, reached through its dependency graph so the test follows the
 * packager it pins.
 */
function electronBuilderOwn(): {
  getConfig: (projectDir: string, configPath: string, options: null) => Promise<BuilderConfig>;
  validateConfiguration: (config: unknown, debugLogger: { isEnabled: boolean }) => Promise<void>;
  artifactPatternConfig: (
    this: { platformSpecificBuildOptions: unknown; config: unknown },
    targetOptions: unknown,
    defaultPattern: string | undefined,
  ) => { pattern: string };
} {
  const electronBuilder = createRequire(
    createRequire(__filename).resolve("electron-builder/package.json"),
  );
  const appBuilderLib = createRequire(electronBuilder.resolve("app-builder-lib/package.json"));
  // Loading the config module makes a jiti loader, which creates a cache
  // folder in the temporary folder unless told not to; the YAML configs
  // never use it, and the run fails on anything left there.
  const cache = process.env.JITI_FS_CACHE;
  process.env.JITI_FS_CACHE = "false";
  try {
    const { getConfig, validateConfiguration } = appBuilderLib(
      "app-builder-lib/out/util/config/config",
    );
    const { PlatformPackager } = appBuilderLib("app-builder-lib");
    return {
      getConfig,
      validateConfiguration,
      artifactPatternConfig: PlatformPackager.prototype.artifactPatternConfig,
    };
  } finally {
    if (cache === undefined) delete process.env.JITI_FS_CACHE;
    else process.env.JITI_FS_CACHE = cache;
  }
}

type BuilderConfig = Record<string, unknown> & {
  win: { target: Array<{ target: string; arch: string[] }> };
};

// Every alpha and stable publishes Infinitary-<version>-windows-x64.zip beside the
// installer, under the installer's publish rules.
describe("the Windows app zip on every release", () => {
  const version = "0.8.18-alpha.164";
  const zipName = `Infinitary-${version}-windows-x64.zip`;
  const installerName = `Infinitary-${version}-windows-x64-setup.exe`;

  it("names the zip from the same app folder and leaves the installer name", async () => {
    const { getConfig, validateConfiguration, artifactPatternConfig } = electronBuilderOwn();
    // The config the packager builds from, the shared file's keys included.
    const config = await getConfig(root, "electron-builder.win.yml", null);
    // electron-builder refuses an unknown key before it packs anything.
    await expect(validateConfiguration(config, { isEnabled: false })).resolves.toBeUndefined();
    expect(config.win.target).toEqual([
      { target: "nsis", arch: ["x64"] },
      { target: "zip", arch: ["x64"] },
    ]);
    // Each target's name, by electron-builder's own precedence: the target's
    // options (the NSIS block; the zip target reads config.zip), then the
    // platform's, then the top level.
    const named = (targetOptions: unknown, ext: string) =>
      artifactPatternConfig
        .call({ platformSpecificBuildOptions: config.win, config }, targetOptions, undefined)
        .pattern.replace(/\$\{version\}/, version)
        .replace(/\$\{arch\}/, "x64")
        .replace(/\$\{ext\}/, ext);
    expect(named(config.nsis, "exe")).toBe(installerName);
    expect(named(config.zip, "zip")).toBe(zipName);
    expect(publishedAssetName(version, { system: "windows", chip: "x64", kind: "zip" })).toBe(
      zipName,
    );
    expect(publishedAssetName(version, { system: "windows", chip: "arm64", kind: "zip" })).toBe(
      null,
    );
  });

  it("builds both names from a source whose config predates the zip, as the workflow's command line sets them", async () => {
    const { getConfig, validateConfiguration, artifactPatternConfig } = electronBuilderOwn();
    // The Windows build step's own command line: its targets and its -c names.
    const step = readFileSync(join(root, ".github/workflows/windows.yml"), "utf8");
    const command =
      /pnpm exec electron-builder --win ([a-z ]+?) --x64 --config electron-builder\.win\.yml[\s\S]*?isVerifyChecksum=false/.exec(
        step,
      );
    expect(command, "the build step's electron-builder command").not.toBeNull();
    const targets = command?.[1]?.split(" ") ?? [];
    expect(targets).toEqual(["nsis", "zip"]);
    const option = (key: string) =>
      new RegExp(`-c\\.${key.replace(".", "\\.")}='([^']+)'`).exec(command?.[0] ?? "")?.[1];
    const overrides = {
      nsis: { artifactName: option("nsis.artifactName") },
      win: { artifactName: option("win.artifactName") },
    };
    // The keys electron-builder.win.yml had before the zip: the installer's
    // name at the top level and the NSIS target alone.
    const temp = scratchDir("infinitary-windows-older-source-");
    const older = join(temp, "electron-builder.win.yml");
    const current = await getConfig(root, "electron-builder.win.yml", null);
    writeFileSync(
      older,
      JSON.stringify({
        extends: join(root, "electron-builder.yml"),
        // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder's own macros in its artifact names.
        artifactName: "Infinitary-${version}-windows-${arch}-setup.${ext}",
        npmRebuild: false,
        win: {
          ...current.win,
          artifactName: undefined,
          target: [{ target: "nsis", arch: ["x64"] }],
        },
        nsis: { ...(current.nsis as object), artifactName: undefined },
      }),
    );
    const config = await getConfig(temp, older, overrides as never);
    await expect(validateConfiguration(config, { isEnabled: false })).resolves.toBeUndefined();
    const named = (targetOptions: unknown, ext: string) =>
      artifactPatternConfig
        .call({ platformSpecificBuildOptions: config.win, config }, targetOptions, undefined)
        .pattern.replace(/\$\{version\}/, version)
        .replace(/\$\{arch\}/, "x64")
        .replace(/\$\{ext\}/, ext);
    expect(named(config.nsis, "exe")).toBe(installerName);
    expect(named(config.zip, "zip")).toBe(zipName);
  });

  it("names the zip on the channel entry the lookup reads, and refuses a zip under another name", () => {
    const sha256 = "ab".repeat(32);
    const sha512 = createHash("sha512").update("zip").digest("base64");
    const sourceCommit = "affbc83e0b6ed93d40ca01e6d287823df02e7d39";
    const named = releaseFeedFiles({
      publication: {
        channel: "alpha",
        version,
        assetName: `Infinitary-${version}-universal.zip`,
        sha256,
        sourceCommit,
        linux: {
          alpha: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
          stable: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
        },
      },
      manifest: {
        schemaVersion: 1,
        version,
        sourceCommit,
        zip: { asset: `Infinitary-${version}-universal.zip`, sha256, sha512, size: 1 },
        dmg: { asset: `Infinitary-${version}-mac-universal.dmg`, sha256, size: 1 },
        windows: { asset: installerName, sha256, size: 1 },
      },
      windowsZip: { asset: zipName, sha256 },
    });
    const builds = parseBuilds(
      JSON.parse(named.files[PUBLIC_RELEASE_NAMES.buildsFile] ?? ""),
      PUBLIC_RELEASE_NAMES,
    );
    expect(builds?.channels.alpha?.systems.windows?.x64?.zip?.url).toBe(
      buildDownloadUrl(version, zipName, PUBLIC_RELEASE_NAMES),
    );
    expect(() =>
      releaseFeedFiles({
        publication: {
          channel: "alpha",
          version,
          assetName: `Infinitary-${version}-universal.zip`,
          sha256,
          sourceCommit,
          linux: {
            alpha: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
            stable: { x64: { deb: { asset: `infinitary-${version}-linux-amd64.deb`, sha256 } } },
          },
        },
        manifest: {
          schemaVersion: 1,
          version,
          sourceCommit,
          zip: { asset: `Infinitary-${version}-universal.zip`, sha256, sha512, size: 1 },
          dmg: { asset: `Infinitary-${version}-mac-universal.dmg`, sha256, size: 1 },
          windows: { asset: installerName, sha256, size: 1 },
        },
        windowsZip: { asset: "Infinitary-setup.zip", sha256 },
      }),
    ).toThrow("does not describe");
  });
});

/**
 * The upload job's own Windows check, taken from release.yml, so a change to
 * that script is what this check runs. A Windows zip publishes only when its
 * bytes match the Windows job's sums.
 */
function windowsFileScript(): string {
  const release = read(".github/workflows/release.yml");
  const marker = "id: windows-file";
  const at = release.indexOf(marker);
  const start = release.indexOf("node --input-type=module <<'JS'", at);
  const end = release.indexOf("\n          JS\n", start);
  const body = release
    .slice(start, end)
    .replace(/^ {10}/gm, "")
    .replace("node --input-type=module <<'JS'\n", "");
  if (!body.includes("WINDOWS_ZIP_NAME")) throw new Error("the Windows check script was not found");
  return body;
}

describe("a Windows zip publishes only when its bytes match the Windows job's sums", () => {
  const version = "0.8.18";
  const installerName = `Infinitary-${version}-windows-x64-setup.exe`;
  const zipName = `Infinitary-${version}-windows-x64.zip`;
  const sha = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");

  const judge = (
    alter: (
      files: Record<string, Buffer>,
      sums: string,
    ) => { files: Record<string, Buffer>; sums: string },
  ) => {
    const installer = Buffer.from("installer bytes");
    const zip = Buffer.from("zip bytes");
    const sums = `${sha(installer)} *${installerName}\n${sha(zip)} *${zipName}`;
    const next = alter(
      { [installerName]: installer, [zipName]: zip, SHA256SUMS: Buffer.from(`${sums}\n`) },
      sums,
    );
    const temp = scratchDir("infinitary-windows-zip-rule-");
    const from = join(temp, "windows-download");
    mkdirSync(from);
    for (const [name, body] of Object.entries(next.files)) writeFileSync(join(from, name), body);
    const output = join(temp, "output");
    writeFileSync(output, "");
    return spawnSync(process.execPath, ["--input-type=module", "-e", windowsFileScript()], {
      encoding: "utf8",
      env: {
        ...process.env,
        RUNNER_TEMP: temp,
        GITHUB_OUTPUT: output,
        SUMS: next.sums,
        WINDOWS_NAME: installerName,
        WINDOWS_ZIP_NAME: zipName,
      },
    });
  };

  it("accepts the installer and the zip the Windows job summed, and refuses every other byte", () => {
    const accepted = judge((files, sums) => ({ files, sums }));
    expect(accepted.status, accepted.stderr).toBe(0);
    const refused = [
      judge((files, sums) => ({ files: { ...files, [zipName]: Buffer.from("other zip") }, sums })),
      judge((files, sums) => ({
        files: { ...files, [installerName]: Buffer.from("other installer") },
        sums,
      })),
      judge((files, sums) => {
        const { [zipName]: _zip, ...rest } = files;
        return { files: rest, sums };
      }),
      judge((files, sums) => ({
        files: { ...files, extra: Buffer.from("extra") },
        sums,
      })),
      judge((files) => ({
        files,
        sums: `${sha(Buffer.from("installer bytes"))} *${installerName}`,
      })),
    ];
    for (const result of refused) {
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Refusing the Windows installer");
    }
  });

  it("never asks a Homebrew tap for the Windows zip", () => {
    const fetchBack = read("scripts/fetch-back-copies.sh");
    const line = fetchBack
      .split("\n")
      .find((each) => each.includes('"$NAME" != "$WINDOWS_ZIP_NAME"'));
    expect(line).toBeTruthy();
    const names = [zipName, installerName, `Infinitary-${version}-universal.zip`, "SHA256SUMS"];
    const temp = scratchDir("infinitary-windows-zip-tap-");
    const expected = join(temp, "expected");
    writeFileSync(expected, names.map((name) => `aa  ${name}\n`).join(""));
    for (const image of ["with-image", "without-image"]) {
      const result = spawnSync(
        "bash",
        [
          "-c",
          [
            "set -euo pipefail",
            `image=${image}`,
            `DMG_NAME=Infinitary-${version}-mac-universal.dmg`,
            `WINDOWS_ZIP_NAME=${zipName}`,
            "fetched=()",
            "while read -r _ NAME; do",
            line?.trim() ?? "exit 9",
            'fetched+=("$NAME")',
            `done < ${JSON.stringify(expected)}`,
            // biome-ignore lint/suspicious/noTemplateCurlyInString: a bash array expansion in the script this test runs.
            'printf "%s\n" "${fetched[@]}"',
          ].join("\n"),
        ],
        { encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
      const fetched = result.stdout.trim().split("\n");
      if (image === "without-image") {
        expect(fetched, image).not.toContain(zipName);
        expect(fetched, image).not.toContain(installerName);
        expect(fetched, image).toContain(`Infinitary-${version}-universal.zip`);
      } else {
        expect(fetched, image).toEqual(names);
      }
    }
  });
});
