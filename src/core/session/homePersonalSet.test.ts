import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOOK_FILE_MAX_BYTES } from "@shared/hooks";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HomePersonalSet } from "./homePersonalSet";
import { PERSONAL_SET_BUDGET_BYTES, type PersonalFile, personalFingerprint } from "./personalSet";

/**
 * INF-11292's plan, part personal-hooks: the approved copies of a person's
 * hooks travel in the personal set, which travels whole in one order and is
 * held to half a connection frame (docs/personal-resources.md, "One set").
 * The copies count against that budget, and one past it stays out, named.
 */
describe("hook copies in the personal set", () => {
  // Each turned-on hook may name a file up to the largest a hook may name.
  const copies: PersonalFile[] = Array.from(
    { length: Math.ceil(PERSONAL_SET_BUDGET_BYTES / HOOK_FILE_MAX_BYTES) + 1 },
    (_, index) => ({
      path: `.infinitary-hooks/${index.toString(16).padStart(64, "0")}/check.sh`,
      data: Buffer.alloc(HOOK_FILE_MAX_BYTES, "#"),
      exec: true,
    }),
  );

  function homeSet(personal: boolean) {
    const home = scratchDir("infinitary-personal-hooks-");
    mkdirSync(join(home, ".claude", "skills", "review"), { recursive: true });
    writeFileSync(
      join(home, ".claude", "skills", "review", "SKILL.md"),
      "---\nname: review\n---\n",
    );
    const logged: string[] = [];
    const set = new HomePersonalSet({
      enabled: () => personal,
      saved: { get: () => undefined, set: () => {} },
      now: () => 7,
      home,
      hooks: { enabled: () => true, files: () => copies },
      log: (line) => logged.push(line),
    });
    return { set, logged };
  }

  for (const personal of [true, false])
    it(`keeps the set within its budget and names the copies left out, personal resources ${personal ? "on" : "off"}`, async () => {
      const { set, logged } = homeSet(personal);
      const { version, files } = await set.read();
      const bytes = files.reduce((sum, file) => sum + file.data.length, 0);
      expect(bytes).toBeLessThanOrEqual(PERSONAL_SET_BUDGET_BYTES);
      const sent = new Set(files.map((file) => file.path));
      const left = copies.filter((copy) => !sent.has(copy.path)).map((copy) => copy.path);
      expect(left.length).toBeGreaterThan(0);
      expect(files[0]?.path).toBe(copies[0]?.path);
      expect(logged.join("\n")).toContain(left.at(-1));
      expect(version.version).toBe(personalFingerprint(files));
      expect((await set.current()).version.version).toBe(version.version);
    });
});
