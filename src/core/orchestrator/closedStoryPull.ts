import type { ChangePresentationRecord } from "@shared/changePresentation";
import type { Forge } from "../forge";

/** The ledger's binding to the pull request of the change's own that its story went to. */
type OwnPullBinding = Pick<ChangePresentationRecord, "published" | "publication" | "reconciled">;

/**
 * What confirming a story on its pushed branch for a batch of the person's own
 * (docs/forge.md, "Batches of your own") does to a story already published on
 * a pull request of the change's own: none leaves the ledger as it is. One the
 * host reads closed without merging no longer carries the change, so its
 * binding is answered cleared, for the confirmation's own write to keep. Any
 * other reading refuses: an open pull request stays the change's, a merged one
 * already took it, and a ledger naming no single number or a host that cannot
 * read one by its number proves nothing. A failed read throws.
 */
export async function releaseClosedStoryPull(
  ledger: ChangePresentationRecord,
  forge: Forge,
): Promise<OwnPullBinding> {
  if (!ledger.published) return {};
  const number = ledger.published.number;
  const bound = [ledger.publication, ledger.reconciled].every(
    (other) => !other || other.number === number,
  );
  const pull = number !== undefined && bound && forge.pull ? await forge.pull(number) : undefined;
  if (!pull || pull.number !== number || pull.state !== "closed" || pull.merged)
    // i18n-exempt: a tool refusal served to the crewmate
    throw new Error("This story is already published on its own pull request.");
  return { published: undefined, publication: undefined, reconciled: undefined };
}
