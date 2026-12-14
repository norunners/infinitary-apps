import { type ForgeCheckState, isRedCheckState } from "@shared/checkSnapshot";
import { encode } from "@toon-format/toon";

/**
 * AXI output shaping for the six bridged crewmate app-tool commands
 * (INF-9584 part 2, `answer-shapes`). Runs in the isolated command process
 * (`axiProcess.ts`) with zero imports from core tool implementations.
 *
 * Direct app tools keep today's exact answers; only command outputs pass
 * through this module so they follow `docs/axi-commands.md`:
 * - TOON structured output with aggregates first,
 * - minimal default fields with long values omitted and named with size one read away,
 *   except a `tasks` key overview, which keeps every field the typed overview keeps,
 * - a definitive line when a list is empty,
 * - contextual `help` lines naming the next command from facts in the answer.
 */

export type ShapedAppAnswer = {
  readonly data: Record<string, unknown>;
  readonly help: string[];
};

/**
 * The command answer a crewmate's shell hands its model whole: Claude Code's
 * Bash tool cuts output past 30,000 characters (its BASH_MAX_OUTPUT_LENGTH
 * default, which the app does not raise), below Pi's shell, which keeps
 * 32,768 (`OUTPUT_CAP` in src/core/jobs/jobManager.ts).
 */
export const SHELL_WHOLE_MAX_CHARACTERS = 30_000;
/** Room for the one line a parked answer is read back under (`renderAppToolReply`'s earlier lead). */
const EARLIER_LEAD_ROOM = 200;
const GITHUB_FIELDS_HINT_CHARS = 2_000;
const RATE_LIMIT_LOW_WATERMARK = 200;
const WORKFLOW_INLINE_STEPS_LIMIT = 8;

type OmittedFieldEntry = {
  field: string;
  as: "text" | "json";
  chars: number;
  role?: string;
};

const TASK_LIST_ONLY_KEYS = new Set(["key", "status", "title", "waiting", "closed_reason"]);

function cardFieldRole(field: "card" | "card_words", offerInCard: boolean): string {
  if (field === "card_words") {
    // i18n-exempt: served to the crew in English
    return offerInCard ? "the closing offer's body as words" : "the newest card's words";
  }
  // i18n-exempt: served to the crew in English
  return offerInCard ? "the closing offer's body as markup" : "the newest card's markup";
}

const GITHUB_LIST_KEYS = [
  "artifacts",
  "workflows",
  "workflow_runs",
  "check_runs",
  "jobs",
  "items",
  "values",
  "pulls",
  "issues",
  "commits",
  "comments",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false };
  }
}

function serializedLength(value: unknown): { as: "text" | "json"; chars: number } {
  if (typeof value === "string") return { as: "text", chars: value.length };
  return { as: "json", chars: JSON.stringify(value).length };
}

/** Measured as `renderAppToolReply` prints a shaped answer: one TOON object with its help, and a newline. */
function fitsShellWhole(shaped: ShapedAppAnswer): boolean {
  const printed = encode({ ...shaped.data, help: shaped.help }).length + 1;
  return printed <= SHELL_WHOLE_MAX_CHARACTERS - EARLIER_LEAD_ROOM;
}

function countBy(values: Iterable<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of values) {
    counts[v] = (counts[v] ?? 0) + 1;
  }
  return counts;
}

function compactState(status: unknown, conclusion: unknown): string {
  const s = typeof status === "string" ? status : "";
  const c = typeof conclusion === "string" ? conclusion : "";
  if (!c || c === s) return s || "unknown";
  return `${s}, ${c}`;
}

// ---------------------------------------------------------------------------
// 1. tasks (`infinitary-task-axi tasks`)
// ---------------------------------------------------------------------------

const TASKS_LIST_HEADING = /^(\d+) of (\d+) matching tasks?:\n/;
const TASKS_MORE_LINE = /\nMore: read with next "([^"]+)" for the next page\.$/;
const TASKS_OMITTED_LINE = /^([A-Za-z0-9_]+) as (text|json), (\d+) characters(?:, (.+))?$/;
const TASKS_FIELD_PAGE =
  /^field ([A-Za-z0-9_]+) as (text|json), offset (\d+), nextOffset (\d+|none), length (\d+)\n/;
const TASKS_OVERVIEW_NOTE =
  // i18n-exempt: matches TASKS_QUERY_TOOL's English overview note
  "An overview: each field below is one read away with field; nextOffset continues it.";

function compactPolicies(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const key of ["delivery", "autonomy", "rigor"] as const) {
    const entry = raw[key];
    if (isRecord(entry) && "value" in entry) out[key] = entry.value;
    else if (entry !== undefined) out[key] = entry;
  }
  if (raw.revision !== undefined) out.revision = raw.revision;
  return Object.keys(out).length > 0 ? out : raw;
}

function shapeTasksKeyOverview(
  commandName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer | undefined {
  const heading = TASKS_LIST_HEADING.exec(rawText);
  if (!heading) return undefined;
  const jsonAt = rawText.indexOf("\n[");
  if (jsonAt < 0) return undefined;
  const parsed = tryParseJson(rawText.slice(jsonAt + 1));
  if (!parsed.ok || !Array.isArray(parsed.value) || parsed.value.length !== 1) return undefined;
  const row = parsed.value[0];
  if (!isRecord(row)) return undefined;

  const omitted = new Map<string, OmittedFieldEntry>();
  const noteLines = rawText.slice(heading[0].length, jsonAt).split("\n");
  for (const line of noteLines) {
    if (!line || line === TASKS_OVERVIEW_NOTE) continue;
    const match = TASKS_OMITTED_LINE.exec(line);
    const fieldName = match?.[1];
    if (match && fieldName) {
      omitted.set(fieldName, {
        field: fieldName,
        as: match[2] as "text" | "json",
        chars: Number(match[3]),
        ...(match[4] ? { role: match[4] } : {}),
      });
    }
  }

  const resOffer =
    isRecord(row.resolution) && isRecord(row.resolution.offer) ? row.resolution.offer : undefined;
  const offerInCard =
    resOffer !== undefined &&
    !Object.hasOwn(resOffer, "body") &&
    (row.card !== undefined || omitted.has("card"));
  for (const field of ["card_words", "card"] as const) {
    const entry = omitted.get(field);
    if (entry && !entry.role) entry.role = cardFieldRole(field, false);
  }

  const kept: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(row)) {
    if (value === undefined) continue;
    kept[field] = field === "policies" ? compactPolicies(value) : value;
  }
  const taskKey =
    (typeof kept.key === "string" && kept.key) ||
    (typeof params.key === "string" && params.key) ||
    "<KEY>";

  const shape = (): ShapedAppAnswer => {
    const omittedList = [...omitted.values()].sort((a, b) => a.field.localeCompare(b.field));
    const data: Record<string, unknown> = {
      ...kept,
      ...(omittedList.length > 0
        ? { omitted_count: omittedList.length, omitted: omittedList }
        : {}),
    };
    const sample = omittedList
      .slice(0, 3)
      .map((entry) => entry.field)
      .join(", ");
    const help =
      omittedList.length > 0
        ? [
            // i18n-exempt: served to the crew in English
            `Run \`${commandName} tasks --key ${taskKey} --field <name>\` to read an omitted field (e.g. ${sample})`,
          ]
        : [
            // i18n-exempt: served to the crew in English
            `Run \`${commandName} tasks --key ${taskKey} --field timeline\` for full timeline`,
          ];
    return { data, help };
  };

  // The typed overview has already chosen what a key read keeps; a field read
  // costs a crewmate a request, so this answer keeps all of it and names more
  // only past what the shell hands its model whole, longest first as the
  // typed overview names fields past its own page.
  const sizes = Object.keys(kept)
    .map((field) => ({ field, ...serializedLength(row[field]) }))
    .sort((a, b) => b.chars - a.chars || a.field.localeCompare(b.field));
  let shaped = shape();
  for (const { field, as, chars } of sizes) {
    if (fitsShellWhole(shaped)) break;
    delete kept[field];
    omitted.set(field, {
      field,
      as,
      chars,
      ...(field === "card" || field === "card_words"
        ? { role: cardFieldRole(field, offerInCard) }
        : {}),
    });
    shaped = shape();
  }
  return shaped;
}

function shapeTasksList(commandName: string, rawText: string): ShapedAppAnswer | undefined {
  const heading = TASKS_LIST_HEADING.exec(rawText);
  if (!heading) return undefined;
  const shownCount = Number(heading[1]);
  const totalCount = Number(heading[2]);
  const jsonAt = rawText.indexOf("\n[");
  if (jsonAt < 0) return undefined;
  const bodyAfter = rawText.slice(jsonAt + 1);
  const moreMatch = TASKS_MORE_LINE.exec(bodyAfter);
  const nextCursor = moreMatch?.[1];
  const jsonSlice = moreMatch ? bodyAfter.slice(0, moreMatch.index) : bodyAfter;
  const parsed = tryParseJson(jsonSlice);
  if (!parsed.ok || !Array.isArray(parsed.value)) return undefined;

  // taskListRow already emits only the five list fields; keep rows as produced so
  // nothing unexpected is silently dropped.
  const rows = parsed.value.filter(isRecord);

  if (rows.length === 0) {
    return {
      // i18n-exempt: served to the crew in English
      data: { shown: 0, total: totalCount, tasks: "0 matching tasks" },
      help: [],
    };
  }

  const statusCounts =
    rows.length > 3 ? countBy(rows.map((row) => String(row.status ?? "unknown"))) : undefined;

  const data: Record<string, unknown> = {
    shown: shownCount,
    total: totalCount,
    ...(nextCursor ? { next: nextCursor } : {}),
    ...(statusCounts ? { by_status: statusCounts } : {}),
    tasks: rows,
  };

  const help: string[] = [
    // i18n-exempt: served to the crew in English
    `Run \`${commandName} tasks --key <KEY>\` for a task's overview`,
  ];
  if (nextCursor) {
    // i18n-exempt: served to the crew in English
    help.push(`Run \`${commandName} tasks --next ${nextCursor}\` for the next page`);
  }
  return { data, help };
}

function shapeTasksAnswer(
  commandName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer | undefined {
  // i18n-exempt: matches TASKS_QUERY_TOOL's English empty-list marker
  if (rawText === "No tasks match.") {
    return {
      // i18n-exempt: served to the crew in English
      data: { matching: 0, tasks: "0 matching tasks" },
      // i18n-exempt: served to the crew in English
      help: [`Run \`${commandName} tasks --status live\` to list open and active tasks`],
    };
  }
  // i18n-exempt: matches TASKS_QUERY_TOOL's English empty-projects marker
  if (rawText === "No projects.") {
    return {
      // i18n-exempt: served to the crew in English
      data: { count: 0, projects: "0 projects" },
      help: [],
    };
  }
  if (params.projects === true) {
    const jsonAt = rawText.indexOf("\n[");
    if (jsonAt >= 0) {
      const parsed = tryParseJson(rawText.slice(jsonAt + 1));
      if (parsed.ok && Array.isArray(parsed.value)) {
        const host = rawText.slice(0, jsonAt).replace(/:$/, "");
        return {
          data: {
            count: parsed.value.length,
            host,
            // i18n-exempt: served to the crew in English
            projects: parsed.value.length === 0 ? "0 projects" : parsed.value,
          },
          // i18n-exempt: served to the crew in English
          help: [`Run \`${commandName} tasks --project <KEY>\` to list a project's tasks`],
        };
      }
    }
  }
  if (typeof params.field === "string") {
    const match = TASKS_FIELD_PAGE.exec(rawText);
    const field = match?.[1];
    if (match && field) {
      const as = match[2] as "text" | "json";
      const offset = Number(match[3]);
      const nextOffset = match[4] === "none" ? null : Number(match[4]);
      const length = Number(match[5]);
      const body = rawText.slice(match[0].length);
      const taskKey = typeof params.key === "string" ? params.key : "<KEY>";
      const help =
        nextOffset !== null
          ? [
              // i18n-exempt: served to the crew in English
              `Run \`${commandName} tasks --key ${taskKey} --field ${field} --offset ${nextOffset}\` for the next page`,
            ]
          : [
              // i18n-exempt: served to the crew in English
              `Run \`${commandName} tasks --key ${taskKey}\` for the task overview`,
            ];
      if (as === "json" && offset === 1 && nextOffset === null) {
        const parsed = tryParseJson(body);
        if (parsed.ok) {
          const val = parsed.value;
          return {
            data: {
              field,
              as,
              length,
              ...(Array.isArray(val) ? { count: val.length } : {}),
              // i18n-exempt: served to the crew in English
              value: Array.isArray(val) && val.length === 0 ? "0 items" : val,
            },
            help,
          };
        }
      }
      return {
        data: {
          field,
          as,
          offset,
          ...(nextOffset !== null ? { nextOffset } : {}),
          length,
          value: body,
        },
        help,
      };
    }
  }
  if (typeof params.card === "string") {
    const parsed = tryParseJson(rawText);
    if (parsed.ok && isRecord(parsed.value)) {
      const card = parsed.value;
      const thread = Array.isArray(card.messages)
        ? card.messages.length
        : Array.isArray(card.thread)
          ? card.thread.length
          : undefined;
      return {
        data: {
          ...(thread !== undefined ? { thread_count: thread } : {}),
          ...card,
        },
        // i18n-exempt: served to the crew in English
        help: [`Run \`${commandName} tasks --key <KEY>\` for the owning task`],
      };
    }
  }
  if (typeof params.key === "string" && !params.field) {
    return shapeTasksKeyOverview(commandName, params, rawText);
  }
  // A parked `tasks --key` answer read back via the bare command arrives with
  // empty params; detect a single-row key overview by its overview note or
  // non-list fields so it is never flattened by the list shaper.
  if (looksLikeTasksKeyOverview(rawText)) {
    return shapeTasksKeyOverview(commandName, params, rawText);
  }
  return shapeTasksList(commandName, rawText);
}

function looksLikeTasksKeyOverview(rawText: string): boolean {
  const heading = TASKS_LIST_HEADING.exec(rawText);
  if (!heading || Number(heading[1]) !== 1) return false;
  const jsonAt = rawText.indexOf("\n[");
  if (jsonAt < 0) return false;
  const headerSlice = rawText.slice(heading[0].length, jsonAt);
  if (headerSlice.includes(TASKS_OVERVIEW_NOTE)) return true;
  const parsed = tryParseJson(rawText.slice(jsonAt + 1));
  if (!parsed.ok || !Array.isArray(parsed.value) || parsed.value.length !== 1) return false;
  const row = parsed.value[0];
  if (!isRecord(row)) return false;
  return Object.keys(row).some((k) => !TASK_LIST_ONLY_KEYS.has(k));
}

// ---------------------------------------------------------------------------
// 2. read_workflow (`infinitary-forge-axi workflow`)
// ---------------------------------------------------------------------------

const JOB_LINE_PATTERN = /^(\d+)\s+(.+?)\s+—\s+(.+?)(?:\s+—\s+failed at "(.+)")?$/;

function shapeReadWorkflowAnswer(
  commandName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer | undefined {
  // Job log read: JSON `{ run, job, offset, nextOffset, totalLines, longLinesClipped, lines }`.
  const parsed = tryParseJson(rawText);
  if (
    parsed.ok &&
    isRecord(parsed.value) &&
    isRecord(parsed.value.run) &&
    isRecord(parsed.value.job)
  ) {
    const o = parsed.value;
    const run = o.run as Record<string, unknown>;
    const job = o.job as Record<string, unknown>;
    const rawSteps = Array.isArray(job.steps) ? job.steps.filter(isRecord) : [];
    const offset = typeof o.offset === "number" ? o.offset : 1;
    const nextOffset = typeof o.nextOffset === "number" ? o.nextOffset : null;
    const totalLines = typeof o.totalLines === "number" ? o.totalLines : 0;
    const lines = Array.isArray(o.lines) ? o.lines : [];
    const endLine = lines.length > 0 ? offset + lines.length - 1 : 0;

    const stepsByState =
      rawSteps.length > 0
        ? countBy(rawSteps.map((s) => compactState(s.status, s.conclusion)))
        : undefined;
    const notableSteps = rawSteps
      .filter((s) => s.conclusion !== "success" && s.conclusion !== "skipped")
      .map((s) => ({
        number: s.number,
        name: s.name,
        state: compactState(s.status, s.conclusion),
      }));
    const inlineAllSteps =
      offset === 1 && rawSteps.length > 0 && rawSteps.length <= WORKFLOW_INLINE_STEPS_LIMIT
        ? rawSteps.map((s) => ({
            number: s.number,
            name: s.name,
            state: compactState(s.status, s.conclusion),
          }))
        : undefined;

    const runId = run.id ?? params.runId;
    const jobId = job.id ?? params.jobId;
    const data: Record<string, unknown> = {
      run: {
        id: run.id,
        name: run.name,
        headSha: run.headSha,
        attempt: run.attempt,
        state: compactState(run.status, run.conclusion),
      },
      job: {
        id: job.id,
        name: job.name,
        state: compactState(job.status, job.conclusion),
      },
      ...(rawSteps.length > 0
        ? { steps_total: rawSteps.length, steps_by_state: stepsByState }
        : {}),
      ...(inlineAllSteps
        ? { steps: inlineAllSteps }
        : notableSteps.length > 0
          ? { notable_steps: notableSteps }
          : {}),
      // i18n-exempt: served to the crew in English
      window:
        lines.length === 0 ? `0 lines of ${totalLines}` : `${offset}-${endLine} of ${totalLines}`,
      offset,
      ...(nextOffset !== null ? { nextOffset } : {}),
      totalLines,
      ...(o.longLinesClipped === true ? { longLinesClipped: true } : {}),
      // i18n-exempt: served to the crew in English
      lines: lines.length === 0 ? "0 lines" : lines,
    };

    const help: string[] = [];
    if (nextOffset !== null) {
      help.push(
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} workflow --run-id ${runId} --job-id ${jobId} --offset ${nextOffset}\` for the next log page`,
      );
    } else {
      // i18n-exempt: served to the crew in English
      help.push(`Run \`${commandName} workflow --run-id ${runId}\` for the run's job list`);
    }
    return { data, help };
  }

  // Short run read: plain text lines produced by `formatShortRunRead` + `observe`.
  const textLines = rawText.split("\n");
  const runName = textLines[0];
  if (
    textLines.length >= 6 &&
    runName !== undefined &&
    textLines[1]?.startsWith("state: ") &&
    textLines[2]?.startsWith("version: ")
  ) {
    const state = textLines[1].slice("state: ".length);
    const version = textLines[2].slice("version: ".length);
    const attempt = textLines[3]?.startsWith("attempt: ")
      ? Number(textLines[3].slice("attempt: ".length))
      : undefined;
    const link = textLines[4]?.startsWith("link: ")
      ? textLines[4].slice("link: ".length)
      : undefined;
    const jobsHeaderLine = textLines[5] ?? "";
    const jobs: Array<Record<string, unknown>> = [];
    const trailing: string[] = [];
    for (const line of textLines.slice(6)) {
      const m = JOB_LINE_PATTERN.exec(line);
      if (m) {
        jobs.push({
          id: Number(m[1]),
          name: m[2],
          state: m[3],
          ...(m[4] ? { failed_at: m[4] } : {}),
        });
      } else if (line.trim()) {
        trailing.push(line);
      }
    }
    const jobsByState =
      jobs.length > 0 ? countBy(jobs.map((j) => String(j.state ?? "unknown"))) : undefined;
    const failedJob = jobs.find((j) => typeof j.state === "string" && j.state.includes("failure"));
    const runId = params.runId;
    const data: Record<string, unknown> = {
      run: runName,
      ...(runId !== undefined ? { run_id: runId } : {}),
      state,
      version,
      ...(attempt !== undefined ? { attempt } : {}),
      ...(link ? { link } : {}),
      jobs_header: jobsHeaderLine.replace(/^jobs:\s*/, ""),
      ...(jobsByState ? { jobs_by_state: jobsByState } : {}),
      // i18n-exempt: served to the crew in English
      jobs: jobs.length === 0 ? "0 jobs" : jobs,
      ...(trailing.length > 0 ? { watch: trailing.join(" ") } : {}),
    };
    const help: string[] = [];
    if (failedJob && runId !== undefined) {
      help.push(
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} workflow --run-id ${runId} --job-id ${failedJob.id}\` to read the failed job's log`,
      );
    } else if (jobs.length > 0 && runId !== undefined) {
      help.push(
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} workflow --run-id ${runId} --job-id <id>\` to read a job's log`,
      );
    }
    return { data, help };
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// 3. check_change (`infinitary-change-axi check`)
// ---------------------------------------------------------------------------

function shapeCheckChangeAnswer(rawText: string): ShapedAppAnswer | undefined {
  const lines = rawText.split("\n");
  const factsIdx = lines.findIndex((line) => line.startsWith("facts: "));
  if (factsIdx < 0) return undefined;
  const factsLine = lines[factsIdx];
  if (!factsLine) return undefined;
  const parsed = tryParseJson(factsLine.slice("facts: ".length));
  if (!parsed.ok || !isRecord(parsed.value)) return undefined;
  const facts = parsed.value;

  const headerLine = factsIdx > 0 ? lines[factsIdx - 1] : undefined;
  const prefixLines = factsIdx > 1 ? lines.slice(0, factsIdx - 1).filter((l) => l.trim()) : [];
  // Drop duplicate `- <name>: <state>` bullets since `checks` carries every check once.
  const trailingLines = lines
    .slice(factsIdx + 1)
    .filter((l) => l.trim().length > 0 && !l.startsWith("- "));

  const rawChecks = Array.isArray(facts.checks) ? facts.checks.filter(isRecord) : [];
  const checksByState =
    rawChecks.length > 0 ? countBy(rawChecks.map((c) => String(c.state ?? "unknown"))) : undefined;
  const compactChecks = rawChecks.map((c) => ({
    name: c.name,
    state: c.state,
    ...(c.run !== undefined && c.run !== null ? { run: c.run } : {}),
    ...(typeof c.detail === "string" && c.detail.length > 0 ? { detail: c.detail } : {}),
    ...(typeof c.link === "string" && c.link.length > 0 ? { link: c.link } : {}),
    ...(c.summary === true ? { summary: true } : {}),
    ...(c.manual === true ? { manual: true } : {}),
    ...(c.failureAllowed === true ? { failureAllowed: true } : {}),
  }));

  const changeObj = isRecord(facts.change) ? facts.change : undefined;
  const repairMissing = Array.isArray(facts.repairChecksNotInReading)
    ? facts.repairChecksNotInReading
    : [];

  const data: Record<string, unknown> = {
    ...(prefixLines.length > 0 ? { notice: prefixLines.join(" ") } : {}),
    ...(headerLine ? { change: headerLine } : {}),
    ...(changeObj?.id ? { change_id: changeObj.id } : {}),
    ...(changeObj?.base ? { base: changeObj.base } : {}),
    ...(facts.headSha ? { headSha: facts.headSha } : {}),
    ...(facts.currentHead && facts.currentHead !== facts.headSha
      ? { currentHead: facts.currentHead }
      : {}),
    ...(facts.moved === true ? { moved: true } : {}),
    ...(facts.mergeable !== null && facts.mergeable !== undefined
      ? { mergeable: facts.mergeable }
      : {}),
    ...(facts.readiness !== null && facts.readiness !== undefined
      ? { readiness: facts.readiness }
      : {}),
    ...(facts.mergeableState !== null && facts.mergeableState !== undefined
      ? { mergeableState: facts.mergeableState }
      : {}),
    ...(facts.complete === false ? { complete: false } : {}),
    ...(facts.problem !== null && facts.problem !== undefined ? { problem: facts.problem } : {}),
    checks_total: compactChecks.length,
    ...(checksByState ? { checks_by_state: checksByState } : {}),
    // i18n-exempt: served to the crew in English
    checks: compactChecks.length === 0 ? "0 checks" : compactChecks,
    ...(repairMissing.length > 0 ? { repairChecksNotInReading: repairMissing } : {}),
    ...(facts.main !== null && facts.main !== undefined ? { main: facts.main } : {}),
    ...(trailingLines.length > 0 ? { note: trailingLines.join(" ") } : {}),
  };

  const failedWithRun = compactChecks.find(
    (c) =>
      typeof c.state === "string" &&
      isRedCheckState(c.state as ForgeCheckState) &&
      c.run !== undefined,
  );
  const help: string[] = [];
  if (failedWithRun) {
    help.push(
      // i18n-exempt: served to the crew in English
      `Run \`infinitary-forge-axi workflow --run-id ${failedWithRun.run}\` to inspect the failed check's run`,
    );
  }
  return { data, help };
}

// ---------------------------------------------------------------------------
// 4. github_read (`infinitary-forge-axi read`)
// ---------------------------------------------------------------------------

function shapeGithubReadAnswer(
  commandName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer | undefined {
  const parsed = tryParseJson(rawText);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.status !== "number") {
    return undefined;
  }
  const o = parsed.value;
  const rateLimit = isRecord(o.rateLimit) ? o.rateLimit : undefined;
  const lowRate =
    rateLimit &&
    typeof rateLimit.remaining === "number" &&
    rateLimit.remaining < RATE_LIMIT_LOW_WATERMARK
      ? rateLimit
      : undefined;
  const nextPath = typeof o.nextPath === "string" && o.nextPath.length > 0 ? o.nextPath : undefined;

  const data: Record<string, unknown> = {
    status: o.status,
    ok: o.ok,
    ...(nextPath ? { nextPath } : {}),
    ...(lowRate ? { rateLimit: lowRate } : {}),
    ...(o.retryAfterSeconds !== undefined && o.retryAfterSeconds !== null
      ? { retryAfterSeconds: o.retryAfterSeconds }
      : {}),
    ...(typeof o.note === "string" && o.note.length > 0 ? { note: o.note } : {}),
  };

  const body = o.body;
  if (Array.isArray(body)) {
    data.count = body.length;
    // i18n-exempt: served to the crew in English
    data.items = body.length === 0 ? "0 items" : body;
  } else if (isRecord(body)) {
    const primaryListKey = GITHUB_LIST_KEYS.find((k) => Array.isArray(body[k]));
    if (primaryListKey) {
      const list = body[primaryListKey] as unknown[];
      data.count = list.length;
      if (list.length === 0) {
        // i18n-exempt: served to the crew in English
        data.body = { ...body, [primaryListKey]: `0 ${primaryListKey}` };
      } else {
        data.body = body;
      }
    } else {
      data.body = body;
    }
  } else if (body !== undefined) {
    data.body = body;
  }

  const help: string[] = [];
  if (nextPath) {
    // i18n-exempt: served to the crew in English
    help.push(`Run \`${commandName} read --path ${JSON.stringify(nextPath)}\` for the next page`);
  }
  if (!params.fields && rawText.length > GITHUB_FIELDS_HINT_CHARS) {
    // i18n-exempt: served to the crew in English
    help.push("Pass `--fields <dot.path>` to narrow future reads");
  }
  return { data, help };
}

// ---------------------------------------------------------------------------
// 5. github_write (`infinitary-forge-axi write`)
// ---------------------------------------------------------------------------

function shapeGithubWriteAnswer(rawText: string): ShapedAppAnswer | undefined {
  const splitAt = rawText.indexOf("\n\n");
  const jsonPart = splitAt >= 0 ? rawText.slice(0, splitAt) : rawText;
  const trailing = splitAt >= 0 ? rawText.slice(splitAt + 2).trim() : "";
  const parsed = tryParseJson(jsonPart);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.status !== "number") {
    return undefined;
  }
  const o = parsed.value;
  const rateLimit = isRecord(o.rateLimit) ? o.rateLimit : undefined;
  const lowRate =
    rateLimit &&
    typeof rateLimit.remaining === "number" &&
    rateLimit.remaining < RATE_LIMIT_LOW_WATERMARK
      ? rateLimit
      : undefined;
  const data: Record<string, unknown> = {
    status: o.status,
    ok: o.ok,
    ...(lowRate ? { rateLimit: lowRate } : {}),
    ...(o.retryAfterSeconds !== undefined && o.retryAfterSeconds !== null
      ? { retryAfterSeconds: o.retryAfterSeconds }
      : {}),
    ...(typeof o.note === "string" && o.note.length > 0 ? { note: o.note } : {}),
    ...(o.body !== undefined ? { body: o.body } : {}),
    ...(trailing ? { watch: trailing } : {}),
  };
  return { data, help: [] };
}

// ---------------------------------------------------------------------------
// 6. download_artifact (`infinitary-forge-axi artifact`)
// ---------------------------------------------------------------------------

const ARTIFACT_FILE_LINE = /^(\d+) (\d+) (.+)$/;
const ARTIFACT_ARCHIVE_LINE =
  /^archive: (\d+) bytes; files(?: under the named paths)?: (\d+), (\d+) bytes packed$/;

function shapeDownloadArtifactAnswer(
  commandName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer | undefined {
  const parsed = tryParseJson(rawText);
  if (parsed.ok && isRecord(parsed.value) && typeof parsed.value.path === "string") {
    const o = parsed.value;
    const run = isRecord(o.run) ? o.run : undefined;
    const artifact = isRecord(o.artifact) ? o.artifact : undefined;
    const data: Record<string, unknown> = {
      path: o.path,
      bytes: o.bytes,
      extracted: o.extracted,
      ...(o.member ? { member: o.member } : {}),
      ...(o.sha256 ? { sha256: o.sha256 } : {}),
      ...(artifact ? { artifact: `${artifact.name} (${artifact.id})` } : {}),
      ...(run ? { run: `${run.name} #${run.id} (${run.headSha})` } : {}),
      ...(o.selected ? { selected: o.selected } : {}),
    };
    const help = o.extracted
      ? // i18n-exempt: served to the crew in English
        [`Read ${o.path} directly`]
      : // i18n-exempt: served to the crew in English
        [`Unpack ${o.path} into your temporary folder, or use --list / --file`];
    return { data, help };
  }

  // Listing mode (`--list`).
  const lines = rawText.split("\n");
  const archiveMatch = lines.length >= 4 ? ARTIFACT_ARCHIVE_LINE.exec(lines[1] ?? "") : null;
  const showing = lines[3];
  if (archiveMatch && showing !== undefined) {
    let nextOffset: number | undefined;
    const files: Array<{ packed: number; unpacked: number; path: string }> = [];
    for (const line of lines.slice(4)) {
      if (line.startsWith("nextOffset: ")) {
        nextOffset = Number(line.slice("nextOffset: ".length));
        continue;
      }
      const m = ARTIFACT_FILE_LINE.exec(line);
      if (m?.[3]) {
        files.push({ packed: Number(m[1]), unpacked: Number(m[2]), path: m[3] });
      }
    }
    const runId = params.runId;
    const artifactId = params.artifactId;
    const data: Record<string, unknown> = {
      header: lines[0],
      archive_bytes: Number(archiveMatch[1]),
      files_total: Number(archiveMatch[2]),
      packed_bytes: Number(archiveMatch[3]),
      showing,
      ...(nextOffset !== undefined ? { nextOffset } : {}),
      // i18n-exempt: served to the crew in English
      files: files.length === 0 ? "0 files" : files,
    };
    const help: string[] = [];
    if (nextOffset !== undefined && runId !== undefined && artifactId !== undefined) {
      help.push(
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} artifact --run-id ${runId} --artifact-id ${artifactId} --list --offset ${nextOffset}\` for more files`,
      );
    }
    if (files.length > 0 && runId !== undefined && artifactId !== undefined) {
      help.push(
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} artifact --run-id ${runId} --artifact-id ${artifactId} --file <path>\` to unpack one file into evidence`,
      );
    }
    return { data, help };
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// 7. knowledge (`infinitary-knowledge-axi search`)
// ---------------------------------------------------------------------------

const KNOWLEDGE_SEARCH_HEADING = /^(\d+) match(?:es)? in (.+?), best first/;
// i18n-exempt: matches knowledge tool's English cursor prefix
const KNOWLEDGE_NEXT_PREFIX = "next: cursor ";

function shapeKnowledgeAnswer(commandName: string, rawText: string): ShapedAppAnswer | undefined {
  // i18n-exempt: matches knowledge tool's English empty-search marker
  if (rawText.startsWith("No knowledge matched ")) {
    return {
      // i18n-exempt: served to the crew in English
      data: { matches: 0, entries: "0 matching entries", message: rawText },
      help: [
        // i18n-exempt: served to the crew in English
        `Run \`${commandName} search --action search --query <words>\` with other words or an alias`,
      ],
    };
  }
  const lines = rawText.split("\n");
  const head = KNOWLEDGE_SEARCH_HEADING.exec(lines[0] ?? "");
  if (head) {
    const total = Number(head[1]);
    const hits: string[] = [];
    let nextCursor: string | undefined;
    for (const line of lines.slice(1)) {
      if (line.startsWith(KNOWLEDGE_NEXT_PREFIX)) {
        nextCursor = line.slice(KNOWLEDGE_NEXT_PREFIX.length).trim();
      } else if (line.startsWith("- ")) {
        hits.push(line.slice(2));
      }
    }
    const help: string[] = [
      // i18n-exempt: served to the crew in English
      `Run \`${commandName} search --action get --ids <id>\` before relying on a finding`,
    ];
    if (nextCursor) {
      // i18n-exempt: served to the crew in English
      help.push(`Pass \`--cursor ${nextCursor}\` for the next page`);
    }
    return {
      data: {
        total,
        shown: hits.length,
        ...(nextCursor ? { next_cursor: nextCursor } : {}),
        // i18n-exempt: served to the crew in English
        hits: hits.length === 0 ? "0 matching entries" : hits,
      },
      help,
    };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 8. note_progress (`infinitary-task-axi progress`)
// ---------------------------------------------------------------------------

const PROGRESS_PLAN_PATTERN =
  /^Noted on your task's timeline; your saved plan, sent ([^,]+), reads ([^:]+): (\[[\s\S]*\])\./;

function shapeNoteProgressAnswer(rawText: string): ShapedAppAnswer | undefined {
  // i18n-exempt: served to the crew in English
  if (rawText === "Noted on your task's timeline.") {
    return { data: { noted: true }, help: [] };
  }
  const match = PROGRESS_PLAN_PATTERN.exec(rawText);
  if (!match?.[3]) return undefined;
  const parsed = tryParseJson(match[3]);
  if (!parsed.ok || !Array.isArray(parsed.value)) return undefined;
  const afterPlan = rawText.slice(match[0].length).trim();
  const help = afterPlan ? [afterPlan] : [];
  return {
    data: {
      noted: true,
      plan_age: match[1],
      plan_progress: match[2],
      plan: parsed.value,
    },
    help,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Shapes a raw app-tool answer into AXI-compliant structured data + contextual
 * `help` lines for command output. Direct tool calls never call this.
 */
export function shapeAppToolAnswer(
  commandName: string,
  _verb: string,
  toolName: string,
  params: Record<string, unknown>,
  rawText: string,
): ShapedAppAnswer {
  let shaped: ShapedAppAnswer | undefined;
  switch (toolName) {
    case "tasks":
      shaped = shapeTasksAnswer(commandName, params, rawText);
      break;
    case "read_workflow":
      shaped = shapeReadWorkflowAnswer(commandName, params, rawText);
      break;
    case "check_change":
      shaped = shapeCheckChangeAnswer(rawText);
      break;
    case "github_read":
      shaped = shapeGithubReadAnswer(commandName, params, rawText);
      break;
    case "github_write":
      shaped = shapeGithubWriteAnswer(rawText);
      break;
    case "download_artifact":
      shaped = shapeDownloadArtifactAnswer(commandName, params, rawText);
      break;
    case "knowledge":
      shaped = shapeKnowledgeAnswer(commandName, rawText);
      break;
    case "note_progress":
      shaped = shapeNoteProgressAnswer(rawText);
      break;
  }
  if (shaped) return shaped;

  const help: string[] = [];
  const parsed = tryParseJson(rawText);
  if (parsed.ok) {
    if (Array.isArray(parsed.value)) {
      return {
        data: {
          count: parsed.value.length,
          // i18n-exempt: served to the crew in English
          items: parsed.value.length === 0 ? "0 items" : parsed.value,
        },
        help,
      };
    }
    if (isRecord(parsed.value)) {
      return { data: parsed.value, help };
    }
    return { data: { result: parsed.value }, help };
  }
  return { data: { result: rawText || "ok" }, help };
}
