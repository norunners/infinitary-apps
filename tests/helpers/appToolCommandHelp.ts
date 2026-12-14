import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
} from "../../src/core/axi/appToolCommands";
import { APP_TOOL_COMMANDS, isBridgedAppTool } from "../../src/core/axi/appToolRegistry";
import { appCommandLines } from "../../src/core/axi/appToolSwitch";
import { runTaskAxiCli } from "../../src/core/axi/cli";
import { CREWMATE_TOOLS } from "../../src/core/pi/crewmateTaskTools";

/**
 * Shared helpers for measuring and inspecting the six bridged crewmate
 * app-tool commands (`infinitary-task-axi`, `infinitary-card-axi`,
 * `infinitary-change-axi`, `infinitary-forge-axi`, `infinitary-knowledge-axi`,
 * `infinitary-panel-axi`) in budget tests, served-sentences checks, and
 * per-command help-rule tests (INF-9584 part 4, `replay-and-checks`).
 */

export type ServedCommandHelp = {
  command: string;
  description: string;
  verbs: {
    verb: string;
    tool: string;
    description: string;
    flags: Record<string, { field?: string; description?: string }>;
    fields?: { path: string; description: string }[];
  }[];
};

export type RenderedCommandHelp = {
  command: string;
  topLevel: string;
  verbs: { verb: string; tool: string; text: string; tokens: number }[];
  totalChars: number;
  tokens: number;
};

export const BRIDGED_CREWMATE_SPECS: readonly BridgeToolSpec[] = CREWMATE_TOOLS.filter((tool) =>
  isBridgedAppTool(tool.name),
).map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
}));

export const NON_BRIDGED_CREWMATE_TOOLS = CREWMATE_TOOLS.filter(
  (tool) => !isBridgedAppTool(tool.name),
);

const NEVER_CONNECT = async (): Promise<AppToolConnection> => {
  throw new Error("help measurement must not connect to a task channel");
};

/** The prompt's line for each bridged command, for a crewmate holding every bridged tool. */
export function appToolCommandLines(): string[] {
  return appCommandLines(CREWMATE_TOOLS);
}

/** Structured command help across all six bridged commands, for `scripts/served-sentences.ts`. */
export function servedCommandHelp(): ServedCommandHelp[] {
  const byName = new Map(BRIDGED_CREWMATE_SPECS.map((spec) => [spec.name, spec]));
  return APP_TOOL_COMMANDS.map((def) => {
    const cmdSpecs = def.verbs
      .map(({ tool }) => byName.get(tool))
      .filter((spec): spec is BridgeToolSpec => spec !== undefined);
    const cli = appToolAxi(def.command, cmdSpecs, "0.0.0", NEVER_CONNECT);
    const verbs = def.verbs.map(({ verb, tool }) => {
      const cmd = cli.commands[verb];
      const details = (cmd?.helpDetails ?? {}) as {
        flags?: Record<string, { field?: string; description?: string }>;
        fields?: { path: string; description: string }[];
      };
      return {
        verb,
        tool,
        description: cmd?.description ?? "",
        flags: details.flags ?? {},
        ...(details.fields ? { fields: details.fields } : {}),
      };
    });
    return {
      command: def.command,
      description: def.description,
      verbs,
    };
  });
}

/** Runs `runTaskAxiCli` for `<cmd> --help` and each `<cmd> <verb> --help` and returns rendered text and token counts. */
export async function renderCommandHelp(commandName: string): Promise<RenderedCommandHelp> {
  const def = APP_TOOL_COMMANDS.find((entry) => entry.command === commandName);
  if (!def) throw new Error(`Unknown bridged command: ${commandName}`);
  const byName = new Map(BRIDGED_CREWMATE_SPECS.map((spec) => [spec.name, spec]));
  const cmdSpecs = def.verbs
    .map(({ tool }) => byName.get(tool))
    .filter((spec): spec is BridgeToolSpec => spec !== undefined);
  const cli = appToolAxi(def.command, cmdSpecs, "0.0.0", NEVER_CONNECT);

  const capture = async (argv: string[]): Promise<string> => {
    const saved = process.exitCode;
    process.exitCode = 0;
    let out = "";
    try {
      await runTaskAxiCli(cli, argv, {
        write: (chunk) => {
          out += chunk;
        },
      });
      if (Number(process.exitCode ?? 0) !== 0) {
        throw new Error(`${commandName} ${argv.join(" ")} exited ${process.exitCode}`);
      }
      return out;
    } finally {
      process.exitCode = saved;
    }
  };

  const topLevel = await capture(["--help"]);
  const verbs: RenderedCommandHelp["verbs"] = [];
  for (const { verb, tool } of def.verbs) {
    const text = await capture([verb, "--help"]);
    verbs.push({ verb, tool, text, tokens: Math.ceil(text.length / 4) });
  }
  const totalChars = topLevel.length + verbs.reduce((sum, item) => sum + item.text.length, 0);
  return {
    command: def.command,
    topLevel,
    verbs,
    totalChars,
    tokens: Math.ceil(totalChars / 4),
  };
}
