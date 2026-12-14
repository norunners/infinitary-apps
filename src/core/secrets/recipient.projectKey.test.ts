import { posix, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { elsewhereOperations, operationKeys, type RecipientFacts } from "./recipient";

// INF-10598's approved plan, part 2, formal verification rule, with the
// captain's answer to its question 1, "Every computer where the run is
// identical":
// "The project key matches only identical placed facts of the same project,
// on any computer; a run whose facts name nothing inside the copy the home
// named keeps only the key bound to its computer."
//
// Bounded check: every one of 2^11 runs, built from eleven yes-or-no choices
// below, is keyed on the real `elsewhereOperations`, and every pair is
// compared through one signature per run worked out from those choices
// alone. Each run is a script inside a task's working copy started by its
// `#!` interpreter, as a computer that runs work binds it: on a Mac or Linux
// computer, or on a Windows PC, whose roster names its folder with a mixed
// slash and whose real paths may differ in case.

type Choices = {
  project: boolean;
  computer: boolean;
  windows: boolean;
  script: boolean;
  location: boolean;
  argument: boolean;
  secret: boolean;
  interpreter: boolean;
  folder: boolean;
  fileArgument: boolean;
  /** The copy's real path is not the folder the roster names. */
  outside: boolean;
};
const NAMES: (keyof Choices)[] = [
  "project",
  "computer",
  "windows",
  "script",
  "location",
  "argument",
  "secret",
  "interpreter",
  "folder",
  "fileArgument",
  "outside",
];

const DIGEST = (letter: string) => letter.repeat(64);

/**
 * Where each computer keeps a later task's copy: the roster's words, and the
 * real path the copy's files have there. On a Windows PC the roster joins its
 * folder with a slash, and the second PC's real path differs in case.
 */
const PLACES = {
  posix: [
    {
      id: "work-mac-1",
      roster: "/Users/ana/Library/Application Support/Infinitary/worktrees/task-1",
      real: "/Users/ana/Library/Application Support/Infinitary/worktrees/task-1",
      moved: "/Volumes/Work/Infinitary/worktrees/task-1",
    },
    {
      id: "work-linux-1",
      roster: "/home/builder/.local/share/infinitary/worktrees/task-7",
      real: "/home/builder/.local/share/infinitary/worktrees/task-7",
      moved: "/srv/infinitary/worktrees/task-7",
    },
  ],
  windows: [
    {
      id: "work-pc-1",
      roster: "C:\\Users\\Ana\\AppData\\Roaming\\Infinitary/worktrees/task-1",
      real: "C:\\Users\\Ana\\AppData\\Roaming\\Infinitary\\worktrees\\task-1",
      moved: "E:\\Infinitary\\worktrees\\task-1",
    },
    {
      id: "work-pc-2",
      roster: "D:\\Infinitary-Data/worktrees/task-7",
      real: "d:\\infinitary-data\\worktrees\\task-7",
      moved: "\\\\build\\share\\worktrees\\task-7",
    },
  ],
};

/** The run `c` names, its copy at `home` when given in place of the computer's. */
function run(c: Choices, home?: string) {
  const place = (c.windows ? PLACES.windows : PLACES.posix)[c.computer ? 1 : 0];
  if (!place) throw new Error("No place.");
  const rules = c.windows ? win32 : posix;
  const root = home ?? (c.outside ? place.moved : place.real);
  const inside = (...parts: string[]) => rules.join(root, ...parts);
  const script = inside(...(c.location ? ["tools", "deploy.sh"] : ["deploy.sh"]));
  const config = inside("config", "staging.env");
  const facts: RecipientFacts = {
    executable: { path: script, sha256: DIGEST(c.script ? "b" : "a"), copied: true },
    interpreter: {
      path: c.windows ? "C:\\Program Files\\Git\\usr\\bin\\sh.exe" : "/bin/sh",
      sha256: DIGEST(c.interpreter ? "d" : "c"),
      copied: false,
    },
    argv: [script, c.argument ? "--production" : "--staging", ...(c.fileArgument ? [config] : [])],
    inputs: c.fileArgument ? [{ index: 2, path: config, sha256: DIGEST("e") }] : [],
    cwd: c.folder ? inside("site") : root,
    env: { DEPLOY_KEY: c.secret ? "production-deploy" : "staging-deploy" },
    delivery: "environment",
  };
  const project = c.project ? "repo-docs" : "repo-website";
  return {
    facts,
    place,
    project,
    keys: elsewhereOperations(place.id, facts, { root: place.roster, project }),
  };
}

/**
 * Which runs must share a key, from the choices alone. A run inside the copy
 * keys by everything but the computer and where its copy is; one outside it
 * keys by its computer and its facts as bound, which name no project.
 */
function signature(c: Choices): string {
  const { computer, outside, project, ...rest } = c;
  return outside
    ? JSON.stringify({ outside, computer, ...rest })
    : JSON.stringify({ project, ...rest });
}

function everyRun(): Choices[] {
  const runs: Choices[] = [];
  for (let bits = 0; bits < 1 << NAMES.length; bits += 1)
    runs.push(
      Object.fromEntries(
        NAMES.map((name, index) => [name, (bits & (1 << index)) !== 0]),
      ) as Choices,
    );
  return runs;
}

describe("the key a saved Secrets decision names for a run on a computer that runs work", () => {
  it("is shared by exactly the identical placed runs of one project, on every computer (every pair of 2^11 runs)", () => {
    const runs = everyRun();
    expect(runs).toHaveLength(2048);
    const keyOf = new Map<string, string>();
    const signatureOf = new Map<string, string>();
    for (const choices of runs) {
      const { keys } = run(choices);
      const expected = signature(choices);
      // One key per signature, and one signature per key: every pair agrees.
      const known = keyOf.get(expected);
      if (known !== undefined) expect(keys.operation, expected).toBe(known);
      keyOf.set(expected, keys.operation);
      const seen = signatureOf.get(keys.operation);
      if (seen !== undefined) expect(expected, keys.operation).toBe(seen);
      signatureOf.set(keys.operation, expected);
      // The computer-bound key stays, second, so a decision saved before keeps matching.
      expect(keys.operations, expected).toHaveLength(choices.outside ? 1 : 2);
      expect(keys.operations[0]).toBe(keys.operation);
    }
    // Inside: 2^9 placed signatures. Outside: 2^9, the computer in place of the project.
    expect(keyOf.size).toBe(2 ** 9 + 2 ** 9);
  });

  it("keys a placed run as the same run inside a task's copy on the first mate's computer does, Mac, Linux or Windows", () => {
    const homes = {
      posix: "/Users/kun/Library/Application Support/infinitary/worktrees/f0e8a058",
      windows: "C:\\Users\\Kun\\AppData\\Roaming\\Infinitary\\worktrees\\f0e8a058",
    };
    for (const choices of everyRun().filter((one) => !one.outside)) {
      const there = run(choices);
      const home = choices.windows ? homes.windows : homes.posix;
      const here = run(choices, home);
      const rules = choices.windows ? win32 : posix;
      expect(
        operationKeys(here.facts, { root: home, named: home, project: there.project }, rules)
          .operation,
      ).toBe(there.keys.operation);
    }
  });
});
