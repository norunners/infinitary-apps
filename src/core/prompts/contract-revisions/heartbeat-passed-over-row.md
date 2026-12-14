Fix 2 of INF-12070, which the captain chose to start: INF-10838's approved change sat nine hours in the batch line while three batches formed without it, and no heartbeat listed it, because its kept merge resting in that line read as a moving witness and kept it off the `idle` row.

- The heartbeat's `standing_work` block gains a row kind, `passed-over`: a started, idle task out of the backlog whose change waits in its project's batch line, approved before that project's newest batch formed, which did not carry it. Its fields are the common ones (task, title, since, waited, new) and `project` and `in_line_since`; its since is the batch's formation, so each batch formed without it reads new and brings a beat. The block's `note` names the new kind.
- The Heartbeat runbook's guide, its one home, names the `passed-over` row beside the others and says under Act what it asks: steer its crewmate to read its change's place and make the move it owes.

The fixed context does not grow: the wake adds one row per passed-over change, and the guide's words cost only while the runbook is on.

Served sentences altered (`node scripts/served-sentences.ts` lists none, since the guide and the wake are served only while the runbook is on):

1. runbook heartbeat · guide
   - Before: It carries the standing list (`standing_work`): waiting work that no other wake reports, every hold set more than a day ahead (`held`), every wait on work nobody has started (`linked-wait`), every started task idle for hours that nothing runs or watches (`idle`) and every task assigned to you that you have not closed (`firstmate-task`), such as an after-merge step a merge left to you.
   - After: It carries the standing list (`standing_work`): waiting work that no other wake reports, every hold set more than a day ahead (`held`), every wait on work nobody has started (`linked-wait`), every started task idle for hours that nothing runs or watches (`idle`), every approved change in a batch line that a newer batch formed without (`passed-over`) and every task assigned to you that you have not closed (`firstmate-task`), such as an after-merge step a merge left to you.
   - Mark: kept (names the new row kind).
2. runbook heartbeat · guide, Act
   - Added: A `passed-over` row is an approved change the batches keep forming without: steer its crewmate to read its change's place and make the move it owes, such as a repair a send-back asked for.
3. wake heartbeat · standing_work note
   - Before: Waiting work: parked parts, waits nothing ends, holds over a day, waits on unstarted work, work idle over 2 hours that nothing runs or watches, and tasks assigned to you that you have not closed, rows marked new first, then oldest first.
   - After: Waiting work: parked parts, waits nothing ends, holds over a day, waits on unstarted work, work idle over 2 hours that nothing runs or watches, changes in a batch line that a newer batch formed without, and tasks assigned to you that you have not closed, rows marked new first, then oldest first.
   - Mark: kept (names the new row kind).
