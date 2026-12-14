/** The shapes the GitHub stand-in (`githubStub.ts`) serves and hands its tests. */

export type StubPull = {
  /** A contributor source, named by the host independently of its branch. */
  headRepo?: string;
  headRepoId?: number;
  /** GitHub's `mergeable_state` for this change: `clean` unless a spec names another. */
  mergeableState?: string;
  /**
   * How many reads of the change by its number GitHub answers `mergeable:
   * null` with `mergeable_state: unknown` before `mergeableState`: what it
   * answered PR #94 just after main moved, while it worked out a fresh test
   * merge (INF-456).
   */
  undecidedReads?: number;
  number: number;
  /** The head when no branch head is read (`headOf`): only for a change never put in. */
  headSha?: string;
  branch?: string;
  title: string;
  body?: string;
  merged?: boolean;
  mergedSha?: string;
  closed?: boolean;
  /** The check runs on this change's head, where they are not every head's (`setChecks`). */
  checks?: StubCheckRun[];
  /** The head `checks` finished on: a newer head's checks start again. */
  checksHead?: string;
  /** A draft: GitHub reads it `draft` until it is marked ready for review. */
  draft?: boolean;
  /** The paths it changes, as GitHub lists its files. */
  files?: string[];
  /** The review GitHub holds it for once it is marked ready, asking its code owners then. */
  readyReview?: StubReview;
};

/** A pull request the app opened here (`POST /pulls`), as GitHub holds it now. */
export type StubOpenedPull = {
  number: number;
  branch: string;
  title: string;
  body: string;
  merged: boolean;
  closed: boolean;
  /** GitHub reads it a draft now. */
  draft: boolean;
};

export type StubDispatch = {
  workflow: string;
  ref: string;
  headSha: string;
  inputs?: Record<string, string | boolean | number>;
};

export type StubCheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
  run?: number;
  /** The branch a push to which, or whose pull request, started its `run`, as GitHub lists it. */
  branch?: string;
  started_at?: string;
  completed_at?: string;
};

/**
 * The review GitHub's branch rules hold a pull request for, as its GraphQL
 * `reviewDecision` and review requests say it.
 */
export type StubReview = {
  decision: "REVIEW_REQUIRED" | "CHANGES_REQUESTED" | "APPROVED";
  /** Who was asked and has not answered: a person's login or a team's slug. */
  requested?: { login?: string; team?: string; codeOwner?: boolean }[];
  /** Whose newest review asks for changes. */
  changesBy?: string[];
  /** The signed-in account may merge past the rules, as an administrator. */
  adminMayMerge?: boolean;
};

/** GitHub's answer to a merge its rules hold for an approving review. */
export const STUB_REVIEW_REFUSAL =
  "At least 1 approving review is required by reviewers with write access.";

/** One merge GitHub accepted, as the app asked for it. */
export type StubMerge = {
  number: number;
  /** The head the app required the change to still be at. */
  sha: string;
  method: string;
  title: string;
  message: string;
};

/** One merge past the rules (`merge-async` with `bypass_rules`) GitHub accepted, as the app asked for it. */
export type StubAsyncMerge = StubMerge & { action: string; bypass: boolean };

/** One rule set holding the default branch, and what the signed-in person may skip. */
export type StubRuleset = {
  id: number;
  name: string;
  /** GitHub's `current_user_can_bypass`. */
  bypass: string;
  rules: { type: string; parameters?: Record<string, unknown> }[];
};

export type GitHubStub = {
  url: string;
  /** The environment that points the app here. */
  env: Record<string, string>;
  /** Every request, `METHOD /path` (query dropped). */
  requests: () => string[];
  /** Every issue GitHub opened, with the repository's path and the JSON body as it came. */
  openedIssues: () => Array<{ path: string; body: string }>;
  /** The comments GitHub keeps on an issue or pull request, by its number, oldest first. */
  commentsOn: (number: number) => string[];
  /** Whether the open issue every stand-in project holds is still open or was closed. */
  openIssueState: () => "open" | "closed";
  /** Every merge GitHub accepted, in order; a refused one is only a request. */
  merges: () => StubMerge[];
  /** Every review GitHub accepted on a pull request, by its number, as the JSON body came. */
  reviews: () => Array<{ number: number; body: unknown }>;
  /**
   * Every merge the app asked GitHub for, as `requests` logs it, in order:
   * the background merge (`PUT .../pulls/N/merge-async`) and the direct one
   * (`PUT .../pulls/N/merge`), whatever GitHub answered.
   */
  mergeRequests: () => string[];
  /** Verification requests accepted for an existing pushed branch. */
  dispatches: () => StubDispatch[];
  /** Every merge past the branch's rules GitHub accepted, in order. */
  asyncMerges: () => StubAsyncMerge[];
  /**
   * Give the default branch a merge queue of GitHub's own, or take it away:
   * with one, GitHub takes an ordinary merge request that names the version
   * alone into the queue instead of merging it, and refuses one that names
   * a merge method or commit words.
   */
  setMergeQueue: (on: boolean) => void;
  /**
   * The review pull request N waits for, or none (undefined): while GitHub
   * still requires one or a reviewer asked for changes, it reads the pull
   * request `blocked` and refuses its merge 405.
   */
  setReview: (number: number, review: StubReview | undefined) => void;
  inMergeQueue: () => number[];
  /** GitHub's queue merges a pull request it holds, as it does once the queue's own checks pass. */
  queueMerges: (number: number) => void;
  /** GitHub removes a pull request from its queue without merging it. */
  queueRemoves: (number: number) => void;
  /** Contributor request text and review comments, as the host holds them. */
  requestText: (number: number) => { title: string; description: string } | undefined;
  /** A person changes a pull request's description on GitHub's own page, outside the app. */
  editDescription: (number: number, edit: (body: string) => string) => void;
  /** A pull request's conversation comments, oldest first, as the host holds them. */
  comments: (number: number) => { id: number; body: string }[];
  /** The rule sets holding the default branch; none by default. */
  setRulesets: (sets: StubRuleset[]) => void;
  /**
   * The project's check files on its default branch, by path, such as
   * `.github/workflows/ci.yml`; none by default. Different files are a new
   * version of the branch. A path outside the project, under `repositories/<id>/`,
   * is a workflow another project keeps that a rule set can require.
   */
  setCheckFiles: (files: Record<string, string>) => void;
  /** Every read of a check file or the workflow folder answers this status until cleared. */
  setCheckFileReadFailure: (status: number | undefined) => void;
  /**
   * Serve this change for the first branch the app asks about (the app
   * mints the branch), with the title and body it was opened with. Its head
   * is that branch's own commit when the test reads one (`headOf`);
   * `headSha` is a head for a change whose checks are read and that is
   * never put in.
   */
  servePull: (pull: { number: number; title: string; body?: string; headSha?: string }) => void;
  /**
   * Serve this change for the next branch the app asks about that has no
   * change yet, in the order queued: a later task's change, in a journey
   * whose earlier task already holds the one `servePull` serves. Its head is
   * that branch's own commit (`headOf`).
   */
  serveNext: (pull: {
    number: number;
    title: string;
    body?: string;
    mergeableState?: string;
  }) => void;
  /**
   * Serve a pull request that is not the task's branch. `changeFor` of
   * another branch does not return it.
   */
  serveNumbered: (pull: {
    number: number;
    branch: string;
    title: string;
    body?: string;
    headSha: string;
    headRepo?: string;
    headRepoId?: number;
    mergeableState?: string;
    undecidedReads?: number;
    draft?: boolean;
    files?: string[];
    readyReview?: StubReview;
  }) => void;
  /**
   * Earlier pull requests ran workflows, while this head has none, so an
   * empty check list reads as not started rather than green.
   */
  priorPullRequestWorkflows: (on: boolean) => void;
  /** Move a served change's head, for a change that is never put in. */
  setHead: (sha: string) => void;
  /**
   * The person merges change N on GitHub's own page: it leaves the open
   * changes and reads merged by its number, and no merge request from the
   * app is recorded.
   */
  mergeByHand: (number: number) => void;
  /**
   * The check runs on every head: completed and successful by default. A
   * check run that names `run` belongs to that run (by its number) of one
   * pull request workflow; the version's workflow runs list those runs.
   */
  setChecks: (runs: StubCheckRun[]) => void;
  /**
   * Every commit status the app wrote, by commit, as GitHub's combined
   * status lists them: one per context, the newest kept.
   */
  statuses: (sha: string) => { context: string; state: string; description?: string }[];
  /** INF-1555 F14: refuse the version's workflow metadata list, not its sign-in or registered checks. */
  setWorkflowReadFailure: (failure: { status: number; message: string } | undefined) => void;
  /**
   * INF-2546 R8: GitHub fails to read pull request N by its number with this
   * answer, until it is cleared (undefined); every other request reads as usual.
   */
  setPullReadFailure: (
    number: number,
    failure: { status: number; message: string } | undefined,
  ) => void;
  /** Every failed-job rerun GitHub accepted, `POST /path`, in order. */
  reruns: () => string[];
  /** Every check run's workflow run (`setChecks` `run`) the app cancelled, in order. */
  cancelledCheckRuns: () => number[];
  /** A completed measurement workflow on this exact disposable project version. */
  serveWorkflowEvidence: (headSha: string) => void;
  /** GitHub no longer accepts the sign-in: every API request answers 401. */
  rejectSignIn: () => void;
  acceptSignIn: () => void;
  /** From now on a sign-in is short-lived: eight hours, with a refresh token that works once. */
  issueShortLived: () => void;
  /** The current short-lived sign-in's eight hours ran out: GitHub answers it 401. */
  endAccess: () => void;
  /** Every refresh token the app spent, in order. */
  refreshes: () => string[];
  /** How many sign-ins GitHub handed over for an approved code. */
  exchanges: () => number;
  /** How the next device code ends when the app asks for its sign-in. */
  device: {
    /** The user-facing code the next sign-in attempt displays. */
    setCode: (code: string) => void;
    approve: (token?: string) => void;
    deny: () => void;
    expire: () => void;
  };
  /** The person's repositories `GET /user/repos` lists, newest first. */
  setProjects: (projects: { fullName: string; private?: boolean; updatedAt?: string }[]) => void;
  /** The person's open changes `forge.changes` reads, beside any the app opened. */
  setOpenChanges: (
    changes: { number: number; title: string; draft?: boolean; checks?: string | null }[],
  ) => void;
  /** The version a branch carries where the project lives: every change's live head. */
  headOf: (read: (branch: string) => string) => void;
  /**
   * Runs when a merge request arrives, before GitHub compares heads: a push
   * that lands between the app's check and its put-in.
   */
  onMergeRequest: (apply: () => void) => void;
  /** Move a local stand-in's main ref when GitHub accepts a put-in. */
  onPutIn: (apply: (sha: string) => void) => void;
  /** Every pull request the app opened here, in the order opened, as GitHub holds each now. */
  pulls: () => StubOpenedPull[];
  /**
   * The check runs on the head of each pull request the app opens from now
   * on, in place of every head's (`setChecks`): a batch pull request whose
   * checks have yet to finish, while each change's own branch already passed.
   */
  setOpenedChecks: (runs: StubCheckRun[]) => void;
  /** The review GitHub holds each pull request the app opens from now on for, once it is ready. */
  setOpenedReview: (review: StubReview | undefined) => void;
  /** The changed files each pull request the app opens from now on lists. */
  setOpenedFiles: (files: string[] | undefined) => void;
  /** Each pull request marked ready for review (`markPullRequestReadyForReview`), by number, in order. */
  readied: () => number[];
  /** Each review request a caller sent (`POST .../pulls/N/requested_reviewers`), in order. */
  reviewRequests: () => { number: number; reviewers: string[] }[];
  /**
   * The check runs on the head pull request N is at now, as its workflows
   * finish or fail; a head pushed later starts again from `setOpenedChecks`.
   */
  setPullChecks: (number: number, runs: StubCheckRun[]) => void;
  /** The merges the project's settings allow; all three until set, as on a new GitHub project. */
  setMergeButtons: (buttons: { squash: boolean; merge: boolean; rebase: boolean }) => void;
  /** Every branch the app deleted here (`DELETE /git/refs/heads/...`), in order. */
  deletedBranches: () => string[];
  /** Drop a local stand-in's branch when GitHub deletes it. */
  onBranchDelete: (apply: (branch: string) => void) => void;
  /**
   * Which heads GitHub refuses to merge for conflicting with newer work: it
   * answers the merge request 405, as GitHub does. Its mergeability read
   * (`GET /pulls/N`) initially says clean, the way GitHub's lazily computed
   * one can lag a change on the default branch. After the refused send,
   * reads of that head report the known conflict until it is resolved.
   */
  conflicts: (conflicted: (head: string) => boolean) => void;
  close: () => Promise<void>;
};
