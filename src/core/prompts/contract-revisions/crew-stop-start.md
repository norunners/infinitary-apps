# A stop the crew declared ends only on a recorded start

An outside request (#357) showed a change going round review and repair again after its project's instructions or a check said to pause, and asked for a stop with a visible reason and a record of who resumed it.
The approved plan (INF-10347, part crew-stop) lets a crewmate or a reviewer report a stop: the change waits in the backlog, nothing returns to review and no review handoff reaches it until a recorded start.
On who may start it, the captain chose "You, or the first mate citing your words or a cleared reason".

What the first mate is now told:

- The next-move wake for a task its crew stopped names who stopped it, why and until when, says that nothing returns to review while it waits, and says to start it with `update_task` `start_now` only on the captain's words or once what it waits for has cleared, and otherwise to put the stop to the captain on a card.
- `update_task` gains a top-level `from`: with `start_now` on a task its crew stopped, where the captain's words to start it are; this turn's words need no `from`, and `reason` names what cleared instead.
- `crew_status` names a crew stop's who, why and until on the task's line, and what its `start_now` takes.
- A `start_now` with none of these is refused, naming the stop and what passes.
- A builder's report wake while its change waits in the backlog says the host returned nothing to its reviewer and not to steer the reviewer with it (`backlog`), where it said before to steer the reviewer with an answer or dispute.
- The `backlog-news` wake for a task its crew stopped names who stopped it and why, and gives the same start rule as the next-move wake in place of "If the news means it can move, start it".

Homes: the rule for starting a stopped change is the next-move and `backlog-news` wakes, one sentence for both; the citation is the `from` parameter; the refusal answers a start without either.
For a task its crew stopped, the `backlog-news` wake's sentence on starting it is replaced as above, and a backlog builder's report wake takes the `backlog` sentence in place of the `none` one; no other sentence the first mate was served before is removed or altered.
The first mate's fixed context grows by about forty tokens for the `from` parameter's description.
