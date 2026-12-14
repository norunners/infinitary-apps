import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HandOverJournal, undoHandOver } from "./handOverJournal";

/**
 * INF-13042 (INF-13035's approved plan, part 1): the hand-over's undo puts
 * back what it moved and writes over nothing, even when something made a
 * moved path again meanwhile, such as a work service started again.
 */
describe("the hand-over's undo", () => {
  it("puts a moved file back where something was made again meanwhile, keeping what was made aside", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const from = join(root, "work", "accounts", "registry.json");
    const to = join(root, "userData", "accounts", "registry.json");
    mkdirSync(join(root, "work", "accounts"), { recursive: true });
    writeFileSync(from, '{"accounts":["svc-codex"]}\n');
    const aside = join(root, "made-since");
    const journal = new HandOverJournal([], () => {}, aside);
    journal.rename(from, to);
    const renamed = journal.steps.findIndex((step) => step.kind === "rename");
    // A service started again writes an empty registry where its own was.
    writeFileSync(from, '{"accounts":[]}\n');

    undoHandOver(journal.steps, aside, (line) => {
      throw new Error(line);
    });
    expect(readFileSync(from, "utf8")).toBe('{"accounts":["svc-codex"]}\n');
    expect(existsSync(to)).toBe(false);
    expect(readFileSync(join(aside, `${renamed}-registry.json`), "utf8")).toBe('{"accounts":[]}\n');
  });

  it("numbers what it keeps aside by the step's place in the whole journal, for a piece undone alone", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const aside = join(root, "made-since");
    const journal = new HandOverJournal([], () => {}, aside);
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "one.txt"), "first\n");
    journal.rename(join(root, "a", "one.txt"), join(root, "b", "one.txt"));
    const mark = journal.mark();
    writeFileSync(join(root, "a", "two.txt"), "second\n");
    journal.rename(join(root, "a", "two.txt"), join(root, "b", "two.txt"));
    writeFileSync(join(root, "a", "two.txt"), "made again\n");

    journal.undoSince(mark, (line) => {
      throw new Error(line);
    });
    expect(readFileSync(join(root, "a", "two.txt"), "utf8")).toBe("second\n");
    expect(readFileSync(join(aside, `${mark}-two.txt`), "utf8")).toBe("made again\n");
    expect(readFileSync(join(root, "b", "one.txt"), "utf8")).toBe("first\n");
    expect(journal.steps).toHaveLength(mark);
  });

  it("keeps in the journal a step it could not take back, for the next undo", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "one.txt"), "first\n");
    journal.rename(join(root, "a", "one.txt"), join(root, "b", "one.txt"));
    // A folder that lets nothing out, as Windows refuses a rename while a file is open.
    chmodSync(join(root, "b"), 0o500);
    onTestFinished(() => chmodSync(join(root, "b"), 0o700));
    const lines: string[] = [];

    journal.undoSince(0, (line) => lines.push(line));
    expect(journal.steps).toEqual([
      { kind: "rename", from: join(root, "a", "one.txt"), to: join(root, "b", "one.txt") },
    ]);
    expect(readFileSync(join(root, "b", "one.txt"), "utf8")).toBe("first\n");
    expect(lines).toHaveLength(1);
    chmodSync(join(root, "b"), 0o700);
    expect(undoHandOver(journal.steps, join(root, "made-since"), () => {})).toEqual([]);
    expect(readFileSync(join(root, "a", "one.txt"), "utf8")).toBe("first\n");
  });
});
