import { storyLedgers } from "../storage/changeProjection";
import { type TaskWriter, withShapeKey } from "./taskWriter";

/** Where the task's work moved, the old branch's tip, and the timeline's line. */
export type OwnBranchMove = { to: string; formerHead?: string; text: string };

/**
 * The builder rebuilt the task's work on another branch (docs/forge.md,
 * "A rebuild on a new branch"): `to` becomes the task's own branch, so
 * every reading, card, batch and review follows it. The old branch's story
 * ledger keeps its name, its tip is kept in `formerBranches`, and every
 * fact a reading took of the old branch goes, as a selection of another
 * change drops the facts it read (`TaskDeliveries.selectOwnChange`). The
 * caller checks who may move it (`declareRebuild`); this only writes.
 */
export function moveOwnBranch(writer: TaskWriter, id: string, move: OwnBranchMove): void {
  writer.write(() => {
    const record = writer.mustGet(id);
    const from = record.branch;
    if (!from || from === move.to) throw new Error("The task's change is already on that branch.");
    const at = writer.now();
    // A ledger saved with no branch is the own branch's: it keeps the old name,
    // and the patch below must come first so the ledgers are placed for the new one.
    const ledgers = storyLedgers(record.delivery).map((ledger) =>
      ledger.branch ? ledger : { ...ledger, branch: from },
    );
    const received = record.shape?.home_copy;
    writer.patch(id, {
      branch: move.to,
      updatedAt: at,
      ...(received ? { shape: withShapeKey(record.shape, "home_copy", undefined) } : {}),
    });
    writer.writeDeliveryRecords(id, {
      formerBranches: [
        ...(record.delivery?.formerBranches ?? []),
        {
          branch: from,
          ...(move.formerHead ? { head: move.formerHead } : {}),
          ...(received ? { homeCopy: { repoId: record.repoId, sha: received.sha } } : {}),
          at,
        },
      ],
      presentation: undefined,
      presentations: ledgers.length > 0 ? ledgers : undefined,
      prNumber: undefined,
      prUrl: undefined,
      changeLabel: undefined,
      prBase: undefined,
      headSha: undefined,
      unpushed: undefined,
      localTip: undefined,
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
      mainChecks: undefined,
    });
    // Its own line: an observation would copy every story ledger onto the timeline.
    writer.addEvent({
      taskId: id,
      at,
      actor: "crewmate",
      kind: "note",
      text: move.text,
      data: {
        formerBranch: from,
        branch: move.to,
        ...(move.formerHead ? { formerHead: move.formerHead } : {}),
      },
      feed: false,
    });
  })();
}
