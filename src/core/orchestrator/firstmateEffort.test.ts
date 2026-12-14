// The approved plan's harness-fit part: a key in the home's settings file sets
// the effort the first mate answers the captain at; with none it stays medium.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readFirstmateEffort } from "./firstmateEffort";

function home(file?: string): string {
  const dir = scratchDir("infinitary-firstmate-effort-");
  if (file !== undefined) writeFileSync(join(dir, "settings.json"), file);
  return dir;
}

describe("the first mate's effort from the home's settings file", () => {
  it("stays medium, saying nothing, when the home has no settings file", () => {
    const notes: string[] = [];
    expect(readFirstmateEffort(home(), (line) => notes.push(line))).toBe("medium");
    expect(notes).toEqual([]);
  });

  it("stays medium when the file names no effort", () => {
    expect(readFirstmateEffort(home("{}"), () => {})).toBe("medium");
  });

  it("takes the effort the file names", () => {
    expect(readFirstmateEffort(home('{ "firstmateEffort": "high" }'), () => {})).toBe("high");
    expect(readFirstmateEffort(home('{ "firstmateEffort": "max" }'), () => {})).toBe("max");
  });

  it("keeps medium and says why for a file it cannot use", () => {
    for (const file of ["{ firstmateEffort: high", "[]", '{ "firstmateEffort": "highest" }']) {
      const notes: string[] = [];
      expect(readFirstmateEffort(home(file), (line) => notes.push(line))).toBe("medium");
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain("effort stays medium");
    }
  });
});
