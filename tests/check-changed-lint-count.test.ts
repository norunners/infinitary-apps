import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintedFiles } from "../scripts/check-changed.ts";
import { checkChangedNeeds, FEW_LINT_FILES } from "../scripts/heavy-run-place.ts";

// Intent: INF-11058 fix 2 - check:changed's 40-file bound counts only the files Biome and the adherence lint read.
const includes = JSON.parse(readFileSync("biome.json", "utf8")).files.includes as string[];

describe("lintedFiles", () => {
  it("counts source Biome and the adherence lint read, not docs, workflows, scripts or images", () => {
    const changed = [
      "src/core/a.ts",
      "src/renderer/src/App.tsx",
      "tests/x.test.ts",
      "package.json",
      "vitest.config.ts",
      "docs/testing.md",
      "src/core/note.md",
      ".github/workflows/ci.yml",
      "scripts/check-changed.ts",
      "src/renderer/logo.webp",
      ".claude/skills/a.json",
      "src/core/runbooks/parts/map.js",
    ];
    expect(lintedFiles(changed, includes)).toEqual([
      "src/core/a.ts",
      "src/renderer/src/App.tsx",
      "tests/x.test.ts",
      "package.json",
      "vitest.config.ts",
    ]);
  });

  it("keeps the small place for a wide change of docs and images", () => {
    const wide = Array.from({ length: FEW_LINT_FILES * 3 }, (_, i) => `docs/page-${i}.md`);
    expect(checkChangedNeeds("full", lintedFiles(wide, includes).length)).toEqual({
      processors: 2,
      memoryMib: 2048,
    });
  });
});
