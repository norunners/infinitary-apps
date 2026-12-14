import { encode } from "@toon-format/toon";
import { AxiError, RESERVED_COMMANDS, runAxiCli } from "axi-sdk-js";

export type AxiArguments = {
  positional: string[];
  flags: Record<string, string | boolean | string[]>;
};

export type AxiFlagKind = "value" | "switch" | "values" | "boolean";

export type AxiCommand<Context> = {
  usage: string;
  description: string;
  /**
   * Values consume the next argument; switches consume none; a `values`
   * flag may repeat, and gathers each value in order. A `boolean` flag is a
   * switch that also takes a literal `true` or `false`, after `=` or as the
   * next argument, since a model writes `--flag true` as often as `--flag`.
   */
  flags?: Record<string, AxiFlagKind>;
  /** Optional per-flag help lines included in validation errors when a flag is misused. */
  flagHelp?: Record<string, string>;
  /**
   * The answer to `<cmd> <command> --help` after its command and usage, in
   * place of the description and flag list; `full` is true when `--full`
   * is given beside `--help`, asking for every word.
   */
  helpAnswer?: (full: boolean) => Record<string, unknown>;
  /** How a refused flag is answered and which spellings resolve; see `AxiParseOptions`. */
  parse?: AxiParseOptions;
  /** An object prints as TOON; a string prints as it is, for a tool that composes its own. */
  run: (args: AxiArguments, context: Context) => Promise<Record<string, unknown> | string>;
};

export type TaskAxiCli<Context> = {
  name: string;
  description: string;
  version: string;
  commands: Record<string, AxiCommand<Context>>;
  home: (context: Context) => Promise<Record<string, unknown> | string>;
  /**
   * What `home` shows, as the words after "alone shows", such as "this
   * task's stops and keeps, with their ids". An unknown command's answer
   * names it, so a model that guessed a verb such as `list` learns that the
   * bare command already answers it.
   */
  bare: string;
  /** The launcher supplies its task-bound channel here, never a task id from argv. */
  connect: () => Promise<Context>;
  /**
   * `--help` is an index: one line per command with its usage, and how to
   * read a command's own help, which alone holds its flags.
   */
  index?: boolean;
};

export type AxiParseOptions = {
  /**
   * `--card_id` resolves to `--card-id` when only the dashed flag exists: a
   * model writes the tool's field name as often as the flag made from it.
   */
  underscores?: boolean;
  /**
   * Lines a refused flag's answer carries in place of the list of every
   * flag spelling, such as each flag with its type, so a retry needs no help.
   */
  refusalHelp?: readonly string[];
};

/** The longest stretch of a person's or model's argument a refusal quotes back. */
export const REFUSAL_QUOTE_MAX_CHARACTERS = 80;

function clipped(value: string, write: (text: string) => string): string {
  const chars = [...value];
  if (chars.length <= REFUSAL_QUOTE_MAX_CHARACTERS) return write(value);
  // i18n-exempt: served to the crew in English
  return `${write(chars.slice(0, REFUSAL_QUOTE_MAX_CHARACTERS).join(""))}... (${chars.length} characters)`;
}

/** An argument as a refusal quotes it: JSON-quoted, cut to its first 80 characters. */
export function quoteArgument(value: string): string {
  return clipped(value, (text) => JSON.stringify(text));
}

function invalid(message: string, suggestions: string[]): never {
  throw new AxiError(message, "VALIDATION_ERROR", suggestions);
}

/** Shared flag parsing for infinitary-<tool>-axi command tables. No inferred page actions. */
export function parseAxiArguments(
  args: string[],
  flags: Record<string, AxiFlagKind> = {},
  flagHelp: Record<string, string> = {},
  options: AxiParseOptions = {},
): AxiArguments {
  const result: AxiArguments = { positional: [], flags: Object.create(null) };
  const valid = ["--help", ...Object.keys(flags)].join(", ");
  const listed = options.refusalHelp ? [...options.refusalHelp] : [`Valid flags: ${valid}`];
  const helpFor = (flag: string): string[] => {
    const note = Object.hasOwn(flagHelp, flag) ? flagHelp[flag] : undefined;
    return note ? [`${flag}: ${note}`, ...listed] : listed;
  };
  const resolve = (written: string): string => {
    if (Object.hasOwn(flags, written) || !options.underscores || !written.includes("_"))
      return written;
    const dashed = `--${written.replace(/^-+/, "").replace(/_/g, "-")}`;
    return Object.hasOwn(flags, dashed) ? dashed : written;
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === "--") {
      result.positional.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-")) {
      result.positional.push(arg);
      continue;
    }
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flagName = resolve(eq > 2 ? arg.slice(0, eq) : arg);
    const inlineValue = eq > 2 ? arg.slice(eq + 1) : undefined;
    const kind = Object.hasOwn(flags, flagName) ? flags[flagName] : undefined;
    // i18n-exempt: served to the crew in English
    if (!kind) invalid(`Unknown flag: ${clipped(flagName, (text) => text)}`, listed);
    if (kind !== "values" && Object.hasOwn(result.flags, flagName))
      invalid(`Repeated flag: ${flagName}`, helpFor(flagName));
    if (kind === "switch") {
      if (inlineValue !== undefined)
        // i18n-exempt: served to the crew in English
        invalid(`Switch flag ${flagName} does not take a value`, helpFor(flagName));
      result.flags[flagName] = true;
    } else if (kind === "boolean") {
      const next = args[i + 1];
      if (inlineValue !== undefined) {
        if (inlineValue !== "true" && inlineValue !== "false")
          // i18n-exempt: served to the crew in English
          invalid(`Flag ${flagName} takes true, false or no value`, helpFor(flagName));
        result.flags[flagName] = inlineValue === "true";
      } else if (next === "true" || next === "false") {
        result.flags[flagName] = next === "true";
        i++;
      } else {
        result.flags[flagName] = true;
      }
    } else {
      let value: string | undefined;
      if (inlineValue !== undefined) {
        value = inlineValue;
      } else {
        value = args[++i];
        if (value === undefined || value.startsWith("--")) {
          invalid(`Flag ${flagName} needs a value`, helpFor(flagName));
        }
      }
      const gathered = result.flags[flagName];
      result.flags[flagName] =
        kind === "values" ? [...(Array.isArray(gathered) ? gathered : []), value] : value;
    }
  }
  return result;
}

/** Edit distance between two command names, for the closest one. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/**
 * The answer to a command the tool does not have: its real commands, the
 * closest one and what the bare command shows. Crewmates guessed `list` on
 * a tool whose bare command lists, and the SDK's default answer named only
 * `--help`.
 */
export function unknownCommandAnswer<Context>(tool: TaskAxiCli<Context>, command: string): string {
  const names = Object.keys(tool.commands);
  const typed = command.toLowerCase();
  const closest = names
    .map((name) => ({
      name,
      score: name.startsWith(typed) || typed.startsWith(name) ? 0 : distance(typed, name),
    }))
    .sort((a, b) => a.score - b.score)[0]?.name;
  // i18n-exempt: served to the crew in English
  const help = [
    names.length > 0
      ? `Commands: ${names.join(", ")}`
      : `${tool.name} has no commands for this task beyond its bare command`,
    ...(closest ? [`Closest command: \`${tool.name} ${closest}\``] : []),
    `\`${tool.name}\` alone shows ${tool.bare}`,
    `\`${tool.name} --help\` describes each command`,
  ];
  // i18n-exempt: served to the crew in English
  return `${encode({ error: `Unknown command: ${command}`, code: "VALIDATION_ERROR", help })}\n`;
}

/**
 * Runs ONLY in a dedicated launcher process: axi-sdk-js sets process.exitCode.
 * The app process must never call this function. Help/version require no channel.
 * SDK updates are shadowed, and no hook installer or updater is ever called.
 */
export async function runTaskAxiCli<Context>(
  tool: TaskAxiCli<Context>,
  argv: string[],
  stdout: { write: (chunk: string) => unknown } = process.stdout,
): Promise<void> {
  const commands: Parameters<typeof runAxiCli<Context>>[0]["commands"] = Object.create(null);
  const descriptions = Object.entries(tool.commands).map(([command, spec]) => ({
    command,
    usage: `${tool.name} ${spec.usage}`,
    description: spec.description,
  }));
  // i18n-exempt: served to the crew in English
  const topLevelHelp = tool.index
    ? encode({
        tool: tool.name,
        description: tool.description,
        commands: Object.values(tool.commands).map((spec) => `${tool.name} ${spec.usage}`),
        help: [
          `Run \`${tool.name} <command> --help\` for a command's flags and examples, adding --full for every word`,
        ],
      })
    : encode({
        tool: tool.name,
        description: tool.description,
        commands: descriptions,
        help: [`${tool.name} <command> --help`],
      });
  // The SDK recognizes --help anywhere; content after -- is not a flag.
  const flagArgs = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  const full = flagArgs.includes("--full");
  const help = (command: string): string | undefined => {
    const spec = Object.hasOwn(tool.commands, command) ? tool.commands[command] : undefined;
    if (!spec) return undefined;
    return `${encode({
      command,
      usage: `${tool.name} ${spec.usage}`,
      ...(spec.helpAnswer
        ? spec.helpAnswer(full)
        : {
            description: spec.description,
            flags: spec.flags ?? {},
            help: [`${tool.name} --help`],
          }),
    })}\n`;
  };
  // Reserved handlers exist even when absent from our public command table.
  // This also keeps the SDK from advertising its npm updater in global help.
  for (const name of RESERVED_COMMANDS) {
    commands[name] = () =>
      invalid("This command is managed by the app", [`Use ${tool.name} --help`]);
  }
  for (const [name, spec] of Object.entries(tool.commands)) {
    if (RESERVED_COMMANDS.some((reserved) => reserved === name)) {
      throw new Error(`Reserved AXI command: ${name}`);
    }
    commands[name] = async () => {
      // Validate before connecting, so invalid flags cannot cause task effects.
      const parsed = parseAxiArguments(argv.slice(1), spec.flags, spec.flagHelp, spec.parse);
      return spec.run(parsed, await tool.connect());
    };
  }
  await runAxiCli({
    description: tool.description,
    version: tool.version,
    argv: flagArgs,
    stdout,
    commands,
    topLevelHelp: `${topLevelHelp}\n`,
    getCommandHelp: help,
    renderUnknownCommand: (command) => unknownCommandAnswer(tool, command),
    home: async () => tool.home(await tool.connect()),
  });
}

/**
 * One listed command of `tool`, answered where it is called, with the words
 * and exit code `runTaskAxiCli` would print. It never reaches axi-sdk-js's
 * dispatcher, which writes `process.exitCode`, so the app's own process may
 * call it, for a command whose own code touches nothing of its process.
 * Help, a missing command and an unlisted one answer `undefined`: those
 * belong to the dispatcher.
 */
export async function answerTaskAxiCommand<Context>(
  tool: TaskAxiCli<Context>,
  argv: string[],
): Promise<{ exitCode: number; stdout: string } | undefined> {
  const [name] = argv;
  const spec = name && Object.hasOwn(tool.commands, name) ? tool.commands[name] : undefined;
  const flags = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  if (!spec || flags.includes("--help")) return undefined;
  try {
    const output = await spec.run(
      parseAxiArguments(argv.slice(1), spec.flags, spec.flagHelp, spec.parse),
      await tool.connect(),
    );
    return { exitCode: 0, stdout: `${typeof output === "string" ? output : encode(output)}\n` };
  } catch (error) {
    const axi = error instanceof AxiError;
    const message = error instanceof Error ? error.message : String(error);
    const suggestions = axi ? error.suggestions : [];
    return {
      exitCode: axi && error.code === "VALIDATION_ERROR" ? 2 : 1,
      stdout: `${encode({ error: message, code: axi ? error.code : "UNKNOWN", ...(suggestions.length ? { help: suggestions } : {}) })}\n`,
    };
  }
}
