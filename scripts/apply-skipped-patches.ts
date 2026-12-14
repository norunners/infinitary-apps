// pnpm can install a patched package without its patch, and says nothing.
// An install over an earlier one - a working copy after a pull, a reused
// worktree - links only what changed since then, and pnpm 11 patches only the
// changed packages it reaches from the project's own changed dependencies.
// A new patch on a package the project reaches through an unchanged one, as
// it reaches playwright-core through @playwright/test and playwright, gets a
// new folder holding the package as published, never patched. Playwright's
// test runner then lacked the load clock its own patch reads from
// playwright-core, and every local Playwright test ended at once as passed,
// its body never run. A fresh install patches every package, so CI and
// releases never meet it, and a later install never mends it: pnpm reads the
// folder as installed.
//
// This runs in the project's own postinstall, after every install that links
// anything, and checks each package pnpm-workspace.yaml patches in each
// folder the install links it from: a folder already patched passes, a
// folder pnpm left as published gets its patch now, and a patch that fits
// neither fails the install, as pnpm fails on a patch it cannot apply.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** One `patchedDependencies` entry: the package, its exact version and the patch file's path. */
export type PatchedDependency = { name: string; version: string; patch: string };

/**
 * pnpm-workspace.yaml's `patchedDependencies`, in the form `pnpm patch-commit`
 * writes: one `name@version: path` line each. Any other form fails, since a
 * version this check cannot match would leave its package unchecked.
 */
export function patchedDependencies(root: string): PatchedDependency[] {
  const lines = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8").split(/\r?\n/);
  const start = lines.indexOf("patchedDependencies:");
  if (start < 0) return [];
  const found: PatchedDependency[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (!/^\s/.test(line)) break;
    const entry = /^\s+(['"]?)(.+)@(\d[^@'"\s]*)\1:\s*(['"]?)([^'"]+?)\4\s*(#.*)?$/.exec(line);
    if (!entry?.[2] || !entry[3] || !entry[5]) {
      throw new Error(
        `pnpm-workspace.yaml: this check reads a patchedDependencies entry only as name@version: path, not: ${line.trim()}`,
      );
    }
    found.push({ name: entry[2], version: entry[3], patch: resolve(root, entry[5]) });
  }
  return found;
}

/**
 * Each folder the install links `name` from: where the project's own link,
 * pnpm's lifted one and each package's link to it lead.
 */
function linkedFolders(root: string, name: string): string[] {
  const modules = join(root, "node_modules");
  const store = join(modules, ".pnpm");
  const links = [join(modules, name), join(store, "node_modules", name)];
  const stored = existsSync(store) ? readdirSync(store, { withFileTypes: true }) : [];
  for (const entry of stored) {
    if (entry.isDirectory() && entry.name !== "node_modules") {
      links.push(join(store, entry.name, "node_modules", name));
    }
  }
  const folders = new Set<string>();
  for (const link of links) {
    // A link that leads nowhere is scripts/check-installed-packages.ts's to report, before this runs.
    if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && existsSync(link)) {
      folders.add(realpathSync(link));
    }
  }
  return [...folders];
}

function gitApply(folder: string, patch: string, args: string[]) {
  return spawnSync("git", ["apply", "--whitespace=nowarn", ...args, patch], {
    cwd: folder,
    encoding: "utf8",
    // Kept from finding the project's own repository, git reads the patch's
    // paths from this folder, as pnpm does. Inside the repository it reads
    // them from its top and skips each one as outside this folder, which
    // passes every check without reading a file.
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(folder) },
  });
}

/** One package folder: already patched, patched now, or a patch that fits neither way, with git's words. */
export type PatchOutcome =
  | { folder: string; dependency: PatchedDependency; state: "patched" | "applied" }
  | { folder: string; dependency: PatchedDependency; state: "unfit"; reason: string };

export function applySkippedPatches(root: string): PatchOutcome[] {
  const outcomes: PatchOutcome[] = [];
  for (const dependency of patchedDependencies(root)) {
    for (const folder of linkedFolders(root, dependency.name)) {
      const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
        version?: string;
      };
      if (manifest.version !== dependency.version) continue;
      // Applied already exactly when it comes off again.
      if (gitApply(folder, dependency.patch, ["--check", "--reverse"]).status === 0) {
        outcomes.push({ folder, dependency, state: "patched" });
        continue;
      }
      // git writes each patched file anew, never through a hard link into pnpm's store.
      const applied = gitApply(folder, dependency.patch, []);
      outcomes.push(
        applied.status === 0
          ? { folder, dependency, state: "applied" }
          : {
              folder,
              dependency,
              state: "unfit",
              reason: (applied.stderr || applied.error?.message || "").trim(),
            },
      );
    }
  }
  return outcomes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  let unfit = 0;
  for (const outcome of applySkippedPatches(root)) {
    const { name, version, patch } = outcome.dependency;
    const where = relative(root, outcome.folder);
    if (outcome.state === "applied") {
      console.log(
        `pnpm installed ${name}@${version} without ${relative(root, patch)}; applied it now in ${where}.`,
      );
    } else if (outcome.state === "unfit") {
      unfit++;
      console.error(
        `${relative(root, patch)} neither applies to nor is applied in ${where}:\n${outcome.reason}`,
      );
    }
  }
  if (unfit > 0) process.exit(1);
}
