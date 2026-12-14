# Ending a waiting model switch

INF-11647's approved plan, part waiting-model-move: a switch of started work to another model asked while its crewmate's turn runs is now saved on the task's record, shown there with the captain's Switch now and Keep, and run once at that turn's end, or before the task goes on after a restart.
The first mate can end such a switch too, as the captain's Keep does.
`update_task.override_model_id` says so in its own description, its one home: an empty value on started work now ends a switch still waiting for its turn, keeping the model and its pin, and otherwise clears as before.
The words cost about a dozen tokens in the fixed context.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. First mate, tool update_task · override_model_id
   - Before: Routes at start, moves started work between turns; empty clears.
   - After: Routes at start, moves started work between turns; empty clears, or ends a switch still waiting for its turn and keeps the model.
   - Mark: kept, since the new sentence says all the old one did and adds the waiting switch, where an empty value keeps the model in place of clearing it.
