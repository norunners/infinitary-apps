# A session that fails after its task's change merged closes the task as that merge

Part 3 of outside issue #574: a relaunched app woke a crewmate to hear its change's merge, the Claude client could not launch, and the host closed the task as dropped and failed although its change was in.
The host now closes such a task as the merge it delivered (done, merged or landed), keeps the failure on its timeline as a problem, and keeps its notes as any merge's close does.

What the first mate is now served:
- The `task-failed` wake carries `merged` when the task's change had merged, and then reads: `[fm-op] the session of task <id> "<title>" failed after its change merged, so the task closed as merged, not failed. Whatever it still had to do after the merge is not done; you can spawn a follow-up for it. The failure: <error>`.
- A task whose change had not merged keeps the wake's words unchanged.

The rule's one home is that wake.
The core and every tool description are unchanged, so the fixed context does not grow.

Served sentences altered: none; the merged wording is a new variant of the `task-failed` wake.
