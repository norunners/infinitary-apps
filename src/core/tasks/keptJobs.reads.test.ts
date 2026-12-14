/**
 * The kept jobs record answers from memory (INF-10016's answer, which the
 * captain chose to fix: Automation's kept-jobs read opened the absent
 * `kept/jobs.json` on every call and a busy disk held each open for 1 to
 * 2 s on the core's main thread). The record is its file's one writer, so
 * a read after the first, or after a write, never touches the disk.
 */
import * as fs from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { KEPT_JOBS_FILE, keptJobsAt } from "./keptJobs";
import { keptRoot } from "./taskStops";

vi.mock("node:fs", { spy: true });

const JOB = {
  id: "s2",
  label: "nightly photo backup",
  check: "systemctl --user is-active photo-backup.timer",
  remove: "systemctl --user disable --now photo-backup.timer",
  folder: "/home/someone/.config/infinitary/kept/task-7-s2",
  account: "someone",
};

function readsOf(file: string): number {
  return vi.mocked(fs.readFileSync).mock.calls.filter(([path]) => path === file).length;
}

afterEach(() => {
  vi.mocked(fs.readFileSync).mockClear();
});

describe("kept jobs reads", () => {
  it("opens an absent record once for repeated reads", () => {
    const tasksDir = join(scratchDir("infinitary-kept-reads-"), "crewmates");
    const file = join(keptRoot(tasksDir), KEPT_JOBS_FILE);
    const jobs = keptJobsAt(tasksDir);
    for (let read = 0; read < 5; read += 1) expect(jobs.list()).toEqual([]);
    expect(readsOf(file)).toBe(1);
  });

  it("answers its own writes from memory, and a restart reads them from the file", () => {
    const tasksDir = join(scratchDir("infinitary-kept-reads-"), "crewmates");
    const file = join(keptRoot(tasksDir), KEPT_JOBS_FILE);
    const jobs = keptJobsAt(tasksDir, () => 1_700_000_000_000);
    jobs.record([JOB], { computer: null, task: "task-7", key: "INF-7" });
    jobs.note(null, JOB.folder, { removeFailed: { at: 1, outcome: "failed", exitCode: 3 } });
    const kept = jobs.list();
    expect(kept).toEqual([
      expect.objectContaining({
        folder: JOB.folder,
        removeFailed: { at: 1, outcome: "failed", exitCode: 3 },
      }),
    ]);
    jobs.list();
    jobs.list();
    // Only the first read, before the record held anything, opened the file.
    expect(readsOf(file)).toBe(1);
    expect(keptJobsAt(tasksDir).list()).toEqual(kept);
    expect(readsOf(file)).toBe(2);
    jobs.forget(null, JOB.folder);
    expect(jobs.list()).toEqual([]);
    expect(keptJobsAt(tasksDir).list()).toEqual([]);
  });
});
