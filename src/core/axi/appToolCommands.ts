import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { encode } from "@toon-format/toon";
import { AxiError } from "axi-sdk-js";
import { shapeAppToolAnswer } from "./appToolAnswers";
import { appCommandDescription, appToolCommandSpec } from "./appToolRegistry";
import {
  type AxiArguments,
  type AxiCommand,
  type AxiFlagKind,
  quoteArgument,
  type TaskAxiCli,
} from "./cli";
import type { ChannelReply } from "./protocol";

/**
 * Schema-driven AXI bridge for the 22 crewmate app tools (INF-9584 part 1,
 * `command-bridge`). Runs in the isolated command process (`axiProcess.ts`)
 * with zero imports from the core tool implementations: AxiChannel passes the
 * serializable `{ name, description, parameters }` specs of the task's bound
 * tools, and every call forwards over IPC to the tool's own `run` on the host.
 */

export type JsonSchema = Record<string, unknown>;

export type BridgeToolSpec = {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
};

export type AppToolOp = "app.call" | "app.home";

export type AppToolOpInput = {
  "app.call": { tool: string; params: Record<string, unknown> };
  "app.home": { command: string };
};

export type AppToolAnswer = {
  text?: string;
  data?: Record<string, unknown>;
  refused?: "refused" | "invalid";
};

export type AppToolReply = ChannelReply<AppToolAnswer>;

export type AppToolConnection = {
  call: <Op extends AppToolOp>(
    command: string,
    op: Op,
    input: AppToolOpInput[Op],
  ) => Promise<AppToolReply>;
};

type FieldKind = "string" | "integer" | "number" | "boolean" | "scalar-array" | "json";

type FieldDescriptor = {
  readonly name: string;
  readonly kebab: string;
  readonly flag: string;
  readonly noFlag?: string;
  readonly fileFlag?: string;
  readonly jsonFlag?: string;
  readonly kind: FieldKind;
  readonly itemKind?: "string" | "integer" | "number" | "boolean";
  readonly required: boolean;
  readonly schema: JsonSchema;
  readonly description?: string;
  readonly values?: readonly string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Converts `snake_case` and `camelCase` field names to `--kebab-case` flags. */
export function fieldToKebab(fieldName: string): string {
  return fieldName
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

export function fieldToFlag(fieldName: string): string {
  return `--${fieldToKebab(fieldName)}`;
}

function scalarItemKind(
  schema: JsonSchema,
): "string" | "integer" | "number" | "boolean" | undefined {
  const type = schema.type;
  if (type === "string" || type === "integer" || type === "number" || type === "boolean")
    return type;
  return undefined;
}

function classifyField(schema: JsonSchema): {
  kind: FieldKind;
  itemKind?: "string" | "integer" | "number" | "boolean";
} {
  const type = schema.type;
  if (type === "boolean") return { kind: "boolean" };
  if (type === "integer") return { kind: "integer" };
  if (type === "number") return { kind: "number" };
  if (type === "string") return { kind: "string" };
  if (type === "array") {
    const items = isRecord(schema.items) ? schema.items : undefined;
    const item = items ? scalarItemKind(items) : undefined;
    if (item) return { kind: "scalar-array", itemKind: item };
    return { kind: "json" };
  }
  return { kind: "json" };
}

function literalText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function unionMembers(schema: JsonSchema): JsonSchema[] | undefined {
  const members = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : undefined;
  return members?.filter(isRecord);
}

/**
 * Every value a schema allows when it allows only listed ones: an enum, a
 * constant, or a union of those. A list's own values are its items'.
 */
export function allowedValues(schema: JsonSchema): string[] | undefined {
  if (Object.hasOwn(schema, "const")) return [literalText(schema.const)];
  if (Array.isArray(schema.enum)) return schema.enum.map(literalText);
  const members = unionMembers(schema);
  if (members && members.length > 0) {
    const each = members.map(allowedValues);
    if (each.every((values) => values !== undefined)) return each.flat() as string[];
    return undefined;
  }
  if (schema.type === "array" && isRecord(schema.items)) return allowedValues(schema.items);
  return undefined;
}

/** A schema's limits in words: a number's range, a length, an item count, a pattern. */
function limitWords(schema: JsonSchema): string[] {
  const words: string[] = [];
  const range = (low: unknown, high: unknown, unit: string): void => {
    const lo = typeof low === "number" ? low : undefined;
    const hi = typeof high === "number" ? high : undefined;
    // i18n-exempt: served to the crew in English
    if (lo !== undefined && hi !== undefined) words.push(`${unit}${lo} to ${hi}`);
    // i18n-exempt: served to the crew in English
    else if (lo !== undefined) words.push(`${unit}at least ${lo}`);
    // i18n-exempt: served to the crew in English
    else if (hi !== undefined) words.push(`${unit}at most ${hi}`);
  };
  range(schema.minimum, schema.maximum, "");
  // i18n-exempt: served to the crew in English
  if (typeof schema.exclusiveMinimum === "number") words.push(`above ${schema.exclusiveMinimum}`);
  // i18n-exempt: served to the crew in English
  if (typeof schema.exclusiveMaximum === "number") words.push(`below ${schema.exclusiveMaximum}`);
  // i18n-exempt: served to the crew in English
  range(schema.minLength, schema.maxLength, "length ");
  // i18n-exempt: served to the crew in English
  range(schema.minItems, schema.maxItems, "items ");
  // i18n-exempt: served to the crew in English
  if (typeof schema.pattern === "string") words.push(`matching ${schema.pattern}`);
  return words;
}

function shapeName(schema: JsonSchema): string {
  const members = unionMembers(schema);
  if (members && members.length > 0) return [...new Set(members.map(shapeName))].join(" or ");
  const type = schema.type;
  if (Array.isArray(type)) return type.map(String).join(" or ");
  if (type === "array") {
    const items = isRecord(schema.items) ? schema.items : undefined;
    if (!items) return "array";
    const item = shapeName(items);
    return item.includes(" ") ? `(${item})[]` : `${item}[]`;
  }
  if (typeof type === "string") return type;
  if (Object.hasOwn(schema, "const")) return typeof schema.const;
  return "any";
}

/** A flag's type as help writes it: `string`, `string[]`, `integer, 1 to 500`. */
function typeWords(schema: JsonSchema): string {
  const limits = limitWords(schema);
  const items =
    schema.type === "array" && isRecord(schema.items) ? limitWords(schema.items) : ([] as string[]);
  // i18n-exempt: served to the crew in English
  const itemWords = items.map((word) => `each ${word}`);
  return [shapeName(schema), ...limits, ...itemWords].join(", ");
}

function requiredNames(schema: JsonSchema): Set<string> {
  return new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );
}

function literalShape(value: unknown): string {
  return typeof value === "string" ? `'${value}'` : JSON.stringify(value);
}

function keyShape(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

function listShape(item: string): string {
  const whole = item.startsWith("{") && item.endsWith("}");
  return whole || !/[| ]/.test(item) ? `${item}[]` : `(${item})[]`;
}

/**
 * A schema as one TypeScript-style type, every depth included: `a?: T` is
 * optional, `'x'|'y'` lists the allowed values, `T[]` is a list, and a limit
 * follows its type in brackets, such as `integer (1 to 500)`.
 */
export function shapeText(schema: JsonSchema): string {
  let base: string;
  const members = unionMembers(schema);
  if (Object.hasOwn(schema, "const")) base = literalShape(schema.const);
  else if (Array.isArray(schema.enum)) base = schema.enum.map(literalShape).join("|");
  else if (members && members.length > 0)
    base = members.map(shapeText).join(allowedValues(schema) ? "|" : " | ");
  else if (Array.isArray(schema.type)) base = schema.type.map(String).join(" | ");
  else if (schema.type === "array" && Array.isArray(schema.prefixItems))
    base = `[${schema.prefixItems.filter(isRecord).map(shapeText).join(", ")}]`;
  else if (schema.type === "array")
    base = listShape(isRecord(schema.items) ? shapeText(schema.items) : "any");
  else if (schema.type === "object" || isRecord(schema.properties)) {
    const required = requiredNames(schema);
    const parts = Object.entries(isRecord(schema.properties) ? schema.properties : {})
      .filter((entry): entry is [string, JsonSchema] => isRecord(entry[1]))
      .map(
        ([name, child]) => `${keyShape(name)}${required.has(name) ? "" : "?"}: ${shapeText(child)}`,
      );
    const values = [
      isRecord(schema.additionalProperties) ? schema.additionalProperties : undefined,
      ...(isRecord(schema.patternProperties)
        ? Object.values(schema.patternProperties).filter(isRecord)
        : []),
    ];
    for (const value of values) {
      // i18n-exempt: TypeScript notation served to the crew
      if (value && Object.keys(value).length > 0) parts.push(`[key: string]: ${shapeText(value)}`);
    }
    // Other keys pass through to the tool, which reads them by its description.
    // i18n-exempt: TypeScript notation served to the crew
    if (parts.length > 0 && schema.additionalProperties === true) parts.push("[key: string]: any");
    base = parts.length > 0 ? `{${parts.join("; ")}}` : "object";
  } else base = typeof schema.type === "string" ? schema.type : "any";
  const limits = limitWords(schema);
  return limits.length > 0 ? `${base} (${limits.join(", ")})` : base;
}

/**
 * Walks a JSON Schema recursively and collects every field's `description`
 * verbatim, matching `agyFieldGuide`'s path notation (`a.b`, `a[]`, `a|1`).
 */
export function collectFieldDescriptions(
  schema: JsonSchema,
  path = "",
  out: Array<{ path: string; description: string }> = [],
): Array<{ path: string; description: string }> {
  if (typeof schema.description === "string" && schema.description.length > 0 && path) {
    out.push({ path, description: schema.description });
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === "description") continue;
    if (
      (key === "properties" || key === "patternProperties" || key === "$defs") &&
      isRecord(value)
    ) {
      for (const [name, child] of Object.entries(value)) {
        if (!isRecord(child)) continue;
        const next =
          key === "properties"
            ? path
              ? `${path}.${name}`
              : name
            : key === "$defs"
              ? `#${name}`
              : `${path}.*`;
        collectFieldDescriptions(child, next, out);
      }
    } else if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}|${index + 1}`, out);
      });
    } else if (key === "prefixItems" && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}[${index}]`, out);
      });
    } else if (key === "items" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}[]`, out);
    } else if (key === "additionalProperties" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}.*`, out);
    }
  }
  return out;
}

function buildFieldDescriptors(parameters: JsonSchema): FieldDescriptor[] {
  const properties = isRecord(parameters.properties) ? parameters.properties : {};
  const requiredSet = new Set(
    Array.isArray(parameters.required)
      ? (parameters.required.filter((item) => typeof item === "string") as string[])
      : [],
  );
  const takenFlags = new Set<string>(["--input"]);
  const entries = Object.entries(properties).filter((entry): entry is [string, JsonSchema] =>
    isRecord(entry[1]),
  );
  for (const [name] of entries) {
    takenFlags.add(fieldToFlag(name));
  }
  const fields: FieldDescriptor[] = [];
  for (const [name, schema] of entries) {
    const kebab = fieldToKebab(name);
    const flag = `--${kebab}`;
    const { kind, itemKind } = classifyField(schema);
    const description = typeof schema.description === "string" ? schema.description : undefined;
    const values = allowedValues(schema);
    let noFlag: string | undefined;
    let fileFlag: string | undefined;
    let jsonFlag: string | undefined;
    if (kind === "boolean") {
      const candidate = `--no-${kebab}`;
      if (!takenFlags.has(candidate)) {
        takenFlags.add(candidate);
        noFlag = candidate;
      }
    } else if (kind === "string" || kind === "json" || kind === "scalar-array") {
      const candidateFile = `--${kebab}-file`;
      if (!takenFlags.has(candidateFile)) {
        takenFlags.add(candidateFile);
        fileFlag = candidateFile;
      }
      // Every list takes --<flag>-json, a list of objects too: help's forms
      // note names that form for any list (T[]), and crewmates reach for it.
      if (kind === "scalar-array" || schema.type === "array") {
        const candidateJson = `--${kebab}-json`;
        if (!takenFlags.has(candidateJson)) {
          takenFlags.add(candidateJson);
          jsonFlag = candidateJson;
        }
      }
    }
    fields.push({
      name,
      kebab,
      flag,
      ...(noFlag ? { noFlag } : {}),
      ...(fileFlag ? { fileFlag } : {}),
      ...(jsonFlag ? { jsonFlag } : {}),
      kind,
      ...(itemKind ? { itemKind } : {}),
      required: requiredSet.has(name),
      schema,
      ...(description ? { description } : {}),
      ...(values ? { values } : {}),
    });
  }
  return fields;
}

function invalid(message: string, help: string[]): never {
  throw new AxiError(message, "VALIDATION_ERROR", help);
}

/**
 * The one field a bare argument fills: a verb whose only required field is
 * a string takes that value without its flag, as `progress "Tests pass"`.
 */
function positionalField(fields: readonly FieldDescriptor[]): FieldDescriptor | undefined {
  const required = fields.filter((field) => field.required);
  return required.length === 1 && required[0]?.kind === "string" ? required[0] : undefined;
}

function flagLine(field: FieldDescriptor): string {
  const values = field.kind !== "json" ? field.values?.join("|") : undefined;
  const type = values
    ? field.kind === "scalar-array"
      ? `(${values})[]`
      : values
    : field.kind === "json"
      ? // i18n-exempt: served to the crew in English
        `JSON ${shapeName(field.schema)}`
      : typeWords(field.schema);
  // i18n-exempt: served to the crew in English
  return `${field.flag} ${type}${field.required ? " (required)" : ""}`;
}

/**
 * Every flag of a verb with its type, required first, for a refused call:
 * the retry is written from the refusal, with no help read between.
 */
function verbFlagLines(fields: readonly FieldDescriptor[]): string[] {
  const ordered = [...fields.filter((f) => f.required), ...fields.filter((f) => !f.required)];
  const lead = positionalField(fields);
  return [
    ...ordered.map(flagLine),
    // i18n-exempt: served to the crew in English
    ...(lead ? [`${lead.flag} may also be given as the one argument after the verb`] : []),
    // i18n-exempt: served to the crew in English
    "--input <json|@file> takes the whole call as one JSON object; a list flag repeats, a JSON flag also takes @file",
  ];
}

function fieldHelpLines(
  field: Pick<FieldDescriptor, "name" | "flag" | "description">,
  flagLines: readonly string[],
): string[] {
  return [
    ...(field.description ? [`${field.flag} (${field.name}): ${field.description}`] : []),
    ...flagLines,
  ];
}

function readUtf8File(rawPath: string, cwd: string, label: string, help: string[]): string {
  const target = isAbsolute(rawPath) ? rawPath : resolve(cwd || ".", rawPath);
  try {
    return readFileSync(target, "utf8");
  } catch {
    // i18n-exempt: served to the crew in English
    invalid(`Cannot read ${label} file: ${quoteArgument(rawPath)}`, help);
  }
}

function parseScalar(
  raw: string,
  kind: "string" | "integer" | "number" | "boolean",
  field: FieldDescriptor,
  help: string[],
): string | number | boolean {
  if (kind === "string") return raw;
  if (kind === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    invalid(
      // i18n-exempt: served to the crew in English
      `Invalid boolean for ${field.flag}: ${quoteArgument(raw)} (expected true or false)`,
      help,
    );
  }
  const trimmed = raw.trim();
  // i18n-exempt: served to the crew in English
  if (!trimmed) invalid(`Invalid ${kind} for ${field.flag}: empty value`, help);
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid ${kind} for ${field.flag}: ${quoteArgument(raw)}`, help);
  }
  if (kind === "integer" && !Number.isInteger(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid integer for ${field.flag}: ${quoteArgument(raw)}`, help);
  }
  return parsed;
}

/**
 * Parses CLI `AxiArguments` into the parameter object handed to the host,
 * where `validateToolArgs` runs the same schema check every runtime runs.
 */
export function parseAppToolParams(
  _commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  args: AxiArguments,
  cwd: string,
): Record<string, unknown> {
  const fields = buildFieldDescriptors(tool.parameters);
  const flagLines = verbFlagLines(fields);
  const lead = positionalField(fields);
  const positional = lead && args.positional.length === 1 ? args.positional[0] : undefined;
  if (args.positional.length > 0 && positional === undefined) {
    const extra = args.positional[lead ? 1 : 0] ?? "";
    invalid(
      lead
        ? // i18n-exempt: served to the crew in English
          `${verb} takes at most one argument, its ${lead.flag}: unexpected ${quoteArgument(extra)}`
        : // i18n-exempt: served to the crew in English
          `${verb} takes flags rather than positional arguments: unexpected ${quoteArgument(extra)}`,
      flagLines,
    );
  }

  const params: Record<string, unknown> = Object.create(null);

  const input = args.flags["--input"];
  if (typeof input === "string") {
    // A value starting with `{` or `[` is read as the call itself, never as a path:
    // a file whose name starts so is given as `@<file>` or `./<file>`.
    const inline = /^\s*[{[]/.test(input);
    const path = input.startsWith("@") ? input.slice(1) : input;
    // i18n-exempt: served to the crew in English
    const source = inline ? "--input" : `--input file ${path}`;
    // i18n-exempt: served to the crew in English
    const shapeHelp = [
      "Give --input one JSON object of the call's fields: inline, @file or a file path",
      ...flagLines,
    ];
    const raw = inline ? input : readUtf8File(path, cwd, "--input", shapeHelp);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // i18n-exempt: served to the crew in English
      invalid(`${source} is not valid JSON`, shapeHelp);
    }
    if (!isRecord(parsed)) {
      // i18n-exempt: served to the crew in English
      invalid(`${source} must be one JSON object`, shapeHelp);
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined) params[k] = v;
    }
  }

  for (const field of fields) {
    const help = fieldHelpLines(field, flagLines);
    const hasMain = Object.hasOwn(args.flags, field.flag);
    const hasNo = field.noFlag !== undefined && Object.hasOwn(args.flags, field.noFlag);
    const hasFile = field.fileFlag !== undefined && Object.hasOwn(args.flags, field.fileFlag);
    const hasJson = field.jsonFlag !== undefined && Object.hasOwn(args.flags, field.jsonFlag);

    if (field.kind === "boolean") {
      if (hasMain && hasNo) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.noFlag}`, help);
      }
      if (hasMain) params[field.name] = args.flags[field.flag] !== false;
      else if (hasNo) params[field.name] = false;
      continue;
    }

    if (field.kind === "string") {
      if (hasMain && hasFile) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.fileFlag}`, help);
      }
      if (field === lead && positional !== undefined && (hasMain || hasFile)) {
        // i18n-exempt: served to the crew in English
        invalid(`Give ${field.flag} once: as a flag or as the one argument, not both`, help);
      }
      if (field === lead && positional !== undefined) {
        params[field.name] = positional;
      } else if (hasMain) {
        params[field.name] = String(args.flags[field.flag]);
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        params[field.name] = readUtf8File(path, cwd, field.fileFlag, help);
      }
      continue;
    }

    if (field.kind === "integer" || field.kind === "number") {
      if (hasMain) {
        params[field.name] = parseScalar(String(args.flags[field.flag]), field.kind, field, help);
      }
      continue;
    }

    if (field.kind === "scalar-array") {
      const sources = Number(hasMain) + Number(hasJson) + Number(hasFile);
      if (sources > 1) {
        // i18n-exempt: served to the crew in English
        invalid(
          `Pass only one of ${field.flag}, ${field.jsonFlag ?? ""} or ${field.fileFlag ?? ""}`.replace(
            /\s+,/g,
            ",",
          ),
          help,
        );
      }
      if (hasMain) {
        const rawItems = args.flags[field.flag];
        const list = Array.isArray(rawItems) ? rawItems : [String(rawItems)];
        params[field.name] = list.map((item) =>
          parseScalar(item, field.itemKind ?? "string", field, help),
        );
      } else if (hasJson && field.jsonFlag) {
        const raw = String(args.flags[field.jsonFlag]);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON for ${field.jsonFlag}`, help);
        }
        params[field.name] = parsed;
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        const raw = readUtf8File(path, cwd, field.fileFlag, help);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
        }
        params[field.name] = parsed;
      }
      continue;
    }

    // Object or array-of-objects: accepts inline JSON, @file, --<flag>-file,
    // and for a list --<flag>-json.
    if (Number(hasMain) + Number(hasJson) + Number(hasFile) > 1) {
      // i18n-exempt: served to the crew in English
      invalid(
        `Pass only one of ${[field.flag, field.jsonFlag, field.fileFlag].filter(Boolean).join(", ")}`,
        help,
      );
    }
    if (hasJson && field.jsonFlag) {
      const raw = String(args.flags[field.jsonFlag]);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON for ${field.jsonFlag}`, help);
      }
      params[field.name] = parsed;
    } else if (hasMain) {
      const raw = String(args.flags[field.flag]);
      const jsonText = raw.startsWith("@")
        ? readUtf8File(raw.slice(1), cwd, field.flag, help)
        : raw;
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON for ${field.flag}`, help);
      }
      params[field.name] = parsed;
    } else if (hasFile && field.fileFlag) {
      const path = String(args.flags[field.fileFlag]);
      const jsonText = readUtf8File(path, cwd, field.fileFlag, help);
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
      }
      params[field.name] = parsed;
    }
  }

  // Fail fast with field help when a required top-level flag is absent; the
  // host runs `validateToolArgs` for full schema validation (pattern, length,
  // item-count, enum, and nested shapes).
  for (const field of fields) {
    if (field.required && params[field.name] === undefined) {
      // i18n-exempt: served to the crew in English
      invalid(
        `Missing required field "${field.name}" (${field.flag})`,
        fieldHelpLines(field, flagLines),
      );
    }
  }

  return { ...params };
}

export type AnswerShapeContext = {
  readonly toolName: string;
  readonly params: Record<string, unknown>;
  /** The verb's flag lines a call the tool's schema refused carries. */
  readonly refusalHelp?: readonly string[];
};

function encodeWithHelp(data: Record<string, unknown>, help: string[]): string {
  if (Object.hasOwn(data, "help") || help.length === 0) {
    return help.length > 0 ? `${encode(data)}\n${encode({ help })}\n` : `${encode(data)}\n`;
  }
  return `${encode({ ...data, help })}\n`;
}

function answerOutput(
  commandName: string,
  verb: string,
  answer: AppToolAnswer,
  help: string[],
  context?: AnswerShapeContext,
): string {
  if (answer.data) {
    return encodeWithHelp(answer.data, help);
  }
  const text = answer.text ?? "";
  if (context) {
    const shaped = shapeAppToolAnswer(commandName, verb, context.toolName, context.params, text);
    return encodeWithHelp(shaped.data, shaped.help);
  }
  if (text.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) {
        return encodeWithHelp(parsed, help);
      }
      return `${encode({ result: parsed, ...(help.length > 0 ? { help } : {}) })}\n`;
    } catch {
      // Plain prose answer: wrap in TOON `result` beside help lines.
    }
  }
  return `${encode({ result: text || "ok", ...(help.length > 0 ? { help } : {}) })}\n`;
}

function refusal(answer: AppToolAnswer, lead = "", refusalHelp: readonly string[] = []): never {
  const malformed = answer.refused === "invalid";
  // i18n-exempt: served to the crew in English
  throw new AxiError(
    `${lead}${answer.text ?? "Refused."}`,
    malformed ? "VALIDATION_ERROR" : "REFUSED",
    malformed ? [...refusalHelp] : [],
  );
}

/** Formats an `AppToolReply` as TOON with help lines, or throws an AxiError on refusal/busy. */
export function renderAppToolReply(
  commandName: string,
  verb: string,
  reply: AppToolReply,
  help: string[],
  context?: AnswerShapeContext,
): string {
  switch (reply.kind) {
    case "answer":
      if (reply.answer.refused) refusal(reply.answer, "", context?.refusalHelp);
      return answerOutput(commandName, verb, reply.answer, help, context);
    case "running":
      // i18n-exempt: served to the crew in English
      return `${encode({
        running: verb,
        note: `The command is still answering past this shell's time limit; its answer is kept for your next \`${commandName}\` command.`,
        help: [
          `Run \`${commandName}\` to read its answer once it finishes`,
          `Never run ${verb} again for it: that would do it twice`,
        ],
      })}\n`;
    case "earlier": {
      // i18n-exempt: served to the crew in English
      const lead = `Your earlier ${reply.command} finished, so this ${verb} was not run; run it again if you still need it`;
      if (reply.answer.refused) refusal(reply.answer, `${lead}: `);
      const earlierTool = appToolCommandSpec(commandName)?.verbs.find(
        (v) => v.verb === reply.command,
      )?.tool;
      const earlierContext = earlierTool ? { toolName: earlierTool, params: {} } : undefined;
      return `${encode({ earlier: lead })}\n${answerOutput(commandName, reply.command, reply.answer, help, earlierContext)}`;
    }
    case "busy":
      // i18n-exempt: served to the crew in English
      throw new AxiError(
        `Your earlier ${reply.command} is still running, so this command was not run`,
        "BUSY",
        [`Run \`${commandName}\` to read the earlier answer once it finishes, then run this again`],
      );
  }
}

function usageForVerb(verb: string, fields: readonly FieldDescriptor[]): string {
  const parts = [verb];
  for (const field of fields) {
    if (!field.required) continue;
    const token =
      field.kind === "boolean"
        ? field.flag
        : field.kind === "json"
          ? `${field.flag} <json|@file>`
          : `${field.flag} <${field.name}>`;
    parts.push(token);
  }
  if (fields.some((f) => !f.required)) parts.push("[options]");
  // i18n-exempt: served to the crew in English
  parts.push("[--input <json|@file>]");
  return parts.join(" ");
}

/**
 * A verb's call template for the prompt: the command, the verb and each
 * required flag with a placeholder, the form a first call is written in
 * without a help read. A text placeholder sits in double quotes, as the shell
 * needs for words with spaces; a field with allowed values names them.
 */
export function verbCallTemplate(
  commandName: string,
  verb: string,
  parameters: JsonSchema,
): string {
  const parts = [commandName, verb];
  for (const field of buildFieldDescriptors(parameters)) {
    if (!field.required) continue;
    const values = field.kind !== "json" ? field.values?.join("|") : undefined;
    const placeholder =
      field.kind === "boolean"
        ? "<true|false>"
        : values
          ? `<${values}>`
          : field.kind === "json"
            ? "<json|@file>"
            : field.kind === "string" || field.kind === "scalar-array"
              ? `"<${field.name}>"`
              : `<${field.name}>`;
    parts.push(`${field.flag} ${placeholder}`);
  }
  return parts.join(" ");
}

/** How each kind of flag is written, said once in a verb's help answer. */
// i18n-exempt: served to the crew in English
export const APP_TOOL_FLAG_FORMS = {
  boolean: "--flag, --flag true, --flag=false, or --no-flag for false",
  list: "repeat the flag once per item, or give --flag-json a JSON array",
  json: "inline JSON, @file, or --flag-file with a path",
  input:
    "--input takes the whole call as one JSON object of its fields: inline, @file or a file path; a flag beside it replaces that field",
  shape:
    "a JSON flag's whole type, TypeScript style: a?: optional, 'x'|'y' the allowed values, T[] a list",
  fields:
    "what a field inside a JSON flag means: a[] is each item of list a, a|1 the first shape a may take",
} as const;

type FlagForm = keyof typeof APP_TOOL_FLAG_FORMS;

/**
 * A description's first sentence, cut from its own text and never reworded:
 * up to the first `.`, `!` or `?` followed by a space, or up to a line break,
 * as the served-sentence check splits them. A sentence here may open with a
 * field's name in lower case (`mark is the newest...`). An ellipsis ends
 * none, nor does a mark before an opening bracket, as in `repo? (project`.
 */
function firstSentence(text: string): string {
  const end = /(?<=[^.][.!?])\s+(?=[^\s(])|\n/.exec(text);
  return (end ? text.slice(0, end.index) : text).trim();
}

/** A flag's type in a help row: its allowed values, its JSON shape, or its type with limits. */
function helpType(field: FieldDescriptor): string {
  if (field.kind === "json") return shapeText(field.schema);
  const values = field.values?.join("|");
  if (values) return field.kind === "scalar-array" ? `(${values})[]` : values;
  return typeWords(field.schema);
}

/**
 * The flag forms a verb's own flags use, said once in its help. Whole help
 * adds how `--input` reads, which concise help's usage line names, and how
 * to read a shape and a nested field's path.
 */
function verbForms(
  fields: readonly FieldDescriptor[],
  nested: boolean,
  full: boolean,
): Record<string, string> {
  const used = new Set<FlagForm>(full ? ["input"] : []);
  for (const field of fields) {
    if (field.kind === "boolean") used.add("boolean");
    if (field.jsonFlag) used.add("list");
    if (field.kind === "json") used.add("json");
    if (field.kind === "json" && full) used.add("shape");
  }
  if (nested && full) used.add("fields");
  const forms: Record<string, string> = {};
  for (const [form, words] of Object.entries(APP_TOOL_FLAG_FORMS))
    if (used.has(form as FlagForm)) forms[form] = words;
  return forms;
}

/**
 * How deep a value nests: 0 for a scalar, one more than its deepest member
 * for an object or a list. An example writes a value inline up to a list of
 * flat objects (2) and reads a deeper one, such as a story, from a file.
 */
function depth(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  return 1 + Math.max(0, ...Object.values(value).map(depth));
}

/** A schema's least value as an example writes it: required keys only, one item a list. */
function exampleValue(schema: JsonSchema, name: string): unknown {
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  const members = unionMembers(schema);
  if (members?.[0]) return exampleValue(members[0], name);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "array") return [exampleValue(isRecord(schema.items) ? schema.items : {}, name)];
  if (type === "object" || isRecord(schema.properties)) {
    const required = requiredNames(schema);
    const entries = Object.entries(isRecord(schema.properties) ? schema.properties : {}).filter(
      (entry): entry is [string, JsonSchema] => isRecord(entry[1]) && required.has(entry[0]),
    );
    return Object.fromEntries(entries.map(([key, child]) => [key, exampleValue(child, key)]));
  }
  if (type === "integer" || type === "number")
    return typeof schema.minimum === "number" ? schema.minimum : 1;
  if (type === "boolean") return true;
  return `<${name}>`;
}

/** A value as a shell argument: a placeholder or JSON in single quotes, a number bare. */
function exampleArgument(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return /^[\w.@/-]+$/.test(text) ? text : `'${text}'`;
}

/** One flag as an example writes it, in the form its kind takes. */
function exampleFlag(field: FieldDescriptor): string {
  if (field.kind === "boolean") return field.flag;
  const value = exampleValue(field.schema, field.name);
  if (field.kind === "json") {
    if (depth(value) > 2) return `${field.flag} @${field.kebab}.json`;
    return `${field.jsonFlag ?? field.flag} ${exampleArgument(value)}`;
  }
  return `${field.flag} ${exampleArgument(Array.isArray(value) ? value[0] : value)}`;
}

/** An example's value shows a shape: neither `{}` nor `[{}]`, as a free-form object gives. */
function telling(field: FieldDescriptor): boolean {
  return !/^\[?\{\}\]?$/.test(JSON.stringify(exampleValue(field.schema, field.name)));
}

/**
 * Two or three calls built from the verb's schema: its one required text as
 * the bare argument where it takes one, its required flags with one optional
 * flag (a list or JSON one first, whose form differs), and, where those
 * make one call, the call as one `--input` object, from a file when long.
 */
function verbExamples(
  commandName: string,
  verb: string,
  fields: readonly FieldDescriptor[],
): string[] {
  const head = `${commandName} ${verb}`;
  const required = fields.filter((field) => field.required);
  const optional = fields.filter((field) => !field.required);
  const lead = positionalField(fields);
  const flagged = [head, ...required.map(exampleFlag)].join(" ");
  const extra =
    optional.find(
      (field) => (field.kind === "json" || field.kind === "scalar-array") && telling(field),
    ) ??
    optional.find((field) => field.kind === "boolean") ??
    optional[0];
  const examples = [
    lead ? `${head} ${exampleArgument(exampleValue(lead.schema, lead.name))}` : flagged,
    ...(extra ? [`${flagged} ${exampleFlag(extra)}`] : lead ? [flagged] : []),
  ];
  const inputFields = required.length > 0 ? required : extra ? [extra] : [];
  const call = Object.fromEntries(
    inputFields.map((field) => [field.name, exampleValue(field.schema, field.name)]),
  );
  if (examples.length < 2)
    examples.push(
      `${head} --input ${depth(call) > 2 ? "@call.json" : `'${JSON.stringify(call)}'`}`,
    );
  return examples;
}

/**
 * A verb's help, concise or whole. Concise: every flag with its type or JSON
 * shape, whether it is required and its allowed values, required first; the
 * first sentence of the tool's description and of each field's; the forms
 * its flags use and a few examples; and `--full` named once at its end when
 * a description was cut. Whole (`--full`): the same rows with every
 * description word for word.
 */
function verbHelpAnswer(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  fields: readonly FieldDescriptor[],
): (full: boolean) => Record<string, unknown> {
  const nested = collectFieldDescriptions(tool.parameters).filter(
    (entry) => entry.path.includes(".") || entry.path.includes("[") || entry.path.includes("|"),
  );
  const examples = verbExamples(commandName, verb, fields);
  const required = fields.filter((field) => field.required);
  const optional = fields.filter((field) => !field.required);
  return (full) => {
    let cut = false;
    const words = (text: string): string => {
      if (full) return text;
      const first = firstSentence(text);
      if (first !== text) cut = true;
      return first;
    };
    const rows = (list: readonly FieldDescriptor[]) =>
      list.map((field) => ({
        flag: field.flag,
        type: helpType(field),
        description: field.description ? words(field.description) : "",
      }));
    const answer: Record<string, unknown> = {
      description: words(tool.description),
      ...(required.length > 0 ? { required: rows(required) } : {}),
      ...(optional.length > 0 ? { optional: rows(optional) } : {}),
      ...(nested.length > 0
        ? {
            fields: nested.map(({ path, description }) => ({
              path,
              description: words(description),
            })),
          }
        : {}),
      forms: verbForms(fields, nested.length > 0, full),
      examples,
    };
    // i18n-exempt: served to the crew in English
    if (cut) answer.help = [`Run \`${commandName} ${verb} --help --full\` for every word`];
    return answer;
  };
}

function buildVerbCommand(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  cwd: string,
): AxiCommand<AppToolConnection> {
  const fields = buildFieldDescriptors(tool.parameters);
  const flags: Record<string, AxiFlagKind> = { "--input": "value" };
  const flagHelp: Record<string, string> = {
    // i18n-exempt: served to the crew in English
    "--input": "The whole call's parameters as one JSON object: inline, @file or a file path.",
  };

  for (const field of fields) {
    flags[field.flag] =
      field.kind === "boolean" ? "boolean" : field.kind === "scalar-array" ? "values" : "value";
    if (field.description) flagHelp[field.flag] = field.description;
    if (field.noFlag) {
      flags[field.noFlag] = "switch";
      if (field.description)
        // i18n-exempt: served to the crew in English
        flagHelp[field.noFlag] = `Set ${field.name} to false. ${field.description}`;
    }
    if (field.fileFlag) {
      flags[field.fileFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.fileFlag] =
        field.kind === "string"
          ? `Read ${field.name} from a UTF-8 file.`
          : `Read ${field.name} JSON from a file.`;
    }
    if (field.jsonFlag) {
      flags[field.jsonFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.jsonFlag] = `Supply ${field.name} as a JSON array.`;
    }
  }

  const flagLines = verbFlagLines(fields);

  return {
    usage: usageForVerb(verb, fields),
    description: tool.description,
    flags,
    flagHelp,
    helpAnswer: verbHelpAnswer(commandName, verb, tool, fields),
    parse: { underscores: true, refusalHelp: flagLines },
    run: async (args, connection) => {
      const params = parseAppToolParams(commandName, verb, tool, args, cwd);
      const reply = await connection.call(verb, "app.call", { tool: tool.name, params });
      return renderAppToolReply(commandName, verb, reply, [], {
        toolName: tool.name,
        params,
        refusalHelp: flagLines,
      });
    },
  };
}

/**
 * Builds the `TaskAxiCli` for one of the six bridged commands from the task's
 * bound `BridgeToolSpec` entries. Only verbs whose tools are present in `specs`
 * are registered.
 */
export function appToolAxi(
  commandName: string,
  specs: readonly BridgeToolSpec[],
  version: string,
  connect: () => Promise<AppToolConnection>,
  cwd = "",
): TaskAxiCli<AppToolConnection> {
  const def = appToolCommandSpec(commandName);
  if (!def) throw new Error(`Unknown bridged app-tool command: ${commandName}`);
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const commands: Record<string, AxiCommand<AppToolConnection>> = Object.create(null);
  const availableVerbs: string[] = [];

  for (const { verb, tool } of def.verbs) {
    const spec = byName.get(tool);
    if (!spec) continue;
    commands[verb] = buildVerbCommand(def.command, verb, spec, cwd);
    availableVerbs.push(verb);
  }

  // i18n-exempt: served to the crew in English
  const homeHelp = availableVerbs.map(
    (verb) => `Run \`${def.command} ${verb} --help\` for ${verb}'s flags and examples`,
  );

  return {
    name: def.command,
    description: appCommandDescription(def, availableVerbs),
    version,
    connect,
    commands,
    index: true,
    // i18n-exempt: served to the crew in English
    bare: "its commands for this task and, where the app keeps one, this task's state for it",
    home: async (connection) => {
      const reply = await connection.call(def.command, "app.home", { command: def.command });
      return renderAppToolReply(def.command, def.command, reply, homeHelp);
    },
  };
}
