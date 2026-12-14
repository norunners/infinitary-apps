# Review handoffs

An independent review reads one change over many rounds: the builder fixes findings, records live validation, answers questions and moves its head.
This page owns what the reviewer is served each round: the whole assignment once per conversation, and after that only what changed since the conversation last read it.
What the review judges, its verdict and its rounds are `docs/delivery-rigor.md` ("Careful", "The review history"); how a held message is resent is `docs/inbox.md`.

## The whole assignment

A reviewer conversation that starts - the review's first turn, a renewed conversation and a restart after the context overflowed (`docs/claude-client.md`) - reads its whole assignment once (`reviewBriefParts`, `src/core/orchestrator/reviewBrief.ts`): the user's words, the goal, the review instructions and scope, the changed-file checklist, the verdict rules, the review history, the live-validation rules, the push condition and the assigned record, the kept proof files, the builder's newest report, its evidence folder, the merge card the captain read, the steps handed to the captain, the delivery and any repair.

The served live-validation record leaves out earlier scenario revisions and every review but the newest, and counts what it left out.

A review's basis section names the builder it reviews and copies none of the builder's reports.
It says how many the builder's record holds and that the assignment carries the newest, and names the `tasks` query that reads the rest (`basisSectionParts`, `src/core/orchestrator/intentBrief.ts`).
So a restarted reviewer reads one report, never every report the builder sent before.
A repair assessment's brief and a plan critique's carry no builder's report, so their basis keeps the builder's or planner's reports as any other basis does (`isHostAssessment`).
A review started before this rule keeps the brief it was started with.

## A handoff inside the same conversation

The host keeps what a reviewer conversation last read of its assignment (`ReviewRead`, `src/core/orchestrator/reviewHandoff.ts`): a digest of each part, the checklist, a digest of each served validation entry and of each review history entry.
It is held on the running task beside the conversation's id (`heldReview`), marked read the way the standing directions are (`crewDirections.ts`), and no longer counts once the conversation is summarized, renewed or reopened.

A later turn whose assignment changed is served only the difference (`renderReviewHandoff`):

1. A lead line saying the assignment changed since this conversation read it, and the head it read when the head moved.
2. The goal and the sentence naming the assigned commit.
3. When the head moved, the commits and paths since the read head, newest first, up to 50 commits and 300 paths with the counts beyond them.
   A branch rewritten since the read, such as by bringing it up to date, is said as rewritten with the `git range-diff` that lines the two versions up; a range the host could not read is said with the `git log` and `git diff` that read it.
   Then the checklist's count at the new head and the paths that entered or left it.
4. Each other part whose words changed, whole: the scope, the verdict line, the history entries decided since the read (the whole history again when an earlier entry changed), and so on.
5. The live-validation entries changed since the read's state revision, by id: each new or reworded scenario, run, permission or newest review whole, and each one gone by name.
6. The builder's newest report when it changed since the read, or a line saying the host handoff in the same turn carries it.
7. What it left out as unchanged, and the `tasks` query on the builder's record that reads its reports and earlier entries.

A turn whose assignment did not change serves none.
A handoff the conversation has not read yet is not counted as read: the next turn serves the whole assignment again.

## On another computer

A builder on another computer reads its commits since the read head there: the `inf:working-copy:revision` order carries the read head as `since`, and its answer carries the commits and paths (`src/shared/contract-changes/review-since-read.md`).
A computer on an older build is not asked, and the handoff names the git commands that read them instead.

## Tests

`reviewHandoff.test.ts` holds that a second handoff after a read carries only the changed validation entry; that it stays under an eighth of the whole assignment a recorded review re-served when only one permission's state moved (42,580 characters); and, as a bounded check over every pair of 81 records (one scenario, one run, one permission and the newest review, each absent or in one of two versions), that the entries a conversation read with the handoff's changes applied give back the current record, reading the entries from the record itself.
`reviews.version.test.ts` lists the commits and paths since the read head after the builder commits again, through the host's own wiring, and runs a reviewer through a read, two validation changes and a restart: the handoffs carry only the changes, and the restart serves the whole assignment with the builder's newest report and none of its earlier ones.
`settleOwners.keptMergeRepairs.test.ts` holds that a repair assessment's basis keeps the builder's report.
`workspaceService.test.ts` and `workingCopies.test.ts` hold the commits and paths since a read, here and on another computer.
`workingBranchPrepare.test.ts` holds that only a computer that lists the change is sent the read version.
