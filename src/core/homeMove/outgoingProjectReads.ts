import type { MovedProject } from "@shared/homeMove";
import { git } from "../workspace/git";

/**
 * A repository's objects as git counts them, packed and loose, which is
 * about what its bundle holds; 0 for a folder that is not one or does not answer.
 */
export async function packedSize(path: string): Promise<number> {
  let counted: string;
  try {
    counted = await git(path, ["count-objects", "-v"], { timeoutMs: 10_000 });
  } catch {
    return 0;
  }
  let kib = 0;
  for (const line of counted.split("\n")) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (key === "size" || key === "size-pack") kib += Number(value) || 0;
  }
  return kib * 1024;
}

/** A repository's remotes, or null for a folder that is not one. */
export async function readRemotes(path: string): Promise<MovedProject["remotes"] | null> {
  try {
    await git(path, ["rev-parse", "--git-dir"], { timeoutMs: 10_000 });
  } catch {
    return null;
  }
  const names = (await git(path, ["remote"], { timeoutMs: 10_000 }).catch(() => ""))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const remotes: MovedProject["remotes"] = [];
  for (const name of names.slice(0, 32)) {
    // The address as saved, never as a url.<base>.insteadOf rule rewrites it,
    // which `git remote get-url` applies: the new home compares the folder's
    // saved address with the project's and asks when they differ. A remote
    // kept outside the config (.git/remotes) has only get-url's reading.
    const saved = (
      await git(path, ["config", "--get-all", `remote.${name}.url`], { timeoutMs: 10_000 }).catch(
        () => "",
      )
    )
      .split("\n")[0]
      ?.trim();
    const url =
      saved ||
      (await git(path, ["remote", "get-url", name], { timeoutMs: 10_000 }).catch(() => "")).trim();
    if (url) remotes.push({ name, url });
  }
  return remotes;
}
