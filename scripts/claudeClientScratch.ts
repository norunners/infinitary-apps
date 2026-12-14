import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let scratch: string | undefined;

/**
 * Point this process's Claude Code at a scratch folder of its own, removed as the process exits.
 *
 * Claude Code keeps its own scratch - a folder per session and a settings-watch check folder a
 * short run leaves behind - in `/tmp/claude-<uid>` unless `CLAUDE_CODE_TMPDIR` names another
 * folder, and never removes it; it ignores `TMPDIR`. A scoring run that starts the real client
 * calls this before its first session: every client it starts reads the variable from this
 * process's environment, through `hostEnv()` or directly.
 */
export function ownClaudeClientScratch(): string {
  if (scratch !== undefined) return scratch;
  const dir = mkdtempSync(join(tmpdir(), "infinitary-claude-client-"));
  scratch = dir;
  process.env.CLAUDE_CODE_TMPDIR = dir;
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
