# The first mate's card accepts a task's proof gaps

INF-11899 part G, the captain's approved plan to find what made a Careful rebuild slow.
There the captain chose to wrap up on the first mate's card, the host refused the first mate's override citing that card because it was not bound to the task's live validation, and the builder raised its own gap card and held a fix so that card stayed valid: the captain decided twice, more than an hour apart.

What the first mate is now told:

- `emit_card` gains `validation_request` beside `task_id`: it binds an ordinary approval action to that task's recorded gap requests by id, the rest of one version in `gaps`. The app draws each gap's check as the builder's gap card does, and the captain's click accepts the ticked gaps on that task. It never sits beside a merge or a write.
- `update_task override` naming the proof hold answers, refused or recorded, that no override records a live-validation gap, names that card as the route, and lists the gap requests a card can ask now, those still standing and asked on no open card, by version, and the gaps already asked on an open card. Each refusal of its gap card that names a task carries the same route.
- A gap already asked on a card still up is refused on any other card, naming that card, where the captain answers it; the refusal says to revise or close that card only when it is the asker's own.

What the builder is now told: the same refusal when its gap card names a gap the first mate's card is asking, and, in two wakes, which gaps the captain accepted and which stay held on the first mate's card, and, when the host refused that card's click, to ask about the current gap on its own card.

Homes: the route is the `validation_request` parameter's description and `update_task`'s answer; the builder's words are the `validation-gaps-decided` wake and the first mate card's form of `validation-question-stale`.
The first mate's fixed context grows by about seventy tokens, the parameter's description.
No served sentence is removed or altered.
