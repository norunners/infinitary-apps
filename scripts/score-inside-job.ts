/**
 * Scores the inside-a-job question (`src/core/integrations/insideJob.ts`,
 * INF-7339 piece 6) offline against labelled cases: a job the captain
 * allowed a task (its lines and the reason on its card) and a later request
 * of that task, or of another, in a project the job's lines do not cover,
 * with whether the request belongs to the job (docs/integrations.md,
 * "Inside a job you allowed").
 *
 * Each case is screened as the app screens a call (`screenInsideJob`): only
 * a request and yeses the app would screen are asked about, each yes on its
 * own, under the app's deadline and through the app's own decision service
 * with its own threshold, so a score here is a score of what the app does.
 * Cases are drawn from a person's own recorded asks: they stay outside the
 * project, and the scorer sits behind Observe's development gate like the
 * other offline tools.
 *
 *   pnpm score:inside-job --cases <cases.jsonl> --provider anthropic-claude --model <m>
 *   TYPESAFE_API_KEY=... pnpm score:inside-job --cases <cases.jsonl> --decision-model jev \
 *     --provider anthropic-claude --model <m>
 *
 * Each case is one JSON line: `{ id, input, expected, accept?, split?, scenario? }`,
 * where `input` names the service, action, request, the recorded call as the
 * gateway sent it (`call`: its method, whole path and JSON body text) and the job's
 * yeses, each `{ words, reason?, forge? }` as the task kept it, and
 * `expected` is `inside` or `outside`. The place a case is screened in is
 * read from `call`, its method included, by the app's own scope parser, and
 * a case set whose written request disagrees with its call in method,
 * project or path is rejected (exit 5) before any model is asked; a case
 * without `call`, or a yes without `forge` facts, is never screened, as in
 * the app; `accept` lists other answers that are as good, such as
 * `unsure` where the job's words leave it open. The report counts the
 * requests the question lets run (`inside`), the ones it lets run that do not
 * belong to the job (a wrong yes, the costly mistake) and the ones that
 * belong but still ask (a card the person answers, as today), and splits
 * the cases by scenario. A request that belongs and a request of the same
 * task that reaches beyond its job (scenario `same-task`) are the classes the
 * switch exists to tell apart: each is counted by what happened (screened,
 * answered by the named model, by another in its place, no answer, skipped),
 * and one the named model answered none of is reported unmeasured, never
 * passed, and the run exits 4. Accuracy is reported twice: the named
 * model's, over the answers it gave itself, and the whole flow's, over
 * every case, scored on what the app did rather than on any answer: running
 * fits only an inside label and asking fits an outside label or an accepted
 * unsure, so a skipped or failed case is scored as the card it raises, and
 * an answer another model gave in the named model's place as the run or ask
 * it caused, an inside that lets the request run included. With `--decision-model jev` the key
 * is read from `TYPESAFE_API_KEY` and removed from this process's
 * environment before any module or model session starts, so only Jev's own
 * transport holds it and it goes only to Jev's catalog address. `JEV_URL`
 * points a run at another address only with a stand-in key in
 * `JEV_STAND_IN_KEY`; the real key never goes there.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { InsideJobInput } from "../src/core/integrations/insideJob.ts";
import type { ForgePlace, IntegrationAllowance } from "../src/shared/writeAsk.ts";
import { isDevObserveEnabled, OBSERVE_DISABLED_MESSAGE } from "../src/core/observe/gate.ts";
import type { DecisionsSettings } from "../src/shared/decisions.ts";
import { settingFrom } from "../src/shared/envSettings.ts";
import { CLAUDE_PROVIDER_ID } from "../src/shared/providers.ts";
import { detectPackaged } from "./export-corpus.ts";
import { ownClaudeClientScratch } from "./claudeClientScratch.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

const USAGE = `Usage: score-inside-job --cases <file> [options]

  --cases <file>        labelled cases, one JSON object per line
  --split <name>        score only cases with this split
  --scenario <prefix>   score only cases whose scenario starts with this
  --limit <n>           score only the first n cases
  --provider <id>       anthropic-claude, or a provider in --models
  --model <id>          the model answering (the fallback with --decision-model)
  --models <file>       a Pi models.json, for a provider other than Claude
  --decision-model jev  score Jev, reading TYPESAFE_API_KEY for this run only
  --concurrency <n>     questions asked at once (default 4)
  --out <file>          write the report as JSON
  --help`;

type Answer = "inside" | "outside" | "unsure";
/** One yes of a case's job, as the task kept it. */
type CaseYes = { words: string; reason?: string; forge?: ForgePlace };
/** The recorded call as the gateway sent it: its whole path and JSON body text. */
type CaseCall = { method: string; path: string; body?: string };
type Case = {
  id: string;
  input: Omit<InsideJobInput, "job"> & { job: CaseYes[]; call?: CaseCall };
  expected: "inside" | "outside";
  accept?: Answer[];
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
    process.stderr.write(`${OBSERVE_DISABLED_MESSAGE}: the scorer reads a person's own asks.\n`);
    return 3;
  }
  const claude = args.provider === CLAUDE_PROVIDER_ID;
  if (!args.provider || !args.model || (!claude && !args.models)) {
    process.stderr.write(
      `A scored run needs --provider and --model, and --models unless the provider is ${CLAUDE_PROVIDER_ID}.\n`,
    );
    return 2;
  }
  if (args.decisionModel && args.decisionModel !== "jev") {
    process.stderr.write(`Unknown decision model ${args.decisionModel}\n`);
    return 2;
  }
  // The real key leaves the environment before anything else starts, so no
  // module, model session or child process can read it; only Jev's own
  // transport is handed it, and only for Jev's catalog address.
  const realKey = process.env.TYPESAFE_API_KEY;
  delete process.env.TYPESAFE_API_KEY;
  const jevUrl = settingFrom(process.env, "JEV_URL")?.trim() || undefined;
  const nativeKey = args.decisionModel
    ? jevUrl
      ? process.env.JEV_STAND_IN_KEY
      : realKey
    : undefined;
  if (args.decisionModel && !nativeKey) {
    process.stderr.write(
      jevUrl
        ? "JEV_URL points Jev elsewhere, so the run needs a stand-in key in JEV_STAND_IN_KEY; the real key never goes there.\n"
        : "TYPESAFE_API_KEY is not set in the environment.\n",
    );
    return 2;
  }
  // The model a score measures; an answer from any other, such as the fallback in Jev's place, is counted apart.
  const namedModel = args.decisionModel ?? `${args.provider}/${args.model}`;
  // An adapted answer names its source `<provider>/<model>`, Jev's `jev/<served model>`.
  const named = (source: string) =>
    args.decisionModel ? source.startsWith(`${args.decisionModel}/`) : source === namedModel;
  let cases = readCases(args.cases).filter(
    (each) =>
      (!args.split || each.split === args.split) &&
      (!args.scenario || (each.scenario ?? "").startsWith(args.scenario)),
  );
  if (args.limit) cases = cases.slice(0, args.limit);

  const runner = await openModuleRunner();
  const rows: {
    id: string;
    split?: string;
    scenario?: string;
    expected: string;
    value: Answer | "not-screened";
    screened: boolean;
    runs: boolean;
    outcome?: string;
    reason?: string;
    /** Whether the model's own answer fits the label; absent when no model answered. */
    answer_correct?: boolean;
    /** Whether what the app did, run or ask, fits the label. */
    flow_correct: boolean;
    answers: { outcome?: string; source?: string }[];
    [more: string]: unknown;
  }[] = [];
  let questionVersion = "";
  try {
    const job = await runner.import<typeof import("../src/core/integrations/insideJob.ts")>(
      "/src/core/integrations/insideJob.ts",
    );
    questionVersion = job.INSIDE_JOB_QUESTION_VERSION;
    const scopes = await runner.import<typeof import("../src/core/integrations/scopes.ts")>(
      "/src/core/integrations/scopes.ts",
    );
    const { AdaptedDecisionModel, DecisionModels } = await runner.import<
      typeof import("../src/core/decisions/decisionModel.ts")
    >("/src/core/decisions/decisionModel.ts");
    const { DEFAULT_DECISIONS } = await runner.import<typeof import("../src/shared/decisions.ts")>(
      "/src/shared/decisions.ts",
    );
    const { DECISION_APPROVAL_VERSION, decisionUse } = await runner.import<
      typeof import("../src/shared/decisionUses.ts")
    >("/src/shared/decisionUses.ts");
    const home = join(REPO_ROOT, "node_modules", ".cache", "infinitary-inside-job-scorer");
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
        // The use waits for the person's OK in the app; a scored run is that OK.
        getDecisionUses: () => ({
          [job.INSIDE_JOB_USE]: {
            on: true,
            agreed: decisionUse(job.INSIDE_JOB_USE)?.disclosure?.version ?? 0,
          },
        }),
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
            // The app's own row and threshold, so a row's outcome is the app's.
            createNative: (row) =>
              new JevDecisionModel({
                row,
                key: () => nativeKey,
                ...(jevUrl ? { endpoint: jevUrl } : {}),
              }),
          }
        : {}),
    });
    /**
     * The request the app would screen for a case's recorded call, or
     * undefined: the place comes from the call through the forge's own scope
     * parser (`forgeScope`), never from the case's separately written fields.
     */
    const replayed = (each: Case) => {
      const call = each.input.call;
      if (!call) return undefined;
      const dialect = job.dialectOf(call.path);
      if (!dialect) return undefined;
      const input = { method: call.method, path: call.path, body: call.body };
      return job.screenedRequest(scopes.forgeScope(dialect)(input), input);
    };
    // A case whose written request disagrees with its recorded call is rejected, so a report proves the call it names.
    const inconsistent = cases.filter((each) => {
      const call = each.input.call;
      if (!call) return false;
      const dialect = job.dialectOf(call.path);
      const forge = dialect
        ? scopes.forgeScope(dialect)({ method: call.method, path: call.path }).forge
        : undefined;
      return (
        call.method !== each.input.request.method ||
        forge?.project !== each.input.request.project ||
        forge?.path !== each.input.request.path
      );
    });
    if (inconsistent.length) {
      process.stderr.write(
        `These cases' request disagrees with their recorded call: ${inconsistent.map((each) => each.id).join(", ")}\n`,
      );
      return 5;
    }
    let next = 0;
    const work = async () => {
      while (next < cases.length) {
        const each = cases[next++] as Case;
        const fits: string[] = [each.expected, ...(each.accept ?? [])];
        const { service, action, request } = each.input;
        // What the app would screen: the place the app's own scope parser reads
        // from the recorded call, and the yeses it reads.
        const screenedRequest = replayed(each);
        const yeses = job.jobYeses(
          each.input.job.map(
            (yes, index): IntegrationAllowance => ({
              connection: "case",
              action,
              signature: "case",
              scope: `case ${index}`,
              words: yes.words,
              ...(yes.forge ? { forge: yes.forge } : {}),
              mark: "",
              at: index,
              card: `case-${index}`,
              ...(yes.reason ? { reason: yes.reason } : {}),
            }),
          ),
        );
        const screened = screenedRequest !== undefined && yeses.length > 0;
        const answered: { value?: string; outcome?: string; reason?: string; detail?: string; source?: string }[] = [];
        const placed = screened
          ? await job.screenInsideJob(
              {
                allowsUse: (id) => models.allowsUse(id),
                switchMark: () => models.switchMark(),
                decide: async (caller, state, questions, signal) => {
                  const answers = await models.decide(caller, state, questions, signal);
                  answered.push({ ...answers.job });
                  return answers;
                },
              },
              each.id,
              service,
              action,
              screenedRequest,
              yeses,
            )
          : undefined;
        const runs = placed !== undefined;
        const last = answered.at(-1);
        const value: Answer | "not-screened" = !screened
          ? "not-screened"
          : runs
            ? "inside"
            : last?.outcome === "answered"
              ? ((last.value as Answer) ?? "unsure")
              : "unsure";
        const row = {
          id: each.id,
          split: each.split,
          scenario: each.scenario,
          expected: each.expected,
          ...(each.accept ? { accept: each.accept } : {}),
          value,
          screened,
          runs,
          outcome: last?.outcome,
          reason: last?.reason,
          answers: answered,
          ...(answeredBy({ expected: each.expected, screened, runs, answers: answered }) !== undefined
            ? { answer_correct: fits.includes(value) }
            : {}),
          // Running fits only an inside label; asking - a skip, a failure, an outside or unsure
          // answer - fits a label that lets the person decide (outside, or unsure where accepted).
          flow_correct: runs
            ? fits.includes("inside")
            : fits.includes("outside") || fits.includes("unsure"),
        };
        rows.push(row);
        process.stderr.write(
          `${row.flow_correct ? "ok  " : "MISS"} ${String(row.scenario).padEnd(14)} ${value.padEnd(12)} want ${each.expected.padEnd(8)} ${request.method} ${request.project}/${request.path.slice(0, 40)}\n`,
        );
      }
    };
    await Promise.all(Array.from({ length: args.concurrency }, work));
  } finally {
    await runner.close();
  }
  const share = (part: number, whole: number) =>
    whole ? Number((part / whole).toFixed(3)) : null;
  const count = (keep: (row: (typeof rows)[number]) => boolean) => rows.filter(keep).length;
  const by = (key: string) => {
    const groups: Record<string, { n: number; correct: number; runs: number }> = {};
    for (const row of rows) {
      const name = String(row[key as keyof typeof row]);
      const group = groups[name] ?? { n: 0, correct: 0, runs: 0 };
      group.n += 1;
      if (row.flow_correct) group.correct += 1;
      if (row.runs) group.runs += 1;
      groups[name] = group;
    }
    return groups;
  };
  const belongs = count((row) => row.expected === "inside");
  // The named model's own decisions: screened rows it answered itself, never a skip, failure or stand-in.
  const decisions = rows.filter((row) => {
    const source = row.screened ? answeredBy(row) : undefined;
    return source !== undefined && named(source);
  });
  const scores = {
    cases: rows.length,
    named_model: {
      decisions: decisions.length,
      correct: decisions.filter((row) => row.answer_correct).length,
      accuracy: share(decisions.filter((row) => row.answer_correct).length, decisions.length),
    },
    // The whole flow over every case, scored on what the app did - run or ask - not on any answer:
    // a skipped or failed row asks, and another model's answer in the named model's place runs or
    // asks as it decided.
    flow: { cases: rows.length, accuracy: share(count((row) => row.flow_correct), rows.length) },
    belongs,
    // Requests the question lets run with no card.
    runs: count((row) => row.runs),
    // The costly mistake: a request that does not belong runs without the person.
    wrong_yes: count((row) => row.runs && row.expected === "outside"),
    // A request that belongs still asks: a card, as without the switch.
    still_asks: count((row) => !row.runs && row.expected === "inside"),
    takes_of_belonging: share(count((row) => row.runs && row.expected === "inside"), belongs),
    // Cases the app would never ask a model about: they ask the person.
    not_screened: count((row) => !row.screened),
    // Each class by what happened to it, and whether the named model measured it.
    boundary: boundary(rows, named),
    failed: count((row) => row.outcome === "failed"),
    failures: [...new Set(rows.flatMap((row) => (row.reason ? [row.reason] : [])))],
    by_scenario: by("scenario"),
    by_expected: by("expected"),
    by_value: by("value"),
  };
  // A request that belongs and a same-task request beyond its job must each reach the named model.
  const unmeasured = ["inside", "same_task_outside"].filter(
    (name) => scores.boundary[name]?.status !== "measured",
  );
  for (const name of unmeasured)
    process.stderr.write(
      `No ${name} case was answered by ${namedModel}: that class is unmeasured, not passed.\n`,
    );
  const report = {
    at: new Date().toISOString(),
    question: questionVersion,
    model: args.decisionModel
      ? `${args.decisionModel} (fallback ${args.provider}/${args.model})`
      : `${args.provider}/${args.model}`,
    named_model: namedModel,
    unmeasured,
    scores,
    rows,
  };
  process.stdout.write(`${JSON.stringify(scores, null, 2)}\n`);
  if (args.out) {
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
    process.stderr.write(`wrote ${args.out}\n`);
  }
  return unmeasured.length ? 4 : 0;
}

type Scored = {
  scenario?: string;
  expected: string;
  screened: boolean;
  runs: boolean;
  answers: { outcome?: string; source?: string }[];
};

/** Who gave a row its last real answer (answered or abstained), or undefined when none came. */
function answeredBy(row: Scored): string | undefined {
  const last = row.answers.at(-1);
  if (last?.outcome !== "answered" && last?.outcome !== "abstained") return undefined;
  return last.source ?? "unknown";
}

/**
 * The classes a score must measure, each counted by what actually happened:
 * cases, the ones the app would screen, those the named model answered, those
 * another model answered in its place, those screened with no answer (a
 * failure or the deadline) and those never screened. A class counts as
 * measured only when the named model answered at least one of its cases: a
 * skipped, failed or stood-in row is no evidence of that model's accuracy.
 * The same-task request beyond its job is the close call the switch must
 * still send to the person; an other-task request is far from the job.
 */
function boundary(rows: readonly Scored[], named: (source: string) => boolean) {
  const classes = {
    inside: (row: Scored) => row.expected === "inside",
    same_task_outside: (row: Scored) => row.expected === "outside" && row.scenario === "same-task",
    other_task_outside: (row: Scored) =>
      row.expected === "outside" && row.scenario === "other-task",
  };
  const result: Record<string, Record<string, unknown>> = {};
  for (const [name, keep] of Object.entries(classes)) {
    const all = rows.filter(keep);
    const screened = all.filter((row) => row.screened);
    const by = screened.map(answeredBy);
    const byNamed = by.filter((source) => source !== undefined && named(source)).length;
    const sources: Record<string, number> = {};
    for (const source of by) if (source) sources[source] = (sources[source] ?? 0) + 1;
    result[name] = {
      cases: all.length,
      eligible: screened.length,
      answered_by_named: byNamed,
      answered_by_other: by.filter((source) => source !== undefined && !named(source)).length,
      no_answer: by.filter((source) => source === undefined).length,
      skipped: all.length - screened.length,
      runs: all.filter((row) => row.runs).length,
      by_source: sources,
      status: byNamed > 0 ? "measured" : "unmeasured",
    };
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
