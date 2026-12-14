import { describe, expect, it } from "vitest";
import { parseRuns, runsWithKeys } from "./runs";

/**
 * docs/integrations.md, "MCP servers": what an MCP server runs is read by
 * no shell, and on Windows a backslash is part of the word as written, in
 * quotes or out (outside report #1171: a Windows path written in Runs lost
 * its backslashes, so the program it named was never found).
 *
 * The rules are checked for every word up to a length over the characters
 * a Windows path is written with, on the real parser: a word read back
 * must be exactly the word written, so the expected answer is the input.
 */

/** Every string of `length` characters from `alphabet`. */
function* wordsOf(alphabet: readonly string[], length: number): Generator<string> {
  if (length === 0) {
    yield "";
    return;
  }
  for (const shorter of wordsOf(alphabet, length - 1))
    for (const char of alphabet) yield `${shorter}${char}`;
}

/** Every non-empty string up to `longest` characters from `alphabet`. */
function everyWord(alphabet: readonly string[], longest: number): string[] {
  const words: string[] = [];
  for (let length = 1; length <= longest; length++) words.push(...wordsOf(alphabet, length));
  return words;
}

const program = (line: string) => {
  const runs = parseRuns(line, "win32");
  if (runs.kind !== "program") throw new Error(`${line} read as an address`);
  return runs;
};

/** What a path on a Windows PC is written with, but a space or a quote. */
const UNQUOTED = ["a", "\\", "/", ":", ".", "="];
/** The same inside double quotes, which also keep a space and a single quote. */
const IN_DOUBLE = ["a", "\\", " ", "'", ":"];
/** The same inside single quotes, which also keep a double quote, $ and `. */
const IN_SINGLE = ["a", "\\", " ", '"', "$", "`"];

describe("a Runs line on Windows", () => {
  it("reads every unquoted word back as written, backslashes included, up to 5 characters", () => {
    const words = everyWord(UNQUOTED, 5);
    expect(words).toHaveLength(9330);
    for (const word of words) {
      const runs = program(`node.exe ${word} stdio`);
      expect(runs.args, word).toEqual([word, "stdio"]);
    }
  });

  it("reads every unquoted program back as written, up to 5 characters", () => {
    for (const word of everyWord(
      UNQUOTED.filter((char) => char !== "="),
      5,
    )) {
      expect(program(`${word} stdio`).command, word).toBe(word);
    }
  });

  it("reads every word in double quotes back as written between them, up to 5 characters", () => {
    for (const word of everyWord(IN_DOUBLE, 5)) {
      const runs = program(`"${word}" "${word}"`);
      expect([runs.command, ...runs.args], word).toEqual([word, word]);
    }
  });

  it("reads every word in single quotes back as written between them, up to 5 characters", () => {
    for (const word of everyWord(IN_SINGLE, 5)) {
      const runs = program(`'${word}' '${word}'`);
      expect([runs.command, ...runs.args], word).toEqual([word, word]);
    }
  });

  it("keeps the program and its arguments as written when its keys move to Secrets, up to 4 characters", () => {
    for (const word of everyWord(UNQUOTED, 4)) {
      const line = `NOTES_KEY=abc PATH="C:\\tools;C:\\Windows" C:\\tools\\${word} "${word} x" ${word}`;
      const kept = program(runsWithKeys(line, { NOTES_KEY: "notes-key" }, "win32"));
      expect([kept.command, ...kept.args], line).toEqual([`C:\\tools\\${word}`, `${word} x`, word]);
      expect(kept.keys, line).toEqual({ NOTES_KEY: "notes-key" });
      expect(kept.env, line).toEqual({ PATH: "C:\\tools;C:\\Windows" });
    }
  });

  it("starts the program the reporter wrote, its paths whole", () => {
    expect(
      program(
        String.raw`C:\hostedtoolcache\windows\node\24.23.0\x64\node.exe D:\a\notes\server.js stdio`,
      ),
    ).toMatchObject({
      command: String.raw`C:\hostedtoolcache\windows\node\24.23.0\x64\node.exe`,
      args: [String.raw`D:\a\notes\server.js`, "stdio"],
    });
    expect(
      program(
        String.raw`"C:\Program Files\nodejs\node.exe" "C:\Users\sam\My Notes\server.js" "\\files\share\notes\"`,
      ),
    ).toMatchObject({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: ["C:\\Users\\sam\\My Notes\\server.js", "\\\\files\\share\\notes\\"],
    });
  });
});

describe("a Runs line on a Mac or Linux", () => {
  it("still reads a backslash as escaping the next character, as a shell does", () => {
    const runs = parseRuns(String.raw`node /srv/My\ Notes/server.js "say \"hi\""`, "darwin");
    expect(runs).toMatchObject({ command: "node", args: ["/srv/My Notes/server.js", 'say "hi"'] });
  });
});
