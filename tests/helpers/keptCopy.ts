import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STANDBY_DIR } from "@core/standby/keeper";
import { scratchDir } from "./scratchDirs";

/** A work folder as the work's copy leaves it: a whole copy, and what the home last said. */
export function keptCopy(): string {
  const workDir = scratchDir("infinitary-view-take-over-");
  const stream = randomUUID();
  mkdirSync(join(workDir, STANDBY_DIR, "copy"), { recursive: true });
  writeFileSync(
    join(workDir, STANDBY_DIR, "state.json"),
    JSON.stringify({ version: 1, stream, seq: 12, at: 1_700_000_000_000 }),
  );
  writeFileSync(
    join(workDir, STANDBY_DIR, "home.json"),
    JSON.stringify({
      name: "MacBook Pro",
      from: {
        userData: "/Users/someone/Library/Application Support/infinitary",
        homeDir: "/Users/someone",
      },
      projects: [],
      homeNumber: 1,
      stream,
      seq: 12,
      at: 1_700_000_000_000,
      copies: [],
    }),
  );
  return workDir;
}
