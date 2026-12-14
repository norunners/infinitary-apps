/**
 * Which outside items an intake round owes a look, in batches (docs/outside-intake.md, "The list").
 * It reads only metadata the list step saved with `infinitary-forge-axi read --fields ... > file`:
 * numbers, times, logins, author associations, labels and comment counts, never an item's words.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { decode } from "@toon-format/toon";

export const BATCH_SIZE = 20;

/** GitHub's author associations that may hold write access; any other cannot write. */
const MAY_WRITE = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const WRITES = new Set(["admin", "write"]);
const AUTOMATION = new Set(["dependabot", "renovate"]);

const NEVER_LABEL = "waiting on author";
const FEEDBACK_LABEL = "from-app";
const ACCEPTED_LABEL = "accepted";

const labelsOf = (item) => (item.labels ?? []).map((label) => (typeof label === "string" ? label : label.name));
const loginOf = (thing) => thing.user?.login ?? thing.author ?? "";
const isAutomation = (thing) =>
  thing.user?.type === "Bot" || /\[bot\]$/.test(loginOf(thing)) || AUTOMATION.has(loginOf(thing));
const at = (iso) => Date.parse(iso);

/** The logins whose write access decides something and that have no saved permission yet. */
export function loginsToRead({ open = [], closed = [], comments = [], permissions = {} }) {
  const logins = new Set();
  for (const thing of [...open, ...closed, ...comments]) {
    if (isAutomation(thing)) continue;
    const login = loginOf(thing);
    if (login && MAY_WRITE.has(thing.author_association) && !(login in permissions)) logins.add(login);
  }
  return [...logins].sort();
}

/**
 * The owed items in batches. `since` is when the previous round started, or null for the day's
 * first round, which reads every open item's comments. Returns the batches in order: items with
 * no crew reply first, oldest filed first, then the rest, accepted pull requests first and then
 * the item waiting longest since an outside account last acted.
 */
export function owedItems({
  since = null,
  open = [],
  closed = [],
  comments = [],
  permissions = {},
  pulls = [],
  pushes = [],
  inFlight = [],
  batchSize = BATCH_SIZE,
}) {
  const missing = loginsToRead({ open, closed, comments, permissions });
  if (missing.length) throw new Error(`No saved permission for ${missing.join(", ")}: read each first`);
  const sinceMs = since === null ? null : at(since);
  const canWrite = (thing) =>
    !isAutomation(thing) && MAY_WRITE.has(thing.author_association) && WRITES.has(permissions[loginOf(thing)]);

  const byItem = new Map();
  for (const comment of comments) {
    const number = Number(String(comment.issue_url ?? comment.issue ?? "").match(/(\d+)$/)?.[1]);
    if (!Number.isInteger(number)) continue;
    if (!byItem.has(number)) byItem.set(number, []);
    byItem.get(number).push(comment);
  }
  const headOf = new Map(pulls.map((pull) => [pull.number, pull.head?.sha ?? pull.head_sha]));
  const pushTimes = new Map();
  for (const push of pushes) {
    const first = pushTimes.get(push.head_sha);
    if (first === undefined || at(push.created_at) < first) pushTimes.set(push.head_sha, at(push.created_at));
  }
  const flying = new Set(inFlight.map(Number));
  const skipped = { waitingOnAuthor: 0, canWrite: 0, automation: 0, inFlight: 0, unchanged: 0 };

  const fresh = [];
  const follow = [];
  const consider = (item, isClosed) => {
    const labels = labelsOf(item);
    if (labels.includes(NEVER_LABEL)) return skipped.waitingOnAuthor++;
    if (isAutomation(item)) return skipped.automation++;
    if (canWrite(item) && !labels.includes(FEEDBACK_LABEL)) return skipped.canWrite++;
    if (flying.has(item.number)) return skipped.inFlight++;
    const seen = byItem.get(item.number) ?? [];
    // A bot's comment and the crew's own comments never move the item's clock.
    const crew = seen.filter((c) => !isAutomation(c) && canWrite(c)).map((c) => at(c.created_at));
    const outside = seen.filter((c) => !isAutomation(c) && !canWrite(c)).map((c) => at(c.created_at));
    const head = headOf.get(item.number);
    if (item.pull_request && !isClosed && head && pushTimes.has(head)) outside.push(pushTimes.get(head));
    const newestCrew = crew.length ? Math.max(...crew) : null;
    const newestOutside = outside.length ? Math.max(...outside) : null;
    const created = at(item.created_at);
    if (isClosed) {
      const after = Math.max(newestCrew ?? -Infinity, at(item.closed_at));
      if (newestOutside !== null && newestOutside > after) follow.push({ number: item.number, key: newestOutside });
      else skipped.unchanged++;
      return;
    }
    // Every comment since `since` is seen, so an item filed since then, or any item on a full
    // sweep, with no crew comment seen has no crew reply at all.
    const wholeHistory = sinceMs === null || created >= sinceMs || Number(item.comments ?? 0) === 0;
    if (newestCrew === null && wholeHistory) {
      fresh.push({ number: item.number, key: created });
    } else if (newestOutside !== null && (newestCrew === null || newestOutside > newestCrew)) {
      follow.push({ number: item.number, key: newestOutside });
    } else if (item.pull_request && labels.includes(ACCEPTED_LABEL)) {
      // Its runs waiting or finishing move no time the list reads, so the read looks each round.
      follow.push({ number: item.number, key: -Infinity });
    } else {
      skipped.unchanged++;
    }
  };
  for (const item of open) consider(item, false);
  const openNumbers = new Set(open.map((item) => item.number));
  for (const item of closed) if (!openNumbers.has(item.number)) consider(item, true);

  const order = (a, b) => a.key - b.key || a.number - b.number;
  const listed = [...fresh.sort(order), ...follow.sort(order)].map((entry) => entry.number);
  const batches = [];
  for (let i = 0; i < listed.length; i += batchSize) batches.push(listed.slice(i, i + batchSize));
  return { since, listed: listed.length, noReply: fresh.length, batches, skipped };
}

/** One saved answer, as `infinitary-forge-axi read` prints it (TOON) or as JSON. */
export function parseSaved(text, file = "answer") {
  const trimmed = text.trim();
  let value;
  try {
    value = /^[[{]/.test(trimmed) ? JSON.parse(trimmed) : decode(trimmed);
  } catch (error) {
    throw new Error(`${file} is neither JSON nor a saved read: ${error.message}`);
  }
  if (value && !Array.isArray(value) && (value.ok === false || (value.status && value.status >= 300))) {
    throw new Error(`${file} holds a refused read (status ${value.status ?? "unknown"}): read it again`);
  }
  return value;
}

/** The list a saved read holds: a plain list, or a workflow runs answer's `workflow_runs`. */
function listOf(value, file) {
  if (Array.isArray(value)) return value;
  for (const key of ["items", "workflow_runs", "body"]) {
    const inner = value?.[key];
    if (Array.isArray(inner)) return inner;
    if (inner && typeof inner === "object" && Array.isArray(inner.workflow_runs)) return inner.workflow_runs;
  }
  // Fields that matched nothing leave no list, as a runs read picked by head_sha does.
  const note = typeof value?.note === "string" ? ` (${value.note})` : "";
  throw new Error(`${file} holds no list${note}: read it again with the fields "The list" names`);
}

/** Reads every saved answer in `dir`, sorted into what `owedItems` takes, by file name. */
export function readSaved(dir) {
  const saved = { open: [], closed: [], comments: [], permissions: {}, pulls: [], pushes: [] };
  for (const name of readdirSync(dir).sort()) {
    const kind = name.match(/^(open|closed|comments|pulls|pushes|permission)-(.+?)(?:\.\w+)?$/);
    if (!kind) continue;
    const value = parseSaved(readFileSync(join(dir, name), "utf8"), name);
    if (kind[1] === "permission") saved.permissions[kind[2]] = value.permission ?? value.body?.permission ?? "none";
    else saved[kind[1]].push(...listOf(value, name));
  }
  return saved;
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      since: { type: "string" },
      "in-flight": { type: "string", default: "" },
      "batch-size": { type: "string", default: String(BATCH_SIZE) },
      json: { type: "boolean", default: false },
    },
  });
  const command = positionals[0] ?? "batches";
  if (!values.dir || !["batches", "logins"].includes(command)) {
    console.error(
      "Usage: owed-items.mjs logins --dir DIR\n       owed-items.mjs batches --dir DIR --since <ISO time|none today> [--in-flight 12,34] [--json]",
    );
    process.exit(2);
  }
  try {
    const saved = readSaved(values.dir);
    if (command === "logins") {
      const logins = loginsToRead(saved);
      console.log(logins.length ? logins.join("\n") : "No permission left to read.");
      return;
    }
    if (!values.since) throw new Error("--since takes the brief's Previous round started time, or none today");
    const since = /^none today$/i.test(values.since.trim()) ? null : values.since.trim();
    if (since !== null && Number.isNaN(at(since))) throw new Error(`--since ${since} is not a time`);
    const inFlight = values["in-flight"].split(/[\s,#]+/).filter(Boolean).map(Number);
    const result = owedItems({ ...saved, since, inFlight, batchSize: Number(values["batch-size"]) });
    if (values.json) {
      console.log(JSON.stringify(result));
      return;
    }
    const s = result.skipped;
    console.log(
      `Listed ${result.listed} (${result.noReply} with no crew reply) in ${result.batches.length} batches; not listed: ${s.waitingOnAuthor} waiting on author, ${s.canWrite} by accounts that can write, ${s.automation} by automation, ${s.inFlight} in flight, ${s.unchanged} unchanged.`,
    );
    result.batches.forEach((batch, i) => console.log(`Batch ${i + 1}: ${batch.join(", ")}`));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
