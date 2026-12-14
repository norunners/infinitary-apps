import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import {
  caseFor,
  FIXTURES,
  evaluation as picturesEvaluation,
} from "../scripts/evals/beforeAfterPictures.ts";
import {
  commandShell,
  reachedToolOf,
  SHELL_STAND_IN,
  shellCallOf,
} from "../scripts/evals/commandShell.ts";
import { approvalHost } from "../scripts/evals/host.ts";
import { evaluation as proposerEvaluation } from "../scripts/evals/intakeReplayProposer2.ts";
import { evaluation as readerEvaluation } from "../scripts/evals/intakeReplayReader.ts";
import { sendTaskCases } from "../scripts/evals/intakeReplaySend.ts";
import { evaluation as progressEvaluation } from "../scripts/evals/progressCadence.ts";
import {
  type AccountModel,
  approvalEvaluation,
  boundedToolText,
  prepareHost,
  readOnlyVault,
  runEvaluation,
  SHORT_CUT_LINE,
} from "../scripts/evals/runner.ts";
import { evaluation as splitEvaluation } from "../scripts/evals/splitHomework.ts";
import {
  applyToolArm,
  armMismatch,
  armSwitch,
  inToolArm,
  servedInArm,
  type ToolArm,
} from "../scripts/evals/toolArm.ts";
import { isBridgedAppTool } from "../src/core/axi/appToolRegistry.ts";
import { appPathsFor } from "../src/core/paths.ts";
import { AccountVault } from "../src/core/pi/accountVault.ts";
import { crewmateToolsFor } from "../src/core/pi/crewmateTaskTools.ts";
import { PiAccountBackend } from "../src/core/pi/piAccountBackend.ts";
import { createPiSessionFactory } from "../src/core/pi/session.ts";
import type { SessionBinding } from "../src/core/session/session.ts";
import type { BoundTool, ToolOutput } from "../src/core/session/tools.ts";
import { disposablePiAccounts, options, scriptedEndpoint } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Intent: INF-9584's approved plan (part eval-arms) runs every crew evaluation in two arms - tools,
// as a crewmate is served today, and commands, with the switch on in the isolated host - and gives a
// seat with no shell a stand-in that runs only the task commands through the real bridge. The
// fixture is the approval evaluation's own builder and first mate cases on a disposable host.
const model = { provider: "openai-codex", id: "fixture" };
const builderCase = approvalCases.find(({ role }) => role === "builder")!;
const firstmateCase = approvalCases.find(({ role }) => role === "firstmate")!;
const COMMANDS_NOTE = "The app's tools for this task are commands in your shell";

async function hostIn(arm: ToolArm, test = builderCase) {
  const host = await inToolArm(arm, () =>
    approvalHost(test, scratchDir(`eval-arm-${arm}-`), model, []),
  );
  return servedInArm(arm, test.role, host);
}

describe("what each arm serves", () => {
  it("serves a builder its app tools as typed tools in the tools arm", async () => {
    const host = await hostIn("tools");
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toEqual(
        expect.arrayContaining(["note_progress", "report", "tasks", "emit_card"]),
      );
      expect(names).not.toContain(SHELL_STAND_IN);
      expect(host.spec.instructions.base).not.toContain(COMMANDS_NOTE);
      expect(armMismatch("tools", "builder", host.spec.tools)).toBeUndefined();
    } finally {
      await host.close();
    }
  });

  it("serves a builder the shell stand-in and no bridged tool in the commands arm", async () => {
    const host = await hostIn("commands");
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toContain(SHELL_STAND_IN);
      expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
      expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
      expect(host.spec.instructions.base).toContain("infinitary-task-axi progress");
      expect(armMismatch("commands", "builder", host.spec.tools)).toBeUndefined();
    } finally {
      await host.close();
    }
  });

  it("lists in the commands note only the verbs whose tools the case serves", async () => {
    const host = await hostIn("commands");
    try {
      const note = host.spec.instructions.base.slice(
        host.spec.instructions.base.indexOf(COMMANDS_NOTE),
      );
      const taskLine = note.split("\n").find((line) => line.includes("infinitary-task-axi"))!;
      expect(taskLine).toContain("report");
      expect(taskLine).toContain("progress");
      expect(taskLine).not.toContain("followup");
      expect(host.spec.instructions.base.split(COMMANDS_NOTE)).toHaveLength(2);
    } finally {
      await host.close();
    }
  });

  it("keeps a first mate's tools the same in both arms", async () => {
    const tools = await hostIn("tools", firstmateCase);
    const commands = await hostIn("commands", firstmateCase);
    try {
      expect(commands.spec.tools.map((tool) => tool.name)).toEqual(
        tools.spec.tools.map((tool) => tool.name),
      );
      expect(commands.spec.tools.map((tool) => tool.name)).not.toContain(SHELL_STAND_IN);
    } finally {
      await tools.close();
      await commands.close();
    }
  });

  it("refuses a builder seat whose host ignored the commands arm", () => {
    expect(
      armMismatch("commands", "builder", [{ name: "note_progress" }, { name: "report" }]),
    ).toBe("A builder seat in the commands arm was not served the shell stand-in");
    expect(armMismatch("commands", "builder", [{ name: SHELL_STAND_IN }, { name: "report" }])).toBe(
      "A builder seat in the commands arm was still served report as tools",
    );
    expect(armMismatch("tools", "builder", [{ name: SHELL_STAND_IN }])).toBe(
      "A builder seat in the tools arm was served the shell stand-in",
    );
  });

  it("serves the pictures and outside-intake modules in the run's arm, and keeps a reader typed", async () => {
    const run = { ...options(scratchDir("eval-arm-modules-")), arm: "commands" as const };
    const pictures = await prepareHost(
      picturesEvaluation,
      caseFor("a0", FIXTURES[0]!, 1),
      scratchDir("eval-arm-pictures-"),
      run,
      [],
    );
    const send = await prepareHost(
      { ...readerEvaluation, name: "intake-replay-send" },
      sendTaskCases[0]!,
      scratchDir("eval-arm-send-"),
      run,
      [],
    );
    const reader = await prepareHost(
      readerEvaluation,
      readerEvaluation.cases[0]!,
      scratchDir("eval-arm-reader-"),
      run,
      [],
    );
    try {
      for (const host of [pictures, send]) {
        const names = host.spec.tools.map((tool) => tool.name);
        expect(names).toContain(SHELL_STAND_IN);
        expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
        expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
        expect(JSON.stringify(host.spec.instructions)).not.toContain("mcp__infinitary__report");
      }
      expect(pictures.spec.instructions.base).toContain("infinitary-task-axi report");
      const readerNames = reader.spec.tools.map((tool) => tool.name);
      expect(readerNames).toEqual(expect.arrayContaining(["github_read", "report"]));
      expect(readerNames).not.toContain(SHELL_STAND_IN);
      expect(reader.spec.instructions.base).not.toContain(COMMANDS_NOTE);
    } finally {
      await pictures.close();
      await send.close();
      await reader.close();
    }
  });

  // Intent: INF-10405 - INF-9707's readers found the pictures, progress and split-homework briefs
  // telling a commands seat it had no shell while it held the stand-in. Each module's every case, the
  // progress module's folded ones included, is prepared in both arms.
  it("tells a commands seat its shell runs only the task commands, and a tools seat it has none", async () => {
    const modules = [
      { evaluation: picturesEvaluation, cases: [caseFor("a0", FIXTURES[0]!, 1)] },
      { evaluation: progressEvaluation, cases: progressEvaluation.cases },
      { evaluation: splitEvaluation, cases: splitEvaluation.cases },
    ];
    for (const arm of ["tools", "commands"] as const)
      for (const { evaluation, cases } of modules)
        for (const test of cases) {
          const host = await prepareHost(
            evaluation,
            test,
            scratchDir(`eval-arm-shell-${arm}-`),
            { ...options(scratchDir("eval-arm-shell-run-")), arm },
            [],
          );
          try {
            const where = `${evaluation.name} ${test.id} in ${arm}`;
            if (arm === "commands") {
              expect(host.prompt, where).not.toMatch(/no shell/);
              expect(host.prompt, where).toContain("runs only the task commands");
            } else expect(host.prompt, where).toMatch(/no shell/);
          } finally {
            await host.close();
          }
        }
  });

  it("records the arm on the run sheet, so an approval names one arm", async () => {
    const deps = {
      module: approvalEvaluation,
      factory: async () => {
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-arm-case-"),
    };
    const tools = await runEvaluation(options(scratchDir("eval-arm-tools-")), deps);
    const commands = await runEvaluation(
      { ...options(scratchDir("eval-arm-commands-")), arm: "commands" },
      deps,
    );
    expect(tools.sheet.arm).toBe("tools");
    expect(commands.sheet.arm).toBe("commands");
    expect(commands.sheetHash).not.toBe(tools.sheetHash);
    // The plan counts one extra request at a command's first use as the command form's own cost
    // (INF-9584, part eval-gate): the builder case's tools belong to two task commands, so its
    // allowance carries two more requests than its tools twin, one help read each.
    const builder = (sheet: typeof tools.sheet) =>
      sheet.cases.find((row) => row.role === "builder")!;
    expect(builder(commands.sheet).firstUseReads).toBe(2);
    expect(builder(commands.sheet).calls).toBe(builder(tools.sheet).calls + 2);
    expect(builder(tools.sheet).firstUseReads).toBeUndefined();
    const firstmate = commands.sheet.cases.find((row) => row.role === "firstmate")!;
    expect(firstmate.firstUseReads).toBeUndefined();
  });

  it("puts the attempt driver's arm on the environment the switch reads", () => {
    const env: NodeJS.ProcessEnv = { FM3000_APP_TOOL_COMMANDS: "all" };
    applyToolArm("tools", env);
    expect(env).toEqual({});
    applyToolArm("commands", env);
    expect(env).toEqual({ INFINITARY_APP_TOOL_COMMANDS: "all" });
    expect(armSwitch("commands")("claude")).toBe(true);
    expect(armSwitch("commands")("pi")).toBe(true);
    expect(armSwitch("tools")("claude")).toBe(false);
  });
});

describe("the shell stand-in", () => {
  async function withShell(work: (run: (command: string) => Promise<ToolOutput>) => Promise<void>) {
    const host = await hostIn("commands");
    try {
      const shell = host.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
      await work((command) => shell.run({ command }));
    } finally {
      await host.close();
    }
  }

  it("runs a task command through the bridge to the tool the tools arm serves", async () => {
    await withShell(async (run) => {
      const answer = await run("infinitary-task-axi progress --text 'Reading the failed job log'");
      expect(shellCallOf(answer)).toMatchObject({
        exitCode: 0,
        kind: "call",
        command: "infinitary-task-axi",
        verb: "progress",
        tool: "note_progress",
        params: { text: "Reading the failed job log" },
      });
      const reached = reachedToolOf(answer)!;
      expect(reached.refusal).toBeUndefined();
      const tools = await hostIn("tools");
      try {
        const typed = tools.spec.tools.find((tool) => tool.name === "note_progress")!;
        const direct = await typed.run({ text: "Reading the failed job log" });
        expect(reached.output?.text).toBe(direct.text);
      } finally {
        await tools.close();
      }
    });
  });

  it("keeps each call's exit code and the evaluation's own when a message runs two at once", async () => {
    // Both calls wait on one gate, so the refusal's exit code is set while the other call runs.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const appTools = crewmateToolsFor("commands")
      .filter((tool) => tool.name === "note_progress" || tool.name === "report")
      .map(
        (tool): BoundTool => ({
          name: tool.name,
          label: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          run: async () => {
            await gate;
            if (tool.name === "report") throw new Error("Report refused: nothing was verified.");
            return { text: "Noted on your task's timeline." };
          },
        }),
      );
    const shell = commandShell({ appTools });
    const before = process.exitCode;
    const refused = shell.run({ command: "infinitary-task-axi report --text 'Done'" });
    const noted = shell.run({ command: "infinitary-task-axi progress --text 'Reading the log'" });
    open();
    expect(shellCallOf(await refused)).toMatchObject({ kind: "call", exitCode: 1 });
    expect(shellCallOf(await noted)).toMatchObject({ kind: "call", exitCode: 0 });
    expect(process.exitCode).toBe(before);
  });

  it("answers a help read, a malformed call, another program and a pipe without running a tool", async () => {
    await withShell(async (run) => {
      const help = await run("infinitary-task-axi progress --help");
      expect(shellCallOf(help)).toMatchObject({ exitCode: 0, kind: "help" });
      expect(help.text).toContain("--text");
      expect(reachedToolOf(help)).toBeUndefined();

      const malformed = await run("infinitary-task-axi progress --plan nope");
      expect(shellCallOf(malformed)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(malformed)!.exitCode).not.toBe(0);
      expect(reachedToolOf(malformed)).toBeUndefined();

      const other = await run("ls -la");
      expect(shellCallOf(other)).toMatchObject({ exitCode: 127, kind: "refused-line" });

      const piped = await run("infinitary-task-axi tasks | head");
      expect(shellCallOf(piped)).toMatchObject({ exitCode: 2, kind: "refused-line" });
      expect(reachedToolOf(piped)).toBeUndefined();
    });
  });
});

describe("a help read in the commands arm", () => {
  let closeProvider: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await closeProvider?.();
    closeProvider = undefined;
    vi.unstubAllEnvs();
  });

  // Intent: INF-10405 - the tools arm reads every tool's description whole, so a commands case's
  // help read is served whole too; INF-9707's run served the card command's help at about a quarter
  // of its length, cut at the proposer module's per-request budget with nothing saying so.
  const budget = proposerEvaluation.toolResultBytes;
  it("ends a help read cut to a smaller budget on a line saying how much of it was shown", async () => {
    const appTools = crewmateToolsFor("commands")
      .filter((tool) => tool.name === "emit_card")
      .map(
        (tool): BoundTool => ({
          name: tool.name,
          label: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          run: async () => {
            throw new Error("A help read runs no tool");
          },
        }),
      );
    const help = (
      await commandShell({ appTools }).run({ command: "infinitary-card-axi emit --help" })
    ).text;
    const cut = boundedToolText(help, budget);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(budget);
    const line =
      /\n\[The evaluation cut this answer at its per-request limit: (\d+) of (\d+) bytes shown\.\]$/.exec(
        cut,
      );
    expect(line).not.toBeNull();
    const shown = cut.slice(0, line!.index);
    expect(help.startsWith(shown)).toBe(true);
    expect(Number(line![1])).toBe(Buffer.byteLength(shown));
    expect(Number(line![2])).toBe(Buffer.byteLength(help));
    // A budget too small for that line still says the answer was cut, within the budget.
    expect(boundedToolText(help, 20).endsWith(SHORT_CUT_LINE)).toBe(true);
  });
  // Formal verification, a bounded check of docs/account-evaluation.md's rule for a tool's answer:
  // it never passes its request's bytes, it arrives unchanged when it fits, and a cut one keeps the
  // start of its text and says it was cut wherever the budget holds the short line.
  it("serves no answer past its budget, whole when it fits and marked when cut, up to 400 bytes", () => {
    const texts = [
      "",
      "infinitary-task-axi progress --text 'Reading the failed run'",
      "Groß café, naïve façade: two-byte letters in a line of help.",
      "日本語のヘルプ: three-byte characters in every place.",
      "🙂 four-byte 🧭 characters 🚀 between words 🛠️",
      "x".repeat(300),
    ];
    const whole = /\n\[The evaluation cut this answer at [^\]]*: (\d+) of (\d+) bytes shown\.\]$/;
    for (const text of texts)
      for (let bytes = 0; bytes <= 400; bytes++) {
        const out = boundedToolText(text, bytes);
        const at = `${JSON.stringify(text.slice(0, 12))} at ${bytes} bytes`;
        expect(Buffer.byteLength(out), at).toBeLessThanOrEqual(bytes);
        if (Buffer.byteLength(text) <= bytes) {
          expect(out, at).toBe(text);
          continue;
        }
        const line = whole.exec(out);
        const short = out.endsWith(SHORT_CUT_LINE);
        if (bytes >= Buffer.byteLength(SHORT_CUT_LINE))
          expect(line !== null || short, at).toBe(true);
        const kept = line
          ? out.slice(0, line.index)
          : short
            ? out.slice(0, -SHORT_CUT_LINE.length)
            : out;
        expect(text.startsWith(kept), at).toBe(true);
        if (line)
          expect([Number(line[1]), Number(line[2])], at).toEqual([
            Buffer.byteLength(kept),
            Buffer.byteLength(text),
          ]);
      }
  });
  it("serves the card command's help whole past the module's per-request budget", async () => {
    const api = await scriptedEndpoint((messages) =>
      messages.at(-1)!.role === "tool"
        ? undefined
        : { name: SHELL_STAND_IN, args: { command: "infinitary-card-axi emit --help" } },
    );
    closeProvider = api.close;
    const opts = { ...options(scratchDir("eval-arm-help-")), arm: "commands" as const };
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...approvalEvaluation, toolResultBytes: budget, cases: [builderCase] },
      scratch: () => scratchDir("eval-arm-help-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: {
          backend: "pi",
          accountId: role.accountId,
          runtime: await vault.runtimeFor(role.accountId),
        } as SessionBinding,
      }),
    };
    const dry = await runEvaluation(opts, deps);
    expect(dry.sheet.cases[0]!.helpBytes).toBeGreaterThan(budget);
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const record = JSON.parse(readFileSync(join(opts.out, `${builderCase.id}.json`), "utf8"));
    const [help] = record.results as {
      text: string;
      servedText: string;
      shell: { kind: string };
    }[];
    expect(help!.shell.kind).toBe("help");
    expect(Buffer.byteLength(help!.text)).toBeGreaterThan(budget);
    expect(help!.servedText).toBe(help!.text);
  });
});
