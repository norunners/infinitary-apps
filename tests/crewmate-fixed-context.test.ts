import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { appToolAxi, type BridgeToolSpec, type JsonSchema } from "../src/core/axi/appToolCommands";
import {
  APP_TOOL_COMMANDS,
  appCommandForTool,
  CARD_AXI_COMMAND,
  CHANGE_AXI_COMMAND,
  FORGE_AXI_COMMAND,
  TASK_AXI_COMMAND,
} from "../src/core/axi/appToolRegistry";
import { runTaskAxiCli } from "../src/core/axi/cli";
import { claudeToolServer } from "../src/core/claude/claudeTaskTools";
import { renderRigorSection } from "../src/core/orchestrator/intentBrief";
import { SAVED_STORY_RULE } from "../src/core/pi/cardTool";
import { CREWMATE_TOOLS } from "../src/core/pi/crewmateTaskTools";
import { OLLAMA_MIN_CONTEXT } from "../src/core/pi/ollamaProfile";
import { LOCAL_CONTEXT_RESERVE, localInputFits } from "../src/core/pi/ollamaStream";
import {
  buildCrewmateSystemPrompt,
  type CrewmateBackend,
  type CrewmateComputers,
  type CrewmateLanguage,
  type CrewmateProcedureFacts,
} from "../src/core/pi/piResources";
import { piToolsOf } from "../src/core/pi/toolSpec";
import { CLAUDE_TOOL_DESCRIPTION_CAP } from "../src/core/prompts/cardContract";
import {
  type SelfSourceFacts,
  sourceContext,
  sourceIdentity,
} from "../src/core/selfSource/resolve";
import { bindTools } from "../src/core/session/tools";
import {
  appToolCommandLines,
  NON_BRIDGED_CREWMATE_TOOLS,
  renderCommandHelp,
  servedCommandHelp,
} from "./helpers/appToolCommandHelp";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";
import {
  CREWMATE_BUDGET,
  fixedTokens as countFixed,
  overLine,
  roomAtHardLine,
} from "./helpers/promptBudget";
import { intentsWithoutSentence, type ProtectedIntent } from "./helpers/protectedSentences";

/**
 * The fixed part of every crewmate request: the served prompt (including the
 * per-task notes built with realistic facts, INF-9559 piece F) and the tool
 * list, counted the way the first mate's gauge counts (`fixedTokens` in
 * tests/firstmate-fixed-context.test.ts, characters / 4). Nothing measured
 * this side (INF-411 P3, INF-416 piece J). The client's own coding tools are
 * not the app's text.
 *
 * A rule the trim took out of one text is still said in the text the ledger
 * names. A description that would meet the Claude cap fails by name and
 * headroom, not by a bare length.
 */

const RUNTIMES: (CrewmateBackend | undefined)[] = [undefined, "pi", "claude"];

/** Kind of work, as the dispatch already knows it. Absent is the full prompt. */
const KINDS: (CrewmateProcedureFacts | undefined)[] = [
  undefined,
  { delivery: "direct-pr", rigor: "standard" },
  { delivery: "direct-pr", rigor: "reviewed" },
  { delivery: "direct-pr", rigor: "quick" },
  { delivery: "local-only", rigor: "standard" },
  { delivery: "local-only", rigor: "reviewed" },
  { delivery: "local-only", rigor: "quick" },
  { delivery: "none", rigor: "none" },
];

const tools = piToolsOf(bindTools(CREWMATE_TOOLS, crewmateToolDelegate()));
const readerTools = piToolsOf(bindTools(NON_BRIDGED_CREWMATE_TOOLS, crewmateToolDelegate()));
const commandHelp = servedCommandHelp();

function fixedTokens(systemPrompt: string): number {
  return countFixed({ systemPrompt, tools, commandHelp });
}

function label(
  runtime: CrewmateBackend | undefined,
  kind: CrewmateProcedureFacts | undefined,
): string {
  return `${runtime ?? "unplaced"} ${kind ? `${kind.delivery}/${kind.rigor}` : "unknown"}`;
}

/** Realistic per-task facts for the crewmate notes counted in every reading (INF-9559 piece F). */
const TASK_EVIDENCE_DIR =
  "/Users/person/Library/Application Support/infinitary/work/tasks/12345678/evidence";
const TASK_TEMP_DIR =
  "/Users/person/Library/Application Support/infinitary/work/tasks/12345678/temp";
const TASK_CARD_BODIES_DIR =
  "/Users/person/Library/Application Support/infinitary/work/tasks/12345678/card-bodies";
const TASK_TIME_ZONE = "America/Los_Angeles (UTC-08:00)";
const TASK_LANGUAGE: CrewmateLanguage = { name: "English (en)" };
const TASK_COMPUTERS: CrewmateComputers = {
  here: "Work Mac",
  workers: [{ name: "Work Mac" }],
  files: true,
};
const TASK_SOURCE: SelfSourceFacts = {
  computer: "work-mac.local",
  version: "0.8.15-alpha.1",
  commit: "0123456789abcdef0123456789abcdef01234567",
  mutable: false,
  root: "/Applications/Infinitary.app/Contents/Resources/self-source",
  index: "/Applications/Infinitary.app/Contents/Resources/self-source/self-map.json",
  availability: "available",
};

function promptFor(
  runtime: CrewmateBackend | undefined,
  kind: CrewmateProcedureFacts | undefined,
): string {
  return `${buildCrewmateSystemPrompt(
    runtime,
    TASK_EVIDENCE_DIR,
    TASK_CARD_BODIES_DIR,
    TASK_TIME_ZONE,
    true,
    kind,
    TASK_TEMP_DIR,
    TASK_COMPUTERS,
    true,
    true,
    undefined,
    "use",
    true,
    TASK_LANGUAGE,
  )}\n${sourceContext(TASK_SOURCE, sourceIdentity(TASK_SOURCE))}`;
}

type Schema = { description?: string; properties?: Record<string, Schema> };

/** Top-level parameter descriptions, the ones a Claude client serves. */
function parameterDescriptions(): { tool: string; parameter: string; description: string }[] {
  const found: { tool: string; parameter: string; description: string }[] = [];
  for (const tool of CREWMATE_TOOLS) {
    const properties = (tool.parameters as Schema).properties ?? {};
    for (const [parameter, schema] of Object.entries(properties)) {
      if (schema.description)
        found.push({ tool: tool.name, parameter, description: schema.description });
    }
  }
  return found;
}

/** Standing text a crewmate is served before the first word of the task. */
function standingText(): string {
  const prompts = RUNTIMES.flatMap((runtime) => KINDS.map((kind) => promptFor(runtime, kind)));
  const descriptions = CREWMATE_TOOLS.map((tool) => tool.description);
  const parameters = parameterDescriptions().map((item) => item.description);
  const briefs = (["quick", "standard", "reviewed"] as const).map((tier) =>
    renderRigorSection(tier),
  );
  return [...prompts, ...descriptions, ...parameters, ...briefs].join("\n");
}

const SIGNED_IN_RULE = "the captain signs in, never you";

type Home = "prompt" | { command: string; verb: string; flag?: string };

type DecodedVerbHelp = {
  description?: string;
  required?: { flag: string; description?: string }[];
  optional?: { flag: string; description?: string }[];
};

const verbHelpCache = new Map<string, DecodedVerbHelp>();

/** A verb's whole help (`--help --full`), the home that carries every word of its tool's text. */
async function loadVerbHelp(command: string, verb: string): Promise<DecodedVerbHelp> {
  const key = `${command}:${verb}`;
  const cached = verbHelpCache.get(key);
  if (cached) return cached;
  const specs: BridgeToolSpec[] = CREWMATE_TOOLS.filter(
    (tool) => appCommandForTool(tool.name)?.command === command,
  ).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters as unknown as JsonSchema,
  }));
  const savedExitCode = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(
      appToolAxi(command, specs, "0.0.0-test", async () => {
        throw new Error("command help must not connect to the task channel");
      }),
      [verb, "--help", "--full"],
      {
        write: (chunk) => {
          stdout += chunk;
        },
      },
    );
    const exitCode = Number(process.exitCode ?? 0);
    if (exitCode !== 0) {
      throw new Error(`${command} ${verb} --help --full exited with code ${exitCode}`);
    }
  } finally {
    process.exitCode = savedExitCode;
  }
  const decoded = decode(stdout) as DecodedVerbHelp;
  verbHelpCache.set(key, decoded);
  return decoded;
}

/**
 * The ledger (docs/orchestrator-contract.md, "The fixed-context budget"): a
 * rule a trim took out of the delivery or testing guidance, and the served text that
 * still says it. INF-1874 paid for the main-fails-too exception this way.
 */
const LEDGER: { rule: string; home: Home; says: string }[] = [
  {
    rule: "counts in the delivery guidance are the crew's judgment, never a host allowance",
    home: { command: CHANGE_AXI_COMMAND, verb: "check" },
    says: "Judge readiness, flakes, settlement and when to stop from your delivery guidance, not a host count.",
  },
  {
    rule: "no unrelated failure is fixed on the side",
    home: "prompt",
    says: "Do no unrelated work on the side.",
  },
  {
    rule: "another model for the same work is the first mate's to arrange, and the card stays up through the switch",
    home: "prompt",
    says: "When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate, naming the card's id, and leave the card up: a model switch keeps the task's cards and the captain's unsent picks.",
  },
  {
    rule: "a fresh try after a rejected result is the first mate's to arrange, never the crewmate's own switch",
    home: "prompt",
    says: "For merging, discarding, a fresh try after they reject the result or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.",
  },
  {
    rule: "a blocker names the decision or access only the captain can give",
    home: "prompt",
    says: "report a sign-in or access only the captain can give as a blocker",
  },
  // INF-1876 trimmed the delivery judgment to what only it says: these two
  // rules it dropped are in the help of the commands whose use they govern.
  {
    // INF-2796: it is listed on the story's afterMerge, and the merge files it.
    rule: "work that needs this merge first is an after-merge step on the story, not a filing",
    home: { command: TASK_AXI_COMMAND, verb: "followup" },
    says: "Work needing your merge first goes in your story's afterMerge instead.",
  },
  {
    rule: "no intermediate card of the crewmate's merges the pull request; only a merge card can",
    home: { command: CARD_AXI_COMMAND, verb: "emit" },
    says: "No merge or settle effects on intermediate questions; reuse an open merge card's id.",
  },
  // INF-2424 trimmed the testing guidance's repair and edited-test rules to
  // fit this budget: the pin rule both repeated is said once, by the owner word.
  {
    rule: "a re-typed or edited test derives each pin from its source",
    home: "prompt",
    says: "derive the pin from its source instead of typing it.",
  },
];

async function textOf(
  home: Home,
  runtime: CrewmateBackend | undefined,
  kind: CrewmateProcedureFacts | undefined,
): Promise<string> {
  if (home === "prompt") return promptFor(runtime, kind);
  const decoded = await loadVerbHelp(home.command, home.verb);
  if (home.flag)
    return (
      [...(decoded.required ?? []), ...(decoded.optional ?? [])].find(
        (row) => row.flag === home.flag,
      )?.description ?? ""
    );
  return decoded.description ?? "";
}

/**
 * The protected sentences (docs/testing.md, "The protected sentences"): the
 * served words that decide consent, what reaches the captain, merges, tests,
 * private data and deleted files. Changing or removing an entry, or the
 * served words it names, waits for the captain's approval.
 */
const PROTECTED: { intent: ProtectedIntent; rule: string; home: Home; says: string }[] = [
  {
    intent: "consent",
    rule: "a check uses a named sign-in only through what holds it",
    home: "prompt",
    says: "Use the named sign-in through the app or program that holds it.",
  },
  {
    intent: "consent",
    rule: "sensitive or costly validation asks the captain first",
    home: "prompt",
    says: "Before anything sensitive or costly - the captain's sign-ins or accounts, plan allowance or money, real data or production, keychain or signing access, credential access, or anything others can see - ask for consent on a card unless a served captain-origin direction's words or the served Already allowed list cover it.",
  },
  {
    intent: "consent",
    rule: "Keychain and signing commands against real material ask first",
    home: "prompt",
    says: "Keychain and signing access is sensitive: before running security, codesign or any other Keychain command against the person's real keychains or a project's own signing material, ask for consent on a card under the validation resource rule.",
  },
  {
    intent: "consent",
    rule: "the captain's own words naming an effect, never a goal standing in, cover its steps, and the sensitive ones still ask (INF-9858)",
    home: "prompt",
    says: "The captain's own words naming an effect, never a goal standing in for them, are their yes to every step that effect needs, including steps the project's own instructions say to ask them before: ask again only for what goes beyond it, and for keychain or signing access, payments, writes outside the project and browser handoffs, which keep their consent rules.",
  },
  {
    intent: "consent",
    rule: "the captain signs in, and a crewmate looks for no other way in",
    home: "prompt",
    says: "if a tool or a push answers that the app is not signed in, report that as a blocker and stop - the captain signs in, never you, and never look for another way in.",
  },
  {
    intent: "consent",
    rule: "a kept write goes without the captain's click only on a yes still standing whose words cover it",
    home: { command: FORGE_AXI_COMMAND, verb: "write", flag: "--allowance" },
    says: "Only for a write your task would keep, on your own project or through the github.com sign-in: a yes still standing whose words cover it - a heard direction's d: id, an Already allowed card, or standing.",
  },
  {
    intent: "what reaches the captain",
    rule: "a card only for a captain decision or a fact the captain needs",
    home: "prompt",
    says: "A card is only allowed when: 1. work cannot move forward without a captain decision, or 2. the captain cannot move forward without seeing that fact.",
  },
  {
    intent: "what reaches the captain",
    rule: "the captain is left only what the fleet cannot do",
    home: "prompt",
    says: "Whatever reaches the captain - a question, option or step - leaves them only what the fleet cannot do: choose what they want, give consent the app holds for their click, sign in, enter a password, approval or signing material, or reach a device the fleet cannot.",
  },
  {
    intent: "merges",
    rule: "a crewmate never merges or pushes to a default branch from its shell",
    home: "prompt",
    says: "Never merge a pull request or push to a default branch from your shell, even when your goal names that merge: a merge goes only through your merge card",
  },
  {
    intent: "merges",
    rule: "approval, saved answers and passing checks never grant a merge",
    home: "prompt",
    says: "Implementation approval, plan closure, saved answers and passing validation never grant merge permission.",
  },
  {
    intent: "tests",
    rule: "a newly added test has no failing baseline on main (INF-12216 part 3)",
    home: { command: CHANGE_AXI_COMMAND, verb: "check", flag: "--diagnosis" },
    says: "For baseline-blocked, show the same failure on untouched main and name its separate owner; for a test, show that same test failing there. A test your change adds has no baseline: own-regression.",
  },
  {
    intent: "tests",
    rule: "a deferred test without an owner is not filed as a main-line failure",
    home: { command: TASK_AXI_COMMAND, verb: "followup" },
    says: "Also file deferred coverage when a test your change adds needs unbuilt work and no task owns it; this is not a main-line test failure.",
  },
  {
    intent: "tests",
    rule: "a failing test is diagnosed before its expectation changes",
    home: "prompt",
    says: "A failing test is a bug report first: diagnose the cause before touching its expectation.",
  },
  {
    intent: "tests",
    rule: "deleting a test that was there before the change asks the captain",
    home: "prompt",
    says: "deleting a test that was there before your change still asks for the captain's approval.",
  },
  {
    intent: "tests",
    rule: "a test the change edits is never called a flake",
    home: "prompt",
    says: "A test whose own code your change adds or edits is never a suspected flake: your change owns its failure.",
  },
  {
    intent: "private data",
    rule: "secrets stay off command lines and out of output",
    home: "prompt",
    says: "Keep secrets off command lines and out of printed output.",
  },
  {
    intent: "private data",
    rule: "published text names no computer, host, user, account or key",
    home: "prompt",
    says: "Leave out computer, host, user and account names and which key or sign-in reaches what.",
  },
  {
    intent: "deleted files",
    rule: "bringing a branch up to date never undoes newer work",
    home: "prompt",
    says: "never git reset --soft onto it, which undoes newer work.",
  },
  {
    intent: "deleted files",
    rule: "discarding unmerged work is confirmed only when the card says what is lost",
    home: { command: CARD_AXI_COMMAND, verb: "emit" },
    says: "settle discard drops the worktree unmerged; confirm true only when the body already says there are unmerged commits or uncommitted edits",
  },
];

describe("the crewmate's fixed context (INF-416 piece J)", () => {
  it("stays under its hard line for each runtime and kind of work", () => {
    // INF-2286: keep the assembled context readings in the run's evidence,
    // including the Careful case that outgrew the unchanged budget. INF-2930:
    // it fails only past the hard line; the prompt-budget check on main holds
    // the budget and files the trim.
    const rows = RUNTIMES.flatMap((runtime) =>
      KINDS.map((kind) => ({
        label: label(runtime, kind),
        tokens: fixedTokens(promptFor(runtime, kind)),
      })),
    );
    expect(overLine("Crewmate", CREWMATE_BUDGET, rows)).toEqual([]);
  });

  it("counts the bridged command lines and stays under budget in command mode (INF-9584 part 4)", () => {
    const lines = appToolCommandLines();
    expect(lines).toHaveLength(APP_TOOL_COMMANDS.length);
    const block = lines.join("\n");
    for (const def of APP_TOOL_COMMANDS) {
      expect(block).toContain(def.command);
    }
    const lineTokens = Math.ceil(block.length / 4);
    expect(lineTokens).toBeGreaterThan(0);
    expect(lineTokens).toBeLessThan(600);

    const rows = RUNTIMES.flatMap((runtime) =>
      KINDS.map((kind) => {
        const systemPrompt = `${promptFor(runtime, kind)}\n${block}`;
        const tokens = Math.ceil((systemPrompt.length + JSON.stringify(readerTools).length) / 4);
        return { label: label(runtime, kind), tokens };
      }),
    );
    const over = rows.filter((row) => row.tokens > CREWMATE_BUDGET);
    expect(over).toEqual([]);
  });

  it("counts each bridged command's help and keeps it bounded in the local window (INF-9584 part 4)", async () => {
    const linesBlock = appToolCommandLines().join("\n");
    const worstCommandPrompt = `${promptFor("claude", { delivery: "direct-pr", rigor: "reviewed" })}\n${linesBlock}`;
    const readings: { command: string; tokens: number; verbs: number }[] = [];

    for (const def of APP_TOOL_COMMANDS) {
      const rendered = await renderCommandHelp(def.command);
      expect(rendered.verbs).toHaveLength(def.verbs.length);
      expect(rendered.tokens, def.command).toBeGreaterThan(0);
      for (const verb of rendered.verbs) {
        expect(verb.tokens, `${def.command} ${verb.verb}`).toBeGreaterThan(0);
      }
      // Command-mode fixed context plus any one command's full help fits in
      // the smallest local window alongside its answer reserve.
      expect(
        localInputFits(
          {
            systemPrompt: worstCommandPrompt,
            tools: readerTools,
            messages: [{ role: "user", content: "x".repeat(rendered.totalChars), timestamp: 0 }],
          },
          OLLAMA_MIN_CONTEXT,
        ),
        `${def.command} help (${rendered.tokens} tokens)`,
      ).toBe(true);
      readings.push({
        command: def.command,
        tokens: rendered.tokens,
        verbs: rendered.verbs.length,
      });
    }
    expect(readings).toHaveLength(APP_TOOL_COMMANDS.length);
  });

  it("includes every per-task note in the counted prompt (INF-9559 piece F)", () => {
    const prompt = promptFor("claude", { delivery: "direct-pr", rigor: "standard" });
    for (const note of [
      `Your evidence folder is ${TASK_EVIDENCE_DIR}`,
      `Your temporary folder is ${TASK_TEMP_DIR}`,
      `Your card body folder is ${TASK_CARD_BODIES_DIR}`,
      `The captain's local time zone is ${TASK_TIME_ZONE}.`,
      `The captain's language is ${TASK_LANGUAGE.name}.`,
      "The captain's computers:",
      "This task has its own browser:",
      "Integrations reach places outside your projects",
      "infinitary-load-axi",
      "infinitary-stops-axi",
      "infinitary-secrets-axi",
      "<infinitary_source>",
    ]) {
      expect(prompt, note).toContain(note);
    }
  });

  it("names each tool's headroom when a description would meet the Claude cap", () => {
    const over = CREWMATE_TOOLS.map((tool) => {
      const headroom = CLAUDE_TOOL_DESCRIPTION_CAP - tool.description.length;
      return { name: tool.name, headroom, length: tool.description.length };
    }).filter((row) => row.headroom <= 0);
    expect(
      over.map(
        (row) =>
          `${row.name} has ${row.headroom} characters of headroom under the ${CLAUDE_TOOL_DESCRIPTION_CAP} cap (${row.length} characters)`,
      ),
    ).toEqual([]);
  });

  it("says the saved-story rule once, on emit_card's presentation field", () => {
    const presentation = parameterDescriptions().filter((item) =>
      item.description.includes("The saved-story rule, said once"),
    );
    expect(presentation).toEqual([
      { tool: "emit_card", parameter: "presentation", description: SAVED_STORY_RULE },
    ]);
    const standing = standingText();
    expect(standing.split("The saved-story rule, said once").length - 1).toBe(1);
    for (const gone of [
      "uses the saved story from prepare_change",
      "prepare_change first, then pass its presentation",
      "a saved story on future github.com",
      "Omit with presentation",
      "With presentation, supply the saved story title",
    ]) {
      expect(standing, gone).not.toContain(gone);
    }
  });

  it("says the signed-in rule once, in the prompt", () => {
    for (const runtime of RUNTIMES) {
      for (const kind of KINDS) {
        const prompt = promptFor(runtime, kind);
        expect(prompt.split(SIGNED_IN_RULE).length - 1, label(runtime, kind)).toBe(1);
      }
    }
    const toolsText = [
      ...CREWMATE_TOOLS.map((tool) => tool.description),
      ...parameterDescriptions().map((item) => item.description),
    ].join("\n");
    expect(toolsText).not.toContain(SIGNED_IN_RULE);
    expect(toolsText).not.toContain("If it answers that the app is not signed in");
    expect(toolsText).not.toContain("If not signed in, report a blocker");
  });

  it("says the rebase and conventional-name rules in the prompt, not on open_change (INF-733)", () => {
    for (const runtime of RUNTIMES) {
      for (const kind of KINDS) {
        const prompt = promptFor(runtime, kind);
        expect(prompt, label(runtime, kind)).toContain("never git reset --soft onto it");
        expect(prompt, label(runtime, kind)).toContain(
          "Use feat, fix, chore, test, refactor, docs or perf",
        );
      }
    }
    const openChange = CREWMATE_TOOLS.find((tool) => tool.name === "open_change");
    expect(openChange?.description).not.toContain("git reset --soft");
    expect(openChange?.description).not.toContain("feat, fix, chore");
  });

  it("says when to start a program once, on start_program (INF-7694 piece 1)", () => {
    // The captain's question on INF-7694: a crewmate whose goal needs a few distinct parts of
    // homework should start a program on its own. Only the tool served where programs run says it.
    const rule = "When your goal needs a few parts of work that need nothing from each other";
    const startProgram = CREWMATE_TOOLS.find((tool) => tool.name === "start_program");
    expect(startProgram?.description).toContain(rule);
    expect(startProgram?.description).toContain(
      "Unless your brief asks for a program, one part, or parts that each build on the last, stay in your own task.",
    );
    expect(standingText().split(rule).length - 1).toBe(1);
  });

  it("serves the check_change judgment rule once to Pi and Claude", async () => {
    const rule = LEDGER.find(
      ({ home }) =>
        home !== "prompt" && home.command === CHANGE_AXI_COMMAND && home.verb === "check",
    );
    if (!rule) throw new Error("Missing check_change judgment rule in the ledger");
    const pi = tools.find(({ name }) => name === "check_change");
    const server = claudeToolServer(bindTools(CREWMATE_TOOLS, crewmateToolDelegate()));
    const client = new Client({ name: "fixed-context-test", version: "0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.instance.connect(serverTransport);
      await client.connect(clientTransport);
      const listing = await client.listTools();
      const claude = listing.tools.find(({ name }) => name === "check_change");
      expect(pi?.description.split(rule.says).length, "Pi").toBe(2);
      expect(claude?.description?.split(rule.says).length, "Claude MCP").toBe(2);
    } finally {
      await client.close();
      await server.instance.close();
    }
  });

  it("leaves the smallest local window room for the conversation it promises", () => {
    // INF-2286: unknown care is Default, not the largest prompt. Exercise
    // the real pre-send guard for every row, including direct-pr/Careful.
    for (const runtime of RUNTIMES) {
      for (const kind of KINDS) {
        const systemPrompt = promptFor(runtime, kind);
        const fits = (tokens: number) =>
          localInputFits(
            {
              systemPrompt,
              tools,
              messages: [{ role: "user", content: "x".repeat(tokens * 4), timestamp: 0 }],
            },
            OLLAMA_MIN_CONTEXT,
          );
        // INF-2930: a prompt up to the hard line still leaves the
        // conversation the room that line leaves, less than the promised one
        // while an overrun waits for its trim.
        expect(fits(roomAtHardLine(CREWMATE_BUDGET)), label(runtime, kind)).toBe(true);
        const room = OLLAMA_MIN_CONTEXT - LOCAL_CONTEXT_RESERVE - fixedTokens(systemPrompt);
        expect(fits(room), label(runtime, kind)).toBe(true);
        expect(fits(room + 1), label(runtime, kind)).toBe(false);
      }
    }
  });

  it("says each rule the trim took out of the delivery guidance in the home the ledger names", async () => {
    for (const runtime of RUNTIMES) {
      for (const kind of KINDS) {
        const missing: string[] = [];
        for (const { home, rule, says } of LEDGER) {
          if (!(await textOf(home, runtime, kind)).includes(says)) missing.push(rule);
        }
        expect(missing, `a rule the crewmate (${label(runtime, kind)}) is no longer told`).toEqual(
          [],
        );
      }
    }
  });
});

describe("the crewmate's protected sentences (INF-6559 part 4)", () => {
  it("serves each one word for word in the home it names, for each runtime and kind of work", async () => {
    for (const runtime of RUNTIMES) {
      for (const kind of KINDS) {
        const missing: string[] = [];
        for (const { home, intent, rule, says } of PROTECTED) {
          if (!(await textOf(home, runtime, kind)).includes(says)) {
            missing.push(`${intent}: ${rule}`);
          }
        }
        expect(
          missing,
          `a protected sentence the crewmate (${label(runtime, kind)}) is no longer told`,
        ).toEqual([]);
      }
    }
  });

  // INF-12216 part 3: only branch-delivery prompts carry the repair and handoff procedure.
  it.each(["direct-pr", "queue-pr"] as const)(
    "protects the new-test handoff for %s",
    (delivery) => {
      const prompt = promptFor("pi", { delivery, rigor: "standard" });
      expect(prompt).toContain(
        "Make it pass for the work you owe. If it tests work outside your change that is not built yet, take it out of your change and hand the test to the task that builds that work.",
      );
      expect(prompt).toContain(
        "Name its key in your report; if none owns it, use file_followup for the deferred coverage. Record what you left out in the story's Not done. For a test that was there before, follow the project's rules on removal.",
      );
    },
  );

  it("keeps a sentence for each intent it protects", () => {
    expect(intentsWithoutSentence(PROTECTED)).toEqual([]);
  });
});
