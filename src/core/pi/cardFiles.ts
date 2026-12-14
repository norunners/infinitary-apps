import { chmod, copyFile, mkdir, open, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { type CardFile, cardFileId, cardFileStoredName } from "@shared/cardFiles";
import type { PresentationFile, PresentationFileDraft } from "@shared/changePresentation";
import { type CardFileKind, VIEWABLE_HEAD_BYTES, viewableType } from "@shared/viewableFiles";
import { isProtectedFile } from "../files/fileReach";
import { HANDOVER_FILE_BYTES, sha256OfFile } from "../tasks/handoverFiles";
import { git, writeGitBlob } from "../workspace/git";

/**
 * Files for the captain on a card (docs/card-authoring.md, "Files for the
 * captain"): a crewmate names each by path in `files`, and the host keeps
 * one checked copy of it in the task's `cards` folder on the computer the
 * crewmate runs on, so it outlives the temporary folder it came from. The
 * card carries only the reference this answers - name, size, sha256 and
 * where the copy is - never the bytes; they move only when the captain
 * clicks Save on a computer or presses Open on a phone. A file may hold secrets: nothing here reads its content
 * into words, logs it or names more than its name, size and sha256.
 */

/** Where a crewmate's card files are kept: its task's card copies, beside its pictures. */
export type CardFileRoot = {
  /** The working copy a relative path is read against. */
  worktree: string;
  /** `crewmates/<taskId>/cards` here, the task's `cards` folder on a computer that runs work. */
  dir: string;
  taskId: string;
  /**
   * The app's own sign-ins and keys on that computer (`protectedPlaces`),
   * which a card never copies, as the files command never reads them.
   */
  protectedPlaces: readonly string[];
};

/** Where a crewmate's card files are kept, from its tools' delegate; absent, none can be. */
export function cardFileRoot(delegate: {
  picturesDir?: string;
  cwd?: string;
  taskId?: string;
  protectedPlaces?: readonly string[];
}): CardFileRoot | undefined {
  return delegate.picturesDir && delegate.cwd && delegate.taskId
    ? {
        worktree: delegate.cwd,
        dir: delegate.picturesDir,
        taskId: delegate.taskId,
        protectedPlaces: delegate.protectedPlaces ?? [],
      }
    : undefined;
}

/**
 * Keeps a checked copy of each file a card names and answers its reference.
 * Each is an absolute path, or one relative to the working copy, to a
 * regular, non-empty file of at most 1 GB; two names for one file, or two
 * files of one name, are refused. A refusal names the path, never content.
 */
export async function keepCardFiles(
  paths: readonly string[],
  root: CardFileRoot | undefined,
): Promise<CardFile[]> {
  if (paths.length === 0) return [];
  if (!root)
    throw new Error(
      "Card refused: this task has no folder to keep files in, so its cards cannot carry files.",
    );
  await mkdir(root.dir, { recursive: true, mode: 0o700 });
  const kept: CardFile[] = [];
  for (const named of paths) kept.push(await keepNamedFile(named, root, kept, CARD_REFUSED));
  return kept;
}

// i18n-exempt: refusal words served only to the crewmate's model
const CARD_REFUSED = {
  prefix: "Card refused:",
  again: "emit the card again",
  same: "this card",
} as const;
// i18n-exempt: refusal words served only to the crewmate's model
const STORY_REFUSED = {
  prefix: "Story refused:",
  again: "prepare the story again",
  same: "this story",
} as const;
type Refused = typeof CARD_REFUSED | typeof STORY_REFUSED;

/** One file named by its path, checked and kept beside the ones `kept` already holds. */
async function keepNamedFile(
  named: string,
  root: CardFileRoot,
  kept: readonly CardFile[],
  refused: Refused,
): Promise<CardFile> {
  const { prefix } = refused;
  const path = named.trim();
  if (!path) throw new Error(`${prefix} a file in files is empty; name each file by its path.`);
  const full = isAbsolute(path) ? path : resolve(root.worktree, path);
  const real = await realpath(full).catch(() => {
    throw new Error(`${prefix} there is no file at ${path} to put on the card.`);
  });
  if (await isProtectedFile(real, root.protectedPlaces))
    throw new Error(
      `${prefix} ${path} holds the app's own sign-ins or keys, which a card never carries.`,
    );
  const info = await stat(real);
  if (!info.isFile())
    throw new Error(`${prefix} ${path} is not a file; put files on a card, never a folder.`);
  checkSize(path, info.size, refused);
  const name = basename(full);
  checkName(name, kept, refused);
  const sha256 = await sha256OfFile(real);
  return keepCopy({ path, name, size: info.size, sha256 }, root, kept, refused, (part) =>
    copyFile(real, part),
  );
}

function checkSize(path: string, size: number, { prefix }: Refused): void {
  if (size === 0)
    throw new Error(`${prefix} ${path} is empty, so there is nothing for the captain to save.`);
  if (size > HANDOVER_FILE_BYTES)
    throw new Error(`${prefix} ${path} is larger than 1 GB, the most one card file may be.`);
}

function checkName(name: string, kept: readonly CardFile[], { prefix }: Refused): void {
  if (kept.some((file) => file.name === name))
    throw new Error(
      `${prefix} two files are named ${name}; the captain's Downloads takes one file of a name, so rename one.`,
    );
}

/**
 * Keeps the copy `write` makes under the file's id. The same content kept
 * before (an earlier version of the card) is reused as it is; a copy whose
 * size or sha256 is not the one read is refused.
 */
async function keepCopy(
  file: { path: string; name: string; size: number; sha256: string },
  root: CardFileRoot,
  kept: readonly CardFile[],
  refused: Refused,
  write: (part: string) => Promise<void>,
): Promise<CardFile> {
  const { path, name, size, sha256 } = file;
  const id = cardFileId(root.taskId, sha256);
  if (kept.some((other) => other.id === id))
    throw new Error(
      `${refused.prefix} ${path} is the same file as another one on ${refused.same}.`,
    );
  const to = join(root.dir, cardFileStoredName(id));
  const there = await stat(to).catch(() => undefined);
  if (!there || there.size !== size || (await sha256OfFile(to)) !== sha256) {
    const part = `${to}.part`;
    await rm(part, { force: true });
    await write(part);
    await chmod(part, 0o600);
    if ((await stat(part)).size !== size || (await sha256OfFile(part)) !== sha256) {
      await rm(part, { force: true });
      throw new Error(`${refused.prefix} ${path} changed while it was copied; ${refused.again}.`);
    }
    await rename(part, to);
  }
  return { id, name, bytes: size, sha256, path: to, kind: await keptKind(to) };
}

/**
 * What the kept copy's own first bytes say it is (`viewableType`), so its row
 * offers View only for a file the viewer shows; the name is never the judge.
 */
async function keptKind(path: string): Promise<CardFileKind> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(VIEWABLE_HEAD_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return viewableType(head.subarray(0, bytesRead))?.kind ?? "other";
  } finally {
    await handle.close();
  }
}

/** A project path is a file's own name to git, never a pattern: `[`, `*` and `:` match only themselves. */
const LITERAL_PATHS = { GIT_LITERAL_PATHSPECS: "1" };

/** A Git LFS pointer is a small text file in this shape; the file itself lives elsewhere. */
const LFS_POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n/;

/**
 * Keeps the files a change story names for its merge card (docs/forge.md,
 * "Files on a merge card"). A file in the change is named by its project
 * path and read from `head`, the story's version, never from the working
 * copy, which may hold other bytes; it must be a regular file the change
 * touches since `base`. A file made from a version, such as a render, is
 * named by its path with `madeFrom`, a commit in the project, and kept as a
 * card's file is. Run where the crewmate runs, with its working copy.
 */
export async function keepStoryFiles(
  files: readonly PresentationFileDraft[],
  story: { base: string; head: string },
  root: CardFileRoot | undefined,
): Promise<PresentationFile[]> {
  if (files.length === 0) return [];
  if (!root)
    throw new Error(
      "Story refused: this task has no folder to keep files in, so its merge card cannot carry files.",
    );
  await mkdir(root.dir, { recursive: true, mode: 0o700 });
  const kept: PresentationFile[] = [];
  for (const file of files) {
    if (file.madeFrom !== undefined) {
      const made = file.madeFrom;
      const known = await git(root.worktree, ["cat-file", "-e", `${made}^{commit}`]).then(
        () => true,
        () => false,
      );
      if (!known)
        throw new Error(
          `Story refused: madeFrom ${made} for ${file.path} is not a commit in this project; give the full id of the version it was made from.`,
        );
      kept.push({ ...(await keepNamedFile(file.path, root, kept, STORY_REFUSED)), from: made });
    } else kept.push(await keepChangeFile(file.path, story, root, kept));
  }
  return kept;
}

/**
 * What `head` holds at the project path `path`: none when it holds nothing
 * there, one entry for a file. Each is "<mode> <type> <object> <size>\t<path>",
 * unquoted under -z.
 */
async function treeEntries(worktree: string, head: string, path: string): Promise<string[]> {
  const listed = await git(worktree, ["ls-tree", "-z", "-l", "--full-tree", head, "--", path], {
    trim: false,
    env: LITERAL_PATHS,
  });
  return listed.split("\0").filter(Boolean);
}

/**
 * A file in the change, read from `story.head` in the git folder `root.worktree`
 * names, or from `listed`, that version's entries for it already read. The
 * home calls it again at a pushed version (`retakeStoryFiles`).
 */
export async function keepChangeFile(
  named: string,
  story: { base?: string; head: string },
  root: CardFileRoot,
  kept: readonly CardFile[] = [],
  listed?: readonly string[],
): Promise<PresentationFile> {
  const path = named.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  const { prefix } = STORY_REFUSED;
  if (!path || isAbsolute(path) || path.split("/").includes(".."))
    throw new Error(
      `${prefix} ${named} is not a project path; name a file in the change by its path in the project, or a made file with madeFrom.`,
    );
  const [entry, ...more] = listed ?? (await treeEntries(root.worktree, story.head, path));
  const match = entry && /^(\d+) (\w+) ([0-9a-f]+)\s+(-|\d+)\t(.*)$/.exec(entry);
  if (!match || more.length > 0 || match[5] !== path)
    throw new Error(`${prefix} ${path} is not a file in the version ${story.head}.`);
  const [, mode, type, object, sizeText] = match;
  if (type !== "blob")
    throw new Error(`${prefix} ${path} is not a file; put files on a merge card, never a folder.`);
  if (mode === "120000")
    throw new Error(`${prefix} ${path} is a link; name the file it points to.`);
  const size = Number(sizeText);
  checkSize(path, size, STORY_REFUSED);
  if (story.base !== undefined) {
    const touched = await git(
      root.worktree,
      ["diff", "--name-only", story.base, story.head, "--", path],
      { env: LITERAL_PATHS },
    );
    if (!touched)
      throw new Error(
        `${prefix} the change does not touch ${path}; name a file the change adds or edits, or a file made from it with madeFrom.`,
      );
  }
  if (
    size < 1024 &&
    LFS_POINTER.test(
      await git(root.worktree, ["cat-file", "blob", object as string], { trim: false }),
    )
  )
    throw new Error(
      `${prefix} ${path} is a Git LFS pointer, not the file; put the file itself on the card with madeFrom.`,
    );
  const name = basename(path);
  checkName(name, kept, STORY_REFUSED);
  // The id is the content's: read it into a scratch copy first, then keep it under that id.
  const scratch = join(root.dir, `.${process.pid}-${Date.now()}.blob`);
  try {
    await writeGitBlob(root.worktree, object as string, scratch);
    const sha256 = await sha256OfFile(scratch);
    const file = await keepCopy({ path, name, size, sha256 }, root, kept, STORY_REFUSED, (part) =>
      rename(scratch, part),
    );
    return { ...file, project: path, from: story.head };
  } finally {
    await rm(scratch, { force: true });
  }
}

/**
 * A story's files at a pushed version, where the home republishes it
 * (docs/forge.md, "Files on a merge card"): each file in the change is read
 * again from `toHead` in the git folder `gitDir` answers and kept in the
 * home's own card copies; one gone from that version leaves the card. A
 * made file stays as it was, its version now an earlier one. A file that
 * cannot be read again stays as it was too, and its row says it is from an
 * earlier version: the republish refuses nothing.
 */
export async function retakeStoryFiles(
  files: readonly PresentationFile[],
  toHead: string,
  gitDir: () => Promise<string | undefined>,
  home: { dir: string; taskId: string },
): Promise<PresentationFile[]> {
  if (!files.some((file) => file.project !== undefined)) return [...files];
  const worktree = await gitDir().catch(() => undefined);
  // Each file in the change is read at the pushed version once, before anything is kept:
  // no entries means the version holds no such path and the row goes; a failed read
  // (undefined) proves nothing, so the file stays as it was.
  const rows: { file: PresentationFile; listed?: string[] }[] = [];
  for (const file of files) {
    const listed =
      worktree && file.project !== undefined
        ? await treeEntries(worktree, toHead, file.project).catch(() => undefined)
        : undefined;
    if (listed?.length !== 0) rows.push({ file, ...(listed ? { listed } : {}) });
  }
  const root =
    worktree && rows.some(({ listed }) => listed)
      ? await mkdir(home.dir, { recursive: true, mode: 0o700 }).then(
          () => ({ worktree, ...home, protectedPlaces: [] }),
          () => undefined,
        )
      : undefined;
  const kept: PresentationFile[] = [];
  for (const [index, { file, listed }] of rows.entries()) {
    if (!root || !listed || file.project === undefined) {
      kept.push(file);
      continue;
    }
    // Every other row on the card, kept or still to come, keeps its own id and name: Save finds a file by its id.
    const others = [...kept, ...rows.slice(index + 1).map((row) => row.file)];
    kept.push(
      await keepChangeFile(file.project, { head: toHead }, root, others, listed).catch((caught) => {
        console.warn("Could not take a story's file again at the pushed version", caught);
        return file;
      }),
    );
  }
  return kept;
}
