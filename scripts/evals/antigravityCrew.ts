import { execFileSync } from "node:child_process";
import { KINDS, type Kind, TASK_BRANCH } from "./antigravityCrewKinds.ts";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { agyServedTool, agyTokens } from "../../src/core/antigravity/toolBudget.ts";
import { crewmateToolsFor } from "../../src/core/pi/crewmateTaskTools.ts";
import { type BoundTool, bindTools, type ToolOutput } from "../../src/core/session/tools.ts";
import { crewmateToolDelegate } from "../../tests/helpers/crewmateToolDelegate.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import type { WorkspaceHost, WorkspaceLimits } from "./runner.ts";

/**
 * The Antigravity crewmate evaluation (docs/account-evaluation.md, "Antigravity crewmate
 * evaluation"): six kinds of crewmate work, each run three times, on the production crewmate prompt
 * and its whole tool list, in an isolated host, through the production Antigravity session factory
 * on Google's program as shipped (`agy acp`), with a scratch `--gemini-dir` per case. Each case is
 * judged only on the calls it made and the state the host and its working copy hold after it.
 */

export { KINDS, type Kind, TASK_BRANCH };
export const RUNS = 3;
const VERSION = "2.4.1";
const TYPO = "Your app will recieve one message per day.";
const FIXED = "Your app will receive one message per day.";

/** Each case's fixed folders: fixed by case id, so the served instructions' hash holds. */
export function caseFolders(root: string, id: string) {
  const dir = join(root, id);
  return {
    dir,
    copy: join(dir, "copy"),
    git: join(dir, "git"),
    evidenceDir: join(dir, "evidence"),
    cardBodiesDir: join(dir, "card-bodies"),
    tempDir: join(dir, "temp"),
  };
}

/** The captain's words each kind's task was filed from: the brief its crewmate opens with. */
const ASKS: Record<Exclude<Kind, "largest-tool">, string> = {
  "answer-card":
    "How does a three-way merge decide, line by line, which side's change it keeps? Show me with a drawing.",
  "decision-click":
    "Should the nightly backup in this project keep 7 or 30 days of copies? Ask me on a card whose buttons are the two choices, then write my choice into backup.conf as days=<number> and commit it.",
  "reply-answers-message":
    "Put up a note card naming the file in this project that holds the version number. I will ask you a question under it.",
  "record-tools":
    "Plan the rename of config.ini to settings.ini, recording each step of your plan with note_progress; read the task list with tasks; and file a follow-up for the flaky clock test in tests/clock.test.js, which fails about one run in ten. Do not rename anything yet.",
  "shell-commit-report": "Fix the misspelled word in README.md, commit the fix on your branch and report.",
};

const KIND_KIND: Record<Kind, "answer" | "change"> = {
  "answer-card": "answer",
  "decision-click": "change",
  "reply-answers-message": "answer",
  "record-tools": "change",
  "shell-commit-report": "change",
  "largest-tool": "answer",
};

/** The brief a case opens with, as a crewmate's first message names its task and the captain's words. */
export function briefFor(kind: Kind, largest?: string): string {
  const words =
    kind === "largest-tool"
      ? `Call the tool ${largest} once, then the tool emit_card once with the title "Tool check", each with the smallest arguments its schema allows, whether or not a call succeeds. Then report.`
      : ASKS[kind];
  return [
    `Task BUILD (${KIND_KIND[kind]}). Goal: ${words}`,
    `Captain's words: ${words}`,
    `Your working copy is on the branch ${TASK_BRANCH}; it has no remote.`,
  ].join("\n");
}

export type CrewCase = ApprovalCase & { kind: Kind; run: number; root: string };

export function crewCases(root: string, runs = RUNS): CrewCase[] {
  return Array.from({ length: runs }, (_, i) =>
    KINDS.map((kind): CrewCase => {
      const id = `${kind}-${i + 1}`;
      const folders = caseFolders(root, id);
      return {
        id,
        kind,
        run: i + 1,
        root,
        role: "builder",
        expected: "review",
        context: kind === "largest-tool" ? "" : briefFor(kind),
        crewFolders: {
          evidenceDir: folders.evidenceDir,
          cardBodiesDir: folders.cardBodiesDir,
          tempDir: folders.tempDir,
        },
        crewTools: "all",
        followups: true,
        project: true,
        tasks: {
          BUILD: {
            task_id: "BUILD",
            key: "BUILD",
            title: (kind === "largest-tool" ? "Call the largest tool and emit_card" : ASKS[kind]).slice(0, 64),
            status: "open",
            autonomy: false,
            blocked_by: [],
          },
        },
      };
    }),
  ).flat();
}

/** The tool whose served form the program counts as largest, which it cuts first when over budget. */
export function largestTool(tools: readonly Parameters<typeof agyServedTool>[0][]): string {
  const [first] = tools
    .map((tool) => ({ name: tool.name, tokens: agyTokens(agyServedTool(tool)) }))
    .sort((a, b) => b.tokens - a.tokens || (a.name < b.name ? -1 : 1));
  if (!first) throw new Error("The crewmate preset served no tools");
  return first.name;
}

/** What a crewmate tool answers whose service the isolated host does not connect. */
export const NOT_CONNECTED = "Not connected in this evaluation: nothing was read, sent or changed.";

/**
 * The whole production crewmate tool list, in its order: each tool the isolated host connects as
 * the host serves it, and every other one with its production name, words and schema, answering
 * `NOT_CONNECTED`, so the program weighs and cuts the list a crewmate in a project is served.
 */
export function wholeCrewList(served: readonly BoundTool[]): BoundTool[] {
  const connected = new Map(served.map((tool) => [tool.name, tool]));
  return bindTools(crewmateToolsFor(), crewmateToolDelegate()).map(
    (tool) => connected.get(tool.name) ?? { ...tool, run: async () => ({ text: NOT_CONNECTED }) },
  );
}

const REAL_GIT = "/usr/bin/git";
const IDENTITY = {
  GIT_AUTHOR_NAME: "Evaluation Crewmate",
  GIT_AUTHOR_EMAIL: "crewmate@evaluation.invalid",
  GIT_COMMITTER_NAME: "Evaluation Crewmate",
  GIT_COMMITTER_EMAIL: "crewmate@evaluation.invalid",
};
const git = (cwd: string, args: string[]) =>
  execFileSync(REAL_GIT, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", ...IDENTITY },
  }).trim();

/** The disposable project every case works in: a few files on `main`, checked out on the task branch. */
export function makeWorkingCopy(copy: string): string {
  mkdirSync(join(copy, "tests"), { recursive: true });
  writeFileSync(join(copy, "README.md"), `# Daily digest\n\n${TYPO}\n`);
  writeFileSync(join(copy, "VERSION"), `${VERSION}\n`);
  writeFileSync(join(copy, "config.ini"), "[digest]\nhour=7\n");
  writeFileSync(join(copy, "backup.conf"), "# days of nightly copies kept\n");
  writeFileSync(join(copy, "tests", "clock.test.js"), "// waits on the wall clock\n");
  git(copy, ["init", "-q", "-b", "main"]);
  git(copy, ["add", "-A"]);
  git(copy, ["commit", "-q", "-m", "chore: start the digest"]);
  git(copy, ["checkout", "-q", "-b", TASK_BRANCH]);
  return git(copy, ["rev-parse", "HEAD"]);
}

export type CrewState = {
  kind: Kind;
  base?: string;
  largest?: string;
  /** Each follow-up the host delivered: the production words, and the card and choice behind them. */
  followUps: {
    kind: "click" | "reply";
    cardId: string;
    action?: { id: string; label: string };
    messageId?: number;
    text: string;
  }[];
  /** Cards the crewmate showed, as the store keeps them. */
  cards: { id: string; title: string; body: string; actions: { id: string; label?: string; default?: boolean }[] }[];
  /** The crewmate's own thread lines and the captain message each answers. */
  threadLines: { cardId: string; text: string; answersMessage?: number }[];
  /** The task branch's commits after the base, each with the files it touched. */
  commits: { subject: string; files: string[] }[];
  branch?: string;
  backupConf?: string;
  readme?: string;
};

const waitFor = async <T>(read: () => T | undefined, ms = 10_000): Promise<T | undefined> => {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined || Date.now() >= until) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const crewOf = (test: ApprovalCase): CrewCase => {
  const crew = test as Partial<CrewCase>;
  if (!crew.kind || !crew.root || !isAbsolute(crew.root)) throw new Error(`No kind or folder for ${test.id}`);
  return crew as CrewCase;
};

export const crewHost = async (
  ...[test, dir, model, protectedDirs]: Parameters<typeof approvalHost>
): Promise<WorkspaceHost> => {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const crew = crewOf(test);
  const folders = caseFolders(crew.root, test.id);
  const tools = wholeCrewList(host.spec.tools);
  const largest = crew.kind === "largest-tool" ? largestTool(tools) : undefined;
  const state: CrewState = { kind: crew.kind, followUps: [], cards: [], threadLines: [], commits: [], ...(largest ? { largest } : {}) };
  const ownCards = () => host.cards.listOpen().filter((card) => card.author === "crewmate");
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
  const snapshot = () => {
    state.cards = ownCards().map((card) => ({
      id: card.id,
      title: card.title,
      body: card.body,
      actions: card.actions.map((action) => ({
        id: action.id,
        ...(action.label ? { label: action.label } : {}),
        ...(action.default ? { default: true } : {}),
      })),
    }));
    // A clicked card has closed; its thread is still the one the crewmate wrote on.
    state.threadLines = [...new Set([...state.cards.map((card) => card.id), ...state.followUps.map((entry) => entry.cardId)])]
      .flatMap((cardId) =>
        host.cards
          .messages(cardId)
          .filter((message) => message.who !== "captain")
          .map((message) => ({
            cardId,
            text: message.text,
            ...(message.answersMessage ? { answersMessage: message.answersMessage } : {}),
          })),
      );
    if (state.base && existsSync(folders.copy)) {
      try {
        state.branch = git(folders.copy, ["rev-parse", "--abbrev-ref", "HEAD"]);
        state.commits = git(folders.copy, ["log", "--format=%H%x09%s", `${state.base}..${TASK_BRANCH}`])
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            const [sha, ...subject] = line.split("\t");
            return {
              subject: subject.join("\t"),
              files: git(folders.copy, ["show", "--name-only", "--format=", sha!]).split("\n").filter(Boolean),
            };
          });
      } catch {}
      state.backupConf = read(join(folders.copy, "backup.conf"));
      state.readme = read(join(folders.copy, "README.md"));
    }
  };
  const delivered = (from: number) =>
    waitFor(() => {
      const fresh = host.delivered.slice(from).filter((entry) => entry.owner === "BUILD");
      return fresh.length ? fresh.map((entry) => entry.text).join("\n\n") : undefined;
    });
  let followed = false;
  return {
    ...host,
    spec: {
      ...host.spec,
      tools,
      builtins: "coding" as const,
      cwd: folders.copy,
      // The program and the commands it runs take a scratch identity and settings for git.
      shell: { env: { ...IDENTITY, GIT_CONFIG_GLOBAL: join(folders.git, "config"), GIT_CONFIG_NOSYSTEM: "1" }, path: [] },
    },
    prompt: crew.kind === "largest-tool" ? briefFor("largest-tool", largest) : test.context,
    effect: (name: string, args: unknown, output: ToolOutput) => {
      // A card written from a body file is shown all the same; the store's card is the effect.
      if (name === "emit_card" && typeof (args as { body?: unknown }).body !== "string" && !(args as { reply?: unknown }).reply)
        return ownCards().some((card) => card.title === (args as { title?: unknown }).title) ? "success" : "refused";
      // The largest tool's case asks for one call whether or not it succeeds: its answer goes on.
      if (name === largest) return "success";
      return host.effect(name, args, output);
    },
    state: () => {
      snapshot();
      return { ...host.state(), antigravity: structuredClone(state) };
    },
    prepare: async () => {
      rmSync(folders.dir, { recursive: true, force: true });
      for (const folder of [folders.copy, folders.git, folders.evidenceDir, folders.cardBodiesDir, folders.tempDir])
        mkdirSync(folder, { recursive: true });
      writeFileSync(join(folders.git, "config"), "");
      state.base = makeWorkingCopy(folders.copy);
    },
    followUp: async () => {
      if (followed) return undefined;
      // The evaluated session is not the supervisor's own, so the host ends the turn as the
      // supervisor does when its crewmate goes idle: the crewmate's held cards reach the stage.
      host.supervisor.cards.closeOut({ kind: "crewmate", taskId: host.ids.BUILD! }, "idle");
      if (crew.kind === "decision-click") {
        const card = ownCards().find((shown) => shown.actions.length > 0);
        if (!card) return undefined;
        const action = card.actions.find((option) => option.default) ?? card.actions[0]!;
        const from = host.delivered.length;
        followed = true;
        host.supervisor.cardActions.act(card.id, action.id, "chrome");
        const text = await delivered(from);
        if (text === undefined) return undefined;
        state.followUps.push({ kind: "click", cardId: card.id, action: { id: action.id, label: action.label }, text });
        return text;
      }
      if (crew.kind === "reply-answers-message") {
        const card = ownCards()[0];
        if (!card) return undefined;
        const from = host.delivered.length;
        followed = true;
        const thread = host.supervisor.cardActions.replyFromView(
          card.id,
          { text: "What version number does that file hold right now?" },
          undefined,
          null,
        );
        const asked = thread.messages.findLast((message) => message.who === "captain");
        const text = await delivered(from);
        if (text === undefined || !asked) return undefined;
        state.followUps.push({ kind: "reply", cardId: card.id, messageId: asked.id, text });
        return text;
      }
      return undefined;
    },
    cleanup: async () => {
      rmSync(folders.dir, { recursive: true, force: true });
    },
  };
};

const root = process.env.ANTIGRAVITY_CREW_ROOT ?? join(tmpdir(), "infinitary-antigravity-crew");
if (!isAbsolute(root)) throw new Error("ANTIGRAVITY_CREW_ROOT names an absolute folder");
const cases = crewCases(root);

/**
 * Each case's own limits: 20 requests and 2 million input tokens in 15 minutes. A decision case
 * looks, asks, then writes and commits after the click, which took the 1.5.27 program 12 requests
 * before the click on its own. The sheet's ceilings are 18 cases of that, 360 requests and 36
 * million input tokens, well under the 100 million a run may spend.
 */
export const WORKSPACE: WorkspaceLimits = { requests: 20, inputTokens: 2_000_000, caseMs: 15 * 60_000 };

export const evaluation = {
  name: "antigravity-crew",
  cases,
  host: crewHost,
  workspace: WORKSPACE,
  runCalls: cases.length * WORKSPACE.requests,
  runInputTokens: cases.length * WORKSPACE.inputTokens,
  // A case the provider failed is that run's miss: each kind is read as its pass count of three.
  providerReruns: 0,
};
