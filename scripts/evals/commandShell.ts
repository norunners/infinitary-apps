import { Type } from "typebox";
import { answerAppToolOp, type AppToolGrant } from "../../src/core/axi/appToolCalls.ts";
import { appToolAxi, type AppToolConnection, type JsonSchema } from "../../src/core/axi/appToolCommands.ts";
import { appToolCommandSpec } from "../../src/core/axi/appToolRegistry.ts";
import { withAppToolWords } from "../../src/core/axi/appToolWords.ts";
import { runTaskAxiCli } from "../../src/core/axi/cli.ts";
import type { BoundTool, ToolOutput } from "../../src/core/session/tools.ts";
import { bridgedCommandOf, NotPlainCommand, shellWords } from "./commandCalls.ts";

/**
 * The shell stand-in (docs/account-evaluation.md, "Tools or commands"): a seat that serves only
 * typed tools has no shell, so in the commands arm it is served this one tool, which runs only the
 * six bridged task commands, one per call, through the real bridge - the command's own parser and
 * help (`appToolAxi`), the launcher's answer path (`runTaskAxiCli`) and the channel's dispatch to
 * the granted tool (`answerAppToolOp`), in commands words. Only the HTTP hop between the shell and
 * the app is left out.
 */

export const SHELL_STAND_IN = "bash";

/** What one stand-in call was, on its answer's `details.shell`, for the runner and the scorers. */
export type ShellCall = {
  exitCode: number;
  /** A bridged verb ran (`call`), a command's help or home view was read, or nothing could run. */
  kind: "call" | "help" | "home" | "malformed" | "refused-line";
  command?: string;
  verb?: string;
  /** The app tool the verb reached, with the parameters it was handed. */
  tool?: string;
  params?: Record<string, unknown>;
};

/** A call that reached its tool: what the tool answered, or the refusal it threw. */
export type ReachedTool = { tool: string; params: Record<string, unknown>; output?: ToolOutput; refusal?: string };

// i18n-exempt: served to the evaluated crew in English
const DESCRIPTION =
  "Run one command in this task's shell. In this evaluation the shell runs only the task commands your instructions name, one per call: it has no files, pipes, redirection, variables or other programs. Pass long text inline in quotes, or as \"$(cat <<'EOF' ... EOF)\".";

/** The stand-in for a seat whose `tools` are the session's granted bridged app tools. */
export function commandShell(grant: AppToolGrant & { appTools: readonly BoundTool[] }): BoundTool {
  return {
    name: SHELL_STAND_IN,
    label: SHELL_STAND_IN,
    description: DESCRIPTION,
    parameters: Type.Object({
      command: Type.String({ description: "The command line to run" }),
      timeout: Type.Optional(Type.Number({ description: "Timeout in seconds" })),
    }),
    run: async (raw) => runLine(grant, String((raw as { command?: unknown }).command ?? "")),
  };
}

async function runLine(grant: AppToolGrant & { appTools: readonly BoundTool[] }, line: string): Promise<ToolOutput> {
  let words: string[];
  try {
    words = shellWords(line);
  } catch (error) {
    if (!(error instanceof NotPlainCommand)) throw error;
    return answer(
      `This shell runs one task command per call; this line has ${error.message}.`,
      { exitCode: 2, kind: "refused-line" },
    );
  }
  const named = bridgedCommandOf(words);
  const def = named ? appToolCommandSpec(named.command) : undefined;
  const held = def ? grant.appTools.filter((tool) => def.verbs.some((entry) => entry.tool === tool.name)) : [];
  if (!named || held.length === 0)
    return answer(`${words[0] ?? ""}: command not found`, { exitCode: 127, kind: "refused-line" });
  let reached: ReachedTool | undefined;
  const tools = held.map((tool) => ({
    ...tool,
    run: async (params: unknown, signal?: AbortSignal) => {
      reached = { tool: tool.name, params: params as Record<string, unknown> };
      try {
        reached.output = await tool.run(params, signal);
        return reached.output;
      } catch (error) {
        reached.refusal = error instanceof Error ? error.message : String(error);
        throw error;
      }
    },
  }));
  const connection: AppToolConnection = {
    call: async (_command, op, input) => ({
      kind: "answer",
      answer: await answerAppToolOp({ ...grant, appTools: tools }, named.command, op, input),
    }),
  };
  const cli = appToolAxi(
    named.command,
    held.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters as unknown as JsonSchema,
    })),
    "evaluation",
    async () => connection,
  );
  const argv = words.slice(1);
  const { stdout, exitCode } = await withAppToolWords("commands", () => runCli(cli, argv));
  const help = argv.includes("--help") || argv.includes("-h");
  const verb = named.verb && Object.hasOwn(cli.commands, named.verb) ? named.verb : undefined;
  const kind: ShellCall["kind"] = help
    ? "help"
    : argv.length === 0
      ? "home"
      : reached
        ? "call"
        : "malformed";
  return {
    text: exitCode === 0 ? stdout : `${stdout}\nCommand exited with code ${exitCode}`,
    details: {
      shell: {
        exitCode,
        kind,
        command: named.command,
        ...(verb ? { verb } : {}),
        ...(reached ? { tool: reached.tool, params: reached.params } : {}),
      } satisfies ShellCall,
      ...(reached ? { reached } : {}),
    },
  };
}

function answer(text: string, shell: ShellCall): ToolOutput {
  return { text: `${text}\nCommand exited with code ${shell.exitCode}`, details: { shell } };
}

/** The run of the command before this one; the next waits for it (see `runCli`). */
let running: Promise<unknown> = Promise.resolve();

/**
 * The launcher's own run of one command, its words and exit code captured: axi-sdk-js writes
 * `process.exitCode`, which is put back so the evaluation's own process keeps its own. That code
 * is the whole process's, so commands run one at a time: a runtime that runs a message's calls
 * side by side would otherwise read one command's exit code on another's answer.
 */
function runCli(cli: ReturnType<typeof appToolAxi>, argv: string[]): Promise<{ stdout: string; exitCode: number }> {
  const run = running.then(() => runOne(cli, argv));
  running = run.catch(() => undefined);
  return run;
}

async function runOne(
  cli: ReturnType<typeof appToolAxi>,
  argv: string[],
): Promise<{ stdout: string; exitCode: number }> {
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(cli, argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    return { stdout, exitCode: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = saved;
  }
}

/** A stand-in call's record, when `output` answered one. */
export function shellCallOf(output: ToolOutput | undefined): ShellCall | undefined {
  return output?.details?.shell as ShellCall | undefined;
}

/** The tool a stand-in call reached and what it answered, when `output` answered one. */
export function reachedToolOf(output: ToolOutput | undefined): ReachedTool | undefined {
  return output?.details?.reached as ReachedTool | undefined;
}
