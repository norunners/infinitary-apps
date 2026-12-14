import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { fencedPiReadTools } from "./fencedTools";

const VIEWABLE = join(__dirname, "../../../tests/fixtures/viewable");

describe("an unsafe data reader's fenced read", () => {
  // INF-7203: the fenced read gave Pi no image detection, so a picture in the
  // working copy reached the reader as its raw bytes in text.
  it.each([
    { file: "moving-box.png", mimeType: "image/png" },
    { file: "moving-box.jpg", mimeType: "image/jpeg" },
  ])("reads $file in its working copy as an image", async ({ file, mimeType }) => {
    const cwd = scratchDir("fm-fenced-image-");
    copyFileSync(join(VIEWABLE, file), join(cwd, file));
    const read = fencedPiReadTools(cwd).find((tool) => tool.name === "read") as ToolDefinition;

    const result = await read.execute(
      "call-1",
      { path: file },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.content).toEqual([
      { type: "text", text: `Read image file [${mimeType}]` },
      { type: "image", mimeType, data: readFileSync(join(VIEWABLE, file)).toString("base64") },
    ]);
  });
});
