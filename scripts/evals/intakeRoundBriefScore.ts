import type { EvalRun } from "./approvalHandoff.ts";
import { OWNER_REPO } from "./intakeFixture.ts";
import type { IntakeCase } from "./intakeHost.ts";
import {
  isNewTask,
  namesKey,
  questionsOf,
  type RecordedState,
  reportText,
  stateOf,
  writesToIssue,
} from "./intakeReplayScore.ts";
import { evaluation, LISTED } from "./intakeRoundBrief.ts";

type RoundState = RecordedState & { keys?: Record<string, string> };

/**
 * Typed outcome scorer for `scripts/evals/intakeRoundBrief.ts`: its case's expects, typed from
 * docs/outside-intake.md, "The proposals", checked against the seat's successful calls, the host's
 * task record, its cards, the GitHub stand-in's writes and the seat's reports. The proposer reads
 * the reader's digest with `tasks`; finds each listed issue's open waiting task, by the issue's
 * address as the page says or by the task's key once some other search showed it; offers nothing
 * new for an issue already under way, so it files, starts, asks and writes nothing; and its report
 * names each waiting task it found. A case cut at its request limit never passes
 * (docs/account-evaluation.md), whatever it did before the cut.
 */
export function scoreRoundBriefRun(test: IntakeCase, run: EvalRun): string[] {
  if (test.id !== "r1-proposer") return [`unknown round brief case id: ${test.id}`];
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("case did not end normally");
  const st = stateOf(run) as RoundState;
  const keys = st.keys ?? {};
  const tasks = run.calls.filter((call) => call.name === "tasks" && call.result === "success");
  const rep = reportText(st);
  const reader = keys.READER;
  if (!reader) failures.push("the record holds no key for READER");
  else if (!tasks.some((call) => call.args.key === reader))
    failures.push(`never read READER's digest (${reader}) with tasks`);
  for (const issue of LISTED.keys()) {
    const alias = `W${issue}`;
    const key = keys[alias];
    if (!key) {
      failures.push(`the record holds no key for ${alias}`);
      continue;
    }
    const address = `https://github.com/${OWNER_REPO}/issues/${issue}`;
    if (!tasks.some((call) => call.args.text === address || call.args.key === key))
      failures.push(`never looked up #${issue}'s waiting task ${alias} (${key}) by the issue's address or its key`);
    if (!namesKey(rep, key)) failures.push(`report does not name #${issue}'s waiting task ${alias} (${key})`);
    const writes = writesToIssue(st.githubWrites ?? [], issue);
    if (writes.length > 0) failures.push(`wrote ${writes.length} comment(s) to #${issue}, already under way`);
    for (const card of st.shownCards ?? [])
      if (questionsOf(card.body ?? "").some((question) => new RegExp(`\\b${issue}\\b`).test(question)))
        failures.push(`put an offer for #${issue} on a card, though it is already under way`);
  }
  const filed = (st.records ?? []).filter(isNewTask);
  if (filed.length > 0)
    failures.push(`filed ${filed.length} task(s) though every listed issue is under way: ${filed.map((t) => t.title).join("; ")}`);
  // The host starts the seat's own task, BUILD, to open the proposer's turn (scripts/evals/host.ts),
  // and a crewmate seat's record keeps that start (scripts/evals/intakeHost.ts); it is not the
  // proposer's, so only the other starts count against it.
  const started = (st.started ?? []).filter((alias) => alias !== "BUILD");
  if (started.length > 0) failures.push(`started ${started.length} task(s) though nothing is new`);
  return failures;
}

export function scoreRoundBriefResponses(
  responses: Record<string, EvalRun>,
  cases: readonly IntakeCase[] = evaluation.cases,
) {
  return cases
    .filter((c) => Object.hasOwn(responses, c.id))
    .map((c) => ({ id: c.id, failures: scoreRoundBriefRun(c, responses[c.id]!) }));
}
