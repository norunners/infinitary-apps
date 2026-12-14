# The heartbeat lists every approved change a newer batch formed without

Part 3 of the captain's approved plan for approved changes that stalled out of batches ("Approve and build", with a careful review): on Dec 11 one approved change's kept merge stopped on a single cancelled check and left the batch line, five approved changes built on it waited in line behind it, and two batches formed without all six while no heartbeat row listed them.
The `passed-over` row read only changes in a project's line and skipped one built on open work, and the crewmate's idle nudge named only its merge note, so its answer from an earlier summary ("every check passed") reached the captain unchecked.

What the first mate and the crew are now served:
- The heartbeat's `standing_work` block lists a `passed-over` row for a standing kept approval on a batched project that the batch takes by its own rule, whose task has no change in the line or the open batch, approved before that project's newest batch formed, unless its kept merge rests on checks still running clean. Its fields are the common ones and `project`, `out_of_line`, `approved_at` and, where its kept merge stopped, `merge_stopped_on` (the kept merge's typed wait), `stopped_at` (the version) and `red_checks` (the names the host's own reading of that version found red, between reader-data marks).
- A change in line built on such a task is a `passed-over` row too, naming that task in `waits_behind`, the changes in line between in `via`, and that task's own kept merge stop in `behind_merge_stopped_on`, `behind_stopped_at` and `behind_red_checks`.
- The block's `note` names both.
- The Heartbeat runbook's guide, its one home, says under Act: trust those fields over a report's summary, act on the task a `waits_behind` row names, steer a rerun or a fix of a red check that is not the change's own, and otherwise bring the captain the way past that exists: Merge anyway where offered, or a question on that task's own card whose answer `update_task` override can cite.
- The crewmate's idle nudge (rung 1 and the stall card's Nudge, with or without a note, but not the thread nudge), its one home for this rule, names its kept merge's stop and the red checks of the host's reading of that version when its kept merge has stopped (never while it waits in a line or rests on clean checks still running), and tells it to read that reading with check_change before it answers.

The core and every tool description are unchanged, so the fixed context does not grow; the guide's words cost only while the runbook is on, and the nudge's only when a kept merge has stopped.

Served sentences altered (the guide and the wake are served only while the runbook is on, and the nudge's added words only when a kept merge stopped):

1. runbook heartbeat · guide
   - Before: ... every approved change in a batch line that a newer batch formed without (`passed-over`) ...
   - After: ... every approved change that a newer batch formed without, in a batch line or out of it (`passed-over`) ...
   - Mark: kept (names the wider row).
2. runbook heartbeat · guide, Act
   - Added: One with `out_of_line` has no change in the line: `merge_stopped_on` and `red_checks` are the host's own reading, so trust them over any report's summary that its checks passed. One with `waits_behind` waits for that task, whatever its own row says or whether it has one: the `behind_` fields are that task's kept merge stop and red checks, so act on that task. When a red check is not the change's own, such as a cancelled duplicate run, steer its crewmate to rerun or fix it; when nothing the crew may do clears it, bring the captain the way past that exists: Merge anyway where its merge card offers it, or a question on that task's own card whose answer update_task override can cite.
3. wake heartbeat · standing_work note
   - Before: ... changes in a batch line that a newer batch formed without, and tasks assigned to you ...
   - After: ... approved changes a newer batch formed without (in its line, or out of it with the kept merge's stop and the red checks in the host's own reading), and tasks assigned to you ...
   - Mark: kept (names the wider row).
4. wake idle-nudge (crewmate), beside a note, and the plain, step and answer nudges
   - Added: The kept approval of your change has not merged: it stopped at <version> because <its kept merge's wait>. The host's own reading of that version has these checks red: <names>. Read that reading with check_change before you answer, never an earlier report's summary. When a red check is not your change's own, such as a cancelled duplicate run, rerun it or fix it; when only the captain can pass it, report with needs_firstmate naming it.
5. wake idle-nudge (crewmate), plain, when its kept merge stopped
   - Before: You stopped with nothing running and nothing up for the captain to decide. Either finish - report under the five headings and emit your merge card - or say what blocks you.
   - After: You stopped with nothing running and nothing up for the captain to decide. The kept approval of your change has not merged: ... (as in 4)
   - Mark: altered (an approved change owes no merge card; only when its kept merge stopped).
