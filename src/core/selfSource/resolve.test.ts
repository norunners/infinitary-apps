import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { sourceInstall } from "../../../tests/helpers/sourceInstall";
import { resolveSelfSourceDir, selfSourceStamp } from "./resolve";

describe("resolveSelfSourceDir", () => {
  it("points packaged builds at extraResources self-source", () => {
    expect(
      resolveSelfSourceDir({
        isPackaged: true,
        resourcesPath: "/App/Contents/Resources",
        appPath: "/App/Contents/Resources/app.asar",
      }),
    ).toBe(join("/App/Contents/Resources", "self-source"));
  });

  it("points unpackaged / dev at the checkout (app path)", () => {
    expect(
      resolveSelfSourceDir({
        isPackaged: false,
        resourcesPath: "/Electron.app/Contents/Resources",
        appPath: "/src/firstmate-3000",
      }),
    ).toBe("/src/firstmate-3000");
  });
});

// The task's ask: a captain's turn takes the newest source facts at once only
// while the source is as that read found it, so an update or a move of the
// installed source changes the stamp and the next turn waits for a fresh read.
it("stamps the installed source anew when it is updated or moved", () => {
  const installed = sourceInstall(scratchDir("source-stamp-"));
  const before = selfSourceStamp(installed.location);
  expect(selfSourceStamp(installed.location)).toBe(before);
  // An update rewrites the index under the same running app.
  installed.map.modules["src/shared/work.ts"] = ["out/main"];
  installed.write();
  const updated = selfSourceStamp(installed.location);
  expect(updated).not.toBe(before);
  const moved = { ...installed.location, resourcesPath: scratchDir("source-stamp-moved-") };
  expect(selfSourceStamp(moved)).not.toBe(updated);
});
