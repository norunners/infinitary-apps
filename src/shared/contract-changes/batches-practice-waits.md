# A waiting change practice skipped for another change names it

`batchesViewSchema` (`src/shared/batches.ts`) adds optional `practiceWaitsKey` on each waiting change in `line`: the key of the unmerged change it is built on, or that its rebuilt version carries, that the waiting line's practice skipped it for.
Such a change has no `practice` result of its own, so the Batches panel says which change it waits for instead of counting it as not checked yet.
An older view ignores the field and counts the change as not checked yet, as before, and an older home omits it.
