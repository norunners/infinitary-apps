import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * `pnpm bench:board`: runs the local scoreboard (docs/testing.md, "The local
 * scoreboard") on the app `pnpm build` left in `out/`, and prints its
 * reading as JSON on standard output; Playwright's own lines go to standard
 * error. It measures and prints; it grades nothing.
 */

if (process.platform !== "darwin") {
  console.error("The scoreboard reads macOS's own process figures; run it on a Mac.");
  process.exit(1);
}
if (!existsSync(join("out", "main", "index.js"))) {
  console.error("The scoreboard launches the built app: run `pnpm build` first.");
  process.exit(1);
}
const dir = mkdtempSync(join(tmpdir(), "infinitary-board-"));
const out = join(dir, "board.json");
try {
  const run = spawnSync(
    process.execPath,
    [
      join("node_modules", "@playwright", "test", "cli.js"),
      "test",
      "--config",
      "playwright.board.config.ts",
    ],
    {
      stdio: ["ignore", process.stderr, process.stderr],
      env: { ...process.env, INFINITARY_BOARD_OUT: out },
    },
  );
  if (run.status !== 0 || !existsSync(out)) {
    console.error("The scoreboard did not finish; its run's evidence is under test-results/runs/.");
    process.exit(run.status || 1);
  }
  process.stdout.write(readFileSync(out, "utf8"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
