import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { SourceIdentity } from "@shared/selfSource";
import { z } from "zod";

const sourceMapSchema = z
  .object({
    version: z.string().min(1),
    commit: z.string().regex(/^[a-f0-9]{40,64}$/),
    modules: z
      .record(z.string(), z.union([z.string(), z.array(z.string())]))
      .refine((modules) => Object.keys(modules).length > 0),
  })
  .passthrough();

/**
 * Where the Firstmate agent reads its own source. Packaged builds ship the
 * filtered git-tracked source as extraResources (`Contents/Resources/self-source`),
 * without test fixtures, draft data terms or the README's pictures;
 * unpackaged / dev uses the checkout itself so both modes look the same to
 * the agent. Nothing ever executes from this tree.
 */
export type SelfSourceLocation = {
  isPackaged: boolean;
  resourcesPath: string;
  /** Electron `app.getAppPath()`: the repo root when unpackaged. */
  appPath: string;
  /**
   * An unpackaged run's commit, when `pnpm dev`'s starter read the copy
   * clean at this start (docs/alpha.md, "Updates from source"); an edited
   * copy, or a run the starter did not start, names none.
   */
  sourceCommit?: string | null;
};

/** The commit a build names: an installed build's index's, or a clean source run's. */
const commitOf = (location: SelfSourceLocation, indexed: string | null): string | null =>
  location.isPackaged ? indexed : (location.sourceCommit ?? null);

export function resolveSelfSourceDir(location: SelfSourceLocation): string {
  if (location.isPackaged) {
    return join(location.resourcesPath, "self-source");
  }
  return location.appPath;
}

/**
 * What a read of the source facts depends on that can change while the app
 * runs, read without walking the indexed files: where the source is, the
 * running version and commit, and each index file's size, change time and
 * file number. An update or a move of the source changes it, so facts kept
 * under one stamp never stand for another (`SourceFactsRead`).
 */
export function selfSourceStamp(
  location: SelfSourceLocation & { computer: string; version: string },
): string {
  const root = resolveSelfSourceDir(location);
  const indexes = [
    join(root, "self-map.json"),
    ...(location.isPackaged ? [join(location.resourcesPath, "self-map.json")] : []),
  ];
  return JSON.stringify([
    location.computer,
    location.version,
    location.isPackaged,
    root,
    location.sourceCommit ?? null,
    ...indexes.map((path) => {
      const found = statSync(path, { throwIfNoEntry: false });
      return found ? [found.size, found.mtimeMs, found.ino] : null;
    }),
  ]);
}

/** Facts are read again for every conversation, never cached across updates or moves. */
export type SelfSourceFacts = SourceIdentity & {
  root: string;
  index: string;
  availability: "available" | "unavailable";
  reason?: string;
};

export type SelfSourceReader = () => SelfSourceFacts | Promise<SelfSourceFacts>;

export function readSelfSource(
  location: SelfSourceLocation & { computer: string; version: string },
): SelfSourceFacts {
  const root = resolveSelfSourceDir(location);
  const index = join(root, "self-map.json");
  const facts: SelfSourceFacts = {
    computer: location.computer,
    version: location.version,
    // A clean starter run names its commit even when its index is missing.
    commit: commitOf(location, null),
    mutable: !location.isPackaged,
    root,
    index,
    availability: "unavailable",
  };
  try {
    const map = sourceMapSchema.parse(JSON.parse(readFileSync(index, "utf8")));
    // The development map indexes an earlier snapshot, not the mutable checkout.
    if (location.isPackaged) {
      const outer = sourceMapSchema.parse(
        JSON.parse(readFileSync(join(location.resourcesPath, "self-map.json"), "utf8")),
      );
      if (map.version !== location.version || JSON.stringify(map) !== JSON.stringify(outer))
        throw new Error("The installed app and its source metadata disagree.");
    }
    const realRoot = realpathSync(root);
    for (const file of Object.keys(map.modules)) {
      const path = relative(realRoot, realpathSync(join(root, file)));
      if (isAbsolute(file) || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path))
        throw new Error("An indexed file escapes the source folder.");
      if (!statSync(join(root, file)).isFile())
        throw new Error("An indexed source file is missing.");
      accessSync(join(root, file), constants.R_OK);
    }
    return {
      ...facts,
      version: location.isPackaged ? map.version : location.version,
      commit: commitOf(location, map.commit),
      availability: "available",
    };
  } catch (error) {
    return { ...facts, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The build's identity alone, as `readSelfSource` reads it from the source
 * index, without checking every indexed file is there: the freeze recorder
 * tags its records with it at each start, where that walk read thousands
 * of files. A development build is its version with no commit, or with a
 * clean starter run's commit, as `readSelfSource` says of it either way; an
 * installed build takes its index's commit once both copies of the index
 * agree with its version.
 */
export function readSelfSourceIdentity(
  location: SelfSourceLocation & { computer: string; version: string },
): SourceIdentity {
  const identity: SourceIdentity = {
    computer: location.computer,
    version: location.version,
    commit: commitOf(location, null),
    mutable: !location.isPackaged,
  };
  if (!location.isPackaged) return identity;
  try {
    const read = (path: string) => sourceMapSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    const map = read(join(resolveSelfSourceDir(location), "self-map.json"));
    const outer = read(join(location.resourcesPath, "self-map.json"));
    if (map.version !== location.version || JSON.stringify(map) !== JSON.stringify(outer))
      return identity;
    return { ...identity, version: map.version, commit: map.commit };
  } catch {
    return identity;
  }
}

/**
 * Fresh validation at a session-opening boundary, with filesystem work off
 * the main thread. It preserves every path and readability check of the
 * synchronous reader; it does not cache a success across conversations.
 */
export async function readSelfSourceAsync(
  location: SelfSourceLocation & { computer: string; version: string },
): Promise<SelfSourceFacts> {
  const root = resolveSelfSourceDir(location);
  const index = join(root, "self-map.json");
  const facts: SelfSourceFacts = {
    computer: location.computer,
    version: location.version,
    // A clean starter run names its commit even when its index is missing.
    commit: commitOf(location, null),
    mutable: !location.isPackaged,
    root,
    index,
    availability: "unavailable",
  };
  try {
    const map = sourceMapSchema.parse(JSON.parse(await readFile(index, "utf8")));
    if (location.isPackaged) {
      const outer = sourceMapSchema.parse(
        JSON.parse(await readFile(join(location.resourcesPath, "self-map.json"), "utf8")),
      );
      if (map.version !== location.version || JSON.stringify(map) !== JSON.stringify(outer))
        throw new Error("The installed app and its source metadata disagree.");
    }
    await checkIndexedFiles(root, Object.keys(map.modules));
    return {
      ...facts,
      version: location.isPackaged ? map.version : location.version,
      commit: commitOf(location, map.commit),
      availability: "available",
    };
  } catch (error) {
    return { ...facts, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Indexed files checked side by side. A conversation's opening, the
 * operational drains and a captain's turn whose source changed wait on this
 * walk (`SourceFactsRead`): checked one after another, an install's four
 * thousand files take about thirteen thousand awaited filesystem calls,
 * seconds per turn on a loaded computer. A bounded number keeps Node's small filesystem thread
 * pool open to the app's other filesystem work meanwhile.
 */
export const SOURCE_CHECKS_AT_ONCE = 16;

/**
 * Throws what the synchronous walk would: the failure of the first failing
 * file in index order. Files are taken in index order and none is taken
 * after a failure, so every file before the earliest failure has been
 * checked by the time the checks still running settle.
 */
async function checkIndexedFiles(root: string, files: readonly string[]): Promise<void> {
  const realRoot = await realpath(root);
  const failures: { at: number; error: unknown }[] = [];
  let next = 0;
  const checkInTurn = async () => {
    while (next < files.length && failures.length === 0) {
      const at = next++;
      try {
        await checkIndexedFile(root, realRoot, files[at] as string);
      } catch (error) {
        failures.push({ at, error });
      }
    }
  };
  await Promise.all(Array.from({ length: SOURCE_CHECKS_AT_ONCE }, checkInTurn));
  const first = failures.sort((a, b) => a.at - b.at)[0];
  if (first) throw first.error;
}

async function checkIndexedFile(root: string, realRoot: string, file: string): Promise<void> {
  const path = relative(realRoot, await realpath(join(root, file)));
  if (isAbsolute(file) || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path))
    throw new Error("An indexed file escapes the source folder.");
  if (!(await stat(join(root, file))).isFile())
    throw new Error("An indexed source file is missing.");
  await access(join(root, file), constants.R_OK);
}

/** Only identity crosses the connection; filesystem paths remain local. */
export function sourceIdentity(facts: SelfSourceFacts): SourceIdentity {
  return {
    computer: facts.computer,
    version: facts.version,
    commit: facts.commit,
    mutable: facts.mutable,
  };
}

/**
 * Steps for comparing another computer's build, placed at the top of the
 * source index (`self-map.json`) rather than repeated in every task's
 * `<infinitary_source>` block (INF-9559 piece E).
 */
// i18n-exempt: served to the agent, which reads English
export const SOURCE_INDEX_COMPARING_BUILDS =
  "A mutable checkout is not a frozen installed build. Before investigating another computer's build, compare its source commit with the local one: only matching known, immutable commits describe the same source. If they differ or are unknown, keep the builds distinct and ask the first mate to coordinate the existing verified file handoff from the investigated computer. Never substitute this task's checkout, latest main, or another installed version.";

export function sourceContext(local: SelfSourceFacts | undefined, home?: SourceIdentity): string {
  return [
    "<infinitary_source>",
    `Executing computer's source: ${JSON.stringify(local ?? { availability: "unknown" })}`,
    `First mate's build identity (not a local path): ${JSON.stringify(home ?? null)}`,
    "Read the executing computer's source only at the root above, starting with its index, which holds the steps for comparing another computer's build. These facts describe Infinitary, not your project's working copy. Missing facts mean unknown, never a guessed Applications path. Unavailable source does not block unrelated work.",
    "</infinitary_source>",
  ].join("\n");
}
