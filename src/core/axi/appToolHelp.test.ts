import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { crewmateToolsFor } from "../pi/crewmateTaskTools";
import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
} from "./appToolCommands";
import { APP_TOOL_COMMANDS, isBridgedAppTool } from "./appToolRegistry";
import { withAppToolWords } from "./appToolWords";
import { runTaskAxiCli } from "./cli";

/**
 * Intent: INF-9707's evaluation of task commands against the typed tools.
 * Crewmates on commands were refused for what a tool's schema shows and its
 * help did not - progress's plan states (47 refusals on Claude, 80 of 96
 * runs on Codex), the change story's fields (52 and 30) - and read help once
 * per verb (94 extra reads on Claude, 435 against 246 on Codex). So each
 * JSON flag's help gives back its schema whole, and one `<command> --help`
 * read holds every verb's.
 */

/** What a crewmate on commands is served: the tools as `crewmateSessionSpec` binds them. */
const COMMAND_SPECS: readonly BridgeToolSpec[] = withAppToolWords("commands", () =>
  crewmateToolsFor("commands"),
)
  .filter((tool) => isBridgedAppTool(tool.name))
  .map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters as unknown as JsonSchema,
  }));

/**
 * The shell output a crewmate's model reads whole: Claude Code's Bash tool
 * cuts output past 30,000 characters (its BASH_MAX_OUTPUT_LENGTH default,
 * which the app does not raise), below Pi's shell, which keeps 32,768
 * (`OUTPUT_CAP` in src/core/jobs/jobManager.ts).
 */
const SHELL_OUTPUT_READ_WHOLE = 30_000;

type FlagEntry = {
  field?: string;
  type?: string;
  required?: boolean;
  values?: string;
  shape?: string;
  description?: string;
};
type VerbHelp = { flags?: Record<string, FlagEntry>; fields?: unknown; forms?: unknown };

async function helpText(command: string, argv: string[]): Promise<string> {
  const saved = process.exitCode;
  process.exitCode = 0;
  let out = "";
  try {
    await runTaskAxiCli(
      appToolAxi(command, COMMAND_SPECS, "0.0.0-test", async (): Promise<AppToolConnection> => {
        throw new Error("help must not connect");
      }),
      argv,
      {
        write: (chunk) => {
          out += chunk;
        },
      },
    );
    expect(process.exitCode ?? 0, `${command} ${argv.join(" ")}`).toBe(0);
    return out;
  } finally {
    process.exitCode = saved;
  }
}

/** A shape as written back, read with no help from the code that wrote it. */
type Read =
  | { kind: "values"; values: string[]; limits?: string }
  | { kind: "name"; name: string; limits?: string }
  | { kind: "list"; item: Read; limits?: string }
  | { kind: "tuple"; items: Read[]; limits?: string }
  | { kind: "union"; members: Read[]; limits?: string }
  | {
      kind: "object";
      fields: Map<string, { optional: boolean; type: Read }>;
      rest: Read[];
      limits?: string;
    };

/** Reads a TypeScript-style type: `{a: T; b?: T}`, `T[]`, `'x'|'y'`, `A | B`, `T (limits)`. */
function readShape(text: string): Read {
  let at = 0;
  const fail = (want: string): never => {
    throw new Error(`expected ${want} at ${at}: ${text.slice(at, at + 60)}`);
  };
  const next = (word: string): boolean => text.startsWith(word, at);
  const take = (word: string): void => {
    if (!next(word)) fail(word);
    at += word.length;
  };
  const word = (pattern: RegExp): string => {
    const found = pattern.exec(text.slice(at));
    if (!found) return fail(String(pattern));
    at += found[0].length;
    return found[0];
  };
  const quoted = (): string => {
    take("'");
    const end = text.indexOf("'", at);
    if (end < 0) fail("closing quote");
    const inside = text.slice(at, end);
    at = end + 1;
    return inside;
  };
  const union = (): Read => {
    const members = [postfix()];
    while (next(" | ") || next("|")) {
      take(next(" | ") ? " | " : "|");
      members.push(postfix());
    }
    if (members.length === 1) return members[0] as Read;
    if (members.every((member) => member.kind === "values"))
      return {
        kind: "values",
        values: members.flatMap((m) => (m.kind === "values" ? m.values : [])),
      };
    return { kind: "union", members };
  };
  const postfix = (): Read => {
    let node = primary();
    for (;;) {
      if (next("[]")) {
        take("[]");
        node = { kind: "list", item: node };
      } else if (next(" (")) {
        take(" (");
        const start = at;
        let depth = 1;
        while (depth > 0) {
          const char = text[at++];
          if (char === undefined) fail(")");
          if (char === "(") depth++;
          if (char === ")") depth--;
        }
        node = { ...node, limits: text.slice(start, at - 1) };
      } else return node;
    }
  };
  const primary = (): Read => {
    if (next("{")) {
      take("{");
      const fields = new Map<string, { optional: boolean; type: Read }>();
      const rest: Read[] = [];
      while (!next("}")) {
        if (next("[key: string]: ")) {
          take("[key: string]: ");
          rest.push(union());
        } else {
          const key = next("'") ? quoted() : word(/^[A-Za-z_$][\w$]*/);
          const optional = next("?");
          if (optional) take("?");
          take(": ");
          fields.set(key, { optional, type: union() });
        }
        if (!next("; ")) break;
        take("; ");
      }
      take("}");
      return { kind: "object", fields, rest };
    }
    if (next("[")) {
      take("[");
      const items = [union()];
      while (next(", ")) {
        take(", ");
        items.push(union());
      }
      take("]");
      return { kind: "tuple", items };
    }
    if (next("(")) {
      take("(");
      const inner = union();
      take(")");
      return inner;
    }
    if (next("'")) return { kind: "values", values: [quoted()] };
    const name = word(/^-?[\w.]+/);
    return name === "true" || name === "false" || /^-?\d/.test(name)
      ? { kind: "values", values: [name] }
      : { kind: "name", name };
  };
  const read = union();
  if (at !== text.length) fail("the end");
  return read;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The values a schema allows when it lists them, written as JSON writes a value. */
function listedValues(schema: JsonSchema): string[] | undefined {
  const text = (value: unknown): string =>
    typeof value === "string" ? value : JSON.stringify(value);
  if (Object.hasOwn(schema, "const")) return [text(schema.const)];
  if (Array.isArray(schema.enum)) return schema.enum.map(text);
  const members = (schema.anyOf ?? schema.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(members) && members.length > 0) {
    const each = members.map(listedValues);
    if (each.every((values) => values !== undefined)) return each.flat() as string[];
  }
  return undefined;
}

/** Each limit a schema sets, as the number or pattern help must name. */
function limitsOf(schema: JsonSchema): string[] {
  const keys = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"];
  const sized = ["minLength", "maxLength", "minItems", "maxItems", "pattern"];
  return [...keys, ...sized]
    .filter((key) => schema[key] !== undefined)
    .map((key) => String(schema[key]));
}

/** Holds that `read` gives back `schema` at every depth, naming the path on a miss. */
function expectGivesBack(schema: JsonSchema, read: Read, path: string): void {
  for (const limit of limitsOf(schema)) expect(read.limits ?? "", `${path} limit`).toContain(limit);
  const values = listedValues(schema);
  if (values) {
    expect(read, path).toMatchObject({ kind: "values", values });
    return;
  }
  const members = (schema.anyOf ?? schema.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(members)) {
    expect(read.kind, path).toBe("union");
    if (read.kind !== "union") return;
    expect(read.members, path).toHaveLength(members.length);
    members.forEach((member, index) => {
      expectGivesBack(member, read.members[index] as Read, `${path}|${index + 1}`);
    });
    return;
  }
  if (schema.type === "array") {
    expect(read.kind, path).toBe("list");
    if (read.kind === "list") {
      const items = record(schema.items);
      if (items) expectGivesBack(items as JsonSchema, read.item, `${path}[]`);
    }
    return;
  }
  const properties = record(schema.properties);
  if (schema.type === "object" && properties && Object.keys(properties).length > 0) {
    expect(read.kind, path).toBe("object");
    if (read.kind !== "object") return;
    expect([...read.fields.keys()], `${path} fields`).toEqual(Object.keys(properties));
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    for (const [name, child] of Object.entries(properties)) {
      const field = read.fields.get(name);
      expect(field?.optional, `${path}.${name} optional`).toBe(!required.has(name));
      if (field) expectGivesBack(child as JsonSchema, field.type, `${path}.${name}`);
    }
    expect(read.rest.length > 0, `${path} other keys`).toBe(schema.additionalProperties === true);
    return;
  }
  expect(read, path).toMatchObject({
    kind: "name",
    name: typeof schema.type === "string" ? schema.type : "any",
  });
}

const VERBS = APP_TOOL_COMMANDS.flatMap((def) =>
  def.verbs
    .map(({ verb, tool }) => ({
      command: def.command,
      verb,
      spec: COMMAND_SPECS.find((spec) => spec.name === tool),
    }))
    .filter((entry): entry is typeof entry & { spec: BridgeToolSpec } => entry.spec !== undefined),
);

describe("task command help gives back what each typed tool's schema gives", () => {
  /**
   * Formal verification (bounded check): every flag of every one of the 22
   * bridged tools, as a crewmate on commands is served them, at every depth.
   * Rule: a verb's help gives back each of its schema's fields with its type,
   * whether it is required, each allowed value and each limit.
   */
  it("gives back every field, requirement, allowed value and limit of all 22 tools", async () => {
    expect(VERBS).toHaveLength(22);
    let jsonFlags = 0;
    for (const { command, verb, spec } of VERBS) {
      const help = decode(await helpText(command, [verb, "--help"])) as VerbHelp;
      const properties = record(spec.parameters.properties) ?? {};
      const required = new Set(spec.parameters.required as string[] | undefined);
      for (const [name, schema] of Object.entries(properties) as [string, JsonSchema][]) {
        const at = `${command} ${verb} ${name}`;
        const entry = Object.values(help.flags ?? {}).find((flag) => flag.field === name);
        expect(entry, at).toBeDefined();
        if (!entry) continue;
        expect(entry.required === true, `${at} required`).toBe(required.has(name));
        const items = record(schema.items) as JsonSchema | undefined;
        const scalarList = schema.type === "array" && items && items.type !== "object";
        if (entry.shape !== undefined) {
          jsonFlags++;
          expectGivesBack(schema, readShape(entry.shape), at);
        } else {
          expect(schema.type === "object" || (schema.type === "array" && !scalarList), at).toBe(
            false,
          );
          const values = listedValues(scalarList ? items : schema);
          expect(entry.values, `${at} values`).toBe(values?.join("|"));
          for (const limit of [...limitsOf(schema), ...(items ? limitsOf(items) : [])])
            expect(entry.type, `${at} limit`).toContain(limit);
        }
      }
    }
    // Each JSON flag was read back, not skipped: report's six, emit's nine and so on.
    expect(jsonFlags).toBeGreaterThan(30);
  });

  it("shows progress's plan states and the story's fields, the shapes the evaluation saw refused", async () => {
    const progress = decode(
      await helpText("infinitary-task-axi", ["progress", "--help"]),
    ) as VerbHelp;
    expect(progress.flags?.["--plan"]?.shape).toBe(
      "{label: string; short: string; state: 'done'|'current'|'next'|'skipped'}[]",
    );
    for (const verb of ["prepare", "merge-card"]) {
      const help = decode(await helpText("infinitary-change-axi", [verb, "--help"])) as VerbHelp;
      const story = help.flags?.["--story"]?.shape ?? "";
      for (const field of [
        "why: string[]",
        "before: string[]",
        "after: string[]",
        "views: {id: string; caption: string; kind: 'changed'|'new';",
        "risk: {blast: {level: 'low'|'medium'|'high'; why: string};",
      ])
        expect(story, `${verb} --story`).toContain(field);
    }
  });

  it("gives merge-card's story the same shape as prepare's story", async () => {
    const shape = async (verb: string): Promise<string | undefined> =>
      (decode(await helpText("infinitary-change-axi", [verb, "--help"])) as VerbHelp).flags?.[
        "--story"
      ]?.shape;
    expect(await shape("merge-card")).toBe(await shape("prepare"));
  });

  it("lists every verb's flags, shapes and fields in one read of each command's help, short enough to read whole", async () => {
    for (const def of APP_TOOL_COMMANDS) {
      const text = await helpText(def.command, ["--help"]);
      expect(text.length, `${def.command} --help`).toBeLessThan(SHELL_OUTPUT_READ_WHOLE);
      const top = decode(text) as {
        forms?: unknown;
        commands?: ({ command: string } & VerbHelp)[];
      };
      expect(top.commands?.map((entry) => entry.command)).toEqual(def.verbs.map((v) => v.verb));
      for (const { verb } of def.verbs) {
        const own = decode(await helpText(def.command, [verb, "--help"])) as VerbHelp;
        const entry = top.commands?.find((item) => item.command === verb);
        expect(entry?.flags, `${def.command} ${verb} flags`).toEqual(own.flags);
        expect(entry?.fields, `${def.command} ${verb} fields`).toEqual(own.fields);
        expect(top.forms, def.command).toEqual(own.forms);
      }
    }
  });
});
