import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { publishedAssetName } from "../src/core/devices/publishedBuilds";
import { PUBLIC_RELEASE_NAMES } from "../src/core/update/releaseSource";
import { HOMEPAGE } from "../src/core/update/tapPublication";
import { buildDownloadUrl } from "../src/core/update/updateChannels";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";
import { universalMinimatch } from "./helpers/universalMinimatch";

vi.setConfig({ testTimeout: 10_000 });

const root = join(__dirname, "..");

const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the Linux packages", () => {
  const linuxConfig = loadYamlFile("electron-builder.linux.yml");
  const linux = linuxConfig.linux as {
    target: string[];
    executableName: string;
    executableArgs: unknown;
    asarUnpack: string[];
    files: string[];
    desktop: { entry: Record<string, string> };
  };
  const pkgbuild = read("packaging/linux/aur/PKGBUILD.in");
  const nix = read("packaging/linux/nix/package.nix.in");

  it("extends the release configuration and publishes nothing", () => {
    expect(linuxConfig.extends).toBe("./electron-builder.yml");
    expect(linuxConfig.publish).toBeUndefined();
    expect(loadYamlFile("electron-builder.yml").publish).toBeNull();
    expect(linuxConfig.appId).toBeUndefined();
  });

  // The configuration names no chip: each build names its own on electron-builder's
  // command line, so one configuration builds the x64 and the arm64 packages.
  it("builds an Ubuntu package, a Fedora package and an AppImage for the chip each build names", () => {
    expect(linux.target).toEqual(["deb", "rpm", "AppImage"]);
    const builds = read(".github/workflows/linux-packages.yml")
      .split("\n")
      .filter((line) => line.includes("electron-builder --linux"));
    expect(
      builds.map((line) => /--linux (--\S+) --config electron-builder\.linux\.yml/.exec(line)?.[1]),
    ).toEqual(["--x64", "--arm64"]);
  });

  it("installs to a folder whose path holds no space, so Chromium's sandbox helper runs", () => {
    expect(linuxConfig.productName).toBe("infinitary");
    expect(linux.executableName).toBe("infinitary");
    expect(linux.desktop.entry.Name).toBe("Infinitary");
    expect(linux.desktop.entry.Exec).toBeUndefined();
  });

  // FI3-1780 step 10: Infinitary's packages take Firstmate 3000's place, and
  // the rpm makes its links again once the obsoleted package is gone.
  it("replaces, conflicts with and provides Firstmate 3000's package", () => {
    for (const format of ["deb", "rpm"]) {
      const fpm = (linuxConfig[format] as { fpm: string[] }).fpm;
      expect(fpm, format).toEqual(
        expect.arrayContaining([
          "--replaces=firstmate-3000",
          "--conflicts=firstmate-3000",
          "--provides=firstmate-3000",
        ]),
      );
    }
    expect((linuxConfig.rpm as { fpm: string[] }).fpm.join(" ")).toContain("--rpm-posttrans");
  });

  it("keeps Chromium's sandbox on in every package and desktop entry", () => {
    expect(linux.executableArgs).toEqual([]);
    // electron-builder's AppImage default is --no-sandbox; the empty list replaces it.
    expect((linuxConfig.appImage as { executableArgs: unknown }).executableArgs).toEqual([]);
    for (const text of [read("electron-builder.linux.yml"), pkgbuild, nix]) {
      expect(text.split("\n").filter((line) => !line.trim().startsWith("#"))).not.toEqual(
        expect.arrayContaining([expect.stringContaining("--no-sandbox")]),
      );
    }
  });

  it("requires the system's git in every package that can, and the Nix package wraps its own", () => {
    for (const format of ["deb", "rpm"]) {
      expect((linuxConfig[format] as { depends: string[] }).depends, format).toContain("git");
    }
    expect(/^depends=\(([^)]*)\)/m.exec(pkgbuild)?.[1]?.split(/\s+/)).toContain("'git'");
    expect(nix).toMatch(/--prefix PATH : \$\{\s*lib\.makeBinPath \[\s*git\b/);
  });

  // INF-7921's plan, part 2 (issue #179): with no secret store, Secrets cannot
  // keep a key, so a fresh install brings GNOME Keyring, and a computer with
  // KWallet's store or KeePassXC's Secret Service build gets nothing new.
  it("recommends a secret store, GNOME Keyring first, in the Ubuntu, Fedora and Arch packages", () => {
    expect((linuxConfig.deb as { recommends: string[] }).recommends).toContain(
      "gnome-keyring | kwallet6 | libkf5wallet-bin | keepassxc-full | keepassxc (<< 2.7.7)",
    );
    expect((linuxConfig.rpm as { fpm: string[] }).fpm).toEqual(
      expect.arrayContaining([
        "--rpm-tag=Recommends: (gnome-keyring or kf6-kwallet or keepassxc)",
        "--rpm-tag=Suggests: gnome-keyring",
      ]),
    );
    const optdepends = /^optdepends=\(([^)]*)\)/m.exec(pkgbuild)?.[1] ?? "";
    const stores = ["gnome-keyring", "kwallet", "keepassxc"];
    expect(
      [...optdepends.matchAll(/'([^:']+):/g)]
        .map((match) => match[1] ?? "")
        .filter((name) => stores.includes(name)),
    ).toEqual(stores);
  });

  it.each([
    ["x64", "arm64"],
    ["arm64", "x64"],
  ])("ships only Linux %s's speech library and unpacks koffi's Linux addon", (chip, other) => {
    const matches = universalMinimatch();
    const bin = "node_modules/onnxruntime-node/bin/napi-v6";
    const shared = loadYamlFile("electron-builder.yml").files as string[];
    const exclusions = [...shared, ...linux.files]
      .filter((glob) => glob.startsWith("!"))
      // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder's own macro, which it reads in a files pattern as the chip of the build.
      .map((glob) => glob.slice(1).replaceAll("${arch}", chip));
    const excluded = (path: string) => exclusions.some((glob) => matches(path, glob));
    expect(excluded(`${bin}/linux/${chip}/libonnxruntime.so.1`)).toBe(false);
    for (const elsewhere of [`linux/${other}`, "darwin/arm64", "win32/x64"]) {
      expect(excluded(`${bin}/${elsewhere}/onnxruntime_binding.node`), elsewhere).toBe(true);
    }
    expect(
      linux.asarUnpack.some((glob) =>
        matches(`node_modules/@koromix/koffi-linux-${chip}/koffi.node`, glob),
      ),
    ).toBe(true);
  });

  it("renders the Arch recipe and the Nix package for each channel from the Ubuntu package", async () => {
    const { renderRecipes, tapUrl } = await import("../scripts/linux-recipes.ts");
    const sha256 = "ab".repeat(32);
    const render = (version: string) => {
      const debName = `infinitary-${version}-linux-amd64.deb`;
      return renderRecipes({ version, debName, sha256, url: tapUrl(version, debName) });
    };
    const alpha = render("0.4.0-alpha.3");
    expect(alpha.pkgbuild).toMatch(/^pkgname=infinitary-alpha-bin$/m);
    expect(alpha.pkgbuild).toMatch(/^pkgver=0\.4\.0_alpha\.3$/m);
    expect(alpha.pkgbuild).toMatch(
      /^conflicts=\('infinitary' 'firstmate-3000' 'infinitary-bin'\)$/m,
    );
    expect(alpha.pkgbuild).toMatch(/^replaces=\('firstmate-3000' 'firstmate-3000-alpha-bin'\)$/m);
    expect(alpha.pkgbuild).toContain(
      buildDownloadUrl(
        "0.4.0-alpha.3",
        "infinitary-0.4.0-alpha.3-linux-amd64.deb",
        PUBLIC_RELEASE_NAMES,
      ),
    );
    expect(alpha.pkgbuild).toContain(`sha256sums=('${sha256}')`);
    expect(alpha.nix).toContain('pname = "infinitary-alpha";');
    expect(alpha.nix).toContain(
      `hash = "sha256-${Buffer.from(sha256, "hex").toString("base64")}";`,
    );
    const stable = render("0.4.0");
    expect(stable.pkgbuild).toMatch(/^pkgname=infinitary-bin$/m);
    expect(stable.pkgbuild).toMatch(
      /^conflicts=\('infinitary' 'firstmate-3000' 'infinitary-alpha-bin'\)$/m,
    );
    expect(stable.pkgbuild).toMatch(/^replaces=\('firstmate-3000' 'firstmate-3000-bin'\)$/m);
    expect(stable.nix).toContain('pname = "infinitary";');
    const arm64 = renderRecipes({
      version: "0.4.0",
      debName: "infinitary-0.4.0-linux-arm64.deb",
      sha256,
      url: tapUrl("0.4.0", "infinitary-0.4.0-linux-arm64.deb"),
    });
    expect(arm64.pkgbuild).toMatch(/^arch=\('aarch64'\)$/m);
    expect(arm64.pkgbuild).toContain("infinitary-0.4.0-linux-arm64.deb");
    expect(arm64.nix).toContain('platforms = [ "aarch64-linux" ];');
    expect(arm64.nix).toContain('autoPatchelfIgnoreMissingDeps = [ "libc.musl-aarch64.so.1" ];');
    expect(arm64.nix).toContain(
      buildDownloadUrl("0.4.0", "infinitary-0.4.0-linux-arm64.deb", PUBLIC_RELEASE_NAMES),
    );
    for (const rendered of [
      alpha.pkgbuild,
      alpha.nix,
      stable.pkgbuild,
      stable.nix,
      arm64.pkgbuild,
      arm64.nix,
    ]) {
      expect(rendered).not.toMatch(/@[A-Z0-9]+@/);
    }
    expect(() =>
      renderRecipes({ version: "0.4.0", debName: "a.deb", sha256, url: "http://x/a.deb" }),
    ).toThrow(/https/);
  });

  // The captain's site address (FI3-1780's question 4, INF-12): every Linux
  // package links to Infinitary's website, as the casks do. electron-builder
  // names the repository, which is private, when the metadata has none.
  it("names Infinitary's website as every package's homepage", async () => {
    const { renderRecipes, tapUrl } = await import("../scripts/linux-recipes.ts");
    const debName = "infinitary-0.4.0-linux-amd64.deb";
    const recipes = renderRecipes({
      version: "0.4.0",
      debName,
      sha256: "ab".repeat(32),
      url: tapUrl("0.4.0", debName),
    });
    expect((linuxConfig.extraMetadata as { homepage?: string }).homepage).toBe(HOMEPAGE);
    expect(/^url="([^"]*)"$/m.exec(recipes.pkgbuild)?.[1]).toBe(HOMEPAGE);
    expect(/^ {4}homepage = "([^"]*)";$/m.exec(recipes.nix)?.[1]).toBe(HOMEPAGE);
  });

  // INF-9050 part arm64-publish: every alpha and stable release publishes
  // the arm64 deb, rpm and AppImage beside x64, keyed by chip in manifest.json
  // and publishedAssetName, and release.yml fetches both artifacts.
  it("publishes x64 and arm64 Linux packages keyed by chip in linux-recipes, publishedBuilds and release.yml", async () => {
    const { writeRelease } = await import("../scripts/linux-recipes.ts");
    const dir = scratchDir("infinitary-linux-release-chips-");
    const packages = join(dir, "packages");
    const out = join(dir, "out");
    mkdirSync(packages);
    const version = "0.8.15";
    const x64Deb = `infinitary-${version}-linux-amd64.deb`;
    const x64Rpm = `infinitary-${version}-linux-x86_64.rpm`;
    const x64AppImage = `infinitary-${version}-linux-x86_64.AppImage`;
    const arm64Deb = `infinitary-${version}-linux-arm64.deb`;
    const arm64Rpm = `infinitary-${version}-linux-aarch64.rpm`;
    const arm64AppImage = `infinitary-${version}-linux-arm64.AppImage`;
    for (const name of [x64Deb, x64Rpm, x64AppImage, arm64Deb, arm64Rpm, arm64AppImage]) {
      writeFileSync(join(packages, name), `bytes:${name}`);
    }
    const assets = writeRelease({ version, packages, out });
    expect(assets).toEqual(
      expect.arrayContaining([
        x64Deb,
        x64Rpm,
        x64AppImage,
        arm64Deb,
        arm64Rpm,
        arm64AppImage,
        `infinitary-bin-${version}.PKGBUILD`,
        `infinitary-${version}.nix`,
        `infinitary-bin-${version}-arm64.PKGBUILD`,
        `infinitary-${version}-arm64.nix`,
        `infinitary-alpha-bin-${version}.PKGBUILD`,
        `infinitary-alpha-${version}.nix`,
        `infinitary-alpha-bin-${version}-arm64.PKGBUILD`,
        `infinitary-alpha-${version}-arm64.nix`,
        "SHA256SUMS",
      ]),
    );
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as Record<
      string,
      Record<string, Record<string, { asset: string; sha256: string }>>
    >;
    const sums = readFileSync(join(out, "SHA256SUMS"), "utf8");
    for (const channel of ["stable", "alpha"] as const) {
      const archPkg = channel === "alpha" ? "infinitary-alpha-bin" : "infinitary-bin";
      const nixPkg = channel === "alpha" ? "infinitary-alpha" : "infinitary";
      expect(Object.keys(manifest[channel]?.x64 ?? {}).sort()).toEqual([
        "appimage",
        "arch",
        "deb",
        "nix",
        "rpm",
      ]);
      expect(Object.keys(manifest[channel]?.arm64 ?? {}).sort()).toEqual([
        "appimage",
        "arch",
        "deb",
        "nix",
        "rpm",
      ]);
      expect(manifest[channel]?.arm64?.deb?.asset).toBe(arm64Deb);
      expect(manifest[channel]?.arm64?.rpm?.asset).toBe(arm64Rpm);
      expect(manifest[channel]?.arm64?.appimage?.asset).toBe(arm64AppImage);
      const arm64ArchAsset = `${archPkg}-${version}-arm64.PKGBUILD`;
      const arm64NixAsset = `${nixPkg}-${version}-arm64.nix`;
      expect(manifest[channel]?.arm64?.arch?.asset).toBe(arm64ArchAsset);
      expect(manifest[channel]?.arm64?.nix?.asset).toBe(arm64NixAsset);
      expect(sums).toContain(`${manifest[channel]?.arm64?.arch?.sha256}  ${arm64ArchAsset}\n`);
      expect(sums).toContain(`${manifest[channel]?.arm64?.nix?.sha256}  ${arm64NixAsset}\n`);
      const arm64Pkgbuild = readFileSync(join(out, arm64ArchAsset), "utf8");
      expect(arm64Pkgbuild).toMatch(/^arch=\('aarch64'\)$/m);
      expect(arm64Pkgbuild).toContain(arm64Deb);
      expect(arm64Pkgbuild).toContain(`sha256sums=('${manifest[channel]?.arm64?.deb?.sha256}')`);
      const arm64Nix = readFileSync(join(out, arm64NixAsset), "utf8");
      expect(arm64Nix).toContain('platforms = [ "aarch64-linux" ];');
      expect(arm64Nix).toContain('autoPatchelfIgnoreMissingDeps = [ "libc.musl-aarch64.so.1" ];');
      expect(arm64Nix).toContain(arm64Deb);
    }
    // Missing an arm64 package is refused so a release never silently drops arm64.
    rmSync(join(packages, arm64Deb));
    expect(() => writeRelease({ version, packages, out: join(dir, "out-missing") })).toThrow(
      /-arm64\.deb/,
    );
    expect(publishedAssetName(version, { system: "linux", chip: "x64", kind: "deb" })).toBe(x64Deb);
    expect(publishedAssetName(version, { system: "linux", chip: "x64", kind: "appimage" })).toBe(
      x64AppImage,
    );
    expect(publishedAssetName(version, { system: "linux", chip: "arm64", kind: "deb" })).toBe(
      arm64Deb,
    );
    expect(publishedAssetName(version, { system: "linux", chip: "arm64", kind: "appimage" })).toBe(
      arm64AppImage,
    );
    const linuxPackagesWorkflow = loadYamlFile(".github/workflows/linux-packages.yml") as {
      on: { workflow_call: { outputs: Record<string, { value: string }> } };
    };
    expect(linuxPackagesWorkflow.on.workflow_call.outputs.sums_arm64?.value).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions expression syntax in workflow YAML.
      "${{ jobs.build-arm64.outputs.sums }}",
    );
    const releaseText = read(".github/workflows/release.yml");
    expect(releaseText).toContain("artifact-name: linux-packages-arm64");
    expect(releaseText).toContain("needs.linux.outputs.sums_arm64");
  });

  it("refuses an older source predating ARM64 Linux release publication early in resolve", () => {
    const releaseWorkflow = loadYamlFile(".github/workflows/release.yml") as {
      jobs: { resolve: { steps: Array<{ id?: string; if?: string; run?: string }> } };
    };
    const capStep = releaseWorkflow.jobs.resolve.steps.find(
      (step) => step.id === "linux-release-capability",
    );
    expect(capStep?.if).toBe("steps.gate.outputs.skip != 'true'");
    expect(capStep?.run).toBeTruthy();
    const repoDir = scratchDir("infinitary-older-alpha-cap-");
    const isolatedEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: repoDir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repoDir, encoding: "utf8", env: isolatedEnv }).trim();
    git("init", "--quiet");
    mkdirSync(join(repoDir, "scripts"), { recursive: true });
    writeFileSync(join(repoDir, "scripts", "linux-recipes.ts"), "export const x64Only = true;\n");
    git("add", "scripts/linux-recipes.ts");
    git("commit", "--quiet", "-m", "old alpha");
    const oldSha = git("rev-parse", "HEAD");
    writeFileSync(join(repoDir, "scripts", "linux-recipes.ts"), read("scripts/linux-recipes.ts"));
    git("add", "scripts/linux-recipes.ts");
    git("commit", "--quiet", "-m", "arm64 publish");
    const newSha = git("rev-parse", "HEAD");
    const runCap = (sha: string) =>
      spawnSync("bash", ["-euo", "pipefail", "-c", capStep?.run ?? ""], {
        cwd: repoDir,
        encoding: "utf8",
        env: { ...isolatedEnv, SOURCE_COMMIT: sha },
      });
    const oldResult = runCap(oldSha);
    expect(oldResult.status).not.toBe(0);
    expect(oldResult.stderr).toContain(
      "This source predates ARM64 Linux release publication; verify and publish a new alpha first.",
    );
    const newResult = runCap(newSha);
    expect(newResult.status, newResult.stderr).toBe(0);
  });
});
