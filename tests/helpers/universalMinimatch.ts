import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * The matcher @electron/universal uses for x64ArchFiles (matchBase: true).
 * Reaching it through electron-builder's own dependency graph keeps the
 * guard on the merger's contract, not a reimplementation.
 */
export function universalMinimatch(): (path: string, pattern: string) => boolean {
  const electronBuilder = createRequire(require.resolve("electron-builder/package.json"));
  const appBuilderLib = createRequire(electronBuilder.resolve("app-builder-lib/package.json"));
  const electronUniversal = createRequire(
    appBuilderLib.resolve("@electron/universal/package.json"),
  );
  const { minimatch } = electronUniversal("minimatch") as {
    minimatch: (path: string, pattern: string, options?: { matchBase?: boolean }) => boolean;
  };
  return (path, pattern) => minimatch(path, pattern, { matchBase: true });
}
