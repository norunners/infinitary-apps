# A plan card's part and step name the tag wait

A nightly product audit (INF-12051, finding 2) found three steps for the captain whose cards came up before a release held their work: a plan card could not name a tag wait, so the first mate had to add one with `update_task` after `start_plan` filed each step, and these three never got it.
The captain started the build that lets the plan card name the same tag wait filed work takes, with no second kind of wait.

- `emit_card`'s `parts` description gives a part `moment?: tag` with `moment_tag?`, the fields `update_task` sets, and says the part starts only once a matching tag holds the work it needs merged (about 50 tokens more, served to an answer task's crewmate, not the first mate's fixed context).
- `emit_card`'s `required_actions` description names `moment? tag with moment_tag?` beside `when` and `waits_for` on a plan card's step (eight words more).
- The card contract's plan sentence says a part or step that waits until a tag holds its work takes `moment` tag (about 20 tokens more for an answer task's crewmate).
- The outside-actions guide's step sentence says a plan card's step takes `waits_for`, `moment` tag and `moment_tag` as a part does, which `start_plan` sets as it files it. Its home is that guide, read when its moment comes, so the fixed context does not grow.
- `start_plan`'s answer names a filed part's or step's tag wait, and its refusals carry the rest: `moment_tag` without `moment` tag, an expression that does not compile, a tag wait on work no tag could hold, and `moment` on a step of a card that is no plan.

## Served sentences removed or altered

From `node scripts/served-sentences.ts`; the outside-actions guide and the card contract's plan sentence sit outside its list, and their changes are named above.

### First mate

1. tool emit_card · required_actions
   - Before: {question, values} and waits_for?
   - After: {question, values}, waits_for?
   - Mark: kept (the list goes on with "and moment? tag with moment_tag? as a part's").

### Crewmate

1. tool emit_card · required_actions, and command infinitary-card-axi emit · --required-actions
   - Before: {question, values} and waits_for?
   - After: {question, values}, waits_for?
   - Mark: kept (the list goes on with "and moment? tag with moment_tag? as a part's").
2. tool emit_card · parts, and command infinitary-card-axi emit · --parts
   - Before: ... which the part also waits for}.
   - After: ... which the part also waits for, moment?: tag with moment_tag?: a tag name expression, such as ^v[0-9], as update_task sets them: it starts only once a tag, matching moment_tag when given, holds the work it needs merged}.
   - Mark: kept (says all it did, and adds the tag wait).
