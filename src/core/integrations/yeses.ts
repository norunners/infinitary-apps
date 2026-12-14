import {
  type IntegrationPlacesView,
  placeViewSchema,
  taskYesViewSchema,
} from "@shared/integrations";
import type {
  IntegrationAllowance,
  IntegrationAsk,
  IntegrationPlaceGrant,
  IntegrationScope,
} from "@shared/writeAsk";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationActionSpec } from "./binding";
import { WHOLE_ACTION } from "./scopes";
import type { IntegrationSettingsStore } from "./store";

/**
 * The yeses smaller than an action's rule (docs/integrations.md, "The
 * rules"): a task's Allow for this task (INF-2993), kept on its task, and
 * Always allow here (INF-7339 piece 2), a lasting yes for one place kept in
 * `place-approvals.json`. `IntegrationsService` is their one writer through
 * this helper; each binds the action's signature and rule mark, so a change
 * of either ends it.
 */

/** Bind a yes to what the tool says it does, including MCP's read-only mark. */
export function actionSignature(spec: IntegrationActionSpec): string {
  return JSON.stringify([spec.description, spec.effect]);
}

/**
 * Whether a kept signature still binds this action: its current one, or the
 * one its `earlier` description gave with the same effect, which a yes
 * saved before the action was reworded holds.
 */
export function signatureHolds(spec: IntegrationActionSpec, signature: string): boolean {
  return (
    signature === actionSignature(spec) ||
    (spec.earlier !== undefined && signature === JSON.stringify([spec.earlier, spec.effect]))
  );
}

/** What one yes would cover for this checked input. */
export function scopeOf(spec: IntegrationActionSpec, input: unknown): IntegrationScope {
  return spec.scope ? spec.scope(input) : WHOLE_ACTION;
}

/**
 * What Always allow saves for this call (`IntegrationAsk.always`): the
 * whole action (undefined) for a read or an action whose kind names no
 * place; no lasting yes for a forge's removal or a change to a project's own
 * path; otherwise the place alone (the captain's pick "The same place only;
 * the whole action stays a Settings choice"), which outside a project is the
 * exact request, method and path (the captain's pick "Let Always allow here
 * cover that exact account request").
 */
export function lastingYes(
  spec: IntegrationActionSpec,
  scope: IntegrationScope,
): IntegrationAsk["always"] {
  if (spec.effect === "reads" || !spec.scope) return undefined;
  if (scope.forge && (scope.forge.removes || scope.forge.size === "project")) return "none";
  return "place";
}

/** Why Always allow kept nothing: the card it was clicked on offered no lasting yes for this call. */
// i18n-exempt: words served to the crew, which stay English
export const NO_LASTING_YES =
  "The captain's card offered no lasting yes for this call. Nothing ran.";
/** Why Always allow here kept nothing: its place is longer than a kept place may be (`PLACE_TEXT_MAX`). */
// i18n-exempt: words served to the crew, which stay English
export const PLACE_TOO_LONG =
  "This place is too long to keep as a lasting yes; Only this time can still run it. Nothing ran.";

/** The most places one action keeps; past it the oldest goes, which only ever asks again. */
export const PLACES_PER_ACTION = 64;

/** A connection's row as these yeses need it: its id, its reference and its actions. */
export type YesRow = { id: string; ref: string; actions: readonly IntegrationActionSpec[] };

/** An open task's yeses as Settings lists them (`IntegrationsServiceOptions.openAllowances`). */
export type OpenTaskAllowances = {
  task: string;
  key?: string;
  title: string;
  allowances: readonly IntegrationAllowance[];
};

export class IntegrationYeses {
  constructor(
    private readonly store: IntegrationSettingsStore,
    private readonly asks: IntegrationAskStore | undefined,
    private readonly now: () => number,
  ) {}

  /** The action's rule mark now; empty until its rule or switch first changes. */
  ruleMark(ref: string, spec: IntegrationActionSpec): string {
    return this.store.ruleMarks()[ref]?.[spec.name] ?? "";
  }

  private live(
    ref: string,
    spec: IntegrationActionSpec,
    kept: { signature: string; mark: string },
  ) {
    return signatureHolds(spec, kept.signature) && kept.mark === this.ruleMark(ref, spec);
  }

  /**
   * Whether the task's crewmate may run this call without a card: an
   * allowance of the open task covers the same connection, action, scope and
   * signature, chosen under the action's current rule mark (INF-2993).
   */
  taskAllows(taskId: string, ref: string, spec: IntegrationActionSpec, input: unknown): boolean {
    const scope = scopeOf(spec, input);
    return (this.asks?.allowances?.(taskId) ?? []).some(
      (allowance) =>
        allowance.connection === ref &&
        allowance.action === spec.name &&
        allowance.scope === scope.key &&
        this.live(ref, spec, allowance),
    );
  }

  /**
   * The task's yeses that still hold for this connection and action,
   * whatever their scope: the job a decision model reads (INF-7339 piece 6).
   */
  taskYeses(taskId: string, ref: string, spec: IntegrationActionSpec): IntegrationAllowance[] {
    return (this.asks?.allowances?.(taskId) ?? []).filter(
      (allowance) =>
        allowance.connection === ref &&
        allowance.action === spec.name &&
        this.live(ref, spec, allowance),
    );
  }

  /**
   * Whether a saved place covers this call for any caller: the same action
   * and place, chosen under the action's current signature and rule mark.
   * Only a place Always allow here could save counts.
   */
  placeAllows(ref: string, spec: IntegrationActionSpec, input: unknown): boolean {
    const scope = scopeOf(spec, input);
    if (lastingYes(spec, scope) !== "place") return false;
    return (this.store.places()[ref]?.[spec.name] ?? []).some(
      (grant) => grant.scope === scope.key && this.live(ref, spec, grant),
    );
  }

  /**
   * Keep the captain's Allow for the rest of this task for the ask's task
   * (INF-2993), bound to what ends Always allow; undefined when the ask
   * carries no scope or nothing keeps allowances here, so the click ran it
   * once.
   */
  allowForTask(
    taskId: string,
    ref: string,
    spec: IntegrationActionSpec,
    ask: IntegrationAsk,
  ): IntegrationAllowance | undefined {
    const allow = this.asks?.allow;
    if (!allow || !ask.scope) return undefined;
    const allowance: IntegrationAllowance = {
      connection: ref,
      action: spec.name,
      signature: actionSignature(spec),
      scope: ask.scope.key,
      words: ask.scope.words,
      ...(ask.scope.forge ? { forge: ask.scope.forge } : {}),
      mark: this.ruleMark(ref, spec),
      at: this.now(),
      // The card the captain clicked, which a grouped or asked-ahead row shares, and the row itself.
      card: ask.card ?? `integration-ask-${ask.id}`,
      ask: ask.id,
      ...(ask.reason ? { reason: ask.reason } : {}),
    };
    allow(taskId, allowance);
    return allowance;
  }

  /**
   * Keep Always allow here: one place of one action, replacing the same
   * place kept before; false, keeping nothing, for a place too long to read back.
   */
  keepPlace(
    ref: string,
    spec: IntegrationActionSpec,
    scope: IntegrationScope,
    card: string,
  ): boolean {
    const all = this.store.places();
    const actions = all[ref] ?? {};
    const grant: IntegrationPlaceGrant = {
      scope: scope.key,
      words: scope.words,
      ...(scope.forge ? { forge: scope.forge } : {}),
      signature: actionSignature(spec),
      mark: this.ruleMark(ref, spec),
      at: this.now(),
      card,
    };
    if (!this.store.placeFits(grant)) return false;
    actions[spec.name] = [
      ...(actions[spec.name] ?? []).filter((kept) => kept.scope !== scope.key),
      grant,
    ].slice(-PLACES_PER_ACTION);
    all[ref] = actions;
    this.store.writePlaces(all);
    return true;
  }

  /** The captain's Remove in Settings: forget one place; true when one was kept. */
  forget(ref: string, action: string, scope: string): boolean {
    const all = this.store.places();
    const kept = all[ref]?.[action] ?? [];
    const left = kept.filter((grant) => grant.scope !== scope);
    if (left.length === kept.length) return false;
    this.write(all, ref, action, left);
    return true;
  }

  /** Forget every place of one connection, as signing in again does to Always allow. */
  forgetConnection(ref: string): void {
    const all = this.store.places();
    if (!all[ref]) return;
    delete all[ref];
    this.store.writePlaces(all);
  }

  private write(
    all: Record<string, Record<string, IntegrationPlaceGrant[]>>,
    ref: string,
    action: string,
    left: IntegrationPlaceGrant[],
  ): void {
    const actions = all[ref] ?? {};
    if (left.length) actions[action] = left;
    else delete actions[action];
    if (Object.keys(actions).length) all[ref] = actions;
    else delete all[ref];
    this.store.writePlaces(all);
  }

  /**
   * Forget places that have ended - their connection gone or replaced, their
   * action gone, its signature or rule mark changed - not just ignore them,
   * so changing an action back must ask again. A connection in `away`, kept
   * but missing from this read as one signed out is, keeps its places until
   * it is back to check them against.
   */
  prune(rows: readonly YesRow[], away: readonly string[] = []): void {
    const all = this.store.places();
    const valid: Record<string, Record<string, IntegrationPlaceGrant[]>> = {};
    for (const ref of away) if (all[ref]) valid[ref] = all[ref];
    for (const row of rows)
      for (const spec of row.actions) {
        const kept = (all[row.ref]?.[spec.name] ?? []).filter((grant) =>
          this.live(row.ref, spec, grant),
        );
        if (kept.length) valid[row.ref] = { ...(valid[row.ref] ?? {}), [spec.name]: kept };
      }
    this.store.pruneGrants(all, valid, () => this.store.writePlaces(valid));
  }

  /**
   * What Settings lists (INF-7339 piece 2): each saved place under its
   * connection and action, and each open task's yeses that still hold, by task.
   */
  view(rows: readonly YesRow[], open: readonly OpenTaskAllowances[]): IntegrationPlacesView {
    const all = this.store.places();
    const places = rows.flatMap((row) =>
      row.actions.flatMap((spec) =>
        (all[row.ref]?.[spec.name] ?? [])
          .filter((grant) => this.live(row.ref, spec, grant))
          .map((grant) => ({
            integration: row.id,
            action: spec.name,
            scope: grant.scope,
            words: grant.words,
            ...(grant.forge ? { forge: grant.forge } : {}),
            at: grant.at,
          }))
          .filter((place) => placeViewSchema.safeParse(place).success),
      ),
    );
    const tasks = open.flatMap((task) => {
      const yeses = task.allowances.flatMap((allowance) => {
        const row = rows.find((entry) => entry.ref === allowance.connection);
        const spec = row?.actions.find((entry) => entry.name === allowance.action);
        if (!row || !spec || !this.live(row.ref, spec, allowance)) return [];
        // A task yes over a long recipient list is left off the list rather than break it.
        const yes = taskYesViewSchema.safeParse({
          integration: row.id,
          action: spec.name,
          words: allowance.words,
          ...(allowance.forge ? { forge: allowance.forge } : {}),
        });
        return yes.success ? [yes.data] : [];
      });
      return yeses.length
        ? [{ task: task.task, ...(task.key ? { key: task.key } : {}), title: task.title, yeses }]
        : [];
    });
    return { places, tasks };
  }
}
