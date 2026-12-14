import { describe, expect, it } from "vitest";
import {
  drawCard,
  type Passage,
  parsePorcelain,
  pullRequestLines,
  TEXT_LINES_MAX,
  TITLE,
} from "../scripts/wording-change.mjs";
import { storyPartRefusal } from "../src/core/pi/changePresentation";

// Part repo-rule of the approved plan for outside request #406: a change that
// rewords a rule shows its old and new wording side by side, the marks read
// from git's own word diff (docs/testing.md, "Capturing pictures of a change").

// `git diff --unified=0 --word-diff=porcelain` of AGENTS.md in this
// repository's "docs(principles): a new feature works in every setup unless a
// named reason keeps one out", which reworded one line.
const newFeatureRule = [
  "diff --git a/AGENTS.md b/AGENTS.md",
  "index 642639a6c74..8aea36be9bf 100644",
  "--- a/AGENTS.md",
  "+++ b/AGENTS.md",
  "@@ -24 +24 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  " - **A ",
  "-rule about",
  "+new feature works in every setup, and",
  "  what every computer keeps is written ",
  "-once,",
  "+once**; a setup stays out only",
  "  for ",
  "-every computer** (`docs/helper.md`,",
  "+a named reason (`docs/principles.md`, `docs/helper.md`,",
  '  "A new feature").',
  "~",
  "",
].join("\n");
const newFeatureBefore =
  '- **A rule about what every computer keeps is written once, for every computer** (`docs/helper.md`, "A new feature").';
const newFeatureAfter =
  '- **A new feature works in every setup, and what every computer keeps is written once**; a setup stays out only for a named reason (`docs/principles.md`, `docs/helper.md`, "A new feature").';

// The same diff of "docs(agents): restore the cut scope words in the project
// rule file": two whole lines added, then words added inside a line.
const restoredRules = [
  "diff --git a/AGENTS.md b/AGENTS.md",
  "index 718902aeb3e..987b1c86d7c 100644",
  "--- a/AGENTS.md",
  "+++ b/AGENTS.md",
  "@@ -35,0 +36,2 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  "+- **Saved sessions and failures.** Nothing prunes a session (`docs/task-retention.md`). A provider-failed turn stays a `turn_failed` event, and `src/shared/authFailure.ts` alone classifies sign-in failures (`docs/firstmate-runaway-hardening.md`).",
  "~",
  "+- **Test rows.** Seed task rows through `seedTask`, never raw SQL (`docs/e2e-contracts.md`); a migration test that reverses a column a published view reads drops the views first (`docs/ui-plugins.md`).",
  "~",
  "@@ -37 +39 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  " - **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, ",
  "+a status,",
  "  an executed plan, ",
  "-evidence)",
  "+evidence, a prototype)",
  "  is never committed; it goes in the change's Verified section or the task's ",
  "-report.",
  "+report, and git history keeps how a rule got there.",
  "~",
  "",
].join("\n");

const text = (line: Passage["before"][number]) => line.map((run) => run.text).join("");
const changed = (line: Passage["before"][number]) =>
  line.filter((run) => run.changed).map((run) => run.text);

describe("parsePorcelain", () => {
  it("gives each side of a reworded line its exact wording and git's changed words", () => {
    const [passage, ...rest] = parsePorcelain(newFeatureRule);
    expect(rest).toEqual([]);
    expect(passage?.path).toBe("AGENTS.md");
    expect(passage?.newStart).toBe(24);
    expect(passage?.before.map(text)).toEqual([newFeatureBefore]);
    expect(passage?.after.map(text)).toEqual([newFeatureAfter]);
    expect(passage?.before.map(changed)).toEqual([
      ["rule about", "once,", "every computer** (`docs/helper.md`,"],
    ]);
    expect(passage?.after.map(changed)).toEqual([
      [
        "new feature works in every setup, and",
        "once**; a setup stays out only",
        "a named reason (`docs/principles.md`, `docs/helper.md`,",
      ],
    ]);
  });

  it("gives added lines no old side and closes up the space where added words sat", () => {
    const [added, reworded] = parsePorcelain(restoredRules);
    expect(added?.before).toEqual([]);
    expect(added?.newStart).toBe(36);
    expect(added?.after.map(text)).toEqual([
      restoredRules.split("\n")[5]?.slice(1),
      restoredRules.split("\n")[7]?.slice(1),
    ]);
    expect(added?.after.every((line) => line.every((run) => run.changed))).toBe(true);
    expect(reworded?.before.map(text)).toEqual([
      "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, an executed plan, evidence) is never committed; it goes in the change's Verified section or the task's report.",
    ]);
    expect(reworded?.after.map(text)).toEqual([
      "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, a status, an executed plan, evidence, a prototype) is never committed; it goes in the change's Verified section or the task's report, and git history keeps how a rule got there.",
    ]);
  });
});

describe("drawCard", () => {
  it("strikes removed words on --danger-dim and marks added words on --ok-dim, escaped", () => {
    const body = drawCard(parsePorcelain(newFeatureRule));
    expect(body).toMatch(
      /<del style="[^"]*line-through[^"]*var\(--danger-dim\)[^"]*">rule about<\/del>/,
    );
    expect(body).toMatch(
      /<ins style="[^"]*var\(--ok-dim\)[^"]*">new feature works in every setup, and<\/ins>/,
    );
    expect(body).toContain("&quot;A new feature&quot;");
    expect(body).toContain("AGENTS.md line 24");
  });

  it("passes the merge card's own check on a story part", () => {
    expect(storyPartRefusal(drawCard(parsePorcelain(restoredRules)), TITLE)).toBeUndefined();
  });
});

describe("pullRequestLines", () => {
  it("writes one diff block with the old line and the new", () => {
    expect(pullRequestLines(parsePorcelain(newFeatureRule))).toEqual([
      "```diff",
      "@@ AGENTS.md line 24 @@",
      `-${newFeatureBefore}`,
      `+${newFeatureAfter}`,
      "```",
    ]);
  });

  it("stays within the story's line bound and says how many lines it left out", () => {
    const many = parsePorcelain(restoredRules.repeat(5));
    const lines = pullRequestLines(many);
    expect(lines).toHaveLength(TEXT_LINES_MAX);
    // Five copies of two passages: 5 × (1 + 2) + 5 × (1 + 1 + 1) = 30 lines, 17 kept.
    expect(lines.at(-1)).toBe("13 more lines of reworded passages are in this change's file diff.");
    expect(lines.at(-2)).toBe("```");
  });
});
