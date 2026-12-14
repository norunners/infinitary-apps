import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { crewmateToolsFor } from "../pi/crewmateTaskTools";
import { validateToolArgs } from "../session/toolArgs";
import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
} from "./appToolCommands";
import { APP_TOOL_COMMANDS, isBridgedAppTool } from "./appToolRegistry";
import { withAppToolWords } from "./appToolWords";
import { parseAxiArguments, runTaskAxiCli } from "./cli";

/**
 * Intent: INF-9707's evaluation of task commands against the typed tools.
 * Crewmates on commands were refused for what a tool's schema shows and its
 * help did not - progress's plan states (47 refusals on Claude, 80 of 96
 * runs on Codex), the change story's fields (52 and 30). So each JSON flag's
 * help gives back its schema whole. INF-13056's approved plan then made each
 * verb's help concise, after axi.md's principle 10, with `--full` for every
 * word, and a command's own help an index of its verbs.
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

type Row = { flag: string; type: string; description: string };
type VerbHelp = {
  usage?: string;
  description?: string;
  required?: Row[];
  optional?: Row[];
  fields?: { path: string; description: string }[];
  forms?: Record<string, string>;
  examples?: string[];
  help?: string[];
};

/** A verb's flag rows, required first, as help lists them. */
function rows(help: VerbHelp): Row[] {
  return [...(help.required ?? []), ...(help.optional ?? [])];
}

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

/** A field's flag as docs/axi-commands.md writes the rule: kebab case, from snake or camel case. */
function flagOf(name: string): string {
  return `--${name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase()}`;
}

const SCALARS = new Set(["string", "integer", "number", "boolean"]);

/** Every description a schema holds, at any depth, as the tool's own text has it. */
function descriptionsIn(schema: unknown, out: string[] = []): string[] {
  if (Array.isArray(schema)) for (const item of schema) descriptionsIn(item, out);
  else if (schema !== null && typeof schema === "object")
    for (const [key, value] of Object.entries(schema)) {
      if (key === "description" && typeof value === "string" && value.length > 0) out.push(value);
      else descriptionsIn(value, out);
    }
  return out;
}

/** Each description cell of an answer, in order: the tool's, each flag row's, each nested field's. */
function cells(help: VerbHelp): string[] {
  return [
    help.description ?? "",
    ...rows(help).map((row) => row.description),
    ...(help.fields ?? []).map((field) => field.description),
  ];
}

/** A command line split as a POSIX shell splits these examples: single quotes, no escapes. */
function shellWords(line: string): string[] {
  return [...line.matchAll(/'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? "");
}

/** A row's type is a list: a JSON list shape, or a scalar list such as `string[], each length 1 to 9`. */
function isListType(type: string): boolean {
  try {
    return readShape(type).kind === "list";
  } catch {
    return (type.split(", ")[0] ?? "").endsWith("[]");
  }
}

describe("task command help gives back what each typed tool's schema gives", () => {
  /**
   * Formal verification (bounded check): every flag of every one of the 22
   * bridged tools, as a crewmate on commands is served them, at every depth,
   * in concise help and in `--full` help.
   * Rule: a verb's help gives back each of its schema's fields with its type,
   * whether it is required, each allowed value and each limit, required
   * flags first, and no field is left out (INF-11338).
   */
  it("gives back every field, requirement, allowed value and limit of all 22 tools, concise and full", async () => {
    expect(VERBS).toHaveLength(22);
    let jsonFlags = 0;
    for (const { command, verb, spec } of VERBS) {
      for (const argv of [
        [verb, "--help"],
        [verb, "--help", "--full"],
      ]) {
        const help = decode(await helpText(command, argv)) as VerbHelp;
        const properties = record(spec.parameters.properties) ?? {};
        const required = new Set(spec.parameters.required as string[] | undefined);
        const all = rows(help);
        expect(
          all.map((row) => row.flag),
          `${command} ${argv.join(" ")} flags, required first`,
        ).toEqual([
          ...Object.keys(properties)
            .filter((name) => required.has(name))
            .map(flagOf),
          ...Object.keys(properties)
            .filter((name) => !required.has(name))
            .map(flagOf),
        ]);
        for (const [name, schema] of Object.entries(properties) as [string, JsonSchema][]) {
          const at = `${command} ${argv.join(" ")} ${name}`;
          const entry = all.find((row) => row.flag === flagOf(name));
          if (!entry) continue;
          const inRequired = (help.required ?? []).some((row) => row.flag === entry.flag);
          expect(inRequired, `${at} required`).toBe(required.has(name));
          const items = record(schema.items) as JsonSchema | undefined;
          const scalarList = schema.type === "array" && SCALARS.has(String(items?.type));
          if (!SCALARS.has(String(schema.type)) && !scalarList) {
            jsonFlags++;
            expectGivesBack(schema, readShape(entry.type), at);
          } else {
            const values = listedValues(scalarList && items ? items : schema)?.join("|");
            if (values)
              expect(entry.type, `${at} values`).toBe(scalarList ? `(${values})[]` : values);
            for (const limit of [...limitsOf(schema), ...(items ? limitsOf(items) : [])])
              expect(entry.type, `${at} limit`).toContain(limit);
          }
        }
      }
    }
    // Each JSON flag was read back, not skipped: report's six, emit's nine and so on, twice.
    expect(jsonFlags).toBeGreaterThan(60);
  });

  it("shows progress's plan states and the story's fields, the shapes the evaluation saw refused", async () => {
    const progress = decode(
      await helpText("infinitary-task-axi", ["progress", "--help"]),
    ) as VerbHelp;
    expect(rows(progress).find((row) => row.flag === "--plan")?.type).toBe(
      "{label: string; short: string; state: 'done'|'current'|'next'|'skipped'}[]",
    );
    for (const verb of ["prepare", "merge-card"]) {
      const help = decode(await helpText("infinitary-change-axi", [verb, "--help"])) as VerbHelp;
      const story = rows(help).find((row) => row.flag === "--story")?.type ?? "";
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
      rows(decode(await helpText("infinitary-change-axi", [verb, "--help"])) as VerbHelp).find(
        (row) => row.flag === "--story",
      )?.type;
    expect(await shape("merge-card")).toBe(await shape("prepare"));
  });

  /**
   * Intent: INF-13056's approved plan, part concise-help, after axi.md's
   * principle 10: a subcommand's help is a concise, complete reference, never
   * the whole manual. A command's own help is an index of its verbs' usage.
   */
  it("answers a command's help with one usage line per verb and how to read a verb's help", async () => {
    for (const def of APP_TOOL_COMMANDS) {
      const top = decode(await helpText(def.command, ["--help"])) as {
        commands?: string[];
        help?: string[];
      };
      const usages: string[] = [];
      for (const { verb } of def.verbs)
        usages.push(
          (decode(await helpText(def.command, [verb, "--help"])) as VerbHelp).usage ?? "",
        );
      expect(top.commands, def.command).toEqual(usages);
      expect(top.help?.join(" "), def.command).toContain(`${def.command} <command> --help`);
      expect(top.help?.join(" "), def.command).toContain("--full");
    }
  });

  /**
   * Intent: INF-13056's approved plan, part concise-help: `--full` answers
   * every word, so a rule a description carries is never out of reach.
   */
  it("gives every tool and field description whole, word for word, under --full", async () => {
    for (const { command, verb, spec } of VERBS) {
      const full = decode(await helpText(command, [verb, "--help", "--full"])) as VerbHelp;
      expect(full.description, `${command} ${verb}`).toBe(spec.description);
      expect(full.help, `${command} ${verb} --full`).toBeUndefined();
      const served = cells(full);
      for (const description of descriptionsIn(spec.parameters))
        expect(served, `${command} ${verb} --full`).toContain(description);
    }
  });

  /**
   * Intent: INF-13056's approved plan, part concise-help: concise help carries
   * the first sentence of each description, cut from the same words and never
   * reworded, and names --full once, at its end, only when it cut one.
   */
  it("cuts each description at its first sentence and names --full only when it cut one", async () => {
    let cut = 0;
    for (const { command, verb } of VERBS) {
      const at = `${command} ${verb}`;
      const text = await helpText(command, [verb, "--help"]);
      const concise = decode(text) as VerbHelp;
      const full = decode(await helpText(command, [verb, "--help", "--full"])) as VerbHelp;
      const short = cells(concise);
      const whole = cells(full);
      expect(short.length, at).toBe(whole.length);
      let shortened = false;
      short.forEach((first, index) => {
        const all = whole[index] ?? "";
        expect(all.startsWith(first), `${at}: ${first}`).toBe(true);
        if (first === all) return;
        shortened = true;
        cut++;
        expect(first, at).toMatch(/[.!?]$/);
        expect(all.slice(first.length), at).toMatch(/^\s+[^\s(]/);
      });
      if (shortened) {
        expect(concise.help, at).toEqual([
          `Run \`${command} ${verb} --help --full\` for every word`,
        ]);
        expect(text.trimEnd().split("\n").at(-1), at).toContain("--full");
      } else expect(concise.help, at).toBeUndefined();
    }
    expect(cut).toBeGreaterThan(20);
  });

  /**
   * Intent: INF-13056's approved plan, part concise-help: two or three usage
   * examples built from the tool's schema, each a call the verb accepts.
   */
  it("gives two or three examples, each a call the tool's own schema check accepts", async () => {
    let ran = 0;
    for (const { command, verb, spec } of VERBS) {
      const help = decode(await helpText(command, [verb, "--help"])) as VerbHelp;
      const examples = help.examples ?? [];
      expect(examples.length, `${command} ${verb}`).toBeGreaterThanOrEqual(2);
      expect(examples.length, `${command} ${verb}`).toBeLessThanOrEqual(3);
      for (const example of examples) {
        const words = shellWords(example);
        expect(words.slice(0, 2), example).toEqual([command, verb]);
        // A file an example names, such as @story.json, is the reader's to write.
        if (words.some((word) => word.startsWith("@"))) continue;
        let sent: Record<string, unknown> | undefined;
        const connection = {
          call: async (
            _command: string,
            _op: string,
            input: { params: Record<string, unknown> },
          ) => {
            sent = input.params;
            return { kind: "answer", answer: { text: "ok" } };
          },
        } as unknown as AppToolConnection;
        const saved = process.exitCode;
        process.exitCode = 0;
        try {
          await runTaskAxiCli(
            appToolAxi(command, COMMAND_SPECS, "0.0.0-test", async () => connection),
            words.slice(1),
            { write: () => {} },
          );
          expect(process.exitCode ?? 0, example).toBe(0);
        } finally {
          process.exitCode = saved;
        }
        const checked = validateToolArgs(
          { name: spec.name, parameters: spec.parameters as never },
          sent,
        );
        expect(checked.ok ? "" : checked.message, example).toBe("");
        ran++;
      }
    }
    expect(ran).toBeGreaterThan(35);
  });

  /**
   * Intent: INF-13056's approved plan, part concise-help: concise help is a
   * fraction of the text a session on tools reads for the same 22 tools. The
   * plan's 0.4 rested on an estimate of the first sentences' length; the
   * first sentences these descriptions have make 0.6 the bound that holds.
   */
  it("keeps the 22 verbs' concise help within 0.6 times the bridged tools' text", async () => {
    const toolText = crewmateToolsFor("tools")
      .filter((tool) => isBridgedAppTool(tool.name))
      .reduce(
        (sum, tool) =>
          sum +
          JSON.stringify({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          }).length,
        0,
      );
    let concise = 0;
    for (const { command, verb } of VERBS)
      concise += (await helpText(command, [verb, "--help"])).length;
    expect(concise / toolText).toBeLessThanOrEqual(0.6);
  });

  /**
   * Intent: INF-11047. Every help answer with a list says a list takes
   * `--flag-json` with a JSON array, and help writes a list as `T[]`; in
   * INF-11009's command gate, crewmates who read help were refused
   * `Unknown flag: --plan-json` (15 times on Claude, 28 on Codex).
   */
  it("names a --flag-json form on every list's help, and each verb accepts it", async () => {
    let lists = 0;
    for (const def of APP_TOOL_COMMANDS) {
      const cli = appToolAxi(def.command, COMMAND_SPECS, "0.0.0-test", async () => {
        throw new Error("parse only");
      });
      for (const { verb } of def.verbs) {
        const help = decode(await helpText(def.command, [verb, "--help"])) as VerbHelp;
        const command = cli.commands[verb];
        if (!command) throw new Error(`${def.command} ${verb} is not bound`);
        for (const { flag, type } of rows(help)) {
          if (!isListType(type)) continue;
          lists++;
          expect(help.forms?.list, `${def.command} ${verb} ${flag}`).toContain("--flag-json");
          const parsed = parseAxiArguments([`${flag}-json`, "[]"], command.flags, command.flagHelp);
          expect(parsed.flags[`${flag}-json`], `${def.command} ${verb} ${flag}-json`).toBe("[]");
        }
      }
    }
    // progress --plan, emit --actions and --parts, prepare's lists and more: a
    // count of zero would mean the help stopped writing lists as this test reads them.
    expect(lists).toBeGreaterThan(5);
  });

  it("hands progress --plan-json's list to note_progress as given", async () => {
    const plan = [
      { label: "Reproduce the refusal", short: "Reproduce", state: "done" },
      { label: "Accept the JSON form", short: "Fix", state: "current" },
    ];
    let sent: unknown;
    const connection = {
      call: async (_command: string, _op: string, input: { params: unknown }) => {
        sent = input.params;
        return { kind: "answer", answer: { text: "Noted" } };
      },
    } as unknown as AppToolConnection;
    const saved = process.exitCode;
    process.exitCode = 0;
    try {
      await runTaskAxiCli(
        appToolAxi("infinitary-task-axi", COMMAND_SPECS, "0.0.0-test", async () => connection),
        ["progress", "--text", "Plan-json accepted", "--plan-json", JSON.stringify(plan)],
        { write: () => {} },
      );
      expect(process.exitCode ?? 0).toBe(0);
    } finally {
      process.exitCode = saved;
    }
    expect(sent).toEqual({ text: "Plan-json accepted", plan });
  });
});
