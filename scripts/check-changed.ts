import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { matchesGlob, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { batchBase } from "./affected-phone.ts";
import { checkCommands } from "./check.ts";
import { writeCompiledMessages } from "./generate-messages.ts";
import {
  checkChangedLanes,
  checkChangedNeeds,
  HEAVY_RUN_NEEDS,
  ownHoldPayload,
  passHold,
  takeHeavyRunPlace,
  thisRun,
} from "./heavy-run-place.ts";
import { jobCores, jobMemory } from "./job-cores.ts";
import { rebaseRecheck, recordProof, workingTree } from "./rebase-recheck.ts";

/**
 * The quick check a crewmate runs before every push (INF-2588's report, fix 1;
 * INF-2674's typecheck fix; INF-2970's fix to run the pull request check's
 * lints here too): Biome on only the files this branch changed, the adherence
 * lint on its renderer files, every node script `pnpm check` runs (the
 * project lints and the generated-file checks), the release-notes check the
 * pull request runs first, the size headroom, the phone contract flag, and the whole-project
 * typecheck. Each step measures from the base the branch check would
 * (`changeBase`). After a rebase that brought in only others' changes since its
 * last pass it re-checks only what that rebase changed (`rebase-recheck.ts`).
 * Together they take
 * seconds, so they run side by side, as many at once as the job has cores and
 * the computer's memory holds (`quickCheckLanes`), and print in order. It is
 * not gated by CI mode, so the Mac mini can
 * run it; the full lint and the typecheck also stay in the branch check's
 * `code-checks` job (INF-2074, docs/testing.md "Where the heavy checks
 * run").
 */
// Its stderr rides a failure's message, so a probe that misses prints nothing.
const git = (args: string[], cwd?: string) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/**
 * The commit the branch grew from: its merge base with main, or HEAD's own
 * commit in a checkout with no main to compare with, such as the main
 * check's one-commit checkout of a push, where nothing is committed since.
 */
export function baseRef(cwd?: string): string {
  for (const ref of ["origin/main", "main"]) {
    try {
      return git(["merge-base", "HEAD", ref], cwd);
    } catch {
    }
  }
  return git(["rev-parse", "HEAD"], cwd);
}

/**
 * How long the listing of origin's batch and practice versions may take. It
 * answers in about a second; a network that never answers must not hold the
 * check before every push.
 */
const LIST_TIMEOUT_MS = 10_000;

/**
 * The batch branches' and practice versions' commits origin lists, or why it
 * could not list them. The fetch the batch line names for a practice version,
 * `git fetch origin refs/infinitary/practice/<id>`, keeps no ref of it, so
 * only origin can say a commit is one, as it does for the branch check's
 * `Find the change's base` step.
 */
export function listedVersions(cwd?: string): { versions: string[] } | { unread: string } {
  try {
    const listed = execFileSync(
      "git",
      ["ls-remote", "origin", "refs/heads/infinitary-batch/*", "refs/infinitary/practice/*"],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: LIST_TIMEOUT_MS,
      },
    );
    return { versions: listed.split("\n").map((line) => line.split("\t")[0] ?? "").filter(Boolean) };
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message?: string };
    const said = `${stderr ?? ""}`.trim() || message || String(error);
    return { unread: said.split("\n").find(Boolean) ?? said };
  }
}

/**
 * The commit every step measures from, as the branch check's `Find the change's
 * base` step finds it (docs/testing.md, "A pushed branch"): where the branch
 * left main, or the newest batch or practice version the branch holds that
 * holds that commit, so a branch rebuilt on one is judged on its own commits
 * alone. `baseRef` stays the merge base for the other scripts that call it: in
 * a checkout of a batch version itself, the batch branch's ref would make the
 * base the very version checked. GitHub's record of earlier batch versions
 * needs a run's token, so it is not read here.
 */
export function changeBase(cwd?: string): { base: string; batch?: string; unread?: string } {
  const left = baseRef(cwd);
  // No version can sit between a branch with no commit of its own and main.
  if (left === git(["rev-parse", "HEAD"], cwd)) return { base: left };
  const listed = listedVersions(cwd);
  const found = batchBase(left, "HEAD", (args) => git(args, cwd), undefined, "versions" in listed ? listed.versions : []);
  return "unread" in listed ? { ...found, unread: listed.unread } : found;
}

/** Files that exist now and differ from the branch's base, committed or not. */
export function changedFiles(base = baseRef()): string[] {
  const tracked = git(["diff", "--name-only", "--diff-filter=ACMR", base]).split("\n");
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n");
  return [...new Set([...tracked, ...untracked])].filter(Boolean);
}

/**
 * The languages Biome formats and lints; any other file Biome skips, as
 * `--files-ignore-unknown=true` says. Markdown is absent on purpose: Biome
 * checks 0 of a changed `.md` though its `files.includes` lists `*.md`.
 */
const BIOME_EXTENSIONS = /\.(?:[cm]?[jt]sx?|jsonc?|css|html)$/;

/**
 * The changed files a full check's lint reads: those Biome checks (its
 * `files.includes` globs, read from biome.json so they cannot drift, and a
 * language it knows) and the renderer files the adherence lint reads. Only
 * these size the place: a change of many docs, workflows or images lints a
 * handful of files (INF-11058's review, fix 2). A `!` glob excludes, as in Biome.
 */
export function lintedFiles(files: readonly string[], includes: readonly string[]): string[] {
  const allowed = includes.filter((glob) => !glob.startsWith("!"));
  const excluded = includes.filter((glob) => glob.startsWith("!")).map((glob) => glob.slice(1));
  const read = (file: string) =>
    BIOME_EXTENSIONS.test(file) &&
    allowed.some((glob) => matchesGlob(file, glob)) &&
    !excluded.some((glob) => matchesGlob(file, glob) || matchesGlob(file, `${glob}/**`));
  return files.filter((file) => read(file) || /^src\/renderer\/.*\.tsx?$/.test(file));
}

/**
 * The node scripts `pnpm check` runs after its whole-project Biome, read from
 * package.json (`checkCommands`) so a lint added there runs here too. `checks-mode.ts` is left
 * out: it is the CI-mode refusal this quick check exists to step around, and
 * so is the build of the catalogs' compiled modules, which runs first, before
 * the steps that read them start side by side.
 */
export function checkScripts(check: string): string[][] {
  return checkCommands(check)
    .filter(([program, script]) => program === "node" && script?.startsWith("scripts/"))
    .filter(([, script]) => script !== "scripts/checks-mode.ts")
    .filter(([, script, flag]) => !(script === "scripts/generate-messages.ts" && flag === "--compiled"))
    .map(([, ...args]) => args);
}

export interface Step {
  label: string;
  command: string;
  args: string[];
}

/**
 * Biome on every changed file, so Biome's own configuration picks which of
 * them it checks, as it does for the whole-project Biome in `pnpm check`: its
 * `files.includes` and the languages it knows. A list of extensions here
 * dropped .mjs sources, so a formatting slip in one passed this
 * check and failed the pull request's (INF-3297).
 */
export function biomeStep(files: string[]): Step | undefined {
  if (!files.length) return undefined;
  return {
    label: "biome",
    command: "pnpm",
    args: [
      "exec",
      "biome",
      "check",
      "--no-errors-on-unmatched",
      "--files-ignore-unknown=true",
      ...files,
    ],
  };
}

function run(
  step: Step,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ step: Step; ok: boolean; output: string }> {
  return new Promise((done) => {
    const child = spawn(step.command, step.args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => done({ step, ok: false, output: `${output}${error.message}\n` }));
    child.on("close", (status) => done({ step, ok: status === 0, output }));
  });
}

/**
 * The steps side by side, `atOnce` of them at a time, answered in the steps'
 * own order. Started all at once they are about thirty programs, the
 * typecheck among them, and they hold more memory than a small computer
 * has: on the two-processor Linux runner the kernel ended the largest test
 * beside the test that runs this command.
 */
export async function sideBySide<Result>(
  steps: readonly Step[],
  atOnce: number,
  start: (step: Step) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  const waiting = [...steps.entries()];
  const lane = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift())
      results[next[0]] = await start(next[1]);
  };
  await Promise.all(Array.from({ length: Math.max(1, atOnce) }, lane));
  return results;
}

/**
 * The memory one lane may need: room for the largest step, the typecheck
 * from a cold start, which peaked at 1.9 GB on an arm64 Linux guest and on a
 * Mac. Each generated-file check that loads the app through a Vite module
 * runner peaks near 0.9 GB, so a lane per core is not enough of a bound.
 */
export const LANE_MEMORY_BYTES = 2 * 1024 ** 3;

/**
 * How many steps run at once: one for each core the job has and for each
 * `LANE_MEMORY_BYTES` of the computer's memory, whichever gives fewer, and
 * always one. INF-5001: by cores alone the quick check ran eleven steps at once
 * on the compute Macs' Linux guests, which have 11 cores and 9 GB with no
 * swap. Beside the three files the integration cohort ran with
 * tests/checks-mode.test.ts, the guest ran out of memory, and the generated
 * contract's check stopped at Vite's 60-second module fetch.
 */
export function quickCheckLanes({ cores, memoryBytes }: { cores: number; memoryBytes: number }): number {
  return Math.max(1, Math.min(cores, Math.floor(memoryBytes / LANE_MEMORY_BYTES)));
}

/**
 * The steps that re-check a working copy after a rebase that brought in only
 * others' changes. A file of the branch's own whose content the rebase changed
 * gets every step a full check runs, since the project's own scripts read
 * files across the project and none says which it read. Otherwise the files
 * stand as the pass checked them, and only the typecheck runs: with the
 * compiler's saved state from that pass, it re-checks just the files the
 * rebase changed and the files that import them.
 */
export function recheckSteps(recheck: { moved: boolean; changed: readonly string[] }): "full" | "typecheck" | "none" {
  if (recheck.changed.length) return "full";
  return recheck.moved ? "typecheck" : "none";
}

const TYPECHECK: Step = { label: "typecheck", command: "node", args: ["scripts/typecheck.ts", "--pretty"] };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Its own hold's payload is this script started again, after these lines were already said.
  const say = ownHoldPayload() ? () => {} : (line: string) => console.log(line);
  const { base, batch, unread } = changeBase();
  if (unread)
    say(
      `check:changed: could not list origin's batch and practice versions (${unread}), so only the batch branches this copy holds can move the base`,
    );
  if (batch)
    say(
      `check:changed: this branch is built on the batch or practice version ${batch.slice(0, 10)}, so every step measures from it, as the branch check does`,
    );
  const tree = workingTree();
  const recheck = process.argv.includes("--full")
    ? ({ kind: "full", reason: "--full asked for it" } as const)
    : rebaseRecheck(base, tree);
  const scope = recheck.kind === "rebase" ? recheckSteps(recheck) : "full";
  const all = changedFiles(base);
  // A rebase re-check lints only the files whose content the rebase changed.
  const files = recheck.kind === "rebase" ? recheck.changed : all;
  const renderer = files.filter((file) => /^src\/renderer\/.*\.tsx?$/.test(file));
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts as Record<string, string>;
  say(`check:changed: ${all.length} changed file(s)`);
  if (recheck.kind === "full") say(`check:changed: full check, because ${recheck.reason}`);
  else {
    const pass = `the pass at ${recheck.proof.slice(0, 10)}`;
    say(
      scope === "none"
        ? `check:changed: nothing changed since ${pass}, so that pass stands`
        : `check:changed: since ${pass} a rebase brought in only others' changes; ${
            scope === "typecheck"
              ? "it changed none of this branch's files, so only the typecheck runs"
              : `it changed ${files.length} of this branch's file(s), so the full check runs, linting only those: ${files.join(", ")}`
          }`,
    );
  }
  const biomeIncludes = JSON.parse(readFileSync("biome.json", "utf8")).files.includes as string[];
  const needs = checkChangedNeeds(scope, lintedFiles(files, biomeIncludes).length);
  const place = needs ? await takeHeavyRunPlace("check-changed", { needs, rerun: thisRun() }) : { close() {} };
  try {
    if (scope !== "none") writeCompiledMessages();
    const steps: Step[] = [];
    if (scope === "typecheck") steps.push(TYPECHECK);
    if (scope === "full") {
      const biome = biomeStep(files);
      if (biome) steps.push(biome);
      if (renderer.length)
        steps.push({
          label: "adherence",
          command: "pnpm",
          args: [
            "exec",
            "eslint",
            "--config",
            "eslint.adherence.config.mjs",
            "--no-config-lookup",
            ...renderer,
          ],
        });
      for (const args of checkScripts(scripts.check ?? ""))
        steps.push({ label: args.join(" "), command: "node", args });
      // The pull request's first step. It reads commits, so it waits for the
      // branch's first one; before that there is nothing to push.
      if (base !== git(["rev-parse", "HEAD"]))
        steps.push({
          label: "release notes",
          command: "node",
          args: ["scripts/release-notes.ts", "change", "--base", base],
        });
      else console.log("check:changed: no commit since the base yet, so the release-notes check waits");
      // The branch check's size headroom, against the same base, uncommitted
      // edits included.
      steps.push({
        label: "size headroom",
        command: "node",
        args: ["scripts/file-sizes.ts", "--headroom", "--base", base],
      });
      // The phone contract flag, which names the phone build a moved major or
      // view floor needs before the next alpha; it prints and never fails.
      steps.push({
        label: "phone contract",
        command: "node",
        args: ["scripts/phone-contract-flag.ts", "--base", base],
      });
      // Called directly, not through `pnpm typecheck`, which CI mode refuses.
      steps.push(TYPECHECK);
    }
    const lanes = place.needs
      ? checkChangedLanes(place.needs)
      : place.hold
        ? checkChangedLanes(needs ?? HEAVY_RUN_NEEDS["check-changed"])
        : quickCheckLanes({ cores: jobCores(), memoryBytes: jobMemory() });
    // The raw-words lint reads the branch check's base from CHANGE_BASE, as that
    // check's own steps do.
    const childEnv = {
      ...process.env,
      CHANGE_BASE: base,
      ...(place.hold ? passHold(place.hold) : {}),
    };
    const results = await sideBySide(steps, lanes, (step) => run(step, childEnv));
    for (const { step, ok, output } of results) {
      process.stdout.write(output);
      if (!ok) console.error(`check:changed: ${step.label} failed`);
    }
    const passed = results.every((result) => result.ok);
    // Only a pass is kept, so a failure always leaves the last pass to compare with.
    if (passed)
      try {
        recordProof(base, tree);
      } catch (error) {
        console.log(
          `check:changed: passed, but could not keep this pass for a later re-check: ${String(error)}`,
        );
      }
    process.exitCode = passed ? 0 : 1;
  } finally {
    place.close();
  }
}
