import { describe, expect, it, vi } from "vitest";
import { AT, change, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { combine } from "./combine";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git, one local combine.
vi.setConfig({ testTimeout: 10_000 });

// Intent: the working-branch setting. A batch combine onto that branch is
// built on its tip, and the host default stays where it was.
describe("a batch combined onto the working branch", () => {
  it("builds the batch on staging and leaves main where it was", async () => {
    const at = host();
    run(at.work, "checkout", "-b", "staging");
    write(at.work, "STAGING.md", "staging\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", "teammate wrote this");
    run(at.work, "push", "origin", "HEAD:refs/heads/staging");
    const staging = run(at.work, "rev-parse", "HEAD");
    const main = run(at.work, "rev-parse", "origin/main");
    const made = change(at, { ...PARSER, from: "origin/staging" });
    const combined = await combine({
      repoDir: at.home,
      defaultBranch: "staging",
      changes: [made],
      at: AT,
    });
    expect(combined.leftOut).toEqual([]);
    expect(combined.base).toBe(staging);
    expect(combined.base).not.toBe(main);
    expect(run(at.bare, "rev-parse", "refs/heads/main")).toBe(main);
    expect(run(at.bare, "rev-parse", "refs/heads/staging")).toBe(staging);
  });
});
