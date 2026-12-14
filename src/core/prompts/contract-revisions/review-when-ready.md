# A builder's report returns to its reviewer when the builder says it is ready

Part `a-review-when-ready` of INF-11899's approved plan, route host: the host follows its own served rule that a report naming a check-back returns to no reviewer. On Dec 10 a rebuild's reviewer was handed 6 versions while all 17 of its builder's reports named a check-back, and 27 of its 42 rounds read no new code.

What the host now does (`ReportSorting.sortReport`, `Reviews.returnToReview`):

- A builder report naming a check-back, or a turn's closing words while its work still moves, returns nothing to its open review, even with a new commit; the next report without either returns the newest version once.
- An effect's lifecycle records (started, succeeded, failed, unknown) no longer advance the validation record's state revision (`recordValidation`), so they return nothing and every reader of that revision agrees. A new effect request, a new proof run and the captain's answer still advance it and return.
- A version already returned is returned once: a second report at the same head, evidence revision and validation state answers `again`, and its wake asks the first mate not to steer the reviewer with it. Before, the steer recorded its once name but enqueued regardless, so the reviewer read the same version again.

The once names, the lost-return wait and the captain-decision exceptions are unchanged.

The Firstmate's prompt and tools are unchanged; the fixed context does not grow. Its `report` wake gains two lines. `again` is served when a second report arrives at a version already returned: it says the reviewer is reading or has read that version and asks the first mate not to steer the reviewer with it. `held` is served when a report the host holds back (a check-back, or closing words while the builder's work runs) still wakes the first mate, at the turn's end or in a mid-turn relay: it says the builder's next report without a check-back hands its newest version to the reviewer and asks the first mate not to steer the reviewer with it. Before, such a report read `none`, which invited a steer.

A builder hears in `REVIEW_HANDOFF_NEXT.fix`, its one home, that an effect's started, succeeded or failed record does not return, that progress goes to `note_progress` and never a report, that a report without a check-back hands its newest version to the reviewer so it reports a fix ready once committed even while its own test run continues in the background, and that a check-back report returns nothing even with a new commit while its next report without one returns the newest version. About 75 more words in that handoff.

Served sentences altered (`REVIEW_HANDOFF_NEXT.fix`, a wake, outside the prompt-budget readings):

- Kept, extended: "Commit and report the fix without pushing; the host returns a changed head, evidence revision or validation state directly to your reviewer." now ends ", though not an effect's started, succeeded or failed record."
- Kept, extended: "A report that names a check-back returns to no reviewer, so leave check_back off an answer your reviewer must read;" now reads "A report that names a check-back returns to no reviewer, even with a new commit, and your next report without one returns your newest version, so leave check_back off a fix or answer your reviewer must read;".
