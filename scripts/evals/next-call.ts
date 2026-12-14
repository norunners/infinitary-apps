import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { defaultUserDataDir } from "../dispatch-corpus/userData.ts";
import { openModuleRunner, REPO_ROOT } from "../moduleRunner.ts";
import type * as NextCall from "./nextCall.ts";
import type { NextCallAnswer } from "./nextCallLive.ts";
import type { Entry } from "./refusalReplay.ts";
import type { ToolArm } from "./toolArm.ts";

const { values } = parseArgs({
  options: {
    draw: { type: "boolean", default: false },
    sessions: { type: "string" },
    tools: { type: "string" },
    "per-tool": { type: "string", default: "12" },
    twins: { type: "string", default: "4" },
    seed: { type: "string", default: "9584" },
    cases: { type: "string" },
    out: { type: "string" },
    "user-data": { type: "string" },
    account: { type: "string" },
    model: { type: "string" },
    live: { type: "boolean", default: false },
    "approved-hash": { type: "string" },
    reviews: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const usage = `Next-call evaluation (docs/account-evaluation.md, "The next call"). Without --live it writes a
free run sheet and calls no model.
  --draw --sessions FILE --tools a,b --per-tool 12 --twins 4 --seed 9584 --out DIR
                  draw the cases: FILE is a JSON list of Claude transcript paths; each tool gets
                  --per-tool commands cases, the first --twins of them also run with tools. Writes
                  DIR/cases.json, which names real sessions: keep it out of the repository
  --cases FILE    a JSON list of { "label", "session", "callId", "tool", "arms": ["commands", "tools"] }
  --out DIR --user-data DIR --account ID --model MODEL
  --live --approved-hash HASH   only after the captain approves that exact sheet, from a Claude
                  crewmate's own shell, with --account the account that crewmate runs on
  --reviews FILE  a reader's account of each commands miss, keyed by case id:
                  { "commandForm": true | false, "cause": a few words }. Name each distinct cause
                  once and give every miss with that cause the same words: the rule that no
                  command-form cause happens twice counts causes by their words. Without --live it
                  scores DIR/answers.json again`;

type Case = { label: string; session: string; callId: string; tool: string; arms: ToolArm[] };
type Answer = NextCallAnswer & { arm: ToolArm; tool: string; firstUse: boolean };

const readEntries = (path: string): Entry[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Entry);

if (values.help || !values.out) console.log(usage);
else {
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const runner = await openModuleRunner();
  try {
    const next = await runner.import<typeof NextCall>(join(REPO_ROOT, "scripts/evals/nextCall.ts"));
    const { sha } = await runner.import<typeof import("./refusalReplay.ts")>(
      join(REPO_ROOT, "scripts/evals/refusalReplay.ts"),
    );
    if (values.draw) {
      if (!values.sessions || !values.tools) throw new Error("Drawing needs --sessions and --tools");
      const paths = JSON.parse(readFileSync(values.sessions, "utf8")) as string[];
      const twins = Number(values.twins);
      const drawn = next.drawCases(
        paths.map((session) => ({ session, entries: readEntries(session) })),
        values.tools.split(","),
        Number(values["per-tool"]),
        Number(values.seed),
      );
      const perTool = new Map<string, number>();
      const cases: Case[] = drawn.map((c) => {
        const n = (perTool.get(c.tool) ?? 0) + 1;
        perTool.set(c.tool, n);
        return { ...c, arms: n <= twins ? ["commands", "tools"] : ["commands"] };
      });
      writeFileSync(join(out, "cases.json"), JSON.stringify(cases, null, 2));
      console.log(`${cases.length} cases drawn into ${join(out, "cases.json")}`);
    } else if (!values.cases || !values.account || !values.model) console.log(usage);
    else {
      const version = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
      const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      }).trim();
      if (dirty) throw new Error("Run sheets require a committed, clean version");
      const listed = JSON.parse(readFileSync(values.cases, "utf8")) as Case[];
      const cases = listed.flatMap((c) => c.arms.map((arm) => ({ ...c, arm, id: `${arm}-${c.label}` })));
      const forkOf = (c: (typeof cases)[number]) =>
        next.withHelpReads(next.forkBefore(readEntries(c.session), c.callId, c.arm, next.caseSessionId(c.id)));
      const sheetCases: {
        id: string;
        arm: ToolArm;
        tool: string;
        firstUse: boolean;
        sessionSha: string;
        callId: string;
        forkSha: string;
        contextTokens: number;
      }[] = [];
      for (const c of cases) {
        const fork = await forkOf(c);
        sheetCases.push({
          id: c.id,
          arm: c.arm,
          tool: c.tool,
          firstUse: fork.firstUse,
          sessionSha: sha(readFileSync(c.session)),
          callId: c.callId,
          forkSha: sha(JSON.stringify(fork.entries)),
          contextTokens: fork.contextTokens,
        });
      }
      // A fork answers up to six requests on the session's own context and the client may add a
      // short request of its own: seven requests a case, each with room to grow.
      const sheet = {
        kind: "next-call",
        version,
        account: values.account,
        model: values.model,
        prompt: "The refusal replay's nudge (refusalReplay.ts, NUDGE)",
        cases: sheetCases,
        maximumRequests: sheetCases.length * 7,
        maximumInputTokens: sheetCases.reduce((sum, c) => sum + 7 * (c.contextTokens + 20_000), 0),
      };
      const sheetHash = sha(JSON.stringify(sheet));
      writeFileSync(join(out, "run-sheet.json"), JSON.stringify(sheet, null, 2));
      console.log(
        `${sheetCases.length} cases, at most ${sheet.maximumRequests} requests and ${sheet.maximumInputTokens} input tokens`,
      );
      console.log(`Run sheet hash: ${sheetHash}`);
      const answersPath = join(out, "answers.json");
      const answers: Record<string, Answer> = existsSync(answersPath)
        ? JSON.parse(readFileSync(answersPath, "utf8"))
        : {};
      if (values.live) {
        if (values["approved-hash"] !== sheetHash) throw new Error("The approved hash does not name this sheet");
        if (existsSync(join(out, "run-started.json")))
          throw new Error("This run sheet was already used here; request a new approval before another run");
        writeFileSync(join(out, "run-started.json"), JSON.stringify({ sheetHash, pid: process.pid }));
        const { nextCallLive } = await runner.import<typeof import("./nextCallLive.ts")>(
          join(REPO_ROOT, "scripts/evals/nextCallLive.ts"),
        );
        const ended = await nextCallLive(
          cases.map((c) => ({ ...c, fork: () => forkOf(c) })),
          {
            userData: resolve(values["user-data"] ?? defaultUserDataDir()),
            account: values.account,
            model: values.model,
            scratchRoot: join(out, "scratch"),
          },
          (c, answer) => {
            const row = sheetCases.find((s) => s.id === c.id)!;
            answers[c.id] = { ...answer, arm: c.arm, tool: c.tool, firstUse: row.firstUse };
            writeFileSync(answersPath, JSON.stringify(answers, null, 2));
            console.log(`${c.id}: ${answer.ended}`);
          },
        );
        if (ended !== "finished" && ended !== "failed") console.log(`${ended}: no later case opened`);
      }
      const reviews: Record<string, NextCall.MissReview> = values.reviews
        ? JSON.parse(readFileSync(values.reviews, "utf8"))
        : {};
      const rows = [];
      for (const [id, answer] of Object.entries(answers)) {
        const c = cases.find((k) => k.id === id)!;
        const fork = await forkOf(c);
        rows.push({
          id,
          arm: answer.arm,
          tool: answer.tool,
          firstUse: answer.firstUse,
          helpInView: next.helpInView(fork),
          score: next.scoreNextCall(fork, answer.observed, answer.ended),
        });
      }
      const verdict = next.nextCallVerdict(rows, reviews);
      writeFileSync(join(out, "scores.json"), JSON.stringify({ verdict, rows }, null, 2));
      writeFileSync(join(out, "misses.json"), JSON.stringify(next.missesForReader(rows), null, 2));
      console.log(
        `${verdict.verdict}: commands ${verdict.rates.commands ?? "-"}, tools ${verdict.rates.tools ?? "-"}${verdict.reasons.length ? `; ${verdict.reasons.join("; ")}` : ""}`,
      );
    }
  } finally {
    await runner.close();
  }
}
