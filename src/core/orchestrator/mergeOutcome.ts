import type { Said } from "@shared/i18n/said";
import type { SkippedRule } from "@shared/mergeReview";
import type { SignInFact } from "./changeContext";
import type { MergeIssuer } from "./mergeIssuerWords";

/**
 * A merge or close outcome. `text` is the tool text the Firstmate reads;
 * `problem`, when set, is the raw failure it quotes (the host's or the
 * network's words), so a feed line can say what it means through
 * `plainProblem` while the raw words stay on the record; `plain`, when set,
 * is the reason in the app's own words where `text` carries the raw check
 * list.
 */
export type PrOutcome = {
  ok: boolean;
  text: string;
  problem?: string;
  plain?: string;
  /** The merge was refused because current readiness was not established (no sign-in or forge failure). */
  notGreen?: boolean;
  /**
   * Why a guarded merge stopped, as a typed fact (FI3-304): the settle path
   * keeps or ends the captain's approval on it, never on the words.
   */
  stop?: MergeStop;
  /** The merge GitHub confirmed, at the head it merged. */
  receipt?: { head: string; sha?: string; already?: boolean };
  /**
   * A merge's line in Activity: the result without its address or closing
   * period ("Merged #709 on GitHub", INF-1845).
   */
  line?: string;
  /** The merge's line as a fact, worded where it is shown; `line` is its English (docs/i18n.md, "Saved facts"). */
  lineSaid?: Said;
  /**
   * The host refused who the app is (git integration PR 1.2): not signed
   * in to it here, or a sign-in it no longer accepts. The settle path
   * turns this into the not-signed-in refusal and its two ways.
   */
  signIn?: SignInFact;
  /**
   * On a stop for GitHub's branch rules (INF-4360): whether this sign-in may
   * skip every rule set holding the merge, with squash allowed, read once
   * with the reading a merge past the rules makes - the rules it would skip,
   * or the host's words on why it may not. Absent when that reading could
   * not tell.
   */
  skip?: { may: true; rules: SkippedRule[] } | { may: false; why: string };
  /**
   * The host's own reference to a merge it took and has not confirmed
   * (`ForgeMergeUnconfirmed.mergeTask`): kept on the approval's attempt, so
   * a later read asks the host how it ended.
   */
  mergeTask?: string;
};

/**
 * Why a merge under the captain's kept approval stopped (FI3-304):
 * `conflict` / `behind` need the change brought up to date; `moved` is a
 * head the approval does not cover; `checks` the checks on the head;
 * `protected` GitHub's branch rules; `computing` GitHub not knowing yet;
 * `draft` a draft; `closed` a pull request no longer open; `identity` a
 * different pull request for the branch; `withdrawn` the approval ended
 * before the request went out; `sign-in` the app's sign-in; `transient` a
 * hiccup before anything was sent; `outcome` a request whose answer never
 * came and whose result could not be read back; `guidance` the captain's
 * newer words still wait for the crewmate's declaration (FI3-662);
 * `refused` a cause that needs fixing before merging can proceed.
 */
export type MergeStop =
  | "conflict"
  | "behind"
  | "moved"
  | "checks"
  | "protected"
  /**
   * The host holds it for a person's review (docs/forge.md, "A review the
   * host requires"): an approval its rules ask for, or a changes request.
   */
  | "review"
  | "computing"
  | "draft"
  | "closed"
  | "identity"
  | "withdrawn"
  | "sign-in"
  | "transient"
  | "outcome"
  | "guidance"
  | "queue"
  /** The host's own merge queue took the change and has not merged it yet. */
  | "host-queue"
  /** The host removed the change from its own merge queue without merging it. */
  | "host-removed"
  /** The review's questions wait on the captain's answers (INF-5396's audit, finding 2). */
  | "questions"
  | "refused";

/**
 * What a merge under the captain's kept approval holds to (FI3-304): the one
 * head and pull request it covers, whether the host runs it unattended
 * (GitHub must say the change may merge before anything is sent), and the
 * last look right before the request goes out - a refusal there stops it.
 */
export type MergeBoundary = {
  /**
   * `mark` true is the same look before a queue-pr version is put in line
   * for the project's batch: nothing is recorded, since no merge request goes out.
   */
  beforeDispatch: (head: string, mark?: boolean) => string | undefined;
  unattended: boolean;
};

export type MergeGuard = {
  issuer?: MergeIssuer;
  head: string;
  /**
   * The captain's kept approval this merge runs under, by its id: the crew's
   * review draft is marked ready at most once under it (docs/forge.md, "A
   * project whose merges need a review").
   */
  approval?: string;
  /** Absent for a pushed branch that merges in this person's batch. */
  prNumber?: number;
  unattended: boolean;
  /** When the approval was given: its change's place in the line of a batch. */
  approvedAt?: number;
  /** A hold on the approval right now: the merge waits on it and the approval stands. */
  held?: () => string | undefined;
  /**
   * This version already went to the host's own merge queue under this
   * approval: its place there is read before anything is sent. `answered`
   * is its crewmate's answer to the host removing it, which sends that
   * version once more; without one only the captain's own click does.
   */
  handed?: () => { answered: boolean } | undefined;
  /**
   * A merge of this pull request sent earlier, from this task or another,
   * whose outcome was never read back: nothing is sent until it is, and the
   * merge waits on that outcome (`stop: "outcome"`).
   */
  unresolved?: () => string | undefined;
  /** Where the approved pull request lives: what a read-back reads, never the selected project. */
  place?: { host: string; owner: string; name: string };
  /** The dispatch token outlives its approval, so identity evidence follows that token. */
  markUnbound?: () => void;
  beforeDispatch: (head: string, mark?: boolean) => string | undefined;
};
