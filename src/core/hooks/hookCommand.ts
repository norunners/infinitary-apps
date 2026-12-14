import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix, resolve, sep, win32 } from "node:path";
import { HOOK_FILE_MAX_BYTES, type HookFile, type HookPart } from "@shared/hooks";
import { hostPlatform } from "../platform";

/**
 * The files a hook's command line names, and the line with each replaced by
 * a placeholder for its kept copy (docs/hooks.md, "Kept copies"): only a
 * copy of what the person approved runs, never the file as it is later.
 *
 * A file counts when a word of the line, quotes taken off, resolves to a
 * regular file under the home folder or the project's folder: an absolute
 * path, one under `~`, `$HOME` or `$CLAUDE_PROJECT_DIR` (in Claude Code's
 * documented form `"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh` too), or a
 * relative path, which Claude Code runs from the project's folder. A word
 * that names a file from the project's folder and is not kept so marks the
 * hook `unkept`, since it would run what the crewmate's working copy holds:
 * one under `$CLAUDE_PROJECT_DIR`, `./` or `../` anywhere in the line, or a
 * relative path where the line names a program to run or the script a shell
 * or interpreter runs (`.claude/hooks/guard.sh`, `bash scripts/check.sh`),
 * in a user hook or missing from the project's folder. Other relative
 * arguments, such as `eslint src/`, are what a program reads, which is not
 * pinned.
 */

export type HookPlaces = {
  home: string;
  /** The project's own folder, for a project's hook; never a task's working copy. */
  project?: string;
};

/** A run of characters a shell reads as one word's text, quotes and expansions of the two folders included. */
const WORD = /(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|<>()`'"])+/g;

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** A word's text with its quotes taken off. */
function unquoted(word: string): string {
  let text = "";
  for (const piece of word.match(/"[^"]*"|'[^']*'|[^'"]+/g) ?? []) {
    if (piece.startsWith("'")) text += piece.slice(1, -1);
    else text += piece.startsWith('"') ? piece.slice(1, -1) : piece;
  }
  return text;
}

/**
 * A word that names a file from the project's folder, which a crewmate's
 * hook would read from its working copy, where the crewmate writes, unless
 * a kept copy runs in its place.
 */
function fromProject(word: string, runs: boolean): boolean {
  const text = unquoted(word);
  if (/^(?:\$\{CLAUDE_PROJECT_DIR\}|\$CLAUDE_PROJECT_DIR\b|\.\.?\/)/.test(text)) return true;
  return runs && text.includes("/") && !isAbsolute(text) && !/^(?:~|\$)/.test(text);
}

/**
 * Programs whose first argument that is not an option is the script they
 * run, each with its options after which it runs code given inline or a
 * module instead.
 */
const RUNS_SCRIPT = new Map<string, readonly string[]>([
  ...["sh", "bash", "zsh", "dash"].map((shell): [string, string[]] => [shell, ["-c"]]),
  ["node", ["-e", "-p", "--eval", "--print"]],
  ["bun", ["-e", "-p", "--eval", "--print"]],
  ["python", ["-c", "-m"]],
  ["python3", ["-c", "-m"]],
  ["ruby", ["-e"]],
  ["perl", ["-e", "-E"]],
]);

/**
 * Whether `option` is one of `options`, alone or within a cluster of short
 * options such as `-lc` or `-ne`, where the code still follows.
 */
function inlineCode(option: string, options: readonly string[]): boolean {
  if (options.includes(option)) return true;
  if (!/^-[A-Za-z]{2,}$/.test(option)) return false;
  return options.some((one) => /^-[A-Za-z]$/.test(one) && option.includes(one[1] ?? ""));
}

/**
 * Each word of a command line with whether the line runs it: a program, at
 * the line's start and after each `;`, `&`, `|`, `(` or line break, never
 * after a redirection such as `&>` or `2>&1`, or the script a shell or
 * interpreter it names runs. Code given inline, as `bash -c` or `node -e`
 * takes it, is the command's own text, kept whole. A program is looked up
 * by its file name, a Windows path's and `.exe` included.
 */
function* lineWords(command: string): Generator<{ word: string; index: number; runs: boolean }> {
  let end = 0;
  let script: readonly string[] | undefined;
  for (const match of command.matchAll(WORD)) {
    const word = match[0];
    const index = match.index ?? 0;
    const gap = command.slice(end, index).replace(/&>>?|>>?&|<&/g, "");
    const program = end === 0 ? /^\s*$/.test(gap) : /[;&|(\n]/.test(gap);
    const runs = program || (script !== undefined && !word.startsWith("-"));
    if (program) script = RUNS_SCRIPT.get(win32.basename(unquoted(word)).replace(/\.exe$/i, ""));
    else if (runs || (script && inlineCode(unquoted(word), script))) script = undefined;
    end = index + word.length;
    yield { word, index, runs };
  }
}

/** A word's text with its quotes taken off and the two folders' names expanded; undefined when it expands anything else. */
function wordPath(word: string, places: HookPlaces): string | undefined {
  const text = unquoted(word);
  const project = places.project;
  const expanded = text
    .replace(/^~(?=\/|$)/, places.home)
    .replace(/\$\{HOME\}|\$HOME\b/g, places.home)
    .replace(/\$\{CLAUDE_PROJECT_DIR\}|\$CLAUDE_PROJECT_DIR\b/g, project ?? "\u0000");
  if (expanded.includes("\u0000") || expanded.includes("$")) return undefined;
  if (!expanded.includes("/") && !expanded.includes(sep)) return undefined;
  if (expanded.startsWith("-")) return undefined;
  return isAbsolute(expanded)
    ? resolve(expanded)
    : project
      ? resolve(project, expanded)
      : undefined;
}

const under = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}${sep}`);

function readFile(path: string): { data: Buffer; exec: boolean } | "large" | undefined {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return undefined;
    if (stat.size > HOOK_FILE_MAX_BYTES) return "large";
    return { data: readFileSync(path), exec: (stat.mode & 0o111) !== 0 };
  } catch {
    return undefined;
  }
}

/** The files a command names and its parts, each file read now. */
export function hookCommandFiles(
  command: string,
  places: HookPlaces,
): {
  files: (HookFile & { data: Buffer })[];
  parts: HookPart[];
  large: boolean;
  /** A word names a file from the project's folder that has no kept copy, so it would run from the working copy. */
  unkept: boolean;
} {
  const files: (HookFile & { data: Buffer })[] = [];
  const parts: HookPart[] = [];
  let large = false;
  let unkept = false;
  let at = 0;
  for (const { word, index: start, runs } of lineWords(command)) {
    const path = wordPath(word, places);
    const inside =
      path !== undefined &&
      (under(path, places.home) || (places.project !== undefined && under(path, places.project)));
    const read = inside && path ? readFile(path) : undefined;
    if (read === "large") large = true;
    if (!path || !read || read === "large") {
      if (fromProject(word, runs)) unkept = true;
      continue;
    }
    if (start > at) parts.push(command.slice(at, start));
    let index = files.findIndex((file) => file.path === path);
    if (index < 0) {
      files.push({
        path,
        sha256: sha256(read.data),
        size: read.data.length,
        exec: read.exec,
        data: read.data,
      });
      index = files.length - 1;
    }
    parts.push({ file: index });
    at = start + word.length;
  }
  if (at < command.length) parts.push(command.slice(at));
  return { files, parts, large, unkept };
}

/**
 * Why an organization's hook command cannot run as written, or undefined
 * when it can (docs/hooks.md, "An organization's hooks"): each program the
 * line runs, and each script a shell or interpreter it names runs, must be
 * an absolute path the administrator installed, and no word may name a
 * file from the project's folder, since the crewmate's working copy would
 * decide what runs.
 */
export function organizationCommandProblem(
  command: string,
): "not-absolute" | "working-copy" | undefined {
  const absolute = (word: string) => {
    const text = unquoted(word);
    return posix.isAbsolute(text) || /^(?:[A-Za-z]:[\\/]|\\\\)/.test(text);
  };
  let any = false;
  for (const { word, runs } of lineWords(command)) {
    any = true;
    if (fromProject(word, runs)) return "working-copy";
    if (runs && !absolute(word)) return "not-absolute";
  }
  return any ? undefined : "not-absolute";
}

/** A path as one shell word, in single quotes. */
export function shellWord(path: string, platform: NodeJS.Platform = hostPlatform()): string {
  if (platform === "win32") return `"${path.replace(/"/g, '""')}"`;
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * The command line that runs, each file part naming its kept copy (`copy`
 * gives a file index's path), or undefined when a copy is missing.
 */
export function runLine(
  parts: readonly HookPart[],
  copy: (index: number) => string | undefined,
  platform: NodeJS.Platform = hostPlatform(),
): string | undefined {
  let line = "";
  for (const part of parts) {
    if (typeof part === "string") {
      line += part;
      continue;
    }
    const path = copy(part.file);
    if (!path) return undefined;
    line += shellWord(path, platform);
  }
  return line;
}

/** Where a kept copy sits under a folder of copies: its fingerprint, then its own name. */
export function keptCopyPath(root: string, file: { sha256: string; name: string }): string {
  return join(root, file.sha256, file.name);
}
