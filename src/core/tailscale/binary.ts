import { accessSync, constants, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { hostPlatform } from "../platform";

/**
 * Resolves the bundled `infinitary-tailscale` helper binary, which ships
 * outside `app.asar` beside bundled git (`Contents/Resources/tailscale/` in a
 * packaged app, `vendor/tailscale/` in a development checkout).
 *
 * In an unpackaged development or test run, `INFINITARY_TAILSCALE_BIN` may
 * point to a stand-in program; packaged builds ignore it.
 */
export interface TailscaleBinaryLocation {
  readonly packaged: boolean;
  readonly resourcesDir: string;
  readonly projectRoot?: string;
}

function isExecutable(filePath: string, platform: NodeJS.Platform): boolean {
  if (!existsSync(filePath)) return false;
  if (platform === "win32") return true;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveTailscaleBinary(
  app: TailscaleBinaryLocation,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = hostPlatform(),
  arch: string = process.arch,
): string | null {
  if (!app.packaged) {
    const override = env.INFINITARY_TAILSCALE_BIN?.trim();
    if (override) {
      if (override === "none") return null;
      const resolved = resolve(override);
      return isExecutable(resolved, platform) ? resolved : null;
    }
  }
  const binaryName = platform === "win32" ? "infinitary-tailscale.exe" : "infinitary-tailscale";
  const normalizedArch = arch === "arm64" ? "arm64" : "x64";
  const base = app.packaged
    ? join(app.resourcesDir, "tailscale")
    : join(app.projectRoot ?? process.cwd(), "vendor", "tailscale");
  const candidate = join(base, `${platform}-${normalizedArch}`, binaryName);
  return isExecutable(candidate, platform) ? candidate : null;
}
