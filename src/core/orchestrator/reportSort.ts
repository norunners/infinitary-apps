import type { ProofAwaitingReader } from "@shared/liveValidation";
import type { CarefulReviewOwed, UnstartedReview } from "./carefulReview";

/**
 * The whose-turn rule (S7c, captain call C7 A - heuristics only; the
 * restated rule at the end of the scout report's R4.8). A crewmate's report
 * used to be handed to a second Pi session that read its words and voted
 * routine-or-captain. That session is retired: what the Firstmate actually
 * needs from a report is not a reading of its prose but an answer to one
 * question the host can settle from typed state - whose turn is it now?
 *
 * The answers, in order, each a branch of `sortReport`:
 *
 *  0. The captain wrote the newest message in one of this task's card
 *     threads (cards-as-threads phase 1): the CREWMATE's turn, because the
 *     author owes him an answer. It outranks the open-card branch below
 *     deliberately - the captain has spoken since that card went up, so the
 *     card no longer holds the turn.
 *  0a. The report declared that the Firstmate must act (FI3-710): wake, on
 *     any backend and whatever card is up. The crewmate's typed request -
 *     a captain decision only the Firstmate can carry out, such as a build
 *     approved by reply - never a reading of its words. After row 0, so
 *     the captain's reply is answered first; before every row that would
 *     otherwise hold the report quiet.
 *  0b. Started work waits on this task through a recorded wait, whoever
 *     recorded it (INF-735, INF-3167; `IdleLadder.heldOn`): wake, on any
 *     backend and whatever card is up or still moves. The report may carry
 *     what that work waits for - a finding, an answer - and only the
 *     Firstmate can judge it and pass it on, while the task's close, which
 *     ends the wait by itself, may be days away. A typed link, never a
 *     reading of words.
 *  0c. The task's open review last returned findings or blocked
 *     (INF-1876): wake, whatever card is up. The report may bring the new
 *     head, evidence revision or validation state that re-review needs,
 *     and only the Firstmate steers the reviewer; the verdict is a typed
 *     record on the task, never a reading of words. Not for a report that
 *     names a check-back or is a turn's closing text while a row 3 witness
 *     moves (INF-8303 finding 1): its work still runs, and a builder that
 *     needs the Firstmate says so through `needs_firstmate`, row 0a.
 *  0d. The task's latest live validation run waits for an independent
 *     reader and no review of the task is open (INF-6536 finding 3): wake,
 *     whatever card is up or still moves. Only the Firstmate starts the
 *     reader; acceptance's own typed supplier says the reader is missing.
 *  0e. Careful work is committed at a version no passed review covers and
 *     no review of the task is open (INF-7116 fix 3): wake, whatever card
 *     is up or still moves. The host starts no Careful review by itself,
 *     so only the Firstmate starts it; rigor, the committed version and the
 *     review record are typed facts, never a reading of words. Not for a
 *     report whose work still runs (`workStillRuns`): its builder is not
 *     done with that version, and its next report without a check-back
 *     wakes the Firstmate instead (INF-11936).
 *  1. An open DECISION card for the task: the CAPTAIN's turn. No wake; the
 *     report is already a feed line and the click returns to its author.
 *     A note never holds the turn on its own (R4.8 question 1 - a crewmate
 *     may post an FYI and keep working), so only a card with actions
 *     counts - or a wait on the captain its crewmate declared in a report,
 *     which places the task's captain gate (FI3-435), while a card of the
 *     task is on his screen. A declared wait with none is step 4's: the
 *     Firstmate owes the card (INF-11). Work its crewmate declared finished
 *     while a card of its own is still up holds the turn too (INF-731):
 *     the card or saved answer still owns its explicit ending. Putting it
 *     away neither starts an author turn nor acknowledges its outcome.
 *  1a. The report declared the work finished - the captain has read its
 *     outcome and nothing is left (FI3-435): wake, so the Firstmate closes
 *     the task. The crewmate's declaration, never a reading of its words.
 *     Below row 1, so it wakes once per task: at the report after his close,
 *     never at each report his replies under its card bring.
 *  2. The report filed follow-ups this turn: wake, as before. The filings
 *     ride the report wake and are the Firstmate's to triage.
 *  2a. The task waits on work nobody has started (FI3-671): a task its
 *     standing baseline wait names, or a blocker holding its close, that
 *     only a start begins. Wake on any backend: only the Firstmate (or the
 *     captain) can start it, and the wake names it.
 *  2b. The task is a running program's part and the report carries the
 *     answer its call waits for - its checked result, or its report where
 *     it declared no shape (INF-799 piece 2, docs/programs.md): the
 *     PROGRAM's turn. No wake; the runner reads the answer and closes the
 *     part. The runner's own typed fact, never a reading of the words.
 *  3. The crewmate is provably still moving - a job running inside its
 *     bound, guidance a turn would serve inside its bound, a captured settle, a
 *     timed wait on its gate, or a wait on work underway (FI3-250) whose
 *     close the sweep turns into its steer: the CREWMATE's turn. No wake;
 *     its next report runs this rule again.
 *  4. The task is held for the captain by its gate and no card is up (a
 *     round cap before the Firstmate's card, or a wait its crewmate
 *     declared with nothing on his screen to answer): the FIRSTMATE's turn,
 *     which owes that card. Wake. Never the crewmate's - it cannot act.
 *  4r. The turn left a typed work stall or read-only recovery findings
 *     (INF-1550), and no witness above owns the wait: the FIRSTMATE's
 *     turn, which takes the next consent-free way. Wake. A check-back
 *     timer whose claimed job is not running owns nothing (INF-1554 F3).
 *  4b. A declared internal step has reported its answer, with no witness
 *     holding its turn: the FIRSTMATE's turn. Wake on any backend so it
 *     can start the next step; the report is the step's deliverable.
 *  5. The crewmate is provably stopped: NOBODY's turn. Wake now, with the
 *     report's own words. This is the stuck, blocked, and
 *     finished-with-no-card case - the one the captain named.
 *  6. The host cannot tell, because the backend runs its own background
 *     work (Claude, or any crewmate on a computer that runs work): wake now
 *     too (INF-11). Its own count of that work, when it gives one, is
 *     already the job witness at step 3, so what is left is a crewmate that
 *     stopped as far as the host can see - and the one way a report that
 *     needs the captain or the Firstmate is never filed routine is that
 *     nothing quiet stands without a witness.
 *
 * Only a backend whose background work is the HOST's own can reach step 5:
 * Pi's bash is a host tool, so a running job is in the job registry and its
 * exit is a lane row - all four witnesses are complete and "nothing will
 * ever start its next turn" is provable. A client-side backend gets step 6
 * instead, and so does a task with no transport at all; both wake, and the
 * record keeps which of the two it was.
 *
 * The same witnesses, read the same way, decide the idle ladder's turn
 * (`idleTurn` below, `IdleLadder.reconcileIdle`, docs/report-sort.md): a
 * report is one idle boundary, and the ladder reads every idle record on
 * every tick. One gatherer (`IdleLadder.witnesses`) collects them for both.
 *
 * Pure and DOM-free on purpose: the supervisor gathers the facts, this
 * decides, and `reportSort.test.ts` walks the branches as a table.
 */

/** Which branch answered; stamped on the record as `rule:<id>` (R4.4). */
export type ReportSortRule =
  | "thread-unanswered"
  | "needs-firstmate"
  | "recovery"
  | "waited-on"
  | "review-reread"
  | "proof-unread"
  | "careful-unreviewed"
  | "answer-up"
  | "captain-card"
  | "put-off"
  | "waits-stopped"
  | "finished"
  | "filed-followups"
  | "in-backlog"
  | "waits-unstarted"
  | "program-part"
  | "still-moving"
  | "captain-gate"
  | "step-answered"
  | "stopped"
  | "cannot-tell";

/**
 * The idle ladder's rungs, the job bound and the cut-off wakes
 * (docs/report-sort.md), recorded the same way when they act: the nudge to
 * the crewmate, the wake to the Firstmate and its repeat, the host's own
 * card, a background job past its bound, an account whose crewmates a
 * cut-off paused, or let go on, the next-move check's wake and card on
 * begun work nothing will move (INF-3846 piece 2), and its card on a part
 * the captain stopped that is left as its parent's last (INF-6663).
 */
export type IdleRule =
  | "next-move-wake"
  | "next-move-card"
  | "last-part-card"
  | "idle-nudge"
  | "idle-wake"
  | "idle-repeat"
  | "idle-card"
  | "job-bound"
  | "provider-cut-off"
  | "provider-back";

/** The verdict vocabulary is unchanged (R4.4): the record still reads the same. */
export type ReportVerdict = "routine" | "captain";

/**
 * The witness set (docs/report-sort.md): the typed facts that say a task is
 * moving or is someone's turn. Gathered in one place (`IdleLadder.witnesses`)
 * and read by both the report's sort and the idle ladder, so a new witness
 * is added once and read the same way everywhere.
 */
export type Witnesses = {
  /**
   * A current open card waits for its author's answer
   * (`CardStore.awaitingAuthor`), not merely a historical captain message.
   */
  threadAwaitingAuthor: boolean;
  /**
   * Every card waiting on its author's answer is a merge card of the task's
   * own change whose author posted an interim line since the captain wrote
   * (INF-8206): its answer is the revised card, which the app holds until
   * the revised version is ready, so work in flight outranks the thread.
   */
  threadReworking?: boolean;
  /**
   * A card on the stack or put aside by the captain has actions for the task
   * (`cardWord` === "decision"), or its captain gate names such a card, or its
   * crewmate's last report declared a wait on the captain (FI3-435) and a
   * card of the task is up, or its browser is in the captain's hands
   * (`browserWithCaptain`).
   */
  decisionCardOpen: boolean;
  /** An explicit choice or acknowledgement still owed on a card the captain put aside. */
  captainAside?: boolean;
  /** The saved marked answer still offers Done in its record (INF-1879), even with no live card. */
  answerReady?: boolean;
  /**
   * Its crewmate's last report declared a wait on the captain and a card of
   * the task, a note included, is on the stack or put aside (counted in
   * `decisionCardOpen`). A declared wait with no card up is not this: its
   * gate is `captainGateOwed` (INF-11).
   */
  captainWait?: boolean;
  /**
   * Its crewmate's last report declared its work finished while a card of
   * its own, a note included, is on the stack or put aside (INF-731).
   * Putting a decision or pending card aside, or reading a saved answer,
   * neither acknowledges its outcome nor starts an author turn. An ordinary
   * completed note read acknowledges its message and notifies its live author,
   * without completing work. A saved answer remains
   * on the captain's turn through `answerReady`, even after its note is read.
   * Read beside `decisionCardOpen`, never inside it, so a note alone never
   * holds a report's turn.
   */
  finishedCardUp?: boolean;
  /**
   * Its crewmate's last report declared its work finished and no card of
   * its own is up (INF-1428): the Firstmate's close is the next move, and
   * its crewmate has nothing left to do. The idle ladder alone reads it,
   * raising the close as an unanswered request (`askedFirstmate`) until the
   * Firstmate acts, and never nudging the crewmate; the report's sort reads
   * the report's own `finished`.
   */
  finishedNoCard?: boolean;
  /**
   * Its crewmate's last report asked the Firstmate to act (`needs_firstmate`,
   * FI3-710), or declared its work finished with no card of its own up
   * (INF-1428), and the Firstmate has not acted on the task since
   * (`IdleLadder.firstmateActedSince`; FI3-714). The idle ladder alone reads
   * it: the report's sort reads the report's own declaration.
   */
  askedFirstmate?: boolean;
  /**
   * The task's browser is paused for the captain's help or under his
   * control (docs/task-browser.md, "Taking control"): his Return control is
   * the crewmate's next wake (counted in `decisionCardOpen`).
   */
  browserWithCaptain?: boolean;
  /**
   * The task's gate holds it for the captain and no card is behind it: the
   * Firstmate owes the card (a round cap before its decision card, or a
   * wait its crewmate declared with no card up).
   */
  captainGateOwed: boolean;
  /**
   * Guidance its lane will still deliver that a turn would serve, including
   * a row waiting out the honest retry's backoff, inside its bound
   * (`CrewFacts.servesTurn`).
   */
  deliverable: boolean;
  /** A background job is running for the task inside its bound (`JOB_BOUND_MS`). */
  jobsRunning: boolean;
  /** A settle captured this idle boundary (`pendingSettle`). */
  pendingSettle: boolean;
  /** A timed wait on the task's gate (`at-time`): the sweep clears it into a steer. */
  timedWait: boolean;
  /**
   * The host is watching checks or a named run (`ciWatch` / `runWatches`):
   * its next named wake is the crewmate's next turn (docs/forge.md).
   */
  checksWatched: boolean;
  /**
   * Every standing merge approval on the task rests at its current version
   * (`keptMergeRests`): in this person's batch line or the merge queue where
   * the project lives (`waitingInLine`, INF-4497 finding 2), on the review
   * its host requires (INF-8759), on its checks still running with none
   * failed, or on its host still working out the merge (INF-10951). The
   * batch or the host merges it from there, its crewmate's conversation ends
   * meanwhile (`CrewSessions.restBuilder`), and a send-back, a failed batch
   * or check, or a removal from the queue wakes its crewmate, as a
   * reviewer's changes request does only while the Pull request comments
   * runbook reads the pull request's comments for it; otherwise the captain
   * is told. The quiet holds only while the approval's version is the
   * task's current one (`currentVersions`, INF-9867; docs/report-sort.md).
   */
  mergeInLine?: boolean;
  /**
   * A typed cut-off stands on the task's account (the cut-off contract):
   * its lane waits on the account, which speaks for it, and goes on when
   * the cut-off ends (`IdleLadder.cutOffHolds`).
   */
  accountHeld: boolean;
  /**
   * The task runs on a computer that runs work which is out of reach, or
   * back and not yet caught up (docs/helper.md, "Holding a conversation"):
   * its turn goes on there unseen, and its lane goes on once it is back
   * (`CrewFacts.outOfReach`). Read like `accountHeld`.
   */
  outOfReach?: boolean;
  /**
   * The task waits on work only a start begins (FI3-671): a task its
   * standing baseline wait names, or a blocker holding its close
   * (`IdleLadder.unstartedWaits`). The report's sort alone reads it; the
   * idle ladder's turn does not.
   */
  waitsOnUnstarted: boolean;
  /**
   * The task waits on work underway or queued to start by itself, and on
   * nothing nobody has started (FI3-250; `IdleLadder.underwayWaits`): it
   * moves again when that work closes, whose close the ready sweep turns
   * into one steer on its lane.
   */
  waitsOnUnderway?: boolean;
  /**
   * The work only a start begins that the task waits on is all work the
   * captain stopped (`TaskStarts.stoppedByCaptain`; INF-6853's no-hold
   * choice): it waits on the captain, as for a put-off, and never also
   * reads `waitsOnUnstarted`. Nobody nudges it and its report wakes no one;
   * the Heartbeat's standing list names the wait instead.
   */
  waitsOnStopped?: boolean;
  /**
   * A delivery child (`TaskService.isDeliveryChild`, INF-1876) still has
   * work to run. The idle ladder alone reads it: an idle retained reader
   * does not count as moving work for the builder. The host delivers
   * routine verdicts and new facts directly; reports without a handoff
   * still take the ordinary sort.
   */
  reviewOpen?: boolean;
  /**
   * The task's latest live validation run waits for an independent reader
   * at the version it last recorded validation for, and no review of the
   * task is open to read it (INF-6536 finding 3; `proofAwaitingReader`).
   * Only the Firstmate starts one; the report's sort reads it.
   */
  proofUnread?: ProofAwaitingReader;
  /**
   * Careful work is committed at the version its last report read, no
   * passed review covers it and no review of the task is open (INF-7116
   * fix 3; `IdleLadder.carefulUnreviewed`). Only the Firstmate starts the
   * review; the report's sort reads it.
   */
  carefulUnreviewed?: CarefulReviewOwed;
  /**
   * Beside `proofUnread` or `carefulUnreviewed`: the review of the task
   * whose start was refused, which no longer counts as open
   * (`IdleLadder.unstartedReview`). The wake names it so the first mate
   * starts that review instead of filing another.
   */
  unstartedReview?: UnstartedReview;
  /**
   * The task has started and went back to the backlog (INF-2062;
   * `TaskRecord.backlogSince`): it waits for a Start, so it is nobody's
   * turn to move it. The idle ladder never nudges, wakes or raises a card
   * for it, and its report wakes the first mate only to act on it, to close
   * it or to triage what it filed.
   */
  inBacklog?: boolean;
  /**
   * The captain put off a card on the task ("Not until…", INF-3846 piece
   * 3): the host keeps it and raises the same card again when its moment
   * comes. `wait` is a put-off an Automation rule raises (a task's close, a
   * time or an event), `word` one only the captain's word brings back.
   * It stands only until the task moves on its own after the click
   * (`PutOffs.witness`, outside report #346). While it stands, nobody
   * nudges it, and its report wakes no one - unless the task it
   * awaits is one nobody has started (`waitsOnUnstarted`), which is the
   * first mate's to start, as for any wait.
   */
  putOff?: "wait" | "word";
};

export type ReportSortFacts = Witnesses & {
  /** A typed stall or read-only recovery findings need the first mate, not a captain card. */
  recovery?: boolean;
  /** The turn filed follow-ups (`filedThisTurn`). */
  filedFollowups: boolean;
  /** The report declared its work finished (the report tool's `finished`). */
  finished?: boolean;
  /**
   * An answer-up wake (row 1f) already went out for this task, by its
   * inbox once-name (`ANSWER_UP_ONCE`): its first mate reads a finished
   * answer once per task, not once per reply (INF-731).
   */
  answerHeard?: boolean;
  /** The report declared that the Firstmate must act (the report tool's `needs_firstmate`). */
  needsFirstmate?: boolean;
  /**
   * Started work waits on this task through a wait the Firstmate recorded
   * (`IdleLadder.heldOn`, INF-735): its report may carry what that work
   * waits for.
   */
  waitedOn?: boolean;
  /**
   * The report is the turn's closing text, not a report call (INF-4667's
   * finding 2). Under `waitedOn` or `reviewReread` it wakes nobody while a
   * witness still moves: the run, job or guidance that moves wakes the
   * crewmate again.
   */
  closingText?: boolean;
  /**
   * The task's open review last returned findings or blocked, and the
   * report made no handoff (`CrewSupervisor.reviewToReread`, INF-1876).
   * The first mate reads it for a blocker or decision; routine re-review
   * delivery belongs to the host.
   */
  reviewReread?: boolean;
  /**
   * The report named a check-back (the report tool's `check_back`): the
   * crewmate says when it looks again, so its work still runs (INF-8303
   * finding 1).
   */
  checkBack?: boolean;
  /**
   * Whether every way this crewmate's work continues is visible to the
   * host (`ControlProfile.backgroundWork === "host"`). False for a
   * client-side backend and for a task whose transport is gone.
   */
  workObservable: boolean;
  /** The Firstmate declared this task an internal step (`shape.internal_step`). */
  internalStep?: boolean;
  /**
   * The task is a running program's part and the report carries the answer
   * its call waits for (`ProgramRunner.awaits`, INF-799 piece 2).
   */
  programPart?: boolean;
};

export type ReportSortResult = {
  rule: ReportSortRule;
  verdict: ReportVerdict;
  /** Wake the Firstmate now, with the report's own words. */
  wake: boolean;
  /** The record's summary: why this report was sorted the way it was. */
  reason: string;
};

export function sortReport(facts: ReportSortFacts): ReportSortResult {
  if (facts.threadAwaitingAuthor) {
    return {
      rule: "thread-unanswered",
      verdict: "routine",
      wake: false,
      reason:
        "the captain replied in this task's card thread and has no answer yet; the crewmate's turn.",
    };
  }
  if (facts.needsFirstmate) {
    return {
      rule: "needs-firstmate",
      verdict: "captain",
      wake: true,
      reason:
        "the crewmate declared that the first mate must act on its report; the first mate's turn.",
    };
  }
  // A started task in the backlog waits for a Start: only finished work and
  // filed follow-ups still reach the first mate (INF-2062).
  if (facts.inBacklog && !facts.finished && !facts.filedFollowups) {
    return {
      rule: "in-backlog",
      verdict: "routine",
      wake: false,
      reason:
        "it waits in the backlog; only a Start picks it up, so nobody needs to act on it now.",
    };
  }
  if (facts.waitedOn && !(facts.closingText && stillMoving(facts))) {
    return {
      rule: "waited-on",
      verdict: "captain",
      wake: true,
      reason:
        "started work waits on this task through the first mate's link; the first mate reads the report for it.",
    };
  }
  // Row 0b's exception, read the same way (INF-4667), plus a check-back:
  // on one day 69 such wakes during a review with findings ended with no
  // first mate call in 61 (INF-8303 finding 1).
  if (facts.reviewReread && !((facts.closingText || facts.checkBack) && stillMoving(facts))) {
    return {
      rule: "review-reread",
      verdict: "captain",
      wake: true,
      reason:
        "its open review returned findings, but this report made no handoff; the first mate reads it for a blocker or decision.",
    };
  }
  if (facts.proofUnread) {
    return {
      rule: "proof-unread",
      verdict: "captain",
      wake: true,
      // i18n-exempt: the sort's record for the first mate and the replay scorer
      reason:
        "its recorded proof waits for an independent reader and no review of it is open; the first mate starts one.",
    };
  }
  if (facts.carefulUnreviewed && !workStillRuns(facts)) {
    return {
      rule: "careful-unreviewed",
      verdict: "captain",
      wake: true,
      // i18n-exempt: the sort's record for the first mate and the replay scorer
      reason:
        "its Careful work is committed with no review open and no pass covering it; the first mate starts its review.",
    };
  }
  // A finished answer still waits on the captain, but its first mate reads
  // what it found, since a finding can show other fleet work falling short
  // (INF-8358). A decision card or a declared wait on the captain keeps row
  // 1, and once this wake has gone out for the task every later report does
  // too (INF-731: "once per task, not once per reply").
  if (
    (facts.answerReady || facts.finishedCardUp) &&
    !facts.decisionCardOpen &&
    !facts.answerHeard
  ) {
    return {
      rule: "answer-up",
      verdict: "captain",
      wake: true,
      // i18n-exempt: the sort's record for the first mate and the replay scorer
      reason: facts.answerReady
        ? "its saved answer waits for the captain's Done in its record; the first mate reads what it found."
        : "its crewmate finished its work while its own note is still open; the first mate reads what it found, and closes the task once the captain reads the note.",
    };
  }
  if (facts.answerReady || facts.decisionCardOpen || facts.finishedCardUp) {
    return {
      rule: "captain-card",
      verdict: "routine",
      wake: false,
      reason: facts.captainAside
        ? // i18n-exempt: the sort reason served to the first mate and the replay scorer
          "the captain put its card aside; its choice or acknowledgement still waits."
        : facts.answerReady
          ? "its saved answer waits for the captain’s explicit Done in its record."
          : facts.captainWait
            ? "its crewmate declared that it waits on the captain; the next move is theirs."
            : facts.browserWithCaptain
              ? "its browser is in the captain's hands until they return control; the next move is theirs."
              : facts.finishedCardUp
                ? "its crewmate declared its work finished while its own card is still open; its explicit ending remains the captain's move."
                : "a decision card for this task is on the captain's screen; the next move is theirs.",
    };
  }
  if (facts.putOff && !facts.finished && !facts.filedFollowups && !facts.waitsOnUnstarted) {
    return {
      rule: "put-off",
      verdict: "routine",
      wake: false,
      reason:
        "the captain put off its card until a task closes, a time, an event or their word; an automation rule raises it again then.",
    };
  }
  // Only the wake asking the first mate to start that work goes quiet: an owed
  // card, recovery findings or a step's answer still need the first mate.
  if (
    facts.waitsOnStopped &&
    !facts.finished &&
    !facts.filedFollowups &&
    !facts.captainGateOwed &&
    !facts.recovery &&
    !facts.internalStep
  ) {
    return {
      rule: "waits-stopped",
      verdict: "routine",
      wake: false,
      reason:
        // i18n-exempt: the sort's record for the first mate and the replay scorer
        "it waits only on work the captain stopped; starting that work is theirs, and the Heartbeat lists the wait.",
    };
  }
  if (facts.finished) {
    return {
      rule: "finished",
      verdict: "captain",
      wake: true,
      reason:
        "the crewmate declared its work finished and read by the captain; the first mate closes it.",
    };
  }
  if (facts.filedFollowups) {
    return {
      rule: "filed-followups",
      verdict: "captain",
      wake: true,
      reason: "the report filed follow-ups; they are the first mate's to triage.",
    };
  }
  if (facts.waitsOnUnstarted) {
    return {
      rule: "waits-unstarted",
      verdict: "captain",
      wake: true,
      reason: "it waits on work nobody has started; only the first mate or the captain starts it.",
    };
  }
  if (facts.programPart) {
    return {
      rule: "program-part",
      verdict: "routine",
      wake: false,
      reason: "a program's part reported the answer its program waits for; the program reads it.",
    };
  }
  if (stillMoving(facts)) {
    return {
      rule: "still-moving",
      verdict: "routine",
      wake: false,
      reason: facts.jobsRunning
        ? "a background job is still running; the crewmate's turn continues."
        : facts.deliverable
          ? "guidance is already pending on this task; the crewmate's turn continues."
          : facts.pendingSettle
            ? "a settle holds this boundary; the crewmate's turn continues."
            : facts.checksWatched
              ? "the host is watching its change's checks; the crewmate's turn continues when they finish."
              : facts.mergeInLine
                ? "its approved change waits in the batch line, the host's merge queue, the review its host requires, its checks still running or its host working out the merge; it merges from there, its crewmate's conversation ends meanwhile, and its crewmate is woken if it is left out or removed, a check fails, or, while the Pull request comments runbook is on, a reviewer asks for changes."
                : facts.waitsOnUnderway
                  ? "it waits on work underway; the crewmate's turn continues when that work closes."
                  : "a timed wait holds this task; the crewmate's turn continues when it ends.",
    };
  }
  if (facts.captainGateOwed) {
    return {
      rule: "captain-gate",
      verdict: "captain",
      wake: true,
      reason: "the task is held for the captain and no card is up; the first mate owes the card.",
    };
  }
  // A cut-off holds only the crewmate's own turn: a card the Firstmate owes
  // is still owed, so the gate is read first.
  if (facts.accountHeld) {
    return {
      rule: "still-moving",
      verdict: "routine",
      wake: false,
      reason: "its account is cut off; the crewmate's turn continues when it serves again.",
    };
  }
  // So does a computer out of reach: the turn goes on there.
  if (facts.outOfReach) {
    return {
      rule: "still-moving",
      verdict: "routine",
      wake: false,
      reason:
        "the computer it runs on is out of reach; its turn continues there and catches up here when it is back.",
    };
  }
  if (facts.recovery)
    return {
      rule: "recovery",
      verdict: "captain",
      wake: true,
      reason: "typed recovery facts need the first mate to take the next consent-free way.",
    };
  if (facts.internalStep) {
    return {
      rule: "step-answered",
      verdict: "captain",
      wake: true,
      reason: "the internal step reported its answer; the first mate decides the next step.",
    };
  }
  if (facts.workObservable) {
    return {
      rule: "stopped",
      verdict: "captain",
      wake: true,
      reason: "the crewmate stopped with nothing running and nothing queued; nobody's turn.",
    };
  }
  return {
    rule: "cannot-tell",
    verdict: "captain",
    wake: true,
    reason:
      "nothing the host sees holds its turn, though it cannot watch all of this backend's work.",
  };
}

/** Every card waiting on its author is its task's own merge card with an interim line posted. */
export function reworking(
  waiting: readonly { id: string }[],
  ownMergeCard: ((cardId: string) => { interim: boolean } | undefined) | undefined,
): boolean {
  return waiting.length > 0 && waiting.every((card) => ownMergeCard?.(card.id)?.interim === true);
}

/**
 * Rework on a merge card the captain replied under is still going: a job
 * runs, checks are watched, a review is open or a check-back is declared.
 */
function reworkInFlight(witnesses: Witnesses): boolean {
  return (
    witnesses.jobsRunning ||
    witnesses.checksWatched ||
    witnesses.reviewOpen === true ||
    witnesses.timedWait
  );
}

/** Moving on its own: nobody needs to act for its next turn to start. */
export function stillMoving(witnesses: Witnesses): boolean {
  return (
    witnesses.jobsRunning ||
    witnesses.deliverable ||
    witnesses.pendingSettle ||
    witnesses.timedWait ||
    witnesses.checksWatched ||
    witnesses.mergeInLine === true ||
    witnesses.waitsOnUnderway === true
  );
}

/**
 * The report says its builder's work still runs: it names a check-back, or
 * it is a turn's closing text while a witness moves. Such a report hands no
 * version to its open review (`ReportSorting.answers`) and starts no
 * Careful review (row 0e); the next report without either does. A
 * check-back counts on its own because its timer becomes the moving
 * witness only when the turn ends, after a mid-turn relay has read it.
 */
export function workStillRuns(
  facts: Witnesses & { checkBack?: boolean; closingText?: boolean },
): boolean {
  return facts.checkBack === true || (facts.closingText === true && stillMoving(facts));
}

/**
 * Whose turn an IDLE crewmate's is, from the same witnesses in the same
 * order as `sortReport` (docs/report-sort.md, "The idle ladder"):
 *
 *  - `thread`: the captain wrote last under one of its cards and nothing
 *    deliverable will answer him - nobody's turn, and the nudge says reply.
 *    Before the card check, as row 0 outranks row 1 in the sort. Not while
 *    the only such cards are its own merge cards under rework with an
 *    interim line posted and that rework is in flight (INF-8206): the
 *    answer is the revised card, so the turn falls to the rows below.
 *  - `asked`: its crewmate's request that the Firstmate act still stands
 *    unanswered (FI3-714) - the Firstmate's turn, whatever card is up or
 *    whatever still moves, as row 0a outranks them in the sort; after an
 *    unanswered captain reply, which the crewmate answers first.
 *  - `captain`: a card with actions is up, or its crewmate declared its
 *    work finished - with a card of its own still up, or with none once
 *    the Firstmate acted on it - nothing fires.
 *  - `moving`: it will move on its own, or waits on a review the host
 *    raised on it (INF-1876) - nothing fires.
 *  - `owed`: held for the captain with no card up - the Firstmate's turn,
 *    so the ladder's wakes and its card apply and its nudge never does.
 *    Before a cut-off on its account, which holds only the crewmate's turn.
 *  - `nobody`: the ladder climbs from its nudge.
 *
 * A started task in the backlog (INF-2062) is the captain's before
 * anything else: it waits for the captain's Start or the first mate's, so nothing
 * fires, whatever else stands.
 */
export type IdleTurn = "thread" | "asked" | "captain" | "moving" | "owed" | "nobody";

export function idleTurn(witnesses: Witnesses): IdleTurn {
  if (witnesses.inBacklog) return "captain";
  // A lane its account holds cannot answer either way: a nudge would only
  // wait on the lane, and the account's wakes already speak for it.
  if (
    witnesses.threadAwaitingAuthor &&
    !witnesses.deliverable &&
    !witnesses.accountHeld &&
    !witnesses.outOfReach &&
    !(witnesses.threadReworking && reworkInFlight(witnesses))
  ) {
    return "thread";
  }
  // The crewmate answers a reply the captain wrote since its request first,
  // as row 0 holds row 0a; the reply on its lane is that answer coming.
  if (witnesses.askedFirstmate && !witnesses.threadAwaitingAuthor) return "asked";
  if (
    witnesses.answerReady ||
    witnesses.decisionCardOpen ||
    // A put-off card is the captain's to bring back (INF-3846 piece 3).
    (witnesses.putOff && !witnesses.waitsOnUnstarted) ||
    // So is a wait on work the captain stopped (INF-6853's no-hold choice),
    // unless the first mate owes the captain a card.
    (witnesses.waitsOnStopped === true && !witnesses.captainGateOwed) ||
    witnesses.finishedCardUp ||
    witnesses.finishedNoCard
  )
    return "captain";
  if (stillMoving(witnesses) || witnesses.reviewOpen) return "moving";
  if (witnesses.captainGateOwed) return "owed";
  if (witnesses.accountHeld || witnesses.outOfReach) return "moving";
  return "nobody";
}
