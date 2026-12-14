# A change in line names the task out of the line it waits behind

Part 2 of the captain's approved plan for approved changes that stalled out of batches ("Approve and build"): a change built on another task's approved version waits in line until that task's change is carried, and when that task has no change in the line or the open batch, as when its own kept merge stopped on its checks, no batch can carry it.
Until now the batch check, the merge answer and the crew's line steer read only "waiting for the batch check" for that change, so the first mate and the crew read the stall as an ordinary wait.

What the first mate and the crew are now served:
- The batch check's status words, kept on the task and read by the first mate, say "Waiting for INF-123, which is not in line: its checks have not all passed", naming that task's own kept merge wait where one stands, and the walk through changes in line, such as "Waiting for INF-124, which waits for INF-123, which is not in line".
- The merge answer for such a change says "Approved and in line: it waits for INF-123, which is not in line ...", and that the change stays in line until that task's change is back in line or that task closes.
- The `merge-line` crew steer names the same task when it goes; the crewmate still owes nothing for the wait, and no wake is added.
- Each batch that forms without such a change notes it once on that change's task.

Each rule's one home is the batch line's words (`behindNoteWords`, `behindNotePlain` in `src/core/batches/line.ts`) and the `merge-line` wake.
The core and every tool description are unchanged, so the fixed context does not grow.
