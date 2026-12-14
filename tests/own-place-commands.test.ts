import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { HEAVY_RUN_NEEDS, type HeavyRunKind, heavyRunWords } from "../scripts/heavy-run-place";
import { ownPlaceCommandsOf, PROJECT_SETTINGS_PATH, settingsOf } from "../src/shared/projectFiles";

type WrappedKind = Parameters<typeof heavyRunWords.wrapped>[0];

// docs/testing.md, "A local heavy run's place": this repository lists every command that takes its own
// place in the load line, so infinitary-load-axi run starts it with no hold of its own (INF-11058 fix 4).
it("lists each self-placing check, test and journey in a settings file that sets nothing else", () => {
  const text = readFileSync(new URL(`../${PROJECT_SETTINGS_PATH}`, import.meta.url), "utf8");
  const listed = ownPlaceCommandsOf(text);

  expect(settingsOf({ text })).toEqual({ settings: {} });
  const journeysAndPhone = ["pnpm test:phone", "playwright test", "pnpm exec playwright test"];
  expect(listed).toEqual(expect.arrayContaining(journeysAndPhone));
  // The phone gate and journeys print no wrapped line. Every other kind's wrapped line opens with the command a
  // person starts; it is read from there because scripts/heavy-run-place.ts does not export its command map, and
  // any edit to that file selects every phone part (docs/testing.md, "Native phone checks").
  const kinds = Object.keys(HEAVY_RUN_NEEDS) as HeavyRunKind[];
  const wrappedKinds = kinds.filter(
    (each): each is WrappedKind => each !== "phone" && each !== "journeys",
  );
  for (const line of wrappedKinds.map((kind) => heavyRunWords.wrapped(kind))) {
    expect(
      listed.some((command) => line.startsWith(`${command} takes its own place`)),
      line,
    ).toBe(true);
  }
});
