import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  ownPlaceCommandsOf,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_SETTINGS_PATH,
} from "@shared/projectFiles";

/**
 * The commands the working copy around `cwd` lists as taking their own place
 * in this computer's load line (docs/heavy-runs.md, "A listed command"), read
 * from its own `.infinitary/settings.json` as checked out, since the listed
 * commands are that checkout's own scripts. The working copy's top is the
 * nearest folder holding `.git`, a folder in a clone and a file in a git
 * worktree. No file, a faulty one, or no working copy lists none.
 */
export async function ownPlaceCommands(cwd: string): Promise<string[]> {
  if (!cwd) return [];
  let folder = resolve(cwd);
  for (;;) {
    if (await exists(join(folder, ".git"))) return readListed(join(folder, PROJECT_SETTINGS_PATH));
    const parent = dirname(folder);
    if (parent === folder) return [];
    folder = parent;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readListed(path: string): Promise<string[]> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > PROJECT_FILE_MAX_BYTES) return [];
    return ownPlaceCommandsOf(await readFile(path, "utf8"));
  } catch {
    return [];
  }
}
