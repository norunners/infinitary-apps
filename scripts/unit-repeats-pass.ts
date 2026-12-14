import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MAC_UNIT_FILES } from "./mac-unit-tests.ts";

/**
 * What `pnpm test:repeats` keeps of its last full pass, and what a later run
 * still has to run beside it (docs/testing.md, "This project's rulings on
 * tests", INF-11899's part d).
 *
 * The record is a file in the working copy's own git folder, so it is never
 * committed and each working copy of one repository keeps its own. It names
 * the tree of the working copy the run started from, uncommitted and untracked
 * files included, and the selection that stands there: each file either ran in
 * that run or was reused from an earlier pass that nothing changed since
 * reaches.
 */
export const PASS_FILE = "unit-repeats-pass.json";

export type RecordedPass = {
  /** The commit checked out when the run started, for the output only. */
  head: string;
  /** The working copy's tree when the run started: what the difference is read from. */
  tree: string;
  /** When the run passed, as an ISO time. */
  at: string;
  /** Edited test files whose three rounds stand at `tree`: run in this run, or reused unchanged and unreached. */
  repeat: string[];
  /** Unedited readers whose one round stands at `tree`, the same way. */
  once: string[];
};

const git = (args: string[], cwd: string) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export function passFile(cwd: string): string {
  return resolve(cwd, git(["rev-parse", "--git-path", PASS_FILE], cwd));
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** The kept pass, or undefined when there is none or it does not read as one. */
export function readPass(cwd: string): RecordedPass | undefined {
  const file = passFile(cwd);
  if (!existsSync(file)) return undefined;
  try {
    const pass = JSON.parse(readFileSync(file, "utf8")) as Partial<RecordedPass>;
    if (
      typeof pass.head === "string" &&
      typeof pass.tree === "string" &&
      typeof pass.at === "string" &&
      strings(pass.repeat) &&
      strings(pass.once)
    )
      return pass as RecordedPass;
  } catch {}
  return undefined;
}

/** Keep a pass. Written beside and renamed into place, so an interrupted write leaves the earlier pass whole. */
export function writePass(pass: RecordedPass, cwd: string): void {
  const file = passFile(cwd);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(pass, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The paths whose content differs between two trees, or undefined when either cannot be read. */
export function treeDifference(from: string, to: string, cwd: string): string[] | undefined {
  try {
    return git(["diff", "--name-only", "--no-renames", from, to], cwd)
      .split("\n")
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

/**
 * Files every Vitest run reads without a test importing them, so the selector
 * never names their readers: the installed packages, Vitest's own settings,
 * and each file those settings name by a `./` path (their imports, the global
 * setup and every project's setup files). A difference touching one of them
 * makes the kept pass prove nothing.
 */
export function wholeRunFiles(cwd: string): string[] {
  const config = "vitest.config.ts";
  const named = existsSync(resolve(cwd, config))
    ? [...readFileSync(resolve(cwd, config), "utf8").matchAll(/["']\.\/([^"'\s]+\.[cm]?[jt]sx?)["']/g)].map(
        (match) => match[1] as string,
      )
    : [];
  return [...new Set(["package.json", "pnpm-lock.yaml", config, ...named])].sort();
}

export type Narrowed =
  | {
      kind: "narrowed";
      /** What still runs: edited files whose content or selection changed get three rounds; the rest of what the difference reaches, one. */
      repeat: string[];
      once: string[];
      onMac: string[];
      /** Selected files whose kept pass stands. */
      reused: string[];
    }
  | { kind: "whole"; reason: string };

/**
 * What a run still has to run beside a kept pass, given the paths that
 * changed since it (`since`) and the selector's readers of those paths
 * (`reach`, the same `directUnitReach` that chose the selection).
 *
 * A pass counts only for a file nothing changed since reaches: its own
 * content, or a file the selector says it reads. An edited file gets three
 * fresh rounds again when its content changed or it was not among the files
 * that passed three rounds; an edited file whose content is as it passed but
 * which reads something that changed runs once, beside the readers, since its
 * three rounds already tested that content.
 */
export function narrowToPass(
  selection: { repeat: readonly string[]; once: readonly string[] },
  pass: Pick<RecordedPass, "repeat" | "once">,
  since: readonly string[],
  reach: (changed: readonly string[]) => readonly string[],
  whole: readonly string[] = [],
): Narrowed {
  const touched = since.filter((path) => whole.includes(path));
  if (touched.length > 0)
    return {
      kind: "whole",
      reason: `${touched.join(", ")} changed since, and every test run reads ${touched.length === 1 ? "it" : "them"}`,
    };
  const changed = new Set(since);
  const reached = new Set([...since, ...reach(since)]);
  const threeRounds = new Set(pass.repeat);
  const passed = new Set([...pass.repeat, ...pass.once]);
  const repeat = selection.repeat.filter((file) => changed.has(file) || !threeRounds.has(file));
  const once = [
    ...selection.once.filter((file) => reached.has(file) || !passed.has(file)),
    ...selection.repeat.filter((file) => !repeat.includes(file) && reached.has(file)),
  ].toSorted();
  const runs = new Set([...repeat, ...once]);
  const mac = new Set<string>(MAC_UNIT_FILES);
  return {
    kind: "narrowed",
    repeat,
    once,
    onMac: [...runs].filter((file) => mac.has(file)).toSorted(),
    reused: [...selection.repeat, ...selection.once].filter((file) => !runs.has(file)).toSorted(),
  };
}
