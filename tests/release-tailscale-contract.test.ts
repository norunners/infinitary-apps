import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadYamlFile, type WorkflowStep } from "./helpers/releaseWorkflows";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Whether a shell script runs electron-builder to package the Mac app from
 * this checkout, itself or through a script of this project it runs. A
 * `--prepackaged` run only wraps an app already packaged, such as a disk image's.
 */
function packagesMacApp(script: string, seen = new Set<string>()): boolean {
  const lines = script
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .map((line) => line.replace(/(^|\s)#.*$/, ""));
  for (const line of lines) {
    const call = /(?:^|[\s;&|(])electron-builder(?=\s|$)(.*)$/.exec(line);
    if (
      call &&
      /(^|\s)--mac\b/.test(call[1] ?? "") &&
      !/(^|\s)--prepackaged\b/.test(call[1] ?? "")
    ) {
      return true;
    }
    for (const [, name] of line.matchAll(/(?:^|[\s;&|(])(?:\.\/)?scripts\/([\w.-]+\.sh)\b/g)) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      if (packagesMacApp(readFileSync(join(root, `scripts/${name}`), "utf8"), seen)) return true;
    }
  }
  return false;
}

// With no --target, scripts/build-tailscale.ts on a Mac builds both Mac slices.
const BUILDS_MAC_HELPER = /(?:^|[\s;&|(])node scripts\/build-tailscale\.ts(?![^\n]*--target=)/m;

describe("Tailscale helper release contract", () => {
  it("ships the Tailscale helper's third-party license texts beside the app's licenses", () => {
    const parsed = loadYamlFile("electron-builder.yml") as {
      extraResources?: Array<{ from?: unknown; to?: unknown }>;
    };
    const entries = (parsed.extraResources ?? []).map((entry) => ({
      from: entry.from,
      to: entry.to,
    }));
    const from = "tailscale-helper/THIRD_PARTY_LICENSES.txt";
    expect(entries).toContainEqual({ from, to: "licenses/Tailscale-helper-LICENSES.txt" });
    const text = readFileSync(join(root, from), "utf8");
    expect(text).toContain("tailscale.com");
    expect(text).toContain("wireguard-go");
    expect(text).toContain("gvisor");
    expect(text).toContain("Caleb Spare");
  });

  // Alpha run 47777801703 failed: the signed installer check packaged its
  // Mac copies without the helper, and scripts/verify-app.sh refuses a Mac
  // app missing either slice. So every job that packages the Mac app sets up
  // Go and builds the helper in earlier steps.
  it("builds the Mac Tailscale helper before every step that packages the Mac app", () => {
    const packaging: string[] = [];
    const missing: string[] = [];
    const workflows = readdirSync(join(root, ".github/workflows")).filter((file) =>
      file.endsWith(".yml"),
    );
    for (const file of workflows) {
      const { jobs } = loadYamlFile(`.github/workflows/${file}`) as {
        jobs: Record<string, { steps?: WorkflowStep[] }>;
      };
      for (const [id, job] of Object.entries(jobs)) {
        const steps = job.steps ?? [];
        steps.forEach((step, index) => {
          if (!packagesMacApp(step.run ?? "")) return;
          const where = `${file}:${id}`;
          if (!packaging.includes(where)) packaging.push(where);
          const build = steps.findIndex(
            (other, at) => at < index && BUILDS_MAC_HELPER.test(other.run ?? ""),
          );
          const go = steps.findIndex(
            (other, at) => at < build && other.uses?.startsWith("actions/setup-go@"),
          );
          if (build < 0 || go < 0) missing.push(`${where} step ${step.name ?? step.id ?? index}`);
        });
      }
    }
    expect(packaging).toEqual(
      expect.arrayContaining(["mac-installer.yml:build", "release.yml:release", "verify.yml:lane"]),
    );
    expect(missing).toEqual([]);
  });
});
