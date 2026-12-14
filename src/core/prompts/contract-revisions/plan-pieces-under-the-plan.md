# A parentless plan's pieces go under the plan

INF-11309 builds finding 5 of the Dec 9 session audit (INF-11057). The captain said: "doesn't the plan itself usually have a parent that's suited for this? we should avoid fragmenting the task graph, but yes also avoid creating a lot of orphan nodes".
`start_plan` now files an approved plan's parts under the plan's parent. When the plan has no parent and files two or more parts, it files them under the plan itself, and the plan keeps its answered close.
The first mate also files a plan's pieces by hand when the plan declared no parts. Before this change the first mate was told to file those pieces only under the plan's parent. That line now says the same as `start_plan` does.

What the first mate is now told, in its one home, the pieces line of the sequences guide (built-in skill seed and runbook guide): "pieces: siblings under the approved answer's parent, or under the answer itself when it has none and there are two or more, except a piece in another project, which keeps no parent; that answer as basis; reuse".
The line grows by about 25 tokens. Nothing else changes: no tool description or parameter, and no wake.

## The marked list from node scripts/served-sentences.ts

Crewmate: 0 sentences removed or altered. First mate: 0.
The pieces line is one sentence, and the change only adds to it.
