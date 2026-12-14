# A batch waits for its pull request's own checks, and the first mate hears one that never starts any

Outside issue #355: two batches of approved changes merged seconds after their pull requests opened, before any check registered, and the default branch's check then failed.
The captain's approved plan answered "Only the project's no-checks record; a change's declaration covers its branch" and "Count it as no checks only a minute after the batch's push".
A batch's reading where no check ran now counts as passed only on a host with no checks, or in a project recorded as running no pull request checks a minute after the app pushed the batch's version or opened its pull request; a member's declaration for its pushed branch keeps that branch's own reading green and no longer counts for the batch.

The new first mate `batch-no-checks` wake is this rule's one first mate home.
It goes once for each batch version that has waited two hours with no check started.
It names the batch's pull request and version, how long it waited and its changes' task keys, and three ways out: the captain turns off Require pull request checks for a project whose pull requests run none (`app_change` project-settings `requireChecks` false, on their words); a crewmate whose evidence shows that declares it with `check_change` absentChecks project true; or, where the host never started checks that exist, the batch is stopped with `app_change` project-batch-control once the host runs again, which also pauses new batches, and the line started again with start-now.
The first mate core and its tool descriptions are unchanged, so its fixed context does not grow.

The crewmate's words change beside it, each in its one home: the delivery runbook's absence sentence, the `check_change` absentChecks description (and the bridged `infinitary-change-axi check --absent-checks` help that shares it), the empty reading's words on a pushed branch, and the watch's timed-out wake on a pushed branch.
Each now says a pushed branch's declaration covers that branch only, since its batch pull request runs the project's pull request checks, and that project true needs the project's pull requests to run none.
`open_change`'s answer once it confirms a story on a pushed branch (`BATCH_OPEN_WORDS.confirmed`) adds that the declaration covers the branch only and the batch pull request runs the project's pull request checks.
The first mate's reading of a pushed branch with no check started, which a merge's refusal serves, gains the same branch words in place of "If this pull request runs no checks ... for the whole project when its default branch runs none"; it is a host answer, not the core or a tool description.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. Crewmate prompt, the delivery runbook's absence sentence: kept (says all it did), with "the project's default branch runs none" now "the project's pull requests run none, as its default branch shows" and the branch-only sentence added.
2. Tool `check_change` absentChecks: kept (says all it did), with "the whole project runs no checks" now "the project's pull requests run no checks" and "later changes" now "later changes and batches".
3. Command `infinitary-change-axi check --absent-checks`: kept, the same words as 2.
