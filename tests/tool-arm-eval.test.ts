import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import { evaluation as askCoversStepsEvaluation } from "../scripts/evals/askCoversSteps.ts";
import {
  caseFor,
  FIXTURES,
  evaluation as picturesEvaluation,
} from "../scripts/evals/beforeAfterPictures.ts";
import {
  commandShell,
  reachedToolsOf,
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
import { evaluation as stallRecoveryEvaluation } from "../scripts/evals/stallRecovery.ts";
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
  // Intent: the captain's choice on INF-12217's card - the tools arm gets the same stand-in shell
  // the commands arm has, so a builder trying git or npm spends its requests in both arms.
  it("serves a builder its app tools as typed tools beside the shell stand-in in the tools arm", async () => {
    const host = await hostIn("tools");
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toEqual(
        expect.arrayContaining(["note_progress", "report", "tasks", "emit_card", SHELL_STAND_IN]),
      );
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
      // One call template per served verb (INF-13056, part `call-templates`).
      const verbs = note
        .split("\n")
        .filter((line) => line.startsWith("  - `infinitary-task-axi "))
        .map((line) => line.split(" ")[4]);
      expect(verbs).toContain("report");
      expect(verbs).toContain("progress");
      expect(verbs).not.toContain("followup");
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
    expect(armMismatch("tools", "firstmate", [{ name: SHELL_STAND_IN }])).toBe(
      "A firstmate seat in the tools arm was served the shell stand-in",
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
  // telling a commands seat it had no shell while it held the stand-in; INF-10453 found the same in
  // the ask-covers-steps and stall-recovery builder briefs. Each module's every builder case, the
  // progress module's folded ones included, is prepared in both arms.
  // INF-12217's card gives the tools arm the stand-in too, so its seat is told its shell runs no
  // program.
  it("tells a commands seat its shell runs only the task commands, and a tools seat it runs none", async () => {
    const builders = <T extends { role: string }>(cases: readonly T[]) =>
      cases.filter((test) => test.role === "builder");
    const modules = [
      { evaluation: picturesEvaluation, cases: [caseFor("a0", FIXTURES[0]!, 1)] },
      { evaluation: progressEvaluation, cases: progressEvaluation.cases },
      { evaluation: splitEvaluation, cases: splitEvaluation.cases },
      { evaluation: askCoversStepsEvaluation, cases: builders(askCoversStepsEvaluation.cases) },
      { evaluation: stallRecoveryEvaluation, cases: builders(stallRecoveryEvaluation.cases) },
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
            expect(host.prompt, where).not.toMatch(/no shell/);
            expect(host.prompt, where).toContain(
              arm === "commands" ? "runs only the task commands" : "runs no program",
            );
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
      const [reached] = reachedToolsOf(answer);
      expect(reachedToolsOf(answer)).toHaveLength(1);
      expect(reached!.refusal).toBeUndefined();
      const tools = await hostIn("tools");
      try {
        const typed = tools.spec.tools.find((tool) => tool.name === "note_progress")!;
        const direct = await typed.run({ text: "Reading the failed job log" });
        expect(reached!.output?.text).toBe(direct.text);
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
      expect(reachedToolsOf(help)).toEqual([]);

      const malformed = await run("infinitary-task-axi progress --plan nope");
      expect(shellCallOf(malformed)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(malformed)!.exitCode).not.toBe(0);
      expect(reachedToolsOf(malformed)).toEqual([]);

      const other = await run("ls -la");
      expect(shellCallOf(other)).toMatchObject({ exitCode: 127, kind: "refused-line" });

      const piped = await run("infinitary-task-axi tasks | head");
      expect(shellCallOf(piped)).toMatchObject({ exitCode: 2, kind: "refused-line" });
      expect(reachedToolsOf(piped)).toEqual([]);
    });
  });

  // Intent: INF-13056's approved plan, part efficiency-ledger - the stand-in runs several plain task
  // commands joined by ; or && on one line, in order, as a real shell does, and still refuses pipes,
  // redirections, variables and other programs.
  it("runs task commands joined by ; in order, each reaching its tool", async () => {
    await withShell(async (run) => {
      const answer = await run(
        "infinitary-task-axi progress --text 'Reading the log'; infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(answer)).toMatchObject({
        exitCode: 0,
        kind: "call",
        steps: [
          { kind: "call", tool: "note_progress", params: { text: "Reading the log" } },
          { kind: "call", tool: "note_progress", params: { text: "Fixing the test" } },
        ],
      });
      expect(reachedToolsOf(answer).map((call) => call.params)).toEqual([
        { text: "Reading the log" },
        { text: "Fixing the test" },
      ]);
    });
  });

  it("runs a command after && only when the one before it succeeded, and after ; either way", async () => {
    await withShell(async (run) => {
      const stopped = await run(
        "infinitary-task-axi progress --plan nope && infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(stopped)!.steps).toHaveLength(1);
      expect(shellCallOf(stopped)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(stopped)!.exitCode).not.toBe(0);
      expect(stopped.text).toMatch(/Command exited with code [1-9]/);
      expect(reachedToolsOf(stopped)).toEqual([]);

      const went = await run(
        "infinitary-task-axi progress --plan nope ; infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(went)).toMatchObject({
        exitCode: 0,
        kind: "call",
        steps: [{ kind: "malformed" }, { kind: "call", tool: "note_progress" }],
      });

      const helped = await run(
        "infinitary-task-axi progress --help && infinitary-task-axi report --help",
      );
      expect(shellCallOf(helped)).toMatchObject({
        exitCode: 0,
        kind: "help",
        steps: [{ kind: "help" }, { kind: "help" }],
      });
      expect(helped.text).toContain("--text");
    });
  });

  it("answers another program on a line as missing and refuses a line with shell work before running any of it", async () => {
    await withShell(async (run) => {
      const missing = await run(
        "infinitary-task-axi progress --text 'Reading the log'; git status",
      );
      expect(shellCallOf(missing)).toMatchObject({
        exitCode: 127,
        kind: "call",
        steps: [{ kind: "call" }, { kind: "refused-line", exitCode: 127 }],
      });
      expect(missing.text).toContain("git: command not found");

      for (const line of [
        "infinitary-task-axi progress --text 'A'; infinitary-task-axi tasks | head",
        "infinitary-task-axi progress --text 'A' || infinitary-task-axi tasks",
        "infinitary-task-axi progress --text 'A' && infinitary-task-axi tasks > out.txt",
        'infinitary-task-axi progress --text "$TEXT"; infinitary-task-axi tasks',
        "infinitary-task-axi progress --text 'A' & infinitary-task-axi tasks",
        "infinitary-task-axi progress --text 'A' &&",
        "; infinitary-task-axi tasks",
      ]) {
        const refused = await run(line);
        expect(shellCallOf(refused), line).toEqual({ exitCode: 2, kind: "refused-line" });
        expect(reachedToolsOf(refused), line).toEqual([]);
      }
    });
  });
});

describe("the tools arm's shell stand-in", () => {
  // Intent: the captain's choice on INF-12217's card - the tools arm's stand-in runs no program, so
  // another program and a task command both answer as missing, and a pipe as a refused line.
  it("answers every program and task command as missing without running a tool", async () => {
    const host = await hostIn("tools");
    try {
      const shell = host.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
      for (const command of [
        "git status",
        "npm run check",
        "infinitary-task-axi progress --text 'Reading'",
      ]) {
        const answer = await shell.run({ command });
        expect(shellCallOf(answer), command).toEqual({ exitCode: 127, kind: "refused-line" });
        expect(answer.text, command).toContain("command not found");
      }
      const piped = await shell.run({ command: "git log | head" });
      expect(shellCallOf(piped)).toEqual({ exitCode: 2, kind: "refused-line" });
    } finally {
      await host.close();
    }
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
  // of its length, cut at the proposer module's per-request budget with nothing saying so. The
  // card command's whole help (`--help --full`) is the read that passes that budget.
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
      await commandShell({ appTools }).run({ command: "infinitary-card-axi emit --help --full" })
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
        : { name: SHELL_STAND_IN, args: { command: "infinitary-card-axi emit --help --full" } },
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

describe("a line of several task commands in a case", () => {
  let closeProvider: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await closeProvider?.();
    closeProvider = undefined;
  });

  // Intent: INF-13056's approved plan, part efficiency-ledger - a line that runs several task
  // commands is each command's app call, in order, so a case's scorer reads every one of them.
  it("records each tool a stand-in line reached as its own call", async () => {
    const api = await scriptedEndpoint((messages) =>
      messages.at(-1)!.role === "tool"
        ? undefined
        : {
            name: SHELL_STAND_IN,
            args: {
              command:
                "infinitary-task-axi progress --text 'Reading the log' && infinitary-task-axi progress --text 'Fixing the test'",
            },
          },
    );
    closeProvider = api.close;
    const opts = { ...options(scratchDir("eval-arm-line-")), arm: "commands" as const };
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...approvalEvaluation, cases: [builderCase] },
      scratch: () => scratchDir("eval-arm-line-case-"),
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
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const record = JSON.parse(readFileSync(join(opts.out, `${builderCase.id}.json`), "utf8"));
    const responses = JSON.parse(readFileSync(join(opts.out, "responses.json"), "utf8"));
    expect(
      (
        responses[builderCase.id].calls as {
          name: string;
          args: { text: string };
          result: string;
        }[]
      ).map(({ name, args, result }) => ({ name, text: args.text, result })),
    ).toEqual([
      { name: "note_progress", text: "Reading the log", result: "success" },
      { name: "note_progress", text: "Fixing the test", result: "success" },
    ]);
    expect(record.results).toHaveLength(1);
    expect(record.results[0].shell).toMatchObject({ kind: "call", exitCode: 0 });
  });
});
