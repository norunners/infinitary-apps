import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TITLE } from "../scripts/wording-change.mjs";

// Part repo-rule of the approved plan for outside request #406: the command
// writes a story section from real git, for a merge card from --base and for
// a plan card from the uncommitted edit (docs/testing.md, "Capturing pictures
// of a change").

// AGENTS.md's line before and after this repository's "docs(principles): a
// new feature works in every setup unless a named reason keeps one out".
const newFeatureBefore =
  '- **A rule about what every computer keeps is written once, for every computer** (`docs/helper.md`, "A new feature").';
const newFeatureAfter =
  '- **A new feature works in every setup, and what every computer keeps is written once**; a setup stays out only for a named reason (`docs/principles.md`, `docs/helper.md`, "A new feature").';

describe("the command", () => {
  const script = resolve(__dirname, "../scripts/wording-change.mjs");
  let home: string | undefined;
  afterEach(() => {
    if (home) rmSync(home, { recursive: true, force: true });
    home = undefined;
  });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd,
      encoding: "utf8",
    }).trim();

  it("reads a committed rewording from --base, and an uncommitted one with no base", () => {
    home = mkdtempSync(join(tmpdir(), "wording-change-"));
    const repo = join(home, "repo");
    git(home, "init", "-q", repo);
    writeFileSync(join(repo, "AGENTS.md"), `# Rules\n\n${newFeatureBefore}\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "old");
    const base = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "AGENTS.md"), `# Rules\n\n${newFeatureAfter}\n`);

    const run = (...args: string[]) =>
      JSON.parse(
        execFileSync(process.execPath, [script, ...args], { cwd: repo, encoding: "utf8" }),
      );
    const planBody = join(home, "plan.html");
    const plan = run("--out", planBody, "--", "AGENTS.md");
    expect(plan).toEqual({
      title: TITLE,
      place: "before-after",
      body: planBody,
      text: [
        "```diff",
        "@@ AGENTS.md line 3 @@",
        `-${newFeatureBefore}`,
        `+${newFeatureAfter}`,
        "```",
      ],
    });
    expect(readFileSync(planBody, "utf8")).toContain(">rule about</del>");

    git(repo, "commit", "-qam", "new");
    const mergeBody = join(home, "merge.html");
    const merge = run("--base", base, "--out", mergeBody, "--", "AGENTS.md");
    expect(merge.text).toEqual(plan.text);
    expect(readFileSync(mergeBody, "utf8")).toBe(readFileSync(planBody, "utf8"));
  });
});
