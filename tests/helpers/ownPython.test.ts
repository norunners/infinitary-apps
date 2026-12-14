import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { pathWithOwnPython } from "./ownPython";
import { scratchDir } from "./scratchDirs";

// #1150: where python3 is a version manager's shim, a child the test gives a
// scratch HOME could not start it, and the release workflows' tests that run
// python3 under one failed. asdf 0.20's shim, as the report met it, finds the
// interpreter from the home folder's `.tool-versions` and otherwise exits 126
// with nothing printed; the shim here does the same in front of this
// computer's own interpreter.
describe("pathWithOwnPython", () => {
  it("starts the interpreter a home-reading python3 shim runs for this process, under a scratch HOME", () => {
    const installed = realpathSync(
      execFileSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], {
        encoding: "utf8",
      }).trim(),
    );
    const home = scratchDir("infinitary-own-python-home-");
    writeFileSync(join(home, ".tool-versions"), "python 3\n");
    const shims = scratchDir("infinitary-own-python-shims-");
    writeFileSync(
      join(shims, "python3"),
      `#!/bin/sh\ntest -f "$HOME/.tool-versions" || exit 126\nexec '${installed}' "$@"\n`,
      { mode: 0o755 },
    );
    const own = { PATH: `${shims}${delimiter}${process.env.PATH}`, HOME: home };

    const child = spawnSync(
      "python3",
      ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"],
      {
        env: { PATH: pathWithOwnPython(own.PATH, own), HOME: scratchDir("infinitary-scratch-") },
        encoding: "utf8",
      },
    );

    expect({ status: child.status, stdout: child.stdout, stderr: child.stderr }).toEqual({
      status: 0,
      stdout: `${installed}\n`,
      stderr: "",
    });
  });
});
