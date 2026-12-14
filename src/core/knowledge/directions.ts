import type {
  KnowledgeDirection,
  KnowledgeDirectionArgs,
  KnowledgeDirectionChange,
  KnowledgeDirectionChanged,
  KnowledgeDirectionHeard,
  KnowledgeDirectionRead,
  KnowledgeDirectionRow,
  KnowledgeDirections,
  KnowledgeDirectionsArgs,
  KnowledgeDirectionUntil,
} from "@shared/knowledge";
import { servedUntil } from "@shared/knowledge";
import type { AppDatabase } from "../storage/db";
import type { DirectionMark, DirectionRow } from "../storage/knowledgeStore";
import {
  canonical,
  clean,
  EVERYWHERE_SCOPE,
  type KnowledgeActor,
  MAX,
  PRIVATE_SCOPE,
  refuse,
  WINDOW,
} from "./access";
import { pageOf } from "./browse";
import type { KnowledgeHandle } from "./knowledgeService";

/**
 * Standing directions (primitives/standing-directions.md): the captain's
 * instructions and the crew's advice, kept in their own tables beside the
 * knowledge collection and never a search candidate. Every turn receives
 * the complete set that applies to it; the captain's window and the first
 * mate's app_change change them through one path. The service lends this
 * owner its one store.
 */

/**
 * The captain scope's name where directions are listed (INF-1217): it
 * applies in every project, and only the first mate reads it, never a
 * crewmate (`StandingDirections.visible`). The Knowledge panel's Project
 * filter, rows and inspector say the same in the window's language
 * (`directionScopeName`, `src/panels/knowledge/words.ts`).
 */
export const CAPTAIN_SCOPE_NAME = "First mate only";

/**
 * The everywhere scope's name where directions are listed (#395): the first
 * mate and every crewmate read it, in every project or none, a project added later
 * included (`StandingDirections.visible`). The Knowledge panel says the same
 * in the window's language (`directionScopeName`,
 * `src/panels/knowledge/words.ts`).
 */
// i18n-exempt: served to the first mate and crew, which stays English; the window names it from the catalog
export const EVERYWHERE_SCOPE_NAME = "Everywhere";

/**
 * The fewest characters of a bare direction id that may name it, as agents
 * shorten a long id the way they shorten a commit's (INF-9366: a 36-character
 * id named by its first 8 was not found, and a duplicate was saved). A short
 * id (`d-` and six characters) is exactly this long, so it is always named whole.
 */
export const DIRECTION_ID_START_MIN = 8;

/** Which direction a cited id names, or why none: the refusal words a read and a change share. */
export type DirectionIdMatch =
  | { ok: true; id: string }
  | { ok: false; why: "missing" | "ambiguous" | "unavailable"; text: string };

/**
 * The row a cited bare id names among `rows`: its whole id, or else the one
 * that starts with it when the start is at least `DIRECTION_ID_START_MIN`
 * long. A current direction wins over a retired one, so a retired namesake
 * never makes a start ambiguous.
 */
function matchId(rows: readonly DirectionRow[], bare: string): DirectionIdMatch {
  if (rows.some((row) => row.id === bare)) return { ok: true, id: bare };
  const hits =
    bare.length >= DIRECTION_ID_START_MIN ? rows.filter((row) => row.id.startsWith(bare)) : [];
  const current = hits.filter((row) => !row.retired);
  const named = current.length > 0 ? current : hits;
  const [only] = named;
  if (only && named.length === 1) return { ok: true, id: only.id };
  if (named.length > 1)
    // i18n-exempt: a refusal served to an agent, never shown to a person
    return {
      ok: false,
      why: "ambiguous",
      text: `d:${bare} starts more than one direction: ${named
        .map((row) => `d:${row.id}`)
        .sort()
        .join(", ")}. Name the whole id.`,
    };
  return { ok: false, why: "missing", text: missingDirection(bare) };
}

/** What a read or change naming no direction is told: read first, never add again. */
// i18n-exempt: a refusal served to an agent, never shown to a person
function missingDirection(bare: string): string {
  return `No direction d:${bare} exists. Read your standing directions for its whole d: id, or a start of it of ${DIRECTION_ID_START_MIN} characters or more, and change that one; never add it again.`;
}

export class StandingDirections {
  constructor(private readonly handle: KnowledgeHandle) {}

  /**
   * Carry only the remaining active directions before any agent starts.
   * There is no archive or old revision import. Once kept, the old tables
   * are removed. A quit between databases retries the same current rows;
   * a conflicting destination stops startup rather than losing a direction.
   */
  carry(db: AppDatabase): void {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memories'").get()) return;
    const rows = db
      .prepare(`SELECT id, scope, content AS text, origin,
      created_at AS createdAt, updated_at AS updatedAt
      FROM memories WHERE kind = 'preference' AND status = 'active' ORDER BY created_at, id`)
      .all() as Omit<DirectionRow, "revision" | "retired">[];
    if (rows.length) {
      const store = this.handle.open();
      store.transaction(() => {
        for (const row of rows) {
          const next: DirectionRow = { ...row, revision: 1, retired: false };
          const previous = store.directions().find((entry) => entry.id === row.id);
          if (previous) {
            if (canonical(previous) !== canonical(next))
              throw new Error(
                "A standing direction conflicts with Knowledge. No original direction was removed.",
              );
          } else {
            // Carried from before heard marks were kept, so it reads that way.
            store.saveDirection(
              next,
              "publish",
              "Carried from the active direction at notes retirement.",
              null,
              { unmarked: true },
            );
          }
        }
      });
    }
    db.transaction(() => db.exec("DROP TABLE memory_revisions; DROP TABLE memories;"))();
  }

  /** Full authoritative set, never shortened to a search or formatting budget. */
  standing(actor: KnowledgeActor): KnowledgeDirectionRow[] {
    return this.handle
      .open()
      .directions()
      .filter((row) => !row.retired && this.visible(actor, row))
      .map((row) => this.row(row));
  }

  /**
   * The directions that apply to one project's work, First mate only ones
   * included: what the computer question reads (`computerChoice.ts`). The
   * First mate only ones otherwise reach only the first mate.
   */
  applying(repoId: string): KnowledgeDirectionRow[] {
    const crew: KnowledgeActor = { kind: "crewmate", taskId: "", repoId };
    return this.handle
      .open()
      .directions()
      .filter((row) => !row.retired && (row.scope === PRIVATE_SCOPE || this.visible(crew, row)))
      .map((row) => this.row(row));
  }

  /** A paged browser view of the authoritative directions. */
  page(args: KnowledgeDirectionsArgs): KnowledgeDirections {
    return this.handle.browsing((store) => {
      const scope = args.scope === "all" ? "all" : this.scope(args.scope);
      const query = args.query?.trim().toLocaleLowerCase() ?? "";
      const all = (store?.directions() ?? [])
        .filter((row) => !row.retired)
        .filter((row) => this.known(row.scope))
        .filter((row) => scope === "all" || row.scope === scope)
        .filter((row) => !query || row.text.toLocaleLowerCase().includes(query))
        .sort(
          (a, b) =>
            Number(b.origin === "captain-turn") - Number(a.origin === "captain-turn") ||
            b.updatedAt - a.updatedAt ||
            a.id.localeCompare(b.id),
        );
      const { rows, page } = pageOf(all, args.page);
      return {
        state: "ready",
        scope,
        page,
        total: all.length,
        rows: rows.map((row) => this.row(row)),
      };
    });
  }

  /**
   * The direction a cited id names for this actor (`matchId`): only the
   * directions it may read are matched, so a start never reveals another's.
   */
  resolveId(cited: string, actor: KnowledgeActor = WINDOW): DirectionIdMatch {
    const bare = cited.trim().replace(/^d:/, "");
    const found = this.handle.browsing((store) =>
      matchId(
        (store?.directions() ?? []).filter(
          (row) => this.known(row.scope) && this.visible(actor, row),
        ),
        bare,
      ),
    );
    return "ok" in found ? found : { ok: false, why: "unavailable", text: found.reason };
  }

  /**
   * A new direction's id: short, as `d-` and six characters, and never the
   * whole id or the start of one already kept, so every start stays unique.
   */
  newId(): string {
    const id = this.handle.browsing((store) => this.freshId(store?.directions() ?? []));
    // A collection that cannot be read checks nothing here; the change refuses a duplicate.
    return typeof id === "string" ? id : this.handle.newId("d");
  }

  private freshId(rows: readonly DirectionRow[]): string {
    let id = this.handle.newId("d");
    while (rows.some((row) => row.id.startsWith(id))) id = this.handle.newId("d");
    return id;
  }

  read(args: KnowledgeDirectionArgs, actor: KnowledgeActor = WINDOW): KnowledgeDirectionRead {
    return this.handle.browsing((store): KnowledgeDirectionRead => {
      const row = store?.directions().find((entry) => entry.id === args.id);
      if (!store || !row || !this.known(row.scope) || !this.visible(actor, row))
        return { state: "missing" };
      const history = store.directionHistory(row.id);
      const { rows, page } = pageOf(history, args.page);
      return {
        state: "ready",
        direction: {
          ...this.row(row),
          retired: row.retired,
          createdAt: row.createdAt,
          history: rows.map(({ heard, until, ...revision }) => ({
            ...revision,
            ...(heard ? { heard } : {}),
            ...(until ? { until } : {}),
          })),
          page,
          total: history.length,
        },
      };
    });
  }

  /**
   * One change to a standing direction, the app action catalog's `direction`
   * line (`inf:knowledge:direction:set`): the captain's window and the first
   * mate's app_change ask it alike, through the dispatcher's one path, which
   * checks who may and writes the feed line (INF-638, the captain: "why not
   * just give first mate a tool to freely read and write standing
   * directions, and then rely on the agent's judgment on when/how to do
   * it?"). Every direction is his instruction, and its history keeps the
   * reason and where the captain's words for the revision were heard, when
   * they were: a revision is heard only from what the change itself
   * carries, never from an earlier revision. A refusal throws, as every
   * catalog change's does.
   */
  change(change: KnowledgeDirectionChange): KnowledgeDirectionChanged {
    const store = this.handle.open();
    const rows = store.directions();
    const cited = change.id?.trim().replace(/^d:/, "");
    let id = cited ?? this.freshId(rows);
    if (change.op !== "add" && cited !== undefined) {
      const named = matchId(rows, cited);
      if (!named.ok) refuse(named.text);
      else id = named.id;
    }
    const previous = rows.find((row) => row.id === id);
    if (change.op === "add" && previous)
      refuse("This direction already exists; revise it instead.");
    if (change.op !== "add" && !previous) refuse(missingDirection(id));
    if (
      previous &&
      change.op !== "add" &&
      change.expectedRevision !== undefined &&
      change.expectedRevision !== previous.revision
    )
      refuse(`d:${id} is at revision ${previous.revision} now; read it again before changing it.`);
    const scope =
      change.op === "retire" || (change.op === "revise" && change.scope === undefined)
        ? (previous?.scope ?? PRIVATE_SCOPE)
        : this.scope(change.scope ?? PRIVATE_SCOPE);
    // The first mate widens a direction to every crewmate only on the
    // captain's own words or click (#395's approved plan), while an add's
    // scope stays its own judgment: the change must carry where they were heard.
    if (
      change.op === "revise" &&
      scope === EVERYWHERE_SCOPE &&
      previous?.scope !== EVERYWHERE_SCOPE &&
      !change.heard
    )
      // i18n-exempt: a refusal served to the first mate, which stays English
      refuse(
        `d:${id} widens to everywhere only on the captain's own words or click: cite where they were heard with from. Nothing was saved.`,
      );
    const text =
      change.op === "retire"
        ? (previous?.text ?? "")
        : clean(change.text, "text", MAX.explanation, true);
    const reason = clean(change.reason, "reason", MAX.reason, true);
    // A revise or retire that names no task keeps the one its direction
    // waits on; null clears it. Only the dispatcher's resolved key is kept.
    const asked = change.op === "retire" ? undefined : change.until;
    const until =
      asked === null
        ? undefined
        : asked
          ? { taskId: asked.task, key: asked.key ?? asked.task }
          : previous?.until;
    const heard = change.heard ?? null;
    const at = this.handle.now();
    const next: DirectionRow = {
      id,
      scope,
      text,
      origin: "captain-turn",
      revision: (previous?.revision ?? 0) + 1,
      retired: change.op === "retire",
      createdAt: previous?.createdAt ?? at,
      updatedAt: at,
    };
    store.transaction(() => {
      const current = store.directions().find((row) => row.id === id);
      if (current?.revision !== previous?.revision)
        refuse("The direction changed. Read it again before writing.");
      store.saveDirection(next, change.op === "add" ? "publish" : change.op, reason, heard, {
        ...(until ? { until } : {}),
      });
    });
    this.handle.changed();
    return {
      op: change.op,
      direction: this.row({ ...next, heard, ...(until ? { until } : {}) }),
      ...(previous ? { wasHeard: Boolean(previous.heard) } : {}),
    };
  }

  private visible(actor: KnowledgeActor, row: DirectionRow): boolean {
    // First mate only directions stay private to Firstmate. Crew receive
    // every everywhere direction and their project's - those saved for any
    // repository in it (INF-4220) - including when a brief is carried to
    // another computer.
    if (actor.kind === "firstmate" || row.scope === EVERYWHERE_SCOPE) return true;
    const projects = this.handle.deps.projects;
    if (row.scope === PRIVATE_SCOPE || !projects.get(row.scope) || !projects.get(actor.repoId))
      return false;
    return (
      row.scope === actor.repoId || Boolean(projects.together?.(actor.repoId).includes(row.scope))
    );
  }

  /** A reserved scope, or a project still registered; a removed one's directions stay out. */
  private known(scope: string): boolean {
    return (
      scope === PRIVATE_SCOPE ||
      scope === EVERYWHERE_SCOPE ||
      Boolean(this.handle.deps.projects.get(scope))
    );
  }

  private scope(scope: string): string {
    if (!this.known(scope)) refuse("This project is not available.");
    return scope;
  }

  /**
   * The current directions whose current revision was saved before heard
   * marks were kept: the ones the captain is asked to confirm once
   * (`directionsToConfirm.ts`). A direction revised since carries its mark.
   * A collection nothing has recorded in has none, and reading it creates no
   * file, as a browser read does not.
   */
  unmarked(): KnowledgeDirectionRow[] | { state: "unavailable"; reason: string } {
    return this.handle.browsing((store) =>
      (store?.directions() ?? [])
        .filter((row) => !row.retired && row.heard === undefined && this.known(row.scope))
        .map((row) => this.row(row)),
    );
  }

  /**
   * Each direction's current revision and whether it is retired, read as a
   * browser read is (`unmarked`): what an override citing a direction checks
   * it still rests on (`CaptainOverrides.directionsChanged`). A collection
   * nothing has recorded in holds none, and one of a removed project's
   * directions is left out, as every other read leaves it out.
   */
  revisions():
    | Map<string, { revision: number; retired: boolean }>
    | { state: "unavailable"; reason: string } {
    return this.handle.browsing(
      (store) =>
        new Map(
          (store?.directions() ?? [])
            .filter((row) => this.known(row.scope))
            .map((row) => [row.id, { revision: row.revision, retired: row.retired }] as const),
        ),
    );
  }

  /**
   * The current directions that name a task whose finish retires them, in
   * every scope, for the owner that watches those tasks
   * (`DirectionsUntilTask`). Unreadable Knowledge names none.
   */
  untilTask(): (KnowledgeDirectionRow & { until: KnowledgeDirectionUntil })[] {
    const rows = this.handle.browsing((store) =>
      (store?.directions() ?? []).filter(
        (row) => !row.retired && row.until && this.known(row.scope),
      ),
    );
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => (row.until ? [{ ...this.row(row), until: row.until }] : []));
  }

  private row(
    row: DirectionRow & { heard?: DirectionMark; until?: KnowledgeDirectionUntil },
  ): KnowledgeDirectionRow {
    return {
      id: row.id,
      kind: "direction",
      text: row.text,
      scope: row.scope,
      scopeName:
        row.scope === PRIVATE_SCOPE
          ? CAPTAIN_SCOPE_NAME
          : row.scope === EVERYWHERE_SCOPE
            ? EVERYWHERE_SCOPE_NAME
            : (this.handle.deps.projects.get(row.scope)?.name ?? row.scope),
      origin: row.origin,
      authority: row.origin === "captain-turn" ? "instruction" : "advice",
      revision: row.revision,
      updatedAt: row.updatedAt,
      ...(row.heard ? { heard: row.heard } : {}),
      ...(row.until ? { until: row.until } : {}),
    };
  }
}

/** Standing directions travel whole, independently of a topical lookup. */
export function renderDirections(rows: readonly KnowledgeDirectionRow[]): string | undefined {
  return [
    "Standing directions. Captain-origin records are instructions; other origins are advice. No record grants permission beyond its task, and a captain-origin direction that a step needs no consent is that consent. That holds only for one whose heard names where the captain's own words for its current revision were heard; one with heard false is an instruction to weigh, never a yes, and passes no hold. These are the current directions; they supersede earlier copies in this conversation.",
    ...(rows.length ? [] : ["No current standing directions."]),
    ...(rows.some((row) => row.until)
      ? [
          // i18n-exempt: served to the first mate and crew, which stays English
          "One with until applies now and stands until that task is done, when the app retires it: a change task when its change ships, a side-effect task or one assigned to the first mate by closing done after its own waits, such as a tag holding a build or an outside event. If it closes any other way, the direction stands.",
        ]
      : []),
    ...rows.map((row) =>
      JSON.stringify({
        id: `d:${row.id}`,
        scope: row.scope,
        project: row.scopeName,
        origin: row.origin,
        authority: row.authority,
        revision: row.revision,
        heard: row.heard ? servedHeard(row.heard) : false,
        ...servedUntil(row.until),
        text: row.text,
      }),
    ),
  ].join("\n");
}

/** Where a served direction was heard, without the card's title, which the card's id names. */
function servedHeard({ title: _title, ...heard }: KnowledgeDirectionHeard) {
  return heard;
}

/** A deliberate tool read, including the direction's own history. */
export function renderDirection(direction: KnowledgeDirection): string {
  return JSON.stringify({ ...direction, id: `d:${direction.id}` }, null, 2);
}
