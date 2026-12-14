import type { CommittedPlacement } from "@shared/placement";
import type { WorkShape } from "@shared/routingPolicy";
import type { SpawnIntent } from "../orchestrator/intentBrief";
import { composeDelivery, type EvidenceRow, type PermissionRow } from "./taskDeliveryStore";
import { type TaskExecution, withTurn } from "./taskExecutionStore";
import { withPolicies } from "./taskPolicyStore";
import type {
  PendingSettleIntent,
  TaskActivity,
  TaskClosedReason,
  TaskDelivery,
  TaskGate,
  TaskKind,
  TaskRecord,
  TaskStartPolicy,
  TaskStatus,
  TaskWorkspaceState,
} from "./taskRecordTypes";
import { REFERENCE_SHAPE_FIELDS, type TaskReference } from "./taskReferenceStore";

/**
 * A saved task row read as a task record (`TaskStore`'s reads,
 * src/core/storage/taskRecords.ts): its columns, and the record composed
 * from them with its references, policy inputs, running work and delivery
 * facts.
 */

export type Row = {
  id: string;
  key: string | null;
  seq: number | null;
  project_id: string | null;
  parent_id: string | null;
  kind: TaskKind;
  title: string;
  goal: string | null;
  intent_json: string | null;
  prompt: string;
  repo_id: string | null;
  repo_dir: string;
  worktree_dir: string;
  branch: string;
  session_file: string | null;
  account_id: string | null;
  device_id?: string | null;
  placement_json?: string | null;
  difficulty: TaskRecord["difficulty"];
  shape_json: string | null;
  gate_kind: TaskGate["kind"] | null;
  gate_ref: string | null;
  gate_until: number | null;
  gate_reason: string | null;
  gate_cause?: TaskGate["cause"] | null;
  gate_update_json?: string | null;
  status: TaskStatus;
  activity: TaskActivity | null;
  closed_reason: TaskClosedReason | null;
  priority: number;
  start_policy: TaskStartPolicy;
  workspace_state: TaskWorkspaceState;
  outcome: string | null;
  outcome_summary: string | null;
  delivery_json: string | null;
  pending_settle_json: string | null;
  idle_since: number | null;
  recovery_rung: number | null;
  recovery_count: number | null;
  recovery_at: number | null;
  assignee: string | null;
  model: string | null;
  created_at: number;
  updated_at: number | null;
  started_at: number | null;
  closed_at: number | null;
  test_path?: string | null;
  captain_opened_at?: number | null;
  verdict?: string | null;
  start_notice?: string | null;
  pinned_at?: number | null;
  short_title?: string | null;
};

/** A shape as it is read: the stored fields, and each reference under its older field. */
function withReferences(
  shape: WorkShape | null,
  references: readonly TaskReference[] | undefined,
): WorkShape | null {
  if (!shape || !references?.length) return shape;
  const composed: WorkShape = { ...shape };
  for (const reference of references)
    composed[REFERENCE_SHAPE_FIELDS[reference.kind]] = reference.ref;
  return composed;
}

export type DeliveryRecords = { evidence?: EvidenceRow; permissions?: PermissionRow };

/**
 * Gives `record` its `field` as `compute` answers it on the first read, from
 * the saved text the read already holds, so the value is the one saved when
 * the record was read whenever it is first asked for. The field is an own,
 * enumerable property like any other, so a spread, a copy or a comparison
 * reads it; a write replaces it. A list of tasks whose readers never ask
 * for a field decodes none of it (INF-4314).
 */
function onFirstRead<K extends keyof TaskRecord>(
  record: TaskRecord,
  field: K,
  compute: () => TaskRecord[K],
): TaskRecord {
  let known = false;
  let value: TaskRecord[K];
  Object.defineProperty(record, field, {
    configurable: true,
    enumerable: true,
    get() {
      if (!known) {
        value = compute();
        known = true;
      }
      return value;
    },
    set(next: TaskRecord[K]) {
      Object.defineProperty(record, field, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: next,
      });
    },
  });
  return record;
}

/**
 * A record as it is read (INF-1296 pieces 2 to 4): its row, its shape with
 * its references and policy inputs, its running work as `task_execution`
 * holds it, and its delivery facts with their evidence and permission
 * rows. `execution` and `delivery` are undefined on a database from before
 * those tables, whose row still holds those columns itself.
 *
 * The delivery facts are composed when first read (`onFirstRead`): their
 * evidence holds the change's whole story, live validation and repair
 * ledger, most of a long record's saved words, and a list of the board's
 * rows read none of it. An older field nothing reads stays out, as it did
 * when the column held it.
 */
export function composed(
  record: TaskRecord,
  references: readonly TaskReference[] | undefined,
  policies: Parameters<typeof withPolicies>[1],
  execution: TaskExecution | undefined,
  delivery?: DeliveryRecords,
): TaskRecord {
  const shape = withPolicies(withReferences(record.shape, references), policies);
  const history = record.delivery;
  const result: TaskRecord = {
    ...record,
    shape,
    ...(execution
      ? {
          sessionFile: execution.sessionFile,
          accountId: execution.accountId,
          deviceId: execution.deviceId,
          placement: execution.placement,
          idleSince: execution.idleSince,
          recoveryRung: execution.recoveryRung,
          recoveryCount: execution.recoveryCount,
          recoveryAt: execution.recoveryAt,
          startNotice: execution.startNotice,
          backlogSince: execution.backlogSince,
        }
      : {}),
    ...(delivery
      ? {
          pendingSettle: parseJson<PendingSettleIntent>(
            delivery.permissions?.pending_settle_json ?? null,
          ),
        }
      : {}),
  };
  if (!delivery && !execution) return result;
  return onFirstRead(result, "delivery", () => {
    const saved = delivery
      ? withoutRetired(
          composeDelivery(
            history as Record<string, unknown> | null,
            delivery.evidence,
            delivery.permissions,
          ) as TaskDelivery | null,
          "landedAt",
        )
      : history;
    return execution ? withTurn(saved, execution.turn) : saved;
  });
}

/**
 * Fields an older build saved that nothing reads any more: a work shape's
 * `knowledge_access` (INF-1288 piece 3) and `issue`, the saved issue link
 * (INF-6845 piece 3), and the delivery facts' `landedAt`. A read leaves
 * them out, so no surface shows them and the row's next write no longer
 * carries them. No migration rewrites the rows, so an older build still
 * opens the profile.
 */
function withoutRetired<T extends object>(value: T | null, ...fields: string[]): T | null {
  if (!value || !fields.some((field) => Object.hasOwn(value, field))) return value;
  const kept = { ...(value as Record<string, unknown>) };
  for (const field of fields) delete kept[field];
  return kept as T;
}

export function parseJson<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function fromRow(row: Row): TaskRecord {
  return {
    id: row.id,
    key: row.key ?? "",
    seq: row.seq ?? 0,
    projectId: row.project_id ?? "",
    parentId: row.parent_id,
    kind: row.kind,
    title: row.title,
    goal: row.goal,
    intent: parseJson<SpawnIntent>(row.intent_json),
    prompt: row.prompt,
    repoId: row.repo_id,
    repoDir: row.repo_dir,
    worktreeDir: row.worktree_dir,
    branch: row.branch,
    sessionFile: row.session_file,
    accountId: row.account_id,
    deviceId: row.device_id ?? null,
    placement: parseJson<CommittedPlacement>(row.placement_json ?? null),
    difficulty: row.difficulty,
    shape: withoutRetired(parseJson<WorkShape>(row.shape_json), "knowledge_access", "issue"),
    gate: row.gate_kind
      ? {
          kind: row.gate_kind,
          ...(row.gate_ref ? { ref: row.gate_ref } : {}),
          ...(row.gate_until !== null ? { until: row.gate_until } : {}),
          ...(row.gate_reason ? { reason: row.gate_reason } : {}),
          ...(row.gate_cause ? { cause: row.gate_cause } : {}),
          ...(row.gate_update_json
            ? { update: parseJson<NonNullable<TaskGate["update"]>>(row.gate_update_json)! }
            : {}),
        }
      : null,
    status: row.status,
    activity: row.activity,
    closedReason: row.closed_reason,
    priority: row.priority,
    startPolicy: row.start_policy,
    workspaceState: row.workspace_state,
    outcome: row.outcome,
    outcomeSummary: row.outcome_summary,
    delivery: withoutRetired(parseJson<TaskDelivery>(row.delivery_json), "landedAt"),
    pendingSettle: parseJson<PendingSettleIntent>(row.pending_settle_json),
    idleSince: row.idle_since,
    recoveryRung: row.recovery_rung ?? 0,
    recoveryCount: row.recovery_count ?? 0,
    recoveryAt: row.recovery_at,
    assignee: row.assignee,
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
    startedAt: row.started_at,
    closedAt: row.closed_at,
    testPath: row.test_path ?? null,
    captainOpenedAt: row.captain_opened_at ?? null,
    verdict: row.verdict ?? null,
    startNotice: row.start_notice ?? null,
    pinnedAt: row.pinned_at ?? null,
    shortTitle: row.short_title ?? null,
  };
}
