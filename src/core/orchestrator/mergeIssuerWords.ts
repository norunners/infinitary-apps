import type { MergeAuthorization } from "../storage/taskRecords";

export type MergeIssuer = MergeAuthorization["issuer"];

/** A saved wake from before issuer recording cannot attest to a captain click. */
export function mergeApprover(issuer: MergeIssuer | undefined): string {
  // i18n-exempt: English issuer names for model messages and the English text of saved merge events
  return issuer === "autonomy"
    ? "the app"
    : issuer === "captain"
      ? "the captain"
      : "the recorded approver";
}

export function approvalOwner(issuer: MergeIssuer | undefined, capital = false): string {
  const owner = issuer ? `${mergeApprover(issuer)}'s` : "the";
  return capital ? `T${owner.slice(1)}` : owner;
}
