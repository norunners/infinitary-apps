# The long-checks wake leaves out the batch line's own mark

INF-12070's fix 3, which the captain chose to start: a change rested in the batch line for hours while its only pending check was the batch line's own mark, `infinitary/queue`, and the first mate's long-checks wake (`longChecksWake`, its one home) named that mark as a check still running, so the first mate waited for checks that had finished.
The wake now leaves the mark out of the checks it names as running.
When the mark is the only check still pending, the first mate hears that the change's own checks have finished and it waits for a batch to take it, so nothing is needed unless a batch forms without it, when it steers the crewmate to read its batch check or tells the captain.
When other checks still run as well, the wake names only those and adds that the change then waits for a batch.
No prompt sentence, tool description or parameter changes, and the first mate's fixed context does not grow.
