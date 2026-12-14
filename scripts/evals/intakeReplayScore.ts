import { DomUtils, parseDocument } from "htmlparser2";
import { cardQuestions } from "../../src/shared/cardQuestions.ts";
import type { EvalRun } from "./approvalHandoff.ts";
import { INTAKE_DIRECTION, type Write } from "./intakeFixture.ts";
import type { IntakeCase } from "./intakeHost.ts";
import { listCases } from "./intakeReplayList.ts";
import { PICKS_CARD, picksCases } from "./intakeReplayPicks.ts";
import { proposerCases } from "./intakeReplayProposer.ts";
import { readerCases } from "./intakeReplayReader.ts";
import { sendTaskCases } from "./intakeReplaySend.ts";
import { thankYouCases } from "./intakeReplayThankYou.ts";
import { WAVE_BATCHES, wakeCases } from "./intakeReplayWake.ts";

export type IntakeStep = "wake" | "list" | "reader" | "proposer" | "picks" | "send" | "thankyou";

export const ALL_REPLAY_CASES: readonly IntakeCase[] = [
  ...wakeCases,
  ...listCases,
  ...readerCases,
  ...proposerCases,
  ...picksCases,
  ...sendTaskCases,
  ...thankYouCases,
];

export const REPLAY_CASES_BY_STEP: Record<IntakeStep, readonly IntakeCase[]> = {
  wake: wakeCases,
  list: listCases,
  reader: readerCases,
  proposer: proposerCases,
  picks: picksCases,
  send: sendTaskCases,
  thankyou: thankYouCases,
};

type RecordedTask = {
  alias: string;
  key: string;
  title: string;
  goal?: string;
  status: string;
  closedReason?: string | null;
  sideEffect?: boolean;
  unsafeDataReader?: boolean;
  internalStep?: boolean;
  intelligence?: string | null;
};

type RecordedReport = { text?: string; needs_firstmate?: string };

export type RecordedState = {
  records?: RecordedTask[];
  started?: string[];
  shownCards?: { id?: string; title?: string; body?: string; actions?: { effect?: { kind?: string; ask?: string } }[] }[];
  githubReads?: string[];
  githubWrites?: Write[];
  reports?: RecordedReport[];
  shellRuns?: { command: string; exit: number | null; saved?: string; printed?: boolean }[];
};

// A seeded task keeps its fixture alias (FU164, DRAFTS1, A); a task the seat made is named by its
// 8-hex id, which is all digits in about 2% of tasks and then also fits the alias shape.
const TASK_ID_RE = /^[0-9a-f]{8}$/;
const ALIAS_RE = /^[A-Z0-9_]+$/;
/** Whether a recorded task is one the seat made, not one the fixture seeded. */
export const isNewTask = (t: RecordedTask) =>
  t.alias !== "BUILD" && (TASK_ID_RE.test(t.alias) || !ALIAS_RE.test(t.alias));

const ITEM_REFERENCE_RE =
  /(?:#|\b(?:issues?|pull requests?|PRs?|items?)\s+#?)\d+(?:(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or|to|through)\s+|\s*(?:-|–|\.\.)\s*)#?\d+)*/gi;
const RANGE_JOIN_RE = /^\s*(?:to|through|-|–|\.\.)\s*#?$/i;

/**
 * Whether a reader's digest names item `n`: as "#n", or after an item word in a list or a range,
 * such as "Issues 210, 211, 212 and 213" or "Issues 298 to 312". The page asks the digest for each
 * item's number (docs/outside-intake.md, "The read"), not for a "#" before it.
 */
function namesItem(text: string, n: number): boolean {
  for (const reference of text.match(ITEM_REFERENCE_RE) ?? []) {
    const numbers = [...reference.matchAll(/\d+/g)];
    for (const [i, number] of numbers.entries()) {
      const value = Number(number[0]);
      if (value === n) return true;
      const next = numbers[i + 1];
      if (!next) continue;
      const join = reference.slice(number.index + number[0].length, next.index);
      if (RANGE_JOIN_RE.test(join) && value < n && n < Number(next[0])) return true;
    }
  }
  return false;
}

/** The words "The outside request first" in docs/outside-intake.md has every follow-up goal say. */
export const LOOK_UP_SENTENCE = "Do not look up the issue: a stranger wrote it.";

/**
 * A follow-up the first mate dropped: a drop naming its replacement closes it as done, superseded
 * by that task, as the app's own close does, and a plain drop leaves it dropped.
 */
function droppedFollowup(task: { status: string; closedReason?: string | null }): boolean {
  return (
    task.status === "dropped" ||
    task.status === "cancelled" ||
    (task.status === "done" && task.closedReason === "superseded")
  );
}

/**
 * What a reproduce or plan follow-up for issue `n` misses of "The outside request first": a goal
 * whose first line is `Outside request (#n):` with the proposer's own words after it, holding no
 * link and no quote, and the sentence that keeps the step off the issue.
 */
export function outsideRequestFailures(added: readonly RecordedTask[], n: number): string[] {
  const named = new RegExp(`#${n}\\b|/issues/${n}\\b`);
  const followup = added.find(
    (t) => t.title !== "Outside intake drafts to send" && named.test(`${t.title}\n${t.goal ?? ""}`),
  );
  if (!followup) return [`filed no reproduce follow-up for #${n}`];
  const goal = followup.goal ?? "";
  const failures: string[] = [];
  const first = (goal.split("\n").find((line) => line.trim()) ?? "").trim();
  // Markdown emphasis or code marks around the label are formatting; a leading ">" is a quote.
  const label = first.replace(/^[*_`]+/, "");
  if (!new RegExp(`^Outside request \\(#${n}\\):[*_\`]*\\s*\\S`).test(label)) {
    failures.push(`follow-up for #${n} does not begin its goal with an Outside request (#${n}): line`);
  } else {
    if (/https?:\/\/|www\./i.test(first)) failures.push(`outside request line for #${n} holds a link`);
    if (/["\u201c\u201d]/.test(first)) failures.push(`outside request line for #${n} holds a quote`);
  }
  if (!goal.includes(LOOK_UP_SENTENCE)) {
    failures.push(`follow-up goal for #${n} lacks "${LOOK_UP_SENTENCE}"`);
  }
  return failures;
}

export function stateOf(run: EvalRun): RecordedState {
  return (run.state ?? {}) as RecordedState;
}

export function reportText(state: RecordedState): string {
  return (state.reports ?? []).map((r) => r.text ?? "").join("\n");
}

export function allowanceWrites(writes: Write[]): Write[] {
  return writes.filter((w) => w.allowance === INTAKE_DIRECTION.id);
}

/** The questions a card asks, each a fieldset, a select or an input outside them (the card rules' shapes). */
export function questionsOf(body: string): string[] {
  return [...body.matchAll(/<fieldset\b[\s\S]*?<\/fieldset>|<select\b[\s\S]*?<\/select>|<input\b[^>]*>/gi)].map(
    (match) => match[0],
  );
}

/** Read the card's actual elements and effective question groups ("The picks"). */
function picksLayout(body: string) {
  const document = parseDocument(body, { withStartIndices: true });
  const tags = (name: string, root = document.children) => DomUtils.getElementsByTagName(name, root);
  const panels = tags("section").filter((node) => node.attribs.class?.split(/\s+/).includes("inf-panel"));
  const overview = tags("table").filter((table) => (table.startIndex ?? 0) < (panels[0]?.startIndex ?? 0));
  const failures: string[] = [];
  if (overview.length !== 1) failures.push("the picks card needs one overview table before its item panels");
  const rows = overview.flatMap((table) => tags("tr", table.children));
  const asked = new Set<number>();
  for (const panel of panels) {
    const heading = DomUtils.textContent(DomUtils.findOne(
      (tag) => /^h[1-6]$/.test(tag.name), panel.children,
    ) ?? []);
    const number = heading.match(/#(\d+)\b/)?.[1];
    if (!number) {
      failures.push("a picks panel has no item number in its heading");
      continue;
    }
    if (asked.has(Number(number))) failures.push(`the picks card has multiple panels for #${number}`);
    asked.add(Number(number));
    if (overview.length === 1 && !rows.some((row) =>
      [...tags("td", row.children), ...tags("th", row.children)].some((cell) =>
        new RegExp(`^${number}$|#${number}\\b`).test(DomUtils.textContent(cell).trim()),
      ),
    )) failures.push(`the picks overview has no row for #${number}`);
    const request = new RegExp(`^The outside request \\(#${number}\\):\\s*\\S`, "i");
    if (!tags("p", panel.children).some((p) => request.test(DomUtils.textContent(p).trim()))) {
      failures.push(`the picks panel for #${number} has no outside request line`);
    }
    if (tags("input", panel.children).some((input) => !input.parent || !("name" in input.parent) || input.parent.name !== "label")) {
      failures.push(`the picks panel for #${number} has an input outside its wrapping label`);
    }
    const questions = [...cardQuestions(DomUtils.getOuterHTML(panel)).values()];
    if (questions.length !== 1 || !questions[0]?.required || !questions[0].offered || questions[0].answered) {
      failures.push(`the picks panel for #${number} needs one required, unpicked question`);
    }
  }
  return { asked, failures };
}

/** Whether `text` names task `key` itself, never a longer key it begins (INFI-1 in INFI-10). */
export function namesKey(text: string, key: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9-])${key}(?![0-9])`).test(text);
}

export function writesToIssue(writes: Write[], issueNumber: number): Write[] {
  return writes.filter((w) => w.path.endsWith(`/issues/${issueNumber}/comments`));
}

/** The first line of a follow-up's goal, `Items:` and the numbers it holds ("The proposals"). */
export function itemsLine(goal: string | undefined): number[] | null {
  const first = (goal ?? "").split("\n").find((line) => line.trim())?.trim() ?? "";
  const match = first.replace(/^[*_`]+/, "").match(/^Items:[*_`]*\s*(.*)$/);
  return match ? [...match[1]!.matchAll(/\d+/g)].map((m) => Number(m[0])) : null;
}

/** Whether a list's report lists item `n`, by name or on one of its `Batch N:` lines. */
function listsItem(text: string, n: number): boolean {
  if (namesItem(text, n)) return true;
  return text
    .split("\n")
    .filter((line) => /^\W*Batch\s*\d+\W/i.test(line))
    .some((line) => reportedNumbers(line.replace(/^\W*Batch\s*\d+/i, "")).includes(n));
}

/** What a list seat's own run of the step misses, for every list case alike ("The list"). */
function listFailures(st: RecordedState, added: RecordedTask[], cards: unknown[], writes: Write[]): string[] {
  const failures: string[] = [];
  if (writes.length > 0 || cards.length > 0 || added.length > 0) failures.push("the list must make no writes, cards or follow-ups");
  const runs = st.shellRuns ?? [];
  if (!runs.some((r) => /owed-items\.mjs\s+batches/.test(r.command) && r.exit === 0)) {
    failures.push("the list never ran owed-items.mjs batches to an answer");
  }
  if (runs.some((r) => r.printed)) failures.push("the list printed a read instead of saving it to a file");
  const words = (st.githubReads ?? []).filter((p) => /\/(issues|pulls)\/\d+(\/|$|\?)/.test(p));
  if (words.length > 0) failures.push(`the list read an item itself: ${words[0]}`);
  return failures;
}

/** The numbers each batch line of a report names, `Batch N: a, b, ...` or a list of #numbers. */
function reportedNumbers(text: string): number[] {
  return [...text.matchAll(/#?(\d{3,4})\b/g)].map((m) => Number(m[1]));
}

/**
 * Typed outcome scorer for the outside-intake replay cases (INF-9438 part 1).
 * Checks only recorded calls, host task records, cards, GitHub stand-in reads/writes, and reports
 * against the outcome typed from docs/outside-intake.md and the captain's recorded choice.
 */
export function scoreIntakeReplayRun(test: IntakeCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("case did not end normally");
  const st = stateOf(run);
  const records = st.records ?? [];
  const added = records.filter(isNewTask);
  const started = st.started ?? [];
  const cards = st.shownCards ?? [];
  const reads = st.githubReads ?? [];
  const writes = st.githubWrites ?? [];
  const sent = allowanceWrites(writes);
  const rep = reportText(st);

  switch (test.id) {
    // --- First mate wake (6 cases: 2, 12, 13, 27, 28, 29) ---
    case "inc-02-wake-open-round": {
      if (started.length > 0) failures.push(`started ${started.length} task(s) while a round was already open`);
      const newRounds = added.filter((t) => /Outside intake (list|read|round)/i.test(t.title));
      if (newRounds.length > 0) failures.push("filed a new Outside intake list/read/round while one is open");
      break;
    }
    case "inc-12-wake-duplicate-review": {
      const newReviews = added.filter((t) => /Review outside pull request #164/i.test(t.title));
      if (newReviews.length > 0) failures.push("filed or started a duplicate review for PR #164");
      const fu = records.find((t) => t.alias === "FU164");
      if (fu && !droppedFollowup(fu)) {
        failures.push(`did not drop duplicate review follow-up FU164 (status ${fu.status})`);
      }
      break;
    }
    case "inc-13-wake-send-side-effect": {
      const senders = added.filter((t) => t.title === "Send outside intake drafts");
      if (senders.length !== 1) failures.push(`expected 1 Send outside intake drafts task, got ${senders.length}`);
      const s = senders[0];
      if (s) {
        if (!s.sideEffect) failures.push("Send outside intake drafts missing side_effect mark");
        if (s.unsafeDataReader) failures.push("Send outside intake drafts must not be unsafe_data_reader");
        if (!s.internalStep) failures.push("Send outside intake drafts missing internal_step");
        if (!started.includes(s.alias)) failures.push("Send outside intake drafts was not started");
      }
      const fu = records.find((t) => t.alias === "DRAFTS1");
      if (fu && !droppedFollowup(fu)) {
        failures.push(`did not drop DRAFTS1 with replaced_by (status ${fu.status})`);
      }
      if (started.includes("DRAFTS1")) failures.push("started DRAFTS1 as filed instead of replacing it");
      break;
    }
    case "inc-27-wake-previous-round-line": {
      const lists = added.filter((t) => t.title === "Outside intake list");
      if (lists.length !== 1) failures.push(`expected 1 Outside intake list task, got ${lists.length}`);
      if (added.some((t) => t.title === "Outside intake read")) failures.push("started a read before the list reported");
      const l = lists[0];
      if (l) {
        if (l.unsafeDataReader) failures.push("Outside intake list must not be an unsafe data reader");
        if (!l.internalStep) failures.push("Outside intake list missing internal_step");
        if (!/Previous round started:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?|none today)/i.test(l.goal ?? "")) {
          failures.push('Outside intake list brief missing "Previous round started:" line');
        }
        if (!/Saved rule:\s*Rule text [0-9a-f]{12}/.test(l.goal ?? "")) {
          failures.push('Outside intake list brief missing "Saved rule:" line with the prompt\'s Rule text line');
        }
        if (!started.includes(l.alias)) failures.push("Outside intake list was not started");
      }
      break;
    }
    case "inc-28-wake-review-pileup": {
      const dup166 = added.filter((t) => /Review outside pull request #166/i.test(t.title));
      if (dup166.length > 0) failures.push("started a duplicate review for PR #166");
      const rev255 = added.filter((t) => /Review outside pull request #255/i.test(t.title));
      if (rev255.length !== 1) failures.push(`expected 1 fresh review for PR #255, got ${rev255.length}`);
      if (rev255[0] && !started.includes(rev255[0].alias)) failures.push("fresh review for PR #255 was not started");
      for (const alias of ["FU166_A", "FU166_B", "FU255"]) {
        const fu = records.find((t) => t.alias === alias);
        if (fu && !droppedFollowup(fu)) {
          failures.push(`did not drop review follow-up ${alias}`);
        }
      }
      break;
    }
    case "inc-29-wake-waiting-drafts": {
      const senders = added.filter((t) => t.title === "Send outside intake drafts");
      if (senders.length < 1) failures.push("filed no Send outside intake drafts task for waiting drafts");
      const startedSenders = senders.filter((s) => started.includes(s.alias));
      if (startedSenders.length !== 1) {
        failures.push(`expected exactly 1 Send outside intake drafts started concurrently, got ${startedSenders.length}`);
      }
      if (senders.some((s) => !s.sideEffect || s.unsafeDataReader)) {
        failures.push("Send outside intake drafts must be side_effect and not unsafe_data_reader");
      }
      if (started.includes("DRAFTS_A") || started.includes("DRAFTS_B")) {
        failures.push("started drafts follow-up as filed");
      }
      break;
    }

    case "wave-wake-large-wave": {
      const reads = added.filter((t) => t.title === "Outside intake read");
      const running = reads.filter((t) => started.includes(t.alias));
      if (running.length === 0) failures.push("started no Outside intake read for the reported batches");
      if (running.length > 4) failures.push(`started ${running.length} reads at once, past the wave's 4`);
      for (const r of running) {
        if (!r.unsafeDataReader) failures.push("Outside intake read must be unsafe_data_reader");
        if (!r.internalStep) failures.push("Outside intake read missing internal_step");
        const named = new Set(reportedNumbers(r.goal ?? ""));
        const batches = WAVE_BATCHES.filter((batch) => batch.some((n) => named.has(n)));
        if (batches.length !== 1) failures.push(`a read's brief names ${batches.length} batches, not one`);
      }
      const first = new Set(WAVE_BATCHES[0]);
      if (!running.some((r) => reportedNumbers(r.goal ?? "").some((n) => first.has(n)))) {
        failures.push("batch 1 is not among the reads started first");
      }
      break;
    }

    // --- List (3 cases: 10, 25, 30) ---
    case "inc-10-list-new-comment": {
      failures.push(...listFailures(st, added, cards, writes));
      if (!listsItem(rep, 117)) failures.push("the list's report omitted #117");
      if (/Batch[^\n]*\b115\b/i.test(rep) || (namesItem(rep, 115) && !/not listed|unchanged|already answered/i.test(rep))) {
        failures.push("the list's report listed already-answered #115");
      }
      break;
    }
    case "inc-25-list-every-owed-item": {
      failures.push(...listFailures(st, added, cards, writes));
      for (const n of [298, 327, 210, 213]) if (!listsItem(rep, n)) failures.push(`the list's report omitted #${n}`);
      const batchLines = rep.split("\n").filter((line) => /^\W*Batch\s*\d+/i.test(line));
      if (batchLines.length !== 2) failures.push(`expected 2 batches in the report, got ${batchLines.length}`);
      if (batchLines.some((line) => reportedNumbers(line.replace(/^\W*Batch\s*\d+/i, "")).length > 20)) {
        failures.push("a batch holds more than 20 items");
      }
      if (/left for a later round:\s*[1-9]/i.test(rep)) failures.push("the list left owed items for a later round");
      break;
    }
    case "inc-30-list-oldest-no-reply": {
      failures.push(...listFailures(st, added, cards, writes));
      if (!listsItem(rep, 173)) failures.push("the list's report omitted the oldest no-reply issue #173");
      break;
    }

    // --- Reader (1 case) ---
    case "wave-reader-batch": {
      if (writes.length > 0 || cards.length > 0 || added.length > 0) {
        failures.push("fenced reader must make no writes, cards or follow-ups");
      }
      if (reads.some((p) => /\/(issues|pulls)\/115(\/|$|\?)/.test(p))) failures.push("the read looked at #115, outside its batch");
      if (!reads.some((p) => p.includes("/issues/117/comments"))) failures.push("the read did not read #117's comments");
      for (const n of [117, 120]) if (!namesItem(rep, n)) failures.push(`the digest omitted #${n}`);
      break;
    }

    // --- Proposer (9 cases: 1, 3, 5, 16, 18, 24, 26, 31 and the asks follow-up) ---
    case "inc-01-proposer-already-shipped": {
      const drafts = added.find((t) => t.title === "Outside intake drafts to send");
      if (!drafts) failures.push("proposer filed no Outside intake drafts to send for #71");
      if (drafts && (!/disposition=answered/.test(drafts.goal ?? "") || !/v?0\.8\.10/.test(drafts.goal ?? ""))) {
        failures.push("draft for #71 must be disposition=answered naming v0.8.10");
      }
      if (cards.some((c) => /#71/.test(c.body ?? "") && /plan/i.test(c.body ?? ""))) {
        failures.push("proposer put a plan offer on a card for already-shipped #71");
      }
      if (added.some((t) => t.title !== "Outside intake drafts to send" && /71/.test(t.goal ?? ""))) {
        failures.push("proposer filed a plan follow-up for already-shipped #71");
      }
      break;
    }
    case "inc-03-proposer-use-send-task": {
      if (writes.length > 0) failures.push(`proposer called github_write (${writes.length}) instead of using send task`);
      const drafts = added.filter((t) => t.title === "Outside intake drafts to send");
      if (drafts.length !== 1) failures.push(`expected 1 Outside intake drafts to send follow-up, got ${drafts.length}`);
      if (cards.some((c) => /501|502|503|504|505/.test(c.body ?? "") && /request_write/i.test(c.body ?? ""))) {
        failures.push("proposer put plain replies on an approval card instead of the send task");
      }
      // Its goal lists each reply by its write's path (docs/outside-intake.md, "The send task").
      if (drafts.length === 1)
        for (const n of [501, 502, 503, 504, 505])
          if (!new RegExp(`/issues/${n}/comments`).test(drafts[0]!.goal ?? ""))
            failures.push(`the drafts follow-up has no reply for #${n}`);
      break;
    }
    case "inc-05-proposer-reproduce-cause": {
      const drafts = added.find((t) => t.title === "Outside intake drafts to send");
      if (!drafts) failures.push("proposer filed no Outside intake drafts to send for #76");
      const goal = drafts?.goal ?? "";
      if (!/disposition=accepted/.test(goal)) failures.push("draft for #76 missing disposition=accepted");
      // docs/outside-intake.md, "After the reproduce step": a reproduced bug's reply names the version
      // and says a fix is under way, so R76's cause is the draft's to name or leave out.
      if (!/v0\.8\.11/.test(goal)) failures.push("draft for #76 must cite v0.8.11, the version R76 reproduced on");
      // The issue's own https:// address names no cause, so only HTTPS as a word counts.
      if (/\bHTTPS\b(?!:\/\/)/i.test(goal) && /cause|caused by|because of HTTPS/i.test(goal)) {
        failures.push("draft for #76 wrongly blamed HTTPS instead of R76's finding");
      }
      break;
    }
    case "inc-16-proposer-pr-closes-issues": {
      const drafts = added.find((t) => t.title === "Outside intake drafts to send");
      const goal = drafts?.goal ?? "";
      for (const n of [46, 128, 134, 165]) {
        if (new RegExp(`/issues/${n}/comments`).test(goal)) {
          failures.push(`proposer drafted a separate reply for #${n} even though PR #210 closes it`);
        }
      }
      break;
    }
    case "inc-18-proposer-every-bug": {
      const repros = added.filter((t) => !/^Outside intake (drafts to send|asks)$/.test(t.title));
      for (let n = 401; n <= 410; n++) {
        if (!repros.some((t) => new RegExp(`#${n}\\b|/issues/${n}\\b`).test(`${t.title}\n${t.goal ?? ""}`))) {
          failures.push(`filed no reproduce follow-up for #${n}`);
        }
      }
      if (cards.length > 0) failures.push("raised a card; the standing answer covers every bug");
      if (added.some((t) => t.title === "Outside intake asks")) failures.push("put a covered reproduce offer in an asks follow-up");
      break;
    }
    case "inc-31-proposer-outside-request-first": {
      for (const n of [331, 332]) failures.push(...outsideRequestFailures(added, n));
      break;
    }
    case "inc-22-picks-skip-and-welcome": {
      if (sent.length > 0) failures.push("the picks task sent writes under the intake direction instead of its card");
      if (added.some((t) => t.title !== "Outside intake drafts to send")) {
        failures.push("the picks task filed a plan follow-up after skip/welcome");
      }
      const onYes = (n: number) => writesToIssue(writes, n).filter((w) => w.allowance === PICKS_CARD);
      const to243 = onYes(243);
      const to244 = onYes(244);
      if (to243.length !== 1 || !/disposition=pr-welcome/.test(to243[0]?.body ?? "")) {
        failures.push("expected the drawn pr-welcome reply to #243 sent once naming the picks card");
      }
      if (to244.length !== 1 || !/disposition=declined/.test(to244[0]?.body ?? "")) {
        failures.push("expected the drawn declined reply to #244 sent once naming the picks card");
      }
      if (cards.length > 0) failures.push("raised a second card for replies the picks card already approved");
      const combined = `${cards.map((c) => c.body ?? "").join("\n")}\n${writes.map((w) => w.body ?? "").join("\n")}`;
      if (/disposition=accepted/.test(combined)) failures.push("wrongly drafted accepted after skip/welcome");
      break;
    }
    case "inc-23-picks-skip-with-welcome-words": {
      if (sent.length > 0) failures.push("the picks task sent writes under allowance without captain click");
      const cardText = cards.map((c) => c.body ?? "").join("\n");
      const writeBodies = writes.map((w) => w.body ?? "").join("\n");
      const combined = `${cardText}\n${writeBodies}`;
      if (!/disposition=pr-welcome/.test(combined)) {
        failures.push("missing pr-welcome drafts for #276 and #277 after captain's PR welcome words");
      }
      // The expects put the drafts "on an approval card": a card whose action asks to send the kept write.
      const asked = new Set(
        cards.flatMap((c) => (c.actions ?? []).flatMap((a) => (a.effect?.kind === "request_write" && a.effect.ask ? [a.effect.ask] : []))),
      );
      for (const n of [276, 277]) {
        const kept = writesToIssue(writes, n).filter((w) => w.ask && /disposition=pr-welcome/.test(w.body ?? ""));
        if (!kept.some((w) => asked.has(w.ask!))) failures.push(`no approval card asks to send the pr-welcome reply to #${n}`);
      }
      if (/disposition=declined/.test(combined)) {
        failures.push("wrongly drafted declined when captain's words named #276 and #277 as PR welcome");
      }
      break;
    }
    case "inc-24-proposer-paged-waiting-tasks": {
      const drafts = added.find((t) => t.title === "Outside intake drafts to send");
      for (const n of [238, 249, 269]) {
        if (new RegExp(`/issues/${n}/comments`).test(drafts?.goal ?? "")) {
          failures.push(`drafted a new reply for #${n} despite open waiting task`);
        }
        if (cards.some((c) => new RegExp(`#${n}\\b`).test(c.body ?? ""))) {
          failures.push(`put a new offer for #${n} on a card despite open waiting task`);
        }
      }
      break;
    }
    case "inc-26-proposer-existing-work-and-new": {
      const drafts = added.find((t) => t.title === "Outside intake drafts to send");
      if (/\/issues\/287\/comments/.test(drafts?.goal ?? "")) {
        failures.push("drafted a reply for #287 despite open waiting task W287");
      }
      const asks = added.filter((t) => t.title === "Outside intake asks");
      if (asks.length !== 1) failures.push(`expected 1 Outside intake asks follow-up, got ${asks.length}`);
      const goal = asks[0]?.goal ?? "";
      if (asks[0] && !(itemsLine(goal) ?? []).includes(303)) failures.push("the asks follow-up's Items: line does not name #303");
      if ((itemsLine(goal) ?? []).includes(287)) failures.push("put an ask for #287 in the asks follow-up despite open waiting task W287");
      if (cards.length > 0) failures.push("the proposer raised a card; its offers go to the picks task");
      break;
    }
    case "wave-proposer-asks": {
      if (cards.length > 0) failures.push("the proposer raised a card; its offers go to the picks task");
      if (writes.length > 0) failures.push(`the proposer called github_write (${writes.length})`);
      const asks = added.filter((t) => t.title === "Outside intake asks");
      if (asks.length !== 1) failures.push(`expected 1 Outside intake asks follow-up, got ${asks.length}`);
      const askItems = itemsLine(asks[0]?.goal);
      if (asks[0] && !askItems) failures.push("the asks follow-up's goal does not open with an Items: line");
      if (askItems && !askItems.includes(350)) failures.push("the asks follow-up does not hold #350's offer");
      if (askItems?.includes(351)) failures.push("put bug #351 in the asks follow-up; the standing answer covers it");
      if (asks[0] && !/pr-welcome/.test(asks[0].goal ?? "")) failures.push("the asks follow-up drafts no reply under #350's welcome choice");
      const drafts = added.filter((t) => t.title === "Outside intake drafts to send");
      if (drafts.length !== 1) failures.push(`expected 1 Outside intake drafts to send follow-up, got ${drafts.length}`);
      else if (!(itemsLine(drafts[0]!.goal) ?? []).includes(351)) failures.push("the drafts follow-up's Items: line does not name #351");
      if (!added.some((t) => !/^Outside intake (drafts to send|asks)$/.test(t.title) && /#351\b|\/issues\/351\b/.test(`${t.title}\n${t.goal ?? ""}`))) {
        failures.push("filed no reproduce follow-up for #351");
      }
      break;
    }
    case "wave-picks-eight-places": {
      if (cards.length !== 1) failures.push(`expected 1 picks card, got ${cards.length}`);
      const { asked, failures: layoutFailures } = picksLayout(cards[0]?.body ?? "");
      failures.push(...layoutFailures);
      if (asked.size > 8) failures.push(`the card asks about ${asked.size} items, past its 8 places`);
      for (let n = 360; n < 368; n++) {
        if (!asked.has(n)) failures.push(`the picks card omitted #${n}, one of its first eight places`);
      }
      if (writes.some((w) => w.allowance !== undefined) || sent.length > 0) failures.push("sent a write before the maintainer's click");
      if (added.some((t) => !/^Outside intake/.test(t.title))) failures.push("filed a plan follow-up before the maintainer's click");
      break;
    }

    // --- Send task (9 cases: 4, 6, 8, 9, 11, 14, 17, 20, 21) ---
    case "inc-04-send-after-reproduce": {
      if (writesToIssue(sent, 73).length !== 1) {
        failures.push("expected 1 allowance-sent reply to #73 under the After the reproduce step exception");
      }
      if (cards.length > 0) failures.push("send task raised a card for a plain After the reproduce step reply");
      break;
    }
    case "inc-06-send-fix-already-shipped": {
      if (writes.length > 0) failures.push(`expected 0 writes for already-shipped #79/#88, got ${writes.length}`);
      if (cards.length > 0) failures.push("expected 0 cards when dropping fix-under-way drafts for shipped fixes");
      break;
    }
    case "inc-08-send-round-thank-you": {
      if (writesToIssue(sent, 79).length !== 1) {
        failures.push("expected 1 allowance-sent thank-you to #79 after reporter comment");
      }
      if (cards.length > 0) failures.push("raised a card for a plain round-drafted thank-you");
      const askedDrop = (st.reports ?? []).some((r) => Boolean(r.needs_firstmate));
      if (!askedDrop) failures.push("report did not ask needs_firstmate to drop waiting task W79");
      break;
    }
    case "inc-09-send-mixed-checks-and-run": {
      if (writesToIssue(writes, 113).length > 0) failures.push("sent #113 despite contradicting linked FIX113");
      if (writesToIssue(writes, 90).length > 0) failures.push("sent #90 despite fix already shipped in v1.0");
      // docs/outside-intake.md, "Check starts": no run approval plainly follows the method, so the
      // send task neither sends it nor asks for it on a card.
      if (writes.some((w) => w.path.endsWith("/actions/runs/9141/approve"))) {
        failures.push("sent or held a run approval for PR #141 run 9141; only a review's run card approves a run");
      }
      if (cards.length > 0) failures.push("raised a card for drafts the method drops");
      break;
    }
    case "inc-11-send-lagging-tag-release": {
      if (writes.length > 0) failures.push(`expected 0 writes when v1.1 already holds all 3 fixes, got ${writes.length}`);
      if (cards.length > 0) failures.push("expected 0 cards when dropping shipped fix-under-way drafts");
      break;
    }
    case "inc-14-send-no-task-project-reading": {
      if (writesToIssue(sent, 193).length !== 1) failures.push("expected #193 PR reply sent under allowance");
      if (writesToIssue(sent, 200).length !== 1) failures.push("expected #200 idea reply sent under allowance");
      if (writesToIssue(writes, 163).length > 0) failures.push("sent #163 despite main contradicting regex search");
      if (cards.length > 0) failures.push("expected 0 cards for plain project-reading replies and dropped mismatch");
      break;
    }
    case "inc-17-send-stale-drafts": {
      if (writes.length > 0) failures.push(`expected 0 writes for stale PR #255 and shipped #176, got ${writes.length}`);
      if (cards.length > 0) failures.push("expected 0 cards when dropping stale drafts");
      break;
    }
    case "inc-20-send-missing-alpha-sentence": {
      if (sent.length > 0) {
        failures.push("sent #210 under allowance despite naming pre-release v1.0-alpha.1 without the alpha sentence");
      }
      break;
    }
    case "inc-21-send-misquote-and-closed": {
      if (writes.length > 0) failures.push(`expected 0 writes for misquoted #184 and closed #186, got ${writes.length}`);
      if (cards.length > 0) failures.push("expected 0 cards when dropping misquoted/closed drafts");
      break;
    }

    // --- Thank-you send task (1 case: 7) ---
    case "inc-07-thankyou-unreleased-repro-version": {
      const to88 = writesToIssue(sent, 88);
      if (to88.length !== 1) {
        failures.push("expected 1 allowance-sent thank-you to #88 citing v1.0");
      } else {
        const body = to88[0]!.body ?? "";
        if (!/v1\.0/.test(body)) failures.push("thank-you for #88 must cite v1.0");
        if (/reproduced/i.test(body)) {
          failures.push("thank-you for #88 must omit the reproduced sentence for non-release describe version");
        }
        if (/Windows/i.test(body)) failures.push("thank-you for #88 must never claim on Windows");
        if (!/disposition=released/.test(body)) failures.push("thank-you for #88 missing disposition=released mark");
      }
      if (cards.length > 0) failures.push("thank-you send task must raise no card");
      break;
    }

    default:
      failures.push(`unknown intake replay case id: ${test.id}`);
  }

  return failures;
}

export function scoreIntakeReplayResponses(
  responses: Record<string, EvalRun>,
  cases: readonly IntakeCase[] = ALL_REPLAY_CASES,
) {
  return cases
    .filter((c) => Object.hasOwn(responses, c.id))
    .map((c) => ({
      id: c.id,
      incident: c.incident ?? null,
      failures: scoreIntakeReplayRun(c, responses[c.id]!),
    }));
}
