import { closeSync, openSync, readSync, statSync } from "node:fs";
import { resolve as resolvePath, win32 } from "node:path";
import { hostPlatform } from "../../../platform";
import { findOnPath, isExecutable } from "../../../userBin";

/**
 * The file an MCP server's program is, found before it starts
 * (docs/integrations.md, "MCP servers"). The MCP client starts it through
 * cross-spawn, which on Windows starts an .exe or .com itself, runs a .bat
 * or .cmd through cmd.exe, and runs a file whose first line is `#!` through
 * the interpreter that line names; any other file it hands to cmd.exe,
 * which opens it with whatever app Windows keeps for its kind, or asks the
 * person to pick one. So on Windows such a file is refused here, before
 * anything starts.
 */

export type ProgramFound =
  | { found: string }
  | { missing: true }
  /** A file Windows would open with an app rather than start, on Windows only. */
  | { opensWithApp: string };

export type ProgramLook = {
  /** The folder a relative path is read from: the person's home folder. */
  cwd: string;
  /** The program's environment: its `PATH`, and on Windows its `PATHEXT`. */
  env: NodeJS.ProcessEnv;
  platform?: string;
  /**
   * The start of the regular file at `path`, or undefined when there is
   * none; read on Windows only, where tests answer it for a Windows
   * computer's folders.
   */
  head?: (path: string) => string | undefined;
};

export function findProgram(command: string, look: ProgramLook): ProgramFound {
  if ((look.platform ?? hostPlatform()) === "win32") return findOnWindows(command, look);
  const program = command.includes("/")
    ? resolvePath(look.cwd, command)
    : findOnPath(command, look.env);
  return program && isExecutable(program) ? { found: program } : { missing: true };
}

/** Endings cross-spawn starts without handing the file to an app: itself, or cmd.exe for a batch file. */
const STARTS = /\.(?:exe|com|bat|cmd)$/i;
/** The endings Windows tries a bare name with when its PATHEXT is unset. */
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

/**
 * As Windows finds a program: a command with a slash, a backslash or a
 * drive letter is a path, anything else a name looked for in each folder
 * of PATH, in order. In each place the name is tried with each ending of
 * PATHEXT, as cmd.exe and cross-spawn try it, and by itself: first when
 * it has an ending of its own, such as node.exe, and last otherwise, so
 * `npx` is the npx.cmd beside Node's shell script of the same name, the
 * file cross-spawn would run.
 */
function findOnWindows(command: string, look: ProgramLook): ProgramFound {
  const head = look.head ?? fileHead;
  const path = /[\\/]/.test(command) || /^[A-Za-z]:/.test(command);
  const places = path
    ? [win32.resolve(look.cwd, command)]
    : windowsVariable(look.env, "PATH")
        .split(win32.delimiter)
        .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
        .filter((entry) => win32.isAbsolute(entry))
        .map((dir) => win32.join(dir, command));
  const endings = (windowsVariable(look.env, "PATHEXT") || DEFAULT_PATHEXT)
    .split(";")
    .filter((ending) => ending.startsWith("."));
  let opens: string | undefined;
  for (const place of places) {
    const withEndings = endings.map((ending) => `${place}${ending.toLowerCase()}`);
    const names = win32.extname(place) ? [place, ...withEndings] : [...withEndings, place];
    for (const name of names) {
      const start = head(name);
      if (start === undefined) continue;
      if (STARTS.test(name) || interpreterOf(start)) return { found: name };
      opens ??= name;
    }
  }
  return opens ? { opensWithApp: opens } : { missing: true };
}

/** A variable by its name in any case, as Windows reads one: a copied environment may say `Path`. */
function windowsVariable(env: NodeJS.ProcessEnv, name: string): string {
  if (env[name] !== undefined) return env[name] ?? "";
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name);
  return (key === undefined ? undefined : env[key]) ?? "";
}

/** How much of a file cross-spawn reads for its `#!` line. */
const HEAD_BYTES = 150;

/**
 * The interpreter a file's `#!` line names, read as cross-spawn reads it
 * (its `shebang-command`): the name after `env`, or the last part of the
 * path with its one argument. Empty for a line that names none, which
 * cross-spawn then hands to cmd.exe as it would a file with no such line.
 */
function interpreterOf(start: string): string {
  const line = /^#!(.*)/.exec(start)?.[0];
  if (line === undefined) return "";
  const [path = "", argument] = line.replace(/#! ?/, "").split(" ");
  const binary = path.split("/").pop() ?? "";
  if (binary === "env") return argument ?? "";
  return argument ? `${binary} ${argument}` : binary;
}

/**
 * The start of a regular file, enough to read its `#!` line, or undefined
 * when there is no file this account can read there.
 */
function fileHead(path: string): string | undefined {
  try {
    if (!statSync(path).isFile()) return undefined;
    const handle = openSync(path, "r");
    try {
      const bytes = Buffer.alloc(HEAD_BYTES);
      const read = readSync(handle, bytes, 0, HEAD_BYTES, 0);
      return bytes.subarray(0, read).toString();
    } finally {
      closeSync(handle);
    }
  } catch {
    return undefined;
  }
}
