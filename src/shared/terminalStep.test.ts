import { describe, expect, it } from "vitest";
import { requiredActionSchema } from "./requiredActions";
import { outputTail, requiredActionTerminalSchema, unknownComputersRefusal } from "./terminalStep";

// The #399 plan's declaration rules (docs/required-actions.md, "A step that
// runs in your terminal"): a step's command, folder and version are refused
// by position when they hold a character a terminal could hide, and a
// relative folder or a version without a folder is refused.

const REBUILD = "cd ~/nix-config\nsudo darwin-rebuild switch --flake .#my-mac";

function refusal(terminal: unknown): string[] {
  const parsed = requiredActionTerminalSchema.safeParse(terminal);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

describe("a terminal step's declaration", () => {
  it("takes a command with newlines and tabs, its computers, a folder and a full commit", () => {
    expect(
      refusal({
        command: `${REBUILD}\n\techo done`,
        on: ["this-mac"],
        folder: "/Users/sam/nix-config",
        version: "0123456789abcdef0123456789abcdef01234567",
      }),
    ).toEqual([]);
    expect(
      refusal({
        command: "Start-Process -Verb RunAs pwsh",
        on: ["pc-1"],
        folder: "C:\\Users\\sam",
      }),
    ).toEqual([]);
  });

  it.each([
    ["a zero-width space", "sudo\u200b rm", 5, "U+200B", "an invisible"],
    ["a right-to-left override", "echo \u202esafe", 6, "U+202E", "a direction-changing"],
    ["an escape", "echo \u001b[2Jhi", 6, "U+001B", "a control"],
    ["a carriage return", "echo hi\rrm -rf ~", 8, "U+000D", "a control"],
    ["a byte-order mark after an emoji", "🙂\ufeffecho", 2, "U+FEFF", "an invisible"],
    // Review finding F6: every default-ignorable range, one character each.
    ["a soft hyphen", "rm -\u00adrf", 5, "U+00AD", "an invisible"],
    ["a combining grapheme joiner", "echo \u034fx", 6, "U+034F", "an invisible"],
    ["a Hangul choseong filler", "echo \u115fx", 6, "U+115F", "an invisible"],
    ["a Hangul jungseong filler", "echo \u1160x", 6, "U+1160", "an invisible"],
    ["a Khmer inherent vowel", "echo \u17b4x", 6, "U+17B4", "an invisible"],
    ["a Mongolian variation selector", "echo \u180bx", 6, "U+180B", "an invisible"],
    ["an invisible function application", "echo \u2061x", 6, "U+2061", "an invisible"],
    ["a deprecated format character", "echo \u206ax", 6, "U+206A", "an invisible"],
    ["a Hangul filler", "echo \u3164x", 6, "U+3164", "an invisible"],
    ["a variation selector", "echo \ufe0fx", 6, "U+FE0F", "an invisible"],
    ["a halfwidth Hangul filler", "echo \uffa0x", 6, "U+FFA0", "an invisible"],
    ["a shorthand format control", "echo \u{1bca0}x", 6, "U+1BCA0", "an invisible"],
    ["a musical symbol format character", "echo \u{1d173}x", 6, "U+1D173", "an invisible"],
    ["a tag character", "echo \u{e0041}x", 6, "U+E0041", "an invisible"],
    ["a supplementary variation selector", "echo \u{e0100}x", 6, "U+E0100", "an invisible"],
  ])("refuses %s in the command by its position", (_name, command, position, code, kind) => {
    const [message] = refusal({ command, on: ["this-mac"] });
    expect(message).toContain(`character ${position} (${code}) is ${kind} character`);
  });

  it("refuses a newline in the folder, a relative folder, and a version without a folder or not a full commit", () => {
    expect(refusal({ command: "ls", on: ["this-mac"], folder: "/tmp/a\nb" })[0]).toContain(
      "character 7 (U+000A) is a control character",
    );
    expect(refusal({ command: "ls", on: ["this-mac"], folder: "nix-config" })[0]).toContain(
      "must be absolute",
    );
    expect(
      refusal({
        command: "ls",
        on: ["this-mac"],
        version: "0123456789abcdef0123456789abcdef01234567",
      }),
    ).toEqual(["a version pins a folder: name the folder it must be at, or leave version out"]);
    expect(refusal({ command: "ls", on: ["this-mac"], folder: "/tmp", version: "main" })).toEqual([
      "the version is a full 40-character commit id from git rev-parse",
    ]);
  });

  it("refuses a blank command, no computer and a computer named twice", () => {
    expect(refusal({ command: " \n", on: ["this-mac"] })).toEqual(["the command is blank"]);
    expect(refusal({ command: "ls", on: [] })).not.toEqual([]);
    expect(refusal({ command: "ls", on: ["this-mac", "this-mac"] })).toEqual([
      "a computer is named twice",
    ]);
  });

  it("names every computer the home knows when a step names one it does not", () => {
    expect(
      unknownComputersRefusal(
        "rebuild",
        ["this-mac", "old-mini"],
        [
          { id: "this-mac", name: "Studio" },
          { id: "dev-1", name: "Build box" },
        ],
      ),
    ).toBe(
      'Required action rebuild: terminal.on names "old-mini", which is no computer of this first mate\'s. Name one or more of: this-mac (Studio), dev-1 (Build box).',
    );
    expect(
      unknownComputersRefusal("rebuild", ["dev-1"], [{ id: "dev-1", name: "Build box" }]),
    ).toBeUndefined();
  });

  it("is part of a required action, whose completion can be terminal", () => {
    const parsed = requiredActionSchema.safeParse({
      id: "rebuild",
      target: "this Mac",
      title: "Rebuild this Mac's system",
      consequence: "Until then this Mac keeps its old system.",
      instructions: ["Run the command in your terminal."],
      criterion: "darwin-rebuild exits with status 0.",
      prerequisites: [],
      completion: { kind: "terminal" },
      terminal: { command: REBUILD, on: ["this-mac"] },
    });
    expect(parsed.success).toBe(true);
  });
});

describe("the end of a run's output", () => {
  it("keeps the last 200 lines", () => {
    const lines = Array.from({ length: 250 }, (_, index) => `line ${index + 1}`);
    const tail = outputTail(`${lines.join("\r\n")}\r\n`).split("\n");
    expect(tail).toHaveLength(200);
    expect(tail[0]).toBe("line 51");
    expect(tail.at(-1)).toBe("line 250");
  });
});
