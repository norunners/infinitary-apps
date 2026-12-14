import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runKeepingPass, SELECTOR_GATES } from "../scripts/unit-repeats.ts";
import {
  narrowToPass,
  PASS_FILE,
  type RecordedPass,
  readPass,
  treeDifference,
  wholeRunFiles,
  writePass,
} from "../scripts/unit-repeats-pass.ts";

/**
 * INF-11899 part d-incremental-repeats: a full `pnpm test:repeats` pass is kept, and a later run runs only what the
 * difference since it reaches (docs/testing.md, "This project's rulings on tests"): "A pass at an earlier version counts
 * only for the tests that nothing changed since reaches", an edited test reruns its three rounds when its content
 * changed or it was not among the three-round files, and a failed, stopped, interrupted or sharded run keeps nothing.
 */

const ROOT = resolve(import.meta.dirname, "..");

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "unit-repeats-pass-"));
  scratches.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  return dir;
}

function commitFiles(dir: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync("git", ["add", "--all"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "change"], { cwd: dir });
  return execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: dir, encoding: "utf8" }).trim();
}

type Role = "repeat" | "once";
type Kept = "repeat" | "once" | "absent";
type FileCase = { role: Role; kept: Kept; changed: boolean; reached: boolean };
type Outcome = "three rounds" | "once" | "reused";

const FILE_CASES: FileCase[] = (["repeat", "once"] as const).flatMap((role) =>
  (["repeat", "once", "absent"] as const).flatMap((kept) =>
    [false, true].flatMap((changed) =>
      [false, true].map((reached) => ({ role, kept, changed, reached })),
    ),
  ),
);

/** The docs/testing.md rule for one selected file, written from its words rather than from narrowToPass. */
function ruled({ role, kept, changed, reached }: FileCase): Outcome {
  if (role === "repeat") {
    if (changed || kept !== "repeat") return "three rounds";
    return reached ? "once" : "reused";
  }
  return changed || reached || kept === "absent" ? "once" : "reused";
}

describe("which selected files a kept pass stands for", () => {
  // Bounded check: every per-file case (selection role x kept role x changed since x read a changed file since), for
  // every pair of files side by side, with and without a file every run reads among the changes: 24 x 24 x 2 runs.
  it("follows the rule for every pair of per-file cases, and stands for nothing when a file every run reads changed", () => {
    const files = ["tests/first.test.ts", "tests/second.test.ts"];
    const source = "src/core/changed.ts";
    let checked = 0;
    for (const first of FILE_CASES)
      for (const second of FILE_CASES)
        for (const wholeTouched of [false, true]) {
          const cases = [first, second];
          const selection = {
            repeat: files.filter((_, at) => cases[at]?.role === "repeat"),
            once: files.filter((_, at) => cases[at]?.role === "once"),
          };
          const pass = {
            repeat: files.filter((_, at) => cases[at]?.kept === "repeat"),
            once: files.filter((_, at) => cases[at]?.kept === "once"),
          };
          const since = [
            ...files.filter((_, at) => cases[at]?.changed),
            source,
            ...(wholeTouched ? ["pnpm-lock.yaml"] : []),
          ];
          // The selector stand-in: a file reads `source` when its case says so, and nothing else.
          const reach = (paths: readonly string[]) =>
            paths.includes(source) ? files.filter((_, at) => cases[at]?.reached) : [];
          const narrowed = narrowToPass(selection, pass, since, reach, ["pnpm-lock.yaml"]);
          checked++;
          if (wholeTouched) {
            expect(narrowed).toEqual({
              kind: "whole",
              reason: "pnpm-lock.yaml changed since, and every test run reads it",
            });
            continue;
          }
          if (narrowed.kind !== "narrowed") throw new Error(`whole for ${JSON.stringify(cases)}`);
          const outcome = (file: string): Outcome =>
            narrowed.repeat.includes(file)
              ? "three rounds"
              : narrowed.once.includes(file)
                ? "once"
                : "reused";
          expect(files.map(outcome), JSON.stringify(cases)).toEqual(cases.map(ruled));
          expect(narrowed.reused).toEqual(
            files.filter((_, at) => ruled(cases[at] as FileCase) === "reused"),
          );
        }
    expect(checked).toBe(1152);
  });
});

describe("keeping a pass", () => {
  const selection = { repeat: ["tests/edited.test.ts"], once: ["tests/reader.test.ts"], onMac: [] };

  // Bounded check: every sequence of round statuses (passed, failed, interrupted) over the reader round and the three
  // edited rounds, unsharded and as one shard of two.
  it("keeps a pass only after every round passed in an unsharded run", () => {
    const statuses = [0, 1, null] as const;
    const sequences: (0 | 1 | null)[][] = [[]];
    for (let round = 0; round < 4; round++)
      sequences.splice(
        0,
        sequences.length,
        ...sequences.flatMap((seq) => statuses.map((status) => [...seq, status])),
      );
    let checked = 0;
    for (const sequence of sequences)
      for (const shard of [undefined, "1/2"]) {
        let round = 0;
        let kept = 0;
        const status = runKeepingPass(
          selection,
          shard,
          () => sequence[round++] as number | null,
          () => {},
          () => kept++,
        );
        const passed = sequence.every((step) => step === 0);
        expect(kept, `${JSON.stringify(sequence)} ${shard}`).toBe(
          passed && shard === undefined ? 1 : 0,
        );
        expect(status === 0).toBe(passed);
        checked++;
      }
    expect(checked).toBe(162);
  });

  const pass = (tree: string): RecordedPass => ({
    head: "a".repeat(40),
    tree,
    at: "2026-12-10T12:00:00.000Z",
    repeat: ["tests/edited.test.ts"],
    once: ["tests/reader.test.ts"],
  });

  it("keeps it in the working copy's git folder, never as a working-copy file", () => {
    const dir = scratchRepo();
    commitFiles(dir, { "README.md": "readme\n" });
    writePass(pass("first"), dir);
    expect(readPass(dir)).toEqual(pass("first"));
    expect(existsSync(join(dir, ".git", PASS_FILE))).toBe(true);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" })).toBe("");
  });

  it("leaves the earlier pass whole after a failed round", () => {
    const dir = scratchRepo();
    writePass(pass("earlier"), dir);
    const failing = [0, 1];
    let round = 0;
    runKeepingPass(
      selection,
      undefined,
      () => failing[round++] ?? 0,
      () => {},
      () => writePass(pass("failed"), dir),
    );
    expect(readPass(dir)).toEqual(pass("earlier"));
  });
});

describe("the difference since a kept pass", () => {
  it("names every file a distant pass's tree differs in, so the selection is as wide as the difference reaches", () => {
    const dir = scratchRepo();
    const distant = commitFiles(dir, {
      "scripts/rebase-recheck.ts": "before\n",
      "scripts/phone-last-pass.ts": "before\n",
      "tests/rebase-recheck.test.ts": "before\n",
    });
    const now = commitFiles(dir, {
      "scripts/rebase-recheck.ts": "after\n",
      "scripts/phone-last-pass.ts": "after\n",
      "scripts/mac-unit-tests.ts": "new\n",
      "README.md": "new\n",
    });
    const since = treeDifference(distant, now, dir) ?? [];
    expect(since.toSorted()).toEqual([
      "README.md",
      "scripts/mac-unit-tests.ts",
      "scripts/phone-last-pass.ts",
      "scripts/rebase-recheck.ts",
    ]);
    const readers: Record<string, string[]> = {
      "scripts/rebase-recheck.ts": ["tests/check-changed-base.test.ts"],
      "scripts/phone-last-pass.ts": ["tests/phone-since-pass.test.ts"],
      "scripts/mac-unit-tests.ts": ["tests/mac-unit-gates.test.ts"],
    };
    const selection = {
      repeat: ["tests/rebase-recheck.test.ts"],
      once: [
        "tests/check-changed-base.test.ts",
        "tests/mac-unit-gates.test.ts",
        "tests/phone-since-pass.test.ts",
        "tests/wsl-evidence.test.ts",
      ],
    };
    const reach = (paths: readonly string[]) => paths.flatMap((path) => readers[path] ?? []);
    expect(narrowToPass(selection, selection, since, reach)).toEqual({
      kind: "narrowed",
      repeat: [],
      once: [
        "tests/check-changed-base.test.ts",
        "tests/mac-unit-gates.test.ts",
        "tests/phone-since-pass.test.ts",
      ],
      onMac: [],
      reused: ["tests/rebase-recheck.test.ts", "tests/wsl-evidence.test.ts"],
    });
  });

  it("reads no difference from a tree the repository does not hold", () => {
    const dir = scratchRepo();
    commitFiles(dir, { "README.md": "readme\n" });
    expect(treeDifference("0".repeat(40), "HEAD^{tree}", dir)).toBeUndefined();
  });

  it("counts Vitest's settings, the installed packages and the setup files Vitest names as read by every run", () => {
    expect(wholeRunFiles(ROOT)).toEqual(
      expect.arrayContaining([
        "package.json",
        "pnpm-lock.yaml",
        "vitest.config.ts",
        "tests/helpers/vitestGlobalSetup.ts",
      ]),
    );
  });
});

describe("the reader round", () => {
  it("runs the selector's own checks first, in a Vitest run of their own", () => {
    const once = ["src/core/a.test.ts", ...SELECTOR_GATES, "tests/zeta.test.ts"].toSorted();
    const runs: string[][] = [];
    runKeepingPass(
      { repeat: [], once, onMac: [] },
      undefined,
      (args) => {
        runs.push(args.filter((arg) => arg.endsWith(".test.ts")));
        return 0;
      },
      () => {},
      () => {},
    );
    expect(runs).toEqual([
      ["tests/mac-unit-gates.test.ts", "tests/unit-reach.test.ts"],
      ["src/core/a.test.ts", "tests/zeta.test.ts"],
    ]);
  });
});
