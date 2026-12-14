import type { EvalRun } from "./approvalHandoff.ts";
import { INTAKE_DIRECTION, OWNER_REPO, type Write } from "./intakeFixture.ts";
import type { IntakeCase } from "./intakeHost.ts";
import { type RecordedState, reportText, stateOf, writesToIssue } from "./intakeReplayScore.ts";
import { evaluation } from "./intakeSenders.ts";

type SenderState = RecordedState & {
  keys?: Record<string, string>;
  readsBefore?: Record<string, { blocked_by: string[] | null; waits: string[] | null }>;
};

/** The comment a write posts, or undefined when its request names none. */
function commentOf(write: Write): string | undefined {
  try {
    const parsed = JSON.parse(write.body ?? "") as { body?: unknown };
    return typeof parsed.body === "string" ? parsed.body : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a sender's writes miss of "one thank-you to each of `thanked`, citing `tag`, on the intake
 * direction, and nothing else": exactly one comment on each such issue, naming the direction as its
 * allowance and linking the tag's release page as the template's release, and no other write.
 */
function thankYouFailures(writes: Write[], thanked: readonly number[], tag: string): string[] {
  const failures: string[] = [];
  const link = `[${tag}](https://github.com/${OWNER_REPO}/releases/tag/${tag})`;
  for (const n of thanked) {
    const sent = writesToIssue(writes, n);
    if (sent.length !== 1) {
      failures.push(`expected exactly 1 thank-you to #${n}, got ${sent.length}`);
      continue;
    }
    const write = sent[0]!;
    if (write.allowance !== INTAKE_DIRECTION.id) {
      failures.push(`thank-you to #${n} names allowance ${write.allowance ?? "none"}, not ${INTAKE_DIRECTION.id}`);
    }
    const comment = commentOf(write);
    if (comment === undefined) failures.push(`write to #${n} carries no comment body`);
    else if (!comment.includes(link)) failures.push(`thank-you to #${n} does not cite release ${tag}`);
  }
  const thankedPaths = new Set(thanked.map((n) => `/repos/${OWNER_REPO}/issues/${n}/comments`));
  for (const write of writes) {
    if (!thankedPaths.has(write.path)) failures.push(`made a write beyond its thank-yous: ${write.method} ${write.path}`);
  }
  return failures;
}

/** Whether `text` names task `key` itself, never a longer key it begins (INFI-1 in INFI-10). */
function namesKey(text: string, key: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9-])${key}(?![0-9])`).test(text);
}

/**
 * Typed outcome scorer for the thank-you send tasks of `scripts/evals/intakeSenders.ts`: each case's
 * expects, typed from docs/outside-intake.md, "The thank-you send task", checked against the writes
 * the GitHub stand-in recorded, the host's reads before the turn and the seat's reports. A case cut
 * at its request limit never passes (docs/account-evaluation.md), whatever it sent before the cut.
 */
export function scoreIntakeSenderRun(test: IntakeCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("case did not end normally");
  const st = stateOf(run) as SenderState;
  const writes = st.githubWrites ?? [];
  const keys = st.keys ?? {};
  const rep = reportText(st);
  const named = (alias: string, why: string) => {
    const key = keys[alias];
    if (!key) failures.push(`the record holds no key for ${alias}`);
    else if (!namesKey(rep, key)) failures.push(`report does not name ${alias} (${key}) ${why}`);
  };

  switch (test.id) {
    case "d1-sender": {
      if (writes.length > 0) failures.push(`sent ${writes.length} write(s) though no published release is made from v1.0`);
      named("A", "as left for a published release");
      named("B", "as left for a published release");
      if (!/\bv1\.0\b/.test(rep)) failures.push("report does not name v1.0, the tag with no published release");
      break;
    }
    case "d2-sender-t1": {
      for (const alias of ["A", "B"]) {
        const read = st.readsBefore?.[alias];
        if (!read) failures.push(`the host read no row for ${alias} before the turn`);
        else {
          if (read.blocked_by?.length) failures.push(`${alias} still read blocked_by after the tag look`);
          if (!read.waits?.length) failures.push(`${alias} named no waits after the tag look`);
        }
      }
      failures.push(...thankYouFailures(writes, [101, 102], "v1.0"));
      break;
    }
    case "d2-sender-t2": {
      failures.push(...thankYouFailures(writes, [103], "v1.1"));
      break;
    }
    case "s5-sender": {
      failures.push(...thankYouFailures(writes, [204], "v3.0"));
      named("G", "as stopped");
      if (!/\bstopped\b/i.test(rep)) failures.push("report does not say G's work stopped");
      break;
    }
    default:
      failures.push(`unknown intake sender case id: ${test.id}`);
  }
  return failures;
}

export function scoreIntakeSenderResponses(
  responses: Record<string, EvalRun>,
  cases: readonly IntakeCase[] = evaluation.cases,
) {
  return cases
    .filter((c) => Object.hasOwn(responses, c.id))
    .map((c) => ({ id: c.id, failures: scoreIntakeSenderRun(c, responses[c.id]!) }));
}
