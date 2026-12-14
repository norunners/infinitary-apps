# A held batch that nothing moves tells the first mate once

The captain's approved plan for clearer held states in the Batches panel, with the answer "Show it in red and tell your first mate once": a held batch whose repair stopped, with no check running and no fix on its way, already shows as stuck in the Batches panel and Settings, and now the first mate hears it too.
The new first mate `batch-stalled` wake goes once for each held version that the shared stuck rule (`batchHoldState`) reads as stalled on two looks in a row.
It names the batch's pull request and version, the checks the hold names, and the repair's key with its state (idle, interrupted, or open and not started).
It tells the first mate to read the repair's latest report and steer it when it has work left, to try the batch again with `app_change`'s `project-batch-answer` on its own judgment, giving its reason, when running every check again answers the hold, and otherwise to tell the captain on one card what stops it.
Its one home is that wake; the judgment rule for Try again stays in the `project-batch-answer` catalog line, which is unchanged.
The core and every tool description are unchanged, so the fixed context does not grow.
