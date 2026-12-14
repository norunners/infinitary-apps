import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, type ReadStream, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hashFile, listRecord } from "./record";

/**
 * INF-4260's plan, piece 11: Windows refuses to rename or remove a folder
 * holding an open file, and a copy is renamed into place, or a record set
 * aside, right after its files are hashed. A hash must not answer while its
 * read still holds the file open.
 */
describe("a file's hash", () => {
  it("answers only once the file it read is closed again", async () => {
    const file = join(scratchDir("infinitary-record-hash-"), "transcript.jsonl");
    const data = Buffer.from('{"line":1}\n'.repeat(10_000));
    writeFileSync(file, data);
    const reads: ReadStream[] = [];
    const sha256 = await hashFile(file, (path) => {
      const stream = createReadStream(path);
      reads.push(stream);
      return stream;
    });
    expect(reads).toHaveLength(1);
    expect(reads[0]?.closed).toBe(true);
    expect(sha256).toBe(createHash("sha256").update(data).digest("hex"));
  });
});

/**
 * Outside issue #623's plan, part 2, and the captain's answer that a panel's
 * kept files move with the first mate as card files do: a panel's store
 * crosses in the record, so the copies it names cross beside it.
 */
describe("the record a move carries", () => {
  it("holds each panel's kept files and index beside the panel's workspace", () => {
    const userData = scratchDir("infinitary-record-panel-files-");
    const kept = join(userData, "panel-files", "reports");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, `${"a".repeat(64)}.file`), "%PDF-1.7\n");
    writeFileSync(join(kept, "kept.json"), "[]");
    mkdirSync(join(userData, "fleet", "personal", "reports"), { recursive: true });
    writeFileSync(join(userData, "fleet", "personal", "reports", "panel.tsx"), "export {};");
    expect(
      listRecord(userData, null, { kinds: false })
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "fleet/personal/reports/panel.tsx",
      `panel-files/reports/${"a".repeat(64)}.file`,
      "panel-files/reports/kept.json",
    ]);
  });
});
