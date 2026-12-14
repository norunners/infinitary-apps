import { defineConfig } from "@playwright/test";
// Each worker reloads this config, so each starts the load clock its waits run on.
import "./tests/helpers/budgets";
import { runDir } from "./tests/e2e/runEvidence";

/**
 * The local scoreboard's own run (`pnpm bench:board`, docs/testing.md, "The
 * local scoreboard"): one measuring test on this Mac, outside every journey
 * lane, with the journeys' global setup for its load-line place, its
 * private TMPDIR and its leak check.
 */
export default defineConfig({
  testDir: "scripts/board",
  testMatch: "board.spec.ts",
  tsconfig: "./tsconfig.node.json",
  timeout: 60_000,
  globalSetup: "./tests/e2e/globalSetup.ts",
  outputDir: runDir(),
  workers: 1,
  retries: 0,
  reporter: [["list"]],
});
