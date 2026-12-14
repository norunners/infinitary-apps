import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { openInMemoryDatabase } from "../storage/db";
import { SessionCompletionStore } from "../storage/sessionCompletionStore";
import { TaskRepetitionStore } from "../storage/taskRepetitionStore";
import { transcriptLines } from "../tasks/crewTranscript";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  collectFieldDescriptions,
  fieldToFlag,
  fieldToKebab,
  type JsonSchema,
  parseAppToolParams,
} from "./appToolCommands";
import {
  APP_TOOL_COMMANDS,
  appCommandForTool,
  bridgedToolFromShellCommand,
  isBridgedAppTool,
} from "./appToolRegistry";
import { parseAxiArguments, runTaskAxiCli } from "./cli";

// Measured Mac run: 220 seeded cases in three forms, two quoted through bash + PowerShell, complete in ~11 s.
vi.setConfig({ testTimeout: 30_000 });

const AXI_BIN = resolve(__dirname, "../../../resources/axi-bin");
const WIN_LAUNCH = join(AXI_BIN, "infinitary-win-launch");

const BRIDGED_SPECS: readonly BridgeToolSpec[] = CREWMATE_TOOLS.filter((tool) =>
  isBridgedAppTool(tool.name),
).map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
}));

/** Deterministic Mulberry32 PRNG for Layer 1 fixed-seed property checks. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

const STRING_POOL = [
  "simple-value",
  "two words with spaces",
  "quoted \"double\" and 'single' text",
  "--leading-dash-flag",
  "--help",
  "@handle-with-at",
  "R&D | a < b > c",
  "path\\with\\backslashes",
  "line one\nline two",
  "unicode: café 日本語",
  "$HOME `whoami` $(id)",
  "true",
  "false",
  "",
];

/** Generates a schema-valid value for any TypeBox JSON Schema shape using `rng`. */
function generateForSchema(schema: JsonSchema, rng: () => number, depth = 0): unknown {
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return pick(rng, schema.enum);
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    const member = pick(rng, schema.anyOf as JsonSchema[]);
    return generateForSchema(member, rng, depth + 1);
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const member = pick(rng, schema.oneOf as JsonSchema[]);
    return generateForSchema(member, rng, depth + 1);
  }

  const type = schema.type;
  if (type === "boolean") return rng() < 0.5;
  if (type === "integer") {
    const min = typeof schema.minimum === "number" ? schema.minimum : -10;
    const max = typeof schema.maximum === "number" ? schema.maximum : 100;
    return Math.floor(min + rng() * (max - min + 1));
  }
  if (type === "number") {
    const min = typeof schema.minimum === "number" ? schema.minimum : 0;
    const max = typeof schema.maximum === "number" ? schema.maximum : 100;
    return Math.round((min + rng() * (max - min)) * 100) / 100;
  }
  if (type === "string") {
    return pick(rng, STRING_POOL);
  }
  if (type === "array") {
    const items = (schema.items ?? { type: "string" }) as JsonSchema;
    const count = depth > 2 ? 0 : Math.floor(rng() * 3);
    const out: unknown[] = [];
    for (let i = 0; i < count; i++) out.push(generateForSchema(items, rng, depth + 1));
    return out;
  }
  if (type === "object") {
    const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
    const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    const keys = Object.keys(props);
    if (keys.length === 0) {
      // Free-form object (e.g. `validation`, `result`, `args`, `effect`).
      return { kind: pick(rng, ["a", "b"]), count: Math.floor(rng() * 10) };
    }
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (required.has(key) || (depth < 3 && rng() < 0.45)) {
        out[key] = generateForSchema(props[key] as JsonSchema, rng, depth + 1);
      }
    }
    return out;
  }
  // `Type.Any()` / empty schema: return a JSON-safe scalar or object.
  return pick(rng, [{ kind: "manual", label: "Done" }, "value", 42, true]);
}

/**
 * Serializes a parameter object for `tool` into CLI `argv` tokens for
 * round-trip testing, writing each boolean in a form `rng` picks: bare or
 * `--no-<flag>`, or its value after a space or `=`.
 */
function serializeAppToolCall(
  tool: BridgeToolSpec,
  params: Record<string, unknown>,
  rng: () => number,
): string[] {
  const props = (tool.parameters.properties ?? {}) as Record<string, JsonSchema>;
  const argv: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const schema = props[key];
    if (!schema) continue;
    const flag = fieldToFlag(key);
    const kebab = fieldToKebab(key);
    if (schema.type === "boolean") {
      const forms =
        value === true
          ? [[flag], [flag, "true"], [`${flag}=true`]]
          : [[`--no-${kebab}`], [flag, "false"], [`${flag}=false`]];
      argv.push(...pick(rng, forms));
      continue;
    }
    if (schema.type === "string") {
      const str = String(value);
      if (str.startsWith("--")) argv.push(`${flag}=${str}`);
      else argv.push(flag, str);
      continue;
    }
    if (schema.type === "integer" || schema.type === "number") {
      argv.push(flag, String(value));
      continue;
    }
    if (
      schema.type === "array" &&
      schema.items &&
      typeof schema.items === "object" &&
      ["string", "integer", "number", "boolean"].includes(String((schema.items as JsonSchema).type))
    ) {
      const list = Array.isArray(value) ? value : [];
      if (list.length === 0) {
        argv.push(`${flag}-json`, "[]");
      } else {
        for (const item of list) {
          const str = String(item);
          if (str.startsWith("--")) argv.push(`${flag}=${str}`);
          else argv.push(flag, str);
        }
      }
      continue;
    }
    argv.push(flag, JSON.stringify(value));
  }
  return argv;
}

function bashQuote(arg: string): string {
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

/**
 * Windows PowerShell 5.1 Legacy `NeedQuotes` serialization (matches
 * `windowsLauncher.integration.test.ts`).
 */
function serializePowerShellLegacy(arg: string): string {
  if (arg === "") return '""';
  let quoteCount = 0;
  let needQuotes = false;
  for (let i = 0; i < arg.length; i++) {
    const ch = arg[i];
    if (ch === '"') quoteCount++;
    else if ((ch === " " || ch === "\t") && quoteCount % 2 === 0) needQuotes = true;
  }
  return needQuotes ? `"${arg}"` : arg;
}

/** PowerShell 7 Standard / CommandLineToArgvW serialization. */
function serializeCommandLineStandard(arg: string): string {
  if (arg === "") return '""';
  if (!/[ \t"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes++;
    } else if (ch === '"') {
      out += `${"\\".repeat(backslashes * 2 + 1)}"`;
      backslashes = 0;
    } else {
      out += "\\".repeat(backslashes) + ch;
      backslashes = 0;
    }
  }
  out += `${"\\".repeat(backslashes * 2)}"`;
  return out;
}

function roundTripBash(argv: readonly string[]): string[] {
  const script = `printf '%s\\0' ${argv.map(bashQuote).join(" ")}`;
  const res = spawnSync("/bin/bash", ["-c", script], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`bash failed: ${res.stderr}`);
  return res.stdout === "" ? [] : res.stdout.slice(0, -1).split("\0");
}

function roundTripWinLaunch(
  command: string,
  argv: readonly string[],
  mode: "legacy" | "standard",
): string[] {
  const self = `C:\\Program Files\\Infinitary\\resources\\axi-bin\\${command}.cmd`;
  const serialized = argv
    .map((arg) =>
      mode === "legacy" ? serializePowerShellLegacy(arg) : serializeCommandLineStandard(arg),
    )
    .join(" ");
  const cmdline = `C:\\Windows\\system32\\cmd.exe /c ""${self}"${serialized ? ` ${serialized}` : ""}"`;
  const res = spawnSync("/bin/bash", [WIN_LAUNCH, "--parse-only"], {
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      INFINITARY_WIN_TOOL: command,
      INFINITARY_WIN_DIR: AXI_BIN,
      INFINITARY_WIN_SELF: self,
      INFINITARY_WIN_CMDLINE: cmdline,
    },
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`win-launch (${mode}) exited ${res.status}: ${res.stderr} for ${cmdline}`);
  }
  return res.stdout === "" ? [] : res.stdout.slice(0, -1).split("\0");
}

async function runCli(
  commandName: string,
  specs: readonly BridgeToolSpec[],
  argv: string[],
  connect: () => Promise<AppToolConnection>,
  cwd = "",
): Promise<{ stdout: string; exitCode: number }> {
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(appToolAxi(commandName, specs, "9.9.9-test", connect, cwd), argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    return { stdout, exitCode: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = saved;
  }
}

describe("schema-driven AXI bridge (INF-9584 part 1, Layer 1)", () => {
  it("maps all 22 bridged crewmate tools across the 6 commands and excludes the 3 reader tools", () => {
    expect(BRIDGED_SPECS).toHaveLength(22);
    expect(APP_TOOL_COMMANDS).toHaveLength(6);
    const totalVerbs = APP_TOOL_COMMANDS.reduce((sum, cmd) => sum + cmd.verbs.length, 0);
    expect(totalVerbs).toBe(22);
    for (const reader of ["web_read", "integrations", "use_integration"]) {
      expect(isBridgedAppTool(reader)).toBe(false);
    }
  });

  /**
   * Layer 1 help-sentence check: every sentence of every tool's description
   * and every field description (top-level and nested) appears word for word
   * in its command's help.
   */
  it("carries every sentence of every tool description and every field description verbatim in command help", async () => {
    const neverConnect = async (): Promise<AppToolConnection> => {
      throw new Error("help must not connect");
    };
    for (const spec of BRIDGED_SPECS) {
      const mapping = appCommandForTool(spec.name);
      expect(mapping, spec.name).toBeDefined();
      if (!mapping) continue;
      const { command, verb } = mapping;
      const cmdSpecs = BRIDGED_SPECS.filter((s) => appCommandForTool(s.name)?.command === command);

      const top = await runCli(command, cmdSpecs, ["--help"], neverConnect);
      expect(top.exitCode, `${command} --help`).toBe(0);
      const topDecoded = decode(top.stdout) as {
        commands?: Array<{ command: string; description: string }>;
      };
      const topEntry = topDecoded.commands?.find((c) => c.command === verb);
      expect(topEntry?.description, `${command} --help ${verb}`).toBe(spec.description);

      const verbHelp = await runCli(command, cmdSpecs, [verb, "--help"], neverConnect);
      expect(verbHelp.exitCode, `${command} ${verb} --help`).toBe(0);
      const verbDecoded = decode(verbHelp.stdout) as {
        description?: string;
        flags?: Record<string, { description?: string }>;
        fields?: Array<{ path: string; description: string }>;
      };
      expect(verbDecoded.description, `${command} ${verb} description`).toBe(spec.description);

      // Every sentence of the tool description must appear verbatim.
      const sentences = spec.description
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      expect(sentences.length, `${spec.name} sentences`).toBeGreaterThan(0);
      for (const sentence of sentences) {
        expect(verbDecoded.description, `${spec.name} missing sentence`).toContain(sentence);
      }

      // Every top-level and nested field description must appear verbatim.
      const fieldDescs = collectFieldDescriptions(spec.parameters);
      const renderedText = JSON.stringify(verbDecoded);
      for (const { path, description } of fieldDescs) {
        expect(
          renderedText.includes(JSON.stringify(description).slice(1, -1)),
          `${spec.name}.${path} description missing from help`,
        ).toBe(true);
      }
    }
  });

  /**
   * Formal verification (fixed-seed property test, Layer 1):
   * Rule: Every valid parameter object for any of the 22 bridged crewmate
   * tools parses back to the identical parameter object, whether it is
   * written as flags (each boolean bare, as `--no-<flag>`, or with true or
   * false after a space or `=`), as one inline `--input` object, or split
   * between the two, and whether it is passed straight or through bash and
   * PowerShell quoting via the real launchers (the flags form in every case,
   * one of the two `--input` forms in turn).
   * INF-9707's evaluation saw `--side-effect true` and inline `--input` JSON
   * refused.
   */
  it("round-trips 220 fixed-seed schema-generated calls across all 22 tools as flags, inline --input and both, through bash and PowerShell quoting", () => {
    const rng = mulberry32(0x9584_0001);
    const CASES_PER_TOOL = 10;
    let totalChecked = 0;

    for (const spec of BRIDGED_SPECS) {
      const mapping = appCommandForTool(spec.name);
      if (!mapping) throw new Error(`Missing mapping for ${spec.name}`);
      const cli = appToolAxi(
        mapping.command,
        [spec],
        "9.9.9-test",
        async () => {
          throw new Error("parser-only check");
        },
        "",
      );
      const verbCmd = cli.commands[mapping.verb];
      if (!verbCmd) throw new Error(`Missing verb ${mapping.verb}`);
      const parse = (argv: string[]) =>
        parseAppToolParams(
          mapping.command,
          mapping.verb,
          spec,
          parseAxiArguments(argv, verbCmd.flags, verbCmd.flagHelp),
          "",
        );

      for (let i = 0; i < CASES_PER_TOOL; i++) {
        const generated = generateForSchema(spec.parameters, rng) as Record<string, unknown>;
        const keys = Object.keys(generated);
        const split = Math.floor(rng() * (keys.length + 1));
        const inInput = Object.fromEntries(keys.slice(0, split).map((k) => [k, generated[k]]));
        const asFlags = Object.fromEntries(keys.slice(split).map((k) => [k, generated[k]]));
        const forms: Record<string, string[]> = {
          flags: serializeAppToolCall(spec, generated, rng),
          input: ["--input", JSON.stringify(generated)],
          both: ["--input", JSON.stringify(inInput), ...serializeAppToolCall(spec, asFlags, rng)],
        };

        for (const [index, [form, argv]] of Object.entries(forms).entries()) {
          const at = `${form} ${spec.name}#${i}`;
          // 1. Direct parse round-trip.
          expect(parse(argv), `direct ${at}`).toEqual(generated);
          // Each process spawn costs about 10 ms, so quoting takes the flags form in every
          // case and one of the two --input forms in turn.
          if (index !== 0 && index !== 1 + (i % 2)) continue;

          // 2. Real /bin/bash quoting round-trip.
          const bashArgv = roundTripBash([mapping.verb, ...argv]);
          expect(bashArgv[0]).toBe(mapping.verb);
          expect(parse(bashArgv.slice(1)), `bash ${at}`).toEqual(generated);

          // 3. Real infinitary-win-launch PowerShell Standard quoting (every single-line
          //    non-metacharacter case; cmd.exe /c rejects newlines and unquoted & | < >).
          const fullArgv = [mapping.verb, ...argv];
          const cmdSafe = fullArgv.every(
            (a) => !a.includes("\n") && !a.includes("\r") && !/[&|<>]/.test(a),
          );
          if (cmdSafe) {
            const psStd = roundTripWinLaunch(mapping.command, fullArgv, "standard");
            expect(psStd, `ps7 ${at}`).toEqual(fullArgv);
            // PowerShell 5.1 Legacy handles args without raw `"` inside non-JSON plain strings.
            const legacySafe = fullArgv.every(
              (a) => !a.includes('"') || a.startsWith("{") || a.startsWith("["),
            );
            if (legacySafe) {
              const psLegacy = roundTripWinLaunch(mapping.command, fullArgv, "legacy");
              expect(psLegacy, `ps5 ${at}`).toEqual(fullArgv);
            }
          }
        }
        totalChecked++;
      }
    }
    expect(totalChecked).toBe(BRIDGED_SPECS.length * CASES_PER_TOOL);
  });

  it("supports --input file.json, --<flag>-file, @file.json, --no-<bool>, and exits 2 naming the field on malformed input", async () => {
    const dir = scratchDir("infinitary-bridge-files-");
    const reportSpec = BRIDGED_SPECS.find((s) => s.name === "report");
    const followupSpec = BRIDGED_SPECS.find((s) => s.name === "file_followup");
    if (!reportSpec || !followupSpec) throw new Error("Missing report or file_followup spec");
    const received: Array<{ tool: string; params: Record<string, unknown> }> = [];
    const connect = async (): Promise<AppToolConnection> => ({
      call: async (_cmd, _op, input) => {
        if ("tool" in input) received.push(input);
        return { kind: "answer", answer: { text: JSON.stringify({ ok: true }) } };
      },
    });

    // --text-file + --work-wait @file.json + --no-finished
    writeFileSync(join(dir, "report.md"), "Intent\nVerified end to end.\n");
    writeFileSync(
      join(dir, "wait.json"),
      JSON.stringify({ observation: "CI running", cheapestWay: "Wait for completion" }),
    );
    const res1 = await runCli(
      "infinitary-task-axi",
      [reportSpec, followupSpec],
      [
        "report",
        "--summary",
        "Done",
        "--text-file",
        "report.md",
        "--work-wait",
        "@wait.json",
        "--no-finished",
      ],
      connect,
      dir,
    );
    expect(res1.exitCode).toBe(0);
    expect(received[0]).toEqual({
      tool: "report",
      params: {
        summary: "Done",
        text: "Intent\nVerified end to end.\n",
        work_wait: { observation: "CI running", cheapestWay: "Wait for completion" },
        finished: false,
      },
    });

    // --input whole-call JSON file
    writeFileSync(
      join(dir, "call.json"),
      JSON.stringify({
        title: "Fix flake",
        goal: "Stabilize test",
        why: "Fails on main",
        test_failure: true,
        test_path: "src/a.test.ts",
      }),
    );
    const res2 = await runCli(
      "infinitary-task-axi",
      [reportSpec, followupSpec],
      ["followup", "--input", "call.json"],
      connect,
      dir,
    );
    expect(res2.exitCode).toBe(0);
    expect(received[1]).toEqual({
      tool: "file_followup",
      params: {
        title: "Fix flake",
        goal: "Stabilize test",
        why: "Fails on main",
        test_failure: true,
        test_path: "src/a.test.ts",
      },
    });

    // Malformed call: missing required field exits 2 and names the field + its help.
    const missing = await runCli(
      "infinitary-task-axi",
      [reportSpec],
      ["report", "--summary", "No text"],
      connect,
      dir,
    );
    expect(missing.exitCode).toBe(2);
    expect(missing.stdout).toContain("code: VALIDATION_ERROR");
    expect(missing.stdout).toContain("text");
    expect(missing.stdout).toContain("--text");

    // Refusal from tool owner exits 1.
    const refused = await runCli(
      "infinitary-task-axi",
      [reportSpec],
      ["report", "--text", "Done"],
      async () => ({
        call: async () => ({
          kind: "answer",
          answer: { text: "Report refused: missing summary.", refused: "refused" },
        }),
      }),
      dir,
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stdout).toContain("code: REFUSED");
    expect(refused.stdout).toContain("Report refused: missing summary.");
  });

  /**
   * INF-9707's evaluation: crewmates wrote `tasks --side-effect true`, refused
   * as a stray positional argument, and passed `--input` inline JSON, refused
   * 10 times as a missing file.
   */
  it("takes a boolean's true or false after a space or =, and a whole call's JSON inline, @file or as a path", async () => {
    const dir = scratchDir("infinitary-bridge-forms-");
    const tasksSpec = BRIDGED_SPECS.find((s) => s.name === "tasks");
    const followupSpec = BRIDGED_SPECS.find((s) => s.name === "file_followup");
    if (!tasksSpec || !followupSpec) throw new Error("Missing tasks or file_followup spec");
    const specs = [tasksSpec, followupSpec];
    const received: Array<Record<string, unknown>> = [];
    const connect = async (): Promise<AppToolConnection> => ({
      call: async (_cmd, _op, input) => {
        if ("tool" in input) received.push(input.params);
        return { kind: "answer", answer: { text: JSON.stringify({ ok: true }) } };
      },
    });
    const run = (argv: string[]) => runCli("infinitary-task-axi", specs, argv, connect, dir);

    for (const [argv, sideEffect] of [
      [["tasks", "--side-effect", "true", "--status", "open"], true],
      [["tasks", "--side-effect", "false", "--status", "open"], false],
      [["tasks", "--side-effect=false", "--status", "open"], false],
      [["tasks", "--side-effect", "--status", "open"], true],
    ] as const) {
      const res = await run([...argv]);
      expect(res.exitCode, argv.join(" ")).toBe(0);
      expect(received.pop(), argv.join(" ")).toEqual({ side_effect: sideEffect, status: "open" });
    }

    const wrong = await run(["tasks", "--side-effect=yes"]);
    expect(wrong.exitCode).toBe(2);
    expect(wrong.stdout).toContain("Flag --side-effect takes true, false or no value");

    const call = { title: "Fix flake", goal: "Stabilize test", why: "Fails on main" };
    writeFileSync(join(dir, "call.json"), JSON.stringify(call));
    for (const input of [JSON.stringify(call), "@call.json", "call.json"]) {
      const res = await run(["followup", "--input", input]);
      expect(res.exitCode, input).toBe(0);
      expect(received.pop(), input).toEqual(call);
    }

    const broken = await run(["followup", "--input", '{"title": "Fix flake",']);
    expect(broken.exitCode).toBe(2);
    expect(broken.stdout).toContain("--input is not valid JSON");
    expect(broken.stdout).toContain("inline, @file or a file path");
  });

  it("attributes bridged command+verb bash calls to their tool in repetition tracking and transcript view", () => {
    expect(bridgedToolFromShellCommand("infinitary-forge-axi read --path /repos/o/r")).toEqual({
      command: "infinitary-forge-axi",
      verb: "read",
      tool: "github_read",
    });
    expect(
      bridgedToolFromShellCommand("C:\\bin\\infinitary-task-axi.cmd progress --text hi"),
    ).toEqual({
      command: "infinitary-task-axi",
      verb: "progress",
      tool: "note_progress",
    });
    expect(bridgedToolFromShellCommand("infinitary-task-axi")).toEqual({
      command: "infinitary-task-axi",
    });

    // SessionCompletionStore -> TaskRepetitionStore attributes 3 failed repeats to `github_read`.
    const dir = scratchDir("infinitary-bridge-rep-");
    const sessionFile = join(dir, "session.jsonl");
    const cmd = "infinitary-forge-axi read --path /repos/o/r/issues";
    const lines = [1, 2, 3].flatMap((n) => [
      JSON.stringify({
        type: "message",
        id: `a${n}`,
        timestamp: 1000 + n * 10,
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: `c${n}`, name: "bash", arguments: { command: cmd } }],
        },
      }),
      JSON.stringify({
        type: "message",
        id: `r${n}`,
        timestamp: 1005 + n * 10,
        message: {
          role: "toolResult",
          toolCallId: `c${n}`,
          isError: true,
          content: [{ type: "text", text: "error: 404\ncode: REFUSED" }],
        },
      }),
    ]);
    writeFileSync(sessionFile, `${lines.join("\n")}\n`);

    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db });
    seedTask(tasks, { id: "bridge-rep-task", title: "Test", status: "running" });
    const completion = new SessionCompletionStore(join(dir, "comp.db"));
    const rep = new TaskRepetitionStore(db);
    const notices: Array<{ toolName: string; count: number }> = [];
    try {
      completion.activate(sessionFile, 0);
      completion.scan(sessionFile, (event) => {
        rep.consume("bridge-rep-task", event, (notice) => notices.push(notice));
      });
    } finally {
      completion.close();
      db.close();
    }
    expect(notices).toEqual([
      expect.objectContaining({ toolName: "github_read", count: 3, outcome: "failed" }),
    ]);

    // Transcript view reads bridged command+verb as its tool name without leaking raw arguments.
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const rendered = transcriptLines([{ file: "session.jsonl", entries }], dir, [], [], false);
    const toolLines = rendered.filter((line) => line.kind === "tool");
    expect(toolLines).toHaveLength(3);
    expect(toolLines[0]).toMatchObject({
      kind: "tool",
      name: "github_read",
      target: "infinitary-forge-axi read",
    });
  });
});
