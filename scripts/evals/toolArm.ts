import { AsyncLocalStorage } from "node:async_hooks";
import type { AppToolGrant } from "../../src/core/axi/appToolCalls.ts";
import { appCommandForTool, isBridgedAppTool } from "../../src/core/axi/appToolRegistry.ts";
import {
  APP_TOOL_COMMANDS_SETTING,
  appCommandsNote,
  appToolCommandsOn,
} from "../../src/core/axi/appToolSwitch.ts";
import {
  appTool,
  type BridgedAppToolName,
  DISTINCTIVE_BRIDGED_APP_TOOLS,
} from "../../src/core/axi/appToolWords.ts";
import type { BoundTool } from "../../src/core/session/tools.ts";
import { SETTING_PREFIXES } from "../../src/shared/envSettings.ts";
import { commandShell, SHELL_STAND_IN } from "./commandShell.ts";

/**
 * Which way an evaluated crewmate reaches the app's tools (docs/account-evaluation.md, "Tools or
 * commands"): `tools`, as every crewmate is served today, or `commands`, with the switch
 * (src/core/axi/appToolSwitch.ts) turned on for every runtime by its environment setting.
 */
export type ToolArm = "tools" | "commands";

export function toolArmOf(word: string | undefined): ToolArm {
  if (word === undefined) return "tools";
  if (word === "tools" || word === "commands") return word;
  throw new Error(`Unknown tool arm ${word}: name tools or commands`);
}

/** The environment setting a commands arm runs under, which turns every runtime's switch on. */
export const COMMANDS_ARM_ENV: Readonly<Record<string, string>> = {
  [`${SETTING_PREFIXES[0]}${APP_TOOL_COMMANDS_SETTING}`]: "all",
};

/** The switch an isolated host reads in `arm`: the real switch, on for every runtime only in `commands`. */
export function armSwitch(arm: ToolArm): (backend: string) => boolean {
  const env = arm === "commands" ? COMMANDS_ARM_ENV : {};
  return (backend) => appToolCommandsOn(backend, { version: "evaluation", env });
}

/**
 * Put `arm`'s environment setting on `env`, and take any earlier one off, so a tools arm never
 * inherits a commands setting from the shell that started it.
 */
export function applyToolArm(arm: ToolArm, env: NodeJS.ProcessEnv = process.env): void {
  for (const prefix of SETTING_PREFIXES) delete env[`${prefix}${APP_TOOL_COMMANDS_SETTING}`];
  if (arm === "commands") Object.assign(env, COMMANDS_ARM_ENV);
}

const current = new AsyncLocalStorage<ToolArm>();

/**
 * Prepare a case's host in `arm`: the shared isolated host (`approvalHost`) reads the arm from
 * here, and the runner then serves each prepared host in its arm (`servedInArm`).
 */
export function inToolArm<T>(arm: ToolArm, work: () => T): T {
  return current.run(arm, work);
}

/** The arm the host being prepared runs in: tools unless a runner asked for commands. */
export function toolArm(): ToolArm {
  return current.getStore() ?? "tools";
}

/**
 * Why a prepared builder seat does not serve `arm`, or undefined when it does: in `commands` the
 * stand-in and no bridged app tool. A first mate and a fenced reader keep their tools and get no
 * stand-in in either arm. A tools-arm builder gains its stand-in in `servedInArm` itself, whatever
 * its module did, so only the commands arm can be ignored by a module, and is refused here rather
 * than run as tools twice.
 */
export function armMismatch(
  arm: ToolArm,
  role: "firstmate" | "builder",
  tools: readonly { name: string }[],
  fenced = false,
): string | undefined {
  const shell = tools.some((tool) => tool.name === SHELL_STAND_IN);
  const bridged = tools.filter((tool) => isBridgedAppTool(tool.name)).map((tool) => tool.name);
  const seat = fenced ? "fenced reader" : role;
  if (role === "firstmate" || fenced)
    return shell ? `A ${seat} seat in the ${arm} arm was served the shell stand-in` : undefined;
  if (arm === "tools") return undefined;
  if (!shell) return "A builder seat in the commands arm was not served the shell stand-in";
  if (bridged.length > 0)
    return `A builder seat in the commands arm was still served ${bridged.join(", ")} as tools`;
  return undefined;
}

/**
 * Each distinctive bridged tool name (`note_progress`, never `report`, which prose uses too) in
 * `text` named as its command, as the app names it to a crewmate served commands. Text the app
 * already rendered in commands words names no tool, so it passes unchanged.
 */
export function inCommandWords(text: string): string {
  let out = text;
  for (const name of DISTINCTIVE_BRIDGED_APP_TOOLS)
    out = out.replace(
      new RegExp(`(?<![A-Za-z0-9_-])(?:mcp__infinitary__)?${name}(?![A-Za-z0-9_])`, "g"),
      appTool(name as BridgedAppToolName, "commands"),
    );
  return out;
}

/**
 * A fixture's `text` as the arm its host is prepared in (`toolArm`) serves it: its `fixture` words on
 * the shell replaced by `tools` or `commands`, since both arms hand a builder the stand-in, which runs
 * no program in the tools arm and only the task commands in the commands arm. Throws when `text` no
 * longer holds `fixture`, so a reworded fixture cannot keep telling a seat it has no shell.
 */
export function shellInArm(text: string, fixture: string, words: { tools: string; commands: string }): string {
  if (!text.includes(fixture)) throw new Error(`The fixture no longer says: ${fixture}`);
  return text.replace(fixture, words[toolArm()]);
}

/** What `servedInArm` reads and rewrites of a prepared case host. */
type ArmSeat = {
  spec: { tools: readonly BoundTool[]; instructions: { base: string }; builtins?: string };
  prompt: string;
  fenced?: boolean;
  commands?: { home?: AppToolGrant["appHome"] | undefined; note?: string | undefined } | undefined;
};

/**
 * The help reads a seat's first use of its task commands may take: one per command its bridged
 * tools belong to, in the commands arm only. INF-9584's approved plan counts one extra request at a
 * command's first use as the form's own cost, so a case's request allowance carries them rather than
 * cutting a commands case short of what its tools twin could finish.
 */
export function firstUseReads(arm: ToolArm, role: "firstmate" | "builder", host: ArmSeat): number {
  if (arm === "tools" || role === "firstmate" || host.fenced) return 0;
  const commands = host.spec.tools.flatMap((tool) => {
    const owner = isBridgedAppTool(tool.name) ? appCommandForTool(tool.name) : undefined;
    return owner ? [owner.command] : [];
  });
  return new Set(commands).size;
}

/**
 * The bytes of every help a seat's task commands print: each command's own (`<command> --help`) and
 * each verb's it holds (`<command> <verb> --help`), read through the seat's served shell, in the
 * commands arm only. The tools arm reads every tool's description whole in its prompt, so the runner
 * serves help reads whole too: each request's tool-result allowance carries these bytes on top of
 * its module's (docs/account-evaluation.md, "Tools or commands").
 */
export async function commandHelpBytes(
  arm: ToolArm,
  role: "firstmate" | "builder",
  host: ArmSeat,
  served: ArmSeat,
): Promise<number> {
  if (arm === "tools" || role === "firstmate" || host.fenced) return 0;
  const shell = served.spec.tools.find((tool) => tool.name === SHELL_STAND_IN);
  if (!shell) return 0;
  const verbs = new Map<string, string[]>();
  for (const tool of host.spec.tools) {
    const owner = isBridgedAppTool(tool.name) ? appCommandForTool(tool.name) : undefined;
    if (owner) verbs.set(owner.command, [...(verbs.get(owner.command) ?? []), owner.verb]);
  }
  let bytes = 0;
  for (const [command, held] of verbs)
    for (const line of [`${command} --help`, ...held.map((verb) => `${command} ${verb} --help`)])
      bytes += Buffer.byteLength((await shell.run({ command: line })).text);
  return bytes;
}

/**
 * A builder seat as `arm` serves it, after its module added and wrapped its own tools: in the tools
 * arm it keeps every tool and gains the shell stand-in, which runs no program; in the commands arm
 * every bridged tool the seat holds, the shared host's and the module's alike, moves into the
 * stand-in, the commands note names exactly those, and the module's own words name them as commands.
 * A first mate and a fenced reader pass unchanged in both arms.
 */
export function servedInArm<H extends ArmSeat>(arm: ToolArm, role: "firstmate" | "builder", host: H): H {
  if (role === "firstmate" || host.fenced) return host;
  const held = host.spec.tools.filter((tool) => isBridgedAppTool(tool.name));
  if (held.length === 0) return host;
  // The tools arm's stand-in holds no tool, so every line it is handed answers as a shell without
  // that program would: a builder that spends requests trying git or npm spends them in both arms.
  // A seat with the client's own coding tools already has a real shell.
  if (arm === "tools") {
    if (host.spec.builtins === "coding") return host;
    return { ...host, spec: { ...host.spec, tools: [...host.spec.tools, commandShell({ appTools: [] })] } };
  }
  const kept = host.spec.tools.filter((tool) => !isBridgedAppTool(tool.name));
  const shell = commandShell({ appTools: held, ...(host.commands?.home ? { appHome: host.commands.home } : {}) });
  const note = appCommandsNote(held) ?? "";
  const rendered = (text: string) => inCommandWords(text);
  const instructions = Object.fromEntries(
    Object.entries(host.spec.instructions as Record<string, unknown>).map(([key, value]) => [
      key,
      typeof value === "string" ? rendered(value) : value,
    ]),
  ) as H["spec"]["instructions"];
  // The production note, built from every bridged tool the seat binds, gives way to the one for the
  // tools this case serves; a module that bound no shared tool has no note to replace, so it gains one.
  const old = host.commands?.note;
  instructions.base =
    old && instructions.base.includes(old)
      ? instructions.base.replace(old, note)
      : `${instructions.base}\n\n${note}`;
  return {
    ...host,
    spec: { ...host.spec, instructions, tools: [...kept, shell] },
    prompt: rendered(host.prompt),
  };
}
