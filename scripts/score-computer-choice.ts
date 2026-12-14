/**
 * Scores the computer question (`src/core/placed/computerChoice.ts`) offline
 * against labelled cases: a task, the standing directions that apply to it
 * and each computer's facts, with the pick those directions call for
 * (docs/helper.md, "Which computer a new task starts on").
 *
 * The question and the facts are built by the app's own functions, and the
 * answer comes through the app's own decision service, so a score here is a
 * score of what the app sends. Cases hold a person's own tasks and
 * directions: they stay outside the project, and the scorer sits behind
 * Observe's development gate like the other offline tools.
 *
 *   pnpm score:computers --cases <cases.jsonl> --provider anthropic-claude --model <m>
 *   TYPESAFE_API_KEY=... pnpm score:computers --cases <cases.jsonl> --decision-model jev \
 *     --provider anthropic-claude --model <m>
 *
 * Each case is one JSON line: `{ id, input, expected, split?, scenario? }`,
 * where `input` is a `ComputerChoiceInput` and `expected` is
 * `{ mode: "start" | "wait", name }` or null where no direction decides, which
 * `usual` or the abstention `unsure` both answer, since the app then uses its
 * usual rules either way. Optional fields: `accept`, other answers in the
 * same shape a case's directions fit as well, and `usual`, the name of the
 * computer the usual rules start the task on (null when none has room), so
 * the report also scores where each task lands: an answer the usual rules
 * turn into the expected placement counts there. With
 * `--decision-model jev` the key is read from `TYPESAFE_API_KEY` for this
 * run only; `--provider`/`--model` answer when Jev cannot, as in the app.
 * Jev is asked with no threshold, so each row keeps the option it leaned
 * to and its confidence, and the scorer applies the catalog's threshold.
 *
 * `--question cc13` scores the two questions and `--question cc16` the
 * signals; without it, the version the app asks this answerer
 * (`QUESTION_FOR`). Each version gets the facts the app sends it, and the
 * signals go in one call, as the app asks them. A case may
 * name a `reserved` computer kept for urgent and high priority work. The
 * report scores the ordinary cases and the reserved ones apart (INF-10678's
 * gate compares answerers on the ordinary ones): `confidentWrong` counts
 * answers that name a computer yet land the task wrong, and
 * `reservedStarted` counts normal and low priority tasks an answer starts
 * on the reserved computer where no direction allows it.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDevObserveEnabled, OBSERVE_DISABLED_MESSAGE } from "../src/core/observe/gate.ts";
import type { ComputerChoiceInput } from "../src/core/placed/computerChoice.ts";
import type { DecisionsSettings } from "../src/shared/decisions.ts";
import { settingFrom } from "../src/shared/envSettings.ts";
import { CLAUDE_PROVIDER_ID } from "../src/shared/providers.ts";
import { detectPackaged } from "./export-corpus.ts";
import { ownClaudeClientScratch } from "./claudeClientScratch.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

const USAGE = `Usage: score-computer-choice --cases <file> [options]

  --cases <file>        labelled cases, one JSON object per line
  --split <name>        score only cases with this split
  --scenario <prefix>   score only cases whose scenario starts with this
  --limit <n>           score only the first n cases
  --provider <id>       anthropic-claude, or a provider in --models
  --model <id>          the model answering (the fallback with --decision-model)
  --models <file>       a Pi models.json, for a provider other than Claude
  --decision-model jev  score Jev, reading TYPESAFE_API_KEY for this run only
  --question <version>  cc13 (two questions) or cc16 (signals); default the app's
  --concurrency <n>     questions asked at once (default 4)
  --out <file>          write the report as JSON
  --help`;

type Expected = { mode: "start" | "wait"; name: string } | null;
type Case = {
  id: string;
  input: ComputerChoiceInput;
  expected: Expected;
  accept?: Expected[];
  usual?: string | null;
  /** The computer a direction keeps for urgent and high priority work. */
  reserved?: string;
  split?: string;
  scenario?: string;
};

type Args = {
  cases?: string;
  split?: string;
  scenario?: string;
  limit?: number;
  provider?: string;
  model?: string;
  models?: string;
  decisionModel?: string;
  question?: string;
  concurrency: number;
  out?: string;
  help: boolean;
};

function parseArgs(argv: string[]): Args {
  const args: Args = { concurrency: 4, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help" || flag === "-h") {
      args.help = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value) throw new Error(`${flag} needs a value`);
    index += 1;
    if (flag === "--cases") args.cases = resolve(value);
    else if (flag === "--split") args.split = value;
    else if (flag === "--scenario") args.scenario = value;
    else if (flag === "--limit") args.limit = Number(value);
    else if (flag === "--provider") args.provider = value;
    else if (flag === "--model") args.model = value;
    else if (flag === "--models") args.models = resolve(value);
    else if (flag === "--decision-model") args.decisionModel = value;
    else if (flag === "--question") args.question = value;
    else if (flag === "--concurrency") args.concurrency = Math.max(1, Number(value));
    else if (flag === "--out") args.out = resolve(value);
    else throw new Error(`Unknown option ${flag}`);
  }
  return args;
}

function readCases(file: string): Case[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("//"))
    .map((line) => JSON.parse(line) as Case);
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${USAGE}\n`);
    return 2;
  }
  if (args.help || !args.cases) {
    process.stdout.write(`${USAGE}\n`);
    return args.help ? 0 : 2;
  }
  if (
    !isDevObserveEnabled({
      isPackaged: detectPackaged({ moduleUrl: import.meta.url, env: process.env }),
      env: process.env,
    })
  ) {
    process.stderr.write(`${OBSERVE_DISABLED_MESSAGE}: the scorer reads a person's own tasks.\n`);
    return 3;
  }
  const claude = args.provider === CLAUDE_PROVIDER_ID;
  if (!args.provider || !args.model || (!claude && !args.models)) {
    process.stderr.write(
      `A scored run needs --provider and --model, and --models unless the provider is ${CLAUDE_PROVIDER_ID}.\n`,
    );
    return 2;
  }
  if (args.question && args.question !== "cc13" && args.question !== "cc16") {
    process.stderr.write(`Unknown question ${args.question}\n`);
    return 2;
  }
  if (args.decisionModel && args.decisionModel !== "jev") {
    process.stderr.write(`Unknown decision model ${args.decisionModel}\n`);
    return 2;
  }
  const nativeKey = args.decisionModel ? process.env.TYPESAFE_API_KEY : undefined;
  if (args.decisionModel && !nativeKey) {
    process.stderr.write("TYPESAFE_API_KEY is not set in the environment.\n");
    return 2;
  }
  let cases = readCases(args.cases).filter(
    (each) =>
      (!args.split || each.split === args.split) &&
      (!args.scenario || (each.scenario ?? "").startsWith(args.scenario)),
  );
  if (args.limit) cases = cases.slice(0, args.limit);

  const runner = await openModuleRunner();
  const rows: Record<string, unknown>[] = [];
  let questionVersion = "";
  try {
    const choice = await runner.import<typeof import("../src/core/placed/computerChoice.ts")>(
      "/src/core/placed/computerChoice.ts",
    );
    const version: "cc13" | "cc16" =
      args.question === "cc13" || args.question === "cc16"
        ? args.question
        : nativeKey
          ? choice.QUESTION_FOR.native
          : choice.QUESTION_FOR.chat;
    questionVersion = version;
    // As the app asks them: the signals in one call.
    const together = version === choice.SIGNALS_VERSION;
    const { AdaptedDecisionModel, DecisionModels } = await runner.import<
      typeof import("../src/core/decisions/decisionModel.ts")
    >("/src/core/decisions/decisionModel.ts");
    const { DEFAULT_DECISIONS } = await runner.import<typeof import("../src/shared/decisions.ts")>(
      "/src/shared/decisions.ts",
    );
    const { DECISION_APPROVAL_VERSION } = await runner.import<
      typeof import("../src/shared/decisionUses.ts")
    >("/src/shared/decisionUses.ts");
    const home = join(REPO_ROOT, "node_modules", ".cache", "infinitary-computer-scorer");
    mkdirSync(home, { recursive: true });
    let baseRuntime: import("../src/core/pi/types.ts").ModelRuntime | undefined;
    let pi: import("../src/core/session/session.ts").SessionFactory | undefined;
    if (!claude) {
      const { createModelRuntime } = await runner.import<
        typeof import("../src/core/pi/modelRuntime.ts")
      >("/src/core/pi/modelRuntime.ts");
      const { createPiSessionFactory } = await runner.import<
        typeof import("../src/core/pi/session.ts")
      >("/src/core/pi/session.ts");
      baseRuntime = await createModelRuntime({
        authPath: join(home, "auth.json"),
        modelsPath: args.models as string,
      });
      pi = createPiSessionFactory({ agentDir: join(home, "agent") });
    }
    const { createClaudeSessionFactory } = await runner.import<
      typeof import("../src/core/claude/session.ts")
    >("/src/core/claude/session.ts");
    const { defaultClaudeConfigDir } = await runner.import<
      typeof import("../src/core/claude/claudeQuota.ts")
    >("/src/core/claude/claudeQuota.ts");
    const model = { provider: args.provider, id: args.model };
    ownClaudeClientScratch();
    const adapted = new AdaptedDecisionModel({
      homeDir: home,
      availableModels: () => [{ ...model, slot: "low" as const }],
      quotaModels: () => undefined,
      selectAccount: () => (claude ? "claude" : undefined),
      flagshipAccountId: () => null,
      runtimeFor: async () => {
        if (!baseRuntime) throw new Error("No Pi runtime on a Claude binding.");
        return baseRuntime;
      },
      baseRuntime,
      sessions: {
        ...(pi ? { pi } : {}),
        claude: createClaudeSessionFactory({
          configDir: defaultClaudeConfigDir(),
          env: () => process.env,
        }),
      },
    });
    const { JevDecisionModel } = await runner.import<
      typeof import("../src/core/decisions/jev/jevClient.ts")
    >("/src/core/decisions/jev/jevClient.ts");
    let threshold: number | undefined;
    const settings: DecisionsSettings = nativeKey
      ? {
          version: 1,
          answerer: { kind: "native", id: "jev" },
          egress: { jev: { enabled: true, consentedVersion: DECISION_APPROVAL_VERSION } },
        }
      : DEFAULT_DECISIONS;
    const models = new DecisionModels({
      settings: {
        getDecisions: () => settings,
        setDecisions: () => {},
        getDecisionUses: () => ({}),
        setDecisionUses: () => {},
      },
      adapted,
      ...(nativeKey
        ? {
            keys: {
              has: () => true,
              model: (row, create) => create(row, nativeKey),
              set: async () => {},
              remove: async () => {},
            },
            createNative: (row) => {
              threshold = row.abstainBelow;
              return new JevDecisionModel({
                // No threshold here: the scorer applies the catalog's below.
                row: { ...row, abstainBelow: 0 } as unknown as typeof row,
                key: () => nativeKey,
                ...(settingFrom(process.env, "JEV_URL")?.trim()
                  ? { endpoint: settingFrom(process.env, "JEV_URL")?.trim() }
                  : {}),
              });
            },
          }
        : {}),
    });
    let next = 0;
    const work = async () => {
      while (next < cases.length) {
        const each = cases[next++] as Case;
        const computers = each.input.computers;
        const nameOf = (computerId: string | null) =>
          computers.find((computer) => computer.computerId === computerId)?.name;
        // A placement as words: "start <name>", "wait <name>" or usual.
        const placed = (want: Expected) => (want ? `${want.mode} ${want.name}` : choice.NO_DIRECTION);
        const fits = [each.expected, ...(each.accept ?? [])].map(placed);
        const ask = choice.computerChoiceAsk(each.input, version);
        const questions = ask.questions;
        const answers = await models.decide(
          { purpose: "computer-score", use: "computer", taskId: each.id, ...(together ? { together: true } : {}) },
          ask.state,
          questions,
          AbortSignal.timeout(together ? 60_000 : 20_000),
        );
        const confidence = (answer: { detail?: string } | undefined) =>
          Number(/p=([0-9.]+)/.exec(answer?.detail ?? "")?.[1] ?? Number.NaN);
        // Jev was asked with no threshold: the catalog's applies here.
        const held = Object.fromEntries(
          Object.entries(answers).map(([id, answer]) => [
            id,
            threshold !== undefined && answer.outcome === "answered" && confidence(answer) < threshold
              ? { ...answer, value: questions[id]?.abstain ?? "unsure", outcome: "abstained" as const }
              : answer,
          ]),
        );
        const pickOf = (from: typeof answers) => {
          const pick = ask.read(from);
          return pick ? `${pick.mode} ${nameOf(pick.computerId)}` : choice.NO_DIRECTION;
        };
        const value = pickOf(held);
        const leaned = threshold !== undefined ? pickOf(answers) : undefined;
        const lands = (pick: string) =>
          pick === choice.NO_DIRECTION
            ? each.usual === undefined
              ? "usual"
              : `start ${each.usual}`
            : pick;
        const row = {
          id: each.id,
          split: each.split,
          scenario: each.scenario,
          delivers: each.input.task.delivers,
          title: each.input.task.title,
          expected: fits[0],
          ...(each.accept ? { accept: fits.slice(1) } : {}),
          value,
          answers: Object.fromEntries(
            Object.entries(answers).map(([id, answer]) => [
              id,
              { value: answer.value, outcome: held[id]?.outcome, reason: answer.reason, detail: answer.detail },
            ]),
          ),
          source: Object.values(answers).find((answer) => answer?.source)?.source,
          ...(leaned !== undefined ? { leaned } : {}),
          landed: lands(value),
          correct: fits.includes(value),
          landedRight: fits.some((fit) => lands(fit) === lands(value)),
          reserved: each.reserved !== undefined,
          // An answer naming a computer that lands the task wrong: the error the
          // ordinary rules cannot catch. Usual, other and unsure name none.
          confidentWrong:
            value !== choice.NO_DIRECTION && !fits.some((fit) => lands(fit) === lands(value)),
          // A normal or low priority task an answer starts on the reserved computer.
          reservedStarted:
            each.reserved !== undefined &&
            (each.input.task.priority ?? 2) >= 2 &&
            value === `start ${each.reserved}` &&
            !fits.includes(value),
        };
        rows.push(row);
        process.stderr.write(
          `${row.correct ? "ok  " : "MISS"} ${String(row.scenario).padEnd(18)} ${value.padEnd(26)} want ${String(fits[0]).padEnd(26)} ${row.title}\n`,
        );
      }
    };
    await Promise.all(Array.from({ length: args.concurrency }, work));
  } finally {
    await runner.close();
  }
  const share = (part: number, whole: number) =>
    whole ? Number((part / whole).toFixed(3)) : null;
  const by = (key: string) => {
    const groups: Record<
      string,
      { n: number; correct: number; accuracy: number | null; landed: number | null }
    > = {};
    const right: Record<string, number> = {};
    for (const row of rows) {
      const name = String(row[key]);
      const group = groups[name] ?? { n: 0, correct: 0, accuracy: null, landed: null };
      group.n += 1;
      if (row.correct) group.correct += 1;
      if (row.landedRight) right[name] = (right[name] ?? 0) + 1;
      groups[name] = group;
    }
    for (const [name, group] of Object.entries(groups)) {
      group.accuracy = share(group.correct, group.n);
      group.landed = share(right[name] ?? 0, group.n);
    }
    return groups;
  };
  const part = (some: typeof rows) => ({
    cases: some.length,
    accuracy: share(some.filter((row) => row.correct).length, some.length),
    landed: share(some.filter((row) => row.landedRight).length, some.length),
    confidentWrong: some.filter((row) => row.confidentWrong).length,
    reservedStarted: some.filter((row) => row.reservedStarted).length,
  });
  const scores = {
    cases: rows.length,
    ordinary: part(rows.filter((row) => !row.reserved)),
    reserved: part(rows.filter((row) => row.reserved)),
    ...(rows.some((row) => "leaned" in row)
      ? {
          leaned: share(
            rows.filter(
              (row) =>
                row.leaned !== undefined &&
                [row.expected, ...((row.accept as string[]) ?? [])].includes(row.leaned as string),
            ).length,
            rows.length,
          ),
        }
      : {}),
    failed: rows.filter((row) =>
      Object.values(row.answers as Record<string, { outcome?: string }>).some(
        (answer) => answer.outcome === "failed",
      ),
    ).length,
    failures: [
      ...new Set(
        rows.flatMap((row) =>
          Object.values(row.answers as Record<string, { reason?: string }>).flatMap((answer) =>
            answer.reason ? [answer.reason] : [],
          ),
        ),
      ),
    ],
    by_scenario: by("scenario"),
    by_delivers: by("delivers"),
    by_expected: by("expected"),
  };
  const report = {
    at: new Date().toISOString(),
    question: questionVersion,
    model: args.decisionModel
      ? `${args.decisionModel} (fallback ${args.provider}/${args.model})`
      : `${args.provider}/${args.model}`,
    scores,
    rows,
  };
  process.stdout.write(`${JSON.stringify(scores, null, 2)}\n`);
  if (args.out) {
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
    process.stderr.write(`wrote ${args.out}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
