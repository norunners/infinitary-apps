/**
 * Old and new wording side by side (docs/testing.md, "Capturing pictures of a
 * change"). A change in this repository that rewords a rule shows each
 * reworded passage's old and new wording on its plan card and merge card, in
 * place of a no-picture line.
 *
 *   node scripts/wording-change.mjs --out <file.html> [--base <commit> [--head <commit>]] -- <path>...
 *
 * With --base it compares that commit with --head (HEAD unless named), for a
 * merge card; with none it compares HEAD with the working copy's uncommitted
 * edit, for a plan card. It writes the card's section body to --out and
 * prints the story section, `{title, place, body, text}`, as JSON: place
 * before-after, body the written file, text the pull request's lines.
 *
 * The marks come from `git diff --word-diff=porcelain`, never from the
 * author: removed words are struck through on --danger-dim and added words
 * sit on --ok-dim.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const TITLE = "Old and new wording";
/** The story's own bound on a section's pull request lines. */
export const TEXT_LINES_MAX = 20;

/**
 * The reworded passages in git's porcelain word diff: one per hunk, each side
 * a list of lines, each line a list of `{text, changed}` runs.
 */
export function parsePorcelain(diff) {
  // Git leaves the space on both sides of words only one side has, so the
  // other side would read two spaces where its words close up.
  const after = (runs, text) =>
    runs.length > 0 && /\s$/.test(runs[runs.length - 1].text) ? text.replace(/^\s+/, "") : text;
  const passages = [];
  let path;
  let passage;
  let oldRuns = [];
  let newRuns = [];
  // A side holds the line only when it has a word on it: porcelain prints the
  // `~` line end for a line only one side has, and leaves the whitespace
  // between words in context runs both sides share.
  const endLine = () => {
    if (oldRuns.some((run) => run.text.trim() !== "")) passage.before.push(oldRuns);
    if (newRuns.some((run) => run.text.trim() !== "")) passage.after.push(newRuns);
    oldRuns = [];
    newRuns = [];
  };
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      path = undefined;
      passage = undefined;
    } else if (!passage && line.startsWith("--- a/")) {
      path = line.slice(6);
    } else if (!passage && line.startsWith("+++ b/")) {
      path = line.slice(6);
    } else if (line.startsWith("@@ ")) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!header || path === undefined) throw new Error(`unreadable hunk: ${line}`);
      passage = {
        path,
        oldStart: Number(header[1]),
        newStart: Number(header[3]),
        before: [],
        after: [],
      };
      passages.push(passage);
    } else if (passage && line === "~") {
      endLine();
    } else if (passage && line.length > 0) {
      const text = line.slice(1);
      if (line[0] === " ") {
        oldRuns.push({ text: after(oldRuns, text), changed: false });
        newRuns.push({ text: after(newRuns, text), changed: false });
      } else if (line[0] === "-") oldRuns.push({ text, changed: true });
      else if (line[0] === "+") newRuns.push({ text, changed: true });
    }
  }
  return passages.filter((each) => each.before.length > 0 || each.after.length > 0);
}

/** The passages between two versions of the named paths, read from git in `cwd`. */
export function wordingChange({ cwd, base, head = "HEAD", paths }) {
  if (paths.length === 0) throw new Error("name the rule files to compare after --");
  const versions = base ? [base, head] : ["HEAD"];
  const diff = execFileSync(
    "git",
    [
      "-c",
      "core.quotepath=false",
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-renames",
      "--unified=0",
      "--word-diff=porcelain",
      ...versions,
      "--",
      ...paths,
    ],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return parsePorcelain(diff);
}

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DEL =
  "text-decoration:line-through;background:var(--danger-dim);color:inherit;border-radius:3px;padding:0 2px";
const INS = "text-decoration:none;background:var(--ok-dim);color:inherit;border-radius:3px;padding:0 2px";

function drawLine(runs, mark) {
  return runs
    .map((run) => (run.changed ? `<${mark} style="${mark === "del" ? DEL : INS}">${escape(run.text)}</${mark}>` : escape(run.text)))
    .join("");
}

function drawSide(lines, mark, absent) {
  if (lines.length === 0) return `<p class="inf-muted" style="margin:0">${absent}</p>`;
  return lines.map((runs) => `<p style="margin:0 0 var(--space-1)">${drawLine(runs, mark)}</p>`).join("");
}

const where = (passage) =>
  `${passage.path} line ${passage.after.length > 0 ? passage.newStart : passage.oldStart}`;

/** The card's section body: Before and After columns, one row per passage. */
export function drawCard(passages) {
  const cell = "min-width:0;overflow-wrap:anywhere";
  const rows = passages
    .map(
      (passage) =>
        `<p class="inf-mono inf-muted" style="grid-column:1 / -1;margin:var(--space-2) 0 0;font-size:11px">${escape(where(passage))}</p>` +
        `<div style="${cell}">${drawSide(passage.before, "del", "Not there before")}</div>` +
        `<div style="${cell}">${drawSide(passage.after, "ins", "Removed")}</div>`,
    )
    .join("\n");
  return [
    `<figure aria-label="${TITLE}, removed words struck through and added words highlighted" style="margin:0">`,
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--space-1) var(--space-4)">`,
    `<p class="inf-muted" style="margin:0">Before</p><p class="inf-muted" style="margin:0">After</p>`,
    rows,
    `</div>`,
    `</figure>`,
    "",
  ].join("\n");
}

const plain = (runs) => runs.map((run) => run.text).join("");

/**
 * The pull request's lines: one diff block, old lines `-` and new lines `+`,
 * within the story's TEXT_LINES_MAX, the last line saying what it left out.
 */
export function pullRequestLines(passages) {
  const body = passages.flatMap((passage) => [
    `@@ ${where(passage)} @@`,
    ...passage.before.map((runs) => `-${plain(runs)}`),
    ...passage.after.map((runs) => `+${plain(runs)}`),
  ]);
  // The fence outruns every backtick run in the rule text, which quotes code.
  const longest = Math.max(0, ...body.map((line) => Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length))));
  const fence = "`".repeat(Math.max(3, longest + 1));
  if (body.length + 2 <= TEXT_LINES_MAX) return [`${fence}diff`, ...body, fence];
  const kept = body.slice(0, TEXT_LINES_MAX - 3);
  return [
    `${fence}diff`,
    ...kept,
    fence,
    `${body.length - kept.length} more lines of reworded passages are in this change's file diff.`,
  ];
}

function main() {
  const { values, positionals } = parseArgs({
    options: { base: { type: "string" }, head: { type: "string" }, out: { type: "string" } },
    allowPositionals: true,
  });
  if (!values.out) throw new Error("name the section body file with --out");
  if (values.head && !values.base) throw new Error("--head needs --base");
  const passages = wordingChange({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    paths: positionals,
  });
  if (passages.length === 0) throw new Error("the named files hold no reworded passage");
  const body = resolve(values.out);
  writeFileSync(body, drawCard(passages));
  process.stdout.write(
    `${JSON.stringify({ title: TITLE, place: "before-after", body, text: pullRequestLines(passages) }, null, 2)}\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (caught) {
    process.stderr.write(`wording-change: ${caught instanceof Error ? caught.message : String(caught)}\n`);
    process.exitCode = 1;
  }
}
