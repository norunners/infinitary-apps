import { formatList } from "@shared/i18n/format";
import { type Said, said } from "@shared/i18n/said";

/** The words a batch puts on the Activity feed and its tasks, from one owner. */
export const BATCH_WORDS = {
  formed: (project: string, label: string, count: number): Said =>
    count === 1
      ? said("feedBatchFormedOne", { project, label })
      : said("feedBatchFormedMany", { project, label, count }),
  merged: (project: string, label: string, count: number): Said =>
    count === 1
      ? said("feedBatchMergedOne", { project, label })
      : said("feedBatchMergedMany", { project, label, count }),
  held: (project: string, label: string, checks: readonly string[]): Said =>
    checks.length
      ? said("feedBatchHeldChecks", { project, label, checks: checks.join(", ") })
      : said("feedBatchHeldUnnamed", { project, label }),
  noWay: (project: string, label: string): Said => said("feedBatchHeldNoWay", { project, label }),
  /** Ready to merge, it waits for a member's crewmate to answer the captain's newer words. */
  waitsForWords: (project: string, label: string, task: string): Said =>
    said("feedBatchWaitsForWords", { project, label, task }),
  /** That member's crewmate did not answer in time: it left, and the rest combine again. */
  leftForWords: (project: string, label: string, task: string): Said =>
    said("feedBatchLeftForWords", { project, label, task }),
  /** The host's own words on a refused merge, kept as it gave them. */
  refused: (project: string, label: string, detail: string): Said =>
    said("feedBatchHeldRefused", { project, label, detail }),
  /** A merge the host never answered, whose pull request is still open: held, never called refused. */
  unanswered: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchHeldUnanswered", { project, label, place })
      : said("feedBatchHeldUnansweredHost", { project, label }),
  /** The host's merge queue removed the batch without merging it. */
  removedHeld: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchHeldRemoved", { project, label, place })
      : said("feedBatchHeldRemovedHost", { project, label }),
  queued: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchQueued", { project, label, place })
      : said("feedBatchQueuedHost", { project, label }),
  /** A merge the host took and still reads as running: said once, and never sent again. */
  mergeRunning: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchMergeRunning", { project, label, place })
      : said("feedBatchMergeRunningHost", { project, label }),
  /**
   * Try again on a wait whose pull request the host did not close: its merge
   * may still finish, so nothing new was sent and the wait stays.
   */
  stillOpen: (label: string, place: string | null | undefined): Said =>
    place
      ? said("settingsProjectsBatchWaitingStillOpen", { label, place })
      : said("settingsProjectsBatchWaitingStillOpenHost", { label }),
  /** A hold detail's name for a host that names no place of its own. */
  host: "The project's host",
  /** The hold's saved detail, which the batch's status reads in English. */
  removed: (place: string) =>
    `${place} removed the pull request from its merge queue without merging it; its page there says why.`,
  /** The hold's saved detail for a merge the host took and then did not make. */
  // i18n-exempt: a hold's saved detail is English text shown beside the host's own refusals (docs/i18n.md, "Saved facts")
  notMerged: (place: string) =>
    `${place} took the merge and did not make it; its page there says why. Nothing was sent again: Try again sends a new merge.`,
  /** The hold's saved detail for a merge whose answer never came and that has not happened. */
  // i18n-exempt: a hold's saved detail is English text shown beside the host's own refusals (docs/i18n.md, "Saved facts")
  unconfirmed: (place: string) =>
    `${place} did not confirm the merge and the pull request is still open there. Nothing was sent again: Try again sends a new merge.`,
  blocked: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchBlocked", { project, label, place })
      : said("feedBatchBlockedHost", { project, label }),
  /** The repair a held batch waited for, after it sent changes back beside its fix, closed first. */
  fixClosed: (project: string, label: string): Said =>
    said("feedBatchFixClosed", { project, label }),
  retried: (project: string, label: string): Said => said("feedBatchRetried", { project, label }),
  /** The host refused to cancel a stopped batch's runs; the stop stands. */
  checksNotCancelled: (project: string, label: string, detail: string): Said =>
    said("feedBatchChecksNotCancelled", { project, label, detail }),
  /** A held batch runs its checks early with its declared fix, before the fix is approved. */
  trial: (project: string, label: string): Said => said("feedBatchTrial", { project, label }),
  /** That early run failed: the hold stays, and the fix's crewmate hears it. */
  trialFailed: (project: string, label: string, checks: readonly string[]): Said =>
    checks.length
      ? said("feedBatchTrialFailed", { project, label, checks: checks.join(", ") })
      : said("feedBatchTrialFailedUnnamed", { project, label }),
  /** The fix's own task line as its batch's checks start with it. */
  // i18n-exempt: a task line beside the batch's other English task lines here
  trialTask: (label: string) =>
    `The checks of ${label} now run with this fix, before it is approved. Approved at this version once they pass, the batch merges as it is, with nothing combined again.`,
  /** The fix's own task line when its confirmed story started no early run, and why. */
  // i18n-exempt: a task line beside the batch's other English task lines here
  trialNotStartedTask: (label: string, reason: string) =>
    `The checks of ${label} did not start with this fix: ${reason}. Nothing was pushed, and the batch stays held at its version.`,
  /**
   * Why a held batch's early run did not start though its combine left nothing out, in words
   * the fix's crewmate reads beside the combine's own reasons (`startTrial`).
   */
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialOffHeld: (held: string) =>
    `the fix does not build on ${held}, the version the batch holds, so an early run cannot carry it as its own difference from that version; build the fix on ${held} and confirm its story again for the batch's checks to run with it before approval`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialEarlierHeld: (base: string, held: string) =>
    `the fix builds on ${base}, an earlier version of the held batch, and an early run carries only a fix built on ${held}, the version the batch holds now`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialWaiting: (titles: readonly string[]) =>
    `${titles.map((title) => `"${title}"`).join(", ")} would wait for the change ${titles.length === 1 ? "it was" : "each was"} built on, which is neither merged nor ahead of it in the batch, so the run would not carry every held change with the fix`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialNotCarried: (held: string) => `it could not be carried with the held batch at ${held}`,
  noStory: (project: string, label: string, titles: readonly string[]): Said =>
    said("feedBatchNoStory", {
      project,
      label,
      titles: formatList(titles.map((title) => `"${title}"`)),
    }),
  /** A merged change's landed commit lost people its batch's commit credited. */
  creditMissing: (project: string, title: string, people: readonly string[]): Said =>
    said("feedBatchCreditMissing", { project, title, people: formatList(people) }),
  sentBack: (project: string, title: string, reason: string): Said =>
    said("feedBatchSentBack", { project, title, reason }),
  leftOut: (reason: string) =>
    `This change was left out of its batch because ${reason}. Bring the branch up to date and show a new version; the other changes went on.`,
  /** Left out for a clash with a change ahead only: the branch work goes into does not hold that change yet. */
  leftOutAhead: (reason: string) =>
    `This change was left out of its batch because ${reason}. Nothing can be done yet, since the branch work goes into does not hold that change: its merge goes on once that batch merges or that change leaves it.`,
  /**
   * Its crewmate was told to rebuild the change on the open batch's version
   * (docs/forge.md, "A change rebuilt on an open batch"), as a line on its task.
   */
  // i18n-exempt: a task line beside the left-out lines here, which carry the batch's English reasons
  rebuild: (reason: string, head: string) =>
    `This change clashes with the open batch: ${reason}. Its crewmate was told to rebuild it on the batch's version ${head} now, so it goes in line right behind that batch's changes.`,
  /**
   * Its crewmate was told, while the change waited in line, to rebuild it on
   * a practice version of the next batch (docs/forge.md, "A change rebuilt while it waits").
   */
  // i18n-exempt: a task line beside the left-out lines here, which carry the batch's English reasons
  rebuildWaiting: (reason: string, head: string) =>
    `This change clashes with the changes waiting ahead of it for the next batch: ${reason}. Its crewmate was told to rebuild it now on ${head}, a practice version of the next batch, so it goes in line right behind them.`,
  /** Its crewmate was told, while the change waited in line, to bring it up to date with the branch work goes into. */
  // i18n-exempt: a task line beside the left-out lines here, which carry the batch's English reasons
  rebuildMain: (reason: string, head: string) =>
    `This change waits in line for the next batch, but ${reason}. Its crewmate was told to bring it up to date with the branch work goes into at ${head} now.`,
  /** The change ahead that a left-out change clashed with merged with its batch. */
  clashMerged:
    "The change this one clashed with merged with its batch, so this change can be brought up to date with the branch work goes into now.",
  /** The change ahead that a left-out change clashed with left its batch. */
  clashLeft:
    "The change this one clashed with left its batch, so this change goes back in line at the version approved.",
  /** A new batch formed without a change in line that waits behind a task out of the line. */
  // i18n-exempt: a task line beside the batch's other English task lines here
  formedWithout: (note: string) =>
    `A new batch formed without this change. ${note}. No batch carries this change until that task's change is back in line or that task closes.`,
  sentBackTask: (reason: string) => `This change was sent back from its batch: ${reason}`,
  superseded: (label: string, link: string | null) =>
    `This change merged as part of ${label}${link ? ` (${link})` : ""}, so this pull request is closed.`,
  ended:
    "That batch is no longer held or waiting at that version, so nothing was done; Settings shows it as it is now.",
  /** The captain's batch controls' refusals (docs/forge.md, "Batch controls"), shown where they asked. */
  controlNotBatched: (project: string): Said => said("batchesControlNotBatched", { project }),
  startOpen: (project: string, label: string, paused?: boolean): Said =>
    said(paused ? "batchesControlStartOpenPaused" : "batchesControlStartOpen", { project, label }),
  startEmpty: (project: string): Said => said("batchesControlStartEmpty", { project }),
  stopEnded: said("batchesControlStopEnded"),
  stopHeld: (label: string): Said => said("batchesControlStopHeld", { label }),
  stopQueued: (label: string): Said => said("batchesControlStopQueued", { label }),
  stopUnconfirmed: (label: string): Said => said("batchesControlStopUnconfirmed", { label }),
  stopOpening: said("batchesControlStopOpening"),
  stopStillOpen: (label: string): Said => said("batchesControlStopStillOpen", { label }),
  stopUnread: (label: string): Said => said("batchesControlStopUnread", { label }),
  // i18n-exempt: a refusal served to the first mate's tool, never shown to a person
  noRepairHeld: "No batch of this project is held, so there is no repair to record.",
  notMember: (task: string) => `${task} is not in the held batch, so nothing was sent back.`,
  namedTwice: (task: string) =>
    `${task} is named more than once, so nothing was sent back: name each change once, with one reason.`,
} as const;
