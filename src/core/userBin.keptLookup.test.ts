/**
 * The kept program lookup (INF-10016's answer, which the captain chose to
 * fix: a busy disk held the core's main thread for 2 s in the GitHub CLI
 * lookup the sign-in list makes on every build). Repeated reads answer from
 * memory; a changed PATH looks again at once; a later install is seen once
 * the background check ends.
 */
import * as fs from "node:fs";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";

vi.mock("node:fs", { spy: true });

// The test setup loads this module before the mock above, so it is loaded again here.
vi.resetModules();
const { keptProgramLookup, PROGRAM_LOOKUP_KEPT_MS } = await import("./userBin");

function installGh(dir: string): string {
  const program = join(dir, "gh");
  writeFileSync(program, "#!/bin/sh\n");
  chmodSync(program, 0o755);
  return program;
}

/** The synchronous checks made of files in these folders. */
function checksIn(folders: string[]): number {
  return vi
    .mocked(fs.accessSync)
    .mock.calls.filter(([path]) => folders.some((folder) => String(path).startsWith(folder)))
    .length;
}

afterEach(() => {
  vi.mocked(fs.accessSync).mockClear();
});

describe("keptProgramLookup", () => {
  it("checks the search path once for repeated reads, and again when PATH changes", () => {
    const home = scratchDir("inf-kept-lookup-");
    const empty = join(home, "empty");
    const bin = join(home, "bin");
    mkdirSync(empty);
    mkdirSync(bin);
    const gh = installGh(bin);
    const lookup = keptProgramLookup("gh", { now: () => 0 });
    const env = { PATH: [empty, bin].join(delimiter) };
    for (let read = 0; read < 5; read += 1) expect(lookup(env)).toBe(gh);
    // One look: the empty folder, then the folder holding it.
    expect(checksIn([empty, bin])).toBe(2);
    expect(lookup({ PATH: empty })).toBeUndefined();
    expect(checksIn([empty, bin])).toBe(3);
  });

  it("keeps a miss without checking again, and sees and tells of a later install after the background check", async () => {
    const bin = join(scratchDir("inf-kept-lookup-"), "bin");
    mkdirSync(bin);
    let now = 0;
    let changes = 0;
    const lookup = keptProgramLookup("gh", {
      now: () => now,
      changed: () => {
        changes += 1;
      },
    });
    const env = { PATH: bin };
    expect(lookup(env)).toBeUndefined();
    const gh = installGh(bin);
    now = PROGRAM_LOOKUP_KEPT_MS - 1;
    expect(lookup(env)).toBeUndefined();
    now = PROGRAM_LOOKUP_KEPT_MS;
    // This read still answers the kept miss; the check it starts runs off the thread.
    expect(lookup(env)).toBeUndefined();
    // The check runs on the file system's worker threads, which a loaded computer can hold past waitFor's default second.
    await vi.waitFor(() => expect(lookup(env)).toBe(gh), { timeout: 4_000 });
    expect(checksIn([bin])).toBe(1);
    // The view that asked hears the new answer once, so it can show the program without another read.
    expect(changes).toBe(1);
  });
});
