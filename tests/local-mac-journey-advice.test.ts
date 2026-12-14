import { expect, it } from "vitest";
import { localMacAdvice } from "../scripts/affected-journeys.ts";

it("advises a local pre-push run only for selected files with Mac-tagged cases", async () => {
  // The branch-request rule in docs/testing.md applies to mixed and Linux-only files.
  const appearance = "tests/e2e/appearance.spec.ts";
  const linux = "tests/e2e/record-tall-open.spec.ts";
  const releaseMenu = "tests/e2e/release-menu.spec.ts";
  const base = "origin/main";
  const cases: [files: string[], macFiles: string[]][] = [
    [[], []],
    [[linux], []],
    [[appearance], [appearance]],
    [[releaseMenu], [releaseMenu]],
    [[appearance, linux], [appearance]],
    [
      [appearance, releaseMenu],
      [appearance, releaseMenu],
    ],
    [[linux, releaseMenu], [releaseMenu]],
    [
      [appearance, linux, releaseMenu],
      [appearance, releaseMenu],
    ],
  ];
  for (const [files, macFiles] of cases) {
    const expected = macFiles.length
      ? [
          "On a Mac at the head you will push, run before pushing:",
          ...macFiles.map(
            (file) => `  node scripts/local-mac-journeys.ts ${file} --base origin/main`,
          ),
        ]
      : [];
    expect(await localMacAdvice(files, base), files.join(", ")).toEqual(expected);
  }
});
