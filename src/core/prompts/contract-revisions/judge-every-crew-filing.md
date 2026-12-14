# Judge every crew filing

Part 2 of the plan for outside request #690, which the captain approved: follow-ups the crew files waited in the backlog until someone asked for them, and nothing read one again once the first mate left it without a verdict, so it could stand unstarted with nobody saying why or what would start it.

The first mate is now told:

- In the core's triage line, to start or queue a filing it would start itself (`update_task start_now`, or `start_policy` when-ready with `blocked_by`), to leave one planned with a verdict and priority only for the captain's call, or to drop it.
- In `update_task`'s `verdict`, that the line is for a filing left for the captain's Start, says why it waits for their Start and what waiting costs, and is read by the captain on its Backlog row.
- In a `next-move` wake whose `stands` is `filing`, once per stay, when a crewmate's filing has stood on request for the ladder's first settle time with no verdict, start, drop or stop from the captain after the end of the turn that filed it (its report, or a provider failure) was handled or its origin closed: the four outcomes, start now, queue behind its wait, leave it for the captain's Start with a verdict and priority, or drop it, and to record a captain stop when the captain asked for the wait (`docs/report-sort.md`, "A crew filing nobody judged").

Homes: the triage rule is the core's, the verdict's words are `update_task`'s `verdict` parameter, and the four outcomes for one filing are the `next-move` wake's; none is said twice.
The host decides nothing and drops nothing: it only notices a filing with no outcome, with no queue, timer or count of its own, and raises no card about it.

The served sentences it alters, from `node scripts/served-sentences.ts`:

1. The core's triage sentence "Otherwise set update_task start_policy when-ready with blocked_by, leave planned with a verdict and priority, or update_task drop." is kept: its new words still say each of the three moves, and add when each applies.
2. `update_task` `verdict`'s "One line for a filing left planned: what waiting costs, who pays it and what would start it." is dropped for "One line for a filing left for the captain's Start: why it waits for their Start and what waiting costs."; the cut words are "who pays it and what would start it", since a filing left with a verdict now waits for the captain's Start by definition.
3. `update_task` `verdict`'s "The captain reads it on the record." is dropped for "The captain reads it on its Backlog row."; the record still shows it.

The new words cost the first mate's fixed part 26 tokens by the app's count: the core reads 22,293 tokens, up from 22,267, against its budget of 29,658.
