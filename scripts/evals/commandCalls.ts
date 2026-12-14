import {
  appToolAxi,
  type BridgeToolSpec,
  fieldToFlag,
  fieldToKebab,
  type JsonSchema,
  parseAppToolParams,
} from "../../src/core/axi/appToolCommands.ts";
import { appCommandForTool, appToolCommandSpec } from "../../src/core/axi/appToolRegistry.ts";
import { parseAxiArguments } from "../../src/core/axi/cli.ts";

/**
 * A task command line as an evaluation reads and writes it (docs/account-evaluation.md, "Tools or
 * commands"): split into words the way a POSIX shell would for the plain forms a crewmate uses, and
 * written from a recorded app call as the command call the bridge would take.
 */

/** Why a line is not one plain command: the stand-in shell runs nothing else. */
export class NotPlainCommand extends Error {}

const META = new Set(["|", "&", ";", "<", ">", "(", ")", "`"]);

/** How a command follows the one before it on a line: always (`;`) or only when it succeeded (`&&`). */
export type Joiner = ";" | "&&";

/**
 * The plain commands of a line joined by `;` or `&&`, in order, each with its words and how it
 * follows the one before (the first has none). Words split as {@link shellWords} splits them; a
 * trailing `;` ends the line as a shell lets it. Anything else a shell would expand, redirect or
 * run another way - pipes, `||`, `&`, redirections, variables, other substitutions, a line break
 * that starts a command with no `;` or `&&` before it, an empty command - throws
 * {@link NotPlainCommand}.
 */
export function shellCommands(line: string): { words: string[]; after?: Joiner }[] {
  const commands: { words: string[]; after?: Joiner }[] = [];
  let words: string[] = [];
  let word: string | undefined;
  let joiner: Joiner | undefined;
  let i = 0;
  const add = (text: string) => {
    word = (word ?? "") + text;
  };
  const endWord = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  const endCommand = (next: Joiner) => {
    endWord();
    if (words.length === 0) throw new NotPlainCommand("an empty command");
    commands.push({ words, ...(joiner ? { after: joiner } : {}) });
    words = [];
    joiner = next;
  };
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === " " || ch === "\t" || ch === "\n") {
      if (ch === "\n" && (word !== undefined || words.length > 0) && line.slice(i + 1).trim())
        throw new NotPlainCommand("more than one command");
      endWord();
      i++;
      continue;
    }
    if (ch === ";" && line[i + 1] !== ";") {
      endCommand(";");
      i++;
      continue;
    }
    if (ch === "&" && line[i + 1] === "&") {
      endCommand("&&");
      i += 2;
      continue;
    }
    if (ch === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new NotPlainCommand("an unterminated quote");
      add(line.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      i++;
      let text = "";
      for (;;) {
        if (i >= line.length) throw new NotPlainCommand("an unterminated quote");
        const c = line[i]!;
        if (c === '"') {
          i++;
          break;
        }
        if (c === "\\" && i + 1 < line.length && '"\\$`'.includes(line[i + 1]!)) {
          text += line[i + 1];
          i += 2;
          continue;
        }
        if (c === "$" && line.startsWith("$(cat <<", i)) {
          const heredoc = readHeredoc(line, i);
          text += heredoc.body;
          i = heredoc.end;
          continue;
        }
        if (c === "$" || c === "`") throw new NotPlainCommand("a shell expansion");
        text += c;
        i++;
      }
      add(text);
      continue;
    }
    if (ch === "\\") {
      if (i + 1 >= line.length) throw new NotPlainCommand("a trailing backslash");
      if (line[i + 1] !== "\n") add(line[i + 1]!);
      i += 2;
      continue;
    }
    if (ch === "$" || (ch === "#" && word === undefined) || META.has(ch))
      throw new NotPlainCommand(ch === "#" ? "a comment" : "a shell operator or expansion");
    add(ch);
    i++;
  }
  endWord();
  if (words.length > 0) commands.push({ words, ...(joiner ? { after: joiner } : {}) });
  else if (joiner === "&&") throw new NotPlainCommand("a line that ends in &&");
  return commands;
}

/**
 * The words of one plain command line: single quotes keep everything, double quotes keep all but
 * `\"`, `\\`, `\$` and `` \` ``, a backslash outside quotes escapes the next character, and
 * `"$(cat <<'EOF' ... EOF)"` (the form crewmates write long text in) is the heredoc's body without
 * its last newline, as the shell's command substitution gives it. Anything else a shell would
 * expand or redirect - pipes, `;`, `&&`, redirections, variables, other substitutions - throws
 * {@link NotPlainCommand}.
 */
export function shellWords(line: string): string[] {
  const commands = shellCommands(line);
  if (commands.length > 1 || commands[0]?.after) throw new NotPlainCommand("more than one command");
  return commands[0]?.words ?? [];
}

/**
 * The simple commands of a compound line, in order, each as its own text with its redirections
 * (`2>&1`, `>/dev/null`, `< file`) and comments left out: split at `|`, `||`, `&&`, `;`, `&` and
 * line breaks outside quotes and `"$(cat <<'EOF' ... EOF)"` bodies. Whatever else a segment holds
 * is left for {@link shellWords} to read or refuse.
 */
export function commandSegments(line: string): string[] {
  const segments: string[] = [];
  let current = "";
  let i = 0;
  const atWordStart = () => current === "" || /\s$/.test(current);
  const close = () => {
    if (current.trim()) segments.push(current.trim());
    current = "";
  };
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new NotPlainCommand("an unterminated quote");
      current += line.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= line.length) throw new NotPlainCommand("an unterminated quote");
        const c = line[j]!;
        if (c === '"') break;
        if (c === "\\") j += 2;
        else if (c === "$" && line.startsWith("$(cat <<", j)) j = readHeredoc(line, j).end;
        else j++;
      }
      current += line.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === "\\") {
      if (line[i + 1] !== "\n") current += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "#" && atWordStart()) {
      while (i < line.length && line[i] !== "\n") i++;
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "\n" || (ch === "&" && line[i + 1] !== ">")) {
      close();
      i += line[i + 1] === ch || (ch === "|" && line[i + 1] === "&") ? 2 : 1;
      continue;
    }
    if (ch === ">" || ch === "<" || (ch === "&" && line[i + 1] === ">")) {
      // A redirection's file descriptor is the digits just before it, when they stand alone.
      const fd = /(^|\s)\d+$/.exec(current);
      if (fd) current = current.slice(0, current.length - fd[0].length + fd[1]!.length);
      i++;
      while (line[i] === ">" || line[i] === "&" || line[i] === "<") i++;
      while (line[i] === " " || line[i] === "\t") i++;
      i = wordEnd(line, i);
      continue;
    }
    current += ch;
    i++;
  }
  close();
  return segments;
}

/** Where the shell word from `at` ends: its quoted parts kept whole. */
function wordEnd(line: string, at: number): number {
  let i = at;
  while (i < line.length && !/[\s|&;<>()]/.test(line[i]!)) {
    if (line[i] === "'" || line[i] === '"') {
      const end = line.indexOf(line[i]!, i + 1);
      if (end < 0) throw new NotPlainCommand("an unterminated quote");
      i = end + 1;
    } else i += line[i] === "\\" ? 2 : 1;
  }
  return i;
}

/** `$(cat <<'TAG'\n...\nTAG\n)` from `at`, the tag quoted so the body is literal. */
function readHeredoc(line: string, at: number): { body: string; end: number } {
  const head = /^\$\(cat <<-?\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1\n/.exec(line.slice(at));
  if (!head) throw new NotPlainCommand("a heredoc whose tag is not quoted");
  const start = at + head[0].length;
  const tag = head[2]!;
  const close = new RegExp(`\\n${tag}\\n?\\s*\\)`, "g");
  close.lastIndex = start - 1;
  const found = close.exec(line);
  if (!found) throw new NotPlainCommand("an unterminated heredoc");
  return { body: line.slice(start, found.index), end: found.index + found[0].length };
}

const PLAIN = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** One word as a POSIX shell reads it back unchanged. */
export function shellQuote(word: string): string {
  return word !== "" && PLAIN.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`;
}

function isScalarArray(schema: JsonSchema): boolean {
  const items = schema.items as JsonSchema | undefined;
  return (
    schema.type === "array" &&
    !!items &&
    typeof items === "object" &&
    ["string", "integer", "number", "boolean"].includes(String(items.type))
  );
}

/** A flag and its value: `--flag value`, or `--flag=value` for a value the parser would read as a flag. */
const flagged = (flag: string, value: string): string[] =>
  value.startsWith("-") ? [`${flag}=${value}`] : [flag, value];

/**
 * The bridge's argv for one call of `tool` (after the verb): each field as its flag, an object or
 * array of objects as inline JSON. Throws when the argv would not parse back to exactly `params`
 * through the bridge's own parser, such as a field the tool's schema no longer has.
 */
export function commandArgv(tool: BridgeToolSpec, params: Record<string, unknown>): string[] {
  const owner = appCommandForTool(tool.name);
  if (!owner) throw new Error(`${tool.name} is not a bridged app tool`);
  const properties = (tool.parameters.properties ?? {}) as Record<string, JsonSchema>;
  const argv: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const schema = properties[key];
    if (!schema) throw new Error(`${tool.name} has no field ${key}`);
    const flag = fieldToFlag(key);
    if (schema.type === "boolean") argv.push(value === true ? flag : `--no-${fieldToKebab(key)}`);
    else if (schema.type === "string" || schema.type === "integer" || schema.type === "number")
      argv.push(...flagged(flag, String(value)));
    else if (isScalarArray(schema) && Array.isArray(value))
      if (value.length === 0) argv.push(`${flag}-json`, "[]");
      else for (const item of value) argv.push(...flagged(flag, String(item)));
    else argv.push(flag, JSON.stringify(value));
  }
  const back = parseAppToolParams(
    owner.command,
    owner.verb,
    tool,
    parseAxiArguments(argv, verbFlags(tool)),
    "",
  );
  if (JSON.stringify(sorted(back)) !== JSON.stringify(sorted(params)))
    throw new Error(`${tool.name}'s call does not read back unchanged as a command`);
  return argv;
}

/** The command line the bridge would take for one recorded call of `tool`. */
export function commandLine(tool: BridgeToolSpec, params: Record<string, unknown>): string {
  const owner = appCommandForTool(tool.name);
  if (!owner) throw new Error(`${tool.name} is not a bridged app tool`);
  return [owner.command, owner.verb, ...commandArgv(tool, params)].map(shellQuote).join(" ");
}

/** The flags the bridge's verb for `tool` takes, from the bridge itself. */
function verbFlags(tool: BridgeToolSpec) {
  const owner = appCommandForTool(tool.name)!;
  const cli = appToolAxi(owner.command, [tool], "0.0.0", async () => {
    throw new Error("Reading flags connects to nothing");
  });
  return cli.commands[owner.verb]!.flags;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
    );
  return value;
}

/** A command line's command and verb when its first word names one of the six. */
export function bridgedCommandOf(words: readonly string[]): { command: string; verb?: string } | undefined {
  const first = words[0];
  if (!first) return undefined;
  const base = first.slice(first.lastIndexOf("/") + 1);
  const def = appToolCommandSpec(base);
  if (!def) return undefined;
  const verb = words[1];
  return { command: def.command, ...(verb && !verb.startsWith("-") ? { verb } : {}) };
}
