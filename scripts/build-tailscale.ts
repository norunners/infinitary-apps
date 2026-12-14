#!/usr/bin/env node
/**
 * Builds the bundled Tailscale tsnet helper (`tailscale-helper/`) into
 * `vendor/tailscale/<platform>-<arch>/infinitary-tailscale[.exe]`, beside
 * bundled git (`vendor/git/`).
 *
 * Compiled with `CGO_ENABLED=0`, `-tags ts_omit_logtail` (Tailscale log upload
 * compiled out), `-trimpath`, and `-ldflags="-s -w"`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type TailscaleTarget = {
  readonly platform: "darwin" | "linux" | "win32";
  readonly arch: "arm64" | "x64";
  readonly goos: "darwin" | "linux" | "windows";
  readonly goarch: "arm64" | "amd64";
  readonly binary: "infinitary-tailscale" | "infinitary-tailscale.exe";
};

export const TAILSCALE_TARGETS: readonly TailscaleTarget[] = [
  { platform: "darwin", arch: "arm64", goos: "darwin", goarch: "arm64", binary: "infinitary-tailscale" },
  { platform: "darwin", arch: "x64", goos: "darwin", goarch: "amd64", binary: "infinitary-tailscale" },
  { platform: "linux", arch: "x64", goos: "linux", goarch: "amd64", binary: "infinitary-tailscale" },
  { platform: "linux", arch: "arm64", goos: "linux", goarch: "arm64", binary: "infinitary-tailscale" },
  { platform: "win32", arch: "x64", goos: "windows", goarch: "amd64", binary: "infinitary-tailscale.exe" },
];

export const TAILSCALE_HELPER_STAMP = ".infinitary-source";

export function sourceStamp(helperDir: string): string {
  const hash = createHash("sha256");
  const files = readdirSync(helperDir)
    .filter((name) => name === "go.mod" || name === "go.sum" || (name.endsWith(".go") && !name.endsWith("_test.go")))
    .sort();
  for (const name of files) {
    hash.update(name);
    hash.update("\0");
    hash.update(readFileSync(join(helperDir, name)));
    hash.update("\0");
  }
  hash.update("ts_omit_logtail\0");
  return hash.digest("hex");
}

function selectTargets(args: readonly string[]): readonly TailscaleTarget[] {
  if (args.includes("--all")) return TAILSCALE_TARGETS;
  const targetArg = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
  if (targetArg) {
    const matched = TAILSCALE_TARGETS.filter((t) => `${t.platform}-${t.arch}` === targetArg);
    if (matched.length === 0) {
      throw new Error(`Unknown Tailscale target: ${targetArg}`);
    }
    return matched;
  }
  if (process.platform === "darwin") {
    return TAILSCALE_TARGETS.filter((t) => t.platform === "darwin");
  }
  const hostArch = process.arch === "arm64" ? "arm64" : "x64";
  const matched = TAILSCALE_TARGETS.filter((t) => t.platform === process.platform && t.arch === hostArch);
  return matched.length > 0 ? matched : TAILSCALE_TARGETS.slice(0, 1);
}

export function buildTailscaleHelper(root: string, args: readonly string[] = []): void {
  const helperDir = join(root, "tailscale-helper");
  const stamp = sourceStamp(helperDir);
  const targets = selectTargets(args);
  const force = args.includes("--force");

  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(
        "Go toolchain not found on PATH. Install Go (https://go.dev/dl/) to build the bundled Tailscale helper for packaging.",
      );
    }
    throw err;
  }

  for (const target of targets) {
    const outDir = join(root, "vendor", "tailscale", `${target.platform}-${target.arch}`);
    const outBin = join(outDir, target.binary);
    const stampFile = join(outDir, TAILSCALE_HELPER_STAMP);
    if (!force && existsSync(outBin) && existsSync(stampFile)) {
      if (readFileSync(stampFile, "utf8").trim() === stamp) {
        continue;
      }
    }
    mkdirSync(outDir, { recursive: true });
    execFileSync(
      "go",
      [
        "build",
        "-tags",
        "ts_omit_logtail",
        "-trimpath",
        "-ldflags=-s -w",
        "-o",
        outBin,
        ".",
      ],
      {
        cwd: helperDir,
        stdio: "inherit",
        env: {
          ...process.env,
          CGO_ENABLED: "0",
          GOTOOLCHAIN: "auto",
          GOOS: target.goos,
          GOARCH: target.goarch,
        },
      },
    );
    if (target.platform !== "win32") {
      chmodSync(outBin, 0o755);
    }
    writeFileSync(stampFile, `${stamp}\n`, "utf8");
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    buildTailscaleHelper(root, process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
