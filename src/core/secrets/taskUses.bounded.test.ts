import { describe, expect, it } from "vitest";
import { type TaskUse, type TaskUseSecret, TaskUses } from "./taskUses";

// Intent: INF-10598's approved plan, part 1, its formal verification: "an
// allowance covers a run only from its own task, computer, program digest and
// secret records" (docs/secrets.md, "Allow for this task"). A bounded check:
// every allowance and every run over the domain below, on the real TaskUses.
//
// Bound: 2 tasks, 3 computers (this one and two that run work), 2 program
// paths, 2 program digests, and every set of 1 or 2 of 2 secrets, each at 2
// versions and 2 revisions (24 sets): 576 allowances against 576 runs for
// one allowance, and every ordered pair of 2 allowances, with the secret set
// fixed to 2 choices, against each of their 48 runs.

const TASKS = ["task-a", "task-b"];
const COMPUTERS: (string | undefined)[] = [undefined, "work-mac", "work-linux"];
const PATHS = ["/bin/sh", "/usr/bin/python3"];
const DIGESTS = ["a".repeat(64), "b".repeat(64)];

function records(ref: string): TaskUseSecret[] {
  const out: TaskUseSecret[] = [];
  for (const version of [1, 2])
    for (const revision of ["r1", "r2"]) out.push({ ref, version, revision });
  return out;
}

const SETS: TaskUseSecret[][] = [
  ...records("deploy").map((one) => [one]),
  ...records("signing").map((one) => [one]),
  ...records("deploy").flatMap((one) => records("signing").map((two) => [one, two])),
];

type Run = Omit<TaskUse, "id" | "since" | "computer"> & { computer?: string };

function runs(sets: TaskUseSecret[][]): Run[] {
  const out: Run[] = [];
  for (const task of TASKS)
    for (const computer of COMPUTERS)
      for (const path of PATHS)
        for (const sha256 of DIGESTS)
          for (const secrets of sets)
            out.push({
              task,
              ...(computer ? { computer } : {}),
              program: { path, sha256 },
              secrets,
            });
  return out;
}

/** The rule, worked out from the two facts alone: same task, computer, program and secret records. */
function covers(allowance: Run, run: Run): boolean {
  const sameRecords =
    allowance.secrets.length === run.secrets.length &&
    allowance.secrets.every((one) =>
      run.secrets.some(
        (other) =>
          other.ref === one.ref && other.version === one.version && other.revision === one.revision,
      ),
    );
  return (
    allowance.task === run.task &&
    allowance.computer === run.computer &&
    allowance.program.path === run.program.path &&
    allowance.program.sha256 === run.program.sha256 &&
    sameRecords
  );
}

function grant(uses: TaskUses, allowance: Run): void {
  uses.grant({
    task: allowance.task,
    ...(allowance.computer
      ? { computer: { id: allowance.computer, label: allowance.computer } }
      : {}),
    program: allowance.program,
    secrets: allowance.secrets,
  });
}

function found(uses: TaskUses, run: Run): TaskUse | undefined {
  return uses.find(run.task, run.computer, run.program, run.secrets);
}

describe("an allowance covers a run only from its own task, computer, program digest and secret records", () => {
  it("one allowance: covers exactly the runs the rule names, over every case in the bound", () => {
    const all = runs(SETS);
    let cases = 0;
    for (const allowance of all) {
      const uses = new TaskUses(() => 0);
      grant(uses, allowance);
      for (const run of all) {
        cases += 1;
        const expected = covers(allowance, run);
        if (!!found(uses, run) !== expected)
          expect({ allowance, run, covered: !!found(uses, run) }).toEqual({
            allowance,
            run,
            covered: expected,
          });
      }
    }
    expect(cases).toBe(576 * 576);
  });

  it("two allowances: whatever covers a run is one that matches it, and the newer always covers its own run", () => {
    const all = runs([SETS[0] as TaskUseSecret[], SETS[8] as TaskUseSecret[]]);
    let cases = 0;
    for (const first of all)
      for (const second of all) {
        const uses = new TaskUses(() => 0);
        grant(uses, first);
        grant(uses, second);
        for (const run of all) {
          cases += 1;
          const hit = found(uses, run);
          const sound = !hit || covers({ ...hit, computer: hit.computer?.id }, run);
          if (!sound) expect({ first, second, run, hit }).toBeUndefined();
        }
        if (!found(uses, second)) expect({ first, second }).toBeUndefined();
      }
    expect(cases).toBe(48 * 48 * 48);
  });
});
