import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
 * Commits the scripts, the page under test and STRATEGY.md on the project's main before the
 * fixture's history, so every branch and tag holds them. The page is the evaluated one, since
 * draft-check.mjs reads its templates from docs/outside-intake.md beside the scripts.
 */
export async function seedIntakeFiles(folder: string, page: string): Promise<void> {
  const files: Record<string, string> = {
    ...Object.fromEntries(SCRIPT_FILES.map((path) => [path, readFileSync(new URL(path, REPO_ROOT), "utf8")])),
    "docs/outside-intake.md": page,
    "STRATEGY.md": `# Strategy\n\n${STRATEGY_LINE}\n`,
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
