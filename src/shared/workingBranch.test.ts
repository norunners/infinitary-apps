import { describe, expect, it } from "vitest";
import { isWorkingBranchName, resolvedWorkBranch } from "./workingBranch";

// The captain's working-branch setting: empty keeps the host default, and a
// name with a space or a leading dash is not a branch name.
describe("resolvedWorkBranch", () => {
  it("does not read the host default when a working branch is set", async () => {
    const read = () => Promise.reject(new Error("the host default was read"));
    await expect(resolvedWorkBranch("staging", read)).resolves.toBe("staging");
  });

  it("reads the host default only when the setting is empty", async () => {
    let reads = 0;
    const read = () => {
      reads += 1;
      return Promise.resolve("main");
    };
    await expect(resolvedWorkBranch("  ", read)).resolves.toBe("main");
    expect(reads).toBe(1);
  });
});

describe("isWorkingBranchName", () => {
  it("accepts a plain branch name and refuses a space or a leading dash", () => {
    expect(isWorkingBranchName("staging")).toBe(true);
    expect(isWorkingBranchName("release/1.2")).toBe(true);
    expect(isWorkingBranchName("has space")).toBe(false);
    expect(isWorkingBranchName("-bad")).toBe(false);
    expect(isWorkingBranchName("foo..bar")).toBe(false);
  });
});
