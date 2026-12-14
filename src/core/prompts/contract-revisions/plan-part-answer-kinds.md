# Plan parts that answer

A plan whose parts only find something out, such as three read-only checks in three projects, filed tasks that started as changes and were told to open pull requests, since a part could declare only `plan` as its kind. The captain approved a plan in which each part names the kind of what it delivers and every answer kind files as a read-only answer; on that plan's card the captain chose to refuse a new card whose part names no kind.

The first mate is now told:

- In `update_task`'s `start_plan`, that a change sent with the approval may give a part's `kind`, as the card's kinds.
- In the core, that a plan whose card declared no parts files a piece that finds something out and ships nothing with the read-only constraint and its answer kind.

A crewmate is now told, in `emit_card`'s `parts` and the matching `infinitary-card-axi emit --parts` help:

- That `kind` is required and says what a part delivers: implement, fix or chore ships a change through its project's delivery; research, reproduce, retrieval or plan finds something out, changes nothing and opens no pull request.
- That the careful review tick is drawn on each change part's row, and an answer part takes no review and no merged need on it.

The card contract, which only a planner's answer task reads, says the same in its careful-review and parts sentences: the tick is on change rows, never an answer part's, and a part that finds something out takes an answer kind, never only a goal that says not to commit.

Homes: the kinds are `emit_card`'s `parts` parameter; the approval's kind change is `start_plan`'s `changes`; the no-parts filing rule is the core's sentence that already owns it. The host refuses, in words naming the kinds, a part with no kind on a new card, a review reason or a merged need on an answer part, a step change that gives a kind, an answer kind sent to a home that runs an older app, and a `create_task` or `spawn_crewmate` whose answer kind has no read-only constraint. Its refusals of careful review asked in a plan card's own words, on every card that declares parts as before, now say the tick is on each change part's row, a lone part's too, and none on an answer part's.

The marked list from `node scripts/served-sentences.ts`:

Crewmate
1. `emit_card` `parts`, "(project name, the plan's own when absent), kind?": kept; the kind is now required and its words widened to every kind.
2. `emit_card` `parts`, "(plan: a read-only plan of its own), when?": kept; the same words now stand inside the widened kind sentence, "or plan, a read-only plan of its own".
3. `emit_card` `parts`, "The app draws a careful review tick on each part's row, one part included, ticked for a part with a review; the body asks no careful question.": kept; it now says each change part's row and adds that an answer part takes no review and no merged need.
4. to 6. The same three sentences in `infinitary-card-axi emit --parts`: kept, as 1 to 3.

First mate
1. Core, "For a plan whose card declared no parts, in the approval's turn the first mate files every piece the plan names, the last included, each in its named project; …": kept; it adds the read-only constraint and answer kind for a piece that ships nothing.
2. `update_task` `start_plan`, "changes is your reading of words sent with the approval, each {…}": kept; it adds `kind?`.

Card contract (read by a planner's answer task, outside the budget readings):
- "Careful review is never an option of another question. On a plan card that declares parts, …": kept; it adds "never an answer part's".
- "A plan card names each step only the captain alone can give, …": kept; the parts sentence adds the kind and the answer-kind rule, and its needs list now opens "Each need:".

The new words cost the first mate's fixed part about 38 tokens by the app's count (152 characters, counted as a quarter token each), well inside its budget of 29,658. A crewmate's `emit_card` `parts` words and the same words in its command help each grow by about 60 tokens; the crewmate fixed-context tests pass with them.
