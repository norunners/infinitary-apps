# Waiting-line practice on a held batch's early run

`batchesViewSchema` (`src/shared/batches.ts`) adds optional `practiceOnTrial` on each repository and optional `practiceClashes` and `practiceWaitsBatch` on each waiting change in `line`.
`practiceOnTrial` says practice counted the waiting line against the early run's commit of the stale held batch ahead, `practiceClashes` marks a change that clashes there, and `practiceWaitsBatch` marks a change with no reading because the stale batch ahead has no early run to count on.
An older view ignores these optional fields, and an older home omits them so the panel counts those changes as not checked yet.
