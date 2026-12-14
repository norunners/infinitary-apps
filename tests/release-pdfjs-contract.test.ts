import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("PDF.js release contract", () => {
  /**
   * PDF.js is bundled into the file viewer's scripts with its license text
   * stripped, so the Apache License's own copy rides beside the app's.
   */
  it("ships PDF.js's license beside the app's licenses", () => {
    const parsed = loadYamlFile("electron-builder.yml") as {
      extraResources?: Array<{ from?: unknown; to?: unknown }>;
    };
    const entries = (parsed.extraResources ?? []).map((entry) => ({
      from: entry.from,
      to: entry.to,
    }));
    const from = "node_modules/pdfjs-dist/LICENSE";
    expect(entries).toContainEqual({ from, to: "licenses/pdfjs-LICENSE.txt" });
    expect(readFileSync(join(root, from), "utf8")).toMatch(/Apache License\s+Version 2\.0/);
  });
});
