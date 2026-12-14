# A task's own branch

Part 2 of the plan the captain approved so that any person can say which branch their work goes into and the app respects it: part 1 let a project name its working branch, and this part lets one piece of work name its own.

The first mate is now told:

- In `spawn_crewmate`'s new `into` parameter: the branch this task starts from and its change goes into, when the captain names a branch for this one piece of work, winning over the project's working branch; that it must be a branch where the project lives, never one under `infinitary-batch/`, the task's own branch, or on the personal workspace; that a change going into a branch other than the project's own opens its own pull request and merges alone at the captain's click, even on a batched project; and that when the captain names a branch for all of a project's work, it offers the project's `workingBranch` instead.
- In `create_task`'s `into`, that it is as `spawn_crewmate`'s.
- In `update_task`'s `into`, that it is as `spawn_crewmate`'s, before the start, and that an empty value clears it.

Homes: the whole rule is `spawn_crewmate`'s `into` parameter; `create_task` and `update_task` point to it and say only what differs. The core says none of it.

The host checks the typed facts it holds and refuses the call in words naming why: a branch that is not where the project lives, one under `infinitary-batch/`, the task's own branch, a task with no project, and any task on the personal workspace. A branch that is already the project's own is kept as nothing, and the answer says so.

No served sentence is removed or altered.

The new words cost the first mate's fixed part 188 tokens by the app's count: it reads 22,563 tokens, up from 22,375, against its budget of 29,658.
