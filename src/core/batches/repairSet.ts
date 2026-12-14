/**
 * Pure transitions on a held batch's one repair set (`BatchRecord.repairSet`,
 * `docs/forge.md`, "A held batch"). Assumes records were normalized once at the
 * store boundary (`RepoRegistry`). Re-exported from `line.ts` so callers share
 * one entry point for batch-record state transitions.
 */
import {
  type BatchChange,
  type BatchRecord,
  type BatchRepairFix,
  type BatchRepairRefusal,
  type BatchTrial,
  repairTrialOf,
} from "@shared/batches";

/**
 * The declared fixes (`repairSet.fixes`) an approved change carries: its own
 * task's, and each whose task had committed exactly this commit as it
 * declared it (`boundCommit`), as when another task takes that repair's delivery
 * over. No other commit of another task carries a declaration, and only the
 * change's own approval puts it in line.
 */
export function declarationsOf(
  record: Pick<BatchRecord, "repairSet">,
  change: Pick<BatchChange, "taskId" | "head">,
): string[] {
  return (record.repairSet?.fixes ?? [])
    .filter((fix) => fix.taskId === change.taskId || fix.boundCommit === change.head)
    .map((fix) => fix.taskId);
}

/**
 * The declared fix a change is carried as, of those it carries
 * (`declarationsOf`): the one a held batch waits for first (`awaits`), so a
 * change at that fix's exact commit ends the wait though its own task
 * declared the fix too, then its own task's, then another's.
 */
export function declarationOf(
  record: Pick<BatchRecord, "repairSet">,
  change: Pick<BatchChange, "taskId" | "head">,
): string | undefined {
  const carried = declarationsOf(record, change);
  const awaits = record.repairSet?.awaits;
  if (awaits && carried.includes(awaits)) return awaits;
  return carried.includes(change.taskId) ? change.taskId : carried[0];
}

/**
 * Strip `onBatch` from the change a task has waiting in line when it carries
 * a declared fix: a fix is carried from the held version it builds on, never
 * as a change rebuilt on a batch. Also records `approved` on its repair set fix.
 */
export function markFix(record: BatchRecord, taskId: string): BatchRecord {
  const entry = record.line.find((item) => item.taskId === taskId);
  if (!entry) return record;
  const line = entry.onBatch
    ? record.line.map((item) => {
        if (item.taskId !== taskId) return item;
        const { onBatch: _onBatch, ...change } = item;
        return change;
      })
    : record.line;
  const rs = record.repairSet;
  const repair = declarationOf(record, entry);
  const fixes =
    rs && repair
      ? rs.fixes.map((fix) =>
          fix.taskId === repair
            ? {
                ...fix,
                approved: entry.head,
                ...(!fix.base && entry.heldBase ? { base: entry.heldBase } : {}),
              }
            : fix,
        )
      : rs?.fixes;
  return {
    ...record,
    line,
    ...(rs && fixes ? { repairSet: { ...rs, fixes } } : {}),
  };
}

/**
 * The record after its batch merged with the fixes in `joined`, or ended:
 * those declarations answer nothing now. A declared fix that has not merged
 * stays in `repairSet` with the held versions and its bound commit and base,
 * so it outlives the batch until it merges or its task closes; once no fix
 * is left and no batch is held, `repairSet` goes too.
 */
export function unfixed(record: BatchRecord, joined: readonly string[]): BatchRecord {
  const rs = record.repairSet;
  if (!rs) return record;
  const left = rs.fixes.filter((fix) => !joined.includes(fix.taskId));
  const { repairSet: _rs, ...rest } = record;
  if (left.length === 0 && !record.open?.hold) return rest;
  if (!record.open) {
    const keptFixes: BatchRepairFix[] = left.map(({ trial: _t, refusal: _r, ...fix }) => fix);
    return {
      ...rest,
      repairSet: {
        held: rs.held,
        members: [],
        sentBack: [],
        fixes: keptFixes,
      },
    };
  }
  return {
    ...rest,
    repairSet: {
      ...rs,
      fixes: left,
      ...(rs.awaits !== undefined && joined.includes(rs.awaits) ? { awaits: undefined } : {}),
    },
  };
}

/**
 * The record with `taskId` declared the held batch's fix: the declaration in
 * `repairSet.fixes`, the commit its task had committed as it declared it (`at`,
 * `boundCommit`), and the held version kept in `repairSet.held`, so the
 * repair's base outlives the hold until the repair merges or its task closes.
 * Declared again, the commit it names now is the one bound, and none when none
 * can be read: a change at the earlier one carries it no more.
 */
export function declared(record: BatchRecord, taskId: string, at?: string): BatchRecord {
  const head = record.open?.hold?.head;
  const existing = record.repairSet;
  const held = head
    ? [head, ...(existing?.held ?? []).filter((h) => h !== head)]
    : (existing?.held ?? []);
  const members =
    existing && existing.members.length > 0
      ? existing.members
      : (record.open?.members.map(({ taskId: id, head: h }) => ({ taskId: id, head: h })) ?? []);
  const sentBack = existing?.sentBack ?? [];
  const prev = existing?.fixes.find((fix) => fix.taskId === taskId);
  const nextFix: BatchRepairFix = (() => {
    const base: BatchRepairFix = prev ? { ...prev } : { taskId };
    if (at) {
      base.boundCommit = at;
      if (base.refusal && base.refusal.head !== at) delete base.refusal;
    } else {
      delete base.boundCommit;
    }
    return base;
  })();
  const fixes = prev
    ? (existing?.fixes ?? []).map((fix) => (fix.taskId === taskId ? nextFix : fix))
    : [...(existing?.fixes ?? []), nextFix];
  const next: BatchRecord = {
    ...record,
    repairSet: {
      ...(existing ?? { held: [], members: [], sentBack: [], fixes: [] }),
      held,
      members,
      sentBack,
      fixes,
    },
  };
  return next.line
    .filter((entry) => declarationsOf(next, entry).includes(taskId))
    .reduce((marked, entry) => markFix(marked, entry.taskId), next);
}

/**
 * Withdraw `taskId`'s own fix declaration from the held batch's repair set
 * (`batch.fix` false). Drops its early run if it had one, clears `awaits` if
 * the batch waited for it, and drops `repairSet` if nothing remains.
 */
export function withdrawnFix(
  record: BatchRecord,
  taskId: string,
): { record: BatchRecord; removed: boolean; droppedTrial?: BatchTrial } {
  const rs = record.repairSet;
  const found = rs?.fixes.find((fix) => fix.taskId === taskId);
  if (!rs || !found) return { record, removed: false };
  const fixes = rs.fixes.filter((fix) => fix.taskId !== taskId);
  const { awaits, ...rsWithoutAwaits } = rs;
  const keepAwaits = awaits !== undefined && awaits !== taskId ? { awaits } : {};
  const { repairSet: _rs, ...rest } = record;
  const keepSet =
    fixes.length > 0 ||
    record.open?.hold !== undefined ||
    rs.passed !== undefined ||
    keepAwaits.awaits !== undefined;
  return {
    record: {
      ...rest,
      ...(keepSet ? { repairSet: { ...rsWithoutAwaits, ...keepAwaits, fixes } } : {}),
    },
    removed: true,
    ...(found.trial ? { droppedTrial: found.trial } : {}),
  };
}

/**
 * The versions of the project's batch that held, newest first, with the
 * open batch's own held version when absent.
 */
export function heldVersions(record: BatchRecord): string[] {
  const held = record.repairSet?.held ?? [];
  const head = record.open?.hold?.head;
  return head && !held.includes(head) ? [head, ...held] : held;
}

/** Whether an approved change in line is refused at its current version in `repairSet`. */
export function isRefusedFix(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const rs = record.repairSet;
  if (!rs) return false;
  return rs.fixes.some(
    (fix) =>
      (fix.taskId === change.taskId || fix.boundCommit === change.head) &&
      fix.refusal?.head === change.head,
  );
}

/**
 * Whether the repair set has an active refusal on any member still in the open
 * batch and not sent back. When `cause` is given, matches only refusals with
 * that cause (defaulting unlabelled refusals to `"combine"`).
 */
export function hasMemberRefusal(
  record: BatchRecord,
  cause?: "approval" | "combine",
  taskId?: string,
): boolean {
  const rs = record.repairSet;
  const open = record.open;
  if (!rs || !open) return false;
  return rs.members.some(
    (m) =>
      (taskId === undefined || m.taskId === taskId) &&
      m.refusal !== undefined &&
      !rs.sentBack.includes(m.taskId) &&
      open.members.some((member) => member.taskId === m.taskId) &&
      (cause === undefined || (m.refusal.cause ?? "combine") === cause),
  );
}

/**
 * Whether a declared fix that already joined `open.members` holds an active
 * refusal at its joined version: stops per-pass combines and keeps the
 * batch held until Try again, an approved new fix version, send-back, or withdrawal.
 */
export function hasJoinedFixRefusal(record: BatchRecord, taskId?: string): boolean {
  const rs = record.repairSet;
  const open = record.open;
  if (!rs || !open) return false;
  return rs.fixes.some(
    (f) =>
      f.refusal !== undefined &&
      open.members.some(
        (m) =>
          (taskId === undefined || m.taskId === taskId) &&
          (m.taskId === f.taskId || m.head === f.boundCommit) &&
          m.head === f.refusal?.head,
      ),
  );
}

/**
 * Whether the held batch's wait for its repair's fix ends now: the awaited
 * change is approved (and not refused at its version), its task's own or
 * another task's that carries that same declaration (`declarationsOf`), or,
 * once that repair's task closed (`awaits` empty), any declared fix is.
 */
export function awaitedJoins(record: BatchRecord): boolean {
  const awaits = record.repairSet?.awaits;
  if (!awaits) return fixWaits(record);
  return record.line.some(
    (entry) =>
      (entry.taskId === awaits || declarationsOf(record, entry).includes(awaits)) &&
      !isRefusedFix(record, entry),
  );
}

export function fixWaits(record: BatchRecord): boolean {
  if (!record.open?.hold) return false;
  return record.line.some(
    (entry) => declarationsOf(record, entry).length > 0 && !isRefusedFix(record, entry),
  );
}

/**
 * Whether the open batch's early run with its declared fix (`repairSet.fixes[].trial`) still
 * answers the batch as it stands: held for its checks at its version, with no rerun declared
 * passed there and no merge sent, and carrying the same members, at the same versions and
 * words, as the run was combined from. Otherwise the batch combines as it would without one.
 */
export function trialStands(record: BatchRecord): boolean {
  const open = record.open;
  const trial = repairTrialOf(record);
  if (!open || !trial || open.hold?.reason !== "checks" || open.hold.head !== open.head)
    return false;
  if (record.repairSet?.passed?.head === open.head || open.unconfirmed || open.queued) return false;
  const held = trial.members.slice(0, -1);
  return (
    held.length === open.members.length &&
    held.every((member, at) => {
      const now = open.members[at];
      return (
        now?.taskId === member.taskId &&
        now.head === member.head &&
        now.title === member.title &&
        now.squashSubject === member.squashSubject &&
        now.body === member.body
      );
    })
  );
}

/** The record with no early run on its held batch's repair set. */
export function withoutTrial(record: BatchRecord): BatchRecord {
  const rs = record.repairSet;
  if (!rs?.fixes.some((fix) => fix.trial)) return record;
  const { passed, ...rsRest } = rs;
  const keepPassed = passed !== undefined && passed.head === record.open?.head ? { passed } : {};
  return {
    ...record,
    repairSet: {
      ...rsRest,
      ...keepPassed,
      fixes: rs.fixes.map(({ trial: _trial, ...fix }) => fix),
    },
  };
}

/** Store or update an early run (`trial`) on the fix entry for `repair` in `repairSet`. */
export function setTrial(record: BatchRecord, repair: string, trial: BatchTrial): BatchRecord {
  const rs = record.repairSet;
  if (!rs) return record;
  const { passed, ...rsRest } = rs;
  const keepPassed =
    passed !== undefined && (passed.head === record.open?.hold?.head || passed.head === trial.head)
      ? { passed }
      : {};
  return {
    ...record,
    repairSet: {
      ...rsRest,
      ...keepPassed,
      fixes: rs.fixes.map((fix) => {
        if (fix.taskId !== repair) {
          const { trial: _other, ...rest } = fix;
          return rest;
        }
        const { refusal: _r, ...rest } = fix;
        return { ...rest, trial };
      }),
    },
  };
}

/** Record a refusal on the declared fix `repair` in `repairSet`; `fresh` when new or changed. */
export function setFixRefusal(
  record: BatchRecord,
  repair: string,
  refusal: BatchRepairRefusal,
): { record: BatchRecord; fresh: boolean } {
  const rs = record.repairSet;
  if (!rs) return { record, fresh: false };
  const prev = rs.fixes.find((fix) => fix.taskId === repair)?.refusal;
  const fresh = prev?.head !== refusal.head || prev.reason !== refusal.reason;
  if (!fresh) return { record, fresh: false };
  return {
    record: {
      ...record,
      repairSet: {
        ...rs,
        fixes: rs.fixes.map((fix) => (fix.taskId === repair ? { ...fix, refusal } : fix)),
      },
    },
    fresh: true,
  };
}

/** Record a refusal on a held member `taskId` in `repairSet`; `fresh` when new or changed. */
export function setMemberRefusal(
  record: BatchRecord,
  taskId: string,
  refusal: BatchRepairRefusal,
): { record: BatchRecord; fresh: boolean } {
  const rs = record.repairSet;
  if (!rs) return { record, fresh: false };
  const existing = rs.members.find((entry) => entry.taskId === taskId);
  const prev = existing?.refusal;
  const fresh = prev?.head !== refusal.head || prev.reason !== refusal.reason;
  if (!fresh) return { record, fresh: false };
  const members = existing
    ? rs.members.map((entry) => (entry.taskId === taskId ? { ...entry, refusal } : entry))
    : [...rs.members, { taskId, head: refusal.head, refusal }];
  return {
    record: { ...record, repairSet: { ...rs, members } },
    fresh: true,
  };
}

/**
 * Clear a refusal on a held member `taskId` in `repairSet`. When `cause` is
 * given, clears only a refusal of that cause so an approval check never clears
 * a combine refusal.
 */
export function clearMemberRefusal(
  record: BatchRecord,
  taskId: string,
  cause?: "approval" | "combine",
): BatchRecord {
  const rs = record.repairSet;
  const matches = (refusal: BatchRepairRefusal | undefined) =>
    refusal !== undefined && (cause === undefined || (refusal.cause ?? "combine") === cause);
  if (!rs?.members.some((entry) => entry.taskId === taskId && matches(entry.refusal)))
    return record;
  return {
    ...record,
    repairSet: {
      ...rs,
      members: rs.members.map((entry) => {
        if (entry.taskId !== taskId || !matches(entry.refusal)) return entry;
        const { refusal: _r, ...rest } = entry;
        return rest;
      }),
    },
  };
}

/**
 * Whether `taskId` is the recorded repair (`OpenBatch.repair`) of a batch
 * held for its checks and the record holds no answer to that hold: no fix
 * of its own declared, no fix awaited after its send-back, no send-back
 * made since the hold began, and no rerun declared passed at the held
 * version or its early run's version. A hold for the project's merge setting or a rule where it lives
 * asks nothing of a repair, and a batch no longer held owes nothing.
 */
export function repairUnanswered(record: BatchRecord, taskId: string): boolean {
  const open = record.open;
  const hold = open?.hold;
  const rs = record.repairSet;
  if (!open || hold?.reason !== "checks" || open.repair !== taskId) return false;
  if (rs?.fixes.some((f) => f.taskId === taskId) || rs?.awaits === taskId) return false;
  const trial = repairTrialOf(record);
  if (rs?.passed && (rs.passed.head === hold.head || (trial && rs.passed.head === trial.head)))
    return false;
  // A send-back is saved before the combine it starts, which may not finish: the hold can outlive it.
  return !record.sentBack?.some((entry) => entry.number === open.number && entry.at >= hold.at);
}
