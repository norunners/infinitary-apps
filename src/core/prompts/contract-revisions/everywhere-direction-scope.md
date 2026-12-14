# Directions every crewmate reads: the Everywhere scope

An outside request asked for directions every crewmate reads, after its author kept one rule once per project because the old scope for everywhere reached only the first mate.
The captain approved a plan that renamed that scope First mate only and added a third scope, named Everywhere, that the first mate and every crewmate in every project read, a project added later included.
The captain chose that a heard Everywhere direction is "a yes in every project, like a project direction", and that the first mate offers once to fold same-worded project copies into one.

What the first mate is now told:

- `app_change`'s `direction` line names three scopes and who reads each: `everywhere` (Everywhere, for how work is done), `captain` (First mate only, for how it runs the work, such as routing, merges and starts) and a project id; a heard direction is a yes wherever a crewmate reads it; `revise` may take `scope` to move a direction, keeping its id and history; widening to everywhere needs `from`. Home: the `direction` line (`src/shared/actions.ts`), read when the first mate looks the action up, not in its fixed prompt.
- The prompt's operate line says lasting guidance for every crewmate is one `direction` scoped everywhere, and a skill for every crewmate stays its runbook. Home: the core.
- The prompt's directions rule adds one sentence: same-worded directions kept for several projects earn one offer on a card to keep them as one everywhere direction, retiring the copies. Home: the core.
- `update_task`'s `override` may cite a heard direction of the task's project or everywhere. Home: that parameter.
- A refusal of a cited direction no crew of the task reads names First mate only and other projects' directions, where it named directions for everywhere (`captainOverrides.ts`).
- The refusal that a task with no project has no direction to cite is gone: such a task may cite a heard everywhere direction (`captainOverrides.ts`).
- The Standing directions block and the direction read name an everywhere direction's `project` as "Everywhere" (`EVERYWHERE_SCOPE_NAME`, `src/core/knowledge/directions.ts`).

What a crewmate is now told:

- Its Standing directions block carries every everywhere direction beside its project's, whole on the first turn and again on a change or a fold.
- A crewmate on a task with no project now gets a Standing directions block too, holding the everywhere directions alone, and a heard one counts as its yes (the captain's pick on this change's review).
- The validation resource rule, `github_write`'s `allowance` and the kept-write hold's way name a served or heard direction where they named a project direction, since an everywhere direction is a yes too.
- A reviewer's brief names the direction the task's crew is served where it named a project direction.

The fixed context grows by about 50 tokens for the first mate and shrinks by a few for a crewmate (`tests/firstmate-fixed-context.test.ts`).

Served sentences removed or altered, from `node scripts/served-sentences.ts`:

Crewmate:
1. prompt, the validation resource rule's consent sentence: kept ("a captain-origin project direction's words" is now "a served captain-origin direction's words").
2. tool `github_write` · allowance: kept ("a heard project direction's d: id" is now "a heard direction's d: id").
3. command `infinitary-forge-axi write` · --allowance: kept, the same words as 2.

First mate:
1. prompt, the operate line's runbook sentence: kept ("Lasting guidance or a skill for every crewmate is your runbook" now gives lasting guidance to an everywhere direction and keeps a skill as the runbook).
2. tool `update_task` · override: kept ("a heard direction of the task's project" now adds "or everywhere").
