import {
  type AutomationEventItem,
  type AutomationSpec,
  type AutomationStandingStarts,
  automationEventFilterSchema,
  automationStandingStartsSchema,
} from "@shared/automation";
import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import type { AppDatabase } from "./db";
import { indexedBy } from "./indexReadiness";
import { prepared } from "./statements";

/**
 * Persistent cron prompts (R3): each row is a schedule whose fires wake the
 * Firstmate agent with its prompt. Five spec shapes only - every N minutes,
 * daily at a time, on chosen weekdays at a time, once at a moment, or each
 * time an integration's event arrives - parsed by the agent from natural
 * language; no cron expressions. A daily or
 * weekly time keeps its IANA time zone; a daily rule made before time
 * zones has none and follows this computer's clock (docs/automation.md).
 */

export type ScheduleSpec = AutomationSpec;

export type ScheduleRecord = {
  id: string;
  spec: ScheduleSpec;
  prompt: string;
  nextFire: number;
  createdAt: number;
  /** Code-stamped authority; absent legacy provenance never grants permission. */
  captainRequested?: boolean;
  name?: string;
  /** The project its prompt is about (a project id); absent for none. */
  projectId?: string;
  /**
   * Only an enabled rule fires; a draft waits for the captain to turn it
   * on, and a completed one-time rule stays until its delivery settles.
   */
  state: RuleState;
  /** Counts saved edits; a delivery names the revision it was planned under. */
  revision: number;
  /**
   * An event rule's place at its integration: where its next look starts.
   * Absent until its first look, and again after it is turned on, resumed
   * or pointed at another event, so what came meanwhile never fires.
   */
  cursor?: string;
  /**
   * Which connection an event rule's integration id stood for when it was
   * pointed there (docs/integrations.md, "Which connection"). Absent on a
   * rule saved before connections had one: it waits until its integration
   * is picked again.
   */
  connection?: string;
  /**
   * The card this rule shows again when it runs (a put-off, docs/card-authoring.md
   * "Not until"; docs/automation.md "A rule that shows a card"): its run
   * raises that card instead of waking the first mate, and the rule
   * finishes after that one run. Absent on every other rule.
   */
  card?: string;
  /**
   * The started task whose hold this rule ends (INF-5145 part 2,
   * docs/automation.md "A rule that ends a hold"): an event rule whose run
   * ends that hold with the event's summary instead of waking the first
   * mate, and finishes after that one run. Absent on every other rule.
   */
  task?: string;
  /**
   * The runbook wake that brought this rule (docs/automation.md, "The
   * heartbeat"): the host keeps it while a runbook that is on names the wake
   * and removes it once none does, and nobody edits or deletes it. Read from
   * its reserved id (`HEARTBEAT_RULE_ID`), never saved in a column.
   */
  brought?: "heartbeat";
  /**
   * Its standing answers to offers to start work (docs/automation.md,
   * "Standing answers to offers to start work"); absent when it has none.
   */
  standingStarts?: AutomationStandingStarts;
  /**
   * The project file that declares this rule (docs/project-files.md): its
   * repository, its key (the file name) and the default-branch commit whose
   * text it runs. Absent on a rule saved in the app.
   */
  source?: RuleSource;
};

export type RuleSource = { repoId: string; key: string; commit: string };

export type RuleState = "draft" | "enabled" | "paused" | "completed";

/**
 * One version of a rule's notes (docs/automation.md, "A rule's notes"):
 * what its runs learned, written by a crewmate a run started or by the
 * captain. An empty text is a cleared page. `revision` is the rule's
 * revision when it was saved, so notes older than the prompt can say so.
 */
export type RuleNotesVersion = {
  version: number;
  text: string;
  at: number;
  revision: number;
  by: "crewmate" | "captain";
  /** The task whose report brought it, for a crewmate's. */
  taskId?: string;
};

/** Lines a task added to a rule's notes that a newer page left out (`ScheduleStore.carryNotes`). */
export type CarriedNotes = {
  id: number;
  taskId: string;
  text: string;
  at: number;
  /** The task last handed them, while it is still the one to fold them in. */
  handedTo?: string;
};

/**
 * Where a delivery stands, as recorded: `waiting` until a turn handles it
 * or it is recalled. Null on a run recorded before deliveries were
 * followed (migration 80).
 */
export type RunDelivery = "waiting" | "handled" | "cancelled" | "screened";

export type RunCancelReason = "edited" | "paused" | "cleared";

export type ScheduleRun = {
  scheduleId: string;
  revision: number;
  plannedAt: number;
  firedAt: number;
  catchUp: boolean;
  /** Further occurrences folded into this one, by downtime or while it waited. */
  missed: number;
  prompt: string;
  /** The events an event rule's run carries, each by its own id; absent on a scheduled run. */
  events?: AutomationEventItem[];
  /** The commit a project file rule's run took its text from; absent on an app rule's. */
  sourceCommit?: string;
};

export type RecordedRun = ScheduleRun & {
  id: number;
  /** The inbox row carrying it while it is not yet handled. */
  inboxId: number | null;
  delivery: RunDelivery | null;
  settledAt: number | null;
  cancelReason: RunCancelReason | null;
  /** Task ids the turn that handled it touched. */
  tasks: string[];
  /** Card ids that turn showed. */
  cards: string[];
  /** The closing words of the turn that handled it, when it ended with any. */
  found?: string;
};

/** Where a fire leaves its rule: its next fire and state, and an event rule's cursor. */
export type Advance = { nextFire: number; state: RuleState; cursor?: string };

/** Completed history is kept this long and this many per rule (docs/automation.md). */
export const RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const RUN_RETENTION_CAP = 1000;

/** The recurring floor (R3 guardrail): never more often than this. */
export const MIN_INTERVAL_MINUTES = 15;

type Row = {
  id: string;
  spec_kind: ScheduleSpec["kind"];
  interval_minutes: number | null;
  hour: number | null;
  minute: number | null;
  at: number | null;
  prompt: string;
  next_fire: number;
  created_at: number;
  captain_requested: number;
  name: string | null;
  state: RuleState;
  revision: number;
  /** A weekly rule's weekdays, comma-separated, 0 for Sunday. */
  days: string | null;
  time_zone: string | null;
  project_id: string | null;
  event_integration: string | null;
  event_name: string | null;
  event_filter: string | null;
  event_waits_for: string | null;
  /** A calendar rule's times after its first, `HH:MM` comma-separated. */
  also_at: string | null;
  event_cursor: string | null;
  event_connection: string | null;
  card_id: string | null;
  task_id: string | null;
  standing_starts: string | null;
  source_repo: string | null;
  source_key: string | null;
  source_commit: string | null;
};

type RunRow = {
  id: number;
  schedule_id: string;
  revision: number;
  planned_at: number;
  fired_at: number;
  catch_up: number;
  missed: number;
  prompt: string;
  inbox_id: number | null;
  delivery: RunDelivery | null;
  settled_at: number | null;
  cancel_reason: RunCancelReason | null;
  tasks: string | null;
  cards: string | null;
  events: string | null;
  found: string | null;
  source_commit: string | null;
};

function itemsOf(json: string | null): AutomationEventItem[] | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is AutomationEventItem =>
            typeof item?.id === "string" && typeof item?.summary === "string",
        )
      : undefined;
  } catch {
    return undefined;
  }
}

function idsOf(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function runOf(row: RunRow): RecordedRun {
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    revision: row.revision,
    plannedAt: row.planned_at,
    firedAt: row.fired_at,
    catchUp: row.catch_up === 1,
    missed: row.missed,
    prompt: row.prompt,
    ...(itemsOf(row.events) ? { events: itemsOf(row.events) } : {}),
    inboxId: row.inbox_id,
    delivery: row.delivery,
    settledAt: row.settled_at,
    cancelReason: row.cancel_reason,
    tasks: idsOf(row.tasks),
    cards: idsOf(row.cards),
    ...(row.found ? { found: row.found } : {}),
    ...(row.source_commit ? { sourceCommit: row.source_commit } : {}),
  };
}

function specOf(row: Row): ScheduleSpec {
  switch (row.spec_kind) {
    case "every":
      return { kind: "every", minutes: row.interval_minutes ?? MIN_INTERVAL_MINUTES };
    case "daily":
      return {
        kind: "daily",
        hour: row.hour ?? 0,
        minute: row.minute ?? 0,
        ...alsoAtOf(row.also_at),
        ...(row.time_zone ? { timeZone: row.time_zone } : {}),
      };
    case "weekly":
      return {
        kind: "weekly",
        days: (row.days ?? "").split(",").filter(Boolean).map(Number),
        hour: row.hour ?? 0,
        minute: row.minute ?? 0,
        ...alsoAtOf(row.also_at),
        timeZone: row.time_zone ?? "UTC",
      };
    case "once":
      return { kind: "once", at: row.at ?? row.next_fire };
    case "event":
      return {
        kind: "event",
        integration: row.event_integration ?? "",
        event: row.event_name ?? "",
        ...(row.event_filter !== null
          ? { filter: automationEventFilterSchema.parse(JSON.parse(row.event_filter)) }
          : {}),
        ...(row.event_waits_for ? { waitsFor: row.event_waits_for } : {}),
      };
  }
}

/** The saved further times as the spec holds them; none for a rule that runs once a day. */
function alsoAtOf(saved: string | null): { alsoAt?: { hour: number; minute: number }[] } {
  const alsoAt = (saved ?? "")
    .split(",")
    .map((clock) => /^(\d{2}):(\d{2})$/.exec(clock))
    .flatMap((match) => (match ? [{ hour: Number(match[1]), minute: Number(match[2]) }] : []));
  return alsoAt.length ? { alsoAt } : {};
}

function alsoAtColumn(spec: ScheduleSpec): string | null {
  if ((spec.kind !== "daily" && spec.kind !== "weekly") || !spec.alsoAt?.length) return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  return spec.alsoAt.map((time) => `${pad(time.hour)}:${pad(time.minute)}`).join(",");
}

/** The spec's own columns, in the order `insert` and `save` write them. */
function specColumns(spec: ScheduleSpec) {
  return [
    spec.kind,
    spec.kind === "every" ? spec.minutes : null,
    spec.kind === "daily" || spec.kind === "weekly" ? spec.hour : null,
    spec.kind === "daily" || spec.kind === "weekly" ? spec.minute : null,
    spec.kind === "once" ? spec.at : null,
    spec.kind === "weekly" ? [...spec.days].sort((a, b) => a - b).join(",") : null,
    (spec.kind === "daily" || spec.kind === "weekly") && spec.timeZone ? spec.timeZone : null,
    spec.kind === "event" ? spec.integration : null,
    spec.kind === "event" ? spec.event : null,
    spec.kind === "event" && spec.filter ? JSON.stringify(spec.filter) : null,
    spec.kind === "event" && spec.waitsFor ? spec.waitsFor : null,
    alsoAtColumn(spec),
  ] as const;
}

function fromRow(row: Row): ScheduleRecord {
  return {
    id: row.id,
    spec: specOf(row),
    prompt: row.prompt,
    nextFire: row.next_fire,
    createdAt: row.created_at,
    captainRequested: row.captain_requested === 1,
    ...(row.name ? { name: row.name } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    state: row.state,
    revision: row.revision,
    ...(row.event_cursor !== null ? { cursor: row.event_cursor } : {}),
    ...(row.event_connection !== null ? { connection: row.event_connection } : {}),
    ...(row.card_id !== null ? { card: row.card_id } : {}),
    ...(row.task_id !== null ? { task: row.task_id } : {}),
    ...standingStartsOf(row.standing_starts),
    ...(row.id === HEARTBEAT_RULE_ID ? { brought: "heartbeat" as const } : {}),
    ...(row.source_repo && row.source_key && row.source_commit
      ? { source: { repoId: row.source_repo, key: row.source_key, commit: row.source_commit } }
      : {}),
  };
}

/** A saved answer that no longer parses is read as none, so the rule asks again. */
function standingStartsOf(column: string | null): { standingStarts?: AutomationStandingStarts } {
  if (column === null) return {};
  try {
    const parsed = automationStandingStartsSchema.safeParse(JSON.parse(column));
    return parsed.success && Object.keys(parsed.data).length > 0
      ? { standingStarts: parsed.data }
      : {};
  } catch {
    return {};
  }
}

/**
 * A file rule's source columns, named and valued; an app rule writes none,
 * so its statements stay the ones a profile from before the columns takes,
 * as the migration tests that write rules on an older schema do.
 */
function sourceColumns(record: ScheduleRecord): {
  names: string;
  marks: string;
  set: string;
  values: string[];
} {
  const source = record.source;
  if (!source) return { names: "", marks: "", set: "", values: [] };
  return {
    // i18n-exempt: SQL, never shown to a person
    names: ", source_repo, source_key, source_commit",
    marks: ", ?, ?, ?",
    set: ", source_repo = ?, source_key = ?, source_commit = ?",
    values: [source.repoId, source.key, source.commit],
  };
}

function standingStartsColumn(record: ScheduleRecord): string | null {
  const answers = record.standingStarts;
  return answers && Object.keys(answers).length > 0 ? JSON.stringify(answers) : null;
}

export class ScheduleStore {
  constructor(private readonly db: AppDatabase) {}

  insert(record: ScheduleRecord): void {
    const source = sourceColumns(record);
    this.db
      .prepare(
        `INSERT INTO schedules (id, spec_kind, interval_minutes, hour, minute, at, days, time_zone, event_integration, event_name, event_filter, event_waits_for, also_at, prompt, next_fire, created_at, captain_requested, name, state, revision, project_id, event_cursor, event_connection, card_id, task_id, standing_starts${source.names})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${source.marks})`,
      )
      .run(
        record.id,
        ...specColumns(record.spec),
        record.prompt,
        record.nextFire,
        record.createdAt,
        record.captainRequested === true ? 1 : 0,
        record.name ?? null,
        record.state,
        record.revision,
        record.projectId ?? null,
        record.cursor ?? null,
        record.connection ?? null,
        record.card ?? null,
        record.task ?? null,
        standingStartsColumn(record),
        ...source.values,
      );
  }

  save(record: ScheduleRecord): void {
    const source = sourceColumns(record);
    this.db
      .prepare(
        `UPDATE schedules SET spec_kind = ?, interval_minutes = ?, hour = ?, minute = ?, at = ?, days = ?, time_zone = ?,
           event_integration = ?, event_name = ?, event_filter = ?, event_waits_for = ?, also_at = ?, prompt = ?, next_fire = ?, captain_requested = ?, name = ?, state = ?,
           revision = ?, project_id = ?, event_cursor = ?, event_connection = ?, card_id = ?, task_id = ?, standing_starts = ?${source.set}
           WHERE id = ?`,
      )
      .run(
        ...specColumns(record.spec),
        record.prompt,
        record.nextFire,
        record.captainRequested === true ? 1 : 0,
        record.name ?? null,
        record.state,
        record.revision,
        record.projectId ?? null,
        record.cursor ?? null,
        record.connection ?? null,
        record.card ?? null,
        record.task ?? null,
        standingStartsColumn(record),
        ...source.values,
        record.id,
      );
  }

  /**
   * One fire, atomically: the occurrence is recorded as a waiting delivery
   * and the rule advances (or completes) in a single transaction, so a
   * restart can neither lose nor repeat it. False means this
   * rule/revision/occurrence was already recorded, and nothing is delivered
   * again. `deliver` runs inside the transaction with the run's id and
   * answers the inbox row carrying it, so a delivery that throws leaves the
   * rule due.
   */
  recordFire(
    run: ScheduleRun,
    next: Advance,
    now: number,
    deliver: (runId: number) => number | null,
  ): boolean {
    return this.db.transaction(() => {
      // As `sourceColumns`: an app rule's run names no source column.
      const source = run.sourceCommit === undefined ? "" : ", source_commit";
      const inserted = this.db
        .prepare(
          `INSERT OR IGNORE INTO schedule_runs (schedule_id, revision, planned_at, fired_at, catch_up, missed, prompt, events${source}, delivery)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?${source ? ", ?" : ""}, 'waiting')`,
        )
        .run(
          run.scheduleId,
          run.revision,
          run.plannedAt,
          run.firedAt,
          run.catchUp ? 1 : 0,
          run.missed,
          run.prompt,
          run.events ? JSON.stringify(run.events) : null,
          ...(run.sourceCommit === undefined ? [] : [run.sourceCommit]),
        );
      this.advance(run.scheduleId, next);
      this.trim(run.scheduleId, now);
      if (inserted.changes === 0) return false;
      const runId = Number(inserted.lastInsertRowid);
      const inboxId = deliver(runId);
      this.db.prepare("UPDATE schedule_runs SET inbox_id = ? WHERE id = ?").run(inboxId, runId);
      return true;
    })();
  }

  /**
   * A look whose every new event the event screen kept from the first mate
   * (docs/automation.md, "The event screen"): one settled run listing them,
   * with no delivery, and the rule's new cursor, in one transaction. Its
   * events count as carried, so none is looked at again.
   */
  recordScreened(run: ScheduleRun, next: Advance, now: number): boolean {
    return this.db.transaction(() => {
      const inserted = this.db
        .prepare(
          `INSERT OR IGNORE INTO schedule_runs (schedule_id, revision, planned_at, fired_at, catch_up, missed, prompt, events, delivery, settled_at)
           VALUES (?, ?, ?, ?, 0, 0, ?, ?, 'screened', ?)`,
        )
        .run(
          run.scheduleId,
          run.revision,
          run.plannedAt,
          run.firedAt,
          run.prompt,
          run.events ? JSON.stringify(run.events) : null,
          now,
        );
      this.advance(run.scheduleId, next);
      this.trim(run.scheduleId, now);
      return inserted.changes > 0;
    })();
  }

  /**
   * A later occurrence joins a delivery still waiting unsent (at most one
   * waits per rule): the run takes the new count and prompt, the rule
   * advances, and `revise` rewrites the waiting message, all in one
   * transaction. False when the message was handed to a turn meanwhile,
   * which changes nothing.
   */
  foldFire(
    runId: number,
    run: Pick<ScheduleRun, "scheduleId" | "missed" | "prompt" | "events">,
    next: Advance,
    revise: () => boolean,
  ): boolean {
    return this.db.transaction(() => {
      if (!revise()) return false;
      // An event rule's run gathers events, not missed times: it is no catch-up.
      if (run.events)
        this.db
          .prepare("UPDATE schedule_runs SET events = ?, prompt = ? WHERE id = ?")
          .run(JSON.stringify(run.events), run.prompt, runId);
      else
        this.db
          .prepare("UPDATE schedule_runs SET missed = ?, catch_up = 1, prompt = ? WHERE id = ?")
          .run(run.missed, run.prompt, runId);
      this.advance(run.scheduleId, next);
      return true;
    })();
  }

  settle(
    runId: number,
    outcome:
      | {
          delivery: "handled";
          at: number;
          tasks: readonly string[];
          cards: readonly string[];
          /** The closing words of the turn that handled it. */
          found?: string;
        }
      | { delivery: "cancelled"; at: number; reason: RunCancelReason },
  ): void {
    this.db
      .prepare(
        `UPDATE schedule_runs SET delivery = ?, settled_at = ?, cancel_reason = ?, tasks = ?, cards = ?, found = ?
         WHERE id = ? AND delivery = 'waiting'`,
      )
      .run(
        outcome.delivery,
        outcome.at,
        outcome.delivery === "cancelled" ? outcome.reason : null,
        outcome.delivery === "handled" ? JSON.stringify(outcome.tasks) : null,
        outcome.delivery === "handled" ? JSON.stringify(outcome.cards) : null,
        outcome.delivery === "handled" ? outcome.found || null : null,
        runId,
      );
  }

  waiting(scheduleId?: string): RecordedRun[] {
    const waiting = indexedBy(this.db, "schedule_runs_waiting");
    const rows = (
      scheduleId === undefined
        ? this.db
            .prepare(
              `SELECT * FROM schedule_runs ${waiting} WHERE delivery = 'waiting' ORDER BY id`,
            )
            .all()
        : this.db
            .prepare(
              `SELECT * FROM schedule_runs ${waiting} WHERE delivery = 'waiting' AND schedule_id = ? ORDER BY id`,
            )
            .all(scheduleId)
    ) as RunRow[];
    return rows.map(runOf);
  }

  runByInbox(inboxId: number): RecordedRun | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM schedule_runs ${indexedBy(this.db, "schedule_runs_inbox")} WHERE inbox_id = ?`,
      )
      .get(inboxId) as RunRow | undefined;
    return row ? runOf(row) : undefined;
  }

  /** When a run fired, while its record is kept. */
  runFiredAt(id: number): number | undefined {
    // i18n-exempt: a query, read by the database alone
    const row = this.db.prepare("SELECT fired_at FROM schedule_runs WHERE id = ?").get(id) as
      | { fired_at: number }
      | undefined;
    return row?.fired_at;
  }

  lastFiredAt(scheduleId: string): number | undefined {
    // Match the history's insertion order, not the clock's greatest timestamp.
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT fired_at FROM schedule_runs WHERE schedule_id = ? ORDER BY id DESC LIMIT 1",
    ).get(scheduleId) as { fired_at: number } | undefined;
    return row?.fired_at;
  }

  runs(scheduleId: string, limit = 50): RecordedRun[] {
    const rows = this.db
      .prepare("SELECT * FROM schedule_runs WHERE schedule_id = ? ORDER BY id DESC LIMIT ?")
      .all(scheduleId, limit) as RunRow[];
    return rows.map(runOf);
  }

  /**
   * Every run's prompt, event summaries and found words written again
   * through `scrub`, which answers the text with the words from outside it
   * found due replaced (INF-952; docs/task-retention.md, "Words from
   * outside"). Each event keeps its id, so an event is still delivered once.
   * A delivery still waiting has its own message (`InboxStore.rewritePending`).
   * Answers how many it replaced.
   */
  rewriteRuns(scrub: (text: string, at: number) => { value: string; replaced: number }): number {
    return this.db.transaction(() => {
      const rows = this.db
        .prepare(
          "SELECT id, fired_at, prompt, events, found FROM schedule_runs WHERE instr(prompt, '[[') > 0 OR instr(COALESCE(events, ''), '[[') > 0 OR instr(COALESCE(found, ''), '[[') > 0",
        )
        .all() as Pick<RunRow, "id" | "fired_at" | "prompt" | "events" | "found">[];
      const update = this.db.prepare(
        "UPDATE schedule_runs SET prompt = ?, events = ?, found = ? WHERE id = ?",
      );
      let replaced = 0;
      for (const row of rows) {
        const prompt = scrub(row.prompt, row.fired_at);
        const found = row.found === null ? null : scrub(row.found, row.fired_at);
        let events = row.events;
        let count = prompt.replaced + (found?.replaced ?? 0);
        if (row.events) {
          try {
            const items = JSON.parse(row.events) as unknown;
            if (Array.isArray(items)) {
              const next = items.map((item) => {
                if (typeof item?.summary !== "string") return item;
                const done = scrub(item.summary, row.fired_at);
                count += done.replaced;
                return done.replaced ? { ...item, summary: done.value } : item;
              });
              events = JSON.stringify(next);
            }
          } catch {
            // Not a list of events: left as it was.
          }
        }
        if (count === 0) continue;
        update.run(prompt.value, events, found?.value ?? null, row.id);
        replaced += count;
      }
      return replaced;
    })();
  }

  private advance(id: string, next: Advance): void {
    this.db
      .prepare("UPDATE schedules SET next_fire = ?, state = ? WHERE id = ?")
      .run(next.nextFire, next.state, id);
    if (next.cursor !== undefined) this.setCursor(id, next.cursor);
  }

  /** An event rule's place at its integration after a look that fired nothing. */
  setCursor(id: string, cursor: string): void {
    this.db.prepare("UPDATE schedules SET event_cursor = ? WHERE id = ?").run(cursor, id);
  }

  /**
   * The ids of the events this rule's runs carried, as far back as its
   * history keeps: an event is delivered once even when a look overlaps.
   */
  carried(scheduleId: string): Set<string> {
    const rows = this.db
      .prepare("SELECT events FROM schedule_runs WHERE schedule_id = ? AND events IS NOT NULL")
      .all(scheduleId) as { events: string }[];
    return new Set(rows.flatMap((row) => (itemsOf(row.events) ?? []).map((item) => item.id)));
  }

  /** A rule's settled runs past the 30-day rule or the count cap, removed. */
  trimRuns(scheduleId: string, now: number): void {
    this.trim(scheduleId, now);
  }

  private trim(scheduleId: string, now: number): void {
    this.db
      .prepare(
        `DELETE FROM schedule_runs WHERE schedule_id = ? AND COALESCE(delivery, '') != 'waiting' AND (fired_at < ? OR id NOT IN (
           SELECT id FROM schedule_runs WHERE schedule_id = ? AND COALESCE(delivery, '') != 'waiting' ORDER BY id DESC LIMIT ?))`,
      )
      .run(scheduleId, now - RUN_RETENTION_MS, scheduleId, RUN_RETENTION_CAP);
  }

  setNextFire(id: string, nextFire: number): void {
    this.db.prepare("UPDATE schedules SET next_fire = ? WHERE id = ?").run(nextFire, id);
  }

  get(id: string): ScheduleRecord | undefined {
    const row = this.db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined;
    return row ? fromRow(row) : undefined;
  }

  list(): ScheduleRecord[] {
    const rows = this.db.prepare("SELECT * FROM schedules ORDER BY created_at").all() as Row[];
    return rows.map(fromRow);
  }

  /** The rules a repository's project files declare (docs/project-files.md). */
  fromRepository(repoId: string): ScheduleRecord[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM schedules WHERE source_repo = ? ORDER BY created_at",
    ).all(repoId) as Row[];
    return rows.map(fromRow);
  }

  /**
   * The rules that end a hold (`task`): one task's, or every task's. A
   * partial index finds them, so a task's change never reads every rule.
   */
  linked(taskId?: string): ScheduleRecord[] {
    const rows = (
      taskId === undefined
        ? this.db.prepare("SELECT * FROM schedules WHERE task_id IS NOT NULL").all()
        : this.db.prepare("SELECT * FROM schedules WHERE task_id = ?").all(taskId)
    ) as Row[];
    return rows.map(fromRow);
  }

  /**
   * Remove a rule but keep its runs and their history, which the 30-day
   * rule trims (`trimRuns`): a brought rule leaves this way when its runbook
   * goes off, and finds its history again under the same id if it comes back.
   */
  removeKeepingRuns(id: string): void {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM schedules WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM schedule_notes WHERE schedule_id = ?").run(id);
      // i18n-exempt: SQL, never shown to a person
      this.db.prepare("DELETE FROM schedule_notes_carried WHERE schedule_id = ?").run(id);
    })();
  }

  delete(id: string): void {
    this.db.transaction(() => {
      this.removeKeepingRuns(id);
      this.db.prepare("DELETE FROM schedule_runs WHERE schedule_id = ?").run(id);
    })();
  }

  notes(scheduleId: string): RuleNotesVersion | undefined {
    const row = this.db
      .prepare("SELECT * FROM schedule_notes WHERE schedule_id = ? ORDER BY version DESC LIMIT 1")
      .get(scheduleId) as NotesRow | undefined;
    return row ? notesOf(row) : undefined;
  }

  notesHistory(scheduleId: string): RuleNotesVersion[] {
    const rows = this.db
      .prepare("SELECT * FROM schedule_notes WHERE schedule_id = ? ORDER BY version DESC")
      .all(scheduleId) as NotesRow[];
    return rows.map(notesOf);
  }

  /**
   * A new version of a rule's notes, numbered after the newest. With
   * `expected`, it is written only while the newest version is still that
   * one (0 for none), and answers undefined otherwise, so two writers never
   * overwrite each other unseen.
   */
  saveNotes(
    scheduleId: string,
    notes: Omit<RuleNotesVersion, "version">,
    expected?: number,
  ): RuleNotesVersion | undefined {
    return this.db.transaction(() => {
      const current = this.notes(scheduleId)?.version ?? 0;
      if (expected !== undefined && expected !== current) return undefined;
      const version = current + 1;
      this.db
        .prepare(
          "INSERT INTO schedule_notes (schedule_id, version, text, at, revision, by, task_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          scheduleId,
          version,
          notes.text,
          notes.at,
          notes.revision,
          notes.by,
          notes.taskId ?? null,
        );
      return { version, ...notes };
    })();
  }

  /** Keep lines a task added to a rule's notes that a newer page left out, for the next task to fold in. */
  carryNotes(scheduleId: string, carried: Omit<CarriedNotes, "id" | "handedTo">): void {
    this.db
      .prepare(
        // i18n-exempt: SQL, never shown to a person
        "INSERT INTO schedule_notes_carried (schedule_id, task_id, text, at) VALUES (?, ?, ?, ?)",
      )
      .run(scheduleId, carried.taskId, carried.text, carried.at);
  }

  /** Every carried set of lines of a rule, oldest first. */
  carriedNotes(scheduleId: string): CarriedNotes[] {
    const rows = this.db
      .prepare(
        // i18n-exempt: SQL, never shown to a person
        "SELECT id, task_id, text, at, handed_to FROM schedule_notes_carried WHERE schedule_id = ? ORDER BY id",
      )
      .all(scheduleId) as {
      id: number;
      task_id: string;
      text: string;
      at: number;
      handed_to: string | null;
    }[];
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      text: row.text,
      at: row.at,
      ...(row.handed_to !== null ? { handedTo: row.handed_to } : {}),
    }));
  }

  /** Mark carried lines handed to `taskId`, the one task that folds them in while it is open, or to none. */
  handCarriedNotes(scheduleId: string, taskId: string | null, ids: readonly number[]): void {
    const hand = this.db.prepare(
      // i18n-exempt: SQL, never shown to a person
      "UPDATE schedule_notes_carried SET handed_to = ? WHERE schedule_id = ? AND id = ?",
    );
    this.db.transaction(() => {
      for (const id of ids) hand.run(taskId, scheduleId, id);
    })();
  }

  /** Drop the carried lines handed to `taskId`, once it reported its page. */
  clearCarriedNotes(scheduleId: string, taskId: string): void {
    this.db
      // i18n-exempt: SQL, never shown to a person
      .prepare("DELETE FROM schedule_notes_carried WHERE schedule_id = ? AND handed_to = ?")
      .run(scheduleId, taskId);
  }

  /** One transaction over the schedules and whatever else shares their database (the inbox). */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  clear(): void {
    this.db.prepare("DELETE FROM schedules").run();
    this.db.prepare("DELETE FROM schedule_runs").run();
    this.db.prepare("DELETE FROM schedule_notes").run();
    // i18n-exempt: SQL, never shown to a person
    this.db.prepare("DELETE FROM schedule_notes_carried").run();
  }
}

type NotesRow = {
  schedule_id: string;
  version: number;
  text: string;
  at: number;
  revision: number;
  by: RuleNotesVersion["by"];
  task_id: string | null;
};

function notesOf(row: NotesRow): RuleNotesVersion {
  return {
    version: row.version,
    text: row.text,
    at: row.at,
    revision: row.revision,
    by: row.by,
    ...(row.task_id !== null ? { taskId: row.task_id } : {}),
  };
}

/** A run's delivered events, and how many the event screen skipped when it skipped any. */
export function eventCounts(events: readonly { screened?: true }[] | undefined) {
  if (!events) return {};
  const screened = events.filter((event) => event.screened).length;
  return { events: events.length - screened, ...(screened ? { screened } : {}) };
}
