import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * A crewmate's own folder for the program (`--gemini-dir`), beside its
 * record and shared by the task's sessions, never the person's own
 * Antigravity folder: the program loads the rules, skills, hooks and MCP
 * servers it finds there, which nothing in `agy acp` turns off, and their
 * tools and skills share its 20,000-token budget with the app's own, so a
 * person's skills could make it cut one of the app's tools. For a folder
 * account, `antigravity-cli` stays a real directory inside this folder so
 * each task keeps its own `agy` conversations (`conversations/`, `brain/`),
 * and only `antigravity-cli/antigravity-oauth-token` links to the account's
 * token file (symlink on POSIX, hard link on Windows) without copying it.
 */
export async function antigravityCrewHome(recordDir: string): Promise<string> {
  const home = join(recordDir, "antigravity");
  await mkdir(home, { recursive: true, mode: 0o700 });
  await chmod(home, 0o700);
  return home;
}
