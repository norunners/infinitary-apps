import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { passHold, takeHeavyRunPlace, thisRun } from "./heavy-run-place.ts";

/**
 * `pnpm build` after its `prebuild` steps: electron-vite's build, started in this
 * computer's load line like the other local heavy runs (docs/heavy-runs.md). The
 * 4 GiB heap bound is the one the build has always run with.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// The build runs inside this run's own hold, where the line measures it.
const place = await takeHeavyRunPlace("build", { rerun: thisRun() });
const child = spawn(
  process.execPath,
  [
    "--max-old-space-size=4096",
    join(root, "node_modules/electron-vite/bin/electron-vite.js"),
    "build",
    ...process.argv.slice(2),
  ],
  { cwd: root, stdio: "inherit", env: place.hold ? { ...process.env, ...passHold(place.hold) } : process.env },
);
child.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once("close", (code, signal) => {
  place.close();
  process.exitCode = code ?? (signal ? 1 : 0);
});
