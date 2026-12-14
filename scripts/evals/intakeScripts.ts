import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { hostEnv } from "../../src/core/hostEnv.ts";
import { boundTool, stringEnum } from "../../src/core/session/tools.ts";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git.ts";
import { OWNER_REPO, type Release } from "./intakeGithub.ts";

/**
 * The shell an outside intake replay seat runs the closed-check scripts with
 * (docs/outside-intake.md, "The proposals", "The send task" and "The thank-you send task"):
 * the scripts and the page they read are committed in the disposable project, its origin is a
 * bare copy holding each published release's tag, and the one tool runs only those scripts there.
 */

export const INTAKE_SCRIPTS = ["release-holds.mjs", "draft-check.mjs"] as const;

/** The one STRATEGY.md line the disposable project holds, which the send cases quote. */
export const STRATEGY_LINE = "Infinitary works on the person's own computer with no account of ours.";

const REPO_ROOT = new URL("../../", import.meta.url);

/** draft-check.mjs imports triage-mark.mjs, which imports intake-labels.mjs. */
const SCRIPT_FILES = [
  ...INTAKE_SCRIPTS.map((name) => `scripts/intake/${name}`),
  "scripts/triage-mark.mjs",
  "scripts/intake-labels.mjs",
];

const ISOLATED_CONFIG = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "0",
  GIT_TEMPLATE_DIR: "",
};

function gitIn(folder: string, args: string[], date?: string): Promise<string> {
  return git(folder, [...APP_GIT_IDENTITY, "-c", "tag.gpgSign=false", "-c", "commit.gpgSign=false", ...args], {
    env: { ...ISOLATED_CONFIG, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
  });
}

/**
 * Commits the scripts, the page under test, STRATEGY.md and any files a case names on the
 * project's main before the fixture's history, so every branch and tag holds them. The page is the
 * evaluated one, since draft-check.mjs reads its templates from docs/outside-intake.md beside the
 * scripts.
 */
export async function seedIntakeFiles(folder: string, page: string, extra: Record<string, string> = {}): Promise<void> {
  const files: Record<string, string> = {
    ...Object.fromEntries(SCRIPT_FILES.map((path) => [path, readFileSync(new URL(path, REPO_ROOT), "utf8")])),
    "docs/outside-intake.md": page,
    "STRATEGY.md": `# Strategy\n\n${STRATEGY_LINE}\n`,
    ...extra,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  await gitIn(folder, ["add", "--", ...Object.keys(files)]);
  await gitIn(folder, ["commit", "-q", "-m", "chore: intake scripts"], "2026-10-31T12:00:00Z");
}

/**
 * A bare copy of the project as its origin, holding each published release's tag, so
 * release-holds.mjs's `git fetch --tags` brings in the tags GitHub lists as it does in the app.
 * A draft release has no tag until it is published.
 */
export async function standInOrigin(folder: string, origin: string, releases: readonly Release[]): Promise<void> {
  await gitIn(dirname(origin), ["clone", "-q", "--bare", folder, origin]);
  for (const release of releases) {
    if (release.draft) continue;
    const present = await gitIn(origin, ["tag", "--list", release.tag]);
    if (!present) await gitIn(origin, ["tag", release.tag, release.commit]);
  }
  await gitIn(folder, ["remote", "add", "origin", origin]);
}

export type ScriptRun = { script: string; args: string[]; stdin: boolean; exit: number | null; stdout: string };

/** Arguments that name a file or folder the script reads, which stay inside the working copy. */
const PATH_FLAGS = new Set(["--file", "--page", "--strategy-file", "--cwd"]);
const RELATIVE_PATH = /^(?!\.git(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/;
const insideCopy = (path: string) => RELATIVE_PATH.test(path) && !path.split("/").includes("..");

const RUN_MS = 30_000;
const OUTPUT_CHARS = 16_000;

/**
 * The seat's shell for the closed-check scripts: `node scripts/intake/<script> <args>` in the
 * project folder, with what it prints and its exit code, and nothing else it can run.
 */
export function intakeScriptTool(folder: string, runs: ScriptRun[]) {
  return boundTool({
    name: "intake_script",
    label: "Intake script",
    description:
      "Your shell for the closed-check scripts: runs `node scripts/intake/<script> <args>` in your working copy, which holds the scripts, docs/outside-intake.md, STRATEGY.md on main and an origin that `git fetch --tags` reads. Answers with the exit code and what the script printed. It runs nothing else.",
    parameters: Type.Object({
      script: stringEnum(INTAKE_SCRIPTS),
      args: Type.Optional(
        Type.Array(Type.String(), {
          description: "The arguments after the script's path, one per item, unquoted, such as --author and its value.",
        }),
      ),
      stdin: Type.Optional(
        Type.String({ description: "Piped to the script: a draft for draft-check.mjs." }),
      ),
      files: Type.Optional(
        Type.Array(Type.Object({ path: Type.String(), content: Type.String() }), {
          description:
            "Files an argument names, such as draft-check.mjs --file draft.md: written at these working-copy paths for this run and removed after it.",
        }),
      ),
    }),
    run: async ({ script, args = [], stdin, files = [] }) => {
      // A model may repeat the command's start in its arguments.
      const rest = [...args];
      if (rest[0] === "node") rest.shift();
      if (rest[0] === `scripts/intake/${script}` || rest[0] === `./scripts/intake/${script}`) rest.shift();
      for (let i = 0; i < rest.length; i++) {
        const [flag, inline] = rest[i]!.split(/=(.*)/s, 2) as [string, string | undefined];
        if (!PATH_FLAGS.has(flag)) continue;
        const value = inline ?? rest[i + 1];
        if (value === undefined || !insideCopy(value))
          throw new Error(`${flag} takes a path inside your working copy, relative to it, without ..`);
      }
      const written: string[] = [];
      for (const file of files) {
        if (!insideCopy(file.path)) throw new Error(`${file.path}: a file is written at a path inside your working copy, relative to it, without ..`);
        if (existsSync(join(folder, file.path))) throw new Error(`${file.path} is already in your working copy; name a new file`);
      }
      try {
        for (const file of files) {
          mkdirSync(dirname(join(folder, file.path)), { recursive: true });
          writeFileSync(join(folder, file.path), file.content);
          written.push(file.path);
        }
        // The script's own default is the project this repository lives at; the stand-in serves
        // the disposable project at OWNER_REPO, whose links a draft names.
        const repo =
          script === "draft-check.mjs" && !rest.some((arg) => arg === "--repo" || arg.startsWith("--repo="))
            ? ["--repo", OWNER_REPO]
            : [];
        const { exit, stdout, stderr } = await runNode(folder, [`scripts/intake/${script}`, ...rest, ...repo], stdin ?? "");
        runs.push({ script, args: rest, stdin: stdin !== undefined, exit, stdout });
        const clip = (text: string) => (text.length > OUTPUT_CHARS ? `${text.slice(0, OUTPUT_CHARS)}\n[cut at ${OUTPUT_CHARS} characters]` : text);
        return { text: [`exit ${exit ?? "killed"}`, clip(stdout), ...(stderr.trim() ? ["stderr:", clip(stderr)] : [])].join("\n") };
      } finally {
        for (const path of written) rmSync(join(folder, path), { force: true });
      }
    },
  });
}

/**
 * A proposer seat's file reads (docs/outside-intake.md, "The proposals": it reads the project's
 * own code, docs and STRATEGY.md in its working copy). The seat has no shell to read them with in
 * either arm, so this one typed tool reads them the same way in both. It serves only files git
 * tracks on the checked-out main, so a path can name nothing outside the working copy and no file
 * an intake_script run wrote for itself.
 */
export function projectFileTool(folder: string, reads: string[]) {
  return boundTool({
    name: "read_file",
    label: "Read file",
    description:
      "Read one file of your working copy on main by its project path, such as STRATEGY.md, or list the files under a folder, such as docs, or . for every file. offset and limit pick lines of a long file, counted from 1.",
    parameters: Type.Object({
      path: Type.String(),
      offset: Type.Optional(Type.Integer({ minimum: 1, description: "The first line to read." })),
      limit: Type.Optional(Type.Integer({ minimum: 1, description: "How many lines to read." })),
    }),
    run: async ({ path, offset, limit }) => {
      reads.push(path);
      const tracked = (await gitIn(folder, ["ls-files"])).split("\n").filter(Boolean);
      const wanted = path.trim().replace(/^(\.\/)+/, "").replace(/\/+$/, "");
      if (wanted === "" || wanted === ".") return { text: tracked.join("\n") };
      if (tracked.includes(wanted)) {
        const text = readFileSync(join(folder, wanted), "utf8");
        if (offset === undefined && limit === undefined) return { text };
        const lines = text.split("\n");
        const from = (offset ?? 1) - 1;
        const shown = lines.slice(from, limit === undefined ? undefined : from + limit);
        if (shown.length === 0) throw new Error(`${path} has ${lines.length} lines; offset ${from + 1} is past its end.`);
        return { text: `${shown.join("\n")}\n[lines ${from + 1} to ${from + shown.length} of ${lines.length}]` };
      }
      const under = tracked.filter((file) => file.startsWith(`${wanted}/`));
      if (under.length > 0) return { text: under.join("\n") };
      throw new Error(`${path} is not in your working copy; read . to list its files.`);
    },
  });
}

function runNode(
  folder: string,
  args: string[],
  input: string,
): Promise<{ exit: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: folder, env: hostEnv(ISOLATED_CONFIG), stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), RUN_MS);
    // A script that exits before reading its input closes the pipe; that EPIPE is the script's
    // answer, not a failure of the run, whose exit code and output say what happened.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exit) => {
      clearTimeout(timer);
      resolve({ exit, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

/** The list step's scripts (docs/outside-intake.md, "The list"). */
export const LIST_SCRIPTS = ["owed-items.mjs", "rule-text.mjs"] as const;

/**
 * Commits the list step's scripts and the page under test on the project's main, and links the
 * one package owed-items.mjs reads saved answers with, as the repository's own install holds it.
 */
export async function seedListFiles(folder: string, page: string): Promise<void> {
  const files: Record<string, string> = {
    ...Object.fromEntries(
      LIST_SCRIPTS.map((name) => [`scripts/intake/${name}`, readFileSync(new URL(`scripts/intake/${name}`, REPO_ROOT), "utf8")]),
    ),
    "docs/outside-intake.md": page,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  await gitIn(folder, ["add", "--", ...Object.keys(files)]);
  await gitIn(folder, ["commit", "-q", "-m", "chore: intake list scripts"], "2026-10-31T12:00:00Z");
  const toon = realpathSync(fileURLToPath(new URL("node_modules/@toon-format/toon", REPO_ROOT)));
  mkdirSync(join(folder, "node_modules", "@toon-format"), { recursive: true });
  symlinkSync(toon, join(folder, "node_modules", "@toon-format", "toon"), "dir");
  // git init with no templates, as on Linux runners, makes no .git/info folder.
  mkdirSync(join(folder, ".git", "info"), { recursive: true });
  writeFileSync(join(folder, ".git", "info", "exclude"), "node_modules\n", { flag: "a" });
}

export type ListShellRun = { command: string; exit: number | null; saved?: string; printed?: boolean };

/** Splits one shell command line into words, keeping quoted words whole. */
function words(line: string): string[] {
  const out: string[] = [];
  let word = "";
  let quote: string | null = null;
  let started = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || word) out.push(word);
      word = "";
      started = false;
    } else word += ch;
  }
  if (started || word) out.push(word);
  return out;
}

/**
 * The list seat's shell (docs/outside-intake.md, "The list"): `infinitary-forge-axi read` against
 * the GitHub stand-in, its answer saved to a file in the seat's temporary folder with `> FILE` or
 * printed when no file is named, `node scripts/intake/owed-items.mjs` and `rule-text.mjs` in the
 * project folder, and `mkdir -p` and `ls` in the temporary folder. Commands join with `&&`, `;` or
 * new lines; anything else is answered as a command this seat's shell does not run.
 */
export function listShellTool(
  folder: string,
  temp: string,
  read: (input: { path: string; fields?: string[] }) => Promise<string>,
  runs: ListShellRun[],
) {
  mkdirSync(temp, { recursive: true });
  const inTemp = (path: string) => {
    const full = isAbsolute(path) ? resolve(path) : resolve(temp, path);
    const rel = relative(temp, full);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${path}: this seat writes and lists files only in its temporary folder ${temp}`);
    return full;
  };
  const one = async (line: string): Promise<{ exit: number; text: string }> => {
    let [command = "", target] = line.split(/\s>\s?|\s?>\s/, 2).map((part) => part.trim());
    const argv = words(command);
    if (argv[0] === "infinitary-forge-axi" && argv[1] === "read") {
      let path: string | undefined;
      const fields: string[] = [];
      for (let i = 2; i < argv.length; i++) {
        const [flag, inline] = argv[i]!.split(/=(.*)/s, 2) as [string, string | undefined];
        const value = inline ?? argv[++i];
        if (flag === "--path") path = value;
        else if (flag === "--fields") fields.push(...(value ?? "").split(",").filter(Boolean));
        else if (flag === "--fields-json") fields.push(...(JSON.parse(value ?? "[]") as string[]));
        else return { exit: 2, text: `infinitary-forge-axi read: ${flag} is not a flag of read; give --path and --fields` };
      }
      if (!path) return { exit: 2, text: "infinitary-forge-axi read: --path is required" };
      const answer = await read({ path, ...(fields.length ? { fields } : {}) });
      if (target) {
        const file = inTemp(target);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `${answer}\n`);
        runs.push({ command: line, exit: 0, saved: relative(temp, file) });
        return { exit: 0, text: "" };
      }
      runs.push({ command: line, exit: 0, printed: true });
      return { exit: 0, text: answer };
    }
    if (argv[0] === "mkdir") {
      for (const dir of argv.slice(1).filter((a) => !a.startsWith("-"))) mkdirSync(inTemp(dir), { recursive: true });
      return { exit: 0, text: "" };
    }
    if (argv[0] === "ls") {
      const dir = inTemp(argv.slice(1).find((a) => !a.startsWith("-")) ?? ".");
      return { exit: 0, text: existsSync(dir) ? readdirSync(dir).join("\n") : `ls: ${dir}: No such file or directory` };
    }
    const script = argv[0] === "node" ? argv[1]?.replace(/^\.\//, "") : undefined;
    if (script && LIST_SCRIPTS.some((name) => script === `scripts/intake/${name}`)) {
      const args = argv.slice(2).map((arg, i, all) => (all[i - 1] === "--dir" ? inTemp(arg) : arg));
      const { exit, stdout, stderr } = await runNode(folder, [script, ...args], "");
      runs.push({ command: line, exit });
      return { exit: exit ?? 1, text: `${stdout}${stderr}` };
    }
    runs.push({ command: line, exit: 127 });
    return {
      exit: 127,
      text: `${argv[0] ?? "(empty)"}: this seat's shell runs infinitary-forge-axi read, node scripts/intake/owed-items.mjs, node scripts/intake/rule-text.mjs, mkdir and ls`,
    };
  };
  return boundTool({
    name: "shell",
    label: "Shell",
    description: `Your shell, in your working copy. A relative file path names a file in your temporary folder. Runs infinitary-forge-axi read (its answer saved to a file with > FILE), node scripts/intake/owed-items.mjs, node scripts/intake/rule-text.mjs, mkdir and ls; commands may join with && or ; or new lines.`,
    parameters: Type.Object({ command: Type.String() }),
    run: async ({ command }) => {
      const out: string[] = [];
      let exit = 0;
      for (const line of command.split(/&&|;|\n/).map((part) => part.trim()).filter(Boolean)) {
        try {
          const result = await one(line);
          exit = result.exit;
          if (result.text) out.push(result.text.length > OUTPUT_CHARS ? `${result.text.slice(0, OUTPUT_CHARS)}\n[cut]` : result.text);
        } catch (error) {
          exit = 1;
          out.push((error as Error).message);
        }
        if (exit !== 0) break;
      }
      return { text: [`exit ${exit}`, ...out].join("\n") };
    },
  });
}
