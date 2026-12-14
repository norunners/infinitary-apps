import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import {
  type AppToolAnswer,
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
} from "./appToolCommands";
import { isBridgedAppTool } from "./appToolRegistry";
import { appCommandsNote } from "./appToolSwitch";
import { parseAxiArguments, runTaskAxiCli } from "./cli";

/**
 * Intent: INF-13056's approved plan, part `forgiving-calls`, after principles
 * 3, 6 and 9 of axi.md. In INF-11344's Claude run 8 of 14 malformed calls gave
 * a lone required text without its flag (`progress "..."`, `report "..."`),
 * a refusal sent the crewmate to read help before its retry, one refusal
 * echoed a 1,569-character argument whole, and every answer ended by
 * pointing at help. Each rule here is a closed fact of the tool's schema.
 */

const SPECS: readonly BridgeToolSpec[] = CREWMATE_TOOLS.filter((tool) =>
  isBridgedAppTool(tool.name),
).map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
}));

type Call = { tool: string; params: Record<string, unknown> };

async function run(
  command: string,
  argv: string[],
  answer: AppToolAnswer = { text: JSON.stringify({ ok: true }) },
): Promise<{ exitCode: number; out: Record<string, unknown>; stdout: string; calls: Call[] }> {
  const calls: Call[] = [];
  const connect = async (): Promise<AppToolConnection> => ({
    call: async (_command, _op, input) => {
      if ("tool" in input) calls.push(input);
      return { kind: "answer", answer };
    },
  });
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(appToolAxi(command, SPECS, "9.9.9-test", connect), argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    const out = decode(stdout) as Record<string, unknown>;
    return { exitCode: Number(process.exitCode ?? 0), out, stdout, calls };
  } finally {
    process.exitCode = saved;
  }
}

/** A report's text as INF-11344's runs wrote one, 1,569 characters long. */
const LONG_REPORT = (() => {
  const sentence =
    "Intent: keep the release notes check green. Verified: pnpm check:changed passed and the journey ran three times. ";
  const text = sentence.repeat(14);
  return text.slice(0, 1569);
})();

describe("a lone required text given without its flag", () => {
  it("fills the one required string field of progress, report, close and read", async () => {
    for (const [command, argv, expected] of [
      [
        "infinitary-task-axi",
        ["progress", "Tests pass on the branch"],
        { text: "Tests pass on the branch" },
      ],
      [
        "infinitary-task-axi",
        ["report", "Done", "--summary", "Shipped"],
        { text: "Done", summary: "Shipped" },
      ],
      ["infinitary-card-axi", ["close", "card-plan-1"], { card_id: "card-plan-1" }],
      ["infinitary-forge-axi", ["read", "/repos/o/r/pulls/12"], { path: "/repos/o/r/pulls/12" }],
    ] as const) {
      const res = await run(command, [...argv]);
      expect(res.exitCode, argv.join(" ")).toBe(0);
      expect(
        res.calls.map((call) => call.params),
        argv.join(" "),
      ).toEqual([expected]);
    }
  });

  it("still refuses two arguments, a verb with other required fields, one with none, and the value given twice", async () => {
    const twice = await run("infinitary-task-axi", ["progress", "One", "Two"]);
    expect(twice.exitCode).toBe(2);
    expect(twice.out.error).toBe(
      'progress takes at most one argument, its --text: unexpected "Two"',
    );

    // reply needs card_id and text; file_followup title, goal and why.
    for (const argv of [
      ["infinitary-card-axi", "reply", "Looks good"],
      ["infinitary-task-axi", "followup", "Flaky test"],
      ["infinitary-task-axi", "tasks", "intake"],
    ]) {
      const [command = "", ...rest] = argv;
      const res = await run(command, rest);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(String(res.out.error), argv.join(" ")).toContain(
        "takes flags rather than positional arguments",
      );
      expect(res.calls, argv.join(" ")).toEqual([]);
    }

    const both = await run("infinitary-task-axi", ["progress", "One", "--text", "Two"]);
    expect(both.exitCode).toBe(2);
    expect(both.out.error).toBe("Give --text once: as a flag or as the one argument, not both");
    expect(both.calls).toEqual([]);
  });
});

describe("a flag written with underscores", () => {
  it("resolves to the dashed flag of the same field, with a value after a space or =", async () => {
    const spaced = await run("infinitary-card-axi", [
      "reply",
      "--card_id",
      "card-1",
      "--text",
      "Yes",
    ]);
    expect(spaced.exitCode).toBe(0);
    expect(spaced.calls[0]?.params).toEqual({ card_id: "card-1", text: "Yes" });

    const joined = await run("infinitary-task-axi", ["tasks", "--side_effect=false"]);
    expect(joined.exitCode).toBe(0);
    expect(joined.calls[0]?.params).toEqual({ side_effect: false });
  });

  it("stays refused where a command does not ask for it, as the browser's commands do not", () => {
    expect(() => parseAxiArguments(["--card_id", "card-1"], { "--card-id": "value" })).toThrow(
      "Unknown flag: --card_id",
    );
  });
});

describe("a refused call", () => {
  it("lists the verb's flags with their types, required first, in place of a help read", async () => {
    const res = await run("infinitary-card-axi", ["reply", "--card", "card-1", "--text", "Yes"]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe("Unknown flag: --card");
    const help = res.out.help as string[];
    expect(help.slice(0, 2)).toEqual(["--card-id string (required)", "--text string (required)"]);
    expect(help).toContain("--answers-message integer, at least 1");
    expect(help.some((line) => line.includes("--help"))).toBe(false);
    expect(help.some((line) => line.startsWith("--text-file"))).toBe(false);
  });

  it("lists them on a positional refusal and on a refusal of the tool's own schema, never on the tool's own refusal", async () => {
    const positional = await run("infinitary-task-axi", ["tasks", "intake"]);
    expect(positional.out.help).toContain("--key string");

    const schema = await run("infinitary-task-axi", ["progress", "--text", "x"], {
      text: "note_progress refused: plan[0].state: expected one of done, current, next, skipped",
      refused: "invalid",
    });
    expect(schema.exitCode).toBe(2);
    expect((schema.out.help as string[])[0]).toBe("--text string (required)");

    const owner = await run("infinitary-change-axi", ["open", "--title", "fix: x"], {
      text: "Push first.",
      refused: "refused",
    });
    expect(owner.exitCode).toBe(1);
    expect(owner.out.help).toBeUndefined();
  });

  it("quotes at most the first 80 characters of an argument", async () => {
    const res = await run("infinitary-task-axi", ["tasks", LONG_REPORT]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe(
      `tasks takes flags rather than positional arguments: unexpected ${JSON.stringify(LONG_REPORT.slice(0, 80))}... (1569 characters)`,
    );
    expect(res.stdout).not.toContain(LONG_REPORT.slice(0, 81));

    const number = await run("infinitary-forge-axi", ["workflow", "--run-id", LONG_REPORT]);
    expect(number.out.error).toBe(
      `Invalid integer for --run-id: ${JSON.stringify(LONG_REPORT.slice(0, 80))}... (1569 characters)`,
    );
  });
});

describe("a success that answers the call", () => {
  it("ends without a line pointing at help", async () => {
    const progress = await run("infinitary-task-axi", ["progress", "Tests pass"], {
      text: "Noted on your task's timeline.",
    });
    expect(progress.exitCode).toBe(0);
    expect(progress.out).toEqual({ noted: true });

    const closed = await run("infinitary-card-axi", ["close", "card-1"], {
      text: "Closed card-1.",
    });
    expect(closed.out).toEqual({ result: "Closed card-1." });
  });
});

describe("the prompt block for commands", () => {
  it("says several task commands may share one line joined by ;", () => {
    const note =
      appCommandsNote(
        CREWMATE_TOOLS.filter((tool) => tool.name === "report" || tool.name === "note_progress"),
      ) ?? "";
    expect(note.split("\n").at(-1)).toBe(
      "Several of these commands may share one shell line joined by `;`, and each answers in turn.",
    );
  });
});
