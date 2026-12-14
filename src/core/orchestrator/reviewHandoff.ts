import { createHash } from "node:crypto";
import { validationRevision, validationStateRevision } from "@shared/liveValidation";
import { roundLinesWords } from "@shared/vocabulary";
import type { SinceRead } from "@shared/work";
import { appTool } from "../axi/appToolWords";
import {
  type ReviewBriefFacts,
  type ReviewBriefPartKey,
  type reviewBriefParts,
  servedValidationEntries,
} from "./reviewBrief";
import { historyLines } from "./reviewHistory";

/**
 * What a reviewer conversation last read of its assignment (part b of
 * INF-11899's plan): a digest of each part, the checklist, each served
 * validation entry and each history entry. A later handoff inside the same
 * conversation is the difference against it (`renderReviewHandoff`); a new
 * conversation, or one its session compacted, holds none and is served the
 * whole assignment.
 */
export type ReviewRead = {
  head: string;
  parts: Partial<Record<ReviewBriefPartKey, string>>;
  checklist: readonly string[] | null;
  validation?: { stateRevision: number; entries: Record<string, string> };
  history: string[];
};

type BuiltBrief = ReturnType<typeof reviewBriefParts>;

const digest = (value: unknown) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");

/** The read a conversation holds once it read this assignment. */
export function reviewRead(built: BuiltBrief, facts: ReviewBriefFacts): ReviewRead {
  return {
    head: facts.headSha,
    parts: Object.fromEntries(built.parts.map((part) => [part.key, digest(part.lines.join("\n"))])),
    checklist: facts.changedFiles,
    ...(facts.validation
      ? {
          validation: {
            stateRevision: validationStateRevision(facts.validation),
            entries: Object.fromEntries(
              [...servedValidationEntries(facts.validation)].map(([key, entry]) => [
                key,
                digest(entry),
              ]),
            ),
          },
        }
      : {}),
    history: (facts.history ?? []).map(digest),
  };
}

/**
 * The served validation entries that differ from what the conversation
 * read: each new or reworded entry whole, and the name of each one gone.
 * The read's entries with these applied are the current record's entries.
 */
export function validationChanges(
  read: Record<string, string>,
  now: Map<string, unknown>,
): { changed: [string, unknown][]; removed: string[] } {
  return {
    changed: [...now].filter(([key, entry]) => read[key] !== digest(entry)),
    removed: Object.keys(read).filter((key) => !now.has(key)),
  };
}

// i18n-exempt: served to the reviewer crewmate in its handoff, stays English
const LEFT_OUT_WORDS: Partial<Record<ReviewBriefPartKey, string>> = {
  words: "the user's words",
  instruction: "the review instructions",
  coverage: "the checklist rules",
  honor: "how to honor the captain's decisions",
  validationRules: "the live-validation rules",
  pushCondition: "the push condition",
  evidence: "the builder's evidence folder",
  captainCard: "the merge card the captain read",
  steps: "the steps handed to the captain",
  delivery: "the delivery",
};

/**
 * A handoff inside the reviewer conversation that read `read`: the goal and
 * the assigned commit, the commits and paths since that read, each changed
 * part, only the validation entries that changed by id, the builder's new
 * report unless the host handoff in the same turn carries it, and what it
 * left out and where to read it. Undefined when nothing the assignment
 * serves changed since that read.
 */
export function renderReviewHandoff(input: {
  built: BuiltBrief;
  facts: ReviewBriefFacts;
  read: ReviewRead;
  /** The builder's key, where its record holds every report and the earlier validation entries. */
  builder: string;
  /** The host handoff served in the same turn carries the builder's report whole. */
  reportCarried: boolean;
}): string | undefined {
  const { built, facts, read } = input;
  const part = (key: ReviewBriefPartKey) =>
    built.parts.find((entry) => entry.key === key)?.lines ?? [];
  const changed = (key: ReviewBriefPartKey) => read.parts[key] !== digest(part(key).join("\n"));
  const moved = facts.headSha !== read.head;
  const changedKeys = built.parts.map((entry) => entry.key).filter(changed);
  if (!moved && changedKeys.length === 0) return undefined;
  const lines: string[] = [
    // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
    `Your review assignment changed since you last read it in this conversation${moved ? `, at ${read.head}` : ""}. This handoff carries only what changed; every part of the assignment it does not name stands as you read it earlier in this conversation.`,
    part("goal")[0] ?? "",
    `${built.target}.`,
  ];
  for (const key of ["scope", "outgrown", "coverage"] as const)
    if (changed(key)) lines.push(...part(key));
  if (moved || changed("checklist")) lines.push("", ...checklistLines(input));
  if (changed("verdict"))
    lines.push(
      "",
      // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
      `Your verdict is the typed review record on ${appTool("report")}.validation with kind review, head ${facts.headSha} and revision ${validationRevision(facts.validation)}, as your assignment's verdict rules say.`,
    );
  for (const key of ["honor", "allowed", "validationRules", "pushCondition"] as const)
    if (changed(key)) lines.push("", ...part(key));
  if (changed("history")) lines.push("", ...historyChangeLines(facts, read, part("history")));
  if (changed("validation"))
    lines.push("", ...validationChangeLines(facts, read, part("validation")));
  if (changed("proofFiles")) lines.push("", ...part("proofFiles"));
  if (changed("report"))
    lines.push(
      "",
      // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
      ...(input.reportCarried
        ? ["The builder's newest report is the host handoff above."]
        : ["The builder's newest report:", facts.builderReport]),
    );
  for (const key of ["evidence", "captainCard", "steps", "delivery", "repair"] as const)
    if (changed(key)) lines.push("", ...part(key));
  const unchanged = built.parts
    .map((entry) => entry.key)
    .filter((key) => !changed(key) && LEFT_OUT_WORDS[key] && part(key).length > 0)
    .map((key) => LEFT_OUT_WORDS[key] as string);
  lines.push(
    "",
    // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
    `Left out as unchanged since your last read: ${[...unchanged, ...(moved ? ["the whole changed-file checklist"] : [])].join(", ") || "nothing else"}. They stand as you read them earlier in this conversation. The builder's record holds all of its reports and the validation entries named before: read them with ${appTool("tasks")}, key ${input.builder} (field reports for the reports), only when a finding turns on them. A new conversation is served the whole assignment again.`,
  );
  return lines.join("\n");
}

function checklistLines(input: {
  built: BuiltBrief;
  facts: ReviewBriefFacts;
  read: ReviewRead;
}): string[] {
  const { built, facts, read } = input;
  // A head this working copy does not hold keeps the whole part: it says the gap.
  if (facts.changedFiles === null)
    return built.parts.find((entry) => entry.key === "checklist")?.lines ?? [];
  const head = facts.headSha;
  const since = facts.sinceRead?.from === read.head ? facts.sinceRead : undefined;
  const lines: string[] = [];
  if (facts.headSha !== read.head) {
    // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
    if (!since)
      lines.push(
        `The host could not read the commits since ${read.head} here: git log --oneline ${read.head}..${head} and git diff --name-only ${read.head} ${head} list them.`,
      );
    else if (!since.ancestor)
      lines.push(
        `The branch was rewritten since ${read.head}, which is not under ${head}, such as by bringing it up to date: git range-diff ${built.from}..${read.head} ${built.from}..${head} lines the two versions up commit by commit.`,
      );
    else
      lines.push(
        `Commits since ${read.head}, newest first${since.commitCount > since.commits.length ? `, ${since.commits.length} of ${since.commitCount}` : ""}:`,
        ...since.commits.map((commit) => `- ${commit.sha.slice(0, 12)} ${commit.subject}`),
        `Paths changed since ${read.head}${since.pathCount > since.paths.length ? `, ${since.paths.length} of ${since.pathCount} (git diff --name-only ${read.head} ${head} lists them all)` : ""}:`,
        ...since.paths.map((path) => `- ${JSON.stringify(path)}`),
      );
  }
  const before = new Set(read.checklist ?? []);
  const now = new Set(facts.changedFiles);
  const entered = facts.changedFiles.filter((path) => !before.has(path));
  const left = [...before].filter((path) => !now.has(path));
  // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
  lines.push(
    `The changed-file checklist at ${head} holds ${facts.changedFiles.length} committed paths against ${built.against}${built.passed ? `; compare each changed one with ${built.passed}` : ""}; git diff --name-only ${built.from}...${head} lists them all.`,
    ...(read.checklist === null
      ? []
      : [
          ...(entered.length
            ? [
                "Paths new to the checklist since your last read:",
                ...entered.map((path) => `- ${JSON.stringify(path)}`),
              ]
            : []),
          ...(left.length
            ? [
                "Paths no longer in the checklist:",
                ...left.map((path) => `- ${JSON.stringify(path)}`),
              ]
            : []),
        ]),
    ...(facts.changeLines
      ? [`The host counted the whole change at ${head}: ${roundLinesWords(facts.changeLines)}.`]
      : []),
  );
  return lines;
}

function historyChangeLines(facts: ReviewBriefFacts, read: ReviewRead, whole: string[]): string[] {
  const entries = facts.history ?? [];
  const kept = read.history.every(
    (entry, index) => entries[index] && digest(entries[index]) === entry,
  );
  // An entry the conversation read that changed since serves the whole history again.
  if (!kept || read.history.length === 0) return whole.filter((line) => line !== "");
  // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
  return [
    "Decided since your last read, oldest first, after the history you read; treat it as that history says:",
    ...historyLines(entries.slice(read.history.length)),
  ];
}

function validationChangeLines(
  facts: ReviewBriefFacts,
  read: ReviewRead,
  whole: string[],
): string[] {
  const validation = facts.validation;
  if (!validation || !read.validation) return whole;
  const now = servedValidationEntries(validation);
  const { changed, removed } = validationChanges(read.validation.entries, now);
  const left = whole.slice(1);
  // i18n-exempt: served to the reviewer crewmate in its handoff, stays English
  return [
    `Live-validation entries changed since state revision ${read.validation.stateRevision}, by id (the record is now at state revision ${validationStateRevision(validation)}, scenario revision ${validation.scenarioRevision}); every entry not named stands as you read it:`,
    ...changed.map(([key, entry]) => `- ${key}: ${JSON.stringify(entry)}`),
    ...removed.map((key) => `- ${key}: no longer in the record`),
    ...left,
  ];
}
